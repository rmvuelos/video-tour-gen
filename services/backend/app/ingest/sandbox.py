"""Runs the ingest of ONE file in a child process with hard limits.

pdfium is C code that Python cannot interrupt, and a hostile file can eat memory, CPU, disk or
processes. The child sets RLIMIT_AS/CPU/FSIZE/NPROC/NOFILE on itself, runs in its own session in
an empty temp dir with a minimal environment, and its stdout/stderr are files capped by FSIZE.
The parent adds a wall-clock timeout and kills the whole process group.
Child output: see wire.py. A child that dies, hangs or runs out of memory is the file's fault
(`too_large_pixels`, no retry); a child that fails without a frame is OUR bug (RuntimeError).

Isolation (INGEST_LAUNCHER, set in the images): the child runs as the unprivileged `ingest` uid, so
it cannot read the worker's /proc/<pid>/environ or files, with no inherited secrets in its
environment and a seccomp filter (child.py) that denies creating any socket. Starting it as another
uid needs CAP_SETUID/CAP_SETGID, which only a fixed-purpose wrapper has, as file capabilities
(launcher/ingest-launch.c): `run` starts the child, `kill` stops it as the `ingest` uid (a process
may signal its own uid), and nothing else is possible. Without a launcher the child is refused
unless APP_ENV is explicitly development or test.

shortcut: no mount or pid namespace, so the child still sees the container's world-readable files
and can write to /tmp; run the worker with a read-only rootfs, and move to a container per job
if a decoder exploit becomes a realistic threat.
"""

import contextlib
import ctypes
import logging
import os
import signal
import subprocess
import sys
import tempfile
import threading
from collections.abc import Iterator
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import IO

from app.ingest.errors import IngestError, IngestErrorCode
from app.ingest.media import FileKind
from app.ingest.wire import Derived, decode

__all__ = ["Cancelled", "Derived", "Limits", "process_file"]

logger = logging.getLogger(__name__)
MiB = 1024 * 1024
BACKEND_ROOT = Path(__file__).resolve().parents[2]
CHILD_ENV = ("PATH", "INPUT_LIMITS_PATH")  # nothing else: no secrets reach the file's parser
# OOM kill, CPU, output size, and the child's own wall-clock alarm
LIMIT_SIGNALS = (signal.SIGKILL, signal.SIGXCPU, signal.SIGXFSZ, signal.SIGALRM)
PRIVATE = 0o600
LAUNCHER_KILL_SECONDS = 10
REAP_SECONDS = 10
UNISOLATED_ENVS = ("development", "test")
STDERR_TAIL = 500
CANCEL_POLL_SECONDS = 0.05  # how soon a cancelled file's child is killed
PR_SET_DUMPABLE = 4


@dataclass(frozen=True, slots=True)
class Limits:
    memory_bytes: int = 2048 * MiB  # a 64 MP RGB decode is ~190 MB; the rest is interpreter slack
    cpu_seconds: int = 30
    wall_seconds: float = 60  # also covers a child blocked without using CPU


@cache
def _harden_parent() -> None:
    """Not dumpable: a same-uid child cannot read this process's memory through /proc."""
    try:
        ctypes.CDLL(None).prctl(PR_SET_DUMPABLE, 0, 0, 0, 0)
    except (OSError, AttributeError):  # not Linux: the Docker worker is
        logger.warning("could not clear the dumpable flag")


def _launcher_path() -> str | None:
    """The wrapper that starts the child as the `ingest` uid; None only in explicit development."""
    path = os.environ.get("INGEST_LAUNCHER")
    if path:
        return path
    if os.environ.get("APP_ENV") in UNISOLATED_ENVS:
        logger.warning("INGEST_LAUNCHER not set: the ingest child runs as the worker's uid")
        return None
    raise RuntimeError("INGEST_LAUNCHER is not set: refusing to ingest without isolation")


def _signal_kill(proc: subprocess.Popen[bytes]) -> None:
    """SIGKILL to the child (NPROC=0: its group is only itself). The worker's uid cannot signal
    the `ingest` uid, so with a launcher the wrapper's `kill` mode does it as `ingest`; if that
    fails the worker tries itself (it can when the child runs as the worker's uid)."""
    if proc.poll() is not None:  # reaped: its pid may belong to someone else now
        return
    launcher = os.environ.get("INGEST_LAUNCHER")
    if launcher:
        try:
            subprocess.run(  # noqa: S603 - fixed argv; the pid is our own child's
                [launcher, "kill", str(proc.pid)], env={}, check=True, capture_output=True,
                timeout=LAUNCHER_KILL_SECONDS,
            )  # fmt: skip
            return
        except (OSError, subprocess.SubprocessError) as exc:
            logger.warning("ingest-launch kill failed: %s", exc)
    with contextlib.suppress(PermissionError, ProcessLookupError):
        proc.kill()


