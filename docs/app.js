/* =========================================================
   NabzBazar AI — Interactive Frontend Application
   ========================================================= */

let STATE = {
  snapshot: null,
  overview: null,
  bundle: null,
  useLocalApi: ["127.0.0.1", "localhost"].includes(window.location.hostname),
  activeTab: "overview",
  advisorRisk: "balanced",
  advisorHorizon: 6,
  timingDays: 60,
  cryptoCategory: "all",
  cryptoSearch: "",
  charts: {},
};

// ----------------- Formatting Helpers -----------------
function toFaNum(str) {
  return String(str);
}

function fmtNum(n, decimals = 0) {
  if (n === null || n === undefined || isNaN(n)) return "--";
  return Number(n).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtTmnShort(val) {
  const v = Number(val || 0);
  if (Math.abs(v) >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)} میلیارد تومان`;
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)} میلیون تومان`;
  if (Math.abs(v) >= 1000) return `${fmtNum(Math.round(v))} تومان`;
  return `${fmtNum(v, 2)} تومان`;
}

function fmtPriceTmn(val) {
  const v = Number(val || 0);
  if (v >= 1000) return `${fmtNum(Math.round(v))} تومان`;
  if (v >= 1) return `${fmtNum(v, 2)} تومان`;
  return `${fmtNum(v, 4)} تومان`;
}

function fmtUsd(val) {
  const v = Number(val || 0);
  if (v >= 100) return `$${fmtNum(v, 2)}`;
  if (v >= 1) return `$${fmtNum(v, 3)}`;
  if (v >= 0.01) return `$${fmtNum(v, 4)}`;
  return `$${fmtNum(v, 6)}`;
}

function chgBadge(pct) {
  const v = Number(pct || 0);
  const cls = v > 0.05 ? "up" : v < -0.05 ? "down" : "flat";
  const sign = v > 0 ? "+" : "";
  return `<span class="chg-pill ${cls}"><bdi dir="ltr">${sign}${v.toFixed(2)}%</bdi></span>`;
}

function signalBadge(label) {
  const s = String(label || "");
  if (s.includes("قوی") || s.includes("فرصت عالی")) return `<span class="sig-pill strong">${s}</span>`;
  if (s.includes("پله") || s.includes("خرید") || s.includes("شکار")) return `<span class="sig-pill buy">${s}</span>`;
  if (s.includes("ریسک") || s.includes("فروش") || s.includes("اشباع")) return `<span class="sig-pill risk">${s}</span>`;
  return `<span class="sig-pill wait">${s}</span>`;
}

function parseInputNumber(str) {
  const fa = "۰۱۲۳۴۵۶۷۸۹";
  let s = String(str || "");
  for (let i = 0; i < 10; i++) s = s.replaceAll(fa[i], String(i));
  const cleaned = s.replace(/[^\d.]/g, "");
  return parseFloat(cleaned) || 0;
}

function destroyChart(key) {
  if (STATE.charts[key]) {
    STATE.charts[key].destroy();
    delete STATE.charts[key];
  }
}

// ----------------- Navigation -----------------
function switchTab(tabName) {
  STATE.activeTab = tabName;
  document.querySelectorAll(".tab-panel").forEach((el) => el.classList.remove("active"));
  document.querySelectorAll(".nav-item").forEach((el) => el.classList.remove("active"));

  const panel = document.getElementById(`tab-${tabName}`);
  if (panel) panel.classList.add("active");
  const navBtn = document.querySelector(`.nav-item[data-tab="${tabName}"]`);
  if (navBtn) navBtn.classList.add("active");

  document.getElementById("sidebar").classList.remove("open");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

window.switchTab = switchTab;

function jumpToTiming(assetId) {
  switchTab("timing");
  const sel = document.getElementById("timingAssetSelect");
  if (sel) {
    // Ensure option exists (for dynamically searched coins)
    if (![...sel.options].some((o) => o.value === assetId)) {
      const opt = document.createElement("option");
      opt.value = assetId;
      opt.textContent = assetId.replace("crypto_", "").toUpperCase();
      sel.appendChild(opt);
    }
    sel.value = assetId;
  }
  document.querySelectorAll("#timingQuickAssets .chip").forEach((c) => {
    c.classList.toggle("active", c.dataset.asset === assetId);
  });
  runTimingAnalysis(assetId);
}
window.jumpToTiming = jumpToTiming;

// ----------------- Live Data Loading (Hybrid: Local Python API or GitHub Pages Quant Engine) -----------------
async function fetchSnapshot(forceRefresh = false) {
  const btn = document.getElementById("refreshBtn");
  if (btn) btn.classList.add("spinning");
  try {
    if (STATE.useLocalApi) {
      const res = await fetch(`/api/snapshot${forceRefresh ? "?refresh=1" : ""}`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok) {
          STATE.snapshot = data.snapshot;
          STATE.overview = data.overview;
          renderAll();
          return;
        }
      }
      STATE.useLocalApi = false;
    }
    const bundle = await window.NabzQuant.loadBundle(forceRefresh);
    STATE.bundle = bundle;
    STATE.snapshot = bundle.snapshot;
    STATE.overview = bundle.overview;
    renderAll();
  } catch (err) {
    console.error("Failed to fetch snapshot:", err);
  } finally {
    if (btn) btn.classList.remove("spinning");
  }
}

function renderAll() {
  if (!STATE.snapshot || !STATE.overview) return;
  renderTickerAndSidebar();
  renderOverviewTab();
  renderGoldFxTab();
  renderCryptoTab();
  renderRealEstateTab();
  renderNewsAndPolitics();
  populateTimingSelect();

  // Trigger initial advisor, timing & political sim on first load
  if (!STATE._initializedPanels) {
    STATE._initializedPanels = true;
    runAdvisor();
    runTimingAnalysis("gold18");
    runPoliticalSim("live");
  }
}

// ----------------- Ticker & Sidebar -----------------
function renderTickerAndSidebar() {
  const s = STATE.snapshot;
  const c = s.core_rates;
  const pol = s.political;

  document.getElementById("jalaliClock").textContent = s.jalali_time;
  document.getElementById("navGemCount").textContent = String(s.new_gems.length);

  // Build scrolling live ticker (clean institutional typography, zero emojis)
  const btc = s.cryptos.find((x) => x.symbol === "BTC");
  const eth = s.cryptos.find((x) => x.symbol === "ETH");
  const not = s.cryptos.find((x) => x.symbol === "NOT");
  const sol = s.cryptos.find((x) => x.symbol === "SOL");

  const items = [
    { label: "دلار آزاد", val: `${fmtNum(c.dollar_tmn)} ت`, chg: s.gold_fx.fx[0].change_24h },
    { label: "تتر USDT", val: `${fmtNum(c.usdt_tmn)} ت`, chg: s.gold_fx.fx[1].change_24h },
    { label: "طلای 18 عیار", val: `${fmtNum(c.gold18_tmn)} ت`, chg: s.gold_fx.gold[0].change_24h },
    { label: "سکه امامی", val: fmtTmnShort(c.sekee_tmn), chg: s.gold_fx.coins[0].change_24h },
    { label: "انس جهانی", val: `$${fmtNum(c.ons_usd, 2)}`, chg: 0.45 },
    { label: "BTC", val: btc ? fmtUsd(btc.price_usd) : "--", chg: btc ? btc.change_24h : 0 },
    { label: "NOT", val: not ? fmtPriceTmn(not.price_tmn) : "--", chg: not ? not.change_24h : 0 },
    { label: "SOL", val: sol ? fmtUsd(sol.price_usd) : "--", chg: sol ? sol.change_24h : 0 },
    { label: "ETH", val: eth ? fmtUsd(eth.price_usd) : "--", chg: eth ? eth.change_24h : 0 },
    { label: "مسکن تهران", val: fmtTmnShort(s.real_estate.tehran_avg_sqm_tmn), chg: 0.15 },
    { label: "بورس", val: fmtNum(c.bourse_index, 0), chg: c.bourse_chg },
  ];

  const html = items
    .map((it) => `<span class="ticker-item"><span>${it.label}</span><strong>${it.val}</strong>${chgBadge(it.chg)}</span>`)
    .join("");
  document.getElementById("liveTicker").innerHTML = html + html;

  // Sidebar political pulse
  document.getElementById("sideTensionNum").textContent = `${pol.tension_index}/100`;
  document.getElementById("sideTensionBar").style.width = `${pol.tension_index}%`;
  document.getElementById("sideTensionRegime").textContent = pol.regime;

  const srcNames = { tgju: "TGJU", wallex: "والکس", coingecko: "کوین‌گکو", vix: "VIX", fng: "ترس/طمع", news: "8 خبرگزاری" };
  document.getElementById("sourcesBadges").innerHTML = Object.entries(srcNames)
    .map(([k, label]) => {
      const live = s.sources[k] === "live";
      return `<span class="src-dot ${live ? "" : "cached"}">${label}</span>`;
    })
    .join("");
}

