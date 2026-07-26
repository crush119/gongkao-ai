"""错题相关路由：创建、查询、筛选、删除，以及插件同步。"""
from __future__ import annotations

import json
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session, select

from app.api.schemas import (
    QuestionCreate,
    QuestionRead,
    QuestionTextCreate,
    SyncPayload,
    SyncResult,
)
from app.db.models import Diagnosis, KeypointStat, Question
from app.db.session import get_session
from app.services import parser_service
from app.services.agent_service import diagnose_question

router = APIRouter(prefix="/api/questions", tags=["questions"])


def _serialize_options(options) -> Optional[str]:
    if options is None:
        return None
    if isinstance(options, str):
        return options
    return json.dumps(options, ensure_ascii=False)


def _persist_diagnosis(session: Session, question: Question) -> None:
    """对一道题运行 Agent 诊断并落库，同时回填题目上的标签。"""
    payload = {
        "content": question.content,
        "options": question.options,
        "correct_answer": question.correct_answer,
        "user_answer": question.user_answer,
        "explanation": question.explanation,
        "time_spent": question.time_spent,
    }
    result = diagnose_question(payload)

    diagnosis = Diagnosis(
        question_id=question.id,
        module=result.get("module"),
        knowledge_point=result.get("knowledge_point"),
        error_reason=result.get("error_reason"),
        core_concept=result.get("core_concept"),
        shortcut_skills=result.get("shortcut_skills"),
        action_advice=result.get("action_advice"),
        raw_response=result.get("raw_response"),
        model_used=result.get("model_used"),
    )
    session.add(diagnosis)

    # 回填题目上的模块 / 知识点 / 错因，方便统计
    if not question.module and result.get("module"):
        question.module = result["module"]
    if result.get("knowledge_point"):
        question.knowledge_tag = result["knowledge_point"]
    if result.get("error_reason"):
        question.error_type = result["error_reason"]
    session.add(question)


@router.post("", response_model=QuestionRead)
def create_question(
    payload: QuestionCreate,
    auto_diagnose: bool = Query(True, description="创建后是否立即调用 Agent 诊断"),
    session: Session = Depends(get_session),
):
    """结构化创建一道错题。"""
    question = Question(
        content=payload.content,
        options=_serialize_options(payload.options),
        correct_answer=payload.correct_answer,
        user_answer=payload.user_answer,
        explanation=payload.explanation,
        time_spent=payload.time_spent,
        module=payload.module,
        source=payload.source,
        is_correct=parser_service._is_correct(
            payload.correct_answer, payload.user_answer
        ),
    )
    session.add(question)
    session.commit()
    session.refresh(question)

    if auto_diagnose:
        _persist_diagnosis(session, question)
        session.commit()
        session.refresh(question)

    return question


@router.post("/text", response_model=QuestionRead)
def create_question_from_text(
    payload: QuestionTextCreate,
    session: Session = Depends(get_session),
):
    """从一段纯文本（或 OCR 结果）解析并创建错题。"""
    parsed = parser_service.parse_text(payload.text)
    question = Question(
        content=parsed["content"],
        options=_serialize_options(parsed.get("options")),
        correct_answer=parsed.get("correct_answer"),
        user_answer=parsed.get("user_answer"),
        explanation=parsed.get("explanation"),
        source=parsed.get("source", "manual"),
        is_correct=parser_service._is_correct(
            parsed.get("correct_answer"), parsed.get("user_answer")
        ),
    )
    session.add(question)
    session.commit()
    session.refresh(question)

    if payload.auto_diagnose:
        _persist_diagnosis(session, question)
        session.commit()
        session.refresh(question)

    return question


@router.get("", response_model=list[QuestionRead])
def list_questions(
    module: Optional[str] = Query(None, description="按模块筛选"),
    only_wrong: bool = Query(False, description="仅看做错的题"),
    limit: int = Query(50, le=200),
    offset: int = 0,
    session: Session = Depends(get_session),
):
    """错题列表，支持按模块 / 对错筛选与分页。"""
    stmt = select(Question).order_by(Question.created_at.desc())
    if module:
        stmt = stmt.where(Question.module == module)
    if only_wrong:
        stmt = stmt.where(Question.is_correct == False)  # noqa: E712
    stmt = stmt.offset(offset).limit(limit)
    return session.exec(stmt).all()


@router.get("/{question_id}", response_model=QuestionRead)
def get_question(question_id: int, session: Session = Depends(get_session)):
    question = session.get(Question, question_id)
    if not question:
        raise HTTPException(status_code=404, detail="题目不存在")
    return question


@router.delete("/by-module/{module}")
def delete_by_module(module: str, session: Session = Depends(get_session)):
    """按模块一键清空所有错题。"""
    rows = session.exec(select(Question).where(Question.module == module)).all()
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
def sync_questions(
    payload: SyncPayload,
    session: Session = Depends(get_session),
):
    """接收 Chrome 插件从粉笔网抓取的批量数据。

    对每条记录做归一化，去重（按题干内容），可选自动诊断。
    """
    try:
        return _sync_questions_impl(payload, session)
    except Exception:
        import traceback
        tb = traceback.format_exc()
        # 把真实堆栈打到后端日志，并回传给客户端，便于定位
        print("[SYNC ERROR]\n" + tb, flush=True)
        raise HTTPException(status_code=500, detail=tb[-800:])


def _sync_questions_impl(payload: SyncPayload, session: Session) -> SyncResult:
    saved_ids: list[int] = []
    skipped = 0
    diagnosed = 0

    for raw in payload.items:
        normalized = parser_service.normalize_fenbi(raw)
        content = normalized.get("content")
        if not content:
            skipped += 1
            continue

        # 简单去重：题干完全相同则跳过
        existing = session.exec(
            select(Question).where(Question.content == content)
        ).first()
        if existing:
            skipped += 1
            continue

        question = Question(
            content=content,
            options=_serialize_options(normalized.get("options")),
            correct_answer=normalized.get("correct_answer"),
            user_answer=normalized.get("user_answer"),
            explanation=normalized.get("explanation"),
            time_spent=normalized.get("time_spent"),
            module=normalized.get("module"),
            knowledge_tag=normalized.get("knowledge_tag"),
            source="fenbi",
            is_correct=normalized.get("is_correct", False),
        )
        session.add(question)
        session.commit()
        session.refresh(question)
        saved_ids.append(question.id)

        # 只对做错的题自动诊断，省 token
        if payload.auto_diagnose and not question.is_correct:
            _persist_diagnosis(session, question)
            session.commit()
            diagnosed += 1

    # 累加知识点正确率统计（来自报告接口的 subReports 知识点树）
    for kp in payload.keypoint_stats:
        name = (kp.get("name") or "").strip()
        if not name:
            continue
        qc = int(kp.get("question_count") or 0)
        cc = int(kp.get("correct_count") or 0)
        t = float(kp.get("time") or 0.0)
        if qc <= 0:
            continue
        row = session.exec(
            select(KeypointStat).where(KeypointStat.name == name)
        ).first()
        if row is None:
            row = KeypointStat(name=name)
        row.question_count += qc
        row.correct_count += cc
        row.time_sum += t
        row.updated_at = datetime.utcnow()
        session.add(row)
    session.commit()

    return SyncResult(
        received=len(payload.items),
        saved=len(saved_ids),
        skipped=skipped,
        diagnosed=diagnosed,
        question_ids=saved_ids,
    )
