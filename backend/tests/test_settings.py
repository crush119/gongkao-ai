"""配置测试仅通过注入的内存数据库及模拟模型调用。"""
from unittest.mock import AsyncMock

import pytest
from cryptography.fernet import Fernet
from sqlmodel import Session, select

from app.core.config import Settings, settings
from app.db import session
from app.db.models import ModelConfig
from app.services import config_service
from app.services.llm_client import llm_client

PRIMARY = "/api/settings"
MODELS = PRIMARY + "/model-configs"
KEY = "sk-private-test-key"
MODEL = {"name": "测试", "base_url": "https://llm.example/v1", "api_key": KEY, "model_name": "m1"}


def test_default_frontend_origins(monkeypatch):
    monkeypatch.delenv("FRONTEND_ORIGIN", raising=False)
    assert set(Settings(_env_file=None).cors_origins) == {
        f"http://{host}:{port}"
        for host in ("localhost", "127.0.0.1")
        for port in (3000, 3001)
    }


def test_primary_is_separate_from_pool_and_uses_env(client, monkeypatch):
    monkeypatch.setattr(settings, "NEWAPI_API_KEY", KEY)
    initial = client.get(PRIMARY)
    assert KEY not in initial.text
    assert initial.json()["key_configured"] and initial.json()["source"] == "env"
    saved = client.put(PRIMARY, json={"model_name": "second", "api_key": "short"})
    assert saved.json()["source"] == "db" and saved.json()["key_masked"] == "****"
    assert client.get(MODELS).json() == []
    with Session(session.engine) as db:
        row = db.exec(select(ModelConfig)).one()
        assert row.is_primary and config_service.get_model_configs_for_llm(db) == []
        target = f"{MODELS}/{row.id}"
    assert client.put(target, json={"model_name": "x"}).status_code == 404
    assert client.delete(target).status_code == 404
    assert client.post(target + "/test").status_code == 404
    assert client.put(PRIMARY, json={"model_name": "", "api_key": ""}).json() == initial.json()


def test_multi_model_crud_and_judge(client):
    first, second = [client.post(MODELS, json={**MODEL, "is_judge": True}) for _ in range(2)]
    assert KEY not in first.text and first.json()["key_masked"].endswith("-key")
    items = client.get(MODELS).json()
    assert [item["is_judge"] for item in items] == [False, True]
    url = f"{MODELS}/{second.json()['id']}"
    assert not client.put(url, json={"enabled": False}).json()["enabled"]
    with Session(session.engine) as db:
        enabled = config_service.get_model_configs_for_llm(db)
        assert [cfg.id for cfg in enabled] == [first.json()["id"]]
        assert enabled[0].api_key == KEY and KEY not in repr(enabled[0])
    assert client.delete(url).json() == {"ok": True}
    assert client.delete(url).status_code == 404


def test_fernet_encrypts_existing_and_new_keys(client, monkeypatch):
    client.put(PRIMARY, json={"api_key": KEY})
    monkeypatch.setattr(settings, "API_KEY_ENCRYPTION_KEY", Fernet.generate_key().decode())
    with Session(session.engine) as db:
        config_service.encrypt_existing_keys(db)
        encrypted = db.exec(select(ModelConfig)).one().api_key
        assert KEY not in encrypted and config_service.get_effective_config(db).api_key == KEY
        config_service.encrypt_existing_keys(db)
        assert db.exec(select(ModelConfig)).one().api_key == encrypted
    created = client.post(MODELS, json=MODEL).json()
    with Session(session.engine) as db:
        row = db.get(ModelConfig, created["id"])
        assert KEY not in row.api_key and created["key_masked"].endswith("-key")
        assert config_service.get_model_configs_for_llm(db)[0].api_key == KEY
        monkeypatch.setattr(settings, "API_KEY_ENCRYPTION_KEY", Fernet.generate_key().decode())
        with pytest.raises(RuntimeError, match="API_KEY_ENCRYPTION_KEY"):
            config_service.encrypt_existing_keys(db)


def test_legacy_key_can_be_upgraded_even_if_invalid_for_new_requests(client, monkeypatch):
    legacy = "旧占位符"
    with Session(session.engine) as db:
        db.add(ModelConfig(name="old", base_url="", api_key=legacy, model_name="m", is_primary=True))
        db.commit()
        config_service.encrypt_existing_keys(db)
        monkeypatch.setattr(settings, "API_KEY_ENCRYPTION_KEY", Fernet.generate_key().decode())
        config_service.encrypt_existing_keys(db)
        assert config_service.get_effective_config(db).api_key == legacy
    assert client.put(PRIMARY, json={"api_key": legacy}).status_code == 422


@pytest.mark.parametrize("url", [
    "file:///tmp", "http://localhost/v1", "https://127.0.0.1:3000",
    "https://[::1]/v1", "http://a:b@example.org", "https://example.org?token=private",
])
def test_model_endpoint_validation(client, url):
    assert client.put(PRIMARY, json={"base_url": url}).status_code == 422
    assert client.post(MODELS, json={**MODEL, "base_url": url}).status_code == 422


def test_local_override_and_origin_change(client, monkeypatch):
    monkeypatch.setattr(settings, "NEWAPI_API_KEY", KEY)
    monkeypatch.setattr(settings, "LLM_ALLOWED_HOSTS", "localhost")
    local = {"base_url": "http://localhost:3000/v1"}
    assert not client.put(PRIMARY, json=local).json()["key_configured"]
    assert client.put(PRIMARY, json={"api_key": KEY}).json()["key_configured"]
    assert client.put(PRIMARY, json={"base_url": MODEL["base_url"]}).status_code == 422
    assert client.get(PRIMARY).json()["base_url"] == local["base_url"]
    assert client.put(PRIMARY, json={"base_url": "", "api_key": ""}).json()["source"] == "env"


def test_connection_and_list_do_not_leak_errors(client, monkeypatch):
    chat = AsyncMock(return_value="正常")
    models = AsyncMock(side_effect=RuntimeError(KEY))
    monkeypatch.setattr(llm_client, "chat", chat)
    monkeypatch.setattr(llm_client, "list_models", models)
    assert not client.post(PRIMARY + "/test").json()["ok"]
    chat.assert_not_called()
    client.put(PRIMARY, json={"api_key": KEY, "model_name": "main"})
    assert client.post(PRIMARY + "/test").json()["model_used"] == "main"
    row = client.post(MODELS, json=MODEL).json()
    assert client.post(f"{MODELS}/{row['id']}/test").json()["model_used"] == MODEL["model_name"]
    assert chat.await_count == 2
    result = client.post(PRIMARY + "/models")
    assert not result.json()["ok"] and KEY not in result.text
