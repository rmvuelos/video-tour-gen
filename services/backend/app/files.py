import logging
from functools import lru_cache
from pathlib import PurePath
from typing import Annotated, Literal
from uuid import UUID, uuid4

import psycopg
from fastapi import APIRouter, Response
from psycopg.rows import DictRow
from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from app.auth import CurrentUserDep
from app.db import PoolDep, connection
from app.errors import ERROR_RESPONSES, ApiError, ErrorDetail
from app.limits import FileRule, InputLimits, load_input_limits
from app.projects import SELECT_ONE
from app.ratelimit import FilesLimit, ReadLimit
from app.scene.models import RoomType
from app.storage import DERIVED, ORIGINALS, ObjectStorage, StorageDep
from app.validation import not_found, parse_id, printable

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/projects", tags=["files"], responses=ERROR_RESPONSES)

THUMB_TTL_SECONDS = 900  # short: a signed URL keeps serving its object until it expires
MAX_BATCH = 11  # 1 plan + 10 photos
MB = 1024 * 1024
# Every query is filtered by user_id: the DB role bypasses RLS (P-5). `for update` serialises
# concurrent uploads/submits of one project, so the counts below cannot race.
EDITABLE_STATUSES = ("draft", "needs_fix")  # the only states where files may change
LOCK = "select id, status from projects where id = %s and user_id = %s for update"
COUNTS = (
    "select kind, count(*) as n from project_files "
    "where project_id = %s and user_id = %s group by kind"
)
INSERT = (
    "insert into project_files (id, project_id, user_id, kind, original_filename, declared_mime, "
    "size_bytes, original_path) values (%s, %s, %s, %s, %s, %s, %s, %s)"
)
SELECT_FILE = (
    "select id, original_path from project_files where id = %s and project_id = %s and user_id = %s"
)
# Bounded by the per-project caps in input-limits (1 plan + 10 photos): no pagination.
LIST_FILES = (
    "select id, kind, original_filename, size_bytes, declared_mime, status, error_code, "
    "page_index, thumb_path, derived_path, original_path, "
    "room_hint, room_hint_confidence "
    "from project_files where project_id = %s and user_id = %s "
    "order by (kind = 'plan') desc, created_at, id"  # same order as jobs.FILES
)
DELETE = "delete from project_files where id = %s and project_id = %s and user_id = %s"
# Rows whose signing failed: they never got a URL, so no object can exist.
DELETE_PENDING = (
    "delete from project_files where id = any(%s) and project_id = %s and user_id = %s "
    "and status = 'pending'"
)


def _plain_name(value: str) -> str:
    if "/" in value or "\\" in value:
        raise ValueError("must not contain / or \\")
    return printable(value)


class FileIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["plan", "photo"]
    filename: Annotated[str, Field(min_length=1, max_length=255), AfterValidator(_plain_name)]
    size: Annotated[int, Field(gt=0)]
    mime: Annotated[str, Field(max_length=100)]


class FilesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    files: Annotated[list[FileIn], Field(min_length=1, max_length=MAX_BATCH)]


class UploadTarget(BaseModel):
    file_id: UUID
    kind: Literal["plan", "photo"]
    mime: str
    upload_url: str  # PUT the raw bytes here with `headers`; the token is inside the URL
    headers: dict[str, str]


class UploadTargets(BaseModel):
    files: list[UploadTarget]


class RoomHint(BaseModel):
    """What the classifier thinks a photo shows. A suggestion: the editor decides (D-37)."""

    type: RoomType
    confidence: float  # 0 to 1


class FileItem(BaseModel):
    id: UUID
    kind: Literal["plan", "photo"]
    filename: str
    size: int
    mime: str
    status: Literal["pending", "uploaded", "valid", "invalid"]
    error_code: str | None
    page_index: int | None
    thumb_url: str | None  # signed, expires after THUMB_TTL_SECONDS; only for valid files
    plan_url: str | None  # signed full derivative of a valid plan, same expiry; none otherwise
    room_hint: RoomHint | None  # photos only, once analyzed; null without a model or on failure


class FileList(BaseModel):
    files: list[FileItem]


