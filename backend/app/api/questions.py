"""错题相关路由：创建、查询、筛选、删除，以及插件同步。"""
from __future__ import annotations

import logging
import re
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import case, func, or_
from sqlalchemy.orm import joinedload
from sqlmodel import Session, select

from app.api.schemas import (
    QuestionCreate,
    QuestionRead,
    QuestionTextCreate,
    SyncPayload,
    SyncResult,
)
from app.db.models import Question
from app.db.session import get_session
from app.services import diagnosis_service, parser_service, question_service, taxonomy

router = APIRouter(prefix="/api/questions", tags=["questions"])


class QuestionCounts(BaseModel):
    total: int = 0
    undiagnosed: int = 0


class SubtypeSummary(QuestionCounts):
    sub_type: str


class ModuleSummary(QuestionCounts):
    module: str
    subtypes: list[SubtypeSummary] = Field(default_factory=list)


class QuestionSummary(QuestionCounts):
    modules: list[ModuleSummary] = Field(default_factory=list)


def _questions(
    module: Optional[str], only_wrong: bool, q: Optional[str] = None,
    diagnosed: Optional[bool] = None, knowledge_tag: Optional[str] = None,
):
    stmt = select(Question)
    if module:
        stmt = stmt.where(
            taxonomy.module_expression(Question.module) == taxonomy.normalize_module(module)
        )
    if only_wrong:
        stmt = stmt.where(Question.is_correct.is_(False))
    if q and q.strip():
        stmt = stmt.where(or_(*(
            field.icontains(q.strip(), autoescape=True) for field in (
                Question.content, Question.options, Question.knowledge_tag,
                Question.module, Question.error_type, Question.explanation,
            )
        )))
    if diagnosed is not None:
        valid = diagnosis_service.has_diagnosis()
        stmt = stmt.where(valid if diagnosed else ~valid)
    if knowledge_tag and knowledge_tag.strip():
        stmt = stmt.where(Question.knowledge_tag.icontains(knowledge_tag.strip(), autoescape=True))
    return stmt


@router.post("", response_model=QuestionRead)
async def create_question(
    payload: QuestionCreate,
    auto_diagnose: bool = Query(True, description="创建后是否立即调用 Agent 诊断"),
    session: Session = Depends(get_session),
):
    """结构化创建一道错题。"""
    return await question_service.create_question(
        session, payload.model_dump(), auto_diagnose=auto_diagnose
    )


@router.post("/text", response_model=QuestionRead)
async def create_question_from_text(
    payload: QuestionTextCreate,
    session: Session = Depends(get_session),
):
    """从一段纯文本（或 OCR 结果）解析并创建错题。"""
    parsed = parser_service.parse_text(payload.text)
    return await question_service.create_question(
        session, parsed, auto_diagnose=payload.auto_diagnose
    )


@router.get("", response_model=list[QuestionRead])
def list_questions(
    module: Optional[str] = Query(None, description="按模块筛选"),
    only_wrong: bool = Query(False, description="仅看做错的题"),
    q: Optional[str] = Query(None, description="搜索题干、选项、标签、模块、错因或解析"),
    diagnosed: Optional[bool] = Query(None, description="是否已有有效诊断"),
    knowledge_tag: Optional[str] = Query(None, description="知识标签包含指定文本"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
):
    """错题列表，支持按模块 / 对错筛选与分页。"""
    stmt = (
        _questions(module, only_wrong, q, diagnosed, knowledge_tag)
        .options(joinedload(Question.diagnosis))
        .order_by(Question.created_at.desc(), Question.id.desc())
    )
    stmt = stmt.offset(offset).limit(limit)
    return session.exec(stmt).all()


@router.get("/summary", response_model=QuestionSummary)
def question_summary(
    module: Optional[str] = None,
    q: Optional[str] = None,
    diagnosed: Optional[bool] = None,
    knowledge_tag: Optional[str] = None,
    session: Session = Depends(get_session),
):
    """按模块、细分题型汇总所有匹配错题，不受列表分页影响。"""
    stmt = _questions(module, True, q, diagnosed, knowledge_tag)
    # 先在数据库中计数，只取各组标签；题型按前端规则取第一个标签。
    counts = stmt.with_only_columns(
        Question.module, Question.knowledge_tag, func.count(),
        func.sum(case((diagnosis_service.has_diagnosis(), 0), else_=1)),
    ).group_by(Question.module, Question.knowledge_tag)
    summary = QuestionSummary()
    modules: dict[str, ModuleSummary] = {}
    subtypes: dict[tuple[str, str], SubtypeSummary] = {}
    for name, tag, total, undiagnosed in session.execute(counts):
        name = taxonomy.normalize_module(name)
        subtype = re.split("[、,，]", tag or "", maxsplit=1)[0].strip() or taxonomy.UNCLASSIFIED
        if name not in modules:
            modules[name] = ModuleSummary(module=name)
        group = modules[name]
        key = (name, subtype)
        if key not in subtypes:
            subtypes[key] = SubtypeSummary(sub_type=subtype)
            group.subtypes.append(subtypes[key])
        for level in (summary, group, subtypes[key]):
            level.total += total
            level.undiagnosed += undiagnosed
    summary.modules = sorted(modules.values(), key=lambda group: group.module)
    for group in summary.modules:
        group.subtypes.sort(key=lambda sub: sub.sub_type)
    return summary


@router.get("/{question_id}", response_model=QuestionRead)
def get_question(question_id: int, session: Session = Depends(get_session)):
    question = session.get(Question, question_id)
    if not question:
        raise HTTPException(status_code=404, detail="题目不存在")
    return question


@router.get("/by-module/{module}")
def count_by_module(module: str, session: Session = Depends(get_session)):
    stmt = _questions(module, only_wrong=True).subquery()
    return {"count": session.exec(select(func.count()).select_from(stmt)).one()}


@router.delete("/by-module/{module}")
def delete_by_module(
    module: str,
    expected_count: Optional[int] = Query(None, ge=0),
    session: Session = Depends(get_session),
):
    """只删除该模块的错题，保留答对的题和练习统计。"""
    if session.get_bind().dialect.name == "sqlite":
        # 防止校验数量与删除之间有其它写入。
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
    stmt = _questions(module, only_wrong=True).options(joinedload(Question.diagnosis))
    rows = session.exec(stmt).all()
    if expected_count is not None and expected_count != len(rows):
        raise HTTPException(status_code=409, detail="错题数量已变化，请重新确认")
    for q in rows:
        session.delete(q)
    session.commit()
    return {"ok": True, "deleted": len(rows)}


@router.delete("/{question_id}")
def delete_question(question_id: int, session: Session = Depends(get_session)):
    question = session.get(Question, question_id)
    if not question:
        raise HTTPException(status_code=404, detail="题目不存在")
    session.delete(question)
    session.commit()
    return {"deleted": question_id}


@router.post("/sync", response_model=SyncResult)
async def sync_questions(
    payload: SyncPayload,
    session: Session = Depends(get_session),
):
    """接收 Chrome 插件从粉笔网抓取的批量数据。

    原子写入练习报告和题目，再按需逐题诊断。
    """
    try:
        return await question_service.sync_questions(session, payload)
    except Exception as exc:
        logging.getLogger(__name__).exception("错题同步失败")
        raise HTTPException(status_code=500, detail="错题同步失败，请查看后端日志") from exc
