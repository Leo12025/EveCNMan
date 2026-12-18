"""EVE 常见报告：KB/KM、建筑燃料与受伤、钱包、工业、市场、舰队、军税。

所有函数返回 (文本或 None, 游标或 None)。游标用于击杀类增量推送；
其他报告由调度器对文本做签名去重，避免内容未变化时重复刷屏。
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from .api import EvemanAPI
from .render import (
    as_list,
    clip,
    money,
    pick,
    render_audit,
    render_auth_health,
    render_backups,
    render_insight,
    structure_state_text,
)

REPORT_LABELS = {
    "kb": "KB 战报",
    "km": "KM 击杀播报",
    "fuel": "建筑燃料报告",
    "damage": "建筑受伤报告",
    "wallet": "钱包报告",
    "industry": "工业采矿报告",
    "market": "市场挂单报告",
    "fleet": "舰队日程报告",
    "tax": "军税报告",
    "auth": "授权健康报告",
    "audit": "ESI 写审计",
    "backup": "备份状态报告",
    "insight": "情报洞察报告",
}
REPORT_KINDS = frozenset(REPORT_LABELS)
REPORT_NEEDS_ORG = frozenset({"wallet", "industry", "market", "fleet", "tax"})
REPORT_HAS_CURSOR = frozenset({"kb", "km"})


def _zkill(killmail_id: Any) -> str:
    return f"https://zkillboard.com/kill/{killmail_id}/"


def _newest_id(rows: list) -> int:
    values = [
        int(pick(row, "killmailId", "id", default=0) or 0)
        for row in rows
        if isinstance(row, dict)
    ]
    return max(values, default=0)


def _parse_hours(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        pass
    text = str(value).replace("Z", "+00:00")
    try:
        expires = datetime.fromisoformat(text)
    except ValueError:
        return None
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    return (expires - datetime.now(timezone.utc)).total_seconds() / 3600


def _fuel_days(structure: dict) -> int | None:
    hours = pick(structure, "fuelHoursLeft", "fuelExpiresHours")
    if hours in (None, ""):
        hours = _parse_hours(pick(structure, "fuelExpiresAt"))
    else:
        try:
            hours = float(hours)
        except (TypeError, ValueError):
            hours = _parse_hours(pick(structure, "fuelExpiresAt"))
    return None if hours is None else max(0, int(hours // 24))


def _is_damaged(structure: dict) -> bool:
    state = str(pick(structure, "state", default="")).lower()
    return any(
        token in state
        for token in ("armor", "hull", "structure", "reinforc")
    )


async def resolve_org(api: EvemanAPI, default_id: int = 0) -> int:
    if default_id:
        return int(default_id)
    rows = as_list(await api.get("orgs", params={"managedOnly": "true"}))
    if not rows:
        rows = as_list(await api.get("orgs"))
    return int(pick(rows[0], "id", "orgId", default=0) or 0) if rows else 0


async def build_report(
    kind: str,
    api: EvemanAPI,
    org_id: int = 0,
    max_items: int = 8,
    *,
    since: int | None = None,
    fuel_warning_hours: float = 72,
) -> tuple[str | None, int | None]:
    """生成报告。since 仅用于 kb/km 增量游标。"""
    limit = max(1, min(int(max_items or 8), 50))
    handler = {
        "kb": _report_kb,
        "km": _report_km,
        "fuel": _report_fuel,
        "damage": _report_damage,
        "wallet": _report_wallet,
        "industry": _report_industry,
        "market": _report_market,
        "fleet": _report_fleet,
        "tax": _report_tax,
        "auth": _report_auth,
        "audit": _report_audit,
        "backup": _report_backup,
        "insight": _report_insight,
    }.get(kind)
    if handler is None:
        return f"未知报告类型：{kind}", None
    if kind in REPORT_NEEDS_ORG and not org_id:
        org_id = await resolve_org(api)
        if not org_id:
            return "未配置默认组织，无法生成该报告（请设置 default_org_id）", None
    return await handler(
        api, org_id, limit, since=since, fuel_warning_hours=fuel_warning_hours
    )


async def _report_kb(api, org_id, limit, *, since=None, **_) -> tuple[str | None, int | None]:
    kills = as_list(
        await api.get("killmails", params={"side": "attacker", "page": 1, "pageSize": limit})
    )
    losses = as_list(
        await api.get("killmails", params={"side": "victim", "page": 1, "pageSize": limit})
    )
    latest = max(_newest_id(kills), _newest_id(losses))
    if not latest or (since and latest <= since):
        return None, since
    kill_value = sum(
        float(pick(row, "victimValue", default=0) or 0) for row in kills if isinstance(row, dict)
    )
    loss_value = sum(
        float(pick(row, "victimValue", default=0) or 0) for row in losses if isinstance(row, dict)
    )
    lines = [
        "KB 战报",
        f"击杀 {len(kills)} / 损失 {len(losses)}",
        f"击杀价值 {money(kill_value)} / 损失价值 {money(loss_value)}",
    ]
    top_kills = sorted(
        (row for row in kills if isinstance(row, dict)),
        key=lambda row: float(pick(row, "victimValue", default=0) or 0),
        reverse=True,
    )[:3]
    lines.append("TOP 击杀：")
    for row in top_kills:
        lines.append(
            f"- {clip(pick(row, 'victimShipName', default='未知舰船'), 24)} "
            f"{money(pick(row, 'victimValue', default=0))} "
            f"{clip(pick(row, 'finalAttackerCharacterName', default=''), 16)} "
            f"{_zkill(pick(row, 'killmailId'))}"
        )
    if losses:
        lines.append("近期损失：")
        for row in losses[:3]:
            if not isinstance(row, dict):
                continue
            lines.append(
                f"- {clip(pick(row, 'victimShipName', default='未知舰船'), 24)} "
                f"{money(pick(row, 'victimValue', default=0))} "
                f"{_zkill(pick(row, 'killmailId'))}"
            )
    return "\n".join(lines), latest


async def _report_km(api, org_id, limit, *, since=None, **_) -> tuple[str | None, int | None]:
    rows = [
        row
        for row in as_list(
            await api.get("killmails", params={"page": 1, "pageSize": limit})
        )
        if isinstance(row, dict)
    ]
    rows.sort(key=lambda row: int(pick(row, "killmailId", default=0) or 0), reverse=True)
    fresh = [row for row in rows if not since or int(pick(row, "killmailId", default=0) or 0) > since]
    if not fresh:
        return None, since
    lines = ["KM 击杀播报"]
    for row in fresh[:limit]:
        lines.extend(
            [
                f"- {clip(pick(row, 'victimCharacterName', default='未知角色'))} "
                f"驾驶 {clip(pick(row, 'victimShipName', default='未知舰船'))} "
                f"于 {clip(pick(row, 'solarSystemName', default='未知星系'))} 被击毁",
                f"  价值 {money(pick(row, 'victimValue', default=0))} | "
                f"最终击杀 {clip(pick(row, 'finalAttackerCharacterName', default='未知'))} | "
                f"{_zkill(pick(row, 'killmailId'))}",
            ]
        )
    return "\n".join(lines), _newest_id(fresh)


async def _report_fuel(api, org_id, limit, *, fuel_warning_hours=72, **_) -> tuple[str | None, int | None]:
    params: dict[str, Any] = {"page": 1, "pageSize": 100}
    if org_id:
        params["corporationId"] = org_id
    rows = [row for row in as_list(await api.get("structures", params=params)) if isinstance(row, dict)]
    warning = []
    for row in rows:
        hours = pick(row, "fuelHoursLeft", "fuelExpiresHours")
        hours_value = _parse_hours(pick(row, "fuelExpiresAt")) if hours in (None, "") else _parse_hours(hours)
        if hours_value is not None and hours_value <= float(fuel_warning_hours):
            warning.append((_fuel_days(row), row))
    if not warning:
        return None, None
    warning.sort(key=lambda item: item[0] if item[0] is not None else 999)
    lines = [f"建筑燃料报告（阈值 {int(float(fuel_warning_hours))} 小时）"]
    for days, row in warning[:limit]:
        state = structure_state_text(pick(row, "state", "status"))
        lines.append(
            f"- {clip(pick(row, 'name', default=pick(row, 'typeName', default='未知建筑')), 30)} "
            f"{clip(pick(row, 'systemName', default=''), 16)} "
            f"剩余约 {days} 天 | {clip(state, 20)}"
        )
    return "\n".join(lines), None


async def _report_damage(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    params: dict[str, Any] = {"page": 1, "pageSize": 100}
    if org_id:
        params["corporationId"] = org_id
    rows = [row for row in as_list(await api.get("structures", params=params)) if isinstance(row, dict)]
    damaged = [row for row in rows if _is_damaged(row)]
    alerts = [
        row
        for row in as_list(await api.get("structure-alerts", params={"limit": limit}))
        if isinstance(row, dict) and pick(row, "type") in ("vulnerable", "reinforced-end")
    ]
    if not damaged and not alerts:
        return None, None
    lines = ["建筑受伤/状态报告"]
    for row in damaged[:limit]:
        lines.append(
            f"- {clip(pick(row, 'name', default=pick(row, 'typeName', default='未知建筑')), 30)} "
            f"{clip(pick(row, 'systemName', default=''), 16)} "
            f"状态 {clip(pick(row, 'state', default=''), 28)} "
            f"计时至 {clip(pick(row, 'stateTimerEnd', default='-'), 24)}"
        )
    if alerts:
        lines.append("相关预警：")
        for row in alerts[:limit]:
            lines.append(
                f"- {clip(pick(row, 'title', default=pick(row, 'type', default='')), 24)} "
                f"{clip(pick(row, 'message', default=''), 60)}"
            )
    return "\n".join(lines), None


async def _report_wallet(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    settle = await api.get("wallets/settle", params={"orgId": org_id})
    journals = [
        row
        for row in as_list(
            await api.get(
                "wallets/journals",
                params={"orgId": org_id, "ownerType": "corporation", "page": 1, "pageSize": limit},
            )
        )
        if isinstance(row, dict)
    ]
    lines = ["军团钱包报告"]
    if isinstance(settle, dict):
        for label, keys in (
            ("余额", ("balance", "total", "walletBalance")),
            ("收入", ("income", "in")),
            ("支出", ("expense", "out")),
        ):
            value = pick(settle, *keys)
            if value not in (None, ""):
                lines.append(f"{label} {money(value)}")
    elif settle:
        lines.append(clip(settle, 200))
    if journals:
        lines.append("近期流水：")
        for row in journals[:limit]:
            lines.append(
                f"- {clip(pick(row, 'date', default=''), 16)} "
                f"{clip(pick(row, 'refType', default=''), 20)} "
                f"{money(pick(row, 'amount', default=0))} "
                f"{clip(pick(row, 'characterName', default=''), 16)} "
                f"{clip(pick(row, 'reason', default=''), 30)}"
            )
    return "\n".join(lines), None


async def _report_industry(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    jobs = [
        row
        for row in as_list(await api.get("industry/jobs", params={"orgId": org_id}))
        if isinstance(row, dict)
    ]
    ledgers = as_list(
        await api.get("industry/ledgers", params={"orgId": org_id, "period": "current"})
    )
    mining = await api.get("industry/mining-report", params={"orgId": org_id, "period": "current"})
    active = [row for row in jobs if str(pick(row, "status", default="")).lower() in ("active", "running", "inprogress", "in_progress")]
    if not jobs and not ledgers and not mining:
        return None, None
    lines = [
        "工业采矿报告",
        f"作业总数 {len(jobs)} / 进行中 {len(active)} / 账本 {len(ledgers)}",
    ]
    for row in active[:limit]:
        lines.append(
            f"- {clip(pick(row, 'productName', default=pick(row, 'blueprintName', default='未知产品')), 24)} "
            f"×{count_safe(pick(row, 'runs', default=0))} "
            f"{clip(pick(row, 'creatorName', default=''), 16)} "
            f"完成 {clip(pick(row, 'finishedAt', default='-'), 20)}"
        )
    if mining:
        lines.append("采矿摘要：" + clip(mining, 260))
    return "\n".join(lines), None


async def _report_market(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    orders = [
        row
        for row in as_list(
            await api.get("market/orders", params={"orgId": org_id, "state": "open"})
        )
        if isinstance(row, dict)
    ]
    watches = [
        row
        for row in as_list(await api.get("market/watches", params={"orgId": org_id}))
        if isinstance(row, dict)
    ]
    if not orders and not watches:
        return None, None
    lines = ["市场挂单报告", f"开放挂单 {len(orders)} / 价格监控 {len(watches)}"]
    for row in orders[:limit]:
        lines.append(
            f"- {clip(pick(row, 'typeName', default='未知物品'), 24)} "
            f"{clip(pick(row, 'side', default=''), 4)} "
            f"{clip(pick(row, 'volumeRemain', default=0))}/{clip(pick(row, 'volumeTotal', default=0))} "
            f"@ {money(pick(row, 'price', default=0))} "
            f"{clip(pick(row, 'regionName', default=''), 16)}"
        )
    if watches:
        lines.append("价格监控：")
        for row in watches[:limit]:
            lines.append(
                f"- {clip(pick(row, 'typeName', default='未知物品'), 24)} "
                f"买 {money(pick(row, 'buy', default=0))} / 卖 {money(pick(row, 'sell', default=0))}"
            )
    return "\n".join(lines), None


async def _report_fleet(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    rows = [
        row
        for row in as_list(await api.get("fleets", params={"orgId": org_id}))
        if isinstance(row, dict)
    ]
    upcoming = [
        row for row in rows if str(pick(row, "status", default="")).lower() in ("scheduled", "draft", "active")
    ]
    if not upcoming:
        return None, None
    lines = ["舰队日程报告"]
    for row in upcoming[:limit]:
        lines.append(
            f"- {clip(pick(row, 'title', default='未命名舰队'), 30)} "
            f"[{clip(pick(row, 'status', default=''), 10)}] "
            f"{clip(pick(row, 'scheduledAt', default=''), 20)} "
            f"{clip(pick(row, 'location', default=''), 20)}"
        )
    return "\n".join(lines), None


async def _report_tax(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    params = {"orgId": org_id} if org_id else {}
    summary = await api.get("taxes/monthly-summary", params=params)
    ranking = await api.get("taxes/ranking", params={"limit": limit})
    rows = as_list(summary)
    lines = ["军税报告"]
    if rows:
        for row in rows[:limit]:
            if isinstance(row, dict):
                lines.append(
                    f"- {clip(pick(row, 'orgName', default=''), 20)} "
                    f"{pick(row, 'year', default='')}-{pick(row, 'month', default='')} "
                    f"{money(pick(row, 'total', default=0))} / {pick(row, 'payers', default=0)} 人"
                )
    elif isinstance(summary, dict) and summary:
        lines.append(
            f"本月 {money(pick(summary, 'total', 'amount', default=0))} / "
            f"人数 {pick(summary, 'payers', 'members', default=0)}"
        )
    else:
        return None, None
    rank = as_list(ranking)
    if rank:
        lines.append("排行：")
        for row in rank[: min(limit, 5)]:
            if isinstance(row, dict):
                lines.append(
                    f"- {clip(pick(row, 'characterName', default=''), 20)} "
                    f"{money(pick(row, 'amount', 'total', default=0))}"
                )
    return "\n".join(lines), None


def count_safe(value: Any) -> str:
    try:
        return f"{int(float(value)):,}"
    except (TypeError, ValueError):
        return str(value or 0)


async def _report_auth(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    accounts = await api.get("auth/accounts")
    logs = await api.get("esi/logs")
    grants = await api.get("access/grants")
    text = render_auth_health(accounts, logs, grants, max_items=limit)
    return text, None


async def _report_audit(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    rows = await api.get("esi/write/audits", params={"limit": limit})
    return render_audit(rows, max_items=limit), None


async def _report_backup(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    rows = await api.get("system/backups")
    return render_backups(rows, max_items=limit), None


async def _report_insight(api, org_id, limit, **_) -> tuple[str | None, int | None]:
    params = {"orgId": org_id} if org_id else {}
    data = await api.get("esi-extra/insights/member-profiles", params=params)
    text = render_insight(data, max_items=limit)
    return (None, None) if "暂无数据" in text else (text, None)
