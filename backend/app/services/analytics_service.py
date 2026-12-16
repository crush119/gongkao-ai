"""从已判定的练习作答计算表现，错题本只用于统计收藏与错题标签。"""
from __future__ import annotations

from datetime import date, datetime, timedelta

from sqlalchemy import case, func, union_all
from sqlmodel import Session, select

from app.api.schemas import DashboardResponse, ModuleStat, TrendPoint
from app.db.models import Attempt, KeypointStat, PracticeReport, Question, ReportKeypoint
from app.services.practice_service import CHINA_TZ


def _wrong_count():
    return func.sum(case((Attempt.is_correct.is_(False), 1), else_=0))


def module_stats(session: Session) -> list[ModuleStat]:
    module = func.coalesce(func.nullif(Attempt.module, ""), "未分类")
    stmt = select(
        module, func.count(), _wrong_count(), func.avg(Attempt.time_spent)
    ).select_from(Attempt).group_by(module)
    stats = [
        ModuleStat(module=name, total=total, wrong=wrong,
                   wrong_rate=round(wrong / total, 4),
                   avg_time=round(avg, 1) if avg is not None else None)
        for name, total, wrong, avg in session.exec(stmt)
    ]
    return sorted(stats, key=lambda s: (-s.wrong_rate, -s.total, s.module))


def _trend(session: Session, today: date, days: int = 14) -> list[TrendPoint]:
    day = PracticeReport.practice_day
    start = today - timedelta(days=days - 1)
    stmt = (
        select(day, func.count(), _wrong_count())
        .select_from(Attempt).join(PracticeReport)
        .where(day.between(start, today)).group_by(day)
    )
    daily = {d: (done, wrong) for d, done, wrong in session.exec(stmt)}
    points = []
    for i in range(days):
        d = start + timedelta(days=i)
        done, wrong = daily.get(d, (0, 0))
        points.append(TrendPoint(
            day=d, questions_done=done, wrong_count=wrong,
            wrong_rate=round(wrong / done, 4) if done else None,
        ))
    return points


def dashboard(session: Session) -> DashboardResponse:
    stats = module_stats(session)
    trend = _trend(session, datetime.now(CHINA_TZ).date())
    today = trend[-1]
    undated = session.exec(
        select(func.count()).select_from(Attempt).join(PracticeReport)
        .where(PracticeReport.practice_day.is_(None))
    ).one()
    wrong = Question.is_correct.is_(False)
    notebook_wrong = session.exec(select(func.count()).select_from(Question).where(wrong)).one()
    tags = session.exec(
        select(Question.knowledge_tag).where(wrong, Question.knowledge_tag != "")
        .group_by(Question.knowledge_tag)
        .order_by(func.count().desc(), Question.knowledge_tag).limit(3)
    ).all()
    return DashboardResponse(
        today_done=today.questions_done, today_wrong=today.wrong_count,
        today_wrong_rate=today.wrong_rate,
        total_questions=sum(s.total for s in stats),
        total_wrong=sum(s.wrong for s in stats),
        notebook_wrong=notebook_wrong, undated_attempts=undated,
        weakest_points=tags, module_stats=stats, trend=trend,
    )


def keypoint_totals(session: Session, minimum: int):
    # 历史累计值与按报告保存的增量共存，无需重写旧数据库。
    points = union_all(*[
        select(model.name, model.question_count, model.correct_count, model.time_sum)
        for model in (KeypointStat, ReportKeypoint)
    ]).subquery().c
    count = func.sum(points.question_count)
    stmt = select(
        points.name, count, func.sum(points.correct_count), func.sum(points.time_sum)
    ).group_by(points.name).having(count >= minimum)
    return session.exec(stmt).all()
