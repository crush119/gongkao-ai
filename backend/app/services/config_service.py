"""运行期配置读写。

配置优先级：数据库 AppConfig（前端可改） > .env 默认值。
LLMClient 每次调用前都会读一次有效配置，确保前端改动即时生效。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Optional

from sqlmodel import Session, select

from app.core.config import settings
from app.db.models import AppConfig, ModelConfig
from app.db.session import engine


@dataclass
class EffectiveConfig:
    """当前生效的 LLM 配置（已合并库与 .env）。"""

    base_url: str
    api_key: str
    model_name: str
    # key 是否已配置（供前端判断展示，不回传明文）
    key_configured: bool
    # 配置来源，方便前端提示：db / env
    source: str


@dataclass
class ModelConfigForLLM:
    """内部用的模型配置（含真实 api_key）。"""

    id: int
    name: str
    base_url: str
    api_key: str
    model_name: str
    is_judge: bool


def _load_row(session: Session) -> Optional[AppConfig]:
    return session.exec(select(AppConfig).where(AppConfig.id == 1)).first()


def get_effective_config() -> EffectiveConfig:
    """合并数据库与 .env，返回当前实际生效的配置。"""
    base_url = settings.NEWAPI_BASE_URL
    api_key = settings.NEWAPI_API_KEY
    model_name = settings.MODEL_NAME
    source = "env"

    with Session(engine) as session:
        row = _load_row(session)
        if row:
            if row.newapi_base_url:
                base_url = row.newapi_base_url
                source = "db"
            if row.newapi_api_key:
                api_key = row.newapi_api_key
                source = "db"
            if row.model_name:
                model_name = row.model_name
                source = "db"

    return EffectiveConfig(
        base_url=base_url,
        api_key=api_key,
        model_name=model_name,
        key_configured=bool(api_key and not api_key.startswith("sk-your-key")),
        source=source,
    )


def update_config(
    *,
    base_url: Optional[str] = None,
    api_key: Optional[str] = None,
    model_name: Optional[str] = None,
) -> EffectiveConfig:
    """更新数据库配置。传 None 的字段保持不变；传空串视为清空（回退 .env）。"""
    with Session(engine) as session:
        row = _load_row(session)
        if not row:
            row = AppConfig(id=1)

        if base_url is not None:
            row.newapi_base_url = base_url or None
        if model_name is not None:
            row.model_name = model_name or None
        if api_key is not None:
            row.newapi_api_key = api_key or None

        row.updated_at = datetime.utcnow()
        session.add(row)
        session.commit()

    return get_effective_config()


# ---------- 多模型配置 CRUD ----------

def _mask_key(api_key: str) -> str:
    if not api_key:
        return ""
    if len(api_key) <= 8:
        return "****"
    return f"{api_key[:3]}****{api_key[-4:]}"


def list_model_configs() -> list[dict]:
    """返回所有模型配置（key 掩码），按 sort_order 排序。"""
    with Session(engine) as session:
        rows = session.exec(
            select(ModelConfig).order_by(ModelConfig.sort_order)
        ).all()
        return [
            {
                "id": r.id,
                "name": r.name,
                "base_url": r.base_url,
                "model_name": r.model_name,
                "is_judge": r.is_judge,
                "enabled": r.enabled,
                "sort_order": r.sort_order,
                "key_configured": bool(r.api_key),
                "key_masked": _mask_key(r.api_key),
            }
            for r in rows
        ]


def get_model_configs_for_llm() -> list[ModelConfigForLLM]:
    """返回所有已启用的模型配置（含真实 key），内部调用用。"""
    with Session(engine) as session:
        rows = session.exec(
            select(ModelConfig)
            .where(ModelConfig.enabled == True)  # noqa: E712
            .order_by(ModelConfig.sort_order)
        ).all()
        return [
            ModelConfigForLLM(
                id=r.id,
                name=r.name,
                base_url=r.base_url,
                api_key=r.api_key,
                model_name=r.model_name,
                is_judge=r.is_judge,
            )
            for r in rows
        ]


def get_judge_config() -> ModelConfigForLLM | None:
    """返回裁判模型配置。优先 is_judge=True 的，否则取第一个启用的。"""
    configs = get_model_configs_for_llm()
    if not configs:
        return None
    for c in configs:
        if c.is_judge:
            return c
    return configs[0]


def create_model_config(
    name: str,
    base_url: str,
    api_key: str,
    model_name: str,
    is_judge: bool = False,
) -> dict:
    """创建新模型配置。"""
    with Session(engine) as session:
        if is_judge:
            # 清除其他 judge 标记
            for row in session.exec(
                select(ModelConfig).where(ModelConfig.is_judge == True)  # noqa: E712
            ).all():
                row.is_judge = False
                session.add(row)

        # 自动设置 sort_order
        max_order = 0
        all_rows = session.exec(select(ModelConfig)).all()
        if all_rows:
            max_order = max(r.sort_order for r in all_rows)

        new = ModelConfig(
            name=name,
            base_url=base_url,
            api_key=api_key,
            model_name=model_name,
            is_judge=is_judge,
            sort_order=max_order + 1,
        )
        session.add(new)
        session.commit()
        session.refresh(new)
        return {
            "id": new.id,
            "name": new.name,
            "base_url": new.base_url,
            "model_name": new.model_name,
            "is_judge": new.is_judge,
            "enabled": new.enabled,
            "sort_order": new.sort_order,
            "key_configured": bool(new.api_key),
            "key_masked": _mask_key(new.api_key),
        }


def update_model_config(config_id: int, **kwargs) -> dict | None:
    """更新模型配置。api_key 传 None 表示不改动。"""
    with Session(engine) as session:
        row = session.get(ModelConfig, config_id)
        if not row:
            return None

        if kwargs.get("is_judge"):
            for other in session.exec(
                select(ModelConfig).where(
                    ModelConfig.is_judge == True,  # noqa: E712
                    ModelConfig.id != config_id,
                )
            ).all():
                other.is_judge = False
                session.add(other)

        for field_name in ("name", "base_url", "model_name", "is_judge", "enabled", "sort_order"):
            if field_name in kwargs and kwargs[field_name] is not None:
                setattr(row, field_name, kwargs[field_name])
        if "api_key" in kwargs and kwargs["api_key"] is not None:
            row.api_key = kwargs["api_key"]

        row.updated_at = datetime.utcnow()
        session.add(row)
        session.commit()
        session.refresh(row)
        return {
            "id": row.id,
            "name": row.name,
            "base_url": row.base_url,
            "model_name": row.model_name,
            "is_judge": row.is_judge,
            "enabled": row.enabled,
            "sort_order": row.sort_order,
            "key_configured": bool(row.api_key),
            "key_masked": _mask_key(row.api_key),
        }


def delete_model_config(config_id: int) -> bool:
    """删除模型配置。"""
    with Session(engine) as session:
        row = session.get(ModelConfig, config_id)
        if not row:
            return False
        session.delete(row)
        session.commit()
        return True
