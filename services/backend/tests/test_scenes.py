import copy
import json
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.api import app
from app.auth import current_user
from app.db import get_pool
from app.ratelimit import RateLimiter, read_limiter, scene_write_limiter, submit_limiter
from app.scenes import MAX_SCENE_BYTES
from tests.fakes import PROJECT_ID, USER, FakePool
from tests.scene_corpus import FIXTURES, load

URL = f"/projects/{PROJECT_ID}/scene"
NOW = datetime(2026, 1, 1, tzinfo=UTC)
CANVAS = load(FIXTURES / "valid" / "canvas-minimal.json")


def scene(**over: Any) -> dict[str, Any]:
    out: dict[str, Any] = copy.deepcopy(CANVAS) | over
    return out


def stored(data: dict[str, Any], revision: int = 3) -> dict[str, Any]:
    return {"revision": revision, "schema_version": data["schemaVersion"], "data": data}


@pytest.fixture
def pool() -> FakePool:
    fake = FakePool()
    fake.on("for update", [{"id": PROJECT_ID, "status": "preflight"}])
    fake.on("from scene_drafts", [stored(CANVAS)])
    fake.on("insert into scene_drafts", [{"revision": 1}])
    fake.on("update scene_drafts", [{"revision": 4}])
    fake.on("insert into scene_versions", [{"version": 1, "approved_at": NOW}])
    return fake


@pytest.fixture
def client(pool: FakePool, fake_env: None) -> Iterator[TestClient]:
    generous = RateLimiter(1000, 60)
    for limiter in (read_limiter, scene_write_limiter, submit_limiter):
        app.dependency_overrides[limiter] = lambda: generous
    app.dependency_overrides[get_pool] = lambda: pool
    app.dependency_overrides[current_user] = lambda: USER
    yield TestClient(app, raise_server_exceptions=False)
    app.dependency_overrides.clear()


def set_project(pool: FakePool, status: str) -> None:
    pool.answers = [a for a in pool.answers if a[0] != "for update"]
    pool.on("for update", [{"id": PROJECT_ID, "status": status}])


def set_draft(pool: FakePool, rows: list[dict[str, Any]]) -> None:
    pool.answers = [a for a in pool.answers if a[0] != "from scene_drafts"]
    pool.on("from scene_drafts", rows)


def error(response: Any) -> dict[str, Any]:
    body: dict[str, Any] = response.json()["error"]
    return body


# --- body cap ---------------------------------------------------------------------------------


def test_oversized_body_is_413_by_content_length_before_parsing(
    client: TestClient, pool: FakePool
) -> None:
    response = client.put(URL, content=b"{" * (MAX_SCENE_BYTES + 1))  # not JSON: 422 if parsed

    assert response.status_code == 413
    assert error(response)["code"] == "scene_too_large"
    assert pool.calls == []


def test_oversized_chunked_body_is_413_without_a_content_length(
    client: TestClient, pool: FakePool
) -> None:
    def chunks() -> Iterator[bytes]:
        for _ in range(5):
            yield b"x" * (MAX_SCENE_BYTES // 4)

    response = client.put(URL, content=chunks())

    assert response.status_code == 413
    assert pool.calls == []


def test_body_at_the_cap_is_parsed(client: TestClient) -> None:
    response = client.put(URL, content=b" " * MAX_SCENE_BYTES)

    assert response.status_code == 422
    assert error(response)["code"] == "invalid_json"


# --- envelope ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("content", "code"),
    [
        (b"not json", "invalid_json"),
        (b"\xff\xfe", "invalid_json"),
        (b"[" * 100_000, "invalid_json"),
        (b"[]", "validation_error"),
        (json.dumps({"scene": {}}).encode(), "validation_error"),
        (json.dumps({"revision": "1", "scene": {}}).encode(), "validation_error"),
        (json.dumps({"revision": True, "scene": {}}).encode(), "validation_error"),
        (json.dumps({"revision": -1, "scene": {}}).encode(), "validation_error"),
        (json.dumps({"revision": 1, "scene": {}, "extra": 1}).encode(), "validation_error"),
        (json.dumps({"revision": 1, "scene": []}).encode(), "validation_error"),
    ],
)
def test_malformed_envelope_is_422(
    client: TestClient, pool: FakePool, content: bytes, code: str
) -> None:
    response = client.put(URL, content=content)

    assert response.status_code == 422
    assert error(response)["code"] == code
    assert pool.calls == []


