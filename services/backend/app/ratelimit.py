import logging
import math
import time
from collections.abc import Callable
from functools import lru_cache
from typing import Annotated

from fastapi import Depends, Request
from limits import RateLimitItem, RateLimitItemPerSecond
from limits.errors import StorageError
from limits.storage import MemoryStorage, Storage, storage_from_string
from limits.strategies import MovingWindowRateLimiter
from redis.exceptions import RedisError

from app.auth import CurrentUserDep
from app.errors import ApiError
from app.settings import get_settings

logger = logging.getLogger(__name__)

WINDOW_SECONDS = 60
NAMESPACE = "rl"  # keys are rl/<scope>/<who>: apart from Celery's in the same Redis
REDIS_TIMEOUT_SECONDS = 0.25  # a slow Redis must not make every request slow
REDIS_RETRY_SECONDS = 10  # after a failure, skip Redis for this long
MAX_IP_CHARS = 64


class RateLimiter:
    """Sliding window per (scope, who), counted in `storage` (Redis in production, so every
    worker and replica shares one count).

    When Redis fails the limiter fails open into a per-process counter: the API stays up and a
    flood is still capped per process (N workers allow N times the limit until Redis is back).
    Failing closed would turn a Redis outage into an API outage; a rate limit is protection, not
    a business rule. Redis is retried every REDIS_RETRY_SECONDS."""

    def __init__(self, limit: int, window_seconds: int, storage: Storage | None = None) -> None:
        self._item: RateLimitItem = RateLimitItemPerSecond(limit, window_seconds, NAMESPACE)
        self._shared = MovingWindowRateLimiter(storage or MemoryStorage())
        self._local = MovingWindowRateLimiter(MemoryStorage())
        self._redis_failed_at: float | None = None

    def _strategy(self) -> MovingWindowRateLimiter:
        failed_at = self._redis_failed_at
        if failed_at is not None and time.monotonic() - failed_at < REDIS_RETRY_SECONDS:
            return self._local
        return self._shared

    def _retry_after(self, strategy: MovingWindowRateLimiter, scope: str, who: str) -> int | None:
        """None when the hit is allowed, else the seconds until the oldest hit expires."""
        if strategy.hit(self._item, scope, who):
            return None
        reset = strategy.get_window_stats(self._item, scope, who).reset_time
        return max(1, math.ceil(reset - time.time()))

    def hit(self, who: str, scope: str) -> None:
        strategy = self._strategy()
        try:
            retry_after = self._retry_after(strategy, scope, who)
        except (RedisError, StorageError, OSError) as exc:
            if strategy is self._local:
                raise
            logger.warning("rate limit storage unavailable (%s): counting per process", exc)
            self._redis_failed_at = time.monotonic()
            retry_after = self._retry_after(self._local, scope, who)
        else:
            if strategy is self._shared:
                self._redis_failed_at = None
        if retry_after is not None:
            raise ApiError(
                429,
                "rate_limited",
                "Too many requests. Wait a moment and try again.",
                {"Retry-After": str(retry_after)},
            )


def redis_storage(url: str) -> Storage:
    storage = storage_from_string(
        url, socket_connect_timeout=REDIS_TIMEOUT_SECONDS, socket_timeout=REDIS_TIMEOUT_SECONDS
    )
    if not isinstance(storage, Storage):  # the sync one: the dependencies here are sync
        raise TypeError(f"not a synchronous rate limit storage: {type(storage).__name__}")
    return storage


@lru_cache
def shared_storage() -> Storage:
    return redis_storage(get_settings().redis_url)


def _limiter(limit: int) -> RateLimiter:
    return RateLimiter(limit, WINDOW_SECONDS, shared_storage())


@lru_cache
def files_limiter() -> RateLimiter:
    return _limiter(get_settings().rate_limit_files_per_minute)


@lru_cache
def submit_limiter() -> RateLimiter:
    return _limiter(get_settings().rate_limit_submits_per_minute)


@lru_cache
def scene_write_limiter() -> RateLimiter:
    return _limiter(get_settings().rate_limit_scene_writes_per_minute)


@lru_cache
def read_limiter() -> RateLimiter:
    return _limiter(get_settings().rate_limit_reads_per_minute)


@lru_cache
def ip_limiter() -> RateLimiter:
    return _limiter(get_settings().rate_limit_ip_per_minute)


def client_ip(request: Request) -> str:
    """The peer address; with a trusted proxy, the one it appended to X-Forwarded-For (the last
    entry: earlier ones are whatever the client sent)."""
    if get_settings().trust_forwarded_for:
        forwarded = request.headers.get("x-forwarded-for", "").rsplit(",", 1)[-1].strip()
        if forwarded:
            return forwarded[:MAX_IP_CHARS]
    return request.client.host if request.client else "unknown"


def ip_guard(request: Request, limiter: Annotated[RateLimiter, Depends(ip_limiter)]) -> None:
    """Router-level dependency: runs before authentication, so it also caps unauthenticated
    traffic. Preflight (OPTIONS) is answered by the CORS middleware and never gets here."""
    limiter.hit(client_ip(request), "ip")


def _guard(provider: Callable[[], RateLimiter], scope: str) -> Callable[..., None]:
    def check(user: CurrentUserDep, limiter: Annotated[RateLimiter, Depends(provider)]) -> None:
        limiter.hit(str(user.id), scope)  # the verified JWT's sub, never an unverified claim

    return check


FilesLimit = Annotated[None, Depends(_guard(files_limiter, "files"))]
SubmitLimit = Annotated[None, Depends(_guard(submit_limiter, "submit"))]
ReadLimit = Annotated[None, Depends(_guard(read_limiter, "read"))]
SceneWriteLimit = Annotated[None, Depends(_guard(scene_write_limiter, "scene"))]
