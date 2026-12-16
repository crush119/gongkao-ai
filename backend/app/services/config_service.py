"""按请求会话读写模型池，主模型兼容原设置接口及 .env 回退。"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import func, update
from sqlmodel import Session, select

from app.core.config import settings
from app.db.models import ModelConfig
from app.services.model_security import (
    InvalidConfig, decrypt_key, encrypt_key, migrate_key, same_origin, validate_base_url,
)


@dataclass(frozen=True)
class EffectiveConfig:
    base_url: str
    api_key: str = field(repr=False)
    model_name: str
    key_configured: bool
    source: str


@dataclass(frozen=True)
class ModelConfigForLLM:
    id: int
    name: str
    base_url: str
    api_key: str = field(repr=False)
    model_name: str
    is_judge: bool


def encrypt_existing_keys(session: Session) -> None:
    """在启动时对旧数据升级加密并验证已存密钥。"""
    for row in session.exec(select(ModelConfig)):
        key = migrate_key(row.api_key)
        if key != row.api_key:
            row.api_key = key
    session.commit()


def mask_key(api_key: str) -> str:
    if not api_key:
        return ""
    if len(api_key) <= 8:
        return "****"
    return f"{api_key[:3]}****{api_key[-4:]}"


def _primary(session: Session) -> ModelConfig | None:
    return session.exec(select(ModelConfig).where(ModelConfig.is_primary)).one_or_none()


def get_effective_config(session: Session) -> EffectiveConfig:
    row = _primary(session)
    base_url = (row and row.base_url) or settings.NEWAPI_BASE_URL
    model_name = (row and row.model_name) or settings.MODEL_NAME
    api_key = decrypt_key(row.api_key) if row and row.api_key else ""
    # 切换模型站点时不得向其他站点转发环境变量中的凭据。
    if not api_key and same_origin(base_url, settings.NEWAPI_BASE_URL):
        api_key = settings.NEWAPI_API_KEY
    return EffectiveConfig(
        base_url=base_url, api_key=api_key, model_name=model_name,
        key_configured=bool(api_key and not api_key.startswith("sk-your-key")),
        source="db" if row and (row.base_url or row.api_key or row.model_name) else "env",
    )


def _check_key_change(row: ModelConfig, base_url: str, api_key: str | None) -> None:
    if row.api_key and api_key is None and not same_origin(
        row.base_url or settings.NEWAPI_BASE_URL, base_url or settings.NEWAPI_BASE_URL
    ):
        raise InvalidConfig("切换模型站点时请同时填写新 API Key 或清空旧密钥")


def update_config(
    session: Session, *, base_url: str | None = None, api_key: str | None = None,
    model_name: str | None = None,
) -> EffectiveConfig:
    row = _primary(session) or ModelConfig(
        name="主模型", is_primary=True, base_url="", api_key="", model_name=""
    )
    if base_url is not None:
        base_url = validate_base_url(base_url.strip()) if base_url.strip() else ""
        _check_key_change(row, base_url, api_key)
        row.base_url = base_url
    if model_name is not None:
        row.model_name = model_name.strip()
    if api_key is not None:
        row.api_key = encrypt_key(api_key.strip())
    row.updated_at = datetime.utcnow()
    session.add(row)
    session.commit()
    return get_effective_config(session)


def _read(row: ModelConfig) -> dict:
    return {
        "id": row.id, "name": row.name, "base_url": row.base_url,
        "model_name": row.model_name, "is_judge": row.is_judge,
        "enabled": row.enabled, "sort_order": row.sort_order,
        "key_configured": bool(row.api_key), "key_masked": mask_key(decrypt_key(row.api_key)),
    }


def _for_llm(row: ModelConfig) -> ModelConfigForLLM:
    return ModelConfigForLLM(
        id=row.id, name=row.name, base_url=row.base_url, api_key=decrypt_key(row.api_key),
        model_name=row.model_name, is_judge=row.is_judge,
    )


def _models():
    return select(ModelConfig).where(~ModelConfig.is_primary).order_by(
        ModelConfig.sort_order, ModelConfig.id
    )


def list_model_configs(session: Session) -> list[dict]:
    return [_read(row) for row in session.exec(_models())]


def get_model_configs_for_llm(session: Session) -> list[ModelConfigForLLM]:
    return [_for_llm(row) for row in session.exec(_models().where(ModelConfig.enabled))]


def _get_model(session: Session, config_id: int) -> ModelConfig | None:
    row = session.get(ModelConfig, config_id)
    return row if row and not row.is_primary else None


def get_model_config_for_test(session: Session, config_id: int) -> ModelConfigForLLM | None:
    row = _get_model(session, config_id)
    return _for_llm(row) if row else None


def _save_model(session: Session, row: ModelConfig, **changes) -> dict:
    if "base_url" in changes:
        url = validate_base_url(changes["base_url"].strip())
        _check_key_change(row, url, changes.get("api_key"))
        row.base_url = url
    for attribute in ("name", "model_name"):
        if attribute in changes:
            value = changes[attribute].strip()
            if not value:
                raise InvalidConfig("配置名称和模型名不能为空")
            setattr(row, attribute, value)
    if "api_key" in changes:
        row.api_key = encrypt_key(changes["api_key"].strip())
    if changes.get("is_judge"):
        session.execute(
            update(ModelConfig).where(~ModelConfig.is_primary, ModelConfig.is_judge)
            .values(is_judge=False)
        )
    for attribute in ("is_judge", "enabled", "sort_order"):
        if attribute in changes:
            setattr(row, attribute, changes[attribute])
    row.updated_at = datetime.utcnow()
    session.add(row)
    session.commit()
    session.refresh(row)
    return _read(row)


def create_model_config(
    session: Session, name: str, base_url: str, api_key: str, model_name: str,
    is_judge: bool = False,
) -> dict:
    last = session.exec(select(func.max(ModelConfig.sort_order)).where(~ModelConfig.is_primary)).one()
    row = ModelConfig(name="", base_url="", api_key="", model_name="", sort_order=(last or 0) + 1)
    return _save_model(
        session, row, name=name, base_url=base_url, api_key=api_key,
        model_name=model_name, is_judge=is_judge,
    )


def update_model_config(session: Session, config_id: int, **changes) -> dict | None:
    row = _get_model(session, config_id)
    return _save_model(session, row, **changes) if row else None


def delete_model_config(session: Session, config_id: int) -> bool:
    row = _get_model(session, config_id)
    if not row:
        return False
    session.delete(row)
    session.commit()
    return True
