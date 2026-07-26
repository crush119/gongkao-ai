"""FastAPI 应用入口。"""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.db.session import init_db
from app.api import agent, analytics, questions, settings_route


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 启动时建表；SQLite 零配置，幂等，重复调用安全。
    init_db()
    yield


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

app.include_router(questions.router)
app.include_router(agent.router)
app.include_router(analytics.router)
app.include_router(settings_route.router)


@app.get("/health")
def health():
    return {"status": "healthy"}