// ----------------- TAB 1: OVERVIEW -----------------
function renderOverviewTab() {
  const s = STATE.snapshot;
  const ov = STATE.overview;
  const c = s.core_rates;
  const top = ov.top_pick;

  document.getElementById("heroHeadline").textContent = ov.headline_verdict;
  document.getElementById("heroSubtext").textContent = s.political.summary;
  document.getElementById("topPickScore").textContent = top.score;
  document.getElementById("topPickTitle").textContent = top.title;
  document.getElementById("topPickProfit").textContent = `سود ۳ ماهه تخمینی: +${top.est_3m_pct}%`;

  const btc = s.cryptos.find((x) => x.symbol === "BTC");
  const not = s.cryptos.find((x) => x.symbol === "NOT");
  const gold18 = s.gold_fx.gold[0];
  const sekee = s.gold_fx.coins[0];

  const kpis = [
    {
      id: "gold18",
      title: "طلای 18 عیار (هر گرم)",
      val: `${fmtNum(c.gold18_tmn)} تومان`,
      chg: gold18.change_24h,
      sub: `حباب ذاتی: ${gold18.bubble_pct > 0 ? "+" : ""}${gold18.bubble_pct}%`,
    },
    {
      id: "sekee",
      title: "سکه امامی",
      val: fmtTmnShort(c.sekee_tmn),
      chg: sekee.change_24h,
      sub: `حباب واقعی: ${sekee.bubble_pct > 0 ? "+" : ""}${sekee.bubble_pct}%`,
    },
    {
      id: "dollar",
      title: "دلار آزاد تهران",
      val: `${fmtNum(c.dollar_tmn)} تومان`,
      chg: s.gold_fx.fx[0].change_24h,
      sub: `تتر: ${fmtNum(c.usdt_tmn)} تومان`,
    },
    {
      id: "crypto_btc",
      title: "بیت‌کوین (BTC)",
      val: btc ? fmtUsd(btc.price_usd) : "--",
      chg: btc ? btc.change_24h : 0,
      sub: btc ? fmtTmnShort(btc.price_tmn) : "--",
    },
    {
      id: "crypto_not",
      title: "نات‌کوین (NOT)",
      val: not ? fmtPriceTmn(not.price_tmn) : "--",
      chg: not ? not.change_24h : 0,
      sub: not ? `وضعیت: ${not.ai_signal}` : "--",
    },
    {
      id: "re_tehran_west",
      title: "میانگین مسکن تهران",
      val: `متری ${fmtTmnShort(s.real_estate.tehran_avg_sqm_tmn)}`,
      chg: 0.15,
      sub: `جاماندگی از دلار: ${s.real_estate.avg_lag_pct}%`,
    },
  ];

  document.getElementById("overviewKpis").innerHTML = kpis
    .map(
      (k) => `
    <div class="kpi-card" onclick="jumpToTiming('${k.id}')">
      <div class="kpi-top"><span>${k.title}</span>${chgBadge(k.chg)}</div>
      <div class="kpi-val">${k.val}</div>
      <div class="kpi-sub"><span>${k.sub}</span><span class="text-gold">زمان‌سنج</span></div>
    </div>`
    )
    .join("");

  // Rankings Table
  document.getElementById("overviewRankingsBody").innerHTML = ov.rankings
    .map(
      (r, i) => `
    <tr>
      <td>
        <strong><span class="muted-xs num" style="margin-inline-end:6px;">${i + 1}.</span>${r.title}</strong>
        <div class="muted-xs">${r.why}</div>
      </td>
      <td class="num"><strong>${r.price_label}</strong></td>
      <td>
        <div class="score-bar-inline">
          <strong class="text-gold num">${r.score}</strong>
          <div class="score-bar-mini"><div style="width:${r.score}%"></div></div>
        </div>
      </td>
      <td class="text-green num"><strong><bdi dir="ltr">+${r.est_3m_pct}%</bdi></strong></td>
      <td class="text-gold num"><strong><bdi dir="ltr">+${r.est_12m_pct}%</bdi></strong></td>
      <td>${signalBadge(r.best_action)}</td>
      <td><button class="btn-xs" onclick="jumpToTiming('${r.id}')">تحلیل</button></td>
    </tr>`
    )
    .join("");

  // Political Quick Callout
  document.getElementById("politicalQuickBox").innerHTML = `
    <strong>رژیم سیاسی و کلان فعلی:</strong> ${s.political.regime} (IFSI: <bdi dir="ltr">${s.political.tension_index}/100</bdi>)
    <br/>دارایی‌های برتر این فاز: <strong class="text-gold">${s.political.favored_assets.join(" ، ")}</strong>
  `;

  // Comparison Bar Chart: REAL 30-Day Historical Return vs Calculated 3-Month Forecast
  destroyChart("overviewCompare");
  const ctx = document.getElementById("overviewCompareChart").getContext("2d");
  STATE.charts.overviewCompare = new Chart(ctx, {
    type: "bar",
    data: {
      labels: ov.rankings.map((r) => r.category),
      datasets: [
        {
          label: "بازده واقعی 30 روزه (%)",
          data: ov.rankings.map((r) => r.ret_30d_pct ?? 0),
          backgroundColor: "rgba(163, 169, 184, 0.45)",
          borderRadius: 4,
        },
        {
          label: "پیش‌بینی کمّی 3 ماهه (%)",
          data: ov.rankings.map((r) => r.est_3m_pct),
          backgroundColor: "#d4af37",
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: "#a3a9b8", font: { family: "Vazirmatn", size: 11 } } },
      },
      scales: {
        x: { ticks: { color: "#767e91", font: { family: "Vazirmatn", size: 11 } }, grid: { display: false } },
        y: { ticks: { color: "#767e91", font: { family: "IBM Plex Mono", size: 11 } }, grid: { color: "rgba(238,240,245,0.06)" } },
      },
    },
  });

  // Hot Gems preview (top 4)
  document.getElementById("overviewHotGems").innerHTML = s.new_gems
    .slice(0, 4)
    .map(
      (g) => `
    <div class="mini-gem-row">
      <div>
        <strong>${g.fa_name} (${g.symbol})</strong> ${g.is_new_listing ? '<span class="gem-tag new">جدید</span>' : ""}
        <div class="muted-xs num">قیمت: ${fmtPriceTmn(g.price_tmn)} | هدف فروش: ${g.sell_date_jalali}</div>
      </div>
      <div style="text-align:end;">
        <div class="text-green num" style="font-weight:600;"><bdi dir="ltr">+${g.est_profit_pct}%</bdi></div>
        <button class="btn-xs" style="margin-top:4px;" onclick="jumpToTiming('crypto_${g.symbol.toLowerCase()}')">جزئیات</button>
      </div>
    </div>`
    )
    .join("");

  // Overview News Preview (top 5)
  document.getElementById("overviewNewsList").innerHTML = s.news
    .slice(0, 5)
    .map(renderNewsItemHtml)
    .join("");

  // Mount interactive 60-day ActivityRibbon charts on Overview
  renderOverviewRibbons();
}

