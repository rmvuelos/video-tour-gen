from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI

from app.auth import CurrentUserDep
from app.bodylimit import BodyLimitMiddleware
from app.cors import ConfiguredCORS
from app.db import create_pool
from app.errors import install_error_handlers
from app.files import router as files_router
from app.jobs import router as jobs_router
from app.projects import router as projects_router
from app.ratelimit import ip_guard
from app.scenes import router as scenes_router
from app.startup import validate_startup
from app.storage import create_storage
from app.submit import configure_publisher
from app.submit import router as submit_router


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    validate_startup()  # fail fast when the process starts with a bad setup
    configure_publisher()
    app.state.pool = create_pool()
    app.state.storage = create_storage()
    try:
        yield
    finally:
        app.state.pool.close()
        app.state.storage.close()


app = FastAPI(title="video-tour-gen api", lifespan=lifespan)
install_error_handlers(app)
app.add_middleware(BodyLimitMiddleware)
app.add_middleware(ConfiguredCORS)  # outermost: every answer, 413 and 429 too, carries CORS
for router in (projects_router, files_router, jobs_router, scenes_router, submit_router):
    app.include_router(router, dependencies=[Depends(ip_guard)])  # not /health: no limit there


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/me", dependencies=[Depends(ip_guard)])
def me(user: CurrentUserDep) -> dict[str, str | None]:
    return {"id": str(user.id), "email": user.email}
