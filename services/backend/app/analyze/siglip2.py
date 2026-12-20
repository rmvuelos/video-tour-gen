"""SigLIP-2 zero-shot room classifier on ONNX Runtime (vision tower only, D-37).

The model lives in /opt/model (built with WITH_MODEL=1) and only the worker loads it, lazily, so
it happens after the Celery prefork. Offline: nothing here touches the network.
"""

import hashlib
import io
import json
import logging
import os
from pathlib import Path
from typing import Any, cast

import numpy as np
from PIL import Image

from app.analyze.prompts import TYPES
from app.scene.models import RoomType

logger = logging.getLogger(__name__)

MODEL_DIR = Path(os.environ.get("MODEL_DIR", "/opt/model"))
MANIFEST_PATH = Path(__file__).resolve().parents[2] / "model" / "MANIFEST.json"
_RESAMPLE = {2: Image.Resampling.BILINEAR}  # the PIL codes preprocessor_config.json uses


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            digest.update(chunk)
    return digest.hexdigest()


def preprocess(image: bytes, cfg: dict[str, Any]) -> np.ndarray:
    """bytes -> (1, 3, H, W) float32, the way SiglipImageProcessor does it with `cfg`."""
    with Image.open(io.BytesIO(image)) as img:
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


class SigLIP2Classifier:
    def __init__(
        self, model_dir: Path = MODEL_DIR, manifest_path: Path = MANIFEST_PATH, threads: int = 1
    ) -> None:
        self._dir, self._manifest_path, self._threads = model_dir, manifest_path, threads
        self._state: tuple[Any, np.ndarray, dict[str, Any], float] | None = None
        self._failed = False

    def _load(self) -> bool:
        if self._state or self._failed:
            return self._state is not None
        try:
            manifest = json.loads(self._manifest_path.read_text())
            name = Path(manifest["runtime"]).name
            if sha256_of(self._dir / name) != manifest["files"][manifest["runtime"]]:
                raise ValueError(f"sha256 of {name} does not match the manifest")
            import onnxruntime as ort  # lazy: the API process never needs it

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = self._threads
            sess = ort.InferenceSession(
                str(self._dir / name), opts, providers=["CPUExecutionProvider"]
            )
            text = np.load(self._dir / "text_embeddings.npy")
            text = text / np.linalg.norm(text, axis=1, keepdims=True)
            cfg = json.loads((self._dir / "preprocessor_config.json").read_text())
            self._state = (sess, text, cfg, float(np.exp(manifest["logit_scale_log"])))
        except Exception:  # no model, bad hash, corrupt file: degrade to "no suggestions"
            logger.exception("SigLIP2 model not loaded from %s", self._dir)
            self._failed = True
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
