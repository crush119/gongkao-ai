"""模拟模型原始回复，覆盖解析、报告保存与多模型综合。"""
import asyncio
import json
from unittest.mock import AsyncMock

import pytest
from sqlmodel import Session

from app.db import session
from app.db.models import Diagnosis
from app.services import agent_service, config_service


MODULE = {"module": "数量关系"}
REPORT = {
    **MODULE,
    "knowledge_point": "工程问题",
    "error_reason": "漏算",
    "correct_reasoning": "先求效率",
    "core_concept": "工作量",
    "shortcut_skills": "赋值法",
    "action_advice": "复习工程问题",
}


@pytest.fixture
def model(monkeypatch):
    llm = AsyncMock()
    llm.chat.return_value = json.dumps(REPORT)
    monkeypatch.setattr(agent_service, "llm_client", llm)
    return llm


@pytest.mark.parametrize("invalid", [
    "", "回复被截断", '{"module":', "{}", "[]",
    json.dumps({**REPORT, "knowledge_point": "  "}),
    json.dumps({**REPORT, "error_reason": ["漏算"]}),
])
def test_bad_reply_preserves_saved_report(client, model, invalid):
    first = client.post("/api/questions", json={**MODULE, "content": "题目"}).json()
    assert first["diagnosis"]["knowledge_point"] == REPORT["knowledge_point"]

    model.chat.return_value = invalid
    response = client.post("/api/agent/diagnose", json={"question_id": first["id"]})
    assert response.status_code == 502
    saved = client.get(f"/api/questions/{first['id']}").json()
    assert saved["diagnosis"] == first["diagnosis"]
    assert saved["knowledge_tag"] == first["knowledge_tag"]


def test_batch_retries_failed_and_legacy_empty_reports(client, model):
    first, second = [
        client.post("/api/questions?auto_diagnose=false", json={**MODULE, "content": q}).json()
        for q in ["旧空报告", "新题目"]
    ]
    with Session(session.engine) as db:
        db.add(Diagnosis(question_id=first["id"], module=MODULE["module"], error_reason=""))
        db.commit()
    url = "/api/agent/batch-diagnose"
    model.chat.return_value = "{}"
    assert client.post(url, json=MODULE).json() == {"total": 2, "diagnosed": 0, "failed": 2}
    assert client.get(f"/api/questions/{second['id']}").json()["diagnosis"] is None
    model.chat.return_value = "```json\n" + json.dumps(REPORT) + "\n```"
    assert client.post(url, json=MODULE).json() == {"total": 2, "diagnosed": 2, "failed": 0}
    assert client.post(url, json=MODULE).json() == {"total": 0, "diagnosed": 0, "failed": 0}


def test_module_requires_valid_report_and_shows_sample_size(client, model):
    for n in range(4):
        client.post("/api/questions?auto_diagnose=false", json={**MODULE, "content": str(n)})
    model.chat.return_value = '{"summary":"   "}'
    response = client.post("/api/agent/module-diagnose", json=MODULE)
    assert response.status_code == 502
    _, system, prompt = model.chat.call_args.args
    assert "不得推断正确率" in system
    assert "错题总数：4" in prompt and "展示样题数：2" in prompt


@pytest.fixture
def multi(client, monkeypatch):
    client.post("/api/questions?auto_diagnose=false", json={**MODULE, "content": "题目"})
    configs = [
        config_service.ModelConfigForLLM(i, "同名", "", "", f"model-{i}", i == 2)
        for i in (1, 2)
    ]
    monkeypatch.setattr(config_service, "get_model_configs_for_llm", lambda session: configs)
    return lambda: client.post("/api/agent/multi-model-diagnose", json=MODULE)


@pytest.mark.parametrize("judge_response", [None, "{}", '{"summary":"联合分析"}'])
def test_duplicate_names_and_judge_fallback(multi, model, judge_response):
    def chat(cfg, system, prompt, **kwargs):
        if system == agent_service.MULTI_MODEL_JUDGE_SYSTEM:
            if judge_response is None:
                raise TimeoutError()
            return judge_response
        return json.dumps({"summary": cfg.model_name, "model_name": "忽略模型返回的元数据"})

    model.chat_with_config.side_effect = chat
    response = multi()
    assert response.status_code == 200
    result = response.json()
    assert model.chat_with_config.call_count == 3
    assert [r["model_name"] for r in result["individual_results"]] == ["model-1", "model-2"]
    if judge_response and "联合分析" in judge_response:
        assert result["judge_model"] == "同名"
        assert result["model_used"] == "model-2"
        assert result["summary"] == "联合分析"
    else:
        assert result["judge_model"] is None
        assert result["model_used"] == result["summary"] == "model-1"


def test_failed_workers_do_not_generate_a_report(multi, model):
    model.chat_with_config.return_value = "not json"
    assert multi().status_code == 502
    assert model.chat_with_config.call_count == 2


def test_one_worker_succeeds_without_judging(multi, model):
    def chat(cfg, *args, **kwargs):
        return "{}" if cfg.id == 1 else '{"summary":"分析结果"}'

    model.chat_with_config.side_effect = chat
    response = multi()
    assert response.status_code == 200
    data = response.json()
    assert model.chat_with_config.call_count == 2
    assert data["model_used"] == "model-2"
    assert data["judge_model"] is None
    assert data["individual_results"][0]["error"]


def test_weakness_preserves_missing_time_and_handles_invalid_report(model):
    model.chat_json.return_value = {}
    cfg = config_service.EffectiveConfig("", "", "offline", False, "env")
    result = asyncio.run(agent_service.summarize_weakness([{**MODULE, "avg_time": None}], cfg=cfg))
    _, system, prompt = model.chat_json.call_args.args
    assert "avg_time 为 null" in system
    assert '"avg_time": null' in prompt
    assert result["weakest_modules"] == [MODULE["module"]]
    assert "暂无法生成" in result["summary"]
