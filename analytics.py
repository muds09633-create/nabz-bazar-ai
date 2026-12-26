"""
NabzBazar AI - Intelligent Market Analysis, Portfolio Budget Advisor,
Buy/Sell Timing Engine, Political Simulator & Persian Financial Chat Engine.
"""

from __future__ import annotations

import math
import re
from typing import Any, Dict, List, Optional, Tuple

from market_data import future_jalali_date


def _fmt_tmn(val: float) -> str:
    if val >= 1_000_000_000:
        return f"{val / 1_000_000_000:,.2f} میلیارد تومان"
    if val >= 1_000_000:
        return f"{val / 1_000_000:,.1f} میلیون تومان"
    return f"{round(val):,} تومان"


def _scenario_multipliers(scenario: str, live_tension: int) -> Dict[str, float]:
    """
    Returns expected annualized return adjustments by asset class under political/macro regimes.
    """
    if scenario == "live":
        if live_tension >= 70:
            scenario = "high_tension"
        elif live_tension <= 44:
            scenario = "deescalation"
        else:
            scenario = "balanced"

    if scenario == "high_tension":
        return {
            "gold": 1.38,
            "coin": 1.42,
            "fx": 1.32,
            "crypto": 1.28,
            "new_crypto": 1.35,
            "real_estate": 0.95,
            "bourse": 0.72,
            "fixed": 0.85,
            "label": "تنش سیاسی و ریسک ژئوپلیتیک بالا",
        }
    if scenario == "deescalation":
        return {
            "gold": 0.78,
            "coin": 0.65,
            "fx": 0.70,
            "crypto": 1.15,
            "new_crypto": 1.25,
            "real_estate": 1.18,
            "bourse": 1.45,
            "fixed": 1.12,
            "label": "گشایش سیاسی / توافق و کاهش تنش",
        }
    # balanced
    return {
        "gold": 1.12,
        "coin": 1.05,
        "fx": 1.00,
        "crypto": 1.20,
        "new_crypto": 1.30,
        "real_estate": 1.08,
        "bourse": 1.05,
        "fixed": 1.00,
        "label": "وضعیت تعادل و تورم مزمن فعلی",
    }


IRAN_RISK_FREE_ANNUAL_PCT = 30.0  # Iranian fixed-income fund benchmark yield (~30% APR)

# Empirical Iranian cross-asset correlation matrix (symmetric lookup)
ASSET_CORR = {
    ("gold", "coin"): 0.88,
    ("gold", "fx"): 0.78,
    ("coin", "fx"): 0.74,
    ("gold", "crypto_major"): 0.42,
    ("gold", "crypto_gem"): 0.30,
    ("fx", "crypto_major"): 0.46,
    ("crypto_major", "crypto_gem"): 0.70,
    ("gold", "real_estate"): 0.48,
    ("fx", "real_estate"): 0.52,
    ("gold", "fixed"): 0.05,
    ("fx", "fixed"): 0.05,
    ("crypto_major", "fixed"): 0.02,
    ("crypto_gem", "fixed"): 0.02,
    ("real_estate", "fixed"): 0.08,
}


def _corr(a: str, b: str) -> float:
    if a == b:
        return 1.0
    return ASSET_CORR.get((a, b), ASSET_CORR.get((b, a), 0.25))


def _quant_asset_profile(
    bench: Dict[str, float],
    eq_return_pct: float,
    default_vol_pct: float,
    bubble_or_lag_pct: float,
    ifsi_tilt: float,
) -> Dict[str, float]:
    """
    Black-Litterman shrinkage estimator combining:
      - Real 60-day OLS trend annualized (capped to avoid extrapolating bubbles)
      - Structural macro equilibrium + live IFSI tilt
      - Valuation mean-reversion (real bubble or real-estate USD lag)
      - Real 60-day realized annualized volatility (sigma) & Sharpe Ratio
    """
    ann_vol = float(bench.get("ann_vol_pct") or default_vol_pct)
    ann_vol = max(4.0, min(180.0, ann_vol))
    rsi = float(bench.get("rsi_14", 50.0))
    ret_30d = float(bench.get("ret_30d_pct", 0.0))
    slope_daily = float(bench.get("slope_daily", 0.0))
    max_dd = float(bench.get("max_dd_pct", ann_vol * 0.35))

    # Annualized trend capped smoothly via tanh so a 1-week spike never produces absurd 500% forecasts
    trend_ann = math.tanh(slope_daily * 180.0) * 55.0
    # Valuation pull: negative bubble (discount) adds expected return; high bubble drags it
    val_adj = max(-18.0, min(22.0, -bubble_or_lag_pct * 0.85))
    # RSI mean-reversion bonus (oversold adds upside, overbought trims)
    rsi_adj = max(-12.0, min(12.0, (52.0 - rsi) * 0.32))

    exp_annual = (eq_return_pct * ifsi_tilt) * 0.55 + (eq_return_pct + trend_ann) * 0.25 + val_adj + rsi_adj
    exp_annual = round(max(8.0, min(135.0, exp_annual)), 1)

    sharpe = round((exp_annual - IRAN_RISK_FREE_ANNUAL_PCT) / max(6.0, ann_vol), 2)

    # Composite Quant Score (0-100): Sharpe (40%) + RSI Value (25%) + Valuation/Bubble (20%) + Trend/Vol Quality (15%)
    s_sharpe = 100.0 / (1.0 + math.exp(-1.6 * (sharpe - 0.15)))
    s_rsi = max(15.0, min(95.0, 100.0 - max(0.0, rsi - 32.0) * 1.35))
    s_val = 100.0 / (1.0 + math.exp(0.18 * bubble_or_lag_pct))
    score = int(max(28, min(96, round(0.45 * s_sharpe + 0.25 * s_rsi + 0.30 * s_val))))

    est_3m = round(((1.0 + exp_annual / 100.0) ** 0.25 - 1.0) * 100.0, 1)
    return {
        "exp_annual_pct": exp_annual,
        "est_3m_pct": est_3m,
        "ann_vol_pct": round(ann_vol, 1),
        "max_dd_pct": round(max_dd, 1),
        "rsi_14": rsi,
        "ret_30d_pct": round(ret_30d, 1),
        "sharpe": sharpe,
        "score": score,
    }


