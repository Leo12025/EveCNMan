"""供 eveMan 主动回调的事件推送服务（独立 aiohttp 端口）。"""

from __future__ import annotations

import asyncio

from aiohttp import web

from .render import clip


class WebhookServer:
    def __init__(self, plugin) -> None:
        self.plugin = plugin
        self._runner: web.AppRunner | None = None
        self._task: asyncio.Task | None = None

    def start(self) -> None:
        if not bool(self.plugin._cfg("webhook_enabled", False)):
            return
        if self._task and not self._task.done():
            return
        try:
            self._task = asyncio.create_task(self._run(), name="eveman-webhook")
        except RuntimeError:
            pass

    async def _run(self) -> None:
        app = web.Application()
        app.router.add_post("/eveman/event", self.handle)
        runner = web.AppRunner(app)
        self._runner = runner
        await runner.setup()
        site = web.TCPSite(
            self._runner,
            str(self.plugin._cfg("webhook_host", "127.0.0.1")),
            int(self.plugin._cfg("webhook_port", 8787) or 8787),
        )
        await site.start()

    async def stop(self) -> None:
        task = self._task
        if task and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        if self._runner:
            await self._runner.cleanup()
            self._runner = None
        self._task = None

    async def handle(self, request: web.Request) -> web.Response:
        secret = str(self.plugin._cfg("webhook_secret", "") or "")
        if secret and request.headers.get("X-EveMan-Secret", "") != secret:
            return web.json_response({"ok": False, "error": "bad secret"}, status=401)
        try:
            payload = await request.json()
        except Exception:
            return web.json_response({"ok": False, "error": "invalid json"}, status=400)
        if not isinstance(payload, dict):
            return web.json_response({"ok": False, "error": "invalid payload"}, status=400)
        text = self._format(payload)
        if text:
            await self._broadcast(text)
        return web.json_response({"ok": True})

    @staticmethod
    def _format(payload: dict) -> str:
        event = str(payload.get("type") or payload.get("event") or "event")
        title = payload.get("title") or event
        body = payload.get("message") or payload.get("body") or payload
        return f"eveMan 事件：{clip(title, 60)}\n{clip(body, 500)}"

    async def _broadcast(self, text: str) -> None:
        subs = await self.plugin.store.get("subscriptions", {}) or {}
        for umo in subs:
            try:
                await self.plugin.context.send_message(umo, self._chain(text))
            except Exception:
                pass

    @staticmethod
    def _chain(text: str):
        from astrbot.api.event import MessageChain

        return MessageChain().message(text)
