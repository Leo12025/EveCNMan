"""插件持久化数据：绑定、订阅、向导、确认令牌与去重状态。"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any, Callable

try:
    from astrbot.api.util import get_astrbot_data_path
except ImportError:  # 兼容旧版 AstrBot
    from astrbot.core.utils.astrbot_path import get_astrbot_data_path

DEFAULT_DATA: dict[str, Any] = {
    "bindings": {},
    "subscriptions": {},
    "sched_state": {},
    "wizards": {},
    "confirmations": {},
    "cooldowns": {},
    "write_audit": [],
}


class JsonStore:
    def __init__(self, plugin_name: str = "astrbot_plugin_eveman", filename: str = "state.json"):
        self.path = (
            Path(get_astrbot_data_path()) / "plugin_data" / plugin_name / filename
        )
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = asyncio.Lock()
        self._data: dict[str, Any] = self._load()

    def _load(self) -> dict[str, Any]:
        if not self.path.exists():
            return {key: value.copy() if isinstance(value, (dict, list)) else value
                    for key, value in DEFAULT_DATA.items()}
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            if not isinstance(raw, dict):
                raise ValueError("state file is not a dict")
        except (OSError, ValueError, TypeError):
            return {key: value.copy() if isinstance(value, (dict, list)) else value
                    for key, value in DEFAULT_DATA.items()}
        merged = {key: value for key, value in DEFAULT_DATA.items()}
        merged.update(raw)
        return merged

    def _flush(self) -> None:
        tmp = self.path.with_suffix(self.path.suffix + ".tmp")
        tmp.write_text(
            json.dumps(self._data, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        tmp.replace(self.path)

    async def get(self, key: str, default: Any = None) -> Any:
        async with self._lock:
            return self._data.get(key, default)

    async def set(self, key: str, value: Any) -> None:
        async with self._lock:
            self._data[key] = value
            self._flush()

    async def update(self, key: str, updater: Callable[[Any], Any]) -> Any:
        async with self._lock:
            value = updater(self._data.get(key))
            self._data[key] = value
            self._flush()
            return value

    async def delete(self, key: str) -> None:
        async with self._lock:
            self._data.pop(key, None)
            self._flush()

    def snapshot(self) -> dict[str, Any]:
        return dict(self._data)
