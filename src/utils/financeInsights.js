import {
  getMonthKey,
  getCategoryName,
  formatMonthLabel,
  formatDateShort,
  formatCompactRp,
  formatRpWhole,
  toIsoDateInputValue,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary
} from "./formatters.js";
import { getPreviousMonthKey, NON_REAL_INCOME_CAT_IDS } from "./budgetAnalytics.js";
import { resolveTxAllocation, isInternalRdnWithdrawTx, isRdnOnlyTx } from "./liveCashEngine.js";

/**
 * Resolve effective YYYY-MM focus month when user selects "all" or a specific month.
 */
export function resolveFocusMonth(transactions = [], selectedMonth = "all", referenceDate = new Date()) {
  if (selectedMonth && selectedMonth !== "all" && /^\d{4}-\d{2}$/.test(selectedMonth)) {
    return selectedMonth;
  }
  const months = Array.from(
    new Set((transactions || []).map((t) => getMonthKey(t.date)).filter((m) => /^\d{4}-\d{2}$/.test(m)))
  ).sort();
  if (months.length > 0) return months[months.length - 1];
  const wib = new Date(referenceDate.getTime() + 7 * 3600 * 1000);
  return `${wib.getUTCFullYear()}-${String(wib.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * 1. WALLET MOOD & AMBIENT ATMOSPHERE
 * Computes mood state, ambient tone, and celebratory invest-hit flag from budget & metrics.
 */
export function computeWalletMood(budgetData = null) {
  if (!budgetData || !budgetData.hasAnyBudget) {
    return {
      key: "NO_BUDGET",
      tone: "neutral",
      label: "Mode Bebas",
      sublabel: "Atur plafon agar radar ritme aktif",
      celebrate: false,
      glowColor: "rgba(148, 163, 184, 0.14)"
    };
  }

  const usedPct = budgetData.masterCapActive
    ? Number(budgetData.masterUsedPct) || 0
    : Number(budgetData.totalUsedPct) || 0;
  const pacingPct = Number(budgetData.pacingPct) || 0;
  const investHit = Boolean(
    budgetData.masterCapActive &&
      Number(budgetData.investTargetAmount) > 0 &&
      Number(budgetData.investProgressPct) >= 100
  );

  if (usedPct > 100) {
    return {
      key: "OVER",
      tone: "danger",
      label: "Plafon Jebol",
      sublabel: `${Math.round(usedPct)}% terpakai · aktifkan rem darurat`,
      celebrate: false,
      glowColor: "rgba(239, 68, 68, 0.22)"
    };
  }

  if (usedPct >= 80) {
    return {
      key: "WARNING",
      tone: "warn",
      label: "Lampu Kuning",
      sublabel: `${Math.round(usedPct)}% terpakai · jaga sisa ruang`,
      celebrate: false,
      glowColor: "rgba(234, 179, 8, 0.20)"
    };
  }

  if (investHit && usedPct <= 78) {
    return {
      key: "INVEST_GOAL",
      tone: "celebrate",
      label: "Target Invest 100%",
      sublabel: "Investasi terpenuhi & konsumsi terkendali",
      celebrate: true,
      glowColor: "rgba(16, 185, 129, 0.26)"
    };
  }

  if (budgetData.isCurrentMonth && usedPct >= 35 && usedPct > pacingPct + 14) {
    return {
      key: "FAST_PACE",
      tone: "warn",
      label: "Ritme Ngebut",
      sublabel: `Terpakai ${Math.round(usedPct)}% vs kalender ${Math.round(pacingPct)}%`,
      celebrate: false,
      glowColor: "rgba(245, 158, 11, 0.19)"
    };
  }

  if (usedPct < 35) {
    return {
      key: "SAFE_EARLY",
      tone: "calm",
      label: "Dompet Adem",
      sublabel: `Baru ${Math.round(usedPct)}% terpakai`,
      celebrate: false,
      glowColor: "rgba(16, 185, 129, 0.18)"
    };
  }

  return {
    key: "ON_TRACK",
    tone: "calm",
    label: "Jalur Sehat",
    sublabel: `${Math.round(usedPct)}% terpakai · sesuai kalender`,
    celebrate: false,
    glowColor: "rgba(16, 185, 129, 0.16)"
  };
}

/**
 * 2. INTERACTIVE CASHFLOW RIVER (SANKEY FLOW DATA)
 * 3-column flow:
 *   Col 0: Income sources (or Defisit / Kas Cadangan if expense > income)
 *   Col 1: Buckets (Konsumsi Pribadi, Peruntukan Lain, Investasi, Sisa Kas)
 *   Col 2: Top spending categories + Investasi + Tabungan Bersih
 */
export function computeCashflowSankeyData({
  transactions = [],
  categories = [],
  accountSettings = null,
  selectedMonth = "all"
}) {
  const focusMonth = selectedMonth === "all" ? "all" : selectedMonth;
  const txs =
    focusMonth === "all"
      ? transactions || []
      : (transactions || []).filter((t) => getMonthKey(t.date) === focusMonth);

  const incomeByCat = new Map();
  let totalIncome = 0;
  let totalExpense = 0;
  let investOutflow = 0;
  let selfConsumption = 0;
  let sharedConsumption = 0;
  const sharedAllocCodes = new Set();
  const catSpend = new Map(); // catId -> { id, name, selfAmt, sharedAmt, sharedAllocCodes, total }

  for (const tx of txs) {
    if (isRdnOnlyTx(tx)) continue;
    const amt = Math.max(0, Number(tx.amount) || 0);
    if (amt <= 0) continue;
    const cid = Number(tx.id_category);
    const catName = getCategoryName(categories, cid);

    if (Number(tx.type) === 1) {
      // Abaikan transfer internal (Withdraw RDN Stockbit -> BCA) & modal awal / pencairan (#1, #6)
      // agar grafik Arus Kas tidak menampilkan penarikan RDN sebagai pemasukan baru.
      if (isInternalRdnWithdrawTx(tx, accountSettings) || cid === 1 || cid === 6) {
        continue;
      }
      totalIncome += amt;
      const prev = incomeByCat.get(cid) || { id: cid, name: catName, amount: 0 };
      prev.amount += amt;
      incomeByCat.set(cid, prev);
    } else {
      if (cid === 46) continue;
      totalExpense += amt;
      if (cid === 42) {
        investOutflow += amt;
      } else {
        const alloc = resolveTxAllocation(tx);
        const allocCode = alloc?.code || "SELF";
        const isSelf = allocCode === "SELF";
        if (isSelf) {
          selfConsumption += amt;
        } else {
          sharedConsumption += amt;
          sharedAllocCodes.add(allocCode);
        }

        const prev = catSpend.get(cid) || {
          id: cid,
          name: catName,
          selfAmt: 0,
          sharedAmt: 0,
          sharedAllocCodes: new Set(),
          total: 0
        };
        if (isSelf) {
          prev.selfAmt += amt;
        } else {
          prev.sharedAmt += amt;
          prev.sharedAllocCodes.add(allocCode);
        }
        prev.total += amt;
        catSpend.set(cid, prev);
      }
    }
  }

  const resolveSharedFilter = (codeSet) =>
    codeSet && codeSet.size === 1 ? [...codeSet][0] : "SHARED";
  const globalSharedFilter = resolveSharedFilter(sharedAllocCodes);

  const netSurplus = Math.max(0, totalIncome - totalExpense);
  const deficitDraw = Math.max(0, totalExpense - totalIncome);
  const totalFlow = Math.max(totalIncome, totalExpense);

  if (totalFlow <= 0) {
    return {
      totalFlow: 0,
      totalIncome: 0,
      totalExpense: 0,
      netSurplus: 0,
      deficitDraw: 0,
      columns: [[], [], []],
      links: []
    };
  }

  // Column 0: Top 3 income sources + Lainnya (+ Kas Cadangan if deficit)
  const sortedIncomes = Array.from(incomeByCat.values()).sort((a, b) => b.amount - a.amount);
  const col0 = [];
  const topIn = sortedIncomes.slice(0, 3);
  const restIn = sortedIncomes.slice(3).reduce((a, b) => a + b.amount, 0);

  topIn.forEach((item, idx) => {
    col0.push({
      id: `in_${item.id}`,
      categoryId: item.id,
      txType: "1",
      label: item.name,
      amount: Math.round(item.amount),
      pct: (item.amount / totalFlow) * 100,
      kind: "income",
      shade: idx === 0 ? "accent" : "muted"
    });
  });
  if (restIn > 0) {
    col0.push({
      id: "in_other",
      label: "Pemasukan Lain",
      amount: Math.round(restIn),
      pct: (restIn / totalFlow) * 100,
      kind: "income",
      shade: "muted"
    });
  }
  if (deficitDraw > 0) {
    col0.push({
      id: "in_reserve",
      label: "Tarik Kas / CC",
      amount: Math.round(deficitDraw),
      pct: (deficitDraw / totalFlow) * 100,
      kind: "deficit",
      shade: "warn"
    });
  }

  // Column 1: Core Buckets
  const col1 = [];
  if (selfConsumption > 0) {
    col1.push({
      id: "mid_self",
      allocationFilter: "SELF",
      txType: "0",
      label: "Konsumsi Pribadi",
      amount: Math.round(selfConsumption),
      pct: (selfConsumption / totalFlow) * 100,
      kind: "expense",
      shade: "neutral"
    });
  }
  if (sharedConsumption > 0) {
    col1.push({
      id: "mid_shared",
      allocationFilter: globalSharedFilter,
      txType: "0",
      label: "Partner / Lainnya",
      amount: Math.round(sharedConsumption),
      pct: (sharedConsumption / totalFlow) * 100,
      kind: "shared",
      shade: "blue"
    });
  }
  if (investOutflow > 0) {
    col1.push({
      id: "mid_invest",
      categoryId: 42,
      txType: "0",
      label: "Investasi",
      amount: Math.round(investOutflow),
      pct: (investOutflow / totalFlow) * 100,
      kind: "invest",
      shade: "accent"
    });
  }
  if (netSurplus > 0) {
    col1.push({
      id: "mid_savings",
      label: "Sisa Kas",
      amount: Math.round(netSurplus),
      pct: (netSurplus / totalFlow) * 100,
      kind: "savings",
      shade: "accent-soft"
    });
  }

  // Column 2: Top 4 consumption categories + Konsumsi Lain + Investasi + Sisa Kas
  const sortedCats = Array.from(catSpend.values()).sort((a, b) => b.total - a.total);
  const topCats = sortedCats.slice(0, 4);
  const restCats = sortedCats.slice(4);
  const restSelf = restCats.reduce((a, b) => a + b.selfAmt, 0);
  const restShared = restCats.reduce((a, b) => a + b.sharedAmt, 0);
  const restSharedCodes = new Set();
  restCats.forEach((c) => c.sharedAllocCodes.forEach((code) => restSharedCodes.add(code)));
  const restSharedFilter = resolveSharedFilter(restSharedCodes);
  const restTotal = restSelf + restShared;

  const col2 = [];
  topCats.forEach((cat) => {
    const catOnlySelf = cat.selfAmt > 0 && cat.sharedAmt <= 0;
    const catOnlyShared = cat.sharedAmt > 0 && cat.selfAmt <= 0;
    col2.push({
      id: `out_cat_${cat.id}`,
      categoryId: cat.id,
      allocationFilter: catOnlySelf
        ? "SELF"
        : catOnlyShared
        ? resolveSharedFilter(cat.sharedAllocCodes)
        : null,
      txType: "0",
      label: cat.name,
      amount: Math.round(cat.total),
      pct: (cat.total / totalFlow) * 100,
      kind: "expense",
      shade: "neutral"
    });
  });
  if (restTotal > 0) {
    const restOnlySelf = restSelf > 0 && restShared <= 0;
    const restOnlyShared = restShared > 0 && restSelf <= 0;
    col2.push({
      id: "out_cat_other",
      allocationFilter: restOnlySelf
        ? "SELF"
        : restOnlyShared
        ? restSharedFilter
        : null,
      txType: "0",
      label: `Lainnya (${restCats.length} kat)`,
      amount: Math.round(restTotal),
      pct: (restTotal / totalFlow) * 100,
      kind: "expense",
      shade: "muted"
    });
  }
  if (investOutflow > 0) {
    col2.push({
      id: "out_invest",
      categoryId: 42,
      txType: "0",
      label: "Portofolio / RDN",
      amount: Math.round(investOutflow),
      pct: (investOutflow / totalFlow) * 100,
      kind: "invest",
      shade: "accent"
    });
  }
  if (netSurplus > 0) {
    col2.push({
      id: "out_savings",
      label: "Tabungan Bersih",
      amount: Math.round(netSurplus),
      pct: (netSurplus / totalFlow) * 100,
      kind: "savings",
      shade: "accent-soft"
    });
  }

  // Links Col 0 -> Col 1 (proportional distribution of inflows to buckets)
  const links = [];
  col0.forEach((src) => {
    const share = src.amount / totalFlow;
    col1.forEach((dst) => {
      const val = Math.round(dst.amount * share);
      if (val > 0) {
        links.push({
          id: `${src.id}__${dst.id}`,
          source: src.id,
          target: dst.id,
          targetCategoryId: dst.categoryId || null,
          targetAllocation: dst.allocationFilter || null,
          targetType: dst.txType || "0",
          amount: val,
          pct: (val / totalFlow) * 100,
          kind: dst.kind
        });
      }
    });
  });

  // Links Col 1 -> Col 2 (exact attribution!)
  topCats.forEach((cat) => {
    if (cat.selfAmt > 0) {
      links.push({
        id: `mid_self__out_cat_${cat.id}`,
        source: "mid_self",
        target: `out_cat_${cat.id}`,
        targetCategoryId: cat.id,
        targetAllocation: "SELF",
        targetType: "0",
        amount: Math.round(cat.selfAmt),
        pct: (cat.selfAmt / totalFlow) * 100,
        kind: "expense"
      });
    }
    if (cat.sharedAmt > 0) {
      links.push({
        id: `mid_shared__out_cat_${cat.id}`,
        source: "mid_shared",
        target: `out_cat_${cat.id}`,
        targetCategoryId: cat.id,
        targetAllocation: resolveSharedFilter(cat.sharedAllocCodes),
        targetType: "0",
        amount: Math.round(cat.sharedAmt),
        pct: (cat.sharedAmt / totalFlow) * 100,
        kind: "shared"
      });
    }
  });
  if (restSelf > 0) {
    links.push({
      id: "mid_self__out_cat_other",
      source: "mid_self",
      target: "out_cat_other",
      targetCategoryId: null,
      targetAllocation: "SELF",
      targetType: "0",
      amount: Math.round(restSelf),
      pct: (restSelf / totalFlow) * 100,
      kind: "expense"
    });
  }
  if (restShared > 0) {
    links.push({
      id: "mid_shared__out_cat_other",
      source: "mid_shared",
      target: "out_cat_other",
      targetCategoryId: null,
      targetAllocation: restSharedFilter,
      targetType: "0",
      amount: Math.round(restShared),
      pct: (restShared / totalFlow) * 100,
      kind: "shared"
    });
  }
  if (investOutflow > 0) {
    links.push({
      id: "mid_invest__out_invest",
      source: "mid_invest",
      target: "out_invest",
      targetCategoryId: 42,
      targetAllocation: null,
      targetType: "0",
      amount: Math.round(investOutflow),
      pct: (investOutflow / totalFlow) * 100,
      kind: "invest"
    });
  }
  if (netSurplus > 0) {
    links.push({
      id: "mid_savings__out_savings",
      source: "mid_savings",
      target: "out_savings",
      amount: Math.round(netSurplus),
      pct: (netSurplus / totalFlow) * 100,
      kind: "savings"
    });
  }

  return {
    totalFlow: Math.round(totalFlow),
    totalIncome: Math.round(totalIncome),
    totalExpense: Math.round(totalExpense),
    netSurplus: Math.round(netSurplus),
    deficitDraw: Math.round(deficitDraw),
    columns: [col0, col1, col2],
    links
  };
}

/**
 * 3. DAILY SPENDING HEATMAP CALENDAR
 * GitHub-contribution-style grid for the focus month (excludes category #42 investment transfers).
 */
export function computeDailySpendHeatmap({
  transactions = [],
  selectedMonth = "all",
  referenceDate = new Date()
}) {
  const focusMonth = resolveFocusMonth(transactions, selectedMonth, referenceDate);
  const [yrStr, moStr] = focusMonth.split("-");
  const wibRef = new Date(referenceDate.getTime() + 7 * 3600 * 1000);
  const year = parseInt(yrStr, 10) || wibRef.getUTCFullYear();
  const month = parseInt(moStr, 10) || wibRef.getUTCMonth() + 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const todayIso = toIsoDateInputValue(referenceDate.getTime());
  const todayYm = todayIso.slice(0, 7);
  const isCurrentMonth = focusMonth === todayYm;
  const isFutureMonth = focusMonth > todayYm;
  const maxActiveDay = isFutureMonth
    ? 0
    : isCurrentMonth
    ? Math.min(daysInMonth, wibRef.getUTCDate())
    : daysInMonth;

  // Map YYYY-MM-DD -> { total, count, topDesc }
  const byDay = new Map();
  for (const tx of transactions || []) {
    if (Number(tx.type) !== 0) continue;
    const cid = Number(tx.id_category);
    if (cid === 42 || cid === 46) continue; // exclude investment outflow & CC bill payment from daily consumption heat
    if (getMonthKey(tx.date) !== focusMonth) continue;
    const iso = toIsoDateInputValue(tx.date);
    const amt = Math.max(0, Number(tx.amount) || 0);
    const prev = byDay.get(iso) || { total: 0, count: 0, maxAmt: 0, topDesc: "" };
    prev.total += amt;
    prev.count += 1;
    if (amt >= prev.maxAmt) {
      prev.maxAmt = amt;
      prev.topDesc = String(tx.desc || "").trim();
    }
    byDay.set(iso, prev);
  }

  // Positive day spends for quantile intensity scaling
  const nonZeroTotals = Array.from(byDay.values())
    .map((d) => d.total)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  const q = (p) => {
    if (!nonZeroTotals.length) return 0;
    const idx = Math.min(nonZeroTotals.length - 1, Math.floor(p * (nonZeroTotals.length - 1)));
    return nonZeroTotals[idx];
  };
  const t1 = q(0.25);
  const t2 = q(0.55);
  const t3 = q(0.82);

  // Build Monday-first calendar slots (Mon=0 .. Sun=6)
  const firstDow = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const cells = [];
  for (let i = 0; i < firstDow; i++) {
    cells.push({ empty: true, key: `pad-${i}` });
  }

  let noSpendDays = 0;
  let currentStreak = 0;
  let longestNoSpendStreak = 0;
  let runningStreak = 0;
  let weekdaySum = 0;
  let weekdayCount = 0;
  let weekendSum = 0;
  let weekendCount = 0;
  let peakDay = null;

  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const dObj = new Date(Date.UTC(year, month - 1, day));
    const dow = (dObj.getUTCDay() + 6) % 7; // 0=Mon..6=Sun
    const isWeekend = dow >= 5;
    const isFuture = day > maxActiveDay;
    const info = byDay.get(iso) || { total: 0, count: 0, topDesc: "" };

    let level = 0;
    if (info.total > 0) {
      if (info.total > t3 && t3 > 0) level = 4;
      else if (info.total > t2 && t2 > 0) level = 3;
      else if (info.total > t1 && t1 > 0) level = 2;
      else level = 1;
    }

    if (!isFuture) {
      if (info.total === 0) {
        noSpendDays += 1;
        runningStreak += 1;
        if (runningStreak > longestNoSpendStreak) longestNoSpendStreak = runningStreak;
      } else {
        runningStreak = 0;
      }

      if (isWeekend) {
        weekendSum += info.total;
        weekendCount += 1;
      } else {
        weekdaySum += info.total;
        weekdayCount += 1;
      }

      if (info.total > 0 && (!peakDay || info.total > peakDay.total)) {
        peakDay = { day, iso, total: Math.round(info.total), count: info.count, topDesc: info.topDesc };
      }
    }

    cells.push({
      empty: false,
      key: iso,
      day,
      iso,
      dow,
      isWeekend,
      isToday: iso === todayIso,
      isFuture,
      total: Math.round(info.total),
      count: info.count,
      topDesc: info.topDesc,
      level
    });
  }

  currentStreak = runningStreak;
  const weekdayAvg = weekdayCount > 0 ? Math.round(weekdaySum / weekdayCount) : 0;
  const weekendAvg = weekendCount > 0 ? Math.round(weekendSum / weekendCount) : 0;
  const weekendSpikePct =
    weekdayCount > 0 && weekendCount > 0 && weekdayAvg > 0
      ? Math.round(((weekendAvg - weekdayAvg) / weekdayAvg) * 100)
      : 0;

  return {
    focusMonth,
    monthLabel: formatMonthLabel(focusMonth),
    daysInMonth,
    maxActiveDay,
    cells,
    noSpendDays,
    currentNoSpendStreak: currentStreak,
    longestNoSpendStreak,
    weekdayCount,
    weekendCount,
    weekdayAvg,
    weekendAvg,
    weekendSpikePct,
    peakDay
  };
}

/**
 * 4. WRAPPED-STYLE "MONTHLY STORY" DATA
 * Builds 5 crisp, factual slides for the selected month.
 */
export function computeMonthlyStory({
  transactions = [],
  categories = [],
  stockPortfolio = [],
  mutualFunds = [],
  budgetData = null,
  accountSettings = null,
  selectedMonth = "all",
  referenceDate = new Date()
}) {
  const focusMonth = resolveFocusMonth(transactions, selectedMonth, referenceDate);
  const monthTxs = (transactions || []).filter((t) => getMonthKey(t.date) === focusMonth);

  let totalIncome = 0;
  let realIncome = 0;
  let totalExpense = 0;
  let consumptionExpense = 0;
  let investOutflow = 0;
  let biggestSplurge = null;
  const merchantMap = new Map();
  const catMap = new Map();

  for (const tx of monthTxs) {
    if (isRdnOnlyTx(tx)) continue;
    const amt = Math.max(0, Number(tx.amount) || 0);
    const cid = Number(tx.id_category);
    if (Number(tx.type) === 1) {
      if (isInternalRdnWithdrawTx(tx, accountSettings) || cid === 1 || cid === 6) continue;
      totalIncome += amt;
      if (!NON_REAL_INCOME_CAT_IDS.has(cid)) realIncome += amt;
      continue;
    }
    if (cid === 46) continue;
    totalExpense += amt;
    if (cid === 42) {
      investOutflow += amt;
      continue;
    }
    consumptionExpense += amt;

    const catName = getCategoryName(categories, cid);
    catMap.set(cid, {
      id: cid,
      name: catName,
      total: (catMap.get(cid)?.total || 0) + amt,
      count: (catMap.get(cid)?.count || 0) + 1
    });

    if (!biggestSplurge || amt > biggestSplurge.amount) {
      biggestSplurge = {
        id: tx._id,
        desc: String(tx.desc || catName).trim(),
        amount: Math.round(amt),
        date: tx.date,
        dateLabel: formatDateShort(tx.date),
        categoryName: catName
      };
    }

    // Normalize merchant label (first meaningful words)
    const rawDesc = String(tx.desc || "").trim();
    if (rawDesc) {
      const cleaned = rawDesc
        .replace(/\b\d{4,}\b/g, "")
        .replace(/^(QRIS|TRSF|DB|CR|BI-FAST|GOPAY|OVO|DANA)\s*[-:]?\s*/i, "")
        .replace(/\s+/g, " ")
        .trim();
      const merchantKey = (cleaned || rawDesc).slice(0, 26).toLowerCase();
      const prev = merchantMap.get(merchantKey) || {
        label: (cleaned || rawDesc).slice(0, 26),
        count: 0,
        total: 0
      };
      prev.count += 1;
      prev.total += amt;
      merchantMap.set(merchantKey, prev);
    }
  }

  const topMerchants = Array.from(merchantMap.values())
    .sort((a, b) => b.count - a.count || b.total - a.total)
    .slice(0, 3);
  const topMerchant = topMerchants[0] || null;
  const topCategory = Array.from(catMap.values()).sort((a, b) => b.total - a.total)[0] || null;

  // Portfolio spotlight (match focusMonth or latest period)
  const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
  const matchedPeriod =
    periods.find((p) => p.key === focusMonth) || (periods.length ? periods[periods.length - 1] : null);
  let portfolioSpotlight = {
    periodLabel: matchedPeriod ? matchedPeriod.label : "-",
    totalAset: 0,
    totalUnrealized: 0,
    pctTotal: "0.00",
    topWinner: null,
    topLoser: null
  };
  if (matchedPeriod) {
    const sum = computePeriodPortfolioSummary(stockPortfolio, matchedPeriod.key, mutualFunds);
    const stocks = [...(sum.stockHoldings || [])].filter((s) => s.market_value > 0);
    const byPctDesc = [...stocks].sort((a, b) => b.unrealized_pct - a.unrealized_pct);
    const byPctAsc = [...stocks].sort((a, b) => a.unrealized_pct - b.unrealized_pct);
    portfolioSpotlight = {
      periodLabel: matchedPeriod.label,
      totalAset: Math.round(sum.totalAset),
      totalUnrealized: Math.round(sum.totalUnrealized),
      pctTotal: sum.pctTotal,
      topWinner: byPctDesc[0]
        ? {
            symbol: byPctDesc[0].symbol,
            pct: Number(byPctDesc[0].unrealized_pct) || 0,
            rp: Math.round(Number(byPctDesc[0].unrealized_rp) || 0)
          }
        : null,
      topLoser:
        byPctAsc[0] && byPctAsc[0].symbol !== byPctDesc[0]?.symbol
          ? {
              symbol: byPctAsc[0].symbol,
              pct: Number(byPctAsc[0].unrealized_pct) || 0,
              rp: Math.round(Number(byPctAsc[0].unrealized_rp) || 0)
            }
          : null
    };
  }

  const heatmap = computeDailySpendHeatmap({ transactions, selectedMonth: focusMonth, referenceDate });

  // Financial Grade S / A / B / C based on real quantitative rules
  const incomeBasisForSavings = realIncome > 0 ? realIncome : totalIncome;
  const savingsRate =
    incomeBasisForSavings > 0
      ? Math.round(((incomeBasisForSavings - consumptionExpense) / incomeBasisForSavings) * 100)
      : 0;
  const budgetUsedPct = budgetData?.masterCapActive
    ? budgetData.masterUsedPct
    : budgetData?.hasBudgets
    ? budgetData.totalUsedPct
    : null;
  const investPct = budgetData?.masterCapActive ? budgetData.investProgressPct : null;

  let points = 0;
  if (savingsRate >= 35) points += 40;
  else if (savingsRate >= 20) points += 30;
  else if (savingsRate >= 10) points += 20;
  else if (savingsRate > 0) points += 10;

  if (budgetUsedPct === null) points += 25;
  else if (budgetUsedPct <= 80) points += 35;
  else if (budgetUsedPct <= 100) points += 22;
  else points += 5;

  if (investPct !== null && investPct >= 100) points += 25;
  else if ((investPct !== null && investPct >= 50) || investOutflow > 0) points += 15;
  else if (heatmap.noSpendDays >= 5) points += 10;

  let grade = "C";
  let gradeTitle = "Perlu Rem & Evaluasi";
  let gradeSummary = "Pengeluaran bulan ini cukup ketat terhadap pemasukan.";
  if (points >= 85) {
    grade = "S";
    gradeTitle = "Disiplin Kelas Atas";
    gradeSummary = "Cashflow lega, target investasi tercapai, dan plafon terjaga rapi.";
  } else if (points >= 68) {
    grade = "A";
    gradeTitle = "Sehat & Terkendali";
    gradeSummary = "Ritme belanja waras dengan surplus yang solid untuk aset masa depan.";
  } else if (points >= 48) {
    grade = "B";
    gradeTitle = "Cukup Stabil";
    gradeSummary = "Masih aman, tinggal rapikan pos bocor kecil agar tabungan makin kencang.";
  }

  return {
    focusMonth,
    monthLabel: formatMonthLabel(focusMonth),
    txCount: monthTxs.length,
    totalIncome: Math.round(totalIncome),
    consumptionExpense: Math.round(consumptionExpense),
    investOutflow: Math.round(investOutflow),
    savingsRate,
    biggestSplurge,
    topCategory,
    topMerchant,
    topMerchants,
    portfolioSpotlight,
    streak: {
      noSpendDays: heatmap.noSpendDays,
      longestNoSpendStreak: heatmap.longestNoSpendStreak,
      currentNoSpendStreak: heatmap.currentNoSpendStreak,
      weekendSpikePct: heatmap.weekendSpikePct
    },
    grade: {
      letter: grade,
      score: points,
      title: gradeTitle,
      summary: gradeSummary,
      budgetUsedPct: budgetUsedPct !== null ? Math.round(budgetUsedPct) : null,
      investPct: investPct !== null ? Math.round(investPct) : null
    }
  };
}

/**
 * 5. SMART ANOMALY & DRIFT ALERTS (0 AI tokens, computed locally)
 * Returns up to 4 actionable alerts with navigation targets.
 */
export function computeSmartAlerts({
  transactions = [],
  categories = [],
  stockPortfolio = [],
  mutualFunds = [],
  budgetData = null,
  selectedMonth = "all",
  referenceDate = new Date()
}) {
  const alerts = [];
  const focusMonth = resolveFocusMonth(transactions, selectedMonth, referenceDate);

  // A. Category Spend Spike vs 3-Month Rolling Average
  const prev1 = getPreviousMonthKey(focusMonth);
  const prev2 = getPreviousMonthKey(prev1);
  const prev3 = getPreviousMonthKey(prev2);
  const histMonths = new Set([prev1, prev2, prev3].filter(Boolean));

  const curCatTotals = new Map();
  const histCatTotals = new Map(); // catId -> { sum, months: Set }

  for (const tx of transactions || []) {
    if (Number(tx.type) !== 0) continue;
    const cid = Number(tx.id_category);
    if (cid === 42 || cid === 46) continue; // skip investment transfers & CC bill payments
    const mk = getMonthKey(tx.date);
    const amt = Math.max(0, Number(tx.amount) || 0);
    if (mk === focusMonth) {
      curCatTotals.set(cid, (curCatTotals.get(cid) || 0) + amt);
    } else if (histMonths.has(mk)) {
      const prev = histCatTotals.get(cid) || { sum: 0, months: new Set() };
      prev.sum += amt;
      prev.months.add(mk);
      histCatTotals.set(cid, prev);
    }
  }

  let topSpike = null;
  curCatTotals.forEach((curAmt, cid) => {
    const hist = histCatTotals.get(cid);
    if (!hist || hist.months.size === 0) return;
    const avg3m = hist.sum / Math.max(1, hist.months.size);
    if (avg3m < 150_000) return;
    const diff = curAmt - avg3m;
    const pct = (diff / avg3m) * 100;
    if (pct >= 35 && diff >= 200_000) {
      if (!topSpike || diff > topSpike.diff) {
        topSpike = {
          categoryId: cid,
          categoryName: getCategoryName(categories, cid),
          curAmt: Math.round(curAmt),
          avg3m: Math.round(avg3m),
          pct: Math.round(pct),
          diff: Math.round(diff),
          monthCount: hist.months.size
        };
      }
    }
  });

  if (topSpike) {
    alerts.push({
      id: `spike-${topSpike.categoryId}`,
      severity: topSpike.pct >= 65 ? "danger" : "warn",
      kind: "SPEND_SPIKE",
      title: `${topSpike.categoryName} naik +${topSpike.pct}% vs rata-rata`,
      detail: `Bulan ini lebih tinggi dari rata-rata ${topSpike.monthCount} bulan aktif terakhir`,
      actionLabel: "Cek transaksi",
      nav: {
        tab: "transactions",
        filter: { month: focusMonth, categoryId: String(topSpike.categoryId), type: "0" }
      }
    });
  }

  // B. Portfolio Single-Stock Concentration Drift (> 25% of stock portfolio)
  const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
  if (periods.length > 0) {
    const latest = periods[periods.length - 1];
    const sum = computePeriodPortfolioSummary(stockPortfolio, latest.key, mutualFunds);
    if (sum.stockAset > 0 && sum.stockHoldings.length > 1) {
      const heaviest = sum.stockHoldings[0];
      const weightPct = (heaviest.market_value / sum.stockAset) * 100;
      if (weightPct > 25) {
        alerts.push({
          id: `drift-${heaviest.symbol}`,
          severity: weightPct > 35 ? "danger" : "warn",
          kind: "PORTFOLIO_DRIFT",
          title: `Bobot ${heaviest.symbol} menyentuh ${weightPct.toFixed(0)}% saham`,
          detail: "Melewati batas konsentrasi 25% per emiten",
          actionLabel: "Audit portofolio",
          nav: { tab: "portfolio" }
        });
      }
    }
  }

  // C. Burn-Rate Forecast Exceeding Master Cap
  if (
    budgetData?.masterCapActive &&
    budgetData.isCurrentMonth &&
    budgetData.projectedVsBudget !== null &&
    budgetData.projectedVsBudget < -100_000
  ) {
    alerts.push({
      id: "burn-forecast",
      severity: "warn",
      kind: "BURN_PACE",
      title: "Proyeksi akhir bulan melewati plafon",
      detail: `Laju belanja saat ini berpotensi over ${Math.round(Math.abs(budgetData.projectedVsBudget) / 1000).toLocaleString("id-ID")} rb`,
      actionLabel: "Atur budget",
      nav: { tab: "budget", month: focusMonth }
    });
  }

  // D. Uncategorized (cat #39 "Lainnya") or Unverified Transactions in Focus Month
  let uncatCount = 0;
  let unverifiedCount = 0;
  for (const tx of transactions || []) {
    if (getMonthKey(tx.date) !== focusMonth) continue;
    if (Number(tx.type) === 0 && Number(tx.id_category) === 39) uncatCount += 1;
    const vs = String(tx.validation_status || "").toUpperCase();
    if (vs === "PENDING" || vs === "UNVERIFIED") unverifiedCount += 1;
  }

  if (uncatCount >= 2) {
    alerts.push({
      id: "uncat-tx",
      severity: "info",
      kind: "UNCATEGORIZED",
      title: `${uncatCount} transaksi masih di kategori Lainnya`,
      detail: "Rapikan kategori agar analisis pengeluaran makin akurat",
      actionLabel: "Rapikan",
      nav: {
        tab: "transactions",
        filter: { month: focusMonth, categoryId: "39", type: "0" }
      }
    });
  } else if (unverifiedCount >= 2) {
    alerts.push({
      id: "unverified-tx",
      severity: "info",
      kind: "UNVERIFIED",
      title: `${unverifiedCount} transaksi belum terverifikasi`,
      detail: "Cocokkan dengan e-Statement BCA bulanan",
      actionLabel: "Lihat",
      nav: {
        tab: "transactions",
        filter: { month: focusMonth, type: "all" }
      }
    });
  }

  return alerts.slice(0, 4);
}

/**
 * 6. EMERGENCY FUND & FINANCIAL RUNWAY METER + GOAL BUCKETS
 * Computes liquid cash runway in months based on 3-month average consumption expense,
 * plus live bucket allocation for user goals.
 */
export const DEFAULT_FINANCIAL_GOALS = [
  { id: "goal-ef", name: "Dana Darurat (6 bln)", target: 45_000_000, bucket: "CASH", savedOverride: null },
  { id: "goal-travel", name: "Dana Liburan / Trip", target: 15_000_000, bucket: "CASH", savedOverride: null },
  { id: "goal-home", name: "DP Properti / Invest", target: 150_000_000, bucket: "DEFENSIVE", savedOverride: null }
];

export function computeRunwayAndGoals({
  cashPosition = {},
  transactions = [],
  stockPortfolio = [],
  mutualFunds = [],
  goals = DEFAULT_FINANCIAL_GOALS,
  referenceDate = new Date()
}) {
  const saldoBca = Math.max(0, Number(cashPosition.saldo_bca) || 0);
  const cashRdn = Math.max(0, Number(cashPosition.cash_rdn) || 0);
  const tagihanCc = Math.max(0, Number(cashPosition.tagihan_cc) || 0);
  const liquidCashNet = Math.max(0, saldoBca + cashRdn - tagihanCc);

  // Latest defensive investments (Reksa Dana + Obligasi)
  const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
  let defensiveAset = 0;
  let totalInvestasi = 0;
  if (periods.length > 0) {
    const latest = periods[periods.length - 1];
    const sum = computePeriodPortfolioSummary(stockPortfolio, latest.key, mutualFunds);
    defensiveAset = Math.max(0, Number(sum.defensiveAset) || 0);
    totalInvestasi = Math.max(0, Number(sum.totalAset) || 0);
  }

  // Monthly consumption totals across all available past/current months (up to last 3 months)
  const monthTotals = new Map();
  for (const tx of transactions || []) {
    if (Number(tx.type) !== 0) continue;
    const cid = Number(tx.id_category);
    if (cid === 42 || cid === 46) continue; // exclude investment outflow & CC bill payments
    const mk = getMonthKey(tx.date);
    if (!/^\d{4}-\d{2}$/.test(mk)) continue;
    monthTotals.set(mk, (monthTotals.get(mk) || 0) + Math.max(0, Number(tx.amount) || 0));
  }

  const sortedMonths = Array.from(monthTotals.keys()).sort();
  const wibToday = new Date(referenceDate.getTime() + 7 * 3600 * 1000);
  const todayYm = `${wibToday.getUTCFullYear()}-${String(wibToday.getUTCMonth() + 1).padStart(2, "0")}`;
  // Prefer completed months when >= 1 exists so a partial current month (e.g. day 2) never halves avgMonthlyBurn
  const completedMonths = sortedMonths.filter((m) => m < todayYm);
  const sampleMonths =
    completedMonths.length >= 1 ? completedMonths.slice(-3) : sortedMonths.slice(-3);

  const avgMonthlyBurn =
    sampleMonths.length > 0
      ? Math.round(
          sampleMonths.reduce((acc, m) => acc + (monthTotals.get(m) || 0), 0) / sampleMonths.length
        )
      : 0;

  const cashRunwayMonths = avgMonthlyBurn > 0 ? Number((liquidCashNet / avgMonthlyBurn).toFixed(1)) : 0;
  const totalBuffer = liquidCashNet + defensiveAset;
  const totalBufferMonths = avgMonthlyBurn > 0 ? Number((totalBuffer / avgMonthlyBurn).toFixed(1)) : 0;

  let tier = "BELUM_TERUKUR";
  let tierLabel = "Belum Terukur";
  let tierTone = "muted";
  if (avgMonthlyBurn > 0) {
    if (totalBufferMonths >= 12) {
      tier = "BENTENG";
      tierLabel = "Benteng Kokoh";
      tierTone = "ok";
    } else if (totalBufferMonths >= 6) {
      tier = "AMAN";
      tierLabel = "Zona Aman";
      tierTone = "ok";
    } else if (totalBufferMonths >= 3) {
      tier = "WASPADA";
      tierLabel = "Perlu Tebalkan";
      tierTone = "warn";
    } else {
      tier = "KRITIS";
      tierLabel = "Runway Tipis";
      tierTone = "danger";
    }
  }

  // Waterfall-allocate bucket balances across goals of same bucket type (unless custom savedOverride)
  const bucketPools = {
    CASH: liquidCashNet,
    DEFENSIVE: defensiveAset,
    TOTAL: liquidCashNet + totalInvestasi
  };
  const remainingPool = { ...bucketPools };

  const evaluatedGoals = (goals || []).map((g) => {
    const target = Math.max(1, Math.round(Number(g.target) || 0));
    const bucket = ["CASH", "DEFENSIVE", "TOTAL"].includes(g.bucket) ? g.bucket : "CASH";
    let allocated = 0;

    if (g.savedOverride !== null && g.savedOverride !== undefined && g.savedOverride !== "") {
      allocated = Math.max(0, Math.round(Number(g.savedOverride) || 0));
    } else {
      const avail = Math.max(0, remainingPool[bucket] || 0);
      allocated = Math.min(target, Math.round(avail));
      remainingPool[bucket] = Math.max(0, avail - allocated);
    }

    const pct = Math.min(100, Math.round((allocated / target) * 100));
    return {
      ...g,
      bucket,
      target,
      allocated,
      remaining: Math.max(0, target - allocated),
      pct,
      reached: allocated >= target
    };
  });

  return {
    liquidCashNet: Math.round(liquidCashNet),
    defensiveAset: Math.round(defensiveAset),
    totalBuffer: Math.round(totalBuffer),
    avgMonthlyBurn,
    sampleMonthCount: sampleMonths.length,
    cashRunwayMonths,
    totalBufferMonths,
    recommendedEmergencyFund: avgMonthlyBurn * 6,
    tier,
    tierLabel,
    tierTone,
    goals: evaluatedGoals
  };
}

/**
 * 7. SCENARIO & "CAN I AFFORD THIS?" IMPULSE SANDBOX
 * Evaluates a one-time hypothetical purchase against monthly budget cap,
 * emergency fund runway, and net worth milestone delay.
 */
function monthsToGoal(startWealth, targetWealth, monthlyAdd, annualReturnPct) {
  if (startWealth >= targetWealth) return 0;
  if (monthlyAdd <= 0 && annualReturnPct <= 0) return null;
  const annualRate = Math.max(-50, Math.min(60, Number(annualReturnPct) || 0)) / 100;
  const r = Math.pow(1 + annualRate, 1 / 12) - 1;
  let w = startWealth;
  for (let m = 1; m <= 240; m++) {
    w = w * (1 + r) + Math.max(0, monthlyAdd);
    if (w >= targetWealth) return m;
  }
  return null;
}

export function simulateImpulsePurchase({
  purchaseAmount = 0,
  cashPosition = {},
  budgetData = null,
  runwayData = null,
  currentNetWealth = 0,
  targetNetWealth = 0,
  monthlyContribution = 2_000_000,
  annualReturnPct = 10
}) {
  const price = Math.max(0, Math.round(Number(purchaseAmount) || 0));
  const liquidCashNet =
    runwayData?.liquidCashNet ??
    Math.max(
      0,
      (Number(cashPosition.saldo_bca) || 0) +
        (Number(cashPosition.cash_rdn) || 0) -
        (Number(cashPosition.tagihan_cc) || 0)
    );
  const avgMonthlyBurn = runwayData?.avgMonthlyBurn || 0;
  const currentRunwayMonths =
    avgMonthlyBurn > 0 ? Number((liquidCashNet / avgMonthlyBurn).toFixed(1)) : 0;
  const newLiquidCash = liquidCashNet - price;
  const newRunwayMonths =
    avgMonthlyBurn > 0 ? Number((Math.max(0, newLiquidCash) / avgMonthlyBurn).toFixed(1)) : 0;
  const runwayDeltaMonths = Number((newRunwayMonths - currentRunwayMonths).toFixed(1));

  // Monthly budget impact
  const activeCap = budgetData?.masterCapActive
    ? budgetData.masterConsumptionCap
    : budgetData?.hasBudgets
    ? budgetData.totalBudget
    : 0;
  const activeSpent = budgetData?.masterCapActive
    ? budgetData.monthConsumptionSpent
    : budgetData?.totalBudgetedSpent || 0;
  const newBudgetPct = activeCap > 0 ? Math.round(((activeSpent + price) / activeCap) * 100) : null;
  const newBudgetRemaining = activeCap > 0 ? Math.round(activeCap - (activeSpent + price)) : null;

  // Net worth target delay
  const effectiveTarget =
    targetNetWealth > currentNetWealth
      ? targetNetWealth
      : Math.ceil((Math.max(currentNetWealth, 50_000_000) * 1.4) / 50_000_000) * 50_000_000;
  const baseMonths = monthsToGoal(
    currentNetWealth,
    effectiveTarget,
    monthlyContribution,
    annualReturnPct
  );
  const afterMonths = monthsToGoal(
    Math.max(0, currentNetWealth - price),
    effectiveTarget,
    monthlyContribution,
    annualReturnPct
  );
  const delayMonths =
    baseMonths !== null && afterMonths !== null ? Math.max(0, afterMonths - baseMonths) : null;

  // Verdict
  let verdict = "AMAN";
  let verdictTone = "ok";
  let verdictReason = "Kas cair & runway masih sangat nyaman setelah transaksi ini.";

  if (price === 0) {
    verdict = "SIAP";
    verdictTone = "muted";
    verdictReason = "Masukkan nominal rencana belanja untuk melihat simulasi dampaknya.";
  } else if (newLiquidCash < 0) {
    verdict = "TAHAN DULU";
    verdictTone = "danger";
    verdictReason = "Melebihi saldo kas bersih saat ini — berisiko menarik utang CC atau jual aset.";
  } else if (avgMonthlyBurn > 0 && newRunwayMonths < 3) {
    verdict = "TAHAN DULU";
    verdictTone = "danger";
    verdictReason = `Runway kas turun ke ${newRunwayMonths} bulan (di bawah batas aman 3 bulan).`;
  } else if ((newBudgetPct !== null && newBudgetPct > 115) || (delayMonths !== null && delayMonths >= 4)) {
    verdict = "PERTIMBANGKAN";
    verdictTone = "warn";
    verdictReason =
      newBudgetPct !== null && newBudgetPct > 115
        ? `Plafon bulanan melonjak ke ${newBudgetPct}% — pertimbangkan pakai pos khusus atau cicil tabungan.`
        : `Menunda target aset bersih sekitar ${delayMonths} bulan.`;
  } else if (newBudgetPct !== null && newBudgetPct > 100) {
    verdict = "PERTIMBANGKAN";
    verdictTone = "warn";
    verdictReason = `Sedikit melewati plafon bulanan (${newBudgetPct}%), namun runway kas masih aman.`;
  }

  return {
    price,
    liquidCashNet: Math.round(liquidCashNet),
    newLiquidCash: Math.round(newLiquidCash),
    currentRunwayMonths,
    newRunwayMonths,
    runwayDeltaMonths,
    activeCap,
    newBudgetPct,
    newBudgetRemaining,
    effectiveTarget: Math.round(effectiveTarget),
    baseMonths,
    afterMonths,
    delayMonths,
    verdict,
    verdictTone,
    verdictReason
  };
}

/**
 * 8. MONTHLY CASHFLOW & SAVINGS CONSISTENCY TRENDS
 * Separates real income, consumption expenses, and investment outflows (#42) cleanly.
 */
export function computeMonthlyCashflowTrends({ transactions = [], accountSettings = null, limit = 6 } = {}) {
  const byMonth = new Map();
  for (const tx of transactions || []) {
    if (isRdnOnlyTx(tx)) continue;
    const mk = getMonthKey(tx.date);
    if (!/^\d{4}-\d{2}$/.test(mk)) continue;
    const row = byMonth.get(mk) || {
      monthKey: mk,
      label: formatMonthLabel(mk),
      realIncome: 0,
      totalIncome: 0,
      consumptionExpense: 0,
      investOutflow: 0,
      txCount: 0
    };
    const amt = Math.max(0, Number(tx.amount) || 0);
    const cid = Number(tx.id_category);
    if (Number(tx.type) === 1) {
      if (!isInternalRdnWithdrawTx(tx, accountSettings) && cid !== 1 && cid !== 6) {
        row.totalIncome += amt;
        if (!NON_REAL_INCOME_CAT_IDS.has(cid)) row.realIncome += amt;
      }
    } else if (cid === 46) {
      continue;
    } else if (cid === 42) {
      row.investOutflow += amt;
    } else {
      row.consumptionExpense += amt;
    }
    row.txCount += 1;
    byMonth.set(mk, row);
  }

  const sorted = Array.from(byMonth.values()).sort((a, b) => a.monthKey.localeCompare(b.monthKey));
  const sliced = limit > 0 ? sorted.slice(-limit) : sorted;

  return sliced.map((r) => {
    const incomeBasis = r.realIncome > 0 ? r.realIncome : r.totalIncome;
    const surplus = Math.round(incomeBasis - r.consumptionExpense);
    const savingsRatePct =
      incomeBasis > 0 ? Number(((surplus / incomeBasis) * 100).toFixed(1)) : 0;
    const investRatePct =
      incomeBasis > 0 ? Number(((r.investOutflow / incomeBasis) * 100).toFixed(1)) : 0;
    return {
      ...r,
      realIncome: Math.round(r.realIncome),
      totalIncome: Math.round(r.totalIncome),
      incomeBasis: Math.round(incomeBasis),
      consumptionExpense: Math.round(r.consumptionExpense),
      investOutflow: Math.round(r.investOutflow),
      surplus,
      savingsRatePct,
      investRatePct
    };
  });
}

/**
 * 9. STRUCTURED EARLY-CAREER WEALTH INSIGHTS (MAX 3)
 * Every insight strictly answers: What happened -> Why it matters -> What I should do next.
 * Returns empty / conservative messages when data is insufficient instead of fabricating conclusions.
 */
export function computeStructuredWealthInsights({
  transactions = [],
  categories = [],
  cashPosition = {},
  stockPortfolio = [],
  mutualFunds = [],
  budgetData = null,
  accountSettings = null,
  selectedMonth = "all",
  referenceDate = new Date()
} = {}) {
  const focusMonth = resolveFocusMonth(transactions, selectedMonth, referenceDate);
  const monthTxs = (transactions || []).filter((t) => getMonthKey(t.date) === focusMonth);
  const insights = [];

  if (monthTxs.length < 3) {
    return [
      {
        id: "insufficient-data",
        tone: "info",
        category: "Data Dasar",
        whatHappened: `Baru ada ${monthTxs.length} transaksi tercatat pada ${formatMonthLabel(focusMonth)}.`,
        whyItMatters: "Kesimpulan kebiasaan dan tren arus kas butuh minimal 3–5 hari aktivitas agar akurat.",
        nextAction: "Lanjutkan sinkronisasi email atau import e-Statement BCA di menu Data & Transaksi.",
        actionLabel: "Kelola Data",
        nav: { tab: "transactions" }
      }
    ];
  }

  let realIncome = 0;
  let totalIncome = 0;
  let consumptionExpense = 0;
  let investOutflow = 0;
  for (const tx of monthTxs) {
    if (isRdnOnlyTx(tx)) continue;
    const amt = Math.max(0, Number(tx.amount) || 0);
    const cid = Number(tx.id_category);
    if (Number(tx.type) === 1) {
      if (!isInternalRdnWithdrawTx(tx, accountSettings) && cid !== 1 && cid !== 6) {
        totalIncome += amt;
        if (!NON_REAL_INCOME_CAT_IDS.has(cid)) realIncome += amt;
      }
    } else if (cid === 46) {
      continue;
    } else if (cid === 42) {
      investOutflow += amt;
    } else {
      consumptionExpense += amt;
    }
  }
  const incomeBasis = realIncome > 0 ? realIncome : totalIncome;
  const savingsRate =
    incomeBasis > 0 ? Math.round(((incomeBasis - consumptionExpense) / incomeBasis) * 100) : null;
  const wibRefNow = new Date(referenceDate.getTime() + 7 * 3600 * 1000);
  const todayYmNow = `${wibRefNow.getUTCFullYear()}-${String(wibRefNow.getUTCMonth() + 1).padStart(2, "0")}`;
  const isVeryEarlyMonth = focusMonth === todayYmNow && wibRefNow.getUTCDate() < 10;

  // Insight 1: Savings Consistency / Cashflow Cushion
  if (savingsRate !== null && incomeBasis > 0) {
    if (savingsRate < 15) {
      insights.push({
        id: "savings-tight",
        tone: savingsRate < 0 ? "danger" : "warn",
        category: "Retensi Penghasilan",
        whatHappened: `Savings rate ${formatMonthLabel(focusMonth)} di ${savingsRate}% (konsumsi ${formatCompactRp(consumptionExpense)} vs pemasukan ${formatCompactRp(incomeBasis)}).`,
        whyItMatters: "Di tahap awal membangun kekayaan, retensi minimal 20% menentukan kecepatan akumulasi modal.",
        nextAction: "Tinjau 2 kategori konsumsi terbesar di Transaksi dan tahan belanja non-esensial.",
        actionLabel: "Cek Transaksi",
        nav: { tab: "transactions", filter: { month: focusMonth, type: "0" } }
      });
    } else if (
      budgetData?.masterCapActive &&
      budgetData.investTargetAmount > 0 &&
      budgetData.investProgressPct < 50 &&
      budgetData.pacingPct > 55
    ) {
      insights.push({
        id: "invest-pace",
        tone: "info",
        category: "Akumulasi Modal",
        whatHappened: `Surplus cukup baik (${savingsRate}%), tapi setoran investasi baru BCA baru ${Math.round(budgetData.investProgressPct)}% dari target ${formatCompactRp(budgetData.investTargetAmount)}.`,
        whyItMatters: "Dana surplus yang menganggur di rekening giro berisiko ikut terpakai untuk konsumsi.",
        nextAction: "Sisihkan sisa porsi target investasi ke RD Pasar Uang atau RDN lebih awal.",
        actionLabel: "Cek Portofolio",
        nav: { tab: "portfolio" }
      });
    } else if (isVeryEarlyMonth && monthTxs.length < 10) {
      insights.push({
        id: "savings-early",
        tone: "info",
        category: "Awal Bulan",
        whatHappened: `Baru ${monthTxs.length} transaksi di awal ${formatMonthLabel(focusMonth)} — savings rate sementara (${savingsRate}%) belum mewakili satu bulan penuh.`,
        whyItMatters: "Tagihan tetap dan belanja bulanan biasanya baru terealisasi setelah minggu pertama.",
        nextAction: "Pantau kembali setelah 10+ hari berjalan agar proyeksi retensi penghasilan lebih akurat.",
        actionLabel: "Cek Budget",
        nav: { tab: "budget", month: focusMonth }
      });
    } else {
      insights.push({
        id: "savings-healthy",
        tone: "ok",
        category: "Fondasi Kas",
        whatHappened: `Kamu mempertahankan ${savingsRate}% penghasilan dari konsumsi pada ${formatMonthLabel(focusMonth)}.`,
        whyItMatters: `Surplus ${formatCompactRp(Math.max(0, incomeBasis - consumptionExpense))} memberi ruang aman untuk dana darurat & aset produktif.`,
        nextAction: "Pertahankan alokasi otomatis ke pos defensif/investasi agar compounding tetap konsisten.",
        actionLabel: "Evaluasi di AI",
        nav: { tab: "assistant" }
      });
    }
  }

  // Insight 2: Spending Spike or Weekend Shift (from computeSmartAlerts / Heatmap)
  const alerts = computeSmartAlerts({
    transactions,
    categories,
    stockPortfolio,
    mutualFunds,
    budgetData,
    selectedMonth: focusMonth,
    referenceDate
  });
  const spendAlert = alerts.find((a) => a.kind === "SPEND_SPIKE" || a.kind === "BURN_PACE");
  const heatmap = computeDailySpendHeatmap({ transactions, selectedMonth: focusMonth, referenceDate });

  if (spendAlert) {
    insights.push({
      id: `insight-${spendAlert.id}`,
      tone: spendAlert.severity === "danger" ? "danger" : "warn",
      category: "Pola Belanja",
      whatHappened: spendAlert.title + ".",
      whyItMatters: spendAlert.detail + ".",
      nextAction: "Buka transaksi terkait untuk memastikan pengeluaran ini satu kali (non-rutin) atau kebiasaan baru.",
      actionLabel: spendAlert.actionLabel,
      nav: spendAlert.nav
    });
  } else if (heatmap.weekendCount > 0 && heatmap.weekendSpikePct >= 35 && heatmap.weekendAvg > 150_000) {
    insights.push({
      id: "weekend-spike",
      tone: "warn",
      category: "Ritme Harian",
      whatHappened: `Pengeluaran akhir pekan rata-rata ${formatCompactRp(heatmap.weekendAvg)}/hr (+${heatmap.weekendSpikePct}% dibanding hari kerja).`,
      whyItMatters: "Lonjakan akhir pekan sering menjadi kebocoran diam-diam dari anggaran bulanan.",
      nextAction: "Tetapkan batas tunai/QRIS khusus akhir pekan agar sisa plafon mingguan terjaga.",
      actionLabel: "Cek Pengeluaran",
      nav: { tab: "transactions", filter: { month: focusMonth, type: "0" } }
    });
  }

  // Insight 3: Liquidity / Runway or Portfolio Risk
  const portAlert = alerts.find((a) => a.kind === "PORTFOLIO_DRIFT");
  const runway = computeRunwayAndGoals({
    cashPosition,
    transactions,
    stockPortfolio,
    mutualFunds,
    referenceDate
  });
  const saldoBca = Number(cashPosition.saldo_bca) || 0;
  const tagihanCc = Number(cashPosition.tagihan_cc) || 0;

  if (tagihanCc > saldoBca && tagihanCc > 0) {
    insights.push({
      id: "cc-liquidity-tight",
      tone: "danger",
      category: "Likuiditas",
      whatHappened: `Tagihan CC berjalan (${formatRpWhole(tagihanCc)}) melampaui saldo kas BCA saat ini (${formatRpWhole(saldoBca)}).`,
      whyItMatters: "Berpotensi mengganggu pelunasan penuh saat jatuh tempo jika tidak ditopang pemasukan berikutnya.",
      nextAction: "Tahan transaksi CC baru dan siapkan pelunasan penuh dari kas/gaji sebelum jatuh tempo.",
      actionLabel: "Catat Pelunasan",
      nav: { tab: "overview-cash" }
    });
  } else if (portAlert) {
    insights.push({
      id: "insight-port-drift",
      tone: "warn",
      category: "Risiko Portofolio",
      whatHappened: portAlert.title + ".",
      whyItMatters: "Konsentrasi terlalu tinggi pada satu saham memperbesar dampak volatilitas ke total kekayaan.",
      nextAction: "Tinjau sinyal rebalancing atau evaluasi posisi emiten tersebut di AI Trading Desk.",
      actionLabel: "Buka Portofolio",
      nav: { tab: "portfolio" }
    });
  } else if (runway.sampleMonthCount >= 1 && runway.avgMonthlyBurn > 0) {
    insights.push({
      id: "runway-check",
      tone: runway.cashRunwayMonths < 3 ? "warn" : "ok",
      category: "Ketahanan Kas",
      whatHappened: `Kas cair menutup sekitar ${runway.cashRunwayMonths} bulan biaya hidup rata-rata (${formatCompactRp(runway.avgMonthlyBurn)}/bln).`,
      whyItMatters:
        runway.cashRunwayMonths < 6
          ? "Target aman awal karier adalah dana darurat 3–6 bulan pengeluaran sebelum agresif di aset berisiko."
          : "Bantalan daruratmu kuat sehingga kamu bisa fokus mengalokasikan surplus ke aset bertumbuh.",
      nextAction:
        runway.cashRunwayMonths < 6
          ? "Prioritaskan menambah kas cair / RD Pasar Uang hingga menyentuh 6 bulan biaya hidup."
          : "Review komposisi aset & potensi rebalancing di Portofolio.",
      actionLabel: runway.cashRunwayMonths < 6 ? "Cek Alokasi" : "Lihat Investasi",
      nav: { tab: runway.cashRunwayMonths < 6 ? "transactions" : "portfolio" }
    });
  }

  return insights.slice(0, 3);
}
