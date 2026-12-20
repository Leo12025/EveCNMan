"""把 eveMan 的 JSON 响应渲染成适合聊天窗口阅读的纯文本。"""

from __future__ import annotations

import json
from typing import Any


def as_list(value: Any) -> list:
    if isinstance(value, list):
        return value
    if isinstance(value, dict):
        for key in ("items", "records", "data", "results", "rows"):
            if isinstance(value.get(key), list):
                return value[key]
    return []


def pick(obj: Any, *keys: str, default: Any = "") -> Any:
    if not isinstance(obj, dict):
        return default
    for key in keys:
        if key in obj and obj[key] not in (None, ""):
            return obj[key]
    return default


# 建筑状态中文映射（与 eveMan 前端 StructuresView.vue 保持一致）
STRUCTURE_STATE_LABELS = {
    "online": "在线",
    "online_deprecated": "在线（旧版）",
    "fitting_invulnerable": "装配保护",
    "shield_vulnerable": "护盾易损",
    "armor_vulnerable": "装甲易损",
    "hull_vulnerable": "结构易损",
    "armor_reinforce": "装甲加固",
    "hull_reinforce": "结构加固",
    "anchoring": "锚定中",
    "unanchoring": "解锚中",
    "anchor_vulnerable": "锚定易损",
    "deploy_vulnerable": "部署易损",
    "onlining_vulnerable": "上线易损",
    "unanchored": "已解锚",
    "unknown": "未知",
}


def structure_state_text(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    return STRUCTURE_STATE_LABELS.get(raw, raw)


def fuel_hours_text(value: Any) -> str:
    """剩余燃料小时 → 可读文本；兼容后端 fuelHoursLeft / fuelExpiresHours。"""
    if value in (None, ""):
        return ""
    try:
        hours = float(value)
    except (TypeError, ValueError):
        return ""
    if hours <= 0:
        return "已耗尽"
    days = hours / 24
    return f"{days:.1f} 天" if days >= 1 else f"{int(hours)} 小时"


def clip(value: Any, length: int = 60) -> str:
    text = str(value if value is not None else "")
    text = " ".join(text.split())
    return text if len(text) <= length else text[: length - 1] + "…"


def money(value: Any) -> str:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value or 0)
    for unit, threshold in (("T", 1e12), ("B", 1e9), ("M", 1e6), ("K", 1e3)):
        if abs(number) >= threshold:
            return f"{number / threshold:,.2f}{unit}"
    return f"{number:,.0f}"


def count(value: Any) -> str:
    return money(value)


def price(value: Any) -> str:
    """单价保留两位小数；大额汇总仍用 money 的 K/M/B 缩写。"""
    try:
        return f"{float(value):,.2f}"
    except (TypeError, ValueError):
        return str(value or 0)


def lines(*parts: Any) -> str:
    return "\n".join(str(p) for p in parts if p not in (None, ""))


def _row(item: dict, fields: list[tuple[str, tuple[str, ...]]]) -> str:
    chunks = []
    for label, keys in fields:
        value = pick(item, *keys)
        if value not in (None, ""):
            chunks.append(f"{label} {clip(value)}")
    return " - " + " | ".join(chunks) if chunks else " - " + clip(item, 80)


def render_overview(data: Any) -> str:
    if not isinstance(data, dict):
        return "总览数据格式异常"
    return lines(
        "eveMan 总览",
        f"联盟 {count(pick(data, 'alliances', default=0))} / "
        f"军团 {count(pick(data, 'corporations', default=0))} / "
        f"成员 {count(pick(data, 'members', default=0))}",
        f"技能点 {count(pick(data, 'totalSp', default=0))} / "
        f"资产 {money(pick(data, 'totalAssetValue', default=0))} / "
        f"资产条目 {count(pick(data, 'assetCount', default=0))}",
        f"本月军税 {money(pick(data, 'monthTax', default=0))} "
        f"（上月 {money(pick(data, 'prevMonthTax', default=0))}）",
        f"已绑定角色 {count(pick(data, 'boundAccounts', default=0))}",
    )


