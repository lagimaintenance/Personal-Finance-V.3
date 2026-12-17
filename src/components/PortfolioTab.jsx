import React, { useMemo, useRef, useEffect, useState } from "react";
import Chart from "chart.js/auto";
import {
  Upload,
  Check,
  Trash2,
  FileUp,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  AlertTriangle,
  Scale,
  Award,
  Target,
  Activity,
  Calendar
} from "lucide-react";
import {
  formatRp,
  formatRpWhole,
  formatCompactRp,
  formatFlexibleDateDisplay,
  parseDateFlexibleToMs,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary,
  getCanonicalPeriodKey,
  normalizeRowKeys,
  parseNumberLoose
} from "../utils/formatters";
import { extractTextFromUploadedFile } from "../utils/pdfExtractor";
import { parseInvestmentSoaWithAI } from "../services/aiAgent";
import { crossCheckTaxReportDividends } from "../utils/stockbitSoaParser";
import {
  normalizeStockTransactions,
  computeMonthlyXirrSeries,
  evaluatePortfolioRules,
  buildBehavioralAndAttributionAudit,
  computeNetWealthHistorySeries,
  computeNetWealthProjection
} from "../utils/portfolioAnalytics";
import { computeBudgetAndBurnRate } from "../utils/budgetAnalytics";
import IdxTradingDeskPanel from "./IdxTradingDeskPanel";

function getRuleBadgeClass(status) {
  if (status === "DANGER") return "rule-pill rule-danger";
  if (status === "WARN") return "rule-pill rule-warn";
  if (status === "PROFIT") return "rule-pill rule-profit";
  if (status === "WATCH") return "rule-pill rule-watch";
  return "rule-pill rule-ok";
}