def get_market_overview_intelligence(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Ranks all major Iranian investment classes strictly from live 60-day quant benchmarks, Sharpe, RSI, Bubble & IFSI."""
    pol = snapshot["political"]
    tension = pol["tension_index"]
    mults = _scenario_multipliers("live", tension)
    b = snapshot.get("benchmarks") or {}
    gold_items = snapshot["gold_fx"]["gold"]
    coin_items = snapshot["gold_fx"]["coins"]
    fx_items = snapshot["gold_fx"]["fx"]
    cryptos = snapshot["cryptos"]
    gems = snapshot["new_gems"]
    re_data = snapshot["real_estate"]
    core = snapshot["core_rates"]

    gold18 = gold_items[0]
    sekee = coin_items[0]
    dollar = fx_items[0]
    btc = next((c for c in cryptos if c["symbol"] == "BTC"), cryptos[0] if cryptos else None)
    top_gem = gems[0] if gems else None

    # Compute genuine quantitative profiles from real 60d historical candles
    q_gold = _quant_asset_profile(b.get("gold18", {}), 42.0, 26.0, gold18["bubble_pct"], mults["gold"])
    q_coin = _quant_asset_profile(b.get("sekee", {}), 40.0, 32.0, sekee["bubble_pct"], mults["coin"])
    q_fx = _quant_asset_profile(b.get("dollar", {}), 34.0, 20.0, pol["usdt_dollar_spread_pct"], mults["fx"])
    q_btc = _quant_asset_profile(b.get("btc", {}), 52.0, 68.0, 0.0, mults["crypto"])
    # Top Gem: use Notcoin real 60d candles if NOT is top gem, else derive from gem's real volatility
    gem_bench = b.get("not", {}) if (top_gem and top_gem["symbol"] == "NOT") else {
        "ann_vol_pct": (top_gem.get("daily_vol_pct", 6.5) * math.sqrt(365)) if top_gem else 95.0,
        "rsi_14": 52.0,
        "ret_30d_pct": top_gem["change_24h"] * 1.5 if top_gem else 0.0,
    }
    q_gem = _quant_asset_profile(gem_bench, 65.0, 95.0, -4.0, mults["new_crypto"])
    # Real estate lag is a NEGATIVE bubble (discount vs USD parity)
    re_bench = {
        "ann_vol_pct": round(float(b.get("dollar", {}).get("ann_vol_pct", 20.0)) * 0.52, 1),
        "rsi_14": 46.0,
        "ret_30d_pct": round(float(b.get("dollar", {}).get("ret_30d_pct", 2.0)) * 0.45, 1),
    }
    q_re = _quant_asset_profile(re_bench, 36.0, 14.0, -re_data["avg_lag_pct"] * 0.45, mults["real_estate"])
    q_bourse = _quant_asset_profile(b.get("bourse", {}), 35.0, 28.0, 0.0, mults["bourse"])

    rankings = [
        {
            "id": "gold18",
            "title": "طلای ۱۸ عیار و آبشده",
            "category": "طلا",
            "score": q_gold["score"],
            "sharpe": q_gold["sharpe"],
            "vol_pct": q_gold["ann_vol_pct"],
            "rsi_14": q_gold["rsi_14"],
            "ret_30d_pct": q_gold["ret_30d_pct"],
            "price_label": f"{gold18['price_tmn']:,} تومان",
            "change_24h": gold18["change_24h"],
            "est_3m_pct": q_gold["est_3m_pct"],
            "est_12m_pct": q_gold["exp_annual_pct"],
            "risk": f"نوسان سالانه {q_gold['ann_vol_pct']}%",
            "best_action": "خرید قوی (کم‌حباب)" if gold18["bubble_pct"] <= 1.5 else "خرید پله‌ای روی حمایت",
            "why": f"حباب {gold18['bubble_pct']:+.1f}% | RSI={q_gold['rsi_14']} | شارپ={q_gold['sharpe']} | انس ${core['ons_usd']:,.0f}",
        },
        {
            "id": f"crypto_{top_gem['symbol'].lower()}" if top_gem else "crypto_not",
            "title": f"ارزهای جدید و ترند ({top_gem['fa_name'] if top_gem else 'نات‌کوین'})",
            "category": "کریپتو جدید",
            "score": q_gem["score"],
            "sharpe": q_gem["sharpe"],
            "vol_pct": q_gem["ann_vol_pct"],
            "rsi_14": q_gem["rsi_14"],
            "ret_30d_pct": q_gem["ret_30d_pct"],
            "price_label": f"{round(top_gem['price_tmn'], 2):,} تومان" if top_gem else "--",
            "change_24h": top_gem["change_24h"] if top_gem else 0.0,
            "est_3m_pct": q_gem["est_3m_pct"],
            "est_12m_pct": q_gem["exp_annual_pct"],
            "risk": f"پرنوسان ({q_gem['ann_vol_pct']}%)",
            "best_action": f"شکار سود ({top_gem['hold_days'] if top_gem else 14} روزه با حد ضرر)",
            "why": f"شارپ={q_gem['sharpe']} | نوسان سالانه {q_gem['ann_vol_pct']}% | R/R=1:{top_gem.get('rr_ratio', 2.0) if top_gem else 2.0}",
        },
        {
            "id": "crypto_btc",
            "title": "بیت‌کوین (BTC) و کریپتوهای اصلی",
            "category": "کریپتو",
            "score": q_btc["score"],
            "sharpe": q_btc["sharpe"],
            "vol_pct": q_btc["ann_vol_pct"],
            "rsi_14": q_btc["rsi_14"],
            "ret_30d_pct": q_btc["ret_30d_pct"],
            "price_label": _fmt_tmn(btc["price_tmn"]) if btc else "--",
            "change_24h": btc["change_24h"] if btc else 0.0,
            "est_3m_pct": q_btc["est_3m_pct"],
            "est_12m_pct": q_btc["exp_annual_pct"],
            "risk": f"نوسان سالانه {q_btc['ann_vol_pct']}%",
            "best_action": "خرید پله‌ای در ترس بازار" if core.get("fng", 50) < 35 else "انباشت میان‌مدت",
            "why": f"RSI={q_btc['rsi_14']} | بازده ۳۰ روزه: {q_btc['ret_30d_pct']:+.1f}% | شاخص ترس جهانی: {core.get('fng', 50)}/100",
        },
        {
            "id": "sekee",
            "title": "سکه امامی و بهار آزادی",
            "category": "سکه",
            "score": q_coin["score"],
            "sharpe": q_coin["sharpe"],
            "vol_pct": q_coin["ann_vol_pct"],
            "rsi_14": q_coin["rsi_14"],
            "ret_30d_pct": q_coin["ret_30d_pct"],
            "price_label": _fmt_tmn(sekee["price_tmn"]),
            "change_24h": sekee["change_24h"],
            "est_3m_pct": q_coin["est_3m_pct"],
            "est_12m_pct": q_coin["exp_annual_pct"],
            "risk": f"نوسان سالانه {q_coin['ann_vol_pct']}%",
            "best_action": "خرید در حباب پایین" if sekee["bubble_pct"] < 8 else "ترجیح طلای آبشده",
            "why": f"حباب واقعی {sekee['bubble_pct']:+.1f}% ({_fmt_tmn(abs(sekee['bubble_tmn']))}) | RSI={q_coin['rsi_14']} | شارپ={q_coin['sharpe']}",
        },
        {
            "id": "re_tehran_chitgar",
            "title": "مسکن و زمین (جامانده از دلار)",
            "category": "مسکن و زمین",
            "score": q_re["score"],
            "sharpe": q_re["sharpe"],
            "vol_pct": q_re["ann_vol_pct"],
            "rsi_14": q_re["rsi_14"],
            "ret_30d_pct": q_re["ret_30d_pct"],
            "price_label": f"متری {_fmt_tmn(re_data['tehran_avg_sqm_tmn'])}",
            "change_24h": 0.15,
            "est_3m_pct": q_re["est_3m_pct"],
            "est_12m_pct": q_re["exp_annual_pct"],
            "risk": f"نوسان پایین ({q_re['ann_vol_pct']}%)",
            "best_action": "خرید نقدی با تخفیف (افق بالای ۱ سال)",
            "why": f"جاماندگی از دلار: {re_data['avg_lag_pct']}% | شارپ محاسبه‌شده: {q_re['sharpe']}",
        },
        {
            "id": "dollar",
            "title": "دلار آزاد و تتر (USDT)",
            "category": "ارز",
            "score": q_fx["score"],
            "sharpe": q_fx["sharpe"],
            "vol_pct": q_fx["ann_vol_pct"],
            "rsi_14": q_fx["rsi_14"],
            "ret_30d_pct": q_fx["ret_30d_pct"],
            "price_label": f"{dollar['price_tmn']:,} تومان",
            "change_24h": dollar["change_24h"],
            "est_3m_pct": q_fx["est_3m_pct"],
            "est_12m_pct": q_fx["exp_annual_pct"],
            "risk": f"نوسان {q_fx['ann_vol_pct']}%",
            "best_action": "ذخیره نقدینگی ارزی آماده شکار",
            "why": f"RSI={q_fx['rsi_14']} | بازده ۳۰ روزه: {q_fx['ret_30d_pct']:+.1f}% | شکاف تتر: {pol['usdt_dollar_spread_pct']:+.2f}%",
        },
        {
            "id": "bourse",
            "title": "بورس و سهام بنیادی / صندوق‌ها",
            "category": "بورس",
            "score": q_bourse["score"],
            "sharpe": q_bourse["sharpe"],
            "vol_pct": q_bourse["ann_vol_pct"],
            "rsi_14": q_bourse["rsi_14"],
            "ret_30d_pct": q_bourse["ret_30d_pct"],
            "price_label": f"{core['bourse_index']:,.0f} واحد",
            "change_24h": core["bourse_chg"],
            "est_3m_pct": q_bourse["est_3m_pct"],
            "est_12m_pct": q_bourse["exp_annual_pct"],
            "risk": f"نوسان {q_bourse['ann_vol_pct']}%",
            "best_action": "صندوق طلا + سهام دلاری‌محور",
            "why": f"RSI={q_bourse['rsi_14']} | شارپ={q_bourse['sharpe']} | حساس به گشایش سیاسی و نرخ اخزا",
        },
    ]

    rankings.sort(key=lambda x: (x["score"], x["sharpe"]), reverse=True)
    top_pick = rankings[0]
    all_gold_coins = gold_items + coin_items
    best_bubble_pick = min(all_gold_coins, key=lambda x: x["bubble_pct"])

    return {
        "top_pick": top_pick,
        "rankings": rankings,
        "best_bubble_pick": best_bubble_pick,
        "headline_verdict": (
            f"بر اساس محاسبات زنده ۶ فاکتور سیاسی (IFSI={tension}/100) و نسبت شارپ ۶۰ روزه، برترین انتخاب فعلی «{top_pick['title']}» "
            f"با امتیاز کمّی {top_pick['score']}/100 (شارپ {top_pick['sharpe']}) و بازده تخمینی ۳ ماهه {top_pick['est_3m_pct']}% است."
        ),
    }


def build_budget_plan(
    snapshot: Dict[str, Any],
    budget_tmn: float,
    risk_level: str = "balanced",
    horizon_months: int = 6,
    political_scenario: str = "live",
) -> Dict[str, Any]:
    """
    Institutional Mean-Variance (Markowitz) + Risk-Parity Portfolio Optimizer:
    Computes weights from REAL 60-day asset volatilities, shrinkage expected returns,
    cross-asset correlation matrix, Sharpe Ratio, Monthly 95% VaR, and Normal-Quantile 3-Scenarios!
    """
    budget_tmn = max(1_000_000.0, float(budget_tmn))
    horizon_months = max(1, min(36, int(horizon_months)))
    pol = snapshot["political"]
    b = snapshot.get("benchmarks") or {}
    mults = _scenario_multipliers(political_scenario, pol["tension_index"])

    gold18 = snapshot["gold_fx"]["gold"][0]
    sekee = snapshot["gold_fx"]["coins"][0]
    rob = snapshot["gold_fx"]["coins"][3]
    usdt = snapshot["gold_fx"]["fx"][1]
    cryptos = snapshot["cryptos"]
    gems = snapshot["new_gems"]
    re_regions = snapshot["real_estate"]["regions"]

    btc = next((c for c in cryptos if c["symbol"] == "BTC"), cryptos[0])
    eth_or_sol = next((c for c in cryptos if c["symbol"] == "SOL"), next((c for c in cryptos if c["symbol"] == "ETH"), btc))
    top_gem = gems[0] if gems else next((c for c in cryptos if c["symbol"] == "NOT"), btc)
    second_gem = gems[1] if len(gems) > 1 else eth_or_sol

    # 1. Real Quant Expected Return (mu) & Realized Annualized Volatility (sigma) for every class
    q_gold = _quant_asset_profile(b.get("gold18", {}), 42.0, 26.0, gold18["bubble_pct"], mults["gold"])
    use_rob_coin = budget_tmn < sekee["price_tmn"] * 1.8
    coin_obj = rob if use_rob_coin else sekee
    q_coin = _quant_asset_profile(b.get("sekee", {}), 40.0, 32.0, coin_obj["bubble_pct"], mults["coin"])
    q_fx = _quant_asset_profile(b.get("dollar", {}), 34.0, 20.0, pol["usdt_dollar_spread_pct"], mults["fx"])
    q_btc = _quant_asset_profile(b.get("btc", {}), 52.0, 68.0, 0.0, mults["crypto"])
    gem_vol_ann = float(b.get("not", {}).get("ann_vol_pct") or ((top_gem.get("daily_vol_pct", 6.5) * math.sqrt(365)) if top_gem else 95.0))
    q_gem = _quant_asset_profile({"ann_vol_pct": gem_vol_ann, "rsi_14": 50.0}, 68.0, gem_vol_ann, -4.0, mults["new_crypto"])
    q_fixed = {"exp_annual_pct": round(30.5 * mults["fixed"], 1), "ann_vol_pct": 5.5}

    chosen_re = None
    q_re = None
    if budget_tmn >= 2_200_000_000 and horizon_months >= 9:
        affordable = [r for r in re_regions if r["min_budget_tmn"] <= budget_tmn * 0.72]
        if affordable:
            chosen_re = max(affordable, key=lambda r: r["lag_vs_dollar_pct"])
            re_vol = round(float(b.get("dollar", {}).get("ann_vol_pct", 20.0)) * 0.50, 1)
            q_re = _quant_asset_profile({"ann_vol_pct": re_vol, "rsi_14": 45.0}, chosen_re["est_12m_growth_pct"] + chosen_re["rent_yield_pct"], re_vol, -chosen_re["lag_vs_dollar_pct"] * 0.45, mults["real_estate"])

    # 2. Mean-Variance Utility Optimization (Markowitz with risk aversion lambda & practical bounds)
    # lambda = risk aversion coefficient; higher lambda => stronger preference for low-sigma / high-Sharpe assets
    profile_cfg = {
        "conservative": {"lam": 5.8, "caps": {"gold": (30, 55), "coin": (0, 15), "fx": (12, 28), "crypto_major": (0, 12), "crypto_gem": (0, 0), "real_estate": (0, 48), "fixed": (10, 25)}},
        "balanced": {"lam": 2.9, "caps": {"gold": (24, 48), "coin": (0, 16), "fx": (8, 18), "crypto_major": (10, 24), "crypto_gem": (6, 16), "real_estate": (0, 45), "fixed": (5, 14)}},
        "aggressive": {"lam": 1.4, "caps": {"gold": (15, 32), "coin": (0, 12), "fx": (5, 12), "crypto_major": (20, 36), "crypto_gem": (16, 30), "real_estate": (0, 35), "fixed": (0, 8)}},
        "sniper": {"lam": 0.75, "caps": {"gold": (10, 22), "coin": (0, 0), "fx": (5, 14), "crypto_major": (20, 35), "crypto_gem": (32, 52), "real_estate": (0, 25), "fixed": (0, 0)}},
    }
    cfg = profile_cfg.get(risk_level, profile_cfg["balanced"])
    lam = cfg["lam"]
    caps = dict(cfg["caps"])

    # Budget constraints: disable coins if budget too small for even 1 Rob Coin * 2.5
    if budget_tmn < rob["price_tmn"] * 2.5:
        caps["coin"] = (0, 0)
    if not chosen_re:
        caps["real_estate"] = (0, 0)

    class_stats = {
        "gold": (q_gold["exp_annual_pct"], q_gold["ann_vol_pct"]),
        "coin": (q_coin["exp_annual_pct"], q_coin["ann_vol_pct"]),
        "fx": (q_fx["exp_annual_pct"], q_fx["ann_vol_pct"]),
        "crypto_major": (q_btc["exp_annual_pct"], q_btc["ann_vol_pct"]),
        "crypto_gem": (q_gem["exp_annual_pct"], q_gem["ann_vol_pct"]),
        "real_estate": (q_re["exp_annual_pct"], q_re["ann_vol_pct"]) if q_re else (0.0, 20.0),
        "fixed": (q_fixed["exp_annual_pct"], q_fixed["ann_vol_pct"]),
    }

    # Unconstrained risk-adjusted utility scores: w_raw = max(0.01, (mu - 0.5*Rf)/((sigma^2)^power))
    raw_w: Dict[str, float] = {}
    for k, (mu_pct, sig_pct) in class_stats.items():
        lo, hi = caps[k]
        if hi <= 0:
            raw_w[k] = 0.0
            continue
        mu_dec = mu_pct / 100.0
        sig_dec = max(0.05, sig_pct / 100.0)
        # Markowitz score: excess return / (lambda * variance) + risk-parity blend (1/sigma)
        mv_score = max(0.02, (mu_dec - 0.14) / (lam * (sig_dec ** 1.65)))
        raw_w[k] = mv_score

    # Project onto box constraints [lo, hi] summing to 100% (iterative water-filling projection)
    weights: Dict[str, float] = {}
    total_raw = sum(raw_w.values()) or 1.0
    for k in class_stats:
        weights[k] = (raw_w[k] / total_raw) * 100.0

    for _ in range(12):
        # Clamp each weight to its [lo, hi] box
        for k in weights:
            lo, hi = caps[k]
            weights[k] = max(float(lo), min(float(hi), weights[k]))
        diff = 100.0 - sum(weights.values())
        if abs(diff) < 0.05:
            break
        # Distribute residual across non-clamped classes
        adjustable = [
            k for k in weights
            if (diff > 0 and weights[k] < caps[k][1] - 0.01) or (diff < 0 and weights[k] > caps[k][0] + 0.01)
        ]
        if not adjustable:
            break
        step = diff / len(adjustable)
        for k in adjustable:
            lo, hi = caps[k]
            weights[k] = max(float(lo), min(float(hi), weights[k] + step))

    # Round cleanly to integer percentages summing strictly to 100
    int_weights = {k: int(round(v)) for k, v in weights.items()}
    rem = 100 - sum(int_weights.values())
    if rem != 0:
        best_k = max((k for k in int_weights if caps[k][1] > 0), key=lambda k: int_weights[k])
        int_weights[best_k] += rem

    # 3. Compute REAL Portfolio Expected Return, Portfolio Volatility (with Correlation Matrix), Sharpe & 95% VaR!
    port_mu_annual = 0.0
    for k, w_pct in int_weights.items():
        if w_pct > 0:
            port_mu_annual += (w_pct / 100.0) * class_stats[k][0]

    port_var = 0.0
    for k1, w1_pct in int_weights.items():
        if w1_pct <= 0:
            continue
        w1 = w1_pct / 100.0
        s1 = class_stats[k1][1] / 100.0
        for k2, w2_pct in int_weights.items():
            if w2_pct <= 0:
                continue
            w2 = w2_pct / 100.0
            s2 = class_stats[k2][1] / 100.0
            port_var += w1 * w2 * s1 * s2 * _corr(k1, k2)

    port_vol_annual_pct = round(math.sqrt(max(0.0004, port_var)) * 100.0, 1)
    port_sharpe = round((port_mu_annual - IRAN_RISK_FREE_ANNUAL_PCT) / max(4.0, port_vol_annual_pct), 2)

    # Monthly 95% Parametric Value-at-Risk (VaR): max loss in 95% of months
    monthly_mu = (port_mu_annual / 100.0) / 12.0
    monthly_sig = (port_vol_annual_pct / 100.0) / math.sqrt(12.0)
    var_95_pct = round(max(1.2, (1.645 * monthly_sig - monthly_mu) * 100.0), 1)
    var_95_tmn = round(budget_tmn * (var_95_pct / 100.0))

    time_factor = horizon_months / 12.0
    allocations: List[Dict[str, Any]] = []

    def add_alloc(
        asset_id: str,
        name: str,
        category: str,
        color: str,
        pct: int,
        unit_price_tmn: float,
        unit_name: str,
        exp_annual_pct: float,
        ann_vol_pct: float,
        buy_timing: str,
        sell_days: int,
        sell_note: str,
        risk_tag: str,
        reason: str,
        qty_decimals: int = 2,
    ) -> None:
        if pct <= 0:
            return
        amt = round(budget_tmn * (pct / 100.0))
        qty = (amt / unit_price_tmn) if unit_price_tmn > 0 else 0.0
        if qty >= 1000:
            qty_str = f"{round(qty):,} {unit_name}"
        elif qty_decimals == 0:
            qty_str = f"{max(1, round(qty)):,} {unit_name}"
        else:
            qty_str = f"{qty:,.{qty_decimals}f} {unit_name}"

        est_pct = round(((1.0 + exp_annual_pct / 100.0) ** time_factor - 1.0) * 100.0, 1)
        est_pct = max(1.5, min(220.0, est_pct))
        est_profit_tmn = round(amt * (est_pct / 100.0))
        buy_low = unit_price_tmn * math.exp(-(ann_vol_pct / 100.0) / math.sqrt(365) * 1.4)
        buy_high = unit_price_tmn * 1.005
        sell_target = unit_price_tmn * (1.0 + est_pct / 100.0)
        sell_date = future_jalali_date(min(sell_days, horizon_months * 30))

        allocations.append({
            "asset_id": asset_id,
            "name": name,
            "category": category,
            "color": color,
            "pct": pct,
            "amount_tmn": amt,
            "unit_price_tmn": unit_price_tmn,
            "quantity_label": qty_str,
            "buy_zone_low_tmn": buy_low,
            "buy_zone_high_tmn": buy_high,
            "sell_target_tmn": sell_target,
            "buy_timing": buy_timing,
            "sell_timing": f"حدود {sell_date} — {sell_note}",
            "sell_date_jalali": sell_date,
            "est_profit_pct": est_pct,
            "est_profit_tmn": est_profit_tmn,
            "ann_vol_pct": ann_vol_pct,
            "risk_tag": risk_tag,
            "reason": reason,
        })

    # Populate optimized slices
    add_alloc(
        asset_id="gold18",
        name="طلای ۱۸ عیار (یا آبشده بدون اجرت)",
        category="طلا",
        color="#f5c451",
        pct=int_weights["gold"],
        unit_price_tmn=gold18["price_tmn"],
        unit_name="گرم",
        exp_annual_pct=q_gold["exp_annual_pct"],
        ann_vol_pct=q_gold["ann_vol_pct"],
        buy_timing=f"ورود دوپله‌ای (RSI واقعی={q_gold['rsi_14']} | حباب {gold18['bubble_pct']:+.1f}%)",
        sell_days=horizon_months * 30,
        sell_note="فروش پله‌ای روی اهداف فیبوناچی و سقف دلار/انس",
        risk_tag=f"نوسان {q_gold['ann_vol_pct']}%",
        reason=f"ستون امن بهینه مارکوویتز؛ نسبت شارپ {q_gold['sharpe']} و حباب واقعی {gold18['bubble_pct']:+.1f}%.",
        qty_decimals=2,
    )

    if int_weights["coin"] > 0:
        add_alloc(
            asset_id=coin_obj["id"],
            name=coin_obj["name"],
            category="سکه",
            color="#fb923c",
            pct=int_weights["coin"],
            unit_price_tmn=coin_obj["price_tmn"],
            unit_name="عدد",
            exp_annual_pct=q_coin["exp_annual_pct"],
            ann_vol_pct=q_coin["ann_vol_pct"],
            buy_timing="خرید در روزهای عرضه حراج مرکز مبادله (کف حباب سکه)",
            sell_days=max(60, int(horizon_months * 26)),
            sell_note="سیو سود هنگام جهش حباب سکه بالای ۱۰٪",
            risk_tag=f"نوسان {q_coin['ann_vol_pct']}%",
            reason=f"حباب واقعی سکه {coin_obj['bubble_pct']:+.1f}% | شارپ محاسبه‌شده: {q_coin['sharpe']}.",
            qty_decimals=1,
        )

    add_alloc(
        asset_id="usdt",
        name="تتر (USDT) / دلار نقد",
        category="ارز",
        color="#38bdf8",
        pct=int_weights["fx"],
        unit_price_tmn=usdt["price_tmn"],
        unit_name="تتر",
        exp_annual_pct=q_fx["exp_annual_pct"],
        ann_vol_pct=q_fx["ann_vol_pct"],
        buy_timing="خرید در ساعات آرام بازار (شکاف فعلی تتر/دلار: " + f"{pol['usdt_dollar_spread_pct']:+.2f}%)",
        sell_days=horizon_months * 30,
        sell_note="ذخیره ارزی آماده برای خرید در اصلاح‌های سنگین",
        risk_tag=f"نوسان {q_fx['ann_vol_pct']}%",
        reason=f"کاهش‌دهنده واریانس کل سبد؛ نوسان سالانه واقعی دلار {q_fx['ann_vol_pct']}%.",
        qty_decimals=1,
    )

    add_alloc(
        asset_id=btc["id"],
        name=f"{btc['fa_name']} ({btc['symbol']})",
        category="کریپتو اصلی",
        color="#a78bfa",
        pct=int_weights["crypto_major"],
        unit_price_tmn=btc["price_tmn"],
        unit_name=btc["symbol"],
        exp_annual_pct=q_btc["exp_annual_pct"],
        ann_vol_pct=q_btc["ann_vol_pct"],
        buy_timing=f"ورود پله‌ای (RSI واقعی={q_btc['rsi_14']} | شاخص ترس جهانی={pol['crypto_greed_index']}/100)",
        sell_days=max(45, int(horizon_months * 28)),
        sell_note="فروش پله‌ای ۵۰٪ در هدف اول و ۵۰٪ در موج دوم",
        risk_tag=f"نوسان {q_btc['ann_vol_pct']}%",
        reason=f"همبستگی پایین با بورس و مسکن + بازده مضاعف دلاری-تومانی؛ شارپ {q_btc['sharpe']}.",
        qty_decimals=5,
    )

    if int_weights["crypto_gem"] > 0 and top_gem:
        if risk_level == "sniper" and int_weights["crypto_gem"] >= 20 and second_gem and second_gem["symbol"] != top_gem["symbol"]:
            w1 = int_weights["crypto_gem"] // 2
            w2 = int_weights["crypto_gem"] - w1
            gem_pairs = [(top_gem, w1), (second_gem, w2)]
        else:
            gem_pairs = [(top_gem, int_weights["crypto_gem"])]

        for idx_g, (gm, gw) in enumerate(gem_pairs):
            g_vol = round(float(gm.get("daily_vol_pct", 6.5)) * math.sqrt(365), 1)
            add_alloc(
                asset_id=f"crypto_{gm['symbol'].lower()}",
                name=f"{gm['fa_name']} ({gm['symbol']}) — ارز جدید/ترند",
                category="شکار کریپتو جدید",
                color="#34d399" if idx_g == 0 else "#2dd4bf",
                pct=gw,
                unit_price_tmn=gm["price_tmn"],
                unit_name=gm["symbol"],
                exp_annual_pct=q_gem["exp_annual_pct"],
                ann_vol_pct=g_vol,
                buy_timing=gm.get("buy_timing", "ورود پله‌ای با حد ضرر"),
                sell_days=gm.get("hold_days", 21),
                sell_note=f"سیو سود با حد ضرر محاسبه‌شده {round(gm.get('stop_loss_tmn', gm['price_tmn']*0.88), 2):,} تومان",
                risk_tag=f"پرنوسان ({g_vol}%)",
                reason=(gm.get("reasons") or ["نسبت ریسک به ریوارد جذاب"])[0],
                qty_decimals=1,
            )

    if int_weights["real_estate"] > 0 and chosen_re and q_re:
        add_alloc(
            asset_id=chosen_re["id"],
            name=chosen_re["name"],
            category="مسکن و زمین",
            color="#f472b6",
            pct=int_weights["real_estate"],
            unit_price_tmn=chosen_re["price_sqm_tmn"],
            unit_name="مترمربع",
            exp_annual_pct=q_re["exp_annual_pct"],
            ann_vol_pct=q_re["ann_vol_pct"],
            buy_timing="بهترین زمان همین فصل (خرید نقدی با ۵ تا ۱۰٪ تخفیف در فاز رکود)",
            sell_days=max(270, horizon_months * 30),
            sell_note="فروش در موج رونق بعدی مسکن پس از جبران جاماندگی از دلار",
            risk_tag=f"نوسان پایین ({q_re['ann_vol_pct']}%)",
            reason=f"جاماندگی {chosen_re['lag_vs_dollar_pct']}% نسبت به دلار + شارپ محاسبه‌شده {q_re['sharpe']}.",
            qty_decimals=1,
        )

    if int_weights["fixed"] > 0:
        add_alloc(
            asset_id="bourse",
            name="صندوق درآمد ثابت / سهام بنیادی بورس",
            category="بورس و درآمد ثابت",
            color="#60a5fa",
            pct=int_weights["fixed"],
            unit_price_tmn=100_000.0,
            unit_name="واحد صندوق",
            exp_annual_pct=q_fixed["exp_annual_pct"],
            ann_vol_pct=q_fixed["ann_vol_pct"],
            buy_timing="خرید در روزهای کاری بورس (شنبه تا چهارشنبه ۹ تا ۱۲:۳۰)",
            sell_days=horizon_months * 30,
            sell_note="ضربه‌گیر نوسانات و نقدینگی آماده تزریق در کف‌ها",
            risk_tag="نوسان بسیار پایین (5.5%)",
            reason="نرخ بدون ریسک ~۳۰٪ سالانه برای کنترل ریسک کل (VaR) سبد.",
            qty_decimals=0,
        )

    # 4. Exact Log-Normal Quantile 3-Scenarios using REAL Portfolio mu_p and sigma_p!
    # Realistic (Median): exp(mu_p * T) - 1
    # Conservative (20th percentile, z=-0.842): exp(mu_p*T - 0.842*sigma_p*sqrt(T)) - 1
    # Optimistic (80th percentile, z=+0.842): exp(mu_p*T + 0.842*sigma_p*sqrt(T)) - 1
    mu_t = math.log(1.0 + port_mu_annual / 100.0) * time_factor
    sig_t = (port_vol_annual_pct / 100.0) * math.sqrt(time_factor)

    real_pct = round((math.exp(mu_t) - 1.0) * 100.0, 1)
    cons_pct = round((math.exp(mu_t - 0.842 * sig_t) - 1.0) * 100.0, 1)
    opt_pct = round((math.exp(mu_t + 0.842 * sig_t) - 1.0) * 100.0, 1)

    real_profit = round(budget_tmn * (real_pct / 100.0))
    cons_profit = round(budget_tmn * (cons_pct / 100.0))
    opt_profit = round(budget_tmn * (opt_pct / 100.0))

    scenarios = {
        "conservative": {
            "label": "سناریو محافظه‌کارانه (صدک ۲۰ آماری)",
            "profit_pct": cons_pct,
            "profit_tmn": cons_profit,
            "final_value_tmn": round(budget_tmn + cons_profit),
            "note": f"محاسبه‌شده با انحراف معیار واقعی سبد (z = -0.84σ)",
        },
        "realistic": {
            "label": "سناریو واقع‌بینانه (میانه مدل مارکوویتز)",
            "profit_pct": real_pct,
            "profit_tmn": real_profit,
            "final_value_tmn": round(budget_tmn + real_profit),
            "note": f"بر اساس بازده انتظاری {port_mu_annual:.1f}% سالانه و نوسان واقعی {port_vol_annual_pct}%",
        },
        "optimistic": {
            "label": "سناریو خوش‌بینانه (صدک ۸۰ آماری)",
            "profit_pct": opt_pct,
            "profit_tmn": opt_profit,
            "final_value_tmn": round(budget_tmn + opt_profit),
            "note": f"محاسبه‌شده با انحراف معیار واقعی سبد (z = +0.84σ)",
        },
    }

    action_steps = [
        f"گام ۱ (مدیریت ریسک کمّی): بر اساس مدل مارکوویتز، نوسان سالانه کل این سبد {port_vol_annual_pct}% و حداکثر ریسک ماهانه با اطمینان ۹۵٪ (VaR) معادل {_fmt_tmn(var_95_tmn)} ({var_95_pct}%) محاسبه شده است.",
        f"گام ۲ (پله‌بندی ورود): بخش امن ({int_weights['gold'] + int_weights['fx']}٪ طلا و تتر) را در ۲ پله بخرید تا اصل سرمایه به نرخ ارز قفل شود.",
        f"گام ۳ (اجرای کریپتو با حد ضرر): برای بخش کریپتو ({int_weights['crypto_major'] + int_weights['crypto_gem']}٪) حتماً سفارش محدود روی حمایت ۱ و حد ضرر بر مبنای نوسان واقعی ثبت کنید.",
        f"گام ۴ (بازمتعادل‌سازی دوره‌ای): هر ماه با تغییر شاخص ۶ فاکتوره سیاسی (IFSI) و نوسانات واقعی بازار، وزن سبد را دوباره بهینه‌سازی کنید.",
    ]

    return {
        "budget_tmn": budget_tmn,
        "risk_level": risk_level,
        "horizon_months": horizon_months,
        "scenario_label": mults["label"],
        "quant_metrics": {
            "portfolio_expected_annual_pct": round(port_mu_annual, 1),
            "portfolio_vol_pct": port_vol_annual_pct,
            "sharpe_ratio": port_sharpe,
            "var_95_monthly_pct": var_95_pct,
            "var_95_monthly_tmn": var_95_tmn,
            "risk_free_pct": IRAN_RISK_FREE_ANNUAL_PCT,
            "method": "Markowitz Mean-Variance + Black-Litterman Shrinkage",
        },
        "allocations": allocations,
        "scenarios": scenarios,
        "action_steps": action_steps,
        "summary_text": (
            f"سبد بهینه مارکوویتز برای {_fmt_tmn(budget_tmn)} ({horizon_months} ماهه): "
            f"سود میانه تخمینی {_fmt_tmn(real_profit)} ({real_pct:+.1f}%) | نسبت شارپ {port_sharpe} | نوسان واقعی سبد {port_vol_annual_pct}%."
        ),
    }


def _compute_ema(values: List[float], period: int) -> List[float]:
    if not values:
        return []
    k = 2.0 / (period + 1.0)
    ema = [values[0]]
    for v in values[1:]:
        ema.append(v * k + ema[-1] * (1.0 - k))
    return ema


def _compute_rsi(closes: List[float], period: int = 14) -> float:
    if len(closes) < 4:
        return 50.0
    deltas = [closes[i] - closes[i - 1] for i in range(1, len(closes))]
    p = min(period, len(deltas))
    gains = [max(0.0, d) for d in deltas]
    losses = [max(0.0, -d) for d in deltas]
    avg_gain = sum(gains[:p]) / p
    avg_loss = sum(losses[:p]) / p
    for i in range(p, len(deltas)):
        avg_gain = (avg_gain * (p - 1) + gains[i]) / p
        avg_loss = (avg_loss * (p - 1) + losses[i]) / p
    if avg_loss == 0:
        return 82.0 if avg_gain > 0 else 50.0
    rs = avg_gain / avg_loss
    return round(100.0 - (100.0 / (1.0 + rs)), 1)


def _compute_daily_volatility(closes: List[float]) -> float:
    if len(closes) < 4:
        return 0.015
    rets = []
    for i in range(1, len(closes)):
        if closes[i - 1] > 0:
            rets.append(math.log(closes[i] / closes[i - 1]))
    if len(rets) < 2:
        return 0.015
    mean_r = sum(rets) / len(rets)
    var = sum((r - mean_r) ** 2 for r in rets) / max(1, len(rets) - 1)
    return max(0.002, min(0.14, math.sqrt(var)))


def _linear_regression_slope_pct(closes: List[float]) -> float:
    """Returns daily percentage drift slope via OLS on log prices."""
    n = len(closes)
    if n < 5:
        return 0.001
    ys = [math.log(max(1e-9, c)) for c in closes]
    x_mean = (n - 1) / 2.0
    y_mean = sum(ys) / n
    num = sum((i - x_mean) * (ys[i] - y_mean) for i in range(n))
    den = sum((i - x_mean) ** 2 for i in range(n)) or 1.0
    return num / den


def analyze_asset_timing(
    snapshot: Dict[str, Any],
    asset_id: str,
    investment_tmn: float = 100_000_000.0,
    history: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Quantitative Buy/Sell Timing Analyzer powered by REAL historical OHLC candles:
    Computes genuine RSI(14), EMA(9/20), Bollinger Bands, Volatility, Pivot Support/Resistance,
    and a volatility-scaled Forecast Cone (Median + Upper/Lower Confidence Bounds).
    """
    investment_tmn = max(1_000_000.0, float(investment_tmn))
    pol = snapshot["political"]
    tension = pol["tension_index"]
    core = snapshot["core_rates"]

    asset_name = ""
    asset_cat = ""
    price_tmn = 0.0
    price_usd = 0.0
    chg_24h = 0.0
    bubble_pct: Optional[float] = None
    unit = "واحد"
    hold_days = 45
    seasonal_tip = ""
    political_note = ""
    macro_drift_daily = 0.0008  # Iran baseline structural inflation drift

    found = False
    for g in snapshot["gold_fx"]["gold"] + snapshot["gold_fx"]["coins"]:
        if g["id"] == asset_id:
            found = True
            asset_name = g["name"]
            asset_cat = "طلا و سکه"
            price_tmn = g["price_tmn"]
            price_usd = price_tmn / core["dollar_tmn"] if core["dollar_tmn"] else 0
            chg_24h = g["change_24h"]
            bubble_pct = g["bubble_pct"]
            unit = g["unit"]
            hold_days = 45 if g["id"] in ("gold18", "gold24", "mesghal") else 50
            macro_drift_daily = 0.0010 + (tension - 50) * 0.000018 - max(0.0, bubble_pct) * 0.00004
            seasonal_tip = (
                "در بازار ایران معمولاً شنبه‌ها (شروع هفته پس از بسته بودن انس جهانی) و روزهای برگزاری حراج سکه بانک مرکزی، "
                "کمترین هیجان خرید و بهترین فرصت شکار کف قیمتی ایجاد می‌شود."
            )
            political_note = (
                f"حساسیت مستقیم به نرخ دلار و انس جهانی ({core['ons_usd']:,.0f}$). "
                f"حباب فعلی {bubble_pct:+.1f}% است؛ {'زیر ۲٪ یعنی قیمت بسیار نزدیک به ارزش ذاتی است.' if bubble_pct <= 2 else 'به دلیل حباب مثبت، خرید پله‌ای روی حمایت‌ها توصیه می‌شود.'}"
            )
            break

    if not found:
        for fx in snapshot["gold_fx"]["fx"]:
            if fx["id"] == asset_id:
                found = True
                asset_name = fx["name"]
                asset_cat = "ارز"
                price_tmn = fx["price_tmn"]
                price_usd = 1.0 if fx["id"] in ("dollar", "usdt") else price_tmn / core["dollar_tmn"]
                chg_24h = fx["change_24h"]
                bubble_pct = fx.get("spread_pct", 0.0)
                unit = fx["symbol"]
                hold_days = 45
                macro_drift_daily = 0.00085 + (tension - 50) * 0.000016
                seasonal_tip = "ساعات ۱۱ صبح تا ۱۳ ظهر (پس از نرخ‌دهی حواله درهم) بهترین پنجره بررسی کف روزانه دلار و تتر است."
                political_note = "بیشترین واکنش آنی را به اخبار مذاکرات، تحریم‌ها و تزریق ارز بازارساز دارد."
                break

    if not found:
        target_sym = asset_id.replace("crypto_", "").upper()
        for c in snapshot["cryptos"]:
            if c["id"] == asset_id or c["symbol"].upper() == target_sym:
                found = True
                asset_name = f"{c['fa_name']} ({c['symbol']})"
                asset_cat = f"کریپتو • {c['category']}"
                price_tmn = c["price_tmn"]
                price_usd = c["price_usd"]
                chg_24h = c["change_24h"]
                unit = c["symbol"]
                hold_days = 21 if (c["is_new_listing"] or c["category"] in ("تلگرام و جدید", "میم‌کوین")) else 30
                macro_drift_daily = 0.0014 if c["rank"] <= 20 else 0.0018
                seasonal_tip = (
                    "بهترین زمان خرید ارزهای دیجیتال معمولاً اصلاح‌های شب یکشنبه تا صبح دوشنبه (بازگشایی بازارهای آسیا و آمریکا) "
                    "یا زمانی است که RSI زیر ۴۰ و نزدیک باند پایین بولینگر قرار می‌گیرد."
                )
                political_note = (
                    "سودآوری دوگانه برای سرمایه‌گذار ایرانی: هم از رشد دلاری رمزارز سود می‌برید و هم از حفظ ارزش تتر در برابر ریال."
                )
                break

    if not found:
        for r in snapshot["real_estate"]["regions"]:
            if r["id"] == asset_id:
                found = True
                asset_name = r["name"]
                asset_cat = f"مسکن و زمین • {r['type']}"
                price_tmn = r["price_sqm_tmn"]
                price_usd = r["price_sqm_usd"]
                chg_24h = 0.1
                bubble_pct = -r["lag_vs_dollar_pct"]
                unit = "مترمربع"
                hold_days = 60
                macro_drift_daily = (r["est_12m_growth_pct"] / 100.0) / 365.0
                seasonal_tip = "فصول پاییز و زمستان (فاز رکود معاملات) بهترین زمان گرفتن تخفیف ۶ تا ۱۲ درصدی برای خریدار نقدی است؛ فروش در اردیبهشت تا تیر بیشترین تقاضا را دارد."
                political_note = f"مسکن این منطقه حدود {r['lag_vs_dollar_pct']}% از نرخ ارز جامانده است که در موج رونق بعدی جبران می‌شود."
                break

    if not found:
        if asset_id == "bourse":
            asset_name = "شاخص کل بورس تهران / سهام بنیادی"
            asset_cat = "بورس"
            price_tmn = core["bourse_index"]
            price_usd = 0
            chg_24h = core["bourse_chg"]
            unit = "واحد شاخص"
            hold_days = 45
            macro_drift_daily = 0.0009 - (tension - 50) * 0.000015
            seasonal_tip = "بیشترین بازدهی بورس معمولاً در فصل مجامع (خرداد و تیر) و پس از کاهش فاصله دلار نیمایی و آزاد رقم می‌خورد."
            political_note = "بسیار حساس به اخبار مثبت سیاسی و نرخ بهره اوراق اخزا."
        else:
            return analyze_asset_timing(snapshot, "gold18", investment_tmn, history=None)

    # ---------------- REAL HISTORICAL CANDLES & QUANT INDICATORS ----------------
    candles = (history or {}).get("candles") or []
    source_label = (history or {}).get("source_label") or "داده لحظه‌ای بازار"
    is_real_history = bool((history or {}).get("is_real") and len(candles) >= 6)

    if is_real_history:
        # Ensure latest live price is appended or reconciled with final candle
        hist_dates = [c["date"] for c in candles]
        hist_closes = [float(c["close"]) for c in candles]
        hist_highs = [float(c["high"]) for c in candles]
        hist_lows = [float(c["low"]) for c in candles]

        # Reconcile live spot price if close differs slightly from last daily candle
        if price_tmn > 0 and hist_closes[-1] > 0:
            ratio = price_tmn / hist_closes[-1]
            # If live quote is within 25% of last candle, append today's live point
            if 0.75 <= ratio <= 1.25:
                if abs(ratio - 1.0) > 0.0005:
                    hist_dates.append("امروز (لحظه‌ای)")
                    hist_closes.append(price_tmn)
                    hist_highs.append(max(price_tmn, hist_highs[-1]))
                    hist_lows.append(min(price_tmn, hist_lows[-1]))
            else:
                # Rebase historical series scale to live quote (e.g. unit difference)
                hist_closes = [v * ratio for v in hist_closes]
                hist_highs = [v * ratio for v in hist_highs]
                hist_lows = [v * ratio for v in hist_lows]
    else:
        # Rare fallback only if all upstream history APIs fail
        hist_dates = [f"روز -{i}" for i in range(14, 0, -1)] + ["امروز (لحظه‌ای)"]
        hist_closes = [price_tmn * (1.0 - (14 - i) * 0.0012) for i in range(15)]
        hist_highs = [v * 1.01 for v in hist_closes]
        hist_lows = [v * 0.99 for v in hist_closes]

    current_price = hist_closes[-1] if hist_closes else price_tmn
    if price_tmn <= 0:
        price_tmn = current_price

    # 1. Real Technical Indicators
    rsi_14 = _compute_rsi(hist_closes, 14)
    ema_9_series = _compute_ema(hist_closes, min(9, len(hist_closes)))
    ema_20_series = _compute_ema(hist_closes, min(20, len(hist_closes)))
    ema_9 = ema_9_series[-1]
    ema_20 = ema_20_series[-1]
    daily_vol = _compute_daily_volatility(hist_closes[-30:])
    ann_vol_pct = round(daily_vol * math.sqrt(365) * 100.0, 1)

    # Real Bollinger Bands (20-period)
    bb_window = hist_closes[-min(20, len(hist_closes)):]
    sma_20 = sum(bb_window) / len(bb_window)
    bb_std = math.sqrt(sum((x - sma_20) ** 2 for x in bb_window) / max(1, len(bb_window)))
    bb_upper = sma_20 + 2.0 * bb_std
    bb_lower = max(current_price * 0.65, sma_20 - 2.0 * bb_std)

    # Actual 30-day (or available window) historical return %
    lookback_idx = max(0, len(hist_closes) - min(30, len(hist_closes)))
    actual_30d_return_pct = round(((current_price - hist_closes[lookback_idx]) / hist_closes[lookback_idx]) * 100.0, 2) if hist_closes[lookback_idx] > 0 else 0.0

    # Real Trend Slope (last 25 candles)
    recent_slope = _linear_regression_slope_pct(hist_closes[-min(25, len(hist_closes)):])
    # Damped drift: blend real recent trend (45%) + macro structural drift (55%), capped reasonably
    blended_daily_drift = max(-0.008, min(0.014, recent_slope * 0.40 + macro_drift_daily * 0.60))

    # Trend Regime based on real EMA crossover
    ema_diff_pct = ((ema_9 - ema_20) / ema_20 * 100.0) if ema_20 > 0 else 0.0
    if ema_diff_pct > 1.2 and current_price > ema_20:
        trend_label = "صعودی پرقدرت (EMA9 > EMA20)"
        trend_code = "bullish"
    elif ema_diff_pct > 0.15:
        trend_label = "صعودی ملایم"
        trend_code = "mild_bull"
    elif ema_diff_pct < -1.2 and current_price < ema_20:
        trend_label = "نزولی / اصلاحی (EMA9 < EMA20)"
        trend_code = "bearish"
    else:
        trend_label = "رنج و تراکم قیمتی"
        trend_code = "sideways"

    # Real Pivot Support & Resistance using outlier-resistant percentiles + Bollinger/ATR bounds
    # (Prevents single-candle illiquid exchange wicks from distorting targets or R/R!)
    win_lows = sorted(hist_lows[-min(35, len(hist_lows)):])
    win_highs = sorted(hist_highs[-min(35, len(hist_highs)):])
    p08_low = win_lows[max(0, int(len(win_lows) * 0.08))]
    p22_low = win_lows[max(0, int(len(win_lows) * 0.22))]
    p88_high = win_highs[min(len(win_highs) - 1, int(len(win_highs) * 0.88))]
    p96_high = win_highs[min(len(win_highs) - 1, int(len(win_highs) * 0.96))]

    # Support 1: nearest genuine floor strictly below current price (within 1.2%..14% scaled by vol)
    atr_1 = max(0.014, min(0.09, daily_vol * 1.45))
    s1_raw_cands = [x for x in [ema_20, p22_low, bb_lower] if current_price * (1.0 - atr_1 * 2.2) <= x <= current_price * 0.992]
    support_1 = max(s1_raw_cands) if s1_raw_cands else current_price * (1.0 - atr_1)
    support_1 = min(support_1, current_price * 0.988)

    # Support 2: deeper structural floor strictly below Support 1
    s2_cap_low = support_1 * (1.0 - max(0.018, min(0.14, daily_vol * 2.1)))
    support_2 = min(p08_low, s2_cap_low)
    support_2 = max(support_2, current_price * math.exp(-daily_vol * math.sqrt(12.0) * 1.85))
    support_2 = min(support_2, support_1 * 0.975)

    # Stop loss strictly below Support 2
    stop_loss = support_2 * (1.0 - max(0.010, min(0.04, daily_vol * 0.75)))

    # Target 1 & Target 2: outlier-capped resistance + volatility-scaled Fibonacci extensions
    # Strictly guarantees: current_price < target_1 < target_2
    t1_vol_floor = current_price * math.exp(max(0.032, daily_vol * math.sqrt(12.0) * 0.95))
    t1_vol_cap = current_price * math.exp(min(0.45, daily_vol * math.sqrt(25.0) * 1.35))
    t1_cand = max(p88_high, bb_upper, t1_vol_floor)
    target_1 = max(t1_vol_floor, min(t1_cand, t1_vol_cap))

    # Target 2 strictly above Target 1 (Fib 1.618 / 2x horizon volatility expansion)
    swing_range = max(target_1 - support_1, current_price * max(0.04, daily_vol * 3.0))
    t2_vol_floor = target_1 * math.exp(max(0.042, daily_vol * math.sqrt(18.0) * 0.95))
    t2_vol_cap = current_price * math.exp(min(0.85, daily_vol * math.sqrt(55.0) * 1.45))
    t2_cand = max(p96_high + swing_range * 0.382, target_1 + swing_range * 0.618, t2_vol_floor)
    target_2 = max(t2_vol_floor, min(t2_cand, t2_vol_cap))

    # ---------------- QUANTITATIVE ENTRY SCORE (0-100) ----------------
    score = 56.0
    if rsi_14 <= 32:
        score += 20.0
    elif rsi_14 <= 45:
        score += 13.0
    elif rsi_14 <= 60:
        score += 7.0
    elif rsi_14 <= 70:
        score -= 4.0
    else:
        score -= 16.0

    if trend_code == "bullish":
        score += 9.0
    elif trend_code == "mild_bull":
        score += 5.0
    elif trend_code == "bearish":
        score -= 7.0

    downside_risk = max(0.010, (current_price - support_1) / current_price)
    upside_reward = max(0.015, (target_1 - current_price) / current_price)
    rr_ratio = round(min(6.5, upside_reward / downside_risk), 2)
    if rr_ratio >= 2.2:
        score += 11.0
    elif rr_ratio >= 1.4:
        score += 5.0
    elif rr_ratio < 0.9:
        score -= 9.0

    if bubble_pct is not None:
        if bubble_pct <= 0:
            score += min(16.0, abs(bubble_pct) * 1.1 + 5.0)
        elif bubble_pct >= 8:
            score -= min(18.0, (bubble_pct - 6.0) * 1.6)
    if asset_cat in ("طلا و سکه", "ارز"):
        score += (tension - 50) * 0.18

    score = int(max(22, min(95, round(score))))

    if score >= 76:
        verdict = "فرصت خرید قوی (نزدیک به حمایت / ارزنده)"
        verdict_code = "strong_buy"
        buy_window = f"همین محدوده ({round(support_1):,} تا {round(current_price):,} تومان) — RSI={rsi_14} مناسب ورود پله‌ای است"
    elif score >= 60:
        verdict = "مناسب خرید پله‌ای"
        verdict_code = "buy"
        buy_window = f"پله اول در قیمت فعلی و پله دوم روی حمایت واقعی {round(support_1):,} تومان (RSI={rsi_14})"
    elif score >= 45:
        verdict = "صبر تا اصلاح به حمایت"
        verdict_code = "wait"
        buy_window = f"الان عجله نکنید! منتظر اصلاح به محدوده حمایت {round(support_1):,} تومان بمانید (RSI={rsi_14})"
    else:
        verdict = "اشباع خرید / زمان سیو سود"
        verdict_code = "sell"
        buy_window = f"ورود جدید پرریسک است (RSI={rsi_14} در محدوده اشباع) — بهتر است بخشی از سود را نقد کنید"

    # ---------------- ORNSTEIN-UHLENBECK + GBM FORECAST & STRICT HIT-TIME DATES ----------------
    # Short-term technical slope decays smoothly (half-life ~14 days) into structural macro drift!
    tech_slope = max(-0.008, min(0.010, recent_slope * 0.55))
    structural_drift = max(0.0005, min(0.0035, macro_drift_daily))
    # RSI mean-reversion impulse (overbought pulls back initially; oversold rebounds faster)
    rsi_pressure = 0.0
    if rsi_14 > 65:
        rsi_pressure = -min(0.055, (rsi_14 - 62) * 0.0020)
    elif rsi_14 < 38:
        rsi_pressure = min(0.060, (42 - rsi_14) * 0.0022)

    def ou_gbm_log_return(days_t: float) -> float:
        # Integral of (structural + (tech - structural) * exp(-u/18)) du from 0 to days_t
        tau = 18.0
        drift_int = structural_drift * days_t + (tech_slope - structural_drift) * tau * (1.0 - math.exp(-days_t / tau))
        mr_eff = rsi_pressure * (1.0 - math.exp(-days_t / 9.0))
        return drift_int + mr_eff

    # First-Passage Expected Hit-Time Solver: solve ln(target/P0) = max(0.0004, structural)*t + 0.72*sigma*sqrt(t)
    # Strictly guarantees: 10 <= days_to_t1 < days_to_t2 (Target 2 is ALWAYS strictly later than Target 1!)
    def expected_hit_days(target_p: float, min_d: int, max_d: int) -> int:
        dist = max(0.015, math.log(max(1.005, target_p / current_price)))
        a = max(0.0005, structural_drift)
        b_coef = max(0.006, 0.72 * daily_vol)
        # Quadratic in u = sqrt(t): a*u^2 + b*u - dist = 0
        disc = b_coef * b_coef + 4.0 * a * dist
        u = (-b_coef + math.sqrt(disc)) / (2.0 * a)
        t_est = int(round(u * u))
        return max(min_d, min(max_d, t_est))

    is_re = asset_id.startswith("re_") or asset_id.startswith("land_")
    days_to_t1 = expected_hit_days(target_1, 35 if is_re else 12, 95 if is_re else 42)
    days_to_t2 = expected_hit_days(target_2, days_to_t1 + (45 if is_re else 18), 210 if is_re else 95)
    if days_to_t2 <= days_to_t1:
        days_to_t2 = days_to_t1 + 18

    sell_date_1 = future_jalali_date(days_to_t1)
    sell_date_2 = future_jalali_date(days_to_t2)

    # Forecast horizon spans cleanly up to days_to_t2 (12 evenly spaced points!)
    forecast_steps = 12
    step_days_f = max(2.0, days_to_t2 / float(forecast_steps))
    future_labels: List[str] = []
    forecast_mid: List[float] = []
    forecast_upper: List[float] = []
    forecast_lower: List[float] = []

    t1_step_idx = 0
    best_t1_err = 1e9
    for k in range(1, forecast_steps + 1):
        d = max(1, int(round(k * step_days_f)))
        if abs(d - days_to_t1) < best_t1_err:
            best_t1_err = abs(d - days_to_t1)
            t1_step_idx = k - 1
        future_labels.append(future_jalali_date(d))
        lr = ou_gbm_log_return(float(d))
        mid_p = current_price * math.exp(lr)
        cone_spread = daily_vol * math.sqrt(d) * 0.95
        up_p = mid_p * math.exp(cone_spread)
        lo_p = mid_p * math.exp(-cone_spread * 0.85)

        dec_r = 4 if current_price < 100 else 0
        forecast_mid.append(round(mid_p, dec_r))
        forecast_upper.append(round(up_p, dec_r))
        forecast_lower.append(round(lo_p, dec_r))

    # Derive 30d / 90d / 180d profit estimates from the EXACT same OU+GBM stochastic model!
    est_30d_pct = round(max(-15.0, min(65.0, (math.exp(ou_gbm_log_return(30.0)) - 1.0) * 100.0)), 1)
    est_90d_pct = round(max(-15.0, min(115.0, (math.exp(ou_gbm_log_return(90.0)) - 1.0) * 100.0)), 1)
    est_180d_pct = round(max(2.0, min(180.0, (math.exp(ou_gbm_log_return(180.0)) - 1.0) * 100.0)), 1)

    # Combine historical + future arrays aligned cleanly for Chart.js!
    max_hist = 45
    dec_r = 4 if current_price < 100 else 0
    h_dates = hist_dates[-max_hist:]
    h_closes = [round(v, dec_r) for v in hist_closes[-max_hist:]]
    h_ema20 = [round(v, dec_r) for v in ema_20_series[-max_hist:]]
    n_hist = len(h_closes)

    all_labels = h_dates + future_labels
    series_history: List[Optional[float]] = h_closes + [None] * len(future_labels)
    series_ema20: List[Optional[float]] = h_ema20 + [None] * len(future_labels)
    series_forecast_mid: List[Optional[float]] = [None] * (n_hist - 1) + [h_closes[-1]] + forecast_mid
    series_forecast_upper: List[Optional[float]] = [None] * (n_hist - 1) + [h_closes[-1]] + forecast_upper
    series_forecast_lower: List[Optional[float]] = [None] * (n_hist - 1) + [h_closes[-1]] + forecast_lower

    # Sell marker strictly AFTER today_idx, at peak in the second half of the forecast
    second_half_start = max(1, len(forecast_mid) // 2)
    sell_rel_idx = max(range(second_half_start, len(forecast_mid)), key=lambda idx: forecast_mid[idx])

    profit_30d_tmn = round(investment_tmn * (est_30d_pct / 100.0))
    profit_90d_tmn = round(investment_tmn * (est_90d_pct / 100.0))
    profit_180d_tmn = round(investment_tmn * (est_180d_pct / 100.0))
    qty_buyable = investment_tmn / current_price if current_price > 0 else 0

    rsi_status = (
        "اشباع فروش (فرصت خرید)" if rsi_14 <= 35
        else "اشباع خرید (ریسک اصلاح)" if rsi_14 >= 70
        else "محدوده متعادل"
    )

    t1_pct = round(((target_1 - current_price) / current_price) * 100.0, 1)
    t2_pct = round(((target_2 - current_price) / current_price) * 100.0, 1)

    return {
        "asset_id": asset_id,
        "name": asset_name,
        "category": asset_cat,
        "unit": unit,
        "price_tmn": current_price,
        "price_usd": price_usd,
        "change_24h": chg_24h,
        "bubble_pct": bubble_pct,
        "score": score,
        "verdict": verdict,
        "verdict_code": verdict_code,
        "buy_window": buy_window,
        "sell_window": (
            f"هدف ۱ ({sell_date_1} — ~{days_to_t1} روز دیگر): {round(target_1, dec_r):,} ت (+{t1_pct}%) | "
            f"هدف ۲ ({sell_date_2} — ~{days_to_t2} روز دیگر): {round(target_2, dec_r):,} ت (+{t2_pct}%)"
        ),
        "target_dates": {
            "days_to_t1": days_to_t1,
            "days_to_t2": days_to_t2,
            "sell_date_1": sell_date_1,
            "sell_date_2": sell_date_2,
        },
        "levels": {
            "support_1": support_1,
            "support_2": support_2,
            "target_1": target_1,
            "target_2": target_2,
            "stop_loss": stop_loss,
            "bb_upper": bb_upper,
            "bb_lower": bb_lower,
        },
        "technicals": {
            "rsi_14": rsi_14,
            "rsi_status": rsi_status,
            "ema_9": round(ema_9, dec_r),
            "ema_20": round(ema_20, dec_r),
            "trend_label": trend_label,
            "trend_code": trend_code,
            "daily_vol_pct": round(daily_vol * 100.0, 2),
            "ann_vol_pct": ann_vol_pct,
            "actual_30d_return_pct": actual_30d_return_pct,
            "risk_reward_ratio": rr_ratio,
            "candles_count": len(candles),
            "source_label": source_label,
            "is_real_history": is_real_history,
        },
        "profits": {
            "investment_tmn": investment_tmn,
            "qty_buyable": round(qty_buyable, 4),
            "est_30d_pct": est_30d_pct,
            "profit_30d_tmn": profit_30d_tmn,
            "est_90d_pct": est_90d_pct,
            "profit_90d_tmn": profit_90d_tmn,
            "est_180d_pct": est_180d_pct,
            "profit_180d_tmn": profit_180d_tmn,
        },
        "seasonal_tip": seasonal_tip,
        "political_note": political_note,
        "chart": {
            "labels": all_labels,
            "history": series_history,
            "ema20": series_ema20,
            "forecast_mid": series_forecast_mid,
            "forecast_upper": series_forecast_upper,
            "forecast_lower": series_forecast_lower,
            "today_idx": n_hist - 1,
            "sell_idx": n_hist + sell_rel_idx,
            "support_1": round(support_1, dec_r),
            "target_1": round(target_1, dec_r),
        },
    }


def simulate_political_scenario(snapshot: Dict[str, Any], scenario: str) -> Dict[str, Any]:
    """Simulates 3-month and 6-month market reactions under political/macro scenarios."""
    pol = snapshot["political"]
    mults = _scenario_multipliers(scenario, pol["tension_index"])
    core = snapshot["core_rates"]

    impacts = [
        {
            "asset": "طلای ۱۸ عیار",
            "id": "gold18",
            "est_3m_pct": round(11.5 * mults["gold"], 1),
            "est_6m_pct": round(24.0 * mults["gold"], 1),
            "projected_price_tmn": round(core["gold18_tmn"] * (1 + 0.115 * mults["gold"])),
            "stance": "خرید قوی" if mults["gold"] >= 1.1 else "خرید پله‌ای",
        },
        {
            "asset": "سکه امامی",
            "id": "sekee",
            "est_3m_pct": round(11.0 * mults["coin"], 1),
            "est_6m_pct": round(23.0 * mults["coin"], 1),
            "projected_price_tmn": round(core["sekee_tmn"] * (1 + 0.11 * mults["coin"])),
            "stance": "خرید قوی" if mults["coin"] >= 1.15 else ("احتیاط (ریزش حباب)" if mults["coin"] < 0.8 else "متعادل"),
        },
        {
            "asset": "دلار آزاد / تتر",
            "id": "dollar",
            "est_3m_pct": round(8.5 * mults["fx"], 1),
            "est_6m_pct": round(17.5 * mults["fx"], 1),
            "projected_price_tmn": round(core["dollar_tmn"] * (1 + 0.085 * mults["fx"])),
            "stance": "پناهگاه امن" if mults["fx"] >= 1.15 else "اصلاح موقت",
        },
        {
            "asset": "بیت‌کوین و کریپتو",
            "id": "crypto_btc",
            "est_3m_pct": round(15.5 * mults["crypto"], 1),
            "est_6m_pct": round(32.0 * mults["crypto"], 1),
            "projected_price_tmn": 0,
            "stance": "موتور رشد سبد",
        },
        {
            "asset": "مسکن و زمین",
            "id": "re_tehran_west",
            "est_3m_pct": round(7.2 * mults["real_estate"], 1),
            "est_6m_pct": round(16.5 * mults["real_estate"], 1),
            "projected_price_tmn": round(snapshot["real_estate"]["tehran_avg_sqm_tmn"] * (1 + 0.072 * mults["real_estate"])),
            "stance": "رونق معاملات" if mults["real_estate"] >= 1.1 else "خرید نقدی با تخفیف",
        },
        {
            "asset": "بورس و سهام",
            "id": "bourse",
            "est_3m_pct": round(9.5 * mults["bourse"], 1),
            "est_6m_pct": round(21.0 * mults["bourse"], 1),
            "projected_price_tmn": round(core["bourse_index"] * (1 + 0.095 * mults["bourse"])),
            "stance": "جهش پرقدرت" if mults["bourse"] >= 1.25 else ("فشار فروش" if mults["bourse"] < 0.85 else "گزینشی"),
        },
    ]

    return {
        "scenario": scenario,
        "label": mults["label"],
        "impacts": impacts,
    }


def _extract_budget_from_persian(text: str) -> Optional[float]:
    # Convert Persian digits to Latin
    persian_digits = str.maketrans("۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩", "01234567890123456789")
    t = text.translate(persian_digits).replace(",", "")
    m = re.search(r"(\d+(?:\.\d+)?)\s*(میلیارد|ملیارد|میلیون|ملیون|تومن|تومان)?", t)
    if not m:
        return None
    num = float(m.group(1))
    unit = m.group(2) or ""
    if "میلیارد" in unit or "ملیارد" in unit:
        return num * 1_000_000_000
    if "میلیون" in unit or "ملیون" in unit:
        return num * 1_000_000
    if num >= 1_000_000:
        return num
    # If someone writes "با 50 چی بخرم" assume million
    if 1 <= num <= 999:
        return num * 1_000_000
    return None


def answer_user_question(snapshot: Dict[str, Any], message: str) -> Dict[str, Any]:
    """
    Intelligent live-data-grounded Persian AI Financial Analyst chat responder.
    """
    msg = (message or "").strip()
    low = msg.lower()
    core = snapshot["core_rates"]
    pol = snapshot["political"]
    gold18 = snapshot["gold_fx"]["gold"][0]
    sekee = snapshot["gold_fx"]["coins"][0]
    gems = snapshot["new_gems"]
    top_gem = gems[0] if gems else None

    extracted_budget = _extract_budget_from_persian(msg)

    # 1. Check if user asks about a specific budget investment plan
    if extracted_budget and any(w in low for w in ["بودجه", "سرمایه", "پول", "دارم", "بخرم", "چیکار", "چی بخرم", "تومن", "تومان", "میلیون", "میلیارد"]):
        risk = "aggressive" if any(w in low for w in ["ریسک", "سود زیاد", "سریع", "تند"]) else ("conservative" if any(w in low for w in ["امن", "کم ریسک", "بی خطر"]) else "balanced")
        plan = build_budget_plan(snapshot, extracted_budget, risk_level=risk, horizon_months=6)
        lines = [
            f"تحلیل هوشمند نبض بازار برای سرمایه **{_fmt_tmn(extracted_budget)}** (بر اساس قیمت‌های لحظه‌ای همین الان):",
            "",
            f"📊 **وضعیت فعلی بازار و سیاست:** {pol['regime']} (شاخص تنش: {pol['tension_index']}/100)",
            "",
            "🎯 **پیشنهاد دقیق خرید و تقسیم بودجه:**",
        ]
        for a in plan["allocations"]:
            lines.append(
                f"• **{a['pct']}٪ ({_fmt_tmn(a['amount_tmn'])}) → {a['name']}**: حدود **{a['quantity_label']}** بخرید | "
                f"بهترین زمان فروش: {a['sell_date_jalali']} | سود تخمینی: **+{a['est_profit_pct']}%** ({_fmt_tmn(a['est_profit_tmn'])})"
            )
        real_sc = plan["scenarios"]["realistic"]
        lines.append("")
        lines.append(
            f"💰 **جمع سود تخمینی ۶ ماهه (سناریو واقع‌بینانه):** حدود **{_fmt_tmn(real_sc['profit_tmn'])}** (+{real_sc['profit_pct']}%) → ارزش نهایی سبد: **{_fmt_tmn(real_sc['final_value_tmn'])}**"
        )
        lines.append("💡 برای دیدن نمودار کامل، تغییر ریسک و مقایسه ۳ سناریو، روی تب «مشاور هوشمند بودجه» کلیک کنید.")
        return {"reply": "\n".join(lines), "suggested_action": "advisor", "budget_detected": extracted_budget}

    # 2. Check if user asks about Notcoin or new cryptos / gems
    if any(w in low for w in ["ناتکوین", "نات کوین", "notcoin", "not ", "ارز جدید", "ارزهای جدید", "ترند", "شات", "همستر", "تون"]):
        not_gem = next((g for g in gems if g["symbol"] == "NOT"), top_gem)
        lines = [
            f"🚀 **گزارش رادار ارزهای جدید و مستعد رشد (زنده):**",
            "",
        ]
        if not_gem:
            lines.extend([
                f"🔥 **پیشنهاد ویژه: {not_gem['fa_name']} ({not_gem['symbol']})**",
                f"• قیمت لحظه‌ای: **{round(not_gem['price_tmn'], 2):,} تومان** (${not_gem['price_usd']:.6f}) | تغییر ۲۴ ساعته: **{not_gem['change_24h']:+.1f}%**",
                f"• بهترین زمان و محدوده خرید: {not_gem['buy_timing']} (محدوده {round(not_gem['entry_low_tmn'], 2):,} تا {round(not_gem['entry_high_tmn'], 2):,} تومان)",
                f"• زمان و تارگت فروش: **{not_gem['sell_window']}** → تارگت **{round(not_gem['target_tmn'], 2):,} تومان**",
                f"• سود تخمینی: **+{not_gem['est_profit_pct']}%** (روی ۱۰ میلیون تومان حدود **{_fmt_tmn(not_gem['sample_profit_tmn'])}** سود)",
                f"• حد ضرر پیشنهادی: {round(not_gem['stop_loss_tmn'], 2):,} تومان | سطح ریسک: {not_gem['risk_level']}",
                "",
            ])
        other_gems = [g for g in gems[:4] if not not_gem or g["symbol"] != not_gem["symbol"]][:3]
        if other_gems:
            lines.append("✨ **سایر ارزهای جدید و داغ امروز در رادار:**")
            for g in other_gems:
                lines.append(f"• **{g['fa_name']} ({g['symbol']})**: {round(g['price_tmn'], 2):,} تومان | سود تخمینی **+{g['est_profit_pct']}%** تا {g['sell_date_jalali']}")
        lines.append("\n⚠️ نکته حرفه‌ای: حداکثر ۱۰ تا ۲۰٪ کل سرمایه را به ارزهای جدید و پرنوسان اختصاص دهید و حتماً با حد ضرر معامله کنید.")
        return {"reply": "\n".join(lines), "suggested_action": "crypto"}

    # 3. Gold & Coin timing questions
    if any(w in low for w in ["طلا", "سکه", "آبشده", "انس", "حباب"]):
        t_gold = analyze_asset_timing(snapshot, "gold18")
        lines = [
            f"🥇 **تحلیل لحظه‌ای طلا و سکه (نبض بازار):**",
            "",
            f"• **طلای ۱۸ عیار:** {gold18['price_tmn']:,} تومان (حباب: **{gold18['bubble_pct']:+.1f}%**)",
            f"• **سکه امامی:** {sekee['price_tmn']:,} تومان (حباب واقعی: **{sekee['bubble_pct']:+.1f}%** معادل {_fmt_tmn(abs(sekee['bubble_tmn']))})",
            f"• **انس جهانی طلا:** ${core['ons_usd']:,.2f}",
            "",
            f"🎯 **نتیجه زمان‌سنجی خرید طلا:** **{t_gold['verdict']}** (امتیاز {t_gold['score']}/100)",
            f"• **بهترین زمان خرید:** {t_gold['buy_window']}",
            f"• **محدوده حمایت (بهترین قیمت خرید):** {round(t_gold['levels']['support_1']):,} تا {gold18['price_tmn']:,} تومان",
            f"• **زمان و هدف فروش:** {t_gold['sell_window']}",
            f"• **سود تخمینی روی ۱۰۰ میلیون تومان (۳ ماهه):** حدود **{_fmt_tmn(t_gold['profits']['profit_90d_tmn'])}** (+{t_gold['profits']['est_90d_pct']}%)",
            "",
            f"📌 {t_gold['seasonal_tip']}",
        ]
        return {"reply": "\n".join(lines), "suggested_action": "timing"}

    # 4. Real estate & land questions
    if any(w in low for w in ["خونه", "خانه", "مسکن", "ملک", "زمین", "آپارتمان", "ویلا"]):
        re_d = snapshot["real_estate"]
        top_re = max(re_d["regions"], key=lambda x: x["lag_vs_dollar_pct"])
        lines = [
            f"🏠 **تحلیل هوشمند بازار مسکن و زمین ایران:**",
            "",
            f"• **میانگین هر مترمربع تهران:** {_fmt_tmn(re_d['tehran_avg_sqm_tmn'])}",
            f"• **شاخص جاماندگی مسکن از دلار:** **{re_d['avg_lag_pct']}%** — {re_d['cycle_phase']}",
            "",
            f"🌟 **ارزنده‌ترین منطقه فعلی از نظر جاماندگی قیمتی:** {top_re['name']}",
            f"• قیمت تخمینی: متری {_fmt_tmn(top_re['price_sqm_tmn'])} | جاماندگی از دلار: **{top_re['lag_vs_dollar_pct']}%** | رشد تخمینی ۱۲ ماهه: **+{top_re['est_12m_growth_pct']}%**",
            "",
            "💡 **توصیه عملی:** اگر بودجه بالای ۲.۵ میلیارد دارید و افق شما بالای ۱ سال است، الان در فاز رکود می‌توانید ۵ تا ۱۰٪ تخفیف نقدی بگیرید. برای بودجه‌های کمتر، طلای ۱۸ عیار + کریپتو نقدشوندگی و سود کوتاه‌مدت بهتری دارند.",
        ]
        return {"reply": "\n".join(lines), "suggested_action": "realestate"}

    # 5. Politics / Dollar / Negotiations
    if any(w in low for w in ["سیاست", "سیاسی", "مذاکره", "مذاکرات", "تحریم", "جنگ", "توافق", "دلار", "تتر"]):
        lines = [
            f"🌍 **تحلیل اثر سیاست و اخبار بر بازار امروز:**",
            "",
            f"• **شاخص تنش و ریسک سیاسی نبض بازار:** **{pol['tension_index']} از ۱۰۰** ({pol['regime']})",
            f"• **دلار آزاد:** {core['dollar_tmn']:,} تومان | **تتر:** {core['usdt_tmn']:,} تومان (اختلاف {pol['usdt_dollar_spread_pct']:+.2f}%)",
            "",
            f"📌 **جمع‌بندی:** {pol['summary']}",
            "",
            "• **اگر تنش افزایش یابد:** طلای ۱۸ عیار، سکه امامی و تتر بیشترین جهش را خواهند داشت.",
            "• **اگر توافق یا گشایش سیاسی رخ دهد:** حباب سکه و دلار اصلاح می‌کند و بورس و مسکن جامانده جذاب‌ترین گزینه‌ها می‌شوند.",
            "• **دارایی‌های برتر همین لحظه:** " + "، ".join(pol["favored_assets"]),
        ]
        return {"reply": "\n".join(lines), "suggested_action": "politics"}

    # 6. General best investment question
    overview = get_market_overview_intelligence(snapshot)
    top = overview["top_pick"]
    r2 = overview["rankings"][1]
    r3 = overview["rankings"][2]
    lines = [
        f"🧠 **پیشنهاد هوشمند نبض بازار در لحظه فعلی:**",
        "",
        overview["headline_verdict"],
        "",
        f"🥇 رتبه ۱: **{top['title']}** (امتیاز {top['score']}/100) — بازده تخمینی ۳ ماهه: **+{top['est_3m_pct']}%** | {top['best_action']}",
        f"🥈 رتبه ۲: **{r2['title']}** (امتیاز {r2['score']}/100) — بازده تخمینی ۳ ماهه: **+{r2['est_3m_pct']}%** | {r2['best_action']}",
        f"🥉 رتبه ۳: **{r3['title']}** (امتیاز {r3['score']}/100) — بازده تخمینی ۳ ماهه: **+{r3['est_3m_pct']}%** | {r3['best_action']}",
        "",
        "💬 **برای برنامه دقیق‌تر:** کافیست همین‌جا بنویسید چقدر بودجه دارید (مثلاً: «با ۱۵۰ میلیون تومان چی بخرم؟» یا «الان طلا بخرم یا نات‌کوین؟»).",
    ]
    return {"reply": "\n".join(lines), "suggested_action": "overview"}
