import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from . import storage
from .config import get_settings
from .db import Base, SessionLocal, engine
from .models import Role, User
from .routers import admin, auth, guest, photographer, public
from .security import hash_password

log = logging.getLogger("clickque")


def init_app_state() -> None:
    """Create tables, the storage bucket and the first admin. Idempotent."""
    settings = get_settings()
    Base.metadata.create_all(engine)
    try:
        storage.ensure_bucket()
    except Exception as e:
        log.warning("Could not check storage bucket %s: %s", settings.s3_bucket, e)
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
    stop = threading.Event()
    if get_settings().run_worker_in_api:
        from .worker import run_forever

        threading.Thread(target=run_forever, args=(stop,), daemon=True, name="face-worker").start()
    yield
    stop.set()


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
