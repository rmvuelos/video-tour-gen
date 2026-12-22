"""The sweep against the local Supabase: the real Storage listing and the real rows.

Objects are aged by writing storage.objects directly, since the grace is a whole day. The sweep
only deletes what is older than the grace and has no row, so on a shared stack it can reclaim
only objects that really are orphans."""

import os
from collections.abc import Callable, Iterator
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.db import create_pool
from app.settings import get_settings
from app.storage import DERIVED, ORIGINALS, StorageClient, create_storage
from app.worker.sweep import sweep_orphans
from tests.conftest import Account

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("local_stack_only")]
GRACE = 24 * 3600
AGE_SQL = (
    "update storage.objects set created_at = now() - interval '3 days', "
    "updated_at = now() - interval '3 days' where bucket_id = %s and name = any(%s)"
)


@pytest.fixture
def storage() -> Iterator[StorageClient]:
    get_settings.cache_clear()
    client = create_storage()
    yield client
    client.close()
    get_settings.cache_clear()


def _age(bucket: str, names: list[str]) -> None:
    with psycopg.connect(os.environ["DATABASE_URL"]) as conn:
        # a trigger stamps updated_at = now() on every update; replica mode skips it
        conn.execute("set local session_replication_role = replica")
        conn.execute(AGE_SQL, (bucket, names))


def test_it_reclaims_old_orphans_and_keeps_live_and_young_objects(
    client: TestClient, make_user: Callable[[], Account], storage: StorageClient
) -> None:
    ana = make_user()
    project = client.post("/projects", json={"name": "Casa"}, headers=ana.headers).json()["id"]
    body = {"files": [{"kind": "photo", "filename": "a.jpg", "size": 1, "mime": "image/jpeg"}]}
    registered = client.post(f"/projects/{project}/files", json=body, headers=ana.headers)
    live = f"{ana.id}/{project}/{registered.json()['files'][0]['file_id']}"
    dead = f"{ana.id}/{project}/{uuid4()}"
    young = f"{ana.id}/{project}/{uuid4()}"
    for path in (live, dead, young):
        storage.upload(ORIGINALS, path, b"x", "image/jpeg")
    for path in (f"{live}/thumb.jpg", f"{dead}/thumb.jpg"):
        storage.upload(DERIVED, path, b"x", "image/jpeg")
    _age(ORIGINALS, [live, dead])
    _age(DERIVED, [f"{live}/thumb.jpg", f"{dead}/thumb.jpg"])
    pool = create_pool()

    try:
        deleted = sweep_orphans(pool, storage, grace_seconds=GRACE, max_deletes=10_000)
    finally:
        pool.close()

    assert deleted >= 2
    assert storage.size(live) == 1 and storage.size(young) == 1
    assert storage.size(dead) is None
    assert storage.download(DERIVED, f"{live}/thumb.jpg", 10) == b"x"
    assert storage.download(DERIVED, f"{dead}/thumb.jpg", 10) is None
