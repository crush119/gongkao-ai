"""错题录入和诊断接口的离线回归测试。"""
import json
from unittest.mock import ANY, AsyncMock

import pytest

from app.services import agent_service


def test_create_and_replace_diagnosis(client, diagnose):
    question = client.post("/api/questions", json={
        "content": "题目", "module": "资料分析", "options": {"A": "甲"},
    }).json()
    assert diagnose.call_args.args[0]["module"] == "资料分析"
    assert json.loads(question["options"]) == {"A": "甲"}
    assert question["module"] == "资料分析"
    assert question["knowledge_tag"] == "工程问题"
    assert question["error_type"] == "漏算"
    assert question["diagnosis"]["correct_reasoning"] == "先求效率"

    diagnose.return_value = dict(diagnose.return_value, correct_reasoning="修订思路")
    response = client.post("/api/agent/diagnose", json={
        "question_id": question["id"], "use_rag": False, "custom_prompt": "简答",
    })
    assert response.status_code == 200
    assert diagnose.call_args.kwargs == {"cfg": ANY, "use_rag": False, "custom_prompt": "简答"}
    saved = client.get(f"/api/questions/{question['id']}").json()
    assert saved["diagnosis"]["correct_reasoning"] == "修订思路"


def test_temporary_diagnosis_does_not_save_question(client, diagnose):
    response = client.post("/api/agent/diagnose", json={
        "content": "临时题", "options": ["甲", "乙"], "module": "判断推理",
    })
    assert response.status_code == 200
    assert response.json()["question_id"] is None
    assert json.loads(diagnose.call_args.args[0]["options"]) == ["甲", "乙"]
    assert client.get("/api/questions").json() == []


def test_failed_rediagnosis_preserves_previous_result(client, diagnose):
    question = client.post("/api/questions", json={"content": "已保存"}).json()
    diagnose.side_effect = ConnectionError()
    response = client.post("/api/agent/diagnose", json={"question_id": question["id"]})
    assert response.status_code == 502
    saved, = client.get("/api/questions").json()
    assert saved["diagnosis"] == question["diagnosis"]


def test_text_entry_without_diagnosis(client, diagnose):
    question = client.post("/api/questions/text", json={
        "text": "选择题\nＡ、甲\nB、乙\n正确答案：Ａ\n我的答案：A", "auto_diagnose": False,
    }).json()
    assert question["content"] == "选择题"
    assert json.loads(question["options"]) == {"A": "甲", "B": "乙"}
    assert question["is_correct"] is True
    assert question["diagnosis"] is None
    diagnose.assert_not_called()


def test_sync_deduplicates_questions_and_accumulates_stats(client, diagnose):
    wrong = {"text": "错题", "category": "数量关系", "is_correct": False}
    result = client.post("/api/questions/sync", json={
        "items": [wrong, wrong, {}, {"content": "对题", "is_correct": True}],
        "auto_diagnose": True,
        "keypoint_stats": [
            {"name": "工程", "question_count": 2, "correct_count": 1, "time": 30},
            {"name": "工程", "question_count": 1, "correct_count": 1, "time": 6},
        ],
    }).json()
    assert result["received"] == 4
    assert result["saved"] == len(result["question_ids"]) == 2
    assert result["skipped"] == 2
    assert result["diagnosed"] == diagnose.call_count == 1
    assert diagnose.call_args.args[0]["content"] == "错题"
    repeated = client.post("/api/questions/sync", json={"items": [wrong]}).json()
    assert repeated["skipped"] == 1
    point, = client.get("/api/analytics/radar").json()["keypoints"]
    assert (point["question_count"], point["correct_count"], point["avg_time"]) == (3, 2, 12)


def test_batch_skips_diagnosed_and_isolates_failures(client, diagnose):
    module = {"module": "数量关系"}
    client.post("/api/questions", json={**module, "content": "已诊断"})
    for content in ["失败", "成功"]:
        client.post("/api/questions?auto_diagnose=false", json={**module, "content": content})

    def partial_result(question, **kwargs):
        if question["content"] == "失败":
            raise TimeoutError()
        return diagnose.return_value

    diagnose.side_effect = partial_result
    result = client.post("/api/agent/batch-diagnose", json=module).json()
    assert result == {"total": 2, "diagnosed": 1, "failed": 1}
    rows = client.get("/api/questions").json()
    assert [q["content"] for q in rows if q["diagnosis"] is None] == ["失败"]


@pytest.mark.parametrize("endpoint, service", [
    ("module-diagnose", "diagnose_module"),
    ("multi-model-diagnose", "diagnose_module_multi"),
])
def test_module_diagnosis_filters_questions_and_maps_errors(client, monkeypatch, endpoint, service):
    body = {"module": "数量关系", "custom_prompt": "简答"}
    analyze = AsyncMock(return_value={"module": "数量关系", "total_wrong": 1})
    monkeypatch.setattr(agent_service, service, analyze)
    url = f"/api/agent/{endpoint}"
    assert client.post(url, json=body).status_code == 400
    analyze.assert_not_called()
    client.post("/api/questions/sync", json={"items": [
        {"content": "错题", "module": "数量关系"},
        {"content": "对题", "module": "数量关系", "is_correct": True},
        {"content": "其他", "module": "判断推理"},
    ]})
    assert client.post(url, json=body).status_code == 200
    assert analyze.call_args.kwargs["custom_prompt"] == "简答"
    assert [q["content"] for q in analyze.call_args.kwargs["wrong_questions"]] == ["错题"]

    analyze.side_effect = ConnectionError()
    response = client.post(url, json=body)
    assert response.status_code == 502
    assert "无法连接" in response.json()["detail"]
