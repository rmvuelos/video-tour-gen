"""pydantic models vs the shared corpus and vs scene.schema.json (same verdicts, same paths)."""

from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.scene.models import Scene
from tests.scene_corpus import FIXTURES, INVALID, VALID, apply_patch, error_paths, load, related


def pointer(loc: tuple[int | str, ...]) -> str:
    return "".join(f"/{p}" for p in loc)


def pydantic_paths(doc: Any) -> set[str]:
    try:
        Scene.model_validate(doc)
    except ValidationError as exc:
        return {pointer(e["loc"]) for e in exc.errors()}
    return set()


@pytest.mark.parametrize("path", VALID, ids=lambda p: p.name)
def test_valid_fixture_passes(path: Path) -> None:
    assert pydantic_paths(load(path)) == set()


@pytest.mark.parametrize("path", INVALID, ids=lambda p: p.name)
def test_invalid_fixture_fails_at_expected_path(path: Path) -> None:
    case = load(path)
    doc = apply_patch(load(FIXTURES / case["base"]), case["patch"])
    paths = pydantic_paths(doc)
    assert any(related(p, case["expectedPath"]) for p in paths), (
        f"{case['expectedPath']!r} unrelated to {sorted(paths)}"
    )
    assert error_paths(doc), "jsonschema must reject it too"


@pytest.mark.parametrize(
    "patch",
    [
        [{"op": "add", "path": "/plan/calibration/areaM2", "value": None}],
        [{"op": "add", "path": "/levels/0/walls/0/heightM", "value": None}],
        [{"op": "add", "path": "/levels/0/rooms/0/floorMaterialId", "value": None}],
        [{"op": "add", "path": "/photos/0/pose/hfovDeg", "value": None}],
        [{"op": "add", "path": "/levels/0/walls/0/prov/method", "value": None}],
    ],
)
def test_explicit_null_on_optional_field_is_rejected_like_the_schema(
    patch: list[dict[str, Any]],
) -> None:
    doc = apply_patch(load(FIXTURES / "valid" / "small-flat.json"), patch)
    assert error_paths(doc)
    assert pydantic_paths(doc)


def test_snake_case_names_are_rejected_like_the_schema() -> None:
    doc = load(FIXTURES / "valid" / "small-flat.json")
    doc["schema_version"] = doc.pop("schemaVersion")
    assert error_paths(doc)
    assert pydantic_paths(doc)
