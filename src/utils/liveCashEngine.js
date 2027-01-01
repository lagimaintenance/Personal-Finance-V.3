import { parseNumberLoose } from "./formatters.js";
import { normalizeStockTransactions } from "./portfolioAnalytics.js";

/**
 * Anchor-Based Dynamic Live Cash & RDN Engine + Source Classifier (v2.16)
 *
 * Menghitung Saldo BCA, Cash RDN Stockbit, dan Tagihan Kartu Kredit BCA secara real-time
 * dari titik Anchor per rekening + seluruh transaksi & mutasi setelah waktu Anchor.
 */

export function getMonthEndMsFromYm(ym) {
  const m = String(ym || "").match(/^(20\d{2})-(\d{2})$/);
  if (!m) return 0;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return new Date(
    `${y}-${String(mo).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}T23:59:59+07:00`
  ).getTime();
}

export function getEndOfPreviousMonthMs(refDate = new Date()) {
  const ms = refDate instanceof Date ? refDate.getTime() : Number(refDate) || Date.now();
  const wibNow = new Date(ms + 7 * 3600 * 1000);
  const prev = new Date(Date.UTC(wibNow.getUTCFullYear(), wibNow.getUTCMonth(), 0));
  const y = prev.getUTCFullYear();
  const mo = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(prev.getUTCDate()).padStart(2, "0");
  return new Date(`${y}-${mo}-${dd}T23:59:59+07:00`).getTime();
}