async function renderOverviewRibbons() {
  const host = document.getElementById("overviewRibbonsGrid");
  if (!host || !window.ActivityRibbon) return;
  if (STATE._ribbonsMounted) return;
  STATE._ribbonsMounted = true;

  const specs = [
    { id: "gold18", label: "روند 60 روزه طلای 18 عیار", unit: "تومان", color: "#d4af37", dec: 0 },
    { id: "dollar", label: "روند 60 روزه دلار آزاد", unit: "تومان", color: "#34c77b", dec: 0 },
    { id: "crypto_not", label: "روند 60 روزه نات‌کوین (NOT)", unit: "تومان", color: "#9280ff", dec: 2 },
  ];

  host.innerHTML = specs.map((sp) => `<div id="ribbon-ov-${sp.id}"></div>`).join("");

  for (const sp of specs) {
    let points = [];
    const histObj = STATE.bundle && STATE.bundle.histories && STATE.bundle.histories[sp.id];
    if (histObj && Array.isArray(histObj.candles) && histObj.candles.length >= 5) {
      points = histObj.candles.slice(-45).map((c) => ({ label: c.date, value: Number(c.close) }));
    } else if (STATE.useLocalApi) {
      try {
        const res = await fetch(`/api/timing?asset=${encodeURIComponent(sp.id)}&days=45`);
        if (res.ok) {
          const d = await res.json();
          const ch = d.analysis && d.analysis.chart;
          if (ch) {
            points = ch.history
              .map((v, idx) => (v !== null && v !== undefined ? { label: ch.labels[idx], value: Number(v) } : null))
              .filter(Boolean);
          }
        }
      } catch (_) {}
    }

    const slot = document.getElementById(`ribbon-ov-${sp.id}`);
    if (slot && points.length >= 3) {
      window.ActivityRibbon.mount(slot, {
        data: points,
        label: sp.label,
        unit: sp.unit,
        color: sp.color,
        height: 108,
        strokeWidth: 2.1,
        rounded: true,
        autoBaseline: true,
        formatValue: (v) => fmtNum(v, sp.dec),
      });
    }
  }
}

// ----------------- TAB 2: SMART BUDGET ADVISOR -----------------
async function runAdvisor() {
  const budget = Math.max(1_000_000, parseInputNumber(document.getElementById("budgetInput").value));
  const political = document.getElementById("advisorPolitical").value;

  document.getElementById("budgetReadable").textContent = fmtTmnShort(budget);

  try {
    if (STATE.useLocalApi) {
      const res = await fetch("/api/advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          budget_tmn: budget,
          risk_level: STATE.advisorRisk,
          horizon_months: STATE.advisorHorizon,
          political_scenario: political,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.ok) return renderAdvisorPlan(data.plan);
      }
    }
    if (STATE.snapshot) {
      const plan = window.NabzQuant.buildBudgetPlanJS(
        STATE.snapshot,
        budget,
        STATE.advisorRisk,
        STATE.advisorHorizon,
        political
      );
      renderAdvisorPlan(plan);
    }
  } catch (err) {
    console.error("Advisor error:", err);
  }
}

