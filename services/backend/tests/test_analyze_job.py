import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import psycopg
import pytest
from celery.exceptions import SoftTimeLimitExceeded

import app.worker.analyze as job_module
import app.worker.jobrun as jobrun_module
from app.errors import ApiError
from app.files import input_limits
from app.worker.analyze import analyze
from app.worker.ingest import ingest
from tests.fakes import MODEL, FakeClassifier, FakePool, FakeStorage

JOB, PROJECT, USER_ID = (str(uuid.uuid4()) for _ in range(3))
FILES = [str(uuid.uuid4()) for _ in range(3)]
CLAIMED = [{"id": JOB, "project_id": PROJECT, "user_id": USER_ID}]


def path(file_id: str) -> str:
    return f"{USER_ID}/{PROJECT}/{file_id}/main.jpg"


ROWS = [{"id": f, "derived_path": path(f)} for f in FILES]


class Env:
    def __init__(self) -> None:
        self.pool = FakePool()
        self.storage = FakeStorage(self.pool)
        self.classifier: FakeClassifier | None = FakeClassifier()
        self.pool.on("set status = 'running'", CLAIMED)
        self.pool.on("kind = 'photo'", ROWS)
        for f in FILES:
            self.storage.objects[("derived", path(f))] = f.encode()


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch) -> Iterator[Env]:
    state = Env()
    monkeypatch.setattr(job_module, "_dependencies", lambda: (state.pool, state.storage))
    monkeypatch.setattr(job_module, "_classifier", lambda: state.classifier)
    yield state


def run(job_id: str = JOB) -> Any:
    return analyze.apply(args=[job_id])


def hints(env: Env) -> list[tuple[Any, ...]]:
    return env.pool.ran("set room_hint = %s")


def test_every_valid_photo_gets_its_hint_from_the_derivative(env: Env) -> None:
    assert env.classifier
    env.classifier.answers[FILES[1].encode()] = ("bedroom", 0.55)

    run()

    assert env.classifier.seen == [f.encode() for f in FILES]  # the derivative, in photo order
    assert hints(env) == [
        ("kitchen", 0.8, MODEL, FILES[0], USER_ID, PROJECT, JOB, USER_ID),
        ("bedroom", 0.55, MODEL, FILES[1], USER_ID, PROJECT, JOB, USER_ID),
        ("kitchen", 0.8, MODEL, FILES[2], USER_ID, PROJECT, JOB, USER_ID),
    ]
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)


def test_only_valid_photos_of_this_project_and_owner_are_read(env: Env) -> None:
    run()

    sql = next(s for s, _ in env.pool.calls if "kind = 'photo'" in s)
    assert "status = 'valid'" in sql and "derived_path" in sql
    assert env.pool.ran("kind = 'photo' and status = 'valid'") == [(PROJECT, USER_ID)]


def test_the_original_is_never_downloaded(env: Env) -> None:
    run()

    assert {bucket for bucket, _ in env.storage.objects} == {"derived"}
    assert env.storage.download_caps == [input_limits().photos.max_bytes] * 3


def test_a_photo_that_fails_is_left_null_and_the_job_goes_on(env: Env) -> None:
    assert env.classifier
    env.classifier.answers[FILES[0].encode()] = ValueError("not an image")
    env.classifier.answers[FILES[1].encode()] = None

    result = run()

    assert result.successful()
    assert [h[3] for h in hints(env)] == [FILES[2]]
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)


def test_a_missing_or_oversized_derivative_is_skipped(env: Env) -> None:
    del env.storage.objects[("derived", path(FILES[0]))]
    env.storage.objects[("derived", path(FILES[1]))] = b"x" * (input_limits().photos.max_bytes + 1)

    run()

    assert [h[3] for h in hints(env)] == [FILES[2]]


def test_without_a_classifier_every_hint_stays_null_and_the_job_is_done(env: Env) -> None:
    env.classifier = None

    result = run()

    assert result.successful()
    assert hints(env) == [] and env.storage.download_caps == []
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)
    assert env.pool.ran("update projects set status") == [(PROJECT, USER_ID)]


def test_the_project_leaves_analyzing_only_when_the_job_ends_done(env: Env) -> None:
    run()

    sql = next(s for s, _ in env.pool.calls if "update projects set status" in s)
    assert "status = 'analyzing'" in sql  # a late job cannot touch preflight or approved
    assert env.pool.ran("update projects set status") == [(PROJECT, USER_ID)]


def test_a_classifier_that_cannot_be_built_fails_the_job_instead_of_hanging(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken() -> None:
        raise RuntimeError("WITH_MODEL is set but there is no runtime")

    monkeypatch.setattr(job_module, "_classifier", broken)

    result = run()

    assert result.failed()  # not retried: it is a configuration bug
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "internal_error")
    assert env.pool.ran("update projects set status") == [(PROJECT, USER_ID)]  # back to ready
    assert env.storage.download_caps == [] and not hints(env)


@pytest.mark.parametrize(
    "answer",
    [
        ("garage", 0.5),
        ("other", 0.5),
        ("kitchen", 1.01),
        ("kitchen", -0.01),
        ("kitchen", float("nan")),
        ("kitchen", float("inf")),
        ("kitchen", "high"),
        "kitchen",
    ],
)
def test_an_answer_the_database_would_refuse_leaves_the_photo_null(env: Env, answer: Any) -> None:
    assert env.classifier
    env.classifier.answers[FILES[0].encode()] = answer

    result = run()

    assert result.successful()
    assert [h[3] for h in hints(env)] == [FILES[1], FILES[2]]
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)


