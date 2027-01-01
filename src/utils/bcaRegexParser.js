import { buildWibMs, generateTxRefNo } from "./formatters.js";

export function suggestInitialCategory(desc, type, accountSettings = null) {
  const d = String(desc || "").toLowerCase();
  const rdnAcc = String(accountSettings?.rdn_account_no || "").replace(/\D/g, "");
  const hasRdnAcc = Boolean(rdnAcc && d.replace(/[\s-]/g, "").includes(rdnAcc));
  if (type === 1) {
    if (/bunga|dividen|kupon/.test(d)) return 2;
    if (/artax|gaji|payroll|salary|pybca/.test(d)) return 3;
    if (hasRdnAcc || /withdraw rdn|stockbit|bibit/.test(d)) return 6;
    if (/refund|reimburse|kor trn|kr otomatis|tali asih|uang duka/.test(d)) return 7;
    return 41;
  }
  if (/kost|kos\b|cuan bersama/.test(d)) return 33;
  if (/biaya transfer|biaya bi-fast|biaya bunga|bunga cicilan|biaya konversi|biaya adm|biaya txn|biaya kartu|meterai|bea meterai|iuran tahunan|annual fee|\bpajak\b/.test(d)) return 27;
  if (/bca card|kartu kredit/.test(d)) return 46;
  // Broad macro-categories: kopi/cafe -> Makanan & Minuman (25), langganan digital -> Hiburan (21)
  if (/apotek|halodoc|obat|oxy|klinik|\brs\s|rumah sakit|kimia farma/.test(d)) return 24;
  if (/kfc|hokben|solaria|mcd|pempek|roti|resto|cafe|warung|warkop|depot|seblak|bakso|ayam|gepre|suteki|doner|pawon|coffee|starbucks|fore|verte|ultra coffee|green grind|yoohoo|sederhana|sego|angsle|kebab|bubur|stmj|penyetan|lalapan|ramen|shopeefood|gofood|grabfood|si mbok|osteria|kedai|kapo|jus |kopitiam|padang|sate|mie |tahu tek|gorengan|kantin|sushi|ice cream|ote ote|burger|kopi|sin cia po|nonabi|leko|kajat|seafood|\bfood\b/.test(d)) return 25;
  if (/barbershop|salon|skincare|mitch & elle|parfum/.test(d)) return 45;
  if (/laundry|cuci|clean|larusso|uniqlo|h&m|zara/.test(d)) return 30;
  if (/bengkel|servis|oli motor|tambal ban/.test(d)) return 26;
  if (/agoda|airbnb|tiket\.com|klook|hotel|reddoorz|pesawat|garuda|airasia|citilink/.test(d)) return 47;
  if (/spbu|pertamina|bensin|grab|gojek|gocar|bus|kereta|kai|parkir|flazz|beam|tol|cititrans/.test(d)) return 38;
  if (/telkomsel|tsel|xl-|xl |paket data|pulsa|mytelkomsel|byu/.test(d)) return 37;
  if (/pln|listrik|pdam|indihome|spaylater|wifi|internet/.test(d)) return 35;
  if (/erafone|eraspace|ibox|elektronik|charger|stop kontak|rice cooker/.test(d)) return 18;
  if (/pasta gigi|sabun|shampo|listerine|tisu|deterjen|rak sepatu|keranjang/.test(d)) return 44;
  if (/gym|fitness|padel|badminton|futsal/.test(d)) return 22;
  if (/spotify|hbomax|hbo|netflix|youtube|icloud|google one|chatgpt|claude|canva|goers|hawai|game|gaming|xxi|cgv|atlas|photobooth|aquarium/.test(d)) return 21;
  if (/indomaret|\bidm\b|\bfmi\b|alfamart|alfagift|hypermart|tokopedia|shopee|ikea|aeon|blibli|go-pay|gopay|shopeepay|\bdana\b|ovo|gramedia|florist|sembako|toko|outlet|monetapay|majoo/.test(d)) return 15;
  if (hasRdnAcc || /bibit|stockbit|rdn|bareksa|poket valas/.test(d)) return 42;
  return 39;
}