def render_character(profile: Any, member: Any = None) -> str:
    profile = profile if isinstance(profile, dict) else {}
    member = member if isinstance(member, dict) else {}
    merged = dict(profile)
    for key, value in member.items():
        if merged.get(key) in (None, ""):
            merged[key] = value
    name = pick(merged, "name", "characterName", "character_name", default="未知角色")
    corporation = pick(merged, "corporationName", "corporation_name", "corpName")
    alliance = pick(merged, "allianceName", "alliance_name")
    security = pick(merged, "securityStatus", "security")
    sp = pick(merged, "totalSp", "sp")
    parts = [f"角色 {name}"]
    if corporation:
        parts.append(f"军团 {corporation}")
    if alliance:
        parts.append(f"联盟 {alliance}")
    if security not in (None, ""):
        parts.append(f"安全声望 {security}")
    if sp not in (None, ""):
        parts.append(f"技能点 {count(sp)}")
    for label, keys in (
        ("出生地", ("birthplace", "birthLocation")),
        ("加入日期", ("joinedAt", "joinDate")),
        ("状态", ("status", "tier")),
    ):
        value = pick(merged, *keys)
        if value:
            parts.append(f"{label} {clip(value)}")
    return "\n".join(parts)


def render_skills(stats: Any, queue: Any, items: Any, max_items: int = 8) -> str:
    stats = stats if isinstance(stats, dict) else {}
    queue = as_list(queue)
    items = as_list(items)
    parts = ["技能概览"]
    total_sp = pick(stats, "totalSp", "total_sp")
    if total_sp:
        parts.append(f"总技能点 {count(total_sp)}")
    trained = pick(stats, "trainedSkills", "skillsTrained", "skillCount")
    training = pick(stats, "skillsInTraining", "inTraining")
    if trained or training:
        parts.append(f"已训练 {count(trained)} / 训练中 {count(training)}")
    if queue:
        parts.append(f"队列剩余 {len(queue)} 项")
        for item in queue[: max(1, min(max_items, 3))]:
            parts.append(
                _row(
                    item if isinstance(item, dict) else {},
                    [
                        ("技能", ("skillName", "name", "typeName")),
                        ("等级", ("level", "targetLevel")),
                        ("完成", ("finishDate", "endDate", "finishTime")),
                    ],
                )
            )
    if items:
        parts.append("最近技能：")
        for item in items[: max(1, min(max_items, 5))]:
            parts.append(
                _row(
                    item if isinstance(item, dict) else {},
                    [
                        ("技能", ("skillName", "name", "typeName")),
                        ("等级", ("level",)),
                        ("技能点", ("skillpoints", "sp")),
                    ],
                )
            )
    return "\n".join(parts)


def render_assets(data: Any, max_items: int = 8) -> str:
    data = data if isinstance(data, dict) else {}
    summary = data.get("summary") if isinstance(data.get("summary"), dict) else {}
    items = as_list(data)
    parts = ["资产概览"]
    for label, keys in (
        ("估值", ("totalValue", "value", "total")),
        ("条目", ("count", "itemCount", "total")),
    ):
        value = pick(summary, *keys)
        if value not in (None, ""):
            parts.append(f"{label} {money(value) if label == '估值' else count(value)}")
    if items:
        parts.append("资产：")
        for item in items[: max(1, min(max_items, 8))]:
            if not isinstance(item, dict):
                continue
            parts.append(
                _row(
                    item,
                    [
                        ("物品", ("typeName", "name")),
                        ("数量", ("quantity", "count")),
                        ("地点", ("locationName", "location", "stationName")),
                        ("估值", ("value", "price")),
                    ],
                )
            )
    return "\n".join(parts)