function renderAdvisorPlan(plan) {
  document.getElementById("advisorSummaryBanner").innerHTML = `
    ${plan.summary_text} <span class="muted-xs" style="margin-inline-start:8px;">(سناریو سیاسی: ${plan.scenario_label})</span>
  `;

  // Quant Scorecard (Markowitz, Sharpe, Real Vol, Monthly 95% VaR)
  const qm = plan.quant_metrics || {};
  const qStrip = document.getElementById("advisorQuantStrip");
  if (qStrip && qm.sharpe_ratio !== undefined) {
    qStrip.innerHTML = `
      <div class="quant-box">
        <span>نسبت شارپ سبد (Sharpe Ratio)</span>
        <strong class="${qm.sharpe_ratio >= 0.4 ? "text-green" : "text-gold"} num">${qm.sharpe_ratio}</strong>
        <span class="muted-xs">نرخ بدون ریسک ایران: ${qm.risk_free_pct}%</span>
      </div>
      <div class="quant-box">
        <span>نوسان واقعی سالانه سبد (σ)</span>
        <strong class="text-gold num">${qm.portfolio_vol_pct}%</strong>
        <span class="muted-xs">با ماتریس همبستگی دارایی‌ها</span>
      </div>
      <div class="quant-box">
        <span>حداکثر ریسک ماهانه (VaR 95%)</span>
        <strong class="text-red num">${fmtTmnShort(qm.var_95_monthly_tmn)}</strong>
        <span class="muted-xs">معادل ${qm.var_95_monthly_pct}% بودجه در بدترین ماه</span>
      </div>
      <div class="quant-box">
        <span>روش بهینه‌سازی</span>
        <strong style="font-size:13px;color:var(--text-primary);">Markowitz + Black-Litterman</strong>
        <span class="muted-xs">بر مبنای کندل‌های 60 روزه زنده</span>
      </div>
    `;
  }

  // 3 Scenario Cards (honest signed display)
  const scOrder = ["conservative", "realistic", "optimistic"];
  document.getElementById("advisorScenarios").innerHTML = scOrder
    .map((key) => {
      const sc = plan.scenarios[key];
      const hl = key === "realistic" ? "highlight" : "";
      const sign = sc.profit_tmn >= 0 ? "+" : "-";
      const pSign = sc.profit_pct >= 0 ? "+" : "";
      const pCls = sc.profit_tmn >= 0 ? "text-green" : "text-red";
      return `
      <div class="scenario-card ${hl}">
        <div class="muted-xs">${sc.label}</div>
        <div class="scenario-profit ${pCls}"><bdi dir="ltr">${sign}${fmtTmnShort(Math.abs(sc.profit_tmn))}</bdi> <small>(<bdi dir="ltr">${pSign}${sc.profit_pct}%</bdi>)</small></div>
        <div>ارزش نهایی سرمایه: <strong class="text-gold num">${fmtTmnShort(sc.final_value_tmn)}</strong></div>
        <div class="muted-xs">${sc.note}</div>
      </div>`;
    })
    .join("");

  // Donut Allocation Chart
  destroyChart("advisorDonut");
  const dCtx = document.getElementById("advisorDonutChart").getContext("2d");
  STATE.charts.advisorDonut = new Chart(dCtx, {
    type: "doughnut",
    data: {
      labels: plan.allocations.map((a) => `${a.name} (${a.pct}%)`),
      datasets: [
        {
          data: plan.allocations.map((a) => a.pct),
          backgroundColor: ["#d4af37", "#6ea8fe", "#34c77b", "#9b87f5", "#e08e5a", "#5ec4c7", "#8a93a6"],
          borderWidth: 2,
          borderColor: "#15181e",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "64%",
      plugins: {
        legend: {
          position: "bottom",
          labels: { color: "#a3a9b8", font: { family: "Vazirmatn", size: 11.5 }, padding: 12 },
        },
      },
    },
  });

  // Scenario Profit Bar Chart
  destroyChart("advisorScenario");
  const sCtx = document.getElementById("advisorScenarioChart").getContext("2d");
  STATE.charts.advisorScenario = new Chart(sCtx, {
    type: "bar",
    data: {
      labels: ["صدک 20 (محافظه‌کارانه)", "میانه (واقع‌بینانه)", "صدک 80 (خوش‌بینانه)"],
      datasets: [
        {
          label: "سود خالص تخمینی (میلیون تومان)",
          data: scOrder.map((k) => +(plan.scenarios[k].profit_tmn / 1_000_000).toFixed(1)),
          backgroundColor: ["rgba(163, 169, 184, 0.5)", "#34c77b", "#d4af37"],
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: "#a3a9b8", font: { family: "Vazirmatn", size: 11 } } } },
      scales: {
        x: { ticks: { color: "#a3a9b8", font: { family: "Vazirmatn", size: 11 } }, grid: { display: false } },
        y: { ticks: { color: "#767e91", font: { family: "IBM Plex Mono", size: 11 } }, grid: { color: "rgba(238,240,245,0.06)" } },
      },
    },
  });

  // Exact Allocation Cards
  document.getElementById("advisorAllocCards").innerHTML = plan.allocations
    .map(
      (a) => `
    <div class="alloc-card">
      <div class="alloc-head">
        <div>
          <strong>${a.name}</strong>
          <div class="muted-xs">${a.category} | ${a.risk_tag}</div>
        </div>
        <span class="alloc-pct">${a.pct}%</span>
      </div>
      <div class="alloc-meta-grid">
        <div><span class="muted-xs">مبلغ تخصیصی</span><br/><strong class="num">${fmtTmnShort(a.amount_tmn)}</strong></div>
        <div><span class="muted-xs">مقدار خرید</span><br/><strong class="text-gold num">${a.quantity_label}</strong></div>
        <div><span class="muted-xs">سود تخمینی</span><br/><strong class="text-green num">+${fmtTmnShort(a.est_profit_tmn)} (<bdi dir="ltr">+${a.est_profit_pct}%</bdi>)</strong></div>
        <div><span class="muted-xs">قیمت هدف فروش</span><br/><strong class="num">${fmtPriceTmn(a.sell_target_tmn)}</strong></div>
      </div>
      <div class="alloc-detail">
        <div><strong>زمان خرید:</strong> ${a.buy_timing}</div>
        <div><strong>زمان فروش:</strong> ${a.sell_timing}</div>
        <div class="muted-xs" style="margin-top:4px;">${a.reason}</div>
      </div>
      <div style="margin-top:auto;padding-top:6px;">
        <button class="btn-xs" onclick="jumpToTiming('${a.asset_id}')">نمودار زمان‌بندی دقیق</button>
      </div>
    </div>`
    )
    .join("");

  // Action Steps
  document.getElementById("advisorSteps").innerHTML = plan.action_steps
    .map((st) => `<div class="step-row">${st}</div>`)
    .join("");
}

// ----------------- TAB 3: TIMING ANALYZER -----------------
function populateTimingSelect() {
  const sel = document.getElementById("timingAssetSelect");
  if (!sel || sel.options.length > 0) return;
  const s = STATE.snapshot;

  const groups = [
    { label: "طلا و سکه", items: [...s.gold_fx.gold, ...s.gold_fx.coins].map((x) => ({ id: x.id, name: x.name })) },
    { label: "ارزها و دلار", items: s.gold_fx.fx.map((x) => ({ id: x.id, name: x.name })) },
    {
      label: "ارزهای دیجیتال برتر و جدید",
      items: s.cryptos.slice(0, 40).map((x) => ({ id: x.id, name: `${x.fa_name} (${x.symbol})` })),
    },
    { label: "مسکن و زمین", items: s.real_estate.regions.map((x) => ({ id: x.id, name: x.name })) },
    { label: "بورس", items: [{ id: "bourse", name: "شاخص کل بورس تهران" }] },
  ];

  // Make sure NOT is included in dropdown
  const notCoin = s.cryptos.find((x) => x.symbol === "NOT");
  if (notCoin && !groups[2].items.some((x) => x.id === notCoin.id)) {
    groups[2].items.unshift({ id: notCoin.id, name: `${notCoin.fa_name} (${notCoin.symbol})` });
  }

  sel.innerHTML = groups
    .map(
      (g) =>
        `<optgroup label="${g.label}">${g.items
          .map((it) => `<option value="${it.id}">${it.name}</option>`)
          .join("")}</optgroup>`
    )
    .join("");
}

async function runTimingAnalysis(assetIdOverride) {
  const sel = document.getElementById("timingAssetSelect");
  const assetId = assetIdOverride || (sel && sel.value) || "gold18";
  const inv = Math.max(1_000_000, parseInputNumber(document.getElementById("timingInvestInput").value));
  const srcEl = document.getElementById("timingChartSource");
  if (srcEl) srcEl.textContent = "در حال دریافت کندل‌های واقعی و محاسبه RSI، EMA و باند نوسان...";

  try {
    if (STATE.useLocalApi) {
      const res = await fetch(`/api/timing?asset=${encodeURIComponent(assetId)}&investment=${inv}&days=${STATE.timingDays}`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok) return renderTimingOutput(data.analysis);
      }
    }
    if (STATE.bundle) {
      const analysis = await window.NabzQuant.analyzeAssetTimingJS(STATE.bundle, assetId, inv, STATE.timingDays);
      renderTimingOutput(analysis);
    }
  } catch (err) {
    console.error("Timing error:", err);
  }
}

