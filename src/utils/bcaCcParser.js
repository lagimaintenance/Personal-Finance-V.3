/**
 * Precision BCA Credit Card e-Statement Parser (Multi-Card + Actual-Expense Accounting)
 *
 * Dirancang khusus untuk e-Statement Kartu Kredit BCA (VISA SQ Signature, BCA Blibli Tiket,
 * BCA Everyday Card, BCA KKI / QRIS, BCA UnionPay, Mastercard, JCB, Amex).
 *
 * Prinsip Pencatatan Aktual (Actual-Expense Accounting):
 * 1. Pembelanjaan aktual (termasuk yang kemudian diubah jadi cicilan di bulan tersebut)
 *    DICATAT PENUH 100% pada Tanggal Transaksi (bulan pertama).
 * 2. Tagihan angsuran bulanan ("CICILAN BCA KE XX DARI YY") & percepatan/pembatalan cicilan
 *    ("PEMBATALAN CICILAN") DIKECUALIKAN otomatis agar tidak double count.
 *    (Kecuali biaya/bunga cicilan seperti "BIAYA KONVERSI CICILAN" / "BUNGA CICILAN" tetap dicatat.)
 * 3. Baris "REVERSAL CICILAN BCA ... CR" DIKECUALIKAN otomatis karena hanya pembalikan akuntansi
 *    untuk konversi cicilan (BUKAN refund/pemasukan nyata).
 * 4. Baris "PEMBAYARAN - MYBCA ... CR" / pelunasan tagihan DIKECUALIKAN otomatis.
 * 5. Baris CR lain yang benar-benar refund merchant / cashback / penghapusan iuran tetap dicatat
 *    sebagai Pemasukan / Refund (type = 1, kategori Pengembalian Dana) dengan penanda khusus.
 * 6. Tanggal Transaksi (kolom 1) dipakai sebagai `date` utama; Tanggal Pembukuan (kolom 2)
 *    disimpan sebagai `actual_date` agar anti-duplikat mencocokkan KEDUA tanggal terhadap data Gmail.
 */

import { buildWibMs, generateTxRefNo } from "./formatters.js";
import { suggestInitialCategory } from "./bcaRegexParser.js";

const SHORT_MONTH_MAP = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MEI: 4,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AGU: 7,
  AUG: 7,
  SEP: 8,
  OKT: 9,
  OCT: 9,
  NOV: 10,
  DES: 11,
  DEC: 11
};

const FULL_MONTH_MAP = {
  JANUARI: 0,
  JANUARY: 0,
  FEBRUARI: 1,
  FEBRUARY: 1,
  MARET: 2,
  MARCH: 2,
  APRIL: 3,
  MEI: 4,
  MAY: 4,
  JUNI: 5,
  JUNE: 5,
  JULI: 6,
  JULY: 6,
  AGUSTUS: 7,
  AUGUST: 7,
  SEPTEMBER: 8,
  OKTOBER: 9,
  OCTOBER: 9,
  NOVEMBER: 10,
  DESEMBER: 11,
  DECEMBER: 11
};

const CARD_HEADER_RE =
  /^(?:VISA|MASTERCARD|MASTER\s+CARD|JCB|AMEX|AMERICAN\s+EXPRESS|BCA|KRISFLYER|BATIK\s+AIR|SINGAPORE\s+AIRLINES)\s+[A-Z0-9\s.\-/]{2,}$/i;

const NON_CARD_HEADER_RE =
  /^(?:TANGGAL|KETERANGAN|SALDO|SUBTOTAL|TOTAL|REKENING|PEMBAYARAN|TAGIHAN|KREDIT|BATAS|TARIK|GABUNGAN|BIAYA|BUNGA|%|NOMOR|KUALITAS|BEA|\d{4}-)|^BCA\s+(?:KARTU\s+KREDIT|CARD\s+CENTER|CENTER|CALL|HALO|VIRTUAL|CABANG|FINANCE|SEKURITAS|TBK|INDONESIA|STATEMENT|BILLING|RINGKASAN|INFORMASI|BANKING|ONLINE|MOBILE|SYARIAH)\b/i;

