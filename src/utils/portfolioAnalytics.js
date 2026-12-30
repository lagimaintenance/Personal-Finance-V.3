import {
  buildWibMs,
  normalizeRowKeys,
  parseNumberLoose,
  parseGroupedNumberInput,
  parseDateFlexibleToMs,
  formatFlexibleDateDisplay,
  toCanonicalDmy,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary,
  getCanonicalPeriodKey,
  formatRp,
  formatCompactRp
} from "./formatters.js";
import {
  isRdnOnlyTx,
  isInternalRdnWithdrawTx,
  isDepositRdnTx
} from "./liveCashEngine.js";

export const TRADING_RULES = {
  TIER1_CORE: new Set([
    "BMRI", "ADRO", "DMAS", "MPMX", "POWR", "ASII",
    "BBCA", "BBRI", "BBNI", "TLKM", "UNTR", "ICBP", "INDF"
  ]),
  TIER2_CYCLICAL: new Set([
    "NCKL", "ANTM", "INCO", "ITMG", "PTBA", "MEDC", "PGAS", "SIDO", "PBSA"
  ]),
  TIER3_SPECULATIVE: new Set([
    "BABP", "WIRG", "NELY", "PEVE", "GOTO", "BUKA", "PRDL", "RLCO"
  ]),
  MAX_WEIGHT_PCT: { 1: 25, 2: 10, 3: 2 },
  TOP3_MAX_PCT: 65,
  DEFENSIVE_MIN_PCT: 15,
  DEFENSIVE_TARGET_PCT: 20,
  COOLING_OFF_DRAWDOWN_PCT: -20,
  TIER2_PARTIAL_CUT_PCT: -15,
  TIER2_HARD_CUT_PCT: -22,
  TIER3_HARD_CUT_PCT: -15,
  SCALE_OUT_PROFIT_PCT: 20,
  MIN_HOLDING_DAYS: 14
};


const PA_EMPTY_KEY = {};
const NORMALIZED_TX_CACHE = new WeakMap();
const XIRR_SERIES_CACHE = new WeakMap();
const BEHAVIOR_AUDIT_CACHE = new WeakMap();

function getNestedWeakCache(rootMap, keys) {
  let cur = rootMap;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i] && typeof keys[i] === "object" ? keys[i] : PA_EMPTY_KEY;
    if (!cur || !cur.has(k)) return undefined;
    cur = cur.get(k);
  }
  return cur;
}

function setNestedWeakCache(rootMap, keys, value) {
  let cur = rootMap;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i] && typeof keys[i] === "object" ? keys[i] : PA_EMPTY_KEY;
    let next = cur.get(k);
    if (!next) {
      next = new WeakMap();
      cur.set(k, next);
    }
    cur = next;
  }
  const lastKey = keys[keys.length - 1] && typeof keys[keys.length - 1] === "object" ? keys[keys.length - 1] : PA_EMPTY_KEY;
  cur.set(lastKey, value);
}

export function classifyStockTier(symbol, lastPrice = 0, hasDividends = false) {
  const sym = String(symbol || "").toUpperCase().trim();
  if (TRADING_RULES.TIER1_CORE.has(sym)) {
    return { tier: 1, label: "Tier 1 · Core", maxWeight: 25 };
  }
  if (TRADING_RULES.TIER3_SPECULATIVE.has(sym) || (lastPrice > 0 && lastPrice < 100 && !hasDividends)) {
    return { tier: 3, label: "Tier 3 · Spekulatif", maxWeight: 2 };
  }
  if (TRADING_RULES.TIER2_CYCLICAL.has(sym)) {
    return { tier: 2, label: "Tier 2 · Siklikal", maxWeight: 10 };
  }
  return hasDividends
    ? { tier: 1, label: "Tier 1 · Dividen", maxWeight: 25 }
    : { tier: 2, label: "Tier 2 · Growth", maxWeight: 10 };
}

/**
 * Normalize & deduplicate STOCK_TRANSACTIONS with TC-Primary, SOA-Supplement priority:
 * - Parses epoch ms dates (1764522000000), DD/MM/YYYY, and YYYY-MM-DD cleanly.
 * - Trade Confirmation (TC) rows ALWAYS take priority over SOA rows on matching date/ref/qty.
 * - SOA rows are kept strictly as a supplement when no TC record exists.
 */
