import os
import uuid
from collections.abc import Callable, Iterator
from urllib.parse import urlparse

import pytest
import redis
from fastapi.testclient import TestClient
from limits.storage import MemoryStorage

import app.ratelimit as ratelimit
from app.api import app
from app.auth import CurrentUser, current_user
from app.db import get_pool
from app.errors import ApiError
from app.ratelimit import RateLimiter
from app.ratelimit import (
    redis_storage as real_redis_storage,
)  # the autouse patch hides the module's
from app.settings import get_settings
from app.storage import get_storage
from tests.fakes import PROJECT_ID, USER, FakePool, FakeStorage

BODY = {"files": [{"kind": "photo", "filename": "a.jpg", "size": 10, "mime": "image/jpeg"}]}
FILES = f"/projects/{PROJECT_ID}/files"
LATEST = f"/projects/{PROJECT_ID}/jobs/latest"
ORIGIN = "http://localhost:5173"
REAL_REDIS = os.environ.get("TEST_REDIS_URL", "redis://redis:6379/15")
CLOSED_PORT_REDIS = "redis://127.0.0.1:1/0"  # nothing listens: connection refused at once


@pytest.fixture
def pool() -> FakePool:
    fake = FakePool()
    fake.on("for update", [{"id": PROJECT_ID, "status": "draft"}])
    fake.on("created_at desc, id desc limit 1", [])
    return fake


@pytest.fixture
def setting(monkeypatch: pytest.MonkeyPatch, fake_env: None) -> Callable[[str, str], None]:
    monkeypatch.setenv("CORS_ORIGINS", ORIGIN)

    def change(name: str, value: str) -> None:
        monkeypatch.setenv(name, value)
        get_settings.cache_clear()
        for provider in ratelimit.ip_limiter, ratelimit.files_limiter, ratelimit.read_limiter:
            provider.cache_clear()

    return change


@pytest.fixture
def me(pool: FakePool, setting: Callable[[str, str], None]) -> Iterator[list[CurrentUser]]:
    """The signed-in user of the next request: tests swap it to play several users."""
    who = [USER]
    app.dependency_overrides[current_user] = lambda: who[0]
    app.dependency_overrides[get_pool] = lambda: pool
    app.dependency_overrides[get_storage] = lambda: FakeStorage()
    yield who
    app.dependency_overrides.clear()


def client(host: str = "1.1.1.1") -> TestClient:
    return TestClient(app, raise_server_exceptions=False, client=(host, 50000))


def error_code(response: object) -> str:
    return response.json()["error"]["code"]  # type: ignore[attr-defined,no-any-return]


def test_the_request_after_the_user_limit_is_429_with_retry_after(
    me: list[CurrentUser], setting: Callable[[str, str], None]
) -> None:
    setting("RATE_LIMIT_FILES_PER_MINUTE", "3")
    c = client()

    statuses = [c.post(FILES, json=BODY).status_code for _ in range(3)]
    blocked = c.post(FILES, json=BODY)

    assert statuses == [201] * 3
    assert blocked.status_code == 429
    assert blocked.json() == {
        "error": {
            "code": "rate_limited",
            "message": "Too many requests. Wait a moment and try again.",
        }
    }
    assert 1 <= int(blocked.headers["retry-after"]) <= 60


def test_each_user_has_their_own_budget_even_from_one_ip(
    me: list[CurrentUser], setting: Callable[[str, str], None]
) -> None:
    setting("RATE_LIMIT_FILES_PER_MINUTE", "1")
    c = client()
    other = CurrentUser(id=uuid.uuid4(), email=None)

    first = c.post(FILES, json=BODY).status_code
    blocked = c.post(FILES, json=BODY).status_code
    me[0] = other
    second_user = c.post(FILES, json=BODY).status_code

    assert (first, blocked, second_user) == (201, 429, 201)


def test_files_and_reads_do_not_share_a_budget(
    me: list[CurrentUser], setting: Callable[[str, str], None]
) -> None:
    setting("RATE_LIMIT_FILES_PER_MINUTE", "1")
    c = client()

    c.post(FILES, json=BODY)

    assert c.get(FILES).status_code != 429  # 404 here: the fake pool has no such project


def test_polling_jobs_latest_every_two_seconds_never_trips_the_defaults(
    me: list[CurrentUser],
) -> None:
    c = client()

    statuses = {c.get(LATEST).status_code for _ in range(30)}  # one minute of polling

    assert 429 not in statuses


def test_the_ip_limit_caps_unauthenticated_traffic_and_is_per_address(
    pool: FakePool, setting: Callable[[str, str], None]
) -> None:
    setting("RATE_LIMIT_IP_PER_MINUTE", "3")

    from_a = [client("1.1.1.1").get("/me").status_code for _ in range(4)]
    from_b = client("2.2.2.2").get("/me").status_code

    assert from_a == [401, 401, 401, 429]  # counted before authentication
    assert from_b == 401


def test_x_forwarded_for_is_ignored_by_default(setting: Callable[[str, str], None]) -> None:
    setting("RATE_LIMIT_IP_PER_MINUTE", "2")
    c = client()

    statuses = [
        c.get("/me", headers={"X-Forwarded-For": f"9.9.9.{i}"}).status_code for i in range(3)
    ]

    assert statuses == [401, 401, 429]