@pytest.mark.parametrize("model_id", ["", "x" * 101])
def test_a_model_id_the_database_would_refuse_leaves_every_photo_null(
    env: Env, model_id: str
) -> None:
    assert env.classifier
    env.classifier.model_id = model_id

    result = run()

    assert result.successful() and hints(env) == []
    assert env.pool.ran("update jobs set status = %s")[0][:2] == ("done", None)


def test_the_hint_bounds_are_accepted(env: Env) -> None:
    assert env.classifier
    env.classifier.model_id = "x" * 100
    env.classifier.answers[FILES[0].encode()] = ("terrace", 0.0)
    env.classifier.answers[FILES[1].encode()] = ("terrace", 1.0)

    run()

    assert len(hints(env)) == 3


def test_a_soft_time_limit_in_the_classifier_is_the_jobs_not_the_photos() -> None:
    class Slow:
        model_id = MODEL

        def warm_up(self) -> None:
            pass

        def classify(self, image: bytes) -> None:
            raise SoftTimeLimitExceeded

    with pytest.raises(SoftTimeLimitExceeded):
        job_module._classify(Slow(), b"x", FILES[0])


@pytest.mark.parametrize("failure", ["bug", "outage"])
def test_a_failed_analysis_gives_the_project_back_as_ready(env: Env, failure: str) -> None:
    error: Exception = (
        RuntimeError("bug") if failure == "bug" else ApiError(502, "storage_unavailable", "down")
    )
    if failure == "bug":
        env.pool.errors["set room_hint = %s"] = error
    else:
        env.storage.download_errors = [error] * 10

    run()

    assert env.pool.ran("update jobs set status = %s")[-1][0] == "failed"
    assert env.pool.ran("update projects set status") == [(PROJECT, USER_ID)]


def test_an_exhausted_analyze_job_gives_the_project_back_as_ready(env: Env) -> None:
    env.pool.answers.clear()
    env.pool.on("worker_lost", CLAIMED)

    run()

    assert env.pool.ran("worker_lost")[0][1:] == ("analyze", 5)
    assert env.pool.ran("update projects set status") == [(PROJECT, USER_ID)]


def test_a_job_taken_over_does_not_touch_the_project(env: Env) -> None:
    env.pool.rowcounts["update jobs set status = %s"] = 0

    run()

    assert not env.pool.ran("update projects set status")


def test_a_job_that_is_not_queued_is_left_alone(env: Env) -> None:
    env.pool.answers.clear()
    env.pool.on("kind = 'photo'", ROWS)

    run()

    assert env.classifier and env.classifier.seen == []
    assert not env.pool.ran("update jobs set status = %s")
    assert not env.pool.ran("update projects set status")


def test_the_claim_is_limited_to_analyze_jobs(env: Env) -> None:
    run()

    assert env.pool.ran("set status = 'running'")[0][1] == "analyze"
    assert ingest.name == "ingest" and analyze.name == "analyze"


def test_the_hint_write_only_applies_while_its_job_is_running(env: Env) -> None:
    run()

    sql = next(s for s, _ in env.pool.calls if "set room_hint = %s" in s)
    assert (
        "exists (select 1 from jobs where id = %s and user_id = %s and status = 'running')" in sql
    )
    assert "id = %s and user_id = %s and project_id = %s and kind = 'photo'" in sql


def test_a_refused_hint_write_aborts_without_requeue_or_finish(env: Env) -> None:
    env.pool.rowcounts["set room_hint = %s"] = 0

    result = run()

    assert result.successful()
    assert len(hints(env)) == 1  # it stopped at the first refusal
    assert not env.pool.ran("set status = 'queued'")
    assert not env.pool.ran("update jobs set status = %s")
    assert not env.pool.ran("update projects set status")


def test_a_lost_job_is_abandoned_before_reading_any_photo(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    @contextmanager
    def lost(pool: Any, job: Any) -> Iterator[threading.Event]:
        event = threading.Event()
        event.set()
        yield event

    monkeypatch.setattr(jobrun_module, "heartbeat", lost)

    result = run()

    assert result.successful()
    assert env.storage.download_caps == [] and not hints(env)
    assert not env.pool.ran("update jobs set status = %s")


def test_a_storage_outage_is_retried_and_then_the_job_fails(env: Env) -> None:
    env.storage.download_errors = [ApiError(502, "storage_unavailable", "down")] * 10

    run()

    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "storage_unavailable")
    assert env.pool.ran("set status = 'queued'")


def test_an_unexpected_error_fails_the_job_without_retrying(env: Env) -> None:
    env.pool.errors["set room_hint = %s"] = RuntimeError("bug")

    result = run()

    assert result.failed()
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "internal_error")


def test_the_database_going_away_is_retried(env: Env) -> None:
    env.pool.errors["set room_hint = %s"] = psycopg.OperationalError("gone")

    run()

    assert env.pool.ran("set status = 'queued'")


def test_a_path_outside_the_project_prefix_fails_the_job_without_touching_storage(
    env: Env,
) -> None:
    env.pool.answers.clear()
    env.pool.on("set status = 'running'", CLAIMED)
    env.pool.on("kind = 'photo'", [{"id": FILES[0], "derived_path": "other/p/f/main.jpg"}])

    run()

    assert env.storage.download_caps == []
    assert env.pool.ran("update jobs set status = %s")[-1][:2] == ("failed", "internal_error")
