import threading
import time
from collections.abc import Callable
from typing import Any

import psycopg
import pytest
from celery.exceptions import SoftTimeLimitExceeded

from app.errors import ApiError
from app.worker.heartbeat import heartbeat
from app.worker.limits import HEARTBEAT_INTERVAL_SECONDS, HEARTBEAT_STALE_SECONDS
from tests.fakes import FakePool

JOB = {"id": "job-1", "user_id": "user-1"}
TICK = 0.01
WAIT = 2.0


def until(condition: Callable[[], bool]) -> bool:
    deadline = time.monotonic() + WAIT
    while time.monotonic() < deadline:
        if condition():
            return True
        time.sleep(TICK)
    return False


def beats(pool: FakePool) -> int:
    return len(pool.ran("heartbeat_at"))


@pytest.fixture
def beat_threads() -> Callable[[], list[threading.Thread]]:
    """The heartbeat threads started by this test only (others may run in the same process)."""
    before = set(threading.enumerate())
    return lambda: [
        t for t in threading.enumerate() if t.name == "job-heartbeat" and t not in before
    ]


def test_the_stale_threshold_outlasts_several_missed_beats() -> None:
    assert HEARTBEAT_STALE_SECONDS >= 3 * HEARTBEAT_INTERVAL_SECONDS


def test_it_beats_while_the_block_runs_without_blocking_it() -> None:
    pool: Any = FakePool()

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 2)


def test_it_writes_only_its_own_running_job() -> None:
    pool: Any = FakePool()

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)

    sql = next(sql for sql, _ in pool.calls if "heartbeat_at" in sql)
    assert "where id = %s and user_id = %s and status = 'running'" in sql
    assert set(pool.ran("heartbeat_at")) == {("job-1", "user-1")}


def test_it_stops_when_the_block_ends(
    beat_threads: Callable[[], list[threading.Thread]],
) -> None:
    pool: Any = FakePool()

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)
    after = beats(pool)
    time.sleep(TICK * 10)

    assert beats(pool) == after and not beat_threads()


def test_it_stops_when_the_block_raises(
    beat_threads: Callable[[], list[threading.Thread]],
) -> None:
    pool: Any = FakePool()

    with pytest.raises(RuntimeError), heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)
        raise RuntimeError("boom")

    assert until(lambda: not beat_threads())


def test_it_stops_when_the_job_is_no_longer_running(
    beat_threads: Callable[[], list[threading.Thread]],
) -> None:
    pool: Any = FakePool()
    pool.rowcounts["heartbeat_at"] = 0

    with heartbeat(pool, JOB, TICK) as lost:
        assert until(lambda: not beat_threads())
        assert lost.is_set()

    assert beats(pool) == 1


def test_a_live_job_never_sets_lost() -> None:
    pool: Any = FakePool()

    with heartbeat(pool, JOB, TICK) as lost:
        assert until(lambda: beats(pool) >= 2)
        assert not lost.is_set()


def test_it_stops_on_the_soft_time_limit(
    beat_threads: Callable[[], list[threading.Thread]],
) -> None:
    pool: Any = FakePool()

    with pytest.raises(SoftTimeLimitExceeded), heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)
        raise SoftTimeLimitExceeded()

    assert until(lambda: not beat_threads())


@pytest.mark.parametrize(
    "error", [ApiError(503, "db_unavailable", "down"), psycopg.OperationalError("gone")]
)
def test_expected_database_failures_are_logged_without_a_traceback(
    error: Exception, caplog: pytest.LogCaptureFixture
) -> None:
    pool: Any = FakePool()
    pool.errors["heartbeat_at"] = error

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)

    assert caplog.records and all(r.exc_info is None for r in caplog.records)


def test_an_unexpected_failure_is_logged_with_its_traceback(
    caplog: pytest.LogCaptureFixture,
) -> None:
    pool: Any = FakePool()
    pool.errors["heartbeat_at"] = ValueError("odd")

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)

    assert any(r.exc_info for r in caplog.records)


@pytest.mark.parametrize("error", [psycopg.OperationalError("gone"), ValueError("odd")])
def test_a_failed_write_is_logged_and_the_next_beat_tries_again(error: Exception) -> None:
    pool: Any = FakePool()
    pool.errors["heartbeat_at"] = error

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 3)


def test_the_first_beat_is_one_interval_away() -> None:
    pool: Any = FakePool()

    with heartbeat(pool, JOB):
        time.sleep(TICK * 5)

    assert beats(pool) == 0
