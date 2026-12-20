"""What every job task shares: claim, heartbeat, finish and the error policy.

A task (`ingest`, `analyze`) only supplies its work and what a finished job does to the project.
Each DB step is its own short transaction and no network call happens while a connection is held.
Only Storage/DB outages are retried. A failed attempt puts the job back in `queued` so the claim
can win again.
"""

import logging
import threading
from collections.abc import Callable
from typing import Any

import psycopg
from celery import Task
from celery.exceptions import SoftTimeLimitExceeded
from psycopg.rows import DictRow

from app.db import Pool, connection
from app.errors import ApiError
from app.worker.heartbeat import JobLost, heartbeat
from app.worker.limits import (
    BACKOFF_SECONDS,
    MAX_ATTEMPTS,
    MAX_RETRIES,
    STALE_RUNNING_SECONDS,
)

logger = logging.getLogger(__name__)

TRANSIENT = (ApiError, psycopg.OperationalError)  # candidates: see _is_transient
RETRYABLE_STATUS = (502, 503)  # Storage or DB is down; any other ApiError is a bug

# Every query is filtered by user_id: the DB role bypasses RLS (P-5).
# `running` + an old claim = the worker died: the redelivered message may take the job over.
RECLAIMABLE = (
    "(status = 'queued' or (status = 'running' and claimed_at < "
    f"now() - make_interval(secs => {STALE_RUNNING_SECONDS})))"
)
# The type keeps a task from claiming a job of another kind that got its id by mistake.
CLAIM = (
    "update jobs set status = 'running', claimed_at = now(), heartbeat_at = now(), "
    "started_at = coalesce(started_at, now()), attempts = attempts + 1 "
    f"where id = %s and type = %s and attempts < %s and {RECLAIMABLE} "
    "returning id, project_id, user_id"
)
EXHAUST = (
    "update jobs set status = 'failed', error_code = 'worker_lost', finished_at = now() "
    f"where id = %s and type = %s and attempts >= %s and {RECLAIMABLE} "
    "returning id, project_id, user_id"
)
# A worker whose job was retried or failed under it must not write: a write only applies while its
# own job is still `running` (the new job owns the rows now).
STILL_RUNNING = "exists (select 1 from jobs where id = %s and user_id = %s and status = 'running')"
REQUEUE = "update jobs set status = 'queued' where id = %s and user_id = %s and status = 'running'"
FINISH = (
    "update jobs set status = %s, error_code = %s, finished_at = now(), "
    "duration_ms = (extract(epoch from now() - started_at) * 1000)::int "
    "where id = %s and user_id = %s and status = 'running'"
)

INSERT_JOB = (
    "insert into jobs (project_id, user_id, type) values (%s, %s, %s) "
    "returning id, project_id, status, created_at"
)
FAIL_JOB = (
    "update jobs set status = 'failed', error_code = 'enqueue_failed', finished_at = now() "
    "where id = %s and user_id = %s and status = 'queued'"
)

# Only while analyzing: a late job must not overwrite preflight or approved.
READY_FROM_ANALYZING = (
    "update projects set status = 'ready' where id = %s and user_id = %s and status = 'analyzing'"
)

Job = dict[str, Any]
Work = Callable[[Job, threading.Event], None]  # raises JobLost as soon as the job is not ours
# What a job that ended does to its project, in the same transaction as FINISH. It only runs when
# this worker really finished the job (a taken-over job is left be). What it returns runs after
# the commit (a message to the broker must not leave before the rows it names exist).
AfterFinish = Callable[[psycopg.Connection[DictRow], Job, str], Callable[[], None] | None]


def _is_transient(exc: Exception) -> bool:
    if isinstance(exc, ApiError):
        return exc.status_code in RETRYABLE_STATUS
    return True  # OperationalError


def finish(
    pool: Pool, job: Job, status: str, after_finish: AfterFinish, error: str | None = None
) -> None:
    after_commit = None
    with connection(pool) as conn:
        finished = conn.execute(FINISH, (status, error, job["id"], job["user_id"]))
        if finished.rowcount:  # 0: the job was taken over; leave it be
            after_commit = after_finish(conn, job, status)
    if after_commit:
        after_commit()


def _give_up(pool: Pool, job: Job | None, error: str, after_finish: AfterFinish) -> None:
    if job is None:
        return
    try:
        finish(pool, job, "failed", after_finish, error)
    except TRANSIENT:  # nothing more to do: the stale job stays visible as running
        logger.error("could not mark job %s as failed", job["id"])


def _requeue(pool: Pool, job: Job, after_finish: AfterFinish) -> bool:
    """Back to `queued` so the retry can claim it again. If even that fails, give up (or, when the
    database is gone, leave it `running`: the stale-claim recovery picks it up)."""
    try:
        with connection(pool) as conn:
            conn.execute(REQUEUE, (job["id"], job["user_id"]))
    except TRANSIENT:
        logger.error("could not requeue job %s", job["id"])
        _give_up(pool, job, "storage_unavailable", after_finish)
        return False
    return True


def _claim(pool: Pool, job_id: str, job_type: str, after_finish: AfterFinish) -> Job | None:
    with connection(pool) as conn:
        job: Job | None = conn.execute(CLAIM, (job_id, job_type, MAX_ATTEMPTS)).fetchone()
        if job is None:  # a worker that keeps dying on this job: stop the loop
            exhausted = conn.execute(EXHAUST, (job_id, job_type, MAX_ATTEMPTS)).fetchone()
            if exhausted:
                # The post-commit callback it may return is dropped: no after_finish queues
                # anything for a failure (only a `done` ingest does).
                after_finish(conn, exhausted, "failed")
    return job


def run_job(
    task: Task, pool: Pool, job_id: str, job_type: str, work: Work, after_finish: AfterFinish
) -> None:
    job: Job | None = None
    try:
        job = _claim(pool, job_id, job_type, after_finish)
        if job is None:  # claimed, finished or unknown: a duplicate message does nothing
            return
        with heartbeat(pool, job) as lost:  # stops on success, error and SoftTimeLimitExceeded
            work(job, lost)
        finish(pool, job, "done", after_finish)
    except JobLost:  # retried or failed under us: the new job owns the rows; no requeue, no retry
        logger.warning("job %s left running under this worker; abandoned", job and job["id"])
    except TRANSIENT as exc:
        if not _is_transient(exc):
            _give_up(pool, job, "internal_error", after_finish)
            raise
        if task.request.retries >= MAX_RETRIES:
            _give_up(pool, job, "storage_unavailable", after_finish)
            return
        if job and not _requeue(pool, job, after_finish):
            return
        raise task.retry(exc=exc, countdown=BACKOFF_SECONDS * 2**task.request.retries) from exc
    except SoftTimeLimitExceeded:
        _give_up(pool, job, "timeout", after_finish)
    except Exception:
        _give_up(pool, job, "internal_error", after_finish)
        raise
