import { getCategoryName } from "./formatters.js";
const NON_CONSUMPTION_CAT_IDS = new Set([42, 46]); // Exclude Investasi (#42) & Pelunasan Utang/CC (#46)
import { getTxSourceBadge, resolveTxAllocation, getAllocationMeta } from "./liveCashEngine.js";
import {
  classifyStockTier,
  normalizeStockTransactions,
  buildBehavioralAndAttributionAudit
} from "./portfolioAnalytics.js";

export const DEFAULT_ANALYTICS_VALID_FROM = "2026-12-01";
const DAY_MS = 86400000;
const WIB_OFFSET_MS = 7 * 3600 * 1000;

export function parseValidFromMs(validFromStr = DEFAULT_ANALYTICS_VALID_FROM) {
  const clean = String(validFromStr || "").trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    return Date.parse(`${DEFAULT_ANALYTICS_VALID_FROM}T00:00:00+07:00`);
  }
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00+07:00`);
  return Number.isFinite(ms) ? ms : Date.parse(`${DEFAULT_ANALYTICS_VALID_FROM}T00:00:00+07:00`);
}

function toWibParts(epochMs) {
  const d = new Date(Number(epochMs) + WIB_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    dow: d.getUTCDay(), // 0 = Sun, 6 = Sat
    hour: d.getUTCHours(),
    ymd: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
      d.getUTCDate()
    ).padStart(2, "0")}`,
    ym: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
  };
}

