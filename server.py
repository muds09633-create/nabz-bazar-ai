"""
NabzBazar AI - Tornado Async Backend Server
Serves real-time Iranian & Global market analytics APIs and the RTL Persian Web App.
"""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

import tornado.ioloop
import tornado.web

from analytics import (
    analyze_asset_timing,
    answer_user_question,
    build_budget_plan,
    get_market_overview_intelligence,
    simulate_political_scenario,
)
from market_data import MarketDataService

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR / "frontend"
market_service = MarketDataService()


class BaseAPIHandler(tornado.web.RequestHandler):
    def set_default_headers(self) -> None:
        self.set_header("Content-Type", "application/json; charset=utf-8")
        self.set_header("Access-Control-Allow-Origin", "*")
        self.set_header("Access-Control-Allow-Headers", "Content-Type")
        self.set_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def options(self, *args, **kwargs) -> None:
        self.set_status(204)
        self.finish()

    def write_json(self, data: dict, status: int = 200) -> None:
        self.set_status(status)
        self.finish(json.dumps(data, ensure_ascii=False))


class SnapshotHandler(BaseAPIHandler):
    async def get(self) -> None:
        refresh = self.get_argument("refresh", "0") == "1"
        snapshot = await market_service.get_full_snapshot(force_refresh=refresh)
        overview = get_market_overview_intelligence(snapshot)
        self.write_json({"ok": True, "snapshot": snapshot, "overview": overview})


class AdvisorHandler(BaseAPIHandler):
    async def post(self) -> None:
        try:
            body = json.loads(self.request.body.decode("utf-8") or "{}")
        except Exception:
            body = {}
        budget_tmn = float(body.get("budget_tmn", 100_000_000))
        risk_level = str(body.get("risk_level", "balanced"))
        horizon_months = int(body.get("horizon_months", 6))
        political_scenario = str(body.get("political_scenario", "live"))

        snapshot = await market_service.get_full_snapshot()
        plan = build_budget_plan(
            snapshot=snapshot,
            budget_tmn=budget_tmn,
            risk_level=risk_level,
            horizon_months=horizon_months,
            political_scenario=political_scenario,
        )
        self.write_json({"ok": True, "plan": plan})


class TimingHandler(BaseAPIHandler):
    async def get(self) -> None:
        asset_id = self.get_argument("asset", "gold18") or "gold18"
        try:
            investment = float(self.get_argument("investment", "100000000"))
        except Exception:
            investment = 100_000_000.0
        try:
            days = int(self.get_argument("days", "60"))
        except Exception:
            days = 60
        snapshot = await market_service.get_full_snapshot()
        history = await market_service.fetch_asset_history(asset_id, snapshot, days=days)
        analysis = analyze_asset_timing(snapshot, asset_id, investment_tmn=investment, history=history)
        self.write_json({"ok": True, "analysis": analysis})


class PoliticalSimHandler(BaseAPIHandler):
    async def get(self) -> None:
        scenario = self.get_argument("scenario", "live")
        snapshot = await market_service.get_full_snapshot()
        sim = simulate_political_scenario(snapshot, scenario)
        self.write_json({"ok": True, "simulation": sim})


class ChatHandler(BaseAPIHandler):
    async def post(self) -> None:
        try:
            body = json.loads(self.request.body.decode("utf-8") or "{}")
        except Exception:
            body = {}
        message = str(body.get("message", "")).strip()
        snapshot = await market_service.get_full_snapshot()
        result = answer_user_question(snapshot, message)
        self.write_json({"ok": True, **result})


class IndexHandler(tornado.web.RequestHandler):
    def get(self) -> None:
        index_path = FRONTEND_DIR / "index.html"
        self.set_header("Content-Type", "text/html; charset=utf-8")
        self.finish(index_path.read_text(encoding="utf-8"))


def make_app() -> tornado.web.Application:
    return tornado.web.Application(
        [
            (r"/", IndexHandler),
            (r"/api/snapshot", SnapshotHandler),
            (r"/api/advisor", AdvisorHandler),
            (r"/api/timing", TimingHandler),
            (r"/api/political-sim", PoliticalSimHandler),
            (r"/api/chat", ChatHandler),
            (r"/(.*)", tornado.web.StaticFileHandler, {"path": str(FRONTEND_DIR)}),
        ],
        debug=False,
    )


async def main() -> None:
    port = int(os.environ.get("PORT", "8050"))
    # Warm up cache on startup so first browser load is instant
    print("Warming up live market feeds (TGJU, Wallex, CoinGecko, News)...")
    try:
        snap = await market_service.get_full_snapshot(force_refresh=True)
        print(
            f"Market feeds ready! Sources: {snap['sources']} | "
            f"Dollar: {snap['core_rates']['dollar_tmn']:,} TMN | "
            f"Gold 18K: {snap['core_rates']['gold18_tmn']:,} TMN | "
            f"Cryptos tracked: {len(snap['cryptos'])}"
        )
    except Exception as exc:
        print(f"Initial warm-up fallback used: {exc}")

    host = os.environ.get("HOST", "0.0.0.0")
    app = make_app()
    app.listen(port, address=host)
    print(f"NabzBazar AI server running at http://127.0.0.1:{port} (bound to {host}:{port})")
    await asyncio.Event().wait()


if __name__ == "__main__":
    asyncio.run(main())
