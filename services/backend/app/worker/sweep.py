"""Periodic sweep of Storage objects that no row points to.

They appear when a file is deleted while Storage is down (the row goes, the object stays) and
when an upload reaches a signed URL of a file already deleted (the token lives 2 h, no revoke).

Safety, in order: only objects older than the grace (which must outlast the upload token, so an
upload in flight is never cut), only those whose original has no `project_files` row, at most
`max_deletes` per run, and any Storage or database failure ends the run: the next one retries.
Paths are {user}/{project}/{file} in `originals` and {user}/{project}/{file}/{object} in `derived`:
both belong to the row whose `original_path` is their first three segments.
"""

import functools
import logging
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from itertools import batched

from app.db import Pool, connection, create_pool
from app.errors import ApiError
from app.settings import get_settings
from app.storage import DERIVED, ORIGINALS, ObjectStorage, create_storage
from app.worker import celery_app

logger = logging.getLogger(__name__)

LIST_PAGE = 100
BATCH = 100  # candidates looked up and deleted together
SOFT_TIME_LIMIT = 600  # a run is bounded by max_deletes and the data; this is only a guard
HARD_TIME_LIMIT = SOFT_TIME_LIMIT + 60
SEGMENTS = {ORIGINALS: 3, DERIVED: 4}  # depth of an object; its folders are the levels above
REFERENCED = "select original_path from project_files where original_path = any(%s)"


@functools.cache
def _dependencies() -> tuple[Pool, ObjectStorage]:
    """Built on the first run, i.e. after the prefork: connections never cross a fork."""
    return create_pool(), create_storage()


def _now() -> datetime:
    return datetime.now(UTC)


Listed = list[tuple[str, bool, datetime | None]]  # name, is_folder, modified


def _list_all(storage: ObjectStorage, bucket: str, prefix: str) -> Listed:
    """Every child of a folder, read to the end BEFORE anything is deleted: deleting between
    pages would shift the offsets and skip objects."""
    # shortcut: the user level is held in memory (names only); page it lazily if users reach 1e6.
    found: Listed = []
    while True:
        page = storage.list(bucket, prefix, LIST_PAGE, len(found))
        found += [(e.name, e.is_folder, e.modified) for e in page]
        if len(page) < LIST_PAGE:
            return found


def _objects(
    storage: ObjectStorage, bucket: str, prefix: str = ""
) -> Iterator[tuple[str, datetime | None]]:
    """Every object under `prefix` as (full path, modified), folders descended depth-first."""
    depth = prefix.count("/") + 1 if prefix else 0
    for name, is_folder, modified in _list_all(storage, bucket, prefix):
        path = f"{prefix}/{name}" if prefix else name
        if not is_folder:
            yield path, modified
        elif depth < SEGMENTS[bucket] - 1:  # deeper than any real object: ignore, never guess
            yield from _objects(storage, bucket, path)


def _row_key(bucket: str, path: str) -> str | None:
    """The `original_path` the object belongs to; None for a path that is not ours."""
    parts = path.split("/")
    if len(parts) != SEGMENTS[bucket] or "" in parts:
        return None
    return "/".join(parts[:3])


def _candidates(storage: ObjectStorage, bucket: str, limit: datetime) -> Iterator[tuple[str, str]]:
    """(path, row key) of what is old enough and shaped like ours."""
    for path, modified in _objects(storage, bucket):
        key = _row_key(bucket, path)
        if key is not None and modified is not None and modified < limit:
            yield path, key


def _delete_unreferenced(
    pool: Pool, storage: ObjectStorage, bucket: str, batch: tuple[tuple[str, str], ...], room: int
) -> int:
    with connection(pool) as conn:
        rows = conn.execute(REFERENCED, ([key for _, key in batch],)).fetchall()
    live = {row["original_path"] for row in rows}
    orphans = [path for path, key in batch if key not in live][:room]
    if orphans:
        storage.delete(bucket, orphans)
    return len(orphans)


def sweep_orphans(
    pool: Pool,
    storage: ObjectStorage,
    *,
    grace_seconds: int,
    max_deletes: int,
    now: datetime | None = None,
) -> int:
    """Deletes up to `max_deletes` orphans older than the grace and returns how many.

    Never raises for a Storage or database outage: it stops, logs and returns what it did."""
    limit = (now or _now()) - timedelta(seconds=grace_seconds)
    deleted = 0
    try:
        for bucket in (ORIGINALS, DERIVED):
            for batch in batched(_candidates(storage, bucket, limit), BATCH):
                deleted += _delete_unreferenced(pool, storage, bucket, batch, max_deletes - deleted)
                if deleted >= max_deletes:
                    return _done(deleted)
    except ApiError as exc:
        logger.warning("storage sweep interrupted (%s) after %d deletions", exc.code, deleted)
        return deleted
    return _done(deleted)


def _done(deleted: int) -> int:
    logger.info("storage sweep deleted %d orphan objects", deleted)
    return deleted


@celery_app.task(name="sweep_storage", soft_time_limit=SOFT_TIME_LIMIT, time_limit=HARD_TIME_LIMIT)
def sweep_storage() -> int:
    settings = get_settings()
    pool, storage = _dependencies()
    return sweep_orphans(
        pool,
        storage,
        grace_seconds=settings.storage_sweep_grace_seconds,
        max_deletes=settings.storage_sweep_max_deletes,
    )
