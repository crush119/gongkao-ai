"""插件同步、错题本和工作台的跨接口回归用例。"""
from datetime import datetime, timedelta

import pytest
from sqlalchemy import inspect, text
from sqlmodel import Session, create_engine

from app.db import session
from app.db.models import KeypointStat
from app.services.practice_service import CHINA_TZ

SYNC = "/api/questions/sync"
DASH = "/api/analytics/dashboard"
RADAR = "/api/analytics/radar"
MODULE = "/api/questions/by-module/数量关系"


@pytest.fixture
def report():
    return {
        "report_id": "fenbi:123",
        "practiced_at": datetime.now(CHINA_TZ).isoformat(),
        "items": [
            {"question_id": str(i), "content": f"题目{i}"} for i in range(2)
        ],
        "attempts": [
            {"question_id": str(i), "module": "数量关系", "is_correct": i >= 2,
             "time_spent": 12 if i % 2 else None} for i in range(10)
        ],
        "keypoint_stats": [
            {"name": "工程", "question_count": 10, "correct_count": 8, "time": 60}
        ],
    }


def test_sync_wrong_only_does_not_bias_dashboard_or_double_count(client, report):
    receipt = client.post(SYNC, json=report).json()
    assert receipt["saved"] == 2
    assert receipt["report_id"] == report["report_id"]
    assert receipt["accepted_attempts"] == 10
    assert client.post(SYNC, json=report).json()["saved"] == 0
    assert client.get(RADAR).json()["keypoints"][0]["question_count"] == 10
    d = client.get(DASH).json()
    assert (d["today_done"], d["today_wrong"], d["today_wrong_rate"]) == (10, 2, 0.2)
    assert d["notebook_wrong"] == 2
    assert d["module_stats"] == [
        dict(module="数量关系", total=10, wrong=2, avg_time=12, wrong_rate=0.2)
    ]
    assert d["trend"][-1]["wrong_rate"] == 0.2
    assert d["trend"][-2]["wrong_rate"] is None
    report["report_id"] = "fenbi:124"
    report.pop("practiced_at")
    assert client.post(SYNC, json=report).json()["saved"] == 0
    assert client.delete(MODULE).json()["deleted"] == 2
    d = client.get(DASH).json()
    assert (d["today_done"], d["total_questions"], d["undated_attempts"]) == (10, 20, 10)
    assert (d["total_wrong"], d["notebook_wrong"]) == (4, 0)


def test_timestamp_and_corrected_report(client, report):
    yesterday = datetime.now(CHINA_TZ).date() - timedelta(days=1)
    report["practiced_at"] = f"{yesterday}T16:15:00Z"
    client.post(SYNC, json=report)
    assert client.get(DASH).json()["today_done"] == 10
    report["practiced_at"] = f"{yesterday}T15:45:00Z"
    report["attempts"][1]["is_correct"] = True
    report["items"] = []
    report["keypoint_stats"][0]["correct_count"] = 9
    client.post(SYNC, json=report)
    d = client.get(DASH).json()
    assert d["today_wrong_rate"] is None
    assert d["trend"][-2]["wrong_rate"] == 0.1
    assert client.get(RADAR).json()["keypoints"][0]["accuracy"] == 0.9


def test_legacy_counters_and_unknown_denominator(client, report):
    with Session(session.engine) as db:
        db.add(KeypointStat(name="工程", question_count=3, correct_count=1, time_sum=12))
        db.commit()
    for key in ("practiced_at", "report_id", "attempts"):
        report.pop(key)
    for _ in range(2):
        assert client.post(SYNC, json=report).status_code == 200
    point, = client.get(RADAR).json()["keypoints"]
    assert (point["question_count"], point["correct_count"]) == (13, 9)
    d = client.get(DASH).json()
    assert (d["total_questions"], d["notebook_wrong"]) == (0, 2)
    assert client.get("/api/analytics/weakness").status_code == 400


def test_invalid_sync_does_not_partially_save(client, report):
    report["keypoint_stats"][0]["correct_count"] = 12
    assert client.post(SYNC, json=report).status_code == 422
    assert client.get("/api/questions").json() == []
    assert client.get(DASH).json()["total_questions"] == 0
    report["keypoint_stats"] = []
    report["attempts"].append(report["attempts"][0])
    assert client.post(SYNC, json=report).status_code == 422


def test_timeout_saved_once_and_retried_by_id(client, diagnose, report):
    diagnose.side_effect = TimeoutError()
    created = client.post("/api/questions/text", json={"text": "手动录入"}).json()
    assert created["diagnosis"] is None
    report["auto_diagnose"] = True
    result = client.post(SYNC, json=report).json()
    assert (result["saved"], result["diagnosed"], result["diagnosis_failed"]) == (2, 0, 2)
    diagnose.side_effect = None
    assert client.post("/api/agent/diagnose", json={"question_id": created["id"]}).is_success
    assert len(client.get("/api/questions").json()) == 3
    assert client.post("/api/agent/batch-diagnose", json={"module": "数量关系"}).json()["diagnosed"] == 2


def test_clear_wrong_only_preview_and_conflict(client):
    item = {"module": "数量关系"}
    rows = [{**item, "content": str(i)} for i in range(105)]
    client.post(SYNC, json={"items": rows + [
        {**item, "content": "正确", "is_correct": True}, {"content": "无模块"},
    ]})
    assert client.get(MODULE).json() == {"count": 105}
    assert client.delete(MODULE + "?expected_count=100").status_code == 409
    assert client.delete(MODULE + "?expected_count=105").json()["deleted"] == 105
    assert client.delete("/api/questions/by-module/未分类").json()["deleted"] == 1
    remaining, = client.get("/api/questions").json()
    assert remaining["is_correct"]


def test_old_schema_upgrade_keeps_records(monkeypatch):
    engine = create_engine("sqlite://")
    monkeypatch.setattr(session, "engine", engine)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE question (id INTEGER PRIMARY KEY, content TEXT)"))
        conn.execute(text("INSERT INTO question (content) VALUES ('保留')"))
        conn.execute(text("CREATE TABLE diagnosis (id INTEGER PRIMARY KEY)"))
    session.init_db()
    session.init_db()
    with engine.connect() as conn:
        assert conn.execute(text("SELECT content, sync_key FROM question")).one() == ("保留", None)
        assert "attempt" in inspect(conn).get_table_names()
        assert "correct_reasoning" in {c["name"] for c in inspect(conn).get_columns("diagnosis")}
        assert inspect(conn).get_indexes("question")[0]["unique"]
