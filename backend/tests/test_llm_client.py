"""使用内存 transport，所有模型请求均不出网。"""
import asyncio
import json
from unittest.mock import AsyncMock, call

import httpcore
import httpx
import pytest

from app.core.config import settings
from app.services.config_service import EffectiveConfig
from app.services.llm_client import LLMClient, safe_error_message
from app.services.model_security import InvalidConfig

CFG = EffectiveConfig("https://api.openai.com", "test-key", "m", True, "db")


def success():
    return httpx.Response(200, json={"choices": [{"message": {"content": "正常"}}]})


def run_chat(handler, **options):
    async def run():
        client = LLMClient(httpx.MockTransport(handler))
        try:
            return await client.chat(CFG, "system", "user", **options)
        finally:
            await client.aclose()
    return asyncio.run(run())


@pytest.mark.parametrize("status", [400, 401, 403, 404, 422, 302])
def test_non_retryable_errors(status):
    attempts = []

    def handler(request):
        attempts.append(request)
        return httpx.Response(status, text=CFG.api_key)

    with pytest.raises(httpx.HTTPStatusError) as exc:
        run_chat(handler)
    assert len(attempts) == 1
    assert CFG.api_key not in safe_error_message(exc.value)
    assert str(status) in safe_error_message(exc.value)


def test_stream_format_fallback_and_timeout(monkeypatch):
    monkeypatch.setattr(settings, "LLM_TIMEOUT", 9.5)
    bodies = []

    def handler(request):
        assert request.url.path == "/v1/chat/completions"
        assert request.extensions["timeout"]["read"] == 9.5
        bodies.append(json.loads(request.content))
        if len(bodies) == 1:
            return httpx.Response(400, json={"error": {"message": "unsupported response_format"}})
        return httpx.Response(
            200, text='data: {"choices":[{"delta":{"content":"A"}}]}\n\n'
                      'data:{"choices":[{"delta":{"content":"B"}}]}\n\ndata: [DONE]\n\n',
        )
    assert run_chat(handler) == "AB"
    assert len(bodies) == 2
    assert bodies[0].pop("response_format") == {"type": "json_object"}
    assert bodies[0] == bodies[1] and bodies[1]["stream"]


@pytest.mark.parametrize("last_status", [200, 503])
def test_transient_errors_use_bounded_exponential_backoff(monkeypatch, last_status):
    pause = AsyncMock()
    monkeypatch.setattr(asyncio, "sleep", pause)
    statuses = iter([429, 500, last_status])

    def handler(request):
        assert "response_format" in json.loads(request.content)
        status = next(statuses)
        return success() if status == 200 else httpx.Response(status)

    if last_status == 200:
        assert run_chat(handler) == "正常"
    else:
        with pytest.raises(httpx.HTTPStatusError):
            run_chat(handler)
    assert pause.await_args_list == [call(0.5), call(1.0)]


def test_concurrency_pool_and_shutdown(monkeypatch):
    monkeypatch.setattr(settings, "LLM_MAX_CONCURRENCY", 2)
    active = peak = 0

    async def handler(request):
        nonlocal active, peak
        if request.method == "GET":
            return httpx.Response(200, json={"data": [{"id": "b"}, {"id": "a"}, {"id": "b"}]})
        active += 1
        peak = max(peak, active)
        await asyncio.sleep(0)
        active -= 1
        return success()

    client = LLMClient(httpx.MockTransport(handler))

    async def exercise():
        assert await client.list_models(CFG) == ["a", "b"]
        pool = client._http
        responses = await asyncio.gather(*(client.chat(CFG, "s", "u") for _ in range(6)))
        assert responses == ["正常"] * 6 and peak == 2
        assert client._http is pool
        await client.aclose()
        assert pool.is_closed
    asyncio.run(exercise())
    asyncio.run(exercise())


def test_denied_dns_resolution(monkeypatch):
    async def exercise():
        client = LLMClient()
        connect = AsyncMock()
        monkeypatch.setattr(httpcore.AnyIOBackend, "connect_tcp", connect)
        monkeypatch.setattr(
            asyncio.get_running_loop(), "getaddrinfo",
            AsyncMock(return_value=[(None, None, None, None, ("127.0.0.1", 443))]),
        )
        try:
            with pytest.raises(InvalidConfig):
                await client.chat(EffectiveConfig("https://custom.example", "x", "m", True, "db"), "s", "u")
        finally:
            await client.aclose()
        connect.assert_not_called()
    asyncio.run(exercise())


def test_connection_uses_checked_ip_with_original_tls_host(monkeypatch):
    async def exercise():
        client = LLMClient()
        resolve = AsyncMock(return_value=[(None, None, None, None, ("1.1.1.1", 443))])
        stream = httpcore.AsyncMockStream([
            b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n"
            b'data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n',
        ])
        stream.start_tls = AsyncMock(return_value=stream)
        connect = AsyncMock(return_value=stream)
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", resolve)
        monkeypatch.setattr(httpcore.AnyIOBackend, "connect_tcp", connect)
        try:
            cfg = EffectiveConfig("https://custom.example", "x", "m", True, "db")
            assert await client.chat(cfg, "s", "u") == "ok"
            assert resolve.await_count == 1
            assert connect.await_args.args == ("1.1.1.1", 443)
            assert stream.start_tls.await_args.kwargs["server_hostname"] == "custom.example"
        finally:
            await client.aclose()
    asyncio.run(exercise())


def test_total_stream_time_is_limited():
    async def handler(request):
        await asyncio.sleep(1)
        pytest.fail("请求没有及时取消")
    with pytest.raises(asyncio.TimeoutError):
        run_chat(handler, timeout_override=0.02)
