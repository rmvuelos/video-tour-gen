"""Shared scene corpus helpers: paths, schema, fixtures and the RFC 6902 subset they use."""

import copy
import json
import os
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

# In the container /shared is a mount (same override as limits.py); in the repo it is ../../shared.
_LIMITS = os.environ.get("INPUT_LIMITS_PATH")
SCENE_DIR = (
    Path(_LIMITS).parent if _LIMITS else Path(__file__).resolve().parents[3] / "shared"
) / "scene"
FIXTURES = SCENE_DIR / "fixtures"

schema = json.loads((SCENE_DIR / "scene.schema.json").read_text(encoding="utf-8"))
validator = Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


def load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def error_paths(doc: Any) -> set[str]:
    """Paths of every error; a missing required key is reported on the key, not on its parent."""
    out: set[str] = set()
    for e in validator.iter_errors(doc):
        base = "".join(f"/{p}" for p in e.absolute_path)
        if e.validator == "required":
            out |= {f"{base}/{n}" for n in e.validator_value if n not in e.instance}
        else:
            out.add(base)
    return out


def related(error_path: str, expected: str) -> bool:
    """Ancestor or descendant, by whole segments (see fixtures/README.md)."""
    if error_path == "" or expected == "":  # the root only relates to the root
        return error_path == expected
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
