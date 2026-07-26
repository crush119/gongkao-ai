"""设置路由：前端读写 LLM 配置（NewAPI 地址 / key / 模型）。

api_key 存后端数据库，绝不回传明文——只回传掩码与「是否已配置」。
改动即时生效（LLMClient 每次调用读库），无需重启后端。
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.api.schemas import (
    ModelConfigCreate,
    ModelConfigRead,
    ModelConfigUpdate,
    ModelsResult,
    SettingsRead,
    SettingsTestResult,
    SettingsUpdate,
)
from app.services import config_service
from app.services.llm_client import llm_client

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _mask(api_key: str) -> str:
    """把 key 掩码成 sk-****1234，只暴露末 4 位。"""
    if not api_key:
        return ""
    if len(api_key) <= 8:
        return "****"
    return f"{api_key[:3]}****{api_key[-4:]}"


def _to_read(cfg) -> SettingsRead:
    return SettingsRead(
        base_url=cfg.base_url,
        model_name=cfg.model_name,
        key_configured=cfg.key_configured,
        key_masked=_mask(cfg.api_key) if cfg.key_configured else "",
        source=cfg.source,
    )


@router.get("", response_model=SettingsRead)
def read_settings():
    """读取当前生效配置（key 仅掩码）。"""
    return _to_read(config_service.get_effective_config())


@router.put("", response_model=SettingsRead)
def update_settings(payload: SettingsUpdate):
    """更新配置。api_key 为 None 表示不改动，空串表示清空回退 .env。"""
    cfg = config_service.update_config(
        base_url=payload.base_url,
        api_key=payload.api_key,
        model_name=payload.model_name,
    )
    return _to_read(cfg)


@router.post("/test", response_model=SettingsTestResult)
def test_connection():
    """用当前生效配置发一条极短的探针请求，验证 key/地址/模型是否可用。"""
    cfg = config_service.get_effective_config()
    if not cfg.key_configured:
        return SettingsTestResult(
            ok=False, message="尚未配置 API Key，请先填写并保存。"
        )
    try:
        reply = llm_client.chat(
            "你是一个连通性测试助手。",
            "只回复两个字：正常",
            temperature=0.0,
            force_json=False,
        )
        return SettingsTestResult(
            ok=True,
            message=f"连接成功，模型已响应：{reply.strip()[:20]}",
            model_used=cfg.model_name,
        )
    except Exception as e:  # noqa: BLE001
        return SettingsTestResult(ok=False, message=f"连接失败：{e}")


@router.post("/models", response_model=ModelsResult)
def list_models():
    """拉取 NewAPI 端可用模型列表，供前端下拉选择。"""
    cfg = config_service.get_effective_config()
    if not cfg.key_configured:
        return ModelsResult(
            ok=False, message="请先填写并保存 API Key 与地址，再拉取模型。"
        )
    try:
        models = llm_client.list_models()
        if not models:
            return ModelsResult(ok=False, message="接口返回空列表。")
        return ModelsResult(ok=True, models=models)
    except Exception as e:  # noqa: BLE001
        return ModelsResult(ok=False, message=f"拉取失败：{e}")


# ---------- 多模型配置 CRUD ----------

@router.get("/model-configs", response_model=list[ModelConfigRead])
def list_model_configs():
    """返回所有多模型配置（key 掩码）。"""
    return config_service.list_model_configs()


@router.post("/model-configs", response_model=ModelConfigRead)
def create_model_config(payload: ModelConfigCreate):
    """创建新模型配置。"""
    return config_service.create_model_config(
        name=payload.name,
        base_url=payload.base_url,
        api_key=payload.api_key,
        model_name=payload.model_name,
        is_judge=payload.is_judge,
    )


@router.put("/model-configs/{config_id}", response_model=ModelConfigRead)
def update_model_config(config_id: int, payload: ModelConfigUpdate):
    """更新模型配置。"""
    kwargs = {k: v for k, v in payload.model_dump().items() if v is not None}
    result = config_service.update_model_config(config_id, **kwargs)
    if result is None:
        raise HTTPException(status_code=404, detail="模型配置不存在")
    return result


@router.delete("/model-configs/{config_id}")
def delete_model_config(config_id: int):
    """删除模型配置。"""
    if not config_service.delete_model_config(config_id):
        raise HTTPException(status_code=404, detail="模型配置不存在")
    return {"ok": True}


@router.post("/model-configs/{config_id}/test", response_model=SettingsTestResult)
def test_model_config(config_id: int):
    """测试单个模型配置的连通性。"""
    from app.services.config_service import ModelConfigForLLM
    from sqlmodel import Session
    from app.db.models import ModelConfig
    from app.db.session import engine

    with Session(engine) as session:
        row = session.get(ModelConfig, config_id)
        if not row:
            raise HTTPException(status_code=404, detail="模型配置不存在")
        cfg = ModelConfigForLLM(
            id=row.id,
            name=row.name,
            base_url=row.base_url,
            api_key=row.api_key,
            model_name=row.model_name,
            is_judge=row.is_judge,
        )

    try:
        reply = llm_client.chat_with_config(
            cfg,
            "你是一个连通性测试助手。",
            "只回复两个字：正常",
            temperature=0.0,
            force_json=False,
        )
        return SettingsTestResult(
            ok=True,
            message=f"连接成功，模型已响应：{reply.strip()[:20]}",
            model_used=cfg.model_name,
        )
    except Exception as e:
        return SettingsTestResult(ok=False, message=f"连接失败：{e}")
