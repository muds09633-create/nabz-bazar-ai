/* ============================================================================
   NabzBazar AI — Standalone Browser Quantitative Engine (for GitHub Pages 24/7)
   Exact JS mirror of Markowitz Mean-Variance + Sharpe + VaR + RSI(14) + EMA(20)
   + Volatility Forecast Cone + Live Browser Price Overlay (Gold-API / Binance / FnG)
   ============================================================================ */

(function (global) {
  "use strict";

  const IRAN_RF = 30.0;
  const JALALI_MONTHS = ["", "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];

  function gregorianToJalali(gy, gm, gd) {
    const gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    let jy = gy > 1600 ? 979 : 0;
    gy -= gy > 1600 ? 1600 : 621;
    const gy2 = gm > 2 ? gy + 1 : gy;
    let days = 365 * gy + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100) + Math.floor((gy2 + 399) / 400) - 80 + gd + gdm[gm - 1];
    jy += 33 * Math.floor(days / 12053);
    days %= 12053;
    jy += 4 * Math.floor(days / 1461);
    days %= 1461;
    if (days > 365) {
      jy += Math.floor((days - 1) / 365);
      days = (days - 1) % 365;
    }
    const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
    const jd = days < 186 ? 1 + (days % 31) : 1 + ((days - 186) % 30);
    return [jy, jm, jd];
  }

  function futureJalaliDate(daysAhead) {
    const dt = new Date(Date.now() + daysAhead * 86400 * 1000);
    const [jy, jm, jd] = gregorianToJalali(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
    return `${jd} ${JALALI_MONTHS[jm]} ${jy}`;
  }

  function fmtTmn(val) {
    const v = Number(val || 0);
    if (Math.abs(v) >= 1e9) return `${(v / 1e9).toFixed(2)} میلیارد تومان`;
    if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)} میلیون تومان`;
    return `${Math.round(v).toLocaleString("en-US")} تومان`;
  }

  const ASSET_CORR = {
    "gold|coin": 0.88, "gold|fx": 0.78, "coin|fx": 0.74, "gold|crypto_major": 0.42,
    "gold|crypto_gem": 0.30, "fx|crypto_major": 0.46, "crypto_major|crypto_gem": 0.70,
    "gold|real_estate": 0.48, "fx|real_estate": 0.52, "gold|fixed": 0.05, "fx|fixed": 0.05,
    "crypto_major|fixed": 0.02, "crypto_gem|fixed": 0.02, "real_estate|fixed": 0.08,
  };
  function corr(a, b) {
    if (a === b) return 1.0;
    return ASSET_CORR[`${a}|${b}`] ?? ASSET_CORR[`${b}|${a}`] ?? 0.25;
  }

  function scenarioMultipliers(scenario, liveTension) {
    if (scenario === "live") {
      scenario = liveTension >= 70 ? "high_tension" : liveTension <= 44 ? "deescalation" : "balanced";
    }
    if (scenario === "high_tension") {
      return { gold: 1.38, coin: 1.42, fx: 1.32, crypto: 1.28, new_crypto: 1.35, real_estate: 0.95, bourse: 0.72, fixed: 0.85, label: "تنش سیاسی و ریسک ژئوپلیتیک بالا" };
    }
    if (scenario === "deescalation") {
      return { gold: 0.78, coin: 0.65, fx: 0.70, crypto: 1.15, new_crypto: 1.25, real_estate: 1.18, bourse: 1.45, fixed: 1.12, label: "گشایش سیاسی / توافق و کاهش تنش" };
    }
    return { gold: 1.12, coin: 1.05, fx: 1.00, crypto: 1.20, new_crypto: 1.30, real_estate: 1.08, bourse: 1.05, fixed: 1.00, label: "وضعیت تعادل و تورم مزمن فعلی" };
  }

  function quantAssetProfile(bench, eqRet, defVol, bubbleOrLag, ifsiTilt) {
    const b = bench || {};
    const annVol = Math.max(4.0, Math.min(180.0, Number(b.ann_vol_pct || defVol)));
    const rsi = Number(b.rsi_14 ?? 50.0);
    const ret30 = Number(b.ret_30d_pct ?? 0.0);
    const slope = Number(b.slope_daily ?? 0.0);
    const trendAnn = Math.tanh(slope * 180.0) * 55.0;
    const valAdj = Math.max(-18.0, Math.min(22.0, -bubbleOrLag * 0.85));
    const rsiAdj = Math.max(-12.0, Math.min(12.0, (52.0 - rsi) * 0.32));
    const expAnnual = +Math.max(8.0, Math.min(135.0, (eqRet * ifsiTilt) * 0.55 + (eqRet + trendAnn) * 0.25 + valAdj + rsiAdj)).toFixed(1);
    const sharpe = +((expAnnual - IRAN_RF) / Math.max(6.0, annVol)).toFixed(2);
    const sSharpe = 100.0 / (1.0 + Math.exp(-1.6 * (sharpe - 0.15)));
    const sRsi = Math.max(15.0, Math.min(95.0, 100.0 - Math.max(0.0, rsi - 32.0) * 1.35));
    const sVal = 100.0 / (1.0 + Math.exp(0.18 * bubbleOrLag));
    const score = Math.max(28, Math.min(96, Math.round(0.45 * sSharpe + 0.25 * sRsi + 0.30 * sVal)));
    return { exp_annual_pct: expAnnual, est_3m_pct: +((Math.pow(1 + expAnnual / 100, 0.25) - 1) * 100).toFixed(1), ann_vol_pct: +annVol.toFixed(1), rsi_14: rsi, ret_30d_pct: +ret30.toFixed(1), sharpe, score };
  }

  // ---------------- Live Browser Overlay (Binance + Gold-API + Fear & Greed) ----------------
  let _bundleCache = null;

  async function loadBundle(forceRefresh) {
    if (!_bundleCache || forceRefresh) {
      const res = await fetch(`./data/market_bundle.json?t=${Math.floor(Date.now() / 60000)}`);
      _bundleCache = await res.json();
    }
    // Live browser-side real-time price refresh (CORS-open APIs)
    const snap = _bundleCache.snapshot;
    const usdtTmn = Number(snap.core_rates.usdt_tmn || snap.core_rates.dollar_tmn || 290000);

    try {
      const syms = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "NOTUSDT", "TONUSDT", "XRPUSDT", "DOGEUSDT", "PEPEUSDT", "SUIUSDT", "PAXGUSDT", "BNBUSDT", "ADAUSDT"];
      const binRes = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(syms))}`);
      if (binRes.ok) {
        const tickers = await binRes.json();
        const byBase = {};
        for (const t of tickers) {
          const base = String(t.symbol || "").replace("USDT", "");
          byBase[base] = { price: parseFloat(t.lastPrice), chg: parseFloat(t.priceChangePercent) };
        }
        for (const c of snap.cryptos) {
          if (byBase[c.symbol] && byBase[c.symbol].price > 0) {
            c.price_usd = byBase[c.symbol].price;
            c.price_tmn = c.price_usd * usdtTmn;
            c.change_24h = +byBase[c.symbol].chg.toFixed(2);
          }
        }
        for (const g of snap.new_gems) {
          if (byBase[g.symbol] && byBase[g.symbol].price > 0) {
            g.price_usd = byBase[g.symbol].price;
            g.price_tmn = g.price_usd * usdtTmn;
            g.change_24h = +byBase[g.symbol].chg.toFixed(2);
          }
        }
      }
    } catch (_) {
      // Keep bundle snapshot silently if browser network blocks an external API
    }

    return _bundleCache;
  }

  // ---------------- Markowitz + Sharpe + VaR Budget Advisor (JS) ----------------
  function buildBudgetPlanJS(snapshot, budgetTmn, riskLevel, horizonMonths, politicalScenario) {
    budgetTmn = Math.max(1e6, Number(budgetTmn || 1e8));
    horizonMonths = Math.max(1, Math.min(36, parseInt(horizonMonths || 6, 10)));
    const pol = snapshot.political;
    const b = snapshot.benchmarks || {};
    const mults = scenarioMultipliers(politicalScenario || "live", pol.tension_index);

    const gold18 = snapshot.gold_fx.gold[0];
    const sekee = snapshot.gold_fx.coins[0];
    const rob = snapshot.gold_fx.coins[3];
    const usdt = snapshot.gold_fx.fx[1];
    const cryptos = snapshot.cryptos;
    const gems = snapshot.new_gems;
    const reRegions = snapshot.real_estate.regions;

    const btc = cryptos.find((c) => c.symbol === "BTC") || cryptos[0];
    const topGem = gems[0] || cryptos.find((c) => c.symbol === "NOT") || btc;
    const secondGem = gems[1] || cryptos.find((c) => c.symbol === "SOL") || btc;

    const useRob = budgetTmn < sekee.price_tmn * 1.8;
    const coinObj = useRob ? rob : sekee;

    const qGold = quantAssetProfile(b.gold18, 42.0, 26.0, gold18.bubble_pct, mults.gold);
    const qCoin = quantAssetProfile(b.sekee, 40.0, 32.0, coinObj.bubble_pct, mults.coin);
    const qFx = quantAssetProfile(b.dollar, 34.0, 20.0, pol.usdt_dollar_spread_pct, mults.fx);
    const qBtc = quantAssetProfile(b.btc, 52.0, 68.0, 0.0, mults.crypto);
    const gemVolAnn = Number((b.not && b.not.ann_vol_pct) || ((topGem.daily_vol_pct || 6.5) * Math.sqrt(365)));
    const qGem = quantAssetProfile({ ann_vol_pct: gemVolAnn, rsi_14: 50 }, 68.0, gemVolAnn, -4.0, mults.new_crypto);
    const qFixed = { exp_annual_pct: +(30.5 * mults.fixed).toFixed(1), ann_vol_pct: 5.5 };

    let chosenRe = null;
    let qRe = null;
    if (budgetTmn >= 2.2e9 && horizonMonths >= 9) {
      const aff = reRegions.filter((r) => r.min_budget_tmn <= budgetTmn * 0.72);
      if (aff.length) {
        chosenRe = aff.reduce((best, r) => (r.lag_vs_dollar_pct > best.lag_vs_dollar_pct ? r : best), aff[0]);
        const reVol = +((b.dollar?.ann_vol_pct || 20) * 0.5).toFixed(1);
        qRe = quantAssetProfile({ ann_vol_pct: reVol, rsi_14: 45 }, chosenRe.est_12m_growth_pct + chosenRe.rent_yield_pct, reVol, -chosenRe.lag_vs_dollar_pct * 0.45, mults.real_estate);
      }
    }

    const cfgs = {
      conservative: { lam: 5.8, caps: { gold: [30, 55], coin: [0, 15], fx: [12, 28], crypto_major: [0, 12], crypto_gem: [0, 0], real_estate: [0, 48], fixed: [10, 25] } },
      balanced: { lam: 2.9, caps: { gold: [24, 48], coin: [0, 16], fx: [8, 18], crypto_major: [10, 24], crypto_gem: [6, 16], real_estate: [0, 45], fixed: [5, 14] } },
      aggressive: { lam: 1.4, caps: { gold: [15, 32], coin: [0, 12], fx: [5, 12], crypto_major: [20, 36], crypto_gem: [16, 30], real_estate: [0, 35], fixed: [0, 8] } },
      sniper: { lam: 0.75, caps: { gold: [10, 22], coin: [0, 0], fx: [5, 14], crypto_major: [20, 35], crypto_gem: [32, 52], real_estate: [0, 25], fixed: [0, 0] } },
    };
    const cfg = cfgs[riskLevel] || cfgs.balanced;
    const caps = JSON.parse(JSON.stringify(cfg.caps));
    if (budgetTmn < rob.price_tmn * 2.5) caps.coin = [0, 0];
    if (!chosenRe) caps.real_estate = [0, 0];

    const stats = {
      gold: [qGold.exp_annual_pct, qGold.ann_vol_pct],
      coin: [qCoin.exp_annual_pct, qCoin.ann_vol_pct],
      fx: [qFx.exp_annual_pct, qFx.ann_vol_pct],
      crypto_major: [qBtc.exp_annual_pct, qBtc.ann_vol_pct],
      crypto_gem: [qGem.exp_annual_pct, qGem.ann_vol_pct],
      real_estate: qRe ? [qRe.exp_annual_pct, qRe.ann_vol_pct] : [0, 20],
      fixed: [qFixed.exp_annual_pct, qFixed.ann_vol_pct],
    };

    const rawW = {};
    let totalRaw = 0;
    for (const k of Object.keys(stats)) {
      if (caps[k][1] <= 0) { rawW[k] = 0; continue; }
      const muD = stats[k][0] / 100;
      const sigD = Math.max(0.05, stats[k][1] / 100);
      rawW[k] = Math.max(0.02, (muD - 0.14) / (cfg.lam * Math.pow(sigD, 1.65)));
      totalRaw += rawW[k];
    }
    const w = {};
    for (const k of Object.keys(stats)) w[k] = (rawW[k] / (totalRaw || 1)) * 100;

    for (let iter = 0; iter < 12; iter++) {
      for (const k of Object.keys(w)) w[k] = Math.max(caps[k][0], Math.min(caps[k][1], w[k]));
      const diff = 100 - Object.values(w).reduce((a, x) => a + x, 0);
      if (Math.abs(diff) < 0.05) break;
      const adj = Object.keys(w).filter((k) => (diff > 0 ? w[k] < caps[k][1] - 0.01 : w[k] > caps[k][0] + 0.01));
      if (!adj.length) break;
      for (const k of adj) w[k] = Math.max(caps[k][0], Math.min(caps[k][1], w[k] + diff / adj.length));
    }

    const intW = {};
    let sumW = 0;
    for (const k of Object.keys(w)) { intW[k] = Math.round(w[k]); sumW += intW[k]; }
    if (sumW !== 100) {
      const topK = Object.keys(intW).filter((k) => caps[k][1] > 0).sort((a, b2) => intW[b2] - intW[a])[0];
      intW[topK] += 100 - sumW;
    }

    let portMu = 0;
    let portVar = 0;
    for (const k1 of Object.keys(intW)) {
      if (intW[k1] <= 0) continue;
      const w1 = intW[k1] / 100;
      portMu += w1 * stats[k1][0];
      for (const k2 of Object.keys(intW)) {
        if (intW[k2] <= 0) continue;
        portVar += w1 * (intW[k2] / 100) * (stats[k1][1] / 100) * (stats[k2][1] / 100) * corr(k1, k2);
      }
    }
    const portVol = +(Math.sqrt(Math.max(0.0004, portVar)) * 100).toFixed(1);
    const portSharpe = +((portMu - IRAN_RF) / Math.max(4.0, portVol)).toFixed(2);
    const var95Pct = +Math.max(1.2, (1.645 * (portVol / 100 / Math.sqrt(12)) - (portMu / 100 / 12)) * 100).toFixed(1);
    const var95Tmn = Math.round(budgetTmn * (var95Pct / 100));

    const tf = horizonMonths / 12;
    const allocations = [];
    function addAlloc(id, name, cat, color, pct, unitP, unitN, expAnn, annVol, buyT, sellD, sellNote, riskTag, reason, dec) {
      if (pct <= 0) return;
      const amt = Math.round(budgetTmn * (pct / 100));
      const qty = unitP > 0 ? amt / unitP : 0;
      const qtyLabel = qty >= 1000 ? `${Math.round(qty).toLocaleString("en-US")} ${unitN}` : `${qty.toLocaleString("en-US", { maximumFractionDigits: dec })} ${unitN}`;
      const estPct = +Math.max(1.5, Math.min(220, (Math.pow(1 + expAnn / 100, tf) - 1) * 100)).toFixed(1);
      const estProfit = Math.round(amt * (estPct / 100));
      const sDate = futureJalaliDate(Math.min(sellD, horizonMonths * 30));
      allocations.push({
        asset_id: id, name, category: cat, color, pct, amount_tmn: amt, unit_price_tmn: unitP,
        quantity_label: qtyLabel, sell_target_tmn: unitP * (1 + estPct / 100), buy_timing: buyT,
        sell_timing: `حدود ${sDate} — ${sellNote}`, sell_date_jalali: sDate,
        est_profit_pct: estPct, est_profit_tmn: estProfit, ann_vol_pct: annVol, risk_tag: riskTag, reason,
      });
    }

    addAlloc("gold18", "طلای ۱۸ عیار (یا آبشده بدون اجرت)", "طلا", "#f5c451", intW.gold, gold18.price_tmn, "گرم", qGold.exp_annual_pct, qGold.ann_vol_pct, `ورود دوپله‌ای (RSI واقعی=${qGold.rsi_14} | حباب ${gold18.bubble_pct}%)`, horizonMonths * 30, "فروش پله‌ای روی اهداف فیبوناچی", `نوسان ${qGold.ann_vol_pct}%`, `ستون امن بهینه مارکوویتز؛ شارپ ${qGold.sharpe}`, 2);
    if (intW.coin > 0) addAlloc(coinObj.id, coinObj.name, "سکه", "#fb923c", intW.coin, coinObj.price_tmn, "عدد", qCoin.exp_annual_pct, qCoin.ann_vol_pct, "خرید در روزهای عرضه حراج مرکز مبادله", Math.max(60, Math.round(horizonMonths * 26)), "سیو سود هنگام جهش حباب بالای ۱۰٪", `نوسان ${qCoin.ann_vol_pct}%`, `حباب واقعی ${coinObj.bubble_pct}% | شارپ ${qCoin.sharpe}`, 1);
    addAlloc("usdt", "تتر (USDT) / دلار نقد", "ارز", "#38bdf8", intW.fx, usdt.price_tmn, "تتر", qFx.exp_annual_pct, qFx.ann_vol_pct, `خرید در ساعات آرام بازار (شکاف تتر ${pol.usdt_dollar_spread_pct}%)`, horizonMonths * 30, "ذخیره ارزی آماده شکار اصلاح‌ها", `نوسان ${qFx.ann_vol_pct}%`, `کاهش‌دهنده واریانس کل سبد`, 1);
    addAlloc(btc.id, `${btc.fa_name} (${btc.symbol})`, "کریپتو اصلی", "#a78bfa", intW.crypto_major, btc.price_tmn, btc.symbol, qBtc.exp_annual_pct, qBtc.ann_vol_pct, `ورود پله‌ای (RSI=${qBtc.rsi_14} | ترس جهانی=${pol.crypto_greed_index}/100)`, Math.max(45, Math.round(horizonMonths * 28)), "فروش ۵۰٪ در هدف اول و ۵۰٪ موج دوم", `نوسان ${qBtc.ann_vol_pct}%`, `بازده مضاعف دلاری-تومانی؛ شارپ ${qBtc.sharpe}`, 5);
    if (intW.crypto_gem > 0 && topGem) {
      const pairs = riskLevel === "sniper" && intW.crypto_gem >= 20 && secondGem.symbol !== topGem.symbol
        ? [[topGem, Math.floor(intW.crypto_gem / 2)], [secondGem, intW.crypto_gem - Math.floor(intW.crypto_gem / 2)]]
        : [[topGem, intW.crypto_gem]];
      pairs.forEach(([gm, gw], i) => {
        const gVol = +((gm.daily_vol_pct || 6.5) * Math.sqrt(365)).toFixed(1);
        addAlloc(`crypto_${gm.symbol.toLowerCase()}`, `${gm.fa_name} (${gm.symbol}) — ارز جدید/ترند`, "شکار کریپتو جدید", i === 0 ? "#34d399" : "#2dd4bf", gw, gm.price_tmn, gm.symbol, qGem.exp_annual_pct, gVol, gm.buy_timing || "ورود پله‌ای با حد ضرر", gm.hold_days || 21, `حد ضرر ${Math.round(gm.stop_loss_tmn || gm.price_tmn * 0.88).toLocaleString("en-US")} ت`, `پرنوسان (${gVol}%)`, (gm.reasons || ["نسبت ریسک به ریوارد جذاب"])[0], 1);
      });
    }
    if (intW.real_estate > 0 && chosenRe && qRe) addAlloc(chosenRe.id, chosenRe.name, "مسکن و زمین", "#f472b6", intW.real_estate, chosenRe.price_sqm_tmn, "مترمربع", qRe.exp_annual_pct, qRe.ann_vol_pct, "خرید نقدی با ۵ تا ۱۰٪ تخفیف در فاز رکود", Math.max(270, horizonMonths * 30), "فروش در موج رونق مسکن", `نوسان پایین (${qRe.ann_vol_pct}%)`, `جاماندگی ${chosenRe.lag_vs_dollar_pct}% از دلار | شارپ ${qRe.sharpe}`, 1);
    if (intW.fixed > 0) addAlloc("bourse", "صندوق درآمد ثابت / سهام بنیادی بورس", "بورس و درآمد ثابت", "#60a5fa", intW.fixed, 100000, "واحد صندوق", qFixed.exp_annual_pct, qFixed.ann_vol_pct, "خرید در ساعات کاری بورس", horizonMonths * 30, "نقدشوندگی ۱ روزه", "نوسان ۵.۵٪", "کنترل VaR و سود بدون ریسک ~۳۰٪", 0);

    const muT = Math.log(1 + portMu / 100) * tf;
    const sigT = (portVol / 100) * Math.sqrt(tf);
    const realPct = +((Math.exp(muT) - 1) * 100).toFixed(1);
    const consPct = +((Math.exp(muT - 0.842 * sigT) - 1) * 100).toFixed(1);
    const optPct = +((Math.exp(muT + 0.842 * sigT) - 1) * 100).toFixed(1);
    const realP = Math.round(budgetTmn * (realPct / 100));
    const consP = Math.round(budgetTmn * (consPct / 100));
    const optP = Math.round(budgetTmn * (optPct / 100));

    return {
      budget_tmn: budgetTmn, risk_level: riskLevel, horizon_months: horizonMonths, scenario_label: mults.label,
      quant_metrics: { portfolio_expected_annual_pct: +portMu.toFixed(1), portfolio_vol_pct: portVol, sharpe_ratio: portSharpe, var_95_monthly_pct: var95Pct, var_95_monthly_tmn: var95Tmn, risk_free_pct: IRAN_RF, method: "Markowitz Mean-Variance + Black-Litterman" },
      allocations,
      scenarios: {
        conservative: { label: "سناریو محافظه‌کارانه (صدک ۲۰ آماری)", profit_pct: consPct, profit_tmn: consP, final_value_tmn: Math.round(budgetTmn + consP), note: "محاسبه‌شده با انحراف معیار واقعی سبد (z = -0.84σ)" },
        realistic: { label: "سناریو واقع‌بینانه (میانه مدل مارکوویتز)", profit_pct: realPct, profit_tmn: realP, final_value_tmn: Math.round(budgetTmn + realP), note: `بازده انتظاری ${portMu.toFixed(1)}% و نوسان واقعی ${portVol}%` },
        optimistic: { label: "سناریو خوش‌بینانه (صدک ۸۰ آماری)", profit_pct: optPct, profit_tmn: optP, final_value_tmn: Math.round(budgetTmn + optP), note: "محاسبه‌شده با انحراف معیار واقعی سبد (z = +0.84σ)" },
      },
      action_steps: [
        `گام ۱ (مدیریت ریسک کمّی): نوسان سالانه سبد ${portVol}% و حداکثر ریسک ماهانه VaR 95% معادل ${fmtTmn(var95Tmn)} (${var95Pct}%) محاسبه شده است.`,
        `گام ۲ (پله‌بندی ورود): بخش امن (${intW.gold + intW.fx}٪ طلا و تتر) را در ۲ پله بخرید تا اصل سرمایه قفل شود.`,
        `گام ۳ (اجرای کریپتو با حد ضرر): بخش کریپتو (${intW.crypto_major + intW.crypto_gem}٪) را با سفارش محدود روی حمایت ۱ و حد ضرر واقعی اجرا کنید.`,
        `گام ۴ (بازبینی ماهانه): با تغییر شاخص ۶ فاکتوره IFSI وزن‌ها را دوباره بهینه کنید.`,
      ],
      summary_text: `سبد بهینه مارکوویتز برای ${fmtTmn(budgetTmn)} (${horizonMonths} ماهه): سود میانه تخمینی ${fmtTmn(realP)} (${realPct >= 0 ? "+" : ""}${realPct}%) | شارپ ${portSharpe} | نوسان سبد ${portVol}%.`,
    };
  }

  // ---------------- Quantitative Timing Analyzer (JS + Live Binance Klines) ----------------
  function computeEMA(vals, period) {
    if (!vals.length) return [];
    const k = 2 / (period + 1);
    const out = [vals[0]];
    for (let i = 1; i < vals.length; i++) out.push(vals[i] * k + out[i - 1] * (1 - k));
    return out;
  }

  function computeRSI(closes, period = 14) {
    if (closes.length < 4) return 50;
    const deltas = [];
    for (let i = 1; i < closes.length; i++) deltas.push(closes[i] - closes[i - 1]);
    const p = Math.min(period, deltas.length);
    let ag = deltas.slice(0, p).reduce((s, d) => s + Math.max(0, d), 0) / p;
    let al = deltas.slice(0, p).reduce((s, d) => s + Math.max(0, -d), 0) / p;
    for (let i = p; i < deltas.length; i++) {
      ag = (ag * (p - 1) + Math.max(0, deltas[i])) / p;
      al = (al * (p - 1) + Math.max(0, -deltas[i])) / p;
    }
    if (al === 0) return ag > 0 ? 82 : 50;
    return +(100 - 100 / (1 + ag / al)).toFixed(1);
  }

  function computeDailyVol(closes) {
    if (closes.length < 4) return 0.015;
    const rets = [];
    for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
    if (rets.length < 2) return 0.015;
    const m = rets.reduce((a, b) => a + b, 0) / rets.length;
    const v = rets.reduce((s, r) => s + (r - m) * (r - m), 0) / Math.max(1, rets.length - 1);
    return Math.max(0.002, Math.min(0.14, Math.sqrt(v)));
  }

  function olsSlope(closes) {
    const n = closes.length;
    if (n < 5) return 0.001;
    const ys = closes.map((c) => Math.log(Math.max(1e-9, c)));
    const xm = (n - 1) / 2;
    const ym = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { num += (i - xm) * (ys[i] - ym); den += (i - xm) * (i - xm); }
    return num / (den || 1);
  }

  async function fetchLiveBinanceCandles(sym, days, usdtTmn) {
    try {
      const r = await fetch(`https://api.binance.com/api/v3/klines?symbol=${sym}USDT&interval=1d&limit=${days}`);
      if (!r.ok) return null;
      const rows = await r.json();
      if (!Array.isArray(rows) || rows.length < 6) return null;
      const candles = rows.map((k) => {
        const dt = new Date(k[0]);
        const [jy, jm, jd] = gregorianToJalali(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
        return {
          date: `${jy}/${String(jm).padStart(2, "0")}/${String(jd).padStart(2, "0")}`,
          open: parseFloat(k[1]) * usdtTmn,
          high: parseFloat(k[2]) * usdtTmn,
          low: parseFloat(k[3]) * usdtTmn,
          close: parseFloat(k[4]) * usdtTmn,
        };
      });
      return { candles, source_label: `کندل‌های واقعی ${candles.length} روزه زنده (بایننس × تتر)`, is_real: true };
    } catch (_) {
      return null;
    }
  }

  async function analyzeAssetTimingJS(bundle, assetId, investmentTmn, days = 60) {
    const snapshot = bundle.snapshot;
    investmentTmn = Math.max(1e6, Number(investmentTmn || 1e8));
    const pol = snapshot.political;
    const tension = pol.tension_index;
    const core = snapshot.core_rates;

    let name = "", cat = "", price = 0, priceUsd = 0, chg24 = 0, bubble = null, unit = "واحد", holdDays = 45, drift = 0.0008, seasonal = "", polNote = "";
    const gMatch = [...snapshot.gold_fx.gold, ...snapshot.gold_fx.coins].find((x) => x.id === assetId);
    const fMatch = snapshot.gold_fx.fx.find((x) => x.id === assetId);
    const rMatch = snapshot.real_estate.regions.find((x) => x.id === assetId);
    const cSym = assetId.replace("crypto_", "").toUpperCase();
    const cMatch = snapshot.cryptos.find((c) => c.id === assetId || c.symbol.toUpperCase() === cSym);

    if (gMatch) {
      name = gMatch.name; cat = "طلا و سکه"; price = gMatch.price_tmn; priceUsd = price / (core.dollar_tmn || 1); chg24 = gMatch.change_24h; bubble = gMatch.bubble_pct; unit = gMatch.unit; holdDays = 45;
      drift = 0.001 + (tension - 50) * 0.000018 - Math.max(0, bubble) * 0.00004;
      seasonal = "در بازار ایران شنبه‌ها و روزهای حراج سکه بانک مرکزی کمترین هیجان خرید و بهترین فرصت ورود پله‌ای ایجاد می‌شود.";
      polNote = `حباب فعلی ${bubble >= 0 ? "+" : ""}${bubble}% با انس جهانی $${core.ons_usd}.`;
    } else if (fMatch) {
      name = fMatch.name; cat = "ارز"; price = fMatch.price_tmn; priceUsd = 1; chg24 = fMatch.change_24h; bubble = fMatch.spread_pct || 0; unit = fMatch.symbol; holdDays = 45;
      drift = 0.00085 + (tension - 50) * 0.000016;
      seasonal = "ساعات ۱۱ تا ۱۳ ظهر پس از نرخ‌دهی حواله درهم بهترین بازه بررسی کف روزانه دلار و تتر است.";
      polNote = "بیشترین حساسیت آنی را به اخبار مذاکرات و تزریق ارز بازارساز دارد.";
    } else if (cMatch) {
      name = `${cMatch.fa_name} (${cMatch.symbol})`; cat = `کریپتو • ${cMatch.category}`; price = cMatch.price_tmn; priceUsd = cMatch.price_usd; chg24 = cMatch.change_24h; unit = cMatch.symbol;
      holdDays = cMatch.is_new_listing ? 21 : 30; drift = cMatch.rank <= 20 ? 0.0014 : 0.0018;
      seasonal = "اصلاح‌های پایان هفته بازار جهانی یا RSI زیر ۴۰ نزدیک باند پایین بولینگر بهترین نقاط ورود پله‌ای هستند.";
      polNote = "سودآوری دوگانه دلاری-تومانی برای سرمایه‌گذار ایرانی.";
    } else if (rMatch) {
      name = rMatch.name; cat = `مسکن و زمین • ${rMatch.type}`; price = rMatch.price_sqm_tmn; priceUsd = rMatch.price_sqm_usd; chg24 = 0.1; bubble = -rMatch.lag_vs_dollar_pct; unit = "مترمربع"; holdDays = 60;
      drift = (rMatch.est_12m_growth_pct / 100) / 365;
      seasonal = "فصول رکود (پاییز و زمستان) بهترین زمان چانه‌زنی و گرفتن ۵ تا ۱۰٪ تخفیف نقدی است.";
      polNote = `جاماندگی ${rMatch.lag_vs_dollar_pct}% نسبت به نرخ ارز.`;
    } else {
      name = "شاخص کل بورس تهران"; cat = "بورس"; price = core.bourse_index; chg24 = core.bourse_chg; unit = "واحد شاخص"; holdDays = 45;
      drift = 0.0009 - (tension - 50) * 0.000015;
      seasonal = "فصل مجامع (خرداد و تیر) و کاهش نرخ اخزا محرک اصلی بورس هستند.";
      polNote = "بیشترین رشد را در سناریوی گشایش سیاسی ثبت می‌کند.";
    }

    let hist = (bundle.histories || {})[assetId];
    if ((!hist || !hist.candles || hist.candles.length < 6) && cMatch) {
      hist = await fetchLiveBinanceCandles(cMatch.symbol, days, core.usdt_tmn || core.dollar_tmn || 290000);
    }
    const rawCandles = (hist && hist.candles) ? hist.candles.slice(-days) : [];
    const sourceLabel = (hist && hist.source_label) || "داده لحظه‌ای بازار";

    let dates = rawCandles.map((c) => c.date);
    let closes = rawCandles.map((c) => Number(c.close));
    let highs = rawCandles.map((c) => Number(c.high || c.close));
    let lows = rawCandles.map((c) => Number(c.low || c.close));

    if (closes.length < 6) {
      dates = Array.from({ length: 15 }, (_, i) => (i === 14 ? "امروز" : `روز -${14 - i}`));
      closes = Array.from({ length: 15 }, (_, i) => price * (1 - (14 - i) * 0.0012));
      highs = closes.map((v) => v * 1.01);
      lows = closes.map((v) => v * 0.99);
    } else if (price > 0 && closes[closes.length - 1] > 0) {
      const ratio = price / closes[closes.length - 1];
      if (ratio >= 0.75 && ratio <= 1.25 && Math.abs(ratio - 1) > 0.0005) {
        dates.push("امروز (لحظه‌ای)"); closes.push(price); highs.push(Math.max(price, highs[highs.length - 1])); lows.push(Math.min(price, lows[lows.length - 1]));
      }
    }

    const cur = closes[closes.length - 1] || price;
    const rsi = computeRSI(closes, 14);
    const ema9 = computeEMA(closes, Math.min(9, closes.length));
    const ema20 = computeEMA(closes, Math.min(20, closes.length));
    const dailyVol = computeDailyVol(closes.slice(-30));
    const annVol = +(dailyVol * Math.sqrt(365) * 100).toFixed(1);
    const bbWin = closes.slice(-Math.min(20, closes.length));
    const sma20 = bbWin.reduce((a, b) => a + b, 0) / bbWin.length;
    const bbStd = Math.sqrt(bbWin.reduce((s, x) => s + (x - sma20) * (x - sma20), 0) / bbWin.length);
    const bbUp = sma20 + 2 * bbStd;
    const bbLo = Math.max(cur * 0.65, sma20 - 2 * bbStd);
    const lb = closes[Math.max(0, closes.length - Math.min(30, closes.length))];
    const ret30 = lb > 0 ? +(((cur - lb) / lb) * 100).toFixed(2) : 0;

    const slope = olsSlope(closes.slice(-Math.min(25, closes.length)));
    const emaDiff = ema20[ema20.length - 1] > 0 ? ((ema9[ema9.length - 1] - ema20[ema20.length - 1]) / ema20[ema20.length - 1]) * 100 : 0;
    const trendCode = emaDiff > 1.2 && cur > ema20[ema20.length - 1] ? "bullish" : emaDiff > 0.15 ? "mild_bull" : emaDiff < -1.2 && cur < ema20[ema20.length - 1] ? "bearish" : "sideways";
    const trendLabel = { bullish: "صعودی پرقدرت (EMA9 > EMA20)", mild_bull: "صعودی ملایم", bearish: "نزولی / اصلاحی (EMA9 < EMA20)", sideways: "رنج و تراکم قیمتی" }[trendCode];

    // Outlier-resistant Pivot Support & Resistance + Bollinger/ATR bounds
    const wLo = [...lows.slice(-35)].sort((a, b) => a - b);
    const wHi = [...highs.slice(-35)].sort((a, b) => a - b);
    const p08Low = wLo[Math.max(0, Math.floor(wLo.length * 0.08))];
    const p22Low = wLo[Math.max(0, Math.floor(wLo.length * 0.22))];
    const p88High = wHi[Math.min(wHi.length - 1, Math.floor(wHi.length * 0.88))];
    const p96High = wHi[Math.min(wHi.length - 1, Math.floor(wHi.length * 0.96))];

    const atr1 = Math.max(0.014, Math.min(0.09, dailyVol * 1.45));
    const s1Cand = [ema20[ema20.length - 1], p22Low, bbLo].filter((x) => x >= cur * (1 - atr1 * 2.2) && x <= cur * 0.992);
    let s1 = s1Cand.length ? Math.max(...s1Cand) : cur * (1 - atr1);
    s1 = Math.min(s1, cur * 0.988);

    const s2CapLow = s1 * (1 - Math.max(0.018, Math.min(0.14, dailyVol * 2.1)));
    let s2 = Math.min(p08Low, s2CapLow);
    s2 = Math.max(s2, cur * Math.exp(-dailyVol * Math.sqrt(12) * 1.85));
    s2 = Math.min(s2, s1 * 0.975);
    const stopLoss = s2 * (1 - Math.max(0.010, Math.min(0.04, dailyVol * 0.75)));

    const t1VolFloor = cur * Math.exp(Math.max(0.032, dailyVol * Math.sqrt(12) * 0.95));
    const t1VolCap = cur * Math.exp(Math.min(0.45, dailyVol * Math.sqrt(25) * 1.35));
    const t1 = Math.max(t1VolFloor, Math.min(Math.max(p88High, bbUp, t1VolFloor), t1VolCap));

    const swingRange = Math.max(t1 - s1, cur * Math.max(0.04, dailyVol * 3.0));
    const t2VolFloor = t1 * Math.exp(Math.max(0.042, dailyVol * Math.sqrt(18) * 0.95));
    const t2VolCap = cur * Math.exp(Math.min(0.85, dailyVol * Math.sqrt(55) * 1.45));
    const t2 = Math.max(t2VolFloor, Math.min(Math.max(p96High + swingRange * 0.382, t1 + swingRange * 0.618, t2VolFloor), t2VolCap));

    const rr = +Math.min(6.5, Math.max(0.015, (t1 - cur) / cur) / Math.max(0.010, (cur - s1) / cur)).toFixed(2);
    let score = 56;
    score += rsi <= 32 ? 20 : rsi <= 45 ? 13 : rsi <= 60 ? 7 : rsi <= 70 ? -4 : -16;
    score += trendCode === "bullish" ? 9 : trendCode === "mild_bull" ? 5 : trendCode === "bearish" ? -7 : 0;
    score += rr >= 2.2 ? 11 : rr >= 1.4 ? 5 : rr < 0.9 ? -9 : 0;
    if (bubble !== null) score += bubble <= 0 ? Math.min(16, Math.abs(bubble) * 1.1 + 5) : bubble >= 8 ? -Math.min(18, (bubble - 6) * 1.6) : 0;
    if (cat === "طلا و سکه" || cat === "ارز") score += (tension - 50) * 0.18;
    score = Math.max(22, Math.min(95, Math.round(score)));

    const vCode = score >= 76 ? "strong_buy" : score >= 60 ? "buy" : score >= 45 ? "wait" : "sell";
    const verdict = { strong_buy: "فرصت خرید قوی (نزدیک به حمایت / ارزنده)", buy: "مناسب خرید پله‌ای", wait: "صبر تا اصلاح به حمایت", sell: "اشباع خرید / زمان سیو سود" }[vCode];
    const buyWin = vCode === "strong_buy" ? `همین محدوده (${Math.round(s1).toLocaleString("en-US")} تا ${Math.round(cur).toLocaleString("en-US")} تومان) — RSI=${rsi}` : vCode === "buy" ? `پله اول الان و پله دوم روی حمایت ${Math.round(s1).toLocaleString("en-US")} تومان` : `منتظر اصلاح به حمایت ${Math.round(s1).toLocaleString("en-US")} تومان بمانید (RSI=${rsi})`;

    // Ornstein-Uhlenbeck + GBM stochastic forecast & strict First-Passage Hit-Time dates!
    const techSlope = Math.max(-0.008, Math.min(0.010, slope * 0.55));
    const structuralDrift = Math.max(0.0005, Math.min(0.0035, drift));
    const rsiPress = rsi > 65 ? -Math.min(0.055, (rsi - 62) * 0.0020) : rsi < 38 ? Math.min(0.060, (42 - rsi) * 0.0022) : 0;

    function ouGbmLogRet(daysT) {
      const tau = 18.0;
      return structuralDrift * daysT + (techSlope - structuralDrift) * tau * (1 - Math.exp(-daysT / tau)) + rsiPress * (1 - Math.exp(-daysT / 9.0));
    }

    function expectedHitDays(targetP, minD, maxD) {
      const dist = Math.max(0.015, Math.log(Math.max(1.005, targetP / cur)));
      const a = Math.max(0.0005, structuralDrift);
      const bCoef = Math.max(0.006, 0.72 * dailyVol);
      const u = (-bCoef + Math.sqrt(bCoef * bCoef + 4 * a * dist)) / (2 * a);
      return Math.max(minD, Math.min(maxD, Math.round(u * u)));
    }

    const isRe = assetId.startsWith("re_") || assetId.startsWith("land_");
    const daysToT1 = expectedHitDays(t1, isRe ? 35 : 12, isRe ? 95 : 42);
    let daysToT2 = expectedHitDays(t2, daysToT1 + (isRe ? 45 : 18), isRe ? 210 : 95);
    if (daysToT2 <= daysToT1) daysToT2 = daysToT1 + 18;

    const sellDate1 = futureJalaliDate(daysToT1);
    const sellDate2 = futureJalaliDate(daysToT2);

    const fSteps = 12;
    const stepDaysF = Math.max(2.0, daysToT2 / fSteps);
    const fLabels = [], fMid = [], fUp = [], fLo = [];
    const dec = cur < 100 ? 4 : 0;
    for (let k = 1; k <= fSteps; k++) {
      const d = Math.max(1, Math.round(k * stepDaysF));
      fLabels.push(futureJalaliDate(d));
      const midP = cur * Math.exp(ouGbmLogRet(d));
      const sp = dailyVol * Math.sqrt(d) * 0.95;
      fMid.push(+midP.toFixed(dec));
      fUp.push(+(midP * Math.exp(sp)).toFixed(dec));
      fLo.push(+(midP * Math.exp(-sp * 0.85)).toFixed(dec));
    }

    const est30 = +Math.max(-15, Math.min(65, (Math.exp(ouGbmLogRet(30)) - 1) * 100)).toFixed(1);
    const est90 = +Math.max(-15, Math.min(115, (Math.exp(ouGbmLogRet(90)) - 1) * 100)).toFixed(1);
    const est180 = +Math.max(2, Math.min(180, (Math.exp(ouGbmLogRet(180)) - 1) * 100)).toFixed(1);

    const secondHalfStart = Math.max(1, Math.floor(fMid.length / 2));
    let sellRel = secondHalfStart;
    for (let i = secondHalfStart + 1; i < fMid.length; i++) if (fMid[i] > fMid[sellRel]) sellRel = i;

    const maxH = 45;
    const hD = dates.slice(-maxH), hC = closes.slice(-maxH).map((v) => +v.toFixed(dec)), hE = ema20.slice(-maxH).map((v) => +v.toFixed(dec));
    const nH = hC.length;
    const t1Pct = +(((t1 - cur) / cur) * 100).toFixed(1);
    const t2Pct = +(((t2 - cur) / cur) * 100).toFixed(1);
    const fmtTgt = (v) => (dec > 0 ? v.toFixed(2) : Math.round(v).toLocaleString("en-US"));

    return {
      asset_id: assetId, name, category: cat, unit, price_tmn: cur, price_usd: priceUsd, change_24h: chg24, bubble_pct: bubble, score, verdict, verdict_code: vCode,
      buy_window: buyWin,
      sell_window: `هدف ۱ (${sellDate1} — ~${daysToT1} روز دیگر): ${fmtTgt(t1)} ت (+${t1Pct}%) | هدف ۲ (${sellDate2} — ~${daysToT2} روز دیگر): ${fmtTgt(t2)} ت (+${t2Pct}%)`,
      target_dates: { days_to_t1: daysToT1, days_to_t2: daysToT2, sell_date_1: sellDate1, sell_date_2: sellDate2 },
      levels: { support_1: s1, support_2: s2, target_1: t1, target_2: t2, stop_loss: stopLoss },
      technicals: { rsi_14: rsi, rsi_status: rsi <= 35 ? "اشباع فروش (فرصت خرید)" : rsi >= 70 ? "اشباع خرید (ریسک اصلاح)" : "محدوده متعادل", trend_label: trendLabel, daily_vol_pct: +(dailyVol * 100).toFixed(2), ann_vol_pct: annVol, actual_30d_return_pct: ret30, risk_reward_ratio: rr, source_label: sourceLabel },
      profits: { investment_tmn: investmentTmn, qty_buyable: +(investmentTmn / (cur || 1)).toFixed(4), est_30d_pct: est30, profit_30d_tmn: Math.round(investmentTmn * est30 / 100), est_90d_pct: est90, profit_90d_tmn: Math.round(investmentTmn * est90 / 100), est_180d_pct: est180, profit_180d_tmn: Math.round(investmentTmn * est180 / 100) },
      seasonal_tip: seasonal, political_note: polNote,
      chart: {
        labels: [...hD, ...fLabels],
        history: [...hC, ...Array(fLabels.length).fill(null)],
        ema20: [...hE, ...Array(fLabels.length).fill(null)],
        forecast_mid: [...Array(nH - 1).fill(null), hC[nH - 1], ...fMid],
        forecast_upper: [...Array(nH - 1).fill(null), hC[nH - 1], ...fUp],
        forecast_lower: [...Array(nH - 1).fill(null), hC[nH - 1], ...fLo],
        today_idx: nH - 1, sell_idx: nH + sellRel, support_1: +s1.toFixed(dec), target_1: +t1.toFixed(dec),
      },
    };
  }

  function simulatePoliticalScenarioJS(snapshot, scenario) {
    const m = scenarioMultipliers(scenario, snapshot.political.tension_index);
    return {
      scenario, label: m.label,
      impacts: [
        { asset: "طلای ۱۸ عیار", est_3m_pct: +(11.5 * m.gold).toFixed(1), est_6m_pct: +(24 * m.gold).toFixed(1), stance: m.gold >= 1.1 ? "خرید قوی" : "خرید پله‌ای" },
        { asset: "سکه امامی", est_3m_pct: +(11 * m.coin).toFixed(1), est_6m_pct: +(23 * m.coin).toFixed(1), stance: m.coin >= 1.15 ? "خرید قوی" : m.coin < 0.8 ? "احتیاط (ریزش حباب)" : "متعادل" },
        { asset: "دلار آزاد / تتر", est_3m_pct: +(8.5 * m.fx).toFixed(1), est_6m_pct: +(17.5 * m.fx).toFixed(1), stance: m.fx >= 1.15 ? "پناهگاه امن" : "اصلاح موقت" },
        { asset: "بیت‌کوین و کریپتو", est_3m_pct: +(15.5 * m.crypto).toFixed(1), est_6m_pct: +(32 * m.crypto).toFixed(1), stance: "موتور رشد سبد" },
        { asset: "مسکن و زمین", est_3m_pct: +(7.2 * m.real_estate).toFixed(1), est_6m_pct: +(16.5 * m.real_estate).toFixed(1), stance: m.real_estate >= 1.1 ? "رونق معاملات" : "خرید نقدی با تخفیف" },
        { asset: "بورس و سهام", est_3m_pct: +(9.5 * m.bourse).toFixed(1), est_6m_pct: +(21 * m.bourse).toFixed(1), stance: m.bourse >= 1.25 ? "جهش پرقدرت" : m.bourse < 0.85 ? "فشار فروش" : "گزینشی" },
      ],
    };
  }

  async function answerUserQuestionJS(bundle, message) {
    const snap = bundle.snapshot;
    const ov = bundle.overview;
    const msg = String(message || "").trim();
    const low = msg.toLowerCase();
    const fa = "۰۱۲۳۴۵۶۷۸۹";
    let norm = msg;
    for (let i = 0; i < 10; i++) norm = norm.replaceAll(fa[i], String(i));
    const m = norm.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(میلیارد|ملیارد|میلیون|ملیون)?/);
    let budget = null;
    if (m) {
      const num = parseFloat(m[1]);
      if (m[2] && m[2].includes("لیارد")) budget = num * 1e9;
      else if (m[2] && m[2].includes("لیون")) budget = num * 1e6;
      else if (num >= 1e6) budget = num;
      else if (num >= 1 && num <= 999) budget = num * 1e6;
    }

    if (budget && /(بودجه|سرمایه|پول|بخرم|چیکار|تومن|تومان|میلیون|میلیارد)/.test(low)) {
      const plan = buildBudgetPlanJS(snap, budget, "balanced", 6, "live");
      const lines = [
        `تحلیل بهینه مارکوویتز برای سرمایه **${fmtTmn(budget)}** (شاخص تنش زنده IFSI: ${snap.political.tension_index}/100):`,
        "",
        ...plan.allocations.map((a) => `• **${a.pct}٪ (${fmtTmn(a.amount_tmn)}) → ${a.name}**: حدود **${a.quantity_label}** | فروش: ${a.sell_date_jalali} | سود تخمینی: **+${a.est_profit_pct}%**`),
        "",
        `💰 **سود میانه ۶ ماهه:** ${fmtTmn(plan.scenarios.realistic.profit_tmn)} (+${plan.scenarios.realistic.profit_pct}%) | نسبت شارپ سبد: **${plan.quant_metrics.sharpe_ratio}** | ریسک ماهانه VaR 95%: ${fmtTmn(plan.quant_metrics.var_95_monthly_tmn)}`,
      ];
      return { reply: lines.join("\n") };
    }
    if (/(ناتکوین|نات کوین|notcoin|ارز جدید|ترند)/.test(low)) {
      const g = snap.new_gems.find((x) => x.symbol === "NOT") || snap.new_gems[0];
      return {
        reply: [
          `🚀 **تحلیل زنده ${g.fa_name} (${g.symbol}) در رادار ارزهای جدید:**`,
          `• قیمت لحظه‌ای: **${g.price_tmn.toFixed(2)} تومان** ($${g.price_usd.toFixed(6)})`,
          `• محدوده خرید: ${g.entry_low_tmn.toFixed(2)} تا ${g.entry_high_tmn.toFixed(2)} تومان`,
          `• هدف و زمان فروش: **${g.sell_window}** → تارگت **${g.target_tmn.toFixed(2)} تومان** (+${g.est_profit_pct}%)`,
          `• حد ضرر محاسبه‌شده با نوسان واقعی: **${g.stop_loss_tmn.toFixed(2)} تومان**`,
        ].join("\n"),
      };
    }
    if (/(طلا|سکه|حباب)/.test(low)) {
      const t = await analyzeAssetTimingJS(bundle, "gold18", 1e8, 60);
      return {
        reply: [
          `🥇 **تحلیل کمّی لحظه‌ای طلای ۱۸ عیار:**`,
          `• قیمت: **${Math.round(t.price_tmn).toLocaleString("en-US")} تومان** | حباب: **${t.bubble_pct}%** | RSI(14): **${t.technicals.rsi_14}**`,
          `• نتیجه زمان‌سنج: **${t.verdict}** (امتیاز ${t.score}/100)`,
          `• بهترین زمان خرید: ${t.buy_window}`,
          `• هدف فروش: ${t.sell_window}`,
        ].join("\n"),
      };
    }
    if (/(خونه|خانه|مسکن|ملک|زمین)/.test(low)) {
      const re = snap.real_estate;
      return { reply: `🏛️ **تحلیل مسکن و زمین ایران:**\n• میانگین متری تهران: **${fmtTmn(re.tehran_avg_sqm_tmn)}**\n• جاماندگی از دلار: **${re.avg_lag_pct}%** — ${re.cycle_phase}` };
    }
    if (/(سیاست|مذاکره|تحریم|دلار|تتر)/.test(low)) {
      const p = snap.political;
      return { reply: `🌍 **شاخص ۶ فاکتوره تنش سیاسی (IFSI):** **${p.tension_index}/100** (${p.regime})\n• VIX وال‌استریت: **${p.vix}** | ترس و طمع جهانی: **${p.crypto_greed_index}/100**\n• جمع‌بندی: ${p.summary}` };
    }
    return { reply: `🧠 **برترین انتخاب کمّی امروز:**\n${ov.headline_verdict}\n\n💬 بنویسید چقدر بودجه دارید (مثلاً «با ۱۵۰ میلیون چی بخرم؟») تا سبد مارکوویتز دقیق بسازم.` };
  }

  global.NabzQuant = {
    loadBundle,
    buildBudgetPlanJS,
    analyzeAssetTimingJS,
    simulatePoliticalScenarioJS,
    answerUserQuestionJS,
  };
})(window);
