import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

import psycopg
import pytest
from celery.exceptions import Retry, SoftTimeLimitExceeded

import app.worker.ingest as job_module
import app.worker.jobrun as jobrun_module
from app.errors import ApiError
from app.files import input_limits
from app.ingest import IngestError, IngestErrorCode
from app.ingest.sandbox import Cancelled, Derived, Limits
from app.storage import TRANSFER_SECONDS
from app.worker import celery_app
from app.worker.heartbeat import JobLost
from app.worker.ingest import ingest
from tests.fakes import FakePool, FakeStorage

JOB, PROJECT, USER_ID = (str(uuid.uuid4()) for _ in range(3))
FILE = str(uuid.uuid4())
PATH = f"{USER_ID}/{PROJECT}/{FILE}"
CLAIMED = [{"id": JOB, "project_id": PROJECT, "user_id": USER_ID}]
ANALYZE_JOB = str(uuid.uuid4())
ROW = {"id": FILE, "kind": "photo", "page_index": None, "original_path": PATH, "size_bytes": 4}
DERIVED = Derived(b"main", b"thumb", 20, 10, "jpg")
JOB_DICT = {"id": JOB, "project_id": PROJECT, "user_id": USER_ID}


class Env:
    def __init__(self) -> None:
        self.pool = FakePool()
        self.storage = FakeStorage(self.pool)
        self.processed: list[tuple[str, int]] = []
        self.sent: list[tuple[str, list[str], int]] = []  # open connections at send time
        self.send_error: Exception | None = None
        self.outcome: Derived | Exception = DERIVED
        self.pool.on("set status = 'running'", CLAIMED)
        self.pool.on("status = 'uploaded'", [ROW])
        self.pool.on("count(*)", [{"bad": 0}])
        self.pool.on(
            "insert into jobs",
            [{"id": ANALYZE_JOB, "project_id": PROJECT, "status": "queued", "created_at": None}],
        )
        self.storage.objects[("originals", PATH)] = b"orig"


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> Iterator[Env]:
    state = Env()

    def fake_process(data: bytes, kind: str, page_index: int, **_: Any) -> Derived:
        state.processed.append((kind, page_index))
        if isinstance(state.outcome, Exception):
            raise state.outcome
        return state.outcome

    def fake_send_task(name: str, args: list[str]) -> None:
        if state.send_error:
            raise state.send_error
        state.sent.append((name, args, state.pool.open_connections))

    monkeypatch.setattr(job_module, "process_file", fake_process)
    monkeypatch.setattr(celery_app, "send_task", fake_send_task)
    monkeypatch.setattr(job_module, "_dependencies", lambda: (state.pool, state.storage))
    yield state


def run(job_id: str = JOB) -> Any:
    return job_module.ingest.apply(args=[job_id])


def test_a_job_that_is_not_queued_is_left_alone(env: Env) -> None:
    env.pool.answers.clear()
    env.pool.on("status = 'uploaded'", [ROW])

    run()

    assert env.processed == [] and not env.pool.ran("update jobs set status = %s")


def test_valid_file_gets_derivatives_uploaded_and_recorded(env: Env) -> None:
    run()

    assert env.storage.objects[("derived", f"{PATH}/main.jpg")] == b"main"
    assert env.storage.objects[("derived", f"{PATH}/thumb.jpg")] == b"thumb"
    saved = env.pool.ran("set status = 'valid'")
    assert saved == [(20, 10, f"{PATH}/main.jpg", f"{PATH}/thumb.jpg", FILE, USER_ID, JOB, USER_ID)]
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)
    assert env.pool.ran("update projects set status")[0][0] == "analyzing"


def test_a_plan_is_rendered_from_its_page(env: Env) -> None:
    env.pool.answers[1] = ("status = 'uploaded'", [{**ROW, "kind": "plan", "page_index": 2}])

    run()

    assert env.processed == [("plan", 2)]


def test_validation_error_marks_the_file_invalid_and_the_project_needs_fix(env: Env) -> None:
    env.outcome = IngestError(IngestErrorCode.PDF_ENCRYPTED)
    env.pool.answers[2] = ("count(*)", [{"bad": 1}])

    run()

    assert env.pool.ran("set status = 'invalid'") == [
        ("pdf_encrypted", FILE, USER_ID, JOB, USER_ID)
    ]
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)
    assert env.pool.ran("update projects set status")[0][0] == "needs_fix"


