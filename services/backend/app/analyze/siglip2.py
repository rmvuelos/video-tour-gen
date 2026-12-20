"""SigLIP-2 zero-shot room classifier on ONNX Runtime (vision tower only, D-37).

The model lives in /opt/model (built with WITH_MODEL=1) and only the worker loads it, lazily, so
it happens after the Celery prefork. Offline: nothing here touches the network.
"""

import hashlib
import io
import json
import logging
import os
import time
from pathlib import Path
from typing import Any, cast

import numpy as np
from PIL import Image

from app.analyze.prompts import TYPES
from app.ingest.media import MAX_IMAGE_PIXELS
from app.scene.models import RoomType

logger = logging.getLogger(__name__)

MODEL_DIR = Path(os.environ.get("MODEL_DIR", "/opt/model"))
RETRY_AFTER_S = 30.0  # a transient failure (I/O, runtime) is retried this often...
MAX_ATTEMPTS = 3  # ...up to this many loads; a wrong sha256 is never retried
_RESAMPLE = {2: Image.Resampling.BILINEAR}  # the PIL codes preprocessor_config.json uses


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def preprocess(image: bytes, cfg: dict[str, Any]) -> np.ndarray:
    """bytes -> (1, 3, H, W) float32, the way SiglipImageProcessor does it with `cfg`.

    Only for the derivatives the ingest already validated (same pixel limit, checked again here).
    """
    with Image.open(io.BytesIO(image)) as img:
        if img.width * img.height > MAX_IMAGE_PIXELS:
            raise ValueError("image exceeds the ingest pixel limit")
        size = (cfg["size"]["width"], cfg["size"]["height"])
        rgb = img.convert("RGB").resize(size, _RESAMPLE[cfg["resample"]])
    x = np.asarray(rgb, dtype=np.float32) * np.float32(cfg["rescale_factor"])
    x = (x - np.asarray(cfg["image_mean"], np.float32)) / np.asarray(cfg["image_std"], np.float32)
    return np.ascontiguousarray(x.transpose(2, 0, 1)[None], dtype=np.float32)


def scores(embed: np.ndarray, text: np.ndarray, logit_scale: float) -> np.ndarray:
    """Softmax over the types of logit_scale * cos (the logit bias is constant: it cancels)."""
    emb = embed / np.linalg.norm(embed)
    logits = logit_scale * (text @ emb)
    e = np.exp(logits - logits.max())
    return np.asarray(e / e.sum())


class _HashMismatch(Exception):
    """An artifact differs from the build-time manifest: permanent, never retried."""


class SigLIP2Classifier:
    def __init__(
        self, model_dir: Path = MODEL_DIR, manifest_path: Path | None = None, threads: int = 1
    ) -> None:
        self._dir, self._threads = model_dir, threads
        self._manifest_path = manifest_path or model_dir / "MANIFEST.json"
        self._state: tuple[Any, np.ndarray, dict[str, Any], float] | None = None
        self._attempts, self._retry_at, self._permanent = 0, 0.0, False

    def _checked(self, name: str, artifacts: dict[str, str]) -> bytes:
        data = (self._dir / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != artifacts[name]:
            raise _HashMismatch(f"sha256 of {name} does not match the manifest")
        return data

    def _load(self) -> bool:
        if self._state or self._permanent or time.monotonic() < self._retry_at:
            return self._state is not None
        self._attempts += 1
        try:
            manifest = json.loads(self._manifest_path.read_text())
            artifacts: dict[str, str] = manifest["artifacts"]
            name = Path(manifest["runtime"]).name
            if sha256_of(self._dir / name) != artifacts[name]:
                raise _HashMismatch(f"sha256 of {name} does not match the manifest")
            text = np.load(io.BytesIO(self._checked("text_embeddings.npy", artifacts)))
            cfg = json.loads(self._checked("preprocessor_config.json", artifacts))
            import onnxruntime as ort  # lazy: the API process never needs it

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = self._threads
            sess = ort.InferenceSession(
                str(self._dir / name), opts, providers=["CPUExecutionProvider"]
            )
            text = text / np.linalg.norm(text, axis=1, keepdims=True)
            self._state = (sess, text, cfg, float(np.exp(manifest["logit_scale_log"])))
        except _HashMismatch:
            logger.exception("SigLIP2 model refused from %s", self._dir)
            self._permanent = True
        except Exception:  # no model, corrupt or unreadable file: degrade to "no suggestions"
            logger.exception("SigLIP2 model not loaded from %s", self._dir)
            self._retry_at = time.monotonic() + RETRY_AFTER_S
            self._permanent = self._attempts >= MAX_ATTEMPTS
        return self._state is not None

    def classify(self, image: bytes) -> tuple[RoomType, float] | None:
        if not self._load() or self._state is None:
            return None
        sess, text, cfg, scale = self._state
        (pooled,) = sess.run(["pooler_output"], {"pixel_values": preprocess(image, cfg)})
        p = scores(pooled[0], text, scale)
        i = int(p.argmax())
        # TODO(C1): usar pick (softmax, argmax y redondeo viven allí)
        return cast(RoomType, TYPES[i]), round(float(p[i]), 2)
