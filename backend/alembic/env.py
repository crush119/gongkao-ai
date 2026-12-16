"""Use the same database and SQLite settings for app startup and CLI migrations."""
from alembic import context
from sqlmodel import SQLModel

from app.db import models, session  # noqa: F401


def run_migrations(connection):
    sqlite = connection.dialect.name == "sqlite"
    if sqlite:
        # pysqlite otherwise defers BEGIN until DML, leaving schema changes
        # outside the transaction. Serialize concurrent worker startup as well.
        connection.exec_driver_sql("BEGIN IMMEDIATE")
    context.configure(
        connection=connection, target_metadata=SQLModel.metadata,
        render_as_batch=sqlite,
    )
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    raise RuntimeError("Legacy schema detection requires an online migration.")

provided = context.config.attributes.get("connection")
if provided is not None:
    run_migrations(provided)
else:
    with session.engine.begin() as connection:
        run_migrations(connection)
