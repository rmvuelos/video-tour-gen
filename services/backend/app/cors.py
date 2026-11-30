from starlette.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.errors import unexpected_error_response
from app.settings import get_settings

# Only what the API serves and what the web sends (Bearer token, JSON bodies); no cookies.
METHODS = ["GET", "POST", "DELETE"]
HEADERS = ["Authorization", "Content-Type"]
MAX_AGE_SECONDS = 600


class _CatchUnexpected:
    """Answers an unhandled exception here, inside CORS: Starlette's own 500 handler sits
    outside every middleware, so its response would carry no CORS headers."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        started = False

        async def tracking_send(message: Message) -> None:
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, tracking_send)
        except Exception as exc:
            if started:
                raise
            await unexpected_error_response(exc)(scope, receive, send)


class ConfiguredCORS:
    """CORSMiddleware whose origins come from settings, read on first request: settings must
    not be validated at import time."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self._by_origins: dict[tuple[str, ...], ASGIApp] = {}

    def _for(self, origins: tuple[str, ...]) -> ASGIApp:
        if origins not in self._by_origins:
            self._by_origins[origins] = CORSMiddleware(
                _CatchUnexpected(self.app),
                allow_origins=list(origins),
                allow_credentials=False,
                allow_methods=METHODS,
                allow_headers=HEADERS,
                max_age=MAX_AGE_SECONDS,
            )
        return self._by_origins[origins]

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        origins = tuple(get_settings().cors_origins) if scope["type"] == "http" else ()
        target = self._for(origins) if origins else self.app
        await target(scope, receive, send)
