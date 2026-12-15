"""Pure scene helpers: rescale, px <-> m, yaw and polygon area."""

import math
from collections.abc import Sequence
from typing import Any

from app.scene.models import AreaKind, Calibration, Scene


def px_to_m(cal: Calibration, px: Sequence[float]) -> tuple[float, float]:
    """Plan-image pixels (y down) to scene metres (y up), around the calibration origin."""
    return (
        (px[0] - cal.origin_px[0]) * cal.meters_per_px,
        (cal.origin_px[1] - px[1]) * cal.meters_per_px,
    )


def m_to_px(cal: Calibration, m: Sequence[float]) -> tuple[float, float]:
    """Inverse of `px_to_m`: scene metres (y up) to plan-image pixels (y down)."""
    return (
        cal.origin_px[0] + m[0] / cal.meters_per_px,
        cal.origin_px[1] - m[1] / cal.meters_per_px,
    )


def normalize_yaw(deg: float) -> float:
    """Wrap into [0, 360) and round to 0.1 degrees; a result that rounds up to 360 becomes 0."""
    if not math.isfinite(deg):
        raise ValueError("yaw must be finite")
    return round(deg % 360, 1) % 360


def polygon_area(points: Sequence[Sequence[float]]) -> float:
    """Shoelace area, independent of the winding order."""
    twice = sum(
        x1 * y2 - x2 * y1
        for (x1, y1), (x2, y2) in zip(points, [*points[1:], points[0]], strict=True)
    )
    return abs(twice) / 2


def effective_area_kind(cal: Calibration) -> AreaKind:
    """A missing `areaKind` means the m2 is the useful area."""
    return cal.area_kind or "useful"


def _scaled(point: Sequence[float], k: float) -> list[float]:
    return [v * k for v in point]


def rescale(scene: Scene, k: float) -> Scene:
    """A new scene with the plane geometry scaled by `k` around the origin.

    Scaled: wall axes, room polygons, opening offset and width, photo poses, tour start and
    `metersPerPx`. Not scaled: thickness, heights, sills, eye height and angles (they are not
    read from the plan). Revalidates the result: raises ValidationError if a coordinate leaves
    +-1000 m, an opening width exceeds 10 m or `metersPerPx` exceeds 10.
    """
    if not math.isfinite(k) or k <= 0:
        raise ValueError("the scale factor must be positive and finite")
    doc: dict[str, Any] = scene.model_dump(by_alias=True, exclude_unset=True)
    for level in doc["levels"]:
        for wall in level["walls"]:
            wall["a"], wall["b"] = _scaled(wall["a"], k), _scaled(wall["b"], k)
            for opening in wall["openings"]:
                opening["offsetM"] *= k
                opening["widthM"] *= k
        for room in level["rooms"]:
            room["polygon"] = [_scaled(p, k) for p in room["polygon"]]
    for photo in doc["photos"]:
        if "pose" in photo:
            photo["pose"]["position"] = _scaled(photo["pose"]["position"], k)
    doc["tour"]["start"]["position"] = _scaled(doc["tour"]["start"]["position"], k)
    if doc["plan"] is not None:
        doc["plan"]["calibration"]["metersPerPx"] *= k
    return Scene.model_validate(doc)