export function normalizeStockTransactions(rawTransactions = []) {
  if (Array.isArray(rawTransactions) && NORMALIZED_TX_CACHE.has(rawTransactions)) {
    return NORMALIZED_TX_CACHE.get(rawTransactions);
  }
  const tradeCandidates = [];
  const dividends = [];
  const coupons = [];
  const penalties = [];
  const ipoFlows = [];

  const seenDivSig = new Set();
  const seenPenSig = new Set();

  for (const raw of rawTransactions || []) {
    const r = normalizeRowKeys(raw);
    const rawDate = r.date_str ?? "";
    const ts = parseDateFlexibleToMs(rawDate);
    const dateDmy = toCanonicalDmy(rawDate);
    const dateDisplay = formatFlexibleDateDisplay(rawDate);
    const cat = String(r.category ?? "").trim();
    const desc = String(r.description ?? "").trim();
    const amount = parseNumberLoose(r.amount);
    const periodKey = getCanonicalPeriodKey(r.period_str ?? "", ts);

    if (!desc && !cat) continue;

    // 1. Dividend (deduplicate semantic duplicates across Dividen Email, SOA Ref, and Tax Report)
    const mDiv = desc.match(/Dividend\s+([A-Z]{4})\b/i);
    if (mDiv || /dividen/i.test(cat)) {
      const mTaxSym = !mDiv ? desc.match(/Tax\s+Report[^A-Z]*([A-Z]{4})\b/i) : null;
      const sym = mDiv ? mDiv[1].toUpperCase() : mTaxSym ? mTaxSym[1].toUpperCase() : "";
      const refM = desc.match(/Ref:\s*([A-Z0-9_-]+)/i);
      const sig = refM ? `DIV-REF-${refM[1]}` : `DIV-${dateDmy}-${sym}-${Math.round(amount)}`;
      if (amount > 0 && !seenDivSig.has(sig)) {
        const WEEK_MS = 7 * 86400000;
        const semanticDup = dividends.find((d) => {
          if (Math.abs(d.amount - amount) > 5) return false;
          if (ts > 0 && d.ts > 0 && Math.abs(d.ts - ts) > WEEK_MS) return false;
          if (ts === 0 && d.dateStr !== dateDmy) return false;
          return d.symbol === sym || !d.symbol || !sym;
        });
        if (semanticDup) {
          seenDivSig.add(sig);
          if (!semanticDup.symbol && sym) semanticDup.symbol = sym;
        } else {
          seenDivSig.add(sig);
          dividends.push({ rawDate, dateStr: dateDmy, dateDisplay, ts, periodKey, symbol: sym, amount, desc });
        }
      }
      continue;
    }

    // 2. Bond Interest / Coupon (only match bond code fallback when row is actually a coupon/interest row)
    const mCpn = desc.match(/Bond\s+Interest\s+([A-Z0-9]+)/i);
    const isCouponRow = Boolean(mCpn) || /kupon/i.test(cat);
    if (isCouponRow) {
      const mCode = mCpn || desc.match(/\b((?:FR|PBS|ORI|SR|ST|SBR)\d{2,4}(?:T\d+)?)\b/i);
      const code = mCode ? mCode[1].toUpperCase() : "BOND";
      const sig = `CPN-${dateDmy}-${code}-${Math.round(amount)}`;
      if (!seenDivSig.has(sig) && amount > 0) {
        seenDivSig.add(sig);
        coupons.push({ rawDate, dateStr: dateDmy, dateDisplay, ts, periodKey, symbol: code, amount, desc });
      }
      continue;
    }

    // 3. T+2 Late Settlement / Margin Penalty
    if (/denda/i.test(cat) || /^Interest\s+\(\d+\)/i.test(desc)) {
      const sig = `PEN-${dateDmy}-${Math.round(amount)}`;
      if (!seenPenSig.has(sig) && amount > 0) {
        seenPenSig.add(sig);
        penalties.push({ rawDate, dateStr: dateDmy, dateDisplay, ts, periodKey, amount, desc });
      }
      continue;
    }

    // Skip settlement mirrors ("Inv:...", "Receipt From:", "Payment to:", "Setoran Kas", "Penarikan Kas")
    if (
      /^Inv:/i.test(desc) ||
      /^(Receipt\s+From|Payment\s+to|PENEBUSAN)/i.test(desc) ||
      /^(Setoran\s+Kas|Penarikan\s+Kas)$/i.test(cat)
    ) {
      continue;
    }

    // 3b. IPO Order / Refund (preserve net IPO cost basis if sold before SOA)
    if (/^(Beli\s+IPO|Refund\s+IPO)$/i.test(cat) || /\b(?:BELI|REFUND)\s+IPO\s+[A-Z]{4}\b/i.test(desc)) {
      const mIpoSym = desc.match(/\bIPO\s+([A-Z]{4})\b/i);
      if (mIpoSym && amount > 0) {
        const symIpo = mIpoSym[1].toUpperCase();
        const isRefund = /refund/i.test(cat) || /refund/i.test(desc);
        ipoFlows.push({ symbol: symIpo, ts, periodKey, amount: isRefund ? -amount : amount });
      }
      continue;
    }

    // 4. Stock Buy / Sell Trades
    let side = null;
    let symbol = "";
    let qty = 0;
    let price = 0;
    let ref = "";

    const isExplicitTc = /\bTC\s+Ref:/i.test(desc) || /\[TC\]/i.test(desc) || /^TC$/i.test(String(r.source || ""));
    const isExplicitSoa = /\bSOA\s+Ref:/i.test(desc) || /\[SOA\]/i.test(desc);

    const refMatch = desc.match(/(?:TC\s+|SOA\s+)?Ref:\s*(\d{4,12})/i);
    const rawRefVal = refMatch ? refMatch[1] : String(r.ref_no || "").trim();
    if (rawRefVal) {
      const strippedRef = rawRefVal.replace(/^0+/, "");
      ref = strippedRef || "0";
    }

    const mId = desc.match(
      /^(Beli|Jual)\s+saham\s+([A-Z]{4})\s*[—\-–]\s*([\d.,]+)\s*lembar\s*@\s*Rp\.?\s*([\d,.]+)/i
    );
    const mSoa = desc.match(/([BS])\s*:\s*RG\s+([A-Z]{4})\s+([\d,]+)\s*@\s*([\d,.]+)/i);

    if (mId) {
      side = mId[1].toLowerCase() === "beli" ? "BUY" : "SELL";
      symbol = mId[2].toUpperCase();
      qty = Math.round(parseGroupedNumberInput(mId[3]) || 0);
      price = parseNumberLoose(mId[4]);
    } else if (mSoa) {
      side = mSoa[1].toUpperCase() === "B" ? "BUY" : "SELL";
      symbol = mSoa[2].toUpperCase();
      qty = Math.round(parseGroupedNumberInput(mSoa[3]) || 0);
      price = parseNumberLoose(mSoa[4]);
    } else if (/^(Beli|BUY|Jual|SELL)$/i.test(cat)) {
      side = /^(Beli|BUY)$/i.test(cat) ? "BUY" : "SELL";
      const symM = desc.match(/\b([A-Z]{4})\b/);
      if (symM) symbol = symM[1];
    }

    if (!side || !symbol || amount <= 0) continue;

    const gross = qty > 0 && price > 0 ? qty * price : amount;
    const fee =
      qty > 0 && price > 0
        ? Math.abs(amount - gross)
        : Math.round(amount * (side === "BUY" ? 0.0015 : 0.0025));

    const sourceType = isExplicitTc ? "TC" : isExplicitSoa ? "SOA" : ref ? "TC" : "SOA";

    tradeCandidates.push({
      rawDate,
      dateStr: dateDmy,
      dateDisplay,
      ts,
      periodKey,
      side,
      symbol,
      qty,
      price,
      gross,
      net: amount,
      fee,
      ref,
      desc,
      sourceType
    });
  }

  // Sort TC first so TC ALWAYS wins deduplication over SOA supplements
  tradeCandidates.sort((a, b) => {
    if (a.sourceType !== b.sourceType) return a.sourceType === "TC" ? -1 : 1;
    return a.ts - b.ts;
  });

  const trades = [];
  const seenRefs = new Set();
  const seenTradeSig = new Map();

  for (const tr of tradeCandidates) {
    if (tr.ref) {
      const refKey = `${tr.dateStr}-${tr.ref}-${tr.symbol}`;
      if (seenRefs.has(refKey)) continue;
      seenRefs.add(refKey);
    }
    const sig = `${tr.dateStr}-${tr.side}-${tr.symbol}-${tr.qty}-${Math.round(tr.net)}`;
    const prevRef = seenTradeSig.get(sig);
    // Keep same-day same-size fills if BOTH carry distinct non-empty TC/SOA refs
    if (prevRef !== undefined && (!tr.ref || !prevRef || prevRef === tr.ref)) {
      continue;
    }
    if (prevRef === undefined) seenTradeSig.set(sig, tr.ref || "");
    trades.push(tr);
  }

  const ipoNetCostBySym = {};
  ipoFlows.forEach((f) => {
    ipoNetCostBySym[f.symbol] = (ipoNetCostBySym[f.symbol] || 0) + f.amount;
  });

  trades.sort((a, b) => a.ts - b.ts);
  dividends.sort((a, b) => a.ts - b.ts);
  coupons.sort((a, b) => a.ts - b.ts);
  penalties.sort((a, b) => a.ts - b.ts);

  const tcCount = trades.filter((t) => t.sourceType === "TC").length;
  const soaSupplementCount = trades.length - tcCount;

  const result = {
    trades,
    dividends,
    coupons,
    penalties,
    ipoNetCostBySym,
    sourceBreakdown: { tcCount, soaSupplementCount }
  };
  if (Array.isArray(rawTransactions)) {
    NORMALIZED_TX_CACHE.set(rawTransactions, result);
  }
  return result;
}

// ==================== XIRR SOLVER (ANNUALIZED RETURN %) ====================
function xnpv(rate, cashflows) {
  if (rate <= -0.9999) return Number.POSITIVE_INFINITY;
  const t0 = cashflows[0].day;
  let total = 0;
  for (let i = 0; i < cashflows.length; i++) {
    const dt = (cashflows[i].day - t0) / 365;
    total += cashflows[i].amount / Math.pow(1 + rate, dt);
  }
  return total;
}