const TX_ROW_RE =
  /^(?:\d{1,2}\s+)?(\d{2})-([A-Z]{3})\s+(\d{2})-([A-Z]{3})\s+(.+?)\s+([\d.]+(?:,00)?)(?:\s+(CR))?$/i;

const FOREX_LINE_RE =
  /^(?:\d{1,2}\s+)?(?:(HKD|USD|SGD|JPY|EUR|MYR|THB|AUD|GBP|CNY|KRW|TWD|VND|PHP)\s+[\d.,]+|KURS\s*[:=]?\s*[\d.,]+)/i;

function parseIdInt(str) {
  const normalized = String(str || "").trim().replace(/,00$/, "");
  const cleaned = normalized.replace(/[^\d]/g, "");
  const num = parseInt(cleaned, 10);
  return Number.isFinite(num) ? num : 0;
}

export function isBcaCreditCardStatement(text) {
  const s = String(text || "");
  if (!s.trim()) return false;
  if (/REKENING\s+KARTU\s+KREDIT/i.test(s)) return true;
  if (/TANGGAL\s+REKENING/i.test(s) && /PEMBAYARAN\s+MINIMUM/i.test(s)) return true;
  if (/TAGIHAN\s+SEBELUMNYA/i.test(s) && /SISA\s+KREDIT\s+LIMIT/i.test(s)) return true;

  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let hits = 0;
  for (const l of lines) {
    if (TX_ROW_RE.test(l)) {
      hits++;
      if (hits >= 2) return true;
    }
  }
  return false;
}

function detectBillingPeriod(fullText) {
  const m = String(fullText || "").match(
    /TANGGAL\s+REKENING\s*[:|\s]+(\d{1,2})\s+([A-Z]+)\s+(20\d{2})/i
  );
  if (m) {
    const day = parseInt(m[1], 10);
    const monKey = m[2].toUpperCase();
    const mon = FULL_MONTH_MAP[monKey] ?? SHORT_MONTH_MAP[monKey];
    const year = parseInt(m[3], 10);
    if (mon !== undefined && year) {
      const ym = `${year}-${String(mon + 1).padStart(2, "0")}`;
      const endMs = new Date(
        `${ym}-${String(day).padStart(2, "0")}T23:59:59+07:00`
      ).getTime();
      const prevMon = mon === 0 ? 11 : mon - 1;
      const prevYear = mon === 0 ? year - 1 : year;
      const prevMaxDay = new Date(Date.UTC(prevYear, prevMon + 1, 0)).getUTCDate();
      const startDay = Math.min(day + 1, prevMaxDay);
      const startMs = new Date(
        `${prevYear}-${String(prevMon + 1).padStart(2, "0")}-${String(startDay).padStart(2, "0")}T00:00:00+07:00`
      ).getTime();
      return {
        day,
        month: mon,
        year,
        ym,
        label: `${String(day).padStart(2, "0")} ${m[2].toUpperCase()} ${year}`,
        startMs,
        endMs
      };
    }
  }
  const wibNow = new Date(Date.now() + 7 * 3600 * 1000);
  const ymMatch = String(fullText || "").match(/\b(202\d)\b/);
  return {
    day: wibNow.getUTCDate(),
    month: wibNow.getUTCMonth(),
    year: ymMatch ? parseInt(ymMatch[1], 10) : wibNow.getUTCFullYear(),
    ym: "",
    label: "",
    startMs: 0,
    endMs: 0
  };
}

function resolveCcDateYear(txMonth, billingMonth, billingYear) {
  if (billingMonth <= 1 && txMonth >= 10) return billingYear - 1;
  if (billingMonth === 11 && txMonth === 0) return billingYear + 1;
  return billingYear;
}

