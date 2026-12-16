"""数据分析路由：工作台统计、趋势曲线、弱项总结。"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session

from app.api.schemas import (
    DashboardResponse,
    KeypointStatRead,
    RadarResponse,
    WeaknessSummary,
)
from app.services import analytics_service, config_service, taxonomy
from app.db.session import get_session
from app.services.agent_service import summarize_weakness

router = APIRouter(prefix="/api/analytics", tags=["analytics"])


@router.get("/dashboard", response_model=DashboardResponse)
def dashboard(session: Session = Depends(get_session)):
    return analytics_service.dashboard(session)


@router.get("/weakness", response_model=WeaknessSummary)
async def weakness(session: Session = Depends(get_session)):
    stats = analytics_service.module_stats(session)
    if not stats:
        raise HTTPException(status_code=400, detail="还没有可分析的练习记录")
    stats_dicts = [s.model_dump() for s in stats]
    cfg = config_service.get_effective_config(session)
    session.rollback()  # 等待模型返回期间释放只读连接。
    result = await summarize_weakness(stats_dicts, cfg=cfg)
    return WeaknessSummary(
        weakest_modules=result.get("weakest_modules", []),
        summary=result.get("summary", ""),
        weekly_plan=result.get("weekly_plan", []),
    )


def _radar_module(name: str) -> str:
    """把知识点名归到六大模块，用于雷达图分组着色。"""
    return taxonomy.infer_module(name) or taxonomy.UNCLASSIFIED


@router.get("/radar", response_model=RadarResponse)
def radar(
    min_questions: int = Query(1, ge=1, description="最少作答题数，过滤样本太小的知识点"),
    session: Session = Depends(get_session),
):
    """知识点弱项雷达：基于报告接口累计的知识点正确率，按正确率升序返回。"""
    points: list[KeypointStatRead] = []
    for name, total, correct, time_sum in analytics_service.keypoint_totals(session, min_questions):
        acc = correct / total
        avg_t = time_sum / total
        points.append(
            KeypointStatRead(
                name=name,
                question_count=total,
                correct_count=correct,
                wrong_count=max(total - correct, 0),
                accuracy=round(acc, 4),
                avg_time=round(avg_t, 1),
                module=_radar_module(name),
            )
        )
    # 正确率低的排前面（最弱在前）
    points.sort(key=lambda p: (p.accuracy, -p.wrong_count))
    weakest = [p.name for p in points[:5]]
    return RadarResponse(keypoints=points, weakest=weakest)
