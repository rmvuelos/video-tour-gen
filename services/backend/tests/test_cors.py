import pytest
from fastapi.testclient import TestClient

from app.api import app
from app.errors import ApiError
from app.settings import get_settings

ALLOWED = "http://localhost:5173"
OTHER = "http://evil.test"


@pytest.fixture
def cors_env(fake_env: None, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("CORS_ORIGINS", f"{ALLOWED},http://localhost:4173")
    get_settings.cache_clear()
    return TestClient(app)


def test_preflight_from_allowed_origin_is_answered(cors_env: TestClient) -> None:
    response = cors_env.options(
        "/projects",
        headers={
            "Origin": ALLOWED,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED
    assert response.headers["access-control-allow-methods"] == "GET, POST, DELETE"
    allowed_headers = response.headers["access-control-allow-headers"]
    assert "Authorization" in allowed_headers
    assert "Content-Type" in allowed_headers
    assert response.headers["access-control-max-age"] == "600"
    assert "access-control-allow-credentials" not in response.headers


def test_preflight_from_other_origin_gets_no_allow_origin(cors_env: TestClient) -> None:
    response = cors_env.options(
        "/projects",
        headers={"Origin": OTHER, "Access-Control-Request-Method": "POST"},
    )

    assert "access-control-allow-origin" not in response.headers


def test_unauthorized_response_carries_cors_for_allowed_origin(cors_env: TestClient) -> None:
    response = cors_env.get("/me", headers={"Origin": ALLOWED})

    assert response.status_code == 401
    assert response.headers["access-control-allow-origin"] == ALLOWED


def test_unexpected_error_response_carries_cors(cors_env: TestClient) -> None:
    @app.get("/_boom")
    def boom() -> None:
        raise RuntimeError("boom")

    response = TestClient(app, raise_server_exceptions=False).get(
        "/_boom", headers={"Origin": ALLOWED}
    )

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert response.headers["access-control-allow-origin"] == ALLOWED


def test_api_error_response_carries_cors(cors_env: TestClient) -> None:
    @app.get("/_limited")
    def limited() -> None:
        raise ApiError(429, "rate_limited", "slow down", headers={"Retry-After": "3"})

    response = cors_env.get("/_limited", headers={"Origin": ALLOWED})

    assert response.status_code == 429
    assert response.headers["access-control-allow-origin"] == ALLOWED


def test_without_configured_origins_no_cors_headers(
    fake_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    get_settings.cache_clear()

    response = TestClient(app).get("/health", headers={"Origin": ALLOWED})

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers
