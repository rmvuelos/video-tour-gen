import asyncio
import copy
import json
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import psycopg
import pytest
from fastapi import Request
from fastapi.testclient import TestClient

from app.api import app
from app.auth import current_user
from app.db import get_pool
from app.errors import ApiError
from app.ratelimit import RateLimiter, read_limiter, scene_write_limiter, submit_limiter
from app.scenes import MAX_SCENE_BYTES, _read_body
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


class _Constraint(psycopg.errors.CheckViolation):
    def __init__(self, name: str) -> None:
        super().__init__()
        self._name = name

    @property
    def diag(self) -> Any:
        return type("Diag", (), {"constraint_name": self._name})()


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


def empty_scene() -> dict[str, Any]:
    empty = scene()
    empty["levels"][0]["rooms"] = []
    empty["photos"] = []
    return empty


def test_revision_0_accepts_an_empty_draft_without_rooms(
    client: TestClient, pool: FakePool
) -> None:
    set_project(pool, "ready")
    set_draft(pool, [])

    response = client.put(URL, json={"revision": 0, "scene": empty_scene()})

    assert response.status_code == 200
    assert response.json()["revision"] == 1


def test_tour_start_outside_every_room_is_still_422(client: TestClient) -> None:
    far = scene()
    far["tour"]["start"]["position"] = [500, 500]

    response = client.put(URL, json={"revision": 3, "scene": far})

    assert response.status_code == 422
    assert [d["code"] for d in error(response)["details"]] == ["tour_start_outside_room"]


def test_approving_an_empty_draft_is_blocked_by_no_rooms(
    client: TestClient, pool: FakePool
) -> None:
    set_draft(pool, [stored(empty_scene())])

    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert response.status_code == 422
    assert error(response)["code"] == "approval_blocked"
    assert [d["code"] for d in error(response)["details"]] == ["no_rooms"]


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


def test_warnings_are_returned_not_blocking(client: TestClient, pool: FakePool) -> None:
    flat = load(FIXTURES / "valid" / "small-flat.json")  # has an area calibration
    flat["plan"]["calibration"].pop("areaKind", None)
    flat["photos"] = []
    pool.on("kind = 'plan'", [{"id": uuid.UUID(flat["plan"]["fileId"])}])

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
    assert response.headers["cache-control"] == "private, no-cache"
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
    pool.errors["update scene_drafts"] = _Constraint("scene_drafts_data_check")

    response = client.put(URL, json={"revision": 3, "scene": scene()})

    assert response.status_code == 413
    assert error(response)["code"] == "scene_too_large"


def test_a_huge_unknown_key_does_not_blow_up_the_error_paths(client: TestClient) -> None:
    bad = scene() | {"k" * 100_000: 1}

    response = client.put(URL, json={"revision": 3, "scene": bad})

    assert response.status_code == 422
    assert all(len(d["path"]) <= 200 for d in error(response)["details"])


# --- review round: hardening ------------------------------------------------------------------


def test_plan_file_must_be_a_valid_plan_of_the_project(client: TestClient, pool: FakePool) -> None:
    flat = load(FIXTURES / "valid" / "small-flat.json")
    flat["photos"] = []

    rejected = client.put(URL, json={"revision": 3, "scene": flat})
    pool.on("kind = 'plan'", [{"id": uuid.UUID(flat["plan"]["fileId"])}])
    accepted = client.put(URL, json={"revision": 3, "scene": flat})

    assert error(rejected)["details"] == [
        {"code": "plan_not_found", "message": "plan not found", "path": "/plan/fileId"}
    ]
    assert accepted.status_code == 200


def test_approve_also_checks_the_plan_file(client: TestClient, pool: FakePool) -> None:
    flat = load(FIXTURES / "valid" / "small-flat.json")
    set_draft(pool, [stored(flat)])

    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert "plan_not_found" in {d["code"] for d in error(response)["details"]}


def test_version_limit_is_409_inside_the_lock(client: TestClient, pool: FakePool) -> None:
    pool.on("count(*)", [{"n": 50}])

    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert response.status_code == 409
    assert error(response)["code"] == "version_limit"
    assert pool.ran("insert into scene_versions") == []


def test_a_huge_version_number_is_404_not_500(client: TestClient, pool: FakePool) -> None:
    response = client.get(f"{URL}/versions/{'9' * 5000}")

    assert response.status_code == 404
    assert pool.ran("from scene_versions") == []


@pytest.mark.parametrize("text", ["a\u0000b", "a\ud800b", "a\u202eb", "line\nbreak"])
@pytest.mark.parametrize("place", ["room", "material", "method"])
def test_free_text_rejects_control_and_invisible_characters(
    client: TestClient, place: str, text: str
) -> None:
    bad = scene()
    if place == "room":
        bad["levels"][0]["rooms"][0]["name"] = text
    elif place == "material":
        bad["materials"][0]["name"] = text
    else:
        bad["levels"][0]["walls"][0]["prov"] = {"source": "user", "method": text}
    body = json.dumps({"revision": 3, "scene": bad}).encode()  # escapes \u0000 and the surrogate

    response = client.put(URL, content=body)

    assert response.status_code == 422
    assert error(response)["code"] == "scene_invalid"


@pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])
def test_non_finite_numbers_are_not_json(client: TestClient, constant: str) -> None:
    response = client.put(URL, content=f'{{"revision": {constant}, "scene": {{}}}}'.encode())

    assert response.status_code == 422
    assert error(response)["code"] == "invalid_json"


