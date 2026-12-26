"""
Vercel Serverless API entrypoint for NabzBazar AI.
Bridges all /api/* endpoints to the exact same MarketDataService & Analytics engine.
"""

from __future__ import annotations

import asyncio
import json
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT_DIR = str(Path(__file__).resolve().parent.parent)
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from analytics import (
    analyze_asset_timing,
    answer_user_question,
    build_budget_plan,
    get_market_overview_intelligence,
    simulate_political_scenario,
)
from market_data import MarketDataService

market_service = MarketDataService()


def _run(coro):
    return asyncio.run(coro)


class handler(BaseHTTPRequestHandler):
    def _send_json(self, data: dict, status: int = 200) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        try:
            if path == "/api/snapshot":
                refresh = (qs.get("refresh", ["0"])[0]) == "1"
                snapshot = _run(market_service.get_full_snapshot(force_refresh=refresh))
                overview = get_market_overview_intelligence(snapshot)
                return self._send_json({"ok": True, "snapshot": snapshot, "overview": overview})

            if path == "/api/timing":
                asset_id = qs.get("asset", ["gold18"])[0] or "gold18"
                inv = float(qs.get("investment", ["100000000"])[0])
                days = int(qs.get("days", ["60"])[0])

                async def _load():
                    snap = await market_service.get_full_snapshot()
                    hist = await market_service.fetch_asset_history(asset_id, snap, days=days)
                    return analyze_asset_timing(snap, asset_id, investment_tmn=inv, history=hist)

                analysis = _run(_load())
                return self._send_json({"ok": True, "analysis": analysis})

            if path == "/api/political-sim":
                scenario = qs.get("scenario", ["live"])[0]
                snapshot = _run(market_service.get_full_snapshot())
                sim = simulate_political_scenario(snapshot, scenario)
                return self._send_json({"ok": True, "simulation": sim})

            return self._send_json({"ok": False, "error": "Not found"}, status=404)
        except Exception as exc:
            return self._send_json({"ok": False, "error": str(exc)}, status=500)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw_body = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
        try:
            body = json.loads(raw_body or "{}")
        except Exception:
            body = {}

        try:
            if path == "/api/advisor":
                snapshot = _run(market_service.get_full_snapshot())
                plan = build_budget_plan(
                    snapshot=snapshot,
                    budget_tmn=float(body.get("budget_tmn", 100_000_000)),
                    risk_level=str(body.get("risk_level", "balanced")),
                    horizon_months=int(body.get("horizon_months", 6)),
                    political_scenario=str(body.get("political_scenario", "live")),
                )
                return self._send_json({"ok": True, "plan": plan})

            if path == "/api/chat":
                snapshot = _run(market_service.get_full_snapshot())
                result = answer_user_question(snapshot, str(body.get("message", "")).strip())
                return self._send_json({"ok": True, **result})

            return self._send_json({"ok": False, "error": "Not found"}, status=404)
        except Exception as exc:
            return self._send_json({"ok": False, "error": str(exc)}, status=500)