def render_killboard(stats: Any, items: Any, max_items: int = 8) -> str:
    stats = stats if isinstance(stats, dict) else {}
    parts = ["击杀统计"]
    parts.append(
        f"击杀 {count(pick(stats, 'kills', default=0))} / "
        f"损失 {count(pick(stats, 'losses', default=0))}"
    )
    parts.append(
        f"击杀价值 {money(pick(stats, 'killValue', default=0))} / "
        f"损失价值 {money(pick(stats, 'lossValue', default=0))}"
    )
    rows = as_list(items)
    if rows:
        parts.append("最近记录：")
        for item in rows[: max(1, min(max_items, 6))]:
            if not isinstance(item, dict):
                continue
            parts.append(
                _row(
                    item,
                    [
                        ("时间", ("killTime", "time", "date")),
                        ("舰船", ("shipTypeName", "shipName", "victimShipName")),
                        ("星系", ("systemName", "solarSystemName")),
                        ("价值", ("value", "totalValue")),
                    ],
                )
            )
    return "\n".join(parts)


def render_taxes(summary: Any, ranking: Any, items: Any, max_items: int = 8) -> str:
    parts = ["军税"]
    if isinstance(summary, dict):
        for label, keys in (
            ("本月", ("monthTotal", "total", "amount", "currentMonth")),
            ("上月", ("prevTotal", "previousMonth")),
            ("缴纳人数", ("members", "count", "payers")),
        ):
            value = pick(summary, *keys)
            if value not in (None, ""):
                parts.append(f"{label} {money(value) if label in ('本月', '上月') else count(value)}")
    else:
        rows = [row for row in as_list(summary) if isinstance(row, dict)]
        if rows:
            parts.append("汇总：")
            for row in rows[: max(1, min(max_items, 8))]:
                parts.append(
                    _row(
                        row,
                        [
                            ("组织", ("orgName", "name")),
                            ("月份", ("year", "month")),
                            ("金额", ("total", "amount")),
                            ("人数", ("payers", "members")),
                        ],
                    )
                )
    rank = as_list(ranking)
    if rank:
        parts.append("排行：")
        for item in rank[: max(1, min(max_items, 5))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("角色", ("characterName", "name")),
                            ("金额", ("amount", "total")),
                            ("月份", ("month",)),
                        ],
                    )
                )
    rows = as_list(items)
    if rows:
        parts.append("明细：")
        for item in rows[: max(1, min(max_items, 5))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("角色", ("characterName", "name")),
                            ("月份", ("month",)),
                            ("金额", ("amount",)),
                            ("组织", ("orgName",)),
                        ],
                    )
                )
    return "\n".join(parts)


def render_market(compare: Any, watches: Any, max_items: int = 8) -> str:
    parts = ["市场"]
    if isinstance(compare, dict) and compare:
        for label, keys in (
            ("买价", ("buy", "bestBuy", "buyPrice")),
            ("卖价", ("sell", "bestSell", "sellPrice")),
            ("物品", ("typeName", "name")),
        ):
            value = pick(compare, *keys)
            if value not in (None, ""):
                parts.append(f"{label} {clip(value)}")
    compare_rows = as_list(compare)
    if compare_rows:
        parts.append("区域比价：")
        for region in compare_rows[:5]:
            if isinstance(region, dict):
                parts.append(
                    _row(
                        region,
                        [
                            ("区域", ("regionId", "regionName", "name")),
                            ("买", ("buy", "buyPrice")),
                            ("卖", ("sell", "sellPrice")),
                            ("量", ("volume", "volumeRemain")),
                        ],
                    )
                )
    watch_rows = as_list(watches)
    if watch_rows:
        parts.append("价格监控：")
        for item in watch_rows[: max(1, min(max_items, 5))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("物品", ("typeName", "name")),
                            ("买入线", ("buy",)),
                            ("卖出线", ("sell",)),
                        ],
                    )
                )
    return "\n".join(parts)


def _pct(value: Any) -> str:
    try:
        return f"{float(value):.1f}%"
    except (TypeError, ValueError):
        return "—"


