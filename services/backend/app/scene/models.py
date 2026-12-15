"""Canonical scene 0.1.0 (shared/scene/scene.schema.json), written by hand.

Structural rules only; semantic and approval rules live in `validation.py`. Test
`tests/test_scene_corpus.py` keeps this file and the JSON Schema in step.
"""

from typing import Annotated, Any, ClassVar, Literal, Self

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

from app.validation import printable

# strict: no bool-as-number, no "1" for 1.
# frozen is shallow: it blocks attribute assignment, but the lists inside (walls, polygon...) are
# plain lists and stay mutable. Never edit a scene in place: build new models (see `rescale`).
# No populate_by_name: only the camelCase wire names are accepted, like the schema.
_CONFIG = ConfigDict(alias_generator=to_camel, extra="forbid", strict=True, frozen=True)


class _Model(BaseModel):
    model_config = _CONFIG
    # JSON Schema says "number", not "number or null": explicit null is only valid where listed.
    _nullable: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="before")
    @classmethod
    def _reject_unexpected_null(cls, data: Any) -> Any:
        if isinstance(data, dict):
            bad = sorted(k for k, v in data.items() if v is None and k not in cls._nullable)
            if bad:
                raise ValueError(f"null is not allowed for {', '.join(bad)}")
        return data


# Free text: no control, invisible or lone-surrogate characters (Postgres rejects \u0000 in jsonb).
Text = AfterValidator(printable)
Id = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_-]{0,63}$")]
Uuid = Annotated[
    str, Field(pattern=r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
]
Coord = Annotated[float, Field(ge=-1000, le=1000)]
Point = Annotated[list[Coord], Field(min_length=2, max_length=2)]
PxCoord = Annotated[float, Field(ge=0, le=4096)]
PxPoint = Annotated[list[PxCoord], Field(min_length=2, max_length=2)]
YawDeg = Annotated[float, Field(ge=0, lt=360)]
ColorHex = Annotated[str, Field(pattern=r"^#[0-9A-Fa-f]{6}$")]

Source = Literal["detected", "user", "estimated", "default"]
CalibrationMethod = Literal["area", "dimension", "reference", "assumed"]
AreaKind = Literal["useful", "built"]
OpeningType = Literal["door", "window", "opening"]
RoomType = Literal[
    "living",
    "kitchen",
    "living_kitchen",
    "bedroom",
    "bathroom",
    "hallway",
    "dining",
    "office",
    "storage",
    "terrace",
    "other",
]


class Prov(_Model):
    source: Source
    confidence: Annotated[float, Field(ge=0, le=1)] | None = None
    method: Annotated[str, Field(min_length=1, max_length=64), Text] | None = None

    @model_validator(mode="after")
    def _confidence_follows_source(self) -> Self:
        if self.source in ("detected", "estimated") and self.confidence is None:
            raise ValueError("confidence is required with detected or estimated")
        if self.source in ("user", "default") and self.confidence is not None:
            raise ValueError("confidence is not allowed with user or default")
        return self


class Reference(_Model):
    a_px: PxPoint
    b_px: PxPoint
    length_m: Annotated[float, Field(gt=0, le=1000)]


class Calibration(_Model):
    meters_per_px: Annotated[float, Field(gt=0, le=10)]
    origin_px: PxPoint
    method: CalibrationMethod
    area_m2: Annotated[float, Field(gt=0, le=100000)] | None = None
    area_kind: AreaKind | None = None
    reference: Reference | None = None
    prov: Prov

    @model_validator(mode="after")
    def _method_needs_its_data(self) -> Self:
        if self.method in ("dimension", "reference") and self.reference is None:
            raise ValueError("reference is required with dimension or reference")
        if self.method == "area" and self.area_m2 is None:
            raise ValueError("areaM2 is required with area")
        return self


class Plan(_Model):
    file_id: Uuid
    width_px: Annotated[int, Field(ge=1, le=4096)]
    height_px: Annotated[int, Field(ge=1, le=4096)]
    calibration: Calibration


class Opening(_Model):
    id: Id
    type: OpeningType
    offset_m: Annotated[float, Field(ge=0, le=1000)]
    width_m: Annotated[float, Field(gt=0, le=10)]
    height_m: Annotated[float, Field(gt=0, le=5)]
    sill_m: Annotated[float, Field(ge=0, le=5)]
    prov: Prov


class Wall(_Model):
    id: Id
    a: Point
    b: Point
    thickness_m: Annotated[float, Field(ge=0.05, le=1)]
    height_m: Annotated[float, Field(ge=2, le=5)] | None = None
    prov: Prov
    openings: Annotated[list[Opening], Field(max_length=20)]


class Room(_Model):
    id: Id
    polygon: Annotated[list[Point], Field(min_length=3, max_length=200)]
    prov: Prov
    name: Annotated[str, Field(max_length=60), Text]
    type: RoomType
    label_prov: Prov
    floor_material_id: Id | None = None


class Level(_Model):
    id: Id
    height_m: Annotated[float, Field(ge=2, le=5)]
    height_prov: Prov
    wall_material_id: Id
    walls: Annotated[list[Wall], Field(max_length=500)]
    rooms: Annotated[list[Room], Field(max_length=100)]


class Material(_Model):
    id: Id
    name: Annotated[str, Field(min_length=1, max_length=60), Text]
    color_hex: ColorHex
    prov: Prov


class Pose(_Model):
    position: Point
    yaw_deg: YawDeg
    hfov_deg: Annotated[float, Field(ge=10, lt=180)] | None = None
    prov: Prov


class Photo(_Model):
    _nullable: ClassVar[frozenset[str]] = frozenset({"roomId"})
    file_id: Uuid
    room_id: Id | None
    assignment_prov: Prov
    pose: Pose | None = None


class TourStart(_Model):
    position: Point
    yaw_deg: YawDeg
    eye_height_m: Annotated[float, Field(ge=1, le=2)]
    prov: Prov


class Tour(_Model):
    start: TourStart


class Scene(_Model):
    _nullable: ClassVar[frozenset[str]] = frozenset({"plan"})
    schema_version: Literal["0.1.0"]
    plan: Plan | None
    levels: Annotated[list[Level], Field(min_length=1, max_length=1)]
    materials: Annotated[list[Material], Field(max_length=50)]
    photos: Annotated[list[Photo], Field(max_length=10)]
    tour: Tour
