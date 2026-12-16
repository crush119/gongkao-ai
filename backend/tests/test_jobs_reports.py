"""通过 HTTP 验证旧诊断入口、报告历史和异步任务。"""
import asyncio
import json
import time
from threading import Event
from unittest.mock import AsyncMock

import pytest
from sqlmodel import Session

from app.core.config import settings
from app.db import session
from app.db.models import DiagnosisJob
from app.services import agent_service, config_service

MODULE = {"module": "数量关系"}
HISTORY = "/api/agent/module-reports"


def add(client, content="样题"):
    response = client.post("/api/questions?auto_diagnose=false", json={**MODULE, "content": content})
    assert response.status_code == 200
    return response.json()["id"]


def submit(client, kind="batch"):
    response = client.post(f"/api/jobs/{kind}-diagnose", json=MODULE)
    assert response.status_code == 202
    assert response.json()["status"] == "queued"
    return "/api/jobs/" + response.json()["job_id"]


def wait_for_result(client, url):
    for _ in range(200):
        data = client.get(url).json()
        if data["status"] not in ("queued", "running"):
            return data
        time.sleep(0.01)
    pytest.fail("任务未在预期时间内结束")


def test_module_report_history(client, monkeypatch, diagnose):
    question = client.post("/api/questions", json={**MODULE, "content": "工程题"}).json()
    chat = AsyncMock(return_value='{"summary":"归纳分析"}')
    monkeypatch.setattr(agent_service.llm_client, "chat", chat)
    for kind in ("module", "multi-model"):
        response = client.post(f"/api/agent/{kind}-diagnose", json=MODULE)
        assert response.status_code == 200
        assert "漏算" in chat.call_args.args[-1]
    # 删除原题后历史仍应独立可读。
    client.delete(f"/api/questions/{question['id']}")
    page = client.get(HISTORY, params={**MODULE, "limit": 1}).json()
    assert page["total"] == 2 and len(page["items"]) == 1
    item = page["items"][0]
    assert item["kind"] == "multi" and item["question_count"] == 1 and "result" not in item
    assert client.get(HISTORY, params={"offset": 1}).json()["items"][0]["kind"] == "module"
    assert client.get(HISTORY, params={"module": "判断推理"}).json()["total"] == 0
    url = f"{HISTORY}/{item['id']}"
    assert client.get(url).json()["result"] == response.json()
    assert client.delete(url).json() == {"deleted": item["id"]}
    assert client.get(url).status_code == client.delete(url).status_code == 404
    assert client.get(HISTORY).json()["total"] == 1


def test_batch_job_partial_failure_and_sse(client, diagnose):
    add(client, "第一题")
    add(client, "第二题")
    diagnose.side_effect = [TimeoutError(), diagnose.return_value]
    url = submit(client)
    status = wait_for_result(client, url)
    assert status["status"] == "succeeded"
    assert status["progress"] == {"total": 2, "done": 2, "failed": 1}
    assert status["result"] == {"total": 2, "diagnosed": 1, "failed": 1}
    events = client.get(url + "/events")
    assert events.headers["content-type"].startswith("text/event-stream")
    assert json.loads(events.text.removeprefix("data: ")) == status
    assert client.post(url + "/cancel").json() == status
    assert wait_for_result(client, submit(client))["progress"]["total"] == 1


def test_sse_tracks_a_running_job_to_completion(client, diagnose):
    add(client)

    async def slow(*args, **kwargs):
        await asyncio.sleep(0.2)
        return diagnose.return_value

    diagnose.side_effect = slow
    url = submit(client)
    stream = client.get(url + "/events")
    states = [
        json.loads(line.removeprefix("data: "))
        for line in stream.text.splitlines() if line.startswith("data: ")
    ]
    assert states[0]["status"] == "running"
    assert states[0]["progress"] == {"total": 1, "done": 0, "failed": 0}
    assert states[-1]["status"] == "succeeded"
    assert states[-1]["result"]["diagnosed"] == 1
    assert states[-1] == client.get(url).json()


