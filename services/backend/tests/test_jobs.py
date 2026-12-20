import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.api import app
from app.auth import current_user
from app.db import get_pool
from app.ratelimit import RateLimiter, read_limiter, submit_limiter
from app.submit import STALE_QUEUED_SECONDS
from app.worker import celery_app
from app.worker.limits import HEARTBEAT_STALE_SECONDS, STALE_RUNNING_SQL
from tests.fakes import PROJECT_ID, USER, FakePool

LATEST = f"/projects/{PROJECT_ID}/jobs/latest"
RETRY = f"/projects/{PROJECT_ID}/jobs/ingest/retry"
NOW = datetime(2026, 1, 1, tzinfo=UTC)
JOB_ID = uuid.uuid4()
FAILED = {
    "id": JOB_ID, "project_id": PROJECT_ID, "status": "failed", "error_code": "storage_unavailable",
    "attempts": 4, "stale": False, "created_at": NOW, "started_at": NOW,
    "finished_at": NOW, "duration_ms": 1200,
}  # fmt: skip
NEW_JOB = {"id": uuid.uuid4(), "project_id": PROJECT_ID, "status": "queued", "created_at": NOW}
FILE = {"id": uuid.uuid4(), "kind": "photo", "status": "invalid", "error_code": "corrupt_file",
        "width": None, "height": None}  # fmt: skip


class Env:
    def __init__(self) -> None:
        self.pool = FakePool()
        self.sent: list[tuple[str, list[str]]] = []
        self.send_error: Exception | None = None
        self.pool.on("for update", [{"id": PROJECT_ID, "status": "ingesting"}])
        self.pool.on("created_at desc, id desc limit 1", [FAILED])
        self.pool.on("from project_files", [FILE])
        self.pool.on("insert into jobs", [NEW_JOB])

    def latest(self, **changes: Any) -> None:
        self.pool.answers = [a for a in self.pool.answers if "limit 1" not in a[0]]
        self.pool.on(
            "created_at desc, id desc limit 1",
            [{**FAILED, **changes}] if changes != {"none": 1} else [],
        )


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch, fake_env: None) -> Iterator[Env]:
    e = Env()

    def send_task(name: str, args: list[str]) -> None:
        if e.send_error:
            raise e.send_error
        e.sent.append((name, args))

    monkeypatch.setattr(celery_app, "send_task", send_task)
    limiter = RateLimiter(100, 60)
    app.dependency_overrides[submit_limiter] = lambda: limiter
    app.dependency_overrides[read_limiter] = lambda: limiter
    app.dependency_overrides[get_pool] = lambda: e.pool
    app.dependency_overrides[current_user] = lambda: USER
    yield e
    app.dependency_overrides.clear()


@pytest.fixture
def client(env: Env) -> TestClient:
    return TestClient(app, raise_server_exceptions=False)


def test_latest_job_comes_with_the_state_of_each_file(client: TestClient, env: Env) -> None:
    body = client.get(LATEST).json()

    assert body["id"] == str(JOB_ID) and body["status"] == "failed"
    assert body["error_code"] == "storage_unavailable" and body["duration_ms"] == 1200
    assert body["files"] == [{**FILE, "id": str(FILE["id"])}]
    assert env.pool.ran("created_at desc, id desc limit 1") == [(PROJECT_ID, USER.id, "ingest")]
    assert env.pool.ran("from project_files") == [(PROJECT_ID, USER.id)]


def test_latest_of_a_foreign_project_is_a_404_for_every_type(client: TestClient, env: Env) -> None:
    env.pool.answers = [a for a in env.pool.answers if "limit 1" not in a[0]]

    assert client.get(LATEST, params={"type": "analyze"}).status_code == 404


def test_the_type_of_the_latest_job_defaults_to_ingest_and_can_be_analyze(
    client: TestClient, env: Env
) -> None:
    client.get(LATEST)
    client.get(LATEST, params={"type": "analyze"})

    assert env.pool.ran("limit 1") == [
        (PROJECT_ID, USER.id, "ingest"),
        (PROJECT_ID, USER.id, "analyze"),
    ]


