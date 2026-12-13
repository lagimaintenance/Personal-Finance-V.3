import { jsPDF } from "jspdf";
import {
  formatRpWhole,
  formatCompactRp,
  formatMonthFullLabel,
  formatMonthLabel,
  getMonthKey,
  getCategoryName,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary
} from "./formatters.js";
import { computeBudgetAndBurnRate, getPreviousMonthKey } from "./budgetAnalytics.js";
import {
  normalizeStockTransactions,
  computeMonthlyXirrSeries,
  evaluatePortfolioRules,
  buildBehavioralAndAttributionAudit
} from "./portfolioAnalytics.js";

/**
 * Compile structured data + prioritized directives for the Bloomberg Terminal Monthly Recap PDF.
 */
export function buildMonthlyRecapData({
  monthKey,
  transactions = [],
  categories = [],
  cashPosition = {},
  budgets = [],
  budgetConfig = null,
  stockPortfolio = [],
  stockTransactions = [],
  stockbitCashflow = [],
  mutualFunds = []
}) {
  const budgetStats = computeBudgetAndBurnRate({
    transactions,
    categories,
    budgets,
    budgetConfig,
    selectedMonth: monthKey
  });
  const ym = budgetStats.focusMonth;
  const periodLabel = formatMonthFullLabel(ym);
  const prevYm = getPreviousMonthKey(ym);

  const monthTxs = transactions.filter((t) => getMonthKey(t.date) === ym);
  const prevTxs = prevYm ? transactions.filter((t) => getMonthKey(t.date) === prevYm) : [];

  let income = 0;
  let expense = 0;
  let konsumsiExpense = 0;
  let investOutflow = 0;
  const konsumsiCatMap = {};
  const allCatMap = {};

  monthTxs.forEach((tx) => {
    if (Number(tx.type) === 1) {
      income += Number(tx.amount) || 0;
    } else {
      const amt = Number(tx.amount) || 0;
      const cid = Number(tx.id_category);
      expense += amt;
      const name = getCategoryName(categories, cid);
      if (!allCatMap[name]) allCatMap[name] = { total: 0, count: 0 };
      allCatMap[name].total += amt;
      allCatMap[name].count++;

      if (cid === 42) {
        investOutflow += amt;
      } else {
        konsumsiExpense += amt;
        if (!konsumsiCatMap[name]) konsumsiCatMap[name] = { total: 0, count: 0 };
        konsumsiCatMap[name].total += amt;
        konsumsiCatMap[name].count++;
      }
    }
  });

  const prevKonsumsi = prevTxs
    .filter((t) => Number(t.type) === 0 && Number(t.id_category) !== 42)
    .reduce((a, b) => a + (Number(b.amount) || 0), 0);

  const netCashflow = income - expense;
  const savingsRate = income > 0 ? Number(((netCashflow / income) * 100).toFixed(1)) : 0;
  const momKonsumsiPct =
    prevKonsumsi > 0 ? Number((((konsumsiExpense - prevKonsumsi) / prevKonsumsi) * 100).toFixed(1)) : null;

  const baseForCats = konsumsiExpense > 0 ? konsumsiCatMap : allCatMap;
  const baseCatTotal = konsumsiExpense > 0 ? konsumsiExpense : expense;
  const topCategories = Object.entries(baseForCats)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 6)
    .map(([name, info]) => ({
      name,
      total: info.total,
      count: info.count,
      pct: baseCatTotal > 0 ? Number(((info.total / baseCatTotal) * 100).toFixed(1)) : 0
    }));

  const saldoBca = Number(cashPosition.saldo_bca) || 0;
  const cashRdn = Number(cashPosition.cash_rdn) || 0;
  const tagihanCc = Number(cashPosition.tagihan_cc) || 0;
  const cashBersih = saldoBca + cashRdn - tagihanCc;

  const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
  let targetPeriod = periods.find((p) => p.key === ym);
  if (!targetPeriod && periods.length > 0) {
    const prior = periods.filter((p) => p.key <= ym);
    targetPeriod = prior.length ? prior[prior.length - 1] : periods[periods.length - 1];
  }

  let portfolio = {
    periodLabel: targetPeriod ? targetPeriod.label : "-",
    stockAset: 0,
    mfAset: 0,
    bondAset: 0,
    defensiveAset: 0,
    totalAset: 0,
    totalModal: 0,
    totalUnrealized: 0,
    pctTotal: "0.0",
    stockCount: 0,
    mfCount: 0,
    topHoldings: [],
    topFunds: []
  };
  let rulesEval = null;
  let behavior = null;
  let latestXirr = null;

  if (targetPeriod) {
    const sum = computePeriodPortfolioSummary(stockPortfolio, targetPeriod.key, mutualFunds);
    portfolio = {
      periodLabel: targetPeriod.label,
      stockAset: sum.stockAset,
      mfAset: sum.mfAset,
      bondAset: sum.bondAset,
      defensiveAset: sum.defensiveAset,
      totalAset: sum.totalAset,
      totalModal: sum.totalModal,
      totalUnrealized: sum.totalUnrealized,
      pctTotal: sum.pctTotal,
      stockCount: sum.stockHoldings.length,
      mfCount: sum.mfHoldings.length,
      topHoldings: sum.stockHoldings.slice(0, 7),
      topFunds: sum.mfHoldings.slice(0, 3)
    };
    const normEvents = normalizeStockTransactions(stockTransactions);
    rulesEval = evaluatePortfolioRules(sum, normEvents);
    behavior = buildBehavioralAndAttributionAudit({
      stockPortfolio,
      mutualFunds,
      normalizedEvents: normEvents
    });
    const xirr = computeMonthlyXirrSeries({
      periods,
      stockPortfolio,
      mutualFunds,
      stockbitCashflow,
      normalizedEvents: normEvents
    });
    latestXirr = xirr.latestXirr;
  }

  const totalKas = Math.max(0, saldoBca + cashRdn);
  const asetBersih =
    saldoBca + cashRdn + portfolio.stockAset + portfolio.mfAset + portfolio.bondAset - tagihanCc;
  const grossWealth = totalKas + portfolio.stockAset + portfolio.mfAset + portfolio.bondAset;
  const alloc = {
    kasPct: grossWealth > 0 ? (totalKas / grossWealth) * 100 : 0,
    stockPct: grossWealth > 0 ? (portfolio.stockAset / grossWealth) * 100 : 0,
    defPct: grossWealth > 0 ? ((portfolio.mfAset + portfolio.bondAset) / grossWealth) * 100 : 0
  };

  // Prioritized Directives & Risk Alerts
  const actionPlans = [];

  if (budgetStats.masterCapActive && budgetStats.masterStatus === "OVER") {
    actionPlans.push({
      tag: "CAP BREACH",
      severity: "RED",
      text: `Konsumsi aktual ${formatRpWhole(budgetStats.monthConsumptionSpent)} menembus Master Cap ${budgetStats.spendCapPct}% (${formatRpWhole(budgetStats.masterConsumptionCap)} dari income ${formatMonthLabel(budgetStats.prevMonthKey)}) sebesar +${formatRpWhole(Math.abs(budgetStats.masterRemaining))}. Rem pengeluaran non-esensial segera.`
    });
  } else if (budgetStats.overbudgetItems.length > 0) {
    const worst = budgetStats.overbudgetItems[0];
    actionPlans.push({
      tag: "BUDGET",
      severity: "RED",
      text: `${worst.name} melewati batas +${formatRpWhole(Math.abs(worst.remaining))} (${worst.pct.toFixed(0)}% dari ${formatRpWhole(worst.budget)}). Patokan minggu depan: maks ${formatRpWhole(Math.round(worst.budget / 4))}/minggu.`
    });
  } else if (
    budgetStats.hasAnyBudget &&
    budgetStats.projectedVsBudget !== null &&
    budgetStats.projectedVsBudget < 0
  ) {
    actionPlans.push({
      tag: "BURN RATE",
      severity: "AMBER",
      text: `Laju konsumsi ${formatRpWhole(budgetStats.dailyVariableBurn)}/hr berisiko lewat batas ${formatRpWhole(Math.abs(budgetStats.projectedVsBudget))}. Jaga konsumsi harian di bawah ${formatRpWhole(budgetStats.safeToSpendDaily)}/hr.`
    });
  } else if (budgetStats.masterCapActive) {
    actionPlans.push({
      tag: "MASTER CAP",
      severity: "GREEN",
      text: `Konsumsi terkendali di ${budgetStats.masterUsedPct.toFixed(0)}% dari plafon ${budgetStats.spendCapPct}% (sisa ${formatRpWhole(budgetStats.masterRemaining)}). Progres target invest ${budgetStats.investTargetPct}%: ${formatRpWhole(budgetStats.investOutflow)} / ${formatRpWhole(budgetStats.investTargetAmount)}.`
    });
  } else if (savingsRate < 25 && income > 0) {
    const top1 = topCategories[0];
    actionPlans.push({
      tag: "CASHFLOW",
      severity: "AMBER",
      text: `Savings rate ${savingsRate}% (target >= 25%). Penggerak terbesar: ${top1 ? `${top1.name} (${formatRpWhole(top1.total)})` : "konsumsi harian"} — efisiensi 10-15% memperbesar ruang investasi.`
    });
  } else {
    actionPlans.push({
      tag: "CASHFLOW",
      severity: "GREEN",
      text: `Arus kas solid: surplus ${formatRpWhole(netCashflow)} (SR ${savingsRate}%). Pertahankan ritme konsumsi dan arahkan dana dingin ke portofolio bertahap.`
    });
  }

  if (tagihanCc > 0 && totalKas > 0 && tagihanCc / totalKas > 0.5) {
    actionPlans.push({
      tag: "LIQUIDITY",
      severity: "RED",
      text: `Tagihan CC (${formatRpWhole(tagihanCc)}) > 50% kas tersedia (BCA + RDN ${formatRpWhole(totalKas)}). Prioritaskan pelunasan penuh sebelum menambah posisi baru.`
    });
  } else if (rulesEval && rulesEval.defensivePct < 15 && portfolio.totalAset > 0) {
    const gap = Math.max(0, Math.round(portfolio.totalAset * 0.15 - portfolio.defensiveAset));
    actionPlans.push({
      tag: "DEFENSIVE",
      severity: "AMBER",
      text: `Bantalan defensif (RD + Obligasi) baru ${rulesEval.defensivePct.toFixed(1)}% dari target 15-20%. Tambah sekitar ${formatRpWhole(gap)} dari surplus kas atau dividen.`
    });
  } else {
    actionPlans.push({
      tag: "LIQUIDITY",
      severity: "GREEN",
      text: `Cash Bersih ${formatRpWhole(cashBersih)} (BCA ${formatCompactRp(saldoBca)} | RDN ${formatCompactRp(cashRdn)} | CC ${formatCompactRp(tagihanCc)}). Jaga order beli saham tetap di dalam saldo RDN.`
    });
  }

  if (rulesEval && rulesEval.holdingSignals.length > 0) {
    const prioritySignals = rulesEval.holdingSignals.filter(
      (s) => s.status === "DANGER" || s.status === "WARN"
    );
    if (prioritySignals.length > 0) {
      const topSig = prioritySignals.slice(0, 2);
      actionPlans.push({
        tag: "PORTFOLIO",
        severity: prioritySignals[0].status === "DANGER" ? "RED" : "AMBER",
        text: topSig.map((s) => `${s.symbol} [${s.badge}]: ${s.action}`).join("  |  ")
      });
    } else {
      actionPlans.push({
        tag: "PORTFOLIO",
        severity: "GREEN",
        text: `Konsentrasi terkendali (Top-3 ${rulesEval.top3Pct.toFixed(1)}% / batas 65%). Lanjutkan akumulasi disiplin pada emiten inti.`
      });
    }
  }

  if (behavior && behavior.negativeBehaviorCount > 0) {
    const mainTrap = behavior.behaviorGroups.find(
      (g) => (g.severity === "DANGER" || g.severity === "WARN") && g.transactions.length > 0
    );
    if (mainTrap) {
      actionPlans.push({
        tag: "DISCIPLINE",
        severity: mainTrap.severity === "DANGER" ? "RED" : "AMBER",
        text: `Pola terdeteksi: ${mainTrap.title} (${mainTrap.transactions.length} trx). ${mainTrap.ruleHint}`
      });
    }
  }

  return {
    ym,
    periodLabel,
    generatedAt: new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    }).toUpperCase(),
    cashflow: {
      income,
      expense,
      konsumsiExpense,
      investOutflow,
      netCashflow,
      savingsRate,
      momKonsumsiPct,
      txCount: monthTxs.length,
      topCategories
    },
    liquidity: {
      saldoBca,
      cashRdn,
      tagihanCc,
      totalKas,
      cashBersih,
      asetBersih,
      alloc
    },
    budgetStats,
    portfolio,
    rulesEval,
    behavior,
    latestXirr,
    actionPlans: actionPlans.slice(0, 4)
  };
}

