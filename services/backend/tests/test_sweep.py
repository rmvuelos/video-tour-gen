"""The orphan sweep: it deletes objects without a row once they are older than the grace, and
nothing else. Every case below is a way it could delete something it must not."""

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from app.errors import ApiError
from app.storage import DERIVED, ORIGINALS
from app.worker import sweep
from app.worker.sweep import sweep_orphans
from tests.fakes import FakePool, FakeStorage

NOW = datetime(2026, 12, 20, 12, tzinfo=UTC)
GRACE = 24 * 3600
OLD = NOW - timedelta(seconds=GRACE + 60)
RECENT = NOW - timedelta(seconds=GRACE - 60)
USER, PROJECT = "u1", "p1"
LIVE = f"{USER}/{PROJECT}/live"
DEAD = f"{USER}/{PROJECT}/dead"


class RowsPool(FakePool):
    """Answers the reference query from a set of original paths, like the table would."""

    def __init__(self, live: set[str]) -> None:
        super().__init__()
        self.live = live

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> "RowsPool":
        super().execute(sql, params)
        if "from project_files" in sql:
            self._last = [{"original_path": p} for p in params[0] if p in self.live]
        return self


def put(storage: FakeStorage, bucket: str, path: str, modified: datetime | None = OLD) -> None:
    storage.objects[(bucket, path)] = b"x"
    if modified is not None:
        storage.modified[(bucket, path)] = modified


def run(pool: RowsPool, storage: FakeStorage, max_deletes: int = 100) -> int:
    return sweep_orphans(pool, storage, grace_seconds=GRACE, max_deletes=max_deletes, now=NOW)  # type: ignore[arg-type]


def left(storage: FakeStorage) -> set[tuple[str, str]]:
    return set(storage.objects)


def test_an_old_object_without_a_row_is_deleted() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD)

    assert run(RowsPool(set()), storage) == 1

    assert left(storage) == set()
    assert storage.deleted == [(ORIGINALS, [DEAD])]


def test_an_object_with_a_row_is_never_deleted_however_old() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, LIVE)

    assert run(RowsPool({LIVE}), storage) == 0

    assert left(storage) == {(ORIGINALS, LIVE)}
    assert storage.deleted == []


def test_a_recent_orphan_is_kept_because_its_upload_may_still_be_in_flight() -> None:
    storage, pool = FakeStorage(), RowsPool(set())
    put(storage, ORIGINALS, DEAD, RECENT)

    assert run(pool, storage) == 0

    assert left(storage) == {(ORIGINALS, DEAD)}
    assert not pool.ran("from project_files")  # a young object is not even looked up


def test_an_object_exactly_at_the_grace_is_kept() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD, NOW - timedelta(seconds=GRACE))

    assert run(RowsPool(set()), storage) == 0


@pytest.mark.parametrize("modified", [None])
def test_an_object_of_unknown_age_is_kept(modified: datetime | None) -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD, modified)

    assert run(RowsPool(set()), storage) == 0

    assert left(storage) == {(ORIGINALS, DEAD)}


def test_derivatives_of_a_live_original_are_kept_even_when_the_row_does_not_list_them() -> None:
    storage = FakeStorage()
    put(storage, DERIVED, f"{LIVE}/main.png")  # ingest uploaded it, the row is not updated yet
    put(storage, DERIVED, f"{LIVE}/thumb.jpg")

    assert run(RowsPool({LIVE}), storage) == 0

    assert len(left(storage)) == 2


def test_derivatives_of_a_deleted_original_are_deleted_with_it() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD)
    put(storage, DERIVED, f"{DEAD}/main.png")
    put(storage, DERIVED, f"{DEAD}/thumb.jpg")
    put(storage, DERIVED, f"{LIVE}/thumb.jpg")

    assert run(RowsPool({LIVE}), storage) == 3

    assert left(storage) == {(DERIVED, f"{LIVE}/thumb.jpg")}


def test_a_path_that_is_not_user_project_file_is_left_alone() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, "stray.bin")
    put(storage, ORIGINALS, f"{USER}/{PROJECT}/a/b")  # too deep for an original
    put(storage, DERIVED, f"{USER}/{PROJECT}/main.png")  # too shallow for a derivative

    assert run(RowsPool(set()), storage) == 0

    assert len(left(storage)) == 3


