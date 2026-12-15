"""Canonical scene API (escena-canonica §4): the editable draft, its approval and the immutable
versions. Every query is filtered by user_id (the DB role bypasses RLS, P-5); a foreign project
answers like an unknown one (anti-IDOR)."""

import json
import logging
import re
from datetime import datetime
from typing import Annotated, Any
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request, Response
from psycopg.rows import DictRow
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StrictInt, ValidationError

from app.auth import CurrentUserDep
from app.db import PoolDep, connection
from app.errors import ERROR_RESPONSES, ApiError, ErrorDetail
from app.files import LOCK
from app.projects import SELECT_ONE
from app.ratelimit import ReadLimit, SceneWriteLimit, SubmitLimit
from app.scene.migrate import UnsupportedSchemaVersion, migrate_scene
from app.scene.models import Scene
from app.scene.validation import Issue, approval_issues, scene_warnings, validate_scene
from app.validation import not_found, parse_id

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/projects", tags=["scene"], responses=ERROR_RESPONSES)

MAX_SCENE_BYTES = (
    512 * 1024
)  # checked on the raw body, before parsing; the table also checks the jsonb
MAX_APPROVE_BYTES = 1024  # {"revision": n}
MAX_VERSIONS = 50  # per project: approvals are rare, this bounds storage
MAX_VERSION_DIGITS = 10
SIZE_CHECK = "scene_drafts_data_check"  # the table check that caps the jsonb size
MAX_PATH = 200  # a client-chosen key name can be long
MAX_ISSUES = 100  # a response stays small however broken the scene is
INT_MAX = 2**31 - 1
# private: the answer is the user's; no-store/no-cache: a shared browser must revalidate it
DRAFT_CACHE = "private, no-store"
VERSION_CACHE = "private, no-cache"

SELECT_DRAFT = (
    "select revision, schema_version, data from scene_drafts where project_id = %s and user_id = %s"
)
# `for update` on the project (files.LOCK) serialises saves and approvals of one project.
FILE_IDS = (
    "select id from project_files where project_id = %s and user_id = %s and status = 'valid'"
)
PHOTO_IDS = FILE_IDS + " and kind = 'photo'"
PLAN_IDS = FILE_IDS + " and kind = 'plan'"
INSERT_DRAFT = (
    "insert into scene_drafts (project_id, user_id, revision, schema_version, data) "
    "values (%s, %s, 1, %s, %s) returning revision"
)
UPDATE_DRAFT = (
    "update scene_drafts set revision = revision + 1, schema_version = %s, data = %s "
    "where project_id = %s and user_id = %s and revision = %s returning revision"
)
COUNT_VERSIONS = "select count(*) as n from scene_versions where project_id = %s and user_id = %s"
SET_STATUS = "update projects set status = %s where id = %s and user_id = %s"
INSERT_VERSION = (
    "insert into scene_versions (project_id, user_id, version, schema_version, data) "
    "select %s, %s, coalesce(max(version), 0) + 1, %s, %s from scene_versions "
    "where project_id = %s returning version, approved_at"
)
VERSION_COLUMNS = "select version, schema_version, data, approved_at from scene_versions "
SELECT_VERSION = VERSION_COLUMNS + "where project_id = %s and user_id = %s and version = %s"
SELECT_LATEST = (
    VERSION_COLUMNS + "where project_id = %s and user_id = %s order by version desc limit 1"
)

EDITABLE = ("preflight", "approved")  # statuses where a draft exists and the user edits it


class SceneIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: Annotated[StrictInt, Field(ge=0, le=INT_MAX)]  # 0: create the scene
    scene: dict[str, Any]


class ApproveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: Annotated[StrictInt, Field(ge=1, le=INT_MAX)]


class IssueOut(BaseModel):
    path: str
    code: str


class SceneDraft(BaseModel):
    revision: int
    schema_version: str
    scene: dict[str, Any]


