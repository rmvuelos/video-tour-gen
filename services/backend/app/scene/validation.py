"""Semantic and approval rules the JSON Schema cannot express. No database: the caller
passes what it knows (valid photo ids). Paths are JSON pointers with the camelCase wire names."""

import math
from collections import Counter
from collections.abc import Collection, Iterator
from dataclasses import dataclass

from shapely.errors import ShapelyError
from shapely.geometry import Point, Polygon

from app.scene.geometry import polygon_area
from app.scene.models import Prov, Scene, Wall

EPS = 0.001  # m
MIN_WALL_M = 0.05
MIN_ROOM_M2 = 0.5
REVIEW_BELOW = 0.6  # D-30
# calibration method -> allowed `prov.source`. Confirming an estimated area calibration turns it
# into `user` (D-30), so `area` accepts both; a dimension read by OCR is confirmed the same way.
CALIBRATION_SOURCES = {
    "area": {"estimated", "user"},
    "dimension": {"user"},
    "reference": {"user"},
    "assumed": {"default"},
}
LEVEL = "/levels/0"


@dataclass(frozen=True)
class Issue:
    path: str
    code: str


def _ids(scene: Scene) -> Iterator[tuple[str, str]]:
    level = scene.levels[0]
    yield f"{LEVEL}/id", level.id
    for w, wall in enumerate(level.walls):
        yield f"{LEVEL}/walls/{w}/id", wall.id
        for o, opening in enumerate(wall.openings):
            yield f"{LEVEL}/walls/{w}/openings/{o}/id", opening.id
    for r, room in enumerate(level.rooms):
        yield f"{LEVEL}/rooms/{r}/id", room.id
    for m, material in enumerate(scene.materials):
        yield f"/materials/{m}/id", material.id


def _duplicates(scene: Scene) -> list[Issue]:
    seen: set[str] = set()
    out: list[Issue] = []
    for path, value in _ids(scene):
        if value in seen:
            out.append(Issue(path, "duplicate_id"))
        seen.add(value)
    files = Counter[str]()
    for i, photo in enumerate(scene.photos):
        files[photo.file_id] += 1
        if files[photo.file_id] > 1:
            out.append(Issue(f"/photos/{i}/fileId", "duplicate_file_id"))
    return out


def _references(scene: Scene) -> list[Issue]:
    level = scene.levels[0]
    materials = {m.id for m in scene.materials}
    rooms = {r.id for r in level.rooms}
    out = []
    if level.wall_material_id not in materials:
        out.append(Issue(f"{LEVEL}/wallMaterialId", "unknown_material"))
    for r, room in enumerate(level.rooms):
        if room.floor_material_id is not None and room.floor_material_id not in materials:
            out.append(Issue(f"{LEVEL}/rooms/{r}/floorMaterialId", "unknown_material"))
    for p, photo in enumerate(scene.photos):
        if photo.room_id is not None and photo.room_id not in rooms:
            out.append(Issue(f"/photos/{p}/roomId", "unknown_room"))
    return out


def _wall_length(wall: Wall) -> float:
    return math.dist(wall.a, wall.b)


def _openings(w: int, wall: Wall, level_height: float) -> list[Issue]:
    base = f"{LEVEL}/walls/{w}"
    length, height = _wall_length(wall), wall.height_m or level_height
    out: list[Issue] = []
    spans = []
    for o, op in enumerate(wall.openings):
        start, end = op.offset_m - op.width_m / 2, op.offset_m + op.width_m / 2
        spans.append((start, end))
        if start < -EPS or end > length + EPS:
            out.append(Issue(f"{base}/openings/{o}/offsetM", "opening_out_of_wall"))
        if op.sill_m + op.height_m > height + EPS:
            out.append(Issue(f"{base}/openings/{o}/heightM", "opening_too_tall"))
    for j, (start, _) in enumerate(spans):
        if any(start < spans[i][1] - EPS and spans[i][0] < spans[j][1] - EPS for i in range(j)):
            out.append(Issue(f"{base}/openings/{j}/offsetM", "opening_overlap"))
    return out


def _walls(scene: Scene) -> list[Issue]:
    level = scene.levels[0]
    out: list[Issue] = []
    for w, wall in enumerate(level.walls):
        if _wall_length(wall) < MIN_WALL_M - 1e-9:
            out.append(Issue(f"{LEVEL}/walls/{w}", "wall_too_short"))
        out += _openings(w, wall, level.height_m)
    return out


def _simple_polygon(points: list[list[float]]) -> Polygon | None:
    """The polygon, or None if it is degenerate or self-intersecting."""
    ring = [tuple(p) for p in points]
    if len(set(ring)) < 3 or any(a == b for a, b in zip(ring, [*ring[1:], ring[0]], strict=True)):
        return None  # fewer than 3 distinct vertices, or a repeated consecutive one (closed ring)
    try:
        polygon = Polygon(ring)
    except (ValueError, ShapelyError):
        return None
    return polygon if polygon.is_valid and polygon.area > 0 else None


