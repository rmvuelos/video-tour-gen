"""Heartbeat of a running job: a side thread stamps `jobs.heartbeat_at` while the task works.

A thread (not a Celery task or a subprocess) because it only does one short UPDATE: pdfium never
runs here (it lives in the sandbox child), and the task's blocking waits release the GIL. If the
worker dies, the thread dies with it and the beat stops: that is the signal.
"""

import logging
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import psycopg

from app.db import Pool, connection
from app.errors import ApiError
from app.worker.limits import HEARTBEAT_INTERVAL_SECONDS

logger = logging.getLogger(__name__)

# Scoped to its own job and only while it runs: a taken-over or finished job is never touched.
BEAT = "update jobs set heartbeat_at = now() where id = %s and user_id = %s and status = 'running'"
JOIN_SECONDS = 2  # a write in flight is harmless once the job is no longer `running`


class JobLost(Exception):
    """The job left `running` under this worker (retried, failed or taken over): stop at once."""


def _beat_until_stopped(
    pool: Pool,
    job: dict[str, Any],
    stop: threading.Event,
    lost: threading.Event,
    interval: float,
) -> None:
    while not stop.wait(interval):
        try:
            with connection(pool) as conn:
                if not conn.execute(BEAT, (job["id"], job["user_id"])).rowcount:
                    lost.set()  # finished or taken over: the worker must stop writing
                    return
        except (ApiError, psycopg.OperationalError) as exc:  # expected: DB blip, no traceback
            logger.warning("heartbeat of job %s failed: %s", job["id"], type(exc).__name__)
        except Exception:  # a missed beat is tolerated (see HEARTBEAT_STALE_SECONDS)
            logger.warning("heartbeat of job %s failed", job["id"], exc_info=True)


@contextmanager
def heartbeat(
    pool: Pool, job: dict[str, Any], interval: float = HEARTBEAT_INTERVAL_SECONDS
) -> Iterator[threading.Event]:
    """Yields the `lost` event: set when the beat finds the job no longer `running`."""
    stop, lost = threading.Event(), threading.Event()
    thread = threading.Thread(
        target=_beat_until_stopped,
        args=(pool, job, stop, lost, interval),
        name="job-heartbeat",
        daemon=True,  # never keeps a dying worker alive
    )
    thread.start()
    try:
        yield lost
    finally:
        stop.set()
        thread.join(JOIN_SECONDS)
