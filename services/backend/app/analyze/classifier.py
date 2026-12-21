"""Photo -> room type: the contract, `pick`, and the factory of the SigLIP-2 runtime (siglip2.py).

Everything runs inside our infrastructure: a photo never goes to an external service.
"""

import logging
import math
import os
from collections.abc import Sequence
from typing import TYPE_CHECKING, Protocol, get_args

from app.scene.models import RoomType

if TYPE_CHECKING:
    from app.analyze.siglip2 import SigLIP2Classifier

logger = logging.getLogger(__name__)

# `other` is never predicted: it is what the user picks when nothing fits. Keep it in step with the
# check on `project_files.room_hint` (supabase/migrations/*_project_files_room_hint.sql).
HINT_TYPES: tuple[RoomType, ...] = tuple(t for t in get_args(RoomType) if t != "other")
CONFIDENCE_DECIMALS = 2

_warned = False


class RoomClassifier(Protocol):
    model_id: str  # stored with every hint (`room_hint_model`): which model said it

    def warm_up(self) -> None:
        """Loads the model now, if it has anything to load. Never raises for a model that fails."""
        ...

    def classify(self, image: bytes) -> tuple[RoomType, float] | None:
        """The most likely type and its confidence in [0, 1], or None when it cannot tell."""
        ...


def pick(logits: Sequence[float], types: Sequence[RoomType]) -> tuple[RoomType, float]:
    """Softmax over the types (one winner among N exclusive ones), argmax, 2 decimals."""
    if not logits or len(logits) != len(types):
        raise ValueError("need one logit per type")
    if not all(math.isfinite(x) for x in logits):
        raise ValueError("logits must be finite")
    top = max(logits)  # subtracted before exp: no overflow
    weights = [math.exp(x - top) for x in logits]
    best = logits.index(top)  # the first one wins a tie
    return types[best], round(weights[best] / sum(weights), CONFIDENCE_DECIMALS)


NO_MODEL = "WITH_MODEL is set but the SigLIP-2 model is not usable"


def _model_enabled() -> bool:
    return os.environ.get("WITH_MODEL", "0") not in ("", "0")


def _siglip2() -> "SigLIP2Classifier":
    from app.analyze.siglip2 import SigLIP2Classifier  # numpy and PIL: only with a model

    return SigLIP2Classifier()


def check_model_config() -> None:
    """Called when the worker starts: a model asked for and not usable (missing, wrong sha256, no
    onnxruntime) stops it there, instead of failing every job."""
    if _model_enabled():
        try:
            _siglip2().verify()
        except Exception as exc:
            raise RuntimeError(f"{NO_MODEL}: {exc!r}") from exc


def create_classifier() -> RoomClassifier | None:
    """None without a model (`WITH_MODEL` unset or 0): the job then leaves every hint null."""
    global _warned
    if not _model_enabled():
        if not _warned:
            logger.warning("WITH_MODEL is not set: photos are not classified, no room hints")
            _warned = True
        return None
    classifier = _siglip2()
    try:
        classifier.verify(hashes=False)  # the load checks the sha256
    except Exception as exc:
        raise RuntimeError(f"{NO_MODEL}: {exc!r}") from exc
    return classifier
