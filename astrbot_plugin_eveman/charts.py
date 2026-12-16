"""图片化报告：用 Pillow 生成简单柱状图，缺少依赖时自动降级。"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Sequence

from .render import as_list, pick

try:
    from astrbot.api.util import get_astrbot_data_path
except ImportError:  # pragma: no cover
    from astrbot.core.utils.astrbot_path import get_astrbot_data_path


def chart_dir(plugin_name: str = "astrbot_plugin_eveman") -> Path:
    path = Path(get_astrbot_data_path()) / "plugin_data" / plugin_name / "charts"
    path.mkdir(parents=True, exist_ok=True)
    return path


def bar_chart_png(
    title: str,
    labels: Sequence[str],
    values: Sequence[float],
    out_path: Path,
    *,
    width: int = 900,
    height: int = 420,
) -> str | None:
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        return None
    if not labels or not values:
        return None
    pairs = sorted(zip(labels, values), key=lambda item: item[1], reverse=True)[:12]
    image = Image.new("RGB", (width, height), (24, 28, 38))
    draw = ImageDraw.Draw(image)
    draw.text((20, 16), title[:60], fill=(235, 240, 250))
    left, right, top, bottom = 170, width - 40, 60, height - 40
    maximum = max(float(value) for _, value in pairs) or 1.0
    row_height = max(12, (bottom - top) // len(pairs))
    for index, (label, value) in enumerate(pairs):
        y = top + index * row_height
        draw.text((16, y + 2), str(label)[:22], fill=(190, 205, 225))
        bar_width = int((right - left) * (float(value) / maximum))
        draw.rectangle(
            [left, y, left + max(2, bar_width), y + max(8, row_height - 6)],
            fill=(70, 150, 240),
        )
        draw.text(
            (left + max(2, bar_width) + 8, y + 2),
            f"{float(value):,.1f}",
            fill=(190, 205, 225),
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(out_path, format="PNG")
    return str(out_path)


async def chart_for_report(kind: str, api: Any, limit: int = 10) -> str | None:
    """按报告类型抓取数据并生成图片，返回本地 PNG 路径。"""
    kind = kind.lower()
    if kind == "tax":
        rows = [
            row
            for row in as_list(await api.get("taxes/ranking", params={"limit": limit}))
            if isinstance(row, dict)
        ]
        labels = [str(pick(row, "characterName", "name", default="?")) for row in rows]
        values = [float(pick(row, "amount", "total", default=0) or 0) for row in rows]
        return bar_chart_png("Tax Ranking (ISK)", labels, values, chart_dir() / "tax.png")
    if kind == "kb":
        stats = await api.get("killmails/stats")
        if not isinstance(stats, dict):
            return None
        labels = ["Kills", "Losses", "Kill Value(M)", "Loss Value(M)"]
        values = [
            float(pick(stats, "kills", default=0) or 0),
            float(pick(stats, "losses", default=0) or 0),
            float(pick(stats, "killValue", default=0) or 0) / 1e6,
            float(pick(stats, "lossValue", default=0) or 0) / 1e6,
        ]
        return bar_chart_png("Killboard", labels, values, chart_dir() / "kb.png")
    if kind == "fuel":
        rows = [
            row
            for row in as_list(
                await api.get("structures", params={"page": 1, "pageSize": 100})
            )
            if isinstance(row, dict)
        ]
        from datetime import datetime, timezone

        labels, values = [], []
        for row in rows:
            raw = pick(row, "fuelExpiresAt")
            if not raw:
                continue
            try:
                expire = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
                if expire.tzinfo is None:
                    expire = expire.replace(tzinfo=timezone.utc)
                days = max(0.0, (expire - datetime.now(timezone.utc)).total_seconds() / 86400)
            except ValueError:
                continue
            labels.append(str(pick(row, "name", "typeName", default="Structure"))[:20])
            values.append(days)
        return bar_chart_png("Structure Fuel (days)", labels, values, chart_dir() / "fuel.png")
    return None