def render_market_detail(data: Any) -> str:
    """把 /market/detail 的六宫格指标压成聊天可读的紧凑文本。"""
    if not isinstance(data, dict) or data.get("visible") is False:
        return "暂无可见的市场数据"
    try:
        tax_pct = float(pick(data, "taxRate", default=0)) * 100
    except (TypeError, ValueError):
        tax_pct = 0
    parts = [
        f"卖 {price(pick(data, 'bestSell', default=0))} "
        f"({count(pick(data, 'sellOrders', default=0))} 单 / {count(pick(data, 'sellVolume', default=0))} 件) | "
        f"买 {price(pick(data, 'bestBuy', default=0))} "
        f"({count(pick(data, 'buyOrders', default=0))} 单 / {count(pick(data, 'buyVolume', default=0))} 件)",
        f"中间价 {price(pick(data, 'midPrice', default=0))} | 价差 {price(pick(data, 'spread', default=0))} "
        f"({_pct(pick(data, 'spreadPct', default=0))})",
        f"税后利润 {price(pick(data, 'profit', default=0))} ISK | 利润率 {_pct(pick(data, 'profitRatePct', default=0))} "
        f"| 估算税率 {_pct(tax_pct)}",
        f"日均成交 {count(pick(data, 'dailyVolume', default=0))} 件 | 全服均价 {price(pick(data, 'globalAvg', default=0))} "
        f"| 评级 {pick(data, 'rating', default='—')}",
        f"成交 {pick(data, 'tradeDays', default='—')} | 波动 {_pct(pick(data, 'volatilityPct', default=0))} "
        f"| 日内 {_pct(pick(data, 'intradayPct', default=0))} | 买卖量比 {pick(data, 'buySellRatio', default='—')}",
        f"卖单前5% {price(pick(data, 'top5SellPrice', default=0))} | 收单前5% {price(pick(data, 'top5BuyPrice', default=0))} "
        f"| 中位价 {price(pick(data, 'median30', default=0))} | 现价偏离 {_pct(pick(data, 'deviationPct', default=0))}",
    ]
    tax = data.get("taxEstimate")
    if isinstance(tax, dict) and tax.get("source") == "estimate":
        parts.append(
            f"税率估算：会计学 {pick(tax, 'accountingLevel', default=0)} 级 / "
            f"经纪人关系 {pick(tax, 'brokerLevel', default=0)} 级 / 声望 {pick(tax, 'standing', default=0)}"
        )
    return "\n".join(parts)


def render_structures(stats: Any, items: Any, alerts: Any, max_items: int = 8) -> str:
    parts = ["建筑"]
    if isinstance(stats, dict):
        parts.append(
            "总计 "
            + " / ".join(
                f"{label} {count(value)}"
                for label, value in (
                    ("总数", pick(stats, "total", "count")),
                    ("低燃料", pick(stats, "lowFuel", "fuelWarning")),
                    ("受损", pick(stats, "damaged")),
                )
                if value not in (None, "")
            )
        )
    rows = as_list(items)
    if rows:
        parts.append("列表：")
        for item in rows[: max(1, min(max_items, 6))]:
            if isinstance(item, dict):
                chunks = []
                name = pick(item, "name", "structureName")
                if name not in (None, ""):
                    chunks.append(f"名称 {clip(name)}")
                system = pick(item, "systemName")
                if system not in (None, ""):
                    chunks.append(f"星系 {clip(system)}")
                # 状态与剩余燃料是建筑最重要的两个参数，始终展示（即使名称/星系缺失）
                state = structure_state_text(pick(item, "state", "status"))
                if state:
                    chunks.append(f"状态 {clip(state)}")
                fuel = fuel_hours_text(
                    pick(item, "fuelHoursLeft", "fuelExpiresHours", "fuel", "fuelLevel")
                )
                if fuel:
                    chunks.append(f"剩余燃料 {fuel}")
                parts.append(" - " + " | ".join(chunks) if chunks else " - " + clip(item, 80))
    alert_rows = as_list(alerts)
    if alert_rows:
        parts.append("预警：")
        for item in alert_rows[: max(1, min(max_items, 5))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("类型", ("type", "kind", "alertType")),
                            ("建筑", ("structureName", "name")),
                            ("详情", ("message", "note", "reason")),
                        ],
                    )
                )
    return "\n".join(parts)


