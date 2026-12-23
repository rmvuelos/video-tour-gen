import copy
import pickle
from collections.abc import Callable

import pytest

from app.ingest import IngestError, IngestErrorCode

CLONES: list[Callable[[IngestError], object]] = [
    lambda e: pickle.loads(pickle.dumps(e)),
    copy.copy,
    copy.deepcopy,
]


@pytest.mark.parametrize("clone", CLONES)
def test_error_survives_pickle_and_copy(clone: Callable[[IngestError], object]) -> None:
    restored = clone(IngestError(IngestErrorCode.PDF_ENCRYPTED))

    assert isinstance(restored, IngestError)
    assert restored.code is IngestErrorCode.PDF_ENCRYPTED
    assert str(restored) == "pdf_encrypted"