class SceneSaved(BaseModel):
    revision: int
    warnings: list[IssueOut]


class SceneVersion(BaseModel):
    version: int
    schema_version: str
    approved_at: datetime
    scene: dict[str, Any]


class Approved(BaseModel):
    version: int
    approved_at: datetime
    warnings: list[IssueOut]


def _details(issues: list[Issue]) -> list[ErrorDetail]:
    return [
        ErrorDetail(code=i.code, message=i.code.replace("_", " "), path=i.path)
        for i in issues[:MAX_ISSUES]
    ]


def _invalid(code: str, message: str, issues: list[Issue]) -> ApiError:
    return ApiError(422, code, message, details=_details(issues))


def _too_large() -> ApiError:
    kb = MAX_SCENE_BYTES // 1024
    return ApiError(413, "scene_too_large", f"The scene is larger than {kb} KB.")


def _reject_constant(name: str) -> Any:
    raise ValueError(name)  # NaN, Infinity: not JSON


async def _read_body(request: Request, limit: int, too_large: ApiError) -> Any:
    """The cap is enforced on the bytes as they arrive, so an oversized body is never held in
    memory (a lying or missing Content-Length does not help) nor parsed."""
    declared = request.headers.get("content-length", "")
    if declared.isascii() and declared.isdigit() and len(declared) <= 12 and int(declared) > limit:
        raise too_large
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise too_large
        chunks.append(chunk)
    try:
        return json.loads(b"".join(chunks), parse_constant=_reject_constant)
    except (ValueError, RecursionError):  # ValueError covers bad JSON and bad UTF-8
        raise ApiError(422, "invalid_json", "The body is not valid JSON.") from None


def _envelope[M: BaseModel](model: type[M], document: Any) -> M:
    try:
        return model.model_validate(document)
    except ValidationError as exc:
        raise _invalid(
            "validation_error", "The body is not valid.", _pydantic_issues(exc)
        ) from None


async def _read_scene_in(
    request: Request, _user: CurrentUserDep, _limit: SceneWriteLimit
) -> SceneIn:
    return _envelope(SceneIn, await _read_body(request, MAX_SCENE_BYTES, _too_large()))


async def _read_approve_in(
    request: Request, _user: CurrentUserDep, _limit: SubmitLimit
) -> ApproveIn:
    body_too_large = ApiError(413, "body_too_large", "The body is too large.")
    return _envelope(ApproveIn, await _read_body(request, MAX_APPROVE_BYTES, body_too_large))


SceneBody = Annotated[SceneIn, Depends(_read_scene_in)]
ApproveBody = Annotated[ApproveIn, Depends(_read_approve_in)]
SEGMENT = re.compile(r"[\w-]+")


def _pointer(loc: tuple[int | str, ...]) -> str:
    """RFC 6901 pointer; a key the client chose that is not a plain word becomes `?`."""
    parts = [
        str(p).replace("~", "~0").replace("/", "~1")
        if isinstance(p, int) or SEGMENT.fullmatch(p)
        else "?"
        for p in loc
    ]
    return ("/" + "/".join(parts))[:MAX_PATH]


def _pydantic_issues(exc: ValidationError) -> list[Issue]:
    # loc and type only: the input would echo what the client sent. Wire names (aliases).
    errors = exc.errors(include_input=False, include_url=False, include_context=False)
    return [Issue(_pointer(e["loc"]), e["type"]) for e in errors[:MAX_ISSUES]]


def _parse_scene(document: dict[str, Any]) -> Scene:
    try:
        return Scene.model_validate(document)
    except ValidationError as exc:
        issues = _pydantic_issues(exc)
        raise _invalid("scene_invalid", "The scene is not valid.", issues) from None


def _out(issues: list[Issue]) -> list[IssueOut]:
    return [IssueOut(path=i.path, code=i.code) for i in issues]


def _revision_conflict() -> ApiError:
    return ApiError(
        409, "revision_conflict", "The scene changed since you loaded it. Reload and try again."
    )


