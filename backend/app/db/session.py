from sqlmodel import SQLModel, Session, create_engine
from sqlalchemy import text, inspect

from app.core.config import settings

# check_same_thread=False needed for SQLite with FastAPI's threadpool
connect_args = (
    {"check_same_thread": False}
    if settings.DATABASE_URL.startswith("sqlite")
    else {}
)

engine = create_engine(settings.DATABASE_URL, echo=False, connect_args=connect_args)


def _migrate_add_columns() -> None:
    """Add new columns to existing tables (safe, idempotent)."""
    with engine.connect() as conn:
        inspector = inspect(engine)
        # diagnosis 表新增 correct_reasoning 列
        if "diagnosis" in inspector.get_table_names():
            cols = [c["name"] for c in inspector.get_columns("diagnosis")]
            if "correct_reasoning" not in cols:
                conn.execute(
                    text("ALTER TABLE diagnosis ADD COLUMN correct_reasoning TEXT")
                )
                conn.commit()


def init_db() -> None:
    """Create all tables. Import models so they register on SQLModel.metadata."""
    from app.db import models  # noqa: F401

    SQLModel.metadata.create_all(engine)
    _migrate_add_columns()


def get_session():
    """FastAPI dependency yielding a DB session."""
    with Session(engine) as session:
        yield session