export default function PortfolioTab({
  demoMode = false,
  stockPortfolio,
  stockTransactions,
  stockbitCashflow,
  mutualFunds,
  transactions = [],
  cashPosition = {},
  budgetConfig = null,
  theme,
  onUpsertStockPeriod,
  onUpsertStockPeriodsBatch,
  onReconcileCashRdn,
  personalDeskProfile = null,
  onRunDeskAction,
  focusDeskRequest = null,
  onOpenMorningGuard,
  morningAlertCount = 0,
  dailyNetWorthSummary = null,
  onOpenDailyNetWorth,
  showToast
}) {
  const periods = useMemo(
    () => getUniqueStockPeriods(stockPortfolio, mutualFunds),
    [stockPortfolio, mutualFunds]
  );
  const [selectedPeriodKey, setSelectedPeriodKey] = useState("");
  const [assetFilter, setAssetFilter] = useState("ALL");
  const [chartMode, setChartMode] = useState("value"); // "value" | "xirr" | "combo"

  // Expandable sections
  const [soaDrawerOpen, setSoaDrawerOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [behOpen, setBehOpen] = useState(false);
  const [deskOpen, setDeskOpen] = useState(false);
  const [deskVerdictBadge, setDeskVerdictBadge] = useState(null);
  const [attrOpen, setAttrOpen] = useState(false);
  const [rdnHistoryOpen, setRdnHistoryOpen] = useState(false);

  // Net Wealth Simulator state (inline inside Performa chart when chartMode === "netwealth")
  const [simOpen, setSimOpen] = useState(false);
  const [simTarget, setSimTarget] = useState("");
  const [simMonthly, setSimMonthly] = useState("");
  const [simReturnPct, setSimReturnPct] = useState("");


  // Multi-PDF SOA Upload & Preview State
  const [soaPeriodInput, setSoaPeriodInput] = useState("");
  const [soaStatus, setSoaStatus] = useState("");
  const [soaParsing, setSoaParsing] = useState(false);
  const [soaSaving, setSoaSaving] = useState(false);
  const [soaPreviews, setSoaPreviews] = useState([]);
  const [syncRdnFromSoa, setSyncRdnFromSoa] = useState(true);

  const chartCanvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    if (focusDeskRequest && focusDeskRequest.symbol) {
      setDeskOpen(true);
    }
  }, [focusDeskRequest]);

  useEffect(() => {
    if (
      periods.length > 0 &&
      (!selectedPeriodKey || !periods.some((p) => p.key === selectedPeriodKey))
    ) {
      setSelectedPeriodKey(periods[periods.length - 1].key);
    }
  }, [periods, selectedPeriodKey]);

  const activePeriodObj =
    periods.find((p) => p.key === selectedPeriodKey) ||
    (periods.length ? periods[periods.length - 1] : null);

  const activePeriodKey = activePeriodObj ? activePeriodObj.key : "";
  const activePeriodLabel = activePeriodObj ? activePeriodObj.label : "-";

  const periodSummary = useMemo(
    () => computePeriodPortfolioSummary(stockPortfolio, activePeriodKey, mutualFunds),
    [stockPortfolio, activePeriodKey, mutualFunds]
  );

  const periodTxs = useMemo(() => {
    if (!activePeriodKey) return [];
    const matched = [];
    for (let i = 0; i < stockTransactions.length; i++) {
      const t = normalizeRowKeys(stockTransactions[i]);
      const ts = parseDateFlexibleToMs(t.date_str);
      if (getCanonicalPeriodKey(t.period_str ?? t.period ?? "", ts) !== activePeriodKey) continue;
      matched.push({
        ...t,
        _sortTs: ts,
        _dateDisplay: formatFlexibleDateDisplay(t.date_str)
      });
    }
    matched.sort((a, b) => b._sortTs - a._sortTs);
    return matched;
  }, [stockTransactions, activePeriodKey]);

  const periodData = useMemo(() => {
    const visibleHoldings =
      assetFilter === "STOCK"
        ? periodSummary.stockHoldings
        : assetFilter === "MUTUAL_FUND"
        ? periodSummary.mfHoldings
        : assetFilter === "BOND"
        ? periodSummary.bondHoldings
        : periodSummary.holdings;
    return { ...periodSummary, visibleHoldings, txs: periodTxs };
  }, [periodSummary, periodTxs, assetFilter]);

  const normalizedEvents = useMemo(
    () => normalizeStockTransactions(stockTransactions),
    [stockTransactions]
  );

  const rules = useMemo(
    () => evaluatePortfolioRules(periodSummary, normalizedEvents),
    [periodSummary, normalizedEvents]
  );

  const latestPeriodKey = periods.length ? periods[periods.length - 1].key : "";
  const latestPeriodSummary = useMemo(() => {
    if (!latestPeriodKey) return periodSummary;
    if (latestPeriodKey === selectedPeriodKey) return periodSummary;
    return computePeriodPortfolioSummary(stockPortfolio, latestPeriodKey, mutualFunds);
  }, [latestPeriodKey, selectedPeriodKey, periodSummary, stockPortfolio, mutualFunds]);

  const behavior = useMemo(
    () =>
      buildBehavioralAndAttributionAudit({
        stockPortfolio,
        mutualFunds,
        normalizedEvents
      }),
    [stockPortfolio, mutualFunds, normalizedEvents]
  );

  const xirrSeries = useMemo(
    () =>
      computeMonthlyXirrSeries({
        periods,
        stockPortfolio,
        mutualFunds,
        stockbitCashflow,
        normalizedEvents
      }),
    [periods, stockPortfolio, mutualFunds, stockbitCashflow, normalizedEvents]
  );

  // LAZY: hanya hitung histori Aset Bersih (scan ribuan TRANSACT) saat tab chartMode === "netwealth"
  const netWealthSeries = useMemo(() => {
    if (chartMode !== "netwealth") {
      return {
        labels: [],
        keys: [],
        netWealthSeries: [],
        investSeries: [],
        cashSeries: [],
        currentNetWealth: 0,
        currentCashBersih: 0,
        currentInvest: 0
      };
    }
    return computeNetWealthHistorySeries({
      periods,
      stockPortfolio,
      mutualFunds,
      transactions,
      cashPosition,
      stockTransactions,
      behaviorAudit: behavior
    });
  }, [chartMode, periods, stockPortfolio, mutualFunds, transactions, cashPosition, stockTransactions, behavior]);

  // LAZY: hanya scan budget bulanan saat Simulator Aset Bersih benar-benar dibuka
  const budgetDefaults = useMemo(() => {
    if (chartMode !== "netwealth" || !simOpen) {
      return { investTargetAmount: 0, monthIncome: 0 };
    }
    return computeBudgetAndBurnRate({
      transactions,
      categories: [],
      budgets: [],
      budgetConfig
    });
  }, [chartMode, simOpen, transactions, budgetConfig]);

  const defaultSimTarget = useMemo(() => {
    const cur = netWealthSeries.currentNetWealth || 0;
    if (cur < 80000000) return 100000000;
    if (cur < 200000000) return 250000000;
    if (cur < 450000000) return 500000000;
    return Math.ceil((cur * 1.5) / 100000000) * 100000000;
  }, [netWealthSeries.currentNetWealth]);

  const defaultSimMonthly = useMemo(() => {
    if (budgetDefaults.investTargetAmount > 0) return budgetDefaults.investTargetAmount;
    if (budgetDefaults.monthIncome > 0) return Math.round(budgetDefaults.monthIncome * 0.2);
    return 2000000;
  }, [budgetDefaults]);

  const defaultSimReturn = useMemo(() => {
    const x = xirrSeries.latestXirr;
    if (x !== null && Number.isFinite(x)) {
      return Math.max(4, Math.min(25, Math.round(x)));
    }
    return 12;
  }, [xirrSeries.latestXirr]);

  const activeSimTarget = simTarget !== "" ? Number(simTarget) || 0 : defaultSimTarget;
  const activeSimMonthly = simMonthly !== "" ? Number(simMonthly) || 0 : defaultSimMonthly;
  const activeSimReturn = simReturnPct !== "" ? Number(simReturnPct) || 0 : defaultSimReturn;

  const netWealthProjection = useMemo(() => {
    if (!simOpen || chartMode !== "netwealth") return null;
    const latestKey = netWealthSeries.keys[netWealthSeries.keys.length - 1] || "";
    return computeNetWealthProjection({
      currentNetWealth: netWealthSeries.currentNetWealth,
      targetNetWealth: activeSimTarget,
      monthlyContribution: activeSimMonthly,
      annualReturnPct: activeSimReturn,
      latestPeriodKey: latestKey
    });
  }, [
    simOpen,
    chartMode,
    netWealthSeries,
    activeSimTarget,
    activeSimMonthly,
    activeSimReturn
  ]);

  const chartBaseSeries = useMemo(() => {
    const labels = [];
    const modalSeries = [];
    const totalSeries = [];
    periods.forEach((p) => {
      const s = computePeriodPortfolioSummary(stockPortfolio, p.key, mutualFunds);
      labels.push(p.label);
      modalSeries.push(s.totalModal);
      totalSeries.push(s.totalAset);
    });
    return { labels, modalSeries, totalSeries };
  }, [periods, stockPortfolio, mutualFunds]);


  // Multi-Mode Portfolio Chart (Nilai Rp | XIRR % | Gabungan Dual-Axis)
  useEffect(() => {
    if (!chartCanvasRef.current) return;
    const isLight = theme === "light";
    const textColor = isLight ? "#71717a" : "#a1a1aa";
    const gridColor = isLight ? "rgba(0,0,0,0.05)" : "rgba(255,255,255,0.06)";
    const primaryLine = isLight ? "#059669" : "#10b981";
    const primaryFill = isLight ? "rgba(5,150,105,0.11)" : "rgba(16,185,129,0.14)";
    const xirrColor = isLight ? "#0284c7" : "#38bdf8";
    const xirrFill = isLight ? "rgba(2,132,199,0.09)" : "rgba(56,189,248,0.11)";

    const { labels, modalSeries, totalSeries } = chartBaseSeries;
    const xirrValues = xirrSeries.values;

    // Auto-fit Value Y-axis so Modal vs Nilai Pasar separation is readable
    const allValPts = [...totalSeries, ...modalSeries].filter((v) => Number.isFinite(v) && v > 0);
    const valMinRaw = allValPts.length ? Math.min(...allValPts) : 0;
    const valMaxRaw = allValPts.length ? Math.max(...allValPts) : 0;
    const valSpan = Math.max(valMaxRaw - valMinRaw, valMaxRaw * 0.08, 1000000);
    const yValMin = valMinRaw > valSpan * 1.4 ? Math.max(0, Math.floor((valMinRaw - valSpan * 0.2) / 1000000) * 1000000) : 0;
    const yValMax = valMaxRaw > 0 ? Math.ceil((valMaxRaw + valSpan * 0.12) / 1000000) * 1000000 : undefined;

    // Smart XIRR Y-axis padding (protects curve readability if an outlier exists)
    const validXirrs = xirrValues.filter((v) => v !== null && Number.isFinite(v));
    const sortedXirrs = [...validXirrs].sort((a, b) => a - b);
    const xirrCore = sortedXirrs.length >= 6 ? sortedXirrs.slice(0, -1) : sortedXirrs;
    const xirrMinCore = xirrCore.length ? Math.min(0, ...xirrCore) : -20;
    const xirrMaxCore = xirrCore.length ? Math.max(10, ...xirrCore) : 30;
    const xirrActualMax = validXirrs.length ? Math.max(...validXirrs) : 30;
    const xirrSuggestedMax =
      xirrActualMax > 100 && xirrMaxCore < 60
        ? Math.ceil((xirrMaxCore + 15) / 10) * 10
        : Math.ceil((xirrActualMax + 8) / 10) * 10;
    const xirrSuggestedMin = Math.floor((xirrMinCore - 8) / 10) * 10;

    let datasets = [];
    let scales = {
      x: {
        ticks: { color: textColor, font: { size: 11 }, maxRotation: 0, autoSkip: true },
        grid: { display: false }
      }
    };

    let chartLabels = labels;

    if (chartMode === "netwealth") {
      const nw = netWealthSeries;
      chartLabels = [...nw.labels];
      const nwData = [...nw.netWealthSeries];
      const invData = [...nw.investSeries];
      let projData = [];

      if (netWealthProjection && netWealthProjection.points.length > 0 && nwData.length > 0) {
        const lastHistVal = nwData[nwData.length - 1];
        projData = new Array(nwData.length - 1).fill(null);
        projData.push(lastHistVal);

        netWealthProjection.points.forEach((p) => {
          chartLabels.push(p.label);
          nwData.push(null);
          invData.push(null);
          projData.push(p.value);
        });
      }

      const allNwPts = [...nwData, ...invData, ...projData].filter(
        (v) => v !== null && Number.isFinite(v)
      );
      const nwMinRaw = allNwPts.length ? Math.min(...allNwPts) : 0;
      const nwMaxRaw = allNwPts.length ? Math.max(...allNwPts) : 0;
      const nwSpan = Math.max(nwMaxRaw - nwMinRaw, Math.abs(nwMaxRaw) * 0.1, 1000000);
      const yNwMin =
        nwMinRaw > nwSpan * 1.4
          ? Math.max(0, Math.floor((nwMinRaw - nwSpan * 0.2) / 1000000) * 1000000)
          : Math.min(0, Math.floor((nwMinRaw - nwSpan * 0.1) / 1000000) * 1000000);
      const yNwMax =
        nwMaxRaw > 0 ? Math.ceil((nwMaxRaw + nwSpan * 0.12) / 1000000) * 1000000 : undefined;

      datasets = [
        {
          label: "Aset Bersih (Kas + Investasi)",
          data: nwData,
          borderColor: primaryLine,
          backgroundColor: primaryFill,
          borderWidth: 2.2,
          pointRadius: 3,
          fill: true,
          tension: 0.25
        },
        {
          label: "Portofolio Investasi",
          data: invData,
          borderColor: "#71717a",
          borderWidth: 1.4,
          borderDash: [4, 4],
          pointRadius: 1.5,
          fill: false,
          tension: 0.25
        }
      ];

      if (projData.length > 0) {
        datasets.push({
          label: `Proyeksi Target (${activeSimReturn}%/thn)`,
          data: projData,
          borderColor: xirrColor,
          borderWidth: 2,
          borderDash: [5, 4],
          pointRadius: 2.5,
          spanGaps: false,
          fill: false,
          tension: 0.25
        });
      }

      scales.y = {
        min: yNwMin,
        suggestedMax: yNwMax,
        ticks: {
          color: textColor,
          font: { size: 11 },
          callback: (v) => formatCompactRp(v)
        },
        grid: { color: gridColor }
      };
    } else if (chartMode === "xirr") {
      datasets = [
        {
          label: "XIRR (% p.a.)",
          data: xirrValues,
          borderColor: xirrColor,
          backgroundColor: xirrFill,
          borderWidth: 2,
          pointRadius: 3,
          spanGaps: true,
          fill: true,
          tension: 0.25
        },
        {
          label: "0% Baseline",
          data: labels.map(() => 0),
          borderColor: "#52525b",
          borderWidth: 1,
          borderDash: [3, 3],
          pointRadius: 0,
          fill: false
        }
      ];
      scales.y = {
        suggestedMin: xirrSuggestedMin,
        suggestedMax: xirrSuggestedMax,
        ticks: {
          color: textColor,
          font: { size: 11 },
          callback: (v) => `${v}%`
        },
        grid: { color: gridColor }
      };
    } else if (chartMode === "combo") {
      datasets = [
        {
          label: "Nilai Pasar (Rp)",
          data: totalSeries,
          yAxisID: "y",
          borderColor: primaryLine,
          backgroundColor: primaryFill,
          borderWidth: 2,
          pointRadius: 2.5,
          fill: true,
          tension: 0.25
        },
        {
          label: "Modal (Rp)",
          data: modalSeries,
          yAxisID: "y",
          borderColor: "#71717a",
          borderWidth: 1.3,
          borderDash: [4, 4],
          pointRadius: 1.5,
          fill: false,
          tension: 0.25
        },
        {
          label: "XIRR (%)",
          data: xirrValues,
          yAxisID: "y1",
          borderColor: xirrColor,
          borderWidth: 2,
          pointRadius: 2.5,
          spanGaps: true,
          fill: false,
          tension: 0.25
        }
      ];
      scales.y = {
        position: "left",
        min: yValMin,
        suggestedMax: yValMax,
        ticks: {
          color: textColor,
          font: { size: 11 },
          callback: (v) => formatCompactRp(v)
        },
        grid: { color: gridColor }
      };
      scales.y1 = {
        position: "right",
        suggestedMin: xirrSuggestedMin,
        suggestedMax: xirrSuggestedMax,
        ticks: {
          color: xirrColor,
          font: { size: 11 },
          callback: (v) => `${v}%`
        },
        grid: { drawOnChartArea: false }
      };
    } else {
      datasets = [
        {
          label: "Nilai Pasar (Saham + RD + Obligasi)",
          data: totalSeries,
          borderColor: primaryLine,
          backgroundColor: primaryFill,
          borderWidth: 2,
          pointRadius: 3,
          fill: true,
          tension: 0.25
        },
        {
          label: "Modal",
          data: modalSeries,
          borderColor: "#71717a",
          borderWidth: 1.5,
          borderDash: [4, 4],
          pointRadius: 2,
          fill: false,
          tension: 0.25
        }
      ];
      scales.y = {
        min: yValMin,
        suggestedMax: yValMax,
        ticks: {
          color: textColor,
          font: { size: 11 },
          callback: (v) => formatCompactRp(v)
        },
        grid: { color: gridColor }
      };
    }

    if (chartRef.current) chartRef.current.destroy();
    chartRef.current = new Chart(chartCanvasRef.current, {
      type: "line",
      data: { labels: chartLabels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            align: "end",
            labels: { color: textColor, boxWidth: 12, font: { size: 11 } }
          }
        },
        scales
      }
    });

    return () => {
      if (chartRef.current) chartRef.current.destroy();
    };
  }, [chartBaseSeries, xirrSeries, netWealthSeries, netWealthProjection, activeSimReturn, chartMode, theme]);


  async function handleSoaFileChange(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;

    setSoaParsing(true);
    setSoaPreviews([]);
    const parsedBatch = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const lower = file.name.toLowerCase();
        const hint = files.length === 1 ? soaPeriodInput : "";

        if (lower.endsWith(".json")) {
          const parsed = JSON.parse(await file.text());
          const period = hint.trim() || parsed.period_str || "Periode Baru";
          parsedBatch.push({
            fileName: file.name,
            broker: "STOCKBIT",
            parserEngine: "JSON",
            period_str: period,
            summary: parsed.summary || {
              total_modal: parsed.portfolioRows?.[0]?.total_modal || 0,
              total_aset: parsed.portfolioRows?.[0]?.total_aset || 0,
              total_unrealized_rp: parsed.portfolioRows?.[0]?.total_unrealized_rp || 0,
              equity_nab: parsed.portfolioRows?.[0]?.equity_nab || 0
            },
            crosscheck: null,
            spilloverSkippedCount: 0,
            portfolioRows: parsed.portfolioRows || [],
            transactionRows: parsed.transactionRows || [],
            cashflowRows: parsed.cashflowRows || []
          });
        } else {
          setSoaStatus(`Membaca ${i + 1}/${files.length}: ${file.name}...`);
          const { text } = await extractTextFromUploadedFile(file, (msg) =>
            setSoaStatus(`[${i + 1}/${files.length}] ${msg}`)
          );
          const result = await parseInvestmentSoaWithAI(
            text,
            hint,
            stockPortfolio,
            (msg) => setSoaStatus(`[${i + 1}/${files.length}] ${msg}`),
            { demoMode }
          );
          parsedBatch.push({ ...result, fileName: file.name });
        }
      }

      parsedBatch.sort((a, b) =>
        getCanonicalPeriodKey(a.period_str).localeCompare(getCanonicalPeriodKey(b.period_str))
      );

      setSoaPreviews(parsedBatch);
      if (parsedBatch.length === 1) {
        setSoaPeriodInput(parsedBatch[0].period_str);
        const r = parsedBatch[0];
        const spillNote = r.spilloverSkippedCount
          ? ` · ${r.spilloverSkippedCount} trx T+2 bulan lalu difilter`
          : "";
        setSoaStatus(
          r.isTaxReport
            ? `Tax Report ${r.taxYear} (${r.taxDividends?.length || 0} dividen = ${formatRp(r.reportedDividendTotal)}) siap dicocokkan`
            : r.broker === "BIBIT"
            ? `Bibit SOA (${r.period_str}) via ${r.parserEngine}: ${r.portfolioRows.length} reksa dana (saham anti-double)`
            : `Stockbit SOA (${r.period_str}) via ${r.parserEngine}: ${r.portfolioRows.length} posisi · ${r.transactionRows.length} aktivitas${spillNote}`
        );
      } else {
        const totalTrx = parsedBatch.reduce((a, b) => a + (b.transactionRows?.length || 0), 0);
        const totalSpill = parsedBatch.reduce((a, b) => a + (b.spilloverSkippedCount || 0), 0);
        setSoaStatus(
          `${parsedBatch.length} file SOA siap direkonsiliasi · ${totalTrx} aktivitas${
            totalSpill ? ` (${totalSpill} duplikat T+2 difilter)` : ""
          }`
        );
      }
    } catch (err) {
      setSoaStatus(err.message);
      showToast(err.message, "error");
    } finally {
      setSoaParsing(false);
      e.target.value = "";
    }
  }

  function removeBatchItem(batchIdx) {
    setSoaPreviews((prev) => prev.filter((_, i) => i !== batchIdx));
  }

  function removeSingleHolding(rowIdx) {
    setSoaPreviews((prev) => {
      if (!prev.length) return prev;
      const first = {
        ...prev[0],
        portfolioRows: prev[0].portfolioRows.filter((_, i) => i !== rowIdx)
      };
      return [first, ...prev.slice(1)];
    });
  }

  async function handleSaveSoaPreviews() {
    if (!soaPreviews.length) return;
    setSoaSaving(true);
    try {
      const payloads = soaPreviews.map((item) => {
        if (item.isTaxReport) {
          return {
            broker: "STOCKBIT_TAX_REPORT",
            isTaxReport: true,
            period_str: item.period_str,
            portfolioRows: [],
            transactionRows: item.transactionRows || [],
            cashflowRows: []
          };
        }
        const periodStr =
          soaPreviews.length === 1
            ? soaPeriodInput.trim() || item.period_str
            : item.period_str;
        return {
          broker: item.broker || "STOCKBIT",
          period_str: periodStr,
          portfolioRows: item.portfolioRows.map((r) => ({ ...r, period_str: periodStr })),
          transactionRows: item.transactionRows.map((r) => ({ ...r, period_str: periodStr })),
          cashflowRows: item.cashflowRows.map((r) => ({ ...r, period_str: periodStr }))
        };
      });

      if (payloads.length === 1) {
        await onUpsertStockPeriod(payloads[0]);
      } else if (onUpsertStockPeriodsBatch) {
        await onUpsertStockPeriodsBatch(payloads, (msg) => setSoaStatus(msg));
      } else {
        for (const p of payloads) {
          await onUpsertStockPeriod(p);
        }
      }

      // Reconcile Cash RDN from latest uploaded Stockbit SOA if enabled
      if (syncRdnFromSoa && onReconcileCashRdn) {
        const latestStockbit = [...soaPreviews]
          .reverse()
          .find(
            (item) =>
              item.broker === "STOCKBIT" &&
              item.headerMeta &&
              (item.headerMeta.cashAvail > 0 || item.headerMeta.cashInvestor > 0)
          );
        if (latestStockbit) {
          const rdnVal = Math.round(
            latestStockbit.headerMeta.cashAvail || latestStockbit.headerMeta.cashInvestor || 0
          );
          if (rdnVal >= 0) {
            await onReconcileCashRdn(
              rdnVal,
              `Anchor SOA ${latestStockbit.period_str}`,
              latestStockbit.canonical_key || ""
            );
          }
        }
      }

      const lastSaved = payloads[payloads.length - 1];
      setSoaPreviews([]);
      setSoaStatus("");
      setSoaDrawerOpen(false);
      if (lastSaved?.period_str && !lastSaved?.isTaxReport) {
        setSelectedPeriodKey(getCanonicalPeriodKey(lastSaved.period_str));
      }
    } finally {
      setSoaSaving(false);
    }
  }

  const singlePreview = soaPreviews.length === 1 ? soaPreviews[0] : null;
  const singleTaxCrosscheck = useMemo(() => {
    if (!singlePreview?.isTaxReport) return null;
    return crossCheckTaxReportDividends(singlePreview, normalizedEvents.dividends);
  }, [singlePreview, normalizedEvents.dividends]);

  return (
    <section className="page-section ed-canvas">
      {/* QUIET BORDERLESS CONTROL ROW */}
      <div className="ed-bar">
        <div className="ed-bar-left">
          <select
            className="ed-period-select"
            value={activePeriodKey}
            onChange={(e) => setSelectedPeriodKey(e.target.value)}
            aria-label="Periode Portofolio"
          >
            {periods
              .slice()
              .reverse()
              .map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                  {p.isLive ? " (Live)" : ""}
                </option>
              ))}
          </select>
          {periodData.isLivePeriod && (
            <span className="ed-live-tag">
              <i className="ed-live-dot" /> Live
            </span>
          )}
        </div>

        <div className="ed-bar-actions">
          <button
            type="button"
            className={`ed-action-link ${soaDrawerOpen ? "active" : ""}`}
            onClick={() => setSoaDrawerOpen((o) => !o)}
          >
            <FileUp size={13} />
            <span>Upload SOA</span>
          </button>
        </div>
      </div>

      {/* BORDERLESS MULTI-PDF SOA UPLOAD DRAWER */}
      {soaDrawerOpen && (
        <div className="ed-drawer">
          <div className="card-header">
            <h3>Upload SOA Stockbit / Bibit atau Tax Report Stockbit</h3>
          </div>
          <div className="grid-1-1">
            <div className="form-group">
              <label htmlFor="soaPeriodInput">
                Periode (opsional — otomatis terdeteksi dari PDF)
              </label>
              <input
                id="soaPeriodInput"
                type="text"
                value={soaPeriodInput}
                onChange={(e) => setSoaPeriodInput(e.target.value)}
                placeholder="Contoh: November 2026"
              />
              {soaStatus && <div className="muted mt-2">{soaStatus}</div>}
            </div>

            <label className="upload-dropzone">
              <Upload size={18} />
              <span>
                <strong>
                  {soaParsing ? "Memproses PDF SOA..." : "Pilih 1 atau Banyak PDF SOA"}
                </strong>
                <div className="muted">
                  Mengunci nilai akhir bulan resmi & menjaga data TC tetap utama
                </div>
              </span>
              <input
                type="file"
                accept=".pdf,.json"
                multiple
                onChange={handleSoaFileChange}
                disabled={soaParsing || soaSaving}
                className="hidden"
              />
            </label>
          </div>

          {soaPreviews.length > 1 && (
            <div className="mt-2">
              <div className="card-header">
                <span className="muted">
                  <strong>{soaPreviews.length} periode</strong> siap direkonsiliasi
                </span>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setSoaPreviews([])}
                    disabled={soaSaving}
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSaveSoaPreviews}
                    disabled={soaSaving}
                  >
                    <Check size={14} />
                    <span>{soaSaving ? "Menyimpan..." : `Simpan ${soaPreviews.length} Periode`}</span>
                  </button>
                </div>
              </div>

              <div className="table-responsive max-h-300">
                <table className="data-table ed-table">
                  <thead>
                    <tr>
                      <th>Sumber</th>
                      <th>Periode</th>
                      <th className="text-right">Posisi</th>
                      <th className="text-right">Aktivitas</th>
                      <th className="text-right">Nilai Pasar</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {soaPreviews.map((item, idx) => {
                      const batchTaxCk = item.isTaxReport
                        ? crossCheckTaxReportDividends(item, normalizedEvents.dividends)
                        : null;
                      return (
                      <tr key={`${item.fileName}-${idx}`}>
                        <td>
                          <span className="mono-badge">{item.isTaxReport ? "TAX REPORT" : item.broker}</span>{" "}
                          <span className="muted">{item.parserEngine}</span>
                        </td>
                        <td>
                          <strong>{item.isTaxReport ? `Tahun Pajak ${item.taxYear}` : item.period_str}</strong>
                        </td>
                        <td className="text-right num-cell">{item.isTaxReport ? `${item.taxDividends?.length || 0} div` : item.portfolioRows.length}</td>
                        <td className="text-right num-cell">
                          {batchTaxCk ? (
                            <span className={batchTaxCk.missingCount > 0 ? "text-warning" : "text-success"}>
                              {batchTaxCk.matchedCount}/{batchTaxCk.rows.length} cocok
                            </span>
                          ) : (
                            <>
                              {item.transactionRows.length}
                              {item.spilloverSkippedCount > 0 && (
                                <span className="muted"> (−{item.spilloverSkippedCount} T+2)</span>
                              )}
                            </>
                          )}
                        </td>
                        <td className="text-right num-cell">
                          {batchTaxCk ? (
                            <span>
                              <strong>{formatCompactRp(batchTaxCk.officialTotal)}</strong>{" "}
                              <span className="muted">(DB {formatCompactRp(batchTaxCk.dbTotalYear)})</span>
                            </span>
                          ) : (
                            <strong>{formatRp(item.summary.total_aset)}</strong>
                          )}
                        </td>
                        <td className="text-center">
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            onClick={() => removeBatchItem(idx)}
                            disabled={soaSaving}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {singlePreview && (
            <div className="mt-2">
              {singlePreview.broker === "BIBIT" && singlePreview.crosscheck && (
                <div
                  className={`crosscheck-box ${
                    singlePreview.crosscheck.status === "MATCH"
                      ? "cc-match"
                      : singlePreview.crosscheck.status === "MISMATCH"
                      ? "cc-warn"
                      : "cc-info"
                  }`}
                >
                  <div className="cc-top">
                    {singlePreview.crosscheck.status === "MATCH" ? (
                      <ShieldCheck size={15} className="text-success" />
                    ) : (
                      <AlertTriangle size={15} className="text-warning" />
                    )}
                    <strong>
                      Crosscheck Saham Bibit vs Stockbit (
                      {soaPeriodInput || singlePreview.period_str})
                    </strong>
                  </div>
                  <div className="muted">
                    Saham di SOA Bibit:{" "}
                    <strong>{formatRp(singlePreview.crosscheck.bibitReportedStockValue)}</strong> (
                    {singlePreview.crosscheck.bibitReportedSymbols.length} emiten, otomatis
                    diabaikan anti-double) · Saham Stockbit tersimpan:{" "}
                    <strong>{formatRp(singlePreview.crosscheck.stockbitSavedValue)}</strong>
                    {singlePreview.crosscheck.status === "MATCH" && " · Cocok (Selisih Rp 0)"}
                    {singlePreview.crosscheck.status === "MISMATCH" &&
                      ` · Selisih ${formatRp(singlePreview.crosscheck.diff)}`}
                    {singlePreview.crosscheck.status === "NO_STOCKBIT_PERIOD" &&
                      " · SOA Stockbit periode ini belum diupload"}
                  </div>
                </div>
              )}

              <div className="card-header mt-2">
                <span className="muted">
                  <span className="mono-badge">{singlePreview.isTaxReport ? "TAX REPORT" : singlePreview.broker}</span>{" "}
                  <strong>{soaPeriodInput || singlePreview.period_str}</strong>
                  {singlePreview.isTaxReport ? (
                    <>
                      {" "}· Dividen Resmi: <strong>{formatRp(singlePreview.reportedDividendTotal)}</strong>
                      {singleTaxCrosscheck && (
                        <>
                          {" "}· Di DB {singleTaxCrosscheck.taxYear}:{" "}
                          <strong>{formatRp(singleTaxCrosscheck.dbTotalYear)}</strong>{" "}
                          ({singleTaxCrosscheck.deltaRp === 0
                            ? "Cocok 100%"
                            : singleTaxCrosscheck.missingCount > 0
                            ? `${singleTaxCrosscheck.missingCount} belum masuk DB`
                            : `Selisih ${formatRp(singleTaxCrosscheck.deltaRp)}`})
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {" "}· Nilai:{" "}
                      <strong>{formatRp(singlePreview.summary.total_aset)}</strong>
                      {singlePreview.transactionRows.length > 0 &&
                        ` · ${singlePreview.transactionRows.length} aktivitas pelengkap`}
                    </>
                  )}
                  {singlePreview.broker === "STOCKBIT" &&
                    singlePreview.headerMeta &&
                    (singlePreview.headerMeta.cashAvail > 0 ||
                      singlePreview.headerMeta.cashInvestor > 0) && (
                      <label className="rdn-sync-check">
                        <input
                          type="checkbox"
                          className="row-check"
                          checked={syncRdnFromSoa}
                          onChange={(e) => setSyncRdnFromSoa(e.target.checked)}
                        />
                        <span>
                          Update Cash RDN ({formatRp(singlePreview.headerMeta.cashAvail || singlePreview.headerMeta.cashInvestor)})
                        </span>
                      </label>
                    )}
                </span>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setSoaPreviews([])}
                    disabled={soaSaving}
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSaveSoaPreviews}
                    disabled={soaSaving}
                  >
                    <Check size={14} />
                    <span>
                      {soaSaving
                        ? "Menyimpan..."
                        : singlePreview.isTaxReport
                        ? `Tambahkan Dividen Kurang (${singleTaxCrosscheck?.missingCount || 0})`
                        : "Rekonsiliasi & Simpan"}
                    </span>
                  </button>
                </div>
              </div>

              {singlePreview.isTaxReport && singleTaxCrosscheck ? (
                <div className="table-responsive max-h-300">
                  <table className="data-table ed-table">
                    <thead>
                      <tr>
                        <th>Tanggal Bayar</th>
                        <th>Emiten</th>
                        <th className="text-right">Lembar</th>
                        <th className="text-right">Net Dividen</th>
                        <th className="text-center">Status di Database</th>
                      </tr>
                    </thead>
                    <tbody>
                      {singleTaxCrosscheck.rows.map((tr) => (
                        <tr key={tr.ref_no}>
                          <td className="num-cell">{tr.date_str}</td>
                          <td><strong>{tr.symbol}</strong></td>
                          <td className="text-right num-cell">{tr.qty.toLocaleString("id-ID")}</td>
                          <td className="text-right num-cell text-success">
                            +{formatRpWhole(tr.amount)}
                          </td>
                          <td className="text-center">
                            <span className={`rule-pill ${tr.status === "MATCHED" ? "rule-ok" : "rule-warn"}`}>
                              {tr.status === "MATCHED" ? "Cocok di DB" : "Belum Ada"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="table-responsive max-h-300">
                <table className="data-table ed-table">
                  <thead>
                    <tr>
                      <th>Instrumen</th>
                      <th className="text-right">
                        {singlePreview.broker === "BIBIT" ? "Unit" : "Qty / Unit"}
                      </th>
                      <th className="text-right">Avg</th>
                      <th className="text-right">Last</th>
                      <th className="text-right">Modal</th>
                      <th className="text-right">Market Value</th>
                      <th className="text-right">P/L</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {singlePreview.portfolioRows.map((r, idx) => (
                      <tr key={`${r.symbol}-${idx}`}>
                        <td>
                          <strong>{r.display_name || r.symbol}</strong>
                        </td>
                        <td className="text-right num-cell">
                          {Number(r.qty || 0).toLocaleString("id-ID", {
                            maximumFractionDigits: 4
                          })}
                        </td>
                        <td className="text-right num-cell">
                          {Number(r.avg_price || 0).toLocaleString("id-ID", {
                            maximumFractionDigits: 2
                          })}
                        </td>
                        <td className="text-right num-cell">
                          {Number(r.last_price || 0).toLocaleString("id-ID", {
                            maximumFractionDigits: 2
                          })}
                        </td>
                        <td className="text-right num-cell muted">{formatRpWhole(r.buy_value)}</td>
                        <td className="text-right num-cell">
                          <strong>{formatRpWhole(r.market_value)}</strong>
                        </td>
                        <td
                          className={`text-right num-cell ${
                            r.unrealized_rp >= 0 ? "text-success" : "text-danger"
                          }`}
                        >
                          {formatRpWhole(r.unrealized_rp)} ({Number(r.unrealized_pct || 0).toFixed(2)}%)
                        </td>
                        <td className="text-center">
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            onClick={() => removeSingleHolding(idx)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* OPEN 4-COLUMN PORTFOLIO LEDGER (ZERO BOXES) */}
      <div className="ed-ledger">
        <div className="ed-metric">
          <div className="ed-metric-top">
            <span className="ed-lbl">Total Investasi</span>
          </div>
          <div className="ed-val num-cell">{formatRpWhole(periodData.totalAset)}</div>
          <div className="ed-sub num-cell">Modal {formatCompactRp(periodData.totalModal)}</div>
        </div>

        <div className="ed-metric">
          <div className="ed-metric-top">
            <span className="ed-lbl">Saham</span>
          </div>
          <div className="ed-val num-cell">{formatRpWhole(periodData.stockAset)}</div>
          <div className="ed-sub num-cell">{periodData.stockHoldings.length} emiten</div>
        </div>

        <div className="ed-metric">
          <div className="ed-metric-top">
            <span className="ed-lbl">
              {periodData.bondAset > 0 ? "Defensif" : "Reksa Dana"}
            </span>
          </div>
          <div className="ed-val num-cell">{formatRpWhole(periodData.defensiveAset)}</div>
          <div className="ed-sub num-cell">
            {periodData.mfHoldings.length} RD
            {periodData.bondHoldings.length > 0 ? ` · ${periodData.bondHoldings.length} FR` : ""} ·{" "}
            {rules.defensivePct.toFixed(1)}%
          </div>
        </div>

        <div className="ed-metric">
          <div className="ed-metric-top">
            <span className="ed-lbl">Unrealized P/L</span>
            {xirrSeries.latestXirr !== null && (
              <span className="ed-lbl-muted num-cell">
                XIRR {xirrSeries.latestXirr >= 0 ? "+" : ""}
                {xirrSeries.latestXirr.toFixed(1)}%
              </span>
            )}
          </div>
          <div
            className={`ed-val num-cell ${
              periodData.totalUnrealized >= 0 ? "text-success" : "text-danger"
            }`}
          >
            {periodData.totalUnrealized >= 0 ? "+" : ""}
            {formatRpWhole(periodData.totalUnrealized)}
          </div>
          <div
            className={`ed-sub num-cell ${
              periodData.totalUnrealized >= 0 ? "text-success" : "text-danger"
            }`}
          >
            {periodData.totalUnrealized >= 0 ? "+" : ""}
            {periodData.pctTotal}%
          </div>
        </div>
      </div>

      {/* ATTRIBUTION STRIP: MODAL VS RETURN MURNI */}
      <div className="pf-attribution-strip num-cell" aria-label="Pemisahan Modal vs Hasil Investasi">
        <div className="pf-attr-item">
          <span className="muted">Modal Disetor</span>
          <strong>{formatCompactRp(periodData.totalModal)}</strong>
        </div>
        <div className="pf-attr-item">
          <span className="muted">Est. Realized</span>
          <strong className={behavior.totalRealizedRp >= 0 ? "text-success" : "text-danger"}>
            {behavior.totalRealizedRp >= 0 ? "+" : ""}
            {formatCompactRp(behavior.totalRealizedRp)}
          </strong>
        </div>
        <div className="pf-attr-item">
          <span className="muted">Dividen &amp; Kupon</span>
          <strong className="text-success">
            +{formatCompactRp(behavior.totalPassiveIncome)}
          </strong>
        </div>
        <div className="pf-attr-item">
          <span className="muted">Win Rate</span>
          <strong>
            {behavior.totalWins + behavior.totalLosses > 0
              ? `${behavior.winRatePct.toFixed(0)}% (${behavior.totalWins}W/${behavior.totalLosses}L)`
              : "—"}
          </strong>
        </div>
        <div className="pf-attr-item">
          <span className="muted">Fee &amp; Denda</span>
          <strong className={behavior.totalPenalties > 0 ? "text-danger" : ""}>
            -{formatCompactRp(behavior.totalFees + behavior.totalPenalties)}
          </strong>
        </div>
      </div>

      {/* OPEN CHART SECTION (DIRECTLY ON CANVAS) */}
      <div className="ed-section">
        <div className="ed-sec-head">
          <div className="ed-sec-title">
            <h3>Performa</h3>
            {xirrSeries.latestXirr !== null && (
              <span
                className={`ed-sec-sum num-cell ${
                  xirrSeries.latestXirr >= 0 ? "text-success" : "text-danger"
                }`}
              >
                {xirrSeries.latestXirr >= 0 ? "+" : ""}
                {xirrSeries.latestXirr.toFixed(1)}% p.a.
              </span>
            )}
          </div>

          <div className="ed-sec-tools">
            <button
              type="button"
              className={`ed-tab-txt ${chartMode === "value" ? "active" : ""}`}
              onClick={() => setChartMode("value")}
            >
              Nilai
            </button>
            <button
              type="button"
              className={`ed-tab-txt ${chartMode === "xirr" ? "active" : ""}`}
              onClick={() => setChartMode("xirr")}
            >
              XIRR
            </button>
            <button
              type="button"
              className={`ed-tab-txt ${chartMode === "combo" ? "active" : ""}`}
              onClick={() => setChartMode("combo")}
            >
              Gabungan
            </button>
            <button
              type="button"
              className={`ed-tab-txt ${chartMode === "netwealth" ? "active" : ""}`}
              onClick={() => setChartMode("netwealth")}
            >
              Aset Bersih
            </button>
            {chartMode === "netwealth" && (
              <>
                <span className="ed-tool-sep" />
                {onOpenDailyNetWorth && (
                  <button
                    type="button"
                    className="ed-text-link"
                    onClick={() => onOpenDailyNetWorth(false)}
                    title="Lihat tabel kenaikan & penurunan Aset Bersih per hari"
                  >
                    <Calendar size={12} />
                    <span>
                      Harian
                      {dailyNetWorthSummary?.today
                        ? ` (${dailyNetWorthSummary.today.pnlPct >= 0 ? "+" : ""}${dailyNetWorthSummary.today.pnlPct.toFixed(1)}%)`
                        : ""}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className={`ed-text-link ${simOpen ? "is-active-sim" : ""}`}
                  onClick={() => setSimOpen((v) => !v)}
                  title="Simulasi target Aset Bersih"
                >
                  <Target size={12} />
                  <span>Simulasi</span>
                </button>
              </>
            )}
          </div>
        </div>
        <p className="pf-chart-caption muted">
          {chartMode === "value"
            ? "Membandingkan nilai pasar portofolio terhadap modal yang Anda setor dari waktu ke waktu."
            : chartMode === "xirr"
            ? "Imbal hasil tahunan efektif (XIRR) yang sudah memisahkan top-up modal dari keuntungan investasi."
            : chartMode === "combo"
            ? "Gabungan pertumbuhan nilai aset (Rp) dan laju efisiensi return tahunan (XIRR %)."
            : "Rekam jejak total kekayaan bersih (Kas + RDN + Portofolio - Utang CC) & proyeksi target."}
        </p>

        {chartMode === "netwealth" && simOpen && (
          <div className="nw-sim-strip">
            <label className="nw-sim-field">
              <span>Target Aset Bersih</span>
              <input
                type="number"
                step="1000000"
                min="0"
                className="num-cell"
                value={simTarget !== "" ? simTarget : defaultSimTarget}
                onChange={(e) => setSimTarget(e.target.value)}
              />
            </label>
            <label className="nw-sim-field">
              <span>Setor / Bulan</span>
              <input
                type="number"
                step="100000"
                min="0"
                className="num-cell"
                value={simMonthly !== "" ? simMonthly : defaultSimMonthly}
                onChange={(e) => setSimMonthly(e.target.value)}
              />
            </label>
            <label className="nw-sim-field nw-sim-field-sm">
              <span>Return %/thn</span>
              <input
                type="number"
                step="1"
                min="-20"
                max="50"
                className="num-cell"
                value={simReturnPct !== "" ? simReturnPct : defaultSimReturn}
                onChange={(e) => setSimReturnPct(e.target.value)}
              />
            </label>
            <div className="nw-sim-result num-cell">
              <span className="muted">Estimasi Tercapai</span>
              <strong className={netWealthProjection?.reached ? "text-success" : "text-warning"}>
                {netWealthProjection?.alreadyReached
                  ? "Sudah Tercapai!"
                  : netWealthProjection?.reached
                  ? `${netWealthProjection.targetLabel} (${netWealthProjection.monthsToTarget} bln)`
                  : "> 20 tahun"}
              </strong>
            </div>
          </div>
        )}

        <div className="chart-wrapper">
          <canvas ref={chartCanvasRef} />
        </div>
      </div>

      {/* OPEN KOMPOSISI TABLE (ZERO BOXES) */}
      <div className="ed-section">
        <div className="ed-sec-head">
          <div className="ed-sec-title">
            <h3>Komposisi</h3>
            <span className="ed-lbl-muted">{activePeriodLabel}</span>
          </div>
          <div className="ed-sec-tools">
            <button
              type="button"
              className={`ed-tab-txt ${assetFilter === "ALL" ? "active" : ""}`}
              onClick={() => setAssetFilter("ALL")}
            >
              Semua ({periodData.holdings.length})
            </button>
            <button
              type="button"
              className={`ed-tab-txt ${assetFilter === "STOCK" ? "active" : ""}`}
              onClick={() => setAssetFilter("STOCK")}
            >
              Saham ({periodData.stockHoldings.length})
            </button>
            <button
              type="button"
              className={`ed-tab-txt ${assetFilter === "MUTUAL_FUND" ? "active" : ""}`}
              onClick={() => setAssetFilter("MUTUAL_FUND")}
            >
              RD ({periodData.mfHoldings.length})
            </button>
            {periodData.bondHoldings.length > 0 && (
              <button
                type="button"
                className={`ed-tab-txt ${assetFilter === "BOND" ? "active" : ""}`}
                onClick={() => setAssetFilter("BOND")}
              >
                Obligasi ({periodData.bondHoldings.length})
              </button>
            )}
          </div>
        </div>

        <div className="table-responsive pf-desktop-table">
          <table className="data-table ed-table ed-table-sticky">
            <thead>
              <tr>
                <th>Instrumen</th>
                <th>Kelas</th>
                <th className="text-right">Bobot</th>
                <th className="text-right">Qty / Unit</th>
                <th className="text-right">Avg</th>
                <th className="text-right">Last</th>
                <th className="text-right">Modal</th>
                <th className="text-right">Market Value</th>
                <th className="text-right">Unrealized</th>
                <th className="text-right">Return</th>
              </tr>
            </thead>
            <tbody>
              {!periodData.visibleHoldings.length ? (
                <tr>
                  <td colSpan="10" className="text-center muted">
                    Belum ada data pada filter ini.
                  </td>
                </tr>
              ) : (
                periodData.visibleHoldings.map((r, i) => {
                  const cls = r.unrealized_rp >= 0 ? "text-success" : "text-danger";
                  const isMf = r.assetClass === "MUTUAL_FUND";
                  const isBond = r.assetClass === "BOND";
                  const weightPct =
                    periodData.totalAset > 0 ? (r.market_value / periodData.totalAset) * 100 : 0;

                  return (
                    <tr key={`${r.assetClass}-${r.symbol}-${i}`}>
                      <td>
                        <strong>{r.symbol}</strong>
                      </td>
                        <td>
                          <span className="mono-badge">
                            {isMf ? "RD" : isBond ? "Obligasi" : "Saham"}
                          </span>
                        </td>
                        <td className="text-right num-cell muted">{weightPct.toFixed(1)}%</td>
                        <td className="text-right num-cell">
                          {r.qty.toLocaleString("id-ID", {
                            maximumFractionDigits: isMf ? 4 : 0
                          })}
                        </td>
                        <td className="text-right num-cell">
                          {r.avg_price.toLocaleString("id-ID", {
                            maximumFractionDigits: isMf || isBond ? 2 : 0
                          })}
                        </td>
                        <td className="text-right num-cell">
                          {r.last_price.toLocaleString("id-ID", {
                            maximumFractionDigits: isMf || isBond ? 2 : 0
                          })}
                        </td>
                        <td className="text-right num-cell muted">{formatRpWhole(r.buy_value)}</td>
                        <td className="text-right num-cell">
                          <strong>{formatRpWhole(r.market_value)}</strong>
                        </td>
                        <td className={`text-right num-cell ${cls}`}>
                          {r.unrealized_rp >= 0 ? "+" : ""}
                          {formatRpWhole(r.unrealized_rp)}
                        </td>
                        <td className={`text-right num-cell ${cls}`}>
                          {r.unrealized_pct >= 0 ? "+" : ""}
                          {r.unrealized_pct.toFixed(2)}%
                        </td>
                      </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* MOBILE ZERO-OVERFLOW HOLDINGS CARDS */}
        <div className="pf-mobile-cards">
          {!periodData.visibleHoldings.length ? (
            <div className="ed-empty">Belum ada data pada filter ini.</div>
          ) : (
            periodData.visibleHoldings.map((r, i) => {
              const cls = r.unrealized_rp >= 0 ? "text-success" : "text-danger";
              const isMf = r.assetClass === "MUTUAL_FUND";
              const isBond = r.assetClass === "BOND";
              const weightPct =
                periodData.totalAset > 0 ? (r.market_value / periodData.totalAset) * 100 : 0;
              return (
                <div key={`mob-${r.assetClass}-${r.symbol}-${i}`} className="pf-mobile-card">
                  <div className="pf-mc-top">
                    <div className="pf-mc-title">
                      <strong>{r.symbol}</strong>
                      <span className="mono-badge">
                        {isMf ? "RD" : isBond ? "FR" : "Saham"}
                      </span>
                      <span className="muted num-cell">{weightPct.toFixed(1)}%</span>
                    </div>
                    <strong className="num-cell">{formatRpWhole(r.market_value)}</strong>
                  </div>
                  <div className="pf-mc-mid num-cell muted">
                    <span>
                      Qty {r.qty.toLocaleString("id-ID", { maximumFractionDigits: isMf ? 4 : 0 })}
                    </span>
                    <span>
                      Avg {r.avg_price.toLocaleString("id-ID", { maximumFractionDigits: isMf || isBond ? 2 : 0 })} →{" "}
                      {r.last_price.toLocaleString("id-ID", { maximumFractionDigits: isMf || isBond ? 2 : 0 })}
                    </span>
                  </div>
                  <div className={`pf-mc-bot num-cell ${cls}`}>
                    <span>Modal {formatCompactRp(r.buy_value)}</span>
                    <strong>
                      {r.unrealized_rp >= 0 ? "+" : ""}
                      {formatCompactRp(r.unrealized_rp)} ({r.unrealized_pct >= 0 ? "+" : ""}
                      {r.unrealized_pct.toFixed(2)}%)
                    </strong>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* EXPANDABLE 1: TRADING RULES & REBALANCING GUARDRAILS */}
      <div className="ed-disclosure">
        <button
          type="button"
          className="ed-disclosure-trigger"
          onClick={() => setRulesOpen((o) => !o)}
          aria-expanded={rulesOpen}
        >
          <div className="accordion-left">
            <Scale size={15} className="muted-icon" />
            <span className="accordion-title">Aturan Trading & Rebalancing</span>
            <span className="muted">
              Top-3: {rules.top3Pct.toFixed(1)}% · Defensif: {rules.defensivePct.toFixed(1)}%
            </span>
          </div>
          <div className="accordion-right">
            {rules.alertCount > 0 ? (
              <span className="rule-pill rule-warn">{rules.alertCount} Aksi</span>
            ) : (
              <span className="rule-pill rule-ok">Terkendali</span>
            )}
            {rulesOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>
        </button>

        {rulesOpen && (
          <div className="ed-disclosure-body">
            <div className="meter-grid">
              <div className="ed-meter">
                <div className="meter-top">
                  <span>Top-1 ({rules.top1Symbol})</span>
                  <strong className={`num-cell ${rules.top1Pct > 25 ? "text-warning" : ""}`}>
                    {rules.top1Pct.toFixed(1)}% <span className="muted">/ 25%</span>
                  </strong>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${rules.top1Pct > 25 ? "fill-warn" : ""}`}
                    style={{ width: `${Math.min(100, rules.top1Pct)}%` }}
                  />
                </div>
              </div>

              <div className="ed-meter">
                <div className="meter-top">
                  <span>Konsentrasi Top-3</span>
                  <strong className={`num-cell ${rules.top3Pct > 65 ? "text-warning" : ""}`}>
                    {rules.top3Pct.toFixed(1)}% <span className="muted">/ 65%</span>
                  </strong>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${rules.top3Pct > 65 ? "fill-warn" : ""}`}
                    style={{ width: `${Math.min(100, rules.top3Pct)}%` }}
                  />
                </div>
              </div>

              <div className="ed-meter">
                <div className="meter-top">
                  <span>Bantalan Defensif (RD + FR)</span>
                  <strong
                    className={`num-cell ${
                      rules.defensivePct < 15 ? "text-warning" : "text-success"
                    }`}
                  >
                    {rules.defensivePct.toFixed(1)}% <span className="muted">/ 15–20%</span>
                  </strong>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${
                      rules.defensivePct < 15 ? "fill-warn" : "fill-ok"
                    }`}
                    style={{ width: `${Math.min(100, (rules.defensivePct / 20) * 100)}%` }}
                  />
                </div>
              </div>
            </div>

            {rules.macroAlerts.length > 0 && (
              <div className="insight-stack mt-2">
                {rules.macroAlerts.map((a, i) => (
                  <div key={i} className="insight-row">
                    <AlertTriangle size={14} className="text-warning shrink-0" />
                    <div>
                      <strong>{a.title}</strong> — <span className="muted">{a.detail}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="table-responsive mt-2">
              <table className="data-table ed-table">
                <thead>
                  <tr>
                    <th>Emiten</th>
                    <th>Tier</th>
                    <th className="text-right">Bobot / Cap</th>
                    <th className="text-right">P/L</th>
                    <th>Sinyal</th>
                    <th>Rekomendasi Aturan</th>
                  </tr>
                </thead>
                <tbody>
                  {!rules.holdingSignals.length ? (
                    <tr>
                      <td colSpan="6" className="text-center muted">
                        Belum ada posisi saham pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    rules.holdingSignals.map((s) => (
                      <tr key={s.symbol}>
                        <td>
                          <strong>{s.symbol}</strong>
                          <div className="muted">{s.lots} lot</div>
                        </td>
                        <td className="nowrap muted">{s.tierLabel}</td>
                        <td className="text-right num-cell nowrap">
                          <strong>{s.weightStock.toFixed(1)}%</strong>{" "}
                          <span className="muted">/ {s.maxWeight}%</span>
                        </td>
                        <td
                          className={`text-right num-cell nowrap ${
                            s.unrealizedPct >= 0 ? "text-success" : "text-danger"
                          }`}
                        >
                          {s.unrealizedPct >= 0 ? "+" : ""}
                          {s.unrealizedPct.toFixed(1)}%
                        </td>
                        <td className="nowrap">
                          <span className={getRuleBadgeClass(s.status)}>{s.badge}</span>
                        </td>
                        <td className="rule-action-cell">{s.action}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* EXPANDABLE 2: KEBIASAAN & DISIPLIN TRADING */}
      <div className="ed-disclosure">
        <button
          type="button"
          className="ed-disclosure-trigger"
          onClick={() => setBehOpen((o) => !o)}
          aria-expanded={behOpen}
        >
          <div className="accordion-left">
            <Activity size={15} className="muted-icon" />
            <span className="accordion-title">Kebiasaan &amp; Disiplin Trading</span>
            <span className="muted num-cell">
              {behavior.totalTrades} order · Fee {formatCompactRp(behavior.totalFees)}
              {behavior.totalPenalties > 0 ? ` · Denda ${formatCompactRp(behavior.totalPenalties)}` : ""}
            </span>
          </div>
          <div className="accordion-right">
            {behavior.negativeBehaviorCount > 0 ? (
              <span className="rule-pill rule-warn">{behavior.negativeBehaviorCount} Pola Berisiko</span>
            ) : (
              <span className="rule-pill rule-ok">Disiplin Terjaga</span>
            )}
            {behOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>
        </button>

        {behOpen && (
          <div className="ed-disclosure-body">
            <div className="pf-beh-grid">
              {behavior.behaviorGroups.map((g) => (
                <div key={g.id} className={`pf-beh-card sev-${String(g.severity || "OK").toLowerCase()}`}>
                  <div className="pf-beh-head">
                    <strong>{g.title}</strong>
                    <span className={getRuleBadgeClass(g.severity)}>
                      {g.transactions.length}x
                    </span>
                  </div>
                  <p className="muted">{g.subtitle}</p>
                  {g.transactions.length > 0 && (
                    <div className="pf-beh-meta num-cell">
                      <span>{g.impactLabel}: {formatCompactRp(g.impactRp)}</span>
                      <span className="muted">{g.ruleHint}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* EXPANDABLE 3: IDX AI TRADING DESK */}
      <div className="ed-disclosure">
        <button
          type="button"
          className="ed-disclosure-trigger"
          onClick={() => setDeskOpen((o) => !o)}
          aria-expanded={deskOpen}
        >
          <div className="accordion-left">
            <Scale size={15} className="td-accent-icon" />
            <span className="accordion-title">IDX AI Trading Desk</span>
            <span className="muted">
              Multi-AI Audit · Risk Parity · Screener · Action Plan
            </span>
          </div>
          <div className="accordion-right">
            {onOpenMorningGuard && (
              <span
                role="button"
                tabIndex={0}
                className={"rule-pill mg-inline-chip " + (morningAlertCount > 0 ? "rule-warn" : "rule-ok")}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenMorningGuard();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenMorningGuard();
                  }
                }}
                title="Buka Pengingat Jual & Likuiditas Pagi"
              >
                {morningAlertCount > 0 ? `Guard: ${morningAlertCount} Aksi` : "Morning Guard"}
              </span>
            )}
            {deskVerdictBadge ? (
              <span
                className={
                  "rule-pill " +
                  (deskVerdictBadge.verdict === "GO" ||
                  deskVerdictBadge.verdict === "HOLD" ||
                  String(deskVerdictBadge.verdict || "").startsWith("ADD")
                    ? "rule-profit"
                    : deskVerdictBadge.verdict === "GO SMALLER" ||
                      deskVerdictBadge.verdict === "TRIM"
                    ? "rule-warn"
                    : "rule-danger")
                }
              >
                {deskVerdictBadge.symbol}: {deskVerdictBadge.verdict}
              </span>
            ) : (
              <span className="rule-pill rule-profit">IDX Ready</span>
            )}
            {deskOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>
        </button>

        {deskOpen && (
          <div className="ed-disclosure-body">
            <IdxTradingDeskPanel
              demoMode={demoMode}
              stockHoldings={latestPeriodSummary?.stockHoldings || periodData.stockHoldings}
              latestPeriodLabel={periods[periods.length - 1]?.label || activePeriodLabel}
              defensiveAset={latestPeriodSummary?.defensiveAset || 0}
              totalPortfolioValue={latestPeriodSummary?.totalAset || 0}
              cashPosition={cashPosition}
              personalProfile={personalDeskProfile}
              focusSymbolRequest={focusDeskRequest}
              onRunDeskAction={onRunDeskAction}
              onVerdictChange={setDeskVerdictBadge}
              showToast={showToast}
            />
          </div>
        )}
      </div>

      {/* EXPANDABLE 3: TOTAL RETURN ATTRIBUTION PER TICKER */}
      <div className="ed-disclosure">
        <button
          type="button"
          className="ed-disclosure-trigger"
          onClick={() => setAttrOpen((o) => !o)}
          aria-expanded={attrOpen}
        >
          <div className="accordion-left">
            <Award size={15} className="muted-icon" />
            <span className="accordion-title">Atribusi Total Return per Emiten</span>
            <span className="muted">Realized + Unrealized + Dividen</span>
          </div>
          <div className="accordion-right">
            <span className="mono-badge">{behavior.attributionRows.length} emiten</span>
            {attrOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </div>
        </button>

        {attrOpen && (
          <div className="ed-disclosure-body">
            {behavior.dividendsByYear?.length > 0 && (
              <div className="pf-div-year-strip num-cell" aria-label="Rekap Dividen per Tahun">
                <span className="muted">Dividen Saham Tercatat:</span>
                {behavior.dividendsByYear.map((yr) => (
                  <span key={yr.year} className="mono-badge">
                    {yr.year} ({yr.count}×): <strong className="text-success">{formatRpWhole(yr.totalRp)}</strong>
                  </span>
                ))}
                <span className="muted">· Total: <strong>{formatRpWhole(behavior.totalDividends)}</strong></span>
              </div>
            )}
            <div className="table-responsive max-h-300">
              <table className="data-table ed-table ed-table-sticky">
                <thead>
                  <tr>
                    <th>Emiten</th>
                    <th>Status</th>
                    <th className="text-right">Beli / Jual</th>
                    <th className="text-right">Dividen</th>
                    <th className="text-right">Est. Realized</th>
                    <th className="text-right">Unrealized</th>
                    <th className="text-right">Total Return</th>
                  </tr>
                </thead>
                <tbody>
                  {!behavior.attributionRows.length ? (
                    <tr>
                      <td colSpan="7" className="text-center muted">
                        Belum ada data riwayat transaksi saham.
                      </td>
                    </tr>
                  ) : (
                    behavior.attributionRows.map((a) => {
                      const totCls = a.totalReturnRp >= 0 ? "text-success" : "text-danger";
                      return (
                        <tr key={a.symbol}>
                          <td>
                            <strong>{a.symbol}</strong>
                          </td>
                          <td>
                            <span className="mono-badge">{a.holdingNow ? "Hold" : "Exit"}</span>
                          </td>
                          <td className="text-right num-cell muted">
                            {a.buyCount}B / {a.sellCount}J
                          </td>
                          <td className="text-right num-cell text-success">
                            {a.dividendsRp > 0 ? `+${formatRpWhole(a.dividendsRp)}` : "—"}
                          </td>
                          <td
                            className={`text-right num-cell ${
                              a.realizedRp > 0
                                ? "text-success"
                                : a.realizedRp < 0
                                ? "text-danger"
                                : "muted"
                            }`}
                          >
                            {a.realizedRp !== 0
                              ? `${a.realizedRp > 0 ? "+" : ""}${formatRpWhole(a.realizedRp)}`
                              : "—"}
                          </td>
                          <td
                            className={`text-right num-cell ${
                              a.unrealizedRp > 0
                                ? "text-success"
                                : a.unrealizedRp < 0
                                ? "text-danger"
                                : "muted"
                            }`}
                          >
                            {a.unrealizedRp !== 0
                              ? `${a.unrealizedRp > 0 ? "+" : ""}${formatRpWhole(a.unrealizedRp)}`
                              : "—"}
                          </td>
                          <td className={`text-right num-cell ${totCls}`}>
                            <strong>
                              {a.totalReturnRp >= 0 ? "+" : ""}
                              {formatRp(a.totalReturnRp)}
                            </strong>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* EXPANDABLE 4: RDN & TRADE HISTORY (DATES PROPERLY FORMATTED) */}
      <div className="ed-disclosure">
        <button
          type="button"
          className="ed-disclosure-trigger"
          onClick={() => setRdnHistoryOpen((o) => !o)}
          aria-expanded={rdnHistoryOpen}
        >
          <div className="accordion-left">
            <span className="accordion-title">Riwayat Transaksi & RDN ({activePeriodLabel})</span>
            <span className="muted">{periodData.txs.length} aktivitas</span>
          </div>
          {rdnHistoryOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {rdnHistoryOpen && (
          <div className="ed-disclosure-body">
            <div className="table-responsive max-h-300">
              <table className="data-table ed-table">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Tipe</th>
                    <th>Keterangan</th>
                    <th className="text-right">Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {!periodData.txs.length ? (
                    <tr>
                      <td colSpan="4" className="text-center muted">
                        Tidak ada aktivitas RDN pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    periodData.txs.map((t, i) => (
                      <tr key={`${t._sortTs}-${i}`}>
                        <td className="nowrap muted">{t._dateDisplay}</td>
                        <td>
                          <span className="mono-badge">{t.category}</span>
                        </td>
                        <td>{t.description}</td>
                        <td className="text-right num-cell">
                          {formatRpWhole(parseNumberLoose(t.amount))}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