def _not_editable() -> ApiError:
    return ApiError(
        409, "project_not_editable", "The scene can't be changed in the project's current state."
    )


def _file_ids(
    conn: psycopg.Connection[DictRow], sql: str, project_id: UUID, user_id: UUID
) -> set[str]:
    return {str(r["id"]) for r in conn.execute(sql, (project_id, user_id)).fetchall()}


def _semantic_issues(
    conn: psycopg.Connection[DictRow], scene: Scene, project_id: UUID, user_id: UUID
) -> list[Issue]:
    return validate_scene(
        scene,
        photo_file_ids=_file_ids(conn, PHOTO_IDS, project_id, user_id),
        plan_file_ids=_file_ids(conn, PLAN_IDS, project_id, user_id),
    )


def _scene_not_found() -> ApiError:
    return ApiError(404, "scene_not_found", "Scene not found.")


def _readable(row: DictRow) -> tuple[str, dict[str, Any]]:
    """Stored scene upgraded to the current schema version."""
    try:
        return migrate_scene(row["data"])
    except UnsupportedSchemaVersion:
        logger.error("stored scene has an unreadable schemaVersion: %s", row["schema_version"])
        raise ApiError(500, "internal_error", "Something went wrong.") from None


def _store(
    conn: psycopg.Connection[DictRow],
    create: bool,
    body: SceneIn,
    scene: Scene,
    project_id: UUID,
    user_id: UUID,
) -> int:
    """Insert or update the draft under the project lock; returns the new revision."""
    data = Jsonb(body.scene)
    try:
        if create:
            row = conn.execute(
                INSERT_DRAFT, (project_id, user_id, scene.schema_version, data)
            ).fetchone()
        else:
            params = (scene.schema_version, data, project_id, user_id, body.revision)
            row = conn.execute(UPDATE_DRAFT, params).fetchone()
    except psycopg.errors.UniqueViolation:
        raise _revision_conflict() from None
    except psycopg.errors.CheckViolation as exc:
        if exc.diag.constraint_name == SIZE_CHECK:
            raise _too_large() from None
        raise _invalid("scene_invalid", "The scene is not valid.", []) from None
    except psycopg.errors.DataError:  # e.g. text Postgres cannot store
        raise _invalid("scene_invalid", "The scene is not valid.", []) from None
    if row is None:  # the guarded update matched nothing: the revision moved
        raise _revision_conflict()
    return int(row["revision"])


@router.get("/{project_id}/scene")
def get_scene(
    project_id: str, response: Response, user: CurrentUserDep, pool: PoolDep, _limit: ReadLimit
) -> SceneDraft:
    project_uuid = parse_id(project_id)
    with connection(pool) as conn:
        row = conn.execute(SELECT_DRAFT, (project_uuid, user.id)).fetchone()
        mine = row is not None or conn.execute(SELECT_ONE, (project_uuid, user.id)).fetchone()
    if row is None:
        # only the owner learns that the project exists: a foreign one stays a plain 404
        raise _scene_not_found() if mine else not_found()
    response.headers["Cache-Control"] = DRAFT_CACHE
    version, scene = _readable(row)
    return SceneDraft(revision=row["revision"], schema_version=version, scene=scene)


