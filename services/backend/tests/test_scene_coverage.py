"""Guard against drift: the pydantic models and the schema declare the same shape and limits.

Compared: property paths, `required`, `enum`/`const` and the per-node keywords in `_KEYWORDS`
(ranges, lengths, pattern, item counts, additionalProperties, type). The conditionals (`Prov` confidence rules, calibration
`reference`/`areaM2`) are `if/then` in JSON Schema and `model_validator`s in pydantic: they have
no counterpart in `model_json_schema()`, so the corpus (test_scene_corpus.py) is what covers them.
"""

from typing import Any

from app.scene.models import Scene
from tests.scene_corpus import schema


_KEYWORDS = (
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "minLength",
    "maxLength",
    "pattern",
    "minItems",
    "maxItems",
    "additionalProperties",
    "type",
)


def _resolve(node: dict[str, Any], defs: dict[str, Any]) -> dict[str, Any]:
    while "$ref" in node:
        name = node["$ref"].rsplit("/", 1)[-1]
        assert name in defs, f"unresolved $ref {node['$ref']}"
        node = defs[name]
    return node


def _walk(
    node: dict[str, Any], defs: dict[str, Any], prefix: str, out: dict[str, set[Any]]
) -> None:
    node = _resolve(node, defs)
    for branch in node.get("anyOf", []):  # nullable / optional wrappers
        if branch.get("type") != "null":
            _walk(branch, defs, prefix, out)
    if "const" in node:
        out["enum"].add((prefix, (node["const"],)))
    if "enum" in node:
        out["enum"].add((prefix, tuple(sorted(node["enum"]))))
    # pydantic adds "type" next to const/enum, the schema does not: it is not a limit there
    skip_type = "const" in node or "enum" in node
    for key in _KEYWORDS:
        if key in node and not (key == "type" and skip_type):
            out["limits"].add((prefix, key, node[key]))
    if "items" in node:
        _walk(node["items"], defs, f"{prefix}[]", out)
    for name, child in node.get("properties", {}).items():
        out["props"].add(f"{prefix}.{name}")
        _walk(child, defs, f"{prefix}.{name}", out)
    for name in node.get("required", []):
        out["required"].add(f"{prefix}.{name}")


def _collect(doc: dict[str, Any]) -> dict[str, set[Any]]:
    out: dict[str, set[Any]] = {"props": set(), "required": set(), "enum": set(), "limits": set()}
    _walk(doc, doc.get("$defs", {}), "", out)
    return out


def test_models_match_schema_shape_and_limits() -> None:
    ours = _collect(Scene.model_json_schema(by_alias=True))
    source = _collect(schema)
    assert source["props"], "walker found nothing in the source schema"
    for kind in ("props", "required", "enum", "limits"):
        assert ours[kind] == source[kind], (
            f"{kind}: only in models {sorted(ours[kind] - source[kind], key=str)}, "
            f"only in schema {sorted(source[kind] - ours[kind], key=str)}"
        )
