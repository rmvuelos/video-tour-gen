"""Semantic rules (validate_scene), approval rules (D-30) and warnings."""

import copy
from collections.abc import Callable
from typing import Any

import pytest

from app.scene.models import Scene
from app.scene.validation import Issue, approval_issues, scene_warnings, validate_scene
from tests.scene_corpus import FIXTURES, VALID, load

Mutation = Callable[[dict[str, Any]], None]
FLAT: dict[str, Any] = load(FIXTURES / "valid" / "small-flat.json")
LEVEL = "/levels/0"
REF = {"aPx": [0, 0], "bPx": [100, 0], "lengthM": 1}
CAL_MISMATCH = Issue("/plan/calibration/prov/source", "calibration_prov_mismatch")


def build(mutate: Mutation | None = None) -> Scene:
    doc = copy.deepcopy(FLAT)
    if mutate:
        mutate(doc)
    return Scene.model_validate(doc)


def walls(doc: dict[str, Any]) -> list[dict[str, Any]]:
    return doc["levels"][0]["walls"]  # type: ignore[no-any-return]


def rooms(doc: dict[str, Any]) -> list[dict[str, Any]]:
    return doc["levels"][0]["rooms"]  # type: ignore[no-any-return]


@pytest.mark.parametrize("path", VALID, ids=lambda p: p.name)
def test_valid_fixtures_have_no_semantic_issues(path: Any) -> None:
    assert validate_scene(Scene.model_validate(load(path))) == []


def share_wall_id_with_room(doc: dict[str, Any]) -> None:
    rooms(doc)[0]["id"] = "w_s"
    doc["photos"][0]["roomId"] = "w_s"  # keep the reference valid: one issue only


def set_ids(doc: dict[str, Any], key: str, value: str) -> None:
    doc["levels"][0][key] = value


SEMANTIC_CASES: list[tuple[str, Mutation, Issue]] = [
    (
        "duplicate wall id",
        lambda d: walls(d)[1].update(id="w_s"),
        Issue(f"{LEVEL}/walls/1/id", "duplicate_id"),
    ),
    (
        "id shared across kinds",
        share_wall_id_with_room,
        Issue(f"{LEVEL}/rooms/0/id", "duplicate_id"),
    ),
    (
        "duplicate opening id",
        lambda d: walls(d)[2]["openings"][1].update(id="o_win_living"),
        Issue(f"{LEVEL}/walls/2/openings/1/id", "duplicate_id"),
    ),
    (
        "duplicate photo fileId",
        lambda d: d["photos"][1].update(fileId=d["photos"][0]["fileId"]),
        Issue("/photos/1/fileId", "duplicate_file_id"),
    ),
    (
        "unknown wall material",
        lambda d: set_ids(d, "wallMaterialId", "nope"),
        Issue(f"{LEVEL}/wallMaterialId", "unknown_material"),
    ),
    (
        "unknown floor material",
        lambda d: rooms(d)[0].update(floorMaterialId="nope"),
        Issue(f"{LEVEL}/rooms/0/floorMaterialId", "unknown_material"),
    ),
    (
        "unknown photo room",
        lambda d: d["photos"][0].update(roomId="nope"),
        Issue("/photos/0/roomId", "unknown_room"),
    ),
    (
        "bow-tie polygon",
        lambda d: rooms(d)[0].update(polygon=[[0, 0], [5, 4], [5, 0], [0, 4]]),
        Issue(f"{LEVEL}/rooms/0/polygon", "polygon_not_simple"),
    ),
    (
        "room under 0.5 m2",
        lambda d: rooms(d)[2].update(polygon=[[5, 0], [5.5, 0], [5.5, 0.9], [5, 0.9]]),
        Issue(f"{LEVEL}/rooms/2/polygon", "room_too_small"),
    ),
    (
        "wall under 0.05 m",
        lambda d: walls(d)[5].update(a=[5, 1.6], b=[5.04, 1.6]),
        Issue(f"{LEVEL}/walls/5", "wall_too_short"),
    ),
    (
        "opening sticks out at the start",
        lambda d: walls(d)[0]["openings"][0].update(offsetM=0.3),
        Issue(f"{LEVEL}/walls/0/openings/0/offsetM", "opening_out_of_wall"),
    ),
    (
        "opening sticks out at the end",
        lambda d: walls(d)[0]["openings"][0].update(offsetM=7.8),
        Issue(f"{LEVEL}/walls/0/openings/0/offsetM", "opening_out_of_wall"),
    ),
    (
        "overlapping openings",
        lambda d: walls(d)[2]["openings"][1].update(offsetM=5.0),
        Issue(f"{LEVEL}/walls/2/openings/1/offsetM", "opening_overlap"),
    ),
    (
        "opening taller than the wall",
        lambda d: walls(d)[2]["openings"][0].update(sillM=1.4),
        Issue(f"{LEVEL}/walls/2/openings/0/heightM", "opening_too_tall"),
    ),
    (
        "opening taller than a short wall",
        lambda d: walls(d)[0].update(heightM=2.0),
        Issue(f"{LEVEL}/walls/0/openings/0/heightM", "opening_too_tall"),
    ),
    (
        "area calibration with a default prov",
        lambda d: d["plan"]["calibration"].update(prov={"source": "default"}),
        Issue("/plan/calibration/prov/source", "calibration_prov_mismatch"),
    ),
    (
        "assumed calibration with an estimated prov",
        lambda d: d["plan"]["calibration"].update(
            method="assumed", prov={"source": "estimated", "confidence": 0.9}
        ),
        Issue("/plan/calibration/prov/source", "calibration_prov_mismatch"),
    ),
    (
        "tour start outside every room",
        lambda d: d["tour"]["start"].update(position=[20, 20]),
        Issue("/tour/start/position", "tour_start_outside_room"),
    ),
]


