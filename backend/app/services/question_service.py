"""题目详情与练习同步。模型调用在数据提交后独立执行。"""
from __future__ import annotations

import hashlib
import logging
from typing import Any

from sqlmodel import Session, select

from app.api.schemas import SyncPayload
from app.db.models import Question
from app.services import diagnosis_service, parser_service, practice_service

logger = logging.getLogger(__name__)


async def _try_diagnose(session: Session, question_id: int) -> bool:
    try:
        question = session.get(Question, question_id)
        if question is None:
            return False
        result = await diagnosis_service.analyze_question(session, question)
        diagnosis_service.save_diagnosis(session, question, result)
        return True
    except Exception as exc:
        session.rollback()
        logger.warning("题目 %s 自动诊断未完成 (%s)", question_id, type(exc).__name__)
        return False


async def create_question(
    session: Session, data: dict[str, Any], *, auto_diagnose: bool
) -> Question:
    fields = dict(data)
    fields["options"] = parser_service.serialize_options(fields.get("options"))
    fields["is_correct"] = parser_service.answers_match(
        fields.get("correct_answer"), fields.get("user_answer")
    )
    question = Question(**fields)
    session.add(question)
    session.commit()
    session.refresh(question)
    if auto_diagnose:
        await _try_diagnose(session, question.id)
    return question


def _sync_key(item: dict, question: dict) -> str:
    # 同题答对后又做错也应能进入错题本。实际作答次数独立存放在 Attempt。
    qid = item.get("question_id") or item.get("globalId") or item.get("id")
    if qid is None:
        identity = "text:" + hashlib.sha256(question["content"].encode()).hexdigest()
    else:
        identity = "id:" + str(qid)
    return f"fenbi:{int(question['is_correct'])}:{identity}"


def _new_questions(session: Session, payload: SyncPayload) -> list[Question]:
    candidates = {}
    attempts = {a.question_id: a for a in payload.attempts}
    for raw in payload.items:
        fields = parser_service.normalize_fenbi(raw)
        if not fields["content"]:
            continue
        attempt = attempts.get(str(raw.get("question_id", "")))
        if attempt:
            fields["is_correct"] = attempt.is_correct
            fields["module"] = attempt.module or fields["module"]
            if attempt.time_spent is not None:
                fields["time_spent"] = attempt.time_spent
        candidates[_sync_key(raw, fields)] = fields
    if not candidates:
        return []
    existing = set(session.exec(
        select(Question.sync_key).where(Question.sync_key.in_(list(candidates)))
    ))
    # 旧插件未保留题目 ID，升级后继续识别已入库的粉笔题。
    legacy = set(session.exec(
        select(Question.content, Question.is_correct).where(
            Question.source == "fenbi", Question.sync_key.is_(None),
            Question.content.in_([q["content"] for q in candidates.values()]),
        )
    ))
    return [
        Question(sync_key=key, **q)
        for key, q in candidates.items()
        if key not in existing and (q["content"], q["is_correct"]) not in legacy
    ]


async def sync_questions(session: Session, payload: SyncPayload) -> dict[str, Any]:
    if session.get_bind().dialect.name == "sqlite":
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
    practice_service.save_report(session, payload)
    new = _new_questions(session, payload)
    session.add_all(new)
    session.flush()
    saved_ids = [q.id for q in new]
    pending = [q.id for q in new if payload.auto_diagnose and not q.is_correct]
    session.commit()

    diagnosed = 0
    for question_id in pending:
        if await _try_diagnose(session, question_id):
            diagnosed += 1
    return {
        "report_id": payload.report_id,
        "accepted_attempts": len(payload.attempts),
        "received": len(payload.items),
        "saved": len(saved_ids),
        "skipped": len(payload.items) - len(saved_ids),
        "diagnosed": diagnosed,
        "diagnosis_failed": len(pending) - diagnosed,
        "question_ids": saved_ids,
    }