export function solveXirrPct(cashflows) {
  if (!cashflows || cashflows.length < 2) return null;
  const sorted = [...cashflows].sort((a, b) => a.day - b.day);
  const hasNeg = sorted.some((c) => c.amount < 0);
  const hasPos = sorted.some((c) => c.amount > 0);
  if (!hasNeg || !hasPos) return null;

  const spanDays = sorted[sorted.length - 1].day - sorted[0].day;
  if (spanDays < 60) {
    // GIPS-standard: do not annualize periods < 60 days to avoid extreme early-month spikes
    const invested = sorted.filter((c) => c.amount < 0).reduce((a, c) => a - c.amount, 0);
    const returned = sorted.filter((c) => c.amount > 0).reduce((a, c) => a + c.amount, 0);
    return invested > 0 ? Number((((returned - invested) / invested) * 100).toFixed(2)) : 0;
  }

  let lo = -0.95;
  let hi = 10.0;
  let fLo = xnpv(lo, sorted);
  let fHi = xnpv(hi, sorted);

  if (fLo * fHi > 0) {
    hi = 50.0;
    fHi = xnpv(hi, sorted);
    if (fLo * fHi > 0) return null;
  }

  for (let iter = 0; iter < 80; iter++) {
    const mid = (lo + hi) / 2;
    const fMid = xnpv(mid, sorted);
    if (Math.abs(fMid) < 1e-3 || hi - lo < 1e-7) {
      return Number((mid * 100).toFixed(2));
    }
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return Number((((lo + hi) / 2) * 100).toFixed(2));
}

/**
 * Compute monthly XIRR (%) series across all periods.
 * Combines STOCKBIT_CASHFLOW (actual RDN deposits/withdrawals) + implied modal delta / dividends
 * for months after the latest recorded RDN cashflow so the curve never breaks.
 */
export function computeMonthlyXirrSeries({
  periods = [],
  stockPortfolio = [],
  mutualFunds = [],
  stockbitCashflow = [],
  normalizedEvents = null,
  cashPosition = null
}) {
  if (!periods.length) return { labels: [], values: [], latestXirr: null };
  const latestCashRdn = Math.max(0, Math.round(Number(cashPosition?.cash_rdn) || 0));
  const xirrSubKey = `${periods.map((p) => p.key).join(",")}::${latestCashRdn}`;
  const xirrCacheKeys = [stockPortfolio, mutualFunds, stockbitCashflow, normalizedEvents];
  const cachedXirrMap = getNestedWeakCache(XIRR_SERIES_CACHE, xirrCacheKeys);
  if (cachedXirrMap && cachedXirrMap.has(xirrSubKey)) {
    return cachedXirrMap.get(xirrSubKey);
  }

  // Parse explicit RDN cashflows from STOCKBIT_CASHFLOW
  const explicitCfs = (stockbitCashflow || [])
    .map((raw) => {
      const r = normalizeRowKeys(raw);
      const ts = parseDateFlexibleToMs(r.timestamp || r.date_str);
      const amt = parseNumberLoose(r.amount);
      if (!ts || !amt) return null;
      const category = String(r.category || "").toUpperCase().trim();
      const isPassive = /^(DIVIDEND|BOND_COUPON|COUPON|KUPON|DIVIDEN)$/i.test(category);
      return {
        day: ts / 86400000,
        amount: amt,
        periodKey: getCanonicalPeriodKey(r.period_str ?? "", ts),
        isPassive
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.day - b.day);

  const explicitCapitalPeriods = new Set(
    explicitCfs.filter((c) => !c.isPassive).map((c) => c.periodKey)
  );
  const explicitPassivePeriods = new Set(
    explicitCfs.filter((c) => c.isPassive).map((c) => c.periodKey)
  );
  const divs = normalizedEvents?.dividends || [];
  const cpns = normalizedEvents?.coupons || [];
  const pens = normalizedEvents?.penalties || [];

  // Reinvested realized P&L increases cost basis without fresh external capital; compute per-period realized P&L
  const realizedByPeriod =
    normalizedEvents && Array.isArray(normalizedEvents.trades) && normalizedEvents.trades.length > 0
      ? buildBehavioralAndAttributionAudit({ stockPortfolio, mutualFunds, normalizedEvents })?.realizedByPeriod || {}
      : {};

  const labels = [];
  const values = [];
  const impliedCfsSoFar = [];
  let prevStockBondModal = 0;
  let prevMfModal = 0;
  let prevCashRdn = 0;

  periods.forEach((p, idx) => {
    const summary = computePeriodPortfolioSummary(stockPortfolio, p.key, mutualFunds);
    const [yr, mo] = p.key.split("-").map((n) => parseInt(n, 10));
    const lastDay = yr && mo ? new Date(Date.UTC(yr, mo, 0)).getUTCDate() : 1;
    const monthEndMs =
      yr && mo ? buildWibMs(yr, mo, lastDay, 23, 59, 0) : p.timestamp || Date.now();
    const monthMidMs =
      yr && mo ? buildWibMs(yr, mo, 15, 12, 0, 0) : monthEndMs;
    const endDay = monthEndMs / 86400000;

    const curStockBondModal = (summary.stockModal || 0) + (summary.bondModal || 0);
    const curMfModal = summary.mfModal || 0;
    const periodCashRdn = idx === periods.length - 1 ? latestCashRdn : 0;
    const deltaCashRdn = periodCashRdn - prevCashRdn;

    const realizedInPeriod = Number(realizedByPeriod[p.key] || 0);
    const pensInPeriod = pens
      .filter((x) => x.periodKey === p.key)
      .reduce((a, b) => a + (Number(b.amount) || 0), 0);
    const passiveItemsInPeriod = [
      ...divs.filter((d) => d.periodKey === p.key),
      ...cpns.filter((c) => c.periodKey === p.key)
    ];
    const passiveInPeriod = passiveItemsInPeriod.reduce((a, b) => a + (Number(b.amount) || 0), 0);
    const hasExplicitPassive = explicitPassivePeriods.has(p.key);

    // Explicit RDN cashflows only track Stockbit RDN capital; subtract internal realized P&L (and non-explicit passive income)
    // so reinvested profits/dividends are never miscounted as fresh capital contributions.
    if (!explicitCapitalPeriods.has(p.key)) {
      const deltaSb = curStockBondModal - prevStockBondModal;
      const netExternalSb =
        deltaSb +
        deltaCashRdn -
        realizedInPeriod -
        (hasExplicitPassive ? 0 : passiveInPeriod) +
        pensInPeriod;
      if (Math.abs(netExternalSb) > 100) {
        impliedCfsSoFar.push({ day: monthMidMs / 86400000, amount: -netExternalSb });
      }
    } else if (!hasExplicitPassive) {
      // Explicit capital periods still need non-explicit dividends/coupons recorded as returns
      passiveItemsInPeriod
        .filter((item) => item.ts > 0)
        .forEach((item) => impliedCfsSoFar.push({ day: item.ts / 86400000, amount: item.amount }));
    }

    const deltaMf = curMfModal - prevMfModal;
    if (Math.abs(deltaMf) > 100) {
      impliedCfsSoFar.push({ day: monthMidMs / 86400000, amount: -deltaMf });
    }
    prevStockBondModal = curStockBondModal;
    prevMfModal = curMfModal;
    prevCashRdn = periodCashRdn;

    const cfsUpToPeriod = [
      ...explicitCfs.filter((c) => c.day <= endDay),
      ...impliedCfsSoFar.filter((c) => c.day <= endDay)
    ];

    const terminalVal = summary.totalAset + periodCashRdn;
    let xirrVal = null;
    if (terminalVal > 0 && cfsUpToPeriod.length > 0) {
      xirrVal = solveXirrPct([...cfsUpToPeriod, { day: endDay, amount: terminalVal }]);
      // Clamp extreme early-month outliers for visual readability
      if (xirrVal !== null) {
        xirrVal = Math.max(-95, Math.min(250, xirrVal));
      }
    }

    labels.push(p.label);
    values.push(xirrVal);
  });

  const nonNull = values.filter((v) => v !== null && Number.isFinite(v));
  const latestXirr = nonNull.length ? nonNull[nonNull.length - 1] : null;

  const result = { labels, values, latestXirr };
  const bucketMap = cachedXirrMap || new Map();
  bucketMap.set(xirrSubKey, result);
  setNestedWeakCache(XIRR_SERIES_CACHE, xirrCacheKeys, bucketMap);
  return result;
}

/**
 * Evaluate Portfolio Risk, Concentration & Trading Rules
 */
export function evaluatePortfolioRules(currentSummary, normalizedEvents) {
  const stockHoldings = currentSummary?.stockHoldings || [];
  const stockAset = currentSummary?.stockAset || 0;
  const totalAset = currentSummary?.totalAset || 0;
  const defensiveAset = currentSummary?.defensiveAset || 0;

  const divBySym = {};
  (normalizedEvents?.dividends || []).forEach((d) => {
    divBySym[d.symbol] = (divBySym[d.symbol] || 0) + d.amount;
  });

  const sortedStocks = [...stockHoldings].sort((a, b) => b.market_value - a.market_value);
  const top1Pct = stockAset > 0 && sortedStocks[0] ? (sortedStocks[0].market_value / stockAset) * 100 : 0;
  const top3Sum = sortedStocks.slice(0, 3).reduce((a, b) => a + b.market_value, 0);
  const top3Pct = stockAset > 0 ? (top3Sum / stockAset) * 100 : 0;
  const defensivePct = totalAset > 0 ? (defensiveAset / totalAset) * 100 : 0;

  const holdingSignals = sortedStocks.map((h) => {
    const weightStock = stockAset > 0 ? (h.market_value / stockAset) * 100 : 0;
    const divTotal = divBySym[h.symbol] || 0;
    const tierInfo = classifyStockTier(h.symbol, h.last_price, divTotal > 0);
    const pct = h.unrealized_pct;
    const lots = Math.round(h.qty / 100);

    let status = "OK";
    let badge = "HOLD";
    let action = `Bobot sehat (${weightStock.toFixed(1)}% ≤ ${tierInfo.maxWeight}%).`;

    if (tierInfo.tier === 3) {
      if (pct <= TRADING_RULES.TIER3_HARD_CUT_PCT) {
        status = "DANGER";
        badge = "STOP AVG DOWN / EXIT";
        action = `Drawdown ${pct.toFixed(1)}% melewati batas cut-loss Tier 3 (-15%). Dilarang tambah modal; pertimbangkan clean exit.`;
      } else if (weightStock > tierInfo.maxWeight) {
        status = "WARN";
        badge = "OVERWEIGHT T3";
        action = `Bobot ${weightStock.toFixed(1)}% melebihi batas Tier 3 (${tierInfo.maxWeight}%). Jangan averaging down.`;
      } else {
        status = "WATCH";
        badge = "0x AVG DOWN";
        action = `Emiten Tier 3: wajib hard cut-loss di -15% dan time-stop 90 hari.`;
      }
    } else if (tierInfo.tier === 2) {
      if (pct <= TRADING_RULES.TIER2_HARD_CUT_PCT) {
        status = "DANGER";
        badge = "HARD CUT-LOSS";
        action = `Drawdown ${pct.toFixed(1)}% menembus batas Tier 2 (-22%). Evaluasi keluar penuh.`;
      } else if (pct <= TRADING_RULES.TIER2_PARTIAL_CUT_PCT) {
        status = "WARN";
        badge = "CUT 50% / FREEZE";
        action = `Menyentuh batas cut-loss parsial Tier 2 (-15%). Kurangi 50% posisi atau tahan beli.`;
      } else if (pct <= -12) {
        status = "WATCH";
        badge = "WASPADA -15%";
        action = `Drawdown ${pct.toFixed(1)}% mendekati batas cut-loss parsial -15%. Maks 2x avg down jika laba tumbuh.`;
      } else if (weightStock > tierInfo.maxWeight) {
        status = "WARN";
        badge = "TRIM T2";
        action = `Bobot ${weightStock.toFixed(1)}% > batas Tier 2 (${tierInfo.maxWeight}%).`;
      } else if (pct >= 25) {
        status = "PROFIT";
        badge = "SCALING OUT";
        action = `Profit +${pct.toFixed(1)}% ≥ +25%. Kunci sebagian profit (20–25% lot).`;
      }
    } else {
      if (weightStock > tierInfo.maxWeight && pct < 0) {
        status = "WARN";
        badge = "FREEZE BUY";
        const excessVal = h.market_value - stockAset * (tierInfo.maxWeight / 100);
        const trimLots = h.last_price > 0 ? Math.max(1, Math.round(excessVal / (h.last_price * 100))) : 0;
        action = `Bobot ${weightStock.toFixed(1)}% > batas 25%. Stop modal baru (0 Rp); trim ~${trimLots} lot hanya saat rebound mendekati avg ${Math.round(h.avg_price).toLocaleString("id-ID")}.`;
      } else if (weightStock > tierInfo.maxWeight && pct >= 0) {
        status = "WARN";
        badge = "TRIM BERTAHAP";
        const excessVal = h.market_value - stockAset * (tierInfo.maxWeight / 100);
        const trimLots = h.last_price > 0 ? Math.max(1, Math.round(excessVal / (h.last_price * 100))) : 0;
        action = `Bobot ${weightStock.toFixed(1)}% > 25% & profit +${pct.toFixed(1)}%. Trim ~${trimLots} lot (~${formatRp(excessVal)}) ke RDPU/Obligasi FR.`;
      } else if (pct <= TRADING_RULES.COOLING_OFF_DRAWDOWN_PCT) {
        status = "WARN";
        badge = "FREEZE 30 HARI";
        action = `Drawdown ${pct.toFixed(1)}% ≤ -20%. Aktifkan cooling-off 30 hari & cek fundamental dividen.`;
      } else if (pct >= 25) {
        status = "PROFIT";
        badge = "SCALING OUT";
        const trimLots = Math.max(1, Math.round(lots * 0.2));
        action = `Profit +${pct.toFixed(1)}% ≥ +25%. Pertimbangkan scaling out ~${trimLots} lot (20%).`;
      } else if (weightStock >= 18) {
        status = "WATCH";
        badge = "HOLD / STOP TAMBAH";
        action = `Bobot ${weightStock.toFixed(1)}% mendekati batas 25%. Tahan akumulasi sampai bobot < 18%.`;
      }
    }

    return {
      symbol: h.symbol,
      tier: tierInfo.tier,
      tierLabel: tierInfo.label,
      maxWeight: tierInfo.maxWeight,
      weightStock,
      lots,
      avgPrice: h.avg_price,
      lastPrice: h.last_price,
      marketValue: h.market_value,
      unrealizedRp: h.unrealized_rp,
      unrealizedPct: pct,
      divTotal,
      status,
      badge,
      action
    };
  });

  const alertCount = holdingSignals.filter(
    (s) => s.status === "DANGER" || s.status === "WARN"
  ).length;

  const macroAlerts = [];
  if (top3Pct > TRADING_RULES.TOP3_MAX_PCT) {
    macroAlerts.push({
      severity: "WARN",
      title: `Konsentrasi Top-3 tinggi (${top3Pct.toFixed(1)}% vs batas 65%)`,
      detail: `Tiga emiten terbesar (${sortedStocks.slice(0, 3).map((s) => s.symbol).join(", ")}) mendominasi risiko portofolio.`
    });
  }
  if (totalAset > 0 && defensivePct < TRADING_RULES.DEFENSIVE_MIN_PCT) {
    const gap = Math.max(0, totalAset * (TRADING_RULES.DEFENSIVE_MIN_PCT / 100) - defensiveAset);
    macroAlerts.push({
      severity: "WARN",
      title: `Bantalan defensif tipis (${defensivePct.toFixed(1)}% vs target 15–20%)`,
      detail: `Tambah ~${formatRp(gap)} ke Reksa Dana Pasar Uang / Obligasi FR dari hasil trim profit & dividen.`
    });
  }

  return {
    top1Symbol: sortedStocks[0]?.symbol || "-",
    top1Pct,
    top3Pct,
    defensivePct,
    defensiveAset,
    alertCount,
    macroAlerts,
    holdingSignals
  };
}

/**
 * Behavior-First Psychology Audit + Total Return Attribution
 * Groups findings strictly by BEHAVIORAL PATTERN (Catching Falling Knife, Panic Capitulation,
 * Impulsive Flip, Over-Buying Rapat, Disiplin T+2, Winning Discipline) with expandable transaction rows.
 */
export function buildBehavioralAndAttributionAudit({
  stockPortfolio = [],
  mutualFunds = [],
  normalizedEvents
}) {
  const behCacheKeys = [stockPortfolio, mutualFunds, normalizedEvents];
  const cachedBeh = getNestedWeakCache(BEHAVIOR_AUDIT_CACHE, behCacheKeys);
  if (cachedBeh) return cachedBeh;
  const {
    trades = [],
    dividends = [],
    coupons = [],
    penalties = [],
    ipoNetCostBySym = {},
    sourceBreakdown = { tcCount: 0, soaSupplementCount: 0 }
  } = normalizedEvents || {};

  const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);

  const snapByPeriod = {};
  const orderedKeys = [];
  periods.forEach((p) => {
    orderedKeys.push(p.key);
    const s = computePeriodPortfolioSummary(stockPortfolio, p.key, mutualFunds);
    const map = {};
    s.stockHoldings.forEach((h) => {
      map[h.symbol] = h;
    });
    snapByPeriod[p.key] = map;
  });

  const latestPeriodKey = orderedKeys[orderedKeys.length - 1] || "";
  const latestMap = snapByPeriod[latestPeriodKey] || {};

  const buys = trades.filter((t) => t.side === "BUY");
  const sells = trades.filter((t) => t.side === "SELL");

  const totalBuyVal = buys.reduce((a, b) => a + b.net, 0);
  const totalSellVal = sells.reduce((a, b) => a + b.net, 0);
  const totalFees = trades.reduce((a, b) => a + b.fee, 0);
  const totalDiv = dividends.reduce((a, b) => a + b.amount, 0);
  const totalCoupons = coupons.reduce((a, b) => a + b.amount, 0);
  const totalPenalties = penalties.reduce((a, b) => a + b.amount, 0);

  function estimateAvgBefore(sym, ts, periodKey) {
    const idx = orderedKeys.indexOf(periodKey);
    if (idx > 0 && snapByPeriod[orderedKeys[idx - 1]]?.[sym]) {
      return snapByPeriod[orderedKeys[idx - 1]][sym].avg_price;
    }
    if (snapByPeriod[periodKey]?.[sym]) {
      return snapByPeriod[periodKey][sym].avg_price;
    }
    // Look strictly backward (never use future snapshots when idx === -1)
    for (let i = orderedKeys.length - 1; i >= 0; i--) {
      if (periodKey && orderedKeys[i] > periodKey) continue;
      if (idx >= 0 && i >= idx) continue;
      if (snapByPeriod[orderedKeys[i]]?.[sym]) {
        return snapByPeriod[orderedKeys[i]][sym].avg_price;
      }
    }
    const prevBuys = buys.filter((b) => b.symbol === sym && b.ts <= ts && b.qty > 0);
    if (prevBuys.length) {
      const q = prevBuys.reduce((a, b) => a + b.qty, 0);
      const g = prevBuys.reduce((a, b) => a + b.gross, 0);
      return q > 0 ? g / q : null;
    }
    return null;
  }

  // ==================== BEHAVIOR-FIRST DETECTION ====================
  const fallingKnifeTxs = [];
  const microChopTxs = [];
  const capitulationTxs = [];
  const shortFlipTxs = [];
  const winningScaleOutTxs = [];
  const t2PenaltyTxs = [];

  // Track buy history per symbol chronologically to detect Catching Falling Knife & Micro-Chopping
  const buyHistoryBySym = {};
  const peakPriceBySym = {};
  buys.forEach((b) => {
    const sym = b.symbol;
    if (!buyHistoryBySym[sym]) {
      buyHistoryBySym[sym] = [];
      peakPriceBySym[sym] = 0;
    }
    const hist = buyHistoryBySym[sym];

    if (hist.length > 0 && b.price > 0) {
      const prev = hist[hist.length - 1];
      const peakPrice = peakPriceBySym[sym];
      const dropFromPeakPct = peakPrice > 0 ? ((b.price - peakPrice) / peakPrice) * 100 : 0;
      const dropFromPrevPct = prev.price > 0 ? ((b.price - prev.price) / prev.price) * 100 : 0;

      // Catching Falling Knife: buying when price is >= 15% below peak buy OR >= 10% below previous buy
      if (dropFromPeakPct <= -15 || dropFromPrevPct <= -10) {
        fallingKnifeTxs.push({
          dateDisplay: b.dateDisplay,
          ts: b.ts,
          symbol: sym,
          side: "BELI",
          qty: b.qty,
          price: b.price,
          amount: b.net,
          sourceType: b.sourceType,
          note:
            dropFromPeakPct <= -15
              ? `Turun ${dropFromPeakPct.toFixed(1)}% dari puncak beli (Rp ${Math.round(peakPrice).toLocaleString("id-ID")})`
              : `Turun ${dropFromPrevPct.toFixed(1)}% dari beli sebelumnya (Rp ${Math.round(prev.price).toLocaleString("id-ID")})`
        });
      }

      // Micro-Chopping / Over-buying rapat: >= 2 prior buys in last 14 days within 5% price band
      if (b.ts > 0) {
        const recentSimilar = hist.filter(
          (h) =>
            h.ts > 0 &&
            (b.ts - h.ts) / 86400000 <= 14 &&
            h.price > 0 &&
            Math.abs((b.price - h.price) / h.price) * 100 <= 5
        );
        if (recentSimilar.length >= 2) {
          microChopTxs.push({
            dateDisplay: b.dateDisplay,
            ts: b.ts,
            symbol: sym,
            side: "BELI",
            qty: b.qty,
            price: b.price,
            amount: b.net,
            sourceType: b.sourceType,
            note: `Beli ke-${recentSimilar.length + 1} dalam 14 hari di kisaran harga sama (±5%)`
          });
        }
      }
    }

    hist.push(b);
    if (b.price > peakPriceBySym[sym]) peakPriceBySym[sym] = b.price;
  });

  // Attribution & Sell-side behavioral patterns
  const attrMap = {};
  const ensureAttr = (sym) => {
    if (!attrMap[sym]) {
      attrMap[sym] = {
        symbol: sym,
        buyCount: 0,
        sellCount: 0,
        buyVal: 0,
        sellVal: 0,
        wins: 0,
        losses: 0,
        realizedRp: 0,
        unrealizedRp: latestMap[sym]?.unrealized_rp || 0,
        dividendsRp: 0,
        holdingNow: Boolean(latestMap[sym]),
        marketValue: latestMap[sym]?.market_value || 0
      };
    }
    return attrMap[sym];
  };

  Object.keys(latestMap).forEach((sym) => ensureAttr(sym));
  buys.forEach((b) => {
    const a = ensureAttr(b.symbol);
    a.buyCount++;
    a.buyVal += b.net;
  });

  let totalWins = 0;
  let totalLosses = 0;
  let totalRealizedRp = 0;
  const realizedByPeriod = {};
  const ipoNetCostRemaining = { ...ipoNetCostBySym };

  // Chronological Running Moving Average Cost per symbol (falls back to snapshot avg if shares pre-date history)
  const costStateBySym = {};
  const orderedTrades = [...trades].sort(
    (x, y) => (x.ts - y.ts) || (x.side === y.side ? 0 : x.side === "BUY" ? -1 : 1)
  );

  orderedTrades.forEach((tr) => {
    const sym = tr.symbol;
    if (!costStateBySym[sym]) {
      costStateBySym[sym] = { qty: 0, avgCost: 0 };
    }
    const st = costStateBySym[sym];

    if (tr.side === "BUY") {
      if (tr.qty > 0) {
        const prevCost = st.qty * st.avgCost;
        const addCost = tr.net > 0 ? tr.net : tr.gross;
        st.qty += tr.qty;
        st.avgCost = st.qty > 0 ? (prevCost + addCost) / st.qty : 0;
      }
      return;
    }

    // SELL event
    const s = tr;
    const a = ensureAttr(sym);
    a.sellCount++;
    a.sellVal += s.net;

    let costBasisPerShare = null;
    if (s.qty > 0) {
      if (st.qty >= s.qty && st.avgCost > 0) {
        costBasisPerShare = st.avgCost;
        st.qty -= s.qty;
        if (st.qty <= 0) {
          st.qty = 0;
          st.avgCost = 0;
        }
      } else if (st.qty > 0 && st.avgCost > 0) {
        const missingQty = s.qty - st.qty;
        const fallbackAvg = estimateAvgBefore(sym, s.ts, s.periodKey);
        const totalCost =
          st.qty * st.avgCost + missingQty * (fallbackAvg !== null ? fallbackAvg : st.avgCost);
        costBasisPerShare = totalCost / s.qty;
        st.qty = 0;
        st.avgCost = 0;
      } else {
        costBasisPerShare = estimateAvgBefore(sym, s.ts, s.periodKey);
      }
    }

    let pnl = null;
    let pct = null;

    if (costBasisPerShare !== null && s.qty > 0) {
      const cost = costBasisPerShare * s.qty;
      pnl = s.net - cost;
      pct = cost > 0 ? (pnl / cost) * 100 : 0;
      a.realizedRp += pnl;
      totalRealizedRp += pnl;
      if (s.periodKey) {
        realizedByPeriod[s.periodKey] = (realizedByPeriod[s.periodKey] || 0) + pnl;
      }

      if (pnl >= 0) {
        a.wins++;
        totalWins++;
        if (pct >= TRADING_RULES.SCALE_OUT_PROFIT_PCT) {
          winningScaleOutTxs.push({
            dateDisplay: s.dateDisplay,
            ts: s.ts,
            symbol: sym,
            side: "JUAL",
            qty: s.qty,
            price: s.price,
            amount: pnl,
            sourceType: s.sourceType,
            note: `Avg Rp ${Math.round(costBasisPerShare).toLocaleString("id-ID")} → profit +${pct.toFixed(1)}%`
          });
        }
      } else {
        a.losses++;
        totalLosses++;
        if (pct <= -20) {
          capitulationTxs.push({
            dateDisplay: s.dateDisplay,
            ts: s.ts,
            symbol: sym,
            side: "JUAL",
            qty: s.qty,
            price: s.price,
            amount: pnl,
            sourceType: s.sourceType,
            note: `Avg Rp ${Math.round(costBasisPerShare).toLocaleString("id-ID")} → cut-loss ${pct.toFixed(1)}%`
          });
        }
      }
    }

    // Handle IPO exit cost fallback when shares predate SOA snapshot
    if (pnl === null && (ipoNetCostRemaining[sym] || 0) > 0 && s.net > 0) {
      const ipoCost = ipoNetCostRemaining[sym];
      pnl = s.net - ipoCost;
      pct = ipoCost > 0 ? (pnl / ipoCost) * 100 : 0;
      ipoNetCostRemaining[sym] = 0;
      a.realizedRp += pnl;
      totalRealizedRp += pnl;
      if (s.periodKey) {
        realizedByPeriod[s.periodKey] = (realizedByPeriod[s.periodKey] || 0) + pnl;
      }
      if (pnl >= 0) {
        a.wins++;
        totalWins++;
      } else {
        a.losses++;
        totalLosses++;
      }
    }

    // Short-Hold Flip (< 14 days) — size matched quantity strictly to recentBuy.qty
    if (s.ts > 0) {
      const recentBuy = [...buys]
        .reverse()
        .find(
          (b) =>
            b.symbol === sym &&
            b.ts > 0 &&
            b.ts <= s.ts &&
            (s.ts - b.ts) / 86400000 <= TRADING_RULES.MIN_HOLDING_DAYS
        );
      if (recentBuy) {
        const holdDays = Math.max(0, Math.round((s.ts - recentBuy.ts) / 86400000));
        const flipQty = recentBuy.qty > 0 ? Math.min(s.qty || recentBuy.qty, recentBuy.qty) : s.qty;
        const sellRatio = s.qty > 0 && flipQty > 0 ? flipQty / s.qty : 1;
        const buyRatio = recentBuy.qty > 0 && flipQty > 0 ? flipQty / recentBuy.qty : 1;
        const pairPnl =
          recentBuy.price > 0 && flipQty > 0
            ? (s.price - recentBuy.price) * flipQty - s.fee * sellRatio - recentBuy.fee * buyRatio
            : pnl || 0;
        shortFlipTxs.push({
          dateDisplay: s.dateDisplay,
          ts: s.ts,
          symbol: sym,
          side: "FLIP",
          qty: flipQty,
          price: s.price,
          amount: pairPnl,
          sourceType: s.sourceType,
          note: `Beli ${recentBuy.dateDisplay} @ Rp ${Math.round(recentBuy.price).toLocaleString("id-ID")} → Jual ${holdDays} hari kemudian`
        });
      }
    }
  });

  penalties.forEach((p) => {
    t2PenaltyTxs.push({
      dateDisplay: p.dateDisplay,
      ts: p.ts,
      symbol: "RDN",
      side: "DENDA",
      qty: 0,
      price: 0,
      amount: -p.amount,
      sourceType: "SOA",
      note: p.desc
    });
  });

  const dividendsByYearMap = new Map();
  dividends.forEach((d) => {
    const symKey = d.symbol || "LAINNYA";
    const a = ensureAttr(symKey);
    a.dividendsRp += d.amount;
    const ym = /^\d{4}-\d{2}$/.test(d.periodKey) ? d.periodKey.slice(0, 4) : "";
    const dm = String(d.dateStr || "").match(/(20\d{2})$/);
    const yr = ym || (dm ? dm[1] : "Lainnya");
    const yEntry = dividendsByYearMap.get(yr) || { year: yr, totalRp: 0, count: 0 };
    yEntry.totalRp += d.amount;
    yEntry.count += 1;
    dividendsByYearMap.set(yr, yEntry);
  });
  const dividendsByYear = Array.from(dividendsByYearMap.values()).sort((a, b) =>
    a.year.localeCompare(b.year)
  );
  coupons.forEach((c) => {
    if (!c.symbol) return;
    const a = ensureAttr(c.symbol);
    a.dividendsRp += c.amount;
  });

  // Sort each behavior's transactions newest-first for easy inspection
  const sortNewest = (arr) => arr.sort((a, b) => b.ts - a.ts);

  const behaviorGroups = [
    {
      id: "catching_falling_knife",
      title: "Catching Falling Knife (Averaging Down saat Turun)",
      subtitle: "Beli ulang saat harga sudah turun ≥10% dari beli sebelumnya atau ≥15% dari puncak beli.",
      severity: fallingKnifeTxs.length > 0 ? "DANGER" : "OK",
      badge: "PERLU DIKURANGI",
      impactLabel: "Modal Terjun",
      impactRp: fallingKnifeTxs.reduce((a, b) => a + b.amount, 0),
      ruleHint: "Aturan: Maks 3x avg down untuk Tier 1 (jarak min -10%), 0x untuk Tier 3, cooling-off 30 hari jika drawdown ≤ -20%.",
      transactions: sortNewest(fallingKnifeTxs)
    },
    {
      id: "panic_capitulation",
      title: "Panic Capitulation / Cut-Loss Terlambat (>20%)",
      subtitle: "Menahan rugi terlalu dalam hingga akhirnya jual habis di drawdown di atas -20%.",
      severity: capitulationTxs.length > 0 ? "DANGER" : "OK",
      badge: "PERLU DIKURANGI",
      impactLabel: "Total Rugi",
      impactRp: capitulationTxs.reduce((a, b) => a + b.amount, 0),
      ruleHint: "Aturan: Terapkan hard cut-loss -15% di Tier 3 dan cut parsial -15% di Tier 2 sebelum rugi membengkak.",
      transactions: sortNewest(capitulationTxs)
    },
    {
      id: "short_hold_flip",
      title: "Impulsive Short-Hold Flip (< 14 Hari)",
      subtitle: "Beli lalu menjual kembali dalam kurun ≤14 hari tanpa tesis jangka panjang yang tuntas.",
      severity: shortFlipTxs.length > 0 ? "WARN" : "OK",
      badge: "WASPADA",
      impactLabel: "Est. Dampak",
      impactRp: shortFlipTxs.reduce((a, b) => a + b.amount, 0),
      ruleHint: "Aturan: Wajib minimum holding period 14 hari bursa kecuali menyentuh hard cut-loss.",
      transactions: sortNewest(shortFlipTxs)
    },
    {
      id: "micro_chopping",
      title: "Over-Buying Rapat / Micro-Chopping",
      subtitle: "Membeli emiten sama ≥3x dalam 14 hari pada kisaran harga berdekatan (±5%).",
      severity: microChopTxs.length > 0 ? "WATCH" : "OK",
      badge: "EFISIENSI",
      impactLabel: "Nilai Order",
      impactRp: microChopTxs.reduce((a, b) => a + b.amount, 0),
      ruleHint: "Aturan: Gabungkan jadi 1–2 eksekusi terencana di level support dengan jarak minimal -10%.",
      transactions: sortNewest(microChopTxs)
    },
    (() => {
      const t2Count = t2PenaltyTxs.length;
      const t2TotalRp = t2PenaltyTxs.reduce((a, b) => a + b.amount, 0);
      const refNowMs = Math.max(
        Date.now(),
        trades.reduce((m, t) => Math.max(m, Number(t.ts) || 0), 0),
        t2PenaltyTxs.reduce((m, t) => Math.max(m, Number(t.ts) || 0), 0)
      );
      const recent60Count = t2PenaltyTxs.filter((t) => t.ts > 0 && refNowMs - t.ts <= 60 * 86400000).length;
      const recent90Count = t2PenaltyTxs.filter((t) => t.ts > 0 && refNowMs - t.ts <= 90 * 86400000).length;
      const isRecurring = t2Count >= 2;
      const isMaterial = Math.abs(t2TotalRp) >= 50_000 || recent90Count >= 2;
      const isRecent = recent60Count > 0;
      let t2Sev = "OK";
      let t2Badge = "TERKENDALI";
      let t2Sub = "Tidak ada denda keterlambatan settlement T+2.";
      if (t2Count > 0) {
        if (isRecurring && isRecent && isMaterial) {
          t2Sev = "DANGER";
          t2Badge = "DISIPLIN KAS";
          t2Sub = "Denda keterlambatan T+2 berulang baru-baru ini — pastikan order beli harian tetap di dalam saldo kas RDN.";
        } else if (isRecurring) {
          t2Sev = "WARN";
          t2Badge = "PERHATIAN";
          t2Sub = "Tercatat beberapa denda keterlambatan T+2 — pastikan order beli harian tetap di dalam saldo kas RDN.";
        } else {
          t2Sev = "WATCH";
          t2Badge = "CATATAN 1X";
          t2Sub = "Hanya 1 insiden denda T+2 tunggal; dicatat sebagai arsip tanpa eskalasi risiko ke AI Trading Desk.";
        }
      }
      return {
        id: "t2_discipline",
        title: "Disiplin Kas T+2 (Denda Margin)",
        subtitle: t2Sub,
        severity: t2Sev,
        badge: t2Badge,
        impactLabel: "Total Denda",
        impactRp: t2TotalRp,
        ruleHint: "Aturan: Nilai order beli harian wajib ≤ Avail Limit RDN pada pagi hari.",
        transactions: sortNewest(t2PenaltyTxs)
      };
    })(),
    {
      id: "winning_discipline",
      title: "Winning Discipline: Scaling Out Profit (≥ +20%)",
      subtitle: "Pola positif yang terbukti paling menghasilkan: mengunci profit bertahap saat saham reli.",
      severity: "PROFIT",
      badge: "PERTAHANKAN",
      impactLabel: "Est. Profit",
      impactRp: winningScaleOutTxs.reduce((a, b) => a + b.amount, 0),
      ruleHint: "Aturan: Pertahankan scaling out 20–25% lot setiap kali posisi naik +25% dan +50%.",
      transactions: sortNewest(winningScaleOutTxs)
    }
  ];

  const negativeBehaviorCount = behaviorGroups
    .filter((g) => g.severity === "DANGER" || g.severity === "WARN")
    .reduce((acc, g) => acc + (g.transactions.length > 0 ? 1 : 0), 0);

  const attributionRows = Object.values(attrMap)
    .map((a) => ({
      ...a,
      totalReturnRp: a.realizedRp + a.unrealizedRp + a.dividendsRp
    }))
    .sort((a, b) => b.totalReturnRp - a.totalReturnRp);

  const winRatePct =
    totalWins + totalLosses > 0 ? (totalWins / (totalWins + totalLosses)) * 100 : 0;

  const result = {
    totalTrades: trades.length,
    buyCount: buys.length,
    sellCount: sells.length,
    avgBuyTicket: buys.length > 0 ? totalBuyVal / buys.length : 0,
    avgSellTicket: sells.length > 0 ? totalSellVal / sells.length : 0,
    totalFees,
    totalPenalties,
    penaltyCount: penalties.length,
    totalDividends: totalDiv,
    dividendsByYear,
    totalCoupons,
    totalPassiveIncome: totalDiv + totalCoupons,
    totalWins,
    totalLosses,
    winRatePct,
    totalRealizedRp,
    realizedByPeriod,
    sourceBreakdown,
    behaviorGroups,
    negativeBehaviorCount,
    attributionRows
  };
  setNestedWeakCache(BEHAVIOR_AUDIT_CACHE, behCacheKeys, result);
  return result;
}


// ==================== NET WEALTH HISTORICAL TRACKER & TARGET SIMULATOR (v2.18) ====================
function getTxMonthKeyWib(epochMs) {
  const ms = Number(epochMs);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms + 7 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function addMonthsToYm(ym, delta) {
  const [y, m] = String(ym || "").split("-").map((n) => parseInt(n, 10));
  if (!y || !m) return "";
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatShortYmId(ym) {
  const [y, m] = String(ym || "").split("-").map((n) => parseInt(n, 10));
  const M = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  if (!y || !m) return ym;
  return `${M[m - 1] || m} ${y}`;
}

function formatShortYmCompactId(ym) {
  const [y, m] = String(ym || "").split("-").map((n) => parseInt(n, 10));
  const M = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  if (!y || !m) return ym || "-";
  return `${M[m - 1] || m} ${String(y).slice(-2)}`;
}

function buildMonthlyDriverSummary(investDelta, cashDelta, rdnNet) {
  const fmt = (lbl, val) => {
    const r = Math.round(Number(val) || 0);
    if (Math.abs(r) < 1000) return "";
    const sign = r > 0 ? "+" : "−";
    return `${lbl} ${sign}${formatCompactRp(Math.abs(r)).replace(/^Rp\s*/i, "")}`;
  };
  const parts = [];
  if (Math.abs(investDelta) >= 1000) parts.push(fmt("Investasi", investDelta));
  if (Math.abs(rdnNet) >= 1000) parts.push(fmt("Realized/Div", rdnNet));
  if (Math.abs(cashDelta) >= 1000 && parts.length < 2) parts.push(fmt("Kas", cashDelta));
  return parts.filter(Boolean).slice(0, 2).join(" · ");
}

export function computeNetWealthHistorySeries({
  periods: rawPeriods = null,
  stockPortfolio = [],
  mutualFunds = [],
  transactions = [],
  cashPosition = {},
  stockTransactions = [],
  behaviorAudit = null,
  accountSettings = null
}) {
  const periods =
    Array.isArray(rawPeriods) && rawPeriods.length > 0
      ? rawPeriods
      : getUniqueStockPeriods(stockPortfolio, mutualFunds);

  if (!periods.length) {
    return {
      labels: [],
      keys: [],
      netWealthSeries: [],
      investSeries: [],
      cashSeries: [],
      monthlyRows: [],
      monthlyChrono: [],
      firstYear: "",
      latestMonth: { label: "Bulan Ini", deltaRp: 0, deltaPct: 0 },
      midWindow: { label: "12 Bulan", deltaRp: 0, deltaPct: 0 },
      sinceStart: { label: "Sejak Awal", deltaRp: 0, deltaPct: 0 },
      currentNetWealth: 0,
      currentCashBersih: 0,
      currentInvest: 0
    };
  }

  const saldoBca = Number(cashPosition?.saldo_bca) || 0;
  const cashRdn = Number(cashPosition?.cash_rdn) || 0;
  const tagihanCc = Number(cashPosition?.tagihan_cc) || 0;
  const liveCashBersih = Math.round(saldoBca + cashRdn - tagihanCc);

  const flowByYm = {};
  (transactions || []).forEach((tx) => {
    const ym = getTxMonthKeyWib(tx.date);
    if (!ym) return;
    if (isRdnOnlyTx(tx)) return;
    const amt = Number(tx.amount) || 0;
    const cid = Number(tx.id_category);
    if (Number(tx.type) === 1 && cid === 1) return;
    if (!flowByYm[ym]) {
      flowByYm[ym] = { income: 0, expense: 0, investOut: 0, investIn: 0 };
    }
    if (Number(tx.type) === 1) {
      flowByYm[ym].income += amt;
      if (cid === 6 || isInternalRdnWithdrawTx(tx, accountSettings)) {
        flowByYm[ym].investIn += amt;
      }
    } else {
      if (cid === 46) return;
      flowByYm[ym].expense += amt;
      if (cid === 42 || isDepositRdnTx(tx, accountSettings)) {
        flowByYm[ym].investOut += amt;
      }
    }
  });

  // Include RDN-internal flows (realized P&L, dividends/coupons, T+2 penalties) not mirrored in TRANSACT
  const rdnInternalByYm = {};
  const realizedMap = behaviorAudit?.realizedByPeriod || {};
  Object.entries(realizedMap).forEach(([ym, val]) => {
    rdnInternalByYm[ym] = (rdnInternalByYm[ym] || 0) + (Number(val) || 0);
  });
  if (Array.isArray(stockTransactions) && stockTransactions.length > 0) {
    const normSt = normalizeStockTransactions(stockTransactions);
    normSt.dividends.forEach((d) => {
      if (d.periodKey) rdnInternalByYm[d.periodKey] = (rdnInternalByYm[d.periodKey] || 0) + d.amount;
    });
    normSt.coupons.forEach((c) => {
      if (c.periodKey) rdnInternalByYm[c.periodKey] = (rdnInternalByYm[c.periodKey] || 0) + c.amount;
    });
    normSt.penalties.forEach((p) => {
      if (p.periodKey) rdnInternalByYm[p.periodKey] = (rdnInternalByYm[p.periodKey] || 0) - p.amount;
    });
  }

  const periodSnapshots = periods.map((p) => {
    const sum = computePeriodPortfolioSummary(stockPortfolio, p.key, mutualFunds);
    return {
      key: p.key,
      label: p.label,
      invest: Math.round(sum.totalAset),
      stockAset: Math.round(sum.stockAset || 0),
      mfAset: Math.round(sum.mfAset || 0),
      bondAset: Math.round(sum.bondAset || 0),
      modal: Math.round(sum.totalModal),
      isLivePeriod: Boolean(sum.isLivePeriod)
    };
  });

  const n = periodSnapshots.length;
  const cashSeries = new Array(n).fill(0);
  cashSeries[n - 1] = liveCashBersih;

  for (let i = n - 1; i >= 1; i--) {
    const cur = periodSnapshots[i];
    const prev = periodSnapshots[i - 1];
    const f = flowByYm[cur.key] || { income: 0, expense: 0, investOut: 0, investIn: 0 };
    const rdnNet = rdnInternalByYm[cur.key] || 0;
    const deltaModal = cur.modal - prev.modal;
    const deltaCash = Math.round(f.income - f.expense + (f.investOut - f.investIn) + rdnNet - deltaModal);
    cashSeries[i - 1] = Math.round(cashSeries[i] - deltaCash);
  }

  const labels = periodSnapshots.map((s) => s.label);
  const keys = periodSnapshots.map((s) => s.key);
  const investSeries = periodSnapshots.map((s) => s.invest);
  const netWealthSeries = periodSnapshots.map((s, i) => Math.round(s.invest + cashSeries[i]));

  const monthlyChrono = periodSnapshots.map((s, i) => {
    const total = netWealthSeries[i];
    const prevTotal = i > 0 ? netWealthSeries[i - 1] : total;
    const pnlRp = i > 0 ? Math.round(total - prevTotal) : 0;
    const prevAbs = Math.abs(prevTotal);
    const pnlPct = i > 0 && prevAbs > 0 ? Number(((pnlRp / prevAbs) * 100).toFixed(2)) : 0;
    const investDeltaRp = i > 0 ? Math.round(s.invest - periodSnapshots[i - 1].invest) : 0;
    const cashDeltaRp = i > 0 ? Math.round(cashSeries[i] - cashSeries[i - 1]) : 0;
    const rdnNet = Math.round(rdnInternalByYm[s.key] || 0);
    return {
      periodKey: s.key,
      dateLabel: formatShortYmCompactId(s.key),
      label: s.label,
      totalAsetBersih: total,
      cashBersih: cashSeries[i],
      investAset: s.invest,
      stockAset: s.stockAset,
      mfAset: s.mfAset,
      bondAset: s.bondAset,
      totalModal: s.modal,
      pnlRp,
      pnlPct,
      investDeltaRp,
      cashDeltaRp,
      rdnPassiveRp: rdnNet,
      driverText: i > 0 ? buildMonthlyDriverSummary(investDeltaRp, cashDeltaRp, rdnNet) : "Periode awal data",
      source: s.isLivePeriod || i === n - 1 ? "LIVE" : "SOA"
    };
  });

  const calcDeltaRange = (fromIdx, toIdx) => {
    if (toIdx <= fromIdx || !monthlyChrono[toIdx] || !monthlyChrono[fromIdx]) {
      return { deltaRp: 0, deltaPct: 0 };
    }
    const deltaRp = Math.round(monthlyChrono[toIdx].totalAsetBersih - monthlyChrono[fromIdx].totalAsetBersih);
    const base = Math.abs(monthlyChrono[fromIdx].totalAsetBersih);
    const deltaPct = base > 0 ? Number(((deltaRp / base) * 100).toFixed(2)) : 0;
    return { deltaRp, deltaPct };
  };

  const firstYear = keys[0] ? String(keys[0]).slice(0, 4) : "";
  const lastIdx = n - 1;
  const midSpan = Math.min(12, Math.max(1, lastIdx));
  const midStartIdx = Math.max(0, lastIdx - midSpan);

  return {
    labels,
    keys,
    netWealthSeries,
    investSeries,
    cashSeries,
    monthlyChrono,
    monthlyRows: [...monthlyChrono].reverse(),
    firstYear,
    latestMonth: {
      label: monthlyChrono[lastIdx]?.dateLabel ? `Bulan Ini (${monthlyChrono[lastIdx].dateLabel})` : "Bulan Ini",
      ...calcDeltaRange(Math.max(0, lastIdx - 1), lastIdx)
    },
    midWindow: {
      label: `${midSpan} Bulan`,
      ...calcDeltaRange(midStartIdx, lastIdx)
    },
    sinceStart: {
      label: firstYear ? `Sejak ${firstYear}` : "Sejak Awal",
      ...calcDeltaRange(0, lastIdx)
    },
    currentNetWealth: netWealthSeries[n - 1] || 0,
    currentCashBersih: liveCashBersih,
    currentInvest: investSeries[n - 1] || 0
  };
}

export function computeNetWealthProjection({
  currentNetWealth = 0,
  targetNetWealth = 100000000,
  monthlyContribution = 0,
  annualReturnPct = 10,
  latestPeriodKey = ""
}) {
  const startVal = Math.max(0, Number(currentNetWealth) || 0);
  const target = Math.max(0, Number(targetNetWealth) || 0);
  const contrib = Math.max(0, Number(monthlyContribution) || 0);
  const annualRate = Math.max(-50, Math.min(60, Number(annualReturnPct) || 0)) / 100;
  const monthlyRate = Math.pow(1 + annualRate, 1 / 12) - 1;

  const wibNow = new Date(Date.now() + 7 * 3600 * 1000);
  const baseYm =
    /^20\d{2}-\d{2}$/.test(latestPeriodKey)
      ? latestPeriodKey
      : `${wibNow.getUTCFullYear()}-${String(wibNow.getUTCMonth() + 1).padStart(2, "0")}`;

  if (target <= startVal && target > 0) {
    return {
      reached: true,
      alreadyReached: true,
      monthsToTarget: 0,
      targetLabel: formatShortYmId(baseYm),
      points: []
    };
  }

  const MAX_MONTHS = 240;
  let cur = startVal;
  let monthsToTarget = null;
  const allPoints = [];

  for (let m = 1; m <= MAX_MONTHS; m++) {
    cur = Math.round(cur * (1 + monthlyRate) + contrib);
    const ym = addMonthsToYm(baseYm, m);
    allPoints.push({ monthOffset: m, ym, label: formatShortYmId(ym), value: cur });
    if (monthsToTarget === null && target > 0 && cur >= target) {
      monthsToTarget = m;
      break;
    }
    if (contrib === 0 && monthlyRate <= 0) break;
  }

  const chartHorizon = monthsToTarget !== null ? monthsToTarget : Math.min(24, allPoints.length);
  const sliced = allPoints.slice(0, chartHorizon);
  let chartPoints = sliced;
  if (sliced.length > 10) {
    const step = Math.ceil(sliced.length / 8);
    chartPoints = sliced.filter((_, idx) => (idx + 1) % step === 0 || idx === sliced.length - 1);
  }

  return {
    reached: monthsToTarget !== null,
    alreadyReached: false,
    monthsToTarget,
    targetLabel:
      monthsToTarget !== null ? formatShortYmId(addMonthsToYm(baseYm, monthsToTarget)) : "> 20 tahun",
    totalAddedPrincipal: monthsToTarget !== null ? Math.round(contrib * monthsToTarget) : 0,
    points: chartPoints
  };
}

export function computeDividendCalendarSummary({ normalizedEvents = null, latestHoldings = [] }) {
  const divs = normalizedEvents?.dividends || [];
  const cpns = normalizedEvents?.coupons || [];
  const allPassive = [...divs, ...cpns];

  const wibNow = new Date(Date.now() + 7 * 3600 * 1000);
  const curYm = `${wibNow.getUTCFullYear()}-${String(wibNow.getUTCMonth() + 1).padStart(2, "0")}`;
  const months12 = [];
  for (let offset = -11; offset <= 0; offset++) {
    const ym = addMonthsToYm(curYm, offset);
    months12.push({
      ym,
      shortLabel: formatShortYmId(ym).split(" ")[0],
      fullLabel: formatShortYmId(ym),
      total: 0,
      count: 0,
      symbols: []
    });
  }
  const monthMap = {};
  months12.forEach((m) => {
    monthMap[m.ym] = m;
  });

  const ttmCutoffMs = Date.now() - 366 * 86400000;
  let totalAllTime = 0;
  let totalTtm = 0;
  const receivedBySymbolTtm = {};

  allPassive.forEach((ev) => {
    const amt = Number(ev.amount) || 0;
    if (amt <= 0) return;
    totalAllTime += amt;
    if (ev.ts >= ttmCutoffMs) {
      totalTtm += amt;
      if (ev.symbol) {
        receivedBySymbolTtm[ev.symbol] = (receivedBySymbolTtm[ev.symbol] || 0) + amt;
      }
    }
    const ym = ev.ts > 0 ? getTxMonthKeyWib(ev.ts) : ev.periodKey;
    if (ym && monthMap[ym]) {
      monthMap[ym].total += amt;
      monthMap[ym].count += 1;
      if (ev.symbol && !monthMap[ym].symbols.includes(ev.symbol)) {
        monthMap[ym].symbols.push(ev.symbol);
      }
    }
  });

  const maxMonthVal = Math.max(...months12.map((m) => m.total), 1);

  const stockHoldingsMap = {};
  (latestHoldings || []).forEach((h) => {
    if (h.assetClass === "STOCK" && h.qty > 0) {
      stockHoldingsMap[h.symbol] = h;
    }
  });

  return {
    months12,
    maxMonthVal,
    totalAllTime: Math.round(totalAllTime),
    totalTtm: Math.round(totalTtm),
    receivedBySymbolTtm,
    stockHoldingsMap
  };
}
