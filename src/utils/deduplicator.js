/**
 * Smart Anti-Duplicate Engine (2-Pass 1-to-1 Matching + BCA Credit Card Guardrails)
 * Mencegah duplikasi antara transaksi otomatis (Gmail BCA & Kartu Kredit -> Spreadsheet)
 * dan upload e-Statement Rekening BCA maupun Rekening Kartu Kredit BCA.
 */

import { isCashOnlyTx } from "./liveCashEngine.js";

const STOPWORDS = new Set([
  "trf", "transfer", "ke", "dari", "via", "bca", "mybca", "mbca", "klikbca",
  "qris", "qr", "db", "cr", "cv", "pt", "tbk", "ud", "bayar", "pembayaran",
  "topup", "top", "up", "beli", "transaksi", "debit", "kredit", "ebanking",
  "tgl", "tanggal", "dan", "di", "yg", "untuk", "poket", "setoran", "awal",
  "masuk", "keluar", "biaya", "txn", "bif", "fast", "kartu", "card", "otomatis",
  "tarikan", "payroll", "pybca", "ftscy", "ftfva", "ftmca", "ref", "no",
  "id", "sg", "se", "hk", "surabaya", "jakarta", "bandung", "kot", "kota",
  "barat", "selatan", "slt", "timur", "utara", "pusat", "ho", "non3"
]);

const TOKEN_ALIASES = {
  tsel: "telkomsel",
  "go-pay": "gopay",
  gopayid: "gopay",
  gofood: "gopay",
  idm: "indomaret",
  fmi: "familymart",
  adm: "administrasi",
  bunga: "bunga",
  kos: "kost",
  gepre: "geprek",
  kim: "kimia",
  wor: "world",
  cw: "ciputra",
  sby: "surabaya",
  dkh: "dukuh",
  kai: "kereta",
  hbomax: "hbo",
  mcdonald: "mcd",
  mcdonalds: "mcd",
  shopeefood: "shopeefood",
  shopee: "shopee"
};

export function toWibDayIndex(epochMs) {
  const ms = Number(epochMs);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const wibOffsetMs = 7 * 3600 * 1000;
  return Math.floor((ms + wibOffsetMs) / 86400000);
}

export function isAmountSame(a, b) {
  const na = Number(a) || 0;
  const nb = Number(b) || 0;
  if (Math.abs(na - nb) < 0.01) return true;
  if ((Math.abs(na % 1) > 0.001 || Math.abs(nb % 1) > 0.001) && Math.round(na) === Math.round(nb)) {
    return true;
  }
  return false;
}

export function getAmountSpecificity(amount) {
  const abs = Math.abs(Number(amount) || 0);
  const rem100 = Math.round((abs % 100) * 100) / 100;
  const rem500 = Math.round((abs % 500) * 100) / 100;
  const rem1000 = Math.round((abs % 1000) * 100) / 100;

  if (rem100 > 0.001 && Math.abs(rem100 - 100) > 0.001) return "ULTRA_UNIQUE";
  if (rem500 > 0.001 && Math.abs(rem500 - 500) > 0.001) return "ULTRA_UNIQUE";
  if (rem1000 > 0.001 && Math.abs(rem1000 - 1000) > 0.001) return "HUNDREDS_500";
  return "ROUND_1000";
}

