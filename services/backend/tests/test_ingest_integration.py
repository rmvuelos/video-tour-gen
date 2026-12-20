"""The ingest task against the local Supabase: real Storage, real database, real sandbox.

`task.apply()` runs it in this process; CI has no Celery worker or Redis in the db job, and
the queueing itself (send_task) is covered by the submit tests. The prefork worker is only
configuration (`celery worker -P prefork`), so a real one adds start-up time but no coverage.
"""

import io
import os
from collections.abc import Callable, Iterator
from typing import Any

import httpx2 as httpx
import psycopg
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.ingest.sandbox import process_file
from app.storage import StorageClient, create_storage
from app.worker import celery_app
from app.worker.analyze import analyze
from app.worker.ingest import ingest
from tests.conftest import Account, reachable
from tests.ingest_fixtures import encrypted_pdf_bytes, image_bytes, pdf_bytes

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("local_stack_only")]
TIMEOUT = 10
GPS_IFD = 0x8825
CAP = 20 * 1024**2


@pytest.fixture
def storage() -> Iterator[StorageClient]:
    client = create_storage()
    try:
        yield client
    finally:
        client.close()


def gps_jpeg() -> bytes:
    exif = Image.Exif()
    exif[0x0110] = "SecretCam 9000"
    exif.get_ifd(GPS_IFD)[2] = (40.0, 26.0, 46.0)
    return image_bytes("JPEG", (3000, 2000), exif=exif)


def run_project(
    client: TestClient,
    user: Account,
    plan: bytes,
    photos: list[bytes],
    mp: pytest.MonkeyPatch,
    broker_refuses_analyze: bool = False,
) -> tuple[str, dict[str, Any], list[Any]]:
    """Register, upload and submit a project, then run its ingest. Returns the polling body."""
    sent: list[str] = []

    def send_task(name: str, args: list[str]) -> None:
        if broker_refuses_analyze and name == "analyze":
            raise ConnectionError("redis down")
        sent.append(args[0])

    mp.setattr(celery_app, "send_task", send_task)
    project = client.post("/projects", json={"name": "Casa"}, headers=user.headers).json()["id"]
    blobs = [("plan", "application/pdf", "plan.pdf", plan)] + [
        ("photo", "image/jpeg", f"f{i}.jpg", data) for i, data in enumerate(photos)
    ]
    files = [
        {"kind": kind, "filename": name, "size": len(data), "mime": mime}
        for kind, mime, name, data in blobs
    ]
    registered = client.post(
        f"/projects/{project}/files", json={"files": files}, headers=user.headers
    ).json()["files"]
    for target, (*_, data) in zip(registered, blobs, strict=True):
        url = reachable(target["upload_url"])
        httpx.put(url, headers=target["headers"], content=data, timeout=TIMEOUT).raise_for_status()
    submit = client.post(
        f"/projects/{project}/submit", json={"plan_page_index": 1}, headers=user.headers
    )
    assert submit.status_code == 202 and sent == [submit.json()["id"]]

    ingest.apply(args=[sent[0]], throw=True)

    latest = client.get(f"/projects/{project}/jobs/latest", headers=user.headers).json()
    return project, latest, registered


def test_a_pdf_and_three_photos_become_clean_derivatives(
    client: TestClient,
    make_user: Callable[[], Account],
    monkeypatch: pytest.MonkeyPatch,
    storage: StorageClient,
) -> None:
    ana = make_user()

    photos = [gps_jpeg(), image_bytes("JPEG"), image_bytes("PNG")]
    project, latest, registered = run_project(client, ana, pdf_bytes(3), photos, monkeypatch)

    assert latest["status"] == "done" and latest["duration_ms"] >= 0 and latest["attempts"] == 1
    assert [f["status"] for f in latest["files"]] == ["valid"] * 4
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "analyzing"
    for item in latest["files"]:
        base = f"{ana.id}/{project}/{item['id']}"
        extension = "png" if item["kind"] == "plan" else "jpg"
        main = storage.download("derived", f"{base}/main.{extension}", CAP)
        thumb = storage.download("derived", f"{base}/thumb.jpg", CAP)
        assert main and thumb
        image = Image.open(io.BytesIO(main))
        assert (image.width, image.height) == (item["width"], item["height"])
        assert len(image.getexif()) == 0 and b"SecretCam" not in main  # no EXIF, no GPS
    gps_id = registered[1]["file_id"]  # the first photo, the one with GPS
    originals = storage.download("originals", f"{ana.id}/{project}/{gps_id}", CAP)
    assert originals and b"SecretCam" in originals  # the original is untouched


