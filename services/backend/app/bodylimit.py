import re

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.errors import ApiError, api_error_response

DEFAULT_MAX_BODY_BYTES = 64 * 1024
MAX_DECLARED_DIGITS = 12
# Routes that cap their own body, with their own error code: the scene (512 KB, `scene_too_large`,
# see app/scenes.py `_read_body`, which also counts chunked bytes). Their limit stays in one place.
SELF_CAPPED = [re.compile(r"/projects/[^/]+/scene")]
TOO_LARGE = ApiError(413, "body_too_large", "The body is too large.")


class BodyLimitMiddleware:
    """413 for a body over the cap, by Content-Length and, for chunked bodies, by the bytes that
    arrive. Photos and floor plans never pass here: they go to signed Storage URLs. Add it inside
    the CORS middleware so the 413 carries CORS headers; preflight (OPTIONS) is never limited."""

    def __init__(self, app: ASGIApp, max_bytes: int = DEFAULT_MAX_BODY_BYTES) -> None:
        self.app = app
        self.max_bytes = max_bytes

    def _applies(self, scope: Scope) -> bool:
        return (
            scope["type"] == "http"
            and scope["method"] != "OPTIONS"
            and not (
                scope["method"] == "PUT" and any(p.fullmatch(scope["path"]) for p in SELF_CAPPED)
            )
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if not self._applies(scope):
            await self.app(scope, receive, send)
            return
        declared = dict(scope["headers"]).get(b"content-length", b"")
        too_big = declared.isdigit() and len(declared) <= MAX_DECLARED_DIGITS
        if too_big and int(declared) > self.max_bytes:
            await api_error_response(TOO_LARGE)(scope, receive, send)
            return
        received = 0
        rejected = False
        started = False

        async def limited_receive() -> Message:
            nonlocal received, rejected
            if rejected:
                return {"type": "http.disconnect"}
            message = await receive()
            received += len(message.get("body", b"")) if message["type"] == "http.request" else 0
            if received > self.max_bytes:
                rejected = True
                if not started:
                    await api_error_response(TOO_LARGE)(scope, receive, send)
                return {"type": "http.disconnect"}
            return message

        async def guarded_send(message: Message) -> None:
            nonlocal started
            if rejected:
                return  # the app's own answer to the cut-off body must not follow our 413
            started = started or message["type"] == "http.response.start"
            await send(message)

        await self.app(scope, limited_receive, guarded_send)
