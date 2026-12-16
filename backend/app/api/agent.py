"""Agent 路由：对题目做即时诊断（可针对已存题或临时题目）。"""
from __future__ import annotations

import json
from contextlib import contextmanager
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import defer
from sqlmodel import Session, func, select

from app.api.schemas import (
    BatchDiagnoseRequest,
    BatchDiagnoseResponse,
    DiagnoseRequest,
    DiagnoseResponse,
    ModuleDiagnoseRequest,
    ModuleDiagnoseResponse,
    ModuleReportDetail,
    ModuleReportItem,
    ModuleReportPage,
    MultiModelDiagnoseRequest,
    MultiModelDiagnoseResponse,
)
from app.db.models import ModuleReport, Question
from app.db.session import get_session
from app.services import agent_service, diagnosis_service, report_service
from app.services.llm_client import safe_error_message
from app.services.parser_service import serialize_options

router = APIRouter(prefix="/api/agent", tags=["agent"])


@contextmanager
def _model_errors():
    """为单题、模块和多模型诊断提供一致的错误提示。"""
    try:
        yield
    except report_service.NoSamplesError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except agent_service.InvalidDiagnosisError as e:
        raise HTTPException(status_code=502, detail=str(e)) from e
    except Exception as e:
        raise HTTPException(status_code=502, detail=safe_error_message(e)) from e


@router.post("/diagnose", response_model=DiagnoseResponse)
async def diagnose(payload: DiagnoseRequest, session: Session = Depends(get_session)):
    """对一道题进行结构化诊断。

    - 传 question_id：诊断已存在的题目，并把结果落库（覆盖旧诊断）。
    - 传 content 等字段：对临时题目做一次性诊断，不落库。
    """
    if payload.question_id is not None:
        question = session.get(Question, payload.question_id)
        if question is None:
            raise HTTPException(status_code=404, detail="题目不存在")
    else:
        if not payload.content:
            raise HTTPException(status_code=400, detail="需提供 question_id 或 content")
        question = Question(
            content=payload.content,
            options=serialize_options(payload.options),
            correct_answer=payload.correct_answer,
            user_answer=payload.user_answer,
            explanation=payload.explanation,
            time_spent=payload.time_spent,
            module=payload.module,
        )

    with _model_errors():
        result = await diagnosis_service.analyze_question(
            session, question,
            fallback_module=payload.module or "",
            use_rag=payload.use_rag,
            custom_prompt=payload.custom_prompt or "",
        )
    if payload.question_id is not None:
        diagnosis_service.save_diagnosis(session, question, result)
    return DiagnoseResponse(question_id=payload.question_id, **result)


async def _module_report(session: Session, payload, *, multi: bool) -> dict:
    with _model_errors():
        result = await report_service.generate_report(
            session, payload.module, payload.custom_prompt or "", multi=multi,
        )
    session.commit()
    return result


@router.post("/module-diagnose", response_model=ModuleDiagnoseResponse)
async def module_diagnose_endpoint(
    payload: ModuleDiagnoseRequest, session: Session = Depends(get_session)
):
    return await _module_report(session, payload, multi=False)


@router.post("/batch-diagnose", response_model=BatchDiagnoseResponse)
async def batch_diagnose_endpoint(
    payload: BatchDiagnoseRequest, session: Session = Depends(get_session)
):
    return await diagnosis_service.diagnose_pending(
        session, payload.module, payload.custom_prompt or ""
    )


@router.post("/multi-model-diagnose", response_model=MultiModelDiagnoseResponse)
async def multi_model_diagnose_endpoint(
    payload: MultiModelDiagnoseRequest, session: Session = Depends(get_session)
):
    return await _module_report(session, payload, multi=True)


@router.get("/module-reports", response_model=ModuleReportPage)
def reports(
    module: Optional[str] = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    session: Session = Depends(get_session),
):
    stmt = select(ModuleReport)
    if module:
        stmt = stmt.where(ModuleReport.module == module)
    total = session.exec(select(func.count()).select_from(stmt.subquery())).one()
    items = session.exec(
        stmt.options(defer(ModuleReport.result_json))
        .order_by(ModuleReport.created_at.desc(), ModuleReport.id.desc())
        .offset(offset).limit(limit)
    ).all()
    return ModuleReportPage(total=total, items=items)


def _get_report(session: Session, report_id: int) -> ModuleReport:
    report = session.get(ModuleReport, report_id)
    if report is None:
        raise HTTPException(status_code=404, detail="报告不存在")
    return report


@router.get("/module-reports/{report_id}", response_model=ModuleReportDetail)
def report_detail(report_id: int, session: Session = Depends(get_session)):
    report = _get_report(session, report_id)
    return ModuleReportDetail(
        **ModuleReportItem.model_validate(report).model_dump(),
        result=json.loads(report.result_json),
    )


@router.delete("/module-reports/{report_id}")
def delete_report(report_id: int, session: Session = Depends(get_session)):
    session.delete(_get_report(session, report_id))
    session.commit()
    return {"deleted": report_id}