export function extractCounterpartyTokens(desc) {
  const normalized = String(desc || "")
    .toLowerCase()
    .replace(/go[\s-]+pay/g, "gopay")
    .replace(/shopee[\s-]+pay/g, "shopeepay")
    .replace(/bi[\s-]+fast/g, "bifast")
    .replace(/mcdonald'?s/g, "mcd")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  if (!normalized) return [];

  const rawTokens = normalized.split(/\s+/);
  const tokens = [];
  for (let tk of rawTokens) {
    if (!tk || tk.length < 2) continue;
    if (/^\d+$/.test(tk) && tk.length >= 4) continue;
    if (/^ap\d{5,}$/.test(tk)) continue;
    if (TOKEN_ALIASES[tk]) tk = TOKEN_ALIASES[tk];
    if (STOPWORDS.has(tk)) continue;
    if (!tokens.includes(tk)) tokens.push(tk);
  }
  return tokens;
}

export function computeCounterpartyMatch(descA, descB) {
  const tokensA = extractCounterpartyTokens(descA);
  const tokensB = extractCounterpartyTokens(descB);
  if (!tokensA.length || !tokensB.length) {
    return { matchedCount: 0, matchedTokens: [], score: 0 };
  }

  const matched = [];
  for (const a of tokensA) {
    const hit = tokensB.find((b) => {
      if (a === b) return true;
      const minLen = Math.min(a.length, b.length);
      if (minLen >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
      return false;
    });
    if (hit) matched.push(a);
  }

  if (matched.length === 0) {
    const compactA = tokensA.join("");
    const compactB = tokensB.join("");
    if (
      compactA.length >= 5 &&
      compactB.length >= 5 &&
      (compactA.includes(compactB) || compactB.includes(compactA))
    ) {
      matched.push(compactA.length <= compactB.length ? compactA : compactB);
    }
  }

  const denom = Math.min(tokensA.length, tokensB.length);
  return {
    matchedCount: matched.length,
    matchedTokens: matched,
    score: denom > 0 ? matched.length / denom : 0
  };
}

function getMinDayDiff(cand, exDay) {
  if (exDay === null) return 9999;
  const candDays = [toWibDayIndex(cand.date)];
  if (cand.actual_date && cand.actual_date !== cand.date) {
    candDays.push(toWibDayIndex(cand.actual_date));
  }
  let best = 9999;
  for (const d of candDays) {
    if (d === null) continue;
    const diff = Math.abs(d - exDay);
    if (diff < best) best = diff;
  }
  return best;
}

export function isCreditCardPayment(item) {
  if (!item) return false;
  if (item.is_cc_payment) return true;
  const s = String(item.desc || "").toLowerCase();
  if (!s || /\bkartu\s+debit\b/.test(s)) return false;
  return (
    /\bkartu\s*kredit(?:\/pl)?\b/.test(s) ||
    /\bbca\s*card\b/.test(s) ||
    /\bcredit\s*card\s*(?:bill|payment|pay)\b/.test(s) ||
    /\b(?:pelunasan|bayar|byr|pembayaran|tagihan|autodebet)\s+(?:tagihan\s+)?(?:kartu\s*kredit|cc)\b/.test(s) ||
    /\btransfer\s+(?:ke\s+)?(?:kartu\s*kredit|cc\s*bca)\b/.test(s) ||
    /\bpembayaran\s*[-–]\s*(?:mybca|klikbca|m-bca|mbca|atm|terima\s*kasih)\b/.test(s) ||
    /\bpayment\s*[-–]\s*thank\s*you\b/.test(s) ||
    /\bcc\s*payment\b/.test(s)
  );
}

export function isCcInstallmentRow(item) {
  if (!item) return false;
  if (item.is_cc_installment) return true;
  const u = String(item.desc || "").toUpperCase().trim();
  if (/^(?:BIAYA|BUNGA|DENDA|BEA|IURAN|ADMIN|FEE)\b/.test(u)) return false;
  return /^(?:CICILAN\s+BCA|CICILAN\s+KE|PEMBATALAN\s+CICILAN|PERCEPATAN\s+CICILAN|PELUNASAN\s+CICILAN|INSTALLMENT\b)/.test(u);
}

export function isCcReversalRow(item) {
  if (!item) return false;
  if (item.is_cc_reversal) return true;
  const u = String(item.desc || "").toUpperCase().trim();
  return /\b(?:REVERSAL\s+CICILAN|REV\.?\s*CICILAN|KONVERSI\s+CICILAN|UBAH\s+CICILAN|INSTALLMENT\s+REV(?:ERSAL)?)\b/.test(u);
}

export function isRdnWithdrawalRow(item) {
  if (!item) return false;
  if (item.is_rdn_withdraw) return true;
  if (Number(item.type) !== 1) return false;
  const src = String(item.source || "").toLowerCase();
  const ref = String(item.ref_no || "").toUpperCase();
  const desc = String(item.desc || "").toLowerCase();
  if (/stockbit\s*withdrawal/i.test(src) || /^SB_WD_/.test(ref)) return true;
  if (
    /\bstockbit\b/.test(desc) &&
    !/\b(dividen|dividend|kupon|bunga|interest|bibit|bareksa|reksa\s*dana|rdpu|rdpt|obligasi|sbn)\b/.test(desc)
  ) {
    return true;
  }
  return /\bwithdraw\s*rdn\b|\btarik\s*dana\s*rdn\b|\bpencairan\s*rdn\b|\bwd\s*(?:bca|rdn)\b/.test(desc);
}

function classifyDedupSourceGroup(row) {
  const src = String(row?.source || "").toLowerCase().trim();
  const ref = String(row?.ref_no || "").toUpperCase().trim();
  if (
    !/\b(?:kartu\s*kredit\s*lain|cc\s*lain|other\s*cc)\b/i.test(src) &&
    (src === "cc" || /credit_card|bca\s*cc|kartu\s*kredit|\(cc\)/i.test(src) || /^CC[_-]/.test(ref))
  ) {
    return { family: "CC", strict: src === "credit_card" || src === "bca cc import" };
  }
  if (/\btunai\b|\bcash\s*only\b|\bdompet\b|^cash$/i.test(src)) {
    return { family: "TUNAI", strict: true };
  }
  if (isCashOnlyTx(row)) {
    return { family: "WALLET", strict: true };
  }
  if (src === "normal" || src === "bca import" || src === "rk") {
    return { family: "RK", strict: true };
  }
  return { family: "OTHER", strict: false };
}

function isCrossAccountMismatch(cand, ex, simCount) {
  const cGrp = classifyDedupSourceGroup(cand);
  const eGrp = classifyDedupSourceGroup(ex);
  if (cGrp.family !== "OTHER" && eGrp.family !== "OTHER" && cGrp.family !== eGrp.family) {
    if (cGrp.strict && eGrp.strict) return true;
    if (simCount === 0) return true;
  }
  return false;
}

export function annotateDuplicates(incomingRows = [], existingTransactions = []) {
  const existingPool = (existingTransactions || []).map((ex) => ({
    ...ex,
    _id: Number(ex._id),
    type: Number(ex.type),
    amount: Number(ex.amount) || 0,
    dayIndex: toWibDayIndex(ex.date),
    refClean: String(ex.ref_no || "").trim()
  }));

  const consumedIds = new Set();
  const results = new Array(incomingRows.length).fill(null);

  // PASS 0: Auto-exclude CC Installment billings, Installment Reversals (CR), and CC Bill Payments
  incomingRows.forEach((cand, idx) => {
    if (isCcReversalRow(cand)) {
      results[idx] = {
        ...cand,
        is_cc_reversal: true,
        selected: false,
        dupStatus: "EXCLUDED_REVERSAL",
        dupReason:
          cand.exclude_reason || "Reversal konversi cicilan (CR) — bukan refund/pemasukan nyata",
        matchedExisting: null
      };
      return;
    }

    if (isCcInstallmentRow(cand)) {
      results[idx] = {
        ...cand,
        is_cc_installment: true,
        selected: false,
        dupStatus: "EXCLUDED_CICILAN",
        dupReason:
          cand.exclude_reason ||
          "Tagihan/pembatalan cicilan — nilai belanja penuh sudah dicatat di bulan awal",
        matchedExisting: null
      };
      return;
    }

    if (isCreditCardPayment(cand)) {
      results[idx] = {
        ...cand,
        is_cc_payment: true,
        selected: false,
        dupStatus: "EXCLUDED_CC",
        dupReason:
          cand.exclude_reason ||
          "Pelunasan Kartu Kredit (pengeluaran CC sudah dicatat di awal)",
        matchedExisting: null
      };
      return;
    }

    if (isRdnWithdrawalRow(cand)) {
      const candAmt = Number(cand.amount) || 0;
      const legacyMatch = existingPool.find((ex) => {
        if (consumedIds.has(ex._id)) return false;
        if (ex.type !== 1 || !isAmountSame(candAmt, ex.amount)) return false;
        const dDiff = getMinDayDiff(cand, ex.dayIndex);
        if (dDiff > 3) return false;
        const descLower = String(ex.desc || "").toLowerCase();
        const isNonRdnRedeem = /\bbibit\b|\bbareksa\b|\breksa\s*dana\b|\brdpu\b|\brdpt\b|\bobligasi\b|\bsbn\b/.test(descLower);
        return (
          isRdnWithdrawalRow(ex) ||
          (!isNonRdnRedeem && Number(ex.id_category) === 6 && /\bwithdraw\b|\brdn\b|\bstockbit\b/.test(descLower))
        );
      });
      if (legacyMatch) {
        consumedIds.add(legacyMatch._id);
      }
      results[idx] = {
        ...cand,
        is_rdn_withdraw: true,
        selected: false,
        dupStatus: "EXCLUDED_RDN_WD",
        dupReason: legacyMatch
          ? `Sudah tercatat di Sheet #${legacyMatch._id} (transfer internal RDN → BCA)`
          : "Transfer internal RDN → BCA (dicatat ke Cash Transfers, bukan Pemasukan Arus Kas)",
        matchedExisting: legacyMatch
          ? {
              _id: legacyMatch._id,
              date: legacyMatch.date,
              desc: legacyMatch.desc,
              amount: legacyMatch.amount,
              source: legacyMatch.source || "",
              validation_status: String(legacyMatch.validation_status || ""),
              ref_no: String(legacyMatch.ref_no || "")
            }
          : null
      };
    }
  });

  // PASS 1: High-Confidence 1-to-1 Matches (Tiers 1, 2, 3, 4)
  incomingRows.forEach((cand, idx) => {
    if (results[idx]) return;

    const candRef = String(cand.ref_no || "").trim();
    const candType = Number(cand.type);
    const candAmount = Number(cand.amount) || 0;
    const specificity = getAmountSpecificity(candAmount);

    let bestMatch = null;

    for (const ex of existingPool) {
      if (consumedIds.has(ex._id)) continue;

      if (candRef && ex.refClean && candRef === ex.refClean) {
        bestMatch = {
          tier: 1,
          status: "DUPLICATE",
          reason: "Ref No sama persis",
          dayDiff: 0,
          simScore: 1,
          ex
        };
        break;
      }

      if (ex.type !== candType) continue;
      if (!isAmountSame(candAmount, ex.amount)) continue;
      if (isCrossAccountMismatch(cand, ex, 0)) continue;

      const dayDiff = getMinDayDiff(cand, ex.dayIndex);
      if (dayDiff > 3) continue;

      const sim = computeCounterpartyMatch(cand.desc, ex.desc);
      if (isCrossAccountMismatch(cand, ex, sim.matchedCount)) continue;

      if (dayDiff <= 2 && sim.matchedCount >= 1) {
        const hit = {
          tier: 2,
          status: "DUPLICATE",
          reason: `Nominal + Merchant cocok (${sim.matchedTokens.slice(0, 2).join(", ")})`,
          dayDiff,
          simScore: sim.score,
          ex
        };
        if (
          !bestMatch ||
          hit.tier < bestMatch.tier ||
          (hit.tier === bestMatch.tier &&
            (hit.dayDiff < bestMatch.dayDiff ||
              (hit.dayDiff === bestMatch.dayDiff && hit.simScore > bestMatch.simScore)))
        ) {
          bestMatch = hit;
        }
        continue;
      }

      if (specificity === "ULTRA_UNIQUE" && dayDiff <= 3) {
        const hit = {
          tier: 3,
          status: "DUPLICATE",
          reason:
            dayDiff === 0
              ? "Digit nominal unik sama persis (tgl sama)"
              : `Digit nominal unik sama persis (selisih ${dayDiff} hari)`,
          dayDiff,
          simScore: sim.score,
          ex
        };
        if (
          !bestMatch ||
          hit.tier < bestMatch.tier ||
          (hit.tier === bestMatch.tier && hit.dayDiff < bestMatch.dayDiff)
        ) {
          bestMatch = hit;
        }
        continue;
      }

      if (specificity === "HUNDREDS_500" && dayDiff <= 1) {
        const hit = {
          tier: 4,
          status: "DUPLICATE",
          reason:
            dayDiff === 0
              ? "Nominal ratusan sama persis (tgl sama)"
              : "Nominal ratusan sama persis (±1 hari)",
          dayDiff,
          simScore: sim.score,
          ex
        };
        if (
          !bestMatch ||
          hit.tier < bestMatch.tier ||
          (hit.tier === bestMatch.tier && hit.dayDiff < bestMatch.dayDiff)
        ) {
          bestMatch = hit;
        }
      }
    }

    if (bestMatch) {
      consumedIds.add(bestMatch.ex._id);
      results[idx] = {
        ...cand,
        selected: false,
        dupStatus: bestMatch.status,
        dupReason: bestMatch.reason,
        matchedExisting: {
          _id: bestMatch.ex._id,
          date: bestMatch.ex.date,
          desc: bestMatch.ex.desc,
          amount: bestMatch.ex.amount,
          source: bestMatch.ex.source || "",
          validation_status: String(bestMatch.ex.validation_status || ""),
          ref_no: String(bestMatch.ex.ref_no || "")
        }
      };
    }
  });

  // PASS 2: Fallback Same-Day Round-Amount Check (Tier 5 -> POSSIBLE, default unchecked)
  incomingRows.forEach((cand, idx) => {
    if (results[idx]) return;

    const candType = Number(cand.type);
    const candAmount = Number(cand.amount) || 0;

    let fallbackMatch = null;
    for (const ex of existingPool) {
      if (consumedIds.has(ex._id)) continue;
      if (ex.type !== candType) continue;
      if (!isAmountSame(candAmount, ex.amount)) continue;
      if (isCrossAccountMismatch(cand, ex, 0)) continue;

      const dayDiff = getMinDayDiff(cand, ex.dayIndex);
      if (dayDiff === 0) {
        fallbackMatch = {
          status: "POSSIBLE",
          reason: "Tanggal & nominal sama (ket. beda)",
          ex
        };
        break;
      }
    }

    if (fallbackMatch) {
      consumedIds.add(fallbackMatch.ex._id);
      results[idx] = {
        ...cand,
        selected: false,
        dupStatus: fallbackMatch.status,
        dupReason: fallbackMatch.reason,
        matchedExisting: {
          _id: fallbackMatch.ex._id,
          date: fallbackMatch.ex.date,
          desc: fallbackMatch.ex.desc,
          amount: fallbackMatch.ex.amount,
          source: fallbackMatch.ex.source || "",
          validation_status: String(fallbackMatch.ex.validation_status || ""),
          ref_no: String(fallbackMatch.ex.ref_no || "")
        }
      };
      return;
    }

    results[idx] = {
      ...cand,
      selected: true,
      dupStatus: "NEW",
      dupReason: cand.is_cc_refund ? "Refund / Cashback CC (CR)" : "",
      matchedExisting: null
    };
  });

  return results;
}


/**
 * Monthly Closing Reconciliation Engine (Tutup Buku Bulanan, v2.18)
 */
export function buildMonthlyClosingAudit({
  annotatedRows = [],
  existingTransactions = [],
  statementType = "BCA_DEBIT",
  reconciliation = null,
  getSourceCodeFn = null
}) {
  const isCc = statementType === "BCA_CC";
  const targetAccountCode = isCc ? "CC" : "RK";

  let statementYm = String(reconciliation?.statementYm || "").trim();
  if (!statementYm && annotatedRows.length > 0) {
    const counts = {};
    annotatedRows.forEach((r) => {
      const d = new Date(Number(r.date) || 0);
      if (Number.isFinite(d.getTime()) && d.getUTCFullYear() >= 2020) {
        const wib = new Date(d.getTime() + 7 * 3600 * 1000);
        const ym = `${wib.getUTCFullYear()}-${String(wib.getUTCMonth() + 1).padStart(2, "0")}`;
        counts[ym] = (counts[ym] || 0) + 1;
      }
    });
    const topYm = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    if (topYm) statementYm = topYm[0];
  }

  let windowStartMs = Number(reconciliation?.statementStartMs) || 0;
  let windowEndMs = Number(reconciliation?.statementEndMs || reconciliation?.billingEndMs) || 0;

  if (!isCc && /^20\d{2}-\d{2}$/.test(statementYm)) {
    const [y, m] = statementYm.split("-").map((n) => parseInt(n, 10));
    const lastDay = new Date(y, m, 0).getDate();
    if (!windowStartMs) windowStartMs = new Date(`${statementYm}-01T00:00:00+07:00`).getTime();
    if (!windowEndMs) {
      windowEndMs = new Date(`${statementYm}-${String(lastDay).padStart(2, "0")}T23:59:59+07:00`).getTime();
    }
  } else if (isCc) {
    const activeDates = annotatedRows
      .filter((r) => !r.is_cc_payment && !r.is_cc_installment && !r.is_cc_reversal)
      .map((r) => Number(r.date) || 0)
      .filter((ms) => ms > 0);
    if (!windowStartMs && windowEndMs > 0) {
      windowStartMs = windowEndMs - 32 * 86400000;
    }
    if (activeDates.length > 0) {
      if (!windowStartMs) windowStartMs = Math.min(...activeDates) - 2 * 86400000;
      if (!windowEndMs) windowEndMs = Math.max(...activeDates) + 2 * 86400000;
    }
  }

  const isRecommendedPeriod = Boolean(statementYm && statementYm >= "2026-12");

  const inPeriodAccountRows = (existingTransactions || []).filter((tx) => {
    const dt = Number(tx.date) || 0;
    if (!dt || !windowStartMs || !windowEndMs || dt < windowStartMs || dt > windowEndMs) {
      return false;
    }
    const code = getSourceCodeFn ? getSourceCodeFn(tx) : "OTHER";
    return code === targetAccountCode || (!isCc && code === "OTHER");
  });

  const matchedIdSet = new Set();
  const verifiableMatches = [];

  annotatedRows.forEach((row, idx) => {
    if (
      (row.dupStatus === "DUPLICATE" || row.dupStatus === "POSSIBLE") &&
      row.matchedExisting?._id
    ) {
      const exId = Number(row.matchedExisting._id);
      matchedIdSet.add(exId);
      const exStatus = String(row.matchedExisting.validation_status || "").toUpperCase().trim();
      const exRef = String(row.matchedExisting.ref_no || "").trim();
      const needsVerify = exStatus !== "VERIFIED" || (!exRef && Boolean(row.ref_no));
      if (needsVerify) {
        verifiableMatches.push({
          _id: exId,
          pdfIndex: idx,
          date: row.matchedExisting.date,
          desc: row.matchedExisting.desc,
          pdfDesc: row.desc,
          amount: Number(row.matchedExisting.amount) || 0,
          pdfRef: row.ref_no || "",
          prevStatus: exStatus || "MANUAL"
        });
      }
    }
  });

  const fxMismatches = [];
  const fxConsumedSheetIds = new Set();
  const fxPdfIndexSet = new Set();

  const unmatchedSheetCandidates = inPeriodAccountRows.filter((tx) => !matchedIdSet.has(Number(tx._id)));

  annotatedRows.forEach((row, idx) => {
    if (row.dupStatus !== "NEW") return;
    const candDay = toWibDayIndex(row.date);
    const candActualDay = row.actual_date ? toWibDayIndex(row.actual_date) : candDay;
    const candAmt = Number(row.amount) || 0;
    if (candAmt <= 0 || candDay === null) return;

    let bestFx = null;
    for (const ex of unmatchedSheetCandidates) {
      const exId = Number(ex._id);
      if (fxConsumedSheetIds.has(exId)) continue;
      if (Number(ex.type) !== Number(row.type)) continue;
      const exAmt = Number(ex.amount) || 0;
      if (exAmt <= 0) continue;

      const exDay = toWibDayIndex(ex.date);
      if (exDay === null) continue;
      const dayDiff = Math.min(
        Math.abs(candDay - exDay),
        candActualDay !== null ? Math.abs(candActualDay - exDay) : 9999
      );
      if (dayDiff > 3) continue;

      const amtDiff = Math.abs(candAmt - exAmt);
      const relDiff = amtDiff / Math.max(candAmt, exAmt);
      if (amtDiff < 5 || relDiff > 0.15) continue;

      const sim = computeCounterpartyMatch(row.desc, ex.desc);
      const hasFxCue =
        Boolean(row.forex_info && row.forex_info !== "-") ||
        Boolean(ex.forex_info && ex.forex_info !== "-") ||
        /\b(USD|SGD|HKD|EUR|JPY|MYR|THB|AUD|GBP|KRW|CNY)\b/i.test(`${row.desc} ${ex.desc}`);

      if (sim.matchedCount >= 1 && hasFxCue) {
        if (!bestFx || sim.score > bestFx.score || (sim.score === bestFx.score && dayDiff < bestFx.dayDiff)) {
          bestFx = { ex, dayDiff, score: sim.score, amtDiff };
        }
      }
    }

    if (bestFx) {
      const exId = Number(bestFx.ex._id);
      fxConsumedSheetIds.add(exId);
      matchedIdSet.add(exId);
      fxPdfIndexSet.add(idx);
      fxMismatches.push({
        _id: exId,
        pdfIndex: idx,
        date: bestFx.ex.date,
        desc: bestFx.ex.desc,
        pdfDesc: row.desc,
        sheetAmount: Number(bestFx.ex.amount) || 0,
        pdfAmount: candAmt,
        diff: Math.round((candAmt - (Number(bestFx.ex.amount) || 0)) * 100) / 100,
        pdfRef: row.ref_no || "",
        selected: true
      });
    }
  });

  const orphanExisting = inPeriodAccountRows
    .filter((tx) => !matchedIdSet.has(Number(tx._id)))
    .map((tx) => ({
      _id: Number(tx._id),
      date: Number(tx.date) || 0,
      type: Number(tx.type),
      id_category: Number(tx.id_category),
      desc: String(tx.desc || ""),
      amount: Number(tx.amount) || 0,
      source: String(tx.source || ""),
      validation_status: String(tx.validation_status || ""),
      selected: false
    }))
    .sort((a, b) => b.date - a.date);

  const sheetInTotal = inPeriodAccountRows
    .filter((t) => Number(t.type) === 1)
    .reduce((a, b) => a + (Number(b.amount) || 0), 0);
  const sheetOutTotal = inPeriodAccountRows
    .filter((t) => Number(t.type) === 0)
    .reduce((a, b) => a + (Number(b.amount) || 0), 0);

  let balanceCheck = null;
  const TOLERANCE = 500;

  if (!isCc && reconciliation) {
    const pdfIn =
      reconciliation.expectedCrTotal !== null && reconciliation.expectedCrTotal !== undefined
        ? Number(reconciliation.expectedCrTotal)
        : Number(reconciliation.parsedCrTotal) || 0;
    const pdfOut =
      reconciliation.expectedDbTotal !== null && reconciliation.expectedDbTotal !== undefined
        ? Number(reconciliation.expectedDbTotal)
        : Number(reconciliation.parsedDbTotal) || 0;
    const ccRowsFromAnnotated = annotatedRows.filter((r) => r.dupStatus === "EXCLUDED_CC");
    const ccPayPdf =
      ccRowsFromAnnotated.length > 0
        ? Math.round(
            ccRowsFromAnnotated.reduce((a, b) => a + (Number(b.amount) || 0), 0) * 100
          ) / 100
        : Number(reconciliation.excludedCcTotal) || 0;
    const unlinkedRdnWdPdf = Math.round(
      annotatedRows
        .filter((r) => r.dupStatus === "EXCLUDED_RDN_WD" && !r.matchedExisting)
        .reduce((a, b) => a + (Number(b.amount) || 0), 0) * 100
    ) / 100;
    const effectiveSheetIn = sheetInTotal + unlinkedRdnWdPdf;
    const saldoAwal =
      reconciliation.saldoAwal !== null && reconciliation.saldoAwal !== undefined
        ? Number(reconciliation.saldoAwal)
        : null;
    const saldoAkhir =
      reconciliation.saldoAkhir !== null && reconciliation.saldoAkhir !== undefined
        ? Number(reconciliation.saldoAkhir)
        : null;

    const inDiff = Math.round((effectiveSheetIn - pdfIn) * 100) / 100;
    const outDiff = Math.round((sheetOutTotal + ccPayPdf - pdfOut) * 100) / 100;
    const computedEnd =
      saldoAwal !== null
        ? Math.round((saldoAwal + effectiveSheetIn - sheetOutTotal - ccPayPdf) * 100) / 100
        : null;
    const saldoDiff =
      computedEnd !== null && saldoAkhir !== null
        ? Math.round((computedEnd - saldoAkhir) * 100) / 100
        : Math.round((inDiff - outDiff) * 100) / 100;

    balanceCheck = {
      kind: "BCA_DEBIT",
      saldoAwal,
      saldoAkhir,
      computedEnd,
      sheetInTotal: Math.round(sheetInTotal),
      sheetOutTotal: Math.round(sheetOutTotal),
      ccPayPdf: Math.round(ccPayPdf),
      pdfIn: Math.round(pdfIn),
      pdfOut: Math.round(pdfOut),
      inDiff: Math.round(inDiff),
      outDiff: Math.round(outDiff),
      saldoDiff: Math.round(saldoDiff),
      tolerance: TOLERANCE,
      isBalanced: Math.abs(saldoDiff) <= TOLERANCE && Math.abs(inDiff) <= TOLERANCE && Math.abs(outDiff) <= TOLERANCE
    };
  } else if (isCc && reconciliation) {
    const pdfExpense = Number(reconciliation.actualExpenseTotal) || 0;
    const pdfRefund = Number(reconciliation.actualRefundTotal) || 0;
    const outDiff = Math.round(sheetOutTotal - pdfExpense);
    const inDiff = Math.round(sheetInTotal - pdfRefund);
    balanceCheck = {
      kind: "BCA_CC",
      sheetInTotal: Math.round(sheetInTotal),
      sheetOutTotal: Math.round(sheetOutTotal),
      pdfIn: Math.round(pdfRefund),
      pdfOut: Math.round(pdfExpense),
      inDiff,
      outDiff,
      saldoDiff: outDiff - inDiff,
      tolerance: TOLERANCE,
      isBalanced: Math.abs(outDiff) <= TOLERANCE && Math.abs(inDiff) <= TOLERANCE
    };
  }

  return {
    statementType,
    statementYm,
    targetAccountCode,
    isRecommendedPeriod,
    inPeriodCount: inPeriodAccountRows.length,
    verifiableMatches,
    fxMismatches,
    fxPdfIndexSet,
    orphanExisting,
    balanceCheck
  };
}
