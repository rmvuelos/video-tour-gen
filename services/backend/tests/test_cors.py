from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

import app.api as api
from app.api import app
from app.errors import ApiError
from app.settings import get_settings

ALLOWED = "http://localhost:5173"
OTHER = "http://evil.test"
PROBES = ("/_boom", "/_limited")
PREFLIGHT = {
    "Origin": ALLOWED,
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "authorization,content-type",
}
HTTP_VERBS = {"get", "put", "post", "delete", "patch"}
# Every verb the API really serves (from the OpenAPI schema), so a new one cannot be left out.
SERVED_METHODS = sorted(
    {
        verb.upper()
        for operations in app.openapi()["paths"].values()
        for verb in operations
        if verb in HTTP_VERBS
    }
)


@pytest.fixture
def cors_env(fake_env: None, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CORS_ORIGINS", f"{ALLOWED},http://localhost:4173")
    get_settings.cache_clear()


@pytest.fixture
def client(cors_env: None) -> TestClient:
    return TestClient(app)


@pytest.fixture
def probe_routes() -> Iterator[None]:
    """Temporary routes on the real app, so the real middleware stack applies to them."""

    def boom() -> None:
        raise RuntimeError("boom")

    def limited() -> None:
        raise ApiError(429, "rate_limited", "slow down", headers={"Retry-After": "3"})

    app.add_api_route("/_boom", boom)
    app.add_api_route("/_limited", limited)
    yield
    app.router.routes[:] = [r for r in app.router.routes if getattr(r, "path", "") not in PROBES]


def test_preflight_from_allowed_origin_is_answered(client: TestClient) -> None:
    response = client.options("/projects", headers=PREFLIGHT)

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED
    assert response.headers["access-control-allow-methods"] == "GET, POST, PUT, DELETE"
    allowed_headers = response.headers["access-control-allow-headers"]
    assert "Authorization" in allowed_headers
    assert "Content-Type" in allowed_headers
    assert response.headers["access-control-max-age"] == "600"
    assert "access-control-allow-credentials" not in response.headers
    assert "Origin" in response.headers["vary"]


def test_preflight_from_other_origin_is_rejected(client: TestClient) -> None:
    response = client.options("/projects", headers={**PREFLIGHT, "Origin": OTHER})

    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


def test_preflight_for_scene_save_put_is_answered(client: TestClient) -> None:
    response = client.options(
        "/projects/p1/scene",
        headers={**PREFLIGHT, "Access-Control-Request-Method": "PUT"},
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED
    assert "PUT" in response.headers["access-control-allow-methods"].split(", ")


@pytest.mark.parametrize("method", SERVED_METHODS)
def test_preflight_allows_every_method_the_api_serves(client: TestClient, method: str) -> None:
    response = client.options(
        "/projects", headers={**PREFLIGHT, "Access-Control-Request-Method": method}
    )

    assert response.status_code == 200
    assert method in response.headers["access-control-allow-methods"].split(", ")


@pytest.mark.parametrize(
    "extra",
    [{"Access-Control-Request-Method": "PATCH"}, {"Access-Control-Request-Headers": "x-evil"}],
)
def test_preflight_with_disallowed_method_or_header_is_rejected(
    client: TestClient, extra: dict[str, str]
) -> None:
    response = client.options("/projects", headers={**PREFLIGHT, **extra})

    assert response.status_code == 400


def test_options_without_request_method_is_not_a_preflight(client: TestClient) -> None:
    response = client.options("/projects", headers={"Origin": ALLOWED})

    assert "access-control-max-age" not in response.headers
    assert "access-control-allow-methods" not in response.headers


def test_simple_request_from_other_origin_gets_no_allow_origin(client: TestClient) -> None:
    response = client.get("/health", headers={"Origin": OTHER})

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_simple_request_from_allowed_origin_varies_on_origin(client: TestClient) -> None:
    response = client.get("/health", headers={"Origin": ALLOWED})

    assert response.headers["access-control-allow-origin"] == ALLOWED
    assert "Origin" in response.headers["vary"]


def test_unauthorized_response_carries_cors_for_allowed_origin(client: TestClient) -> None:
    response = client.get("/me", headers={"Origin": ALLOWED})

    assert response.status_code == 401
    assert response.headers["access-control-allow-origin"] == ALLOWED


@pytest.mark.usefixtures("probe_routes")
def test_api_error_response_carries_cors(client: TestClient) -> None:
    response = client.get("/_limited", headers={"Origin": ALLOWED})

    assert response.status_code == 429
    assert response.headers["access-control-allow-origin"] == ALLOWED


@pytest.mark.usefixtures("probe_routes")
@pytest.mark.parametrize("configured", [True, False])
def test_unexpected_error_is_a_500_envelope(
    fake_env: None, monkeypatch: pytest.MonkeyPatch, configured: bool
) -> None:
    if configured:
        monkeypatch.setenv("CORS_ORIGINS", ALLOWED)
    else:
        monkeypatch.delenv("CORS_ORIGINS", raising=False)
    get_settings.cache_clear()

    response = TestClient(app).get("/_boom", headers={"Origin": ALLOWED})

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert ("access-control-allow-origin" in response.headers) is configured


def test_without_configured_origins_no_cors_headers(
    fake_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    get_settings.cache_clear()

    response = TestClient(app).get("/health", headers={"Origin": ALLOWED})

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


def test_health_without_origin_does_not_read_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("SUPABASE_URL", "REDIS_URL", "DATABASE_URL"):
        monkeypatch.delenv(name, raising=False)
    get_settings.cache_clear()

    assert TestClient(app).get("/health").status_code == 200


def test_cors_works_through_the_real_lifespan(
    cors_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    class Closable:
        def close(self) -> None:
            pass

    monkeypatch.setattr(api, "create_pool", lambda: Closable())
    monkeypatch.setattr(api, "create_storage", lambda: Closable())
    monkeypatch.setattr(api, "configure_publisher", lambda: None)

    with TestClient(app) as lifespan_client:
        response = lifespan_client.options("/projects", headers=PREFLIGHT)

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ALLOWED


def test_bad_cors_origins_fail_the_lifespan(
    fake_env: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CORS_ORIGINS", "*")
    get_settings.cache_clear()

    with pytest.raises(Exception, match="cors_origins"), TestClient(app):
        pass