def render_diplomacy(relations: Any, transfers: Any, max_items: int = 8) -> str:
    parts = ["外交"]
    rows = as_list(relations)
    if rows:
        for item in rows[: max(1, min(max_items, 8))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("对象", ("targetName", "name", "allianceName")),
                            ("关系", ("relation",)),
                            ("声望", ("standing",)),
                            ("备注", ("note",)),
                        ],
                    )
                )
    else:
        parts.append("暂无外交关系记录")
    pending = as_list(transfers)
    if pending:
        parts.append("待处理移交：")
        for item in pending[: max(1, min(max_items, 5))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("ID", ("id",)),
                            ("角色", ("characterName",)),
                            ("转入", ("toOrgName",)),
                        ],
                    )
                )
    return "\n".join(parts)


def render_universe(results: Any, route: Any = None, max_items: int = 8) -> str:
    parts = ["星图检索"]
    rows = as_list(results)
    if rows:
        for item in rows[: max(1, min(max_items, 8))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("ID", ("id", "solarSystemId", "typeId")),
                            ("名称", ("name", "nameZh", "typeName")),
                            ("类别", ("category", "categoryName")),
                            ("星域", ("regionName", "constellationName")),
                        ],
                    )
                )
    else:
        parts.append("没有找到匹配结果")
    if route:
        parts.append(f"航线 {clip(route, 120)}")
    return "\n".join(parts)


def render_fleets(fleets: Any, max_items: int = 8) -> str:
    rows = as_list(fleets)
    parts = ["舰队"]
    if not rows:
        return "暂无舰队"
    for item in rows[: max(1, min(max_items, 8))]:
        if isinstance(item, dict):
            parts.append(
                _row(
                    item,
                    [
                        ("ID", ("id",)),
                        ("标题", ("title",)),
                        ("状态", ("status",)),
                        ("时间", ("scheduledAt", "startAt")),
                        ("地点", ("location",)),
                    ],
                )
            )
    return "\n".join(parts)


def render_claims(claims: Any, max_items: int = 8) -> str:
    data = claims if isinstance(claims, dict) else {}
    rows = as_list(claims)
    parts = ["SRP 申请"]
    total = pick(data, "total")
    if total not in (None, ""):
        parts.append(f"总数 {count(total)}")
    if not rows:
        parts.append("暂无申请")
    for item in rows[: max(1, min(max_items, 8))]:
        if isinstance(item, dict):
            parts.append(
                _row(
                    item,
                    [
                        ("ID", ("id",)),
                        ("角色", ("characterName",)),
                        ("状态", ("status",)),
                        ("赔付", ("payout", "amount")),
                        ("时间", ("createdAt",)),
                    ],
                )
            )
    return "\n".join(parts)


def render_notifications(alerts: Any, visitors: Any, max_items: int = 8) -> str:
    parts = ["预警"]
    a_rows = as_list(alerts)
    v_rows = as_list(visitors)
    parts.append("建筑预警：")
    if not a_rows:
        parts.append(" - 无")
    for item in a_rows[: max(1, min(max_items, 5))]:
        if isinstance(item, dict):
            parts.append(
                _row(
                    item,
                    [
                        ("建筑", ("structureName", "name")),
                        ("类型", ("type", "alertType")),
                        ("详情", ("message", "note")),
                    ],
                )
            )
    parts.append("访客预警：")
    if not v_rows:
        parts.append(" - 无")
    for item in v_rows[: max(1, min(max_items, 5))]:
        if isinstance(item, dict):
            parts.append(
                _row(
                    item,
                    [
                        ("角色", ("name", "characterName")),
                        ("备注", ("note",)),
                        ("状态", ("status",)),
                    ],
                )
            )
    return "\n".join(parts)


def render_esi_status(status: Any, logs: Any, max_items: int = 5) -> str:
    parts = ["ESI 状态"]
    if isinstance(status, dict):
        for label, keys in (
            ("状态", ("status", "state")),
            ("端点", ("esiBase", "baseUrl", "url")),
            ("版本", ("version",)),
        ):
            value = pick(status, *keys)
            if value not in (None, ""):
                parts.append(f"{label} {clip(value)}")
    else:
        parts.append(clip(status, 100))
    log_rows = as_list(logs)
    if log_rows:
        parts.append("最近同步：")
        for item in log_rows[: max(1, min(max_items, 5))]:
            if isinstance(item, dict):
                parts.append(
                    _row(
                        item,
                        [
                            ("时间", ("createdAt", "time")),
                            ("目标", ("target", "characterName", "orgName")),
                            ("结果", ("status", "result")),
                            ("详情", ("message", "detail")),
                        ],
                    )
                )
    return "\n".join(parts)


