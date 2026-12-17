"""Signed thumbnail URLs against the local Supabase: real Storage signing and download."""

import os
from collections.abc import Callable, Iterator

import httpx2 as httpx
import psycopg
import pytest
from fastapi.testclient import TestClient

from app.storage import StorageClient, create_storage
from tests.conftest import Account, reachable

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("local_stack_only")]
TIMEOUT = 10
THUMB_BYTES = b"thumb-bytes-for-test"
OTHER_BYTES = b"someone-elses-bytes"


@pytest.fixture
def storage() -> Iterator[StorageClient]:
    client = create_storage()
    try:
        yield client
    finally:
        client.close()


def _download(url: str) -> httpx.Response:
    # The URL is the public one (127.0.0.1); the test container reaches the host by this name.
    return httpx.get(reachable(url), timeout=TIMEOUT)


def _project_with_valid_photo(client: TestClient, user: Account) -> tuple[str, str]:
    project = client.post("/projects", json={"name": "Casa"}, headers=user.headers).json()
    body = {"files": [{"kind": "photo", "filename": "a.jpg", "size": 20, "mime": "image/jpeg"}]}
    registered = client.post(f"/projects/{project['id']}/files", json=body, headers=user.headers)
    assert registered.status_code == 201
    return project["id"], registered.json()["files"][0]["file_id"]


def _mark_valid(file_id: str, thumb_path: str) -> None:
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        conn.execute(
            "update project_files set status = 'valid', thumb_path = %s where id = %s",
            (thumb_path, file_id),
        )


def test_listing_signs_the_thumbnail_and_the_url_downloads_the_bytes(
    client: TestClient, make_user: Callable[[], Account], storage: StorageClient
) -> None:
    ana = make_user()
    project_id, file_id = _project_with_valid_photo(client, ana)
    thumb = f"{ana.id}/{project_id}/{file_id}/thumb.jpg"
    storage.upload("derived", thumb, THUMB_BYTES, "image/jpeg")
    _mark_valid(file_id, thumb)

    listed = client.get(f"/projects/{project_id}/files", headers=ana.headers)

    url = listed.json()["files"][0]["thumb_url"]
    assert url is not None
    downloaded = _download(url)
    assert (downloaded.status_code, downloaded.content) == (200, THUMB_BYTES)


def test_a_signed_url_does_not_open_any_other_path(
    client: TestClient, make_user: Callable[[], Account], storage: StorageClient
) -> None:
    ana, bea = make_user(), make_user()
    project_id, file_id = _project_with_valid_photo(client, ana)
    mine = f"{ana.id}/{project_id}/{file_id}/thumb.jpg"
    theirs = f"{bea.id}/other-project/other-file/thumb.jpg"
    storage.upload("derived", mine, THUMB_BYTES, "image/jpeg")
    storage.upload("derived", theirs, OTHER_BYTES, "image/jpeg")
    _mark_valid(file_id, mine)
    url = client.get(f"/projects/{project_id}/files", headers=ana.headers).json()["files"][0][
        "thumb_url"
    ]

    swapped = url.replace(mine, theirs)
    unsigned = url.split("?")[0]

    assert _download(swapped).status_code >= 400
    assert _download(unsigned).status_code >= 400


def test_a_stored_thumbnail_path_of_another_user_is_not_signed(
    client: TestClient, make_user: Callable[[], Account], storage: StorageClient
) -> None:
    ana, bea = make_user(), make_user()
    project_id, file_id = _project_with_valid_photo(client, ana)
    theirs = f"{bea.id}/other-project/other-file/thumb.jpg"
    storage.upload("derived", theirs, OTHER_BYTES, "image/jpeg")
    _mark_valid(file_id, theirs)

    listed = client.get(f"/projects/{project_id}/files", headers=ana.headers)

    assert listed.status_code == 200
    assert listed.json()["files"][0]["thumb_url"] is None


def test_listing_signs_the_full_plan_derivative_and_the_url_downloads_the_bytes(
    client: TestClient, make_user: Callable[[], Account], storage: StorageClient
) -> None:
    ana = make_user()
    project = client.post("/projects", json={"name": "Casa"}, headers=ana.headers).json()
    body = {"files": [{"kind": "plan", "filename": "p.png", "size": 20, "mime": "image/png"}]}
    registered = client.post(f"/projects/{project['id']}/files", json=body, headers=ana.headers)
    file_id = registered.json()["files"][0]["file_id"]
    base = f"{ana.id}/{project['id']}/{file_id}"
    storage.upload("derived", f"{base}/main.png", THUMB_BYTES, "image/png")
    storage.upload("derived", f"{base}/thumb.jpg", OTHER_BYTES, "image/jpeg")
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        conn.execute(
            "update project_files set status = 'valid', derived_path = %s, thumb_path = %s "
            "where id = %s",
            (f"{base}/main.png", f"{base}/thumb.jpg", file_id),
        )

    listed = client.get(f"/projects/{project['id']}/files", headers=ana.headers)

    plan = listed.json()["files"][0]
    assert _download(plan["plan_url"]).content == THUMB_BYTES
    assert _download(plan["thumb_url"]).content == OTHER_BYTES
