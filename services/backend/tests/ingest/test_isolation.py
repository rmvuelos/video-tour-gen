"""The ingest child cannot reach the worker's secrets, files or network.

Linux only. The `launcher` tests need the ingest-launch helper (the dev and prod images set
INGEST_LAUNCHER; run them with
`docker compose run --rm backend pytest tests/ingest/test_isolation.py`) and skip elsewhere.
The seccomp tests need only Linux.
"""

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

from app.ingest import sandbox
from app.ingest.sandbox import process_file
from tests.ingest_fixtures import image_bytes

linux = pytest.mark.skipif(not sys.platform.startswith("linux"), reason="needs Linux")
launcher = pytest.mark.skipif(
    not os.environ.get("INGEST_LAUNCHER")
    or not Path(os.environ.get("INGEST_LAUNCHER", "")).exists(),
    reason="needs the ingest-launch helper (dev/prod image)",
)
BACKEND_ROOT = Path(__file__).resolve().parents[2]

PROBE = """
import json, os, socket, sys
out = {"uid": os.getuid(), "env": sorted(os.environ)}
def attempt(name, fn):
    try:
        fn(); out[name] = "ok"
    except OSError as exc:
        out[name] = type(exc).__name__
attempt("tcp", lambda: socket.socket(socket.AF_INET, socket.SOCK_STREAM))
attempt("udp", lambda: socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
attempt("unix", lambda: socket.socket(socket.AF_UNIX))
attempt("dns", lambda: socket.getaddrinfo("example.com", 80))
attempt("parent_environ", lambda: open(f"/proc/{os.getppid()}/environ", "rb").read())
attempt("secret_file", lambda: open(sys.argv[1], "rb").read())
if sys.argv[4] == "1":  # only as the ingest uid: as the worker's uid these would create files
    attempt("write_cwd", lambda: open("probe", "w").close())
    attempt("write_code", lambda: open(os.path.join(sys.prefix, "probe"), "w").close())
attempt("setuid_back", lambda: os.setuid(int(sys.argv[3])))
print(json.dumps(out))
"""


def probe(tmp_path: Path, secret_env: dict[str, str], *, isolated: bool) -> dict[str, Any]:
    secret = tmp_path / "secret"
    secret.write_text("hunter2")
    secret.chmod(0o600)
    work = tmp_path / "work"
    work.mkdir(mode=0o711)
    env = {"PATH": os.environ["PATH"], "PYTHONPATH": str(BACKEND_ROOT), **secret_env}
    prefix = sandbox._launcher() if isolated else []
    code = f"import app.ingest.child as c; c.deny_sockets(); exec({PROBE!r})"
    out = subprocess.run(  # noqa: S603 - fixed argv
        [*prefix, sys.executable, "-c", code, str(secret), str(BACKEND_ROOT), str(os.getuid()),
         str(int(isolated))],
        cwd=work, env=env, capture_output=True, check=True,
    )  # fmt: skip
    result: dict[str, Any] = json.loads(out.stdout)
    return result


@linux
def test_seccomp_denies_every_socket_even_as_the_same_uid(tmp_path: Path) -> None:
    result = probe(tmp_path, {}, isolated=False)

    assert [result[k] for k in ("tcp", "udp", "unix")] == ["PermissionError"] * 3
    assert result["dns"] != "ok"  # getaddrinfo reports it as gaierror


@linux
@launcher
def test_the_child_is_another_uid_with_no_secrets_and_no_network(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:pw@db/x")  # parent has secrets...
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "test-secret")
    monkeypatch.setenv("REDIS_URL", "redis://redis:6379/0")
    result = probe(tmp_path, {}, isolated=True)  # ...the sandbox's env builder never copies them

    assert result["uid"] != os.getuid()
    assert not {"DATABASE_URL", "SUPABASE_SECRET_KEY", "REDIS_URL"} & set(result["env"])
    assert result["tcp"] == "PermissionError"
    assert result["dns"] != "ok"
    # the test process is dumpable, so only the uid stops this read
    assert result["parent_environ"] == "PermissionError"
    assert result["secret_file"] == "PermissionError"
    assert result["write_cwd"] == result["write_code"] == "PermissionError"
    assert result["setuid_back"] == "PermissionError"


@linux
@launcher
def test_process_file_hands_the_child_only_the_minimal_env(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:pw@db/x")
    captured: dict[str, dict[str, str]] = {}
    real_popen = subprocess.Popen

    def spy(command: list[str], **kwargs: object) -> subprocess.Popen[bytes]:
        captured["env"] = kwargs["env"]  # type: ignore[assignment]
        child: subprocess.Popen[bytes] = real_popen(command, **kwargs)  # type: ignore[call-overload]
        return child

    monkeypatch.setattr(subprocess, "Popen", spy)

    assert process_file(image_bytes("JPEG"), "photo", 0).width > 0  # still works end to end
    assert set(captured["env"]) <= {
        "PATH", "INPUT_LIMITS_PATH", "PYTHONPATH", "PYTHONDONTWRITEBYTECODE",
    }  # fmt: skip


def test_production_without_a_launcher_refuses_to_ingest(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("INGEST_LAUNCHER", raising=False)
    monkeypatch.setenv("APP_ENV", "production")

    with pytest.raises(RuntimeError, match="INGEST_LAUNCHER"):
        process_file(image_bytes("JPEG"), "photo", 0)