def lock_editable_project(
    conn: psycopg.Connection[DictRow], project_id: UUID, user_id: UUID
) -> None:
    row = conn.execute(LOCK, (project_id, user_id)).fetchone()
    if row is None:  # unknown and foreign look the same (anti-IDOR)
        raise not_found()
    if row["status"] not in EDITABLE_STATUSES:
        raise ApiError(
            409,
            "project_not_editable",
            "Files can't be changed while the project is being processed.",
        )


@lru_cache
def input_limits() -> InputLimits:
    return load_input_limits()


def _problem(item: FileIn, rule: FileRule) -> tuple[str, str] | None:
    name = item.filename
    if PurePath(name).suffix.lower() not in rule.extensions or item.mime not in rule.mime_types:
        heic = "heic" in name.lower() or "heic" in item.mime
        hint = "Export as JPG" if heic else f"Use one of: {', '.join(rule.extensions)}"
        return "unsupported_type", f"{name}: this file type is not supported. {hint}."
    if item.size > rule.max_bytes:
        return "too_large", (
            f"{name}: {item.size / MB:.1f} MB; the maximum is {rule.max_bytes // MB} MB. "
            "Reduce it or choose another file."
        )
    return None


def validate(items: list[FileIn], existing: dict[str, int]) -> list[ErrorDetail]:
    """One entry per rejected file."""
    limits = input_limits()
    rules = {"plan": limits.floor_plan, "photo": limits.photos}
    seen = dict(existing)
    errors: list[ErrorDetail] = []
    for index, item in enumerate(items):
        rule = rules[item.kind]
        seen[item.kind] = seen.get(item.kind, 0) + 1
        problem = _problem(item, rule)
        if problem is None and seen[item.kind] > rule.max_count:
            problem = (
                "too_many_files",
                f"{item.filename}: at most {rule.max_count} {item.kind}(s) per project. "
                "Remove one first.",
            )
        if problem:
            code, message = problem
            errors.append(
                ErrorDetail(index=index, filename=item.filename, code=code, message=message)
            )
    return errors


@router.post("/{project_id}/files", status_code=201)
def register_files(
    project_id: str,
    body: FilesIn,
    user: CurrentUserDep,
    pool: PoolDep,
    storage: StorageDep,
    _limit: FilesLimit,
) -> UploadTargets:
    project_uuid = parse_id(project_id)
    planned = [(uuid4(), item) for item in body.files]
    with connection(pool) as conn:  # validate and insert under the lock; no network in here
        lock_editable_project(conn, project_uuid, user.id)
        counts = conn.execute(COUNTS, (project_uuid, user.id)).fetchall()
        errors = validate(body.files, {row["kind"]: row["n"] for row in counts})
        if errors:
            raise ApiError(422, "invalid_files", "Some files cannot be added.", details=errors)
        for file_id, item in planned:
            path = f"{user.id}/{project_uuid}/{file_id}"  # never the user's file name
            row = (file_id, project_uuid, user.id, item.kind, item.filename, item.mime, item.size)
            conn.execute(INSERT, (*row, path))
    try:
        targets = [
            UploadTarget(
                file_id=file_id,
                kind=item.kind,
                mime=item.mime,
                upload_url=storage.signed_upload_url(f"{user.id}/{project_uuid}/{file_id}"),
                headers={"Content-Type": item.mime},
            )
            for file_id, item in planned
        ]
    except ApiError:
        with connection(pool) as conn:  # nothing was handed out: drop the rows to free the slots
            conn.execute(
                DELETE_PENDING, ([file_id for file_id, _ in planned], project_uuid, user.id)
            )
        raise
    return UploadTargets(files=targets)


def _is_owned(path: str, user_id: UUID, project_id: UUID) -> bool:
    """Inside this user's and project's prefix, with plain segments only (no empty, . or ..)."""
    prefix = f"{user_id}/{project_id}/"
    if not path.startswith(prefix) or "%" in path:
        return False
    return all(part not in ("", ".", "..") for part in path[len(prefix) :].split("/"))


def _owned_path(path: str, user_id: UUID, project_id: UUID) -> str:
    """Storage reads and deletes by path: refuse a path outside this user's project prefix."""
    if not _is_owned(path, user_id, project_id):
        logger.error("refusing a storage path outside the project prefix")
        raise ApiError(500, "internal_error", "Something went wrong.")
    return path


