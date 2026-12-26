import asyncio
from market_data import MarketDataService
from analytics import analyze_asset_timing, build_budget_plan
from build_static_bundle import CORE_HISTORY_ASSETS


async def main():
    svc = MarketDataService()
    snap = await svc.get_full_snapshot(force_refresh=True)

    # 1. IFSI invariant
    pol = snap["political"]
    s_contrib = round(sum(f["contribution"] for f in pol["factors"]))
    assert abs(s_contrib - pol["tension_index"]) <= 1, f"IFSI mismatch: {s_contrib} vs {pol['tension_index']}"
    print(f"PASS IFSI: {pol['tension_index']}/100 (sum={s_contrib})")

    # 2. Timing invariants across ALL 33 core assets!
    hists = await asyncio.gather(*(svc.fetch_asset_history(a, snap, days=60) for a in CORE_HISTORY_ASSETS))
    for aid, h in zip(CORE_HISTORY_ASSETS, hists):
        res = analyze_asset_timing(snap, aid, 100_000_000, history=h)
        lv = res["levels"]
        td = res["target_dates"]
        ch = res["chart"]
        p = res["price_tmn"]
        assert lv["stop_loss"] < lv["support_2"] < lv["support_1"] < p < lv["target_1"] < lv["target_2"], (
            f"Level order bug on {aid}: {lv} p={p}"
        )
        assert 10 <= td["days_to_t1"] < td["days_to_t2"], f"Date order bug on {aid}: {td}"
        assert ch["today_idx"] < ch["sell_idx"], f"Chart marker bug on {aid}"
        for lo, mid, up in zip(ch["forecast_lower"], ch["forecast_mid"], ch["forecast_upper"]):
            if mid is not None:
                assert lo <= mid <= up, f"Cone inversion on {aid}: {lo} {mid} {up}"
        rr = res["technicals"]["risk_reward_ratio"]
        assert 0.3 <= rr <= 6.5, f"R/R out of range on {aid}: {rr}"
        if aid in ("gold18", "sekee", "dollar", "crypto_btc", "crypto_not", "re_tehran_chitgar"):
            print(
                f"  OK {aid:18s} | p={p:,.1f} | T1={lv['target_1']:,.1f} ({td['sell_date_1']}, +{td['days_to_t1']}d) "
                f"-> T2={lv['target_2']:,.1f} ({td['sell_date_2']}, +{td['days_to_t2']}d) | "
                f"RSI={res['technicals']['rsi_14']} | R/R=1:{rr}"
            )

    # 3. Advisor invariants across all budgets & risk levels!
    for risk in ("conservative", "balanced", "aggressive", "sniper"):
        for bud in (20_000_000, 100_000_000, 500_000_000, 3_000_000_000, 10_000_000_000):
            plan = build_budget_plan(snap, bud, risk_level=risk, horizon_months=12)
            assert sum(a["pct"] for a in plan["allocations"]) == 100, f"Pct sum != 100 for {risk} {bud}"
            sc = plan["scenarios"]
            assert sc["conservative"]["profit_pct"] < sc["realistic"]["profit_pct"] < sc["optimistic"]["profit_pct"], (
                f"Scenario order bug {risk} {bud}: {sc}"
            )

    print(f"ALL {len(CORE_HISTORY_ASSETS)} ASSETS + 20 PORTFOLIO SCENARIOS PASSED 100% OF MATHEMATICAL INVARIANTS!")


if __name__ == "__main__":
    asyncio.run(main())
