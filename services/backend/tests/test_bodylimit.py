from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.api import app
from app.auth import current_user
from app.bodylimit import DEFAULT_MAX_BODY_BYTES, SELF_CAPPED
from app.db import get_pool
from app.scenes import MAX_SCENE_BYTES
from app.settings import get_settings
from tests.fakes import USER, FakePool

SCENE_URL = "/projects/00000000-0000-0000-0000-000000000001/scene"
ECHO = "/_echo"
OVER = DEFAULT_MAX_BODY_BYTES + 1


ORIGIN = "http://localhost:5173"


@pytest.fixture
def client(fake_env: None, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    async def echo(payload: dict[str, str]) -> dict[str, int]:
        return {"keys": len(payload)}

    monkeypatch.setenv("CORS_ORIGINS", ORIGIN)
    get_settings.cache_clear()
    app.dependency_overrides[current_user] = lambda: USER
    app.dependency_overrides[get_pool] = lambda: FakePool()
    app.add_api_route(ECHO, echo, methods=["POST"])  # on the real app: the real middleware applies
    yield TestClient(app, raise_server_exceptions=False)
    app.router.routes[:] = [r for r in app.router.routes if getattr(r, "path", "") != ECHO]
    app.dependency_overrides.clear()


def chunks(total: int) -> Iterator[bytes]:
    yield b'{"a": "'
    for _ in range(total // 1024):
        yield b"x" * 1024
    yield b'"}'


def test_a_body_under_the_cap_goes_through(client: TestClient) -> None:
    response = client.post(ECHO, json={"a": "x" * 1000})

    assert response.status_code == 200


def test_a_declared_length_over_the_cap_is_413_with_the_error_envelope(client: TestClient) -> None:
    response = client.post(ECHO, content=b"x" * OVER, headers={"content-type": "application/json"})

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "body_too_large"


def test_a_chunked_body_over_the_cap_is_413_without_a_content_length(client: TestClient) -> None:
    response = client.post(
        ECHO, content=chunks(OVER * 2), headers={"content-type": "application/json"}
    )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "body_too_large"


def test_a_chunked_body_under_the_cap_goes_through(client: TestClient) -> None:
    response = client.post(
        ECHO, content=chunks(8 * 1024), headers={"content-type": "application/json"}
    )

    assert response.status_code == 200


def test_the_scene_keeps_its_own_cap_and_error(client: TestClient) -> None:
    big = client.put(SCENE_URL, content=b"x" * (MAX_SCENE_BYTES + 1))
    chunked = client.put(SCENE_URL, content=chunks(MAX_SCENE_BYTES * 2))

    assert [r.json()["error"]["code"] for r in (big, chunked)] == ["scene_too_large"] * 2
    assert [r.status_code for r in (big, chunked)] == [413, 413]


def test_a_400_kb_scene_is_read_not_rejected_as_too_large(
    client: TestClient,
) -> None:
    body = b'{"revision": 0, "scene": {"pad": "' + b"x" * 400 * 1024 + b'"}}'

    response = client.put(SCENE_URL, content=body)

    assert response.status_code == 422  # read and validated: past both size caps


def test_the_scene_route_is_the_self_capped_one() -> None:
    put = app.openapi()["paths"]["/projects/{project_id}/scene"]["put"]

    assert put["responses"]["413"]
    assert any(p.fullmatch(SCENE_URL) for p in SELF_CAPPED)


def test_preflight_is_never_413(client: TestClient) -> None:
    headers = {
        "Origin": ORIGIN,
        "Access-Control-Request-Method": "POST",
        "content-length": str(OVER),
    }

    response = client.options("/projects", headers=headers)

    assert response.status_code == 200


def test_the_413_carries_the_cors_headers(client: TestClient) -> None:
    response = client.post(ECHO, content=b"x" * OVER, headers={"Origin": ORIGIN})

    assert response.status_code == 413
    assert response.headers["access-control-allow-origin"] == ORIGIN
