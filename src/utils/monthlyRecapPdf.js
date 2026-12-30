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
import { isInternalRdnWithdrawTx, isRdnOnlyTx } from "./liveCashEngine.js";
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
  mutualFunds = [],
  accountSettings = null
}) {
  const budgetStats = computeBudgetAndBurnRate({
    transactions,
    categories,
    budgets,
    budgetConfig,
    accountSettings,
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
    if (isRdnOnlyTx(tx)) return;
    const amt = Number(tx.amount) || 0;
    const cid = Number(tx.id_category);
    if (Number(tx.type) === 1) {
      if (isInternalRdnWithdrawTx(tx, accountSettings) || cid === 1 || cid === 6) return;
      income += amt;
    } else {
      if (cid === 46) return;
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
    .filter((t) => !isRdnOnlyTx(t) && Number(t.type) === 0 && Number(t.id_category) !== 42 && Number(t.id_category) !== 46)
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
      normalizedEvents: normEvents,
      cashPosition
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
      timeZone: "Asia/Jakarta",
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
 * Render & download a Clean Light-Editorial 1-Page A4 Wealth Recap PDF
 * Pure white background, crisp dark ink, emerald & slate accents, dynamic compact spacing (no awkward voids).
 */
export function downloadMonthlyRecapPdf(recap, { save = true } = {}) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = 210;
  const pageH = 297;
  const margin = 11;
  const contentW = pageW - margin * 2; // 188mm

  // Clean White Editorial Palette
  const BG_WHITE = [255, 255, 255];    // #FFFFFF pure canvas
  const BG_CARD = [248, 250, 252];     // #F8FAFC subtle cool card fill
  const BG_SOFT = [241, 245, 249];     // #F1F5F9 zebra / header strip
  const BORDER = [226, 232, 240];      // #E2E8F0 crisp light border
  const BORDER_STRONG = [203, 213, 225]; // #CBD5E1 subtle divider
  const TRACK = [226, 232, 240];       // #E2E8F0 progress track

  const INK_BLACK = [15, 23, 42];      // #0F172A primary dark text
  const INK_BODY = [51, 65, 85];       // #334155 secondary dark text
  const INK_MUTED = [100, 116, 139];   // #64748B subtle labels

  const C_EMERALD = [5, 150, 105];     // #059669 primary accent
  const C_EMERALD_SOFT = [236, 253, 245];
  const C_RED = [220, 38, 38];         // #DC2626 negative / danger
  const C_RED_SOFT = [254, 242, 242];
  const C_AMBER = [217, 119, 6];       // #D97706 warning accent
  const C_AMBER_SOFT = [255, 251, 235];
  const C_BLUE = [2, 132, 199];        // #0284C7 defensive / bond accent

  const setSans = (rgb, size = 8, style = "normal") => {
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
  };

  const hLine = (x1, yPos, x2, color = BORDER, weight = 0.25) => {
    doc.setDrawColor(color[0], color[1], color[2]);
    doc.setLineWidth(weight);
    doc.line(x1, yPos, x2, yPos);
  };

  const drawCard = (x, y, w, h, title = "", rightTag = "", fill = BG_WHITE) => {
    doc.setFillColor(fill[0], fill[1], fill[2]);
    doc.setDrawColor(BORDER_STRONG[0], BORDER_STRONG[1], BORDER_STRONG[2]);
    doc.setLineWidth(0.28);
    doc.roundedRect(x, y, w, h, 2, 2, "FD");

    if (title) {
      // Subtle top-left emerald accent bar ornament
      doc.setFillColor(C_EMERALD[0], C_EMERALD[1], C_EMERALD[2]);
      doc.rect(x + 2.8, y + 3.0, 1.1, 3.6, "F");

      setSans(INK_BLACK, 7.6, "bold");
      doc.text(title, x + 5.2, y + 5.9);
      if (rightTag) {
        setSans(INK_MUTED, 6.8, "normal");
        doc.text(rightTag, x + w - 3.0, y + 5.9, { align: "right" });
      }
      hLine(x + 2.8, y + 8.0, x + w - 2.8, BORDER, 0.2);
    }
  };

  const trunc = (str, maxLen) => {
    const s = String(str || "");
    return s.length > maxLen ? s.slice(0, Math.max(1, maxLen - 1)) + "…" : s;
  };

  const fmtIdNum = (val) => Math.round(Number(val) || 0).toLocaleString("id-ID");

  const kpiFontSize = (str) => {
    const len = String(str || "").length;
    if (len >= 17) return 9.2;
    if (len >= 14) return 10.2;
    return 11.2;
  };

  const bs = recap.budgetStats || {};
  const cf = recap.cashflow || {};
  const liq = recap.liquidity || {};
  const port = recap.portfolio || {};

  // ==================== 0. PURE WHITE BACKGROUND + TOP ORNAMENT ====================
  doc.setFillColor(...BG_WHITE);
  doc.rect(0, 0, pageW, pageH, "F");
  doc.setFillColor(...C_EMERALD);
  doc.rect(0, 0, pageW, 1.8, "F");

  // ==================== 1. EDITORIAL HEADER ====================
  let y = 8.5;
  doc.setFillColor(...C_EMERALD_SOFT);
  doc.setDrawColor(167, 243, 208);
  doc.setLineWidth(0.25);
  doc.roundedRect(margin, y - 3.6, 29.5, 5.2, 1.2, 1.2, "FD");
  setSans(C_EMERALD, 6.6, "bold");
  doc.text("PERSONAL FINANCE", margin + 14.75, y - 0.1, { align: "center" });

  setSans(INK_BLACK, 12.2, "bold");
  doc.text("Laporan Keuangan Bulanan", margin + 32.5, y + 0.3);

  setSans(INK_BLACK, 8.2, "bold");
  doc.text(String(recap.periodLabel || "-"), pageW - margin, y - 0.8, { align: "right" });
  setSans(INK_MUTED, 6.8, "normal");
  doc.text(`Dicetak ${recap.generatedAt}`, pageW - margin, y + 2.6, { align: "right" });

  y += 5.4;
  hLine(margin, y, pageW - margin, BORDER_STRONG, 0.3);
  y += 3.2;

  // ==================== 2. COMPACT SUMMARY RIBBON ====================
  doc.setFillColor(...BG_CARD);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.22);
  doc.roundedRect(margin, y, contentW, 8.2, 1.5, 1.5, "FD");

  const summaryRibbon = [
    { lbl: "Kekayaan Bersih", val: formatCompactRp(liq.asetBersih), col: INK_BLACK },
    { lbl: "Kas Bersih", val: formatCompactRp(liq.cashBersih), col: liq.cashBersih >= 0 ? C_EMERALD : C_RED },
    { lbl: "Savings Rate", val: `${cf.savingsRate}%`, col: cf.savingsRate >= 20 ? C_EMERALD : INK_BLACK },
    {
      lbl: bs.masterCapActive ? `Plafon ${bs.spendCapPct}%` : "Konsumsi",
      val: bs.masterCapActive ? `${Math.round(bs.masterUsedPct)}% Terpakai` : formatCompactRp(cf.konsumsiExpense),
      col: bs.masterStatus === "OVER" ? C_RED : bs.masterStatus === "WARN" ? C_AMBER : C_EMERALD
    },
    {
      lbl: "Return Portofolio",
      val: `${port.totalUnrealized >= 0 ? "+" : ""}${port.pctTotal}%`,
      col: port.totalUnrealized >= 0 ? C_EMERALD : C_RED
    },
    {
      lbl: "XIRR",
      val: recap.latestXirr !== null ? `${recap.latestXirr >= 0 ? "+" : ""}${recap.latestXirr.toFixed(1)}%` : "-",
      col: recap.latestXirr !== null && recap.latestXirr >= 0 ? C_EMERALD : INK_BODY
    }
  ];

  const ribStep = contentW / summaryRibbon.length;
  summaryRibbon.forEach((it, idx) => {
    const cx = margin + 3.0 + idx * ribStep;
    setSans(INK_MUTED, 5.9, "normal");
    doc.text(it.lbl, cx, y + 3.2);
    setSans(it.col, 7.2, "bold");
    doc.text(it.val, cx, y + 6.5);
    if (idx < summaryRibbon.length - 1) {
      const divX = margin + (idx + 1) * ribStep - 1.5;
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.2);
      doc.line(divX, y + 1.8, divX, y + 6.4);
    }
  });

  y += 11.2;

  // ==================== 3. ROW 1: 4 COMPACT KPI CARDS ====================
  const kpiH = 27.5;
  const kpiGap = 2.8;
  const kpiW = (contentW - kpiGap * 3) / 4;

  // KPI 1: NET WEALTH
  const x1 = margin;
  drawCard(x1, y, kpiW, kpiH, "Kekayaan Bersih");
  const nwStr = formatRpWhole(liq.asetBersih);
  setSans(INK_BLACK, kpiFontSize(nwStr), "bold");
  doc.text(nwStr, x1 + 3.0, y + 13.5);

  const barW1 = kpiW - 6.0;
  const barY1 = y + 16.2;
  doc.setFillColor(...TRACK);
  doc.roundedRect(x1 + 3.0, barY1, barW1, 2.0, 0.8, 0.8, "F");
  const wKas = (Math.max(0, liq.alloc.kasPct) / 100) * barW1;
  const wStk = (Math.max(0, liq.alloc.stockPct) / 100) * barW1;
  const wDef = Math.max(0, barW1 - wKas - wStk);
  if (wKas > 0) { doc.setFillColor(...C_EMERALD); doc.rect(x1 + 3.0, barY1, wKas, 2.0, "F"); }
  if (wStk > 0) { doc.setFillColor(...C_AMBER); doc.rect(x1 + 3.0 + wKas, barY1, wStk, 2.0, "F"); }
  if (wDef > 0) { doc.setFillColor(...C_BLUE); doc.rect(x1 + 3.0 + wKas + wStk, barY1, wDef, 2.0, "F"); }

  setSans(INK_BODY, 6.2, "normal");
  doc.text(
    `Kas ${liq.alloc.kasPct.toFixed(0)}% · Saham ${liq.alloc.stockPct.toFixed(0)}% · Def ${liq.alloc.defPct.toFixed(0)}%`,
    x1 + 3.0,
    y + 21.5
  );
  setSans(INK_MUTED, 6.1, "normal");
  doc.text(`Total Investasi: ${formatCompactRp(port.totalAset)}`, x1 + 3.0, y + 25.0);

  // KPI 2: LIQUIDITY
  const x2 = x1 + kpiW + kpiGap;
  drawCard(x2, y, kpiW, kpiH, "Kas & Likuiditas");
  const cbStr = formatRpWhole(liq.cashBersih);
  setSans(liq.cashBersih >= 0 ? C_EMERALD : C_RED, kpiFontSize(cbStr), "bold");
  doc.text(cbStr, x2 + 3.0, y + 13.5);
  setSans(INK_MUTED, 6.2, "normal");
  doc.text("Rekening BCA", x2 + 3.0, y + 17.8);
  setSans(INK_BLACK, 6.4, "bold");
  doc.text(formatRpWhole(liq.saldoBca), x2 + kpiW - 3.0, y + 17.8, { align: "right" });
  setSans(INK_MUTED, 6.2, "normal");
  doc.text("Saldo RDN", x2 + 3.0, y + 21.4);
  setSans(C_BLUE, 6.4, "bold");
  doc.text(formatRpWhole(liq.cashRdn), x2 + kpiW - 3.0, y + 21.4, { align: "right" });
  setSans(INK_MUTED, 6.2, "normal");
  doc.text("Tagihan CC", x2 + 3.0, y + 25.0);
  setSans(liq.tagihanCc > 0 ? C_RED : INK_BODY, 6.4, "bold");
  doc.text(liq.tagihanCc > 0 ? `-${formatRpWhole(liq.tagihanCc)}` : "Rp 0", x2 + kpiW - 3.0, y + 25.0, {
    align: "right"
  });

  // KPI 3: CASHFLOW
  const x3 = x2 + kpiW + kpiGap;
  drawCard(x3, y, kpiW, kpiH, "Arus Kas Bulan Ini");
  const ncStr = `${cf.netCashflow >= 0 ? "+" : "-"}${formatRpWhole(Math.abs(cf.netCashflow))}`;
  setSans(cf.netCashflow >= 0 ? C_EMERALD : C_RED, kpiFontSize(ncStr), "bold");
  doc.text(ncStr, x3 + 3.0, y + 13.5);
  setSans(INK_MUTED, 6.2, "normal");
  doc.text("Pemasukan", x3 + 3.0, y + 17.8);
  setSans(C_EMERALD, 6.4, "bold");
  doc.text(formatRpWhole(cf.income), x3 + kpiW - 3.0, y + 17.8, { align: "right" });
  setSans(INK_MUTED, 6.2, "normal");
  doc.text("Konsumsi", x3 + 3.0, y + 21.4);
  setSans(INK_BLACK, 6.4, "bold");
  doc.text(formatRpWhole(cf.konsumsiExpense), x3 + kpiW - 3.0, y + 21.4, { align: "right" });
  setSans(INK_MUTED, 6.2, "normal");
  doc.text("Alokasi Investasi", x3 + 3.0, y + 25.0);
  setSans(C_BLUE, 6.4, "bold");
  doc.text(formatRpWhole(cf.investOutflow), x3 + kpiW - 3.0, y + 25.0, { align: "right" });

  // KPI 4: MASTER CAP
  const x4 = x3 + kpiW + kpiGap;
  drawCard(x4, y, kpiW, kpiH, "Plafon Konsumsi");
  if (bs.masterCapActive) {
    const capCol = bs.masterStatus === "OVER" ? C_RED : bs.masterStatus === "WARN" ? C_AMBER : C_EMERALD;
    setSans(capCol, 10.6, "bold");
    doc.text(`${Math.round(bs.masterUsedPct)}% Terpakai`, x4 + 3.0, y + 13.5);
    setSans(INK_MUTED, 6.2, "normal");
    doc.text(`Batas ${bs.spendCapPct}%`, x4 + 3.0, y + 17.8);
    setSans(INK_BLACK, 6.4, "bold");
    doc.text(formatRpWhole(bs.masterConsumptionCap), x4 + kpiW - 3.0, y + 17.8, { align: "right" });
    setSans(INK_MUTED, 6.2, "normal");
    doc.text(bs.masterRemaining >= 0 ? "Sisa Plafon" : "Melewati", x4 + 3.0, y + 21.4);
    setSans(capCol, 6.4, "bold");
    doc.text(
      `${bs.masterRemaining >= 0 ? "+" : "-"}${formatRpWhole(Math.abs(bs.masterRemaining))}`,
      x4 + kpiW - 3.0,
      y + 21.4,
      { align: "right" }
    );
    setSans(INK_MUTED, 6.0, "normal");
    doc.text(`Basis ${formatMonthLabel(bs.prevMonthKey)}`, x4 + 3.0, y + 25.0);
    setSans(INK_BODY, 6.2, "normal");
    doc.text(formatCompactRp(bs.incomeBasis), x4 + kpiW - 3.0, y + 25.0, { align: "right" });
  } else {
    setSans(INK_BLACK, 9.8, "bold");
    doc.text(`${formatCompactRp(bs.dailyVariableBurn)}/hr`, x4 + 3.0, y + 13.5);
    setSans(INK_MUTED, 6.2, "normal");
    doc.text("Proyeksi Akhir", x4 + 3.0, y + 17.8);
    setSans(INK_BLACK, 6.4, "bold");
    doc.text(formatRpWhole(bs.projectedMonthEndExpense), x4 + kpiW - 3.0, y + 17.8, { align: "right" });
    setSans(INK_MUTED, 6.2, "normal");
    doc.text("Transaksi", x4 + 3.0, y + 21.4);
    setSans(INK_BLACK, 6.4, "bold");
    doc.text(`${cf.txCount} trx`, x4 + kpiW - 3.0, y + 21.4, { align: "right" });
    setSans(INK_MUTED, 6.0, "normal");
    doc.text("Belum ada basis bulan lalu", x4 + 3.0, y + 25.0);
  }

  y += kpiH + 3.2;

  // ==================== 4. ROW 2: DYNAMIC 2-COLUMN ANALYTICS ====================
  const colGap = 3.2;
  const colW = (contentW - colGap) / 2;
  const topCats = (cf.topCategories || []).slice(0, 6);
  const subList = (bs.allBudgetedItems || []).slice(0, 4);

  // Measure dynamic height cleanly so neither column has wasted blank voids
  const leftNeededH =
    15.5 + (topCats.length > 0 ? topCats.length * 8.2 : 10);
  const rightNeededH =
    11.0 +
    (bs.masterCapActive ? 14.0 : 0) +
    10.0 +
    (subList.length > 0 ? 5.5 + subList.length * 5.0 : 5.5) +
    (bs.unbudgetedConsumption > 0 ? 6.5 : 1.5);
  const r2H = Math.max(40, Math.max(leftNeededH, rightNeededH));

  // LEFT PANEL: SPEND BREAKDOWN
  const lx = margin;
  const momStr =
    cf.momKonsumsiPct !== null
      ? `vs bln lalu ${cf.momKonsumsiPct >= 0 ? "+" : ""}${cf.momKonsumsiPct}%`
      : "Perbandingan bln lalu -";
  drawCard(lx, y, colW, r2H, "Rincian Pengeluaran (Non-Invest)", momStr);

  let cy = y + 12.2;
  setSans(INK_MUTED, 6.4, "normal");
  doc.text(`Total Konsumsi: ${formatRpWhole(cf.konsumsiExpense)}`, lx + 3.0, cy);
  setSans(INK_MUTED, 6.2, "normal");
  doc.text(`${cf.txCount} transaksi tercatat`, lx + colW - 3.0, cy, { align: "right" });
  cy += 4.6;

  if (topCats.length === 0) {
    setSans(INK_MUTED, 7.2, "normal");
    doc.text("Belum ada catatan pengeluaran konsumsi pada periode ini.", lx + 3.0, cy + 2);
  } else {
    const maxCatTotal = Math.max(...topCats.map((c) => c.total), 1);
    topCats.forEach((cat, idx) => {
      const barMaxW = colW - 6.0;
      setSans(INK_BLACK, 7.0, idx === 0 ? "bold" : "normal");
      doc.text(trunc(cat.name, 24), lx + 3.0, cy);
      setSans(INK_MUTED, 6.3, "normal");
      doc.text(`${cat.count}x`, lx + 50, cy);
      setSans(INK_BLACK, 7.0, "bold");
      doc.text(formatRpWhole(cat.total), lx + colW - 12.5, cy, { align: "right" });
      setSans(idx === 0 ? C_AMBER : INK_MUTED, 6.5, "bold");
      doc.text(`${cat.pct.toFixed(0)}%`, lx + colW - 3.0, cy, { align: "right" });

      doc.setFillColor(...TRACK);
      doc.roundedRect(lx + 3.0, cy + 1.3, barMaxW, 1.8, 0.6, 0.6, "F");
      const fillW = Math.max(1.5, (cat.total / maxCatTotal) * barMaxW);
      doc.setFillColor(...(idx === 0 ? C_EMERALD : idx === 1 ? C_BLUE : [148, 163, 184]));
      doc.roundedRect(lx + 3.0, cy + 1.3, fillW, 1.8, 0.6, 0.6, "F");

      cy += 8.0;
    });
  }

  // RIGHT PANEL: BUDGET & BURN MONITOR
  const rx = lx + colW + colGap;
  drawCard(rx, y, colW, r2H, "Kontrol Plafon & Laju Harian");

  let by = y + 12.2;
  const bW = colW - 6.0;
  if (bs.masterCapActive) {
    const mCol = bs.masterStatus === "OVER" ? C_RED : bs.masterStatus === "WARN" ? C_AMBER : C_EMERALD;
    setSans(INK_BODY, 6.5, "bold");
    doc.text(`Plafon Konsumsi (${bs.spendCapPct}%)`, rx + 3.0, by);
    setSans(mCol, 6.6, "bold");
    doc.text(
      `${formatCompactRp(bs.monthConsumptionSpent)} / ${formatCompactRp(bs.masterConsumptionCap)} (${Math.round(bs.masterUsedPct)}%)`,
      rx + colW - 3.0,
      by,
      { align: "right" }
    );
    doc.setFillColor(...TRACK);
    doc.roundedRect(rx + 3.0, by + 1.4, bW, 2.2, 0.7, 0.7, "F");
    doc.setFillColor(...mCol);
    doc.roundedRect(rx + 3.0, by + 1.4, Math.min(bW, (bs.masterUsedPct / 100) * bW), 2.2, 0.7, 0.7, "F");
    by += 6.8;

    const invCol = bs.investProgressPct >= 100 ? C_EMERALD : C_BLUE;
    setSans(INK_BODY, 6.5, "bold");
    doc.text(`Target Investasi (${bs.investTargetPct}%)`, rx + 3.0, by);
    setSans(invCol, 6.6, "bold");
    doc.text(
      `${formatCompactRp(bs.investOutflow)} / ${formatCompactRp(bs.investTargetAmount)} (${Math.round(bs.investProgressPct)}%)`,
      rx + colW - 3.0,
      by,
      { align: "right" }
    );
    doc.setFillColor(...TRACK);
    doc.roundedRect(rx + 3.0, by + 1.4, bW, 1.8, 0.6, 0.6, "F");
    doc.setFillColor(...invCol);
    doc.roundedRect(rx + 3.0, by + 1.4, Math.min(bW, (bs.investProgressPct / 100) * bW), 1.8, 0.6, 0.6, "F");
    by += 6.4;
  }

  // Pace box
  doc.setFillColor(...BG_CARD);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.2);
  doc.roundedRect(rx + 3.0, by - 1.8, bW, 8.2, 1.2, 1.2, "FD");
  setSans(INK_MUTED, 6.0, "normal");
  doc.text(bs.isCurrentMonth ? `Batas Aman/Hari (${bs.daysRemaining} hari lagi)` : "Rata-rata Harian", rx + 5.0, by + 1.2);
  setSans(bs.isOverSafePool ? C_RED : C_EMERALD, 7.2, "bold");
  doc.text(
    bs.hasAnyBudget && bs.isCurrentMonth
      ? bs.isOverSafePool
        ? `Lewat ${formatCompactRp(Math.abs(bs.safePoolRemaining))}`
        : `${formatRpWhole(bs.safeToSpendDaily)} / hari`
      : `${formatRpWhole(bs.dailyVariableBurn)} / hari`,
    rx + 5.0,
    by + 4.8
  );

  setSans(INK_MUTED, 6.0, "normal");
  doc.text(bs.isPastMonth ? "Realisasi Konsumsi" : "Proyeksi Akhir Bulan", rx + colW * 0.54, by + 1.2);
  setSans(INK_BLACK, 7.2, "bold");
  doc.text(formatCompactRp(bs.projectedMonthEndExpense), rx + colW * 0.54, by + 4.8);
  if (bs.projectedVsBudget !== null) {
    setSans(bs.projectedVsBudget >= 0 ? C_EMERALD : C_RED, 6.5, "bold");
    doc.text(
      `${bs.projectedVsBudget >= 0 ? "Sisa " : "Lebih "}${formatCompactRp(Math.abs(bs.projectedVsBudget))}`,
      rx + colW - 4.6,
      by + 4.8,
      { align: "right" }
    );
  }
  by += 9.8;

  if (subList.length > 0) {
    setSans(INK_MUTED, 6.0, "bold");
    doc.text("Sub-Limit Kategori", rx + 3.0, by);
    doc.text("Terpakai / Batas", rx + colW - 15.0, by, { align: "right" });
    doc.text("Status", rx + colW - 3.0, by, { align: "right" });
    hLine(rx + 3.0, by + 1.2, rx + colW - 3.0, BORDER, 0.2);
    by += 4.4;

    subList.forEach((it) => {
      if (by > y + r2H - 7) return;
      const stCol = it.status === "OVER" ? C_RED : it.status === "WARN" ? C_AMBER : C_EMERALD;
      setSans(INK_BLACK, 6.6, "normal");
      doc.text(trunc(it.name, 20), rx + 3.0, by);
      setSans(INK_BODY, 6.4, "normal");
      doc.text(
        `${formatCompactRp(it.spent)} / ${formatCompactRp(it.budget)}`,
        rx + colW - 15.0,
        by,
        { align: "right" }
      );
      setSans(stCol, 6.4, "bold");
      doc.text(it.status, rx + colW - 3.0, by, { align: "right" });
      by += 4.8;
    });
  } else {
    setSans(INK_MUTED, 6.4, "normal");
    const noSubLines = doc.splitTextToSize(
      "Belum ada sub-limit per kategori — konsumsi mengacu ke plafon utama.",
      bW
    );
    doc.text(noSubLines, rx + 3.0, by + 0.5);
  }

  if (bs.unbudgetedConsumption > 0) {
    hLine(rx + 3.0, y + r2H - 6.8, rx + colW - 3.0, BORDER, 0.2);
    setSans(INK_MUTED, 6.3, "normal");
    doc.text(
      `Pengeluaran Fleksibel (${(bs.unbudgetedConsumptionItems || []).length} kategori)`,
      rx + 3.0,
      y + r2H - 2.6
    );
    setSans(INK_BLACK, 6.6, "bold");
    doc.text(formatRpWhole(bs.unbudgetedConsumption), rx + colW - 3.0, y + r2H - 2.6, {
      align: "right"
    });
  }

  y += r2H + 3.2;

  // ==================== 5. ROW 3: PORTFOLIO HOLDINGS (DYNAMIC HEIGHT) ====================
  const signalBySymbol = {};
  (recap.rulesEval?.holdingSignals || []).forEach((s) => {
    signalBySymbol[s.symbol] = s;
  });

  const stockList = (port.topHoldings || []).slice(0, 7).map((h) => ({
    kind: "STOCK",
    label: h.symbol,
    qtyStr: fmtIdNum((Number(h.qty) || 0) / 100) + " Lot",
    avgStr: fmtIdNum(h.avg_price),
    lastStr: fmtIdNum(h.last_price),
    mktVal: Number(h.market_value) || 0,
    pnlPct: Number(h.unrealized_pct) || 0,
    weightPct: port.totalAset > 0 ? ((Number(h.market_value) || 0) / port.totalAset) * 100 : 0,
    sig: signalBySymbol[h.symbol] || null
  }));

  const fundList = (port.topFunds || []).slice(0, 2).map((f) => ({
    kind: "FUND",
    label: trunc(String(f.symbol || "").replace(/^RD:/i, "RD "), 16),
    qtyStr: Number(f.qty || 0).toFixed(1) + " Unit",
    avgStr: fmtIdNum(f.avg_price),
    lastStr: fmtIdNum(f.last_price),
    mktVal: Number(f.market_value) || 0,
    pnlPct: Number(f.unrealized_pct) || 0,
    weightPct: port.totalAset > 0 ? ((Number(f.market_value) || 0) / port.totalAset) * 100 : 0,
    sig: { status: "OK", badge: "DEFENSIF" }
  }));

  const tableRows = [...stockList, ...fundList];
  const rowH = 5.6;
  const rowsBodyH = tableRows.length > 0 ? tableRows.length * rowH + 2.0 : 10.0;
  const r3H = 29.5 + rowsBodyH;

  drawCard(
    margin,
    y,
    contentW,
    r3H,
    "Portofolio Investasi & Evaluasi Risiko",
    `Periode: ${port.periodLabel || "-"}`
  );

  const psY = y + 12.2;
  const pMetrics = [
    { lbl: "Total Portofolio", val: formatRpWhole(port.totalAset), col: INK_BLACK },
    { lbl: "Saham Aktif", val: `${formatCompactRp(port.stockAset)} (${port.stockCount})`, col: INK_BLACK },
    {
      lbl: "Aset Defensif",
      val: `${formatCompactRp(port.defensiveAset)} (${recap.rulesEval ? recap.rulesEval.defensivePct.toFixed(0) : 0}%)`,
      col: C_BLUE
    },
    {
      lbl: "Unrealized P&L",
      val: `${port.totalUnrealized >= 0 ? "+" : "-"}${formatCompactRp(Math.abs(port.totalUnrealized))} (${port.pctTotal}%)`,
      col: port.totalUnrealized >= 0 ? C_EMERALD : C_RED
    },
    {
      lbl: "Konsentrasi Top-3",
      val: recap.rulesEval ? `${recap.rulesEval.top3Pct.toFixed(1)}% / 65%` : "-",
      col: recap.rulesEval && recap.rulesEval.top3Pct > 65 ? C_RED : C_EMERALD
    }
  ];
  const pmW = (contentW - 6.0) / pMetrics.length;
  pMetrics.forEach((m, i) => {
    const mx = margin + 3.0 + i * pmW;
    setSans(INK_MUTED, 6.0, "normal");
    doc.text(m.lbl, mx, psY);
    setSans(m.col, 7.2, "bold");
    doc.text(m.val, mx, psY + 3.6);
  });

  // Table header
  let hy = psY + 8.6;
  const cX = {
    sym: margin + 3.5,
    qty: margin + 45,
    avg: margin + 63,
    last: margin + 81,
    mkt: margin + 109,
    pnl: margin + 127,
    wgt: margin + 141,
    sig: margin + 146
  };

  doc.setFillColor(...BG_SOFT);
  doc.rect(margin + 2.2, hy - 3.3, contentW - 4.4, 4.8, "F");
  setSans(INK_MUTED, 6.2, "bold");
  doc.text("Aset / Ticker", cX.sym, hy);
  doc.text("Lot / Unit", cX.qty, hy, { align: "right" });
  doc.text("Avg", cX.avg, hy, { align: "right" });
  doc.text("Harga", cX.last, hy, { align: "right" });
  doc.text("Nilai Pasar", cX.mkt, hy, { align: "right" });
  doc.text("P&L %", cX.pnl, hy, { align: "right" });
  doc.text("Bobot", cX.wgt, hy, { align: "right" });
  doc.text("Sinyal", cX.sig, hy);
  hy += 4.9;

  if (tableRows.length === 0) {
    setSans(INK_MUTED, 7.0, "normal");
    doc.text("Belum ada data portofolio pada periode ini.", margin + 3.5, hy + 2.5);
  } else {
    tableRows.forEach((row, idx) => {
      if (idx % 2 === 1) {
        doc.setFillColor(...BG_CARD);
        doc.rect(margin + 2.2, hy - 3.6, contentW - 4.4, rowH, "F");
      }
      setSans(row.kind === "STOCK" ? INK_BLACK : C_BLUE, 7.0, "bold");
      doc.text(row.label, cX.sym, hy);

      setSans(INK_BODY, 6.7, "normal");
      doc.text(row.qtyStr, cX.qty, hy, { align: "right" });
      doc.text(row.avgStr, cX.avg, hy, { align: "right" });
      doc.text(row.lastStr, cX.last, hy, { align: "right" });

      setSans(INK_BLACK, 6.9, "bold");
      doc.text(formatRpWhole(row.mktVal), cX.mkt, hy, { align: "right" });

      setSans(row.pnlPct >= 0 ? C_EMERALD : C_RED, 6.9, "bold");
      doc.text(`${row.pnlPct >= 0 ? "+" : ""}${row.pnlPct.toFixed(1)}%`, cX.pnl, hy, {
        align: "right"
      });

      setSans(INK_BODY, 6.7, "normal");
      doc.text(`${row.weightPct.toFixed(1)}%`, cX.wgt, hy, { align: "right" });

      const sig = row.sig;
      const sigCol =
        sig?.status === "DANGER"
          ? C_RED
          : sig?.status === "WARN"
          ? C_AMBER
          : sig?.status === "PROFIT"
          ? C_EMERALD
          : row.kind === "FUND"
          ? C_BLUE
          : INK_MUTED;
      setSans(sigCol, 6.5, "bold");
      doc.text(trunc(sig ? sig.badge : "HOLD", 22), cX.sig, hy);

      hy += rowH;
    });
  }

  // Portfolio audit bar inside card bottom
  const audY = y + r3H - 6.8;
  doc.setFillColor(...BG_CARD);
  doc.rect(margin + 0.4, audY, contentW - 0.8, 6.4, "F");
  hLine(margin + 0.4, audY, pageW - margin - 0.4, BORDER, 0.2);

  if (recap.behavior) {
    setSans(INK_MUTED, 6.4, "bold");
    doc.text("Ringkasan Eksekusi:", margin + 3.2, audY + 4.2);
    setSans(INK_BODY, 6.4, "normal");
    doc.text(
      `${recap.behavior.totalTrades} transaksi  |  Win Rate ${recap.behavior.winRatePct.toFixed(
        1
      )}%  |  Dividen & Kupon +${formatRpWhole(
        recap.behavior.totalPassiveIncome
      )}  |  Penalti T+2 ${formatRpWhole(recap.behavior.totalPenalties)}`,
      margin + 32.0,
      audY + 4.2
    );
  } else {
    setSans(INK_MUTED, 6.4, "normal");
    doc.text("Belum ada riwayat transaksi saham yang tercatat.", margin + 3.2, audY + 4.2);
  }

  y += r3H + 3.2;

  // ==================== 6. ROW 4: ACTION DIRECTIVES (DYNAMIC HEIGHT) ====================
  const plans = recap.actionPlans || [];
  const measuredPlans = plans.map((ap) => {
    setSans(INK_BODY, 7.4, "normal");
    const lines = doc.splitTextToSize(ap.text, contentW - 37.0);
    const blockH = Math.max(7.2, lines.length * 3.7 + 2.8);
    return { ap, lines, blockH };
  });
  const r4H = 11.5 + (measuredPlans.length > 0 ? measuredPlans.reduce((s, p) => s + p.blockH, 0) : 9.0);

  drawCard(margin, y, contentW, r4H, "Catatan & Aksi Prioritas");

  let dy = y + 12.0;
  if (measuredPlans.length === 0) {
    setSans(INK_MUTED, 7.2, "normal");
    doc.text("Semua indikator keuangan dalam kondisi terkendali.", margin + 3.2, dy);
  } else {
    measuredPlans.forEach((entry, idx) => {
      const { ap, lines, blockH } = entry;
      const sevCol =
        ap.severity === "RED" ? C_RED : ap.severity === "AMBER" ? C_AMBER : C_EMERALD;
      const sevBg =
        ap.severity === "RED" ? C_RED_SOFT : ap.severity === "AMBER" ? C_AMBER_SOFT : C_EMERALD_SOFT;

      doc.setFillColor(...sevBg);
      doc.setDrawColor(...sevCol);
      doc.setLineWidth(0.22);
      doc.roundedRect(margin + 3.0, dy - 3.3, 27.5, 4.7, 1.0, 1.0, "FD");
      setSans(sevCol, 6.0, "bold");
      doc.text(`${idx + 1}. ${trunc(ap.tag, 11)}`, margin + 16.75, dy - 0.1, { align: "center" });

      setSans(INK_BLACK, 7.4, "normal");
      doc.text(lines, margin + 33.5, dy);

      dy += blockH;
      if (idx < measuredPlans.length - 1) {
        hLine(margin + 3.0, dy - 2.3, pageW - margin - 3.0, BORDER, 0.18);
      }
    });
  }

  y += r4H + 5.5;

  // ==================== 7. COMPACT FOOTER DIRECTLY BELOW CONTENT (NO BIG GAP!) ====================
  const footerY = Math.min(pageH - 9.0, y);
  hLine(margin, footerY, pageW - margin, BORDER_STRONG, 0.25);
  doc.setFillColor(...C_EMERALD);
  doc.rect(margin, footerY - 0.4, 14, 0.8, "F");

  setSans(INK_MUTED, 6.5, "bold");
  doc.text("Personal Finance · Wealth Summary", margin, footerY + 4.2);

  setSans(INK_MUTED, 6.4, "normal");
  doc.text("Sumber Data: Google Sheets & Portofolio Live", pageW / 2, footerY + 4.2, { align: "center" });

  setSans(INK_BLACK, 6.5, "bold");
  doc.text(`${recap.periodLabel || "-"}  ·  Hal 1/1`, pageW - margin, footerY + 4.2, {
    align: "right"
  });

  const safeSlug = String(recap.periodLabel || "Bulanan").replace(/\s+/g, "_");
  const filename = `Wealth_Recap_${safeSlug}.pdf`;
  if (save) {
    doc.save(filename);
  }
  return { doc, filename };
}