function renderTimingOutput(a) {
  document.getElementById("timingAssetCat").textContent = a.category;
  document.getElementById("timingAssetTitle").textContent = a.name;
  document.getElementById("timingScoreNum").textContent = a.score;

  const dial = document.getElementById("timingScoreDial");
  const badge = document.getElementById("timingVerdictBadge");
  if (a.verdict_code === "strong_buy") {
    dial.style.borderColor = "#34c77b";
    badge.style.background = "rgba(52,199,123,0.12)";
    badge.style.color = "#34c77b";
  } else if (a.verdict_code === "buy") {
    dial.style.borderColor = "#d4af37";
    badge.style.background = "rgba(212,175,55,0.12)";
    badge.style.color = "#d4af37";
  } else if (a.verdict_code === "wait") {
    dial.style.borderColor = "#6ea8fe";
    badge.style.background = "rgba(110,168,254,0.12)";
    badge.style.color = "#6ea8fe";
  } else {
    dial.style.borderColor = "#e5484d";
    badge.style.background = "rgba(229,72,77,0.12)";
    badge.style.color = "#e5484d";
  }
  badge.textContent = a.verdict;

  document.getElementById("timingLivePrice").textContent =
    a.asset_id === "bourse" ? `${fmtNum(a.price_tmn, 0)} واحد` : fmtPriceTmn(a.price_tmn);
  document.getElementById("timingLiveChg").innerHTML = chgBadge(a.change_24h);
  document.getElementById("timingBuyWindow").textContent = a.buy_window;
  document.getElementById("timingSellWindow").textContent = a.sell_window;

  // Real Technical Indicators Strip
  const t = a.technicals || {};
  const srcEl = document.getElementById("timingChartSource");
  if (srcEl) {
    srcEl.innerHTML = `<span class="text-green">${t.source_label || "داده واقعی بازار"}</span> | خط ممتد: تاریخچه واقعی | خط طوسی: EMA-20 | خط‌چین طلایی و سایه: پیش‌بینی و باند نوسان`;
  }

  const rsiCls = t.rsi_14 <= 38 ? "text-green" : t.rsi_14 >= 68 ? "text-red" : "text-gold";
  const ret30Cls = (t.actual_30d_return_pct || 0) >= 0 ? "text-green" : "text-red";
  const ret30Sign = (t.actual_30d_return_pct || 0) > 0 ? "+" : "";
  const techStrip = document.getElementById("timingTechStrip");
  if (techStrip) {
    techStrip.innerHTML = `
      <div class="tech-pill-box">
        <span>شاخص RSI (14)</span>
        <strong class="${rsiCls} num">${t.rsi_14 ?? "--"}</strong>
        <span class="muted-xs">${t.rsi_status || ""}</span>
      </div>
      <div class="tech-pill-box">
        <span>روند EMA (9/20)</span>
        <strong>${t.trend_label || "--"}</strong>
      </div>
      <div class="tech-pill-box">
        <span>بازده واقعی 30 روزه</span>
        <strong class="${ret30Cls} num"><bdi dir="ltr">${ret30Sign}${t.actual_30d_return_pct ?? 0}%</bdi></strong>
      </div>
      <div class="tech-pill-box">
        <span>نوسان واقعی روزانه</span>
        <strong class="text-gold num">${t.daily_vol_pct ?? 0}%</strong>
        <span class="muted-xs num">سالانه: ${t.ann_vol_pct ?? 0}%</span>
      </div>
      <div class="tech-pill-box">
        <span>نسبت ریسک به ریوارد</span>
        <strong class="${(t.risk_reward_ratio || 0) >= 1.5 ? "text-green" : "text-gold"} num"><bdi dir="ltr">1 : ${t.risk_reward_ratio ?? "--"}</bdi></strong>
      </div>
    `;
  }

  // Support & Resistance Levels
  const lv = a.levels;
  document.getElementById("timingLevelsGrid").innerHTML = `
    <div class="level-box"><span>حمایت 1 واقعی (ورود)</span><strong class="text-green num">${fmtPriceTmn(lv.support_1)}</strong></div>
    <div class="level-box"><span>حمایت 2 / کف ساختاری</span><strong class="num">${fmtPriceTmn(lv.support_2)}</strong></div>
    <div class="level-box"><span>مقاومت / هدف فروش 1</span><strong class="text-gold num">${fmtPriceTmn(lv.target_1)}</strong></div>
    <div class="level-box"><span>هدف فروش 2 (فیبوناچی)</span><strong class="text-gold num">${fmtPriceTmn(lv.target_2)}</strong></div>
  `;

  // Profits Grid
  const p = a.profits;
  const fmtSignedTmn = (v) => `${v >= 0 ? "+" : "-"}${fmtTmnShort(Math.abs(v))}`;
  const fmtSignedPct = (v) => `${v >= 0 ? "+" : ""}${v}%`;
  const pCls = (v) => (v >= 0 ? "text-green" : "text-red");

  document.getElementById("timingQtyBuyable").textContent = `مقدار قابل خرید: ${fmtNum(p.qty_buyable, 3)} ${a.unit}`;
  document.getElementById("timingProfitsGrid").innerHTML = `
    <div class="profit-h-card">
      <span class="muted-xs">برآورد 1 ماهه</span>
      <strong class="${pCls(p.est_30d_pct)} num"><bdi dir="ltr">${fmtSignedTmn(p.profit_30d_tmn)}</bdi></strong>
      <small class="${pCls(p.est_30d_pct)} num"><bdi dir="ltr">${fmtSignedPct(p.est_30d_pct)}</bdi></small>
    </div>
    <div class="profit-h-card">
      <span class="muted-xs">برآورد 3 ماهه</span>
      <strong class="${pCls(p.est_90d_pct)} num"><bdi dir="ltr">${fmtSignedTmn(p.profit_90d_tmn)}</bdi></strong>
      <small class="${pCls(p.est_90d_pct)} num"><bdi dir="ltr">${fmtSignedPct(p.est_90d_pct)}</bdi></small>
    </div>
    <div class="profit-h-card">
      <span class="muted-xs">برآورد 6 ماهه</span>
      <strong class="${pCls(p.est_180d_pct)} num"><bdi dir="ltr">${fmtSignedTmn(p.profit_180d_tmn)}</bdi></strong>
      <small class="${pCls(p.est_180d_pct)} num"><bdi dir="ltr">${fmtSignedPct(p.est_180d_pct)}</bdi></small>
    </div>
  `;

  document.getElementById("timingSeasonalTip").textContent = a.seasonal_tip;
  document.getElementById("timingPoliticalNote").textContent = a.political_note;

  // Mount interactive React Bits ActivityRibbon scrubber for the selected asset's real history
  const ribbonHost = document.getElementById("timingRibbonHost");
  const ch = a.chart;
  if (ribbonHost && window.ActivityRibbon && ch && Array.isArray(ch.history)) {
    const ribbonPoints = ch.history
      .map((val, idx) => (val !== null && val !== undefined ? { label: ch.labels[idx], value: Number(val) } : null))
      .filter(Boolean);
    const ribbonDec = a.price_tmn < 100 ? 2 : 0;
    const ribbonColor = a.asset_id.startsWith("crypto_") ? "#9280ff" : a.asset_id === "dollar" || a.asset_id === "usdt" ? "#34c77b" : "#d4af37";
    window.ActivityRibbon.mount(ribbonHost, {
      data: ribbonPoints,
      label: `اسکرابر تعاملی تاریخچه ${a.name}`,
      unit: a.asset_id === "bourse" ? "واحد" : "تومان",
      color: ribbonColor,
      height: 118,
      strokeWidth: 2.25,
      rounded: true,
      autoBaseline: true,
      className: "activity-ribbon--embedded",
      formatValue: (v) => fmtNum(v, ribbonDec),
    });
  }

  // Institutional Multi-Layer Historical + EMA-20 + Forecast Confidence Cone Chart
  destroyChart("timingChart");
  const ctx = document.getElementById("timingChart").getContext("2d");
  const supportLine = ch.labels.map(() => ch.support_1);

  STATE.charts.timingChart = new Chart(ctx, {
    type: "line",
    data: {
      labels: ch.labels,
      datasets: [
        {
          label: "باند بالای پیش‌بینی (+1σ)",
          data: ch.forecast_upper,
          borderColor: "rgba(52, 199, 123, 0.32)",
          backgroundColor: "rgba(212, 175, 55, 0.11)",
          borderWidth: 1,
          borderDash: [3, 3],
          pointRadius: 0,
          fill: "+1",
          tension: 0.22,
          spanGaps: false,
        },
        {
          label: "باند پایین پیش‌بینی (-1σ)",
          data: ch.forecast_lower,
          borderColor: "rgba(229, 72, 77, 0.30)",
          borderWidth: 1,
          borderDash: [3, 3],
          pointRadius: 0,
          fill: false,
          tension: 0.22,
          spanGaps: false,
        },
        {
          label: "قیمت واقعی تاریخچه",
          data: ch.history,
          borderColor: "#eef0f5",
          backgroundColor: "rgba(238, 240, 245, 0.06)",
          borderWidth: 2,
          fill: true,
          tension: 0.1,
          pointRadius: (ctx2) => (ctx2.dataIndex === ch.today_idx ? 5 : 0),
          pointBackgroundColor: "#34c77b",
          pointBorderColor: "#0f1115",
          pointBorderWidth: 2,
          pointHoverRadius: 5,
        },
        {
          label: "میانگین متحرک EMA-20",
          data: ch.ema20,
          borderColor: "#8b93a7",
          borderWidth: 1.4,
          pointRadius: 0,
          fill: false,
          tension: 0.22,
        },
        {
          label: "مسیر پیش‌بینی کمّی",
          data: ch.forecast_mid,
          borderColor: "#d4af37",
          borderWidth: 2.2,
          borderDash: [5, 4],
          fill: false,
          tension: 0.25,
          pointRadius: (ctx2) => (ctx2.dataIndex === ch.sell_idx ? 5 : 0),
          pointBackgroundColor: "#d4af37",
          pointBorderColor: "#0f1115",
          pointBorderWidth: 2,
        },
        {
          label: "سطح حمایت واقعی 1",
          data: supportLine,
          borderColor: "rgba(52, 199, 123, 0.42)",
          borderWidth: 1.1,
          borderDash: [2, 5],
          pointRadius: 0,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: {
            color: "#a3a9b8",
            font: { family: "Vazirmatn", size: 11 },
            filter: (item) => !item.text.includes("باند پایین"),
          },
        },
        tooltip: {
          rtl: true,
          backgroundColor: "#0b0c0f",
          borderColor: "rgba(238, 240, 245, 0.14)",
          borderWidth: 1,
          titleFont: { family: "Vazirmatn" },
          bodyFont: { family: "Vazirmatn" },
        },
      },
      scales: {
        x: {
          ticks: {
            color: "#767e91",
            font: { family: "IBM Plex Mono", size: 10 },
            maxTicksLimit: 10,
          },
          grid: { display: false },
        },
        y: {
          ticks: { color: "#767e91", font: { family: "IBM Plex Mono", size: 11 } },
          grid: { color: "rgba(238,240,245,0.06)" },
        },
      },
    },
  });
}