@pytest.mark.parametrize(
    ("objects", "code"),
    [({}, "original_missing"), ({("originals", PATH): b"x" * (13 * 1024**2)}, "file_too_large")],
)
def test_missing_or_oversized_original_is_invalid_without_processing(
    env: Env, objects: dict[tuple[str, str], bytes], code: str
) -> None:
    env.storage.objects = objects

    run()

    assert env.processed == []
    assert env.pool.ran("set status = 'invalid'")[0][0] == code


def test_transient_storage_error_requeues_the_job_and_retries(env: Env) -> None:
    env.storage.upload_errors = [ApiError(502, "storage_unavailable", "down")]

    result = run()

    assert env.pool.ran("set status = 'queued'")  # the claim can win again
    assert result.successful()  # eager retry ran the second attempt
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)


def test_retries_are_exhausted_then_the_job_fails(env: Env) -> None:
    env.storage.upload_errors = [ApiError(502, "storage_unavailable", "down")] * 10

    run()

    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "storage_unavailable")


def test_unexpected_error_fails_the_job_and_is_not_retried(env: Env) -> None:
    env.outcome = RuntimeError("bug")

    result = run()

    assert result.failed()
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "internal_error")
    assert Retry not in {type(result.result)}


def test_a_path_outside_the_project_prefix_fails_the_job_without_touching_storage(
    env: Env,
) -> None:
    env.pool.answers[1] = ("status = 'uploaded'", [{**ROW, "original_path": "other/p/f"}])

    run()

    assert env.storage.download_caps == [] and env.processed == []
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "internal_error")


def test_only_502_and_503_are_retried(env: Env) -> None:
    env.storage.upload_errors = [ApiError(500, "internal_error", "bug")]

    run()

    assert not env.pool.ran("set status = 'queued'")
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "internal_error")


def test_the_download_is_capped_at_the_input_limit(env: Env) -> None:
    run()

    assert env.storage.download_caps == [input_limits().photos.max_bytes]


def test_time_limits_cover_every_file_of_a_project() -> None:
    files = 1 + input_limits().photos.max_count
    per_file = 3 * TRANSFER_SECONDS + Limits().wall_seconds

    assert ingest.soft_time_limit >= files * per_file
    assert ingest.time_limit > ingest.soft_time_limit


def test_an_unclaimable_job_with_no_attempts_left_is_failed_as_worker_lost(env: Env) -> None:
    env.pool.answers.clear()

    run()

    exhausted = env.pool.ran("worker_lost")
    assert exhausted and exhausted[0][-1] == 5  # MAX_ATTEMPTS
    assert "claimed_at" in next(sql for sql, _ in env.pool.calls if "set status = 'running'" in sql)


def test_a_requeue_that_fails_gives_up_instead_of_leaving_the_job_running(env: Env) -> None:
    env.storage.upload_errors = [ApiError(502, "storage_unavailable", "down")]
    env.pool.errors["set status = 'queued'"] = psycopg.OperationalError("gone")

    result = run()

    assert result.successful()  # no retry was scheduled
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "storage_unavailable")


def test_the_project_is_untouched_when_the_job_was_not_running_any_more(env: Env) -> None:
    env.pool.rowcounts["update jobs set status = %s"] = 0

    run()

    assert not env.pool.ran("update projects set status")


def test_the_claim_starts_the_heartbeat_clock(env: Env) -> None:
    run()

    claim = next(sql for sql, _ in env.pool.calls if "set status = 'running'" in sql)
    assert "heartbeat_at = now()" in claim