def _rooms(scene: Scene) -> tuple[list[Issue], list[Polygon]]:
    out: list[Issue] = []
    valid: list[Polygon] = []
    for r, room in enumerate(scene.levels[0].rooms):
        polygon = _simple_polygon(room.polygon)
        if polygon is None:
            out.append(Issue(f"{LEVEL}/rooms/{r}/polygon", "polygon_not_simple"))
            continue
        valid.append(polygon)
        if polygon_area(room.polygon) < MIN_ROOM_M2 - 1e-9:
            out.append(Issue(f"{LEVEL}/rooms/{r}/polygon", "room_too_small"))
    return out, valid


def _calibration(scene: Scene) -> list[Issue]:
    if scene.plan is None:
        return []
    cal = scene.plan.calibration
    if cal.prov.source not in CALIBRATION_SOURCES[cal.method]:
        return [Issue("/plan/calibration/prov/source", "calibration_prov_mismatch")]
    return []


def validate_scene(
    scene: Scene,
    *,
    photo_file_ids: Collection[str] | None = None,
    plan_file_ids: Collection[str] | None = None,
) -> list[Issue]:
    """Semantic problems of a structurally valid scene. `photo_file_ids`: the project's valid
    photos and `plan_file_ids` its valid plan (the caller reads them from the database); None
    skips that check."""
    room_issues, polygons = _rooms(scene)
    start = Point(scene.tour.start.position)
    issues = [*_duplicates(scene), *_references(scene), *room_issues, *_walls(scene)]
    issues += _calibration(scene)
    broken = any(i.code == "polygon_not_simple" for i in room_issues)
    # a broken polygon may be the room that holds the start: do not pile a second issue on it
    # no rooms: the empty pre-flight draft; approval blocks it with `no_rooms`
    if polygons and not broken and not any(p.distance(start) <= EPS for p in polygons):
        issues.append(Issue("/tour/start/position", "tour_start_outside_room"))
    if (
        plan_file_ids is not None
        and scene.plan is not None
        and scene.plan.file_id not in plan_file_ids
    ):
        issues.append(Issue("/plan/fileId", "plan_not_found"))
    if photo_file_ids is not None:
        issues += [
            Issue(f"/photos/{i}/fileId", "photo_not_found")
            for i, photo in enumerate(scene.photos)
            if photo.file_id not in photo_file_ids
        ]
    return issues


def scene_warnings(scene: Scene) -> list[Issue]:
    """Not blocking: `areaKind` absent is read as `useful`."""
    if scene.plan is None:
        return []
    cal = scene.plan.calibration
    if cal.area_m2 is not None and cal.area_kind is None:
        return [Issue("/plan/calibration/areaKind", "area_kind_missing")]
    return []


def _provs(scene: Scene) -> Iterator[tuple[str, Prov]]:
    if scene.plan is not None:
        yield "/plan/calibration/prov", scene.plan.calibration.prov
    level = scene.levels[0]
    yield f"{LEVEL}/heightProv", level.height_prov
    for w, wall in enumerate(level.walls):
        yield f"{LEVEL}/walls/{w}/prov", wall.prov
        for o, opening in enumerate(wall.openings):
            yield f"{LEVEL}/walls/{w}/openings/{o}/prov", opening.prov
    for r, room in enumerate(level.rooms):
        yield f"{LEVEL}/rooms/{r}/prov", room.prov
        yield f"{LEVEL}/rooms/{r}/labelProv", room.label_prov
    for m, material in enumerate(scene.materials):
        yield f"/materials/{m}/prov", material.prov
    for p, photo in enumerate(scene.photos):
        yield f"/photos/{p}/assignmentProv", photo.assignment_prov
        if photo.pose is not None:
            yield f"/photos/{p}/pose/prov", photo.pose.prov
    yield "/tour/start/prov", scene.tour.start.prov


def approval_issues(scene: Scene) -> list[Issue]:
    """What blocks approval (D-30)."""
    out: list[Issue] = []
    if scene.plan is not None and scene.plan.calibration.method == "assumed":
        out.append(Issue("/plan/calibration/method", "scale_not_calibrated"))
    out += [
        Issue(f"/photos/{i}/roomId", "photo_unassigned")
        for i, photo in enumerate(scene.photos)
        if photo.room_id is None
    ]
    if not scene.levels[0].rooms:
        out.append(Issue(f"{LEVEL}/rooms", "no_rooms"))
    out += [
        Issue(path, "low_confidence")
        for path, prov in _provs(scene)
        if prov.source in ("detected", "estimated")
        and prov.confidence is not None
        and prov.confidence < REVIEW_BELOW
    ]
    return out
