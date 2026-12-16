"""Adopt the unversioned SQLite schema, including pre-sync databases."""
import sqlalchemy as sa
from alembic import op

revision = "0001_baseline"
down_revision = None
branch_labels = None
depends_on = None


def _ensure_table(name, *columns):
    inspector = sa.inspect(op.get_bind())
    if not inspector.has_table(name):
        op.create_table(name, *columns)
        return
    if name not in {"question", "diagnosis"}:
        return
    # Older versions had no sync_key or correct_reasoning. Some early tables
    # contained only id/content. Add missing fields without rewriting old IDs.
    existing = {col["name"] for col in inspector.get_columns(name)}
    for col in columns:
        if col.name in existing:
            continue
        if col.name == "question_id":
            # SQLite cannot ALTER in a new non-null FK. Only a completely
            # empty, skeletal diagnosis table can be safely recreated.
            if op.get_bind().scalar(sa.text("SELECT count(*) FROM diagnosis")):
                raise RuntimeError("Cannot associate legacy diagnosis rows without question_id")
            op.drop_table(name)
            op.create_table(name, *columns)
            return
        if col.nullable:
            op.add_column(name, col)
        else:
            # SQLite only supports constant defaults on ALTER TABLE.
            defaults = {"is_correct": sa.false(), "source": "manual", "created_at": "1970-01-01"}
            op.add_column(name, sa.Column(
                col.name, col.type, nullable=False, server_default=defaults[col.name],
            ))


def _ensure_index(table, column, *, unique=False):
    name = f"ix_{table}_{column}"
    for index in sa.inspect(op.get_bind()).get_indexes(table):
        if index["name"] == name:
            if not unique or index["unique"]:
                return
            op.drop_index(name, table_name=table)
    op.create_index(name, table, [column], unique=unique)


def upgrade():
    _ensure_table(
        "question",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("content", sa.String, nullable=False),
        sa.Column("options", sa.String),
        sa.Column("correct_answer", sa.String),
        sa.Column("user_answer", sa.String),
        sa.Column("explanation", sa.String),
        sa.Column("time_spent", sa.Integer),
        sa.Column("module", sa.String),
        sa.Column("knowledge_tag", sa.String),
        sa.Column("error_type", sa.String),
        sa.Column("source", sa.String, nullable=False),
        sa.Column("sync_key", sa.String),
        sa.Column("is_correct", sa.Boolean, nullable=False),
        sa.Column("created_at", sa.DateTime, nullable=False),
    )
    _ensure_index("question", "sync_key", unique=True)
    _ensure_table(
        "diagnosis",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("question_id", sa.Integer, sa.ForeignKey("question.id"), nullable=False),
        sa.Column("module", sa.String),
        sa.Column("knowledge_point", sa.String),
        sa.Column("error_reason", sa.String),
        sa.Column("correct_reasoning", sa.String),
        sa.Column("core_concept", sa.String),
        sa.Column("shortcut_skills", sa.String),
        sa.Column("action_advice", sa.String),
        sa.Column("raw_response", sa.String),
        sa.Column("model_used", sa.String),
        sa.Column("created_at", sa.DateTime, nullable=False),
    )
    _ensure_index("diagnosis", "question_id")
    _ensure_table(
        "practice_report",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("practice_day", sa.Date),
    )
    _ensure_index("practice_report", "practice_day")
    _ensure_table(
        "attempt",
        sa.Column("report_id", sa.String, sa.ForeignKey("practice_report.id"), primary_key=True),
        sa.Column("question_id", sa.String, primary_key=True),
        sa.Column("module", sa.String),
        sa.Column("is_correct", sa.Boolean, nullable=False),
        sa.Column("time_spent", sa.Integer),
    )
    _ensure_table(
        "report_keypoint",
        sa.Column("report_id", sa.String, sa.ForeignKey("practice_report.id"), primary_key=True),
        sa.Column("name", sa.String, primary_key=True),
        sa.Column("question_count", sa.Integer, nullable=False),
        sa.Column("correct_count", sa.Integer, nullable=False),
        sa.Column("time_sum", sa.Float, nullable=False),
    )
    _ensure_table(
        "keypoint_stat",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String, nullable=False),
        sa.Column("module", sa.String),
        sa.Column("question_count", sa.Integer, nullable=False),
        sa.Column("correct_count", sa.Integer, nullable=False),
        sa.Column("time_sum", sa.Float, nullable=False),
        sa.Column("updated_at", sa.DateTime, nullable=False),
    )
    _ensure_index("keypoint_stat", "name")
    _ensure_table(
        "app_config",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("newapi_base_url", sa.String),
        sa.Column("newapi_api_key", sa.String),
        sa.Column("model_name", sa.String),
        sa.Column("updated_at", sa.DateTime, nullable=False),
    )
    _ensure_table(
        "model_config",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String, nullable=False),
        sa.Column("base_url", sa.String, nullable=False),
        sa.Column("api_key", sa.String, nullable=False),
        sa.Column("model_name", sa.String, nullable=False),
        sa.Column("is_judge", sa.Boolean, nullable=False),
        sa.Column("enabled", sa.Boolean, nullable=False),
        sa.Column("sort_order", sa.Integer, nullable=False),
        sa.Column("created_at", sa.DateTime, nullable=False),
        sa.Column("updated_at", sa.DateTime, nullable=False),
    )


def downgrade():
    # Some tables can predate Alembic, including all existing user data.
    raise RuntimeError("Cannot drop the legacy schema. Restore a database backup.")
