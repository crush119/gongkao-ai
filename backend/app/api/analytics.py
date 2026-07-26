"""数据分析路由：工作台统计、趋势曲线、弱项总结。"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, Query
from sqlmodel import Session, select

from app.api.schemas import (
    DashboardResponse,
    KeypointStatRead,
    ModuleStat,
    RadarResponse,
    TrendPoint,
    WeaknessSummary,
)
from app.db.models import KeypointStat, Question
from app.db.session import get_session
from app.services.agent_service import summarize_weakness

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


def _module_stats(questions: list[Question]) -> list[ModuleStat]:
    """按模块聚合总数 / 错题数 / 错题率 / 平均用时。"""
    agg: dict[str, dict[str, float]] = defaultdict(
        lambda: {"total": 0, "wrong": 0, "time_sum": 0.0, "time_cnt": 0}
    )
    for q in questions:
        module = q.module or "未分类"
        agg[module]["total"] += 1
        if not q.is_correct:
            agg[module]["wrong"] += 1
        if q.time_spent is not None:
            agg[module]["time_sum"] += q.time_spent
            agg[module]["time_cnt"] += 1

    stats: list[ModuleStat] = []
    for module, data in agg.items():
        total = int(data["total"])
        wrong = int(data["wrong"])
        avg_time = data["time_sum"] / data["time_cnt"] if data["time_cnt"] else 0.0
        stats.append(
            ModuleStat(
                module=module,
                total=total,
                wrong=wrong,
                wrong_rate=round(wrong / total, 4) if total else 0.0,
                avg_time=round(avg_time, 1),
            )
        )
    # 错题率高的排前面
    stats.sort(key=lambda s: s.wrong_rate, reverse=True)
    return stats


def _trend(questions: list[Question], days: int = 14) -> list[TrendPoint]:
    """最近 days 天的每日做题 / 错题趋势。"""
    today = date.today()
    start = today - timedelta(days=days - 1)

    daily: dict[date, dict[str, int]] = defaultdict(
        lambda: {"done": 0, "wrong": 0}
    )
    for q in questions:
        d = q.created_at.date() if isinstance(q.created_at, datetime) else q.created_at
        if d < start:
            continue
        daily[d]["done"] += 1
        if not q.is_correct:
            daily[d]["wrong"] += 1

    points: list[TrendPoint] = []
    for i in range(days):
        d = start + timedelta(days=i)
        done = daily[d]["done"]
        wrong = daily[d]["wrong"]
        points.append(
            TrendPoint(
                day=d,
                questions_done=done,
                wrong_count=wrong,
                wrong_rate=round(wrong / done, 4) if done else 0.0,
            )
        )
    return points


def _weakest_points(questions: list[Question], top: int = 3) -> list[str]:
    """按错题数统计最弱的知识点标签。"""
    counter: dict[str, int] = defaultdict(int)
    for q in questions:
        if not q.is_correct and q.knowledge_tag:
            counter[q.knowledge_tag] += 1
    ranked = sorted(counter.items(), key=lambda kv: kv[1], reverse=True)
    return [tag for tag, _ in ranked[:top]]


@router.get("/dashboard", response_model=DashboardResponse)
def dashboard(session: Session = Depends(get_session)):
    """工作台综合数据：今日概况、总量、最弱知识点、模块统计、趋势。"""
    questions = session.exec(select(Question)).all()
    today = date.today()

    today_done = 0
    today_wrong = 0
    total_wrong = 0
    for q in questions:
        d = q.created_at.date() if isinstance(q.created_at, datetime) else q.created_at
        if d == today:
            today_done += 1
            if not q.is_correct:
                today_wrong += 1
        if not q.is_correct:
            total_wrong += 1

    return DashboardResponse(
        today_done=today_done,
        today_wrong=today_wrong,
        today_wrong_rate=round(today_wrong / today_done, 4) if today_done else 0.0,
        total_questions=len(questions),
        total_wrong=total_wrong,
        weakest_points=_weakest_points(questions),
        module_stats=_module_stats(questions),
        trend=_trend(questions),
    )


@router.get("/weakness", response_model=WeaknessSummary)
def weakness(session: Session = Depends(get_session)):
    """调用 LLM 基于模块统计生成弱项总结与一周提分计划。"""
    questions = session.exec(select(Question)).all()
    stats = _module_stats(questions)
    stats_dicts = [s.model_dump() for s in stats]
    result = summarize_weakness(stats_dicts)
    return WeaknessSummary(
        weakest_modules=result.get("weakest_modules", []),
        summary=result.get("summary", ""),
        weekly_plan=result.get("weekly_plan", []),
    )


def _radar_module(name: str) -> str:
    """把知识点名归到六大模块，用于雷达图分组着色。"""
    rules = [
        ("言语理解", ["逻辑填空", "言语", "片段", "语句", "选词", "阅读", "主旨", "意图", "标题", "成语", "词的辨析", "关联关系", "对应关系", "混搭"]),
        ("数量关系", ["数量", "数学运算", "工程", "行程", "排列组合", "概率", "几何", "周期", "函数"]),
        ("判断推理", ["图形", "定义", "类比", "逻辑判断", "判断推理", "翻译推理", "真假"]),
        ("资料分析", ["资料", "增长", "比重", "平均数", "倍数"]),
        ("常识判断", ["常识"]),
        ("申论", ["申论", "归纳概括", "综合分析", "对策", "应用文", "作文", "贯彻执行"]),
    ]
    for module, kws in rules:
        if any(kw in name for kw in kws):
            return module
    return "未分类"


@router.get("/radar", response_model=RadarResponse)
def radar(
    min_questions: int = Query(1, ge=1, description="最少作答题数，过滤样本太小的知识点"),
    session: Session = Depends(get_session),
):
    """知识点弱项雷达：基于报告接口累计的知识点正确率，按正确率升序返回。"""
    rows = session.exec(select(KeypointStat)).all()
    points: list[KeypointStatRead] = []
    for r in rows:
        if r.question_count < min_questions:
            continue
        acc = r.correct_count / r.question_count if r.question_count else 0.0
        avg_t = r.time_sum / r.question_count if r.question_count else 0.0
        points.append(
            KeypointStatRead(
                name=r.name,
                question_count=r.question_count,
                correct_count=r.correct_count,
                wrong_count=max(r.question_count - r.correct_count, 0),
                accuracy=round(acc, 4),
                avg_time=round(avg_t, 1),
                module=_radar_module(r.name),
            )
        )
    # 正确率低的排前面（最弱在前）
    points.sort(key=lambda p: (p.accuracy, -p.wrong_count))
    weakest = [p.name for p in points[:5]]
    return RadarResponse(keypoints=points, weakest=weakest)
