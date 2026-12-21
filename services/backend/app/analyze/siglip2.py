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
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from celery.exceptions import SoftTimeLimitExceeded
from PIL import Image

from app.analyze.classifier import HINT_TYPES, pick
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


def logits(embed: np.ndarray, text: np.ndarray, logit_scale: float) -> list[float]:
    """logit_scale * cos per type, in HINT_TYPES order (the constant logit bias cancels in pick)."""
    emb = embed / np.linalg.norm(embed)
    return [float(x) for x in logit_scale * (text @ emb)]


def _model_id(manifest_path: Path) -> str:
    try:
        m = json.loads(manifest_path.read_text())
        return f"{m['repo']}@{m['revision']}"  # 90 chars: the column allows 100
    except Exception:  # no model: classify returns None and nobody reads the id
        return "siglip2"


class _Refused(Exception):
    """The model cannot be used as it is (wrong sha256, wrong shapes): permanent, never retried."""


@dataclass(frozen=True)
class _Loaded:
    session: Any
    text: np.ndarray  # (len(HINT_TYPES), D), rows unit length
    cfg: dict[str, Any]
    scale: float


def _expect_sha(name: str, actual: str, artifacts: dict[str, str]) -> None:
    if actual != artifacts[name]:
        raise _Refused(f"sha256 of {name} does not match the manifest")


class SigLIP2Classifier:
    def __init__(
        self, model_dir: Path | None = None, manifest_path: Path | None = None, threads: int = 1
    ) -> None:
        self._dir, self._threads = model_dir or MODEL_DIR, threads
        self._manifest_path = manifest_path or self._dir / "MANIFEST.json"
        self.model_id = _model_id(self._manifest_path)  # stored with every hint
        self._state: _Loaded | None = None
        self._attempts, self._retry_at, self._permanent = 0, 0.0, False

    def _small(self, name: str, artifacts: dict[str, str], hashes: bool) -> bytes:
        data = (self._dir / name).read_bytes()
        if hashes:
            _expect_sha(name, hashlib.sha256(data).hexdigest(), artifacts)
        return data

    def _verified(self, hashes: bool) -> tuple[dict[str, Any], str, np.ndarray, dict[str, Any]]:
        manifest = json.loads(self._manifest_path.read_text())
        artifacts: dict[str, str] = manifest["artifacts"]
        name = Path(manifest["runtime"]).name
        if hashes:
            _expect_sha(name, sha256_of(self._dir / name), artifacts)
        elif not (self._dir / name).is_file():
            raise FileNotFoundError(name)
        text = np.load(io.BytesIO(self._small("text_embeddings.npy", artifacts, hashes)))
        if text.ndim != 2 or text.shape[0] != len(HINT_TYPES):
            raise _Refused(f"text embeddings are {text.shape}, need ({len(HINT_TYPES)}, D)")
        cfg = json.loads(self._small("preprocessor_config.json", artifacts, hashes))
        return manifest, name, text, cfg

    def verify(self, hashes: bool = True) -> None:
        """Raises when the model cannot be used (worker start: fail fast). hashes=False only checks
        that the files are there; the load still checks them."""
        self._verified(hashes)
        import onnxruntime  # noqa: F401  # the runtime must import, too

    def _load(self) -> bool:
        if self._state or self._permanent or time.monotonic() < self._retry_at:
            return self._state is not None
        self._attempts += 1
        try:
            manifest, name, text, cfg = self._verified(hashes=True)
            import onnxruntime as ort  # lazy: the API process never needs it

            opts = ort.SessionOptions()
            opts.intra_op_num_threads = self._threads
            opts.enable_cpu_mem_arena = False  # -15 MB peak RSS, same speed (measured)
            sess = ort.InferenceSession(
                str(self._dir / name), opts, providers=["CPUExecutionProvider"]
            )
            dim = next(o.shape[-1] for o in sess.get_outputs() if o.name == "pooler_output")
            if isinstance(dim, int) and dim != text.shape[1]:
                raise _Refused(f"the tower outputs {dim} dims, the text embeddings {text.shape[1]}")
            text = text / np.linalg.norm(text, axis=1, keepdims=True)
            self._state = _Loaded(sess, text, cfg, float(np.exp(manifest["logit_scale_log"])))
        except SoftTimeLimitExceeded:  # the job's time limit, not a model failure
            raise
        except _Refused:
            logger.exception("SigLIP2 model refused from %s", self._dir)
            self._permanent = True
        except Exception:  # no model, corrupt or unreadable file: degrade to "no suggestions"
            logger.exception("SigLIP2 model not loaded from %s", self._dir)
            self._retry_at = time.monotonic() + RETRY_AFTER_S
            if self._attempts >= MAX_ATTEMPTS:
                self._permanent = True
                logger.error(
                    "SigLIP2 gave up after %d attempts: this process makes no room hints "
                    "until Celery recycles it",
                    self._attempts,
                )
        return self._state is not None

    def warm_up(self) -> None:
        """Loads the session now (worker process start) instead of on the first photo."""
        self._load()

    def classify(self, image: bytes) -> tuple[RoomType, float] | None:
        if not self._load() or self._state is None:
            return None
        st = self._state
        (pooled,) = st.session.run(["pooler_output"], {"pixel_values": preprocess(image, st.cfg)})
        return pick(logits(pooled[0], st.text, st.scale), HINT_TYPES)
