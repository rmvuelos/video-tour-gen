"""The analyze task against the local Supabase: real database and Storage, a fake classifier.

Rows are seeded with SQL (the API flow is covered elsewhere), so each job starts in any state.
"""

import os
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

import app.worker.analyze as job_module
from app.storage import create_storage
from app.worker.analyze import analyze
from tests.conftest import Account
from tests.fakes import MODEL, FakeClassifier
from tests.ingest_fixtures import image_bytes

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("local_stack_only")]
Db = psycopg.Connection[dict[str, Any]]


@dataclass
class Seeded:
    job: str
    project: str
    photos: list[str]
    images: list[bytes]
    plan: str
    user: Account


@pytest.fixture
def db() -> Iterator[Db]:
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row, autocommit=True) as conn:
        yield conn


@pytest.fixture
def seed(db: Db, make_user: Callable[[], Account]) -> Callable[..., Seeded]:
    storage = create_storage()

    def make(project_status: str = "analyzing", job_type: str = "analyze") -> Seeded:
        account = make_user()
        user = account.id
        project = str(uuid.uuid4())
        db.execute(
            "insert into projects (id, user_id, name, status) values (%s, %s, 'Casa', %s)",
            (project, user, project_status),
        )
        photos, images = [], []
        for index, status in enumerate(["valid", "valid", "valid", "invalid"]):
            file_id = str(uuid.uuid4())
            path = f"{user}/{project}/{file_id}"
            data = image_bytes("JPEG", (20 + index, 10))
            db.execute(
                "insert into project_files (id, project_id, user_id, kind, original_filename, "
                "declared_mime, size_bytes, original_path, derived_path, status) "
                "values (%s, %s, %s, 'photo', 'a.jpg', 'image/jpeg', 10, %s, %s, %s)",
                (file_id, project, user, path, f"{path}/main.jpg", status),
            )
            storage.upload("derived", f"{path}/main.jpg", data, "image/jpeg")
            photos.append(file_id)
            images.append(data)
        plan = str(uuid.uuid4())
        db.execute(
            "insert into project_files (id, project_id, user_id, kind, original_filename, "
            "declared_mime, size_bytes, original_path, derived_path, status) "
            "values (%s, %s, %s, 'plan', 'p.pdf', 'application/pdf', 10, %s, %s, 'valid')",
            (plan, project, user, f"{user}/{project}/{plan}", f"{user}/{project}/{plan}/main.png"),
        )
        job = str(uuid.uuid4())
        db.execute(
            "insert into jobs (id, project_id, user_id, type, status) "
            "values (%s, %s, %s, %s, 'queued')",
            (job, project, user, job_type),
        )
        return Seeded(job, project, photos, images, plan, account)

    return make


def use(monkeypatch: pytest.MonkeyPatch, classifier: FakeClassifier | None) -> None:
    monkeypatch.setattr(job_module, "_classifier", lambda: classifier)


def hints(db: Db, seeded: Seeded) -> dict[str, Any]:
    rows = db.execute(
        "select id, room_hint, room_hint_confidence, room_hint_model from project_files "
        "where project_id = %s",
        (seeded.project,),
    ).fetchall()
    return {
        str(r["id"]): (r["room_hint"], r["room_hint_confidence"], r["room_hint_model"])
        for r in rows
    }


def states(db: Db, seeded: Seeded) -> tuple[str, str]:
    job = db.execute("select status from jobs where id = %s", (seeded.job,)).fetchone()
    project = db.execute("select status from projects where id = %s", (seeded.project,)).fetchone()
    assert job and project
    return job["status"], project["status"]


def test_the_valid_photos_get_a_hint_and_the_project_is_ready(
    db: Db, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch
) -> None:
    seeded = seed()
    classifier = FakeClassifier()
    classifier.answers[seeded.images[1]] = ("bedroom", 0.64)
    use(monkeypatch, classifier)

    analyze.apply(args=[seeded.job], throw=True)

    got = hints(db, seeded)
    assert got[seeded.photos[0]] == ("kitchen", pytest.approx(0.8), MODEL)
    assert got[seeded.photos[1]] == ("bedroom", pytest.approx(0.64), MODEL)
    assert got[seeded.photos[3]] == (None, None, None)  # invalid: never classified
    assert got[seeded.plan] == (None, None, None)
    assert classifier.seen == seeded.images[:3]  # the derivatives of the valid photos
    assert states(db, seeded) == ("done", "ready")
    row = db.execute("select attempts, duration_ms from jobs where id = %s", (seeded.job,))
    assert (found := row.fetchone()) and found["attempts"] == 1 and found["duration_ms"] >= 0


