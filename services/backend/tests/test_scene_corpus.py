"""pydantic models vs the shared corpus and vs scene.schema.json (same verdicts, same paths)."""

from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from app.scene.models import Scene
from tests.scene_corpus import (
    FIXTURES,
    INVALID,
    VALID,
    apply_patch,
    error_paths,
    load,
    related,
    schema,
)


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
    schema_paths = error_paths(doc)
    assert any(related(p, case["expectedPath"]) for p in schema_paths), (
        f"jsonschema: {case['expectedPath']!r} unrelated to {sorted(schema_paths)}"
    )


def _null_patches(node: Any, doc: Any, pointer: str, defs: dict[str, Any]) -> list[str]:
    """Pointers of every optional property, in `doc`, whose schema does not accept null."""
    while "$ref" in node or "anyOf" in node:
        if "anyOf" in node:  # nullable wrapper: follow the non-null branch
            node = next(b for b in node["anyOf"] if b.get("type") != "null")
        else:
            node = defs[node["$ref"].rsplit("/", 1)[-1]]
    out: list[str] = []
    if isinstance(doc, list) and "items" in node:
        for i, item in enumerate(doc):
            out += _null_patches(node["items"], item, f"{pointer}/{i}", defs)
    elif isinstance(doc, dict):
        for name, child in node.get("properties", {}).items():
            if name not in node.get("required", []):
                out.append(f"{pointer}/{name}")  # the schema never lists null for these
            if name in doc:
                out += _null_patches(child, doc[name], f"{pointer}/{name}", defs)
    return out


NULL_CASES = [
    (path, pointer)
    for path in VALID
    for pointer in _null_patches(schema, load(path), "", schema["$defs"])
]


def test_null_cases_are_generated_from_the_schema() -> None:
    pointers = {p for _, p in NULL_CASES}
    assert "/plan/calibration/areaM2" in pointers
    assert "/photos/0/pose/hfovDeg" in pointers
    assert len(NULL_CASES) > 20


@pytest.mark.parametrize(("path", "pointer"), NULL_CASES, ids=lambda v: getattr(v, "name", v))
def test_explicit_null_on_optional_field_is_rejected_like_the_schema(
    path: Path, pointer: str
) -> None:
    doc = apply_patch(load(path), [{"op": "add", "path": pointer, "value": None}])
    assert error_paths(doc)
    assert pydantic_paths(doc)


def test_snake_case_names_are_rejected_like_the_schema() -> None:
    doc = load(FIXTURES / "valid" / "small-flat.json")
    doc["schema_version"] = doc.pop("schemaVersion")
    assert error_paths(doc)
    assert pydantic_paths(doc)
