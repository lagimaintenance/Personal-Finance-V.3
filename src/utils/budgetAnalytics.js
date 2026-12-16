import { getMonthKey, getCategoryName, parseNumberLoose } from "./formatters.js";
import { isInternalRdnWithdrawTx } from "./liveCashEngine.js";

export const DEFAULT_FIXED_CAT_IDS = new Set([33, 35, 37]); // Rumah / Kos, Tagihan, Pulsa & Data
export const SUGGESTED_BUDGET_CAT_IDS = [33, 35, 37, 25, 38, 15, 21, 30, 24, 39];

// Exclude non-real income inflows when computing previous month's real income basis:
// #1 Saldo Awal, #6 Investasi (Masuk / Withdraw RDN / Jual RD), #7 Pengembalian Dana / Transfer Masuk, #43 Reimburse / Kantor
export const NON_REAL_INCOME_CAT_IDS = new Set([1, 6, 7, 43]);

export const DEFAULT_BUDGET_CONFIG = {
  enabled: true,
  investTargetPct: 20
};

const WIB_OFFSET_MS = 7 * 3600 * 1000;

/**
 * Resolve calendar parts in Asia/Jakarta (UTC+7) so month boundaries and pacing
 * match WIB transaction timestamps regardless of host/browser timezone.
 */
function getWibDateParts(referenceDate = new Date()) {
  const rawMs =
    referenceDate instanceof Date
      ? referenceDate.getTime()
      : referenceDate !== null && referenceDate !== undefined && referenceDate !== ""
      ? Number(referenceDate)
      : Number.NaN;
  const safeMs = Number.isFinite(rawMs) ? rawMs : Date.now();
  const wib = new Date(safeMs + WIB_OFFSET_MS);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  return {
    year,
    month,
    day,
    ym: `${year}-${String(month).padStart(2, "0")}`
  };
}

export function normalizeBudgetConfig(raw = null) {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_BUDGET_CONFIG };
  }
  const enabled = raw.enabled !== undefined ? Boolean(raw.enabled) : true;
  const pctNum = Number(raw.investTargetPct);
  const investTargetPct = Number.isFinite(pctNum)
    ? Math.max(0, Math.min(90, Math.round(pctNum)))
    : DEFAULT_BUDGET_CONFIG.investTargetPct;
  return { enabled, investTargetPct };
}

