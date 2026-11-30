"""`stale` in jobs/latest and the retry guard, with the real `now()` of the local database."""

import os
import uuid
from collections.abc import Callable, Iterator
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.worker import celery_app
from app.worker.limits import HEARTBEAT_STALE_SECONDS
from tests.conftest import Account

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("local_stack_only")]
MARGIN = 5  # seconds on each side of the threshold: now() moves while the test runs
BEAT = "now() - make_interval(secs => %s)"


@pytest.fixture
def db() -> Iterator[psycopg.Connection[dict[str, Any]]]:
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=True) as conn:
        yield conn


@pytest.fixture
def running_job(
    db: psycopg.Connection[dict[str, Any]], make_user: Callable[[], Account]
) -> Callable[..., tuple[Account, str, str]]:
    def make(heartbeat_age: int | None, claim_age: int = 3600) -> tuple[Account, str, str]:
        user = make_user()
        project = str(uuid.uuid4())
        db.execute(
            "insert into projects (id, user_id, name, status) values (%s, %s, 'Casa', 'ingesting')",
            (project, user.id),
        )
        beat = BEAT % heartbeat_age if heartbeat_age is not None else "null"
        job = db.execute(
            "insert into jobs (project_id, user_id, type, status, attempts, started_at, "
            f"claimed_at, heartbeat_at) values (%s, %s, 'ingest', 'running', 1, now(), {BEAT}, "
            f"{beat}) returning id",
            (project, user.id, claim_age),
        ).fetchone()
        assert job
        return user, project, str(job["id"])

    return make


def stale(client: TestClient, user: Account, project: str) -> bool:
    body = client.get(f"/projects/{project}/jobs/latest", headers=user.headers).json()
    return bool(body["stale"])


@pytest.mark.parametrize(
    ("heartbeat_age", "claim_age", "expected"),
    [
        (HEARTBEAT_STALE_SECONDS - MARGIN, 3600, False),  # a beat is recent: the old claim is moot
        (HEARTBEAT_STALE_SECONDS + MARGIN, 5, True),  # the beat is old: the fresh claim is moot
        (None, HEARTBEAT_STALE_SECONDS - MARGIN, False),  # no beat yet: the claim counts
        (None, HEARTBEAT_STALE_SECONDS + MARGIN, True),
    ],
)
def test_latest_flags_a_running_job_as_stale_only_past_the_threshold(
    client: TestClient,
    running_job: Callable[..., tuple[Account, str, str]],
    heartbeat_age: int | None,
    claim_age: int,
    expected: bool,
) -> None:
    user, project, _ = running_job(heartbeat_age, claim_age)

    assert stale(client, user, project) is expected


def test_retry_takes_over_a_stale_job_and_refuses_a_live_one(
    client: TestClient,
    db: psycopg.Connection[dict[str, Any]],
    running_job: Callable[..., tuple[Account, str, str]],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent: list[str] = []
    monkeypatch.setattr(celery_app, "send_task", lambda name, args: sent.append(args[0]))
    live, live_project, live_job = running_job(HEARTBEAT_STALE_SECONDS - MARGIN)
    lost, lost_project, lost_job = running_job(HEARTBEAT_STALE_SECONDS + MARGIN)

    refused = client.post(f"/projects/{live_project}/jobs/ingest/retry", headers=live.headers)
    accepted = client.post(f"/projects/{lost_project}/jobs/ingest/retry", headers=lost.headers)

    assert refused.status_code == 409 and refused.json()["error"]["code"] == "job_not_failed"
    assert accepted.status_code == 202 and sent == [accepted.json()["id"]]
    rows = {
        str(r["id"]): r["status"]
        for r in db.execute(
            "select id, status from jobs where id in (%s, %s)", (live_job, lost_job)
        )
    }
    assert rows == {live_job: "running", lost_job: "failed"}
