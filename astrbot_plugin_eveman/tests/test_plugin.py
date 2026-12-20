"""不依赖 AstrBot 运行时的插件单元测试。"""

from __future__ import annotations

import asyncio
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))


def _stub(name: str, **attrs) -> types.ModuleType:
    module = sys.modules.get(name)
    if module is None:
        module = types.ModuleType(name)
        sys.modules[name] = module
    for key, value in attrs.items():
        setattr(module, key, value)
    return module


DATA_DIR = tempfile.mkdtemp(prefix="eveman-test-")
_stub("astrbot")
_stub("astrbot.api")
_stub(
    "astrbot.api.util",
    get_astrbot_data_path=lambda: DATA_DIR,
    get_astrbot_plugin_data_path=lambda: DATA_DIR,
)
_stub("astrbot.core")
_stub("astrbot.core.utils")
_stub("astrbot.core.utils.astrbot_path", get_astrbot_data_path=lambda: DATA_DIR)
_stub(
    "aiohttp",
    ClientSession=object,
    ClientTimeout=object,
    ClientError=Exception,
)

from astrbot_plugin_eveman.crypto import decrypt_token, encrypt_token  # noqa: E402
from astrbot_plugin_eveman.render import (  # noqa: E402
    render_market,
    render_market_detail,
    render_overview,
    render_structures,
    render_taxes,
)
from astrbot_plugin_eveman.reports import build_report, resolve_org  # noqa: E402


class FakeAPI:
    def __init__(self, routes: dict[str, object]) -> None:
        self.routes = routes

    async def get(self, path: str, **kwargs):
        value = self.routes.get(path, [])
        return value() if callable(value) else value

    async def post(self, path: str, **kwargs):
        return self.routes.get(path, {})


class TestRender(unittest.TestCase):
    def test_overview(self) -> None:
        text = render_overview(
            {"alliances": 2, "corporations": 4, "members": 120, "monthTax": 1.2e9}
        )
        self.assertIn("联盟 2", text)
        self.assertIn("1.20B", text)

    def test_tax_summary_list(self) -> None:
        text = render_taxes(
            [{"orgName": "Test Corp", "year": 2026, "month": 1, "total": 1000, "payers": 3}],
            [],
            [],
        )
        self.assertIn("Test Corp", text)
        self.assertIn("汇总", text)

    def test_market_compare_list(self) -> None:
        text = render_market(
            [{"regionId": 10000002, "buy": 10, "sell": 12, "volume": 5}], []
        )
        self.assertIn("区域比价", text)
        self.assertIn("10000002", text)

    def test_market_detail_metrics(self) -> None:
        text = render_market_detail({
            "visible": True,
            "typeName": "三钛合金", "regionName": "吉他",
            "bestSell": 8.9, "bestBuy": 5.0,
            "sellOrders": 1, "sellVolume": 27704,
            "buyOrders": 0, "buyVolume": 0,
            "midPrice": 6.95, "spread": 3.9, "spreadPct": 56.1,
            "profit": 8.28, "profitRatePct": 165.6, "taxRate": 0.07,
            "dailyVolume": 3800000, "globalAvg": 8.17, "rating": "稳定",
            "tradeDays": "1/30", "volatilityPct": 0, "intradayPct": 0,
            "buySellRatio": 0, "top5SellPrice": 8.9, "top5BuyPrice": 0,
            "median30": 9.4, "deviationPct": -5.3,
            "taxEstimate": {"source": "estimate", "accountingLevel": 5, "brokerLevel": 5, "standing": 0},
        })
        self.assertIn("税后利润 8.28 ISK", text)
        self.assertIn("估算税率 7.0%", text)
        self.assertIn("卖单前5% 8.90", text)
        self.assertIn("会计学 5 级", text)

    def test_structures_show_state_and_fuel(self) -> None:
        text = render_structures(
            {},
            [{
                "name": "Keepstar",
                "systemName": "Jita",
                "state": "shield_vulnerable",
                "fuelHoursLeft": 60,
            }],
            [],
        )
        self.assertIn("状态 护盾易损", text)
        self.assertIn("剩余燃料 2.5 天", text)

    def test_structures_fuel_exhausted(self) -> None:
        text = render_structures(
            {},
            [{"name": "Astrahus", "state": "online", "fuelHoursLeft": 0}],
            [],
        )
        self.assertIn("状态 在线", text)
        self.assertIn("剩余燃料 已耗尽", text)


class TestReports(unittest.IsolatedAsyncioTestCase):
    async def test_kb_report(self) -> None:
        kills = [
            {
                "killmailId": 101,
                "victimShipName": "Rifter",
                "victimValue": 5_000_000,
                "finalAttackerCharacterName": "Pilot",
            }
        ]
        api = FakeAPI({"killmails": kills})
        text, cursor = await build_report("kb", api, 0, 8, since=100)
        self.assertIsNotNone(text)
        self.assertIn("KB 战报", text)
        self.assertIn("zkillboard.com/kill/101", text)
        self.assertEqual(cursor, 101)

        same, cursor = await build_report("kb", api, 0, 8, since=101)
        self.assertIsNone(same)
        self.assertEqual(cursor, 101)

    async def test_km_report(self) -> None:
        rows = [
            {
                "killmailId": 55,
                "victimCharacterName": "Victim",
                "victimShipName": "Merlin",
                "solarSystemName": "Jita",
                "victimValue": 2_000_000,
                "finalAttackerCharacterName": "Killer",
            }
        ]
        text, cursor = await build_report("km", FakeAPI({"killmails": rows}), 0, 8)
        self.assertIn("KM 击杀播报", text)
        self.assertIn("Victim", text)
        self.assertEqual(cursor, 55)

    async def test_fuel_report(self) -> None:
        structures = [
            {
                "id": "1",
                "name": "Keepstar",
                "systemName": "Jita",
                "fuelHoursLeft": 24,
                "state": "shield_vulnerable",
            }
        ]
        text, _ = await build_report(
            "fuel", FakeAPI({"structures": structures}), 0, 8, fuel_warning_hours=72
        )
        self.assertIn("建筑燃料报告", text)
        self.assertIn("Keepstar", text)
        self.assertIn("护盾易损", text)

    async def test_resolve_org(self) -> None:
        api = FakeAPI({"orgs": [{"id": 7, "name": "Test"}]})
        self.assertEqual(await resolve_org(api), 7)
        self.assertEqual(await resolve_org(api, 99), 99)


class TestCrypto(unittest.TestCase):
    def test_roundtrip(self) -> None:
        token = "example.jwt.token"
        encrypted = encrypt_token(token)
        self.assertNotEqual(encrypted, token)
        self.assertEqual(decrypt_token(encrypted), token)
        self.assertEqual(decrypt_token(token), token)


if __name__ == "__main__":
    unittest.main()
