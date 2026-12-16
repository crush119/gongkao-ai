from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import event
from sqlalchemy.engine import Engine, make_url
from sqlmodel import Session, create_engine
from sqlmodel.pool import StaticPool

from app.core.config import settings

ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


def _configure_sqlite(connection, _record) -> None:
    cursor = connection.cursor()
    try:
        cursor.execute("PRAGMA busy_timeout = 5000")
        cursor.execute("PRAGMA foreign_keys = ON")
        cursor.execute("PRAGMA journal_mode = WAL")
    finally:
        cursor.close()


def make_engine(url: str) -> Engine:
    db = make_url(url)
    if db.get_backend_name() != "sqlite":
        return create_engine(url)

    # An in-memory database must share one connection across FastAPI threads.
    options = {"poolclass": StaticPool} if db.database in (None, "", ":memory:") else {}
    result = create_engine(url, connect_args={"check_same_thread": False}, **options)
    event.listen(result, "connect", _configure_sqlite)
    return result


engine = make_engine(settings.DATABASE_URL)


def init_db() -> None:
    """Upgrade both new and unversioned databases using the app's actual connection."""
    config = Config(str(ALEMBIC_INI))
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")


def get_session():
    with Session(engine) as session:
        yield session
