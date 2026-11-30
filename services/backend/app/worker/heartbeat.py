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

from app.db import Pool, connection
from app.worker.limits import HEARTBEAT_INTERVAL_SECONDS

logger = logging.getLogger(__name__)

# Scoped to its own job and only while it runs: a taken-over or finished job is never touched.
BEAT = "update jobs set heartbeat_at = now() where id = %s and user_id = %s and status = 'running'"
JOIN_SECONDS = 2  # a write in flight is harmless once the job is no longer `running`


def _beat_until_stopped(
    pool: Pool, job: dict[str, Any], stop: threading.Event, interval: float
) -> None:
    while not stop.wait(interval):
        try:
            with connection(pool) as conn:
                if not conn.execute(BEAT, (job["id"], job["user_id"])).rowcount:
                    return  # finished or taken over: nothing left to keep alive
        except Exception:  # a missed beat is tolerated (see HEARTBEAT_STALE_SECONDS)
            logger.warning("heartbeat of job %s failed", job["id"], exc_info=True)


@contextmanager
def heartbeat(
    pool: Pool, job: dict[str, Any], interval: float = HEARTBEAT_INTERVAL_SECONDS
) -> Iterator[None]:
    stop = threading.Event()
    thread = threading.Thread(
        target=_beat_until_stopped,
        args=(pool, job, stop, interval),
        name="job-heartbeat",
        daemon=True,  # never keeps a dying worker alive
    )
    thread.start()
    try:
        yield
    finally:
        stop.set()
        thread.join(JOIN_SECONDS)
