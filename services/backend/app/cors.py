from starlette.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp

from app.settings import get_settings

# Only what the API serves and what the web sends (Bearer token, JSON bodies); no cookies.
METHODS = ["GET", "POST", "PUT", "DELETE"]
HEADERS = ["Authorization", "Content-Type"]
MAX_AGE_SECONDS = 600


class ConfiguredCORS(CORSMiddleware):
    """CORSMiddleware whose origins come from settings, read when a request carries an
    Origin: settings must not be validated at import time. Starlette's preflight and simple
    responses both go through is_allowed_origin, and allow_origins=[] never means "*"."""

    def __init__(self, app: ASGIApp) -> None:
        super().__init__(
            app,
            allow_origins=[],
            allow_credentials=False,
            allow_methods=METHODS,
            allow_headers=HEADERS,
            max_age=MAX_AGE_SECONDS,
        )

    def is_allowed_origin(self, origin: str) -> bool:
        return origin in get_settings().cors_origins