def test_the_heartbeat_wraps_the_file_processing_and_stops_on_any_outcome(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    events: list[str] = []

    @contextmanager
    def fake_heartbeat(pool: Any, job: Any) -> Iterator[threading.Event]:
        events.append("start")
        try:
            yield threading.Event()
        finally:
            events.append("stop")

    def process(data: bytes, kind: str, page_index: int, **_: Any) -> Derived:
        events.append("process")
        if isinstance(env.outcome, Exception):
            raise env.outcome
        return env.outcome

    monkeypatch.setattr(jobrun_module, "heartbeat", fake_heartbeat)
    monkeypatch.setattr(job_module, "process_file", process)

    run()
    assert events == ["start", "process", "stop"]

    events.clear()
    env.outcome = RuntimeError("bug")
    run()
    assert events == ["start", "process", "stop"]


def lost_heartbeat(env: Env, monkeypatch: pytest.MonkeyPatch) -> None:
    @contextmanager
    def lost(pool: Any, job: Any) -> Iterator[threading.Event]:
        event = threading.Event()
        event.set()  # the heartbeat saw the job leave `running`
        yield event

    monkeypatch.setattr(jobrun_module, "heartbeat", lost)


def test_a_lost_job_is_abandoned_before_touching_any_file(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    lost_heartbeat(env, monkeypatch)

    result = run()

    assert result.successful()  # no Celery retry, no raise
    assert env.processed == [] and env.storage.download_caps == []
    assert not env.pool.ran("update project_files") and not env.pool.ran("count(*)")
    assert not env.pool.ran("set status = 'queued'") and not env.pool.ran(
        "update jobs set status = %s"
    )


def test_the_file_write_only_applies_while_its_job_is_running(env: Env) -> None:
    run()

    write = next(sql for sql, _ in env.pool.calls if "set status = 'valid'" in sql)
    assert (
        "exists (select 1 from jobs where id = %s and user_id = %s and status = 'running')" in write
    )
    params = env.pool.ran("set status = 'valid'")[0]
    assert params[-2:] == (JOB, USER_ID)


@pytest.mark.parametrize("fragment", ["set status = 'valid'", "set status = 'invalid'"])
def test_a_refused_file_write_aborts_without_requeue_or_finish(env: Env, fragment: str) -> None:
    if fragment.endswith("'invalid'"):
        env.outcome = IngestError(IngestErrorCode.PDF_ENCRYPTED)
    env.pool.rowcounts[fragment] = 0

    result = run()

    assert result.successful()
    assert not env.pool.ran("set status = 'queued'") and not env.pool.ran(
        "update jobs set status = %s"
    )
    assert not env.pool.ran("update projects set status")


def test_a_clean_ingest_starts_the_analysis_in_the_same_transaction(env: Env) -> None:
    run()

    assert env.pool.ran("update projects set status") == [("analyzing", PROJECT, USER_ID)]
    assert env.pool.ran("insert into jobs") == [(PROJECT, USER_ID, "analyze")]
    sqls = [sql for sql, _ in env.pool.calls]
    order = [
        next(i for i, q in enumerate(sqls) if fragment in q)
        for fragment in (
            "update jobs set status = %s",
            "count(*)",
            "update projects",
            "insert into",
        )
    ]
    assert order == sorted(order)  # job done, then the project, then the analyze job


def test_the_analyze_message_goes_out_after_the_commit(env: Env) -> None:
    run()

    assert env.sent == [("analyze", [ANALYZE_JOB], 0)]  # no connection open: committed


def test_files_that_need_fixing_start_no_analysis(env: Env) -> None:
    env.pool.answers[2] = ("count(*)", [{"bad": 1}])

    run()

    assert env.pool.ran("update projects set status")[0][0] == "needs_fix"
    assert env.pool.ran("insert into jobs") == [] and env.sent == []


def test_a_project_that_moved_on_starts_no_analysis(env: Env) -> None:
    env.pool.rowcounts["update projects set status"] = 0  # no longer `ingesting`

    run()

    assert env.pool.ran("insert into jobs") == [] and env.sent == []


def test_a_failed_ingest_starts_no_analysis_and_leaves_the_project(env: Env) -> None:
    env.outcome = RuntimeError("bug")

    run()

    assert env.pool.ran("insert into jobs") == [] and env.sent == []
    assert not env.pool.ran("update projects")


def test_a_refused_analyze_message_fails_its_job_and_frees_the_project(env: Env) -> None:
    env.send_error = ConnectionError("redis down")

    result = run()

    assert result.successful()  # the ingest itself is done
    assert env.pool.ran("enqueue_failed") == [(ANALYZE_JOB, USER_ID)]
    assert env.pool.ran("set status = 'ready'") == [(PROJECT, USER_ID)]
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)


def test_a_database_outage_while_releasing_after_a_refused_message_is_logged_not_raised(
    env: Env,
) -> None:
    env.send_error = ConnectionError("redis down")
    env.pool.errors["enqueue_failed"] = psycopg.OperationalError("gone")

    result = run()

    assert result.successful()


def test_a_soft_time_limit_while_sending_is_not_swallowed_as_a_broker_error(env: Env) -> None:
    env.send_error = SoftTimeLimitExceeded()

    with pytest.raises(SoftTimeLimitExceeded):
        job_module._enqueue_analyze(
            env.pool,  # type: ignore[arg-type]
            {"id": ANALYZE_JOB, "project_id": PROJECT, "user_id": USER_ID},
        )

    assert not env.pool.ran("enqueue_failed") and not env.pool.ran("set status = 'ready'")


def test_an_exhausted_ingest_job_leaves_the_project_alone(env: Env) -> None:
    env.pool.answers.clear()
    env.pool.on("worker_lost", CLAIMED)

    run()

    assert not env.pool.ran("update projects")


def test_a_late_job_cannot_overwrite_a_project_that_moved_on() -> None:
    from app.worker.ingest import SET_PROJECT

    assert "status = 'ingesting'" in SET_PROJECT


# --- INGEST_PARALLEL: several files in flight, results written one by one -----------------------


def many_files(env: Env, count: int) -> list[str]:
    rows: list[dict[str, Any]] = []
    for i in range(count):
        path = f"{USER_ID}/{PROJECT}/{uuid.uuid4()}"
        rows.append({**ROW, "id": f"file-{i}", "original_path": path})
        env.storage.objects[("originals", path)] = b"orig"
    env.pool.answers[:] = [a for a in env.pool.answers if a[0] != "status = 'uploaded'"]
    env.pool.on("status = 'uploaded'", rows)
    return [str(r["id"]) for r in rows]


def test_two_files_are_in_flight_at_once_and_all_are_recorded(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    ids = many_files(env, 5)
    gate = threading.Barrier(job_module.INGEST_PARALLEL, timeout=5)  # only passes with 2 inside
    lock, running, peak = threading.Lock(), [0], [0]

    def process(data: bytes, kind: str, page_index: int, **_: Any) -> Derived:
        with lock:
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        try:
            if env.processed == []:
                gate.wait()
            env.processed.append((kind, page_index))
            return DERIVED
        finally:
            with lock:
                running[0] -= 1

    monkeypatch.setattr(job_module, "process_file", process)

    run()

    assert job_module.INGEST_PARALLEL == 2 and peak[0] == 2
    assert sorted(p[4] for p in env.pool.ran("set status = 'valid'")) == sorted(ids)
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)


def test_invalid_files_are_still_recorded_next_to_valid_ones(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    ids = many_files(env, 4)
    bad = {ids[1], ids[2]}
    by_path = {sql_row["original_path"]: sql_row["id"] for sql_row in env.pool.answers[-1][1]}

    def process(data: bytes, kind: str, page_index: int, **_: Any) -> Derived:
        return DERIVED

    monkeypatch.setattr(job_module, "process_file", process)
    real_store = job_module._store

    def store(storage: Any, row: Any, job: Any, cancel: Any) -> Any:
        if by_path[row["original_path"]] in bad:
            return IngestErrorCode.PDF_ENCRYPTED
        return real_store(storage, row, job, cancel)

    monkeypatch.setattr(job_module, "_store", store)
    env.pool.answers[:] = [a for a in env.pool.answers if a[0] != "count(*)"]
    env.pool.on("count(*)", [{"bad": 2}])

    run()

    assert {p[1] for p in env.pool.ran("set status = 'invalid'")} == bad
    assert {p[4] for p in env.pool.ran("set status = 'valid'")} == set(ids) - bad
    assert env.pool.ran("update projects set status")[0][0] == "needs_fix"


def wait_until(condition: Callable[[], bool], seconds: float = 5) -> None:
    deadline = time.monotonic() + seconds
    while not condition() and time.monotonic() < deadline:
        time.sleep(0.01)


def watch_cancel(env: Env, monkeypatch: pytest.MonkeyPatch, started: list[int]) -> list[bool]:
    """Files that start wait until the job's cancel event; returns who saw it."""
    saw: list[bool] = []

    def process(data: bytes, kind: str, page_index: int, cancel: Any = None, **_: Any) -> Derived:
        started.append(1)
        saw.append(cancel.wait(5))  # a real child is killed when this fires
        raise job_module_cancelled()

    monkeypatch.setattr(job_module, "process_file", process)
    return saw


def job_module_cancelled() -> Exception:
    from app.ingest.sandbox import Cancelled

    return Cancelled()


def test_a_refused_write_stops_the_rest_and_cancels_what_is_running(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    many_files(env, 6)
    started: list[int] = []
    saw: list[bool] = []
    claimed = threading.Lock()
    first = [True]

    def process(data: bytes, kind: str, page_index: int, cancel: Any = None, **_: Any) -> Derived:
        started.append(1)
        with claimed:  # exactly one thread is first
            is_first, first[0] = first[0], False
        if is_first:
            wait_until(lambda: len(started) >= job_module.INGEST_PARALLEL)  # both in flight
            return DERIVED  # the first file finishes and its write is refused (JobLost)
        saw.append(cancel.wait(5))
        raise job_module_cancelled()

    monkeypatch.setattr(job_module, "process_file", process)
    env.pool.rowcounts["set status = 'valid'"] = 0

    result = run()

    assert result.successful()  # JobLost: abandoned, no retry
    assert len(started) <= job_module.INGEST_PARALLEL  # nothing new was submitted
    wait_until(lambda: len(saw) >= 1)  # the thread reports after run() has returned
    assert saw and all(saw)  # the file in flight was told to stop
    assert not env.pool.ran("update jobs set status = %s")


def test_an_error_in_one_file_stops_the_others_and_fails_the_job(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    many_files(env, 6)
    started: list[int] = []
    saw: list[bool] = []

    def process(data: bytes, kind: str, page_index: int, cancel: Any = None, **_: Any) -> Derived:
        started.append(1)
        if len(started) == 1:
            wait_until(lambda: len(started) >= job_module.INGEST_PARALLEL)
            raise RuntimeError("bug")
        saw.append(cancel.wait(5))
        raise job_module_cancelled()

    monkeypatch.setattr(job_module, "process_file", process)

    run()

    assert len(started) <= job_module.INGEST_PARALLEL
    wait_until(lambda: len(saw) >= 1)
    assert saw and all(saw)
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "internal_error")


def test_the_soft_time_limit_in_the_main_thread_cancels_the_running_children(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    many_files(env, 6)
    started: list[int] = []
    saw = watch_cancel(env, monkeypatch, started)

    def interrupted(*args: Any, **kwargs: Any) -> Any:  # Celery raises it in the main thread
        while len(started) < job_module.INGEST_PARALLEL:
            threading.Event().wait(0.01)
        raise SoftTimeLimitExceeded

    monkeypatch.setattr(job_module, "wait", interrupted)

    with pytest.raises(SoftTimeLimitExceeded):
        job_module._process_files(env.pool, env.storage, JOB_DICT, threading.Event())  # type: ignore[arg-type]

    deadline = threading.Event()
    for _ in range(100):  # the threads see the event within the poll
        if len(saw) == len(started):
            break
        deadline.wait(0.05)
    assert len(started) == job_module.INGEST_PARALLEL and saw == [True] * len(started)


def test_a_cancelled_thread_neither_downloads_nor_uploads_late(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    cancel = threading.Event()
    cancel.set()

    with pytest.raises(Cancelled):
        job_module._store(env.storage, ROW, JOB_DICT, cancel)
    assert env.storage.download_caps == []

    cancel.clear()

    def cancel_after_deriving(*args: Any, **kwargs: Any) -> Derived:
        cancel.set()  # the job is lost while the child works
        return DERIVED

    monkeypatch.setattr(job_module, "process_file", cancel_after_deriving)
    with pytest.raises(Cancelled):
        job_module._store(env.storage, ROW, JOB_DICT, cancel)
    assert not any(key[0] == "derived" for key in env.storage.objects)


def test_a_lost_job_is_seen_while_every_file_is_still_in_flight(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    many_files(env, 4)
    lost = threading.Event()
    saw: list[bool] = []

    def process(data: bytes, kind: str, page_index: int, cancel: Any = None, **_: Any) -> Derived:
        saw.append(cancel.wait(10))  # never finishes by itself
        raise job_module_cancelled()

    monkeypatch.setattr(job_module, "process_file", process)
    monkeypatch.setattr(job_module, "LOST_POLL_SECONDS", 0.05)
    threading.Timer(0.3, lost.set).start()
    started = time.monotonic()

    with pytest.raises(JobLost):
        job_module._process_files(env.pool, env.storage, JOB_DICT, lost)  # type: ignore[arg-type]

    assert time.monotonic() - started < 5
    wait_until(lambda: len(saw) == job_module.INGEST_PARALLEL)
    assert saw == [True] * job_module.INGEST_PARALLEL
