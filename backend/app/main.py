"""FastAPI 应用入口。"""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlmodel import Session

from app.api import agent, analytics, jobs, questions, settings_route
from app.api.errors import ErrorResponse, install_handlers, require_token
from app.core.config import settings
from app.db import session
from app.services import config_service, job_service
from app.services.llm_client import llm_client


@asynccontextmanager
async def lifespan(app: FastAPI):
    session.init_db()
    with Session(session.engine) as db:
        config_service.encrypt_existing_keys(db)
        job_service.fail_interrupted(db)
    app.state.jobs = job_service.JobRunner(settings.JOB_MAX_CONCURRENCY)
    try:
        yield
    finally:
        await app.state.jobs.shutdown()
        await llm_client.aclose()
        with Session(session.engine) as db:
            job_service.fail_interrupted(db)


app = FastAPI(
    title=settings.APP_NAME,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)

install_handlers(app)
for api in (questions, agent, analytics, settings_route, jobs):
    app.include_router(
        api.router, dependencies=[Depends(require_token)],
        responses={
            401: {"model": ErrorResponse},
            422: {"model": ErrorResponse},
            "default": {"model": ErrorResponse},
        },
    )


@app.get("/health")
def health():
    return {"status": "healthy"}
