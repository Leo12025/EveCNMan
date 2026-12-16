"""后台定时推送：预警增量、日报周报、ESI 状态变化。"""

from __future__ import annotations

import asyncio
import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from astrbot.api import logger
from astrbot.api.event import MessageChain

from .charts import chart_for_report
from .render import as_list, clip, pick, render_killboard, render_overview, render_taxes
from .reports import (
    REPORT_HAS_CURSOR,
    REPORT_KINDS,
    build_report,
    resolve_org,
)

ALERT_KINDS = {"structure", "visitor", "esi", "skills", "killboard"}
PERIODIC_KINDS = {"daily", "weekly"}
ALL_KINDS = ALERT_KINDS | PERIODIC_KINDS | REPORT_KINDS
try:
    CN_TZ = ZoneInfo("Asia/Shanghai")
except Exception:  # Windows 缺少 tzdata 时退化为固定 UTC+8
    CN_TZ = timezone(timedelta(hours=8))


class EveScheduler:
    def __init__(self, plugin) -> None:
        self.plugin = plugin
        self._task: asyncio.Task | None = None

    def _cfg(self, key: str, default: Any = None) -> Any:
        getter = getattr(self.plugin, "_cfg", None)
        if callable(getter):
            return getter(key, default)
        return self.plugin.config.get(key, default)

    def start(self) -> None:
        if self._task and not self._task.done():
            return
        if not bool(self._cfg("enable_scheduler", True)):
            return
        try:
            self._task = asyncio.create_task(self._loop(), name="eveman-scheduler")
        except RuntimeError:
            logger.debug("eveMan 调度器未在当前事件循环启动，等待下一次指令触发")
        else:
            logger.info("eveMan 定时推送已启动")

    async def stop(self) -> None:
        task = self._task
        if task and not task.done():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        self._task = None

    async def _loop(self) -> None:
        interval = max(30, int(self._cfg("poll_interval", 300) or 300))
        while True:
            try:
                await self.tick()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning(f"eveMan 定时推送异常：{exc}")
            await asyncio.sleep(interval)

    async def tick(self) -> None:
        subs = await self.plugin.store.get("subscriptions", {}) or {}
        if not subs:
            return
        state = await self.plugin.store.get("sched_state", {}) or {}
        dirty = False
        org_id = int(self._cfg("default_org_id", 0) or 0)
        limit = int(self._cfg("max_items", 8) or 8)
        for umo, cfg in list(subs.items()):
            kinds = set((cfg or {}).get("kinds") or []) if isinstance(cfg, dict) else set()
            for kind in sorted(kinds & ALL_KINDS):
                pending = dict(state)
                try:
                    if kind in PERIODIC_KINDS:
                        text = await self._periodic(kind, pending, umo)
                    elif kind in REPORT_KINDS:
                        if not org_id:
                            org_id = await resolve_org(self.plugin.api)
                        since = (
                            state.get(f"{umo}:{kind}.last_id")
                            if kind in REPORT_HAS_CURSOR
                            else None
                        )
                        text, cursor = await build_report(
                            kind,
                            self.plugin.api,
                            org_id,
                            limit,
                            since=since,
                            fuel_warning_hours=float(
                                self._cfg("fuel_warning_hours", 72) or 72
                            ),
                        )
                        if text and cursor is not None:
                            pending[f"{umo}:{kind}.last_id"] = cursor
                        elif text:
                            signature = self._signature([text])
                            if state.get(f"{umo}:{kind}.sig") == signature:
                                text = None
                            else:
                                pending[f"{umo}:{kind}.sig"] = signature
                    else:
                        text = await self._incremental(kind, pending, umo)
                except Exception as exc:
                    logger.warning(f"eveMan 推送 {kind} 生成失败：{exc}")
                    continue
                if not text:
                    continue
                if await self._send(umo, text):
                    if bool(self._cfg("send_charts", False)) and kind in ("kb", "tax", "fuel"):
                        try:
                            path = await chart_for_report(kind, self.plugin.api, limit)
                            if path:
                                await self.plugin.context.send_message(
                                    umo, MessageChain().file_image(path)
                                )
                        except Exception as exc:
                            logger.warning(f"eveMan 图表生成失败：{exc}")
                    state.update(pending)
                    dirty = True
        if dirty:
            await self.plugin.store.set("sched_state", state)

    async def _send(self, umo: str, text: str) -> bool:
        try:
            await self.plugin.context.send_message(umo, MessageChain().message(text))
            return True
        except Exception as exc:
            logger.warning(f"eveMan 主动消息发送失败（{umo}）：{exc}")
            return False

    @staticmethod
    def _signature(rows) -> str:
        blob = json.dumps(rows[:5], sort_keys=True, default=str, ensure_ascii=False)
        return hashlib.md5(blob.encode("utf-8")).hexdigest()

    async def _incremental(self, kind: str, state: dict, umo: str) -> str | None:
        api = self.plugin.api
        key = f"{umo}:{kind}"

        if kind == "structure":
            rows = as_list(await api.get("structure-alerts", params={"limit": 10}))
            last = int(state.get(f"{key}.last_id", 0) or 0)
            fresh = [
                row for row in rows
                if isinstance(row, dict) and int(pick(row, "id", default=0) or 0) > last
            ]
            if not fresh:
                return None
            state[f"{key}.last_id"] = max(
                int(pick(row, "id", default=0) or 0) for row in fresh
            )
            return "建筑预警更新：\n" + "\n".join(
                f"- {clip(pick(row, 'structureName', 'name', default='未知建筑'))} "
                f"{clip(pick(row, 'message', 'note', 'type', default=''), 60)}"
                for row in fresh[:5]
            )

        if kind == "visitor":
            rows = as_list(await api.get("visitor-alerts", params={"limit": 10}))
            last = int(state.get(f"{key}.last_id", 0) or 0)
            fresh = [
                row for row in rows
                if isinstance(row, dict) and int(pick(row, "id", default=0) or 0) > last
            ]
            if not fresh:
                return None
            state[f"{key}.last_id"] = max(
                int(pick(row, "id", default=0) or 0) for row in fresh
            )
            return "访客预警更新：\n" + "\n".join(
                f"- {clip(pick(row, 'name', 'characterName', default='未知角色'))} "
                f"{clip(pick(row, 'note', default=''), 50)}"
                for row in fresh[:5]
            )

        if kind == "killboard":
            rows = as_list(await api.get("killmails", params={"page": 1, "pageSize": 5}))
            last = int(state.get(f"{key}.last_id", 0) or 0)
            fresh = [
                row for row in rows
                if isinstance(row, dict)
                and int(pick(row, "killmailId", "id", default=0) or 0) > last
            ]
            if not fresh:
                return None
            state[f"{key}.last_id"] = max(
                int(pick(row, "killmailId", "id", default=0) or 0) for row in fresh
            )
            stats = await api.get("killmails/stats")
            return "Killboard 更新：\n" + render_killboard(stats, fresh, max_items=3)

        if kind == "esi":
            status = await api.get("esi/status")
            signature = self._signature([status] if isinstance(status, dict) else [])
            if state.get(f"{key}.sig") == signature:
                return None
            state[f"{key}.sig"] = signature
            return "ESI 状态变化：\n" + clip(
                pick(status, "status", "state", default=status), 200
            )

        if kind == "skills":
            data = await api.get("skills/queue")
            rows = as_list(data) if isinstance(data, dict) else data
            signature = self._signature(rows)
            if state.get(f"{key}.sig") == signature:
                return None
            state[f"{key}.sig"] = signature
            return "技能队列变化：\n" + clip(data, 300)
        return None

    async def _periodic(self, kind: str, state: dict, umo: str) -> str | None:
        try:
            now = datetime.now(CN_TZ)
        except Exception:  # pragma: no cover - 极旧的 tzdata 环境
            now = datetime.now(timezone(timedelta(hours=8)))
        now_hm = now.strftime("%H:%M")
        if kind == "daily":
            times = self._cfg("daily_report_times", [])
            if isinstance(times, str):
                times = [times]
            times = [str(item) for item in (times or [])]
            if not times:
                times = [f"{int(self._cfg('daily_report_hour', 9) or 0):02d}:00"]
            if now_hm not in times:
                return None
            key = f"{umo}:daily:{now.date().isoformat()}:{now_hm}"
            title = "每日战报"
        else:
            weekday = int(self._cfg("weekly_report_weekday", 0) or 0)
            report_time = str(self._cfg("weekly_report_time", "09:00") or "09:00")
            if now.weekday() != weekday or now_hm != report_time:
                return None
            year, week, _ = now.isocalendar()
            key = f"{umo}:weekly:{year}-W{week}"
            title = "每周战报"
        if state.get(key):
            return None
        api = self.plugin.api
        overview = await api.get("dashboard/overview")
        kills = await api.get("killmails/stats")
        ranking = await api.get("taxes/ranking", params={"limit": 5})
        state[key] = True
        sections = [
            title,
            render_overview(overview),
            render_killboard(kills, [], max_items=1),
            render_taxes({}, ranking, [], max_items=5),
        ]
        limit = int(self._cfg("max_items", 8) or 8)
        org_id = int(self._cfg("default_org_id", 0) or 0)
        if not org_id:
            try:
                org_id = await resolve_org(api)
            except Exception:
                org_id = 0
        for report_kind in ("kb", "fuel", "damage"):
            try:
                text, _ = await build_report(
                    report_kind,
                    api,
                    org_id,
                    limit,
                    fuel_warning_hours=float(self._cfg("fuel_warning_hours", 72) or 72),
                )
            except Exception as exc:
                logger.warning(f"eveMan 日报附加 {report_kind} 失败：{exc}")
                continue
            if text:
                sections.append(text)
        return "\n\n".join(sections)
