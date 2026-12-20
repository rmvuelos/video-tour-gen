"""The `ingest(job_id)` task: one job = every `uploaded` file of a project.

Celery prefork only (never threads: pdfium), apart from the heartbeat's side thread. The claim,
retries and error policy are in `jobrun`. A bad file is a result (`invalid` + code), never an
error, and files already done are skipped on a retry.
"""

import functools
import logging
import threading
from collections.abc import Callable
from typing import Any

import psycopg
from celery import Task
from celery.exceptions import SoftTimeLimitExceeded
from psycopg.rows import DictRow

from app.db import Pool, connection, create_pool
from app.files import _owned_path, input_limits
from app.ingest import IngestError, IngestErrorCode
from app.ingest.media import FileKind
from app.ingest.sandbox import process_file
from app.storage import DERIVED, ORIGINALS, ObjectStorage, create_storage
from app.worker import celery_app
from app.worker.heartbeat import JobLost
from app.worker.jobrun import (
    FAIL_JOB,
    INSERT_JOB,
    READY_FROM_ANALYZING,
    STILL_RUNNING,
    TRANSIENT,
    Job,
    run_job,
)
from app.worker.limits import HARD_TIME_LIMIT, MAX_RETRIES, SOFT_TIME_LIMIT

logger = logging.getLogger(__name__)

FILES = (
    "select id, kind, page_index, original_path from project_files "
    "where project_id = %s and user_id = %s and status = 'uploaded' "
    "order by (kind = 'plan') desc, created_at, id"
)
VALID = (
    "update project_files set status = 'valid', error_code = null, width = %s, height = %s, "
    f"derived_path = %s, thumb_path = %s where id = %s and user_id = %s and {STILL_RUNNING}"
)
INVALID = (
    "update project_files set status = 'invalid', error_code = %s "
    f"where id = %s and user_id = %s and {STILL_RUNNING}"
)
UNFINISHED = (
    "select count(*) filter (where status <> 'valid') as bad from project_files "
    "where project_id = %s and user_id = %s"
)
# Only while ingesting: a late job must not overwrite preflight or approved.
SET_PROJECT = (
    "update projects set status = %s where id = %s and user_id = %s and status = 'ingesting'"
)


@functools.cache
def _dependencies() -> tuple[Pool, ObjectStorage]:
    """Built on the first task, i.e. after the prefork: connections never cross a fork."""
    return create_pool(), create_storage()


def _max_bytes(kind: FileKind) -> int:
    limits = input_limits()
    return (limits.floor_plan if kind == "plan" else limits.photos).max_bytes


def _store(
    storage: ObjectStorage, row: dict[str, Any], job: Job
) -> tuple[Any, ...] | IngestErrorCode:
    """Download, derive, upload. Returns the VALID params, or the file's error code."""
    kind: FileKind = row["kind"]
    path = _owned_path(row["original_path"], job["user_id"], job["project_id"])
    original = storage.download(ORIGINALS, path, _max_bytes(kind))  # capped stream
    if original is None:
        return IngestErrorCode.ORIGINAL_MISSING
    if len(original) > _max_bytes(kind):  # before any parsing
        return IngestErrorCode.FILE_TOO_LARGE
    try:
        derived = process_file(original, kind, row["page_index"] or 0)
    except IngestError as exc:
        return exc.code
    main = f"{row['original_path']}/main.{derived.extension}"
    thumb = f"{row['original_path']}/thumb.jpg"
    storage.upload(DERIVED, main, derived.main, f"image/{'png' if kind == 'plan' else 'jpeg'}")
    storage.upload(DERIVED, thumb, derived.thumb, "image/jpeg")
    return derived.width, derived.height, main, thumb


def _process_files(pool: Pool, storage: ObjectStorage, job: Job, lost: threading.Event) -> None:
    """Raises JobLost as soon as the heartbeat or a refused write shows the job is not ours."""
    with connection(pool) as conn:
        rows = conn.execute(FILES, (job["project_id"], job["user_id"])).fetchall()
    owner = (job["id"], job["user_id"])
    for row in rows:
        if lost.is_set():
            raise JobLost
        result = _store(storage, row, job)  # network and CPU: no connection held
        if lost.is_set():
            raise JobLost
        with connection(pool) as conn:
            if isinstance(result, IngestErrorCode):
                written = conn.execute(INVALID, (result.value, row["id"], job["user_id"], *owner))
            else:
                written = conn.execute(VALID, (*result, row["id"], job["user_id"], *owner))
            if not written.rowcount:
                raise JobLost


def _enqueue_analyze(pool: Pool, analyze_job: Job) -> None:
    """After the commit. A refused message must not leave the project waiting for ever: the job
    fails (`enqueue_failed`) and the project goes back to `ready`, usable without suggestions."""
    try:
        celery_app.send_task("analyze", args=[str(analyze_job["id"])])
        return
    except SoftTimeLimitExceeded:  # an Exception in Celery: the task's, not the broker's
        raise
    except Exception as exc:  # any broker error: the user must not be left in `analyzing`
        logger.error("enqueue failed for job %s: %s", analyze_job["id"], type(exc).__name__)
    try:
        with connection(pool) as conn:
            conn.execute(FAIL_JOB, (analyze_job["id"], analyze_job["user_id"]))
            conn.execute(READY_FROM_ANALYZING, (analyze_job["project_id"], analyze_job["user_id"]))
    except TRANSIENT:  # the job stays queued: it goes stale and the user can skip it
        logger.error("could not release project %s after enqueue_failed", analyze_job["project_id"])


def _after_ingest(
    pool: Pool, conn: psycopg.Connection[DictRow], job: Job, status: str
) -> Callable[[], None] | None:
    """A clean ingest moves the project to `analyzing` and creates its analyze job in this same
    transaction; the message goes out after the commit."""
    if status != "done":  # a failed ingest leaves the project `ingesting`: the user retries
        return None
    args = (job["project_id"], job["user_id"])
    unfinished = conn.execute(UNFINISHED, args).fetchone()
    if unfinished and unfinished["bad"]:
        conn.execute(SET_PROJECT, ("needs_fix", *args))
        return None
    if not conn.execute(SET_PROJECT, ("analyzing", *args)).rowcount:  # a late job: it moved on
        return None
    created = conn.execute(INSERT_JOB, (*args, "analyze")).fetchone()
    if created is None:
        return None
    analyze_job = {**created, "user_id": job["user_id"]}
    return functools.partial(_enqueue_analyze, pool, analyze_job)


@celery_app.task(
    name="ingest", bind=True, max_retries=MAX_RETRIES,
    soft_time_limit=SOFT_TIME_LIMIT, time_limit=HARD_TIME_LIMIT,
)  # fmt: skip
def ingest(self: Task, job_id: str) -> None:
    pool, storage = _dependencies()
    run_job(
        self, pool, job_id, "ingest",
        lambda job, lost: _process_files(pool, storage, job, lost),
        functools.partial(_after_ingest, pool),
    )  # fmt: skip
