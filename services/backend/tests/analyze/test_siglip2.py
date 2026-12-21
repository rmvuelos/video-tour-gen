import hashlib
import io
import json
import os
import re
import subprocess
import sys
import types
from pathlib import Path
from typing import Any, get_args

import numpy as np
import pytest
from celery.exceptions import SoftTimeLimitExceeded
from PIL import Image

from app.analyze import prompts
from app.analyze.classifier import HINT_TYPES, check_model_config, create_classifier
from app.analyze.siglip2 import MAX_ATTEMPTS, RETRY_AFTER_S, SigLIP2Classifier, logits, preprocess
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


def test_logits_are_the_scaled_cosines_in_the_order_of_the_hint_types() -> None:
    text = np.eye(4, 8, dtype=np.float32)
    embed = np.array([0, 0, 3, 0, 0, 0, 0, 1], dtype=np.float32)

    out = logits(embed, text, logit_scale=10.0)

    assert out.index(max(out)) == 2 and out[2] == pytest.approx(10 * 3 / np.sqrt(10))
    assert np.allclose(out, logits(embed * 7, text, 10.0))  # cosine: the norm does not matter


def test_the_hint_types_are_the_rows_of_the_text_embeddings() -> None:
    assert HINT_TYPES == prompts.TYPES


def test_the_model_id_names_the_repo_and_revision_within_the_column() -> None:
    m = json.loads(MANIFEST.read_text())

    model_id = SigLIP2Classifier(MANIFEST.parent).model_id

    assert model_id == f"{m['repo']}@{m['revision']}" and len(model_id) <= 100


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _model_dir(tmp_path: Path) -> Path:
    (tmp_path / "vision.onnx").write_bytes(b"fake weights")
    np.save(tmp_path / "text_embeddings.npy", np.eye(len(prompts.TYPES), dtype=np.float32))
    (tmp_path / "preprocessor_config.json").write_text(json.dumps(CFG))
    names = ("vision.onnx", "text_embeddings.npy", "preprocessor_config.json")
    (tmp_path / "MANIFEST.json").write_text(
        json.dumps(
            {
                "runtime": "onnx/vision.onnx",
                "artifacts": {n: _sha(tmp_path / n) for n in names},
                "logit_scale_log": 0.0,
            }
        )
    )
    return tmp_path