@pytest.mark.parametrize(
    ("mutate", "issue"), [c[1:] for c in SEMANTIC_CASES], ids=[c[0] for c in SEMANTIC_CASES]
)
def test_validate_scene_reports(mutate: Mutation, issue: Issue) -> None:
    assert validate_scene(build(mutate)) == [issue]


def test_area_calibration_confirmed_by_the_user_is_valid_and_approvable() -> None:
    def confirm(d: dict[str, Any]) -> None:
        reviewed(d)
        d["plan"]["calibration"]["prov"] = {"source": "user"}

    scene = build(confirm)
    assert validate_scene(scene) == []
    assert approval_issues(scene) == []


@pytest.mark.parametrize(
    ("method", "source", "extra"),
    [
        ("dimension", "user", {"reference": REF}),
        ("dimension", "detected", {"reference": REF}),
        ("reference", "estimated", {"reference": REF}),
        ("assumed", "user", {}),
    ],
)
def test_calibration_prov_sets_per_method(method: str, source: str, extra: dict[str, Any]) -> None:
    prov: dict[str, Any] = {"source": source}
    if source in ("detected", "estimated"):
        prov["confidence"] = 0.9

    def set_cal(d: dict[str, Any]) -> None:
        d["plan"]["calibration"].update(method=method, prov=prov, **extra)

    expected = [] if (method, source) == ("dimension", "user") else [CAL_MISMATCH]
    assert validate_scene(build(set_cal)) == expected


def test_reference_calibration_needs_a_user_prov() -> None:
    def to_reference(d: dict[str, Any]) -> None:
        d["plan"]["calibration"].update(
            method="reference",
            reference={"aPx": [0, 0], "bPx": [100, 0], "lengthM": 1},
        )

    assert validate_scene(build(to_reference)) == [
        Issue("/plan/calibration/prov/source", "calibration_prov_mismatch")
    ]


def test_tour_start_on_a_room_edge_counts_as_inside() -> None:
    assert validate_scene(build(lambda d: d["tour"]["start"].update(position=[0, 0]))) == []


def test_openings_that_only_touch_do_not_overlap() -> None:
    def touch(d: dict[str, Any]) -> None:
        walls(d)[2]["openings"][1].update(offsetM=4.15)

    assert validate_scene(build(touch)) == []


def test_photo_file_ids_are_checked_only_when_given() -> None:
    scene = build()
    known = {p.file_id for p in scene.photos}
    assert validate_scene(scene) == []
    assert validate_scene(scene, photo_file_ids=known) == []
    missing = validate_scene(scene, photo_file_ids=known - {scene.photos[2].file_id})
    assert missing == [Issue("/photos/2/fileId", "photo_not_found")]


def test_canvas_scene_without_plan_is_checked_too() -> None:
    scene = Scene.model_validate(load(FIXTURES / "valid" / "canvas-minimal.json"))
    assert validate_scene(scene) == []


# D-30
def test_flat_with_low_confidence_data_is_not_approvable() -> None:
    paths = {i.path for i in approval_issues(build()) if i.code == "low_confidence"}
    assert paths == {
        f"{LEVEL}/walls/2/openings/1/prov",  # window, 0.48
        f"{LEVEL}/rooms/1/labelProv",  # 0.55
        "/photos/2/assignmentProv",  # 0.42
        "/photos/0/pose/prov",  # 0.5
    }