def _kill_group(proc: subprocess.Popen[bytes]) -> None:
    try:
        _signal_kill(proc)
    finally:
        try:
            proc.wait(timeout=REAP_SECONDS)
        except subprocess.TimeoutExpired:
            logger.error("ingest child %s did not die after SIGKILL", proc.pid)


class Cancelled(Exception):
    """The caller set the cancel event: the child was killed (or never started)."""


@contextlib.contextmanager
def _killed_on_cancel(
    proc: subprocess.Popen[bytes], cancel: threading.Event | None
) -> Iterator[None]:
    """Kills the child's group soon after `cancel` is set: a thread blocked in communicate()
    cannot be interrupted (and communicate cannot resume sending its input after a timeout)."""
    if cancel is None:
        yield
        return
    finished = threading.Event()

    def watch() -> None:
        while not finished.wait(CANCEL_POLL_SECONDS):
            if cancel.is_set():
                # NPROC=0: the child's group is only the child. _signal_kill polls first, so a
                # reaped child is never signalled (residual window: it exits between poll and kill).
                _signal_kill(proc)
                return

    watcher = threading.Thread(target=watch, name="ingest-cancel", daemon=True)
    watcher.start()
    try:
        yield
    finally:
        finished.set()
        watcher.join()


def _private(path: Path) -> IO[bytes]:
    """A new file only the worker's uid can read (the child writes through its inherited fd)."""
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, PRIVATE), "wb")


def process_file(
    data: bytes,
    kind: FileKind,
    page_index: int,
    limits: Limits = Limits(),
    cancel: threading.Event | None = None,
) -> Derived:
    """Derivatives of one file. Raises IngestError (validation, or the child blew a limit), or
    Cancelled when `cancel` is set (the child is killed). Safe to call from several threads."""
    if cancel is not None and cancel.is_set():
        raise Cancelled
    _harden_parent()
    args = [kind, str(page_index), str(limits.memory_bytes), str(limits.cpu_seconds)]
    launcher = _launcher_path()
    if launcher:  # the wrapper sets the child's identity, interpreter and environment itself
        command, env = [launcher, "run", *args], {}
    else:
        command = [sys.executable, "-m", "app.ingest.child", *args]
        env = {name: os.environ[name] for name in CHILD_ENV if name in os.environ}
        env["PYTHONPATH"] = str(BACKEND_ROOT)
        env["PYTHONDONTWRITEBYTECODE"] = "1"
    with tempfile.TemporaryDirectory(prefix="ingest-") as work:
        os.chmod(work, 0o711)  # noqa: S103 - the ingest uid may enter it (cwd), not list or write it
        out_path, err_path = Path(work, "out"), Path(work, "err")
        with _private(out_path) as out, _private(err_path) as err:
            proc = subprocess.Popen(  # noqa: S603 - fixed argv, no shell
                command, stdin=subprocess.PIPE, stdout=out, stderr=err,
                cwd=work, env=env, start_new_session=True,
            )  # fmt: skip
            try:
                with _killed_on_cancel(proc, cancel):
                    proc.communicate(data, timeout=limits.wall_seconds)
                if cancel is not None and cancel.is_set():
                    raise Cancelled
            except subprocess.TimeoutExpired:
                logger.warning("ingest child timed out after %ss", limits.wall_seconds)
                _kill_group(proc)
                raise IngestError(IngestErrorCode.TOO_LARGE_PIXELS) from None
            except BaseException:  # soft time limit or Cancelled: leave nothing running
                _kill_group(proc)
                raise
        return _interpret(proc.returncode, out_path.read_bytes(), err_path.read_bytes())


def _interpret(returncode: int, out: bytes, err: bytes) -> Derived:
    if returncode < 0 and -returncode in LIMIT_SIGNALS:
        logger.warning("ingest child stopped by %s", signal.Signals(-returncode).name)
        raise IngestError(IngestErrorCode.TOO_LARGE_PIXELS)
    if returncode < 0:  # SIGSEGV and friends: the parser crashed on this file
        logger.warning("ingest child crashed with signal %s", -returncode)
        raise IngestError(IngestErrorCode.CORRUPT_FILE)
    try:
        return decode(out)
    except IngestError:
        raise
    except (ValueError, KeyError, TypeError):  # no valid frame: the child itself is broken
        tail = err[-STDERR_TAIL:].decode(errors="replace")
        logger.error("ingest child failed: returncode=%s stderr=%s", returncode, tail)
        raise RuntimeError("ingest child produced no valid result") from None