HELP_TEXT = """eveMan 军团助手指令（/eve 开头）
查询：
  角色 <名称|ID> · 技能 <名称|ID> · 资产 <名称|ID>
  击杀 [角色|军团] <名称|ID> · 税 [YYYY-MM] · 市场 <物品> · 价格 <物品> [区域ID|区域名]
  建筑 · 外交 · 星图 <名称> [终点] · 总览 · 状态 · 舰队 · SRP
  配装 <角色> · 模拟 <舰船ID> <物品:数量> · 洞察 <类型> · 查 <关键词>
  分层 · 授权健康
报告：
  报告 <类型...>（可多选）· KB · KM · 燃料报告 · 受伤报告
  图 <kb|tax|fuel> 生成 PNG 图表
  类型：kb km fuel damage wallet industry market fleet tax auth audit backup insight
推送：
  订阅 [类型...] · 退订 [类型...] · 订阅列表
  类型：structure visitor daily weekly esi skills killboard kb km fuel damage wallet industry market fleet tax auth audit backup insight
绑定：
  绑定 <JWT Token|用户名 密码>（仅私聊）· 解绑 · 身份
写操作（需权限+确认）：
  舰队新建/舰队报名/舰队点名
  SRP提交/SRP审核/SRP发放
  报销/报销审核 · 招募审核 · 外交添加 · 移交审批
  ESI功能 · ESI开关 · ESI邮件/ESI窗口/ESI路径/ESI联系人/ESI舰队
  确认 <令牌> · 取消
向导：
  向导 舰队 · 向导 SRP · 向导 取消
通用：
  帮助 · 确认 <令牌> · 取消
自然语言：当前人格启用后可直接问“帮我看下 A 角色的技能队列”。"""


def render_fittings(rows: Any, detail: Any = None, max_items: int = 8) -> str:
    items = [row for row in as_list(rows) if isinstance(row, dict)]
    parts = ["角色配装"]
    if not items:
        parts.append(" - 暂无配装")
    for row in items[: max(1, min(max_items, 8))]:
        parts.append(
            _row(
                row,
                [
                    ("ID", ("id", "fittingId")),
                    ("名称", ("name",)),
                    ("舰船", ("shipTypeName", "shipTypeId")),
                    ("角色", ("characterName",)),
                    ("同步", ("syncedAt",)),
                ],
            )
        )
    if detail:
        parts.append("详情：" + clip(json.dumps(detail, ensure_ascii=False, default=str), 500))
    return "\n".join(parts)


def render_insight(data: Any, max_items: int = 8) -> str:
    rows = [row for row in as_list(data) if isinstance(row, dict)]
    if rows:
        parts = ["情报洞察"]
        for row in rows[: max(1, min(max_items, 8))]:
            parts.append(
                _row(
                    row,
                    [
                        ("角色", ("characterName", "name")),
                        ("组织", ("corporationName", "orgName", "allianceName")),
                        ("数值", ("score", "value", "amount", "sp")),
                        ("说明", ("reason", "note", "summary")),
                    ],
                )
            )
        return "\n".join(parts)
    if isinstance(data, dict) and data:
        return "情报洞察\n" + clip(json.dumps(data, ensure_ascii=False, default=str), 700)
    return "情报洞察\n - 暂无数据"


