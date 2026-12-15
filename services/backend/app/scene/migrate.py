"""Migration on read (escena-canonica §2): stored scenes are never rewritten; the backend
upgrades them when it reads them. MINOR bumps only add optional fields, so only a MAJOR bump
needs a step. With a single schema version the table is empty: it is the extension point."""

import re
from collections.abc import Callable, Mapping
from typing import Any

CURRENT_SCHEMA_VERSION = "0.1.0"
SEMVER = re.compile(r"([0-9]{1,9})\.[0-9]{1,9}\.[0-9]{1,9}")  # bounded: int() never blows up

Step = Callable[[dict[str, Any]], dict[str, Any]]
# source MAJOR (as text) -> pure function that returns the scene at the next MAJOR.
MIGRATIONS: Mapping[str, Step] = {}


class UnsupportedSchemaVersion(Exception):
    """The stored scene has a version this code cannot read (corrupt row or a newer writer)."""


def _major(version: object) -> int:
    match = SEMVER.fullmatch(version) if isinstance(version, str) else None
    if match is None:
        raise UnsupportedSchemaVersion("unreadable schemaVersion")
    return int(match.group(1))


def migrate_scene(
    data: dict[str, Any],
    *,
    current: str = CURRENT_SCHEMA_VERSION,
    migrations: Mapping[str, Step] = MIGRATIONS,
) -> tuple[str, dict[str, Any]]:
    """The scene at `current` and that version, never touching `data`."""
    target = _major(current)
    version = data.get("schemaVersion")
    major = _major(version)
    if major > target:
        raise UnsupportedSchemaVersion("schemaVersion is newer than this server")
    if major == target:  # older MINORs read as they are (only optionals were added)
        return str(version), data
    out = data
    while major < target:
        step = migrations.get(str(major))
        if step is None:
            raise UnsupportedSchemaVersion(f"no migration from MAJOR {major}")
        out = step(out)
        major = _major(out.get("schemaVersion"))
    return str(out["schemaVersion"]), out
