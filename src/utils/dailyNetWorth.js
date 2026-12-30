import {
  formatCompactRp,
  parseNumberLoose,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary
} from "./formatters.js";
import {
  isRdnOnlyTx,
  isInternalRdnWithdrawTx,
  isDepositRdnTx
} from "./liveCashEngine.js";
import { normalizeStockTransactions } from "./portfolioAnalytics.js";

const WIB_OFFSET_MS = 7 * 3600 * 1000;
const SHORT_ID_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des"
];

export function toWibYmdFromMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  const wib = new Date(n + WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const d = String(wib.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function normalizeDateToWibYmd(rawVal) {
  if (typeof rawVal === "number" && rawVal > 100000000000) {
    return toWibYmdFromMs(rawVal);
  }
  const s = String(rawVal || "").trim();
  if (!s) return "";
  if (/^\d{12,14}$/.test(s)) {
    return toWibYmdFromMs(Number(s));
  }
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}[T\s].*(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s)) {
    const parsedIso = Date.parse(s);
    if (Number.isFinite(parsedIso)) return toWibYmdFromMs(parsedIso);
  }
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  }
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? toWibYmdFromMs(parsed) : "";
}

export function addDaysYmd(ymd, deltaDays) {
  const [y, m, d] = String(ymd || "").split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function formatShortDailyDate(ymd) {
  const [y, m, d] = String(ymd || "").split("-").map((n) => parseInt(n, 10));
  if (!y || !m || !d) return String(ymd || "-");
  const mon = SHORT_ID_MONTHS[m - 1] || String(m);
  return `${d} ${mon} ${String(y).slice(-2)}`;
}

function createEmptyDayActivity() {
  return {
    extIncome: 0,
    investIn: 0,
    consumptionSpend: 0,
    dividends: 0,
    coupons: 0,
    penalties: 0,
    stockBuyNet: 0,
    stockSellNet: 0,
    ipoBuy: 0,
    ipoRefund: 0,
    mfBuyBcaTx: 0,
    mfBuyRdnTx: 0,
    mfBuyNonRdnSt: 0,
    mfBuyRdnSt: 0,
    mfSellSt: 0,
    bondDelta: 0,
    tradeCount: 0,
    txCount: 0
  };
}

function formatSignedCompactDriver(label, delta) {
  const rounded = Math.round(Number(delta) || 0);
  if (Math.abs(rounded) < 1000) return "";
  const sign = rounded > 0 ? "+" : "−";
  return `${label} ${sign}${formatCompactRp(Math.abs(rounded)).replace(/^Rp\s*/i, "")}`;
}

function buildDriverSummary(act, stockMarketDelta, curSource, prevSource) {
  const parts = [];
  const hasMarketPricing = curSource !== "CASH_EST" && prevSource !== "CASH_EST";
  if (hasMarketPricing && Math.abs(stockMarketDelta) >= 1000) {
    parts.push(formatSignedCompactDriver("Saham", stockMarketDelta));
  }
  const passive = (act?.dividends || 0) + (act?.coupons || 0) - (act?.penalties || 0);
  if (Math.abs(passive) >= 1000) {
    parts.push(formatSignedCompactDriver(passive >= 0 ? "Div/Kupon" : "Denda", passive));
  }
  if ((act?.extIncome || 0) >= 1000) {
    parts.push(formatSignedCompactDriver("Masuk", act.extIncome));
  }
  if ((act?.consumptionSpend || 0) >= 1000) {
    parts.push(formatSignedCompactDriver("Keluar", -act.consumptionSpend));
  }
  return parts.filter(Boolean).slice(0, 3).join(" · ");
}

/**
 * Computes daily Net Worth (Total Aset Bersih) progression & daily P&L attribution
 * by combining exact stored NET_WORTH_DAILY rows (SNAPSHOT / BACKFILL) with live state
 * and daily transaction/portfolio cashflow reconstruction.
 */
export function computeDailyNetWorthSeries({
  netWorthDaily = [],
  transactions = [],
  stockPortfolio = [],
  mutualFunds = [],
  stockTransactions = [],
  cashPosition = {},
  accountSettings = null,
  days = 30,
  todayYmd = null
} = {}) {
  const resolvedTodayYmd = todayYmd || toWibYmdFromMs(Date.now());
  const numRows = Math.max(7, Math.min(90, Number(days) || 30));
  const totalWindow = numRows + 1; // +1 extra day at tail to compute P&L for the oldest displayed day
  const cutoffYmd = addDaysYmd(resolvedTodayYmd, -(totalWindow + 5));

  // 1. Live baseline for Today
  const saldoBca = Math.round(Number(cashPosition?.saldo_bca) || 0);
  const cashRdn = Math.round(Number(cashPosition?.cash_rdn) || 0);
  const tagihanCc = Math.round(Number(cashPosition?.tagihan_cc) || 0);
  const liveCashBersih = Math.round(saldoBca + cashRdn - tagihanCc);

  const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
  const latestPeriod = periods.length > 0 ? periods[periods.length - 1] : null;
  const latestSummary = latestPeriod
    ? computePeriodPortfolioSummary(stockPortfolio, latestPeriod.key, mutualFunds)
    : { stockAset: 0, mfAset: 0, bondAset: 0, totalAset: 0, stockHoldings: [] };

  const liveStockAset = Math.round(Number(latestSummary.stockAset) || 0);
  const liveMfAset = Math.round(Number(latestSummary.mfAset) || 0);
  const liveBondAset = Math.round(Number(latestSummary.bondAset) || 0);
  const liveTotalAsetBersih = Math.round(liveCashBersih + liveStockAset + liveMfAset + liveBondAset);

  // 2. Collect daily cash & portfolio activity from TRANSACT + STOCK_TRANSACTIONS
  const actByYmd = new Map();
  const ensureAct = (ymd) => {
    if (!actByYmd.has(ymd)) actByYmd.set(ymd, createEmptyDayActivity());
    return actByYmd.get(ymd);
  };

  const normStock = normalizeStockTransactions(stockTransactions);

  (normStock.trades || []).forEach((tr) => {
    const ymd = toWibYmdFromMs(tr.ts) || normalizeDateToWibYmd(tr.dateStr);
    if (!ymd || ymd < cutoffYmd || ymd > resolvedTodayYmd) return;
    const act = ensureAct(ymd);
    const val = Math.round(Number(tr.net) || 0);
    if (tr.side === "BUY") act.stockBuyNet += val;
    else act.stockSellNet += val;
    act.tradeCount += 1;
  });

  (normStock.dividends || []).forEach((d) => {
    const ymd = toWibYmdFromMs(d.ts) || normalizeDateToWibYmd(d.dateStr);
    if (!ymd || ymd < cutoffYmd || ymd > resolvedTodayYmd) return;
    ensureAct(ymd).dividends += Math.round(Number(d.amount) || 0);
  });

  (normStock.coupons || []).forEach((c) => {
    const ymd = toWibYmdFromMs(c.ts) || normalizeDateToWibYmd(c.dateStr);
    if (!ymd || ymd < cutoffYmd || ymd > resolvedTodayYmd) return;
    ensureAct(ymd).coupons += Math.round(Number(c.amount) || 0);
  });

  (normStock.penalties || []).forEach((p) => {
    const ymd = toWibYmdFromMs(p.ts) || normalizeDateToWibYmd(p.dateStr);
    if (!ymd || ymd < cutoffYmd || ymd > resolvedTodayYmd) return;
    ensureAct(ymd).penalties += Math.round(Number(p.amount) || 0);
  });

  const seenOtherSt = new Set();
  (stockTransactions || []).forEach((st) => {
    const ymd = normalizeDateToWibYmd(st.date_str);
    if (!ymd || ymd < cutoffYmd || ymd > resolvedTodayYmd) return;
    const cat = String(st.category || "").trim();
    const desc = String(st.description || "").trim();
    const amt = Math.round(parseNumberLoose(st.amount) || 0);
    if (amt <= 0) return;

    const isBondBuy = /^Beli\s+Obligasi$/i.test(cat);
    const isBondSell = /^(Jual\s+Obligasi|Redeem\s+Obligasi)$/i.test(cat);
    const isIpoBuy = /^Beli\s+IPO$/i.test(cat);
    const isIpoRefund = /^Refund\s+IPO$/i.test(cat);
    const isMfBuy = /^Beli\s+Reksa\s+Dana$/i.test(cat);
    const isMfSell = /^Jual\s+Reksa\s+Dana$/i.test(cat);
    if (!isBondBuy && !isBondSell && !isIpoBuy && !isIpoRefund && !isMfBuy && !isMfSell) return;

    const refM = desc.match(/(?:TC\s+|SOA\s+)?Ref:\s*([A-Za-z0-9_-]+)/i);
    const normRef = refM ? refM[1].toUpperCase().replace(/^0+/, "") || "0" : "";
    const sig = normRef
      ? `${cat.toLowerCase()}|${ymd}|${normRef}`
      : `${cat.toLowerCase()}|${ymd}|${amt}|${desc.toLowerCase().replace(/\s+/g, " ").trim()}`;
    if (seenOtherSt.has(sig)) return;
    seenOtherSt.add(sig);

    const act = ensureAct(ymd);
    if (isBondBuy) {
      act.bondDelta += amt;
    } else if (isBondSell) {
      act.bondDelta -= amt;
    } else if (isIpoBuy) {
      act.ipoBuy += amt;
    } else if (isIpoRefund) {
      act.ipoRefund += amt;
    } else if (isMfBuy) {
      if (/\bvia\s+rdn\b/i.test(desc)) {
        act.mfBuyRdnSt += amt;
      } else {
        act.mfBuyNonRdnSt += amt;
      }
    } else if (isMfSell) {
      act.mfSellSt += amt;
    }
  });

  (transactions || []).forEach((tx) => {
    const ymd = toWibYmdFromMs(tx.date);
    if (!ymd || ymd < cutoffYmd || ymd > resolvedTodayYmd) return;
    if (isRdnOnlyTx(tx)) return;
    const amt = Math.round(Number(tx.amount) || 0);
    if (amt <= 0) return;
    const cid = Number(tx.id_category);
    const act = ensureAct(ymd);

    if (Number(tx.type) === 1) {
      if (isInternalRdnWithdrawTx(tx, accountSettings) || cid === 1) return;
      if (cid === 6) {
        act.investIn += amt;
      } else {
        act.extIncome += amt;
      }
      act.txCount += 1;
    } else {
      if (isDepositRdnTx(tx, accountSettings) || cid === 46) return;
      if (cid === 42) {
        if (/\bvia\s+rdn\b/i.test(String(tx.desc || ""))) {
          act.mfBuyRdnTx += amt;
        } else {
          act.mfBuyBcaTx += amt;
        }
      } else {
        act.consumptionSpend += amt;
      }
      act.txCount += 1;
    }
  });

  // 3. Stored daily snapshots from Google Sheet NET_WORTH_DAILY
  const storedMap = new Map();
  (netWorthDaily || []).forEach((raw) => {
    const ymd = normalizeDateToWibYmd(raw?.date_ymd);
    if (!ymd) return;
    storedMap.set(ymd, {
      dateYmd: ymd,
      totalAsetBersih: Math.round(Number(raw.total_aset_bersih) || 0),
      cashBersih: Math.round(Number(raw.cash_bersih) || 0),
      stockAset: Math.round(Number(raw.stock_aset) || 0),
      mfAset: Math.round(Number(raw.mf_aset) || 0),
      bondAset: Math.round(Number(raw.bond_aset) || 0),
      source: String(raw.source || "SNAPSHOT").toUpperCase()
    });
  });

  // 4. Build chronological series (from oldest tail -> today)
  const chronological = [];
  let fbCash = liveCashBersih;
  let fbStock = liveStockAset;
  let fbMf = liveMfAset;
  let fbBond = liveBondAset;

  const reverseList = [];
  for (let k = 0; k < totalWindow; k++) {
    const ymd = addDaysYmd(resolvedTodayYmd, -k);
    const act = actByYmd.get(ymd) || createEmptyDayActivity();

    let point;
    if (k === 0) {
      point = {
        dateYmd: ymd,
        totalAsetBersih: liveTotalAsetBersih,
        cashBersih: liveCashBersih,
        stockAset: liveStockAset,
        mfAset: liveMfAset,
        bondAset: liveBondAset,
        investAset: liveStockAset + liveMfAset + liveBondAset,
        source: "LIVE"
      };
    } else if (storedMap.has(ymd)) {
      const s = storedMap.get(ymd);
      point = {
        dateYmd: ymd,
        totalAsetBersih: s.totalAsetBersih,
        cashBersih: s.cashBersih,
        stockAset: s.stockAset,
        mfAset: s.mfAset,
        bondAset: s.bondAset,
        investAset: s.stockAset + s.mfAset + s.bondAset,
        source: s.source
      };
      // Re-sync fallback state cleanly whenever encountering an exact stored point
      fbCash = s.cashBersih;
      fbStock = s.stockAset;
      fbMf = s.mfAset;
      fbBond = s.bondAset;
    } else {
      const estTotal = Math.round(fbCash + fbStock + fbMf + fbBond);
      point = {
        dateYmd: ymd,
        totalAsetBersih: estTotal,
        cashBersih: Math.round(fbCash),
        stockAset: Math.round(fbStock),
        mfAset: Math.round(fbMf),
        bondAset: Math.round(fbBond),
        investAset: Math.round(fbStock + fbMf + fbBond),
        source: "CASH_EST"
      };
    }
    reverseList.push({ ...point, act });

    // Exact cash change on ymd = external income + investment inflows - consumption + passive - stock/IPO/bond/MF cash outflows
    const mfBuyRdnDedup = Math.max(act.mfBuyRdnTx, act.mfBuyRdnSt);
    const bibitCashBuy = act.mfBuyBcaTx + mfBuyRdnDedup;
    const exactCashDelta =
      act.extIncome +
      act.investIn -
      act.consumptionSpend -
      bibitCashBuy +
      act.dividends +
      act.coupons -
      act.penalties -
      act.stockBuyNet +
      act.stockSellNet -
      act.ipoBuy +
      act.ipoRefund -
      act.bondDelta;

    const mfNetDelta =
      Math.max(act.mfBuyBcaTx, act.mfBuyNonRdnSt) + mfBuyRdnDedup - act.mfSellSt;

    fbCash = Math.round(fbCash - exactCashDelta);
    fbStock = Math.max(0, Math.round(fbStock - (act.stockBuyNet - act.stockSellNet + act.ipoBuy - act.ipoRefund)));
    fbMf = Math.max(0, Math.round(fbMf - mfNetDelta));
    fbBond = Math.max(0, Math.round(fbBond - act.bondDelta));
  }

  for (let i = reverseList.length - 1; i >= 0; i--) {
    chronological.push(reverseList[i]);
  }

  // 5. Compute Day-over-Day P&L & driver labels for the displayed window [1 .. chronological.length - 1]
  const rowsChrono = [];
  for (let i = 1; i < chronological.length; i++) {
    const prev = chronological[i - 1];
    const cur = chronological[i];
    const pnlRp = Math.round(cur.totalAsetBersih - prev.totalAsetBersih);
    const baseAbs = Math.abs(prev.totalAsetBersih);
    const pnlPct = baseAbs > 0 ? Number(((pnlRp / baseAbs) * 100).toFixed(2)) : 0;

    const act = cur.act;
    const stockMarketDelta = Math.round(
      cur.stockAset - prev.stockAset - (act.stockBuyNet - act.stockSellNet)
    );
    const driverText = buildDriverSummary(act, stockMarketDelta, cur.source, prev.source);
    const hasActivity =
      pnlRp !== 0 ||
      act.txCount > 0 ||
      act.tradeCount > 0 ||
      act.dividends > 0 ||
      act.coupons > 0;

    rowsChrono.push({
      dateYmd: cur.dateYmd,
      dateLabel: formatShortDailyDate(cur.dateYmd),
      totalAsetBersih: cur.totalAsetBersih,
      cashBersih: cur.cashBersih,
      investAset: cur.investAset,
      stockAset: cur.stockAset,
      mfAset: cur.mfAset,
      bondAset: cur.bondAset,
      pnlRp,
      pnlPct,
      stockMarketDelta,
      passiveDelta: act.dividends + act.coupons - act.penalties,
      incomeDelta: act.extIncome,
      spendDelta: act.consumptionSpend > 0 ? -act.consumptionSpend : 0,
      driverText,
      source: cur.source,
      hasActivity
    });
  }

  const newestFirst = [...rowsChrono].reverse();
  const todayRow = newestFirst[0] || {
    dateYmd: resolvedTodayYmd,
    dateLabel: formatShortDailyDate(resolvedTodayYmd),
    totalAsetBersih: liveTotalAsetBersih,
    cashBersih: liveCashBersih,
    investAset: liveStockAset + liveMfAset + liveBondAset,
    pnlRp: 0,
    pnlPct: 0,
    driverText: "",
    source: "LIVE"
  };

  const calcWindowChange = (windowDays) => {
    const endRow = chronological[chronological.length - 1];
    const startIdx = Math.max(0, chronological.length - 1 - windowDays);
    const startRow = chronological[startIdx];
    if (!endRow || !startRow) return { deltaRp: 0, deltaPct: 0 };
    const deltaRp = Math.round(endRow.totalAsetBersih - startRow.totalAsetBersih);
    const base = Math.abs(startRow.totalAsetBersih);
    const deltaPct = base > 0 ? Number(((deltaRp / base) * 100).toFixed(2)) : 0;
    return { deltaRp, deltaPct };
  };

  const sevenDays = calcWindowChange(7);
  const thirtyDays = calcWindowChange(Math.min(30, rowsChrono.length));
  const windowChange = calcWindowChange(Math.min(numRows, rowsChrono.length));

  const exactStoredPastCount = rowsChrono.filter(
    (r) => r.source === "SNAPSHOT" || r.source === "BACKFILL"
  ).length;

  return {
    rows: newestFirst,
    today: todayRow,
    sevenDays,
    thirtyDays,
    windowChange,
    windowDays: numRows,
    sparklinePoints: rowsChrono.map((r) => ({
      dateYmd: r.dateYmd,
      dateLabel: r.dateLabel,
      value: r.totalAsetBersih
    })),
    exactStoredPastCount,
    needsBackfill: exactStoredPastCount < 3 && (latestSummary.stockHoldings || []).length > 0
  };
}
