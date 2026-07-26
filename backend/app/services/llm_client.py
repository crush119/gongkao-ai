"""LLM 客户端封装。

使用 httpx 直接调用 OpenAI 兼容接口（绕过 openai SDK，
避免某些中转平台的 Cloudflare 防火墙拦截 SDK 的 TLS 指纹）。
默认使用流式请求（stream=true），避免 Cloudflare 524 超时。
所有对大模型的调用都应经过这里，方便统一处理超时、重试与 JSON 解析。
"""
from __future__ import annotations

import json
from typing import Any

import httpx

from app.core.config import settings
from app.services.config_service import get_effective_config


def _ensure_v1(base_url: str) -> str:
    """确保 base_url 以 /v1 结尾，兼容用户只填域名的情况。"""
    url = base_url.rstrip("/")
    if not url.endswith("/v1"):
        url += "/v1"
    return url


class LLMClient:
    """对 OpenAI 兼容接口的轻量封装（直接使用 httpx，不经过 openai SDK）。

    每次调用时读取「有效配置」（优先数据库，回退 .env），
    这样在前端「设置」页改了 base_url / api_key / model 后立即生效，
    无需重启后端。
    """

    def _get_config(self) -> tuple[str, str, str]:
        """返回 (base_url, api_key, model_name)。"""
        cfg = get_effective_config()
        return _ensure_v1(cfg.base_url), cfg.api_key, cfg.model_name

    @property
    def model(self) -> str:
        """当前生效的模型名（供落库记录 model_used 用）。"""
        return get_effective_config().model_name

    def list_models(self) -> list[str]:
        """拉取 NewAPI 端可用的模型列表（OpenAI 兼容 /models 接口）。"""
        base_url, api_key, _ = self._get_config()
        url = f"{base_url}/models"
        headers = {"Authorization": f"Bearer {api_key}"}
        resp = httpx.get(url, headers=headers, timeout=15)
        resp.raise_for_status()
        data = resp.json()
        models_list = data.get("data", [])
        if isinstance(models_list, list):
            ids = [m["id"] for m in models_list if isinstance(m, dict) and "id" in m]
        else:
            ids = []
        return sorted(set(ids))

    def _chat_stream(
        self,
        url: str,
        headers: dict[str, str],
        payload: dict[str, Any],
        timeout: float,
    ) -> str:
        """使用 SSE 流式请求获取完整回复，避免 Cloudflare 524 超时。"""
        stream_payload = {**payload, "stream": True}  # 不修改原 payload
        content_parts: list[str] = []

        with httpx.stream(
            "POST", url, headers=headers, json=stream_payload, timeout=timeout
        ) as resp:
            resp.raise_for_status()
            for line in resp.iter_lines():
                # SSE 格式: data: {...}
                if not line.startswith("data: "):
                    continue
                data_str = line[len("data: "):]
                if data_str.strip() == "[DONE]":
                    break
                try:
                    chunk = json.loads(data_str)
                    delta = chunk.get("choices", [{}])[0].get("delta", {})
                    text = delta.get("content") or ""
                    if text:
                        content_parts.append(text)
                except (json.JSONDecodeError, IndexError, KeyError):
                    continue

        return "".join(content_parts)

    def _do_chat(
        self,
        base_url: str,
        api_key: str,
        model: str,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.3,
        force_json: bool = True,
        timeout_override: float | None = None,
    ) -> str:
        """核心对话逻辑（流式优先 + 多级降级）。"""
        url = f"{_ensure_v1(base_url)}/chat/completions"
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        }

        messages = [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ]

        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
        }
        if force_json:
            payload["response_format"] = {"type": "json_object"}

        timeout = timeout_override or max(settings.LLM_TIMEOUT, 300.0)

        try:
            return self._chat_stream(url, headers, payload, timeout)
        except (httpx.HTTPStatusError, httpx.RequestError):
            # 降级 1: 去掉 response_format，仍用流式
            payload_no_fmt = {
                k: v for k, v in payload.items() if k != "response_format"
            }
            try:
                return self._chat_stream(url, headers, payload_no_fmt, timeout)
            except (httpx.HTTPStatusError, httpx.RequestError):
                # 降级 2: 非流式、无 response_format
                try:
                    resp = httpx.post(
                        url, headers=headers, json=payload_no_fmt, timeout=timeout
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    return data["choices"][0]["message"]["content"] or ""
                except (httpx.HTTPStatusError, httpx.RequestError):
                    if not force_json:
                        raise
                    # 降级 3: 非流式、带 response_format
                    resp = httpx.post(
                        url, headers=headers, json=payload, timeout=timeout
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    return data["choices"][0]["message"]["content"] or ""

    def chat(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.3,
        force_json: bool = True,
        timeout_override: float | None = None,
    ) -> str:
        """使用默认配置发送对话请求。"""
        base_url, api_key, model = self._get_config()
        return self._do_chat(
            base_url, api_key, model,
            system_prompt, user_prompt,
            temperature=temperature,
            force_json=force_json,
            timeout_override=timeout_override,
        )

    def chat_with_config(
        self,
        config,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.3,
        force_json: bool = True,
        timeout_override: float | None = None,
    ) -> str:
        """使用指定的 ModelConfigForLLM 配置发送对话请求。"""
        return self._do_chat(
            config.base_url, config.api_key, config.model_name,
            system_prompt, user_prompt,
            temperature=temperature,
            force_json=force_json,
            timeout_override=timeout_override,
        )

    def chat_json(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        temperature: float = 0.3,
    ) -> dict[str, Any]:
        """发送请求并将回复解析为 JSON 对象。

        对模型可能输出的 ```json ... ``` 代码块做了容错处理。
        """
        raw = self.chat(
            system_prompt, user_prompt, temperature=temperature, force_json=True
        )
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
