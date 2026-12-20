import hashlib
import io
import json
import re
import sys
import types
from pathlib import Path
from typing import Any, get_args

import numpy as np
import pytest
from PIL import Image

from app.analyze import prompts
from app.analyze.siglip2 import SigLIP2Classifier, preprocess, scores
from app.scene.models import RoomType

CFG = {
    "size": {"height": 224, "width": 224},
    "image_mean": [0.5, 0.5, 0.5],
    "image_std": [0.5, 0.5, 0.5],
    "rescale_factor": 1 / 255,
    "resample": 2,
}
MANIFEST = Path(__file__).parents[2] / "model" / "MANIFEST.json"


def _png(color: tuple[int, ...], mode: str = "RGB", size: tuple[int, int] = (300, 200)) -> bytes:
    buf = io.BytesIO()
    Image.new(mode, size, color).save(buf, "PNG")
    return buf.getvalue()


def test_types_are_the_room_types_but_other() -> None:
    assert set(prompts.TYPES) == set(get_args(RoomType)) - {"other"}
    assert all("{}" in t for t in prompts.TEMPLATES) and len(prompts.TEMPLATES) == 3


def test_manifest_pins_every_file_and_the_license() -> None:
    m = json.loads(MANIFEST.read_text())
    assert m["license"] == "Apache-2.0" and re.fullmatch(r"[0-9a-f]{40}", m["revision"])
    assert m["runtime"] in [f["path"] for f in m["files"]]
    assert all(re.fullmatch(r"[0-9a-f]{64}", f["sha256"]) for f in m["files"])


def test_preprocess_matches_the_config_on_a_synthetic_image() -> None:
    x = preprocess(_png((255, 0, 128)), CFG)

    assert x.shape == (1, 3, 224, 224) and x.dtype == np.float32
    assert np.allclose(x[0, 0], 1.0) and np.allclose(x[0, 1], -1.0)
    assert np.allclose(x[0, 2], (128 / 255 - 0.5) / 0.5, atol=1e-6)


def test_preprocess_stretches_without_cropping_and_converts_to_rgb() -> None:
    img = Image.new("L", (400, 100), 0)
    img.paste(255, (200, 0, 400, 100))  # right half white
    buf = io.BytesIO()
    img.save(buf, "PNG")

    x = preprocess(buf.getvalue(), CFG)

    assert x[0, 0, 100, 5] == -1.0 and x[0, 0, 100, 218] == 1.0
    assert preprocess(_png((10, 20, 30, 40), "RGBA"), CFG).shape == (1, 3, 224, 224)


def test_scores_is_a_softmax_over_the_types_of_the_scaled_cosine() -> None:
    text = np.eye(4, 8, dtype=np.float32)
    embed = np.array([0, 0, 3, 0, 0, 0, 0, 1], dtype=np.float32)

    p = scores(embed, text, logit_scale=10.0)

    assert p.sum() == pytest.approx(1.0) and int(p.argmax()) == 2
    assert np.allclose(p, scores(embed * 7, text, 10.0))  # cosine: the norm does not matter


def _model_dir(tmp_path: Path, sha: str | None = None) -> tuple[Path, Path]:
    onnx = tmp_path / "vision.onnx"
    onnx.write_bytes(b"fake weights")
    manifest = tmp_path / "MANIFEST.json"
    manifest.write_text(
        json.dumps(
            {
                "runtime": "onnx/vision.onnx",
                "files": {"onnx/vision.onnx": sha or hashlib.sha256(b"fake weights").hexdigest()},
                "logit_scale_log": 0.0,
            }
        )
    )
    text = np.eye(len(prompts.TYPES), dtype=np.float32)
    np.save(tmp_path / "text_embeddings.npy", text)
    (tmp_path / "preprocessor_config.json").write_text(json.dumps(CFG))
    return tmp_path, manifest


def test_a_wrong_sha256_does_not_load_and_is_logged(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    model_dir, manifest = _model_dir(tmp_path, sha="0" * 64)

    assert SigLIP2Classifier(model_dir, manifest).classify(_png((1, 2, 3))) is None
    assert "does not match the manifest" in caplog.text


def test_a_missing_model_degrades_to_none(tmp_path: Path) -> None:
    clf = SigLIP2Classifier(tmp_path / "nope", MANIFEST)

    assert clf.classify(_png((1, 2, 3))) is None
    assert clf.classify(_png((1, 2, 3))) is None  # the failure is remembered, not retried


def test_classify_returns_the_best_type_with_two_decimals(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_dir, manifest = _model_dir(tmp_path)
    kitchen = prompts.TYPES.index("kitchen")

    class FakeSession:
        def __init__(self, path: str, opts: Any, providers: list[str]) -> None:
            pass

        def run(self, names: list[str], feed: dict[str, np.ndarray]) -> list[np.ndarray]:
            assert names == ["pooler_output"] and feed["pixel_values"].shape == (1, 3, 224, 224)
            emb = np.zeros((1, len(prompts.TYPES)), dtype=np.float32)
            emb[0, kitchen] = 1.0
            return [emb]

    fake = types.SimpleNamespace(
        SessionOptions=lambda: types.SimpleNamespace(), InferenceSession=FakeSession
    )
    monkeypatch.setitem(sys.modules, "onnxruntime", fake)

    result = SigLIP2Classifier(model_dir, manifest).classify(_png((9, 9, 9)))

    assert result is not None and result[0] == "kitchen"
    assert 0.1 < result[1] <= 1 and result[1] == round(result[1], 2)