def render_search(groups: Any, max_items: int = 8) -> str:
    if not isinstance(groups, dict) or not groups:
        return "搜索\n - 暂无结果"
    parts = ["搜索结果"]
    for label, rows in groups.items():
        items = [row for row in as_list(rows) if isinstance(row, dict)]
        if not items:
            continue
        parts.append(f"{label}：")
        for row in items[: max(1, min(max_items, 5))]:
            parts.append(
                _row(
                    row,
                    [
                        ("ID", ("id", "characterId", "orgId", "killmailId")),
                        ("名称", ("name", "characterName", "typeName", "title")),
                        ("备注", ("note", "systemName", "detail")),
                    ],
                )
            )
    return "\n".join(parts)


def render_tiers(tiers: Any, gates: Any, max_items: int = 8) -> str:
    parts = ["成员分层与入团门槛"]
    tier_rows = [row for row in as_list(tiers) if isinstance(row, dict)]
    gate_rows = [row for row in as_list(gates) if isinstance(row, dict)]
    if tier_rows:
        parts.append("分层：")
        for row in tier_rows[: max(1, min(max_items, 8))]:
            parts.append(
                _row(
                    row,
                    [
                        ("名称", ("name", "tier", "characterName")),
                        ("技能点", ("sp", "totalSp", "minSp")),
                        ("人数", ("count", "members")),
                        ("要求", ("requirement", "note")),
                    ],
                )
            )
    if gate_rows:
        parts.append("门槛：")
        for row in gate_rows[: max(1, min(max_items, 8))]:
            parts.append(
                _row(
                    row,
                    [
                        ("组织", ("orgName", "orgId")),
                        ("最低SP", ("minSp",)),
                        ("安全", ("minSecurity",)),
                        ("启用", ("enabled",)),
                    ],
                )
            )
    if len(parts) == 1:
        parts.append(" - 暂无数据")
    return "\n".join(parts)


def render_audit(rows: Any, max_items: int = 8) -> str:
    items = [row for row in as_list(rows) if isinstance(row, dict)]
    parts = ["ESI 写操作审计"]
    if not items:
        parts.append(" - 暂无记录")
    for row in items[: max(1, min(max_items, 8))]:
        parts.append(
            _row(
                row,
                [
                    ("时间", ("createdAt", "time")),
                    ("角色", ("characterName", "characterId")),
                    ("动作", ("action", "feature", "operation")),
                    ("结果", ("status", "success", "result")),
                    ("详情", ("detail", "message")),
                ],
            )
        )
    return "\n".join(parts)


def render_backups(rows: Any, max_items: int = 8) -> str:
    items = [row for row in as_list(rows) if isinstance(row, dict)]
    parts = ["系统备份"]
    if not items:
        parts.append(" - 暂无备份")
    for row in items[: max(1, min(max_items, 8))]:
        parts.append(
            _row(
                row,
                [
                    ("名称", ("name", "filename")),
                    ("时间", ("createdAt", "time")),
                    ("大小", ("size", "bytes")),
                ],
            )
        )
    return "\n".join(parts)


def render_auth_health(accounts: Any, logs: Any, grants: Any, max_items: int = 8) -> str:
    acc = [row for row in as_list(accounts) if isinstance(row, dict)]
    log_rows = [row for row in as_list(logs) if isinstance(row, dict)]
    grant_rows = [row for row in as_list(grants) if isinstance(row, dict)]
    expired = [
        row for row in acc
        if str(pick(row, "status", "tokenStatus", default="")).lower() in ("expired", "invalid", "revoked")
        or pick(row, "expired", "isExpired") is True
    ]
    parts = [
        "授权健康",
        f"绑定角色 {len(acc)} / 异常 {len(expired)} / 军团授权 {len(grant_rows)}",
    ]
    for row in expired[: max_items]:
        parts.append(
            _row(
                row,
                [
                    ("角色", ("characterName", "characterId")),
                    ("状态", ("status", "tokenStatus")),
                    ("过期", ("expiresAt", "tokenExpiresAt")),
                ],
            )
        )
    if log_rows:
        parts.append("最近同步：")
        for row in log_rows[: min(max_items, 3)]:
            parts.append(
                _row(
                    row,
                    [
                        ("时间", ("createdAt", "time")),
                        ("目标", ("target", "characterName", "orgName")),
                        ("状态", ("status", "result")),
                    ],
                )
            )
    return "\n".join(parts)
