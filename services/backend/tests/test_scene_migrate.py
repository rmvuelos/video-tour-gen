import pytest

from app.scene.migrate import CURRENT_SCHEMA_VERSION, UnsupportedSchemaVersion, migrate_scene


def test_current_version_is_returned_untouched() -> None:
    data = {"schemaVersion": CURRENT_SCHEMA_VERSION, "levels": []}

    assert migrate_scene(data) == (CURRENT_SCHEMA_VERSION, data)


def test_older_major_runs_each_step_in_order() -> None:
    steps = {
        "0": lambda d: {**d, "schemaVersion": "1.0.0", "a": 1},
        "1": lambda d: {**d, "schemaVersion": "2.0.0", "b": 2},
    }

    version, data = migrate_scene({"schemaVersion": "0.9.0"}, current="2.0.0", migrations=steps)

    assert version == "2.0.0"
    assert data == {"schemaVersion": "2.0.0", "a": 1, "b": 2}


def test_input_is_not_mutated() -> None:
    original = {"schemaVersion": "0.9.0"}

    migrate_scene(
        original, current="1.0.0", migrations={"0": lambda d: {**d, "schemaVersion": "1.0.0"}}
    )

    assert original == {"schemaVersion": "0.9.0"}


@pytest.mark.parametrize("version", ["9.0.0", "garbage", "", None, 3])
def test_unknown_or_future_version_is_rejected(version: object) -> None:
    with pytest.raises(UnsupportedSchemaVersion):
        migrate_scene({"schemaVersion": version})


def test_missing_migration_step_is_rejected() -> None:
    with pytest.raises(UnsupportedSchemaVersion):
        migrate_scene({"schemaVersion": "0.9.0"}, current="1.0.0", migrations={})


@pytest.mark.parametrize("version", ["0.1.0\n", "9" * 5000 + ".0.0", "\u0663.0.0", "0.1", " 0.1.0"])
def test_malformed_or_huge_versions_are_unsupported_not_a_crash(version: str) -> None:
    with pytest.raises(UnsupportedSchemaVersion):
        migrate_scene({"schemaVersion": version})