// ----------------- TAB 4: GOLD, COINS & FX -----------------
function renderGoldFxTab() {
  const s = STATE.snapshot;
  const best = STATE.overview.best_bubble_pick;
  document.getElementById("onsLiveTag").textContent = `انس جهانی: $${fmtNum(s.core_rates.ons_usd, 2)}`;

  document.getElementById("bubbleWinnerBanner").innerHTML = `
    <div>
      <strong>کم‌حباب‌ترین گزینه فعلی بازار طلا و سکه:</strong>
      <strong class="text-gold" style="margin-inline-start:6px;">${best.name}</strong>
      (حباب ریاضی: <strong class="${best.bubble_pct <= 2 ? "text-green" : "text-gold"} num"><bdi dir="ltr">${best.bubble_pct > 0 ? "+" : ""}${best.bubble_pct}%</bdi></strong>)
    </div>
    <button class="btn-gold-sm" onclick="jumpToTiming('${best.id}')">بررسی زمان خرید</button>
  `;

  const rowHtml = (item) => {
    const bCls = item.bubble_pct <= 1.5 ? "text-green" : item.bubble_pct >= 9 ? "text-red" : "text-gold";
    return `
      <tr>
        <td><strong>${item.name}</strong><div class="muted-xs">${item.note}</div></td>
        <td><strong>${fmtNum(item.price_tmn)} ت</strong></td>
        <td class="muted-xs">${fmtNum(item.intrinsic_tmn)} ت</td>
        <td class="${bCls}">
          <strong>${item.bubble_pct > 0 ? "+" : ""}${item.bubble_pct}%</strong>
          <div class="muted-xs">${fmtTmnShort(item.bubble_tmn)}</div>
        </td>
        <td>${chgBadge(item.change_24h)}</td>
        <td><button class="btn-xs" onclick="jumpToTiming('${item.id}')">تحلیل</button></td>
      </tr>`;
  };

  document.getElementById("goldTableBody").innerHTML = s.gold_fx.gold.map(rowHtml).join("");
  document.getElementById("coinsTableBody").innerHTML = s.gold_fx.coins.map(rowHtml).join("");

  document.getElementById("fxCardsGrid").innerHTML = s.gold_fx.fx
    .map(
      (f) => `
    <div class="fx-card">
      <div class="kpi-top"><strong>${f.name} (${f.symbol})</strong>${chgBadge(f.change_24h)}</div>
      <div class="kpi-val text-gold">${fmtNum(f.price_tmn)} <small style="font-size:12px;">تومان</small></div>
      <div class="muted-xs">${f.note}</div>
      ${f.symbol === "USDT" ? `<div class="muted-xs">اختلاف با دلار آزاد: <strong class="text-gold">${f.spread_pct > 0 ? "+" : ""}${f.spread_pct}%</strong></div>` : ""}
      <button class="btn-xs" style="margin-top:6px;align-self:flex-start;" onclick="jumpToTiming('${f.id}')">زمان خرید و فروش</button>
    </div>`
    )
    .join("");
}

// ----------------- TAB 5: CRYPTO RADAR & NEW GEMS -----------------
function renderCryptoTab() {
  const s = STATE.snapshot;

  // 1. Render New & Trending Gems Sniper Cards
  document.getElementById("newGemsGrid").innerHTML = s.new_gems
    .map((g, idx) => {
      const feat = idx < 2 || g.symbol === "NOT" ? "featured" : "";
      return `
      <div class="gem-card ${feat}">
        <div class="gem-top">
          <div>
            <strong style="font-size:15px;">${g.fa_name} (${g.symbol})</strong>
            <div class="gem-badges" style="margin-top:4px;">
              ${g.is_new_listing ? '<span class="gem-tag new">ارز جدید</span>' : ""}
              ${g.is_trending ? '<span class="gem-tag">ترند جهانی</span>' : ""}
              ${g.on_iran_exchange ? '<span class="gem-tag iran">خرید با تومان</span>' : ""}
            </div>
          </div>
          <div style="text-align:end;">
            <strong class="num">${fmtPriceTmn(g.price_tmn)}</strong>
            <div class="muted-xs num">${fmtUsd(g.price_usd)} ${chgBadge(g.change_24h)}</div>
          </div>
        </div>

        <div class="gem-profit-strip">
          <div>
            <div class="muted-xs">بازده تخمینی سیگنال</div>
            <strong class="text-green num" style="font-size:17px;"><bdi dir="ltr">+${g.est_profit_pct}%</bdi></strong>
          </div>
          <div style="text-align:end;">
            <div class="muted-xs">روی 10 میلیون تومان</div>
            <strong class="text-gold num">+${fmtTmnShort(g.sample_profit_tmn)}</strong>
          </div>
        </div>

        <div class="gem-levels">
          <div><span class="muted-xs">محدوده خرید</span><br/><strong class="num">${fmtPriceTmn(g.entry_low_tmn)} تا ${fmtPriceTmn(g.entry_high_tmn)}</strong></div>
          <div><span class="muted-xs">هدف فروش</span><br/><strong class="text-gold num">${fmtPriceTmn(g.target_tmn)}</strong></div>
          <div><span class="muted-xs">زمان هدف</span><br/><strong>${g.sell_date_jalali} (~${g.hold_days} روز)</strong></div>
          <div><span class="muted-xs">حد ضرر (Stop-Loss)</span><br/><strong class="text-red num">${fmtPriceTmn(g.stop_loss_tmn)}</strong></div>
        </div>

        <div class="muted-xs"><strong>زمان ورود:</strong> ${g.buy_timing}</div>
        <ul class="gem-reasons">${g.reasons.map((r) => `<li>${r}</li>`).join("")}</ul>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:auto;padding-top:6px;border-top:1px solid var(--border);">
          <span class="muted-xs">ریسک: <strong>${g.risk_level}</strong></span>
          <button class="btn-xs" onclick="jumpToTiming('crypto_${g.symbol.toLowerCase()}')">نمودار و زمان‌سنج</button>
        </div>
      </div>`;
    })
    .join("");

  // 2. Render All Cryptos Table with active filters
  renderCryptoTable();
}