/**
 * Render & download an authentic Bloomberg Terminal Style 1-Page A4 Tearsheet PDF
 * Palette: Obsidian #080A0E, Panel #10141C, Bloomberg Amber #FF9900, Terminal Blue #1D4ED8,
 * Positive Green #00D26A, Alert Red #FF3B30, Cyan #38BDF8, Monospace Courier grid.
 */
export function downloadMonthlyRecapPdf(recap) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = 210;
  const pageH = 297;
  const margin = 9;
  const contentW = pageW - margin * 2; // 192mm

  // Bloomberg Terminal Color Palette
  const BG_CANVAS = [8, 10, 14];       // #080A0E deep terminal black
  const BG_PANEL = [16, 20, 28];       // #10141C dark slate panel
  const BG_PANEL_ALT = [21, 27, 38];   // #151B26 zebra / sub-header
  const BG_CMD = [18, 36, 68];         // #122444 terminal blue command bar
  const BORDER = [38, 47, 63];         // #262F3F crisp grid border
  const TRACK = [28, 35, 48];          // #1C2330 bar track

  const C_AMBER = [255, 153, 0];       // #FF9900 signature Bloomberg amber
  const C_GOLD = [251, 191, 36];       // #FBBF24 warm amber secondary
  const C_CYAN = [56, 189, 248];       // #38BDF8 info / defensive cyan
  const C_GREEN = [0, 210, 106];       // #00D26A terminal positive green
  const C_RED = [255, 69, 58];         // #FF453A terminal negative red
  const C_WHITE = [243, 244, 246];     // #F3F4F6 bright primary text
  const C_SILVER = [176, 185, 198];    // #B0B9C6 secondary text
  const C_MUTED = [118, 129, 146];     // #768192 muted labels

  const setMono = (rgb, size = 7.5, style = "normal") => {
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.setFont("courier", style);
    doc.setFontSize(size);
  };

  const setSans = (rgb, size = 7.5, style = "normal") => {
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
  };

  const drawPanel = (x, y, w, h, title, cmdTag = "") => {
    doc.setFillColor(...BG_PANEL);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(x, y, w, h, "FD");

    // Panel top amber header strip
    doc.setFillColor(...BG_PANEL_ALT);
    doc.rect(x + 0.15, y + 0.15, w - 0.3, 5.4, "F");
    doc.setDrawColor(...C_AMBER);
    doc.setLineWidth(0.35);
    doc.line(x, y, x + w, y);

    setMono(C_AMBER, 7.2, "bold");
    doc.text(title, x + 2.4, y + 3.9);
    if (cmdTag) {
      setMono(C_MUTED, 6.4, "bold");
      doc.text(cmdTag, x + w - 2.4, y + 3.9, { align: "right" });
    }
  };

  const hLine = (x1, yPos, x2, color = BORDER, weight = 0.2) => {
    doc.setDrawColor(color[0], color[1], color[2]);
    doc.setLineWidth(weight);
    doc.line(x1, yPos, x2, yPos);
  };

  const trunc = (str, maxLen) => {
    const s = String(str || "");
    return s.length > maxLen ? s.slice(0, Math.max(1, maxLen - 2)) + ".." : s;
  };

  const kpiFontSize = (str) => {
    const len = String(str || "").length;
    if (len >= 17) return 8.4;
    if (len >= 15) return 9.3;
    return 10.3;
  };

  // ==================== 0. FULL-BLEED TERMINAL CANVAS ====================
  doc.setFillColor(...BG_CANVAS);
  doc.rect(0, 0, pageW, pageH, "F");

  // ==================== 1. BLOOMBERG COMMAND BAR (0..10mm) ====================
  doc.setFillColor(...BG_CMD);
  doc.rect(0, 0, pageW, 10.5, "F");
  doc.setFillColor(...C_AMBER);
  doc.rect(margin, 2.1, 29, 6.2, "F");
  setMono([10, 12, 16], 7.4, "bold");
  doc.text("PF MON <GO>", margin + 14.5, 6.2, { align: "center" });

  setMono(C_WHITE, 8.2, "bold");
  doc.text("PERSONAL FINANCE TERMINAL  |  MONTHLY TEARSHEET", margin + 32, 6.2);

  setMono(C_AMBER, 7.2, "bold");
  doc.text(
    `PRD: ${String(recap.periodLabel || "").toUpperCase()}  |  RUN: ${recap.generatedAt}`,
    pageW - margin,
    6.2,
    { align: "right" }
  );

  // ==================== 2. AMBER TICKER TAPE STRIP (10.5..17mm) ====================
  doc.setFillColor(12, 16, 22);
  doc.rect(0, 10.5, pageW, 6.2, "F");
  hLine(0, 10.5, pageW, C_AMBER, 0.4);
  hLine(0, 16.7, pageW, BORDER, 0.25);

  const bs = recap.budgetStats || {};
  const cf = recap.cashflow || {};
  const liq = recap.liquidity || {};
  const port = recap.portfolio || {};

  const tickerItems = [
    { lbl: "NET.WLTH", val: formatCompactRp(liq.asetBersih), col: C_AMBER },
    { lbl: "NET.CASH", val: formatCompactRp(liq.cashBersih), col: liq.cashBersih >= 0 ? C_GREEN : C_RED },
    { lbl: "SAV.RATE", val: `${cf.savingsRate}%`, col: cf.savingsRate >= 20 ? C_GREEN : C_GOLD },
    {
      lbl: bs.masterCapActive ? `CAP.${bs.spendCapPct}%` : "CONSUMP",
      val: bs.masterCapActive
        ? `${Math.round(bs.masterUsedPct)}% ${bs.masterStatus}`
        : formatCompactRp(cf.konsumsiExpense),
      col: bs.masterStatus === "OVER" ? C_RED : bs.masterStatus === "WARN" ? C_GOLD : C_GREEN
    },
    {
      lbl: "PORT.PNL",
      val: `${port.totalUnrealized >= 0 ? "+" : ""}${port.pctTotal}%`,
      col: port.totalUnrealized >= 0 ? C_GREEN : C_RED
    },
    {
      lbl: "XIRR",
      val: recap.latestXirr !== null ? `${recap.latestXirr >= 0 ? "+" : ""}${recap.latestXirr.toFixed(1)}%` : "N/A",
      col: recap.latestXirr !== null && recap.latestXirr >= 0 ? C_CYAN : C_SILVER
    }
  ];

  let txPos = margin;
  const stepX = contentW / tickerItems.length;
  tickerItems.forEach((tk, i) => {
    const cx = txPos + i * stepX;
    setMono(C_MUTED, 6.1, "bold");
    doc.text(tk.lbl, cx, 14.5);
    setMono(tk.col, 6.5, "bold");
    doc.text(tk.val, cx + 13.5, 14.5);
    if (i < tickerItems.length - 1) {
      setMono(BORDER, 6.5, "normal");
      doc.text("|", cx + stepX - 2, 14.5);
    }
  });

  // ==================== 3. ROW 1: 4 KPI MONITOR TILES (19..46mm) ====================
  const kpiY = 19.2;
  const kpiH = 26.5;
  const kpiGap = 2.6;
  const kpiW = (contentW - kpiGap * 3) / 4; // 46.05mm each

  // TILE 1: NET WEALTH
  const x1 = margin;
  drawPanel(x1, kpiY, kpiW, kpiH, "01 NET WEALTH", "WLTH");
  const nwStr = formatRpWhole(liq.asetBersih);
  setMono(C_AMBER, kpiFontSize(nwStr), "bold");
  doc.text(nwStr, x1 + 2.4, kpiY + 12.2);

  // Allocation bar inside Tile 1
  const barW1 = kpiW - 4.8;
  const barY1 = kpiY + 14.8;
  doc.setFillColor(...TRACK);
  doc.rect(x1 + 2.4, barY1, barW1, 2.2, "F");
  const wKas = (Math.max(0, liq.alloc.kasPct) / 100) * barW1;
  const wStk = (Math.max(0, liq.alloc.stockPct) / 100) * barW1;
  const wDef = Math.max(0, barW1 - wKas - wStk);
  if (wKas > 0) { doc.setFillColor(...C_GREEN); doc.rect(x1 + 2.4, barY1, wKas, 2.2, "F"); }
  if (wStk > 0) { doc.setFillColor(...C_AMBER); doc.rect(x1 + 2.4 + wKas, barY1, wStk, 2.2, "F"); }
  if (wDef > 0) { doc.setFillColor(...C_CYAN); doc.rect(x1 + 2.4 + wKas + wStk, barY1, wDef, 2.2, "F"); }

  setMono(C_SILVER, 5.9, "normal");
  doc.text(
    `KAS ${liq.alloc.kasPct.toFixed(0)}%  EQ ${liq.alloc.stockPct.toFixed(0)}%  DEF ${liq.alloc.defPct.toFixed(0)}%`,
    x1 + 2.4,
    kpiY + 20.6
  );
  setMono(C_MUTED, 5.8, "normal");
  doc.text(`INV: ${formatCompactRp(port.totalAset)}`, x1 + 2.4, kpiY + 24.4);

  // TILE 2: LIQUIDITY
  const x2 = x1 + kpiW + kpiGap;
  drawPanel(x2, kpiY, kpiW, kpiH, "02 LIQUIDITY", "CASH");
  const cbStr = formatRpWhole(liq.cashBersih);
  setMono(liq.cashBersih >= 0 ? C_GREEN : C_RED, kpiFontSize(cbStr), "bold");
  doc.text(cbStr, x2 + 2.4, kpiY + 12.2);
  setMono(C_MUTED, 6.0, "normal");
  doc.text("BCA", x2 + 2.4, kpiY + 17.2);
  setMono(C_WHITE, 6.2, "bold");
  doc.text(formatRpWhole(liq.saldoBca), x2 + kpiW - 2.4, kpiY + 17.2, { align: "right" });
  setMono(C_MUTED, 6.0, "normal");
  doc.text("RDN", x2 + 2.4, kpiY + 20.8);
  setMono(C_CYAN, 6.2, "bold");
  doc.text(formatRpWhole(liq.cashRdn), x2 + kpiW - 2.4, kpiY + 20.8, { align: "right" });
  setMono(C_MUTED, 6.0, "normal");
  doc.text("CC BILL", x2 + 2.4, kpiY + 24.4);
  setMono(liq.tagihanCc > 0 ? C_RED : C_SILVER, 6.2, "bold");
  doc.text(`-${formatRpWhole(liq.tagihanCc)}`, x2 + kpiW - 2.4, kpiY + 24.4, { align: "right" });

  // TILE 3: MONTHLY CASHFLOW
  const x3 = x2 + kpiW + kpiGap;
  drawPanel(x3, kpiY, kpiW, kpiH, "03 CASHFLOW", "FLOW");
  const ncStr = `${cf.netCashflow >= 0 ? "+" : "-"}${formatRpWhole(Math.abs(cf.netCashflow))}`;
  setMono(cf.netCashflow >= 0 ? C_GREEN : C_RED, kpiFontSize(ncStr), "bold");
  doc.text(ncStr, x3 + 2.4, kpiY + 12.2);
  setMono(C_MUTED, 6.0, "normal");
  doc.text("INFLOW", x3 + 2.4, kpiY + 17.2);
  setMono(C_GREEN, 6.2, "bold");
  doc.text(formatRpWhole(cf.income), x3 + kpiW - 2.4, kpiY + 17.2, { align: "right" });
  setMono(C_MUTED, 6.0, "normal");
  doc.text("CONSUMP", x3 + 2.4, kpiY + 20.8);
  setMono(C_WHITE, 6.2, "bold");
  doc.text(formatRpWhole(cf.konsumsiExpense), x3 + kpiW - 2.4, kpiY + 20.8, { align: "right" });
  setMono(C_MUTED, 6.0, "normal");
  doc.text("INV #42", x3 + 2.4, kpiY + 24.4);
  setMono(C_CYAN, 6.2, "bold");
  doc.text(formatRpWhole(cf.investOutflow), x3 + kpiW - 2.4, kpiY + 24.4, { align: "right" });

  // TILE 4: MASTER BUDGET CAP
  const x4 = x3 + kpiW + kpiGap;
  drawPanel(x4, kpiY, kpiW, kpiH, "04 MASTER CAP", "BDGT");
  if (bs.masterCapActive) {
    const capCol = bs.masterStatus === "OVER" ? C_RED : bs.masterStatus === "WARN" ? C_GOLD : C_GREEN;
    setMono(capCol, 10.5, "bold");
    doc.text(`${Math.round(bs.masterUsedPct)}% USED`, x4 + 2.4, kpiY + 12.2);
    setMono(C_MUTED, 5.9, "normal");
    doc.text(`CAP ${bs.spendCapPct}%`, x4 + 2.4, kpiY + 17.2);
    setMono(C_AMBER, 6.2, "bold");
    doc.text(formatRpWhole(bs.masterConsumptionCap), x4 + kpiW - 2.4, kpiY + 17.2, { align: "right" });
    setMono(C_MUTED, 5.9, "normal");
    doc.text(bs.masterRemaining >= 0 ? "REMAIN" : "BREACH", x4 + 2.4, kpiY + 20.8);
    setMono(capCol, 6.2, "bold");
    doc.text(
      `${bs.masterRemaining >= 0 ? "+" : "-"}${formatRpWhole(Math.abs(bs.masterRemaining))}`,
      x4 + kpiW - 2.4,
      kpiY + 20.8,
      { align: "right" }
    );
    setMono(C_MUTED, 5.8, "normal");
    doc.text(`BASE ${formatMonthLabel(bs.prevMonthKey).toUpperCase()}`, x4 + 2.4, kpiY + 24.4);
    setMono(C_SILVER, 6.0, "normal");
    doc.text(formatCompactRp(bs.incomeBasis), x4 + kpiW - 2.4, kpiY + 24.4, { align: "right" });
  } else {
    setMono(C_SILVER, 9.5, "bold");
    doc.text(`${formatCompactRp(bs.dailyVariableBurn)}/D`, x4 + 2.4, kpiY + 12.2);
    setMono(C_MUTED, 5.9, "normal");
    doc.text("PROJ END", x4 + 2.4, kpiY + 17.2);
    setMono(C_WHITE, 6.2, "bold");
    doc.text(formatRpWhole(bs.projectedMonthEndExpense), x4 + kpiW - 2.4, kpiY + 17.2, { align: "right" });
    setMono(C_MUTED, 5.9, "normal");
    doc.text("TRX CNT", x4 + 2.4, kpiY + 20.8);
    setMono(C_WHITE, 6.2, "bold");
    doc.text(`${cf.txCount} TRX`, x4 + kpiW - 2.4, kpiY + 20.8, { align: "right" });
    setMono(C_MUTED, 5.8, "normal");
    doc.text("PREV INC: Rp 0 (WAIT)", x4 + 2.4, kpiY + 24.4);
  }

  // ==================== 4. ROW 2: 2-COLUMN ANALYTICS (48.5..119mm) ====================
  const r2Y = 48.5;
  const r2H = 70.5;
  const colGap = 3.0;
  const colW = (contentW - colGap) / 2; // 94.5mm each

  // LEFT PANEL: SPEND BREAKDOWN
  const lx = margin;
  drawPanel(lx, r2Y, colW, r2H, "SPEND BREAKDOWN (NON-INVEST)", "SPND <GO>");

  let cy = r2Y + 10.2;
  const momStr =
    cf.momKonsumsiPct !== null
      ? `MoM ${cf.momKonsumsiPct >= 0 ? "+" : ""}${cf.momKonsumsiPct}%`
      : "MoM N/A";
  setMono(C_MUTED, 6.2, "normal");
  doc.text(`TOTAL CONSUMPTION: ${formatRpWhole(cf.konsumsiExpense)}`, lx + 2.6, cy);
  setMono(
    cf.momKonsumsiPct !== null && cf.momKonsumsiPct > 10 ? C_RED : C_CYAN,
    6.2,
    "bold"
  );
  doc.text(momStr, lx + colW - 2.6, cy, { align: "right" });
  hLine(lx + 2.4, cy + 1.8, lx + colW - 2.4);
  cy += 6.2;

  const topCats = cf.topCategories || [];
  if (topCats.length === 0) {
    setMono(C_MUTED, 6.8, "normal");
    doc.text("NO CONSUMPTION RECORDS IN PERIOD.", lx + 2.6, cy + 4);
  } else {
    const maxCatTotal = Math.max(...topCats.map((c) => c.total), 1);
    topCats.forEach((cat, idx) => {
      const barMaxW = colW - 5.2;
      setMono(idx === 0 ? C_AMBER : C_WHITE, 6.8, "bold");
      doc.text(trunc(cat.name.toUpperCase(), 24), lx + 2.6, cy);
      setMono(C_MUTED, 6.1, "normal");
      doc.text(`${cat.count}x`, lx + 50, cy);
      setMono(C_WHITE, 6.8, "bold");
      doc.text(formatRpWhole(cat.total), lx + colW - 13, cy, { align: "right" });
      setMono(idx === 0 ? C_AMBER : C_SILVER, 6.4, "bold");
      doc.text(`${cat.pct.toFixed(0)}%`, lx + colW - 2.6, cy, { align: "right" });

      // Bar
      doc.setFillColor(...TRACK);
      doc.rect(lx + 2.6, cy + 1.4, barMaxW, 2.0, "F");
      const fillW = Math.max(1.2, (cat.total / maxCatTotal) * barMaxW);
      doc.setFillColor(...(idx === 0 ? C_AMBER : idx === 1 ? C_GOLD : C_CYAN));
      doc.rect(lx + 2.6, cy + 1.4, fillW, 2.0, "F");

      cy += 9.1;
    });
  }

  // RIGHT PANEL: MASTER BUDGET & SUB-LIMIT MONITOR
  const rx = lx + colW + colGap;
  drawPanel(rx, r2Y, colW, r2H, "BUDGET & BURN MONITOR", "BDGT <GO>");

  let by = r2Y + 10.2;
  if (bs.masterCapActive) {
    const mCol = bs.masterStatus === "OVER" ? C_RED : bs.masterStatus === "WARN" ? C_GOLD : C_GREEN;
    setMono(C_AMBER, 6.4, "bold");
    doc.text(`MASTER CAP (${bs.spendCapPct}% PREV INC)`, rx + 2.6, by);
    setMono(mCol, 6.6, "bold");
    doc.text(
      `${formatCompactRp(bs.monthConsumptionSpent)} / ${formatCompactRp(bs.masterConsumptionCap)} (${Math.round(bs.masterUsedPct)}%)`,
      rx + colW - 2.6,
      by,
      { align: "right" }
    );
    const bW = colW - 5.2;
    doc.setFillColor(...TRACK);
    doc.rect(rx + 2.6, by + 1.5, bW, 2.6, "F");
    doc.setFillColor(...mCol);
    doc.rect(rx + 2.6, by + 1.5, Math.min(bW, (bs.masterUsedPct / 100) * bW), 2.6, "F");
    by += 7.2;

    // Target Invest 20% mini-gauge
    const invCol = bs.investProgressPct >= 100 ? C_GREEN : C_CYAN;
    setMono(C_CYAN, 6.2, "bold");
    doc.text(`INVEST TARGET (${bs.investTargetPct}%)`, rx + 2.6, by);
    setMono(invCol, 6.3, "bold");
    doc.text(
      `${formatCompactRp(bs.investOutflow)} / ${formatCompactRp(bs.investTargetAmount)} (${Math.round(bs.investProgressPct)}%)`,
      rx + colW - 2.6,
      by,
      { align: "right" }
    );
    doc.setFillColor(...TRACK);
    doc.rect(rx + 2.6, by + 1.4, bW, 1.8, "F");
    doc.setFillColor(...invCol);
    doc.rect(rx + 2.6, by + 1.4, Math.min(bW, (bs.investProgressPct / 100) * bW), 1.8, "F");
    by += 6.2;
  }

  // Pace strip inside right panel
  doc.setFillColor(...BG_PANEL_ALT);
  doc.rect(rx + 2.4, by - 2.4, colW - 4.8, 7.6, "F");
  setMono(C_MUTED, 5.9, "normal");
  doc.text(bs.isCurrentMonth ? `SAFE/DAY (${bs.daysRemaining}D)` : "DAILY BURN", rx + 4, by + 0.5);
  setMono(bs.isOverSafePool ? C_RED : C_GREEN, 6.8, "bold");
  doc.text(
    bs.hasAnyBudget && bs.isCurrentMonth
      ? bs.isOverSafePool
        ? `OVER ${formatCompactRp(Math.abs(bs.safePoolRemaining))}`
        : `${formatRpWhole(bs.safeToSpendDaily)}`
      : `${formatRpWhole(bs.dailyVariableBurn)}/hr`,
    rx + 4,
    by + 3.8
  );

  setMono(C_MUTED, 5.9, "normal");
  doc.text(bs.isPastMonth ? "ACTUAL CONSUMP" : "EST MONTH-END", rx + colW * 0.52, by + 0.5);
  setMono(C_WHITE, 6.8, "bold");
  doc.text(formatCompactRp(bs.projectedMonthEndExpense), rx + colW * 0.52, by + 3.8);
  if (bs.projectedVsBudget !== null) {
    setMono(bs.projectedVsBudget >= 0 ? C_GREEN : C_RED, 6.2, "bold");
    doc.text(
      `${bs.projectedVsBudget >= 0 ? "+" : "-"}${formatCompactRp(Math.abs(bs.projectedVsBudget))}`,
      rx + colW - 3.6,
      by + 3.8,
      { align: "right" }
    );
  }
  by += 9.4;

  // Sub-limit category list (up to 4 items + flexible pool row)
  const subList = (bs.allBudgetedItems || []).slice(0, 4);
  if (subList.length > 0) {
    setMono(C_MUTED, 5.9, "bold");
    doc.text("SUB-LIMIT CATEGORY", rx + 2.6, by);
    doc.text("ACTUAL / LIMIT", rx + colW - 14.5, by, { align: "right" });
    doc.text("STS", rx + colW - 2.6, by, { align: "right" });
    hLine(rx + 2.4, by + 1.3, rx + colW - 2.4);
    by += 4.6;

    subList.forEach((it) => {
      if (by > r2Y + r2H - 9) return;
      const stCol = it.status === "OVER" ? C_RED : it.status === "WARN" ? C_GOLD : C_GREEN;
      setMono(C_WHITE, 6.4, "normal");
      doc.text(trunc(it.name.toUpperCase(), 20), rx + 2.6, by);
      setMono(C_SILVER, 6.2, "normal");
      doc.text(
        `${formatCompactRp(it.spent)} / ${formatCompactRp(it.budget)}`,
        rx + colW - 14.5,
        by,
        { align: "right" }
      );
      setMono(stCol, 6.2, "bold");
      doc.text(`[${it.status}]`, rx + colW - 2.6, by, { align: "right" });
      by += 5.2;
    });
  } else {
    setMono(C_MUTED, 6.3, "normal");
    doc.text("NO CATEGORY SUB-LIMITS CONFIGURED.", rx + 2.6, by + 2);
    by += 6.5;
  }

  // Unbudgeted / Flexible spending footer inside right panel
  if (bs.unbudgetedConsumption > 0 && by <= r2Y + r2H - 3) {
    hLine(rx + 2.4, r2Y + r2H - 6.8, rx + colW - 2.4);
    setMono(C_MUTED, 6.0, "normal");
    doc.text(
      `FLEX / UNBUDGETED (${(bs.unbudgetedConsumptionItems || []).length} CAT)`,
      rx + 2.6,
      r2Y + r2H - 2.8
    );
    setMono(C_GOLD, 6.3, "bold");
    doc.text(formatRpWhole(bs.unbudgetedConsumption), rx + colW - 2.6, r2Y + r2H - 2.8, {
      align: "right"
    });
  }

  // ==================== 5. ROW 3: PORTFOLIO & RISK TERMINAL (121.5..217mm) ====================
  const r3Y = 121.5;
  const r3H = 95.5;
  drawPanel(
    margin,
    r3Y,
    contentW,
    r3H,
    `EQUITY & DEFENSIVE HOLDINGS  [${String(port.periodLabel || "-").toUpperCase()}]`,
    "PORT <GO>"
  );

  // Portfolio Summary Metrics Strip
  const psY = r3Y + 9.6;
  const pMetrics = [
    { lbl: "TOTAL PORT", val: formatRpWhole(port.totalAset), col: C_AMBER },
    { lbl: "STOCKS", val: `${formatCompactRp(port.stockAset)} (${port.stockCount})`, col: C_WHITE },
    { lbl: "DEFENSIVE", val: `${formatCompactRp(port.defensiveAset)} (${recap.rulesEval ? recap.rulesEval.defensivePct.toFixed(0) : 0}%)`, col: C_CYAN },
    {
      lbl: "UNREAL P&L",
      val: `${port.totalUnrealized >= 0 ? "+" : "-"}${formatCompactRp(Math.abs(port.totalUnrealized))} (${port.pctTotal}%)`,
      col: port.totalUnrealized >= 0 ? C_GREEN : C_RED
    },
    {
      lbl: "TOP-3 CONC",
      val: recap.rulesEval ? `${recap.rulesEval.top3Pct.toFixed(1)}% / 65%` : "-",
      col: recap.rulesEval && recap.rulesEval.top3Pct > 65 ? C_RED : C_GREEN
    }
  ];
  const pmW = (contentW - 5.2) / pMetrics.length;
  pMetrics.forEach((m, i) => {
    const mx = margin + 2.6 + i * pmW;
    setMono(C_MUTED, 5.8, "bold");
    doc.text(m.lbl, mx, psY);
    setMono(m.col, 6.8, "bold");
    doc.text(m.val, mx, psY + 3.6);
  });
  hLine(margin + 2.4, psY + 5.6, pageW - margin - 2.4, BORDER, 0.25);

  // Holdings Data Grid Header
  let hy = psY + 9.4;
  const cX = {
    sym: margin + 2.6,
    qty: margin + 40,
    avg: margin + 61,
    last: margin + 82,
    mkt: margin + 114,
    pnl: margin + 135,
    wgt: margin + 151,
    sig: margin + 156
  };

  doc.setFillColor(...BG_PANEL_ALT);
  doc.rect(margin + 1.5, hy - 3.3, contentW - 3.0, 4.8, "F");
  setMono(C_AMBER, 6.1, "bold");
  doc.text("TICKER / ASSET", cX.sym, hy);
  doc.text("LOT/UNIT", cX.qty, hy, { align: "right" });
  doc.text("AVG", cX.avg, hy, { align: "right" });
  doc.text("LAST", cX.last, hy, { align: "right" });
  doc.text("MKT VALUE", cX.mkt, hy, { align: "right" });
  doc.text("P&L %", cX.pnl, hy, { align: "right" });
  doc.text("WGT", cX.wgt, hy, { align: "right" });
  doc.text("SIGNAL / NOTE", cX.sig, hy);
  hy += 5.0;

  const signalBySymbol = {};
  (recap.rulesEval?.holdingSignals || []).forEach((s) => {
    signalBySymbol[s.symbol] = s;
  });

  // Combine top stocks + top mutual funds (up to 9 rows total)
  const stockList = (port.topHoldings || []).slice(0, 7).map((h) => ({
    kind: "STOCK",
    label: h.symbol,
    qtyStr: Math.round((Number(h.qty) || 0) / 100).toLocaleString("en-US") + "L",
    avgStr: Math.round(Number(h.avg_price) || 0).toLocaleString("en-US"),
    lastStr: Math.round(Number(h.last_price) || 0).toLocaleString("en-US"),
    mktVal: Number(h.market_value) || 0,
    pnlPct: Number(h.unrealized_pct) || 0,
    weightPct: port.totalAset > 0 ? ((Number(h.market_value) || 0) / port.totalAset) * 100 : 0,
    sig: signalBySymbol[h.symbol] || null
  }));

  const fundList = (port.topFunds || []).slice(0, 2).map((f) => ({
    kind: "FUND",
    label: trunc(String(f.symbol || "").replace(/^RD:/i, "RD "), 14),
    qtyStr: Number(f.qty || 0).toFixed(1) + "U",
    avgStr: Math.round(Number(f.avg_price) || 0).toLocaleString("en-US"),
    lastStr: Math.round(Number(f.last_price) || 0).toLocaleString("en-US"),
    mktVal: Number(f.market_value) || 0,
    pnlPct: Number(f.unrealized_pct) || 0,
    weightPct: port.totalAset > 0 ? ((Number(f.market_value) || 0) / port.totalAset) * 100 : 0,
    sig: { status: "OK", badge: "DEFENSIVE", action: "Bantalan defensif" }
  }));

  const tableRows = [...stockList, ...fundList];

  if (tableRows.length === 0) {
    setMono(C_MUTED, 6.8, "normal");
    doc.text("NO PORTFOLIO HOLDINGS RECORDED FOR THIS PERIOD.", margin + 2.6, hy + 4);
  } else {
    tableRows.forEach((row, idx) => {
      if (hy > r3Y + r3H - 11) return;
      if (idx % 2 === 1) {
        doc.setFillColor(12, 16, 23);
        doc.rect(margin + 1.5, hy - 3.6, contentW - 3.0, 5.4, "F");
      }

      setMono(row.kind === "STOCK" ? C_AMBER : C_CYAN, 6.7, "bold");
      doc.text(row.label, cX.sym, hy);

      setMono(C_SILVER, 6.4, "normal");
      doc.text(row.qtyStr, cX.qty, hy, { align: "right" });
      doc.text(row.avgStr, cX.avg, hy, { align: "right" });
      doc.text(row.lastStr, cX.last, hy, { align: "right" });

      setMono(C_WHITE, 6.6, "bold");
      doc.text(formatRpWhole(row.mktVal), cX.mkt, hy, { align: "right" });

      setMono(row.pnlPct >= 0 ? C_GREEN : C_RED, 6.6, "bold");
      doc.text(`${row.pnlPct >= 0 ? "+" : ""}${row.pnlPct.toFixed(1)}%`, cX.pnl, hy, {
        align: "right"
      });

      setMono(C_SILVER, 6.4, "normal");
      doc.text(`${row.weightPct.toFixed(1)}%`, cX.wgt, hy, { align: "right" });

      const sig = row.sig;
      const sigCol =
        sig?.status === "DANGER"
          ? C_RED
          : sig?.status === "WARN"
          ? C_GOLD
          : sig?.status === "PROFIT"
          ? C_GREEN
          : row.kind === "FUND"
          ? C_CYAN
          : C_SILVER;
      setMono(sigCol, 6.2, "bold");
      doc.text(trunc(sig ? `[${sig.badge}]` : "[HOLD]", 16), cX.sig, hy);

      hy += 5.7;
    });
  }

  // Bottom Trading Audit Footer inside Portfolio Panel
  const audY = r3Y + r3H - 7.6;
  doc.setFillColor(...BG_PANEL_ALT);
  doc.rect(margin + 0.15, audY, contentW - 0.3, 7.45, "F");
  hLine(margin, audY, pageW - margin, BORDER, 0.2);

  if (recap.behavior) {
    setMono(C_MUTED, 6.1, "bold");
    doc.text("AUDIT:", margin + 2.6, audY + 4.8);
    setMono(C_SILVER, 6.2, "normal");
    doc.text(
      `TRADES ${recap.behavior.totalTrades}  |  WIN RATE ${recap.behavior.winRatePct.toFixed(
        1
      )}%  |  PASSIVE INC +${formatRpWhole(
        recap.behavior.totalPassiveIncome
      )}  |  T+2 PENALTY ${formatRpWhole(recap.behavior.totalPenalties)}`,
      margin + 15.5,
      audY + 4.8
    );
  } else {
    setMono(C_MUTED, 6.1, "normal");
    doc.text("AUDIT: NO TRADING EXECUTION HISTORY RECORDED.", margin + 2.6, audY + 4.8);
  }

  // ==================== 6. ROW 4: DIRECTIVES & RISK ALERTS (219.5..282mm) ====================
  const r4Y = 219.5;
  const r4H = 63.0;
  drawPanel(margin, r4Y, contentW, r4H, "ACTION DIRECTIVES & RISK ALERTS", "ACTN <GO>");

  let dy = r4Y + 10.5;
  (recap.actionPlans || []).forEach((ap, idx) => {
    if (dy > r4Y + r4H - 6) return;
    const sevCol =
      ap.severity === "RED" ? C_RED : ap.severity === "AMBER" ? C_GOLD : C_GREEN;

    // Severity tag box
    doc.setFillColor(...BG_PANEL_ALT);
    doc.setDrawColor(...sevCol);
    doc.setLineWidth(0.25);
    doc.rect(margin + 2.6, dy - 3.3, 25.5, 4.6, "FD");
    setMono(sevCol, 6.0, "bold");
    doc.text(`0${idx + 1} ${trunc(ap.tag, 10)}`, margin + 4.0, dy);

    setSans(C_WHITE, 7.5, "normal");
    const wrapped = doc.splitTextToSize(ap.text, contentW - 33.5);
    doc.text(wrapped, margin + 31.0, dy);

    const stepH = Math.max(7.2, wrapped.length * 3.7 + 3.2);
    dy += stepH;
    if (idx < recap.actionPlans.length - 1 && dy < r4Y + r4H - 4) {
      hLine(margin + 2.4, dy - 2.6, pageW - margin - 2.4, BORDER, 0.15);
    }
  });

  // ==================== 7. TERMINAL STATUS BAR FOOTER (286..297mm) ====================
  doc.setFillColor(...BG_CMD);
  doc.rect(0, 286.5, pageW, 10.5, "F");
  hLine(0, 286.5, pageW, C_AMBER, 0.35);

  setMono(C_AMBER, 6.5, "bold");
  doc.text("PERSONAL FINANCE TERMINAL  v2.17", margin, 292.6);

  setMono(C_SILVER, 6.2, "normal");
  doc.text("DATA: LIVE GOOGLE SHEETS  |  CONFIDENTIAL", pageW / 2, 292.6, { align: "center" });

  setMono(C_WHITE, 6.5, "bold");
  doc.text(`${String(recap.periodLabel || "").toUpperCase()}  |  PG 1/1`, pageW - margin, 292.6, {
    align: "right"
  });

  const safeSlug = recap.periodLabel.replace(/\s+/g, "_");
  doc.save(`Terminal_Recap_${safeSlug}.pdf`);
}
