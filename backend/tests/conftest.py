"""API 测试共用离线模型和独立的内存数据库。"""
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.db import session
from app.main import app
from app.services import agent_service


class _OfflineClient(TestClient):
    async def wait_shutdown(self):
        # Starlette 0.37 只关闭 stream_send，接收流还需要在同一事件循环中释放。
        async with self.stream_receive:
            await super().wait_shutdown()


@pytest.fixture(autouse=True)
def offline_settings(monkeypatch):
    # 离线测试不沿用开发环境中的模型、令牌或密钥。
    monkeypatch.setattr(settings, "NEWAPI_API_KEY", "")
    monkeypatch.setattr(settings, "NEWAPI_BASE_URL", "https://api.openai.com/v1")
    monkeypatch.setattr(settings, "MODEL_NAME", "gpt-4o")
    monkeypatch.setattr(settings, "API_TOKEN", "")
    monkeypatch.setattr(settings, "API_KEY_ENCRYPTION_KEY", "")
    monkeypatch.setattr(settings, "LLM_ALLOWED_HOSTS", "")


@pytest.fixture
def client(monkeypatch):
    # 启动建表与请求处理在不同线程中，必须共享同一内存连接。
    engine = session.make_engine("sqlite://")
    monkeypatch.setattr(session, "engine", engine)
    try:
        with _OfflineClient(app) as client:
            yield client
    finally:
        engine.dispose()


@pytest.fixture
def diagnose(monkeypatch):
    mock = AsyncMock(return_value={
        "module": "数量关系",
        "knowledge_point": "工程问题",
        "error_reason": "漏算",
        "correct_reasoning": "先求效率",
        "core_concept": "工作量",
        "shortcut_skills": "赋值法",
        "action_advice": "复习",
    })
    monkeypatch.setattr(agent_service, "diagnose_question", mock)
    return mock