def analyze_state(client: TestClient, user: Account, project: str) -> dict[str, Any]:
    response = client.get(f"/projects/{project}/jobs/latest?type=analyze", headers=user.headers)
    assert response.status_code == 200
    body: dict[str, Any] = response.json()
    return body


def test_a_clean_ingest_goes_through_analyzing_and_ends_ready(
    client: TestClient, make_user: Callable[[], Account], monkeypatch: pytest.MonkeyPatch
) -> None:
    ana = make_user()
    photos = [image_bytes("JPEG"), image_bytes("JPEG"), image_bytes("PNG")]
    project, _, _ = run_project(client, ana, pdf_bytes(3), photos, monkeypatch)
    pending = analyze_state(client, ana, project)
    assert pending["status"] == "queued"  # created with the project move, in one transaction
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "analyzing"

    analyze.apply(args=[pending["id"]], throw=True)  # no model: it ends at once

    assert analyze_state(client, ana, project)["status"] == "done"
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "ready"
    ingest_job = client.get(f"/projects/{project}/jobs/latest", headers=ana.headers).json()
    assert ingest_job["status"] == "done"  # `type` defaults to ingest


def test_files_that_need_fixing_start_no_analysis(
    client: TestClient, make_user: Callable[[], Account], monkeypatch: pytest.MonkeyPatch
) -> None:
    ana = make_user()
    project, _, _ = needs_fix_project(client, ana, monkeypatch)

    response = client.get(f"/projects/{project}/jobs/latest?type=analyze", headers=ana.headers)

    assert response.status_code == 404


def test_a_broker_that_refuses_the_analysis_leaves_a_failed_job_and_a_ready_project(
    client: TestClient, make_user: Callable[[], Account], monkeypatch: pytest.MonkeyPatch
) -> None:
    ana = make_user()
    photos = [image_bytes("JPEG"), image_bytes("JPEG"), image_bytes("PNG")]

    project, latest, _ = run_project(
        client, ana, pdf_bytes(3), photos, monkeypatch, broker_refuses_analyze=True
    )

    assert latest["status"] == "done"
    failed = analyze_state(client, ana, project)
    assert (failed["status"], failed["error_code"]) == ("failed", "enqueue_failed")
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "ready"


def test_hostile_files_are_invalid_with_a_code(
    client: TestClient, make_user: Callable[[], Account], monkeypatch: pytest.MonkeyPatch
) -> None:
    ana = make_user()
    photos = [b"not an image", image_bytes("JPEG"), image_bytes("JPEG")]

    project, latest, registered = run_project(
        client, ana, encrypted_pdf_bytes(), photos, monkeypatch
    )
    by_id = {f["id"]: (f["status"], f["error_code"]) for f in latest["files"]}

    assert latest["status"] == "done"  # the job ran; the files are what is wrong
    assert [by_id[r["file_id"]] for r in registered] == [
        ("invalid", "pdf_encrypted"),
        ("invalid", "unsupported_type"),
        ("valid", None),
        ("valid", None),
    ]
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "needs_fix"


def derived(
    storage: StorageClient, user: Account, project: str, file: dict[str, Any]
) -> bytes | None:
    ext = "png" if file["kind"] == "plan" else "jpg"
    return storage.download("derived", f"{user.id}/{project}/{file['id']}/main.{ext}", CAP)


def needs_fix_project(
    client: TestClient, user: Account, mp: pytest.MonkeyPatch
) -> tuple[str, dict[str, Any], list[Any]]:
    photos = [b"not an image", image_bytes("JPEG"), image_bytes("PNG")]
    return run_project(client, user, pdf_bytes(3), photos, mp)


