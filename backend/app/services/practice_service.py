"""练习报告的幂等写入。与错题详情共用外层事务。"""
from __future__ import annotations

import hashlib
import json
from datetime import timedelta, timezone

from sqlalchemy import delete
from sqlmodel import Session, select

from app.api.schemas import SyncPayload
from app.db.models import Attempt, PracticeReport, ReportKeypoint

CHINA_TZ = timezone(timedelta(hours=8))


def _legacy_id(payload: SyncPayload) -> str:
    # 没有报告 ID 的旧插件只能按整批内容识别重发，忽略诊断开关。
    raw = payload.model_dump(mode="json", exclude={"auto_diagnose"})
    encoded = json.dumps(raw, sort_keys=True, ensure_ascii=False).encode()
    return "legacy:" + hashlib.sha256(encoded).hexdigest()


def save_report(session: Session, payload: SyncPayload) -> None:
    if not (payload.attempts or payload.keypoint_stats):
        return
    report_id = payload.report_id or _legacy_id(payload)
    report = session.get(PracticeReport, report_id) or PracticeReport(id=report_id)
    if payload.practiced_at:
        report.practice_day = payload.practiced_at.astimezone(CHINA_TZ).date()
    session.add(report)
    session.flush()

    if payload.attempts:
        rows = session.exec(select(Attempt).where(Attempt.report_id == report_id))
        previous = {row.question_id: row for row in rows}
        for entry in payload.attempts:
            row = previous.get(entry.question_id)
            if row is None:
                row = Attempt(report_id=report_id, **entry.model_dump())
            else:
                row.is_correct = entry.is_correct
                row.module = entry.module or row.module
                if entry.time_spent is not None:
                    row.time_spent = entry.time_spent
            session.add(row)

    if payload.keypoint_stats:
        # 同一次报告中可能有多个同名叶节点，先合并再整体替换。
        points: dict[str, ReportKeypoint] = {}
        for entry in payload.keypoint_stats:
            if not entry.question_count:
                continue
            if entry.name not in points:
                points[entry.name] = ReportKeypoint(
                    report_id=report_id, name=entry.name,
                    question_count=0, correct_count=0, time_sum=0,
                )
            row = points[entry.name]
            row.question_count += entry.question_count
            row.correct_count += entry.correct_count
            row.time_sum += entry.time
        session.execute(delete(ReportKeypoint).where(ReportKeypoint.report_id == report_id))
        session.add_all(points.values())