export function getPreviousMonthKey(ym) {
  const [y, m] = String(ym || "").split("-").map((n) => parseInt(n, 10));
  if (!y || !m || m < 1 || m > 12) return "";
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function normalizeBudgets(rawBudgets = []) {
  return (rawBudgets || [])
    .map((b) => {
      const catId = Number(b.id_category ?? b.category_id ?? 0);
      const amount = Math.max(0, Math.round(parseNumberLoose(b.budget_amount ?? b.amount ?? 0)));
      const rawGroup = String(b.budget_group ?? b.group ?? "").toUpperCase().trim();
      const group =
        rawGroup === "TETAP" || rawGroup === "FIXED"
          ? "TETAP"
          : rawGroup === "VARIABEL" || rawGroup === "VARIABLE"
          ? "VARIABEL"
          : DEFAULT_FIXED_CAT_IDS.has(catId)
          ? "TETAP"
          : "VARIABEL";
      return {
        id_category: catId,
        category_name: String(b.category_name || ""),
        budget_amount: amount,
        budget_group: group
      };
    })
    .filter((b) => b.id_category > 0 && b.id_category !== 42 && b.budget_amount > 0);
}

/**
 * Compute Master Consumption Cap (based on Previous Month's Real Income)
 * + Budget vs Realisasi per Category + Safe-to-Spend Harian + Burn-Rate Forecast
 * for a single calendar month ("YYYY-MM").
 */
export function computeBudgetAndBurnRate({
  transactions = [],
  categories = [],
  budgets = [],
  budgetConfig = null,
  accountSettings = null,
  selectedMonth = "all",
  referenceDate = new Date()
}) {
  const cfg = normalizeBudgetConfig(budgetConfig);
  const wibRef = getWibDateParts(referenceDate);

  // Determine focus month (if "all", pick latest month from transactions or current WIB month)
  let focusMonth = selectedMonth;
  if (!focusMonth || focusMonth === "all" || !/^\d{4}-\d{2}$/.test(focusMonth)) {
    const months = Array.from(
      new Set(
        (transactions || [])
          .map((t) => getMonthKey(t.date))
          .filter((m) => /^\d{4}-\d{2}$/.test(m))
      )
    ).sort();
    focusMonth = months.length > 0 ? months[months.length - 1] : wibRef.ym;
  }

  const prevMonthKey = getPreviousMonthKey(focusMonth);

  const [yr, mo] = String(focusMonth)
    .split("-")
    .map((n) => parseInt(n, 10));
  const safeYear = yr || wibRef.year;
  const safeMonth = mo >= 1 && mo <= 12 ? mo : wibRef.month;
  const daysInMonth = new Date(Date.UTC(safeYear, safeMonth, 0)).getUTCDate();

  const todayYm = wibRef.ym;
  const isCurrentMonth = focusMonth === todayYm;
  const isPastMonth = focusMonth < todayYm;
  const daysElapsed = isCurrentMonth
    ? Math.max(1, Math.min(daysInMonth, wibRef.day))
    : isPastMonth
    ? daysInMonth
    : 0;
  const daysRemaining = isCurrentMonth
    ? Math.max(1, daysInMonth - daysElapsed + 1)
    : isPastMonth
    ? 0
    : daysInMonth;
  const pacingPct = daysInMonth > 0 ? (daysElapsed / daysInMonth) * 100 : 100;

  // Aggregate actual monthly income & expense per category from TRANSACT
  let monthIncome = 0;
  let monthRealIncome = 0;
  let prevMonthTotalIncome = 0;
  let prevMonthRealIncome = 0;
  let monthTotalExpense = 0;
  let freshBcaInvestOutflow = 0;
  const spentByCat = {};

  (transactions || []).forEach((tx) => {
    const mk = getMonthKey(tx.date);
    const amt = Math.max(0, Number(tx.amount) || 0);
    const cid = Number(tx.id_category);
    const isIncome = Number(tx.type) === 1;

    if (mk === prevMonthKey && isIncome) {
      if (!isInternalRdnWithdrawTx(tx, accountSettings) && cid !== 1 && cid !== 6) {
        prevMonthTotalIncome += amt;
        if (!NON_REAL_INCOME_CAT_IDS.has(cid)) {
          prevMonthRealIncome += amt;
        }
      }
    }

    if (mk !== focusMonth) return;

    if (isIncome) {
      if (isInternalRdnWithdrawTx(tx, accountSettings) || cid === 1 || cid === 6) return;
      monthIncome += amt;
      if (!NON_REAL_INCOME_CAT_IDS.has(cid)) {
        monthRealIncome += amt;
      }
    } else {
      monthTotalExpense += amt;
      spentByCat[cid] = (spentByCat[cid] || 0) + amt;
      if (cid === 42) {
        const src = String(tx.source || "").toLowerCase().trim();
        const ref = String(tx.ref_no || "").toUpperCase().trim();
        const isNonBca =
          src === "cc" ||
          /credit_card|bca\s*cc|kartu\s*kredit|\(cc\)|\btunai\b|\bcash\s*only\b|\bdompet\b|stockbit|\brdn\b/i.test(src) ||
          /^(CC[_-]|SB_WD_|DIV_)/.test(ref);
        if (!isNonBca) {
          freshBcaInvestOutflow += amt;
        }
      }
    }
  });

  const cleanBudgets = normalizeBudgets(budgets);
  const budgetedCatIds = new Set(cleanBudgets.map((b) => b.id_category));

  const buildItem = (b) => {
    const spent = spentByCat[b.id_category] || 0;
    const budget = b.budget_amount;
    const remaining = budget - spent;
    const pct = budget > 0 ? (spent / budget) * 100 : 0;
    const status = pct > 100 ? "OVER" : pct >= 80 ? "WARN" : "OK";
    return {
      id_category: b.id_category,
      name: getCategoryName(categories, b.id_category) || b.category_name,
      group: b.budget_group,
      budget,
      spent,
      remaining,
      pct,
      status
    };
  };

  const fixedItems = cleanBudgets
    .filter((b) => b.budget_group === "TETAP")
    .map(buildItem)
    .sort((a, b) => b.pct - a.pct || b.budget - a.budget);

  const variableItems = cleanBudgets
    .filter((b) => b.budget_group === "VARIABEL")
    .map(buildItem)
    .sort((a, b) => b.pct - a.pct || b.spent - a.spent);

  const allBudgetedItems = [...fixedItems, ...variableItems];

  // Unbudgeted spending (categories with spending > 0 that have no budget configured)
  const unbudgetedItems = Object.entries(spentByCat)
    .filter(([cid]) => !budgetedCatIds.has(Number(cid)))
    .map(([cid, spent]) => ({
      id_category: Number(cid),
      name: getCategoryName(categories, Number(cid)),
      spent
    }))
    .sort((a, b) => b.spent - a.spent);

  // Exclude Investasi (#42) from consumption tracking; Target Investasi 20% strictly tracks Fresh Money keluar dari BCA!
  const allInvestCat42 = spentByCat[42] || 0;
  const investOutflow = Math.round(freshBcaInvestOutflow);
  const monthConsumptionSpent = Math.max(0, monthTotalExpense - allInvestCat42);

  const unbudgetedConsumptionItems = unbudgetedItems.filter((it) => it.id_category !== 42);
  const unbudgetedConsumption = unbudgetedConsumptionItems.reduce((a, b) => a + b.spent, 0);

  const fixedBudget = fixedItems.reduce((a, b) => a + b.budget, 0);
  const fixedSpent = fixedItems.reduce((a, b) => a + b.spent, 0);
  const varBudget = variableItems.reduce((a, b) => a + b.budget, 0);
  const varSpent = variableItems.reduce((a, b) => a + b.spent, 0);
  const unbudgetedSpent = unbudgetedItems.reduce((a, b) => a + b.spent, 0);

  const totalBudget = fixedBudget + varBudget;
  const totalBudgetedSpent = fixedSpent + varSpent;
  const totalRemaining = totalBudget - totalBudgetedSpent;
  const totalUsedPct = totalBudget > 0 ? (totalBudgetedSpent / totalBudget) * 100 : 0;

  // ==================== MASTER CONSUMPTION CAP (BASED ON PREV MONTH REAL INCOME) ====================
  const investTargetPct = cfg.investTargetPct;
  const spendCapPct = Math.max(0, 100 - investTargetPct);
  const incomeBasis = Math.round(prevMonthRealIncome);
  const masterCapEnabled = cfg.enabled;
  const masterCapActive = Boolean(masterCapEnabled && incomeBasis > 0 && spendCapPct > 0);
  const masterConsumptionCap = masterCapActive
    ? Math.round(incomeBasis * (spendCapPct / 100))
    : 0;
  const investTargetAmount = masterCapActive
    ? Math.round(incomeBasis * (investTargetPct / 100))
    : 0;

  const masterRemaining = masterCapActive
    ? Math.round(masterConsumptionCap - monthConsumptionSpent)
    : 0;
  const masterUsedPct =
    masterCapActive && masterConsumptionCap > 0
      ? (monthConsumptionSpent / masterConsumptionCap) * 100
      : 0;
  const masterStatus = !masterCapActive
    ? "OFF"
    : masterUsedPct > 100
    ? "OVER"
    : masterUsedPct >= 80
    ? "WARN"
    : "OK";

  const investProgressPct =
    investTargetAmount > 0 ? (investOutflow / investTargetAmount) * 100 : 0;
  const investRemaining = Math.max(0, Math.round(investTargetAmount - investOutflow));

  // Unallocated flexible room inside Master Cap (for categories without individual limits)
  const unallocatedCap = masterCapActive ? Math.round(masterConsumptionCap - totalBudget) : null;
  const categoryExceedsMaster = Boolean(masterCapActive && totalBudget > masterConsumptionCap);

  // ==================== SAFE-TO-SPEND & BURN-RATE FORECAST ====================
  const hasBudgets = cleanBudgets.length > 0;
  const hasAnyBudget = masterCapActive || hasBudgets;

  // When Master Cap is active, safe-to-spend respects ALL actual consumption (including unbudgeted categories)
  // and reserves unpaid Fixed category budgets so rent/bills aren't accidentally spent!
  const pendingFixedReserve =
    masterCapActive && isCurrentMonth && fixedBudget > 0
      ? Math.max(0, fixedBudget - fixedSpent)
      : 0;

  let safePoolRemaining = 0;
  if (masterCapActive) {
    safePoolRemaining = Math.round(masterRemaining - pendingFixedReserve);
  } else if (varBudget > 0) {
    safePoolRemaining = Math.round(varBudget - varSpent);
  } else if (totalBudget > 0) {
    safePoolRemaining = Math.round(totalBudget - monthConsumptionSpent);
  }

  const safeToSpendDaily =
    hasAnyBudget && daysRemaining > 0
      ? Math.max(0, Math.round(safePoolRemaining / daysRemaining))
      : 0;
  const isOverSafePool = hasAnyBudget && safePoolRemaining < 0;

  // Burn-Rate Forecast (Fixed expenses counted once at max(spent, budget); Variable + Unbudgeted consumption projected daily)
  const variableActualForBurn = varSpent + unbudgetedConsumption;
  const dailyVariableBurn = daysElapsed > 0 ? variableActualForBurn / daysElapsed : 0;
  const dailyBudgetedVarBurn = daysElapsed > 0 ? varSpent / daysElapsed : 0;
  const expectedFixedMonthEnd = Math.max(fixedSpent, fixedBudget);

  const projectedMonthEndExpense = isPastMonth
    ? Math.round(monthConsumptionSpent)
    : Math.round(expectedFixedMonthEnd + dailyVariableBurn * daysInMonth);

  const projectedBudgetedMonthEnd = isPastMonth
    ? Math.round(totalBudgetedSpent)
    : Math.round(expectedFixedMonthEnd + dailyBudgetedVarBurn * daysInMonth);

  const projectedVsBudget = masterCapActive
    ? Math.round(masterConsumptionCap - projectedMonthEndExpense)
    : totalBudget > 0
    ? Math.round(totalBudget - projectedBudgetedMonthEnd)
    : null;

  const surplusBasisIncome = monthIncome > 0 ? monthIncome : incomeBasis;
  const projectedSurplus =
    surplusBasisIncome > 0 ? Math.round(surplusBasisIncome - projectedMonthEndExpense) : null;

  const overbudgetItems = allBudgetedItems.filter((it) => it.status === "OVER");

  return {
    focusMonth,
    prevMonthKey,
    budgetConfig: cfg,
    hasBudgets,
    hasAnyBudget,
    isCurrentMonth,
    isPastMonth,
    daysInMonth,
    daysElapsed,
    daysRemaining,
    pacingPct,
    monthIncome,
    monthRealIncome,
    prevMonthTotalIncome,
    prevMonthRealIncome: incomeBasis,
    incomeBasis,
    monthTotalExpense,
    investOutflow,
    monthConsumptionSpent,
    // Master Cap metrics
    masterCapEnabled,
    masterCapActive,
    investTargetPct,
    spendCapPct,
    masterConsumptionCap,
    masterRemaining,
    masterUsedPct,
    masterStatus,
    investTargetAmount,
    investProgressPct,
    investRemaining,
    unallocatedCap,
    categoryExceedsMaster,
    pendingFixedReserve,
    // Category sub-limits
    fixedItems,
    variableItems,
    allBudgetedItems,
    unbudgetedItems,
    unbudgetedConsumptionItems,
    overbudgetItems,
    fixedBudget,
    fixedSpent,
    varBudget,
    varSpent,
    unbudgetedSpent,
    unbudgetedConsumption,
    totalBudget,
    totalBudgetedSpent,
    totalRemaining,
    totalUsedPct,
    // Pace & Projections
    safePoolRemaining,
    safeToSpendDaily,
    isOverSafePool,
    dailyVariableBurn: Math.round(dailyVariableBurn),
    projectedMonthEndExpense,
    projectedVsBudget,
    projectedSurplus
  };
}