def test_multi_job_progress_and_history(client, monkeypatch):
    add(client)
    configs = [
        config_service.ModelConfigForLLM(i, "配置", "", "", f"模型{i}", False)
        for i in (1, 2)
    ]
    monkeypatch.setattr(config_service, "get_model_configs_for_llm", lambda db: configs)
    chat = AsyncMock(side_effect=[TimeoutError(), '{"summary":"有效"}'])
    monkeypatch.setattr(agent_service.llm_client, "chat_with_config", chat)
    status = wait_for_result(client, submit(client, "multi-model"))
    assert status["status"] == "succeeded"
    assert status["progress"] == {"total": 2, "done": 2, "failed": 1}
    assert status["result"]["summary"] == "有效"
    item, = client.get(HISTORY).json()["items"]
    assert client.get(f"{HISTORY}/{item['id']}").json()["result"] == status["result"]


def test_failed_job_never_creates_report(client, monkeypatch):
    status = wait_for_result(client, submit(client, "multi-model"))
    assert status["status"] == "failed" and "暂无错题" in status["error"]
    add(client)
    monkeypatch.setattr(agent_service.llm_client, "chat", AsyncMock(return_value="{}"))
    status = wait_for_result(client, submit(client, "multi-model"))
    assert status["status"] == "failed" and status["progress"]["failed"] == 1
    assert client.get(HISTORY).json()["total"] == 0


def test_cancel_queued_and_active_jobs(client, diagnose):
    add(client)
    started, stopped = Event(), Event()

    async def slow(*args, **kwargs):
        started.set()
        try:
            await asyncio.sleep(10)
        finally:
            stopped.set()

    diagnose.side_effect = slow
    active = submit(client)
    assert started.wait(2)
    assert client.get(active).json()["status"] == "running"
    more = [submit(client) for _ in range(settings.JOB_MAX_CONCURRENCY)]
    assert client.get(more[-1]).json()["status"] == "queued"
    for url in reversed([active] + more):
        assert client.post(url + "/cancel").json()["status"] == "cancelled"
    assert stopped.wait(2)
    assert client.get(active).json()["status"] == "cancelled"
    assert client.get("/api/questions").json()[0]["diagnosis"] is None


def test_interrupted_tasks_and_unknown_job(client):
    from app.services.job_service import fail_interrupted

    with Session(session.engine) as db:
        db.add(DiagnosisJob(id="pending", status="running", kind="multi", **MODULE))
        db.commit()
        fail_interrupted(db)
    assert client.get("/api/jobs/pending").json()["status"] == "failed"
    for path in ("", "/events"):
        assert client.get("/api/jobs/not-found" + path).status_code == 404
    assert client.post("/api/jobs/not-found/cancel").status_code == 404


def test_optional_auth_and_error_shape(client, monkeypatch):
    monkeypatch.setattr(settings, "API_TOKEN", "offline")
    assert client.get("/health").status_code == 200
    for path in ("/api/questions", HISTORY, "/api/jobs/missing", "/api/settings", "/api/analytics/radar"):
        res = client.get(path)
        assert res.status_code == 401 and res.json()["code"] == "UNAUTHORIZED"
        assert res.headers["www-authenticate"] == "Bearer"
    client.headers["Authorization"] = "Bearer offline"
    assert client.get("/api/questions").status_code == 200
    response = client.post("/api/settings/model-configs", json={"api_key": "never-echo-this"})
    assert response.status_code == 422
    assert "never-echo-this" not in response.text
    assert "body.base_url" in response.json()["fields"]
    assert isinstance(response.json()["detail"], str)


def test_openapi_declares_errors_and_events(client):
    paths = client.get("/openapi.json").json()["paths"]
    invalid = paths["/api/questions"]["get"]["responses"]["422"]
    assert invalid["content"]["application/json"]["schema"]["$ref"].endswith("/ErrorResponse")
    events = paths["/api/jobs/{job_id}/events"]["get"]["responses"]["200"]
    assert "text/event-stream" in events["content"]


def test_prompt_budget(monkeypatch):
    monkeypatch.setattr(settings, "MODULE_TOKEN_BUDGET", 4096)
    samples = [
        {"content": "题干" * 500, "knowledge_tag": str(i), "diagnosis": {"error_reason": "漏算"}}
        for i in range(50)
    ]
    system, prompt = agent_service._build_module_diagnose_prompts(
        "数量关系", samples, "简答" * 1000
    )
    assert len((system + prompt).encode()) <= settings.MODULE_TOKEN_BUDGET
    assert "错题总数：50" in prompt and "简答" in prompt and "漏算" in prompt
    assert f"展示样题数：{prompt.count('你选')}" in prompt
