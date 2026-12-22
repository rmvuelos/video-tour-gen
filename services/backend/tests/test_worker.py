from pathlib import Path

import pytest

from app.worker import celery_app, ping
from app.worker.limits import BACKOFF_TOTAL_SECONDS, HARD_TIME_LIMIT


def test_ping_returns_pong_in_eager_mode() -> None:
    celery_app.conf.task_always_eager = True

    assert ping.delay().get() == "pong"


def test_a_lost_worker_gives_the_message_back_to_the_broker() -> None:
    conf = celery_app.conf

    assert conf.task_acks_late and conf.task_reject_on_worker_lost and conf.task_ignore_result
    assert conf.worker_prefetch_multiplier == 1
    # the broker must not redeliver a message that is still being worked on
    assert (
        conf.broker_transport_options["visibility_timeout"]
        > HARD_TIME_LIMIT + BACKOFF_TOTAL_SECONDS
    )


def test_analyze_limits_fit_inside_the_ingest_ones() -> None:
    from app.worker.limits import (
        ANALYZE_HARD_TIME_LIMIT,
        ANALYZE_SOFT_TIME_LIMIT,
        STALE_RUNNING_SECONDS,
        VISIBILITY_TIMEOUT,
    )

    assert 0 < ANALYZE_SOFT_TIME_LIMIT < ANALYZE_HARD_TIME_LIMIT <= HARD_TIME_LIMIT
    assert ANALYZE_HARD_TIME_LIMIT < STALE_RUNNING_SECONDS < VISIBILITY_TIMEOUT
    assert {"ingest", "analyze"} <= set(celery_app.tasks)


def test_a_worker_asked_for_a_model_it_does_not_have_refuses_to_start(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    import app.worker as worker

    monkeypatch.setattr("app.analyze.siglip2.MODEL_DIR", tmp_path)
    monkeypatch.setattr(worker, "validate_startup", lambda: None)
    monkeypatch.setattr(worker, "configure_celery", lambda settings: None)
    monkeypatch.setattr(worker, "get_settings", lambda: None)
    monkeypatch.setenv("WITH_MODEL", "1")

    with pytest.raises(RuntimeError, match="WITH_MODEL"):
        worker._configure_on_start()


def test_a_slow_warm_up_does_not_make_celery_respawn_the_children() -> None:
    from app.worker.limits import PROC_ALIVE_TIMEOUT

    assert celery_app.conf.worker_proc_alive_timeout == PROC_ALIVE_TIMEOUT >= 30  # default is 4


def test_a_worker_process_is_recycled_after_a_hundred_tasks() -> None:
    assert celery_app.conf.worker_max_tasks_per_child == 100


@pytest.mark.usefixtures("fake_env")
def test_the_sweep_is_scheduled_at_the_configured_interval(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.settings import Settings
    from app.worker import configure_celery

    monkeypatch.setenv("STORAGE_SWEEP_INTERVAL_SECONDS", "900")
    configure_celery(Settings(_env_file=None))

    entry = celery_app.conf.beat_schedule["storage-sweep"]
    assert (entry["task"], entry["schedule"]) == ("sweep_storage", 900)
    assert entry["options"]["expires"] < 900  # a backlog never stacks runs
