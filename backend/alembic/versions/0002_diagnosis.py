"""Unify model settings, enforce one diagnosis and persist reports and jobs."""
import sqlalchemy as sa
from alembic import op

revision = "0002_diagnosis"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None


def _merge_config():
    db = op.get_bind()
    if db.scalar(sa.text("SELECT count(*) FROM app_config WHERE id <> 1")):
        raise RuntimeError("Unexpected app_config rows. Expected only id=1.")
    op.add_column("model_config", sa.Column(
        "is_primary", sa.Boolean, nullable=False, server_default=sa.false(),
    ))
    if db.dialect.name in {"sqlite", "postgresql"}:
        op.create_index(
            "uq_model_config_primary", "model_config", ["is_primary"], unique=True,
            sqlite_where=sa.text("is_primary = 1"), postgresql_where=sa.text("is_primary"),
        )
    # Keep credentials inside the database and preserve all multi-model IDs.
    op.execute("""
        INSERT INTO model_config
            (name, base_url, api_key, model_name, is_primary, is_judge,
             enabled, sort_order, created_at, updated_at)
        SELECT '主模型', coalesce(newapi_base_url, ''), coalesce(newapi_api_key, ''),
               coalesce(model_name, ''), true, false, true, 0, updated_at, updated_at
        FROM app_config WHERE id = 1
    """)
    op.drop_table("app_config")


def upgrade():
    _merge_config()
    # Historical re-diagnoses could produce multiple rows per question.
    op.execute("""
        DELETE FROM diagnosis WHERE id IN (
            SELECT id FROM (
                SELECT id, row_number() OVER (
                    PARTITION BY question_id ORDER BY created_at DESC, id DESC
                ) AS position FROM diagnosis
            ) AS ranked WHERE position > 1
        )
    """)
    op.drop_index("ix_diagnosis_question_id", table_name="diagnosis")
    op.create_index("ix_diagnosis_question_id", "diagnosis", ["question_id"], unique=True)

    op.create_table(
        "module_report",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("module", sa.String, nullable=False),
        sa.Column("kind", sa.String, nullable=False),
        sa.Column("question_count", sa.Integer, nullable=False),
        sa.Column("result_json", sa.String, nullable=False),
        sa.Column("created_at", sa.DateTime, nullable=False),
    )
    op.create_index("ix_module_report_module", "module_report", ["module"])
    op.create_index("ix_module_report_created_at", "module_report", ["created_at"])
    op.create_table(
        "diagnosis_job",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("kind", sa.String, nullable=False),
        sa.Column("module", sa.String, nullable=False),
        sa.Column("status", sa.String, nullable=False),
        sa.Column("total", sa.Integer, nullable=False),
        sa.Column("done", sa.Integer, nullable=False),
        sa.Column("failed", sa.Integer, nullable=False),
        sa.Column("result_json", sa.String),
        sa.Column("error", sa.String),
        sa.Column("created_at", sa.DateTime, nullable=False),
        sa.Column("updated_at", sa.DateTime, nullable=False),
    )
    op.create_index("ix_diagnosis_job_status", "diagnosis_job", ["status"])


def downgrade():
    raise RuntimeError("Deduplication is irreversible. Restore a pre-upgrade backup.")