export function formatAnchorShortLabel(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "-";
  return new Date(n).toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

export function toLocalDateTimeValueFromMs(ms) {
  const n = ms ? Number(ms) : Date.now();
  if (!Number.isFinite(n)) return "";
  const d = new Date(n + 7 * 3600 * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (v) => String(v).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}`;
}

export function isCreditCardTx(tx) {
  if (!tx) return false;
  const src = String(tx.source || "").toLowerCase().trim();
  const ref = String(tx.ref_no || "").toUpperCase().trim();
  if (/\b(?:kartu\s*kredit\s*lain|cc\s*lain|other\s*cc)\b/i.test(src)) return false;
  if (src === "cc" || /credit_card|bca\s*cc|kartu\s*kredit|\(cc\)/i.test(src)) return true;
  if (/^CC[_-]/.test(ref)) return true;
  return false;
}

const EXTERNAL_WALLET_RE =
  /\b(?:seabank|gopay|ovo|dana|shopeepay|linkaja|jago|blu|mandiri|bni|bri|cimb|permata|maybank|jenius|superbank|bank\s*neo|neo\s*commerce|krom|allo\s*bank|dbs|ocbc|hsbc|danamon|btn|bsi|panin|mega|tunai|cash\s*only|dompet|e-?money|kartu\s*kredit\s*lain|cc\s*lain|other\s*cc)\b|^cash$/i;

export function isCashOnlyTx(tx) {
  if (!tx) return false;
  const src = String(tx.source || "").toLowerCase().trim();
  return EXTERNAL_WALLET_RE.test(src);
}

export function isRdnOnlyTx(tx) {
  if (!tx) return false;
  const srcLower = String(tx.source || "").toLowerCase().trim();
  const refUpper = String(tx.ref_no || "").toUpperCase().trim();
  if (/stockbit\s*withdrawal/i.test(srcLower) || /^SB_WD_/.test(refUpper)) return false;
  return (
    /\bstockbit\s*rdn\b|\brdn\s*stockbit\b|\bstockbit\s*dividend\b|^rdn$/i.test(srcLower) ||
    /^DIV_/.test(refUpper)
  );
}

/**
 * Klasifikasi ringkas sumber transaksi untuk badge di daftar transaksi (desktop & mobile)
 * sekaligus filter & edit sumber inline.
 * Returns { code: "CC"|"RK"|"RDN"|"TUNAI"|"WALLET"|"OTHER", label: string, title: string, variant: string }
 */
export function getTxSourceBadge(tx) {
  const rawSrc = String(tx?.source || "").trim();
  const srcLower = rawSrc.toLowerCase();
  const refUpper = String(tx?.ref_no || "").toUpperCase().trim();

  if (isCreditCardTx(tx)) {
    let detail = rawSrc || "Kartu Kredit BCA";
    if (srcLower === "credit_card") detail = "Kartu Kredit BCA (Auto-sync Email)";
    else if (srcLower === "bca cc import") detail = "Kartu Kredit BCA (Import PDF)";
    return { code: "CC", label: "CC", title: detail, variant: "cc" };
  }

  // Pencairan RDN -> Rekening BCA masuk sebagai mutasi RK BCA
  if (/stockbit\s*withdrawal/i.test(srcLower) || /^SB_WD_/.test(refUpper)) {
    return {
      code: "RK",
      label: "RK",
      title: rawSrc || "Rekening BCA (Withdraw RDN)",
      variant: "rk"
    };
  }

  if (/stockbit|\brdn\b/i.test(srcLower) || /^DIV_/.test(refUpper)) {
    return { code: "RDN", label: "RDN", title: rawSrc || "RDN Stockbit", variant: "rdn" };
  }

  if (/\bseabank\b/i.test(srcLower)) {
    return { code: "WALLET", label: "SeaBank", title: rawSrc, variant: "cash" };
  }
  if (/\bgopay\b/i.test(srcLower)) {
    return { code: "WALLET", label: "GoPay", title: rawSrc, variant: "cash" };
  }
  if (/\bovo\b/i.test(srcLower)) {
    return { code: "WALLET", label: "OVO", title: rawSrc, variant: "cash" };
  }
  if (/\bdana\b/i.test(srcLower)) {
    return { code: "WALLET", label: "DANA", title: rawSrc, variant: "cash" };
  }
  if (/\bshopeepay\b/i.test(srcLower)) {
    return { code: "WALLET", label: "SPay", title: rawSrc, variant: "cash" };
  }
  if (/\bjago\b/i.test(srcLower)) {
    return { code: "WALLET", label: "Jago", title: rawSrc, variant: "cash" };
  }
  if (/\bblu\b/i.test(srcLower)) {
    return { code: "WALLET", label: "blu", title: rawSrc, variant: "cash" };
  }

  if (isCashOnlyTx(tx)) {
    return { code: "TUNAI", label: rawSrc || "Tunai", title: rawSrc || "Tunai / Dompet", variant: "cash" };
  }

  if (
    srcLower === "rk" ||
    srcLower === "normal" ||
    /bca|mybca|rekening|manual|ai\s*chat|bibit\s*redemption/i.test(srcLower) ||
    /^(BCA-|MYBCA_|BIBIT_SELL_)/.test(refUpper) ||
    /^\d{6,}/.test(refUpper)
  ) {
    let detail = rawSrc || "Rekening BCA";
    if (srcLower === "normal") detail = "Rekening BCA (Auto-sync myBCA)";
    else if (srcLower === "bca import") detail = "Rekening Koran BCA (Import PDF)";
    else if (srcLower === "bca / manual" || srcLower === "manual web") detail = "Rekening BCA (Manual Web)";
    else if (srcLower === "ai chat") detail = "Rekening BCA (AI Assistant)";
    else if (srcLower === "bibit redemption") detail = "Rekening BCA (Pencairan Bibit)";
    return { code: "RK", label: "RK", title: detail, variant: "rk" };
  }

  if (rawSrc) {
    return { code: "OTHER", label: rawSrc.slice(0, 6), title: rawSrc, variant: "other" };
  }

  return { code: "OTHER", label: "—", title: "Data lama / tanpa tag sumber", variant: "other" };
}

export function sourceCodeToCanonicalValue(code) {
  const c = String(code || "").toUpperCase();
  if (c === "CC") return "Kartu Kredit (CC)";
  if (c === "TUNAI") return "Tunai / Cash";
  if (c === "RDN") return "Stockbit RDN";
  return "BCA / Manual";
}

export function isDepositRdnTx(tx, accountSettings = null) {
  if (!tx) return false;
  if (Number(tx.type) !== 0) return false;
  if (isCreditCardTx(tx) || isCashOnlyTx(tx) || isRdnOnlyTx(tx)) return false;
  const d = String(tx.desc || "").toLowerCase();
  if (!d) return false;
  if (/^biaya\s+transfer|^biaya\s+bi-fast|^biaya\s+adm/i.test(d)) return false;
  if (/\bbibit\b|\bbareksa\b|\breksa\s*dana\b/i.test(d)) return false;
  const rdnAcc = String(accountSettings?.rdn_account_no || "").replace(/\D/g, "");
  if (rdnAcc && d.replace(/[\s-]/g, "").includes(rdnAcc)) return true;
  if (/deposit\s+rdn|top\s*up\s+rdn|setor\s+rdn|rekening\s+dana\s+nasabah/i.test(d)) return true;
  return Number(tx.id_category) === 42 && /\brdn\b|\bstockbit\b/i.test(d);
}

export function isWithdrawRdnTx(tx, accountSettings = null) {
  if (!tx) return false;
  if (Number(tx.type) !== 1) return false;
  const d = String(tx.desc || "").toLowerCase();
  const rdnAcc = String(accountSettings?.rdn_account_no || "").replace(/\D/g, "");
  if (rdnAcc && d.replace(/[\s-]/g, "").includes(rdnAcc)) return true;
  return /withdraw\s+rdn|tarik\s+dana\s+rdn|pencairan\s+rdn/i.test(d);
}

/**
 * Identifies internal RDN Stockbit -> Rekening BCA withdrawal rows that may still sit in TRANSACT.
 * Like CC_PAYMENT, pulling own cash from RDN to BCA is an internal pocket transfer (not real income).
 */
export function isInternalRdnWithdrawTx(tx, accountSettings = null) {
  if (!tx || Number(tx.type) !== 1) return false;
  if (isWithdrawRdnTx(tx, accountSettings)) return true;
  const srcLower = String(tx.source || "").toLowerCase().trim();
  const refUpper = String(tx.ref_no || "").toUpperCase().trim();
  if (/stockbit\s*withdrawal/i.test(srcLower) || /^SB_WD_/.test(refUpper)) return true;
  const descLower = String(tx.desc || "").toLowerCase();
  if (
    !/\bbibit\b|\bbareksa\b|\breksa\s*dana\b|\brdpu\b|\brdpt\b|\bobligasi\b|\bsbn\b|\bdividen\b|\bdividend\b|\bkupon\b|\bbunga\b|\binterest\b/.test(descLower) &&
    (/\bstockbit\b/.test(descLower) ||
      /\bwd\s*(?:bca|rdn)\b/.test(descLower) ||
      (Number(tx.id_category) === 6 &&
        (/\bwithdraw\b|\btarik\s*dana\b|\bpencairan\b/.test(descLower) || /\brdn\b/.test(descLower))))
  ) {
    return true;
  }
  return false;
}

export function parseStockTxDateInfo(rawDateStr) {
  if (typeof rawDateStr === "number" && Number.isFinite(rawDateStr) && rawDateStr > 100000000000) {
    return { ms: rawDateStr, hasTime: true };
  }
  const s = String(rawDateStr || "").trim();
  if (!s) return { ms: 0, hasTime: false };
  if (/^\d{12,14}$/.test(s)) {
    return { ms: Number(s), hasTime: true };
  }
  const dmyTime = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})\s+(\d{1,2}):(\d{2})/);
  if (dmyTime) {
    const ms = new Date(
      `${dmyTime[3]}-${String(dmyTime[2]).padStart(2, "0")}-${String(dmyTime[1]).padStart(2, "0")}T${String(dmyTime[4]).padStart(2, "0")}:${String(dmyTime[5]).padStart(2, "0")}:00+07:00`
    ).getTime();
    return { ms: Number.isFinite(ms) ? ms : 0, hasTime: true };
  }
  const dmy = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmy) {
    const ms = new Date(
      `${dmy[3]}-${String(dmy[2]).padStart(2, "0")}-${String(dmy[1]).padStart(2, "0")}T12:00:00+07:00`
    ).getTime();
    return { ms: Number.isFinite(ms) ? ms : 0, hasTime: false };
  }
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/);
  if (iso) {
    if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) {
      const parsedIso = Date.parse(s);
      if (Number.isFinite(parsedIso)) {
        return { ms: parsedIso, hasTime: Boolean(iso[4] && iso[5]) };
      }
    }
    const hasT = Boolean(iso[4] && iso[5]);
    const hh = hasT ? String(iso[4]).padStart(2, "0") : "12";
    const mi = hasT ? String(iso[5]).padStart(2, "0") : "00";
    const ms = new Date(
      `${iso[1]}-${String(iso[2]).padStart(2, "0")}-${String(iso[3]).padStart(2, "0")}T${hh}:${mi}:00+07:00`
    ).getTime();
    return { ms: Number.isFinite(ms) ? ms : 0, hasTime: hasT };
  }
  const parsed = Date.parse(s);
  return { ms: Number.isFinite(parsed) ? parsed : 0, hasTime: false };
}

export function parseStockTxDateMs(rawDateStr) {
  return parseStockTxDateInfo(rawDateStr).ms;
}

function toWibYmd(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n + 7 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function toWibHour(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return new Date(n + 7 * 3600 * 1000).getUTCHours();
}

export function shouldIncludeStockTxAfterAnchor(rawDateStr, anchorMs) {
  const info = parseStockTxDateInfo(rawDateStr);
  if (info.ms <= 0 || !anchorMs || anchorMs <= 0) return false;
  if (info.hasTime) return info.ms > anchorMs;
  const txDay = toWibYmd(info.ms);
  const anchorDay = toWibYmd(anchorMs);
  if (!txDay || !anchorDay) return info.ms > anchorMs;
  if (txDay > anchorDay) return true;
  if (txDay < anchorDay) return false;
  return toWibHour(anchorMs) < 12;
}

function toWibDayKey(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "";
  return String(Math.floor((n + 7 * 3600 * 1000) / 86400000));
}

/**
 * Extracts canonical Stockbit withdrawal reference token (e.g. "46495565") from ref_no or description.
 * Returns "" for synthetic/fallback refs (e.g. "SB_WD_20261217_1000000" or "CF_...").
 */
export function extractRdnWithdrawRef(rawStr) {
  const s = String(rawStr || "").trim();
  if (!s) return "";
  const mDesc = s.match(/WD\s+Ref:\s*([A-Za-z0-9_-]+)/i);
  if (mDesc && !/^\d{8}_\d+$/.test(mDesc[1])) return mDesc[1].toUpperCase();
  const mSb = s.match(/^SB_WD_([A-Za-z0-9_-]+)$/i);
  if (mSb && !/^\d{8}_\d+$/.test(mSb[1])) return mSb[1].toUpperCase();
  return "";
}

function consumeMatchingWithdrawEntry(pool, flagKey, dayNum, amt, refToken) {
  const sameAmt = (item) => Math.abs(item.amt - amt) < 5;
  const refsConflict = (item) => Boolean(refToken && item.ref && item.ref !== refToken);

  // Priority 1: Exact official ref match + same amount
  if (refToken) {
    const exactRef = pool.find((item) => !item[flagKey] && item.ref === refToken && sameAmt(item));
    if (exactRef) {
      exactRef[flagKey] = true;
      return true;
    }
  }

  // Priority 2: Exact same WIB calendar day + same amount (without conflicting official refs)
  const sameDay = pool.find(
    (item) => !item[flagKey] && !refsConflict(item) && item.dayNum === dayNum && sameAmt(item)
  );
  if (sameDay) {
    sameDay[flagKey] = true;
    return true;
  }

  // Priority 3: ±1 day settlement lag + same amount (ONLY when no conflicting official refs)
  const nearDay = pool.find(
    (item) => !item[flagKey] && !refsConflict(item) && Math.abs(item.dayNum - dayNum) === 1 && sameAmt(item)
  );
  if (nearDay) {
    nearDay[flagKey] = true;
    return true;
  }

  return false;
}

export function normalizeCashAnchors(rawAnchors) {
  const out = { BCA: null, RDN: null, CC: null };
  if (!rawAnchors) return out;
  const list = Array.isArray(rawAnchors)
    ? rawAnchors
    : Object.entries(rawAnchors).map(([acc, v]) => (v ? { account: acc, ...v } : null));

  list.forEach((item) => {
    if (!item) return;
    const acc = String(item.account || "").toUpperCase().trim();
    if (acc !== "BCA" && acc !== "RDN" && acc !== "CC") return;
    const dateMs = Number(item.anchor_date_ms) || 0;
    if (dateMs <= 0) return;
    out[acc] = {
      account: acc,
      anchor_date_ms: dateMs,
      anchor_date_str: String(item.anchor_date_str || formatAnchorShortLabel(dateMs)),
      anchor_amount: Math.round(Number(item.anchor_amount) || 0),
      note: String(item.note || ""),
      updated_at: String(item.updated_at || "")
    };
  });
  return out;
}

export function computeLiveCashState({
  cashAnchors = null,
  cashPosition = {},
  transactions = [],
  stockTransactions = [],
  cashTransfers = [],
  accountSettings = null
}) {
  const anchors = normalizeCashAnchors(cashAnchors);
  const transfers = (cashTransfers || [])
    .map((cf) => ({
      date_ms: Number(cf.date_ms) || 0,
      date_str: String(cf.date_str || ""),
      kind: String(cf.kind || "").toUpperCase().trim(),
      amount: Math.round(Number(cf.amount) || 0),
      desc: String(cf.desc || ""),
      ref_no: String(cf.ref_no || ""),
      source: String(cf.source || "")
    }))
    .filter((cf) => cf.date_ms > 0 && cf.amount > 0);

  // 1. SALDO BCA LIVE
  let saldoBca = Math.round(Number(cashPosition.saldo_bca) || 0);
  const bcaBreakdown = {
    anchored: false,
    anchorAmount: saldoBca,
    anchorDateMs: 0,
    anchorDateStr: "-",
    inflow: 0,
    outflow: 0,
    ccPaid: 0,
    delta: 0,
    txCount: 0,
    liveAmount: saldoBca
  };

  if (anchors.BCA) {
    const a = anchors.BCA;
    let inflow = 0;
    let outflow = 0;
    let ccPaid = 0;
    let txCount = 0;
    const txRdnWdPool = [];

    (transactions || []).forEach((tx) => {
      const dt = Number(tx.date) || 0;
      if (dt <= a.anchor_date_ms) return;
      if (isCreditCardTx(tx) || isCashOnlyTx(tx) || isRdnOnlyTx(tx)) return;
      const amt = Number(tx.amount) || 0;
      if (amt <= 0) return;
      if (Number(tx.type) === 1) {
        inflow += amt;
        if (isInternalRdnWithdrawTx(tx, accountSettings)) {
          txRdnWdPool.push({
            dayNum: Number(toWibDayKey(dt)),
            amt: Math.round(amt),
            ref: extractRdnWithdrawRef(tx.ref_no) || extractRdnWithdrawRef(tx.desc),
            matchedByCf: false
          });
        }
      } else {
        outflow += amt;
      }
      txCount++;
    });

    transfers.forEach((cf) => {
      if (cf.date_ms <= a.anchor_date_ms) return;
      if (cf.kind === "CC_PAYMENT") {
        ccPaid += cf.amount;
        txCount++;
      } else if (cf.kind === "RDN_WITHDRAW") {
        const dayNum = Number(toWibDayKey(cf.date_ms));
        const amt = Math.round(cf.amount);
        const cfRef = extractRdnWithdrawRef(cf.ref_no) || extractRdnWithdrawRef(cf.desc);
        // 1-to-1 match ONLY against legacy TRANSACT rows; consecutive-day / same-day CASH_TRANSFERS never block each other
        const alreadyInTx = consumeMatchingWithdrawEntry(txRdnWdPool, "matchedByCf", dayNum, amt, cfRef);
        if (!alreadyInTx) {
          inflow += cf.amount;
          txCount++;
        }
      }
    });

    const delta = Math.round(inflow - outflow - ccPaid);
    saldoBca = Math.round(a.anchor_amount + delta);

    bcaBreakdown.anchored = true;
    bcaBreakdown.anchorAmount = a.anchor_amount;
    bcaBreakdown.anchorDateMs = a.anchor_date_ms;
    bcaBreakdown.anchorDateStr = a.anchor_date_str;
    bcaBreakdown.inflow = Math.round(inflow);
    bcaBreakdown.outflow = Math.round(outflow);
    bcaBreakdown.ccPaid = Math.round(ccPaid);
    bcaBreakdown.delta = delta;
    bcaBreakdown.txCount = txCount;
    bcaBreakdown.liveAmount = saldoBca;
  }

  // 2. CASH RDN STOCKBIT LIVE
  let cashRdn = Math.round(Number(cashPosition.cash_rdn) || 0);
  const rdnBreakdown = {
    anchored: false,
    anchorAmount: cashRdn,
    anchorDateMs: 0,
    anchorDateStr: "-",
    depositTotal: 0,
    buyTotal: 0,
    sellTotal: 0,
    dividendTotal: 0,
    bibitRdnTotal: 0,
    withdrawTotal: 0,
    delta: 0,
    eventCount: 0,
    liveAmount: cashRdn
  };

  if (anchors.RDN) {
    const a = anchors.RDN;
    let depositTotal = 0;
    let buyTotal = 0;
    let sellTotal = 0;
    let dividendTotal = 0;
    let bibitRdnTotal = 0;
    let withdrawTotal = 0;
    let eventCount = 0;
    const countedWdPool = [];

    (transactions || []).forEach((tx) => {
      const dt = Number(tx.date) || 0;
      if (dt <= a.anchor_date_ms) return;
      if (isDepositRdnTx(tx, accountSettings)) {
        const amt = Number(tx.amount) || 0;
        if (amt > 0) {
          depositTotal += amt;
          eventCount++;
        }
      }
    });

    const normStock = normalizeStockTransactions(stockTransactions);

    (normStock.trades || []).forEach((tr) => {
      if (!shouldIncludeStockTxAfterAnchor(tr.rawDate || tr.dateStr, a.anchor_date_ms)) return;
      const amt = parseNumberLoose(tr.net);
      if (amt <= 0) return;
      if (tr.side === "BUY") buyTotal += amt;
      else sellTotal += amt;
      eventCount++;
    });

    (normStock.dividends || []).forEach((d) => {
      if (!shouldIncludeStockTxAfterAnchor(d.rawDate || d.dateStr, a.anchor_date_ms)) return;
      const amt = parseNumberLoose(d.amount);
      if (amt <= 0) return;
      dividendTotal += amt;
      eventCount++;
    });

    (normStock.coupons || []).forEach((c) => {
      if (!shouldIncludeStockTxAfterAnchor(c.rawDate || c.dateStr, a.anchor_date_ms)) return;
      const amt = parseNumberLoose(c.amount);
      if (amt <= 0) return;
      dividendTotal += amt;
      eventCount++;
    });

    (normStock.penalties || []).forEach((p) => {
      if (!shouldIncludeStockTxAfterAnchor(p.rawDate || p.dateStr, a.anchor_date_ms)) return;
      const amt = parseNumberLoose(p.amount);
      if (amt <= 0) return;
      buyTotal += amt;
      eventCount++;
    });

    const seenOtherRefsBySig = new Set();
    const seenOtherRefs = new Set();
    const normalizeRef = (v) => {
      const s = String(v || "").trim().toUpperCase();
      if (!s) return "";
      return s.replace(/^0+/, "") || "0";
    };
    const isSettlementMirror = (descStr, catStr) =>
      /^Inv:/i.test(descStr) ||
      /^(Receipt\s+From|Payment\s+to|PENEBUSAN)/i.test(descStr) ||
      /^(Setoran\s+Kas|Penarikan\s+Kas)$/i.test(catStr);

    (stockTransactions || []).forEach((st) => {
      if (!shouldIncludeStockTxAfterAnchor(st.date_str, a.anchor_date_ms)) return;
      const dt = parseStockTxDateMs(st.date_str);
      const cat = String(st.category || "").trim();
      const desc = String(st.description || "").trim();
      const amt = parseNumberLoose(st.amount);
      if (amt <= 0) return;

      // Preserve any legacy/manual Beli/Jual row that lacked a 4-letter ticker (skipped by normalizeStockTransactions)
      const isPlainTradeCat = /^(Beli|BUY|Jual|SELL)$/i.test(cat);
      const hasStockTicker =
        /\b[A-Z]{4}\b/.test(desc) ||
        /[BS]\s*:\s*RG\s+[A-Z]{4}\b/i.test(desc);
      const isUnparsedPlainTrade =
        isPlainTradeCat && !hasStockTicker && !isSettlementMirror(desc, cat);

      // Trades (with ticker), dividends, coupons, and T+2 penalties are handled via deduplicated normStock above
      if (isPlainTradeCat && !isUnparsedPlainTrade) return;
      if (/^(Dividen|Kupon\s+Obligasi|Denda\s+T\+2)$/i.test(cat)) return;
      if (/Dividend\s+[A-Z]{4}\b|Bond\s+Interest\s+[A-Z0-9]+/i.test(desc)) return;

      const isBondOrIpoBuy =
        /^(Beli\s+IPO|Beli\s+Obligasi)$/i.test(cat) ||
        (isUnparsedPlainTrade && /^(Beli|BUY)$/i.test(cat));
      const isBondOrIpoSell =
        /^(Jual\s+Obligasi|Refund\s+IPO|Redeem\s+Obligasi)$/i.test(cat) ||
        (isUnparsedPlainTrade && /^(Jual|SELL)$/i.test(cat));
      const isBibitRdnBuy = /^Beli\s+Reksa\s+Dana$/i.test(cat) && /\bvia\s+rdn\b/i.test(desc);
      const isBibitRdnSell = /^Jual\s+Reksa\s+Dana$/i.test(cat) && /(?:->|ke)\s*rdn\b/i.test(desc);
      const isWithdraw = /^(Tarik\s+Dana|Withdraw)$/i.test(cat) || /\bWithdraw\s+RDN\b/i.test(desc);

      if (!isBondOrIpoBuy && !isBondOrIpoSell && !isBibitRdnBuy && !isBibitRdnSell && !isWithdraw) {
        return;
      }

      const dayKey = toWibDayKey(dt);
      const refM = desc.match(/(?:TC\s+|SOA\s+|WD\s+)?Ref:\s*([A-Za-z0-9_-]+)/i);
      const normRef = normalizeRef(refM ? refM[1] : st.ref_no);
      const bucket = isWithdraw ? "WD" : isBondOrIpoBuy ? "OBUY" : isBondOrIpoSell ? "OSELL" : isBibitRdnBuy ? "MFBUY" : "MFSELL";

      if (normRef) {
        const refKey = `${bucket}|${dayKey}|${normRef}`;
        if (seenOtherRefs.has(refKey)) return;
        seenOtherRefs.add(refKey);
      } else if (!isWithdraw) {
        // Without ref, use full normalized description (avoid prefix collisions) and never collapse same-day unref'd withdrawals
        const fullNormDesc = desc.toLowerCase().replace(/\s+/g, " ").trim();
        const sig = `${bucket}|${dayKey}|${Math.round(amt)}|${fullNormDesc}`;
        if (seenOtherRefsBySig.has(sig)) return;
        seenOtherRefsBySig.add(sig);
      }

      if (isBondOrIpoBuy) {
        buyTotal += amt;
        eventCount++;
      } else if (isBondOrIpoSell || isBibitRdnSell) {
        sellTotal += amt;
        eventCount++;
      } else if (isBibitRdnBuy) {
        bibitRdnTotal += amt;
        eventCount++;
      } else if (isWithdraw) {
        withdrawTotal += amt;
        eventCount++;
        countedWdPool.push({
          dayNum: Number(dayKey),
          amt: Math.round(amt),
          ref: extractRdnWithdrawRef(desc),
          matchedByTx: false,
          matchedByCf: false
        });
      }
    });

    (transactions || []).forEach((tx) => {
      const dt = Number(tx.date) || 0;
      if (dt <= a.anchor_date_ms) return;
      if (!isInternalRdnWithdrawTx(tx, accountSettings)) return;
      const amt = Math.round(Number(tx.amount) || 0);
      if (amt <= 0) return;
      const dayNum = Number(toWibDayKey(dt));
      const txRef = extractRdnWithdrawRef(tx.ref_no) || extractRdnWithdrawRef(tx.desc);
      const alreadyCounted = consumeMatchingWithdrawEntry(countedWdPool, "matchedByTx", dayNum, amt, txRef);
      if (!alreadyCounted) {
        withdrawTotal += amt;
        countedWdPool.push({
          dayNum,
          amt,
          ref: txRef,
          matchedByTx: true,
          matchedByCf: false
        });
        eventCount++;
      }
    });

    transfers.forEach((cf) => {
      if (cf.kind !== "RDN_WITHDRAW" || cf.date_ms <= a.anchor_date_ms) return;
      const amt = Math.round(cf.amount);
      if (amt <= 0) return;
      const dayNum = Number(toWibDayKey(cf.date_ms));
      const cfRef = extractRdnWithdrawRef(cf.ref_no) || extractRdnWithdrawRef(cf.desc);
      // 1-to-1 cross-source dedup against STOCK_TRANSACTIONS & legacy TRANSACT only
      const alreadyCounted = consumeMatchingWithdrawEntry(countedWdPool, "matchedByCf", dayNum, amt, cfRef);
      if (!alreadyCounted) {
        withdrawTotal += amt;
        eventCount++;
      }
    });

    const delta = Math.round(
      depositTotal + sellTotal + dividendTotal - buyTotal - bibitRdnTotal - withdrawTotal
    );
    cashRdn = Math.max(0, Math.round(a.anchor_amount + delta));

    rdnBreakdown.anchored = true;
    rdnBreakdown.anchorAmount = a.anchor_amount;
    rdnBreakdown.anchorDateMs = a.anchor_date_ms;
    rdnBreakdown.anchorDateStr = a.anchor_date_str;
    rdnBreakdown.depositTotal = Math.round(depositTotal);
    rdnBreakdown.buyTotal = Math.round(buyTotal);
    rdnBreakdown.sellTotal = Math.round(sellTotal);
    rdnBreakdown.dividendTotal = Math.round(dividendTotal);
    rdnBreakdown.bibitRdnTotal = Math.round(bibitRdnTotal);
    rdnBreakdown.withdrawTotal = Math.round(withdrawTotal);
    rdnBreakdown.delta = delta;
    rdnBreakdown.eventCount = eventCount;
    rdnBreakdown.liveAmount = cashRdn;
  }

  // 3. TAGIHAN CC BCA LIVE
  let tagihanCc = Math.round(Number(cashPosition.tagihan_cc) || 0);
  const ccBreakdown = {
    anchored: false,
    anchorAmount: tagihanCc,
    anchorDateMs: 0,
    anchorDateStr: "-",
    spendTotal: 0,
    refundTotal: 0,
    paidTotal: 0,
    delta: 0,
    txCount: 0,
    liveAmount: tagihanCc
  };

  if (anchors.CC) {
    const a = anchors.CC;
    let spendTotal = 0;
    let refundTotal = 0;
    let paidTotal = 0;
    let txCount = 0;

    (transactions || []).forEach((tx) => {
      const dt = Number(tx.date) || 0;
      if (dt <= a.anchor_date_ms) return;
      if (!isCreditCardTx(tx)) return;
      const amt = Number(tx.amount) || 0;
      if (amt <= 0) return;
      if (Number(tx.type) === 0) spendTotal += amt;
      else refundTotal += amt;
      txCount++;
    });

    transfers.forEach((cf) => {
      if (cf.kind !== "CC_PAYMENT") return;
      if (cf.date_ms <= a.anchor_date_ms) return;
      paidTotal += cf.amount;
      txCount++;
    });

    const delta = Math.round(spendTotal - refundTotal - paidTotal);
    tagihanCc = Math.round(a.anchor_amount + delta);

    ccBreakdown.anchored = true;
    ccBreakdown.anchorAmount = a.anchor_amount;
    ccBreakdown.anchorDateMs = a.anchor_date_ms;
    ccBreakdown.anchorDateStr = a.anchor_date_str;
    ccBreakdown.spendTotal = Math.round(spendTotal);
    ccBreakdown.refundTotal = Math.round(refundTotal);
    ccBreakdown.paidTotal = Math.round(paidTotal);
    ccBreakdown.delta = delta;
    ccBreakdown.txCount = txCount;
    ccBreakdown.liveAmount = tagihanCc;
  }

  const anyAnchored = bcaBreakdown.anchored || rdnBreakdown.anchored || ccBreakdown.anchored;
  const aktualCash = saldoBca + cashRdn - tagihanCc;

  return {
    anyAnchored,
    anchors,
    breakdown: {
      BCA: bcaBreakdown,
      RDN: rdnBreakdown,
      CC: ccBreakdown
    },
    effectiveCashPosition: {
      ...cashPosition,
      saldo_bca: saldoBca,
      cash_rdn: cashRdn,
      tagihan_cc: tagihanCc,
      aktual_cash: aktualCash
    }
  };
}


// ==================== PERUNTUKAN / ALLOCATION ENGINE (v2.19) ====================
export const ALLOCATION_OPTIONS = [
  { code: "SELF", label: "Diri Sendiri", short: "Sendiri", variant: "self" },
  { code: "PARTNER", label: "Pacar", short: "Pacar", variant: "partner" },
  { code: "FAMILY", label: "Keluarga", short: "Keluarga", variant: "family" },
  { code: "FRIEND", label: "Teman", short: "Teman", variant: "friend" }
];

const ALLOC_BY_CODE = ALLOCATION_OPTIONS.reduce((acc, item) => {
  acc[item.code] = item;
  return acc;
}, {});

export function normalizeAllocationCode(raw) {
  const s = String(raw || "").toUpperCase().trim();
  if (!s) return "";
  if (s === "SELF" || s === "DIRI SENDIRI" || s === "SENDIRI" || s === "PRIBADI") return "SELF";
  if (s === "PARTNER" || s === "PACAR" || s === "PACARAN" || s === "GF" || s === "BF" || s === "PASANGAN") {
    return "PARTNER";
  }
  if (s === "FAMILY" || s === "KELUARGA" || s === "ORTU" || s === "ORANG TUA") return "FAMILY";
  if (s === "FRIEND" || s === "TEMAN" || s === "TEMEN" || s === "SAHABAT" || s === "NONGKRONG") {
    return "FRIEND";
  }
  return "";
}

export function getAllocationMeta(code) {
  const norm = normalizeAllocationCode(code) || "SELF";
  return ALLOC_BY_CODE[norm] || ALLOC_BY_CODE.SELF;
}

/**
 * Resolves the canonical allocation (Diri Sendiri / Pacar / Keluarga / Teman) for any transaction.
 * - Priority 1: Explicit `tx.allocation` stored in sheet column 11.
 * - Priority 2: Legacy description cues (e.g. "berrybenka gf", "nonton pacar") -> PARTNER.
 * - Priority 3: Category #14 ("Keluarga") -> FAMILY.
 * - Default: SELF (zero migration needed for historical rows).
 */
export function resolveTxAllocation(tx) {
  if (!tx) return { ...ALLOC_BY_CODE.SELF, inferred: true };
  const explicit = normalizeAllocationCode(tx.allocation);
  if (explicit) {
    return { ...ALLOC_BY_CODE[explicit], inferred: false };
  }
  const desc = String(tx.desc || "");
  if (/\bgf\b|\bpacar\b|\bpacaran\b/i.test(desc)) {
    return { ...ALLOC_BY_CODE.PARTNER, inferred: true };
  }
  if (Number(tx.id_category) === 14) {
    return { ...ALLOC_BY_CODE.FAMILY, inferred: true };
  }
  return { ...ALLOC_BY_CODE.SELF, inferred: true };
}
