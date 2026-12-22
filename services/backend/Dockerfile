# WITH_MODEL=1 adds the SigLIP2 vision tower and text embeddings at /opt/model (worker only, see
# infra/docker-compose.yml); 0 (default, CI and dev) downloads nothing and adds nothing.
ARG WITH_MODEL=0

# Build only: download pinned by revision, `sha256sum -c` against MANIFEST.json, export artifacts.
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14 AS model-export
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates jq \
    && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.13.6@sha256:af22a52f5eafef3d78e551599d405c02df61919d18028f0cea8eda93bc9986d0 /uv /usr/local/bin/uv
COPY model/requirements-export.txt /work/
RUN uv pip install --system --no-cache --require-hashes -r /work/requirements-export.txt
COPY model/MANIFEST.json model/export.py app/analyze/prompts.py /work/
WORKDIR /work
RUN set -eu; \
    base="https://huggingface.co/$(jq -r .repo MANIFEST.json)/resolve/$(jq -r .revision MANIFEST.json)"; \
    for f in $(jq -r '.files[].path' MANIFEST.json); do \
        mkdir -p "dl/$(dirname "$f")"; curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 -o "dl/$f" "$base/$f"; \
    done; \
    jq -r '.files[] | "\(.sha256)  \(.path)"' MANIFEST.json > dl/SHA256SUMS; \
    (cd dl && sha256sum -c SHA256SUMS); \
    python export.py dl /out

FROM scratch AS model-1
COPY --from=model-export /out /
FROM scratch AS model-0
FROM model-${WITH_MODEL} AS model

# Production venv: the locked runtime dependencies only (no dev group, so no pytest, ruff or mypy).
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14 AS prod-venv
COPY --from=ghcr.io/astral-sh/uv:0.13.6@sha256:af22a52f5eafef3d78e551599d405c02df61919d18028f0cea8eda93bc9986d0 /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv UV_LINK_MODE=copy
WORKDIR /app
COPY pyproject.toml uv.lock ./
ARG WITH_MODEL
RUN uv sync --frozen --no-dev --no-install-project $([ "$WITH_MODEL" = 1 ] && echo --group model)

# Production image (`--target prod`): no uv, no tests, no dev tools; code, venv, limits and model are
# root-owned and read-only for the non-root app user. Same WITH_MODEL switch as the dev image.
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14 AS prod
ARG WITH_MODEL=0
ENV PATH="/opt/venv/bin:$PATH" PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    INPUT_LIMITS_PATH=/shared/input-limits.json HF_HUB_OFFLINE=1 MODEL_DIR=/opt/model \
    WITH_MODEL=$WITH_MODEL APP_ENV=production INGEST_LAUNCHER=/usr/local/libexec/ingest-launch
RUN useradd --create-home app
# ingest-launch: a copy of util-linux setpriv with only CAP_SETUID/CAP_SETGID as file capabilities,
# so the non-root app user can start the ingest child as the unprivileged `ingest` uid (see
# app/ingest/sandbox.py). ingest-kill: a copy of bash with CAP_KILL, because the app user cannot
# signal another uid's process. Both work under Docker's default capability set; the build tool is purged.
RUN useradd --system --no-create-home --shell /usr/sbin/nologin --uid 10001 ingest \
    && apt-get update && apt-get install -y --no-install-recommends libcap2-bin \
    && install -D -o root -g app -m 0750 /usr/bin/setpriv /usr/local/libexec/ingest-launch \
    && setcap cap_setuid,cap_setgid+ep /usr/local/libexec/ingest-launch \
    && install -o root -g app -m 0750 /bin/bash /usr/local/libexec/ingest-kill \
    && setcap cap_kill+ep /usr/local/libexec/ingest-kill \
    && apt-get purge -y --auto-remove libcap2-bin && rm -rf /var/lib/apt/lists/*
COPY --from=prod-venv /opt/venv /opt/venv
COPY --from=shared . /shared/
COPY --from=model --chmod=0555 / /opt/model
WORKDIR /app
COPY app ./app
USER app
CMD ["uvicorn", "app.api:app", "--host", "0.0.0.0", "--port", "8000"]

# Dev and CI image: the LAST stage, so a build without --target (compose, CI) gets it. Includes the dev group.
FROM python:3.12-slim@sha256:d348349087e79cfc52b4a3eda389c62ff9cee8f71f01cafb9e0f4e3e7eb70c14 AS dev
COPY --from=ghcr.io/astral-sh/uv:0.13.6@sha256:af22a52f5eafef3d78e551599d405c02df61919d18028f0cea8eda93bc9986d0 /uv /usr/local/bin/uv
ENV UV_PROJECT_ENVIRONMENT=/opt/venv UV_LINK_MODE=copy PATH="/opt/venv/bin:$PATH" PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 INPUT_LIMITS_PATH=/shared/input-limits.json \
    RUFF_CACHE_DIR=/tmp/.ruff_cache MYPY_CACHE_DIR=/tmp/.mypy_cache COVERAGE_FILE=/tmp/.coverage \
    HF_HUB_OFFLINE=1 MODEL_DIR=/opt/model PYTEST_ADDOPTS="-o cache_dir=/tmp/.pytest_cache" \
    INGEST_LAUNCHER=/usr/local/libexec/ingest-launch
RUN useradd --create-home app && mkdir /opt/venv /app /shared && chown app /opt/venv /app /shared
# same ingest-launch as in prod, so the isolation tests run in dev
RUN useradd --system --no-create-home --shell /usr/sbin/nologin --uid 10001 ingest \
    && apt-get update && apt-get install -y --no-install-recommends libcap2-bin \
    && install -D -o root -g app -m 0750 /usr/bin/setpriv /usr/local/libexec/ingest-launch \
    && setcap cap_setuid,cap_setgid+ep /usr/local/libexec/ingest-launch \
    && install -o root -g app -m 0750 /bin/bash /usr/local/libexec/ingest-kill \
    && setcap cap_kill+ep /usr/local/libexec/ingest-kill \
    && apt-get purge -y --auto-remove libcap2-bin && rm -rf /var/lib/apt/lists/*
USER app
WORKDIR /app
COPY --chown=app pyproject.toml uv.lock ./
ARG WITH_MODEL
ENV WITH_MODEL=$WITH_MODEL
RUN uv sync --frozen --no-install-project $([ "$WITH_MODEL" = 1 ] && echo --group model)
COPY --chown=app . .
COPY --from=shared --chown=app . /shared/
# root-owned and read-only: the app user cannot rewrite the weights or the manifest
COPY --from=model --chmod=0555 / /opt/model
CMD ["uvicorn", "app.api:app", "--host", "0.0.0.0", "--port", "8000"]
