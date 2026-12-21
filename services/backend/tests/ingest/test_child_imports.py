import subprocess
import sys
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[2]
HEAVY = ("pypdfium2", "pydantic")


def test_a_photo_child_does_not_import_pdfium_or_pydantic() -> None:
    """Each file starts a fresh interpreter: what the child imports at start is paid per file."""
    code = f"import app.ingest.child, sys; print([m for m in {HEAVY!r} if m in sys.modules])"

    out = subprocess.run(  # noqa: S603 - fixed argv
        [sys.executable, "-c", code], cwd=BACKEND_ROOT, capture_output=True, text=True, check=True
    )

    assert out.stdout.strip() == "[]"
