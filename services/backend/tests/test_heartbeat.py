import threading
import time
from collections.abc import Callable
from typing import Any

import psycopg
import pytest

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


def beat_threads() -> list[threading.Thread]:
    return [t for t in threading.enumerate() if t.name == "job-heartbeat"]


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


def test_it_stops_when_the_block_ends() -> None:
    pool: Any = FakePool()

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)
    after = beats(pool)
    time.sleep(TICK * 10)

    assert beats(pool) == after and not beat_threads()


def test_it_stops_when_the_block_raises() -> None:
    pool: Any = FakePool()

    with pytest.raises(RuntimeError), heartbeat(pool, JOB, TICK):
        assert until(lambda: beats(pool) >= 1)
        raise RuntimeError("boom")

    assert until(lambda: not beat_threads())


def test_it_stops_when_the_job_is_no_longer_running() -> None:
    pool: Any = FakePool()
    pool.rowcounts["heartbeat_at"] = 0

    with heartbeat(pool, JOB, TICK):
        assert until(lambda: not beat_threads())

    assert beats(pool) == 1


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