def test_a_photo_that_fails_stays_null_and_the_others_are_kept(
    db: Db, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch
) -> None:
    seeded = seed()
    classifier = FakeClassifier()
    classifier.answers[seeded.images[0]] = ValueError("not an image")
    use(monkeypatch, classifier)

    analyze.apply(args=[seeded.job], throw=True)

    got = hints(db, seeded)
    assert got[seeded.photos[0]] == (None, None, None)
    assert got[seeded.photos[1]][0] == "kitchen" and got[seeded.photos[2]][0] == "kitchen"
    assert states(db, seeded) == ("done", "ready")


def test_without_a_model_every_hint_is_null_and_the_job_is_done(
    db: Db, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch
) -> None:
    seeded = seed()
    use(monkeypatch, None)

    analyze.apply(args=[seeded.job], throw=True)

    assert {v for v in hints(db, seeded).values()} == {(None, None, None)}
    assert states(db, seeded) == ("done", "ready")


def test_a_worker_whose_job_was_failed_midway_cannot_write_hints(
    db: Db, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch
) -> None:
    seeded = seed()
    classifier = FakeClassifier()
    real = classifier.classify

    def retried_meanwhile(image: bytes) -> Any:  # the job was failed under the worker
        db.execute("update jobs set status = 'failed' where id = %s", (seeded.job,))
        return real(image)

    monkeypatch.setattr(classifier, "classify", retried_meanwhile)
    use(monkeypatch, classifier)

    analyze.apply(args=[seeded.job], throw=True)

    assert {v for v in hints(db, seeded).values()} == {(None, None, None)}
    assert states(db, seeded) == ("failed", "analyzing")  # the project is not touched either


@pytest.mark.parametrize("project_status", ["preflight", "approved", "ready"])
def test_a_late_job_does_not_touch_a_project_that_moved_on(
    db: Db, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch, project_status: str
) -> None:
    seeded = seed(project_status)
    use(monkeypatch, FakeClassifier())

    analyze.apply(args=[seeded.job], throw=True)

    assert states(db, seeded) == ("done", project_status)


def test_a_duplicate_message_does_nothing(
    db: Db, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch
) -> None:
    seeded = seed()
    classifier = FakeClassifier()
    use(monkeypatch, classifier)
    analyze.apply(args=[seeded.job], throw=True)
    classifier.seen.clear()

    analyze.apply(args=[seeded.job], throw=True)

    assert classifier.seen == []
    row = db.execute("select attempts from jobs where id = %s", (seeded.job,)).fetchone()
    assert row == {"attempts": 1}


def test_an_ingest_job_is_never_claimed_by_analyze(
    db: Db, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch
) -> None:
    seeded = seed(job_type="ingest")
    classifier = FakeClassifier()
    use(monkeypatch, classifier)

    analyze.apply(args=[seeded.job], throw=True)

    assert classifier.seen == [] and states(db, seeded) == ("queued", "analyzing")


def test_the_hint_columns_reject_what_the_scene_cannot_hold(
    db: Db, seed: Callable[..., Seeded]
) -> None:
    seeded = seed()

    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute(
            "update project_files set room_hint = 'other', room_hint_confidence = 0.5, "
            "room_hint_model = 'm' where id = %s",
            (seeded.photos[0],),
        )


def test_the_files_list_serves_the_hints_of_the_photos_only(
    client: TestClient, seed: Callable[..., Seeded], monkeypatch: pytest.MonkeyPatch
) -> None:
    seeded = seed()
    classifier = FakeClassifier()
    classifier.answers[seeded.images[1]] = ("bedroom", 0.64)
    use(monkeypatch, classifier)
    analyze.apply(args=[seeded.job], throw=True)

    response = client.get(f"/projects/{seeded.project}/files", headers=seeded.user.headers)

    hints_by_id = {f["id"]: f["room_hint"] for f in response.json()["files"]}
    assert hints_by_id[seeded.photos[0]] == {"type": "kitchen", "confidence": 0.8}
    assert hints_by_id[seeded.photos[1]] == {"type": "bedroom", "confidence": 0.64}
    assert hints_by_id[seeded.photos[3]] is None and hints_by_id[seeded.plan] is None
