"""Child process entry point: `python -m app.ingest.child KIND PAGE MEMORY_BYTES CPU_SECONDS`.

Reads the file from stdin, applies its own rlimits and a seccomp filter, writes the frame described
in wire.py.
"""

import ctypes
import platform
import resource
import struct
import sys

from app.ingest.errors import IngestError, IngestErrorCode
from app.ingest.media import detect_type, normalize_photo, render_plan
from app.ingest.wire import MAX_OUTPUT_BYTES, Derived, encode_error, encode_result

KINDS = ("photo", "plan")
OPEN_FILES = 32


# seccomp-bpf filter: no new sockets (no network, no DNS: those need socket()), no io_uring (it can
# open sockets too). The decoder never needs either. Syscall numbers per architecture.
PR_SET_NO_NEW_PRIVS, PR_SET_SECCOMP, SECCOMP_MODE_FILTER = 38, 22, 2
AUDIT_ARCH = {"x86_64": 0xC000003E, "aarch64": 0xC00000B7}
DENIED_SYSCALLS = {
    "x86_64": (41, 425, 426, 427),  # socket, io_uring_setup, io_uring_enter, io_uring_register
    "aarch64": (198, 425, 426, 427),
}
BPF_LD_W_ABS, BPF_JEQ_K, BPF_RET_K = 0x20, 0x15, 0x06
SECCOMP_RET_ALLOW, SECCOMP_RET_KILL, SECCOMP_RET_EPERM = 0x7FFF0000, 0, 0x00050001


def _bpf(code: int, jt: int, jf: int, k: int) -> bytes:
    return struct.pack("=HBBI", code, jt, jf, k)


def deny_sockets() -> None:
    """Irreversible for this process and its descendants; fails closed on an unknown arch."""
    machine = platform.machine()
    if machine not in AUDIT_ARCH:
        raise OSError(f"no seccomp filter for {machine}")
    denied = DENIED_SYSCALLS[machine]
    prog = [  # a foreign ABI (32-bit, x32) would use other numbers: kill it
        _bpf(BPF_LD_W_ABS, 0, 0, 4),  # seccomp_data.arch
        _bpf(BPF_JEQ_K, 1, 0, AUDIT_ARCH[machine]),
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_KILL),
        _bpf(BPF_LD_W_ABS, 0, 0, 0),  # seccomp_data.nr
        *(_bpf(BPF_JEQ_K, len(denied) - i, 0, nr) for i, nr in enumerate(denied)),
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_ALLOW),
        _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_EPERM),
    ]
    if machine == "x86_64":  # x32 shares the arch id: its numbers carry bit 30
        prog[3:3] = [_bpf(BPF_LD_W_ABS, 0, 0, 0), _bpf(0x35, 0, 1, 0x40000000),  # jge
                     _bpf(BPF_RET_K, 0, 0, SECCOMP_RET_KILL)]  # fmt: skip
    blob = ctypes.create_string_buffer(b"".join(prog), len(prog) * 8)
    fprog = struct.pack("=H6xQ", len(prog), ctypes.addressof(blob))
    libc = ctypes.CDLL(None, use_errno=True)
    if (
        libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0
        or libc.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, fprog, 0, 0) != 0
    ):
        raise OSError(ctypes.get_errno(), "could not install the seccomp filter")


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
        deny_sockets()  # before any byte of the file is read
    _limit(resource.RLIMIT_AS, memory)
    _limit(resource.RLIMIT_CPU, cpu)
    _limit(resource.RLIMIT_FSIZE, MAX_OUTPUT_BYTES)  # stdout is a file: this caps it
    _limit(resource.RLIMIT_NOFILE, OPEN_FILES)
    _limit(resource.RLIMIT_NPROC, 0)  # no fork/threads: the parser never needs them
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