export function isCreditCardPaymentText(rawText) {
  const s = String(rawText || "").toLowerCase();
  if (!s) return false;
  // Never falsely exclude Debit Card purchases
  if (/\bkartu\s+debit\b/.test(s)) return false;
  return (
    /\bkartu\s*kredit(?:\/pl)?\b/.test(s) ||
    /\bbca\s*card\b/.test(s) ||
    /\bcredit\s*card\s*(?:bill|payment|pay)\b/.test(s) ||
    /\b(?:pelunasan|bayar|byr|pembayaran|tagihan|autodebet)\s+(?:tagihan\s+)?(?:kartu\s*kredit|cc)\b/.test(s) ||
    /\btransfer\s+(?:ke\s+)?(?:kartu\s*kredit|cc\s*bca)\b/.test(s) ||
    /\bpembayaran\s*[-–]\s*terima\s*kasih\b/.test(s) ||
    /\bpayment\s*[-–]\s*thank\s*you\b/.test(s) ||
    /\bcc\s*payment\b/.test(s)
  );
}

const BCA_ID_MONTHS = {
  JANUARI: 1, JANUARY: 1, FEBRUARI: 2, FEBRUARY: 2, MARET: 3, MARCH: 3,
  APRIL: 4, MEI: 5, MAY: 5, JUNI: 6, JUNE: 6, JULI: 7, JULY: 7,
  AGUSTUS: 8, AUGUST: 8, SEPTEMBER: 9, OKTOBER: 10, OCTOBER: 10,
  NOVEMBER: 11, DESEMBER: 12, DECEMBER: 12
};

function detectStatementPeriodInfo(text) {
  const s = String(text || "");
  const m = s.match(/PERIODE\s*[:\-]?\s*([A-Z]+)\s+(20\d{2})/i);
  if (m) {
    const mon = BCA_ID_MONTHS[m[1].toUpperCase()];
    const year = parseInt(m[2], 10);
    if (mon && year) {
      const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate();
      const endMs = new Date(
        `${year}-${String(mon).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}T23:59:59+07:00`
      ).getTime();
      const label = `${m[1].charAt(0).toUpperCase()}${m[1].slice(1).toLowerCase()} ${year}`;
      const ymStr = `${year}-${String(mon).padStart(2, "0")}`;
      const startMs = new Date(`${ymStr}-01T00:00:00+07:00`).getTime();
      return { year, month: mon, ym: ymStr, label, startMs, endMs };
    }
  }
  const ym = s.match(/\b(202\d)\b/);
  return {
    year: ym ? parseInt(ym[1], 10) : new Date(Date.now() + 7 * 3600 * 1000).getUTCFullYear(),
    month: null,
    ym: "",
    label: "",
    startMs: 0,
    endMs: 0
  };
}

function detectYearFromText(text) {
  return detectStatementPeriodInfo(text).year;
}

