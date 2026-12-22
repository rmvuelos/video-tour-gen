"""Child process entry point: `python -m app.ingest.child KIND PAGE MEMORY_BYTES CPU_SECONDS`.

Reads the file from stdin, applies its own rlimits and a seccomp filter, writes the frame described
in wire.py.
"""

import ctypes
import platform
import resource
import signal
import struct
import sys

from app.ingest.errors import IngestError, IngestErrorCode
from app.ingest.media import detect_type, normalize_photo, render_plan
from app.ingest.wire import MAX_OUTPUT_BYTES, Derived, encode_error, encode_result

KINDS = ("photo", "plan")
OPEN_FILES = 32


# seccomp-bpf deny list (the default Docker profile is the base layer and must stay on: this adds
# to it, it does not replace it). No sockets and no io_uring (no network, no DNS), no namespaces
# (unshare, setns, clone with CLONE_NEW* flags, clone3 whose flags seccomp cannot read: ENOSYS), no
# ptrace or cross-process memory access, no mount, bpf, perf, userfaultfd or kernel keyrings.
# NPROC=0 already stops any clone; the deny list backs it up. Syscall numbers: (x86_64, aarch64).
SYS_SECCOMP = {"x86_64": 317, "aarch64": 277}
SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC = 1, 1
PR_SET_NO_NEW_PRIVS, PR_SET_DUMPABLE = 38, 4
AUDIT_ARCH = {"x86_64": 0xC000003E, "aarch64": 0xC00000B7}
DENIED_SYSCALLS = {
    "socket": (41, 198), "io_uring_setup": (425, 425), "io_uring_enter": (426, 426),
    "io_uring_register": (427, 427), "unshare": (272, 97), "setns": (308, 268),
    "ptrace": (101, 117), "process_vm_readv": (310, 270),
    "process_vm_writev": (311, 271), "pidfd_getfd": (438, 438), "mount": (165, 40),
    "bpf": (321, 280), "perf_event_open": (298, 241), "userfaultfd": (323, 282),
    "keyctl": (250, 219), "add_key": (248, 217), "request_key": (249, 218),
}  # fmt: skip
CLONE = {"x86_64": 56, "aarch64": 220}
CLONE3 = 435  # same on both
CLONE_NEW_FLAGS = 0x7E020000  # NEWNS, NEWCGROUP, NEWUTS, NEWIPC, NEWUSER, NEWPID, NEWNET
X32_BIT = 0x40000000  # x86_64's x32 ABI shares the arch id and sets this bit in the number
BPF_LD_W_ABS, BPF_JEQ_K, BPF_JGE_K, BPF_JSET_K, BPF_RET_K = 0x20, 0x15, 0x35, 0x45, 0x06
SECCOMP_RET_KILL_PROCESS, SECCOMP_RET_ALLOW = 0x80000000, 0x7FFF0000
SECCOMP_RET_EPERM, SECCOMP_RET_ENOSYS = 0x00050001, 0x00050000 | 38  # ENOSYS: glibc falls back
OFFSET_NR, OFFSET_ARCH, OFFSET_ARG0 = 0, 4, 16  # struct seccomp_data


def _bpf(code: int, jt: int, jf: int, k: int) -> bytes:
    return struct.pack("=HBBI", code, jt, jf, k)


