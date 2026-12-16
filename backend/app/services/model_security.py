"""模型端点校验及数据库密钥的可选加密。"""
from __future__ import annotations

import asyncio
import socket
from ipaddress import ip_address

import httpcore
import httpx
from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings


class InvalidConfig(ValueError):
    """消息只包含可向用户展示的配置说明。"""


_PREFIX = "fernet:v1:"


def _cipher() -> Fernet:
    try:
        return Fernet(settings.API_KEY_ENCRYPTION_KEY.encode())
    except ValueError:
        raise RuntimeError("API_KEY_ENCRYPTION_KEY 缺失或格式错误，无法读取模型密钥") from None


def encrypt_key(key: str) -> str:
    if key.startswith(_PREFIX) or (key and (not key.isascii() or not key.isprintable())):
        raise InvalidConfig("API Key 格式错误")
    return migrate_key(key)


def decrypt_key(stored: str) -> str:
    if not stored.startswith(_PREFIX):
        return stored
    try:
        return _cipher().decrypt(stored[len(_PREFIX):].encode()).decode()
    except InvalidToken:
        raise RuntimeError("无法解密模型密钥，请检查 API_KEY_ENCRYPTION_KEY") from None


def migrate_key(stored: str) -> str:
    # 启动时也验证加密配置，避免将不可读的密文当成密钥传给模型。
    if stored.startswith(_PREFIX):
        decrypt_key(stored)
    elif stored and settings.API_KEY_ENCRYPTION_KEY:
        # 升级时保留旧值，输入校验仅适用于新提交的密钥。
        return _PREFIX + _cipher().encrypt(stored.encode()).decode()
    return stored


def _origin(url: httpx.URL) -> tuple:
    return url.scheme, url.raw_host, url.port


def same_origin(first: str, second: str) -> bool:
    try:
        return _origin(httpx.URL(first)) == _origin(httpx.URL(second))
    except httpx.InvalidURL:
        return False


def _trusted(url: httpx.URL) -> bool:
    hosts = {h.strip().lower() for h in settings.LLM_ALLOWED_HOSTS.split(",")}
    return url.host in hosts or same_origin(str(url), settings.NEWAPI_BASE_URL)


def _public(address: str) -> bool:
    ip = ip_address(address)
    ip = getattr(ip, "ipv4_mapped", None) or ip
    return ip.is_global and not ip.is_multicast


def validate_base_url(base_url: str) -> str:
    try:
        url = httpx.URL(base_url)
    except httpx.InvalidURL:
        raise InvalidConfig("模型地址格式错误") from None
    if (url.scheme not in ("http", "https") or not url.host or url.userinfo
            or any(c in base_url for c in "?@#\\") or "%" in url.host
            or any(c.isspace() for c in base_url)
            or (url.port is not None and not 1 <= url.port <= 65535)):
        raise InvalidConfig("请填写不带用户信息、查询参数或片段的 HTTP(S) 地址")
    if not _trusted(url):
        try:
            blocked = not _public(url.host)
        except ValueError:
            host = url.host.rstrip(".")
            blocked = host == "localhost" or host.endswith(".localhost")
        if blocked:
            raise InvalidConfig("内网模型地址需由服务端显式允许")
    return str(url).rstrip("/")


class _CheckedBackend(httpcore.AnyIOBackend):
    """仅替换 TCP 连接地址。TLS 证书校验、Host 和连接池仍使用原域名。"""

    async def connect_tcp(self, host: str, port: int, **kwargs):
        addresses = await asyncio.get_running_loop().getaddrinfo(host, port, type=socket.SOCK_STREAM)
        ips = [info[4][0] for info in addresses]
        if not ips or not all(_public(ip) for ip in ips):
            raise InvalidConfig("模型地址解析到未经允许的内网地址")
        for index, ip in enumerate(ips):
            try:
                return await super().connect_tcp(ip, port, **kwargs)
            except httpcore.ConnectError:
                if index == len(ips) - 1:
                    raise


class _ResponseStream(httpx.AsyncByteStream):
    def __init__(self, response: httpcore.Response):
        self.response = response

    def __aiter__(self):
        return self.response.aiter_stream()

    async def aclose(self):
        await self.response.aclose()


class ModelTransport(httpx.AsyncBaseTransport):
    """通过 httpcore 公开的 network_backend 参数定制 DNS 校验。"""

    def __init__(self):
        self.trusted = httpx.AsyncHTTPTransport(trust_env=False)
        self.public = httpcore.AsyncConnectionPool(network_backend=_CheckedBackend())

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if _trusted(request.url):
            return await self.trusted.handle_async_request(request)
        response = await self.public.handle_async_request(httpcore.Request(
            method=request.method, url=str(request.url), headers=request.headers.raw,
            content=request.stream, extensions=request.extensions,
        ))
        return httpx.Response(
            response.status, headers=response.headers, stream=_ResponseStream(response),
            extensions=response.extensions,
        )

    async def aclose(self):
        await self.trusted.aclose()
        await self.public.aclose()