def test_replacing_the_invalid_file_reprocesses_only_the_new_one(
    client: TestClient,
    make_user: Callable[[], Account],
    monkeypatch: pytest.MonkeyPatch,
    storage: StorageClient,
) -> None:
    ana = make_user()
    project, latest, registered = needs_fix_project(client, ana, monkeypatch)
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "needs_fix"
    kept = [f for f in latest["files"] if f["status"] == "valid"]
    before = [derived(storage, ana, project, f) for f in kept]
    assert all(before)
    base = f"/projects/{project}/files"

    gone = client.delete(f"{base}/{registered[1]['file_id']}", headers=ana.headers)
    assert gone.status_code == 204
    data = image_bytes("JPEG", (80, 60))
    item = {"kind": "photo", "filename": "n.jpg", "size": len(data), "mime": "image/jpeg"}
    target = client.post(base, json={"files": [item]}, headers=ana.headers).json()["files"][0]
    url = reachable(target["upload_url"])
    httpx.put(url, headers=target["headers"], content=data, timeout=TIMEOUT).raise_for_status()
    sent: list[str] = []
    monkeypatch.setattr(celery_app, "send_task", lambda name, args: sent.append(args[0]))
    calls: list[str] = []
    real = process_file

    def counted(*args: Any, **kwargs: Any) -> Any:
        calls.append("x")
        return real(*args, **kwargs)

    monkeypatch.setattr("app.worker.ingest.process_file", counted)

    submit = client.post(f"/projects/{project}/submit", json={}, headers=ana.headers)
    ingest.apply(args=[sent[0]], throw=True)

    assert submit.status_code == 202 and len(sent) == 2  # the ingest job and, after it, analyze
    after = client.get(f"/projects/{project}/jobs/latest", headers=ana.headers).json()
    assert after["status"] == "done" and [f["status"] for f in after["files"]] == ["valid"] * 4
    assert calls == ["x"]  # only the new photo went through the sandbox
    assert [derived(storage, ana, project, f) for f in kept] == before
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "analyzing"


def test_submit_from_needs_fix_with_an_invalid_file_left_is_a_422(
    client: TestClient, make_user: Callable[[], Account], monkeypatch: pytest.MonkeyPatch
) -> None:
    ana = make_user()
    project, _, registered = needs_fix_project(client, ana, monkeypatch)
    sent: list[str] = []
    monkeypatch.setattr(celery_app, "send_task", lambda name, args: sent.append(args[0]))

    response = client.post(f"/projects/{project}/submit", json={}, headers=ana.headers)

    assert response.status_code == 422 and sent == []
    (detail,) = response.json()["error"]["details"]
    assert detail["file_id"] == registered[1]["file_id"]
    assert detail["message"].startswith("Replace or remove f0.jpg")
    assert client.get(f"/projects/{project}", headers=ana.headers).json()["status"] == "needs_fix"


def test_deleting_a_valid_file_also_deletes_its_derivatives(
    client: TestClient,
    make_user: Callable[[], Account],
    monkeypatch: pytest.MonkeyPatch,
    storage: StorageClient,
) -> None:
    ana = make_user()
    project, latest, registered = needs_fix_project(client, ana, monkeypatch)
    valid = next(f for f in latest["files"] if f["id"] == registered[2]["file_id"])
    assert derived(storage, ana, project, valid)

    gone = client.delete(f"/projects/{project}/files/{valid['id']}", headers=ana.headers)

    assert gone.status_code == 204 and derived(storage, ana, project, valid) is None
    thumb = f"{ana.id}/{project}/{valid['id']}/thumb.jpg"
    assert storage.download("derived", thumb, CAP) is None


def test_a_valid_plan_keeps_its_page_when_a_resubmit_names_another(
    client: TestClient, make_user: Callable[[], Account], monkeypatch: pytest.MonkeyPatch
) -> None:
    ana = make_user()
    project, _, registered = needs_fix_project(client, ana, monkeypatch)  # plan rendered at page 1
    base = f"/projects/{project}/files"
    client.delete(f"{base}/{registered[1]['file_id']}", headers=ana.headers)
    data = image_bytes("JPEG", (80, 60))
    item = {"kind": "photo", "filename": "n.jpg", "size": len(data), "mime": "image/jpeg"}
    target = client.post(base, json={"files": [item]}, headers=ana.headers).json()["files"][0]
    url = reachable(target["upload_url"])
    httpx.put(url, headers=target["headers"], content=data, timeout=TIMEOUT).raise_for_status()
    monkeypatch.setattr(celery_app, "send_task", lambda name, args: None)

    submit = client.post(
        f"/projects/{project}/submit", json={"plan_page_index": 2}, headers=ana.headers
    )

    assert submit.status_code == 202
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        row = conn.execute(
            "select page_index from project_files where id = %s", (registered[0]["file_id"],)
        ).fetchone()
    assert row == (1,)
