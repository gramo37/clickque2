from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import get_settings

settings = get_settings()

# Hosts like Supabase hand out plain postgres:// or postgresql:// URLs, which SQLAlchemy maps to
# psycopg2. Only psycopg 3 is installed, so name that driver explicitly.
_url = settings.database_url
for _prefix in ("postgres://", "postgresql://"):
    if _url.startswith(_prefix):
        _url = "postgresql+psycopg://" + _url[len(_prefix):]
        break

# Poolers in transaction mode (Supabase port 6543, PgBouncer) can't keep server-side
# prepared statements between queries, so don't let psycopg create them.
engine = create_engine(_url, connect_args={"prepare_threshold": None}, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