@pytest.mark.parametrize("value", ["scene", "", "INGEST"])
def test_an_unknown_job_type_is_a_422(client: TestClient, env: Env, value: str) -> None:
    response = client.get(LATEST, params={"type": value})

    assert response.status_code == 422 and env.pool.ran("limit 1") == []


def test_a_queued_analyze_job_whose_message_was_lost_is_stale_but_an_ingest_one_is_not(
    client: TestClient, env: Env
) -> None:
    client.get(LATEST)

    sql = next(sql for sql, _ in env.pool.calls if "limit 1" in sql)
    assert "type = 'analyze' and status = 'queued'" in sql
    # measured from the last sign of life, so a legitimate retry (back to `queued`) is not stale
    assert "coalesce(heartbeat_at, claimed_at, created_at)" in sql
    assert f"interval '{STALE_QUEUED_SECONDS} seconds'" in sql


@pytest.mark.parametrize("stale", [False, True])
def test_latest_job_exposes_whether_it_is_stale(client: TestClient, env: Env, stale: bool) -> None:
    env.latest(status="running", stale=stale)

    assert client.get(LATEST).json()["stale"] is stale


def test_staleness_is_measured_from_the_heartbeat_then_the_claim(
    client: TestClient, env: Env
) -> None:
    client.get(LATEST)

    sql = next(sql for sql, _ in env.pool.calls if "limit 1" in sql)
    assert STALE_RUNNING_SQL in sql
    assert f"make_interval(secs => {HEARTBEAT_STALE_SECONDS})" in sql


def test_no_job_or_a_foreign_project_is_a_404(client: TestClient, env: Env) -> None:
    env.pool.answers = [a for a in env.pool.answers if "limit 1" not in a[0]]

    assert client.get(LATEST).status_code == 404
    assert client.get("/projects/not-a-uuid/jobs/latest").status_code == 404


def test_retry_creates_and_enqueues_a_new_job_after_a_failure(client: TestClient, env: Env) -> None:
    response = client.post(RETRY)

    assert response.status_code == 202 and response.json()["id"] == str(NEW_JOB["id"])
    assert env.sent == [("ingest", [str(NEW_JOB["id"])])]
    assert env.pool.ran("insert into jobs") == [(PROJECT_ID, USER.id, "ingest")]


@pytest.mark.parametrize("status", ["queued", "running", "done"])
def test_retry_is_refused_unless_the_last_job_failed(
    client: TestClient, env: Env, status: str
) -> None:
    env.latest(status=status)

    response = client.post(RETRY)

    assert response.status_code == 409 and response.json()["error"]["code"] == "job_not_failed"
    assert env.sent == [] and env.pool.ran("insert into jobs") == []


def test_retry_is_refused_without_a_job_or_when_the_project_is_not_ingesting(
    client: TestClient, env: Env
) -> None:
    env.pool.answers[0] = ("for update", [{"id": PROJECT_ID, "status": "draft"}])
    assert client.post(RETRY).status_code == 409

    env.pool.answers = [a for a in env.pool.answers if "limit 1" not in a[0]]
    env.pool.answers[0] = ("for update", [{"id": PROJECT_ID, "status": "ingesting"}])
    assert client.post(RETRY).status_code == 409


def test_retry_on_a_foreign_project_is_a_404(client: TestClient, env: Env) -> None:
    env.pool.answers.clear()

    assert client.post(RETRY).status_code == 404 and env.sent == []


def test_a_refusing_broker_fails_the_new_job_and_keeps_the_project(
    client: TestClient, env: Env
) -> None:
    env.send_error = ConnectionError("redis down")

    response = client.post(RETRY)

    assert response.status_code == 503 and response.json()["error"]["code"] == "enqueue_failed"
    assert env.pool.ran("enqueue_failed") == [(NEW_JOB["id"], USER.id)]
    assert env.pool.ran("set status = 'draft'") == []


def test_retry_is_rate_limited(client: TestClient, env: Env) -> None:
    tight = RateLimiter(1, 60)
    app.dependency_overrides[submit_limiter] = lambda: tight

    first, second = client.post(RETRY), client.post(RETRY)

    assert (first.status_code, second.status_code) == (202, 429)


