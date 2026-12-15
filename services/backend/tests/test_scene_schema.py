"""Fixtures vs shared/scene/scene.schema.json: valid pass, each invalid fails at its path."""

from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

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


def test_schema_is_itself_valid() -> None:
    Draft202012Validator.check_schema(schema)


def test_corpus_is_present() -> None:
    assert {p.name for p in VALID} >= {"small-flat.json", "canvas-minimal.json", "edge-cases.json"}
    assert len(INVALID) >= 40


@pytest.mark.parametrize("path", VALID, ids=lambda p: p.name)
def test_valid_fixture_passes(path: Path) -> None:
    assert error_paths(load(path)) == set()


@pytest.mark.parametrize("path", INVALID, ids=lambda p: p.name)
def test_invalid_fixture_fails_at_expected_path(path: Path) -> None:
    case = load(path)
    base = load(FIXTURES / case["base"])
    assert error_paths(base) == set(), "the base fixture must be valid"
    paths = error_paths(apply_patch(base, case["patch"]))
    assert any(related(p, case["expectedPath"]) for p in paths), (
        f"{case['expectedPath']!r} unrelated to {sorted(paths)}"
    )