function renderCryptoTable() {
  if (!STATE.snapshot) return;
  const q = STATE.cryptoSearch.trim().toLowerCase();
  const cat = STATE.cryptoCategory;

  let list = STATE.snapshot.cryptos.filter((c) => {
    if (cat === "iran" && !c.on_iran_exchange) return false;
    if (cat !== "all" && cat !== "iran" && c.category !== cat) return false;
    if (q) {
      const hay = `${c.symbol} ${c.name} ${c.fa_name} ${c.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById("cryptoCountSub").textContent =
    `نمایش ${list.length} ارز از مجموع ${STATE.snapshot.cryptos.length} ارز دیجیتال زنده زیر نظر نبض بازار`;

  document.getElementById("allCryptosBody").innerHTML = list
    .map(
      (c, i) => `
    <tr>
      <td class="muted-xs">${i + 1}</td>
      <td>
        <div class="coin-cell">
          <div class="coin-avatar">
            ${c.image ? `<img src="${c.image}" alt="${c.symbol}" loading="lazy"/>` : c.symbol.slice(0, 3)}
          </div>
          <div>
            <strong>${c.fa_name}</strong> <span class="muted-xs">(${c.symbol})</span>
            <div class="muted-xs">${c.category}${c.is_new_listing ? " | جدید" : ""}${c.on_iran_exchange ? " | تومانی" : ""}</div>
          </div>
        </div>
      </td>
      <td><strong>${fmtPriceTmn(c.price_tmn)}</strong></td>
      <td class="muted-xs" style="direction:ltr;text-align:right;">${fmtUsd(c.price_usd)}</td>
      <td>${chgBadge(c.change_24h)}</td>
      <td>${chgBadge(c.change_7d)}</td>
      <td>
        ${signalBadge(c.ai_signal)}
        <span class="muted-xs" style="margin-right:4px;">(${c.ai_score})</span>
      </td>
      <td class="text-green"><strong>+${c.est_30d_profit_pct}%</strong></td>
      <td><button class="btn-xs" onclick="jumpToTiming('${c.id}')">زمان خرید</button></td>
    </tr>`
    )
    .join("");
}

// ----------------- TAB 6: REAL ESTATE & LAND -----------------
function renderRealEstateTab() {
  const re = STATE.snapshot.real_estate;

  document.getElementById("reSummaryKpis").innerHTML = `
    <div class="kpi-card">
      <div class="kpi-top"><span>میانگین هر مترمربع تهران</span></div>
      <div class="kpi-val text-gold">${fmtTmnShort(re.tehran_avg_sqm_tmn)}</div>
      <div class="muted-xs">محاسبه‌شده با نرخ ارز و کشش فعلی بازار</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-top"><span>شاخص جاماندگی مسکن از دلار</span></div>
      <div class="kpi-val text-green">${re.avg_lag_pct}%</div>
      <div class="muted-xs">هرچه بالاتر، فاصله بیشتری تا تعادل ارزی وجود دارد</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-top"><span>وضعیت چرخه فعلی مسکن</span></div>
      <div style="font-size:13.5px;font-weight:500;color:var(--text-primary);margin-top:4px;">${re.cycle_phase}</div>
    </div>
  `;

  document.getElementById("realEstateBody").innerHTML = re.regions
    .map(
      (r) => `
    <tr>
      <td><strong>${r.name}</strong><div class="muted-xs">${r.type} • نقدشوندگی: ${r.liquidity}</div></td>
      <td><strong>${fmtTmnShort(r.price_sqm_tmn)}</strong></td>
      <td class="muted-xs">$${fmtNum(r.price_sqm_usd)} | ${r.gold_grams_per_sqm} گرم طلا</td>
      <td class="${r.lag_vs_dollar_pct >= 15 ? "text-green" : "text-gold"}"><strong>${r.lag_vs_dollar_pct}%</strong></td>
      <td class="text-green"><strong>+${r.est_12m_growth_pct}%</strong></td>
      <td>${r.rent_yield_pct > 0 ? `${r.rent_yield_pct}%` : "زمین (بدون اجاره)"}</td>
      <td>${signalBadge(r.signal)}</td>
      <td><button class="btn-xs" onclick="jumpToTiming('${r.id}')">تحلیل</button></td>
    </tr>`
    )
    .join("");

  updateRealEstateMatcher();
}

function updateRealEstateMatcher() {
  if (!STATE.snapshot) return;
  const b = parseFloat(document.getElementById("reBudgetBillion").value) || 0;
  const budgetTmn = b * 1_000_000_000;
  const regions = STATE.snapshot.real_estate.regions;

  const matches = regions.filter((r) => budgetTmn >= r.min_budget_tmn * 0.85);
  const el = document.getElementById("reMatcherResult");

  if (matches.length === 0) {
    el.innerHTML = `
      <div class="re-match-card" style="border-color:var(--border-accent);grid-column:1/-1;">
        با بودجه <strong>${b} میلیارد تومان</strong> خرید مستقیم ملک سنددار در مناطق اصلی دشوار است.
        توصیه مدل: این سرمایه را در <strong>طلای 18 عیار، کریپتو و صندوق املاک</strong> تخصیص دهید تا به آستانه خرید زمین یا آپارتمان برسید.
      </div>`;
    return;
  }

  el.innerHTML = matches
    .slice(0, 6)
    .map((r) => {
      const sqm = Math.round(budgetTmn / r.price_sqm_tmn);
      return `
      <div class="re-match-card">
        <strong>${r.name}</strong>
        <div style="margin-top:4px;">متراژ قابل خرید: <strong class="text-gold">حدود ${sqm} مترمربع</strong></div>
        <div class="muted-xs">رشد ۱۲ ماهه تخمینی: <strong class="text-green">+${r.est_12m_growth_pct}%</strong> | ${r.verdict}</div>
      </div>`;
    })
    .join("");
}

// ----------------- TAB 7: POLITICS, NEWS & AI CHAT -----------------
function renderNewsItemHtml(n) {
  const tagCls = n.impact === "bullish_havens" ? "buy" : n.impact === "calming" ? "strong" : "wait";
  return `
    <div class="news-item">
      <a href="${n.link || "#"}" target="_blank" rel="noopener">${n.title}</a>
      ${n.summary ? `<div class="muted-xs">${n.summary}</div>` : ""}
      <div class="news-meta">
        <span>${n.source} | ${n.affected_assets.join("، ")}</span>
        <span class="sig-pill ${tagCls}">${n.impact_label}</span>
      </div>
    </div>`;
}

function renderNewsAndPolitics() {
  const pol = STATE.snapshot.political;
  document.getElementById("fullNewsList").innerHTML = STATE.snapshot.news.map(renderNewsItemHtml).join("");

  // Render transparent 6-factor IFSI mathematical breakdown
  const totalEl = document.getElementById("ifsiTotalScore");
  const formulaEl = document.getElementById("ifsiFormulaBar");
  const bodyEl = document.getElementById("ifsiFactorsBody");
  if (totalEl) totalEl.textContent = `${pol.tension_index} / 100`;
  if (formulaEl) {
    formulaEl.innerHTML = `<span class="text-gold">${pol.regime}</span> • فرمول زنده: <code style="direction:ltr;display:inline-block;">${pol.formula_summary || ""}</code>`;
  }
  if (bodyEl && Array.isArray(pol.factors)) {
    bodyEl.innerHTML = pol.factors
      .map(
        (f) => `
      <tr>
        <td>
          <strong>${f.name}</strong>
          <div class="muted-xs" style="direction:ltr;text-align:right;font-size:10.5px;">${f.formula}</div>
        </td>
        <td><strong>${f.raw_display}</strong></td>
        <td class="muted-xs">${f.source}</td>
        <td>
          <div class="score-bar-inline">
            <strong class="${f.sub_score >= 65 ? "text-red" : f.sub_score <= 40 ? "text-green" : "text-gold"}">${f.sub_score}</strong>
            <div class="score-bar-mini"><div style="width:${f.sub_score}%"></div></div>
          </div>
        </td>
        <td><strong>${f.weight_pct}%</strong></td>
        <td class="text-gold"><strong>+${f.contribution} امتیاز</strong></td>
      </tr>`
      )
      .join("");
  }
}

async function runPoliticalSim(scenario) {
  try {
    let sim = null;
    if (STATE.useLocalApi) {
      const res = await fetch(`/api/political-sim?scenario=${encodeURIComponent(scenario)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.ok) sim = data.simulation;
      }
    }
    if (!sim && STATE.snapshot) {
      sim = window.NabzQuant.simulatePoliticalScenarioJS(STATE.snapshot, scenario);
    }
    if (!sim) return;
    document.getElementById("politicalSimCards").innerHTML = sim.impacts
      .map(
        (im) => `
      <div class="sim-card">
        <strong>${im.asset}</strong>
        <div class="text-green" style="font-size:20px;font-weight:900;">+${im.est_3m_pct}% <small style="font-size:11px;color:#94a3b8;">(۳ ماهه)</small></div>
        <div class="muted-xs">پیش‌بینی ۶ ماهه: <strong class="text-gold">+${im.est_6m_pct}%</strong></div>
        <div style="margin-top:4px;">${signalBadge(im.stance)}</div>
      </div>`
      )
      .join("");
  } catch (err) {
    console.error("Pol sim error:", err);
  }
}