def test_structural_problems_come_back_as_paths_and_codes_without_echoing_input(
    client: TestClient,
) -> None:
    bad = scene(tour={"start": {"position": [2, 1.5], "yawDeg": 361, "eyeHeightM": 1.6,
                                "prov": {"source": "secret-value"}}})  # fmt: skip

    response = client.put(URL, json={"revision": 1, "scene": bad})

    assert response.status_code == 422
    details = error(response)["details"]
    assert {"/tour/start/yawDeg", "/tour/start/prov/source"} <= {d["path"] for d in details}
    assert all({"code", "message", "path"} <= set(d) for d in details)
    assert "secret-value" not in response.text


def test_unknown_project_id_is_404(client: TestClient) -> None:
    body = {"revision": 1, "scene": scene()}

    assert client.put("/projects/nope/scene", json=body).status_code == 404
    assert client.get("/projects/nope/scene").status_code == 404
    assert client.post("/projects/nope/scene/approve", json={"revision": 1}).status_code == 404
    assert client.get("/projects/nope/scene/versions/latest").status_code == 404


# --- GET draft --------------------------------------------------------------------------------


def test_get_returns_the_draft_with_its_revision(client: TestClient, pool: FakePool) -> None:
    response = client.get(URL)

    assert response.status_code == 200
    assert response.json() == {"revision": 3, "schema_version": "0.1.0", "scene": CANVAS}
    assert pool.ran("from scene_drafts")[0] == (PROJECT_ID, USER.id)


def test_get_without_a_draft_or_of_another_user_is_404(client: TestClient, pool: FakePool) -> None:
    set_draft(pool, [])

    assert client.get(URL).status_code == 404


def test_a_stored_scene_with_an_unreadable_version_is_a_500_without_details(
    client: TestClient, pool: FakePool
) -> None:
    set_draft(pool, [stored({"schemaVersion": "9.0.0"})])

    response = client.get(URL)

    assert response.status_code == 500
    assert "9.0.0" not in response.text


# --- PUT --------------------------------------------------------------------------------------


def test_put_with_the_current_revision_updates_and_bumps_it(
    client: TestClient, pool: FakePool
) -> None:
    response = client.put(URL, json={"revision": 3, "scene": scene()})

    assert response.status_code == 200
    assert response.json() == {"revision": 4, "warnings": []}
    assert len(pool.ran("update scene_drafts")) == 1
    assert pool.ran("update projects") == []  # already in preflight


def test_put_with_a_stale_revision_is_409_and_writes_nothing(
    client: TestClient, pool: FakePool
) -> None:
    response = client.put(URL, json={"revision": 2, "scene": scene()})

    assert response.status_code == 409
    assert error(response)["code"] == "revision_conflict"
    assert pool.ran("update scene_drafts") == []


def test_revision_0_creates_the_scene_of_a_ready_project_and_moves_it_to_preflight(
    client: TestClient, pool: FakePool
) -> None:
    set_project(pool, "ready")
    set_draft(pool, [])

    response = client.put(URL, json={"revision": 0, "scene": scene()})

    assert response.status_code == 200
    assert response.json()["revision"] == 1
    assert pool.ran("update projects") == [("preflight", PROJECT_ID, USER.id)]


def test_revision_0_when_a_draft_exists_is_409(client: TestClient) -> None:
    response = client.put(URL, json={"revision": 0, "scene": scene()})

    assert response.status_code == 409
    assert error(response)["code"] == "revision_conflict"


