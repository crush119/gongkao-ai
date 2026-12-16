"""同步请求与后台任务共用报告生成和持久化逻辑。"""
from __future__ import annotations

from typing import Callable, Optional

from sqlmodel import Session

from app.api.schemas import ModuleDiagnoseResponse, MultiModelDiagnoseResponse
from app.db.models import ModuleReport
from app.services import agent_service, config_service, diagnosis_service


class NoSamplesError(ValueError):
    pass


async def generate_report(
    session: Session, module: str, custom_prompt: str, *, multi: bool,
    progress: Optional[Callable[[int, int, int], None]] = None,
) -> dict:
    samples = diagnosis_service.module_samples(session, module)
    if not samples:
        raise NoSamplesError(f"模块「{module}」暂无错题")

    cfg = config_service.get_effective_config(session)
    configs = config_service.get_model_configs_for_llm(session) if multi else []
    # 释放读取样本和配置时的数据库连接，避免等待模型期间占用连接池。
    session.commit()
    if multi:
        data = await agent_service.diagnose_module_multi(
            module=module, wrong_questions=samples, custom_prompt=custom_prompt,
            cfg=cfg, configs=configs, progress=progress,
        )
        report = MultiModelDiagnoseResponse.model_validate(data)
    else:
        data = await agent_service.diagnose_module(
            module=module, wrong_questions=samples, custom_prompt=custom_prompt, cfg=cfg,
        )
        report = ModuleDiagnoseResponse.model_validate(data)

    # 由调用方提交，异步任务可同时写入结果与成功状态。
    session.add(ModuleReport(
        module=module, kind="multi" if multi else "module",
        question_count=len(samples), result_json=report.model_dump_json(),
    ))
    return report.model_dump()
