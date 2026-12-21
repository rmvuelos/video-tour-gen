"""The `analyze(job_id)` task: one job = the room hint of every valid photo of a project (D-37).

It only writes hints (`project_files.room_hint*`); it creates no scene draft. It reads the
derivative (no EXIF), never the original. A photo that cannot be classified keeps a null hint
and the job goes on; without a model every hint stays null and the job ends `done`. The claim,
retries and error policy are in `jobrun`.
"""

import functools
import logging
import math
import threading
import time

import psycopg
from celery import Task, signals
from celery.exceptions import SoftTimeLimitExceeded
from psycopg.rows import DictRow

from app.analyze.classifier import HINT_TYPES, RoomClassifier, create_classifier
from app.db import Pool, connection, create_pool
from app.files import _owned_path, input_limits
from app.scene.models import RoomType
from app.storage import DERIVED, ObjectStorage, create_storage
from app.worker import celery_app
from app.worker.heartbeat import JobLost
from app.worker.jobrun import READY_FROM_ANALYZING, STILL_RUNNING, Job, run_job
from app.worker.limits import ANALYZE_HARD_TIME_LIMIT, ANALYZE_SOFT_TIME_LIMIT, MAX_RETRIES

logger = logging.getLogger(__name__)

MODEL_ID_MAX_CHARS = 100  # the column check

# Every query is filtered by user_id: the DB role bypasses RLS (P-5).
PHOTOS = (
    "select id, derived_path from project_files "
    "where project_id = %s and user_id = %s and kind = 'photo' and status = 'valid' "
    "and derived_path is not null order by created_at, id"
)
SET_HINT = (
    "update project_files set room_hint = %s, room_hint_confidence = %s, room_hint_model = %s "
    f"where id = %s and user_id = %s and project_id = %s and kind = 'photo' and {STILL_RUNNING}"
)


@functools.cache
def _dependencies() -> tuple[Pool, ObjectStorage]:
    """Built on the first task, i.e. after the prefork: connections never cross a fork."""
    return create_pool(), create_storage()


@functools.cache
def _classifier() -> RoomClassifier | None:
    """Built inside the job, not with the pool: a model that cannot load ends the job as failed
    (not queued for ever) and never costs a pool per task. A failure is not cached."""
    return create_classifier()


@signals.worker_process_init.connect
def _warm_up_classifier(**_: object) -> None:
    """Loads the model when a prefork child starts (~3 s), not on the first analyze job. It goes
    through `_classifier()`, so analyze reuses this same instance. Any failure is only logged: the
    first job then tries again and fails or degrades exactly as it does without a warm-up."""
    try:
        classifier = _classifier()
        if classifier is not None:
            started = time.monotonic()
            classifier.warm_up()
            logger.info("classifier warmed up in %.1f s", time.monotonic() - started)
    except Exception as exc:  # no model, a bad MANIFEST, a load error: never stop the worker
        logger.warning("could not warm up the classifier: %r", exc)


def _acceptable(hint: tuple[RoomType, float], model_id: str) -> bool:
    """What the database would accept; anything else must not abort the job (a CheckViolation)."""
    room, confidence = hint
    return (
        room in HINT_TYPES
        and isinstance(confidence, int | float)
        and not isinstance(confidence, bool)
        and math.isfinite(confidence)
        and 0 <= confidence <= 1
        and 1 <= len(model_id) <= MODEL_ID_MAX_CHARS
    )


def _classify(
    classifier: RoomClassifier, image: bytes, file_id: object
) -> tuple[RoomType, float] | None:
    try:
        hint = classifier.classify(image)
        if hint is not None and not _acceptable(hint, classifier.model_id):
            logger.warning("the classifier gave an unusable hint for file %s", file_id)
            return None
        return hint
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
        owner = (row["id"], job["user_id"], job["project_id"])
        params = (*hint, classifier.model_id, *owner, job["id"], job["user_id"])
        with connection(pool) as conn:
            if not conn.execute(SET_HINT, params).rowcount:
                raise JobLost


def _set_project(conn: psycopg.Connection[DictRow], job: Job, status: str) -> None:
    """Done, failed or exhausted: the project is never left in `analyzing`, and the editor works
    without suggestions."""
    conn.execute(READY_FROM_ANALYZING, (job["project_id"], job["user_id"]))


@celery_app.task(
    name="analyze", bind=True, max_retries=MAX_RETRIES,
    soft_time_limit=ANALYZE_SOFT_TIME_LIMIT, time_limit=ANALYZE_HARD_TIME_LIMIT,
)  # fmt: skip
def analyze(self: Task, job_id: str) -> None:
    pool, storage = _dependencies()
    run_job(
        self, pool, job_id, "analyze",
        lambda job, lost: _classify_photos(pool, storage, _classifier(), job, lost),
        _set_project,
    )  # fmt: skip
