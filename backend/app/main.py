import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import check_env, get_settings

# Before anything else: stop with instructions if the setup is incomplete (app.db needs DATABASE_URL on import).
check_env()

from . import faces, storage  # noqa: E402
from .routers import admin, auth, billing, guest, photographer  # noqa: E402

log = logging.getLogger("clickque")


def init_app_state() -> None:
    """Check the face models and the bucket. Idempotent. Tables come from Script.sql, run by hand."""
    faces.check_models()  # selfie matching needs them
    settings = get_settings()
    try:
        storage.check_bucket()
    except Exception as e:  # a storage hiccup shouldn't keep the API down; uploads will show the error
        log.warning("Could not reach the photos bucket %s: %s", settings.r2_bucket, e)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_app_state()
    yield


app = FastAPI(title="ClickQue API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origin_list,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

for r in (auth.router, admin.router, photographer.router, billing.router, guest.router):
    app.include_router(r)


@app.get("/api/health")
def health():
    return {"ok": True}
