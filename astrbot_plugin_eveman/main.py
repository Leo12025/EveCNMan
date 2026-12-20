"""eveMan 军团助手 · AstrBot 插件主入口。

指令统一为 /eve <子命令>，写操作采用「预演 + 确认令牌」两步提交。
"""

from __future__ import annotations

import asyncio
import json
import re
import time
import uuid
from typing import Any

try:
    import astrbot.api.message_components as Comp
except ImportError:  # 极旧版本可能没有富媒体组件模块
    Comp = None

from astrbot.api import AstrBotConfig, logger
from astrbot.api.event import AstrMessageEvent, filter
from astrbot.api.star import Context, Star
try:
    from astrbot.api.web import (
        error_response as _web_error,
        json_response as _web_json,
        request as _web_request,
    )
except ImportError:  # 兼容尚未提供插件 Web API 的 AstrBot 版本
    _web_error = _web_json = _web_request = None
error_response: Any = _web_error
json_response: Any = _web_json
request: Any = _web_request

from .api import EvemanAPI, EvemanError
from .charts import chart_for_report
from .crypto import decrypt_token, encrypt_token
from .render import (
    HELP_TEXT,
    as_list,
    clip,
    pick,
    render_assets,
    render_audit,
    render_auth_health,
    render_backups,
    render_character,
    render_claims,
    render_diplomacy,
    render_esi_status,
    render_fittings,
    render_fleets,
    render_insight,
    render_killboard,
    render_market,
    render_market_detail,
    render_notifications,
    render_overview,
    render_search,
    render_skills,
    render_structures,
    render_tiers,
    render_taxes,
    render_universe,
)
from .reports import REPORT_KINDS, REPORT_LABELS, build_report, resolve_org
from .scheduler import ALL_KINDS, EveScheduler
from .store import JsonStore
from .webhook import WebhookServer

PLUGIN_NAME = "astrbot_plugin_eveman"
WEB_CONFIG_KEYS = (
    "base_url", "username", "password", "service_token", "timeout",
    "enable_scheduler", "poll_interval", "daily_report_hour",
    "weekly_report_weekday", "max_items", "max_chars", "send_charts",
    "fuel_warning_hours", "market_regions", "admin_senders",
    "write_groups", "allow_private_write", "write_cooldown",
    "default_org_id", "enable_llm_tools", "command_prefix",
    "webhook_enabled", "webhook_host", "webhook_port", "webhook_secret",
    "daily_report_times", "weekly_report_time",
)

KIND_LABELS = {
    "structure": "建筑预警",
    "visitor": "访客预警",
    "daily": "每日战报",
    "weekly": "每周战报",
    "esi": "ESI 状态",
    "skills": "技能队列",
    "killboard": "击杀更新",
    **REPORT_LABELS,
}


def _button_action(name: str) -> Any:
    """AstrBot < 4.30 没有 button_action，减退化为普通方法。"""
    decorator: Any = getattr(filter, "button_action", None)
    if callable(decorator):
        return decorator(name)
    return lambda func: func


class ConfirmPrompt:
    """带交互按钮的确认提示；不支持按钮的版本/平台回退为文本令牌。"""

    def __init__(self, text: str, token: str, key: str) -> None:
        self.text = text
        self.chain: list | None = None
        if Comp is None or not hasattr(Comp, "ActionRow") or not hasattr(Comp, "Button"):
            return
        try:
            data = {"token": token, "key": key}
            style = getattr(getattr(Comp.Button, "Style", object), "PRIMARY", None)
            confirm = Comp.Button(
                id="eveman:confirm",
                label="确认",
                action=Comp.Button.CallbackAction(data=data),
            )
            if style is not None:
                confirm.style = style
            self.chain = [
                Comp.Plain(text),
                Comp.ActionRow(
                    buttons=[
                        confirm,
                        Comp.Button(
                            id="eveman:cancel",
                            label="取消",
                            action=Comp.Button.CallbackAction(data=data),
                        ),
                    ],
                    action_timeout=180,
                    fallback_text="请发送 /eve 确认 <令牌> 或 /eve 取消",
                ),
            ]
        except Exception:
            self.chain = None


class ImagePrompt:
    """需要以图片形式回复的结果。"""

    def __init__(self, path: str) -> None:
        self.path = path


