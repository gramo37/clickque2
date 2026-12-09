import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from .config import check_env, get_settings

# Before anything else: stop with instructions if the setup is incomplete (app.db needs DATABASE_URL on import).
check_env()

from . import faces, storage  # noqa: E402
from .db import Base, SessionLocal, engine  # noqa: E402
from .models import Role, User  # noqa: E402
from .routers import admin, auth, guest, photographer, public  # noqa: E402
from .security import hash_password  # noqa: E402

log = logging.getLogger("clickque")


def init_app_state() -> None:
    """Create tables and the first admin. Idempotent."""
    faces.check_models()  # selfie matching needs them
    settings = get_settings()
    Base.metadata.create_all(engine)
    try:
        storage.check_bucket()
    except Exception as e:  # a storage hiccup shouldn't keep the API down; uploads will show the error
        log.warning("Could not reach the photos bucket %s: %s", settings.s3_bucket, e)
    with SessionLocal() as db:
        email = settings.admin_email.lower()
        if not db.scalar(select(User.id).where(User.email == email)):
            db.add(
                User(
                    email=email,
                    password_hash=hash_password(settings.admin_password),
                    role=Role.admin,
                    must_change_password=False,
                )
            )
            db.commit()
            log.info("Created admin account %s", email)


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

for r in (auth.router, admin.router, photographer.router, guest.router, public.router):
    app.include_router(r)


@app.get("/api/health")
def health():
    return {"ok": True}
