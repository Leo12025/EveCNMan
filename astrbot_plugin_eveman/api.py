"""eveMan HTTP API 客户端：只依赖 aiohttp，负责登录、JWT 缓存和统一错误处理。"""

from __future__ import annotations

import asyncio
import json
from typing import Any

import aiohttp

__all__ = ["EvemanAPI", "EvemanError", "EvemanAuthError"]


class EvemanError(RuntimeError):
    """eveMan 请求失败。"""


class EvemanAuthError(EvemanError):
    """认证失败或 Token 过期。"""


class EvemanAPI:
    def __init__(
        self,
        base_url: str,
        username: str = "",
        password: str = "",
        *,
        token: str = "",
        timeout: float = 15.0,
    ) -> None:
        self.base_url = (base_url or "").rstrip("/")
        if self.base_url.endswith("/api"):
            self.base_url = self.base_url[: -len("/api")]
        self.username = username
        self.password = password
        self.timeout = float(timeout or 15)
        self._token: str | None = token or None
        self.lock_token = bool(token)
        self._session: aiohttp.ClientSession | None = None
        self._login_lock = asyncio.Lock()

    @property
    def token(self) -> str | None:
        return self._token

    def use_token(self, token: str) -> None:
        """切换为用户自己的 Token（该模式不会用服务账号自动重新登录）。"""
        self._token = token or None
        self.lock_token = bool(token)

    def _url(self, path: str) -> str:
        return f"{self.base_url}/api/{str(path).lstrip('/')}"

    async def _get_session(self) -> aiohttp.ClientSession:
        if self._session is None or getattr(self._session, "closed", True):
            self._session = aiohttp.ClientSession(
                timeout=aiohttp.ClientTimeout(total=self.timeout)
            )
        return self._session

    async def close(self) -> None:
        session = self._session
        if session is not None and not session.closed:
            await session.close()
        self._session = None

    @staticmethod
    def _format_error(status: int, text: str) -> str:
        try:
            payload = json.loads(text)
            if isinstance(payload, dict):
                for key in ("message", "error", "msg", "detail"):
                    if payload.get(key):
                        return f"eveMan 返回 {status}：{payload[key]}"
        except (ValueError, TypeError):
            pass
        snippet = (text or "").strip().replace("\n", " ")[:180]
        return f"eveMan 返回 {status}：{snippet or '无错误详情'}"

    async def ensure_token(self, force: bool = False) -> str:
        if self._token and not force:
            return self._token
        if not self.username or not self.password:
            raise EvemanError("未配置 eveMan 服务账号用户名/密码，且未提供有效 Token")
        async with self._login_lock:
            if self._token and not force:
                return self._token
            payload = await self._raw_request(
                "POST",
                "auth/login",
                body={"username": self.username, "password": self.password},
            )
            if not isinstance(payload, dict) or not payload.get("token"):
                raise EvemanError("eveMan 登录响应缺少 token 字段")
            self._token = str(payload["token"])
            return self._token

    async def login(self, username: str, password: str) -> dict[str, Any]:
        """用指定账号登录，返回 {token, user}；不改变当前客户端的 Token。"""
        payload = await self._raw_request(
            "POST", "auth/login", body={"username": username, "password": password}
        )
        if not isinstance(payload, dict) or not payload.get("token"):
            raise EvemanError("登录失败：响应缺少 token 字段")
        return payload

    async def _raw_request(
        self,
        method: str,
        path: str,
        *,
        params: dict | None = None,
        body: dict | list | None = None,
        token: str | None = None,
        raw: bool = False,
    ):
        session = await self._get_session()
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            async with session.request(
                method.upper(),
                self._url(path),
                params=params,
                json=body,
                headers=headers,
            ) as resp:
                status = resp.status
                text = await resp.text()
        except asyncio.TimeoutError as exc:
            raise EvemanError("请求 eveMan 超时，请检查网络或服务状态") from exc
        except aiohttp.ClientError as exc:
            raise EvemanError(f"无法连接 eveMan（{self.base_url}）：{exc}") from exc

        if status == 401:
            raise EvemanAuthError("eveMan 认证失败或 Token 已过期")
        if not 200 <= status < 300:
            raise EvemanError(self._format_error(status, text))
        if raw:
            return text
        if not text.strip():
            return None
        try:
            return json.loads(text)
        except (ValueError, TypeError):
            return text

    async def request(
        self,
        method: str,
        path: str,
        *,
        params: dict | None = None,
        body: dict | list | None = None,
        token: str | None = None,
        raw: bool = False,
        retry_auth: bool = True,
    ):
        """调用 eveMan API；未传 token 时自动使用服务账号并在 401 后重登一次。"""
        if token is None:
            await self.ensure_token()
            token = self._token
        try:
            return await self._raw_request(
                method, path, params=params, body=body, token=token, raw=raw
            )
        except EvemanAuthError:
            if self.lock_token or not retry_auth:
                raise
            await self.ensure_token(force=True)
            return await self.request(
                method,
                path,
                params=params,
                body=body,
                raw=raw,
                retry_auth=False,
            )

    async def get(self, path: str, **kwargs):
        return await self.request("GET", path, **kwargs)

    async def post(self, path: str, **kwargs):
        return await self.request("POST", path, **kwargs)

    async def put(self, path: str, **kwargs):
        return await self.request("PUT", path, **kwargs)

    async def delete(self, path: str, **kwargs):
        return await self.request("DELETE", path, **kwargs)
