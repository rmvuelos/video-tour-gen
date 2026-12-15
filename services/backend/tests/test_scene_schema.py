"""Fixtures vs shared/scene/scene.schema.json: valid pass, each invalid fails at its path."""

import copy
import json
import os
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator

_REPO_SHARED = Path(__file__).resolve().parents[3] / "shared"
# In the container /shared is a mount (same override as limits.py); in the repo it is ../../shared.
SCENE_DIR = (
    Path(os.environ["INPUT_LIMITS_PATH"]).parent
    if "INPUT_LIMITS_PATH" in os.environ
    else _REPO_SHARED
) / "scene"
FIXTURES = SCENE_DIR / "fixtures"

schema = json.loads((SCENE_DIR / "scene.schema.json").read_text(encoding="utf-8"))
validator = Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


def load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def error_paths(doc: Any) -> set[str]:
    return {"".join(f"/{p}" for p in e.absolute_path) for e in validator.iter_errors(doc)}


def related(error_path: str, expected: str) -> bool:
    """Ancestor or descendant, by whole segments (see fixtures/README.md)."""
    a, b = error_path.split("/")[1:], expected.split("/")[1:]
    n = min(len(a), len(b))
    return a[:n] == b[:n]


def walk(doc: Any, pointer: str) -> tuple[Any, str]:
    """Return (parent, last token) of an RFC 6901 pointer; list tokens become ints."""
    tokens = [t.replace("~1", "/").replace("~0", "~") for t in pointer.split("/")[1:]]
    parent = doc
    for token in tokens[:-1]:
        parent = parent[int(token)] if isinstance(parent, list) else parent[token]
    return parent, tokens[-1]


def apply_patch(doc: Any, patch: list[dict[str, Any]]) -> Any:
    """Minimal RFC 6902: add, remove and replace (all the corpus needs)."""
    out = copy.deepcopy(doc)
    for op in patch:
        parent, key = walk(out, op["path"])
        if isinstance(parent, list):
            if op["op"] == "add":
                parent.append(op["value"]) if key == "-" else parent.insert(int(key), op["value"])
            elif op["op"] == "remove":
                del parent[int(key)]
            else:
                parent[int(key)] = op["value"]
        elif op["op"] == "remove":
            del parent[key]
        else:
            if op["op"] == "replace":
                assert key in parent, f"replace of a missing key: {op['path']}"
            parent[key] = op["value"]
    return out


VALID = sorted((FIXTURES / "valid").glob("*.json"))
INVALID = sorted((FIXTURES / "invalid").glob("*.json"))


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
