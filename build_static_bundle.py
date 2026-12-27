"""
Builds the self-contained GitHub Pages bundle inside ./docs/
Fetches REAL live market data (TGJU, Wallex, CoinGecko, Gold-API, VIX, Fear & Greed, 8 News RSS)
plus REAL 60-day historical OHLC candles for all core Iranian & crypto assets so the site
works 100% live and quantitatively on GitHub Pages without a paid backend server.
"""

from __future__ import annotations

import asyncio
import json
import shutil
from pathlib import Path

from analytics import get_market_overview_intelligence
from market_data import MarketDataService

ROOT = Path(__file__).resolve().parent
FRONTEND = ROOT / "frontend"
DOCS = ROOT / "docs"
DATA_DIR = DOCS / "data"

CORE_HISTORY_ASSETS = [
    "gold18",
    "gold24",
    "mesghal",
    "sekee",
    "sekeb",
    "nim",
    "rob",
    "gerami",
    "dollar",
    "usdt",
    "eur",
    "aed",
    "gbp",
    "bourse",
    "crypto_btc",
    "crypto_eth",
    "crypto_not",
    "crypto_sol",
    "crypto_ton",
    "crypto_xrp",
    "crypto_doge",
    "crypto_pepe",
    "crypto_paxg",
    "crypto_xaut",
    "re_tehran_north",
    "re_tehran_west",
    "re_tehran_chitgar",
    "re_tehran_east",
    "re_pardis_parand",
    "re_major_cities",
    "re_kish",
    "land_north",
    "land_tehran_suburb",
]


async def build_bundle() -> None:
    DOCS.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    # Copy frontend assets into docs/
    for fname in ["index.html", "styles.css", "activity-ribbon.css", "activity-ribbon.js", "app.js", "quant-engine.js"]:
        src = FRONTEND / fname
        if src.exists():
            shutil.copy2(src, DOCS / fname)

    # Add .nojekyll so GitHub Pages serves everything cleanly
    (DOCS / ".nojekyll").write_text("", encoding="utf-8")

    svc = MarketDataService()
    print("Fetching live market snapshot...")
    snapshot = await svc.get_full_snapshot(force_refresh=True)
    overview = get_market_overview_intelligence(snapshot)

    print(f"Fetching real 60-day OHLC candles for {len(CORE_HISTORY_ASSETS)} core assets...")
    hist_tasks = [svc.fetch_asset_history(aid, snapshot, days=60) for aid in CORE_HISTORY_ASSETS]
    hist_results = await asyncio.gather(*hist_tasks, return_exceptions=True)

    histories = {}
    for aid, res in zip(CORE_HISTORY_ASSETS, hist_results):
        if isinstance(res, dict) and res.get("candles"):
            histories[aid] = res

    bundle = {
        "ok": True,
        "generated_at": snapshot["timestamp_iso"],
        "snapshot": snapshot,
        "overview": overview,
        "histories": histories,
    }

    out_path = DATA_DIR / "market_bundle.json"
    out_path.write_text(json.dumps(bundle, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = out_path.stat().st_size / 1024.0
    print(
        f"Built docs/data/market_bundle.json ({size_kb:.1f} KB) | "
        f"Sources: {snapshot['sources']} | Histories: {len(histories)} | "
        f"IFSI: {snapshot['political']['tension_index']}/100"
    )


if __name__ == "__main__":
    asyncio.run(build_bundle())