export function cleanBcaCcDescription(rawDesc) {
  let d = String(rawDesc || "").replace(/\s+/g, " ").trim();
  if (!d) return "Transaksi Kartu Kredit BCA";

  if (/^(?:PEMBAYARAN|REVERSAL|CICILAN|PEMBATALAN|BEA\s+METERAI|BIAYA|BUNGA|IURAN)/i.test(d)) {
    return d;
  }

  d = d
    .replace(/\s*\(?\s*(?:JAKARTA\s*(?:BARAT|SELAT(?:AN)?|SLT|TIMUR|UTARA|PUSAT)?|SURABAYA(?:\s*\(?KOT\.?(?:A)?)?|BANDUNG(?:\s*\(?KOT\.?(?:A)?)?|TANGERANG|BEKASI|DEPOK|SIDOARJO|SEMARANG|DENPASAR|MEDAN|MAKASSAR|YOGYAKARTA|STOCKHOLM|SINGAPORE|HONG\s*KONG|SG)\s*\.?\s*(?:ID|SG|SE|HK|US|GB|MY|JP|AU)\s*$/i, "")
    .replace(/\s+(?:ID|SG|SE|HK|US|GB|MY|JP|AU)\s*$/i, "")
    .replace(/\s*\(\s*$/, "")
    .replace(/\bNON3\*AP\d+\b/gi, "")
    .replace(/\*AP\d+\b/gi, "")
    .replace(/\s+\*\d{6,}\b/g, "")
    .replace(/^GOPAYID\b/i, "GOPAY")
    .replace(/\s*-\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();

  return d || String(rawDesc || "").trim();
}

function classifyCcLine(rawDesc, isCr) {
  const upper = String(rawDesc || "").toUpperCase().trim();

  if (isCr) {
    if (
      /\b(?:PEMBAYARAN|PAYMENT|PELUNASAN|AUTODEBET|AUTO\s*DEBET|TERIMA\s+KASIH|THANK\s+YOU)\b/.test(
        upper
      )
    ) {
      return {
        kind: "EXCLUDED_CC_PAYMENT",
        txType: 1,
        selected: false,
        isCcPayment: true,
        isCcInstallment: false,
        isCcReversal: false,
        isCcRefund: false,
        reason: "Pembayaran tagihan kartu kredit (CR) — bukan pemasukan"
      };
    }

    if (
      /\b(?:REVERSAL\s+CICILAN|REV\.?\s*CICILAN|KONVERSI\s+CICILAN|UBAH\s+CICILAN|INSTALLMENT\s+REV(?:ERSAL)?|(?:PEMBATALAN|PERCEPATAN|KOREKSI)\s+CICILAN)\b/.test(
        upper
      ) ||
      (/\bREVERSAL\b/.test(upper) && /\bCICILAN\b/.test(upper))
    ) {
      return {
        kind: "EXCLUDED_REVERSAL_CICILAN",
        txType: 1,
        selected: false,
        isCcPayment: false,
        isCcInstallment: false,
        isCcReversal: true,
        isCcRefund: false,
        reason: "Reversal konversi cicilan (CR) — bukan refund/pemasukan nyata"
      };
    }

    return {
      kind: "ACTUAL_REFUND_CR",
      txType: 1,
      selected: true,
      isCcPayment: false,
      isCcInstallment: false,
      isCcReversal: false,
      isCcRefund: true,
      reason: "Refund / Cashback kartu kredit (CR)"
    };
  }

  const isFeeOrInterest = /^(?:BIAYA|BUNGA|DENDA|BEA|IURAN|ADMIN|FEE)\b/.test(upper);

  if (!isFeeOrInterest) {
    if (/^(?:CICILAN\s+BCA|CICILAN\s+KE|INSTALLMENT\b)/.test(upper)) {
      return {
        kind: "EXCLUDED_CICILAN",
        txType: 0,
        selected: false,
        isCcPayment: false,
        isCcInstallment: true,
        isCcReversal: false,
        isCcRefund: false,
        reason: "Tagihan cicilan bulanan — nilai belanja penuh sudah dicatat di bulan awal"
      };
    }

    if (/^(?:PEMBATALAN\s+CICILAN|PERCEPATAN\s+CICILAN|PELUNASAN\s+CICILAN)/.test(upper)) {
      return {
        kind: "EXCLUDED_CICILAN",
        txType: 0,
        selected: false,
        isCcPayment: false,
        isCcInstallment: true,
        isCcReversal: false,
        isCcRefund: false,
        reason: "Pembatalan/percepatan cicilan — nilai belanja penuh sudah dicatat di bulan awal"
      };
    }
  }

  return {
    kind: "ACTUAL_EXPENSE",
    txType: 0,
    selected: true,
    isCcPayment: false,
    isCcInstallment: false,
    isCcReversal: false,
    isCcRefund: false,
    reason: ""
  };
}

function parseSummaryNumbers(fullText) {
  const expected = {
    tagihanSebelumnya: null,
    pembayaranCr: null,
    pembelanjaan: null,
    biayaAdmBunga: null,
    tagihanBaru: null,
    sisaCicilan: null
  };

  const mSum = String(fullText || "").match(
    /TAGIHAN\s+SEBELUMNYA[\s\S]{0,120}?TAGIHAN\s+BARU[\s\S]{0,80}?\n([\d.]+)(?:\s+(CR))?\s+([\d.]+)(?:\s+CR)?\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s+(CR))?/i
  );
  if (mSum) {
    const prevVal = parseIdInt(mSum[1]);
    const newVal = parseIdInt(mSum[6]);
    expected.tagihanSebelumnya = mSum[2] ? -prevVal : prevVal;
    expected.pembayaranCr = parseIdInt(mSum[3]);
    expected.pembelanjaan = parseIdInt(mSum[4]);
    expected.biayaAdmBunga = parseIdInt(mSum[5]);
    expected.tagihanBaru = mSum[7] ? -newVal : newVal;
  }

  if (expected.tagihanBaru === null) {
    const mNew = String(fullText || "").match(
      /TAGIHAN\s+BARU\s*[:|\s]+(?:RP\.?\s*)?([\d.]+)(?:\s+(CR))?/i
    );
    if (mNew) {
      const val = parseIdInt(mNew[1]);
      expected.tagihanBaru = mNew[2] ? -val : val;
    }
  }

  const mLim = String(fullText || "").match(
    /SISA\s+TAGIHAN[\s\S]{0,80}?CICILAN[\s\S]{0,80}?\n[\d.]+\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+([\d.]+)\s+[\d.]+/i
  );
  if (mLim) {
    expected.sisaCicilan = parseIdInt(mLim[1]);
  }

  return expected;
}

export function parseBcaCreditCardDetailed(text) {
  const fullText = String(text || "");
  const billingInfo = detectBillingPeriod(fullText);
  const expectedSummary = parseSummaryNumbers(fullText);

  const mCust = fullText.match(/NOMOR\s+CUSTOMER\s*[:|\s]+(\d{6,12})/i);
  const custWatermarkRe = mCust
    ? new RegExp(`(?:^|\\s)0*${mCust[1]}(?=$|\\s)`, "g")
    : null;

  const lines = fullText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rows = [];
  const cardsSet = new Set();
  const cardSubtotals = [];
  const refCounter = new Map();

  let currentCard = "BCA Kartu Kredit";
  let lastRow = null;

  for (const rawLine of lines) {
    if (/^---\s*HALAMAN\s+\d+\s*---$/i.test(rawLine)) {
      lastRow = null;
      continue;
    }

    if (/^INFORMASI\s+(?:KARTU\s+KREDIT|TERKAIT\s+PERPAJAKAN|POINT|PENTING)/i.test(rawLine)) {
      if (rows.length > 0) break;
      continue;
    }

    let line = custWatermarkRe ? rawLine.replace(custWatermarkRe, " ").trim() : rawLine;
    line = line.replace(/\s+/g, " ").trim();
    if (!line) continue;

    const strippedForHdr = line.replace(/^\d\s+/, "").trim();
    if (
      !TX_ROW_RE.test(line) &&
      !FOREX_LINE_RE.test(line) &&
      !NON_CARD_HEADER_RE.test(strippedForHdr) &&
      !/[:%]|\b(?:RP|IDR)\b|(?:\d{1,3}(?:\.\d{3})+|\d{5,})$/i.test(strippedForHdr) &&
      CARD_HEADER_RE.test(strippedForHdr)
    ) {
      currentCard = strippedForHdr.toUpperCase();
      cardsSet.add(currentCard);
      lastRow = null;
      continue;
    }

    const mSub = line.match(/^(?:\d\s+)?SUBTOTAL\s+TRANSAKSI\s+([\d.]+)(?:\s+(CR))?$/i);
    if (mSub) {
      const rawSubtotal = parseIdInt(mSub[1]);
      cardSubtotals.push({
        card: currentCard,
        expected: mSub[2] ? -rawSubtotal : rawSubtotal
      });
      lastRow = null;
      continue;
    }

    const mTx = line.match(TX_ROW_RE);
    if (mTx) {
      const d1 = parseInt(mTx[1], 10);
      const mon1 = SHORT_MONTH_MAP[mTx[2].toUpperCase()];
      const d2 = parseInt(mTx[3], 10);
      const mon2 = SHORT_MONTH_MAP[mTx[4].toUpperCase()];
      if (mon1 === undefined || mon2 === undefined) continue;
      if (d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) continue;

      const rawDesc = mTx[5].replace(/\s+/g, " ").trim();
      const amount = parseIdInt(mTx[6]);
      const isCr = Boolean(mTx[7]);
      if (amount <= 0) continue;

      const y1 = resolveCcDateYear(mon1, billingInfo.month, billingInfo.year);
      const y2 = resolveCcDateYear(mon2, billingInfo.month, billingInfo.year);
      const txDateMs = buildWibMs(y1, mon1 + 1, d1, 12, 0, 0);
      const postDateMs = buildWibMs(y2, mon2 + 1, d2, 12, 0, 0);

      const cls = classifyCcLine(rawDesc, isCr);
      const cleanedDesc = cleanBcaCcDescription(rawDesc);

      const baseRef = generateTxRefNo("CC", txDateMs, cls.txType, amount, cleanedDesc);
      const seenCount = (refCounter.get(baseRef) || 0) + 1;
      refCounter.set(baseRef, seenCount);
      const finalRefNo = seenCount > 1 ? `${baseRef}-${seenCount}` : baseRef;

      const idCategory =
        cls.kind === "ACTUAL_REFUND_CR"
          ? 7
          : cls.kind === "EXCLUDED_CC_PAYMENT"
          ? 46
          : suggestInitialCategory(cleanedDesc, cls.txType);

      cardsSet.add(currentCard);

      const rowObj = {
        date: txDateMs,
        actual_date: postDateMs,
        type: cls.txType,
        id_category: idCategory,
        desc: cleanedDesc,
        raw_desc: rawDesc,
        amount,
        source: "BCA CC Import",
        card_name: currentCard,
        forex_info: "",
        ref_no: finalRefNo,
        is_cr: isCr,
        cc_kind: cls.kind,
        is_cc_payment: cls.isCcPayment,
        is_cc_installment: cls.isCcInstallment,
        is_cc_reversal: cls.isCcReversal,
        is_cc_refund: cls.isCcRefund,
        exclude_reason: cls.reason
      };

      rows.push(rowObj);
      lastRow = rowObj;
      continue;
    }

    if (lastRow && FOREX_LINE_RE.test(line)) {
      const fxClean = line.replace(/^\d\s+/, "").trim();
      lastRow.forex_info = lastRow.forex_info ? `${lastRow.forex_info} | ${fxClean}` : fxClean;
    }
  }

  const rawDbRows = rows.filter((r) => !r.is_cr);
  const rawCrRows = rows.filter((r) => r.is_cr);
  const parsedDbTotal = rawDbRows.reduce((s, r) => s + r.amount, 0);
  const parsedCrTotal = rawCrRows.reduce((s, r) => s + r.amount, 0);

  const actualExpenseRows = rows.filter((r) => r.cc_kind === "ACTUAL_EXPENSE");
  const actualRefundRows = rows.filter((r) => r.cc_kind === "ACTUAL_REFUND_CR");
  const cicilanRows = rows.filter((r) => r.cc_kind === "EXCLUDED_CICILAN");
  const reversalRows = rows.filter((r) => r.cc_kind === "EXCLUDED_REVERSAL_CICILAN");
  const paymentRows = rows.filter((r) => r.cc_kind === "EXCLUDED_CC_PAYMENT");

  let allCardsMatched = true;
  const cardChecks = cardSubtotals.map((cs) => {
    const cardTxRows = rows.filter(
      (r) =>
        r.card_name === cs.card &&
        r.cc_kind !== "EXCLUDED_CC_PAYMENT" &&
        !/^BEA\s+METERAI/i.test(r.raw_desc)
    );
    const parsedNet = cardTxRows.reduce((s, r) => s + (r.is_cr ? -r.amount : r.amount), 0);
    const diff = parsedNet - cs.expected;
    if (Math.abs(diff) > 1) allCardsMatched = false;
    return { card: cs.card, parsed: parsedNet, expected: cs.expected, diff };
  });

  let reconciliation = null;
  if (
    expectedSummary.pembelanjaan !== null ||
    expectedSummary.pembayaranCr !== null ||
    cardChecks.length > 0
  ) {
    const feeTotal = Number(expectedSummary.biayaAdmBunga) || 0;
    const expectedDbWithFees =
      expectedSummary.pembelanjaan !== null ? expectedSummary.pembelanjaan + feeTotal : null;
    const dbDiff = expectedDbWithFees !== null ? parsedDbTotal - expectedDbWithFees : 0;
    const crDiff =
      expectedSummary.pembayaranCr !== null ? parsedCrTotal - expectedSummary.pembayaranCr : 0;
    const matched = Math.abs(dbDiff) <= 1 && Math.abs(crDiff) <= 1 && allCardsMatched;

    reconciliation = {
      statementType: "BCA_CC",
      statementYm: billingInfo.ym || "",
      statementStartMs: billingInfo.startMs || 0,
      billingLabel: billingInfo.label,
      billingEndMs: billingInfo.endMs || 0,
      cardsCount: cardsSet.size,
      cardChecks,
      matched,
      parsedCrCount: rawCrRows.length,
      parsedCrTotal,
      expectedCrTotal: expectedSummary.pembayaranCr,
      crDiff,
      parsedDbCount: rawDbRows.length,
      parsedDbTotal,
      expectedDbTotal: expectedDbWithFees,
      expectedPembelanjaan: expectedSummary.pembelanjaan,
      expectedBiayaAdmBunga: feeTotal,
      dbDiff,
      actualExpenseCount: actualExpenseRows.length,
      actualExpenseTotal: actualExpenseRows.reduce((s, r) => s + r.amount, 0),
      actualRefundCount: actualRefundRows.length,
      actualRefundTotal: actualRefundRows.reduce((s, r) => s + r.amount, 0),
      excludedCicilanCount: cicilanRows.length,
      excludedCicilanTotal: cicilanRows.reduce((s, r) => s + r.amount, 0),
      excludedReversalCount: reversalRows.length,
      excludedReversalTotal: reversalRows.reduce((s, r) => s + r.amount, 0),
      excludedCcCount: paymentRows.length,
      excludedCcTotal: paymentRows.reduce((s, r) => s + r.amount, 0),
      tagihanBaru: expectedSummary.tagihanBaru,
      sisaCicilan: expectedSummary.sisaCicilan
    };
  }

  return {
    statementType: "BCA_CC",
    billingInfo,
    cards: Array.from(cardsSet),
    rows,
    skippedPages: [],
    reconciliation
  };
}
