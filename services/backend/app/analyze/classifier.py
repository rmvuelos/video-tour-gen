"""Photo -> room type. Only the contract lives here: the SigLIP-2 runtime arrives with C3.

Everything runs inside our infrastructure: a photo never goes to an external service.
"""

import logging
import math
import os
from collections.abc import Sequence
from typing import Protocol, get_args

from app.scene.models import RoomType

logger = logging.getLogger(__name__)

# `other` is never predicted: it is what the user picks when nothing fits. Keep it in step with the
# check on `project_files.room_hint` (supabase/migrations/*_project_files_room_hint.sql).
HINT_TYPES: tuple[RoomType, ...] = tuple(t for t in get_args(RoomType) if t != "other")
CONFIDENCE_DECIMALS = 2

_warned = False


class RoomClassifier(Protocol):
    model_id: str  # stored with every hint (`room_hint_model`): which model said it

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


NO_RUNTIME = "WITH_MODEL is set but this build has no SigLIP-2 runtime"


def _model_enabled() -> bool:
    return os.environ.get("WITH_MODEL", "0") not in ("", "0")


def check_model_config() -> None:
    """Called when the worker starts: a model asked for and not available stops it there, instead
    of failing every job. C3 replaces the body with a check of the runtime files."""
    if _model_enabled():
        raise RuntimeError(NO_RUNTIME)


def create_classifier() -> RoomClassifier | None:
    """None without a model (`WITH_MODEL` unset or 0): the job then leaves every hint null."""
    global _warned
    if not _model_enabled():
        if not _warned:
            logger.warning("WITH_MODEL is not set: photos are not classified, no room hints")
            _warned = True
        return None
    raise RuntimeError(NO_RUNTIME)
