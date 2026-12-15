"""Scene API against the local Supabase: real Auth tokens and a real Postgres."""

import copy
import os
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.scenes import MAX_SCENE_BYTES
from tests.conftest import Account
from tests.scene_corpus import FIXTURES, load

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("local_stack_only")]

CANVAS = load(FIXTURES / "valid" / "canvas-minimal.json")  # plan: null, user-drawn: approvable


def _sql(query: str, params: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    with psycopg.connect(os.environ["DATABASE_URL"], autocommit=True) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else []


def _status(project_id: str) -> str:
    return str(_sql("select status from projects where id = %s", (project_id,))[0][0])


def _project(client: TestClient, user: Account, status: str = "ready") -> str:
    project_id: str = client.post("/projects", json={"name": "Casa"}, headers=user.headers).json()[
        "id"
    ]
    _sql("update projects set status = %s where id = %s", (status, project_id))
    return project_id


def _photo(project_id: str, user: Account, status: str = "valid") -> str:
    file_id = str(uuid.uuid4())
    _sql(
        "insert into project_files (id, project_id, user_id, kind, original_filename, "
        "declared_mime, size_bytes, original_path, status) "
        "values (%s, %s, %s, 'photo', 'a.jpg', 'image/jpeg', 10, %s, %s)",
        (file_id, project_id, user.id, f"{user.id}/{project_id}/{file_id}", status),
    )
    return file_id


def _put(
    client: TestClient, user: Account, project_id: str, revision: int, scene: dict[str, Any]
) -> Any:
    return client.put(
        f"/projects/{project_id}/scene",
        json={"revision": revision, "scene": scene},
        headers=user.headers,
    )


def _renamed(name: str) -> dict[str, Any]:
    scene: dict[str, Any] = copy.deepcopy(CANVAS)
    scene["levels"][0]["rooms"][0]["name"] = name
    return scene


def test_canvas_flow_creates_edits_approves_and_versions(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    base = f"/projects/{pid}/scene"

    created = _put(client, ana, pid, 0, _renamed("uno"))
    edited = _put(client, ana, pid, 1, _renamed("dos"))
    fetched = client.get(base, headers=ana.headers)

    assert (created.status_code, created.json()["revision"]) == (200, 1)
    assert (edited.status_code, edited.json()["revision"]) == (200, 2)
    assert _status(pid) == "preflight"
    assert fetched.json()["revision"] == 2
    assert fetched.json()["scene"]["levels"][0]["rooms"][0]["name"] == "dos"

    first = client.post(f"{base}/approve", json={"revision": 2}, headers=ana.headers)
    again = client.post(f"{base}/approve", json={"revision": 2}, headers=ana.headers)
    assert (first.status_code, first.json()["version"]) == (201, 1)
    assert (again.status_code, again.json()["error"]["code"]) == (409, "already_approved")
    assert _status(pid) == "approved"

    # editing an approved scene reopens it; the approved version stays as it was
    reopened = _put(client, ana, pid, 2, _renamed("tres"))
    assert reopened.status_code == 200 and _status(pid) == "preflight"
    second = client.post(f"{base}/approve", json={"revision": 3}, headers=ana.headers)
    assert (second.status_code, second.json()["version"]) == (201, 2)

    v1 = client.get(f"{base}/versions/1", headers=ana.headers)
    v2 = client.get(f"{base}/versions/2", headers=ana.headers)
    latest = client.get(f"{base}/versions/latest", headers=ana.headers)
    assert v1.json()["scene"]["levels"][0]["rooms"][0]["name"] == "dos"
    assert v2.json()["scene"]["levels"][0]["rooms"][0]["name"] == "tres"
    assert latest.json() == v2.json()
    assert "max-age" in v1.headers["cache-control"]
    assert client.get(f"{base}/versions/3", headers=ana.headers).status_code == 404


def test_a_stored_version_cannot_be_updated_even_by_the_service_role(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    _put(client, ana, pid, 0, CANVAS).raise_for_status()
    client.post(
        f"/projects/{pid}/scene/approve", json={"revision": 1}, headers=ana.headers
    ).raise_for_status()

    with pytest.raises(psycopg.errors.RaiseException):
        _sql("update scene_versions set version = 9 where project_id = %s", (pid,))


def test_another_users_project_looks_like_an_unknown_one(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana, ben = make_user(), make_user()
    pid = _project(client, ana)
    _put(client, ana, pid, 0, CANVAS).raise_for_status()
    client.post(
        f"/projects/{pid}/scene/approve", json={"revision": 1}, headers=ana.headers
    ).raise_for_status()
    unknown = str(uuid.uuid4())

    def calls(project: str) -> list[Any]:
        base = f"/projects/{project}/scene"
        return [
            client.get(base, headers=ben.headers),
            _put(client, ben, project, 1, CANVAS),
            _put(client, ben, project, 0, CANVAS),
            client.post(f"{base}/approve", json={"revision": 1}, headers=ben.headers),
            client.get(f"{base}/versions/1", headers=ben.headers),
            client.get(f"{base}/versions/latest", headers=ben.headers),
        ]

    foreign, missing = calls(pid), calls(unknown)

    assert [r.status_code for r in foreign] == [404] * 6
    assert [r.json() for r in foreign] == [r.json() for r in missing]
    assert _status(pid) == "approved"  # nothing of Ana's moved


def test_invalid_scenes_are_422_with_issues_and_nothing_is_stored(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana, ben = make_user(), make_user()
    pid, ben_pid = _project(client, ana), _project(client, ben)
    others_photo = _photo(ben_pid, ben)
    mine_invalid = _photo(pid, ana, status="invalid")
    scene = copy.deepcopy(CANVAS)
    scene["photos"] = [
        {"fileId": f, "roomId": None, "assignmentProv": {"source": "user"}}
        for f in (others_photo, mine_invalid)
    ]

    response = _put(client, ana, pid, 0, scene)

    assert response.status_code == 422
    issues = response.json()["error"]["details"]
    assert [(i["path"], i["code"]) for i in issues] == [
        ("/photos/0/fileId", "photo_not_found"),
        ("/photos/1/fileId", "photo_not_found"),
    ]
    assert _sql("select count(*) from scene_drafts where project_id = %s", (pid,)) == [(0,)]
    assert _status(pid) == "ready"


def test_a_valid_photo_of_the_project_is_accepted(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    scene = copy.deepcopy(CANVAS)
    scene["photos"] = [
        {"fileId": _photo(pid, ana), "roomId": "r_main", "assignmentProv": {"source": "user"}}
    ]

    assert _put(client, ana, pid, 0, scene).status_code == 200


def test_approval_lists_what_is_pending_and_stores_no_version(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    scene = copy.deepcopy(CANVAS)
    scene["levels"][0]["walls"][0]["prov"] = {"source": "detected", "confidence": 0.3}
    scene["photos"] = [
        {"fileId": _photo(pid, ana), "roomId": None, "assignmentProv": {"source": "user"}}
    ]
    _put(client, ana, pid, 0, scene).raise_for_status()

    response = client.post(
        f"/projects/{pid}/scene/approve", json={"revision": 1}, headers=ana.headers
    )

    assert response.status_code == 422
    body = response.json()["error"]
    assert body["code"] == "approval_blocked"
    assert {(d["path"], d["code"]) for d in body["details"]} == {
        ("/photos/0/roomId", "photo_unassigned"),
        ("/levels/0/walls/0/prov", "low_confidence"),
    }
    assert _sql("select count(*) from scene_versions where project_id = %s", (pid,)) == [(0,)]
    assert _status(pid) == "preflight"


def test_a_stale_revision_is_409_and_keeps_the_stored_scene(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    _put(client, ana, pid, 0, _renamed("uno")).raise_for_status()
    _put(client, ana, pid, 1, _renamed("dos")).raise_for_status()

    stale = _put(client, ana, pid, 1, _renamed("tres"))
    again_create = _put(client, ana, pid, 0, _renamed("tres"))
    approve_stale = client.post(
        f"/projects/{pid}/scene/approve", json={"revision": 1}, headers=ana.headers
    )

    assert [r.status_code for r in (stale, again_create, approve_stale)] == [409] * 3
    assert stale.json()["error"]["code"] == "revision_conflict"
    saved = client.get(f"/projects/{pid}/scene", headers=ana.headers).json()
    assert (saved["revision"], saved["scene"]["levels"][0]["rooms"][0]["name"]) == (2, "dos")


def test_two_saves_with_the_same_revision_only_one_wins(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    _put(client, ana, pid, 0, CANVAS).raise_for_status()

    with ThreadPoolExecutor(2) as pool:
        results = list(
            pool.map(lambda n: _put(client, ana, pid, 1, _renamed(f"n{n}")).status_code, (1, 2))
        )

    assert sorted(results) == [200, 409]
    assert client.get(f"/projects/{pid}/scene", headers=ana.headers).json()["revision"] == 2


@pytest.mark.parametrize("status", ["draft", "ingesting", "needs_fix", "analyzing"])
def test_states_without_an_editable_scene_answer_409(
    client: TestClient, make_user: Callable[[], Account], status: str
) -> None:
    ana = make_user()
    pid = _project(client, ana, status)

    create = _put(client, ana, pid, 0, CANVAS)
    approve = client.post(
        f"/projects/{pid}/scene/approve", json={"revision": 1}, headers=ana.headers
    )

    assert create.status_code == 409 and create.json()["error"]["code"] == "project_not_editable"
    assert approve.status_code == 404  # no draft yet
    assert _status(pid) == status


def test_the_worker_owned_draft_of_an_analyzing_project_is_read_only_for_the_api(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    _put(client, ana, pid, 0, CANVAS).raise_for_status()
    _sql("update projects set status = 'analyzing' where id = %s", (pid,))

    save = _put(client, ana, pid, 1, CANVAS)
    approve = client.post(
        f"/projects/{pid}/scene/approve", json={"revision": 1}, headers=ana.headers
    )

    assert [r.status_code for r in (save, approve)] == [409, 409]
    assert client.get(f"/projects/{pid}/scene", headers=ana.headers).status_code == 200


def test_files_are_locked_once_the_scene_exists(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    file_id = _photo(pid, ana)
    _put(client, ana, pid, 0, CANVAS).raise_for_status()
    new = {"files": [{"kind": "photo", "filename": "b.jpg", "size": 10, "mime": "image/jpeg"}]}

    for status in ("preflight", "approved", "analyzing"):
        _sql("update projects set status = %s where id = %s", (status, pid))
        add = client.post(f"/projects/{pid}/files", json=new, headers=ana.headers)
        remove = client.delete(f"/projects/{pid}/files/{file_id}", headers=ana.headers)
        submit = client.post(f"/projects/{pid}/submit", json={}, headers=ana.headers)
        assert [r.status_code for r in (add, remove, submit)] == [409] * 3, status
    assert _sql("select count(*) from project_files where id = %s", (file_id,)) == [(1,)]


def test_a_body_over_512_kb_is_413_and_not_stored(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    huge = b'{"revision": 0, "scene": "' + b"x" * MAX_SCENE_BYTES + b'"}'

    response = client.put(
        f"/projects/{pid}/scene",
        content=huge,
        headers={**ana.headers, "content-type": "application/json"},
    )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "scene_too_large"
    assert _sql("select count(*) from scene_drafts where project_id = %s", (pid,)) == [(0,)]


def test_deleting_the_project_removes_its_scene_and_versions(
    client: TestClient, make_user: Callable[[], Account]
) -> None:
    ana = make_user()
    pid = _project(client, ana)
    _put(client, ana, pid, 0, CANVAS).raise_for_status()
    client.post(
        f"/projects/{pid}/scene/approve", json={"revision": 1}, headers=ana.headers
    ).raise_for_status()

    _sql("delete from projects where id = %s", (pid,))

    assert _sql("select count(*) from scene_drafts where project_id = %s", (pid,)) == [(0,)]
    assert _sql("select count(*) from scene_versions where project_id = %s", (pid,)) == [(0,)]