class EveManPlugin(Star):
    def __init__(self, context: Context, config: AstrBotConfig) -> None:
        super().__init__(context)
        self.config = config or {}
        base = str(self._cfg("base_url", "http://127.0.0.1:3000"))
        self.api = EvemanAPI(
            base,
            str(self._cfg("username", "")),
            str(self._cfg("password", "")),
            token=str(self._cfg("service_token", "")),
            timeout=float(self._cfg("timeout", 15)),
        )
        self.store = JsonStore(getattr(self, "name", None) or "astrbot_plugin_eveman")
        self.scheduler = EveScheduler(self)
        self.webhook = WebhookServer(self)
        self._user_apis: dict[str, EvemanAPI] = {}
        self._pending: dict[str, dict[str, Any]] = {}
        self._register_web_api(context)
        self.scheduler.start()
        self.webhook.start()

    def _register_web_api(self, context: Context) -> None:
        if request is None:
            return
        try:
            context.register_web_api(
                f"/{PLUGIN_NAME}/config", self.web_config, ["GET", "POST"], "eveMan 配置"
            )
            context.register_web_api(
                f"/{PLUGIN_NAME}/subscriptions", self.web_subscriptions, ["GET"], "eveMan 订阅"
            )
            context.register_web_api(
                f"/{PLUGIN_NAME}/preview", self.web_preview, ["POST"], "eveMan 报告预览"
            )
            context.register_web_api(
                f"/{PLUGIN_NAME}/audit", self.web_audit, ["GET"], "eveMan 操作审计"
            )
        except AttributeError:
            logger.debug("当前 AstrBot 版本不支持插件 Web API，跳过 WebUI 注册")

    def _cfg(self, key: str, default: Any = None) -> Any:
        try:
            value = self.config.get(key, default)
        except AttributeError:
            value = default
        return default if value in (None, "") and default is not None else value

    async def terminate(self) -> None:
        await self.scheduler.stop()
        await self.webhook.stop()
        await self.api.close()
        for api in self._user_apis.values():
            await api.close()

    @filter.on_astrbot_loaded()
    async def on_loaded(self) -> None:
        self.scheduler.start()
        self.webhook.start()

    # ------------------------------------------------------------------ WebUI

    async def web_config(self):
        if request.method == "POST":
            payload = await request.json(default={})
            changed = False
            for key in WEB_CONFIG_KEYS:
                if key in payload:
                    self.config[key] = payload[key]
                    changed = True
            if changed:
                save = getattr(self.config, "save_config", None)
                if callable(save):
                    save()
                await self.api.close()
                self.api = EvemanAPI(
                    str(self._cfg("base_url", "http://127.0.0.1:3000")),
                    str(self._cfg("username", "")),
                    str(self._cfg("password", "")),
                    token=str(self._cfg("service_token", "")),
                    timeout=float(self._cfg("timeout", 15)),
                )
            return json_response({"saved": changed})
        return json_response(
            {
                "config": {key: self.config.get(key, "") for key in WEB_CONFIG_KEYS},
                "kinds": KIND_LABELS,
            }
        )

    async def web_subscriptions(self):
        return json_response(await self.store.get("subscriptions", {}))

    async def web_preview(self):
        payload = await request.json(default={})
        kind = str(payload.get("kind") or "kb").lower()
        if kind not in REPORT_KINDS:
            return error_response("未知报告类型", status_code=400)
        text, _ = await build_report(
            kind,
            self.api,
            int(self._cfg("default_org_id", 0) or 0),
            int(self._cfg("max_items", 8) or 8),
            fuel_warning_hours=float(self._cfg("fuel_warning_hours", 72) or 72),
        )
        return json_response({"text": text or "暂无新内容"})

    async def web_audit(self):
        return json_response(await self.store.get("write_audit", []))

    # ------------------------------------------------------------------ 工具方法

    def _argv(self, event: AstrMessageEvent) -> list[str]:
        text = (event.message_str or "").strip()
        prefixes = str(self._cfg("command_prefix", "/!！") or "/")
        text = re.sub(rf"^[{re.escape(prefixes)}]", "", text).strip()
        text = re.sub(r"^(eveman|eve)\s*", "", text, flags=re.IGNORECASE).strip()
        return text.split() if text else []

    @staticmethod
    def _sender(event: AstrMessageEvent) -> str:
        return str(event.get_sender_id())

    def _session_key(self, event: AstrMessageEvent) -> str:
        """确认令牌与向导按「发送者 + 会话」隔离，避免跨群串扰。"""
        return f"{self._sender(event)}|{getattr(event, 'unified_msg_origin', '')}"

    def _user_api(self, sender: str, token: str) -> EvemanAPI:
        api = self._user_apis.get(sender)
        if api is None:
            api = EvemanAPI(
                str(self._cfg("base_url", "http://127.0.0.1:3000")),
                token=token,
                timeout=float(self._cfg("timeout", 15)),
            )
            self._user_apis[sender] = api
        elif api.token != token:
            api.use_token(token)
        return api

    async def _api_for(self, event: AstrMessageEvent) -> EvemanAPI:
        bindings = await self.store.get("bindings", {}) or {}
        binding = bindings.get(self._sender(event)) or {}
        raw_token = binding.get("token") if isinstance(binding, dict) else None
        token = decrypt_token(raw_token) if raw_token else None
        return self._user_api(self._sender(event), token) if token else self.api

    async def _can_write(self, event: AstrMessageEvent) -> bool:
        sender = self._sender(event)
        admins = {str(x) for x in (self._cfg("admin_senders", []) or [])}
        if sender in admins:
            return True
        groups = {str(x) for x in (self._cfg("write_groups", []) or [])}
        group_id = event.get_group_id()
        if groups:
            return bool(group_id and str(group_id) in groups)
        if bool(self._cfg("allow_private_write", True)) and not group_id:
            return True
        checker = getattr(event, "is_admin", None)
        if callable(checker):
            try:
                result = checker()
                if asyncio.iscoroutine(result):
                    result = await result
                return bool(result)
            except Exception:
                return False
        return False

    async def _touch_cooldown(self, event: AstrMessageEvent) -> None:
        cooldown = max(0, int(self._cfg("write_cooldown", 3) or 0))
        if not cooldown:
            return
        sender = self._sender(event)
        now = time.time()
        cooldowns = await self.store.get("cooldowns", {}) or {}
        last = float(cooldowns.get(sender, 0) or 0)
        if now - last < cooldown:
            raise EvemanError(f"操作过于频繁，请 {cooldown} 秒后再试")
        await self.store.update("cooldowns", lambda data: {**(data or {}), sender: now})

    async def _queue_confirm(
        self, event: AstrMessageEvent, action: str, payload: dict, title: str
    ) -> Any:
        if not await self._can_write(event):
            raise EvemanError("没有写操作权限：请私聊机器人，或由管理员配置白名单")
        await self._touch_cooldown(event)
        token = uuid.uuid4().hex[:6]
        self._pending[self._session_key(event)] = {
            "token": token,
            "action": action,
            "payload": payload,
            "title": title,
            "expire": time.time() + 180,
        }
        text = (
            f"{title}\n确认执行请发送：/eve 确认 {token}\n"
            f"取消请发送：/eve 取消（令牌 3 分钟内有效）"
        )
        return ConfirmPrompt(text, token, self._session_key(event))

    async def _resolve_org(self, value: str, api: EvemanAPI) -> int:
        value = str(value or "").strip()
        if value.isdigit():
            return int(value)
        if not value:
            default_id = int(self._cfg("default_org_id", 0) or 0)
            if default_id:
                return default_id
            data = await api.get("orgs", params={"managedOnly": "true"})
            rows = as_list(data)
            if not rows:
                data = await api.get("orgs")
                rows = as_list(data)
            if not rows:
                raise EvemanError("未找到可管理的组织，请用 /eve 组织列表 查看")
            return int(pick(rows[0], "id", "orgId", default=0))
        data = await api.get("orgs", params={"search": value})
        rows = [r for r in as_list(data) if isinstance(r, dict)]
        if not rows:
            data = await api.get("orgs")
            rows = as_list(data)
        matches = [
            r
            for r in rows
            if value.lower() in str(pick(r, "name", "orgName", default="")).lower()
        ]
        if not matches:
            raise EvemanError(f"找不到组织：{value}")
        if len(matches) > 1:
            raise EvemanError(
                "匹配到多个组织，请用 ID：" + "、".join(
                    f"{pick(r, 'id')}:{pick(r, 'name', default='')}" for r in matches[:5]
                )
            )
        return int(pick(matches[0], "id", "orgId", default=0))

    async def _org_type(self, org_id: int, api: EvemanAPI) -> str:
        try:
            data = await api.get(f"orgs/{org_id}")
            kind = str(pick(data, "type", default="corporation"))
        except EvemanError:
            kind = "corporation"
        return "alliance" if "alliance" in kind.lower() else "corporation"

    async def _resolve_character(self, value: str, api: EvemanAPI) -> tuple[int, str]:
        value = str(value or "").strip()
        if value.isdigit():
            cid = int(value)
            return cid, str(cid)
        data = await api.get("members", params={"search": value, "pageSize": 20})
        rows = [r for r in as_list(data) if isinstance(r, dict)]
        for row in rows:
            name = str(pick(row, "characterName", "name", default=""))
            cid = pick(row, "characterId", "id")
            if cid and value.lower() in name.lower():
                return int(cid), name
        data = await api.get("universe/global-search", params={"q": value, "limit": 8})
        for row in as_list(data):
            if not isinstance(row, dict):
                continue
            name = str(pick(row, "name", "characterName", "typeName", default=""))
            cid = pick(row, "id", "characterId")
            if cid and value.lower() in name.lower():
                return int(cid), name
        raise EvemanError(f"找不到角色：{value}")

    async def _bound_character(self, event: AstrMessageEvent, api: EvemanAPI) -> int:
        bindings = await self.store.get("bindings", {}) or {}
        binding = bindings.get(self._sender(event)) or {}
        cid = int(pick(binding, "characterId", default=0) or 0)
        if cid:
            return cid
        raise EvemanError("请先私聊发送 /eve 绑定 <用户名> <密码>，或指定角色 ID")

    @staticmethod
    def _fmt_result(data: Any) -> str:
        if data is None:
            return "完成"
        if isinstance(data, str):
            return clip(data, 300)
        try:
            return clip(json.dumps(data, ensure_ascii=False, default=str), 300)
        except (TypeError, ValueError):
            return clip(str(data), 300)

    # ------------------------------------------------------------------ 查询实现

    async def _query_text(self, kind: str, params: dict, api: EvemanAPI) -> str:
        limit = max(1, int(self._cfg("max_items", 8) or 8))
        if kind == "overview":
            return render_overview(await api.get("dashboard/overview"))

        if kind == "character":
            name = str(params.get("query") or "").strip()
            if not name:
                return "用法：/eve 角色 <名称|ID>"
            cid, label = await self._resolve_character(name, api)
            profile = await api.get(f"esi/characters/{cid}/profile")
            try:
                member = await api.get(f"members/{cid}")
            except EvemanError:
                member = None
            return render_character(profile, member)

        if kind == "skills":
            name = str(params.get("query") or "").strip()
            if not name:
                return "用法：/eve 技能 <名称|ID>"
            cid, label = await self._resolve_character(name, api)
            stats = await api.get("skills/stats", params={"characterId": cid})
            queue = await api.get("skills/queue", params={"characterId": cid})
            items = await api.get(
                "skills/my", params={"characterId": cid, "pageSize": limit}
            )
            if not (as_list(queue) or as_list(items) or (isinstance(stats, dict) and stats)):
                return f"未查询到 {label} 的技能数据：该角色可能未绑定或未授权给当前账号。"
            return f"技能 - {label}\n" + render_skills(stats, queue, items, limit)

        if kind == "assets":
            name = str(params.get("query") or "").strip()
            if not name:
                return "用法：/eve 资产 <名称|ID>"
            cid, label = await self._resolve_character(name, api)
            data = await api.get("assets/my", params={"characterId": cid, "pageSize": limit})
            if not as_list(data) and not (isinstance(data, dict) and data.get("summary")):
                return f"未查询到 {label} 的资产数据：该角色可能未绑定或未授权给当前账号。"
            return f"资产 - {label}\n" + render_assets(data, limit)

        if kind == "killboard":
            scope = str(params.get("scope") or "role")
            target = str(params.get("query") or "").strip()
            query: dict[str, Any] = {"page": 1, "pageSize": limit}
            label = "全部"
            if target:
                if scope in ("org", "军团", "corporation", "alliance"):
                    oid = await self._resolve_org(target, api)
                    query["orgId"] = oid
                    label = f"组织 {oid}"
                else:
                    cid, label = await self._resolve_character(target, api)
                    query["characterId"] = cid
            data = await api.get("killmails", params=query)
            stats_params = {
                key: query[key]
                for key in ("characterId", "orgId")
                if key in query
            }
            try:
                stats = await api.get("killmails/stats", params=stats_params)
            except EvemanError:
                stats = {}
            return f"Killboard - {label}\n" + render_killboard(stats, data, limit)

        if kind == "taxes":
            month = str(params.get("query") or "").strip()
            query: dict[str, Any] = {"page": 1, "pageSize": limit}
            if month:
                bits = month.split("-")
                if len(bits) != 2 or not bits[0].isdigit() or not bits[1].isdigit():
                    return "月份格式应为 YYYY-MM，例如 2026-01"
                query["year"] = int(bits[0])
                query["month"] = int(bits[1])
            summary = await api.get("taxes/monthly-summary")
            ranking = await api.get("taxes/ranking", params={"limit": limit})
            items = await api.get("taxes", params=query)
            return render_taxes(summary, ranking, items, limit)

        if kind == "market":
            item = str(params.get("query") or "").strip()
            if not item:
                return "用法：/eve 市场 <物品名称>"
            suggest = await api.get("universe/types/suggest", params={"q": item, "limit": 8})
            rows = as_list(suggest)
            if not rows:
                suggest = await api.get("universe/global-search", params={"q": item, "limit": 8})
                rows = as_list(suggest)
            if not rows:
                return f"没有找到物品：{item}"
            first = rows[0] if isinstance(rows[0], dict) else {}
            type_id = pick(first, "id", "typeId", "type_id")
            if not type_id:
                return f"没有找到物品：{item}"
            regions = str(self._cfg("market_regions", "10000002,10000043,10000030"))
            compare = await api.get(
                "market/compare", params={"typeId": type_id, "regions": regions}
            )
            watches = await api.get("market/watches", params={"typeId": type_id})
            name = pick(first, "name", "typeName", default=item)
            return f"市场 - {name}\n" + render_market(compare, watches, limit)

        if kind == "price":
            item = str(params.get("query") or "").strip()
            if not item:
                return "用法：/eve 价格 <物品名称> [区域ID|区域名]"
            suggest = await api.get("universe/types/suggest", params={"q": item, "limit": 8})
            rows = as_list(suggest)
            if not rows:
                suggest = await api.get("universe/global-search", params={"q": item, "limit": 8})
                rows = as_list(suggest)
            first = rows[0] if rows and isinstance(rows[0], dict) else {}
            type_id = pick(first, "id", "typeId", "type_id")
            if not type_id:
                return f"没有找到物品：{item}"
            region = str(params.get("region") or "").strip()
            region_id = 0
            if region.isdigit():
                region_id = int(region)
            elif region:
                try:
                    hierarchy = await api.get("universe/hierarchy")
                except EvemanError:
                    hierarchy = {}
                region_rows = as_list(
                    hierarchy.get("regions") if isinstance(hierarchy, dict) else hierarchy
                )
                for row in region_rows:
                    if isinstance(row, dict) and region.lower() in str(
                        pick(row, "name", default="")
                    ).lower():
                        region_id = int(pick(row, "id", default=0) or 0)
                        break
            if not region_id:
                for token in str(self._cfg("market_regions", "10000002,10000043,10000030")).split(","):
                    if token.strip().isdigit():
                        region_id = int(token.strip())
                        break
            if not region_id:
                return "未配置默认市场区域，请在插件配置中设置 market_regions 或指定区域 ID"
            detail = await api.get(
                "market/detail", params={"typeId": type_id, "regionId": region_id}
            )
            name = pick(first, "name", "typeName", default=item)
            return f"价格 - {name} · {pick(detail, 'regionName', default=region_id)}\n" + render_market_detail(detail)

        if kind == "structures":
            stats = await api.get("structures/stats")
            items = await api.get("structures", params={"pageSize": limit})
            alerts = await api.get("structure-alerts", params={"limit": limit})
            return render_structures(stats, items, alerts, limit)

        if kind == "diplomacy":
            oid = await self._resolve_org("", api)
            relations = await api.get("diplomacy", params={"orgId": oid})
            transfers = await api.get("diplomacy/transfers", params={"status": "requested"})
            return render_diplomacy(relations, transfers, limit)

        if kind == "map":
            keyword = str(params.get("query") or "").strip()
            if not keyword:
                return "用法：/eve 星图 <名称> [终点名称]"
            dest = str(params.get("dest") or "").strip()
            results = await api.get("universe/global-search", params={"q": keyword, "limit": 8})
            route = None
            if dest:
                targets = await api.get("universe/global-search", params={"q": dest, "limit": 8})
                origin_rows = as_list(results)
                dest_rows = as_list(targets)
                if origin_rows and dest_rows:
                    origin_id = pick(
                        origin_rows[0] if isinstance(origin_rows[0], dict) else {},
                        "id", "solarSystemId", "typeId",
                    )
                    dest_id = pick(
                        dest_rows[0] if isinstance(dest_rows[0], dict) else {},
                        "id", "solarSystemId", "typeId",
                    )
                    if origin_id and dest_id:
                        route_data = await api.get(
                            "universe/map/route",
                            params={"origin": origin_id, "destination": dest_id},
                        )
                        route = clip(
                            json.dumps(route_data, ensure_ascii=False, default=str), 160
                        )
            return render_universe(results, route, limit)

        if kind == "fleets":
            query: dict[str, Any] = {"orgId": await self._resolve_org(params.get("org", ""), api)}
            if params.get("status"):
                query["status"] = params["status"]
            return render_fleets(await api.get("fleets", params=query), limit)

        if kind == "srp":
            oid = await self._resolve_org(params.get("org", ""), api)
            claims = await api.get(
                "srp/claims", params={"orgId": oid, "pageSize": limit}
            )
            return render_claims(claims, limit)

        if kind == "status":
            status = await api.get("esi/status")
            logs = await api.get("esi/logs")
            text = render_esi_status(status, logs)
            try:
                health = await api.get("esi/health")
                text += "\n健康 " + clip(health, 160)
            except EvemanError:
                pass
            return text

        if kind == "alerts":
            alerts = await api.get("structure-alerts", params={"limit": limit})
            visitors = await api.get("visitor-alerts", params={"limit": limit})
            return render_notifications(alerts, visitors, limit)

        if kind == "fitting":
            name = str(params.get("query") or "").strip()
            if not name:
                return "用法：/eve 配装 <角色名称|ID> [配装ID]"
            cid, label = await self._resolve_character(name, api)
            rows = await api.get("fittings", params={"characterId": cid})
            detail = None
            if params.get("fittingId"):
                detail = await api.get(f"fittings/{params['fittingId']}")
            return f"配装 - {label}\n" + render_fittings(rows, detail, limit)

        if kind == "dogma":
            ship_id = params.get("shipTypeId")
            if not ship_id:
                return "用法：/eve 模拟 <舰船typeID> <物品ID:数量,...> [技能JSON]"
            items = []
            for token in str(params.get("items") or "").split(","):
                if not token.strip():
                    continue
                bits = token.split(":")
                if bits[0].isdigit():
                    items.append(
                        {
                            "type_id": int(bits[0]),
                            "quantity": int(bits[1]) if len(bits) > 1 and bits[1].isdigit() else 1,
                        }
                    )
            body: dict[str, Any] = {
                "shipTypeId": int(ship_id),
                "items": items,
                "skills": params.get("skills") or {},
            }
            result = await api.post("dogma/calculate", body=body)
            return "配装模拟\n" + clip(json.dumps(result, ensure_ascii=False, default=str), 700)

        if kind == "insight":
            allowed = {
                "member", "finance", "asset", "background", "coalition",
            }
            sub = str(params.get("insight") or "member").lower()
            sub = {
                "member": "member-profiles",
                "finance": "finance-audit",
                "asset": "asset-valuation",
                "background": "background-check",
                "coalition": "coalition",
            }.get(sub, "member-profiles")
            if sub not in allowed and sub not in ("member-profiles", "finance-audit", "asset-valuation", "background-check", "coalition"):
                return "未知洞察类型：" + sub
            oid = await self._resolve_org(params.get("org", ""), api)
            query = {"orgId": oid} if oid else {}
            if params.get("query"):
                query["characterId"] = params["query"]
            return render_insight(await api.get(f"esi-extra/insights/{sub}", params=query), limit)

        if kind == "search":
            keyword = str(params.get("query") or "").strip()
            if not keyword:
                return "用法：/eve 查 <关键词>"
            return render_search(await api.get("search/app", params={"q": keyword, "limit": limit}), limit)

        if kind == "tiers":
            oid = await self._resolve_org(params.get("org", ""), api)
            tiers = await api.get("members/tiers", params={"orgId": oid})
            gate = await api.get("recruits/gate", params={"orgId": oid})
            return render_tiers(tiers, gate, limit)

        if kind in ("health", "audit", "backup"):
            mapped = "auth" if kind == "health" else kind
            return await self._query_text("report", {"type": mapped}, api)

        if kind == "report":
            rtype = str(params.get("type") or "").lower()
            if rtype not in REPORT_KINDS:
                return "未知报告类型，可选：" + "、".join(sorted(REPORT_KINDS))
            org = await resolve_org(api, int(self._cfg("default_org_id", 0) or 0))
            text, _ = await build_report(
                rtype,
                api,
                org,
                limit,
                fuel_warning_hours=float(self._cfg("fuel_warning_hours", 72) or 72),
            )
            return text or f"{REPORT_LABELS[rtype]}：暂无新内容"

        return f"未知查询类型：{kind}"

    # ------------------------------------------------------------------ 指令入口

    @filter.command("eve", alias={"eveman"})
    async def eve(self, event: AstrMessageEvent):
        """eveMan 军团助手：查询、推送、舰队/SRP/财务等管理操作。"""
        self.scheduler.start()
        argv = self._argv(event)
        if not argv:
            yield event.plain_result(HELP_TEXT)
            return
        cmd, args = argv[0], argv[1:]
        handlers: dict[str, Any] = {
            "help": self.cmd_help,
            "帮助": self.cmd_help,
            "报告": self.cmd_report,
            "kb": self.cmd_kb,
            "km": self.cmd_km,
            "燃料报告": self.cmd_fuel_report,
            "受伤报告": self.cmd_damage_report,
            "配装": self.cmd_fitting,
            "模拟": self.cmd_dogma,
            "洞察": self.cmd_insight,
            "查": self.cmd_search,
            "分层": self.cmd_tiers,
            "入团门槛": self.cmd_tiers,
            "授权健康": self.cmd_health,
            "图": self.cmd_chart,
            "角色": self.cmd_character,
            "技能": self.cmd_skills,
            "资产": self.cmd_assets,
            "击杀": self.cmd_killboard,
            "税": self.cmd_taxes,
            "军税": self.cmd_taxes,
            "市场": self.cmd_market,
            "价格": self.cmd_price,
            "price": self.cmd_price,
            "建筑": self.cmd_structures,
            "外交": self.cmd_diplomacy,
            "星图": self.cmd_map,
            "总览": self.cmd_overview,
            "状态": self.cmd_status,
            "舰队": self.cmd_fleets,
            "srp": self.cmd_srp,
            "预警": self.cmd_alerts,
            "订阅": self.cmd_subscribe,
            "退订": self.cmd_unsubscribe,
            "订阅列表": self.cmd_subscriptions,
            "绑定": self.cmd_bind,
            "解绑": self.cmd_unbind,
            "身份": self.cmd_identity,
            "确认": self.cmd_confirm,
            "取消": self.cmd_cancel,
            "向导": self.cmd_wizard,
            "舰队新建": self.cmd_fleet_new,
            "舰队报名": self.cmd_fleet_signup,
            "舰队点名": self.cmd_fleet_ping,
            "srp提交": self.cmd_srp_submit,
            "srp审核": self.cmd_srp_review,
            "srp发放": self.cmd_srp_paid,
            "报销": self.cmd_expense,
            "报销审核": self.cmd_expense_review,
            "招募审核": self.cmd_recruit_review,
            "外交添加": self.cmd_diplomacy_add,
            "移交审批": self.cmd_transfer_review,
            "esi功能": self.cmd_esi_features,
            "esi列表": self.cmd_esi_features,
            "esi开关": self.cmd_esi_toggle,
            "esi邮件": self.cmd_esi_mail,
            "esi窗口": self.cmd_esi_window,
            "esi路径": self.cmd_esi_waypoint,
            "esi联系人": self.cmd_esi_contacts,
            "esi舰队": self.cmd_esi_fleet,
            "esi": self.cmd_esi_features,
        }
        if len(argv) >= 2:
            combined = f"{argv[0]} {argv[1]}".lower()
            if combined in handlers:
                cmd, args = combined, argv[2:]
        handler = handlers.get(cmd) or handlers.get(cmd.lower())
        if handler is None:
            yield event.plain_result(f"未知指令：{cmd}\n发送 /eve 帮助 查看指令列表")
            return
        try:
            result = await handler(event, args)
            if isinstance(result, ConfirmPrompt):
                if result.chain:
                    yield event.chain_result(result.chain)
                else:
                    yield event.plain_result(result.text)
            elif isinstance(result, ImagePrompt):
                yield event.image_result(result.path)
            elif isinstance(result, str) and result:
                for chunk in self._chunks(result):
                    yield event.plain_result(chunk)
        except EvemanError as exc:
            yield event.plain_result(f"eveMan 错误：{exc}")
        except Exception as exc:
            logger.exception("eveMan 指令执行失败")
            yield event.plain_result(f"执行失败：{exc}")

    async def cmd_help(self, event: AstrMessageEvent, args: list[str]) -> str:
        return HELP_TEXT

    async def cmd_report(self, event: AstrMessageEvent, args: list[str]) -> str:
        aliases = {
            "kb": "kb", "击杀战报": "kb",
            "km": "km", "击杀播报": "km",
            "燃料": "fuel", "燃料报告": "fuel",
            "受伤": "damage", "受伤报告": "damage", "损伤": "damage",
            "钱包": "wallet", "钱包报告": "wallet",
            "工业": "industry", "采矿": "industry", "工业报告": "industry",
            "市场报告": "market", "挂单": "market",
            "舰队日程": "fleet", "舰队报告": "fleet",
            "军税报告": "tax",
            "授权": "auth", "授权健康": "auth", "token": "auth",
            "审计": "audit", "写审计": "audit",
            "备份": "backup", "备份状态": "backup",
            "情报": "insight", "洞察": "insight",
        }
        requested = [aliases.get(item.lower(), item.lower()) for item in args]
        requested = [item for item in requested if item in REPORT_KINDS]
        if not requested:
            return "用法：/eve 报告 <类型...>\n类型：" + "、".join(sorted(REPORT_KINDS))
        api = await self._api_for(event)
        org = await resolve_org(api, int(self._cfg("default_org_id", 0) or 0))
        blocks = []
        for rtype in requested:
            text, _ = await build_report(
                rtype,
                api,
                org,
                int(self._cfg("max_items", 8) or 8),
                fuel_warning_hours=float(self._cfg("fuel_warning_hours", 72) or 72),
            )
            blocks.append(text or f"{REPORT_LABELS[rtype]}：暂无新内容")
        return "\n\n".join(blocks)

    async def cmd_kb(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self.cmd_report(event, ["kb"])

    async def cmd_km(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self.cmd_report(event, ["km"])

    async def cmd_fuel_report(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self.cmd_report(event, ["fuel"])

    async def cmd_damage_report(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self.cmd_report(event, ["damage"])

    async def cmd_fitting(self, event: AstrMessageEvent, args: list[str]) -> str:
        if not args:
            return "用法：/eve 配装 <角色名称|ID> [配装ID]"
        return await self._query_text(
            "fitting",
            {"query": args[0], "fittingId": args[1] if len(args) > 1 else ""},
            await self._api_for(event),
        )

    async def cmd_dogma(self, event: AstrMessageEvent, args: list[str]) -> str:
        parts = " ".join(args).split("|")
        if not parts or not parts[0].strip():
            return "用法：/eve 模拟 <舰船typeID> <物品ID:数量,...> [技能JSON]"
        params: dict[str, Any] = {
            "shipTypeId": parts[0].strip(),
            "items": parts[1].strip() if len(parts) > 1 else "",
        }
        if len(parts) > 2:
            try:
                params["skills"] = json.loads(parts[2])
            except ValueError:
                return "技能 JSON 格式错误"
        return await self._query_text("dogma", params, await self._api_for(event))

    async def cmd_insight(self, event: AstrMessageEvent, args: list[str]) -> str:
        if not args:
            return "用法：/eve 洞察 <member|finance|asset|background|coalition> [角色ID/名称]"
        return await self._query_text(
            "insight",
            {"insight": args[0], "query": " ".join(args[1:])},
            await self._api_for(event),
        )

    async def cmd_search(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("search", {"query": " ".join(args)}, await self._api_for(event))

    async def cmd_tiers(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("tiers", {"org": args[0] if args else ""}, await self._api_for(event))

    async def cmd_health(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("health", {}, await self._api_for(event))

    async def cmd_chart(self, event: AstrMessageEvent, args: list[str]) -> Any:
        kind = (args[0] if args else "kb").lower()
        if kind not in ("kb", "tax", "fuel"):
            return "用法：/eve 图 <kb|tax|fuel>"
        path = await chart_for_report(
            kind, await self._api_for(event), int(self._cfg("max_items", 8) or 8)
        )
        return ImagePrompt(path) if path else "图表生成失败：请确认已安装 Pillow 且有可用数据"

    async def cmd_character(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("character", {"query": " ".join(args)}, await self._api_for(event))

    async def cmd_skills(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("skills", {"query": " ".join(args)}, await self._api_for(event))

    async def cmd_assets(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("assets", {"query": " ".join(args)}, await self._api_for(event))

    async def cmd_killboard(self, event: AstrMessageEvent, args: list[str]) -> str:
        scope = "role"
        if args and args[0] in ("军团", "组织", "org", "corporation", "alliance"):
            scope, args = "org", args[1:]
        return await self._query_text(
            "killboard", {"scope": scope, "query": " ".join(args)}, await self._api_for(event)
        )

    async def cmd_taxes(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("taxes", {"query": " ".join(args)}, await self._api_for(event))

    async def cmd_market(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("market", {"query": " ".join(args)}, await self._api_for(event))

    async def cmd_price(self, event: AstrMessageEvent, args: list[str]) -> str:
        if not args:
            return "用法：/eve 价格 <物品名称> [区域ID|区域名]"
        region = ""
        if len(args) >= 2 and args[-1].isdigit():
            region = args[-1]
            args = args[:-1]
        return await self._query_text(
            "price", {"query": " ".join(args), "region": region}, await self._api_for(event)
        )

    async def cmd_structures(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("structures", {}, await self._api_for(event))

    async def cmd_diplomacy(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("diplomacy", {}, await self._api_for(event))

    async def cmd_map(self, event: AstrMessageEvent, args: list[str]) -> str:
        parts = " ".join(args).split("->") or []
        if len(parts) >= 2:
            params = {"query": parts[0].strip(), "dest": parts[1].strip()}
        elif len(args) >= 2:
            params = {"query": args[0], "dest": " ".join(args[1:])}
        else:
            params = {"query": " ".join(args)}
        return await self._query_text("map", params, await self._api_for(event))

    async def cmd_overview(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("overview", {}, await self._api_for(event))

    async def cmd_status(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("status", {}, await self._api_for(event))

    async def cmd_fleets(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text(
            "fleets", {"org": args[0] if args else "", "status": args[1] if len(args) > 1 else ""},
            await self._api_for(event),
        )

    async def cmd_srp(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text(
            "srp", {"org": args[0] if args else ""}, await self._api_for(event)
        )

    async def cmd_alerts(self, event: AstrMessageEvent, args: list[str]) -> str:
        return await self._query_text("alerts", {}, await self._api_for(event))

    # ------------------------------------------------------------------ 订阅与绑定

    async def cmd_subscribe(self, event: AstrMessageEvent, args: list[str]) -> str:
        kinds = [item.lower() for item in args]
        invalid = [item for item in kinds if item not in ALL_KINDS]
        if invalid:
            return f"未知订阅类型：{', '.join(invalid)}\n可选：{', '.join(sorted(ALL_KINDS))}"
        if not kinds:
            return "用法：/eve 订阅 structure visitor daily"
        umo = event.unified_msg_origin

        def updater(data):
            data = data or {}
            entry: dict[str, Any] = data.get(umo) or {"kinds": []}
            entry["kinds"] = sorted(set(entry.get("kinds") or []) | set(kinds))
            entry["group"] = event.get_group_id() or ""
            data[umo] = entry
            return data

        await self.store.update("subscriptions", updater)
        return "已订阅：" + "、".join(KIND_LABELS[k] for k in kinds) + "\n发送 /eve 订阅列表 查看当前订阅"

    async def cmd_unsubscribe(self, event: AstrMessageEvent, args: list[str]) -> str:
        umo = event.unified_msg_origin
        kinds = [item.lower() for item in args]

        def updater(data):
            data = data or {}
            entry = data.get(umo)
            if not entry:
                return data
            if kinds:
                entry["kinds"] = [k for k in entry.get("kinds", []) if k not in kinds]
            else:
                entry["kinds"] = []
            return data

        await self.store.update("subscriptions", updater)
        return "已退订：" + ("、".join(kinds) if kinds else "全部订阅")

    async def cmd_subscriptions(self, event: AstrMessageEvent, args: list[str]) -> str:
        subs = await self.store.get("subscriptions", {}) or {}
        entry = subs.get(event.unified_msg_origin) or {}
        kinds = entry.get("kinds") or []
        labels = [str(KIND_LABELS.get(str(k), str(k))) for k in kinds]
        text = "本会话订阅：" + ("、".join(labels) if labels else "无")
        return text + "\n可选类型：" + "、".join(sorted(ALL_KINDS))

    async def cmd_bind(self, event: AstrMessageEvent, args: list[str]) -> str:
        if event.get_group_id():
            return "账号绑定仅支持私聊，请私聊机器人发送该指令"
        if len(args) == 1:
            token = args[0]
            user = await self.api.get("auth/me", token=token)
            username = str(pick(user, "username", default="Token 用户"))
            event.stop_event()
        elif len(args) >= 2:
            data = await self.api.login(args[0], args[1])
            token = str(data["token"])
            raw_user = data.get("user")
            user = raw_user if isinstance(raw_user, dict) else {}
            username = args[0]
            event.stop_event()
        else:
            return "用法：/eve 绑定 <JWT Token> 或 /eve 绑定 <用户名> <密码>"
        user = user if isinstance(user, dict) else {}
        api = self._user_api(self._sender(event), token)
        accounts = await api.get("auth/accounts")
        rows = as_list(accounts) or as_list(user.get("eveAccounts"))
        char_id = int(pick(rows[0], "characterId", "id", default=0) or 0) if rows else 0

        def updater(store_data):
            store_data = store_data or {}
            store_data[self._sender(event)] = {
                "token": encrypt_token(token),
                "username": username,
                "characterId": char_id,
                "boundAt": int(time.time()),
            }
            return store_data

        await self.store.update("bindings", updater)
        return (
            f"绑定成功：{username}；"
            f"默认角色 ID：{char_id or '未绑定角色'}\n"
            "Token 仅保存在本地插件数据目录；若使用密码绑定，建议尽快修改密码。"
        )

    async def cmd_unbind(self, event: AstrMessageEvent, args: list[str]) -> str:
        sender = self._sender(event)

        def updater(data):
            data = data or {}
            data.pop(sender, None)
            return data

        await self.store.update("bindings", updater)
        self._user_apis.pop(sender, None)
        return "已解绑，后续查询将使用服务账号"

    async def cmd_identity(self, event: AstrMessageEvent, args: list[str]) -> str:
        api = await self._api_for(event)
        me = await api.get("auth/me")
        bindings = await self.store.get("bindings", {}) or {}
        binding = bindings.get(self._sender(event)) or {}
        role = pick(me, "role", default="未知")
        return (
            f"当前身份：{pick(me, 'username', default='服务账号')}（{role}）\n"
            f"默认角色 ID：{pick(binding, 'characterId', default=0)}\n"
            f"绑定状态：{'已绑定' if binding else '使用服务账号'}"
        )

    # ------------------------------------------------------------------ 写操作

    async def cmd_fleet_new(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve 舰队新建 <组织ID|名称> <标题> [| 时间 | 地点]"
        api = await self._api_for(event)
        oid = await self._resolve_org(args[0], api)
        parts = " ".join(args[1:]).split("|")
        payload: dict[str, Any] = {
            "orgId": oid,
            "orgType": await self._org_type(oid, api),
            "title": parts[0].strip(),
        }
        if len(parts) > 1 and parts[1].strip():
            payload["scheduledAt"] = parts[1].strip()
        if len(parts) > 2 and parts[2].strip():
            payload["location"] = parts[2].strip()
        return await self._queue_confirm(event, "fleet_create", payload, f"创建舰队「{payload['title']}」")

    async def cmd_fleet_signup(self, event: AstrMessageEvent, args: list[str]) -> str:
        if not args:
            return "用法：/eve 舰队报名 <舰队ID> [角色ID|名称] [定位]"
        api = await self._api_for(event)
        fleet_id = int(args[0]) if args[0].isdigit() else args[0]
        target = args[1] if len(args) > 1 else ""
        char_id = await self._resolve_character(target, api) if target else await self._bound_character(event, api)
        if isinstance(char_id, tuple):
            char_id = char_id[0]
        payload = {
            "fleetId": fleet_id,
            "characterId": int(char_id),
            "role": " ".join(args[2:]) if len(args) > 2 else "",
        }
        return await self._queue_confirm(event, "fleet_signup", payload, f"报名舰队 {fleet_id}")

    async def cmd_fleet_ping(self, event: AstrMessageEvent, args: list[str]) -> str:
        if not args:
            return "用法：/eve 舰队点名 <舰队ID> [组织ID] [渠道，逗号分隔]"
        api = await self._api_for(event)
        fleet_id = args[0]
        oid = await self._resolve_org(args[1], api) if len(args) > 1 else await self._resolve_org("", api)
        channels = args[2] if len(args) > 2 else "discord"
        payload = {"fleetId": fleet_id, "orgId": oid, "channels": channels}
        return await self._queue_confirm(event, "fleet_ping", payload, f"点名舰队 {fleet_id}")

    async def cmd_srp_submit(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 3:
            return "用法：/eve SRP提交 <组织ID|名称> <killmailID> <hash> [角色ID] [角色名]"
        if not args[1].isdigit():
            return "killmail ID 必须是数字"
        if not re.fullmatch(r"[0-9a-fA-F]{40}", args[2]):
            return "hash 必须是 40 位十六进制字符串"
        api = await self._api_for(event)
        oid = await self._resolve_org(args[0], api)
        payload: dict[str, Any] = {
            "orgId": oid,
            "orgType": await self._org_type(oid, api),
            "killmailId": int(args[1]),
            "hash": args[2],
        }
        if len(args) > 3 and args[3].isdigit():
            payload["characterId"] = int(args[3])
        if len(args) > 4:
            payload["characterName"] = " ".join(args[4:])
        return await self._queue_confirm(event, "srp_submit", payload, "提交 SRP 申请")

    async def cmd_srp_review(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve SRP审核 <申请ID> <通过|拒绝> [理由]"
        api = await self._api_for(event)
        approve = args[1] in ("通过", "approve", "yes", "true", "1")
        payload = {
            "id": args[0],
            "orgId": await self._resolve_org("", api),
            "approve": approve,
            "reason": " ".join(args[2:]),
        }
        return await self._queue_confirm(event, "srp_review", payload, f"SRP 申请 {args[0]} 审核")

    async def cmd_srp_paid(self, event: AstrMessageEvent, args: list[str]) -> str:
        if not args:
            return "用法：/eve SRP发放 <申请ID> [参考号]"
        api = await self._api_for(event)
        payload = {
            "id": args[0],
            "orgId": await self._resolve_org("", api),
            "ref": " ".join(args[1:]),
        }
        return await self._queue_confirm(event, "srp_paid", payload, f"SRP 申请 {args[0]} 标记发放")

    async def cmd_expense(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 3:
            return "用法：/eve 报销 <组织ID|名称> <金额> <标题> [| 类别 | 收款人]"
        api = await self._api_for(event)
        oid = await self._resolve_org(args[0], api)
        parts = " ".join(args[2:]).split("|")
        payload: dict[str, Any] = {
            "orgId": oid,
            "orgType": await self._org_type(oid, api),
            "amount": float(args[1]) if self._is_number(args[1]) else args[1],
            "title": parts[0].strip(),
        }
        if len(parts) > 1 and parts[1].strip():
            payload["category"] = parts[1].strip()
        if len(parts) > 2 and parts[2].strip():
            payload["payee"] = parts[2].strip()
        return await self._queue_confirm(event, "expense_create", payload, "提交报销单")

    async def cmd_expense_review(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve 报销审核 <报销ID> <通过|拒绝> [备注]"
        payload = {
            "id": args[0],
            "approve": args[1] in ("通过", "approve", "yes", "true", "1"),
            "note": " ".join(args[2:]),
        }
        return await self._queue_confirm(event, "expense_review", payload, f"报销单 {args[0]} 审核")

    async def cmd_recruit_review(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve 招募审核 <申请ID> <通过|拒绝> [组织ID|名称] [备注]"
        api = await self._api_for(event)
        oid = await self._resolve_org(args[2], api) if len(args) > 2 else await self._resolve_org("", api)
        note = " ".join(args[3:]) if len(args) > 3 else ""
        payload = {
            "id": args[0],
            "orgId": oid,
            "approve": args[1] in ("通过", "approve", "yes", "true", "1"),
            "note": note,
        }
        return await self._queue_confirm(event, "recruit_review", payload, f"招募申请 {args[0]} 审核")

    async def cmd_diplomacy_add(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 3:
            return "用法：/eve 外交添加 <组织ID|名称> <目标ID> <blue|neutral|red> [目标名称]"
        api = await self._api_for(event)
        oid = await self._resolve_org(args[0], api)
        relation = args[2] if args[2] in ("blue", "neutral", "red") else "neutral"
        payload: dict[str, Any] = {
            "orgId": oid,
            "orgType": await self._org_type(oid, api),
            "targetId": args[1],
            "relation": relation,
        }
        if len(args) > 3:
            payload["targetName"] = " ".join(args[3:])
        return await self._queue_confirm(event, "diplomacy_add", payload, "添加外交关系")

    async def cmd_transfer_review(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve 移交审批 <移交ID> <通过|拒绝> [组织ID|名称]"
        api = await self._api_for(event)
        oid = await self._resolve_org(args[2], api) if len(args) > 2 else await self._resolve_org("", api)
        payload = {
            "id": args[0],
            "orgId": oid,
            "approve": args[1] in ("通过", "approve", "yes", "true", "1"),
        }
        return await self._queue_confirm(event, "transfer_review", payload, f"移交申请 {args[0]} 审批")

    async def cmd_esi_features(self, event: AstrMessageEvent, args: list[str]) -> str:
        data = await (await self._api_for(event)).get("esi/write/features")
        rows = as_list(data)
        if not rows:
            return "暂无 ESI 写功能配置"
        return "\n".join(
            f"{pick(row, 'key', default='?')} - {pick(row, 'label', default='')}"
            f" [{'开启' if row.get('enabled') else '关闭'}]"
            for row in rows[:20]
            if isinstance(row, dict)
        )

    async def cmd_esi_toggle(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve ESI功能开关 <功能key> <on|off>（需 eveMan super_admin）"
        api = await self._api_for(event)
        me = await api.get("auth/me")
        if pick(me, "role") != "super_admin":
            return "只有 eveMan super_admin 可以切换 ESI 写功能"
        enabled = args[1].lower() in ("on", "true", "1", "开启")
        payload = {"feature": args[0], "enabled": enabled}
        return await self._queue_confirm(event, "esi_toggle", payload, f"ESI 功能 {args[0]} {'开启' if enabled else '关闭'}")

    async def cmd_esi_mail(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 4:
            return "用法：/eve ESI邮件 <角色ID> <收件人角色ID> <标题> <正文>"
        payload = {
            "characterId": int(args[0]) if args[0].isdigit() else args[0],
            "action": "send",
            "recipients": [{"recipient_id": int(args[1]), "recipient_type": "character"}],
            "subject": args[2],
            "body": " ".join(args[3:]),
        }
        return await self._queue_confirm(event, "esi_mail", payload, "发送 EVE 邮件")

    async def cmd_esi_window(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve ESI窗口 <角色ID> <information|contract|marketdetails|newmail> [目标ID]"
        payload = {
            "characterId": args[0],
            "action": "openWindow",
            "window": args[1],
            "targetId": args[2] if len(args) > 2 else None,
        }
        return await self._queue_confirm(event, "esi_window", payload, "打开游戏内窗口")

    async def cmd_esi_waypoint(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve ESI路径 <角色ID> <目标星系ID>"
        payload = {"characterId": args[0], "action": "waypoint", "destinationId": args[1]}
        return await self._queue_confirm(event, "esi_waypoint", payload, "设置游戏内路径点")

    async def cmd_esi_contacts(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 3:
            return "用法：/eve ESI联系人 <角色ID> <add|update|delete> <联系人ID逗号分隔> [声望]"
        contact_ids = []
        for item in args[2].split(","):
            if item.strip().isdigit():
                contact_ids.append(int(item.strip()))
        payload: dict[str, Any] = {
            "characterId": args[0],
            "action": args[1],
            "contactIds": contact_ids,
        }
        if len(args) > 3 and self._is_number(args[3]):
            payload["standing"] = float(args[3])
        return await self._queue_confirm(event, "esi_contacts", payload, "修改游戏内联系人")

    async def cmd_esi_fleet(self, event: AstrMessageEvent, args: list[str]) -> str:
        if len(args) < 2:
            return "用法：/eve ESI舰队 <角色ID> <动作> [参数JSON]"
        payload: dict[str, Any] = {"characterId": args[0], "action": args[1]}
        if len(args) > 2:
            try:
                extra = json.loads(" ".join(args[2:]))
                if isinstance(extra, dict):
                    payload.update(extra)
            except ValueError:
                return "参数 JSON 格式错误"
        return await self._queue_confirm(event, "esi_fleet", payload, f"ESI 舰队操作 {args[1]}")

    async def cmd_confirm(self, event: AstrMessageEvent, args: list[str]) -> str:
        key = self._session_key(event)
        pending = self._pending.get(key)
        if not pending or time.time() > pending.get("expire", 0):
            self._pending.pop(key, None)
            return "没有待确认的操作，或令牌已过期"
        if not args or args[0] != pending.get("token"):
            return "令牌不匹配，请发送 /eve 取消 后重新操作"
        self._pending.pop(key, None)
        api = await self._api_for(event)
        result = await self._execute(pending["action"], pending["payload"], api)
        await self._audit(event, pending)
        return f"已执行：{pending['title']}\n{result}"

    async def cmd_cancel(self, event: AstrMessageEvent, args: list[str]) -> str:
        key = self._session_key(event)
        self._pending.pop(key, None)

        def updater(data):
            data = data or {}
            data.pop(key, None)
            data.pop(self._sender(event), None)
            return data

        await self.store.update("wizards", updater)
        return "已取消待确认操作与向导"

    @_button_action("eveman:confirm")
    async def button_confirm(self, event: AstrMessageEvent):
        interaction = event.get_button_interaction()
        data = interaction.data if interaction and interaction.data else {}
        key, token = str(data.get("key") or ""), str(data.get("token") or "")
        pending = self._pending.get(key)
        if not pending or pending.get("token") != token:
            yield event.plain_result("令牌无效或已过期")
            return
        if key != self._session_key(event):
            yield event.plain_result("该确认不属于当前会话")
            return
        self._pending.pop(key, None)
        api = await self._api_for(event)
        result = await self._execute(pending["action"], pending["payload"], api)
        await self._audit(event, pending)
        yield event.plain_result(f"已执行：{pending['title']}\n{result}")

    @_button_action("eveman:cancel")
    async def button_cancel(self, event: AstrMessageEvent):
        interaction = event.get_button_interaction()
        data = interaction.data if interaction and interaction.data else {}
        key = str(data.get("key") or "")
        if key == self._session_key(event):
            self._pending.pop(key, None)
        yield event.plain_result("已取消")

    async def _execute(self, action: str, payload: dict, api: EvemanAPI) -> str:
        org = payload.get("orgId")
        char = payload.get("characterId")
        body = {k: v for k, v in payload.items() if k not in ("id", "characterId")}

        if action == "fleet_create":
            result = await api.post("fleets", body=body, params={"orgId": org})
        elif action == "fleet_signup":
            result = await api.post("fleets/signups", body=body)
        elif action == "fleet_ping":
            result = await api.post(
                f"fleets/{payload['fleetId']}/ping",
                body={"channels": payload.get("channels", "discord"), "orgId": org},
                params={"orgId": org},
            )
        elif action == "srp_submit":
            result = await api.post("srp/import", body=body, params={"orgId": org})
        elif action == "srp_review":
            result = await api.post(
                f"srp/claims/{payload['id']}/review",
                body={
                    "approve": payload["approve"],
                    "reason": payload.get("reason", ""),
                    "orgId": org,
                },
                params={"orgId": org},
            )
        elif action == "srp_paid":
            result = await api.post(
                f"srp/claims/{payload['id']}/paid",
                body={"ref": payload.get("ref", ""), "orgId": org},
                params={"orgId": org},
            )
        elif action == "expense_create":
            result = await api.post("finance/expenses", body=body)
        elif action == "expense_review":
            result = await api.post(
                f"finance/expenses/{payload['id']}/review",
                body={"approve": payload["approve"], "note": payload.get("note", "")},
            )
        elif action == "recruit_review":
            result = await api.post(
                f"recruits/{payload['id']}/review",
                body={
                    "orgId": org,
                    "approve": payload["approve"],
                    "note": payload.get("note", ""),
                },
                params={"orgId": org},
            )
        elif action == "diplomacy_add":
            result = await api.post("diplomacy", body=body, params={"orgId": org})
        elif action == "transfer_review":
            result = await api.post(
                f"diplomacy/transfers/{payload['id']}/review",
                body={"approve": payload["approve"], "orgId": org},
                params={"orgId": org},
            )
        elif action in ("esi_toggle",):
            result = await api.put(
                f"esi/write/features/{payload['feature']}",
                body={"enabled": payload["enabled"]},
            )
        elif action in ("esi_mail", "esi_window", "esi_waypoint", "esi_contacts", "esi_fleet"):
            mapping = {
                "esi_mail": "mail",
                "esi_window": "ui",
                "esi_waypoint": "ui",
                "esi_contacts": "contacts",
                "esi_fleet": "fleet",
            }
            suffix = {
                "esi_mail": "send",
                "esi_window": "window",
                "esi_waypoint": "waypoint",
            }.get(action, "")
            path = f"esi/write/{mapping[action]}/{char}"
            if suffix:
                path += f"/{suffix}"
            result = await api.post(path, body=body)
        else:
            raise EvemanError(f"未知写操作：{action}")
        return self._fmt_result(result)

    async def _audit(self, event: AstrMessageEvent, pending: dict[str, Any]) -> None:
        def updater(data):
            rows = list(data or [])
            rows.append(
                {
                    "time": int(time.time()),
                    "sender": self._sender(event),
                    "group": str(event.get_group_id() or ""),
                    "action": pending.get("action", ""),
                    "title": pending.get("title", ""),
                }
            )
            return rows[-200:]

        await self.store.update("write_audit", updater)

    def _chunks(self, text: str) -> list[str]:
        limit = max(200, int(self._cfg("max_chars", 1800) or 1800))
        if len(text) <= limit:
            return [text]
        chunks, current = [], ""
        for line in text.splitlines(keepends=True):
            if len(current) + len(line) > limit and current:
                chunks.append(current.rstrip())
                current = ""
            current += line
        if current:
            chunks.append(current.rstrip())
        return chunks

    @staticmethod
    def _optional(value: Any) -> str:
        text = str(value or "").strip()
        return "" if text in ("-", "—", "无", "skip", "null") else text

    @staticmethod
    def _is_number(value: Any) -> bool:
        try:
            float(value)
            return True
        except (TypeError, ValueError):
            return False

    # ------------------------------------------------------------------ 多轮向导

    @filter.event_message_type(filter.EventMessageType.ALL)
    async def wizard_message(self, event: AstrMessageEvent):
        text = (event.message_str or "").strip()
        prefixes = str(self._cfg("command_prefix", "/!！") or "/")
        if not text or text[0] in prefixes:
            return
        key = self._session_key(event)
        wizards = await self.store.get("wizards", {}) or {}
        wizard = wizards.get(key)
        if not isinstance(wizard, dict):
            return
        steps: list[dict[str, str]] = wizard.get("steps") or []
        index = int(wizard.get("step", 0))
        if index >= len(steps):
            await self.store.update(
                "wizards", lambda data: {k: v for k, v in (data or {}).items() if k != key}
            )
            return
        step = steps[index]
        wizard.setdefault("data", {})[step["key"]] = text
        wizard["step"] = index + 1
        if wizard["step"] < len(steps):
            await self.store.update(
                "wizards", lambda data: {**(data or {}), key: wizard}
            )
            yield event.plain_result(f"已记录。下一步：{steps[wizard['step']]['prompt']}")
            event.stop_event()
            return

        def clear(data):
            data = data or {}
            data.pop(key, None)
            return data

        await self.store.update("wizards", clear)
        data = wizard["data"]
        try:
            if wizard["flow"] == "fleet":
                api = await self._api_for(event)
                oid = await self._resolve_org(data.get("org", ""), api)
                payload = {
                    "orgId": oid,
                    "orgType": await self._org_type(oid, api),
                    "title": data.get("title", ""),
                    "scheduledAt": self._optional(data.get("scheduledAt")),
                    "location": self._optional(data.get("location")),
                }
                hint = await self._queue_confirm(
                    event, "fleet_create", payload, f"创建舰队「{payload['title']}」"
                )
            else:
                api = await self._api_for(event)
                oid = await self._resolve_org(data.get("org", ""), api)
                killmail = str(self._optional(data.get("killmailId")))
                if not killmail.isdigit():
                    raise EvemanError("killmail ID 必须是数字")
                payload = {
                    "orgId": oid,
                    "orgType": await self._org_type(oid, api),
                    "killmailId": int(killmail),
                    "hash": str(self._optional(data.get("hash"))),
                }
                char_raw = str(self._optional(data.get("characterId")) or "0")
                if char_raw.isdigit() and int(char_raw):
                    payload["characterId"] = int(char_raw)
                hint = await self._queue_confirm(event, "srp_submit", payload, "提交 SRP 申请")
        except (EvemanError, ValueError) as exc:
            yield event.plain_result(f"向导失败：{exc}")
            event.stop_event()
            return
        if isinstance(hint, ConfirmPrompt) and hint.chain:
            yield event.chain_result(hint.chain)
        else:
            yield event.plain_result(hint.text if isinstance(hint, ConfirmPrompt) else hint)
        event.stop_event()

    async def cmd_wizard(self, event: AstrMessageEvent, args: list[str]) -> str:
        if not args:
            return "用法：/eve 向导 <舰队|SRP>；/eve 向导 取消"
        flow = args[0].lower()
        if flow == "取消":
            await self.store.update(
                "wizards",
                lambda data: {k: v for k, v in (data or {}).items() if k != self._session_key(event)},
            )
            return "向导已取消"
        if flow == "舰队":
            steps = [
                {"key": "org", "prompt": "请输入组织 ID 或名称"},
                {"key": "title", "prompt": "请输入舰队标题"},
                {"key": "scheduledAt", "prompt": "请输入时间（可输入 - 跳过）"},
                {"key": "location", "prompt": "请输入地点（可输入 - 跳过）"},
            ]
        elif flow in ("srp", "srp提交"):
            flow = "srp"
            steps = [
                {"key": "org", "prompt": "请输入组织 ID 或名称"},
                {"key": "killmailId", "prompt": "请输入 killmail ID"},
                {"key": "hash", "prompt": "请输入 killmail hash"},
                {"key": "characterId", "prompt": "请输入角色 ID（可输入 0 跳过）"},
            ]
        else:
            return "未知向导类型，可选：舰队、SRP"
        await self.store.update(
            "wizards",
            lambda data: {
                **(data or {}),
                self._session_key(event): {
                    "flow": flow,
                    "step": 0,
                    "steps": steps,
                    "data": {},
                },
            },
        )
        return f"已开始「{flow}」向导。{steps[0]['prompt']}；发送 /eve 取消 退出。"

    # ------------------------------------------------------------------ LLM 工具

    @filter.llm_tool(name="eveman_overview")
    async def tool_overview(self, event: AstrMessageEvent, scope: str = "") -> Any:
        """查询 eveMan 平台的组织、成员、资产与军税总览。

        Args:
            scope(string): 可选范围说明，留空表示全站。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(await self._query_text("overview", {}, await self._api_for(event)))

    @filter.llm_tool(name="eveman_skills")
    async def tool_skills(self, event: AstrMessageEvent, character: str) -> Any:
        """查询某个 EVE 角色的技能统计、训练队列和已学技能。

        Args:
            character(string): 角色名称或角色 ID。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(
            await self._query_text("skills", {"query": character}, await self._api_for(event))
        )

    @filter.llm_tool(name="eveman_assets")
    async def tool_assets(self, event: AstrMessageEvent, character: str) -> Any:
        """查询某个 EVE 角色的资产概览与物品清单。

        Args:
            character(string): 角色名称或角色 ID。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(
            await self._query_text("assets", {"query": character}, await self._api_for(event))
        )

    @filter.llm_tool(name="eveman_killboard")
    async def tool_killboard(self, event: AstrMessageEvent, target: str, scope: str = "role") -> Any:
        """查询角色或军团的击杀、损失统计与近期记录。

        Args:
            target(string): 角色名称/ID 或组织名称/ID；留空表示全部。
            scope(string): role 表示按角色查询，org 表示按军团查询。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(
            await self._query_text(
                "killboard", {"query": target, "scope": scope}, await self._api_for(event)
            )
        )

    @filter.llm_tool(name="eveman_taxes")
    async def tool_taxes(self, event: AstrMessageEvent, month: str = "") -> Any:
        """查询军税月度汇总、排行与明细。

        Args:
            month(string): 可选月份，格式 YYYY-MM，留空表示全部。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(await self._query_text("taxes", {"query": month}, await self._api_for(event)))

    @filter.llm_tool(name="eveman_market")
    async def tool_market(self, event: AstrMessageEvent, item: str) -> Any:
        """查询物品的市场比价和价格监控设置。

        Args:
            item(string): 物品名称。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(await self._query_text("market", {"query": item}, await self._api_for(event)))

    @filter.llm_tool(name="eveman_price")
    async def tool_price(self, event: AstrMessageEvent, item: str, region: str = "") -> Any:
        """查询物品的市场详情：最优买卖价、税后倒卖利润、成交与波动指标。

        Args:
            item(string): 物品名称或 TypeID。
            region(string): 可选区域 ID 或区域名，留空使用插件默认区域。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(
            await self._query_text("price", {"query": item, "region": region}, await self._api_for(event))
        )

    @filter.llm_tool(name="eveman_alerts")
    async def tool_alerts(self, event: AstrMessageEvent, kind: str = "all") -> Any:
        """查询建筑预警和访客预警。

        Args:
            kind(string): all/structure/visitor，默认 all。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        tool_api = await self._api_for(event)
        if kind == "structure":
            data = await tool_api.get("structure-alerts", params={"limit": 10})
            text = "建筑预警：\n" + clip(json.dumps(data, ensure_ascii=False, default=str), 600)
        elif kind == "visitor":
            data = await tool_api.get("visitor-alerts", params={"limit": 10})
            text = "访客预警：\n" + clip(json.dumps(data, ensure_ascii=False, default=str), 600)
        else:
            text = await self._query_text("alerts", {}, await self._api_for(event))
        yield event.plain_result(text)

    @filter.llm_tool(name="eveman_report")
    async def tool_report(self, event: AstrMessageEvent, kind: str) -> Any:
        """生成 EVE 常见报告，包括 KB 战报、KM 播报、建筑燃料、建筑受伤、钱包、工业采矿、市场、舰队日程和军税报告。

        Args:
            kind(string): 报告类型：kb/km/fuel/damage/wallet/industry/market/fleet/tax。
        """
        if not bool(self._cfg("enable_llm_tools", True)):
            yield event.plain_result("eveMan 自然语言工具未启用")
            return
        yield event.plain_result(await self.cmd_report(event, [kind]))