function normalizeMerchantLabel(desc) {
  const raw = String(desc || "")
    .replace(/^(?:qris|trf|transfer|pembayaran|bayar|topup|top up|beli)\s+/i, "")
    .replace(/\bnon3\*ap\d+\b/gi, " ")
    .replace(/\*ap\d+\b/gi, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/[^a-zA-Z0-9\s&'.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "";
  return raw.split(" ").slice(0, 3).join(" ").slice(0, 32).trim();
}

function computeTradingDna({
  stockPortfolio = [],
  mutualFunds = [],
  stockTransactions = [],
  cashPosition = {}
}) {
  const normalizedEvents = normalizeStockTransactions(stockTransactions);
  const audit = buildBehavioralAndAttributionAudit({
    stockPortfolio,
    mutualFunds,
    normalizedEvents
  });

  const trades = normalizedEvents.trades || [];
  const divBySym = {};
  (normalizedEvents.dividends || []).forEach((d) => {
    divBySym[d.symbol] = (divBySym[d.symbol] || 0) + (Number(d.amount) || 0);
  });

  // FIFO lot queue per symbol to measure exact hold duration (Win vs Loss), expectancy, & loss streak
  const queuesBySym = {};
  const closedTrades = [];

  for (let i = 0; i < trades.length; i++) {
    const tr = trades[i];
    const sym = tr.symbol;
    if (!sym) continue;
    if (!queuesBySym[sym]) queuesBySym[sym] = [];

    if (tr.side === "BUY" && tr.qty > 0) {
      const unitCost = tr.net > 0 ? tr.net / tr.qty : tr.price;
      queuesBySym[sym].push({
        qty: tr.qty,
        unitCost,
        ts: tr.ts || 0
      });
    } else if (tr.side === "SELL" && tr.qty > 0) {
      let rem = tr.qty;
      let matchedQty = 0;
      let matchedCost = 0;
      let weightedHoldDays = 0;
      const q = queuesBySym[sym];

      while (rem > 0 && q.length > 0) {
        const lot = q[0];
        const take = Math.min(rem, lot.qty);
        matchedQty += take;
        matchedCost += take * lot.unitCost;
        if (lot.ts > 0 && tr.ts > 0 && tr.ts >= lot.ts) {
          weightedHoldDays += take * ((tr.ts - lot.ts) / DAY_MS);
        }
        lot.qty -= take;
        rem -= take;
        if (lot.qty <= 0.0001) q.shift();
      }

      if (matchedQty > 0 && matchedCost > 0) {
        const sellRatio = matchedQty / tr.qty;
        const netProceeds = tr.net * sellRatio;
        const pnlRp = netProceeds - matchedCost;
        const pnlPct = (pnlRp / matchedCost) * 100;
        const holdDays = weightedHoldDays / matchedQty;
        const tierInfo = classifyStockTier(sym, tr.price, (divBySym[sym] || 0) > 0);
        closedTrades.push({
          symbol: sym,
          ts: tr.ts || 0,
          dateDisplay: tr.dateDisplay || "",
          tier: tierInfo.tier,
          costRp: matchedCost,
          pnlRp,
          pnlPct,
          holdDays,
          isWin: pnlRp > 0
        });
      }
    }
  }

  const wins = closedTrades.filter((c) => c.isWin);
  const losses = closedTrades.filter((c) => !c.isWin);
  const closedCount = closedTrades.length;

  const avgWinRp = wins.length ? wins.reduce((a, b) => a + b.pnlRp, 0) / wins.length : 0;
  const avgLossRp = losses.length ? Math.abs(losses.reduce((a, b) => a + b.pnlRp, 0) / losses.length) : 0;
  const avgWinPct = wins.length ? wins.reduce((a, b) => a + b.pnlPct, 0) / wins.length : 0;
  const avgLossPct = losses.length ? Math.abs(losses.reduce((a, b) => a + b.pnlPct, 0) / losses.length) : 0;
  const winRate = closedCount > 0 ? wins.length / closedCount : (audit.winRatePct || 0) / 100;
  const expectancyRp = closedCount > 0 ? winRate * avgWinRp - (1 - winRate) * avgLossRp : 0;
  const expectancyPct = closedCount > 0 ? winRate * avgWinPct - (1 - winRate) * avgLossPct : 0;
  const payoffRatio = avgLossPct > 0 ? avgWinPct / avgLossPct : avgWinPct > 0 ? 3 : 0;

  const avgHoldDaysWin = wins.length
    ? wins.reduce((a, b) => a + b.holdDays, 0) / wins.length
    : null;
  const avgHoldDaysLoss = losses.length
    ? losses.reduce((a, b) => a + b.holdDays, 0) / losses.length
    : null;

  let dispositionFlag = "NETRAL";
  if (avgHoldDaysWin !== null && avgHoldDaysLoss !== null && closedCount >= 4) {
    if (avgHoldDaysLoss > avgHoldDaysWin * 1.5 && avgHoldDaysLoss >= 10) {
      dispositionFlag = "TAHAN_RUGI_CEPAT_JUAL_CUAN";
    } else if (avgHoldDaysWin > avgHoldDaysLoss * 1.4 && avgWinPct > avgLossPct) {
      dispositionFlag = "DISIPLIN_CUT_LOSS";
    }
  }

  // Current consecutive loss streak from chronological closed trades
  const sortedClosed = [...closedTrades].sort((a, b) => a.ts - b.ts);
  let lossStreak = 0;
  for (let i = sortedClosed.length - 1; i >= 0; i--) {
    if (sortedClosed[i].isWin) break;
    lossStreak++;
  }
  const coolOffActive = lossStreak >= 3;

  // Performance by stock tier (1=Core, 2=Siklikal, 3=Spekulatif)
  const tierStats = { 1: { wins: 0, total: 0, pnlRp: 0 }, 2: { wins: 0, total: 0, pnlRp: 0 }, 3: { wins: 0, total: 0, pnlRp: 0 } };
  closedTrades.forEach((c) => {
    const t = tierStats[c.tier] || tierStats[2];
    t.total += 1;
    if (c.isWin) t.wins += 1;
    t.pnlRp += c.pnlRp;
  });
  const tierBreakdown = [1, 2, 3].map((tier) => ({
    tier,
    label: tier === 1 ? "Tier 1 Core" : tier === 2 ? "Tier 2 Siklikal" : "Tier 3 Spekulatif",
    trades: tierStats[tier].total,
    winRatePct: tierStats[tier].total > 0 ? Number(((tierStats[tier].wins / tierStats[tier].total) * 100).toFixed(1)) : null,
    realizedPnlRp: Math.round(tierStats[tier].pnlRp)
  }));

  // Top Edge vs Anti-Edge tickers from attributionRows
  const attrRows = audit.attributionRows || [];
  const lastPriceBySym = {};
  (stockPortfolio || []).forEach((raw) => {
    const sym = String(raw?.symbol || raw?.ticker || "").toUpperCase().trim();
    const lp = Number(raw?.last_price ?? raw?.close_price ?? raw?.price ?? 0);
    if (sym && lp > 0) lastPriceBySym[sym] = lp;
  });
  const resolveTier = (a) =>
    a.tier ?? classifyStockTier(a.symbol, lastPriceBySym[a.symbol] || 0, (a.dividendsRp || 0) > 0).tier;
  const edgeTickers = attrRows
    .filter((a) => a.totalReturnRp > 0 && a.symbol && a.symbol !== "LAINNYA")
    .slice(0, 3)
    .map((a) => ({
      symbol: a.symbol,
      tier: resolveTier(a),
      totalReturnRp: Math.round(a.totalReturnRp),
      realizedRp: Math.round(a.realizedRp),
      unrealizedRp: Math.round(a.unrealizedRp),
      dividendsRp: Math.round(a.dividendsRp)
    }));

  const antiEdgeTickers = [...attrRows]
    .filter((a) => a.totalReturnRp < 0 && a.symbol && a.symbol !== "LAINNYA")
    .sort((a, b) => a.totalReturnRp - b.totalReturnRp)
    .slice(0, 3)
    .map((a) => ({
      symbol: a.symbol,
      tier: resolveTier(a),
      totalReturnRp: Math.round(a.totalReturnRp),
      realizedRp: Math.round(a.realizedRp),
      unrealizedRp: Math.round(a.unrealizedRp)
    }));

  const negativeBehaviors = (audit.behaviorGroups || [])
    .filter((g) => (g.severity === "DANGER" || g.severity === "WARN") && g.transactions.length > 0)
    .map((g) => ({
      id: g.id,
      title: g.title,
      severity: g.severity,
      count: g.transactions.length,
      impactRp: Math.round(g.impactRp),
      latestDate: g.transactions[0]?.dateDisplay || "",
      ruleHint: g.ruleHint
    }));

  const cashBersih =
    (Number(cashPosition?.saldo_bca) || 0) +
    (Number(cashPosition?.cash_rdn) || 0) -
    (Number(cashPosition?.tagihan_cc) || 0);

  return {
    hasData: trades.length > 0 || attrRows.length > 0,
    totalTrades: audit.totalTrades || trades.length,
    buyCount: audit.buyCount || 0,
    sellCount: audit.sellCount || 0,
    closedMatchedTrades: closedCount,
    winRatePct: Number((winRate * 100).toFixed(1)),
    payoffRatio: Number(payoffRatio.toFixed(2)),
    expectancyRp: Math.round(expectancyRp),
    expectancyPct: Number(expectancyPct.toFixed(2)),
    avgBuyTicketRp: Math.round(audit.avgBuyTicket || 0),
    avgHoldDaysWin: avgHoldDaysWin !== null ? Number(avgHoldDaysWin.toFixed(1)) : null,
    avgHoldDaysLoss: avgHoldDaysLoss !== null ? Number(avgHoldDaysLoss.toFixed(1)) : null,
    dispositionFlag,
    lossStreak,
    coolOffActive,
    totalRealizedRp: Math.round(audit.totalRealizedRp || 0),
    totalPassiveIncomeRp: Math.round(audit.totalPassiveIncome || 0),
    totalPenaltiesRp: Math.round(audit.totalPenalties || 0),
    cashBersihNegative: cashBersih < 0,
    tierBreakdown,
    edgeTickers,
    antiEdgeTickers,
    negativeBehaviors
  };
}

function computeSpendingDna({
  transactions = [],
  categories = [],
  validFrom = DEFAULT_ANALYTICS_VALID_FROM,
  referenceDate = new Date()
}) {
  const validFromMs = parseValidFromMs(validFrom);
  const validTxs = (transactions || []).filter((tx) => {
    const dt = Number(tx.date) || 0;
    return dt >= validFromMs && Number(tx.type) === 0 && !NON_CONSUMPTION_CAT_IDS.has(Number(tx.id_category));
  });

  const refMs = referenceDate instanceof Date ? referenceDate.getTime() : Date.now();
  const spanDays = Math.max(1, Math.floor((Math.max(refMs, validFromMs) - validFromMs) / DAY_MS) + 1);
  const monthSet = new Set();

  let totalSpend = 0;
  const weekdayDays = new Set();
  const weekendDays = new Set();
  let weekdaySpend = 0;
  let weekendSpend = 0;

  const slotTotals = {
    PAGI: { label: "Pagi (05–11)", total: 0, count: 0 },
    SIANG: { label: "Siang (11–15)", total: 0, count: 0 },
    SORE: { label: "Sore (15–18)", total: 0, count: 0 },
    MALAM: { label: "Malam (18–23)", total: 0, count: 0 },
    LARUT: { label: "Larut (23–05)", total: 0, count: 0 }
  };

  const channelMap = {
    CC: { label: "Kartu Kredit", total: 0, count: 0 },
    RK: { label: "BCA / QRIS", total: 0, count: 0 },
    TUNAI: { label: "Tunai", total: 0, count: 0 }
  };

  const allocMap = {};
  const merchantMap = {};
  const catMap = {};
  let earlyMonthSpend = 0;
  let restMonthSpend = 0;

  validTxs.forEach((tx) => {
    const amt = Math.max(0, Number(tx.amount) || 0);
    if (amt <= 0) return;
    const wp = toWibParts(tx.date);
    monthSet.add(wp.ym);
    totalSpend += amt;

    if (wp.dow === 0 || wp.dow === 6) {
      weekendSpend += amt;
      weekendDays.add(wp.ymd);
    } else {
      weekdaySpend += amt;
      weekdayDays.add(wp.ymd);
    }

    if (wp.day <= 5) earlyMonthSpend += amt;
    else restMonthSpend += amt;

    const slotKey =
      wp.hour >= 5 && wp.hour < 11
        ? "PAGI"
        : wp.hour >= 11 && wp.hour < 15
          ? "SIANG"
          : wp.hour >= 15 && wp.hour < 18
            ? "SORE"
            : wp.hour >= 18 && wp.hour < 23
              ? "MALAM"
              : "LARUT";
    slotTotals[slotKey].total += amt;
    slotTotals[slotKey].count += 1;

    const srcCode = getTxSourceBadge(tx).code;
    const chKey = srcCode === "CC" ? "CC" : srcCode === "TUNAI" ? "TUNAI" : "RK";
    channelMap[chKey].total += amt;
    channelMap[chKey].count += 1;

    const allocCode = resolveTxAllocation(tx).code;
    if (!allocMap[allocCode]) {
      allocMap[allocCode] = {
        code: allocCode,
        label: getAllocationMeta(allocCode).label,
        total: 0,
        count: 0
      };
    }
    allocMap[allocCode].total += amt;
    allocMap[allocCode].count += 1;

    const cid = Number(tx.id_category) || 39;
    if (!catMap[cid]) {
      catMap[cid] = { id: cid, name: getCategoryName(categories, cid), total: 0, count: 0 };
    }
    catMap[cid].total += amt;
    catMap[cid].count += 1;

    const mk = normalizeMerchantLabel(tx.desc);
    if (mk && mk.length >= 3) {
      const mKey = mk.toLowerCase();
      if (!merchantMap[mKey]) merchantMap[mKey] = { merchant: mk, total: 0, count: 0 };
      merchantMap[mKey].total += amt;
      merchantMap[mKey].count += 1;
    }
  });

  const avgWeekdayPerActiveDay = weekdayDays.size > 0 ? weekdaySpend / weekdayDays.size : 0;
  const avgWeekendPerActiveDay = weekendDays.size > 0 ? weekendSpend / weekendDays.size : 0;
  const weekendPremiumPct =
    avgWeekdayPerActiveDay > 0 && weekendDays.size > 0
      ? Number((((avgWeekendPerActiveDay - avgWeekdayPerActiveDay) / avgWeekdayPerActiveDay) * 100).toFixed(1))
      : 0;

  const peakSlot = Object.values(slotTotals).sort((a, b) => b.total - a.total)[0];
  const eveningSharePct =
    totalSpend > 0
      ? Number((((slotTotals.MALAM.total + slotTotals.LARUT.total) / totalSpend) * 100).toFixed(1))
      : 0;

  const ccAvgTicket = channelMap.CC.count > 0 ? Math.round(channelMap.CC.total / channelMap.CC.count) : 0;
  const rkAvgTicket = channelMap.RK.count > 0 ? Math.round(channelMap.RK.total / channelMap.RK.count) : 0;
  const ccSharePct = totalSpend > 0 ? Number(((channelMap.CC.total / totalSpend) * 100).toFixed(1)) : 0;
  const ccTicketMultiplier =
    rkAvgTicket > 0 && ccAvgTicket > 0 ? Number((ccAvgTicket / rkAvgTicket).toFixed(2)) : null;

  const allocationBreakdown = Object.values(allocMap)
    .map((a) => ({
      ...a,
      total: Math.round(a.total),
      pct: totalSpend > 0 ? Number(((a.total / totalSpend) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => b.total - a.total);

  const topRepeatMerchants = Object.values(merchantMap)
    .filter((m) => m.count >= 2)
    .sort((a, b) => b.total - a.total || b.count - a.count)
    .slice(0, 5)
    .map((m) => ({
      merchant: m.merchant,
      count: m.count,
      totalRp: Math.round(m.total),
      avgRp: Math.round(m.total / m.count)
    }));

  const topCategories = Object.values(catMap)
    .sort((a, b) => b.total - a.total)
    .slice(0, 5)
    .map((c) => ({
      name: c.name,
      count: c.count,
      totalRp: Math.round(c.total),
      pct: totalSpend > 0 ? Number(((c.total / totalSpend) * 100).toFixed(1)) : 0
    }));

  const maturity =
    spanDays >= 90 ? "MATANG" : spanDays >= 30 ? "TERBENTUK" : "KALIBRASI_AWAL";

  return {
    validFrom,
    spanDays,
    validMonthsCount: monthSet.size,
    maturity,
    txCount: validTxs.length,
    totalConsumptionRp: Math.round(totalSpend),
    avgDailyBurnRp: Math.round(totalSpend / spanDays),
    weekdaySpendRp: Math.round(weekdaySpend),
    weekendSpendRp: Math.round(weekendSpend),
    avgWeekdayActiveRp: Math.round(avgWeekdayPerActiveDay),
    avgWeekendActiveRp: Math.round(avgWeekendPerActiveDay),
    weekendPremiumPct,
    peakTimeSlot: peakSlot && peakSlot.total > 0 ? peakSlot.label : "-",
    eveningSharePct,
    ccSharePct,
    ccAvgTicketRp: ccAvgTicket,
    rkAvgTicketRp: rkAvgTicket,
    ccTicketMultiplier,
    earlyMonthSharePct: totalSpend > 0 ? Number(((earlyMonthSpend / totalSpend) * 100).toFixed(1)) : 0,
    allocationBreakdown,
    topCategories,
    topRepeatMerchants
  };
}

function buildSuggestedMemories(trading, spending, existingMemory = []) {
  const existingTexts = new Set(
    (existingMemory || []).map((m) => String(m.text || "").toLowerCase().trim())
  );
  const candidates = [];
  const pushIfNew = (item) => {
    const key = String(item.text || "").toLowerCase().trim();
    if (!key || existingTexts.has(key)) return;
    const isSimilar = Array.from(existingTexts).some(
      (ex) => ex.includes(key.slice(0, 28)) || key.includes(ex.slice(0, 28))
    );
    if (isSimilar) return;
    candidates.push(item);
  };

  if (trading.hasData) {
    if (trading.dispositionFlag === "TAHAN_RUGI_CEPAT_JUAL_CUAN") {
      pushIfNew({
        kind: "LARANGAN",
        scope: "INVESTASI",
        text: "Wajib pasang batas cut-loss jelas sejak beli; jangan tahan saham rugi lebih lama daripada saham untung.",
        evidence: `Hold rugi rata-rata ${trading.avgHoldDaysLoss} hari vs hold cuan ${trading.avgHoldDaysWin} hari`,
        confidence: "tinggi"
      });
    }
    if (trading.coolOffActive) {
      pushIfNew({
        kind: "LARANGAN",
        scope: "INVESTASI",
        text: "Aktifkan jeda Cool-Off (tahan beli saham baru & kurangi lot 50%) setelah 3 trade rugi beruntun.",
        evidence: `Saat ini sedang ${trading.lossStreak} trade rugi beruntun`,
        confidence: "tinggi"
      });
    }
    const t3 = trading.tierBreakdown.find((t) => t.tier === 3);
    if (t3 && t3.trades >= 2 && (t3.realizedPnlRp < 0 || (t3.winRatePct !== null && t3.winRatePct < 45))) {
      pushIfNew({
        kind: "LARANGAN",
        scope: "INVESTASI",
        text: "Batasi saham Tier 3 Spekulatif maksimal 5% portofolio dan dilarang average down saat minus.",
        evidence: `Tier 3: ${t3.trades} trx, win rate ${t3.winRatePct}%, realized Rp ${Math.round(t3.realizedPnlRp).toLocaleString("id-ID")}`,
        confidence: "tinggi"
      });
    }
    if (trading.cashBersihNegative) {
      pushIfNew({
        kind: "LARANGAN",
        scope: "INVESTASI",
        text: "Tahan top-up RDN baru selama Cash Bersih masih negatif; prioritaskan lunasi tagihan CC lebih dulu.",
        evidence: "Cash Bersih saat ini minus karena saldo kas < tagihan CC",
        confidence: "tinggi"
      });
    }
    const knife = trading.negativeBehaviors.find((b) => b.id === "catching_falling_knife");
    if (knife) {
      pushIfNew({
        kind: "LARANGAN",
        scope: "INVESTASI",
        text: "Dilarang average down menangkap pisau jatuh sebelum harga stabil atau tembus konfirmasi tren.",
        evidence: `Terdeteksi ${knife.count}x catching falling knife (Rp ${knife.impactRp.toLocaleString("id-ID")})`,
        confidence: "tinggi"
      });
    }
  }

  if (spending.txCount >= 5) {
    if (spending.weekendPremiumPct >= 35) {
      pushIfNew({
        kind: "POLA",
        scope: "BELANJA",
        text: "Pasang plafon khusus weekend agar belanja Sabtu-Minggu tidak menggerus jatah harian bulan berjalan.",
        evidence: `Rata-rata belanja akhir pekan +${spending.weekendPremiumPct}% lebih tinggi dari hari kerja (data sejak ${spending.validFrom})`,
        confidence: spending.maturity === "KALIBRASI_AWAL" ? "awal" : "tinggi"
      });
    }
    if (spending.ccTicketMultiplier !== null && spending.ccTicketMultiplier >= 1.5 && spending.ccSharePct >= 35) {
      pushIfNew({
        kind: "LARANGAN",
        scope: "BELANJA",
        text: "Wajib cek sisa plafon konsumsi sebelum gesek Kartu Kredit untuk transaksi konsumtif.",
        evidence: `Porsi CC ${spending.ccSharePct}% dengan rata-rata tiket ${spending.ccTicketMultiplier}x lebih besar dari BCA/QRIS`,
        confidence: spending.maturity === "KALIBRASI_AWAL" ? "awal" : "tinggi"
      });
    }
    if (spending.eveningSharePct >= 45) {
      pushIfNew({
        kind: "POLA",
        scope: "BELANJA",
        text: "Terapkan jeda 10 menit sebelum checkout/jajan di atas jam 18:00 WIB karena jam rawan impulsif.",
        evidence: `${spending.eveningSharePct}% konsumsi terjadi pada malam/larut (data sejak ${spending.validFrom})`,
        confidence: spending.maturity === "KALIBRASI_AWAL" ? "awal" : "tinggi"
      });
    }
  }

  return candidates.slice(0, 5);
}

export function computePersonalDna({
  transactions = [],
  categories = [],
  stockPortfolio = [],
  mutualFunds = [],
  stockTransactions = [],
  cashPosition = {},
  accountSettings = null,
  aiMemory = [],
  referenceDate = new Date()
} = {}) {
  const validFrom = String(
    accountSettings?.analytics_valid_from || DEFAULT_ANALYTICS_VALID_FROM
  ).trim();

  const trading = computeTradingDna({
    stockPortfolio,
    mutualFunds,
    stockTransactions,
    cashPosition
  });

  const spending = computeSpendingDna({
    transactions,
    categories,
    validFrom,
    referenceDate
  });

  const suggestedMemories = buildSuggestedMemories(trading, spending, aiMemory);

  return {
    validFrom,
    trading,
    spending,
    suggestedMemories
  };
}

export function buildCompactPersonalProfileForChat(dna, aiMemory = []) {
  const activeMem = (aiMemory || []).filter((m) => m && m.text && m.status !== "ARCHIVED");
  return {
    batas_valid_belanja: dna?.validFrom || DEFAULT_ANALYTICS_VALID_FROM,
    dna_investasi: dna?.trading
      ? {
          punya_data: dna.trading.hasData,
          total_trx_saham: dna.trading.totalTrades,
          closed_trades: dna.trading.closedMatchedTrades,
          win_rate_pct: dna.trading.winRatePct,
          payoff_ratio: dna.trading.payoffRatio,
          expectancy_rp: dna.trading.expectancyRp,
          expectancy_pct: dna.trading.expectancyPct,
          avg_hold_win_hari: dna.trading.avgHoldDaysWin,
          avg_hold_loss_hari: dna.trading.avgHoldDaysLoss,
          disposition_effect: dna.trading.dispositionFlag,
          loss_streak: dna.trading.lossStreak,
          cool_off_wajib: dna.trading.coolOffActive,
          performa_tier: dna.trading.tierBreakdown,
          emiten_edge: dna.trading.edgeTickers,
          emiten_anti_edge: dna.trading.antiEdgeTickers,
          pola_negatif: dna.trading.negativeBehaviors
        }
      : null,
    dna_belanja: dna?.spending
      ? {
          valid_sejak: dna.spending.validFrom,
          fase_sampel: dna.spending.maturity,
          rentang_hari: dna.spending.spanDays,
          jumlah_trx_valid: dna.spending.txCount,
          burn_harian_rp: dna.spending.avgDailyBurnRp,
          weekend_vs_weekday_pct: dna.spending.weekendPremiumPct,
          jam_puncak: dna.spending.peakTimeSlot,
          porsi_malam_pct: dna.spending.eveningSharePct,
          porsi_cc_pct: dna.spending.ccSharePct,
          tiket_cc_vs_rk_x: dna.spending.ccTicketMultiplier,
          peruntukan: dna.spending.allocationBreakdown,
          merchant_berulang: dna.spending.topRepeatMerchants
        }
      : null,
    memori_dan_aturan_pribadi: activeMem.map((m) => ({
      id: m.id,
      kind: m.kind,
      scope: m.scope,
      text: m.text,
      evidence: m.evidence || "",
      confidence: m.confidence || "tinggi"
    }))
  };
}

export function buildCompactPersonalProfileForDesk(dna, aiMemory = []) {
  const relevantRules = (aiMemory || [])
    .filter(
      (m) =>
        m &&
        m.text &&
        m.status !== "ARCHIVED" &&
        (m.scope === "INVESTASI" || m.scope === "UMUM")
    )
    .slice(0, 12)
    .map((m) => ({
      kind: m.kind,
      text: m.text
    }));

  const tr = dna?.trading || null;
  if (!tr && !relevantRules.length) return null;

  return {
    trading_dna: tr && tr.hasData
      ? {
          win_rate_pct: tr.winRatePct,
          payoff_ratio: tr.payoffRatio,
          expectancy_pct: tr.expectancyPct,
          avg_hold_win_hari: tr.avgHoldDaysWin,
          avg_hold_loss_hari: tr.avgHoldDaysLoss,
          disposition_effect: tr.dispositionFlag,
          loss_streak: tr.lossStreak,
          cool_off_wajib: tr.coolOffActive,
          cash_bersih_negatif: tr.cashBersihNegative,
          tier_stats: tr.tierBreakdown.filter((t) => t.trades > 0),
          emiten_edge: tr.edgeTickers.map((e) => e.symbol),
          emiten_anti_edge: tr.antiEdgeTickers.map((e) => e.symbol),
          kelemahan_historis: tr.negativeBehaviors
            .filter((b) => !(b.id === "t2_discipline" && b.count <= 1 && Math.abs(b.impactRp) < 50_000))
            .map(
              (b) =>
                `${b.title} (${b.count}x, Rp ${Math.round(b.impactRp || 0).toLocaleString("id-ID")}${
                  b.latestDate ? `, terakhir ${b.latestDate}` : ""
                })`
            )
        }
      : null,
    aturan_dan_larangan_pribadi: relevantRules
  };
}