@router.put("/{project_id}/scene", responses={413: {"description": "Scene over 512 KB"}})
def put_scene(project_id: str, body: SceneBody, user: CurrentUserDep, pool: PoolDep) -> SceneSaved:
    project_uuid = parse_id(project_id)
    scene = _parse_scene(body.scene)
    with connection(pool) as conn:
        project = conn.execute(LOCK, (project_uuid, user.id)).fetchone()
        if project is None:
            raise not_found()
        draft = conn.execute(SELECT_DRAFT, (project_uuid, user.id)).fetchone()
        if (
            body.revision == 0
        ):  # first save (the 2D canvas): only a `ready` project, before any analysis
            if draft is not None:
                raise _revision_conflict()
            if project["status"] != "ready":
                raise _not_editable()
        else:
            if draft is None:
                raise _scene_not_found()
            if draft["revision"] != body.revision:
                raise _revision_conflict()
            if project["status"] not in EDITABLE:  # e.g. `analyzing`: the worker owns the draft
                raise _not_editable()
        issues = _semantic_issues(conn, scene, project_uuid, user.id)
        if issues:
            raise _invalid("scene_invalid", "The scene has problems.", issues)
        saved = _store(conn, draft is None, body, scene, project_uuid, user.id)
        if project["status"] != "preflight":  # ready -> preflight; approved -> preflight (edited)
            conn.execute(SET_STATUS, ("preflight", project_uuid, user.id))
    return SceneSaved(revision=saved, warnings=_out(scene_warnings(scene)))


@router.post("/{project_id}/scene/approve", status_code=201)
def approve_scene(
    project_id: str, body: ApproveBody, user: CurrentUserDep, pool: PoolDep
) -> Approved:
    project_uuid = parse_id(project_id)
    with connection(pool) as conn:
        project = conn.execute(LOCK, (project_uuid, user.id)).fetchone()
        if project is None:
            raise not_found()
        draft = conn.execute(SELECT_DRAFT, (project_uuid, user.id)).fetchone()
        if draft is None:
            raise _scene_not_found()
        if draft["revision"] != body.revision:
            raise _revision_conflict()
        if project["status"] == "approved":
            raise ApiError(409, "already_approved", "This scene is already approved.")
        if project["status"] != "preflight":
            raise _not_editable()
        count = conn.execute(COUNT_VERSIONS, (project_uuid, user.id)).fetchone()
        if count is not None and count["n"] >= MAX_VERSIONS:
            raise ApiError(409, "version_limit", f"At most {MAX_VERSIONS} versions per project.")
        version, document = _readable(draft)
        scene = _parse_scene(document)  # the stored draft is trusted only after parsing again
        issues = [*_semantic_issues(conn, scene, project_uuid, user.id), *approval_issues(scene)]
        if issues:
            raise _invalid("approval_blocked", "The scene can't be approved yet.", issues)
        params = (project_uuid, user.id, version, Jsonb(document), project_uuid)
        try:
            row = conn.execute(INSERT_VERSION, params).fetchone()
        except psycopg.errors.UniqueViolation:  # cannot happen under the lock; belt and braces
            raise _revision_conflict() from None
        if row is None:
            raise ApiError(500, "internal_error", "Something went wrong.")
        conn.execute(SET_STATUS, ("approved", project_uuid, user.id))
    return Approved(
        version=row["version"], approved_at=row["approved_at"], warnings=_out(scene_warnings(scene))
    )


def _is_version_number(text: str) -> bool:
    ascii_digits = text.isascii() and text.isdigit() and len(text) <= MAX_VERSION_DIGITS
    return ascii_digits and 0 < int(text) <= INT_MAX


@router.get("/{project_id}/scene/versions/{version}")
def get_version(
    project_id: str,
    version: str,
    response: Response,
    user: CurrentUserDep,
    pool: PoolDep,
    _limit: ReadLimit,
) -> SceneVersion:
    project_uuid = parse_id(project_id)
    latest = version == "latest"
    if not latest and not _is_version_number(version):
        raise not_found("Version")  # like an unknown one: no hint
    with connection(pool) as conn:
        if latest:
            row = conn.execute(SELECT_LATEST, (project_uuid, user.id)).fetchone()
        else:
            row = conn.execute(SELECT_VERSION, (project_uuid, user.id, int(version))).fetchone()
    if row is None:
        raise not_found("Version")
    schema_version, scene = _readable(row)
    response.headers["Cache-Control"] = VERSION_CACHE
    return SceneVersion(
        version=row["version"],
        schema_version=schema_version,
        approved_at=row["approved_at"],
        scene=scene,
    )
