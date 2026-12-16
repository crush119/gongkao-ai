"""单题诊断的输入、结果保存和模块错题查询。"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Callable

from sqlalchemy.orm import joinedload
from sqlmodel import Session, func, or_, select

from app.db.models import Diagnosis, Question
from app.services import agent_service, config_service, taxonomy

_ANALYSIS_FIELDS = (
    "knowledge_point", "error_reason", "correct_reasoning",
    "core_concept", "shortcut_skills", "action_advice",
)


def has_diagnosis():
    """旧版空报告仍可重试，与错题筛选和统计共用同一判断。"""
    has_content = or_(*(
        func.trim(getattr(Diagnosis, field)) != "" for field in _ANALYSIS_FIELDS
    ))
    return Question.diagnosis.has(has_content)


async def analyze_question(
    session: Session,
    question: Question,
    *,
    fallback_module: str = "",
    use_rag: bool = True,
    custom_prompt: str = "",
) -> dict[str, Any]:
    """只传入模型所需的题目信息，临时题和已入库题使用相同的格式。"""
    module = question.module or fallback_module
    data = {
        "content": question.content,
        "options": question.options,
        "correct_answer": question.correct_answer,
        "user_answer": question.user_answer,
        "explanation": question.explanation,
        "time_spent": question.time_spent,
        "module": taxonomy.normalize_module(module) if module else "",
    }
    cfg = config_service.get_effective_config(session)
    # 题目已单独提交，模型等待期间无需持有连接或旧的读取快照。
    session.rollback()
    return await agent_service.diagnose_question(
        data, cfg=cfg, use_rag=use_rag, custom_prompt=custom_prompt,
    )


def save_diagnosis(
    session: Session, question: Question, result: dict[str, Any]
) -> None:
    """一对一关系原位更新，防止重诊时先插后删触发唯一约束。"""
    diagnosis = question.diagnosis or Diagnosis(question_id=question.id)
    for field in (*_ANALYSIS_FIELDS, "raw_response", "model_used"):
        setattr(diagnosis, field, result.get(field))
    module = result.get("module")
    diagnosis.module = taxonomy.normalize_module(module) if module else None
    diagnosis.created_at = datetime.utcnow()
    question.diagnosis = diagnosis
    if not question.module and diagnosis.module:
        question.module = diagnosis.module
    if result.get("knowledge_point"):
        question.knowledge_tag = result["knowledge_point"]
    if result.get("error_reason"):
        question.error_type = result["error_reason"]
    session.add(question)
    session.commit()


def _wrong_questions(module: str):
    return select(Question).where(
        taxonomy.module_expression(Question.module) == taxonomy.normalize_module(module),
        Question.is_correct.is_(False),
    )


def module_samples(session: Session, module: str) -> list[dict[str, Any]]:
    """单模型和多模型分析使用同一组错题摘要，不传递原始模型响应。"""
    stmt = _wrong_questions(module).options(
        joinedload(Question.diagnosis).defer(Diagnosis.raw_response)
    ).order_by(Question.id.desc())
    return [
        {
            "content": q.content,
            "options": q.options,
            "correct_answer": q.correct_answer,
            "user_answer": q.user_answer,
            "knowledge_tag": q.knowledge_tag,
            "time_spent": q.time_spent,
            "diagnosis": {
                field: getattr(q.diagnosis, field) for field in _ANALYSIS_FIELDS
            } if q.diagnosis else None,
        }
        for q in session.exec(stmt)
    ]


async def diagnose_pending(
    session: Session, module: str, custom_prompt: str, *,
    progress: Callable[[int, int, int], None] | None = None,
) -> dict[str, int]:
    """每题独立提交，单题失败不影响其余题目。done 包括失败数。"""
    stmt = _wrong_questions(module).where(~has_diagnosis())
    pending = session.execute(stmt.with_only_columns(Question.id).order_by(Question.id)).scalars().all()
    session.rollback()
    total = len(pending)
    failed = 0
    if progress:
        progress(total, 0, 0)
    for done, question_id in enumerate(pending, 1):
        try:
            question = session.get(Question, question_id)
            if question is None:
                failed += 1
                session.rollback()
            else:
                result = await analyze_question(session, question, custom_prompt=custom_prompt)
                save_diagnosis(session, question, result)
        except Exception:
            session.rollback()
            failed += 1
        if progress:
            progress(total, done, failed)
    return {"total": total, "diagnosed": total - failed, "failed": failed}