function parseBcaAmount(str) {
  const cleaned = String(str || "").replace(/,/g, "").trim();
  const num = parseFloat(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

/**
 * Extract valid BCA currency column tokens from a transaction header line.
 * - Matches comma-grouped amounts with 2 decimals: 1,900,000.00 | 50,000.00 | 4,500.00
 * - Matches sub-1000 amounts with 2 decimals: 166.69 | 500.00 | 0.00
 * - IGNORES ungrouped 4+ digit reference numbers inside KETERANGAN (e.g. 1900000.00, 50000.00, 00000.00KAPO, HKD39.00)
 */
function extractHeadCurrencyTokens(restLine) {
  const matches = [];
  const strictRe =
    /(?:^|[\s|])(\d{1,3}(?:,\d{3})+\.\d{2}|[1-9]\d{0,2}\.\d{2}|0\.\d{2})(?=$|[\s|])/g;
  let m;
  while ((m = strictRe.exec(restLine)) !== null) {
    matches.push({ raw: m[1], value: parseBcaAmount(m[1]), index: m.index });
  }
  if (matches.length > 0) return matches;

  // Fallback for manually pasted lines without decimals
  const fallbackRe = /(?:^|[\s|])(\d{1,3}(?:,\d{3})+|\d{3,})(?=$|[\s|])/g;
  const fb = [];
  while ((m = fallbackRe.exec(restLine)) !== null) {
    const raw = m[1];
    if (/^\d{4}$/.test(raw) && raw.startsWith("0")) continue;
    if (/^\d{10,}$/.test(raw)) continue;
    fb.push({ raw, value: parseBcaAmount(raw), index: m.index });
  }
  return fb;
}

/**
 * Extract embedded actual transaction date (e.g. "TANGGAL :14/10", "TGL: 10/10", "TARIKAN ATM 02/10")
 * so H+1 posting delays still match Gmail notifications on the exact transaction day.
 */
function extractEmbeddedTxDate(headText, extraLines, postingYear, postingMonth) {
  const combined = [headText || "", ...(extraLines || [])].join("  ");
  const m =
    combined.match(/\b(?:TANGGAL|TGL)\s*:\s*(\d{1,2})\/(\d{1,2})\b/i) ||
    combined.match(/\bTARIKAN\s+ATM\s+(\d{1,2})\/(\d{1,2})\b/i);
  if (!m) return null;

  const d = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10) - 1;
  if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;

  // Handle Dec -> Jan year rollover cleanly
  let yr = postingYear;
  if (postingMonth === 0 && mo === 11) yr = postingYear - 1;
  return buildWibMs(yr, mo + 1, d, 12, 0, 0);
}

/**
 * Extract unique trace/reference code from BCA continuation lines (e.g. Flazz "001746716 980597")
 */
function extractBankTraceCode(headText, extraLines) {
  const extras = extraLines || [];
  for (const raw of extras) {
    const l = String(raw || "").trim();
    // Flazz trace line: "001746716 980597"
    const flazz = l.match(/^\d{9}\s+(\d{6})$/);
    if (flazz) return `FLZ${flazz[1]}`;
  }
  // E-banking WSID / trace ref
  const wsid = String(headText || "").match(/\bWSID(\d{8,})\b/i);
  if (wsid) return `WS${wsid[1]}`;
  return "";
}

function buildCleanBcaDescription(headWithoutAmounts, extraLines, txType = 0, accountSettings = null) {
  const rawJoined = [headWithoutAmounts || "", ...(extraLines || [])].join("  ");
  const isBiFastFee = /^BI-FAST/i.test(String(headWithoutAmounts || "").trim()) && /BIAYA/i.test(String(headWithoutAmounts || ""));
  const rdnAcc = String(accountSettings?.rdn_account_no || "").replace(/\D/g, "");

  // 1. Transfer ke / dari RDN Stockbit (dari SETTINGS.rdn_account_no, kata kunci Stockbit, atau CR "WD BCA" / "WD RDN")
  if (
    !isBiFastFee &&
    ((rdnAcc && rawJoined.replace(/[\s-]/g, "").includes(rdnAcc)) ||
      (txType === 1 && /\bwd\s*(?:bca|rdn)\b/i.test(rawJoined)) ||
      (/\bstockbit\b/i.test(rawJoined) &&
        !/\b(dividen|dividend|kupon|bunga|interest|bibit|reksa\s*dana)\b/i.test(rawJoined)))
  ) {
    return txType === 1 ? "Withdraw RDN Stockbit" : "Deposit RDN Stockbit";
  }

  // 2. Top-up Bibit via BCA Virtual Account Midtrans (33339... / PT MIDTRANS / BIBIT.ID)
  if (
    !isBiFastFee &&
    txType === 0 &&
    (/\bbibit(?:\.id)?\b/i.test(rawJoined) || (/\b33339\d{5,}\b/.test(rawJoined) && /midtrans/i.test(rawJoined)))
  ) {
    return "Topup Bibit.id";
  }

  const parts = [];

  const head = String(headWithoutAmounts || "")
    .replace(/\b(DB|CR)\b/gi, " ")
    .replace(/\b\d{4}\/(?:FTSCY|FTFVA|PYBCA|FTMCA)\/WS\d+\b/gi, " ")
    .replace(/\b\d{1,2}\/\d{1,2}\s+WSID\d+\b/gi, " ")
    .replace(/\b\d{4}\s+WSID\d+\b/gi, " ")
    .replace(/\bWSID[:\s]?[A-Z0-9]+\b/gi, " ")
    .replace(/\bTGL\s*:\s*\d{1,2}\/\d{1,2}\b/gi, " ")
    .replace(/\bTANGGAL\s*:\s*\d{1,2}\/\d{1,2}\b/gi, " ")
    .replace(/\b0\d{3}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const cleanedExtras = [];
  for (const rawLine of extraLines || []) {
    let l = String(rawLine || "").trim();
    if (!l || l === "-") continue;

    // Strip embedded date prefix on continuation line (e.g. "TANGGAL :14/10  70001/GO-PAY TOPUP")
    l = l.replace(/\bTANGGAL\s*:\s*\d{1,2}\/\d{1,2}\b/gi, " ").trim();
    if (!l || l === "-") continue;

    // Strip QRIS leading zeros prefix like "00000.00APOTEK KIM" -> "APOTEK KIM"
    l = l.replace(/^0{4,6}\.\d{2}\s*/i, "");
    // Strip VA prefix like "70001/GO-PAY TOPUP" -> "GO-PAY TOPUP"
    l = l.replace(/^\d{5}\//, "");
    // Strip transfer reference codes
    l = l.replace(/\b\d{4}\/(?:FTSCY|FTFVA|PYBCA|FTMCA)\/WS\d+\b/gi, " ");

    // Skip pure noise lines
    if (/^\d+(?:\.\d{2})?$/.test(l)) continue;
    if (/^\d{1,2}\/\d{1,2}$/.test(l)) continue;
    if (/^QR\s*\d+$/i.test(l)) continue;
    if (/^\d{3}$/.test(l)) continue;
    if (/^MYBCA$/i.test(l)) continue;
    if (/^(?:0|5|9)\d{9,}$/.test(l.replace(/\s+/g, ""))) continue;
    if (/^\d{4}\s+/.test(l) && /PLN|BCA CARD/i.test(l)) {
      l = l.replace(/^\d{4}\s+/, "");
    }
    l = l.replace(/\s+/g, " ").trim();
    if (l && l !== "-") cleanedExtras.push(l);
  }

  if (cleanedExtras.length > 0) {
    if (/^BI-FAST/i.test(head) && /BIAYA/i.test(head)) {
      parts.push("Biaya BI-FAST", ...cleanedExtras);
    } else if (/^FLAZZ BCA/i.test(head)) {
      parts.push("Topup Flazz BCA");
    } else if (/^TARIKAN ATM/i.test(head)) {
      parts.push("Tarikan ATM");
    } else if (/^KARTU DEBIT/i.test(head)) {
      const m = head.replace(/^KARTU DEBIT\s*/i, "").trim();
      if (m) parts.push(m);
      parts.push(...cleanedExtras);
    } else if (/^KR OTOMATIS/i.test(head)) {
      parts.push("Refund", ...cleanedExtras);
    } else if (/^KARTU KREDIT/i.test(head)) {
      parts.push("Pelunasan Kartu Kredit", ...cleanedExtras);
    } else if (
      /^(TRSF E-BANKING|TRANSAKSI DEBIT|BYR VIA E-BANKING|BI-FAST)/i.test(head)
    ) {
      parts.push(...cleanedExtras);
    } else {
      if (head) parts.push(head);
      parts.push(...cleanedExtras);
    }
  } else {
    if (/^TRSF E-BANKING/i.test(head) && /PYBCA/i.test(headWithoutAmounts)) {
      parts.push("Transfer Masuk Payroll / PYBCA");
    } else if (/^FLAZZ BCA/i.test(head)) {
      parts.push("Topup Flazz BCA");
    } else if (/^TARIKAN ATM/i.test(head)) {
      parts.push("Tarikan ATM");
    } else {
      parts.push(
        head
          .replace(/^(TRSF E-BANKING|TRANSAKSI DEBIT|BI-FAST)\s*/i, "")
          .trim() || head
      );
    }
  }

  const ownerFull = String(accountSettings?.owner_name || "").trim().toUpperCase();
  const filtered =
    parts.length > 1 && ownerFull
      ? parts.filter((p) => String(p || "").trim().toUpperCase() !== ownerFull)
      : parts;

  return filtered.join(" - ").replace(/\s+/g, " ").trim() || "Mutasi BCA";
}

/**
 * Precision BCA Parser returning rows + reconciliation summary + skipped non-IDR pages.
 */
export function parseBcaStatementDetailed(text, accountSettings = null) {
  const fullText = String(text || "");
  const periodInfo = detectStatementPeriodInfo(fullText);
  const detectedYear = periodInfo.year;

  const hasPageMarkers = /---\s*HALAMAN\s+\d+\s*---/.test(fullText);
  const rawPages = hasPageMarkers
    ? fullText
        .split(/---\s*HALAMAN\s+\d+\s*---/)
        .map((p) => p.trim())
        .filter(Boolean)
    : [fullText];

  const rows = [];
  const skippedPages = [];
  const refCounter = new Map();
  let runningBalance = null;
  const expectedSummary = {
    crTotal: null,
    crCount: null,
    dbTotal: null,
    dbCount: null,
    saldoAwal: null,
    saldoAkhir: null
  };

  rawPages.forEach((pageText, idx) => {
    const pageNum = idx + 1;
    const curMatch = pageText.match(/MATA\s+UANG\s*[:\s|]*([A-Z]{3})/i);
    const currency = curMatch ? curMatch[1].toUpperCase() : "IDR";
    if (currency !== "IDR") {
      skippedPages.push({ page: pageNum, currency, reason: `Poket Valas (${currency})` });
      return;
    }

    const lines = pageText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    // Match ONLY the real table header "TANGGAL  KETERANGAN ...", NEVER "TANGGAL :14/10"
    const hasTableHeader = lines.some((l) => /^TANGGAL\s+KETERANGAN\b/i.test(l));
    let inTable = !hasTableHeader;
    let currentTx = null;

    const flushCurrent = () => {
      if (!currentTx) return;

      let finalType = currentTx.type;
      const headTrim = String(currentTx.headWithoutAmounts || "").trim();
      const hasHeaderDb = /\bDB\b/i.test(headTrim);
      const hasHeaderCr =
        /\bCR\b/i.test(headTrim) ||
        /^(?:BUNGA|KR\s+OTOMATIS|SETORAN\s+TUNAI)\b/i.test(headTrim);
      if (hasHeaderDb) finalType = 0;
      else if (hasHeaderCr) finalType = 1;
      if (runningBalance !== null && currentTx.saldo !== null) {
        const diffIfCr = Math.abs(runningBalance + currentTx.amount - currentTx.saldo);
        const diffIfDb = Math.abs(runningBalance - currentTx.amount - currentTx.saldo);
        if (diffIfCr < 0.05 && diffIfDb > 1) finalType = 1;
        else if (diffIfDb < 0.05 && diffIfCr > 1) finalType = 0;
      }

      if (currentTx.saldo !== null) {
        runningBalance = currentTx.saldo;
      } else if (runningBalance !== null) {
        runningBalance =
          finalType === 1
            ? Math.round((runningBalance + currentTx.amount) * 100) / 100
            : Math.round((runningBalance - currentTx.amount) * 100) / 100;
      }

      const cleanedDesc = buildCleanBcaDescription(
        currentTx.headWithoutAmounts,
        currentTx.extra,
        finalType,
        accountSettings
      );
      const epochMs = buildWibMs(currentTx.year, currentTx.month + 1, currentTx.day, 12, 0, 0);
      const actualDateMs = extractEmbeddedTxDate(
        currentTx.headWithoutAmounts,
        currentTx.extra,
        currentTx.year,
        currentTx.month
      );
      const traceCode = extractBankTraceCode(currentTx.headWithoutAmounts, currentTx.extra);

      // Build deterministic ref_no with trace code OR intra-day occurrence index
      // so 2 legitimate identical rows (e.g. 2x PYBCA Rp 2jt on 12/10) get distinct #1 & #2 refs
      const baseRef = generateTxRefNo("BCA", epochMs, finalType, currentTx.amount, cleanedDesc);
      const rawKey = traceCode ? `${baseRef}-${traceCode}` : baseRef;
      const seenCount = (refCounter.get(rawKey) || 0) + 1;
      refCounter.set(rawKey, seenCount);
      const finalRefNo = seenCount > 1 ? `${rawKey}-${seenCount}` : rawKey;

      const isCcPayment =
        isCreditCardPaymentText(currentTx.headWithoutAmounts) ||
        isCreditCardPaymentText(cleanedDesc);
      const isRdnWithdraw =
        finalType === 1 &&
        (/^Withdraw RDN Stockbit$/i.test(cleanedDesc) ||
          /\bwithdraw\s*rdn\b|\btarik\s*dana\s*rdn\b|\bpencairan\s*rdn\b/i.test(cleanedDesc) ||
          (/\bstockbit\b/i.test(cleanedDesc) &&
            !/\b(dividen|dividend|kupon|bunga|interest|bibit|reksa\s*dana)\b/i.test(cleanedDesc)));

      rows.push({
        date: epochMs,
        actual_date: actualDateMs || epochMs,
        type: finalType,
        id_category: suggestInitialCategory(cleanedDesc, finalType, accountSettings),
        desc: cleanedDesc,
        amount: currentTx.amount,
        source: "BCA Import",
        ref_no: finalRefNo,
        is_cc_payment: isCcPayment,
        is_rdn_withdraw: isRdnWithdraw
      });

      currentTx = null;
    };

    for (const line of lines) {
      const mAwal = line.match(/^SALDO\s+AWAL\s*[:\s|]+([\d,]+\.\d{2})/i);
      if (mAwal) {
        expectedSummary.saldoAwal = parseBcaAmount(mAwal[1]);
        continue;
      }
      const mAkhir = line.match(/^SALDO\s+AKHIR\s*[:\s|]+([\d,]+\.\d{2})/i);
      if (mAkhir) {
        flushCurrent();
        inTable = false;
        expectedSummary.saldoAkhir = parseBcaAmount(mAkhir[1]);
        continue;
      }
      const mCr = line.match(/^MUTASI\s+CR\s*[:\s|]+([\d,]+\.\d{2})(?:\s+(\d+))?/i);
      if (mCr) {
        flushCurrent();
        inTable = false;
        expectedSummary.crTotal = parseBcaAmount(mCr[1]);
        if (mCr[2]) expectedSummary.crCount = parseInt(mCr[2], 10);
        continue;
      }
      const mDb = line.match(/^MUTASI\s+DB\s*[:\s|]+([\d,]+\.\d{2})(?:\s+(\d+))?/i);
      if (mDb) {
        flushCurrent();
        inTable = false;
        expectedSummary.dbTotal = parseBcaAmount(mDb[1]);
        if (mDb[2]) expectedSummary.dbCount = parseInt(mDb[2], 10);
        continue;
      }

      if (/^TANGGAL\s+KETERANGAN\b/i.test(line)) {
        inTable = true;
        continue;
      }
      if (/^(Bersambung ke halaman|CATATAN:|•|Apabila nasabah|BCA berhak)/i.test(line)) {
        flushCurrent();
        inTable = false;
        continue;
      }

      const dateMatch = line.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s+(.+)$/);
      if (dateMatch) {
        const day = parseInt(dateMatch[1], 10);
        const month = parseInt(dateMatch[2], 10) - 1;
        let year = dateMatch[3] ? parseInt(dateMatch[3], 10) : detectedYear;
        if (year < 100) year += 2000;

        if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
          const rest = dateMatch[4];

          if (/^SALDO\s+AWAL\b/i.test(rest)) {
            const tokens = extractHeadCurrencyTokens(rest);
            if (tokens.length > 0 && runningBalance === null) {
              runningBalance = tokens[tokens.length - 1].value;
            }
            continue;
          }

          const tokens = extractHeadCurrencyTokens(rest);
          if (tokens.length > 0) {
            flushCurrent();
            inTable = true;

            const mutasiToken = tokens[0];
            const saldoToken = tokens.length >= 2 ? tokens[1] : null;

            const restTrim = String(rest || "").trim();
            const hasDbToken = /\bDB\b/i.test(restTrim);
            const hasExplicitCr =
              /\bCR\b/i.test(restTrim) ||
              /^(?:BUNGA|KR\s+OTOMATIS|SETORAN\s+TUNAI)\b/i.test(restTrim);
            const txType = hasDbToken ? 0 : hasExplicitCr ? 1 : 0;

            let headNoAmt = rest;
            for (const tk of tokens) {
              headNoAmt = headNoAmt.replace(tk.raw, " ");
            }

            currentTx = {
              day,
              month,
              year,
              type: txType,
              amount: mutasiToken.value,
              saldo: saldoToken ? saldoToken.value : null,
              headWithoutAmounts: headNoAmt,
              extra: []
            };
            continue;
          }
        }
      }

      if (currentTx && inTable) {
        currentTx.extra.push(line);
      }
    }

    flushCurrent();
  });

  const parsedCrList = rows.filter((r) => r.type === 1);
  const parsedDbList = rows.filter((r) => r.type === 0);
  const excludedCcList = rows.filter((r) => r.is_cc_payment);
  const excludedRdnWdList = rows.filter((r) => r.is_rdn_withdraw);
  const parsedCrTotal = Math.round(parsedCrList.reduce((a, b) => a + b.amount, 0) * 100) / 100;
  const parsedDbTotal = Math.round(parsedDbList.reduce((a, b) => a + b.amount, 0) * 100) / 100;
  const excludedCcTotal = Math.round(excludedCcList.reduce((a, b) => a + b.amount, 0) * 100) / 100;
  const excludedRdnWdTotal = Math.round(excludedRdnWdList.reduce((a, b) => a + b.amount, 0) * 100) / 100;

  let reconciliation = null;
  if (expectedSummary.crTotal !== null || expectedSummary.dbTotal !== null) {
    const crDiff =
      expectedSummary.crTotal !== null
        ? Math.round((parsedCrTotal - expectedSummary.crTotal) * 100) / 100
        : 0;
    const dbDiff =
      expectedSummary.dbTotal !== null
        ? Math.round((parsedDbTotal - expectedSummary.dbTotal) * 100) / 100
        : 0;
    reconciliation = {
      matched: Math.abs(crDiff) < 0.05 && Math.abs(dbDiff) < 0.05,
      parsedCrCount: parsedCrList.length,
      parsedCrTotal,
      expectedCrTotal: expectedSummary.crTotal,
      crDiff,
      parsedDbCount: parsedDbList.length,
      parsedDbTotal,
      expectedDbTotal: expectedSummary.dbTotal,
      dbDiff,
      excludedCcCount: excludedCcList.length,
      excludedCcTotal,
      excludedRdnWdCount: excludedRdnWdList.length,
      excludedRdnWdTotal,
      saldoAwal: expectedSummary.saldoAwal,
      saldoAkhir: expectedSummary.saldoAkhir,
      statementPeriodLabel: periodInfo.label,
      statementYm: periodInfo.ym || "",
      statementStartMs: periodInfo.startMs || 0,
      statementEndMs: periodInfo.endMs
    };
  }

  return {
    rows,
    skippedPages,
    reconciliation
  };
}

export function parseBcaLinesRegex(text, accountSettings = null) {
  return parseBcaStatementDetailed(text, accountSettings).rows;
}
