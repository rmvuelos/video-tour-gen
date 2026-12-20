"""Needs the real model: run by hand inside the image built with WITH_MODEL=1 (not in CI):

    docker compose run --rm worker pytest -m model tests/analyze/test_siglip2_real.py

kitchen.jpg: "Blue white kitchen interior" (Unsplash), CC0, from the Wikimedia Commons file
Blue_white_kitchen_interior_(Unsplash).jpg, resized to 960 px.
"""

from pathlib import Path

import pytest

from app.analyze.siglip2 import MODEL_DIR, SigLIP2Classifier

pytestmark = pytest.mark.model


@pytest.mark.skipif(not MODEL_DIR.exists(), reason="no model in this image (WITH_MODEL=0)")
def test_a_kitchen_photo_is_a_kitchen() -> None:
    result = SigLIP2Classifier().classify((Path(__file__).parent / "kitchen.jpg").read_bytes())

    assert result is not None
    assert result[0] == "kitchen", result
