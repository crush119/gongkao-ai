"""单进程诊断队列。状态与进度持久化，重启后不自动重放已计费的请求。"""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime
from uuid import uuid4

from sqlalchemy import update
from sqlmodel import Session

from app.api.schemas import JobProgress, JobStatus
from app.db.models import DiagnosisJob
from app.services import agent_service, diagnosis_service, report_service
from app.services.llm_client import safe_error_message

logger = logging.getLogger(__name__)
ACTIVE = ("queued", "running")


def status_of(job: DiagnosisJob) -> JobStatus:
    return JobStatus(
        job_id=job.id, status=job.status,
        progress=JobProgress(total=job.total, done=job.done, failed=job.failed),
        result=json.loads(job.result_json) if job.result_json else None,
        error=job.error,
    )


def fail_interrupted(session: Session) -> None:
    session.execute(
        update(DiagnosisJob).where(DiagnosisJob.status.in_(ACTIVE)).values(
            status="failed", error="服务已中断，请重新提交任务", updated_at=datetime.utcnow(),
        )
    )
    session.commit()


class JobRunner:
    def __init__(self, concurrency: int):
        self._slots = asyncio.Semaphore(concurrency)
        self._tasks: dict[str, asyncio.Task] = {}

    def submit(self, session: Session, kind: str, module: str, prompt: str) -> str:
        job_id = uuid4().hex
        session.add(DiagnosisJob(id=job_id, kind=kind, module=module))
        session.commit()
        # 只传递连接池，不向后台传递请求会话或可过期的 ORM 行。
        task = asyncio.create_task(self._run(session.get_bind(), job_id, prompt))
        self._tasks[job_id] = task
        task.add_done_callback(lambda _: self._tasks.pop(job_id, None))
        return job_id

    def cancel(self, session: Session, job: DiagnosisJob) -> JobStatus:
        if job.status in ACTIVE:
            job.status = "cancelled"
            job.updated_at = datetime.utcnow()
            session.commit()
            task = self._tasks.get(job.id)
            if task:
                task.cancel()
        return status_of(job)

    async def shutdown(self):
        tasks = list(self._tasks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def _run(self, bind, job_id: str, prompt: str):
        async with self._slots:
            with Session(bind, expire_on_commit=False) as db:
                job = db.get(DiagnosisJob, job_id)
                if job.status != "queued":
                    return

                def progress(total: int, done: int, failed: int):
                    job.total, job.done, job.failed = total, done, failed
                    job.updated_at = datetime.utcnow()
                    db.commit()

                job.status = "running"
                progress(0, 0, 0)
                try:
                    if job.kind == "batch":
                        result = await diagnosis_service.diagnose_pending(
                            db, job.module, prompt, progress=progress,
                        )
                    else:
                        result = await report_service.generate_report(
                            db, job.module, prompt, multi=True, progress=progress,
                        )
                    job.result_json = json.dumps(result, ensure_ascii=False)
                    job.status = "succeeded"
                    job.updated_at = datetime.utcnow()
                    db.commit()
                except Exception as exc:
                    db.rollback()
                    logger.warning("诊断任务 %s 失败 (%s)", job_id, type(exc).__name__)
                    job.status = "failed"
                    job.updated_at = datetime.utcnow()
                    if isinstance(exc, (agent_service.InvalidDiagnosisError, report_service.NoSamplesError)):
                        job.error = str(exc)
                    else:
                        job.error = safe_error_message(exc)
                    db.commit()