def reviewed(doc: dict[str, Any]) -> None:
    doc["levels"][0]["walls"][2]["openings"][1]["prov"] = {"source": "user"}
    doc["levels"][0]["rooms"][1]["labelProv"] = {"source": "user"}
    doc["photos"][2]["assignmentProv"] = {"source": "user"}
    doc["photos"][0]["pose"]["prov"] = {"source": "user"}


def test_reviewed_flat_is_approvable() -> None:
    assert approval_issues(build(reviewed)) == []


def test_confidence_of_exactly_0_6_does_not_need_review() -> None:
    def at_threshold(d: dict[str, Any]) -> None:
        reviewed(d)
        d["materials"][1]["prov"]["confidence"] = 0.6

    assert approval_issues(build(at_threshold)) == []


def test_assumed_scale_blocks_approval() -> None:
    def assumed(d: dict[str, Any]) -> None:
        reviewed(d)
        d["plan"]["calibration"].update(method="assumed", prov={"source": "default"})

    assert approval_issues(build(assumed)) == [
        Issue("/plan/calibration/method", "scale_not_calibrated")
    ]


def test_photo_without_room_blocks_approval() -> None:
    def unassigned(d: dict[str, Any]) -> None:
        reviewed(d)
        d["photos"][0]["roomId"] = None

    assert approval_issues(build(unassigned)) == [Issue("/photos/0/roomId", "photo_unassigned")]


def test_scene_without_rooms_blocks_approval() -> None:
    def empty(d: dict[str, Any]) -> None:
        rooms(d).clear()
        d["photos"].clear()

    assert Issue(f"{LEVEL}/rooms", "no_rooms") in approval_issues(build(empty))


def test_canvas_scene_has_no_scale_to_calibrate() -> None:
    scene = Scene.model_validate(load(FIXTURES / "valid" / "canvas-minimal.json"))
    assert not [i for i in approval_issues(scene) if i.code == "scale_not_calibrated"]
    assert scene_warnings(scene) == []


def test_missing_area_kind_warns_for_area_calibration() -> None:
    def drop(d: dict[str, Any]) -> None:
        del d["plan"]["calibration"]["areaKind"]

    assert scene_warnings(build(drop)) == [Issue("/plan/calibration/areaKind", "area_kind_missing")]
    assert scene_warnings(build()) == []


@pytest.mark.parametrize(
    "polygon",
    [
        [[0, 0], [4, 0], [0, 0]],  # a, b, a
        [[1, 1], [1, 1], [1, 1]],  # three equal points
        [[0, 0], [1, 1], [2, 2]],  # collinear
        [[0, 0], [0, 0], [4, 0], [4, 3], [0, 3]],  # repeated consecutive vertex
        [[0, 0], [4, 0], [4, 3], [0, 3], [0, 0]],  # closed ring
    ],
    ids=["a-b-a", "equal", "collinear", "repeated", "closed"],
)
def test_degenerate_polygon_is_not_simple_and_never_raises(polygon: list[list[float]]) -> None:
    def degenerate(d: dict[str, Any]) -> None:
        rooms(d)[0]["polygon"] = polygon
        d["tour"]["start"]["position"] = [6, 3]  # inside another room

    assert validate_scene(build(degenerate)) == [
        Issue(f"{LEVEL}/rooms/0/polygon", "polygon_not_simple")
    ]


def test_tour_start_is_not_reported_when_a_room_polygon_is_broken() -> None:
    def broken(d: dict[str, Any]) -> None:
        rooms(d)[0]["polygon"] = [[0, 0], [5, 4], [5, 0], [0, 4]]
        d["tour"]["start"]["position"] = [2.5, 2]

    assert [i.code for i in validate_scene(build(broken))] == ["polygon_not_simple"]


def test_tour_start_within_a_millimetre_of_a_room_is_inside() -> None:
    near = validate_scene(build(lambda d: d["tour"]["start"].update(position=[-0.0005, 2])))
    far = validate_scene(build(lambda d: d["tour"]["start"].update(position=[-0.01, 2])))
    assert near == []
    assert [i.code for i in far] == ["tour_start_outside_room"]


def test_scene_without_rooms_has_no_tour_start_issue() -> None:
    def empty(d: dict[str, Any]) -> None:
        rooms(d).clear()
        d["photos"].clear()

    assert validate_scene(build(empty)) == []
