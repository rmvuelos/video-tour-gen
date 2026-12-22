import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import Any

from app.auth import CurrentUser
from app.scene.models import RoomType
from app.storage import StorageEntry

USER = CurrentUser(id=uuid.uuid4(), email="ana@example.test")
PROJECT_ID = uuid.uuid4()


class FakePool:
    """Answers each SQL with the rows registered for the first matching fragment; records calls."""

    def __init__(self) -> None:
        self.answers: list[tuple[str, list[dict[str, Any]]]] = []
        self.calls: list[tuple[str, tuple[Any, ...]]] = []
        self._last: list[dict[str, Any]] = []
        self.sequences: dict[str, list[list[dict[str, Any]]]] = {}
        self.open_connections = 0
        self.errors: dict[str, Exception] = {}  # raised when the SQL contains the fragment
        self.rowcounts: dict[str, int] = {}
        self.rowcount = 1

    def on(self, fragment: str, rows: list[dict[str, Any]]) -> None:
        self.answers.append((fragment, rows))

    def on_sequence(self, fragment: str, *answers: list[dict[str, Any]]) -> None:
        """Successive answers for the same SQL; the last one repeats."""
        self.sequences[fragment] = list(answers)

    def ran(self, fragment: str) -> list[tuple[Any, ...]]:
        return [params for sql, params in self.calls if fragment in sql]

    @contextmanager
    def connection(self, timeout: float | None = None) -> Iterator["FakePool"]:
        self.open_connections += 1
        try:
            yield self
        finally:
            self.open_connections -= 1

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> "FakePool":
        self.calls.append((sql, params))
        for fragment, error in self.errors.items():
            if fragment in sql:
                raise error
        self.rowcount = next((n for f, n in self.rowcounts.items() if f in sql), 1)
        queued = next((q for fragment, q in self.sequences.items() if fragment in sql), None)
        if queued is not None:
            self._last = queued.pop(0) if len(queued) > 1 else queued[0]
            return self
        self._last = next((rows for fragment, rows in self.answers if fragment in sql), [])
        return self

    def fetchone(self) -> dict[str, Any] | None:
        return self._last[0] if self._last else None

    def fetchall(self) -> list[dict[str, Any]]:
        return self._last


class FakeStorage:
    def __init__(self, pool: FakePool | None = None) -> None:
        self.pool = pool
        self.calls_in_transaction: list[str] = []  # network calls made while a connection is open
        self.sign_error: Exception | None = None
        self.delete_error: Exception | None = None
        self.sizes: dict[str, int] = {}
        self.signed: list[str] = []
        self.signed_batches: list[tuple[str, list[str], int]] = []
        self.batch_error: Exception | None = None
        self.unsigned: set[str] = set()  # paths Storage refuses to sign
        self.deleted: list[tuple[str, list[str]]] = []
        self.prefixes: list[tuple[str, str]] = []
        self.objects: dict[tuple[str, str], bytes] = {}
        self.modified: dict[tuple[str, str], datetime] = {}  # what list() reports; absent = unknown
        self.list_error: Exception | None = None
        self.list_calls: list[tuple[str, str, int, int]] = []
        self.download_caps: list[int] = []
        self.upload_errors: list[Exception] = []  # raised one per upload call, then it works
        self.download_errors: list[Exception] = []  # same, for downloads

    def _note(self, call: str) -> None:
        if self.pool and self.pool.open_connections:
            self.calls_in_transaction.append(call)

    def signed_upload_url(self, path: str) -> str:
        self._note("sign")
        if self.sign_error:
            raise self.sign_error
        self.signed.append(path)
        return f"http://public.test/upload/{path}?token=t"

    def signed_urls(self, bucket: str, paths: list[str], ttl: int) -> dict[str, str]:
        self._note("sign_batch")
        if self.batch_error:
            raise self.batch_error
        self.signed_batches.append((bucket, paths, ttl))
        return {
            p: f"http://public.test/sign/{bucket}/{p}?token=t"
            for p in paths
            if p not in self.unsigned
        }

    def size(self, path: str) -> int | None:
        self._note("size")
        return self.sizes.get(path)

    def delete(self, bucket: str, paths: list[str]) -> None:
        self._note("delete")
        if self.delete_error:
            raise self.delete_error
        self.deleted.append((bucket, paths))
        for path in paths:
            self.objects.pop((bucket, path), None)

    def delete_prefix(self, bucket: str, prefix: str) -> None:
        self.prefixes.append((bucket, prefix))

    def list(self, bucket: str, prefix: str, limit: int, offset: int) -> list[StorageEntry]:
        """Like Storage: the direct children of `prefix`, sorted by name, one page."""
        self.list_calls.append((bucket, prefix, limit, offset))
        if self.list_error:
            raise self.list_error
        head = f"{prefix}/" if prefix else ""
        children: dict[str, StorageEntry] = {}
        for stored_bucket, path in self.objects:
            if stored_bucket != bucket or not path.startswith(head):
                continue
            name, _, rest = path[len(head) :].partition("/")
            children[name] = StorageEntry(
                name,
                is_folder=bool(rest),
                modified=None if rest else self.modified.get((bucket, path)),
            )
        return [children[name] for name in sorted(children)][offset : offset + limit]

    def download(self, bucket: str, path: str, max_bytes: int) -> bytes | None:
        self.download_caps.append(max_bytes)
        if self.download_errors:
            raise self.download_errors.pop(0)
        data = self.objects.get((bucket, path))
        return None if data is None else data[: max_bytes + 1]  # like the real, capped stream

    def upload(self, bucket: str, path: str, data: bytes, content_type: str) -> None:
        if self.upload_errors:
            raise self.upload_errors.pop(0)
        self.objects[(bucket, path)] = data


MODEL = "fake-model@1"


class FakeClassifier:
    model_id = MODEL

    def __init__(self) -> None:
        self.answers: dict[bytes, tuple[RoomType, float] | None | Exception] = {}
        self.seen: list[bytes] = []

    def warm_up(self) -> None:
        pass

    def classify(self, image: bytes) -> tuple[RoomType, float] | None:
        self.seen.append(image)
        answer = self.answers.get(image, ("kitchen", 0.8))
        if isinstance(answer, Exception):
            raise answer
        return answer