def test_revision_above_0_without_a_draft_is_404(client: TestClient, pool: FakePool) -> None:
    set_draft(pool, [])

    assert client.put(URL, json={"revision": 1, "scene": scene()}).status_code == 404


def test_editing_an_approved_scene_returns_the_project_to_preflight(
    client: TestClient, pool: FakePool
) -> None:
    set_project(pool, "approved")

    response = client.put(URL, json={"revision": 3, "scene": scene()})

    assert response.status_code == 200
    assert pool.ran("update projects") == [("preflight", PROJECT_ID, USER.id)]


@pytest.mark.parametrize("status", ["draft", "ingesting", "needs_fix", "analyzing", "ready"])
def test_put_in_a_state_without_an_editable_draft_is_409(
    client: TestClient, pool: FakePool, status: str
) -> None:
    set_project(pool, status)

    response = client.put(URL, json={"revision": 3, "scene": scene()})

    assert response.status_code == 409
    assert error(response)["code"] == "project_not_editable"
    assert pool.ran("update scene_drafts") == []


@pytest.mark.parametrize("status", ["draft", "ingesting", "needs_fix", "analyzing", "preflight"])
def test_revision_0_needs_a_ready_project(client: TestClient, pool: FakePool, status: str) -> None:
    set_project(pool, status)
    set_draft(pool, [])

    response = client.put(URL, json={"revision": 0, "scene": scene()})

    assert response.status_code == 409
    assert error(response)["code"] == "project_not_editable"


def test_semantic_issues_are_422_with_paths_and_codes_and_nothing_is_saved(
    client: TestClient, pool: FakePool
) -> None:
    ghost = {
        "fileId": str(uuid.uuid4()),
        "roomId": None,
        "assignmentProv": {"source": "user"},
    }
    response = client.put(URL, json={"revision": 3, "scene": scene(photos=[ghost])})

    assert response.status_code == 422
    assert error(response)["code"] == "scene_invalid"
    assert error(response)["details"] == [
        {"code": "photo_not_found", "message": "photo not found", "path": "/photos/0/fileId"}
    ]
    assert pool.ran("update scene_drafts") == []


def test_a_photo_that_is_valid_in_the_project_is_accepted(
    client: TestClient, pool: FakePool
) -> None:
    file_id = str(uuid.uuid4())
    pool.on("from project_files", [{"id": uuid.UUID(file_id)}])
    photo = {"fileId": file_id, "roomId": None, "assignmentProv": {"source": "user"}}

    response = client.put(URL, json={"revision": 3, "scene": scene(photos=[photo])})

    assert response.status_code == 200


def test_warnings_are_returned_not_blocking(client: TestClient) -> None:
    flat = load(FIXTURES / "valid" / "small-flat.json")  # has an area calibration
    flat["plan"]["calibration"].pop("areaKind", None)
    flat["photos"] = []

    response = client.put(URL, json={"revision": 3, "scene": flat})

    assert response.status_code == 200
    assert response.json()["warnings"] == [
        {"path": "/plan/calibration/areaKind", "code": "area_kind_missing"}
    ]


# --- approve ----------------------------------------------------------------------------------


def test_approve_creates_the_next_version_and_marks_the_project_approved(
    client: TestClient, pool: FakePool
) -> None:
    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert response.status_code == 201
    assert response.json()["version"] == 1
    assert len(pool.ran("insert into scene_versions")) == 1
    assert pool.ran("update projects") == [("approved", PROJECT_ID, USER.id)]


def test_approve_with_a_stale_revision_is_409(client: TestClient, pool: FakePool) -> None:
    response = client.post(f"{URL}/approve", json={"revision": 2})

    assert response.status_code == 409
    assert error(response)["code"] == "revision_conflict"
    assert pool.ran("insert into scene_versions") == []