def _remove_objects(storage: ObjectStorage, path: str) -> None:
    # shortcut: best effort. An orphaned object is unreachable without a signed URL (private
    # bucket), but a URL already signed keeps serving it until its TTL (THUMB_TTL_SECONDS) runs
    # out, after a delete or a failed cleanup alike. A periodic sweep would reclaim the space.
    try:
        storage.delete(ORIGINALS, [path])
        storage.delete_prefix(DERIVED, path)
    except ApiError:
        logger.warning("orphaned storage objects left behind: %s", path)


@router.delete("/{project_id}/files/{file_id}", status_code=204)
def delete_file(
    project_id: str,
    file_id: str,
    user: CurrentUserDep,
    pool: PoolDep,
    storage: StorageDep,
    _limit: FilesLimit,
) -> Response:
    project_uuid, file_uuid = parse_id(project_id), parse_id(file_id, "File")
    with connection(pool) as conn:
        lock_editable_project(conn, project_uuid, user.id)
        row = conn.execute(SELECT_FILE, (file_uuid, project_uuid, user.id)).fetchone()
        if row is None:
            raise not_found("File")
        path = _owned_path(row["original_path"], user.id, project_uuid)
        conn.execute(DELETE, (file_uuid, project_uuid, user.id))
    _remove_objects(storage, path)
    return Response(status_code=204)


def _own_derivative(row: DictRow, name: str, user_id: UUID, project_id: UUID) -> str | None:
    """The path of `name` next to the row's original, only if the row owns it as stored."""
    original = row["original_path"]
    if original and _is_owned(original, user_id, project_id):
        return f"{original}/{name}"
    return None


def _signed_derivatives(
    storage: ObjectStorage, rows: list[DictRow], user_id: UUID, project_id: UUID
) -> dict[str, str]:
    """Signed URLs by path (thumbnails, and the full derivative of plans), one batch.

    Best effort: a listing never fails for them.
    """
    paths: list[str] = []
    for row in rows:
        if row["status"] != "valid":
            continue
        wanted = [("thumb.jpg", row["thumb_path"])]
        if row["kind"] == "plan":
            wanted.append(("main.png", row["derived_path"]))  # the name the worker gives a plan
        for name, stored in wanted:
            if not stored:
                continue
            if stored == _own_derivative(row, name, user_id, project_id):
                paths.append(stored)
            else:
                logger.error("not signing a derivative that is not its file's own")
    if not paths:
        return {}
    try:
        return storage.signed_urls(DERIVED, paths, THUMB_TTL_SECONDS)
    except ApiError:
        logger.warning("listing files without thumbnails or plan URLs: storage could not sign them")
        return {}


def _plan_url(urls: dict[str, str], row: DictRow, user_id: UUID, project_id: UUID) -> str | None:
    # the stored path must be the plan's own main.png: a thumbnail's URL is not the plan's
    own = _own_derivative(row, "main.png", user_id, project_id)
    if row["kind"] != "plan" or not own or row["derived_path"] != own:
        return None
    return urls.get(own)


def _room_hint(row: DictRow) -> RoomHint | None:
    if row["kind"] != "photo" or row["room_hint"] is None:
        return None
    return RoomHint(type=row["room_hint"], confidence=row["room_hint_confidence"])


@router.get("/{project_id}/files")
def list_files(
    project_id: str, user: CurrentUserDep, pool: PoolDep, storage: StorageDep, _limit: ReadLimit
) -> FileList:
    project_uuid = parse_id(project_id)
    with connection(pool) as conn:  # a read: no lock
        if conn.execute(SELECT_ONE, (project_uuid, user.id)).fetchone() is None:
            raise not_found()
        rows = conn.execute(LIST_FILES, (project_uuid, user.id)).fetchall()
    urls = _signed_derivatives(storage, rows, user.id, project_uuid)  # no connection held
    return FileList(
        files=[
            FileItem(
                id=r["id"],
                kind=r["kind"],
                filename=r["original_filename"],
                size=r["size_bytes"],
                mime=r["declared_mime"],
                status=r["status"],
                error_code=r["error_code"],
                page_index=r["page_index"],
                thumb_url=urls.get(r["thumb_path"] or ""),
                plan_url=_plan_url(urls, r, user.id, project_uuid),
                room_hint=_room_hint(r),
            )
            for r in rows
        ]
    )