async function sendChatMessage(text) {
  const msg = (text || "").trim();
  if (!msg) return;
  const box = document.getElementById("chatMessages");

  const uDiv = document.createElement("div");
  uDiv.className = "chat-bubble user";
  uDiv.textContent = msg;
  box.appendChild(uDiv);
  box.scrollTop = box.scrollHeight;

  const loadingDiv = document.createElement("div");
  loadingDiv.className = "chat-bubble ai";
  loadingDiv.textContent = "در حال تحلیل داده‌های لحظه‌ای بازار و اخبار سیاسی...";
  box.appendChild(loadingDiv);
  box.scrollTop = box.scrollHeight;

  try {
    let data = null;
    if (STATE.useLocalApi) {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: msg }),
      });
      if (res.ok) data = await res.json();
    }
    if (!data && STATE.bundle) {
      data = await window.NabzQuant.answerUserQuestionJS(STATE.bundle, msg);
    }
    const formatted = ((data && data.reply) || "پاسخی دریافت نشد.")
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/\n/g, "<br/>");
    loadingDiv.innerHTML = formatted;
  } catch (err) {
    loadingDiv.textContent = "خطا در ارتباط با موتور تحلیل. لطفاً دوباره تلاش کنید.";
  }
  box.scrollTop = box.scrollHeight;
}

// ----------------- Event Bindings -----------------
function bindEvents() {
  // Sidebar navigation
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("menuToggle").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
  });

  document.getElementById("refreshBtn").addEventListener("click", () => fetchSnapshot(true));

  document.getElementById("fabAiBtn").addEventListener("click", () => {
    switchTab("politics");
    setTimeout(() => document.getElementById("chatInput").focus(), 200);
  });

  // Advisor controls
  const budgetInput = document.getElementById("budgetInput");
  budgetInput.addEventListener("input", () => {
    const num = parseInputNumber(budgetInput.value);
    document.getElementById("budgetReadable").textContent = fmtTmnShort(num);
  });

  document.querySelectorAll("#budgetPresets .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#budgetPresets .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      const val = Number(chip.dataset.val);
      budgetInput.value = fmtNum(val);
      document.getElementById("budgetReadable").textContent = fmtTmnShort(val);
      runAdvisor();
    });
  });

  document.querySelectorAll("#riskSelector .radio-card").forEach((card) => {
    card.addEventListener("click", () => {
      document.querySelectorAll("#riskSelector .radio-card").forEach((c) => c.classList.remove("active"));
      card.classList.add("active");
      STATE.advisorRisk = card.dataset.risk;
      runAdvisor();
    });
  });

  document.querySelectorAll("#horizonSelector .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#horizonSelector .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      STATE.advisorHorizon = Number(chip.dataset.h);
      runAdvisor();
    });
  });

  document.getElementById("advisorPolitical").addEventListener("change", runAdvisor);
  document.getElementById("generatePlanBtn").addEventListener("click", runAdvisor);

  // Timing controls
  document.getElementById("runTimingBtn").addEventListener("click", () => runTimingAnalysis());
  document.getElementById("timingAssetSelect").addEventListener("change", () => runTimingAnalysis());
  document.querySelectorAll("#timingQuickAssets .chip").forEach((chip) => {
    chip.addEventListener("click", () => jumpToTiming(chip.dataset.asset));
  });
  document.querySelectorAll("#timingDaysToggle .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#timingDaysToggle .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      STATE.timingDays = Number(chip.dataset.days) || 60;
      runTimingAnalysis();
    });
  });

  // Crypto filters
  document.getElementById("cryptoSearchInput").addEventListener("input", (e) => {
    STATE.cryptoSearch = e.target.value;
    renderCryptoTable();
  });
  document.querySelectorAll("#cryptoCategoryFilter .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#cryptoCategoryFilter .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      STATE.cryptoCategory = chip.dataset.cat;
      renderCryptoTable();
    });
  });

  // Real estate budget matcher
  document.getElementById("reBudgetBillion").addEventListener("input", updateRealEstateMatcher);

  // Political Simulator tabs
  document.querySelectorAll("#politicalSimTabs .chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll("#politicalSimTabs .chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      runPoliticalSim(chip.dataset.sc);
    });
  });

  // Chat form & quick prompts
  document.getElementById("chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = document.getElementById("chatInput");
    const val = inp.value;
    inp.value = "";
    sendChatMessage(val);
  });
  document.querySelectorAll("#chatQuickPrompts .chip").forEach((chip) => {
    chip.addEventListener("click", () => sendChatMessage(chip.dataset.q));
  });
}

// ----------------- Boot -----------------
document.addEventListener("DOMContentLoaded", () => {
  bindEvents();
  fetchSnapshot(false);
  // Auto-refresh live market prices every 45 seconds
  setInterval(() => fetchSnapshot(false), 45_000);
});