def test_approve_twice_is_409(client: TestClient, pool: FakePool) -> None:
    set_project(pool, "approved")

    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert response.status_code == 409
    assert error(response)["code"] == "already_approved"


@pytest.mark.parametrize("status", ["draft", "ingesting", "needs_fix", "analyzing", "ready"])
def test_approve_only_from_preflight(client: TestClient, pool: FakePool, status: str) -> None:
    set_project(pool, status)

    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert response.status_code == 409
    assert error(response)["code"] == "project_not_editable"


def test_approve_without_a_draft_is_404(client: TestClient, pool: FakePool) -> None:
    set_draft(pool, [])

    assert client.post(f"{URL}/approve", json={"revision": 1}).status_code == 404


def test_approve_blocked_lists_the_pending_paths(client: TestClient, pool: FakePool) -> None:
    low = scene()
    low["levels"][0]["rooms"][0]["prov"] = {"source": "detected", "confidence": 0.3}
    low["levels"][0]["rooms"] = []
    set_draft(pool, [stored(low)])

    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert response.status_code == 422
    assert error(response)["code"] == "approval_blocked"
    codes = {d["code"] for d in error(response)["details"]}
    assert "no_rooms" in codes
    assert pool.ran("insert into scene_versions") == []
    assert pool.ran("update projects") == []


@pytest.mark.parametrize("body", [{}, {"revision": 0}, {"revision": "1"}, {"revision": 1, "x": 1}])
def test_approve_body_is_validated(client: TestClient, body: dict[str, Any]) -> None:
    assert client.post(f"{URL}/approve", json=body).status_code == 422


# --- versions ---------------------------------------------------------------------------------


def version_row(number: int = 2) -> dict[str, Any]:
    return {"version": number, "schema_version": "0.1.0", "data": CANVAS, "approved_at": NOW}


def test_a_numbered_version_is_returned_and_cacheable(client: TestClient, pool: FakePool) -> None:
    pool.on("from scene_versions", [version_row(2)])

    response = client.get(f"{URL}/versions/2")

    assert response.status_code == 200
    assert response.json()["version"] == 2 and response.json()["scene"] == CANVAS
    assert "max-age" in response.headers["cache-control"]
    assert pool.ran("from scene_versions")[0] == (PROJECT_ID, USER.id, 2)


def test_latest_is_not_cached(client: TestClient, pool: FakePool) -> None:
    pool.on("from scene_versions", [version_row(5)])

    response = client.get(f"{URL}/versions/latest")

    assert response.json()["version"] == 5
    assert response.headers["cache-control"] == "private, no-cache"
    assert pool.ran("from scene_versions")[0] == (PROJECT_ID, USER.id)


@pytest.mark.parametrize("version", ["0", "-1", "abc", "1.5", "99999999999", "latest ", "²"])
def test_a_malformed_version_is_404_without_touching_the_database(
    client: TestClient, pool: FakePool, version: str
) -> None:
    assert client.get(f"{URL}/versions/{version}").status_code == 404
    assert pool.ran("from scene_versions") == []


def test_unknown_version_or_a_project_without_versions_is_404(client: TestClient) -> None:
    assert client.get(f"{URL}/versions/7").status_code == 404
    assert client.get(f"{URL}/versions/latest").status_code == 404


def test_a_jsonb_over_the_table_cap_is_413_not_500(client: TestClient, pool: FakePool) -> None:
    pool.errors["update scene_drafts"] = psycopg.errors.CheckViolation()

    response = client.put(URL, json={"revision": 3, "scene": scene()})

    assert response.status_code == 413
    assert error(response)["code"] == "scene_too_large"


def test_a_huge_unknown_key_does_not_blow_up_the_error_paths(client: TestClient) -> None:
    bad = scene() | {"k" * 100_000: 1}

    response = client.put(URL, json={"revision": 3, "scene": bad})

    assert response.status_code == 422
    assert all(len(d["path"]) <= 200 for d in error(response)["details"])
