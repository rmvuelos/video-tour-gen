"""What the ingest child cannot do: sockets, namespaces, ptrace, secrets in its environment.

Linux only. The seccomp tests need only Linux; the `launcher` ones need the ingest-launch wrapper
(the dev and prod images set INGEST_LAUNCHER; run them with
`docker compose run --rm backend pytest tests/ingest`) and skip elsewhere.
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
    not Path(os.environ.get("INGEST_LAUNCHER", "")).is_file(),
    reason="needs the ingest-launch helper (dev/prod image)",
)
BACKEND_ROOT = Path(__file__).resolve().parents[2]

PROBE = """
import ctypes, json, os, socket
libc = ctypes.CDLL(None, use_errno=True)
out = {"dumpable": libc.prctl(3, 0, 0, 0, 0), "pid": os.getpid()}
def attempt(name, fn):
    try:
        fn(); out[name] = "ok"
    except OSError as exc:
        out[name] = type(exc).__name__
def raw(*numbers):
    # errno of syscall(numbers...), 0 when it was allowed
    ctypes.set_errno(0)
    libc.syscall(*numbers)
    return ctypes.get_errno()
attempt("tcp", lambda: socket.socket(socket.AF_INET, socket.SOCK_STREAM))
attempt("udp", lambda: socket.socket(socket.AF_INET, socket.SOCK_DGRAM))
attempt("unix", lambda: socket.socket(socket.AF_UNIX))
attempt("dns", lambda: socket.getaddrinfo("example.com", 80))
attempt("unshare", lambda: os.unshare(0x40000000))
out["getpid"] = raw(39 if os.uname().machine == "x86_64" else 172)
x86 = os.uname().machine == "x86_64"
numbers = {  # name: (x86_64, aarch64)
    "ptrace": (101, 117), "process_vm_readv": (310, 270), "process_vm_writev": (311, 271),
    "pidfd_getfd": (438, 438), "setns": (308, 268), "mount": (165, 40), "bpf": (321, 280),
    "perf_event_open": (298, 241), "userfaultfd": (323, 282), "keyctl": (250, 219),
    "clone3": (435, 435), "io_uring_setup": (425, 425),
}
for name, (a, b) in numbers.items():
    out[name] = raw(a if x86 else b, 0, 0, 0)
out["clone_newuser"] = raw(56 if x86 else 220, 0x10000000, 0, 0)
print(json.dumps(out))
"""


def run_probe() -> dict[str, Any]:
    code = f"import app.ingest.child as c; c.lock_down(); exec({PROBE!r})"
    out = subprocess.run(  # noqa: S603 - fixed argv
        [sys.executable, "-c", code],
        cwd=BACKEND_ROOT, capture_output=True, check=True, env={"PYTHONPATH": str(BACKEND_ROOT)},
    )  # fmt: skip
    result: dict[str, Any] = json.loads(out.stdout)
    return result


@linux
def test_seccomp_denies_every_socket() -> None:
    result = run_probe()

    assert [result[k] for k in ("tcp", "udp", "unix")] == ["PermissionError"] * 3
    assert result["dns"] != "ok"  # getaddrinfo reports it as gaierror


@linux
def test_seccomp_denies_namespaces_ptrace_and_friends() -> None:
    result = run_probe()
    denied = [
        "unshare",
        "ptrace",
        "process_vm_readv",
        "process_vm_writev",
        "pidfd_getfd",
        "setns",
        "mount",
        "bpf",
        "perf_event_open",
        "userfaultfd",
        "keyctl",
        "io_uring_setup",
        "clone_newuser",
    ]

    allowed = {name: result[name] for name in denied if result[name] not in (1, "PermissionError")}
    assert allowed == {}
    assert result["clone3"] == 38  # ENOSYS: glibc falls back to clone, which is checked
    assert result["getpid"] == 0  # the filter is a deny list, not a lockout


@linux
def test_the_child_is_not_dumpable_once_locked_down() -> None:
    assert run_probe()["dumpable"] == 0


@linux
@launcher
def test_process_file_hands_the_child_no_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:pw@db/x")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "test-secret")
    captured: list[dict[str, str]] = []
    real_popen = subprocess.Popen

    def spy(command: list[str], **kwargs: Any) -> subprocess.Popen[bytes]:
        captured.append(kwargs["env"])
        child: subprocess.Popen[bytes] = real_popen(command, **kwargs)
        return child

    monkeypatch.setattr(subprocess, "Popen", spy)

    assert process_file(image_bytes("JPEG"), "photo", 0).width > 0  # still works end to end
    assert captured == [{}]  # the wrapper sets the child's fixed environment itself


@linux
def test_the_output_files_are_private_to_the_worker(monkeypatch: pytest.MonkeyPatch) -> None:
    opened: list[tuple[str, int]] = []
    real_open = os.open

    def spy(path: Any, flags: int, mode: int = 0o777, **kwargs: Any) -> int:
        if Path(str(path)).name in ("out", "err"):
            opened.append((Path(str(path)).name, mode))
        return real_open(path, flags, mode, **kwargs)

    monkeypatch.setattr(os, "open", spy)
    process_file(image_bytes("JPEG"), "photo", 0)

    assert sorted(opened) == [("err", 0o600), ("out", 0o600)]


def test_production_without_a_launcher_refuses_to_ingest(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("INGEST_LAUNCHER", raising=False)
    monkeypatch.setenv("APP_ENV", "production")

    with pytest.raises(RuntimeError, match="INGEST_LAUNCHER"):
        process_file(image_bytes("JPEG"), "photo", 0)


def test_an_unset_environment_without_a_launcher_also_refuses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("INGEST_LAUNCHER", raising=False)
    monkeypatch.delenv("APP_ENV", raising=False)

    with pytest.raises(RuntimeError, match="INGEST_LAUNCHER"):
        process_file(image_bytes("JPEG"), "photo", 0)


@pytest.mark.parametrize("env", ["development", "test"])
def test_only_an_explicit_development_environment_may_skip_the_launcher(
    monkeypatch: pytest.MonkeyPatch, env: str
) -> None:
    monkeypatch.delenv("INGEST_LAUNCHER", raising=False)
    monkeypatch.setenv("APP_ENV", env)

    assert sandbox._launcher_path() is None
    assert process_file(image_bytes("JPEG"), "photo", 0).width > 0
