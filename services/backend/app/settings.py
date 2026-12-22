import os
from functools import lru_cache
from typing import Annotated, Literal, Self
from urllib.parse import urlparse

from psycopg.conninfo import conninfo_to_dict
from pydantic import AfterValidator, BeforeValidator, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

UPLOAD_TOKEN_SECONDS = 2 * 3600  # Supabase signed upload URLs live 2 h and cannot be revoked


def _http_url(value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("must be an http(s) URL")
    return value  # kept verbatim: the issuer must match the token's iss exactly


HttpUrl = Annotated[str, AfterValidator(_http_url)]


def _split_origins(value: object) -> object:
    if isinstance(value, str):
        return [part.strip() for part in value.split(",") if part.strip()]
    return value


_DEFAULT_PORTS = {"http": 80, "https": 443}


def _origin(value: str) -> str:
    """Only the canonical scheme://host[:port] an Origin header carries: lowercase, no
    wildcard, userinfo, path, query, fragment or default port."""
    parsed = urlparse(value)
    try:
        port = parsed.port
    except ValueError:
        port = -1  # not a number, or out of range
    if (
        parsed.scheme not in _DEFAULT_PORTS
        or not parsed.hostname
        or "*" in parsed.netloc
        or "@" in parsed.netloc
        or parsed.netloc.endswith(":")
        or port == -1
        or port == _DEFAULT_PORTS[parsed.scheme]
        or value != f"{parsed.scheme}://{parsed.netloc.lower()}"
    ):
        raise ValueError(f"CORS origin must be a canonical scheme://host[:port], got {value!r}")
    return value


Origins = Annotated[
    list[Annotated[str, AfterValidator(_origin)]], NoDecode, BeforeValidator(_split_origins)
]


# verify-ca and verify-full also check the server certificate, so they are at least as strict as
# require; disable, allow and prefer can end up on plain text.
_TLS_ENFORCING_SSLMODES = {"require", "verify-ca", "verify-full"}


def _enforces_tls(database_url: str) -> bool:
    try:
        return conninfo_to_dict(database_url).get("sslmode") in _TLS_ENFORCING_SSLMODES
    except Exception:  # noqa: BLE001 - a URL libpq cannot parse is not safe either; never echo it
        return False


class Settings(BaseSettings):
    # IGNORE_LOCAL_ENV=1 (CI, verify:ci) keeps tests from reading a developer's .env.local.
    model_config = SettingsConfigDict(
        env_file=None if os.environ.get("IGNORE_LOCAL_ENV") else ".env.local",
        extra="ignore",
        hide_input_in_errors=True,  # a bad value may be a key: errors must not echo it
    )

    # APP_ENV=production is what the deployed api and worker set; anything but the two values fails.
    app_env: Literal["development", "production"] = "development"
    supabase_url: str
    supabase_jwks_url: HttpUrl
    supabase_jwt_issuer: HttpUrl  # public Supabase URL + /auth/v1: must match the token's iss
    supabase_secret_key: SecretStr
    redis_url: str
    database_url: SecretStr  # carries the DB password: never log it
    cors_origins: Origins = []  # comma-separated; empty = no CORS
    # Rate limits per minute (RATE_LIMIT_*). Per user and scope: heavy writes are the strictest;
    # the web polls jobs/latest every few seconds, far below the read limit. Per IP: a coarse
    # ceiling over everything but /health, high because many users can share one NAT address.
    rate_limit_files_per_minute: int = Field(30, gt=0)
    rate_limit_submits_per_minute: int = Field(10, gt=0)
    rate_limit_scene_writes_per_minute: int = Field(60, gt=0)  # autosave, 1-2 s debounce
    rate_limit_reads_per_minute: int = Field(120, gt=0)
    rate_limit_ip_per_minute: int = Field(600, gt=0)
    # True only with exactly one trusted reverse proxy in front that appends the peer address to
    # X-Forwarded-For; otherwise any client could pick its own IP and dodge the per-IP limit.
    trust_forwarded_for: bool = False
    # Sweep of Storage objects without a row (STORAGE_SWEEP_*). Grace: an object younger than
    # this is never touched, so it must outlast the upload token (24 h = token + a wide margin).
    storage_sweep_interval_seconds: int = Field(6 * 3600, ge=60)
    storage_sweep_grace_seconds: int = 24 * 3600
    storage_sweep_max_deletes: int = Field(500, gt=0)  # per run; the next run takes the rest

    @model_validator(mode="after")
    def _grace_outlasts_the_upload_token(self) -> "Settings":
        if self.storage_sweep_grace_seconds <= UPLOAD_TOKEN_SECONDS:
            raise ValueError("STORAGE_SWEEP_GRACE_SECONDS must exceed the 2 h upload token")
        return self

    @model_validator(mode="after")
    def _production_requires_tls_to_the_database(self) -> Self:
        if self.app_env == "production" and not _enforces_tls(self.database_url.get_secret_value()):
            raise ValueError(
                "DATABASE_URL needs sslmode=require, verify-ca or verify-full in production"
            )
        return self


@lru_cache
def get_settings() -> Settings:
    """Validate the environment. Call at process startup, never at import time."""
    return Settings()
