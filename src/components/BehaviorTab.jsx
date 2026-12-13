import React, { useMemo, useRef, useEffect, useState } from "react";
import Chart from "chart.js/auto";
import {
  Sparkles,
  Flame,
  ArrowUpRight,
  ChevronRight,
  SlidersHorizontal,
  TrendingUp,
  AlertTriangle,
  Info,
  CheckCircle2
} from "lucide-react";
import {
  formatRpWhole,
  formatCompactRp,
  formatMonthLabel,
  getMonthKey,
  getCategoryName
} from "../utils/formatters";
import { computeBudgetAndBurnRate, NON_REAL_INCOME_CAT_IDS } from "../utils/budgetAnalytics";
import { getTxSourceBadge, resolveTxAllocation } from "../utils/liveCashEngine";
import {
  computeMonthlyCashflowTrends,
  computeDailySpendHeatmap,
  computeMonthlyStory,
  computeStructuredWealthInsights,
  computeRunwayAndGoals
} from "../utils/financeInsights";
import MonthlyStoryModal from "./MonthlyStoryModal";

const SHADE_CLASSES = ["sh-0", "sh-1", "sh-2", "sh-3", "sh-4", "sh-5"];

export default function BehaviorTab({
  transactions = [],
  categories = [],
  cashPosition = {},
  monthlyBudgets = [],
  budgetConfig = null,
  stockPortfolio = [],
  mutualFunds = [],
  selectedMonth = "all",
  onSelectMonth,
  theme = "dark",
  isMasked = false,
  onNavigateToTransactions,
  onNavigateToBudget,
  onNavigateToPortfolio,
  onNavigateToAssistant
}) {
  const [spendDim, setSpendDim] = useState("category"); // "category" | "allocation" | "source"
  const [showAllCats, setShowAllCats] = useState(false);
  const [hoveredCatId, setHoveredCatId] = useState(null);
  const [storyOpen, setStoryOpen] = useState(false);

  const trendCanvasRef = useRef(null);
  const trendChartRef = useRef(null);

  const mask = (text) => (isMasked ? "••••••" : text);

  const availableMonths = useMemo(() => {
    const set = new Set();
    transactions.forEach((tx) => {
      const mk = getMonthKey(tx.date);
      if (mk !== "Unknown") set.add(mk);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const trends = useMemo(
    () => computeMonthlyCashflowTrends({ transactions, limit: 8 }),
    [transactions]
  );

  const budgetData = useMemo(
    () =>
      computeBudgetAndBurnRate({
        transactions,
        categories,
        budgets: monthlyBudgets,
        budgetConfig,
        selectedMonth
      }),
    [transactions, categories, monthlyBudgets, budgetConfig, selectedMonth]
  );

  const heatmapData = useMemo(
    () => computeDailySpendHeatmap({ transactions, selectedMonth }),
    [transactions, selectedMonth]
  );

  const storyData = useMemo(
    () =>
      computeMonthlyStory({
        transactions,
        categories,
        stockPortfolio,
        mutualFunds,
        budgetData,
        selectedMonth
      }),
    [transactions, categories, stockPortfolio, mutualFunds, budgetData, selectedMonth]
  );

  const runway = useMemo(
    () =>
      computeRunwayAndGoals({
        cashPosition,
        transactions,
        stockPortfolio,
        mutualFunds
      }),
    [cashPosition, transactions, stockPortfolio, mutualFunds]
  );

  const structuredInsights = useMemo(
    () =>
      computeStructuredWealthInsights({
        transactions,
        categories,
        cashPosition,
        stockPortfolio,
        mutualFunds,
        budgetData,
        selectedMonth
      }),
    [transactions, categories, cashPosition, stockPortfolio, mutualFunds, budgetData, selectedMonth]
  );

  // Breakdown across Category, Allocation, and Payment Source for selectedMonth
  const breakdown = useMemo(() => {
    const txs =
      selectedMonth === "all"
        ? transactions
        : transactions.filter((tx) => getMonthKey(tx.date) === selectedMonth);

    let realIncome = 0;
    let totalIncome = 0;
    let konsumsiExpense = 0;
    let investExpense = 0;
    const catMap = {};
    const allocMap = {};
    const srcMap = {};

    const srcLabels = {
      RK: "Rekening BCA (RK)",
      CC: "Kartu Kredit (CC)",
      TUNAI: "Tunai / Cash",
      RDN: "RDN Stockbit",
      OTHER: "Lainnya"
    };

    txs.forEach((tx) => {
      const cid = Number(tx.id_category);
      const amt = Number(tx.amount) || 0;
      if (tx.type === 1) {
        totalIncome += amt;
        if (!NON_REAL_INCOME_CAT_IDS.has(cid)) realIncome += amt;
        return;
      }
      if (cid === 42) {
        investExpense += amt;
        return;
      }
      konsumsiExpense += amt;
      const catName = getCategoryName(categories, cid);
      const srcCode = getTxSourceBadge(tx).code || "OTHER";
      const srcName = srcLabels[srcCode] || srcCode;
      const alloc = resolveTxAllocation(tx);

      if (!catMap[cid]) catMap[cid] = { id: cid, name: catName, total: 0, count: 0 };
      catMap[cid].total += amt;
      catMap[cid].count++;

      if (!allocMap[alloc.code]) allocMap[alloc.code] = { id: alloc.code, name: alloc.label, total: 0, count: 0 };
      allocMap[alloc.code].total += amt;
      allocMap[alloc.code].count++;

      if (!srcMap[srcCode]) srcMap[srcCode] = { id: srcCode, name: srcName, total: 0, count: 0 };
      srcMap[srcCode].total += amt;
      srcMap[srcCode].count++;
    });

    const incBasis = realIncome > 0 ? realIncome : totalIncome;
    const savingsRate =
      incBasis > 0 ? Math.round(((incBasis - konsumsiExpense) / incBasis) * 100) : 0;

    return {
      incBasis: Math.round(incBasis),
      konsumsiExpense: Math.round(konsumsiExpense),
      investExpense: Math.round(investExpense),
      savingsRate,
      cats: Object.values(catMap).sort((a, b) => b.total - a.total),
      allocs: Object.values(allocMap).sort((a, b) => b.total - a.total),
      srcs: Object.values(srcMap).sort((a, b) => b.total - a.total)
    };
  }, [transactions, categories, selectedMonth]);

  const activeList =
    spendDim === "allocation"
      ? breakdown.allocs
      : spendDim === "source"
      ? breakdown.srcs
      : breakdown.cats;
  const visibleList = showAllCats ? activeList : activeList.slice(0, 6);

  // Average savings consistency over completed/available trend months
  const consistencyStats = useMemo(() => {
    const valid = trends.filter((t) => t.incomeBasis > 0);
    if (!valid.length) return { avgSavingsRate: 0, monthsPositive: 0, totalMonths: 0 };
    const sumRate = valid.reduce((acc, t) => acc + t.savingsRatePct, 0);
    const pos = valid.filter((t) => t.savingsRatePct >= 20).length;
    return {
      avgSavingsRate: Math.round(sumRate / valid.length),
      monthsPositive: pos,
      totalMonths: valid.length
    };
  }, [trends]);

  // 6-8 Month Cashflow Trend Chart (Bar + Line)
  useEffect(() => {
    if (!trendCanvasRef.current || !trends.length) return;
    const isDark = theme === "dark";
    const textColor = isDark ? "#a1a1aa" : "#52525b";
    const gridColor = isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)";

    if (trendChartRef.current) trendChartRef.current.destroy();
    trendChartRef.current = new Chart(trendCanvasRef.current, {
      type: "bar",
      data: {
        labels: trends.map((t) => t.label),
        datasets: [
          {
            label: "Pemasukan Nyata",
            data: trends.map((t) => t.incomeBasis),
            backgroundColor: isDark ? "rgba(52, 211, 153, 0.35)" : "rgba(16, 185, 129, 0.35)",
            borderColor: "#10b981",
            borderWidth: 1,
            borderRadius: 4
          },
          {
            label: "Konsumsi Nyata",
            data: trends.map((t) => t.consumptionExpense),
            backgroundColor: isDark ? "rgba(248, 113, 113, 0.35)" : "rgba(239, 68, 68, 0.35)",
            borderColor: "#ef4444",
            borderWidth: 1,
            borderRadius: 4
          },
          {
            label: "Investasi (#42)",
            data: trends.map((t) => t.investOutflow),
            backgroundColor: isDark ? "rgba(96, 165, 250, 0.45)" : "rgba(59, 130, 246, 0.4)",
            borderColor: "#3b82f6",
            borderWidth: 1,
            borderRadius: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            align: "end",
            labels: { color: textColor, boxWidth: 11, font: { size: 11 } }
          }
        },
        scales: {
          x: {
            ticks: { color: textColor, font: { size: 11 } },
            grid: { display: false }
          },
          y: {
            beginAtZero: true,
            ticks: {
              color: textColor,
              font: { size: 11 },
              callback: (v) => (isMasked ? "••" : formatCompactRp(v))
            },
            grid: { color: gridColor }
          }
        }
      }
    });

    return () => {
      if (trendChartRef.current) trendChartRef.current.destroy();
    };
  }, [trends, theme, isMasked]);

  function handleInsightClick(item) {
    if (!item?.nav) return;
    if (item.nav.tab === "transactions" && onNavigateToTransactions) {
      onNavigateToTransactions(item.nav.filter || { month: selectedMonth, type: "0" });
    } else if (item.nav.tab === "budget" && onNavigateToBudget) {
      onNavigateToBudget(item.nav.month || selectedMonth);
    } else if (item.nav.tab === "portfolio" && onNavigateToPortfolio) {
      onNavigateToPortfolio();
    } else if (item.nav.tab === "assistant" && onNavigateToAssistant) {
      onNavigateToAssistant();
    }
  }

  return (
    <section className="page-section ed-canvas">
      {/* Header Control Bar */}
      <div className="ed-bar">
        <div className="ed-bar-left">
          <h2 className="ed-page-title">Perilaku &amp; Arus Kas</h2>
          <select
            className="ed-period-select"
            value={selectedMonth}
            onChange={(e) => onSelectMonth && onSelectMonth(e.target.value)}
            aria-label="Filter Periode Perilaku"
          >
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
            <option value="all">Semua Bulan</option>
          </select>
        </div>

        <div className="ed-bar-actions">
          <button
            type="button"
            className="ed-action-link"
            onClick={() => setStoryOpen(true)}
            title="Lihat ringkasan cerita bulanan"
          >
            <Sparkles size={13} />
            <span>Story ({storyData.monthLabel})</span>
          </button>
          <button
            type="button"
            className="ed-action-link"
            onClick={() => onNavigateToBudget && onNavigateToBudget(selectedMonth)}
          >
            <SlidersHorizontal size={13} />
            <span>Atur Budget</span>
          </button>
        </div>
      </div>

      {/* 4 Key Behavioral Metrics */}
      <div className="ed-ledger">
        <div className="ed-metric">
          <span className="ed-lbl">Konsumsi ({selectedMonth === "all" ? "Total" : formatMonthLabel(selectedMonth)})</span>
          <strong className="ed-val num-cell">{mask(formatRpWhole(breakdown.konsumsiExpense))}</strong>
          <span className="ed-sub num-cell">
            Invest (#42): {mask(formatCompactRp(breakdown.investExpense))}
          </span>
        </div>

        <div className="ed-metric">
          <span className="ed-lbl">Retensi Penghasilan (Savings)</span>
          <strong className={`ed-val num-cell ${breakdown.savingsRate >= 20 ? "text-success" : breakdown.savingsRate < 0 ? "text-danger" : ""}`}>
            {breakdown.savingsRate}%
          </strong>
          <span className="ed-sub num-cell">
            Rata-rata {consistencyStats.avgSavingsRate}% ({consistencyStats.monthsPositive}/{consistencyStats.totalMonths} bln ≥20%)
          </span>
        </div>

        <div className="ed-metric">
          <span className="ed-lbl">Runway Kas Cair</span>
          <strong className="ed-val num-cell">
            {runway.avgMonthlyBurn > 0 ? `${runway.cashRunwayMonths} bln` : "—"}
          </strong>
          <span className="ed-sub num-cell">
            {runway.avgMonthlyBurn > 0 ? `Burn ${mask(formatCompactRp(runway.avgMonthlyBurn))}/bln` : "Menunggu riwayat bulanan"}
          </span>
        </div>

        <div className="ed-metric">
          <span className="ed-lbl">Disiplin Harian</span>
          <strong className="ed-val num-cell">
            {heatmapData.noSpendDays || 0} hari Rp 0
          </strong>
          <span className="ed-sub num-cell">
            Rekor puasa jajan: {heatmapData.longestNoSpendStreak || 0} hari
          </span>
        </div>
      </div>

      {/* Structured Behavior Insights: What happened -> Why it matters -> What to do next */}
      {structuredInsights.length > 0 && (
        <div className="ed-section">
          <div className="ed-sec-head">
            <h3>Observasi Perilaku &amp; Fokus Berikutnya</h3>
            <span className="muted">Fakta → Dampak → Aksi</span>
          </div>
          <div className="wm-insights-grid">
            {structuredInsights.map((ins) => {
              const Icon =
                ins.tone === "danger" || ins.tone === "warn"
                  ? AlertTriangle
                  : ins.tone === "ok"
                  ? CheckCircle2
                  : Info;
              return (
                <div key={ins.id} className={`wm-insight-card tone-${ins.tone}`}>
                  <div className="wm-insight-head">
                    <span className="mono-badge">{ins.category}</span>
                    <Icon size={14} className="wm-insight-icon" />
                  </div>
                  <div className="wm-insight-body">
                    <div className="wm-insight-what">
                      <strong>Terjadi:</strong> {ins.whatHappened}
                    </div>
                    <div className="wm-insight-why muted">
                      <strong>Mengapa penting:</strong> {ins.whyItMatters}
                    </div>
                    <div className="wm-insight-next">
                      <strong>Langkah:</strong> {ins.nextAction}
                    </div>
                  </div>
                  {ins.actionLabel && ins.nav && ins.nav.tab !== "behavior" && (
                    <button
                      type="button"
                      className="ed-text-link wm-insight-cta"
                      onClick={() => handleInsightClick(ins)}
                    >
                      <span>{ins.actionLabel}</span>
                      <ArrowUpRight size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Multi-Month Cash Flow & Savings Trends */}
      {trends.length > 0 && (
        <div className="ed-section">
          <div className="ed-sec-head">
            <div className="ed-sec-title">
              <h3>Tren Arus Kas Bulanan</h3>
              <span className="ed-lbl-muted">{trends.length} bulan terakhir</span>
            </div>
            <span className="muted">Memisahkan pemasukan nyata, konsumsi, &amp; investasi</span>
          </div>

          <div className="chart-wrapper" style={{ height: 240 }}>
            <canvas ref={trendCanvasRef} />
          </div>

          <div className="beh-trend-strip num-cell">
            {trends.slice(-4).map((t) => (
              <div key={t.monthKey} className="beh-trend-pill">
                <span className="muted">{t.label}</span>
                <strong className={t.savingsRatePct >= 20 ? "text-success" : t.savingsRatePct < 0 ? "text-danger" : ""}>
                  Tabung {t.savingsRatePct}%
                </strong>
                <span className="muted">Inv {mask(formatCompactRp(t.investOutflow))}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Expense Breakdown (Category / Peruntukan / Sumber) + Budget Pace */}
      <div className="ed-two-col">
        <section className="ed-section" aria-label="Rincian Pengeluaran">
          <div className="ed-sec-head ed-spend-head">
            <div className="ed-sec-title">
              <h3>Kemana Uang Pergi</h3>
              <span className="ed-lbl-muted num-cell">{mask(formatRpWhole(breakdown.konsumsiExpense))}</span>
            </div>
            <div className="ed-sec-tools">
              {[
                { id: "category", label: "Kategori" },
                { id: "allocation", label: "Peruntukan" },
                { id: "source", label: "Sumber" }
              ].map((d) => (
                <button
                  key={d.id}
                  type="button"
                  className={`ed-tab-txt ${spendDim === d.id ? "active" : ""}`}
                  onClick={() => {
                    setSpendDim(d.id);
                    setHoveredCatId(null);
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {breakdown.konsumsiExpense > 0 && activeList.length > 0 && (
            <div className="ed-stacked-bar">
              {activeList.slice(0, 6).map((seg, idx) => {
                const pct = (seg.total / breakdown.konsumsiExpense) * 100;
                const shade = SHADE_CLASSES[Math.min(idx, SHADE_CLASSES.length - 1)];
                return (
                  <i
                    key={seg.id}
                    className={`ed-seg ${shade} ${hoveredCatId !== null && hoveredCatId !== seg.id ? "is-dim" : ""}`}
                    style={{ width: `${Math.max(1.5, pct)}%` }}
                    onMouseEnter={() => setHoveredCatId(seg.id)}
                    onMouseLeave={() => setHoveredCatId(null)}
                    title={`${seg.name} · ${pct.toFixed(0)}%`}
                  />
                );
              })}
            </div>
          )}

          <div className="ed-list">
            {!visibleList.length ? (
              <div className="ed-empty">Belum ada pengeluaran konsumsi pada periode ini.</div>
            ) : (
              visibleList.map((cat, idx) => {
                const pct = breakdown.konsumsiExpense > 0 ? (cat.total / breakdown.konsumsiExpense) * 100 : 0;
                const shade = SHADE_CLASSES[Math.min(idx, SHADE_CLASSES.length - 1)];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`ed-row ${hoveredCatId !== null && hoveredCatId !== cat.id ? "is-dim" : ""}`}
                    onMouseEnter={() => setHoveredCatId(cat.id)}
                    onMouseLeave={() => setHoveredCatId(null)}
                    onClick={() => {
                      if (!onNavigateToTransactions) return;
                      if (spendDim === "source") {
                        onNavigateToTransactions({ month: selectedMonth, source: String(cat.id), type: "0" });
                      } else if (spendDim === "allocation") {
                        onNavigateToTransactions({ month: selectedMonth, allocation: String(cat.id), type: "0" });
                      } else {
                        onNavigateToTransactions({ month: selectedMonth, categoryId: String(cat.id), type: "0" });
                      }
                    }}
                  >
                    <span className="ed-row-left">
                      <i className={`ed-dot ${shade}`} />
                      <span className="ed-row-name">{cat.name}</span>
                      <span className="ed-row-meta">{cat.count}×</span>
                    </span>
                    <span className="ed-row-right num-cell">
                      <strong>{mask(formatRpWhole(cat.total))}</strong>
                      <span className="ed-row-pct">{pct.toFixed(0)}%</span>
                      <ChevronRight size={13} className="ed-row-chev" />
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {activeList.length > 6 && (
            <button type="button" className="ed-more-btn" onClick={() => setShowAllCats((s) => !s)}>
              {showAllCats ? "Ringkas" : `+${activeList.length - 6} lainnya`}
            </button>
          )}
        </section>

        {/* Budget Pacing & Top Spending Patterns */}
        <section className="ed-section" aria-label="Pola & Plafon Bulanan">
          <div className="ed-sec-head">
            <h3>Plafon &amp; Kebiasaan ({formatMonthLabel(budgetData.focusMonth)})</h3>
            <button
              type="button"
              className="ed-text-link"
              onClick={() => onNavigateToBudget && onNavigateToBudget(budgetData.focusMonth)}
            >
              <span>Kelola Budget</span>
              <ArrowUpRight size={12} />
            </button>
          </div>

          <div className="beh-summary-stack">
            <div className="beh-stat-card">
              <div className="beh-stat-row">
                <span className="muted">
                  {budgetData.masterCapActive
                    ? `Plafon Konsumsi (${budgetData.spendCapPct}% income ${formatMonthLabel(budgetData.prevMonthKey)})`
                    : "Total Budget Terpakai"}
                </span>
                <strong className="num-cell">
                  {budgetData.hasAnyBudget
                    ? `${Math.round(budgetData.masterCapActive ? budgetData.masterUsedPct : budgetData.totalUsedPct)}%`
                    : "Belum diatur"}
                </strong>
              </div>
              {budgetData.hasAnyBudget && (
                <div className="ed-mb-invest-track" style={{ marginTop: 8 }}>
                  <div
                    className={`ed-mb-invest-fill ${
                      (budgetData.masterCapActive ? budgetData.masterUsedPct : budgetData.totalUsedPct) > 100
                        ? "is-danger"
                        : "is-done"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(0, budgetData.masterCapActive ? budgetData.masterUsedPct : budgetData.totalUsedPct)
                      )}%`
                    }}
                  />
                </div>
              )}
              {budgetData.hasAnyBudget && (
                <div className="muted num-cell" style={{ fontSize: "0.76rem", marginTop: 6 }}>
                  Terpakai {mask(formatCompactRp(budgetData.monthConsumptionSpent))} · Proyeksi akhir bln{" "}
                  {mask(formatCompactRp(budgetData.projectedMonthEndExpense))}
                </div>
              )}
            </div>

            {storyData.biggestSplurge && (
              <div className="beh-stat-card">
                <div className="ed-lbl">Transaksi Konsumsi Terbesar</div>
                <div className="beh-stat-row" style={{ marginTop: 4 }}>
                  <strong>{storyData.biggestSplurge.desc}</strong>
                  <strong className="num-cell text-danger">
                    {mask(formatRpWhole(storyData.biggestSplurge.amount))}
                  </strong>
                </div>
                <div className="muted" style={{ fontSize: "0.75rem", marginTop: 2 }}>
                  {storyData.biggestSplurge.categoryName} · {storyData.biggestSplurge.dateLabel}
                </div>
              </div>
            )}

            {storyData.topMerchants && storyData.topMerchants.length > 0 && (
              <div className="beh-stat-card">
                <div className="ed-lbl">Merchant Paling Sering Dikunjungi</div>
                <div className="beh-merchant-list">
                  {storyData.topMerchants.map((m) => (
                    <div key={m.label} className="beh-stat-row num-cell">
                      <span>{m.label}</span>
                      <span className="muted">
                        {m.count}× · {mask(formatCompactRp(m.total))}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {heatmapData.weekendCount > 0 && (
              <div className="beh-stat-card">
                <div className="ed-lbl">Ritme Hari Kerja vs Akhir Pekan</div>
                <div className="beh-stat-row num-cell" style={{ marginTop: 4 }}>
                  <span>Hari kerja {mask(formatCompactRp(heatmapData.weekdayAvg))}/hr</span>
                  <span className={heatmapData.weekendSpikePct > 30 ? "text-warning" : ""}>
                    Akhir pekan {mask(formatCompactRp(heatmapData.weekendAvg))}/hr
                    {heatmapData.weekendSpikePct !== 0
                      ? ` (${heatmapData.weekendSpikePct > 0 ? "+" : ""}${heatmapData.weekendSpikePct}%)`
                      : ""}
                  </span>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      <MonthlyStoryModal
        open={storyOpen}
        onClose={() => setStoryOpen(false)}
        storyData={storyData}
        isMasked={isMasked}
        mask={mask}
      />
    </section>
  );
}