def _filter(machine: str) -> list[bytes]:
    """Layout: arch check, [x32 check], one jeq per denied number, a clone flags check, allow;
    then the clone check (flags have CLONE_NEW*: EPERM, else allow) and the shared EPERM."""
    column = 0 if machine == "x86_64" else 1
    denied = [numbers[column] for numbers in DENIED_SYSCALLS.values()]
    head = [
        _bpf(BPF_LD_W_ABS, 0, 0, OFFSET_ARCH),
        _bpf(BPF_JEQ_K, 1, 0, AUDIT_ARCH[machine]),
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_KILL_PROCESS),  # a foreign ABI has other numbers
        _bpf(BPF_LD_W_ABS, 0, 0, OFFSET_NR),
    ]
    if machine == "x86_64":
        head += [_bpf(BPF_JGE_K, 0, 1, X32_BIT), _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_KILL_PROCESS)]
    # after the head: n jeq (EPERM), jeq clone3 (ENOSYS: glibc then falls back to clone), jeq clone,
    # ALLOW, ld arg0, jset, ALLOW, EPERM, ENOSYS
    tail_len = len(denied) + 8
    body = [_bpf(BPF_JEQ_K, tail_len - 3 - i, 0, nr) for i, nr in enumerate(denied)]
    body += [
        _bpf(BPF_JEQ_K, 6, 0, CLONE3),
        _bpf(BPF_JEQ_K, 1, 0, CLONE[machine]),  # clone: look at its flags
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_ALLOW),
        _bpf(BPF_LD_W_ABS, 0, 0, OFFSET_ARG0),
        _bpf(BPF_JSET_K, 1, 0, CLONE_NEW_FLAGS),
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_ALLOW),
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_EPERM),
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_ENOSYS),
    ]
    return head + body


def lock_down() -> None:
    """Irreversible for the process and its descendants: no new privileges, the syscall deny
    list on every thread, and not dumpable. Fails closed on an unknown architecture."""
    machine = platform.machine()
    if machine not in AUDIT_ARCH:
        raise OSError(f"no seccomp filter for {machine}")
    prog = _filter(machine)
    blob = ctypes.create_string_buffer(b"".join(prog), len(prog) * 8)
    fprog = struct.pack("=H6xQ", len(prog), ctypes.addressof(blob))
    libc = ctypes.CDLL(None, use_errno=True)
    if (
        libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0
        or libc.syscall(
            SYS_SECCOMP[machine], SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, fprog
        )
        != 0
    ):
        raise OSError(ctypes.get_errno(), "could not install the seccomp filter")
    # after the filter, which denies ptrace and process_vm_*: no /proc/<pid> access, no core dump
    libc.prctl(PR_SET_DUMPABLE, 0, 0, 0, 0)


def _limit(which: int, value: int) -> None:
    resource.setrlimit(which, (value, value))


def _run(kind: str, page_index: int, data: bytes) -> Derived:
    detect_type(data, kind)  # type: ignore[arg-type]  # kind/type match, empty file
    if kind == "photo":
        photo = normalize_photo(data)
        return Derived(photo.main_jpeg, photo.thumb_jpeg, photo.width, photo.height, "jpg")
    plan = render_plan(data, page_index)
    return Derived(plan.png, plan.thumb_jpeg, plan.width, plan.height, "png")


def main(argv: list[str]) -> int:
    kind, page, memory, cpu = argv[0], int(argv[1]), int(argv[2]), int(argv[3])
    if kind not in KINDS:
        sys.stderr.write(f"unknown kind {kind!r}\n")
        return 2
    if sys.platform.startswith("linux"):  # the images; a macOS dev host has no seccomp
        lock_down()  # before any byte of the file is read
    _limit(resource.RLIMIT_AS, memory)
    _limit(resource.RLIMIT_CPU, cpu)
    _limit(resource.RLIMIT_FSIZE, MAX_OUTPUT_BYTES)  # stdout is a file: this caps it
    _limit(resource.RLIMIT_NOFILE, OPEN_FILES)
    _limit(resource.RLIMIT_NPROC, 0)  # no fork/threads: the parser never needs them
    _limit(resource.RLIMIT_CORE, 0)  # no core dump with the file's bytes in it
    signal.alarm(max(1, 2 * cpu))  # backup for the parent's wall-clock kill: SIGALRM ends the child
    data = sys.stdin.buffer.read()
    try:
        frame = encode_result(_run(kind, page, data))
    except IngestError as exc:
        frame = encode_error(exc.code.value)
    except MemoryError:
        frame = encode_error(IngestErrorCode.TOO_LARGE_PIXELS.value)
    sys.stdout.buffer.write(frame)
    sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
