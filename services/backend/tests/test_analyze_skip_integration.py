"""POST jobs/analyze/skip against the real database: the lock, the guards and the owner."""

import os
import uuid
from collections.abc import Callable, Iterator
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from tests.conftest import Account

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("local_stack_only")]
Db = psycopg.Connection[dict[str, Any]]
LONG_AGO = "now() - interval '10 minutes'"


@pytest.fixture
def db() -> Iterator[Db]:
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=True) as conn:
        yield conn


@pytest.fixture
def stuck(db: Db, make_user: Callable[[], Account]) -> Callable[..., tuple[Account, str, str]]:
    def make(
        job_status: str = "running",
        project: str = "analyzing",
        beat: str = LONG_AGO,
        created: str | None = None,
        attempts: int = 1,
    ) -> tuple[Account, str, str]:
        user = make_user()
        project_id = str(uuid.uuid4())
        db.execute(
            "insert into projects (id, user_id, name, status) values (%s, %s, 'Casa', %s)",
            (project_id, user.id, project),
        )
        job = db.execute(
            "insert into jobs (project_id, user_id, type, status, attempts, started_at, "
            f"claimed_at, heartbeat_at, created_at) values (%s, %s, 'analyze', %s, {attempts}, "
            f"now(), {beat}, {beat}, {created or beat}) returning id",
            (project_id, user.id, job_status),
        ).fetchone()
        assert job
        return user, project_id, str(job["id"])

    return make


def url(project: str) -> str:
    return f"/projects/{project}/jobs/analyze/skip"


def states(db: Db, project: str, job: str) -> tuple[str, str, str | None]:
    row = db.execute(
        "select p.status as project, j.status as job, j.error_code from projects p "
        "join jobs j on j.project_id = p.id where p.id = %s and j.id = %s",
        (project, job),
    ).fetchone()
    assert row
    return row["project"], row["job"], row["error_code"]


def test_a_stale_job_is_abandoned_and_the_project_is_ready(
    client: TestClient, db: Db, stuck: Callable[..., tuple[Account, str, str]]
) -> None:
    user, project, job = stuck("running")

    response = client.post(url(project), headers=user.headers)

    assert response.status_code == 204
    assert states(db, project, job) == ("ready", "failed", "worker_lost")


def test_a_queued_job_whose_message_was_lost_is_skipped(
    client: TestClient, db: Db, stuck: Callable[..., tuple[Account, str, str]]
) -> None:
    user, project, job = stuck("queued")

    assert client.post(url(project), headers=user.headers).status_code == 204
    assert states(db, project, job) == ("ready", "failed", "worker_lost")


def test_a_failed_job_only_frees_the_project(
    client: TestClient, db: Db, stuck: Callable[..., tuple[Account, str, str]]
) -> None:
    user, project, job = stuck("failed")

    assert client.post(url(project), headers=user.headers).status_code == 204
    assert states(db, project, job) == ("ready", "failed", None)


def test_a_job_that_is_alive_is_not_skipped(
    client: TestClient, db: Db, stuck: Callable[..., tuple[Account, str, str]]
) -> None:
    user, project, job = stuck("running", beat="now()")

    response = client.post(url(project), headers=user.headers)

    assert response.status_code == 409 and response.json()["error"]["code"] == "job_not_stuck"
    assert states(db, project, job) == ("analyzing", "running", None)


@pytest.mark.parametrize("project_status", ["preflight", "ready", "approved"])
def test_a_project_that_moved_on_is_not_touched(
    client: TestClient,
    db: Db,
    stuck: Callable[..., tuple[Account, str, str]],
    project_status: str,
) -> None:
    user, project, job = stuck("running", project=project_status)

    assert client.post(url(project), headers=user.headers).status_code == 409
    assert states(db, project, job) == (project_status, "running", None)


def test_a_foreign_project_is_a_404_and_stays_untouched(
    client: TestClient,
    db: Db,
    stuck: Callable[..., tuple[Account, str, str]],
    make_user: Callable[[], Account],
) -> None:
    _, project, job = stuck("running")
    mallory = make_user()

    response = client.post(url(project), headers=mallory.headers)

    assert response.status_code == 404
    assert states(db, project, job) == ("analyzing", "running", None)


def test_a_job_requeued_for_a_retry_is_not_stale_however_old_it_is(
    client: TestClient, db: Db, stuck: Callable[..., tuple[Account, str, str]]
) -> None:
    # created long ago, but its worker beat a moment ago and put it back for the backoff
    user, project, job = stuck("queued", beat="now()", created=LONG_AGO, attempts=1)

    latest = client.get(f"/projects/{project}/jobs/latest?type=analyze", headers=user.headers)
    skipped = client.post(url(project), headers=user.headers)

    assert latest.json()["stale"] is False
    assert skipped.status_code == 409
    assert states(db, project, job) == ("analyzing", "queued", None)


def test_the_latest_analyze_job_of_a_foreign_project_is_a_404(
    client: TestClient,
    stuck: Callable[..., tuple[Account, str, str]],
    make_user: Callable[[], Account],
) -> None:
    _, project, _ = stuck("running")

    response = client.get(
        f"/projects/{project}/jobs/latest?type=analyze", headers=make_user().headers
    )

    assert response.status_code == 404
