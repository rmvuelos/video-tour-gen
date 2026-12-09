import os
from functools import lru_cache
from typing import Annotated
from urllib.parse import urlparse

from pydantic import AfterValidator, BeforeValidator, SecretStr
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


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


class Settings(BaseSettings):
    # IGNORE_LOCAL_ENV=1 (CI, verify:ci) keeps tests from reading a developer's .env.local.
    model_config = SettingsConfigDict(
        env_file=None if os.environ.get("IGNORE_LOCAL_ENV") else ".env.local",
        extra="ignore",
        hide_input_in_errors=True,  # a bad value may be a key: errors must not echo it
    )

    supabase_url: str
    supabase_jwks_url: HttpUrl
    supabase_jwt_issuer: HttpUrl  # public Supabase URL + /auth/v1: must match the token's iss
    supabase_secret_key: SecretStr
    redis_url: str
    database_url: SecretStr  # carries the DB password: never log it
    cors_origins: Origins = []  # comma-separated; empty = no CORS


@lru_cache
def get_settings() -> Settings:
    """Validate the environment. Call at process startup, never at import time."""
    return Settings()
