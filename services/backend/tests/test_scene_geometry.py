"""Pure helpers: rescale, px <-> m, yaw and polygon area."""

import copy

import pytest
from pydantic import ValidationError

from app.scene.geometry import (
    effective_area_kind,
    m_to_px,
    normalize_yaw,
    polygon_area,
    px_to_m,
    rescale,
)
from app.scene.models import Calibration, Scene
from app.scene.validation import validate_scene
from tests.scene_corpus import FIXTURES, load

FLAT = Scene.model_validate(load(FIXTURES / "valid" / "small-flat.json"))


def flat_calibration() -> Calibration:
    assert FLAT.plan is not None
    return FLAT.plan.calibration


def test_px_to_m_flips_y_around_the_origin() -> None:
    cal = flat_calibration()
    assert px_to_m(cal, (200, 1100)) == (0, 0)
    x, y = px_to_m(cal, (1200, 100))
    assert (round(x, 6), round(y, 6)) == (4.0, 4.0)


def test_m_to_px_inverts_px_to_m() -> None:
    cal = flat_calibration()
    px = m_to_px(cal, px_to_m(cal, (731.5, 412.25)))
    assert px == pytest.approx((731.5, 412.25))


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (0, 0),
        (359.96, 0),
        (360, 0),
        (-90, 270),
        (-0.04, 0),
        (725.04, 5),
        (35.04, 35),
        (359.94, 359.9),
    ],
)
def test_normalize_yaw(raw: float, expected: float) -> None:
    assert normalize_yaw(raw) == pytest.approx(expected)


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), float("-inf")])
def test_normalize_yaw_rejects_non_finite(bad: float) -> None:
    with pytest.raises(ValueError, match="finite"):
        normalize_yaw(bad)


def test_normalize_yaw_stays_in_range() -> None:
    assert all(0 <= normalize_yaw(v / 7) < 360 for v in range(-5000, 5000, 13))


def test_polygon_area_is_orientation_independent() -> None:
    square = [(0, 0), (2, 0), (2, 3), (0, 3)]
    assert polygon_area(square) == pytest.approx(6)
    assert polygon_area(square[::-1]) == pytest.approx(6)


def test_effective_area_kind_defaults_to_useful() -> None:
    assert (
        effective_area_kind(flat_calibration().model_copy(update={"area_kind": None})) == "useful"
    )
    built = flat_calibration().model_copy(update={"area_kind": "built"})
    assert effective_area_kind(built) == "built"


def test_rescale_by_one_is_identity() -> None:
    assert rescale(FLAT, 1) == FLAT


def test_rescale_scales_the_plane_and_calibration_around_the_origin() -> None:
    out = rescale(FLAT, 2)
    wall = out.levels[0].walls[0]
    assert wall.b == [16, 0]
    assert wall.openings[0].offset_m == 4.0
    assert wall.openings[0].width_m == 1.8
    assert out.levels[0].rooms[0].polygon[2] == [10, 8]
    assert out.photos[0].pose.position == [1.2, 1.2]  # type: ignore[union-attr]
    assert out.tour.start.position == [5, 4]
    assert out.plan is not None
    assert out.plan.calibration.meters_per_px == pytest.approx(0.008)


def test_rescale_keeps_vertical_sizes_thickness_and_angles() -> None:
    out = rescale(FLAT, 0.5)
    assert out.levels[0].height_m == 2.5
    assert out.levels[0].walls[0].thickness_m == 0.2
    assert out.levels[0].walls[0].openings[0].height_m == 2.1
    assert out.levels[0].walls[2].openings[0].sill_m == 0.9
    assert out.tour.start.eye_height_m == 1.6
    assert out.photos[0].pose.yaw_deg == 35  # type: ignore[union-attr]


def test_rescale_does_not_mutate_the_input() -> None:
    before = copy.deepcopy(FLAT.model_dump())
    rescale(FLAT, 3)
    assert FLAT.model_dump() == before


def test_rescale_round_trip_and_canvas_scene() -> None:
    assert rescale(rescale(FLAT, 2), 0.5).levels[0].walls[4].b == pytest.approx([5, 4])
    canvas = Scene.model_validate(load(FIXTURES / "valid" / "canvas-minimal.json"))
    assert rescale(canvas, 2).plan is None


def test_rescale_rejects_non_positive_or_non_finite_factor() -> None:
    for k in (0, -1, float("nan"), float("inf")):
        with pytest.raises(ValueError, match="positive and finite"):
            rescale(FLAT, k)


def test_openings_still_fit_after_rescale() -> None:
    for k in (0.5, 1.7):
        assert validate_scene(rescale(FLAT, k)) == []


def test_rescale_fails_when_the_result_leaves_the_valid_ranges() -> None:
    with pytest.raises(ValidationError):
        rescale(FLAT, 1e6)  # coordinates beyond +-1000 m
