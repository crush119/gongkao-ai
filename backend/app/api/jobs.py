"""异步诊断、进度查询与取消。"""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlmodel import Session

from app.api.schemas import BatchDiagnoseRequest, JobAccepted, JobStatus, MultiModelDiagnoseRequest
from app.db.models import DiagnosisJob
from app.db.session import get_session
from app.services.job_service import ACTIVE, status_of

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


@router.post("/batch-diagnose", status_code=202, response_model=JobAccepted)
async def batch(payload: BatchDiagnoseRequest, request: Request, session: Session = Depends(get_session)):
    job_id = request.app.state.jobs.submit(session, "batch", payload.module, payload.custom_prompt or "")
    return JobAccepted(job_id=job_id)


@router.post("/multi-model-diagnose", status_code=202, response_model=JobAccepted)
async def multi(payload: MultiModelDiagnoseRequest, request: Request, session: Session = Depends(get_session)):
    job_id = request.app.state.jobs.submit(session, "multi", payload.module, payload.custom_prompt or "")
    return JobAccepted(job_id=job_id)


def _get_job(session: Session, job_id: str) -> DiagnosisJob:
    job = session.get(DiagnosisJob, job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return job


@router.get("/{job_id}", response_model=JobStatus)
async def status(job_id: str, session: Session = Depends(get_session)):
    return status_of(_get_job(session, job_id))


@router.post("/{job_id}/cancel", response_model=JobStatus)
async def cancel(job_id: str, request: Request, session: Session = Depends(get_session)):
    return request.app.state.jobs.cancel(session, _get_job(session, job_id))


@router.get(
    "/{job_id}/events", response_class=StreamingResponse,
    responses={200: {
        "description": "SSE 进度流，每条 data 均为 JobStatus 对象",
        "content": {"text/event-stream": {"schema": {"type": "string"}}},
    }},
)
async def events(job_id: str, session: Session = Depends(get_session)):
    first = status_of(_get_job(session, job_id))
    bind = session.get_bind()
    session.close()

    async def stream():
        current = first
        last = None
        idle = 0
        while True:
            if current != last:
                yield f"data: {current.model_dump_json()}\n\n"
                last = current
                idle = 0
            elif idle >= 30:
                yield ": keep-alive\n\n"
                idle = 0
            if current.status not in ACTIVE:
                break
            await asyncio.sleep(0.5)
            idle += 1
            with Session(bind) as db:
                current = status_of(_get_job(db, job_id))

    return StreamingResponse(
        stream(), media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
