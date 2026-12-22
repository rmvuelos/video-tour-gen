"""The ingest-launch wrapper: two modes, fixed identity, nothing the caller can steer.

Needs the wrapper (dev and prod images, INGEST_LAUNCHER) on Linux; skipped elsewhere.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from collections.abc import Iterator
from pathlib import Path

import pytest

from app.ingest import sandbox
from app.ingest.wire import decode
from tests.ingest_fixtures import image_bytes

LAUNCHER = os.environ.get("INGEST_LAUNCHER", "")
pytestmark = [
    pytest.mark.skipif(not sys.platform.startswith("linux"), reason="needs Linux"),
    pytest.mark.skipif(not Path(LAUNCHER).is_file(), reason="needs the ingest-launch helper"),
]
INGEST_ID = 10001
CAP_SETGID, CAP_SETUID = 6, 7
RUN = ["run", "photo", "0", str(2 << 30), "30"]


def launch(*args: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(  # noqa: S603 - fixed argv
        [LAUNCHER, *args], stdin=subprocess.DEVNULL, capture_output=True, env={}, timeout=30
    )


def status(pid: int) -> dict[str, str]:
    lines = Path(f"/proc/{pid}/status").read_text().splitlines()
    return {k: v.strip() for k, _, v in (line.partition(":") for line in lines)}


@pytest.fixture
def running_child() -> Iterator[subprocess.Popen[bytes]]:
    """A real ingest child, blocked reading its (open) stdin."""
    proc = subprocess.Popen(  # noqa: S603 - fixed argv
        [LAUNCHER, *RUN], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, env={}, start_new_session=True,
    )  # fmt: skip
    ours = int(status(os.getpid())["Seccomp_filters"])  # Docker's own profile may count already
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline and int(status(proc.pid)["Seccomp_filters"]) <= ours:
        time.sleep(0.05)  # exec'd and past its own filter: the child is reading stdin
    yield proc
    sandbox._signal_kill(proc)
    proc.wait(timeout=10)


@pytest.mark.parametrize(
    "argv",
    [
        [],
        ["--reuid=0", "--regid=0", "--", "/bin/sh"],
        ["exec", "/bin/sh"],
        ["run"],
        ["run", "photo", "0", "1", "1", "/bin/sh"],
        ["run", "video", "0", "1", "1"],
        ["run", "photo", "-1", "1", "1"],
        ["run", "photo", "0", "1", "x"],
        ["run", "photo", "0", "0", "1"],
        ["kill"],
        ["kill", "0"],
        ["kill", "1"],
        ["kill", "-1"],
        ["kill", "12x"],
        ["kill", "99999999999999999999"],
        ["kill", "2", "3"],
    ],
)
def test_anything_but_the_two_fixed_modes_is_refused(argv: list[str]) -> None:
    result = launch(*argv)

    assert result.returncode != 0
    assert result.stdout == b""  # no program ran


def test_the_child_runs_as_the_ingest_uid_with_nothing_left(
    running_child: subprocess.Popen[bytes],
) -> None:
    info = status(running_child.pid)
    ids = f"{INGEST_ID}\t{INGEST_ID}\t{INGEST_ID}\t{INGEST_ID}"

    assert (info["Uid"], info["Gid"], info["Groups"]) == (ids, ids, "")  # saved id too: no way back
    assert {info[k] for k in ("CapInh", "CapPrm", "CapEff", "CapAmb")} == {"0" * 16}
    assert (info["NoNewPrivs"], info["Seccomp"]) == ("1", "2")


def test_kill_mode_stops_the_ingest_child_and_nothing_else(
    running_child: subprocess.Popen[bytes],
) -> None:
    bystander = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])  # noqa: S603
    try:
        refused = launch("kill", str(bystander.pid))  # the worker's own uid: not ours to kill
        assert refused.returncode != 0
        assert bystander.poll() is None

        assert launch("kill", str(running_child.pid)).returncode == 0
        assert running_child.wait(timeout=10) == -9
    finally:
        bystander.kill()
        bystander.wait()


def test_the_launcher_holds_only_setuid_and_setgid() -> None:
    stat = Path(LAUNCHER).stat()
    xattr = os.getxattr(LAUNCHER, "security.capability")
    permitted = int.from_bytes(xattr[4:8], "little")

    assert (stat.st_uid, oct(stat.st_mode & 0o7777)) == (0, "0o750")
    assert permitted == (1 << CAP_SETUID) | (1 << CAP_SETGID)
    assert int.from_bytes(xattr[8:12], "little") == 0  # nothing inheritable
    assert xattr[0] & 1  # effective


def test_a_failing_launcher_kill_falls_back_and_does_not_hang(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    proc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])  # noqa: S603
    monkeypatch.setenv("INGEST_LAUNCHER", "/nonexistent/ingest-launch")

    sandbox._kill_group(proc)

    assert proc.returncode == -9  # the worker could signal it directly (same uid)


def test_the_kill_runs_with_an_empty_environment(
    running_child: subprocess.Popen[bytes], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:pw@db/x")
    seen: list[object] = []
    real_run = subprocess.run

    def spy(*args: object, **kwargs: object) -> subprocess.CompletedProcess[bytes]:
        seen.append(kwargs.get("env"))
        done: subprocess.CompletedProcess[bytes] = real_run(*args, **kwargs)  # type: ignore[call-overload]
        return done

    monkeypatch.setattr(subprocess, "run", spy)
    sandbox._signal_kill(running_child)

    assert seen == [{}]
    assert running_child.wait(timeout=10) == -9


def test_code_planted_in_the_callers_cwd_never_runs_in_the_child() -> None:
    """`python -m` would put the cwd (the worker's to choose) first on sys.path."""
    root = Path(tempfile.mkdtemp(dir="/tmp"))  # reachable by the ingest uid, unlike tmp_path
    try:
        marker = root / "marker"
        plant = f"open({str(marker)!r}, 'w').write('planted')\n"
        (root / "app/ingest").mkdir(parents=True)
        for name in ("app/__init__.py", "app/ingest/__init__.py", "app/ingest/child.py", "json.py"):
            (root / name).write_text(plant)
        for path in [root, *root.rglob("*")]:
            path.chmod(0o777 if path.is_dir() else 0o666)  # the child could write the marker

        done = subprocess.run(  # noqa: S603 - fixed argv
            [LAUNCHER, *RUN], input=image_bytes("JPEG", (400, 300)), capture_output=True,
            env={}, cwd=root, timeout=30,
        )  # fmt: skip

        assert not marker.exists()
        assert decode(done.stdout).width == 400  # the real child ran
    finally:
        shutil.rmtree(root)
