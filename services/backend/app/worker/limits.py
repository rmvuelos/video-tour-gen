"""Time limits of the ingest task, derived from what one job can contain."""

from app.ingest.sandbox import Limits
from app.limits import load_input_limits
from app.storage import TRANSFER_SECONDS

HARD_MARGIN_SECONDS = 60  # between the soft limit (cleanup runs) and the kill
# One file = download + child + two uploads, each bounded by its own timeout.
PER_FILE_SECONDS = 3 * TRANSFER_SECONDS + Limits().wall_seconds
MAX_FILES = 1 + load_input_limits().photos.max_count  # one plan and the photos
SOFT_TIME_LIMIT = int(MAX_FILES * PER_FILE_SECONDS)
HARD_TIME_LIMIT = SOFT_TIME_LIMIT + HARD_MARGIN_SECONDS

MAX_RETRIES = 3  # transient Storage/DB outages, per job
BACKOFF_SECONDS = 5  # retry n waits 5 * 2**n: 5, 10, 20
BACKOFF_TOTAL_SECONDS = sum(BACKOFF_SECONDS * 2**n for n in range(MAX_RETRIES))
# Claims per job (the first run, the retries and the recoveries): stops a file that kills its
# worker (OOM) from looping forever.
MAX_ATTEMPTS = 5
# Redelivery guard: a `running` job claimed longer ago than this cannot still be alive (the hard
# limit killed it), so a redelivered message may take it over. Deliberately long: it is the safe
# bound when nothing else is known. User-facing "stale" detection uses the heartbeat instead.
STALE_RUNNING_SECONDS = HARD_TIME_LIMIT + HARD_MARGIN_SECONDS
# D-25: the worker stamps `jobs.heartbeat_at` this often while a job runs...
HEARTBEAT_INTERVAL_SECONDS = 10
# ...and a `running` job without a beat for this long is stale (the worker died). 6 intervals:
# a write can take up to ~8 s (3 s connect + 5 s statement timeout), so several beats may be
# missed by a DB blip without a false positive, yet a dead worker is offered a retry in ~1 min.
HEARTBEAT_STALE_SECONDS = 60
# The beat proves the worker PROCESS is alive, not that the job progresses: a worker stuck in a
# call keeps beating until the hard limit (HARD_TIME_LIMIT) kills it, and only then goes stale.
# One definition for every "is this running job lost?" query (jobs/latest, retry, submit).
STALE_RUNNING_SQL = (
    "(status = 'running' and coalesce(heartbeat_at, claimed_at, started_at) < "
    f"now() - make_interval(secs => {HEARTBEAT_STALE_SECONDS}))"
)
# Redis redelivers unacked messages after this: it must outlast a whole run and its backoff.
VISIBILITY_TIMEOUT = HARD_TIME_LIMIT + BACKOFF_TOTAL_SECONDS + HARD_MARGIN_SECONDS

# The `analyze` task: per photo, one download of the derivative and one classification. Bounded
# well under the ingest limits, so MAX_ATTEMPTS, STALE_RUNNING_SECONDS and the visibility timeout
# above (all derived from ingest) cover it too.
CLASSIFY_SECONDS = 30
ANALYZE_PER_PHOTO_SECONDS = TRANSFER_SECONDS + CLASSIFY_SECONDS
ANALYZE_SOFT_TIME_LIMIT = int(load_input_limits().photos.max_count * ANALYZE_PER_PHOTO_SECONDS)
ANALYZE_HARD_TIME_LIMIT = ANALYZE_SOFT_TIME_LIMIT + HARD_MARGIN_SECONDS

# Celery kills and respawns a prefork child that has not said UP within 4 s by default, and the
# worker_process_init handler (model warm-up, ~1-3 s, two children at once on 2 CPUs) runs before
# the UP: without margin the worker would loop respawning its children.
PROC_ALIVE_TIMEOUT = 30.0
