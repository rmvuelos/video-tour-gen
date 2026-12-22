from typing import Any

from celery import Celery, signals

from app.analyze.classifier import check_model_config
from app.settings import Settings, get_settings
from app.startup import validate_startup
from app.worker.limits import PROC_ALIVE_TIMEOUT, VISIBILITY_TIMEOUT

celery_app = Celery(
    "worker", include=["app.worker.ingest", "app.worker.analyze", "app.worker.sweep"]
)
celery_app.conf.update(
    task_acks_late=True,  # the message leaves the broker only after the task ends...
    task_reject_on_worker_lost=True,  # ...and a killed worker process gives it back
    worker_prefetch_multiplier=1,  # one long task per process; do not hoard messages
    worker_max_tasks_per_child=100,  # recycles a process (and its SigLIP2 state, reloaded in ~2 s)
    worker_proc_alive_timeout=PROC_ALIVE_TIMEOUT,  # see limits.py: the model loads at start
    task_ignore_result=True,  # nobody reads results: the state lives in the database
    broker_transport_options={"visibility_timeout": VISIBILITY_TIMEOUT},
)


def configure_celery(settings: Settings) -> None:
    celery_app.conf.broker_url = settings.redis_url
    celery_app.conf.result_backend = settings.redis_url
    # Run by `worker -B` (see infra/docker-compose.yml). Idempotent, so two beats are harmless.
    interval = settings.storage_sweep_interval_seconds
    celery_app.conf.beat_schedule = {
        "storage-sweep": {
            "task": "sweep_storage",
            "schedule": interval,
            "options": {"expires": interval - 1},  # a run that waited a whole interval is stale
        }
    }


@signals.celeryd_init.connect
def _configure_on_start(**_: Any) -> None:
    validate_startup()  # validates the environment and limits at worker start
    check_model_config()  # a model that cannot be loaded stops the worker, not every job
    configure_celery(get_settings())


@celery_app.task(name="ping")
def ping() -> str:
    return "pong"