@pytest.mark.parametrize("name", ["vision.onnx", "text_embeddings.npy", "preprocessor_config.json"])
def test_a_tampered_artifact_does_not_load_and_is_never_retried(
    tmp_path: Path, caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    model_dir = _model_dir(tmp_path)
    (model_dir / name).write_bytes(b"tampered")
    clf = SigLIP2Classifier(model_dir)

    assert clf.classify(_png((1, 2, 3))) is None
    assert "does not match the manifest" in caplog.text
    monkeypatch.setattr("app.analyze.siglip2.time.monotonic", lambda: 1e12)
    caplog.clear()
    assert clf.classify(_png((1, 2, 3))) is None
    assert caplog.text == ""  # not even tried again


def test_a_missing_model_is_retried_a_bounded_number_of_times(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    clock = [0.0]
    monkeypatch.setattr("app.analyze.siglip2.time.monotonic", lambda: clock[0])
    clf = SigLIP2Classifier(tmp_path / "nope")
    img = _png((1, 2, 3))

    assert clf.classify(img) is None and clf.classify(img) is None  # second call: too soon
    assert caplog.text.count("not loaded") == 1
    for _ in range(5):
        clock[0] += RETRY_AFTER_S
        clf.classify(img)
    assert caplog.text.count("not loaded") == MAX_ATTEMPTS
    assert caplog.text.count("gave up after 3 attempts") == 1  # said once, at the end
    assert clf._permanent and clf._attempts == MAX_ATTEMPTS  # and it stays so


def test_a_transient_failure_recovers_when_the_model_appears(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = [0.0]
    monkeypatch.setattr("app.analyze.siglip2.time.monotonic", lambda: clock[0])
    clf = SigLIP2Classifier(tmp_path)
    assert clf.classify(_png((1, 2, 3))) is None
    _model_dir(tmp_path)
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort())
    clock[0] += RETRY_AFTER_S

    assert clf.classify(_png((1, 2, 3))) is not None


def test_preprocess_refuses_more_pixels_than_the_ingest_allows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("app.analyze.siglip2.MAX_IMAGE_PIXELS", 100)

    with pytest.raises(ValueError, match="pixel limit"):
        preprocess(_png((1, 2, 3), size=(11, 10)), CFG)


def _fake_ort(dim: int = len(prompts.TYPES)) -> Any:
    """A stand-in for onnxruntime; `.built` lists the (path, options) of every session made."""
    kitchen = prompts.TYPES.index("kitchen")
    built: list[tuple[str, Any]] = []

    class FakeSession:
        def __init__(self, path: str, opts: Any, providers: list[str]) -> None:
            built.append((path, opts))

        def get_outputs(self) -> list[Any]:
            return [types.SimpleNamespace(name="pooler_output", shape=["batch", dim])]

        def run(self, names: list[str], feed: dict[str, np.ndarray]) -> list[np.ndarray]:
            assert names == ["pooler_output"] and feed["pixel_values"].shape == (1, 3, 224, 224)
            emb = np.zeros((1, dim), dtype=np.float32)
            emb[0, kitchen] = 1.0
            return [emb]

    return types.SimpleNamespace(
        SessionOptions=lambda: types.SimpleNamespace(), InferenceSession=FakeSession, built=built
    )


def test_classify_returns_the_best_type_with_two_decimals(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort())

    result = SigLIP2Classifier(_model_dir(tmp_path)).classify(_png((9, 9, 9)))

    assert result is not None and result[0] == "kitchen"
    assert 0.1 < result[1] <= 1 and result[1] == round(result[1], 2)


def test_the_jobs_time_limit_is_not_swallowed_by_the_load(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    clf = SigLIP2Classifier(tmp_path)

    def limit(hashes: bool) -> None:
        raise SoftTimeLimitExceeded

    monkeypatch.setattr(clf, "_verified", limit)

    with pytest.raises(SoftTimeLimitExceeded):
        clf.classify(_png((1, 2, 3)))


def test_the_factory_builds_the_classifier_from_the_model_dir(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("app.analyze.siglip2.MODEL_DIR", _model_dir(tmp_path))
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort())
    monkeypatch.setenv("WITH_MODEL", "1")

    check_model_config()
    clf = create_classifier()

    assert isinstance(clf, SigLIP2Classifier)
    result = clf.classify(_png((9, 9, 9)))
    assert result is not None and result[0] == "kitchen"


def test_the_worker_check_refuses_a_missing_or_tampered_model(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort())
    monkeypatch.setenv("WITH_MODEL", "1")
    monkeypatch.setattr("app.analyze.siglip2.MODEL_DIR", tmp_path / "none")
    with pytest.raises(RuntimeError, match="WITH_MODEL"):
        check_model_config()
    with pytest.raises(RuntimeError, match="WITH_MODEL"):
        create_classifier()

    model_dir = _model_dir(tmp_path)
    monkeypatch.setattr("app.analyze.siglip2.MODEL_DIR", model_dir)
    (model_dir / "vision.onnx").write_bytes(b"tampered")
    with pytest.raises(RuntimeError, match="does not match"):
        check_model_config()


def test_the_session_is_built_once_with_one_thread(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = _fake_ort()
    monkeypatch.setitem(sys.modules, "onnxruntime", fake)
    clf = SigLIP2Classifier(_model_dir(tmp_path))

    results = [clf.classify(_png((9, 9, 9))) for _ in range(5)]

    assert all(r is not None for r in results)
    assert len(fake.built) == 1
    assert fake.built[0][1].intra_op_num_threads == 1
    assert fake.built[0][1].enable_cpu_mem_arena is False


def test_a_tower_that_does_not_match_the_text_embeddings_is_refused_for_good(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort(dim=99))
    clf = SigLIP2Classifier(_model_dir(tmp_path))

    assert clf.classify(_png((9, 9, 9))) is None
    assert "tower outputs 99 dims" in caplog.text
    assert clf._permanent


def test_text_embeddings_with_the_wrong_rows_fail_the_worker_check(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setitem(sys.modules, "onnxruntime", _fake_ort())
    model_dir = _model_dir(tmp_path)
    np.save(model_dir / "text_embeddings.npy", np.eye(3, dtype=np.float32))
    manifest = json.loads((model_dir / "MANIFEST.json").read_text())
    manifest["artifacts"]["text_embeddings.npy"] = _sha(model_dir / "text_embeddings.npy")
    (model_dir / "MANIFEST.json").write_text(json.dumps(manifest))

    monkeypatch.setattr("app.analyze.siglip2.MODEL_DIR", model_dir)
    monkeypatch.setenv("WITH_MODEL", "1")

    with pytest.raises(RuntimeError, match="need \\(10, D\\)"):
        check_model_config()


def test_without_the_model_nothing_heavy_is_imported() -> None:
    code = (
        "import sys\n"
        "from app.analyze.classifier import check_model_config, create_classifier\n"
        "check_model_config()\n"
        "assert create_classifier() is None\n"
        "assert 'app.analyze.siglip2' not in sys.modules and 'onnxruntime' not in sys.modules\n"
    )
    env = {**os.environ, "WITH_MODEL": "0"}

    done = subprocess.run(
        [sys.executable, "-c", code], cwd=Path(__file__).parents[2], env=env, capture_output=True
    )

    assert done.returncode == 0, done.stderr.decode()
