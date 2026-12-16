"""Check SQLite upgrade paths without opening the user's database."""
import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import inspect
from sqlalchemy.exc import IntegrityError
from sqlmodel import SQLModel, Session, select

from app.db import session
from app.db.models import Diagnosis, ModelConfig


@pytest.fixture
def database(monkeypatch, tmp_path):
    engine = session.make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    monkeypatch.setattr(session, "engine", engine)
    try:
        yield engine
    finally:
        engine.dispose()


def test_fresh_database_matches_models_and_configures_each_connection(database):
    session.init_db()
    with database.connect() as first, database.connect() as second:
        for conn in (first, second):
            assert conn.exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
            assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
            assert conn.exec_driver_sql("PRAGMA busy_timeout").scalar() == 5000
        assert compare_metadata(MigrationContext.configure(first), SQLModel.metadata) == []
        with pytest.raises(IntegrityError):
            first.exec_driver_sql(
                "INSERT INTO diagnosis (question_id, created_at) VALUES (99, CURRENT_TIMESTAMP)"
            )


def test_unversioned_upgrade_keeps_latest_diagnosis_and_model_ids(database):
    config = Config(str(session.ALEMBIC_INI))
    with database.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0001_baseline")
        conn.exec_driver_sql("DROP TABLE alembic_version")
        conn.exec_driver_sql("""
            INSERT INTO question (id, content, source, is_correct, created_at)
            VALUES (42, 'Q', 'manual', 0, CURRENT_TIMESTAMP)
        """)
        conn.exec_driver_sql("""
            INSERT INTO diagnosis (id, question_id, created_at) VALUES
                (8, 42, '2024-02-01'), (9, 42, '2024-02-01'), (10, 42, '2024-01-01')
        """)
        conn.exec_driver_sql("""
            INSERT INTO model_config VALUES
                (1, 'other', 'url', 'test', 'model', 1, 1, 10, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        """)
        conn.exec_driver_sql("""
            INSERT INTO app_config VALUES (1, NULL, 'example', 'primary', CURRENT_TIMESTAMP)
        """)

    session.init_db()
    session.init_db()
    assert not inspect(database).has_table("app_config")
    with Session(database) as db:
        other, primary = db.exec(select(ModelConfig).order_by(ModelConfig.id)).all()
        assert other.id == 1 and other.is_judge and not other.is_primary
        assert primary.is_primary and primary.base_url == ""
        assert primary.model_name == "primary" and primary.api_key == "example"
        assert db.exec(select(Diagnosis)).one().id == 9
        db.add(Diagnosis(question_id=42))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()
        db.add(ModelConfig(name="second", is_primary=True, base_url="", model_name="", api_key=""))
        with pytest.raises(IntegrityError):
            db.commit()


def test_migration_failure_rolls_back_schema_and_data(database):
    with database.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE app_config (id INTEGER PRIMARY KEY)")
        conn.exec_driver_sql("INSERT INTO app_config VALUES (2)")
    with pytest.raises(RuntimeError, match="Unexpected app_config"):
        session.init_db()
    with database.connect() as conn:
        assert inspect(conn).get_table_names() == ["app_config"]
        assert conn.exec_driver_sql("SELECT id FROM app_config").scalar_one() == 2
