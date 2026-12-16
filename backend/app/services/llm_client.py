"""复用异步连接池调用 OpenAI 兼容服务。"""
from __future__ import annotations

import asyncio
import json
from typing import Any, Union

import httpcore
import httpx

from app.core.config import settings
from app.services.config_service import EffectiveConfig, ModelConfigForLLM
from app.services.model_security import InvalidConfig, ModelTransport, validate_base_url

Config = Union[EffectiveConfig, ModelConfigForLLM]


def safe_error_message(exc: Exception) -> str:
    """不把请求地址、密钥、模型原始响应或内部异常参数返回给用户。"""
    if isinstance(exc, InvalidConfig):
        return str(exc)
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        hint = {
            401: "请检查 API Key", 403: "请检查模型访问权限",
            404: "请检查模型地址和名称", 429: "请求过于频繁，请稍后重试",
        }.get(status, "请稍后重试或检查模型配置")
        return f"模型服务返回 HTTP {status}，{hint}"
    if isinstance(exc, (httpx.TimeoutException, httpcore.TimeoutException, asyncio.TimeoutError, TimeoutError)):
        return "模型服务响应超时"
    if isinstance(exc, (httpx.RequestError, httpcore.NetworkError, OSError)):
        return "无法连接模型服务，请检查地址与网络"
    return "模型调用失败或响应格式不正确"


def _ensure_v1(base_url: str) -> str:
    url = validate_base_url(base_url)
    return url if url.endswith("/v1") else f"{url}/v1"


def _format_unsupported(response: httpx.Response) -> bool:
    if response.status_code not in (400, 422):
        return False
    try:
        body = response.json()
    except ValueError:
        body = None
    error = body.get("error") if isinstance(body, dict) else None
    if isinstance(error, dict) and error.get("param") == "response_format":
        return True
    reason = response.text.lower()
    return "response_format" in reason and any(
        word in reason for word in (
            "not supported", "unsupported", "does not support", "unknown", "unrecognized",
            "invalid", "not permitted", "not allowed", "不支持", "无效",
        )
    )


async def _read_chat(response: httpx.Response) -> str:
    # 部分兼容服务忽略 stream=true，直接返回一个完整的 JSON 响应。
    if "application/json" in response.headers.get("content-type", "").lower():
        await response.aread()
        content = response.json()["choices"][0]["message"]["content"]
    else:
        parts = []
        async for line in response.aiter_lines():
            if not line.startswith("data:"):
                continue
            text = line[5:].strip()
            if text == "[DONE]":
                break
            if not text:
                continue
            chunk = json.loads(text)
            if "error" in chunk:
                raise ValueError("模型流式响应异常")
            if choices := chunk.get("choices"):
                delta = choices[0].get("delta") or {}
                if delta.get("content"):
                    parts.append(delta["content"])
        content = "".join(parts)
    if not isinstance(content, str) or not content.strip():
        raise ValueError("模型返回内容为空")
    return content


class LLMClient:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self._transport = transport
        self._http: httpx.AsyncClient | None = None
        self._slots: asyncio.Semaphore | None = None

    def _open(self) -> None:
        if self._http is None:
            self._slots = asyncio.Semaphore(settings.LLM_MAX_CONCURRENCY)
            self._http = httpx.AsyncClient(
                transport=self._transport or ModelTransport(), follow_redirects=False, trust_env=False,
            )

    async def aclose(self) -> None:
        if self._http is not None:
            await self._http.aclose()
            self._http = None
            self._slots = None

    async def _send(self, url: httpx.URL, api_key: str, payload: dict | None, timeout: float):
        async with self._http.stream(
            "POST" if payload is not None else "GET", url,
            headers={"Authorization": f"Bearer {api_key}"}, json=payload, timeout=timeout,
        ) as response:
            if not response.is_success:
                await response.aread()
                response.raise_for_status()
            if payload is not None:
                return await _read_chat(response)
            await response.aread()
            return response.json()

    async def _request(self, config: Config, path: str, payload: dict | None, timeout: float):
        if not config.api_key or config.api_key.startswith("sk-your-key"):
            raise InvalidConfig("请先配置 API Key")
        url = httpx.URL(f"{_ensure_v1(config.base_url)}/{path}")
        self._open()
        retries = 0
        while True:
            try:
                async with self._slots:
                    return await asyncio.wait_for(
                        self._send(url, config.api_key, payload, timeout), timeout=timeout,
                    )
            except httpx.HTTPStatusError as exc:
                status = exc.response.status_code
                if payload and "response_format" in payload and _format_unsupported(exc.response):
                    payload = {k: v for k, v in payload.items() if k != "response_format"}
                    continue
                if retries >= 2 or not (status == 429 or 500 <= status < 600):
                    raise
                await asyncio.sleep(0.5 * (2 ** retries))
                retries += 1

    async def list_models(self, config: Config) -> list[str]:
        data = await self._request(config, "models", None, min(15, settings.LLM_TIMEOUT))
        return sorted({
            row["id"] for row in data.get("data", [])
            if isinstance(row, dict) and isinstance(row.get("id"), str)
        })

    async def chat(
        self, config: Config, system_prompt: str, user_prompt: str, *,
        temperature: float = 0.3, force_json: bool = True, timeout_override: float | None = None,
    ) -> str:
        payload: dict[str, Any] = {
            "model": config.model_name, "stream": True, "temperature": temperature,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        if force_json:
            payload["response_format"] = {"type": "json_object"}
        timeout = settings.LLM_TIMEOUT if timeout_override is None else timeout_override
        return await self._request(config, "chat/completions", payload, timeout)

    async def chat_with_config(
        self, config: ModelConfigForLLM, system_prompt: str, user_prompt: str, **kwargs,
    ) -> str:
        return await self.chat(config, system_prompt, user_prompt, **kwargs)

    async def chat_json(
        self, config: Config, system_prompt: str, user_prompt: str, *, temperature: float = 0.3,
    ) -> dict[str, Any]:
        raw = await self.chat(config, system_prompt, user_prompt, temperature=temperature)
        return _extract_json(raw)


def _extract_json(text: str) -> dict[str, Any]:
    """从模型回复中鲁棒地提取 JSON 对象（dict）。"""
    text = text.strip()

    # 去除 markdown 代码块围栏
    if text.startswith("```"):
        text = text.split("```", 2)
        # 形如 ["", "json\n{...}\n", ""]
        if len(text) >= 2:
            block = text[1]
            if block.startswith("json"):
                block = block[len("json"):]
            text = block.strip()
        else:
            text = "".join(text)

    try:
        result = json.loads(text)
    except json.JSONDecodeError:
        # 尝试截取第一个 { 到最后一个 } 之间的内容
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            result = json.loads(text[start : end + 1])
        else:
            raise

    # 如果 LLM 返回了 list，取第一个 dict 元素；否则包装为空 dict
    if isinstance(result, list):
        for item in result:
            if isinstance(item, dict):
                return item
        return {}
    if not isinstance(result, dict):
        return {}
    return result


# 单例，供服务层直接引用
llm_client = LLMClient()