def test_nan_inside_the_scene_is_rejected_too(client: TestClient) -> None:
    raw = json.dumps({"revision": 3, "scene": scene()}).replace('"heightM": 2.5', '"heightM": NaN')

    assert client.put(URL, content=raw.encode()).status_code == 422


def test_only_the_size_check_is_413_other_checks_are_422(
    client: TestClient, pool: FakePool
) -> None:
    pool.errors["update scene_drafts"] = _Constraint("scene_drafts_data_check")
    size = client.put(URL, json={"revision": 3, "scene": scene()})
    pool.errors["update scene_drafts"] = _Constraint("scene_drafts_check")
    other = client.put(URL, json={"revision": 3, "scene": scene()})

    assert (size.status_code, error(size)["code"]) == (413, "scene_too_large")
    assert (other.status_code, error(other)["code"]) == (422, "scene_invalid")


def test_unstorable_text_is_422_not_500(client: TestClient, pool: FakePool) -> None:
    pool.errors["update scene_drafts"] = psycopg.errors.UntranslatableCharacter()

    response = client.put(URL, json={"revision": 3, "scene": scene()})

    assert (response.status_code, error(response)["code"]) == (422, "scene_invalid")


def test_a_guarded_update_that_matches_nothing_is_409(client: TestClient, pool: FakePool) -> None:
    pool.answers = [a for a in pool.answers if a[0] != "update scene_drafts"]

    response = client.put(URL, json={"revision": 3, "scene": scene()})

    assert (response.status_code, error(response)["code"]) == (409, "revision_conflict")
    assert pool.ran("update scene_drafts")[0][-1] == 3  # `and revision = %s`


def test_a_unique_violation_on_create_is_409(client: TestClient, pool: FakePool) -> None:
    set_project(pool, "ready")
    set_draft(pool, [])
    pool.errors["insert into scene_drafts"] = psycopg.errors.UniqueViolation()

    response = client.put(URL, json={"revision": 0, "scene": scene()})

    assert (response.status_code, error(response)["code"]) == (409, "revision_conflict")


def test_a_unique_violation_on_a_version_is_409(client: TestClient, pool: FakePool) -> None:
    pool.errors["insert into scene_versions"] = psycopg.errors.UniqueViolation()

    response = client.post(f"{URL}/approve", json={"revision": 3})

    assert (response.status_code, error(response)["code"]) == (409, "revision_conflict")


def test_cache_headers_keep_one_users_data_out_of_shared_caches(
    client: TestClient, pool: FakePool
) -> None:
    pool.on("from scene_versions", [version_row(2)])

    assert client.get(URL).headers["cache-control"] == "private, no-store"
    for version in ("2", "latest"):
        response = client.get(f"{URL}/versions/{version}")
        assert response.headers["cache-control"] == "private, no-cache"


def test_approve_body_is_capped_at_1_kb_before_parsing(client: TestClient, pool: FakePool) -> None:
    response = client.post(f"{URL}/approve", content=b"{" * 2048)

    assert response.status_code == 413
    assert pool.calls == []


def test_approve_is_not_read_before_auth(fake_env: None, pool: FakePool) -> None:
    app.dependency_overrides[get_pool] = lambda: pool
    try:
        response = TestClient(app).post(f"{URL}/approve", content=b"{" * 2048)
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 401


def test_error_paths_are_pointers_and_odd_keys_become_a_marker(client: TestClient) -> None:
    bad = scene() | {"bad key/with~stuff": 1, "ok-key_1": 1}

    response = client.put(URL, json={"revision": 3, "scene": bad})

    assert {d["path"] for d in error(response)["details"]} == {"/?", "/ok-key_1"}


def test_a_content_length_that_lies_upwards_is_413(client: TestClient) -> None:
    response = client.put(
        URL, content=b'{"revision": 1}', headers={"content-length": str(MAX_SCENE_BYTES + 1)}
    )

    assert response.status_code == 413


def test_a_content_length_that_lies_downwards_is_still_capped_while_streaming() -> None:
    sent = [{"type": "http.request", "body": b"x" * 1000, "more_body": True} for _ in range(3)]

    async def receive() -> dict[str, Any]:
        return sent.pop(0) if sent else {"type": "http.disconnect"}

    scope = {
        "type": "http",
        "method": "PUT",
        "path": "/",
        "headers": [(b"content-length", b"10")],
    }

    async def run() -> None:
        await _read_body(Request(scope, receive), 2000, ApiError(413, "x", "x"))

    with pytest.raises(ApiError) as caught:
        asyncio.run(run())
    assert caught.value.status_code == 413


def test_a_non_ascii_content_length_digit_is_ignored_not_a_crash(client: TestClient) -> None:
    response = client.put(URL, content=b"{}", headers={b"content-length": b"\xb2"})

    assert response.status_code in (413, 422, 400)  # never a 500


def test_project_of_the_user_without_a_draft_is_scene_not_found_foreign_is_plain_404(
    client: TestClient, pool: FakePool
) -> None:
    set_draft(pool, [])
    foreign = client.get(URL)
    pool.on("name, status, area_m2", [{"id": PROJECT_ID}])
    own = client.get(URL)

    assert (foreign.status_code, error(foreign)["code"]) == (404, "not_found")
    assert (own.status_code, error(own)["code"]) == (404, "scene_not_found")
    assert pool.ran("name, status, area_m2")  # the project is only looked up after the miss


def test_an_unreadable_stored_version_is_a_generic_500(client: TestClient, pool: FakePool) -> None:
    pool.on("from scene_versions", [{**version_row(1), "data": {"schemaVersion": "9.0.0"}}])

    response = client.get(f"{URL}/versions/1")

    assert response.status_code == 500
    assert "9.0.0" not in response.text