def test_with_a_trusted_proxy_the_address_it_appended_is_the_client(
    setting: Callable[[str, str], None],
) -> None:
    setting("RATE_LIMIT_IP_PER_MINUTE", "1")
    setting("TRUST_FORWARDED_FOR", "true")
    c = client("10.0.0.1")  # the proxy

    def get(forwarded: str) -> int:
        return c.get("/me", headers={"X-Forwarded-For": forwarded}).status_code

    # what the client wrote first does not matter: only the proxy's entry (the last) counts
    assert (get("6.6.6.6, 3.3.3.3"), get("7.7.7.7, 3.3.3.3"), get("1.2.3.4, 4.4.4.4")) == (
        401,
        429,
        401,
    )


def test_health_has_no_limit(setting: Callable[[str, str], None]) -> None:
    setting("RATE_LIMIT_IP_PER_MINUTE", "1")
    c = client()

    assert {c.get("/health").status_code for _ in range(5)} == {200}


def test_preflight_has_no_limit_and_is_not_counted(setting: Callable[[str, str], None]) -> None:
    setting("RATE_LIMIT_IP_PER_MINUTE", "1")
    c = client()
    preflight = {"Origin": ORIGIN, "Access-Control-Request-Method": "POST"}

    statuses = [c.options("/projects", headers=preflight).status_code for _ in range(5)]
    first_real = c.get("/me").status_code

    assert statuses == [200] * 5
    assert first_real == 401  # the five preflights spent nothing


def test_the_429_carries_the_cors_headers(
    me: list[CurrentUser], setting: Callable[[str, str], None]
) -> None:
    setting("RATE_LIMIT_FILES_PER_MINUTE", "1")
    c = client()
    c.post(FILES, json=BODY)

    blocked = c.post(FILES, json=BODY, headers={"Origin": ORIGIN})

    assert blocked.status_code == 429
    assert blocked.headers["access-control-allow-origin"] == ORIGIN


def test_project_routes_are_limited_per_user_too(
    me: list[CurrentUser], pool: FakePool, setting: Callable[[str, str], None]
) -> None:
    setting("RATE_LIMIT_SUBMITS_PER_MINUTE", "1")
    pool.on("insert into projects", [])
    c = client()

    codes = [c.post("/projects", json={"name": "Casa"}).status_code for _ in range(2)]

    assert codes[1] == 429


# --- the storage: Redis shared between processes, and no Redis at all


def test_without_redis_the_api_keeps_answering_and_counts_per_process(
    me: list[CurrentUser], setting: Callable[[str, str], None]
) -> None:
    setting("RATE_LIMIT_FILES_PER_MINUTE", "2")
    dead = real_redis_storage(CLOSED_PORT_REDIS)
    app.dependency_overrides[ratelimit.files_limiter] = lambda: limiter
    limiter = RateLimiter(2, 60, dead)

    codes = [client().post(FILES, json=BODY).status_code for _ in range(3)]

    assert codes == [201, 201, 429]  # no 500: the limit still holds, in this process


def test_after_a_redis_failure_it_is_skipped_for_a_while_not_retried_per_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dead = real_redis_storage(CLOSED_PORT_REDIS)
    limiter = RateLimiter(10, 60, dead)
    limiter.hit("ana", "files")
    calls: list[str] = []
    monkeypatch.setattr(limiter._shared, "hit", lambda *a: calls.append("redis") or True)  # type: ignore[func-returns-value]

    limiter.hit("ana", "files")

    assert calls == []


@pytest.fixture
def real_redis() -> Iterator[str]:
    try:
        redis.Redis.from_url(REAL_REDIS, socket_connect_timeout=1).ping()
    except redis.RedisError:
        if os.environ.get("CI"):
            pytest.fail(f"needs Redis at {urlparse(REAL_REDIS).hostname}", pytrace=False)
        pytest.skip("needs a Redis (docker compose run backend starts one)")
    yield REAL_REDIS


def test_two_processes_share_one_count_through_redis(real_redis: str) -> None:
    scope = f"test-{uuid.uuid4().hex}"  # a fresh key: nothing to clean up, it expires
    process_a = RateLimiter(3, 60, real_redis_storage(real_redis))
    process_b = RateLimiter(3, 60, real_redis_storage(real_redis))

    process_a.hit("ana", scope)
    process_b.hit("ana", scope)
    process_a.hit("ana", scope)
    with pytest.raises(ApiError) as caught:
        process_b.hit("ana", scope)

    assert caught.value.status_code == 429
    assert 1 <= int(caught.value.headers["Retry-After"]) <= 60  # type: ignore[index]


def test_the_shared_storage_is_the_configured_redis_url(
    monkeypatch: pytest.MonkeyPatch, fake_env: None
) -> None:
    urls: list[str] = []

    def fake_storage(url: str) -> MemoryStorage:
        urls.append(url)
        return MemoryStorage()

    monkeypatch.setattr(ratelimit, "redis_storage", fake_storage)

    ratelimit.shared_storage()

    assert urls == [get_settings().redis_url]
