"""The `analyze(job_id)` task: one job = the room hint of every valid photo of a project (D-37).

It only writes hints (`project_files.room_hint*`); it creates no scene draft. It reads the
derivative (no EXIF), never the original. A photo that cannot be classified keeps a null hint
and the job goes on; without a model every hint stays null and the job ends `done`. The claim,
retries and error policy are in `jobrun`.
"""

import functools
import logging
import threading

import psycopg
from celery import Task
from celery.exceptions import SoftTimeLimitExceeded
from psycopg.rows import DictRow

from app.analyze.classifier import RoomClassifier, create_classifier
from app.db import Pool, connection, create_pool
from app.files import _owned_path, input_limits
from app.storage import DERIVED, ObjectStorage, create_storage
from app.worker import celery_app
from app.worker.heartbeat import JobLost
from app.worker.jobrun import STILL_RUNNING, Job, run_job
from app.worker.limits import ANALYZE_HARD_TIME_LIMIT, ANALYZE_SOFT_TIME_LIMIT, MAX_RETRIES

logger = logging.getLogger(__name__)

# Every query is filtered by user_id: the DB role bypasses RLS (P-5).
PHOTOS = (
    "select id, derived_path from project_files "
    "where project_id = %s and user_id = %s and kind = 'photo' and status = 'valid' "
    "and derived_path is not null order by created_at, id"
)
SET_HINT = (
    "update project_files set room_hint = %s, room_hint_confidence = %s, room_hint_model = %s "
    f"where id = %s and user_id = %s and {STILL_RUNNING}"
)
# Only while analyzing: a late job must not overwrite preflight or approved.
SET_PROJECT = (
    "update projects set status = 'ready' where id = %s and user_id = %s and status = 'analyzing'"
)


@functools.cache
def _dependencies() -> tuple[Pool, ObjectStorage, RoomClassifier | None]:
    """Built on the first task, i.e. after the prefork: connections never cross a fork."""
    return create_pool(), create_storage(), create_classifier()


def _classify(
    classifier: RoomClassifier, image: bytes, file_id: object
) -> tuple[str, float] | None:
    try:
        return classifier.classify(image)
    except SoftTimeLimitExceeded:  # an Exception in Celery: the job's, not the photo's
        raise
    except Exception as exc:  # the photo keeps a null hint; the others are still worth it
        logger.warning("could not classify file %s: %s", file_id, type(exc).__name__)
        return None


def _classify_photos(
    pool: Pool,
    storage: ObjectStorage,
    classifier: RoomClassifier | None,
    job: Job,
    lost: threading.Event,
) -> None:
    """Raises JobLost as soon as the heartbeat or a refused write shows the job is not ours."""
    if classifier is None:
        return
    with connection(pool) as conn:
        rows = conn.execute(PHOTOS, (job["project_id"], job["user_id"])).fetchall()
    cap = input_limits().photos.max_bytes
    for row in rows:
        if lost.is_set():
            raise JobLost
        derived = _owned_path(row["derived_path"], job["user_id"], job["project_id"])
        image = storage.download(DERIVED, derived, cap)  # network: no connection held
        if image is None or len(image) > cap:
            logger.warning("derivative of file %s is missing or too large", row["id"])
            continue
        hint = _classify(classifier, image, row["id"])
        if lost.is_set():
            raise JobLost
        if hint is None:
            continue
        params = (*hint, classifier.model_id, row["id"], job["user_id"], job["id"], job["user_id"])
        with connection(pool) as conn:
            if not conn.execute(SET_HINT, params).rowcount:
                raise JobLost


def _set_project(conn: psycopg.Connection[DictRow], job: Job, status: str) -> None:
    if status == "done":
        conn.execute(SET_PROJECT, (job["project_id"], job["user_id"]))


@celery_app.task(
    name="analyze", bind=True, max_retries=MAX_RETRIES,
    soft_time_limit=ANALYZE_SOFT_TIME_LIMIT, time_limit=ANALYZE_HARD_TIME_LIMIT,
)  # fmt: skip
def analyze(self: Task, job_id: str) -> None:
    pool, storage, classifier = _dependencies()
    run_job(
        self, pool, job_id, "analyze",
        lambda job, lost: _classify_photos(pool, storage, classifier, job, lost),
        _set_project,
    )  # fmt: skip
