"""Canonical scene API (escena-canonica §4): the editable draft, its approval and the immutable
versions. Every query is filtered by user_id (the DB role bypasses RLS, P-5); a foreign project
answers like an unknown one (anti-IDOR)."""

import json
import logging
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
MAX_PATH = 200  # a client-chosen key name can be long
MAX_ISSUES = 100  # a response stays small however broken the scene is
INT_MAX = 2**31 - 1
IMMUTABLE_CACHE = "private, max-age=86400"  # private: the URL needs the user's token
LATEST_CACHE = "private, no-cache"

SELECT_DRAFT = (
    "select revision, schema_version, data from scene_drafts where project_id = %s and user_id = %s"
)
# `for update` on the project (files.LOCK) serialises saves and approvals of one project.
PHOTO_IDS = (
    "select id from project_files "
    "where project_id = %s and user_id = %s and kind = 'photo' and status = 'valid'"
)
INSERT_DRAFT = (
    "insert into scene_drafts (project_id, user_id, revision, schema_version, data) "
    "values (%s, %s, 1, %s, %s) returning revision"
)
UPDATE_DRAFT = (
    "update scene_drafts set revision = revision + 1, schema_version = %s, data = %s "
    "where project_id = %s and user_id = %s returning revision"
)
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


async def _read_json(request: Request, _user: CurrentUserDep, _limit: SceneWriteLimit) -> SceneIn:
    """The cap is enforced on the bytes as they arrive, so an oversized body is never held in
    memory (a lying or missing Content-Length does not help) nor parsed."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > MAX_SCENE_BYTES:
        raise _too_large()
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_SCENE_BYTES:
            raise _too_large()
        chunks.append(chunk)
    try:
        document = json.loads(b"".join(chunks))
    except (ValueError, RecursionError):  # ValueError covers bad JSON and bad UTF-8
        raise ApiError(422, "invalid_json", "The body is not valid JSON.") from None
    try:
        return SceneIn.model_validate(document)
    except ValidationError as exc:
        raise _invalid(
            "validation_error", "The body is not valid.", _pydantic_issues(exc)
        ) from None


SceneBody = Annotated[SceneIn, Depends(_read_json)]


def _pydantic_issues(exc: ValidationError) -> list[Issue]:
    # loc, type: never the input, which would echo what the client sent. Wire names (aliases).
    return [
        Issue(("/" + "/".join(str(p) for p in e["loc"]))[:MAX_PATH], e["type"])
        for e in exc.errors()
    ]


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


def _photo_ids(conn: psycopg.Connection[DictRow], project_id: UUID, user_id: UUID) -> set[str]:
    rows = conn.execute(PHOTO_IDS, (project_id, user_id)).fetchall()
    return {str(r["id"]) for r in rows}


def _readable(row: DictRow) -> tuple[str, dict[str, Any]]:
    """Stored scene upgraded to the current schema version."""
    try:
        return migrate_scene(row["data"])
    except UnsupportedSchemaVersion:
        logger.error("stored scene has an unreadable schemaVersion: %s", row["schema_version"])
        raise ApiError(500, "internal_error", "Something went wrong.") from None


@router.get("/{project_id}/scene")
def get_scene(
    project_id: str, user: CurrentUserDep, pool: PoolDep, _limit: ReadLimit
) -> SceneDraft:
    project_uuid = parse_id(project_id)
    with connection(pool) as conn:
        row = conn.execute(SELECT_DRAFT, (project_uuid, user.id)).fetchone()
    if row is None:
        raise not_found("Scene")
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
                raise not_found("Scene")
            if draft["revision"] != body.revision:
                raise _revision_conflict()
            if project["status"] not in EDITABLE:  # e.g. `analyzing`: the worker owns the draft
                raise _not_editable()
        issues = validate_scene(scene, photo_file_ids=_photo_ids(conn, project_uuid, user.id))
        if issues:
            raise _invalid("scene_invalid", "The scene has problems.", issues)
        params: tuple[Any, ...]
        try:
            if draft is None:
                params = (project_uuid, user.id, scene.schema_version, Jsonb(body.scene))
                saved = conn.execute(INSERT_DRAFT, params).fetchone()
            else:
                params = (scene.schema_version, Jsonb(body.scene), project_uuid, user.id)
                saved = conn.execute(UPDATE_DRAFT, params).fetchone()
        except psycopg.errors.CheckViolation:  # jsonb over the table's 512 KB check
            raise _too_large() from None
        if project["status"] != "preflight":  # ready -> preflight; approved -> preflight (edited)
            conn.execute(SET_STATUS, ("preflight", project_uuid, user.id))
    assert saved is not None
    return SceneSaved(revision=saved["revision"], warnings=_out(scene_warnings(scene)))


@router.post("/{project_id}/scene/approve", status_code=201)
def approve_scene(
    project_id: str, body: ApproveIn, user: CurrentUserDep, pool: PoolDep, _limit: SubmitLimit
) -> Approved:
    project_uuid = parse_id(project_id)
    with connection(pool) as conn:
        project = conn.execute(LOCK, (project_uuid, user.id)).fetchone()
        if project is None:
            raise not_found()
        draft = conn.execute(SELECT_DRAFT, (project_uuid, user.id)).fetchone()
        if draft is None:
            raise not_found("Scene")
        if draft["revision"] != body.revision:
            raise _revision_conflict()
        if project["status"] == "approved":
            raise ApiError(409, "already_approved", "This scene is already approved.")
        if project["status"] != "preflight":
            raise _not_editable()
        version, document = _readable(draft)
        scene = _parse_scene(document)  # the stored draft is trusted only after parsing again
        photos = _photo_ids(conn, project_uuid, user.id)
        issues = [*validate_scene(scene, photo_file_ids=photos), *approval_issues(scene)]
        if issues:
            raise _invalid("approval_blocked", "The scene can't be approved yet.", issues)
        params = (project_uuid, user.id, version, Jsonb(document), project_uuid)
        row = conn.execute(INSERT_VERSION, params).fetchone()
        conn.execute(SET_STATUS, ("approved", project_uuid, user.id))
    assert row is not None
    return Approved(
        version=row["version"], approved_at=row["approved_at"], warnings=_out(scene_warnings(scene))
    )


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
    if not latest and not (version.isascii() and version.isdigit() and 0 < int(version) <= INT_MAX):
        raise not_found("Version")  # like an unknown one: no hint
    with connection(pool) as conn:
        if latest:
            row = conn.execute(SELECT_LATEST, (project_uuid, user.id)).fetchone()
        else:
            row = conn.execute(SELECT_VERSION, (project_uuid, user.id, int(version))).fetchone()
    if row is None:
        raise not_found("Version")
    schema_version, scene = _readable(row)
    response.headers["Cache-Control"] = LATEST_CACHE if latest else IMMUTABLE_CACHE
    return SceneVersion(
        version=row["version"],
        schema_version=schema_version,
        approved_at=row["approved_at"],
        scene=scene,
    )