def test_retry_takes_over_a_stale_running_job_by_failing_it_first(
    client: TestClient, env: Env
) -> None:
    env.latest(status="running", stale=True)

    response = client.post(RETRY)

    assert response.status_code == 202 and env.sent == [("ingest", [str(NEW_JOB["id"])])]
    abandoned = env.pool.ran("worker_lost")
    assert abandoned == [(JOB_ID, USER.id)]  # before the insert: one active job per project
    sqls = [sql for sql, _ in env.pool.calls]
    assert sqls.index(next(q for q in sqls if "worker_lost" in q)) < sqls.index(
        next(q for q in sqls if "insert into jobs" in q)
    )


def test_polling_is_rate_limited_on_its_own_scope(client: TestClient, env: Env) -> None:
    tight = RateLimiter(1, 60)
    app.dependency_overrides[read_limiter] = lambda: tight

    first, second = client.get(LATEST), client.get(LATEST)

    assert (first.status_code, second.status_code) == (200, 429)


def test_ordering_is_total_so_equal_timestamps_cannot_shuffle(client: TestClient, env: Env) -> None:
    client.get(LATEST)

    sqls = " ".join(sql for sql, _ in env.pool.calls)
    assert "order by created_at desc, id desc limit 1" in sqls
    assert "order by (kind = 'plan') desc, created_at, id" in sqls


SKIP = f"/projects/{PROJECT_ID}/jobs/analyze/skip"


def analyzing(env: Env, **last: Any) -> None:
    env.pool.answers[0] = ("for update", [{"id": PROJECT_ID, "status": "analyzing"}])
    env.latest(**last)


def test_skip_frees_a_project_whose_analysis_failed(client: TestClient, env: Env) -> None:
    analyzing(env)  # FAILED: the job is already over

    response = client.post(SKIP)

    assert response.status_code == 204
    assert env.pool.ran("limit 1") == [(PROJECT_ID, USER.id, "analyze")]
    assert env.pool.ran("worker_lost") == []
    assert env.pool.ran("set status = 'ready'") == [(PROJECT_ID, USER.id)]
    assert env.sent == []  # nothing is queued: the editor works without suggestions


@pytest.mark.parametrize("status", ["running", "queued"])
def test_skip_abandons_a_stuck_job_before_freeing_the_project(
    client: TestClient, env: Env, status: str
) -> None:
    analyzing(env, status=status, stale=True)

    response = client.post(SKIP)

    assert response.status_code == 204
    assert env.pool.ran("worker_lost") == [(JOB_ID, USER.id)]
    sqls = [sql for sql, _ in env.pool.calls]
    assert sqls.index(next(q for q in sqls if "worker_lost" in q)) < sqls.index(
        next(q for q in sqls if "set status = 'ready'" in q)
    )


@pytest.mark.parametrize("status", ["queued", "running", "done"])
def test_skip_is_refused_while_the_job_is_alive_or_finished(
    client: TestClient, env: Env, status: str
) -> None:
    analyzing(env, status=status, stale=False)

    response = client.post(SKIP)

    assert response.status_code == 409 and response.json()["error"]["code"] == "job_not_stuck"
    assert env.pool.ran("set status = 'ready'") == [] and env.pool.ran("worker_lost") == []


@pytest.mark.parametrize("project", ["ingesting", "ready", "preflight", "approved", "draft"])
def test_skip_is_refused_unless_the_project_is_analyzing(
    client: TestClient, env: Env, project: str
) -> None:
    env.pool.answers[0] = ("for update", [{"id": PROJECT_ID, "status": project}])

    response = client.post(SKIP)

    assert response.status_code == 409
    assert env.pool.ran("set status = 'ready'") == []


def test_skip_without_an_analyze_job_is_a_409(client: TestClient, env: Env) -> None:
    analyzing(env, none=1)

    assert client.post(SKIP).status_code == 409


def test_skip_on_a_foreign_project_is_a_404(client: TestClient, env: Env) -> None:
    env.pool.answers.clear()

    assert client.post(SKIP).status_code == 404 and env.pool.ran("set status = 'ready'") == []


def test_skip_is_rate_limited(client: TestClient, env: Env) -> None:
    analyzing(env)
    tight = RateLimiter(1, 60)
    app.dependency_overrides[submit_limiter] = lambda: tight

    first, second = client.post(SKIP), client.post(SKIP)

    assert (first.status_code, second.status_code) == (204, 429)
