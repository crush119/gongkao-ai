"""设置路由，只返回模型密钥的掩码。"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session

from app.api.schemas import (
    ModelConfigCreate,
    ModelConfigRead,
    ModelConfigUpdate,
    ModelsResult,
    SettingsRead,
    SettingsTestResult,
    SettingsUpdate,
)
from app.db.session import get_session
from app.services import config_service
from app.services.llm_client import Config, llm_client, safe_error_message
from app.services.model_security import InvalidConfig

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _to_read(cfg: config_service.EffectiveConfig) -> SettingsRead:
    return SettingsRead(
        base_url=cfg.base_url,
        model_name=cfg.model_name,
        key_configured=cfg.key_configured,
        key_masked=config_service.mask_key(cfg.api_key) if cfg.key_configured else "",
        source=cfg.source,
    )


@router.get("", response_model=SettingsRead)
def read_settings(session: Session = Depends(get_session)):
    return _to_read(config_service.get_effective_config(session))


@router.put("", response_model=SettingsRead)
def update_settings(payload: SettingsUpdate, session: Session = Depends(get_session)):
    """api_key 为 None 表示不改动，空串表示清空并回退同源 .env。"""
    try:
        return _to_read(config_service.update_config(session, **payload.model_dump()))
    except InvalidConfig as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


async def _probe(cfg: Config) -> SettingsTestResult:
    try:
        await llm_client.chat(
            cfg, "你是一个连通性测试助手。", "只回复两个字：正常",
            temperature=0.0, force_json=False,
        )
        return SettingsTestResult(ok=True, message="连接成功，模型已响应。", model_used=cfg.model_name)
    except Exception as exc:
        return SettingsTestResult(ok=False, message=f"连接失败：{safe_error_message(exc)}")


@router.post("/test", response_model=SettingsTestResult)
async def test_connection(session: Session = Depends(get_session)):
    cfg = config_service.get_effective_config(session)
    session.rollback()
    if not cfg.key_configured:
        return SettingsTestResult(ok=False, message="尚未配置 API Key，请先填写并保存。")
    return await _probe(cfg)


@router.post("/models", response_model=ModelsResult)
async def list_models(session: Session = Depends(get_session)):
    cfg = config_service.get_effective_config(session)
    session.rollback()
    if not cfg.key_configured:
        return ModelsResult(ok=False, message="请先填写并保存 API Key 与地址，再拉取模型。")
    try:
        models = await llm_client.list_models(cfg)
        if not models:
            return ModelsResult(ok=False, message="接口返回空列表。")
        return ModelsResult(ok=True, models=models)
    except Exception as exc:
        return ModelsResult(ok=False, message=f"拉取失败：{safe_error_message(exc)}")


@router.get("/model-configs", response_model=list[ModelConfigRead])
def list_model_configs(session: Session = Depends(get_session)):
    return config_service.list_model_configs(session)


@router.post("/model-configs", response_model=ModelConfigRead)
def create_model_config(payload: ModelConfigCreate, session: Session = Depends(get_session)):
    try:
        return config_service.create_model_config(session, **payload.model_dump())
    except InvalidConfig as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.put("/model-configs/{config_id}", response_model=ModelConfigRead)
def update_model_config(config_id: int, payload: ModelConfigUpdate, session: Session = Depends(get_session)):
    try:
        result = config_service.update_model_config(
            session, config_id, **payload.model_dump(exclude_none=True)
        )
    except InvalidConfig as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if result is None:
        raise HTTPException(status_code=404, detail="模型配置不存在")
    return result


@router.delete("/model-configs/{config_id}")
def delete_model_config(config_id: int, session: Session = Depends(get_session)):
    if not config_service.delete_model_config(session, config_id):
        raise HTTPException(status_code=404, detail="模型配置不存在")
    return {"ok": True}


@router.post("/model-configs/{config_id}/test", response_model=SettingsTestResult)
async def test_model_config(config_id: int, session: Session = Depends(get_session)):
    cfg = config_service.get_model_config_for_test(session, config_id)
    session.rollback()
    if not cfg:
        raise HTTPException(status_code=404, detail="模型配置不存在")
    return await _probe(cfg)
