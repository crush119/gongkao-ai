"""跨分页筛选、聚合与诊断状态的一致性。"""
from sqlmodel import Session

from app.db import session
from app.db.models import Diagnosis

QUESTIONS = "/api/questions"
SUMMARY = QUESTIONS + "/summary"


def test_manual_knowledge_tag(client):
    payload = {"content": "手动录入", "knowledge_tag": "工程问题、效率"}
    created = client.post(QUESTIONS + "?auto_diagnose=false", json=payload).json()
    assert created["knowledge_tag"] == payload["knowledge_tag"]
    row, = client.get(QUESTIONS, params={"knowledge_tag": "效率"}).json()
    assert row["id"] == created["id"]


def test_search_and_summary(client):
    rows = [
        {"content": "甲题100%_a", "module": "言语理解与表达", "knowledge_tag": "逻辑填空、词语"},
        {"content": "乙题", "module": "言语理解", "knowledge_tag": " 逻辑填空，成语"},
        {"content": "丙题", "module": "言语理解", "knowledge_tag": "主旨,意图"},
        {"content": "丁题", "module": "言语理解", "is_correct": True},
        {"content": "戊题"},
    ]
    saved = client.post(QUESTIONS + "/sync", json={"items": rows}).json()
    ids = saved["question_ids"]
    with Session(session.engine) as db:
        db.add(Diagnosis(question_id=ids[0], knowledge_point="  "))
        db.add(Diagnosis(question_id=ids[1], correct_reasoning="思路"))
        db.commit()
    filters = {"q": "题", "knowledge_tag": "逻辑", "module": "言语理解"}
    assert client.get(QUESTIONS, params={**filters, "limit": 1, "offset": 1}).json()[0]["id"] == ids[0]
    assert client.get(QUESTIONS, params={"q": "%_A"}).json()[0]["id"] == ids[0]
    assert client.get(QUESTIONS, params={"q": "_题"}).json() == []
    for diagnosed, expected_id in [(True, ids[1]), (False, ids[0])]:
        params = {**filters, "diagnosed": diagnosed}
        match, = client.get(QUESTIONS, params=params).json()
        assert match["id"] == expected_id
        summary = client.get(SUMMARY, params=params).json()
        assert summary["total"] == 1 and summary["undiagnosed"] == int(not diagnosed)

    summary = client.get(SUMMARY).json()
    assert (summary["total"], summary["undiagnosed"]) == (4, 3)
    modules = {group["module"]: group for group in summary["modules"]}
    assert modules["未分类"]["subtypes"] == [{"sub_type": "未分类", "total": 1, "undiagnosed": 1}]
    assert modules["言语理解"] == {
        "module": "言语理解", "total": 3, "undiagnosed": 2,
        "subtypes": [
            {"sub_type": "主旨", "total": 1, "undiagnosed": 1},
            {"sub_type": "逻辑填空", "total": 2, "undiagnosed": 1},
        ],
    }
    assert client.get(SUMMARY, params={"q": "无结果"}).json() == {
        "modules": [], "total": 0, "undiagnosed": 0,
    }


def test_batch_unclassified_and_aliases(client, diagnose):
    rows = [{"content": f"错题{i}", "module": m} for i, m in enumerate([None, "", "言语理解与表达"])]
    client.post(QUESTIONS + "/sync", json={"items": rows})
    for module, count in [("未分类", 2), ("言语理解", 1)]:
        assert client.get(QUESTIONS + f"/by-module/{module}").json()["count"] == count
        result = client.post("/api/agent/batch-diagnose", json={"module": module}).json()
        assert result == {"total": count, "diagnosed": count, "failed": 0}
    assert client.get(SUMMARY).json()["undiagnosed"] == 0


def test_radar_correspondence(client):
    client.post(QUESTIONS + "/sync", json={"keypoint_stats": [
        {"name": "对应关系", "question_count": 1},
        {"name": "关联关系", "question_count": 1},
    ]})
    points = client.get("/api/analytics/radar").json()["keypoints"]
    assert {p["name"]: p["module"] for p in points} == {
        "对应关系": "判断推理", "关联关系": "言语理解",
    }