def test_every_page_of_a_long_folder_is_examined(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sweep, "LIST_PAGE", 2)
    storage = FakeStorage()
    paths = [f"{USER}/{PROJECT}/f{n}" for n in range(7)]
    for path in paths:
        put(storage, ORIGINALS, path)

    assert run(RowsPool({paths[3], paths[6]}), storage) == 5

    assert left(storage) == {(ORIGINALS, paths[3]), (ORIGINALS, paths[6])}
    assert [call[3] for call in storage.list_calls if call[1] == f"{USER}/{PROJECT}"] == [0, 2, 4, 6]


def test_it_walks_every_user_and_project(monkeypatch: pytest.MonkeyPatch) -> None:
    storage = FakeStorage()
    for path in ("u1/p1/a", "u1/p2/a", "u2/p3/a"):
        put(storage, ORIGINALS, path)

    assert run(RowsPool({"u1/p2/a"}), storage) == 2

    assert left(storage) == {(ORIGINALS, "u1/p2/a")}


def test_a_run_deletes_at_most_the_cap_and_the_next_run_goes_on() -> None:
    storage, pool = FakeStorage(), RowsPool(set())
    for n in range(5):
        put(storage, ORIGINALS, f"{USER}/{PROJECT}/f{n}")

    assert [run(pool, storage, max_deletes=2) for _ in range(4)] == [2, 2, 1, 0]
    assert left(storage) == set()


def test_the_cap_is_shared_by_both_buckets() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD)
    put(storage, DERIVED, f"{DEAD}/main.png")
    put(storage, DERIVED, f"{DEAD}/thumb.jpg")

    assert run(RowsPool(set()), storage, max_deletes=2) == 2

    assert len(left(storage)) == 1


def test_a_second_run_over_a_clean_bucket_does_nothing() -> None:
    storage, pool = FakeStorage(), RowsPool({LIVE})
    put(storage, ORIGINALS, DEAD)
    put(storage, ORIGINALS, LIVE)

    assert (run(pool, storage), run(pool, storage)) == (1, 0)
    assert left(storage) == {(ORIGINALS, LIVE)}


def test_storage_down_while_listing_deletes_nothing_and_does_not_raise() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD)
    storage.list_error = ApiError(502, "storage_unavailable", "down")

    assert run(RowsPool(set()), storage) == 0

    assert left(storage) == {(ORIGINALS, DEAD)}


def test_storage_down_while_deleting_stops_the_run_without_raising() -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD)
    storage.delete_error = ApiError(502, "storage_unavailable", "down")

    assert run(RowsPool(set()), storage) == 0

    assert left(storage) == {(ORIGINALS, DEAD)}
    storage.delete_error = None
    assert run(RowsPool(set()), storage) == 1  # the next run retries


def test_without_the_database_nothing_is_deleted() -> None:
    storage, pool = FakeStorage(), RowsPool(set())
    put(storage, ORIGINALS, DEAD)
    pool.errors["from project_files"] = ApiError(503, "db_unavailable", "down")
    pool.connection = lambda timeout=None: (_ for _ in ()).throw(  # type: ignore[method-assign,assignment]
        ApiError(503, "db_unavailable", "down")
    )

    assert run(pool, storage) == 0

    assert left(storage) == {(ORIGINALS, DEAD)}


def test_the_task_builds_its_dependencies_and_uses_the_settings(
    monkeypatch: pytest.MonkeyPatch, fake_env: None
) -> None:
    storage = FakeStorage()
    put(storage, ORIGINALS, DEAD)
    monkeypatch.setattr(sweep, "_dependencies", lambda: (RowsPool(set()), storage))
    monkeypatch.setattr(sweep, "_now", lambda: NOW)
    monkeypatch.setenv("STORAGE_SWEEP_GRACE_SECONDS", str(GRACE))
    monkeypatch.setenv("STORAGE_SWEEP_MAX_DELETES", "7")
    from app.settings import get_settings

    get_settings.cache_clear()

    assert sweep.sweep_storage.run() == 1
    get_settings.cache_clear()
