import subprocess
import sys
from pathlib import Path

from tests.ingest_fixtures import image_bytes

BACKEND_ROOT = Path(__file__).resolve().parents[2]
HEAVY = ("pypdfium2", "pydantic")
REPORT = f"print([m for m in {HEAVY!r} if m in sys.modules])"


def run_python(code: str, stdin: bytes = b"") -> str:
    out = subprocess.run(  # noqa: S603 - fixed argv
        [sys.executable, "-c", code],
        cwd=BACKEND_ROOT,
        input=stdin,
        capture_output=True,
        check=True,
    )
    return out.stdout.decode().strip().splitlines()[-1]


def test_a_photo_child_does_not_import_pdfium_or_pydantic() -> None:
    """Each file starts a fresh interpreter: what the child imports at start is paid per file."""
    assert run_python(f"import app.ingest.child, sys; {REPORT}") == "[]"


def test_processing_a_photo_in_the_child_does_not_import_them_either() -> None:
    code = (
        "import sys, app.ingest.child as c; "
        "sys.stdout = sys.stderr; "  # the frame goes to stdout; the report must stay readable
        "code = c.main(['photo', '0', str(2 << 30), '30']); "
        "sys.stdout = sys.__stdout__; "
        f"print(code); {REPORT}"
    )

    assert run_python(code, image_bytes("JPEG", (400, 300))) == "[]"
