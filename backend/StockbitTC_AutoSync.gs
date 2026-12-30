/**
 * StockbitTC_AutoSync.gs (v3.0 — Unified Rifqi & Laura, Single-Truth Anchor Architecture)
 * Auto-Sync Trade Confirmation Stockbit (PDF) + Dividen + Penarikan Dana + Bibit (Beli, Unit Masuk, Jual)
 *
 * Arsitektur v3.0:
 * 1. Membaca bca_last4, rdn_account_no, dan anchor_soa_ym otomatis dari tab SETTINGS (nol fork Rifqi/Laura).
 * 2. Murni mencatat mutasi ke STOCK_TRANSACTIONS & rebuild portofolio live — TIDAK menulis ulang saldo
 *    berjalan ke CASH_POSITION (Single Source of Truth: CASH_ANCHORS + mutasi setelahnya).
 * 3. Tag "via RDN Wallet" pada pembelian Bibit & "-> RDN" pada pencairan Bibit otomatis dihitung oleh Anchor Engine.
 */

const TC_CONFIG = {
  GMAIL_QUERY: 'from:no-reply@stockbit.com subject:"Trade Confirmation" has:attachment',
  DIVIDEND_GMAIL_QUERY: 'from:no-reply@stockbit.com "Dividen Bersih" "Tanggal Pembayaran"',
  WITHDRAWAL_GMAIL_QUERY: 'from:no-reply@stockbit.com subject:"Penarikan Dana Berhasil"',
  BIBIT_GMAIL_QUERY: 'from:no-reply@bibit.id (subject:"Pembayaran Kamu Telah Berhasil" OR subject:"Pembayaran kamu sudah berhasil diterima" OR "Nominal Terverifikasi")',
  BIBIT_UNIT_SETTLED_GMAIL_QUERY: 'from:no-reply@bibit.id (subject:"Unit Reksa Dana Kamu Sudah Masuk" OR "Pembelian Reksa Dana")',
  BIBIT_SELL_GMAIL_QUERY: 'from:no-reply@bibit.id (subject:"Dana Kamu Sedang dalam Proses Pencairan" OR "Penjualan Reksa Dana")',
  DEFAULT_LOOKBACK_DAYS: 14,
  DIVIDEND_LOOKBACK_DAYS: 30,
  WITHDRAWAL_LOOKBACK_DAYS: 30,
  BIBIT_LOOKBACK_DAYS: 30,
  RECORD_DIVIDEND_TO_TRANSACT: false,
  SPREADSHEET_ID: ""
};

const BULAN_ID_TC = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

function withTcLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log("StockbitTC_AutoSync dilewati karena proses lain sedang berjalan.");
    return;
  }
  try {
    return fn();
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function rapikanDatabaseDanSyncLive() {
  return withTcLock_(function () {
    const ss = getTargetSpreadsheet_();
    const ownerCfg = getTcOwnerSettings_(ss);
    const props = PropertiesService.getScriptProperties();
    const savedAnchor = props.getProperty("LATEST_OFFICIAL_SOA_YM") || "";
    const activeAnchor = savedAnchor > ownerCfg.defaultAnchorSoaYm ? savedAnchor : ownerCfg.defaultAnchorSoaYm;
    props.setProperty("LATEST_OFFICIAL_SOA_YM", activeAnchor);

    repairAndDeduplicateStockTransactions_(ss);
    cleanAndDeduplicateStockPortfolio_(ss, activeAnchor);
    const res = syncStockbitTradeConfirmationsInternal_(ss, 45, true);
    const txReport = repairAndDeduplicateStockTransactions_(ss);
    rebuildLivePortfolioFromAnchor_(ss);

    if (typeof syncDailyStockPricesCore_ === "function") {
      syncDailyStockPricesCore_();
    } else if (typeof syncDailyStockPrices === "function") {
      syncDailyStockPrices();
    }

    Logger.log(
      `SELESAI! TC baru: ${res.inserted}, TC di-upgrade dari partial fill: ${res.upgraded}. ` +
      `STOCK_TRANSACTIONS: ${txReport.after} baris unik (tgl terbalik fixed: ${txReport.flippedFixed}, duplikat dibuang: ${txReport.dupsRemoved}).`
    );
  });
}

function perbaikiDanKunciPortofolioOktober2026() {
  rapikanDatabaseDanSyncLive();
}

function syncStockbitTradeConfirmations(lookbackDays) {
  return withTcLock_(function () {
    const days = Number(lookbackDays) || TC_CONFIG.DEFAULT_LOOKBACK_DAYS;
    const divDays = Number(lookbackDays) || TC_CONFIG.DIVIDEND_LOOKBACK_DAYS;
    const wdDays = Number(lookbackDays) || TC_CONFIG.WITHDRAWAL_LOOKBACK_DAYS;
    const bibitDays = Number(lookbackDays) || TC_CONFIG.BIBIT_LOOKBACK_DAYS;
    const ss = getTargetSpreadsheet_();

    const res = syncStockbitTradeConfirmationsInternal_(ss, days, false);
    const divRes = syncStockbitDividendsInternal_(ss, divDays, false);
    const wdRes = syncStockbitWithdrawalsInternal_(ss, wdDays, false);
    const bibitRes = syncBibitTransactionsInternal_(ss, bibitDays, false);
    const bibitUnitRes = syncBibitUnitSettledInternal_(ss, bibitDays, false);
    const bibitSellRes = syncBibitRedemptionsInternal_(ss, bibitDays, false);
    rebuildLivePortfolioFromAnchor_(ss);

    if (res.inserted > 0 || res.upgraded > 0) {
      if (typeof syncDailyStockPricesCore_ === "function") {
        syncDailyStockPricesCore_();
      } else if (typeof syncDailyStockPrices === "function") {
        syncDailyStockPrices();
      }
    }

    Logger.log(
      `Selesai sync Investasi. TC: +${res.inserted}/${res.upgraded}fix | ` +
      `Dividen: +${divRes.inserted} | Withdraw RDN: +${wdRes.inserted} | ` +
      `Bibit Beli: +${bibitRes.inserted} (Unit masuk: +${bibitUnitRes.inserted}/${bibitUnitRes.upgraded}fix) | ` +
      `Bibit Jual: +${bibitSellRes.inserted}.`
    );
  });
}

function syncStockbitWithdrawals(lookbackDays) {
  return withTcLock_(function () {
    const days = Number(lookbackDays) || TC_CONFIG.WITHDRAWAL_LOOKBACK_DAYS;
    const ss = getTargetSpreadsheet_();
    const res = syncStockbitWithdrawalsInternal_(ss, days, false);
    Logger.log(`Selesai sync Penarikan Dana Stockbit. Baru: ${res.inserted}.`);
  });
}

function syncBibitTransactions(lookbackDays) {
  return withTcLock_(function () {
    const days = Number(lookbackDays) || TC_CONFIG.BIBIT_LOOKBACK_DAYS;
    const ss = getTargetSpreadsheet_();
    const payRes = syncBibitTransactionsInternal_(ss, days, false);
    const unitRes = syncBibitUnitSettledInternal_(ss, days, false);
    const sellRes = syncBibitRedemptionsInternal_(ss, days, false);
    rebuildLivePortfolioFromAnchor_(ss);
    Logger.log(`Selesai sync Bibit. Bayar: +${payRes.inserted} | Unit Masuk: +${unitRes.inserted}/${unitRes.upgraded}fix | Jual/Cair: +${sellRes.inserted}.`);
  });
}

/**
 * 1-Klik Perbaikan Aman (jalankan manual 1x dari toolbar Apps Script):
 * Memindai ulang email pembayaran Bibit 45 hari terakhir untuk menyuntikkan tag "via RDN Wallet"
 * ke baris STOCK_TRANSACTIONS yang sebelumnya kehilangan tag metode bayar, lalu menyinkronkan Cash RDN & Portofolio.
 */
function perbaikiTagBibitRdn(lookbackDays) {
  return withTcLock_(function () {
    const days = Number(lookbackDays) || 45;
    const ss = getTargetSpreadsheet_();
    const query = `${TC_CONFIG.BIBIT_GMAIL_QUERY} newer_than:${days}d`;
    const threads = GmailApp.search(query, 0, 100);
    const messages = [];
    threads.forEach(th => th.getMessages().forEach(m => messages.push(m)));
    messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

    let upgraded = 0;
    let inserted = 0;
    messages.forEach(msg => {
      const order = parseBibitConfirmationEmail_(msg);
      if (!order || order.totalAmount <= 0 || !order.funds.length) return;
      order.funds.forEach(f => {
        const st = upsertBibitFundPurchaseSafe_(ss, order, f);
        if (st === "UPGRADED") upgraded++;
        else if (st === "INSERTED") inserted++;
      });
    });

    const unitRes = syncBibitUnitSettledInternal_(ss, days, false);
    rebuildLivePortfolioFromAnchor_(ss);
    Logger.log(
      `SELESAI perbaikiTagBibitRdn (${days}h)! Tag diperbaiki: ${upgraded} | Baru: ${inserted} | Unit Masuk: +${unitRes.inserted}/${unitRes.upgraded}fix.`
    );
  });
}

/**
 * Entry point khusus untuk sinkronisasi email Dividen Tunai Stockbit (bisa di-Run manual atau dijadwalkan).
 * Sudah otomatis ikut terpanggil juga oleh syncStockbitTradeConfirmations().
 */
function syncStockbitDividends(lookbackDays) {
  return withTcLock_(function () {
    const days = Number(lookbackDays) || TC_CONFIG.DIVIDEND_LOOKBACK_DAYS;
    const ss = getTargetSpreadsheet_();
    const res = syncStockbitDividendsInternal_(ss, days, false);
    Logger.log(`Selesai sync Dividen Stockbit. Baru: ${res.inserted}, Upgrade: ${res.upgraded}.`);
  });
}

function syncStockbitTradeConfirmationsInternal_(ss, days, forceRescanMessages) {
  const logSheet = getOrCreateSheet_(ss, "EMAIL_LOG", [
    "message_id", "ref_no", "tx_id", "desc / note", "amount", "imported_at"
  ]);
  const processedMsgIds = getExistingColumnSet_(logSheet, 0);

  const query = `${TC_CONFIG.GMAIL_QUERY} newer_than:${days}d`;
  const threads = GmailApp.search(query, 0, 100);

  const messages = [];
  threads.forEach(th => {
    th.getMessages().forEach(msg => {
      if (forceRescanMessages || !processedMsgIds.has(msg.getId())) {
        messages.push(msg);
      }
    });
  });
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  let inserted = 0;
  let upgraded = 0;

  messages.forEach(msg => {
    const msgId = msg.getId();
    const attachments = msg.getAttachments({ includeInlineImages: false, includeAttachments: true });
    const tcPdf = attachments.find(att => /\.pdf$/i.test(att.getName()) && /^TC_/i.test(att.getName()))
      || attachments.find(att => /\.pdf$/i.test(att.getName()));

    if (!tcPdf) return;

    try {
      const pdfText = extractPdfTextViaDrive_(tcPdf);
      const parsed = parseStockbitTradeConfirmation_(pdfText);
      const trades = parsed.trades;

      if (!trades.length) {
        if (!processedMsgIds.has(msgId)) {
          appendEmailLog_(logSheet, msgId, "", "", "TC Stockbit: tidak ada baris transaksi", 0);
          processedMsgIds.add(msgId);
        }
        return;
      }

      if (!parsed.reconciled) {
        Logger.log(
          `PERINGATAN REKONSILIASI [${msg.getSubject()}]: Total Value PDF (Buy ${parsed.pdfBuyVal} / Sell ${parsed.pdfSellVal}) ` +
          `berbeda dengan hasil parse (Buy ${parsed.parsedBuyVal} / Sell ${parsed.parsedSellVal}).`
        );
      }

      const touchedRefs = [];
      let totalAmt = 0;

      trades.forEach(tr => {
        const status = upsertStockTransactionSafe_(ss, tr);
        if (status === "INSERTED") {
          inserted++;
          touchedRefs.push(tr.ref);
          totalAmt += tr.net;
        } else if (status === "UPGRADED") {
          upgraded++;
          touchedRefs.push(tr.ref + "(fix)");
          totalAmt += tr.net;
        }
      });

      const summaryNote = touchedRefs.length
        ? `TC Stockbit (${trades[0].dateStr}): ${trades.map(t => `${t.side} ${t.symbol} ${t.lot} lot${t.fills > 1 ? ` [${t.fills} fills]` : ""}`).join(", ")}`
        : `TC Stockbit (${trades[0].dateStr}): sudah sinkron`;

      if (!processedMsgIds.has(msgId) && (parsed.reconciled || touchedRefs.length > 0)) {
        appendEmailLog_(logSheet, msgId, touchedRefs.join(","), "STOCK_TC", summaryNote, Math.round(totalAmt));
        processedMsgIds.add(msgId);
      }
      Logger.log("Diproses: " + summaryNote);
    } catch (err) {
      const errMsg = String((err && err.message) || err).slice(0, 180);
      Logger.log(`Gagal memproses TC [${msg.getSubject()}]: ${errMsg}`);
      if (!processedMsgIds.has(msgId)) {
        const attempts = getEmailRetryCount_(logSheet, msgId) + 1;
        if (attempts >= 3) {
          appendEmailLog_(logSheet, msgId, "", "STOCK_TC", `skipped (tc_ocr_max_retries ${attempts}/3: ${errMsg})`, 0);
          processedMsgIds.add(msgId);
        } else {
          appendEmailLog_(logSheet, msgId, "", "STOCK_TC", `error: TC OCR/parse gagal (${attempts}/3): ${errMsg}`, 0);
        }
      }
    }
  });

  return { inserted, upgraded };
}

function parseStockbitTradeConfirmation_(text) {
  const fullText = String(text || "");
  const mDate = fullText.match(/Transaction\s+Date[\s:]+(\d{2}\/\d{2}\/\d{4})/i);
  if (!mDate) {
    return { trades: [], reconciled: true, pdfBuyVal: 0, pdfSellVal: 0, parsedBuyVal: 0, parsedSellVal: 0 };
  }

  const dateStr = mDate[1];
  const [dd, mm, yyyy] = dateStr.split("/").map(n => parseInt(n, 10));
  const periodStr = `${BULAN_ID_TC[mm - 1]} ${yyyy}`;
  const periodTs = new Date(`${yyyy}-${String(mm).padStart(2, "0")}-01T00:00:00+07:00`).getTime();

  const numDecPat = "(?:\\d{1,3}(?:[,.]\\d{3})+|\\d+)\\.\\d{2}";
  const costRe = new RegExp(`Total\\s+Cost[\\s:]+(${numDecPat})\\s+(${numDecPat})`, "i");
  const valRe = new RegExp(`Total\\s+Value[\\s:]+(${numDecPat})\\s+(${numDecPat})`, "i");

  const mCost = fullText.match(costRe);
  const totalCostBuy = mCost ? parseTcNumber_(mCost[1]) : 0;
  const totalCostSell = mCost ? parseTcNumber_(mCost[2]) : 0;

  const mVal = fullText.match(valRe);
  const pdfBuyVal = mVal ? parseTcNumber_(mVal[1]) : 0;
  const pdfSellVal = mVal ? parseTcNumber_(mVal[2]) : 0;

  let sec = fullText;
  const mStart = fullText.match(/REF\s*#/i);
  if (mStart) sec = sec.slice(mStart.index + mStart[0].length);
  const mEnd = sec.match(/(Your\s+RDN\s+Details|Total\s+Value)/i);
  if (mEnd) sec = sec.slice(0, mEnd.index);

  const rowRe = new RegExp(
    `\\b(\\d{6,8})\\s+(RG|NG|TN|UH)\\s+([A-Z]{4})\\b(?:(?!\\b\\d{6,8}\\s+(?:RG|NG|TN|UH)\\b)[\\s\\S])*?\\s+([\\d,.]+)\\s+(${numDecPat})\\s+(${numDecPat})\\s+(${numDecPat})\\s+(${numDecPat})`,
    "g"
  );

  const grouped = {};
  const order = [];
  let m;

  while ((m = rowRe.exec(sec)) !== null) {
    const ref = m[1];
    const board = m[2];
    const symbol = m[3];
    const lot = Math.round(parseTcNumber_(m[4]));
    const qty = Math.round(parseTcNumber_(m[5]));
    const buyGross = parseTcNumber_(m[7]);
    const sellGross = parseTcNumber_(m[8]);
    const side = buyGross > 0 ? "BUY" : "SELL";
    const gross = side === "BUY" ? buyGross : sellGross;
    if (qty <= 0 || gross <= 0) continue;

    const key = `${ref}|${board}|${symbol}|${side}`;
    if (!grouped[key]) {
      order.push(key);
      grouped[key] = {
        periodStr, periodTs, dateStr, ref, board, symbol, side,
        lot: 0, qty: 0, gross: 0, price: 0, net: 0, fills: 0
      };
    }
    const g = grouped[key];
    g.lot += lot;
    g.qty += qty;
    g.gross = round2_(g.gross + gross);
    g.fills += 1;
  }

  const trades = order.map(k => grouped[k]);
  const parsedBuyVal = round2_(trades.filter(t => t.side === "BUY").reduce((a, b) => a + b.gross, 0));
  const parsedSellVal = round2_(trades.filter(t => t.side === "SELL").reduce((a, b) => a + b.gross, 0));

  trades.forEach(t => {
    t.price = Math.round((t.gross / t.qty) * 10000) / 10000;
    if (t.side === "BUY") {
      t.net = (totalCostBuy > 0 && parsedBuyVal > 0)
        ? round2_(totalCostBuy * (t.gross / parsedBuyVal))
        : round2_(t.gross * 1.0015);
    } else {
      t.net = (totalCostSell > 0 && parsedSellVal > 0)
        ? round2_(totalCostSell * (t.gross / parsedSellVal))
        : round2_(t.gross * 0.9975);
    }
  });

  const buyOk = pdfBuyVal > 0 ? Math.abs(parsedBuyVal - pdfBuyVal) < 2 : true;
  const sellOk = pdfSellVal > 0 ? Math.abs(parsedSellVal - pdfSellVal) < 2 : true;

  return { trades, reconciled: buyOk && sellOk, pdfBuyVal, pdfSellVal, parsedBuyVal, parsedSellVal };
}

function upsertStockTransactionSafe_(ss, tr) {
  const sheet = getOrCreateSheet_(ss, "STOCK_TRANSACTIONS", [
    "period_str", "date_str", "category", "description", "amount"
  ]);

  const category = tr.side === "BUY" ? "Beli" : "Jual";
  const priceFmt = tr.price % 1 === 0 ? tr.price.toFixed(2) : String(round2_(tr.price));
  const desc = `${category} saham ${tr.symbol} — ${tr.qty.toLocaleString("en-US")} lembar @ Rp ${priceFmt} (TC Ref: ${tr.ref})`;

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const existing = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (let i = 0; i < existing.length; i++) {
      const exDate = formatDateCellToDmy_(existing[i][1]);
      const exCat = String(existing[i][2] || "").trim();
      const exDesc = String(existing[i][3] || "");
      const exAmt = Number(existing[i][4]) || 0;

      const exRefM = exDesc.match(/(?:TC\s+|SOA\s+)?Ref:\s*([A-Z0-9_-]+)/i);
      const exRef = exRefM ? exRefM[1].toUpperCase() : "";
      const trRefUpper = String(tr.ref || "").toUpperCase();
      const sameRef = Boolean(trRefUpper && exDesc.toUpperCase().indexOf(trRefUpper) !== -1 && exDesc.indexOf(tr.symbol) !== -1);
      const distinctRefs = Boolean(trRefUpper && exRef && exRef !== trRefUpper);
      const sameSem = !distinctRefs && exDate === tr.dateStr && exCat === category && exDesc.indexOf(tr.symbol) !== -1 && Math.abs(exAmt - tr.net) < 2;

      if (sameRef) {
        if (Math.abs(exAmt - tr.net) >= 2 || exDesc.indexOf("TC Ref:") === -1) {
          const rowNum = i + 2;
          sheet.getRange(rowNum, 1, 1, 2).setNumberFormat("@");
          sheet.getRange(rowNum, 1, 1, 5).setValues([[tr.periodStr, tr.dateStr, category, desc, tr.net]]);
          return "UPGRADED";
        }
        return "SKIPPED";
      }

      if (sameSem) return "SKIPPED";
    }
  }

  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 1, 1, 2).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, 5).setValues([[tr.periodStr, tr.dateStr, category, desc, tr.net]]);
  return "INSERTED";
}

function repairAndDeduplicateStockTransactions_(ss) {
  const sheet = ss.getSheetByName("STOCK_TRANSACTIONS");
  if (!sheet || sheet.getLastRow() < 2) {
    return { before: 0, after: 0, flippedFixed: 0, dupsRemoved: 0 };
  }

  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), 5);
  const rawValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  let flippedFixed = 0;
  const normalized = [];

  rawValues.forEach((r, idx) => {
    const pKey = canonicalPeriodKeyTc_(r[0]);
    const cat = String(r[2] || "").trim();
    const desc = String(r[3] || "").trim();
    const amt = Number(r[4]) || 0;
    if (!desc && !cat && !amt) return;

    let dStr = formatDateCellToDmy_(r[1]);

    if (/^20\d{2}-\d{2}$/.test(pKey)) {
      const [pY, pM] = pKey.split("-").map(n => parseInt(n, 10));
      const mD = dStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (mD) {
        const dd = parseInt(mD[1], 10), mm = parseInt(mD[2], 10), yy = parseInt(mD[3], 10);
        // Only fix Sheets MM/DD swaps when it isn't a normal cross-month T+2 boundary
        const isAdjacentNextMonth = (pM === 12 ? mm === 1 : mm === pM + 1) && dd <= 3;
        if (yy === pY && mm !== pM && dd === pM && mm >= 1 && mm <= 12 && !isAdjacentNextMonth) {
          dStr = `${String(mm).padStart(2, "0")}/${String(dd).padStart(2, "0")}/${yy}`;
          flippedFixed++;
        }
      }
    }

    const finalPKey = /^20\d{2}-\d{2}$/.test(pKey) ? pKey : dmyToYm_(dStr);
    const pLabel = /^20\d{2}-\d{2}$/.test(finalPKey) ? formatYmToFullLabel_(finalPKey) : String(r[0] || "").trim();

    const isTc = /\bTC\s+Ref:|\[TC\]/i.test(desc);
    const refM = desc.match(/(?:TC\s+|SOA\s+)?Ref:\s*(\d{5,8})/i);
    const ref = refM ? refM[1] : "";
    const symM = desc.match(/(?:saham|Dividend|Bond\s+Interest|IPO)\s+([A-Z0-9]{4,6})\b/i);
    const sym = symM ? symM[1].toUpperCase() : "";

    normalized.push({ pLabel, dStr, ts: dmyToTs_(dStr), cat, desc, amt, isTc, ref, sym, origIdx: idx, extraCols: r.slice(5) });
  });

  const orderedForDedup = normalized.slice().sort((a, b) => {
    if (a.isTc !== b.isTc) return a.isTc ? -1 : 1;
    const aHasSym = Boolean(a.sym && a.sym !== "SAHAM");
    const bHasSym = Boolean(b.sym && b.sym !== "SAHAM");
    if (aHasSym !== bHasSym) return aHasSym ? -1 : 1;
    if (a.amt !== b.amt) return b.amt - a.amt;
    return a.origIdx - b.origIdx;
  });

  const seenRefs = new Set();
  const seenSigs = new Set();
  const uniqueRows = [];

  orderedForDedup.forEach(item => {
    const isTrade = /^(Beli|BUY|Jual|SELL)$/i.test(item.cat);
    if (isTrade && item.ref) {
      const rk = `${item.dStr}|${item.ref}|${item.sym}`;
      if (seenRefs.has(rk)) return;
      seenRefs.add(rk);
    }

    const isDiv = /dividen/i.test(item.cat) || /\bDividend\s+[A-Z]{4}\b/i.test(item.desc);
    const sig = isTrade && item.sym
      ? `TRD|${item.dStr}|${item.cat.toLowerCase()}|${item.sym}|${item.ref || "NOREF"}|${Math.round(item.amt)}`
      : isDiv
        ? `DIV|${item.dStr}|${item.sym || "GEN"}|${Math.round(item.amt)}`
        : `OTH|${item.dStr}|${item.cat.toLowerCase()}|${item.desc.toLowerCase()}|${Math.round(item.amt)}`;

    if (seenSigs.has(sig)) return;
    seenSigs.add(sig);
    uniqueRows.push(item);
  });

  uniqueRows.sort((a, b) => (a.ts - b.ts) || (a.origIdx - b.origIdx));

  const outMatrix = uniqueRows.map(u => [u.pLabel, u.dStr, u.cat, u.desc, u.amt].concat(u.extraCols || []));
  tcWriteRowsSafely_(sheet, outMatrix, 5, [1, 2], lastRow, lastCol);

  return { before: rawValues.length, after: outMatrix.length, flippedFixed, dupsRemoved: rawValues.length - outMatrix.length };
}

function tcWriteRowsSafely_(sheet, rows, minCols, textCols, oldLastRow, oldLastCol) {
  const prevLastRow = typeof oldLastRow === "number" ? oldLastRow : sheet.getLastRow();
  const prevLastCol = Math.max(typeof oldLastCol === "number" ? oldLastCol : sheet.getLastColumn(), minCols);
  let writeCols = minCols;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].length > writeCols) writeCols = rows[i].length;
  }
  const normalized = rows.map(r => {
    if (r.length >= writeCols) return r.slice(0, writeCols);
    return r.concat(new Array(writeCols - r.length).fill(""));
  });
  if (normalized.length > 0) {
    (textCols || []).forEach(c => {
      sheet.getRange(2, c, normalized.length, 1).setNumberFormat("@");
    });
    sheet.getRange(2, 1, normalized.length, writeCols).setValues(normalized);
  }
  if (prevLastRow - 1 > normalized.length) {
    const clearStart = 2 + normalized.length;
    const clearCount = (prevLastRow - 1) - normalized.length;
    sheet.getRange(clearStart, 1, clearCount, Math.max(prevLastCol, writeCols)).clearContent();
  }
}

function getEmailRetryCount_(logSheet, msgId) {
  const lastRow = logSheet.getLastRow();
  if (lastRow < 2) return 0;
  const target = String(msgId || "").trim();
  if (!target) return 0;
  const vals = logSheet.getRange(2, 1, lastRow - 1, 4).getValues();
  let count = 0;
  for (let i = 0; i < vals.length; i++) {
    if (String(vals[i][0] || "").trim() === target && /^error:/i.test(String(vals[i][3] || ""))) {
      count++;
    }
  }
  return count;
}

function cleanAndDeduplicateStockPortfolio_(ss, anchorYm) {
  const headers = [
    "period_str", "timestamp", "symbol", "qty", "avg_price", "last_price",
    "buy_value", "market_value", "unrealized_rp", "unrealized_pct",
    "total_modal", "total_aset", "total_unrealized_rp", "equity_nab"
  ];
  const sheet = ss.getSheetByName("STOCK_PORTFOLIO");
  if (!sheet || sheet.getLastRow() < 2) return;

  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), headers.length);
  const allRows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

  const dedupMap = {};
  const dedupOrder = [];

  allRows.forEach(row => {
    const rawPeriod = String(row[0] || "");
    const pKey = canonicalPeriodKeyTc_(rawPeriod);
    const sym = String(row[2] || "").toUpperCase().trim();
    if (!pKey || !sym || sym === "IDR") return;

    const isMf = sym.startsWith("RD:") || sym.startsWith("MF:");
    const isLive = /\(live\)/i.test(rawPeriod);

    if (isLive) return;
    if (!isMf && anchorYm && pKey > anchorYm) return;

    const cleanPeriodLabel = /^20\d{2}-\d{2}$/.test(pKey) ? formatYmToFullLabel_(pKey) : rawPeriod;
    const cleanRow = row.slice(0, lastCol);
    cleanRow[0] = cleanPeriodLabel;

    const uKey = pKey + "::" + sym;
    if (!dedupMap[uKey]) dedupOrder.push(uKey);
    dedupMap[uKey] = cleanRow;
  });

  const cleaned = dedupOrder.map(k => dedupMap[k]);
  tcWriteRowsSafely_(sheet, cleaned, headers.length, [1], lastRow, lastCol);
}

function isBondSymbolTc_(sym) {
  const s = String(sym || "").toUpperCase().trim();
  if (s.startsWith("OBL:") || s.startsWith("SBN:")) return true;
  return /^(FR|PBS|ORI|SR|ST|SBR)\d{2,4}$/.test(s);
}

function rebuildLivePortfolioFromAnchor_(ss) {
  const headers = [
    "period_str", "timestamp", "symbol", "qty", "avg_price", "last_price",
    "buy_value", "market_value", "unrealized_rp", "unrealized_pct",
    "total_modal", "total_aset", "total_unrealized_rp", "equity_nab"
  ];
  const portSheet = getOrCreateSheet_(ss, "STOCK_PORTFOLIO", headers);
  const txSheet = ss.getSheetByName("STOCK_TRANSACTIONS");
  if (portSheet.getLastRow() < 2 || !txSheet || txSheet.getLastRow() < 2) return;

  const props = PropertiesService.getScriptProperties();
  const anchorYm = props.getProperty("LATEST_OFFICIAL_SOA_YM") || getTcOwnerSettings_(ss).defaultAnchorSoaYm;
  const cachedLivePrices = readLivePricesCache_(ss);

  const lastPortRow = portSheet.getLastRow();
  const lastPortCol = Math.max(portSheet.getLastColumn(), headers.length);
  const allPortRows = portSheet.getRange(2, 1, lastPortRow - 1, lastPortCol).getValues();

  const holdingsMap = {};
  const preservedRows = [];
  let latestMfYm = "";
  const mfByYm = {};

  allPortRows.forEach(row => {
    const rawPeriod = String(row[0] || "");
    const pKey = canonicalPeriodKeyTc_(rawPeriod);
    const sym = String(row[2] || "").toUpperCase().trim();
    if (!pKey || !sym || sym === "IDR") return;

    const isMf = sym.startsWith("RD:") || sym.startsWith("MF:");
    const isLive = /\(live\)/i.test(rawPeriod);

    if (isLive || (!isMf && pKey > anchorYm)) return;
    preservedRows.push(row);

    if (isMf) {
      if (/^20\d{2}-\d{2}$/.test(pKey)) {
        if (!mfByYm[pKey]) mfByYm[pKey] = {};
        mfByYm[pKey][sym] = row.slice(0, headers.length);
        if (pKey > latestMfYm) latestMfYm = pKey;
      }
    } else if (pKey === anchorYm) {
      holdingsMap[sym] = {
        symbol: sym,
        qty: Number(row[3]) || 0,
        avg_price: Number(row[4]) || 0,
        last_price: Number(row[5]) || 0,
        buy_value: Number(row[6]) || 0,
        market_value: Number(row[7]) || 0
      };
    }
  });

  const hasAnchorRow = Object.keys(holdingsMap).length > 0 || Boolean(latestMfYm);
  const txValues = txSheet.getRange(2, 1, txSheet.getLastRow() - 1, 5).getValues();
  if (!hasAnchorRow && txValues.length === 0) {
    Logger.log(`Anchor SOA ${anchorYm} tidak ditemukan di STOCK_PORTFOLIO.`);
    return;
  }
  const postAnchorTrades = [];
  const seenRefs = new Set();
  const seenSigs = new Set();

  txValues.forEach(r => {
    const pKey = canonicalPeriodKeyTc_(r[0]);
    let dStr = formatDateCellToDmy_(r[1]);

    if (/^20\d{2}-\d{2}$/.test(pKey)) {
      const [pY, pM] = pKey.split("-").map(n => parseInt(n, 10));
      const mD = dStr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      if (mD) {
        const dd = parseInt(mD[1], 10), mm = parseInt(mD[2], 10), yy = parseInt(mD[3], 10);
        const isAdjacentNextMonth = (pM === 12 ? mm === 1 : mm === pM + 1) && dd <= 3;
        if (yy === pY && mm !== pM && dd === pM && mm >= 1 && mm <= 12 && !isAdjacentNextMonth) {
          dStr = `${String(mm).padStart(2, "0")}/${String(dd).padStart(2, "0")}/${yy}`;
        }
      }
    }

    const txYm = dmyToYm_(dStr) || pKey;
    if (!txYm || txYm <= anchorYm) return;

    const cat = String(r[2] || "").trim();
    const desc = String(r[3] || "").trim();
    const amount = Number(r[4]) || 0;
    if (/^(Beli|Jual|Redeem)\s+Obligasi$/i.test(cat)) {
      const mb = desc.match(/^(?:BUY|SELL|Bond\s+Redemption)\s+([A-Z0-9]+)\s+([\d,.]+)/i);
      if (mb) {
        const bCode = "OBL:" + mb[1].toUpperCase();
        const bUnit = parseTcNumber_(mb[2]);
        const isBuyB = /^Beli/i.test(cat);
        if (bUnit > 0) {
          postAnchorTrades.push({
            dStr, txYm, ts: dmyToTs_(dStr), side: isBuyB ? "BUY" : "SELL", symbol: bCode,
            isBond: true, qty: bUnit, price: 0, gross: amount, net: amount
          });
        }
      }
      return;
    }
    if (!/^(Beli|BUY|Jual|SELL)$/i.test(cat)) return;

    const m = desc.match(/^(Beli|Jual)\s+saham\s+([A-Z]{4})\s*[—\-–]\s*([\d,]+)\s*lembar\s*@\s*Rp\.?\s*([\d,.]+)/i);
    if (!m) return;

    const side = m[1].toLowerCase() === "beli" ? "BUY" : "SELL";
    const sym = m[2].toUpperCase();
    const qty = Math.round(parseTcNumber_(m[3]));
    const price = parseTcNumber_(m[4]);
    const refM = desc.match(/(?:TC\s+|SOA\s+)?Ref:\s*(\d{5,8})/i);
    const ref = refM ? refM[1] : "";

    if (ref) {
      const rk = dStr + "|" + ref + "|" + sym;
      if (seenRefs.has(rk)) return;
      seenRefs.add(rk);
    }
    const sig = dStr + "|" + side + "|" + sym + "|" + (ref || "NOREF") + "|" + qty + "|" + Math.round(amount);
    if (seenSigs.has(sig)) return;
    seenSigs.add(sig);

    postAnchorTrades.push({
      dStr, txYm, ts: dmyToTs_(dStr), side, symbol: sym,
      qty, price, gross: qty * price, net: amount > 0 ? amount : qty * price
    });
  });

  postAnchorTrades.sort((a, b) => a.ts - b.ts);
  const nowYm = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM");
  let liveYm = nowYm > anchorYm ? nowYm : anchorYm;

  postAnchorTrades.forEach(tr => {
    if (tr.txYm > liveYm) liveYm = tr.txYm;
    const h = holdingsMap[tr.symbol];

    if (tr.side === "BUY") {
      if (h) {
        const newQty = h.qty + tr.qty;
        const newBuyVal = Math.round(h.buy_value + tr.net);
        h.qty = newQty;
        h.buy_value = newBuyVal;
        if (tr.isBond) {
          h.market_value = Math.round((h.market_value || 0) + tr.net);
        } else {
          h.avg_price = round2_(newBuyVal / newQty);
          h.last_price = tr.price;
        }
      } else {
        const buyVal = Math.round(tr.net);
        holdingsMap[tr.symbol] = {
          symbol: tr.symbol, qty: tr.qty,
          avg_price: tr.isBond ? 100 : round2_(buyVal / tr.qty),
          last_price: tr.isBond ? 100 : tr.price,
          buy_value: buyVal,
          market_value: tr.isBond ? buyVal : Math.round(tr.qty * tr.price)
        };
      }
    } else if (tr.side === "SELL" && h) {
      const newQty = h.qty - tr.qty;
      if (newQty <= 0) delete holdingsMap[tr.symbol];
      else {
        const ratio = h.qty > 0 ? newQty / h.qty : 0;
        h.qty = newQty;
        if (tr.isBond) {
          h.buy_value = Math.round(h.buy_value * ratio);
          h.market_value = Math.round(h.market_value * ratio);
        } else {
          h.buy_value = Math.round(newQty * h.avg_price);
          h.last_price = tr.price;
        }
      }
    }
  });

  if (liveYm <= anchorYm) return;

  const [ly, lm] = liveYm.split("-").map(n => parseInt(n, 10));
  const livePeriodLabel = `${BULAN_ID_TC[lm - 1]} ${ly} (Live)`;
  const liveTs = new Date(`${ly}-${String(lm).padStart(2, "0")}-01T00:00:00+07:00`).getTime();

  const liveList = Object.values(holdingsMap).filter(h => h.qty > 0);
  liveList.forEach(h => {
    if (isBondSymbolTc_(h.symbol)) {
      if (!(h.market_value > 0)) {
        h.market_value = h.buy_value > 0 ? h.buy_value : Math.round(h.qty * h.last_price);
      }
      return;
    }
    if (cachedLivePrices[h.symbol] > 0) h.last_price = cachedLivePrices[h.symbol];
    h.market_value = Math.round(h.qty * h.last_price);
  });

  const totalModal = liveList.reduce((acc, h) => acc + h.buy_value, 0);
  const totalAset = liveList.reduce((acc, h) => acc + h.market_value, 0);
  const totalUnreal = totalAset - totalModal;

  const liveRows = liveList.map(h => {
    const unRp = h.market_value - h.buy_value;
    const unPct = h.buy_value > 0 ? round2_((unRp / h.buy_value) * 100) : 0;
    return [
      livePeriodLabel, liveTs, h.symbol, h.qty, h.avg_price, h.last_price,
      h.buy_value, h.market_value, unRp, unPct,
      totalModal, totalAset, totalUnreal, totalAset
    ];
  });

  // Carry-forward Reksa Dana Bibit dari SOA Bibit terakhir + replay pembelian Bibit baru setelahnya
  const mfAnchorYm = latestMfYm || anchorYm;
  const liveMfMap = {};
  if (latestMfYm && mfByYm[latestMfYm]) {
    Object.keys(mfByYm[latestMfYm]).forEach(symKey => {
      const r = mfByYm[latestMfYm][symKey];
      liveMfMap[symKey.toUpperCase()] = {
        symbol: String(r[2] || symKey),
        qty: Number(r[3]) || 0,
        avg_price: Number(r[4]) || 0,
        last_price: Number(r[5]) || 0,
        buy_value: Number(r[6]) || 0,
        market_value: Number(r[7]) || 0
      };
    });
  }

  // Replay post-SOA Bibit Buy & Sell rows chronologically (mendukung unit & NAV akurat dari email Unit Masuk / Pencairan)
  const seenBibitRefs = new Set();
  const postSoaMfEvents = [];

  txValues.forEach((r, idx) => {
    const cat = String(r[2] || "").trim();
    const isBuyMf = /^Beli\s+Reksa\s+Dana$/i.test(cat);
    const isSellMf = /^Jual\s+Reksa\s+Dana$/i.test(cat);
    if (!isBuyMf && !isSellMf) return;

    const pKey = canonicalPeriodKeyTc_(r[0]);
    const dStr = formatDateCellToDmy_(r[1]);
    const txYm = dmyToYm_(dStr) || pKey;
    if (!txYm || (mfAnchorYm && txYm <= mfAnchorYm)) return;

    const desc = String(r[3] || "").trim();
    const amt = Number(r[4]) || 0;
    if (amt <= 0) return;

    const nameM = desc.match(/(?:Beli|Jual)\s+RD:\s*(.+?)(?:\s+[—\-–]\s+[\d,.]+\s*unit|\s+via\s+|\s*->\s*|\s*\(Bibit\s+Ref:|$)/i);
    const rawFundName = nameM ? nameM[1].trim() : "";
    const fundName = normalizeBibitFundName_(rawFundName);
    if (!fundName) return;

    const refM = desc.match(/Bibit\s+Ref:\s*([A-Z0-9_-]+)/i);
    if (refM) {
      const rk = (isBuyMf ? "B|" : "S|") + refM[1].toUpperCase() + "|" + fundName.toUpperCase();
      if (seenBibitRefs.has(rk)) return;
      seenBibitRefs.add(rk);
    }

    const unitM = desc.match(/[—\-–]\s*([\d,.]+)\s*unit(?:\s*@\s*Rp\.?\s*([\d,.]+))?/i);
    const exactUnits = unitM ? parseBibitUnitNum_(unitM[1]) : 0;
    const exactNav = unitM && unitM[2] ? parseDividendNum_(unitM[2]) : (exactUnits > 0 ? round4_(amt / exactUnits) : 0);

    postSoaMfEvents.push({
      ts: dmyToTs_(dStr),
      idx,
      side: isBuyMf ? "BUY" : "SELL",
      fundName,
      amt,
      exactUnits,
      exactNav
    });
  });

  postSoaMfEvents.sort((a, b) => (a.ts - b.ts) || (a.idx - b.idx));

  postSoaMfEvents.forEach(ev => {
    const cleanTarget = normalizeBibitFundKey_(ev.fundName);
    const targetSym = ("RD:" + ev.fundName).toUpperCase();
    let matchedKey = Object.keys(liveMfMap).find(k => normalizeBibitFundKey_(k) === cleanTarget);

    if (ev.side === "BUY") {
      if (matchedKey) {
        const mf = liveMfMap[matchedKey];
        const fallbackNav = mf.last_price > 0 ? mf.last_price : (mf.avg_price > 0 ? mf.avg_price : 0);
        const addUnits = ev.exactUnits > 0 ? ev.exactUnits : (fallbackNav > 0 ? round4_(ev.amt / fallbackNav) : 0);
        mf.qty = round4_(mf.qty + addUnits);
        mf.buy_value = Math.round(mf.buy_value + ev.amt);
        if (ev.exactNav > 0) {
          mf.last_price = round2_(ev.exactNav);
          mf.market_value = mf.qty > 0 ? Math.round(mf.qty * ev.exactNav) : Math.round(mf.market_value + ev.amt);
        } else {
          mf.market_value = Math.round(mf.market_value + ev.amt);
        }
        if (mf.qty > 0) mf.avg_price = round2_(mf.buy_value / mf.qty);
      } else {
        const qty = ev.exactUnits > 0 ? ev.exactUnits : 0;
        const nav = ev.exactNav > 0 ? round2_(ev.exactNav) : (qty > 0 ? round2_(ev.amt / qty) : 0);
        liveMfMap[targetSym] = {
          symbol: "RD:" + ev.fundName,
          qty: qty,
          avg_price: nav,
          last_price: nav,
          buy_value: Math.round(ev.amt),
          market_value: Math.round(ev.amt)
        };
      }
    } else if (ev.side === "SELL" && matchedKey) {
      const mf = liveMfMap[matchedKey];
      const fallbackNav = ev.exactNav > 0 ? ev.exactNav : (mf.last_price > 0 ? mf.last_price : mf.avg_price);
      const sellUnits = ev.exactUnits > 0 ? ev.exactUnits : (fallbackNav > 0 ? round4_(ev.amt / fallbackNav) : 0);
      const newQty = round4_(mf.qty - sellUnits);

      if (newQty <= 0.001) {
        delete liveMfMap[matchedKey];
      } else {
        mf.qty = newQty;
        if (mf.avg_price > 0) {
          mf.buy_value = Math.max(0, Math.round(newQty * mf.avg_price));
        } else {
          mf.buy_value = Math.max(0, Math.round(mf.buy_value - ev.amt));
        }
        if (ev.exactNav > 0) {
          mf.last_price = round2_(ev.exactNav);
        }
        const activeNav = ev.exactNav > 0 ? ev.exactNav : mf.last_price;
        mf.market_value = activeNav > 0 ? Math.round(newQty * activeNav) : Math.max(0, Math.round(mf.market_value - ev.amt));
      }
    }
  });

  if (Object.keys(liveMfMap).length > 0 && (!latestMfYm || latestMfYm < liveYm)) {
    Object.values(liveMfMap).forEach(mf => {
      if (mf.market_value <= 0 && mf.qty <= 0) return;
      const unRp = Math.round(mf.market_value - mf.buy_value);
      const unPct = mf.buy_value > 0 ? round2_((unRp / mf.buy_value) * 100) : 0;
      liveRows.push([
        livePeriodLabel, liveTs, mf.symbol, mf.qty, mf.avg_price, mf.last_price,
        mf.buy_value, mf.market_value, unRp, unPct, 0, 0, 0, 0
      ]);
    });
  }

  const merged = preservedRows.concat(liveRows);
  tcWriteRowsSafely_(portSheet, merged, headers.length, [1], lastPortRow, lastPortCol);
  Logger.log(`Rebuild ${livePeriodLabel}: SOA ${anchorYm} + ${postAnchorTrades.length} invoice TC -> ${liveList.length} saham (Rp ${totalAset.toLocaleString("id-ID")}) + RD.`);
}

function readLivePricesCache_(ss) {
  const map = {};
  const sheet = ss.getSheetByName("LIVE_PRICES");
  if (!sheet || sheet.getLastRow() < 2) return map;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach(r => {
    const sym = String(r[0] || "").toUpperCase().trim();
    const price = Number(r[1]) || 0;
    if (sym && price > 0) map[sym] = price;
  });
  return map;
}

function getTargetSpreadsheet_() {
  if (TC_CONFIG.SPREADSHEET_ID) return SpreadsheetApp.openById(TC_CONFIG.SPREADSHEET_ID);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty("SPREADSHEET_ID");
  if (savedId) return SpreadsheetApp.openById(savedId);
  const names = ["DB_Keuangan_Rifqi", "DB_Keuangan_Laura"];
  for (let i = 0; i < names.length; i++) {
    const files = DriveApp.getFilesByName(names[i]);
    if (files.hasNext()) {
      const id = files.next().getId();
      props.setProperty("SPREADSHEET_ID", id);
      return SpreadsheetApp.openById(id);
    }
  }
  throw new Error("Spreadsheet database tidak ditemukan. Isi Script Property SPREADSHEET_ID.");
}

function getTcOwnerSettings_(ss) {
  const cfg = typeof readSettings_ === "function" ? readSettings_(ss) : {};
  const name = ss ? String(ss.getName() || "").toLowerCase() : "";
  const isLaura = name.indexOf("laura") !== -1;
  const rdnAcc = String(cfg.rdn_account_no || (isLaura ? "6037280153" : "4994633351")).replace(/\D/g, "");
  return {
    ownBcaLast4: String(cfg.bca_last4 || (isLaura ? "" : "2578")).replace(/\D/g, ""),
    rdnLast4: rdnAcc.length >= 4 ? rdnAcc.slice(-4) : (isLaura ? "0153" : "3351"),
    defaultAnchorSoaYm: String(cfg.anchor_soa_ym || (isLaura ? "2026-11" : "2026-10")).trim()
  };
}

function extractPdfTextViaDrive_(pdfBlob) {
  let tempFileId = null;
  try {
    if (typeof Drive === "undefined" || !Drive.Files) {
      throw new Error("Drive API belum diaktifkan. Buka menu Services (+) lalu tambahkan Drive API.");
    }
    const resource = { name: "TEMP_TC_" + Date.now(), mimeType: MimeType.GOOGLE_DOCS };
    let created;
    if (typeof Drive.Files.create === "function") {
      created = Drive.Files.create(resource, pdfBlob);
    } else if (typeof Drive.Files.insert === "function") {
      created = Drive.Files.insert({ title: resource.name, mimeType: MimeType.GOOGLE_DOCS }, pdfBlob, { ocr: true });
    } else {
      throw new Error("Metode Drive.Files tidak dikenali.");
    }
    tempFileId = created.id;
    return DocumentApp.openById(tempFileId).getBody().getText();
  } finally {
    if (tempFileId) {
      try { DriveApp.getFileById(tempFileId).setTrashed(true); } catch (_) {}
    }
  }
}

function getOrCreateSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) { sheet = ss.insertSheet(name); sheet.appendRow(headers); }
  return sheet;
}

function getExistingColumnSet_(sheet, colIdx) {
  const set = new Set();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return set;
  sheet.getRange(2, colIdx + 1, lastRow - 1, 1).getValues().forEach(r => {
    const val = String(r[0] || "").trim();
    if (val) set.add(val);
  });
  return set;
}

function appendEmailLog_(logSheet, msgId, refNo, txId, note, amount) {
  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy");
  const nextRow = logSheet.getLastRow() + 1;
  logSheet.getRange(nextRow, 6).setNumberFormat("@");
  logSheet.getRange(nextRow, 1, 1, 6).setValues([[msgId, refNo, txId, note, amount, nowStr]]);
}

function parseTcNumber_(str) {
  let s = String(str || "").trim();
  const dotParts = s.split(".");
  if (dotParts.length > 2) {
    s = dotParts.slice(0, -1).join("") + "." + dotParts[dotParts.length - 1];
  }
  s = s.replace(/,/g, "");
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function round2_(num) {
  return Math.round((Number(num) || 0) * 100) / 100;
}

function round4_(num) {
  return Math.round((Number(num) || 0) * 10000) / 10000;
}

function formatDateCellToDmy_(val) {
  if (val instanceof Date) return Utilities.formatDate(val, "Asia/Jakarta", "dd/MM/yyyy");
  const num = Number(val);
  if (isFinite(num) && num > 100000000000) return Utilities.formatDate(new Date(num), "Asia/Jakarta", "dd/MM/yyyy");
  const s = String(val || "").trim();
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) return `${String(dmy[1]).padStart(2, "0")}/${String(dmy[2]).padStart(2, "0")}/${dmy[3]}`;
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymd) return `${String(ymd[3]).padStart(2, "0")}/${String(ymd[2]).padStart(2, "0")}/${ymd[1]}`;
  return s;
}

function dmyToYm_(dmyStr) {
  const m = String(dmyStr || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return "";
  return `${m[3]}-${String(m[2]).padStart(2, "0")}`;
}

function dmyToTs_(dmyStr) {
  const m = String(dmyStr || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return 0;
  return new Date(`${m[3]}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}T12:00:00+07:00`).getTime();
}

function formatYmToFullLabel_(ym) {
  const parts = String(ym || "").split("-");
  if (parts.length !== 2) return ym;
  const idx = parseInt(parts[1], 10) - 1;
  return `${BULAN_ID_TC[idx] || parts[1]} ${parts[0]}`;
}

function canonicalPeriodKeyTc_(rawVal) {
  if (rawVal instanceof Date) return Utilities.formatDate(rawVal, "Asia/Jakarta", "yyyy-MM");
  const num = Number(rawVal);
  if (isFinite(num) && num > 100000000000) {
    return Utilities.formatDate(new Date(num), "Asia/Jakarta", "yyyy-MM");
  }
  const s = String(rawVal || "").trim().toLowerCase();
  const ym = s.match(/^(20\d{2})[-/](\d{1,2})/);
  if (ym) return `${ym[1]}-${String(parseInt(ym[2], 10)).padStart(2, "0")}`;
  const months = {
    januari: 1, january: 1, jan: 1, februari: 2, february: 2, feb: 2,
    maret: 3, march: 3, mar: 3, april: 4, apr: 4, mei: 5, may: 5,
    juni: 6, june: 6, jun: 6, juli: 7, july: 7, jul: 7,
    agustus: 8, august: 8, agu: 8, aug: 8, september: 9, sep: 9,
    oktober: 10, october: 10, okt: 10, oct: 10, november: 11, nov: 11,
    desember: 12, december: 12, des: 12, dec: 12
  };
  const yMatch = s.match(/(20\d{2})/);
  if (yMatch) {
    for (const k in months) {
      if (s.indexOf(k) !== -1) return `${yMatch[1]}-${String(months[k]).padStart(2, "0")}`;
    }
  }
  return s;
}


// ==================== AUTO-SYNC EMAIL DIVIDEN TUNAI STOCKBIT (v2.14.2) ====================
function syncStockbitDividendsInternal_(ss, days, forceRescanMessages) {
  const logSheet = getOrCreateSheet_(ss, "EMAIL_LOG", [
    "message_id", "ref_no", "tx_id", "desc / note", "amount", "imported_at"
  ]);
  const processedMsgIds = getExistingColumnSet_(logSheet, 0);

  const query = `${TC_CONFIG.DIVIDEND_GMAIL_QUERY} newer_than:${days}d`;
  const threads = GmailApp.search(query, 0, 100);

  const messages = [];
  threads.forEach(th => {
    th.getMessages().forEach(msg => {
      if (forceRescanMessages || !processedMsgIds.has(msg.getId())) {
        messages.push(msg);
      }
    });
  });
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  let inserted = 0;
  let upgraded = 0;

  messages.forEach(msg => {
    const msgId = msg.getId();
    try {
      const div = parseStockbitDividendEmail_(msg, ss);
      if (!div || div.netAmount <= 0) {
        if (!processedMsgIds.has(msgId)) {
          appendEmailLog_(logSheet, msgId, "", "", "skipped (dividen unparseable)", 0);
          processedMsgIds.add(msgId);
        }
        return;
      }

      const status = upsertStockDividendSafe_(ss, div);
      if (status === "INSERTED") inserted++;
      else if (status === "UPGRADED") upgraded++;

      // Opsional: catat juga ke TRANSACT Kategori #2 hanya jika TC_CONFIG.RECORD_DIVIDEND_TO_TRANSACT === true
      if (TC_CONFIG.RECORD_DIVIDEND_TO_TRANSACT && status === "INSERTED") {
        appendDividendToTransactIfEnabled_(ss, div);
      }

      if (!processedMsgIds.has(msgId)) {
        const refTag = `DIV_${div.isoDate.replace(/-/g, "")}_${div.symbol}_${Math.round(div.netAmount)}`;
        const note = `[DIV] ${div.symbol} (${div.qty.toLocaleString("en-US")} lbr @ Rp${div.dps}) [${status}]`;
        appendEmailLog_(logSheet, msgId, refTag, "", note, div.netAmount);
        processedMsgIds.add(msgId);
      }
    } catch (err) {
      Logger.log(`Gagal memproses email dividen (${msgId}): ${err.message}`);
    }
  });

  return { inserted, upgraded };
}

function parseStockbitDividendEmail_(msg, ss) {
  const subject = String(msg.getSubject() || "").trim();
  const plainBody = String(msg.getPlainBody() || "");
  const htmlBody = String(msg.getBody() || "");
  const fields = extractDividendFields_(htmlBody, plainBody);

  const rawDate = fields["tanggal pembayaran"] || fields["payment date"] || "";
  const rawType = fields["tipe"] || fields["type"] || "Dividen Tunai";
  const rawQty = fields["jumlah kepemilikan saham"] || fields["jumlah saham"] || fields["shares"] || "";
  const rawDps = fields["dividen per saham (rp)"] || fields["dividen per saham"] || fields["dividend per share"] || "";
  const rawGross = fields["nilai dividen (rp)"] || fields["nilai dividen"] || fields["gross dividend"] || "";
  const rawTax = fields["pajak dividen (rp)"] || fields["pajak dividen"] || fields["tax"] || "0";
  const rawNet = fields["dividen bersih"] || fields["dividen bersih (rp)"] || fields["net dividend"] || "";

  const qty = Math.round(parseDividendNum_(rawQty));
  const dps = round2_(parseDividendNum_(rawDps));
  const gross = round2_(parseDividendNum_(rawGross));
  const tax = round2_(parseDividendNum_(rawTax));
  let netAmount = round2_(parseDividendNum_(rawNet));
  if (netAmount <= 0 && gross > 0) {
    netAmount = round2_(Math.max(0, gross - tax));
  }
  if (netAmount <= 0) return null;

  const dateObj = parseDividendPayDate_(rawDate, msg.getDate());
  const dateStr = Utilities.formatDate(dateObj, "Asia/Jakarta", "dd/MM/yyyy");
  const isoDate = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM-dd");
  const ym = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM");
  const periodStr = formatYmToFullLabel_(ym);

  const symbol = extractDividendSymbol_(subject, fields, plainBody, qty, ss);

  return {
    symbol,
    typeLabel: rawType,
    qty,
    dps,
    gross,
    tax,
    netAmount,
    dateStr,
    isoDate,
    ym,
    periodStr,
    ts: dateObj.getTime()
  };
}

function extractDividendFields_(htmlBody, plainBody) {
  const map = {};

  // 1. Parse leaf HTML table rows (never span outer layout tables)
  if (htmlBody) {
    const trRe = /<tr[^>]*>((?:(?!<tr\b|<table\b)[\s\S])*?)<\/tr>/gi;
    let trM;
    while ((trM = trRe.exec(htmlBody)) !== null) {
      const cells = [];
      const tdRe = /<t[dh][^>]*>((?:(?!<t[dh]\b|<table\b)[\s\S])*?)<\/t[dh]>/gi;
      let tdM;
      while ((tdM = tdRe.exec(trM[1])) !== null) {
        const txt = tdM[1]
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/\s+/g, " ")
          .trim();
        if (txt && txt !== ":") cells.push(txt);
      }
      if (cells.length >= 2) {
        const k = cells[0].replace(/:$/, "").trim().toLowerCase();
        const v = cells.slice(1).join(" ").replace(/^:\s*/, "").trim();
        if (k && v && !map[k]) map[k] = v;
      }
    }
  }

  // 2. Parse Plain Text lines (Tab-separated, multi-space, colon-separated, or 2-line label/value)
  const lines = String(plainBody || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const knownLabels = [
    "tanggal pembayaran", "payment date", "tipe", "type",
    "kode saham", "saham", "emiten", "stock", "ticker",
    "jumlah kepemilikan saham", "jumlah saham",
    "dividen per saham (rp)", "dividen per saham",
    "nilai dividen (rp)", "nilai dividen",
    "pajak dividen (%)", "pajak dividen (rp)", "pajak dividen",
    "dividen bersih (rp)", "dividen bersih"
  ];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Tab or colon or 2+ spaces separator
    const sepM = line.match(/^([^\t:]+?)(?:\t+|\s*:\s*|\s{2,})(.+)$/);
    if (sepM) {
      const k = sepM[1].trim().toLowerCase();
      const v = sepM[2].replace(/^:\s*/, "").trim();
      if (k && v && !map[k]) map[k] = v;
      continue;
    }
    // Stacked 2-line format (label on line i, value on line i+1)
    const lowerLine = line.toLowerCase();
    if (knownLabels.indexOf(lowerLine) !== -1 && i + 1 < lines.length && !map[lowerLine]) {
      const nextVal = lines[i + 1].trim();
      if (knownLabels.indexOf(nextVal.toLowerCase()) === -1) {
        map[lowerLine] = nextVal;
      }
    }
  }

  return map;
}

function parseDividendNum_(raw) {
  let s = String(raw || "").replace(/Rp\.?|IDR|%/gi, "").trim();
  if (!s) return 0;
  // Format Stockbit email dividen: English comma thousands ("70,000", "2,030,000", "29.5")
  const hasComma = s.indexOf(",") !== -1;
  const hasDot = s.indexOf(".") !== -1;
  if (hasComma && hasDot) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (hasComma) {
    const parts = s.split(",");
    if (parts[parts.length - 1].length === 3) {
      s = s.replace(/,/g, "");
    } else {
      s = s.replace(",", ".");
    }
  } else if (hasDot) {
    const parts = s.split(".");
    if (parts.length > 2) {
      s = parts.slice(0, -1).join("") + "." + parts[parts.length - 1];
    }
  }
  const n = parseFloat(s.replace(/[^0-9.\-]/g, ""));
  return isFinite(n) ? n : 0;
}

function parseDividendPayDate_(rawDate, fallbackDate) {
  const s = String(rawDate || "").trim();
  const mIso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (mIso) {
    return new Date(`${mIso[1]}-${String(mIso[2]).padStart(2, "0")}-${String(mIso[3]).padStart(2, "0")}T12:00:00+07:00`);
  }
  const mDmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (mDmy) {
    return new Date(`${mDmy[3]}-${String(mDmy[2]).padStart(2, "0")}-${String(mDmy[1]).padStart(2, "0")}T12:00:00+07:00`);
  }
  const monthsMap = {
    januari: 1, january: 1, jan: 1, februari: 2, february: 2, feb: 2,
    maret: 3, march: 3, mar: 3, april: 4, apr: 4, mei: 5, may: 5,
    juni: 6, june: 6, jun: 6, juli: 7, july: 7, jul: 7,
    agustus: 8, august: 8, agu: 8, aug: 8, september: 9, sep: 9,
    oktober: 10, october: 10, okt: 10, oct: 10, november: 11, nov: 11,
    desember: 12, december: 12, des: 12, dec: 12
  };
  const mText = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})/);
  if (mText && monthsMap[mText[2].toLowerCase()]) {
    const mon = String(monthsMap[mText[2].toLowerCase()]).padStart(2, "0");
    return new Date(`${mText[3]}-${mon}-${String(mText[1]).padStart(2, "0")}T12:00:00+07:00`);
  }
  const fb = fallbackDate instanceof Date ? fallbackDate : new Date();
  const wibYmd = Utilities.formatDate(fb, "Asia/Jakarta", "yyyy-MM-dd");
  return new Date(`${wibYmd}T12:00:00+07:00`);
}

function extractDividendSymbol_(subject, fields, plainBody, qty, ss) {
  const stopWords = {
    KAMU: 1, ANDA: 1, KAMI: 1, DARI: 1, YANG: 1, PADA: 1, AKAN: 1, HARI: 1,
    DANA: 1, CASH: 1, INFO: 1, NOTE: 1, DEAR: 1, HALO: 1, AKUN: 1, SAAT: 1,
    TIPE: 1, ATAS: 1, OLEH: 1, BANK: 1, AUTO: 1, MAIL: 1, HTML: 1, HTTP: 1,
    KSEI: 1, RIFQ: 1, TUNA: 1, PAJA: 1, NILA: 1, BERS: 1, SBIT: 1, STOK: 1,
    DATE: 1, PAID: 1, FROM: 1, WITH: 1, YOUR: 1, THIS: 1, THAT: 1
  };

  // 1. Explicit field in email table (if present)
  const fieldSym = String(fields["kode saham"] || fields["saham"] || fields["emiten"] || fields["stock"] || fields["ticker"] || "").toUpperCase().trim();
  const mField = fieldSym.match(/\b([A-Z]{4})\b/);
  if (mField && !stopWords[mField[1]]) return mField[1];

  // 2. Targeted patterns in Subject (e.g. "Dividen Tunai POWR", "[DMAS] Dividen", "$BMRI")
  const subj = String(subject || "");
  const subjPatterns = [
    /\$([A-Z]{4})\b/,
    /\[([A-Z]{4})\]/,
    /\(([A-Z]{4})\)/,
    /Dividen(?:\s+Tunai)?\s+(?:Saham\s+)?[-:–]?\s*([A-Z]{4})\b/i,
    /Saham\s+([A-Z]{4})\b/i
  ];
  for (let i = 0; i < subjPatterns.length; i++) {
    const m = subj.match(subjPatterns[i]);
    if (m) {
      const cand = m[1].toUpperCase();
      if (!stopWords[cand]) return cand;
    }
  }
  // Standalone uppercase 4-letter ticker anywhere in Subject
  const subjUpperTokens = subj.match(/\b[A-Z]{4}\b/g) || [];
  for (let i = 0; i < subjUpperTokens.length; i++) {
    if (!stopWords[subjUpperTokens[i]]) return subjUpperTokens[i];
  }

  // 3. Targeted patterns in plainBody intro
  const bodyHead = String(plainBody || "").slice(0, 400);
  const bodyM =
    bodyHead.match(/\$([A-Z]{4})\b/) ||
    bodyHead.match(/Dividen(?:\s+Tunai)?\s+(?:Saham\s+)?([A-Z]{4})\b/i) ||
    bodyHead.match(/saham\s+([A-Z]{4})\b/i);
  if (bodyM && !stopWords[bodyM[1].toUpperCase()]) {
    return bodyM[1].toUpperCase();
  }

  // 4. Smart Portfolio Cross-Check: cari saham di STOCK_PORTFOLIO terbaru dengan qty persis sama (mis. 70,000 lembar)
  if (qty > 0 && ss) {
    const matched = inferSymbolFromPortfolioQty_(ss, qty);
    if (matched) return matched;
  }

  return "SAHAM";
}

function inferSymbolFromPortfolioQty_(ss, targetQty) {
  const sheet = ss.getSheetByName("STOCK_PORTFOLIO");
  if (!sheet || sheet.getLastRow() < 2) return "";
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  // Cari periode terbaru
  let latestYm = "";
  rows.forEach(r => {
    const ym = canonicalPeriodKeyTc_(r[0]);
    if (/^20\d{2}-\d{2}$/.test(ym) && ym > latestYm) latestYm = ym;
  });
  if (!latestYm) return "";

  const hits = [];
  rows.forEach(r => {
    if (canonicalPeriodKeyTc_(r[0]) !== latestYm) return;
    const sym = String(r[2] || "").toUpperCase().trim();
    const q = Math.round(Number(r[3]) || 0);
    if (/^[A-Z]{4}$/.test(sym) && q === Math.round(targetQty)) {
      if (hits.indexOf(sym) === -1) hits.push(sym);
    }
  });
  // Hanya kembalikan jika cocok unik 1 emiten (hindari salah tebak kalau ada 2 saham dengan qty sama persis)
  return hits.length === 1 ? hits[0] : "";
}

function upsertStockDividendSafe_(ss, div) {
  const sheet = getOrCreateSheet_(ss, "STOCK_TRANSACTIONS", [
    "period_str", "date_str", "category", "description", "amount"
  ]);

  const category = "Dividen";
  const dpsStr = div.dps % 1 === 0 ? String(Math.round(div.dps)) : String(div.dps);
  const desc = div.symbol !== "SAHAM"
    ? `Dividend ${div.symbol} — ${div.qty.toLocaleString("en-US")} lembar @ Rp ${dpsStr} (Dividen Email)`
    : `Dividen Tunai — ${div.qty.toLocaleString("en-US")} lembar @ Rp ${dpsStr} (Dividen Email)`;

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const existing = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (let i = 0; i < existing.length; i++) {
      const exDate = formatDateCellToDmy_(existing[i][1]);
      const exCat = String(existing[i][2] || "").trim();
      const exDesc = String(existing[i][3] || "");
      const exAmt = Number(existing[i][4]) || 0;

      const isExDiv = /dividen/i.test(exCat) || /\bDividend\b/i.test(exDesc);
      if (!isExDiv) continue;

      const sameDateAmt = exDate === div.dateStr && Math.abs(exAmt - div.netAmount) < 5;
      if (sameDateAmt) {
        // Jika baris lama belum punya kode emiten 4 huruf tapi hasil parse baru punya -> upgrade deskripsi
        const exHasSym = /\bDividend\s+[A-Z]{4}\b/i.test(exDesc);
        if (!exHasSym && div.symbol !== "SAHAM") {
          const rowNum = i + 2;
          sheet.getRange(rowNum, 1, 1, 2).setNumberFormat("@");
          sheet.getRange(rowNum, 1, 1, 5).setValues([[div.periodStr, div.dateStr, category, desc, div.netAmount]]);
          return "UPGRADED";
        }
        return "SKIPPED";
      }
    }
  }

  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 1, 1, 2).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, 5).setValues([[div.periodStr, div.dateStr, category, desc, div.netAmount]]);
  return "INSERTED";
}

function appendDividendToTransactIfEnabled_(ss, div) {
  const sheet = ss.getSheetByName("TRANSACT");
  if (!sheet || sheet.getLastRow() < 1) return;
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), 10);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());
  const idxId = headers.indexOf("_id");
  const idxRef = headers.indexOf("ref_no");

  const refNo = `DIV_${div.isoDate.replace(/-/g, "")}_${div.symbol}_${Math.round(div.netAmount)}`;
  let maxId = 0;
  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (let i = 0; i < vals.length; i++) {
      const idVal = Number(vals[i][idxId]);
      if (!isNaN(idVal) && idVal > maxId) maxId = idVal;
      if (idxRef !== -1 && String(vals[i][idxRef] || "").trim() === refNo) return;
    }
  }

  const rowArr = new Array(headers.length).fill("");
  if (idxId !== -1) rowArr[idxId] = maxId + 1;
  if (headers.indexOf("id_category") !== -1) rowArr[headers.indexOf("id_category")] = 2; // Dividen / Bunga
  if (headers.indexOf("desc") !== -1) rowArr[headers.indexOf("desc")] = `Dividen Saham ${div.symbol} (RDN Stockbit)`;
  if (headers.indexOf("type") !== -1) rowArr[headers.indexOf("type")] = 1;
  if (headers.indexOf("date") !== -1) rowArr[headers.indexOf("date")] = div.ts;
  if (headers.indexOf("amount") !== -1) rowArr[headers.indexOf("amount")] = div.netAmount;
  if (headers.indexOf("source") !== -1) rowArr[headers.indexOf("source")] = "Stockbit Dividend";
  if (headers.indexOf("validation_status") !== -1) rowArr[headers.indexOf("validation_status")] = "VERIFIED";
  if (idxRef !== -1) rowArr[idxRef] = refNo;

  sheet.getRange(lastRow + 1, 1, 1, headers.length).setValues([rowArr]);
}

/**
 * Jalankan manual sekali dari toolbar untuk melihat hasil parse email dividen terbaru tanpa menulis ke Sheet.
 */
function debugLatestDividendEmails() {
  const ss = getTargetSpreadsheet_();
  const threads = GmailApp.search(TC_CONFIG.DIVIDEND_GMAIL_QUERY, 0, 5);
  if (!threads.length) {
    Logger.log("Tidak ada email cocok dengan query: " + TC_CONFIG.DIVIDEND_GMAIL_QUERY);
    return;
  }
  threads.forEach(th => {
    const ms = th.getMessages();
    const m = ms[ms.length - 1];
    const parsed = parseStockbitDividendEmail_(m, ss);
    Logger.log("Subject: " + m.getSubject() + "\nParsed: " + JSON.stringify(parsed, null, 2));
  });
}


// ==================== HELPER PARSER TANGGAL INDONESIA (v2.15) ====================
function parseIndoLongDateTime_(rawStr, fallbackDate) {
  const s = String(rawStr || "").trim();
  const monthsMap = {
    januari: 1, january: 1, jan: 1,
    februari: 2, february: 2, feb: 2,
    maret: 3, march: 3, mar: 3,
    april: 4, apr: 4,
    mei: 5, may: 5,
    juni: 6, june: 6, jun: 6,
    juli: 7, july: 7, jul: 7,
    agustus: 8, august: 8, agu: 8, aug: 8,
    september: 9, sep: 9,
    oktober: 10, october: 10, okt: 10, oct: 10,
    november: 11, nov: 11,
    desember: 12, december: 12, des: 12, dec: 12
  };

  // Match "Senin, 31 Agustus 2026 / 21:24:51 WIB" or "16 November 2026 09:47:50"
  const m = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(20\d{2})(?:[\s\/]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const mon = monthsMap[m[2].toLowerCase()];
    if (mon) {
      const dd = String(parseInt(m[1], 10)).padStart(2, "0");
      const mm = String(mon).padStart(2, "0");
      const hh = m[4] ? String(parseInt(m[4], 10)).padStart(2, "0") : "12";
      const mi = m[5] ? String(parseInt(m[5], 10)).padStart(2, "0") : "00";
      const ss = m[6] ? String(parseInt(m[6], 10)).padStart(2, "0") : "00";
      return new Date(`${m[3]}-${mm}-${dd}T${hh}:${mi}:${ss}+07:00`);
    }
  }
  return parseDividendPayDate_(s, fallbackDate);
}

// ==================== AUTO-SYNC PENARIKAN DANA STOCKBIT (v2.15) ====================
function syncStockbitWithdrawalsInternal_(ss, days, forceRescanMessages) {
  const logSheet = getOrCreateSheet_(ss, "EMAIL_LOG", [
    "message_id", "ref_no", "tx_id", "desc / note", "amount", "imported_at"
  ]);
  const processedMsgIds = getExistingColumnSet_(logSheet, 0);

  const query = `${TC_CONFIG.WITHDRAWAL_GMAIL_QUERY} newer_than:${days}d`;
  const threads = GmailApp.search(query, 0, 100);

  const messages = [];
  threads.forEach(th => {
    th.getMessages().forEach(msg => {
      if (forceRescanMessages || !processedMsgIds.has(msg.getId())) {
        messages.push(msg);
      }
    });
  });
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  const ownerCfg = getTcOwnerSettings_(ss);
  let inserted = 0;

  messages.forEach(msg => {
    const msgId = msg.getId();
    try {
      const wd = parseStockbitWithdrawalEmail_(msg, ownerCfg);
      if (!wd || wd.amount <= 0) {
        if (!processedMsgIds.has(msgId)) {
          appendEmailLog_(logSheet, msgId, "", "", "skipped (wd unparseable)", 0);
          processedMsgIds.add(msgId);
        }
        return;
      }

      if (wd.status && !/berhasil|success|completed/i.test(wd.status)) {
        if (!processedMsgIds.has(msgId)) {
          appendEmailLog_(logSheet, msgId, wd.refNo, "", `skipped (wd status: ${wd.status})`, wd.amount);
          processedMsgIds.add(msgId);
        }
        return;
      }

      const stStatus = upsertStockWithdrawalSafe_(ss, wd);
      const cfStatus = recordRdnWithdrawalTransfer_(ss, wd);
      if (stStatus === "INSERTED" || cfStatus === "INSERTED") inserted++;

      if (!processedMsgIds.has(msgId)) {
        const refTag = `SB_WD_${wd.refNo || wd.isoDate.replace(/-/g, "")}`;
        const note = `[WD RDN -> CASH_TRANSFERS] -> ${wd.destAccount || "BCA"} (${stStatus}/${cfStatus})`;
        appendEmailLog_(logSheet, msgId, refTag, "", note, wd.amount);
        processedMsgIds.add(msgId);
      }
    } catch (err) {
      Logger.log(`Gagal memproses email Penarikan Dana (${msgId}): ${err.message}`);
    }
  });

  return { inserted };
}

function parseStockbitWithdrawalEmail_(msg, ownerCfg) {
  const plainBody = String(msg.getPlainBody() || "");
  const htmlBody = String(msg.getBody() || "");
  const fields = extractDividendFields_(htmlBody, plainBody);

  const rawDate = fields["tanggal / jam transaksi"] || fields["tanggal/jam transaksi"] || fields["tanggal transaksi"] || "";
  const rawAmt = fields["jumlah"] || fields["nominal"] || fields["amount"] || "";
  const rawFee = fields["biaya transaksi"] || fields["biaya"] || fields["fee"] || "0";
  const status = fields["status"] || "";
  const refNo = String(fields["nomor referensi"] || fields["reference no."] || fields["reference no"] || "").replace(/\s+/g, "").trim();
  const rdnAcc = String(fields["rdn"] || "").trim();
  const destAcc = String(fields["rekening bank tujuan"] || fields["rekening tujuan"] || "").trim();

  const amount = Math.round(parseDividendNum_(rawAmt));
  const fee = Math.round(parseDividendNum_(rawFee));
  if (amount <= 0) return null;

  const dateObj = parseIndoLongDateTime_(rawDate, msg.getDate());
  const dateStr = Utilities.formatDate(dateObj, "Asia/Jakarta", "dd/MM/yyyy");
  const isoDate = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM-dd");
  const ym = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM");
  const periodStr = formatYmToFullLabel_(ym);

  const isToOwnBca =
    (ownerCfg && ownerCfg.ownBcaLast4 && destAcc.indexOf(ownerCfg.ownBcaLast4) !== -1) ||
    /\bbca\b/i.test(destAcc);

  return {
    amount,
    fee,
    status,
    refNo,
    rdnAcc,
    destAccount: destAcc,
    isToOwnBca,
    dateStr,
    isoDate,
    ym,
    periodStr,
    ts: dateObj.getTime()
  };
}

function upsertStockWithdrawalSafe_(ss, wd) {
  const sheet = getOrCreateSheet_(ss, "STOCK_TRANSACTIONS", [
    "period_str", "date_str", "category", "description", "amount"
  ]);
  const category = "Tarik Dana";
  const refPart = wd.refNo ? ` (WD Ref: ${wd.refNo})` : " (WD Email)";
  const desc = `Withdraw RDN ke ${wd.destAccount || "BCA"}${refPart}`;

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const existing = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (let i = 0; i < existing.length; i++) {
      const exDate = formatDateCellToDmy_(existing[i][1]);
      const exDesc = String(existing[i][3] || "");
      const exAmt = Number(existing[i][4]) || 0;
      if (wd.refNo && exDesc.indexOf(wd.refNo) !== -1) return "SKIPPED";
      const exRefMatch = exDesc.match(/WD\s+Ref:\s*([A-Za-z0-9_-]+)/i);
      const exWdRef = exRefMatch ? exRefMatch[1].trim() : "";
      // Distinct official Stockbit withdrawal refs on the same day with identical amount are separate withdrawals
      if (wd.refNo && exWdRef && exWdRef !== wd.refNo) continue;
      if (exDate === wd.dateStr && Math.abs(exAmt - wd.amount) < 5 && /withdraw|tarik/i.test(`${existing[i][2]} ${exDesc}`)) {
        return "SKIPPED";
      }
    }
  }

  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 1, 1, 2).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, 5).setValues([[wd.periodStr, wd.dateStr, category, desc, wd.amount]]);
  return "INSERTED";
}

/**
 * Mencatat Withdraw RDN Stockbit -> BCA sebagai transfer internal ke CASH_TRANSFERS
 * (kind = "RDN_WITHDRAW") agar Saldo BCA & Cash RDN sinkron tanpa mengotori TRANSACT / Arus Kas.
 */
function recordRdnWithdrawalTransfer_(ss, wd) {
  const amt = Math.round(Number(wd && wd.amount) || 0);
  if (amt <= 0) return "SKIPPED";

  const headers = ["date_ms", "date_str", "kind", "amount", "desc", "ref_no", "source"];
  let sheet = ss.getSheetByName("CASH_TRANSFERS");
  if (!sheet) {
    sheet = ss.insertSheet("CASH_TRANSFERS");
    sheet.appendRow(headers);
  }

  const refClean = `SB_WD_${wd.refNo || (wd.isoDate.replace(/-/g, "") + "_" + amt)}`;
  const isOfficialWdRefSb_ = function(r) {
    const s = String(r || "").trim();
    return /^SB_WD_[A-Za-z0-9_-]{4,}$/i.test(s) && !/^SB_WD_\d{8}_\d+$/i.test(s);
  };
  const hasOfficialNew = isOfficialWdRefSb_(refClean);
  const dayKey = Math.floor((wd.ts + 7 * 3600 * 1000) / 86400000);

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
    for (let i = 0; i < vals.length; i++) {
      const exRef = String(vals[i][5] || "").trim();
      const exKind = String(vals[i][2] || "").toUpperCase().trim();
      const exAmt = Math.round(Number(vals[i][3]) || 0);
      const exDay = Math.floor(((Number(vals[i][0]) || 0) + 7 * 3600 * 1000) / 86400000);
      if (exRef && exRef === refClean) return "SKIPPED";
      // Distinct official Stockbit withdrawal references are ALWAYS separate withdrawals
      if (hasOfficialNew && isOfficialWdRefSb_(exRef) && exRef !== refClean) continue;
      if (exKind === "RDN_WITHDRAW" && Math.abs(exDay - dayKey) <= 1 && Math.abs(exAmt - amt) < 5) {
        return "SKIPPED";
      }
    }
  }

  // Anti-double-count jika periode lama sudah memiliki baris Withdraw RDN di TRANSACT
  const txSheet = ss.getSheetByName("TRANSACT");
  if (txSheet && txSheet.getLastRow() >= 2) {
    const txColCount = Math.max(txSheet.getLastColumn(), 10);
    const txHeaders = txSheet.getRange(1, 1, 1, txColCount).getValues()[0].map(h => String(h || "").trim());
    const idxType = txHeaders.indexOf("type");
    const idxDate = txHeaders.indexOf("date");
    const idxAmt = txHeaders.indexOf("amount");
    const idxRef = txHeaders.indexOf("ref_no");
    const idxDesc = txHeaders.indexOf("desc");
    const txVals = txSheet.getRange(2, 1, txSheet.getLastRow() - 1, txColCount).getValues();
    for (let i = 0; i < txVals.length; i++) {
      const r = txVals[i];
      const txRef = idxRef !== -1 ? String(r[idxRef] || "").trim() : "";
      if (txRef && txRef === refClean) return "SKIPPED";
      if (hasOfficialNew && isOfficialWdRefSb_(txRef) && txRef !== refClean) continue;
      const exType = idxType !== -1 ? Number(r[idxType]) : 0;
      const exAmt = idxAmt !== -1 ? Math.round(Number(r[idxAmt]) || 0) : 0;
      const rawDt = idxDate !== -1 ? r[idxDate] : 0;
      const exMs = rawDt instanceof Date ? rawDt.getTime() : Number(rawDt);
      const exDay = exMs > 0 ? Math.floor((exMs + 7 * 3600 * 1000) / 86400000) : 0;
      const exDesc = idxDesc !== -1 ? String(r[idxDesc] || "").toLowerCase() : "";
      if (
        exType === 1 &&
        Math.abs(exAmt - amt) < 5 &&
        Math.abs(exDay - dayKey) <= 1 &&
        /\bwithdraw\b|\brdn\b|\bstockbit\b/.test(exDesc)
      ) {
        return "SKIPPED";
      }
    }
  }

  const dateStr = Utilities.formatDate(new Date(wd.ts), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 2).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, headers.length).setValues([[
    wd.ts,
    dateStr,
    "RDN_WITHDRAW",
    amt,
    `Withdraw RDN Stockbit -> ${wd.destAccount || "BCA"}`,
    refClean,
    "Stockbit Withdrawal"
  ]]);
  return "INSERTED";
}

function appendWithdrawalToTransactSafe_(ss, wd) {
  const sheet = ss.getSheetByName("TRANSACT");
  if (!sheet || sheet.getLastRow() < 1) return "SKIPPED";
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), 10);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());

  const idxId = headers.indexOf("_id");
  const idxCat = headers.indexOf("id_category");
  const idxDesc = headers.indexOf("desc");
  const idxType = headers.indexOf("type");
  const idxDate = headers.indexOf("date");
  const idxAmt = headers.indexOf("amount");
  const idxSrc = headers.indexOf("source");
  const idxVal = headers.indexOf("validation_status");
  const idxForex = headers.indexOf("forex_info");
  const idxRef = headers.indexOf("ref_no");

  const refNo = `SB_WD_${wd.refNo || (wd.isoDate.replace(/-/g, "") + "_" + wd.amount)}`;
  let maxId = 0;

  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (let i = 0; i < vals.length; i++) {
      const r = vals[i];
      const idVal = Number(r[idxId]);
      if (!isNaN(idVal) && idVal > maxId) maxId = idVal;
      if (idxRef !== -1 && String(r[idxRef] || "").trim() === refNo) return "SKIPPED";
      // Anti-duplikat ±3 hari jika sudah masuk via Import PDF BCA
      const exType = Number(r[idxType]);
      const exAmt = Number(r[idxAmt]) || 0;
      const exDate = r[idxDate] instanceof Date ? r[idxDate].getTime() : Number(r[idxDate]);
      if (exType === 1 && Math.abs(exAmt - wd.amount) < 5 && Math.abs(exDate - wd.ts) <= 3 * 86400000) {
        return "SKIPPED";
      }
    }
  }

  const rowArr = new Array(headers.length).fill("");
  if (idxId !== -1) rowArr[idxId] = maxId + 1;
  if (idxCat !== -1) rowArr[idxCat] = 6; // Investasi (Masuk)
  if (idxDesc !== -1) rowArr[idxDesc] = "Withdraw RDN Stockbit";
  if (idxType !== -1) rowArr[idxType] = 1;
  if (idxDate !== -1) rowArr[idxDate] = wd.ts;
  if (idxAmt !== -1) rowArr[idxAmt] = wd.amount;
  if (idxSrc !== -1) rowArr[idxSrc] = "Stockbit Withdrawal";
  if (idxVal !== -1) rowArr[idxVal] = "VERIFIED";
  if (idxForex !== -1) rowArr[idxForex] = "-";
  if (idxRef !== -1) rowArr[idxRef] = refNo;

  sheet.getRange(lastRow + 1, 1, 1, headers.length).setValues([rowArr]);
  return "INSERTED";
}

function debugLatestWithdrawalEmails() {
  const threads = GmailApp.search(TC_CONFIG.WITHDRAWAL_GMAIL_QUERY, 0, 5);
  if (!threads.length) {
    Logger.log("Tidak ada email cocok dengan query: " + TC_CONFIG.WITHDRAWAL_GMAIL_QUERY);
    return;
  }
  threads.forEach(th => {
    const ms = th.getMessages();
    const m = ms[ms.length - 1];
    Logger.log("Subject: " + m.getSubject() + "\nParsed: " + JSON.stringify(parseStockbitWithdrawalEmail_(m, getTcOwnerSettings_(getTargetSpreadsheet_())), null, 2));
  });
}

// ==================== AUTO-SYNC KONFIRMASI TRANSAKSI BIBIT (v2.15) ====================
function syncBibitTransactionsInternal_(ss, days, forceRescanMessages) {
  const logSheet = getOrCreateSheet_(ss, "EMAIL_LOG", [
    "message_id", "ref_no", "tx_id", "desc / note", "amount", "imported_at"
  ]);
  const processedMsgIds = getExistingColumnSet_(logSheet, 0);

  const query = `${TC_CONFIG.BIBIT_GMAIL_QUERY} newer_than:${days}d`;
  const threads = GmailApp.search(query, 0, 100);

  const messages = [];
  threads.forEach(th => {
    th.getMessages().forEach(msg => {
      if (forceRescanMessages || !processedMsgIds.has(msg.getId())) {
        messages.push(msg);
      }
    });
  });
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  let inserted = 0;

  messages.forEach(msg => {
    const msgId = msg.getId();
    try {
      const order = parseBibitConfirmationEmail_(msg);
      if (!order || order.totalAmount <= 0 || !order.funds.length) {
        if (!processedMsgIds.has(msgId)) {
          appendEmailLog_(logSheet, msgId, "", "", "skipped (bibit unparseable)", 0);
          processedMsgIds.add(msgId);
        }
        return;
      }

      let orderInserted = 0;
      order.funds.forEach(f => {
        const st = upsertBibitFundPurchaseSafe_(ss, order, f);
        if (st === "INSERTED") {
          inserted++;
          orderInserted++;
        }
      });

      if (!processedMsgIds.has(msgId)) {
        const refTag = `BIBIT_${order.paymentId || order.funds[0].refNo || order.isoDate.replace(/-/g, "")}`;
        const fundSummary = order.funds.map(f => f.name).join(", ");
        const note = `[BIBIT ${order.method || "Order"}] ${fundSummary} (+${orderInserted})`;
        appendEmailLog_(logSheet, msgId, refTag, "", note, order.totalAmount);
        processedMsgIds.add(msgId);
      }
    } catch (err) {
      Logger.log(`Gagal memproses email Bibit (${msgId}): ${err.message}`);
    }
  });

  return { inserted };
}

function parseBibitConfirmationEmail_(msg) {
  const plainBody = String(msg.getPlainBody() || "");
  const htmlBody = String(msg.getBody() || "");

  const labelKeys = [
    "id pembayaran",
    "nominal terverifikasi",
    "tanggal pembayaran",
    "metode pembayaran",
    "reference no.",
    "reference no",
    "nama reksa dana",
    "nominal pembelian",
    "biaya pembayaran"
  ];
  const isLabel = (s) => labelKeys.indexOf(String(s || "").replace(/:$/, "").trim().toLowerCase()) !== -1;

  const singleFields = {};
  const funds = [];
  let curFund = null;

  const consumePair = (lbl, val) => {
    if (!lbl || !val) return;
    if (lbl === "reference no." || lbl === "reference no") {
      if (curFund && (curFund.name || curFund.amount > 0)) funds.push(curFund);
      curFund = { refNo: val, name: "", amount: 0 };
    } else if (lbl === "nama reksa dana") {
      if (!curFund) curFund = { refNo: "", name: "", amount: 0 };
      curFund.name = val;
    } else if (lbl === "nominal pembelian") {
      if (!curFund) curFund = { refNo: "", name: "", amount: 0 };
      curFund.amount = Math.round(parseDividendNum_(val));
      if (curFund.name || curFund.amount > 0) {
        funds.push(curFund);
        curFund = null;
      }
    } else if (!singleFields[lbl]) {
      singleFields[lbl] = val;
    }
  };

  // Pass 1: Parse HTML table rows (<tr><td>Label</td><td>Value</td></tr>) — format standar email Bibit
  if (htmlBody) {
    const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let trM;
    while ((trM = trRe.exec(htmlBody)) !== null) {
      const cells = [];
      const tdRe = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let tdM;
      while ((tdM = tdRe.exec(trM[1])) !== null) {
        const txt = tdM[1]
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/\s+/g, " ")
          .trim();
        if (txt && txt !== ":") cells.push(txt);
      }
      if (cells.length >= 2 && isLabel(cells[0])) {
        const lbl = cells[0].replace(/:$/, "").trim().toLowerCase();
        const val = cells.slice(1).join(" ").replace(/^:\s*/, "").trim();
        consumePair(lbl, val);
      }
    }
    if (curFund && (curFund.name || curFund.amount > 0)) {
      funds.push(curFund);
      curFund = null;
    }
  }

  // Pass 2: Parse Plain Text / stripped HTML (mendukung ":", "\t", "2+ spasi", maupun format 2 baris bertumpuk)
  const textSrc = plainBody.trim().length > 40
    ? plainBody
    : htmlBody
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&");

  const lines = textSrc
    .split(/\r?\n/)
    .map(l => l.replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean);

  const needFunds = funds.length === 0;
  curFund = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let lbl = "";
    let val = "";
    const inlineM = line.match(/^([^:\t]+?)(?:\s*:\s*|\t+|\s{2,})(.+)$/);
    if (inlineM && isLabel(inlineM[1])) {
      lbl = inlineM[1].replace(/:$/, "").trim().toLowerCase();
      val = inlineM[2].trim();
    } else if (isLabel(line) && i + 1 < lines.length && !isLabel(lines[i + 1])) {
      lbl = line.replace(/:$/, "").trim().toLowerCase();
      val = lines[i + 1].trim();
      i++;
    } else {
      continue;
    }

    const isFundLbl = lbl === "reference no." || lbl === "reference no" || lbl === "nama reksa dana" || lbl === "nominal pembelian";
    if (isFundLbl) {
      if (needFunds) consumePair(lbl, val);
    } else if (!singleFields[lbl]) {
      singleFields[lbl] = val;
    }
  }
  if (needFunds && curFund && (curFund.name || curFund.amount > 0)) {
    funds.push(curFund);
  }

  const paymentId = singleFields["id pembayaran"] || "";
  const verifiedTotal = Math.round(parseDividendNum_(singleFields["nominal terverifikasi"] || "0"));
  const rawDate = singleFields["tanggal pembayaran"] || "";
  let method = singleFields["metode pembayaran"] || "";
  if (!method && /\brdn\s+wallet\b/i.test(`${plainBody}\n${htmlBody}`)) {
    method = "RDN Wallet";
  }
  const rawFee = singleFields["biaya pembayaran"] || "0";
  const fee = /gratis|free/i.test(rawFee) ? 0 : Math.round(parseDividendNum_(rawFee));

  const fundsSum = funds.reduce((s, f) => s + (Number(f.amount) || 0), 0);
  const totalAmount = verifiedTotal > 0 ? verifiedTotal : fundsSum;
  if (totalAmount <= 0 || !funds.length) return null;

  const dateObj = parseIndoLongDateTime_(rawDate, msg.getDate());
  const dateStr = Utilities.formatDate(dateObj, "Asia/Jakarta", "dd/MM/yyyy");
  const isoDate = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM-dd");
  const ym = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM");
  const periodStr = formatYmToFullLabel_(ym);

  const isRdnWallet = /\brdn\b|\bstockbit\b/i.test(method);

  return {
    paymentId,
    totalAmount,
    fee,
    method,
    isRdnWallet,
    funds: funds.filter(f => f.name && f.amount > 0),
    dateStr,
    isoDate,
    ym,
    periodStr,
    ts: dateObj.getTime()
  };
}

function normalizeBibitFundName_(rawName) {
  return String(rawName || "")
    .replace(/^\s*RD:\s*/i, "")
    .replace(/^\s*Reksa\s+Dana\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeBibitFundKey_(rawName) {
  return normalizeBibitFundName_(rawName)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

/**
 * Parser khusus angka Jumlah Unit Bibit (selalu desimal titik ala Inggris: "448.0599", "64.0473", "1,234.567").
 * Menghindari bug angka 3 desimal (mis. "12.345" unit) dianggap ribuan Indonesia.
 */
function parseBibitUnitNum_(raw) {
  let s = String(raw || "").replace(/unit/gi, "").trim();
  if (!s) return 0;
  const hasComma = s.indexOf(",") !== -1;
  const hasDot = s.indexOf(".") !== -1;
  if (hasComma && hasDot) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (hasComma) {
    const parts = s.split(",");
    s = parts[parts.length - 1].length === 3 ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (hasDot) {
    const parts = s.split(".");
    if (parts.length > 2) {
      s = parts.slice(0, -1).join("") + "." + parts[parts.length - 1];
    }
  }
  const n = parseFloat(s.replace(/[^0-9.\-]/g, ""));
  return isFinite(n) ? n : 0;
}

function extractBibitKvFields_(msg) {
  const htmlBody = String(msg.getBody() || "");
  const plainBody = String(msg.getPlainBody() || "");
  const map = {};

  // 1. Parse leaf HTML table rows (never span outer layout tables)
  if (htmlBody) {
    const trRe = /<tr[^>]*>((?:(?!<tr\b|<table\b)[\s\S])*?)<\/tr>/gi;
    let trM;
    while ((trM = trRe.exec(htmlBody)) !== null) {
      const cells = [];
      const tdRe = /<t[dh][^>]*>((?:(?!<t[dh]\b|<table\b)[\s\S])*?)<\/t[dh]>/gi;
      let tdM;
      while ((tdM = tdRe.exec(trM[1])) !== null) {
        const txt = tdM[1]
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/\s+/g, " ")
          .trim();
        if (txt && txt !== ":") cells.push(txt);
      }
      if (cells.length >= 2) {
        const k = cells[0].replace(/:$/, "").trim().toLowerCase();
        const v = cells.slice(1).join(" ").replace(/^:\s*/, "").trim();
        if (k && v && !map[k]) map[k] = v;
      }
    }
  }

  // 2. Parse Plain Text lines (Tab, Colon, 2+ spaces, atau stacked 2-line aman terhadap value kosong)
  const knownLabels = [
    "nomor order", "no. order", "order no", "reference no.", "reference no",
    "nama reksa dana", "nilai pembelian", "nilai penjualan", "nominal pembelian",
    "jumlah unit", "nav / unit", "nav/unit", "nav", "harga / unit",
    "bank penerima", "no. rekening", "nomor rekening", "nama penerima",
    "tanggal transaksi", "tanggal selesai", "tanggal pembayaran"
  ];
  const isKnownLbl = (s) => knownLabels.indexOf(String(s || "").replace(/:$/, "").trim().toLowerCase()) !== -1;

  const lines = plainBody.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sepM = line.match(/^([^\t:]+?)(?:\t+|\s*:\s*|\s{2,})(.+)$/);
    if (sepM) {
      const k = sepM[1].replace(/:$/, "").trim().toLowerCase();
      const v = sepM[2].replace(/^:\s*/, "").trim();
      if (k && v && !map[k]) map[k] = v;
      continue;
    }
    const cleanLbl = line.replace(/:$/, "").trim().toLowerCase();
    if (isKnownLbl(cleanLbl) && i + 1 < lines.length && !map[cleanLbl]) {
      const nextLine = lines[i + 1].trim();
      const nextStartsWithLbl = isKnownLbl(nextLine) || Boolean(nextLine.match(/^([^\t:]+?)(?:\t+|\s*:\s*|\s{2,})/) && isKnownLbl(nextLine.match(/^([^\t:]+?)(?:\t+|\s*:\s*|\s{2,})/)[1]));
      if (!nextStartsWithLbl) {
        map[cleanLbl] = nextLine;
      }
    }
  }

  return map;
}

function upsertBibitFundPurchaseSafe_(ss, order, fund) {
  const sheet = getOrCreateSheet_(ss, "STOCK_TRANSACTIONS", [
    "period_str", "date_str", "category", "description", "amount"
  ]);
  const category = "Beli Reksa Dana";
  const cleanName = normalizeBibitFundName_(fund.name);
  const cleanKey = normalizeBibitFundKey_(cleanName);
  const refStr = fund.refNo || order.paymentId || "";
  const viaStr = order.method ? ` via ${order.method}` : "";
  const desc = `Beli RD: ${cleanName}${viaStr}${refStr ? ` (Bibit Ref: ${refStr})` : ""}`;

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const existing = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (let i = 0; i < existing.length; i++) {
      const exDate = formatDateCellToDmy_(existing[i][1]);
      const exTs = dmyToTs_(exDate);
      const exCat = String(existing[i][2] || "").trim();
      const exDesc = String(existing[i][3] || "");
      const exAmt = Number(existing[i][4]) || 0;
      if (!/^Beli\s+Reksa\s+Dana$/i.test(exCat)) continue;

      const exRefM = exDesc.match(/Bibit\s+Ref:\s*([A-Z0-9_-]+)/i);
      const exRef = exRefM ? exRefM[1].toUpperCase() : "";
      const curFundRef = String(fund.refNo || "").toUpperCase();
      const curPayRef = String(order.paymentId || "").toUpperCase();
      const sameFundRef = Boolean(curFundRef && exDesc.toUpperCase().indexOf(curFundRef) !== -1);
      const samePayRef = Boolean(curPayRef && exDesc.toUpperCase().indexOf(curPayRef) !== -1 && normalizeBibitFundKey_(exDesc).indexOf(cleanKey) !== -1);
      const distinctBibitRefs = Boolean((curFundRef || curPayRef) && exRef && exRef !== curFundRef && exRef !== curPayRef);
      const sameSem =
        !distinctBibitRefs &&
        Math.abs(exAmt - fund.amount) < 5 &&
        normalizeBibitFundKey_(exDesc).indexOf(cleanKey) !== -1 &&
        (exDate === order.dateStr || (exTs > 0 && order.ts > 0 && Math.abs(exTs - order.ts) <= 7 * 86400000));

      if (sameFundRef || samePayRef || sameSem) {
        // Jika baris sudah ada (mis. dari email Unit Masuk atau bug parser lama) tapi belum punya tag "via RDN Wallet",
        // suntikkan "via <method>" di tempat tanpa menghapus unit/NAV!
        if (order.method && !/\bvia\s+/i.test(exDesc)) {
          const upgradedDesc = /\(Bibit\s+Ref:/i.test(exDesc)
            ? exDesc.replace(/\s*\(Bibit\s+Ref:/i, ` via ${order.method} (Bibit Ref:`)
            : `${exDesc} via ${order.method}`;
          sheet.getRange(i + 2, 4).setValue(upgradedDesc);
          return "UPGRADED";
        }
        return "SKIPPED";
      }
    }
  }

  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 1, 1, 2).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, 5).setValues([[order.periodStr, order.dateStr, category, desc, fund.amount]]);
  return "INSERTED";
}

// ==================== AUTO-SYNC BIBIT: UNIT MASUK (BELI SELESAI - EXACT UNIT & NAV) ====================
function syncBibitUnitSettledInternal_(ss, days, forceRescanMessages) {
  const logSheet = getOrCreateSheet_(ss, "EMAIL_LOG", [
    "message_id", "ref_no", "tx_id", "desc / note", "amount", "imported_at"
  ]);
  const processedMsgIds = getExistingColumnSet_(logSheet, 0);

  const query = `${TC_CONFIG.BIBIT_UNIT_SETTLED_GMAIL_QUERY} newer_than:${days}d`;
  const threads = GmailApp.search(query, 0, 100);

  const messages = [];
  threads.forEach(th => {
    th.getMessages().forEach(msg => {
      if (forceRescanMessages || !processedMsgIds.has(msg.getId())) {
        messages.push(msg);
      }
    });
  });
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  let inserted = 0;
  let upgraded = 0;

  messages.forEach(msg => {
    const msgId = msg.getId();
    try {
      const settled = parseBibitUnitSettledEmail_(msg);
      if (!settled || settled.amount <= 0 || !settled.fundName) {
        if (!processedMsgIds.has(msgId)) {
          appendEmailLog_(logSheet, msgId, "", "", "skipped (bibit unit masuk unparseable)", 0);
          processedMsgIds.add(msgId);
        }
        return;
      }

      const st = upsertBibitUnitSettledSafe_(ss, settled);
      if (st === "INSERTED") inserted++;
      else if (st === "UPGRADED") upgraded++;

      if (!processedMsgIds.has(msgId)) {
        const refTag = `BIBIT_UNIT_${settled.orderNo || settled.isoDate.replace(/-/g, "")}`;
        const note = `[BIBIT UNIT] ${settled.fundName} (${settled.units} unit @ Rp${settled.nav}) [${st}]`;
        appendEmailLog_(logSheet, msgId, refTag, "", note, settled.amount);
        processedMsgIds.add(msgId);
      }
    } catch (err) {
      Logger.log(`Gagal memproses email Bibit Unit Masuk (${msgId}): ${err.message}`);
    }
  });

  return { inserted, upgraded };
}

function parseBibitUnitSettledEmail_(msg) {
  const fields = extractBibitKvFields_(msg);
  const orderNo = String(fields["nomor order"] || fields["no. order"] || fields["order no"] || fields["reference no."] || fields["reference no"] || "").trim();
  const rawName = String(fields["nama reksa dana"] || "").trim();
  const rawAmt = fields["nilai pembelian"] || fields["nominal pembelian"] || "";
  const rawUnits = fields["jumlah unit"] || "";
  const rawNav = fields["nav / unit"] || fields["nav/unit"] || fields["nav"] || fields["harga / unit"] || "";

  const fundName = normalizeBibitFundName_(rawName);
  const amount = Math.round(parseDividendNum_(rawAmt));
  const units = round4_(parseBibitUnitNum_(rawUnits));
  const navDisplay = parseDividendNum_(rawNav);
  const exactNav = units > 0 && amount > 0 ? round2_(amount / units) : round2_(navDisplay);
  const nav = navDisplay > 0 && Math.abs(navDisplay - exactNav) > 5 ? round2_(navDisplay) : exactNav;

  if (!fundName || amount <= 0) return null;

  const dateObj = parseIndoLongDateTime_(fields["tanggal transaksi"] || fields["tanggal selesai"] || "", msg.getDate());
  const dateStr = Utilities.formatDate(dateObj, "Asia/Jakarta", "dd/MM/yyyy");
  const isoDate = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM-dd");
  const ym = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM");
  const periodStr = formatYmToFullLabel_(ym);

  return {
    orderNo,
    fundName,
    amount,
    units,
    nav,
    dateStr,
    isoDate,
    ym,
    periodStr,
    ts: dateObj.getTime()
  };
}

function upsertBibitUnitSettledSafe_(ss, settled) {
  const sheet = getOrCreateSheet_(ss, "STOCK_TRANSACTIONS", [
    "period_str", "date_str", "category", "description", "amount"
  ]);
  const category = "Beli Reksa Dana";
  const cleanKey = normalizeBibitFundKey_(settled.fundName);
  const unitPart = settled.units > 0
    ? ` — ${settled.units} unit${settled.nav > 0 ? ` @ Rp ${settled.nav}` : ""}`
    : "";
  const refPart = settled.orderNo ? ` (Bibit Ref: ${settled.orderNo})` : "";

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const existing = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (let i = 0; i < existing.length; i++) {
      const exCat = String(existing[i][2] || "").trim();
      if (!/^Beli\s+Reksa\s+Dana$/i.test(exCat)) continue;
      const exDate = formatDateCellToDmy_(existing[i][1]);
      const exTs = dmyToTs_(exDate);
      const exDesc = String(existing[i][3] || "");
      const exAmt = Number(existing[i][4]) || 0;

      const exRefM = exDesc.match(/Bibit\s+Ref:\s*([A-Z0-9_-]+)/i);
      const exRef = exRefM ? exRefM[1].toUpperCase() : "";
      const curOrderNo = String(settled.orderNo || "").toUpperCase();
      const sameRef = Boolean(curOrderNo && exDesc.toUpperCase().indexOf(curOrderNo) !== -1);
      const distinctRefs = Boolean(curOrderNo && exRef && exRef !== curOrderNo);
      const sameSem =
        !distinctRefs &&
        Math.abs(exAmt - settled.amount) < 5 &&
        normalizeBibitFundKey_(exDesc).indexOf(cleanKey) !== -1 &&
        (exTs > 0 && Math.abs(exTs - settled.ts) <= 7 * 86400000);

      if (sameRef || sameSem) {
        if (/\bunit\b/i.test(exDesc)) return "SKIPPED";
        // Preserve existing "via RDN Wallet" / "via BCA Virtual Account" tag so Anchor RDN engine keeps working!
        const viaM = exDesc.match(/(\s+via\s+[^(]+)/i);
        const viaPart = viaM ? viaM[1].trimEnd() : "";
        const upgradedDesc = `Beli RD: ${settled.fundName}${unitPart}${viaPart}${refPart}`;
        sheet.getRange(i + 2, 4).setValue(upgradedDesc);
        return "UPGRADED";
      }
    }
  }

  const desc = `Beli RD: ${settled.fundName}${unitPart}${refPart}`;
  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 1, 1, 2).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, 5).setValues([[settled.periodStr, settled.dateStr, category, desc, settled.amount]]);
  return "INSERTED";
}

// ==================== AUTO-SYNC BIBIT: PENJUALAN / PENCAIRAN REKSA DANA ====================
function syncBibitRedemptionsInternal_(ss, days, forceRescanMessages) {
  const logSheet = getOrCreateSheet_(ss, "EMAIL_LOG", [
    "message_id", "ref_no", "tx_id", "desc / note", "amount", "imported_at"
  ]);
  const processedMsgIds = getExistingColumnSet_(logSheet, 0);

  const query = `${TC_CONFIG.BIBIT_SELL_GMAIL_QUERY} newer_than:${days}d`;
  const threads = GmailApp.search(query, 0, 100);

  const messages = [];
  threads.forEach(th => {
    th.getMessages().forEach(msg => {
      if (forceRescanMessages || !processedMsgIds.has(msg.getId())) {
        messages.push(msg);
      }
    });
  });
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  const ownerCfg = getTcOwnerSettings_(ss);
  let inserted = 0;

  messages.forEach(msg => {
    const msgId = msg.getId();
    try {
      const sell = parseBibitRedemptionEmail_(msg, ownerCfg);
      if (!sell || sell.amount <= 0 || !sell.fundName) {
        if (!processedMsgIds.has(msgId)) {
          appendEmailLog_(logSheet, msgId, "", "", "skipped (bibit jual unparseable)", 0);
          processedMsgIds.add(msgId);
        }
        return;
      }

      const stStatus = upsertBibitRedemptionSafe_(ss, sell);
      let txStatus = "N/A";
      if (sell.isToOwnBca) {
        txStatus = appendBibitSellToTransactSafe_(ss, sell);
      }
      if (stStatus === "INSERTED") inserted++;

      if (!processedMsgIds.has(msgId)) {
        const refTag = `BIBIT_SELL_${sell.orderNo || sell.isoDate.replace(/-/g, "")}`;
        const destTag = sell.isToRdn ? "RDN" : (sell.destBank || "Bank");
        const note = `[BIBIT JUAL -> ${destTag}] ${sell.fundName} (${sell.units} unit) [${stStatus}/${txStatus}]`;
        appendEmailLog_(logSheet, msgId, refTag, "", note, sell.amount);
        processedMsgIds.add(msgId);
      }
    } catch (err) {
      Logger.log(`Gagal memproses email Penjualan Bibit (${msgId}): ${err.message}`);
    }
  });

  return { inserted };
}

function parseBibitRedemptionEmail_(msg, ownerCfg) {
  const fields = extractBibitKvFields_(msg);
  const orderNo = String(fields["nomor order"] || fields["no. order"] || fields["order no"] || fields["reference no."] || fields["reference no"] || "").trim();
  const rawName = String(fields["nama reksa dana"] || "").trim();
  const rawAmt = fields["nilai penjualan"] || "";
  const rawUnits = fields["jumlah unit"] || "";
  const rawNav = fields["nav / unit"] || fields["nav/unit"] || fields["nav"] || "";
  const destBank = String(fields["bank penerima"] || "").trim();
  const destAcc = String(fields["no. rekening"] || fields["nomor rekening"] || "").replace(/\s+/g, "").trim();

  const fundName = normalizeBibitFundName_(rawName);
  const amount = Math.round(parseDividendNum_(rawAmt));
  const units = round4_(parseBibitUnitNum_(rawUnits));
  const navDisplay = parseDividendNum_(rawNav);
  const nav = navDisplay > 0 ? round2_(navDisplay) : (units > 0 && amount > 0 ? round2_(amount / units) : 0);

  if (!fundName || amount <= 0) return null;

  const dateObj = parseIndoLongDateTime_(fields["tanggal transaksi"] || fields["tanggal selesai"] || "", msg.getDate());
  const dateStr = Utilities.formatDate(dateObj, "Asia/Jakarta", "dd/MM/yyyy");
  const isoDate = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM-dd");
  const ym = Utilities.formatDate(dateObj, "Asia/Jakarta", "yyyy-MM");
  const periodStr = formatYmToFullLabel_(ym);

  const isToRdn = Boolean(
    /\brdn\b|\bstockbit\b|\bbibit\s+wallet\b/i.test(destBank) ||
    (ownerCfg && ownerCfg.rdnLast4 && destAcc.indexOf(ownerCfg.rdnLast4) !== -1)
  );
  const isToOwnBca = !isToRdn && Boolean(
    (ownerCfg && ownerCfg.ownBcaLast4 && destAcc.indexOf(ownerCfg.ownBcaLast4) !== -1) ||
    /\bbca\b/i.test(destBank)
  );

  return {
    orderNo,
    fundName,
    amount,
    units,
    nav,
    destBank,
    destAcc,
    isToRdn,
    isToOwnBca,
    dateStr,
    isoDate,
    ym,
    periodStr,
    ts: dateObj.getTime()
  };
}

function upsertBibitRedemptionSafe_(ss, sell) {
  const sheet = getOrCreateSheet_(ss, "STOCK_TRANSACTIONS", [
    "period_str", "date_str", "category", "description", "amount"
  ]);
  const category = "Jual Reksa Dana";
  const cleanKey = normalizeBibitFundKey_(sell.fundName);
  const unitPart = sell.units > 0
    ? ` — ${sell.units} unit${sell.nav > 0 ? ` @ Rp ${sell.nav}` : ""}`
    : "";
  const destLabel = sell.isToRdn ? "RDN" : (sell.destBank || "");
  const destPart = destLabel ? ` -> ${destLabel}` : "";
  const refPart = sell.orderNo ? ` (Bibit Ref: ${sell.orderNo})` : "";
  const desc = `Jual RD: ${sell.fundName}${unitPart}${destPart}${refPart}`;

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const existing = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (let i = 0; i < existing.length; i++) {
      const exCat = String(existing[i][2] || "").trim();
      if (!/^Jual\s+Reksa\s+Dana$/i.test(exCat)) continue;
      const exDate = formatDateCellToDmy_(existing[i][1]);
      const exDesc = String(existing[i][3] || "");
      const exAmt = Number(existing[i][4]) || 0;
      if (sell.orderNo && exDesc.indexOf(sell.orderNo) !== -1) return "SKIPPED";
      if (
        exDate === sell.dateStr &&
        Math.abs(exAmt - sell.amount) < 5 &&
        normalizeBibitFundKey_(exDesc).indexOf(cleanKey) !== -1
      ) {
        return "SKIPPED";
      }
    }
  }

  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 1, 1, 2).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, 5).setValues([[sell.periodStr, sell.dateStr, category, desc, sell.amount]]);
  return "INSERTED";
}

function appendBibitSellToTransactSafe_(ss, sell) {
  const sheet = ss.getSheetByName("TRANSACT");
  if (!sheet || sheet.getLastRow() < 1) return "SKIPPED";
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), 10);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());

  const idxId = headers.indexOf("_id");
  const idxCat = headers.indexOf("id_category");
  const idxDesc = headers.indexOf("desc");
  const idxType = headers.indexOf("type");
  const idxDate = headers.indexOf("date");
  const idxAmt = headers.indexOf("amount");
  const idxSrc = headers.indexOf("source");
  const idxVal = headers.indexOf("validation_status");
  const idxForex = headers.indexOf("forex_info");
  const idxRef = headers.indexOf("ref_no");

  const refNo = `BIBIT_SELL_${sell.orderNo || (sell.isoDate.replace(/-/g, "") + "_" + sell.amount)}`;
  let maxId = 0;

  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (let i = 0; i < vals.length; i++) {
      const r = vals[i];
      const idVal = Number(r[idxId]);
      if (!isNaN(idVal) && idVal > maxId) maxId = idVal;
      if (idxRef !== -1 && String(r[idxRef] || "").trim() === refNo) return "SKIPPED";
      // Anti-duplikat ±7 hari jika dana pencairan sudah tercatat dari Import PDF RK BCA
      const exType = Number(r[idxType]);
      const exAmt = Number(r[idxAmt]) || 0;
      const exDate = r[idxDate] instanceof Date ? r[idxDate].getTime() : Number(r[idxDate]);
      if (exType === 1 && Math.abs(exAmt - sell.amount) < 5 && Math.abs(exDate - sell.ts) <= 7 * 86400000) {
        return "SKIPPED";
      }
    }
  }

  const rowArr = new Array(headers.length).fill("");
  if (idxId !== -1) rowArr[idxId] = maxId + 1;
  if (idxCat !== -1) rowArr[idxCat] = 6; // Investasi (Masuk)
  if (idxDesc !== -1) rowArr[idxDesc] = `Jual Reksa Dana ${sell.fundName} (Bibit)`;
  if (idxType !== -1) rowArr[idxType] = 1;
  if (idxDate !== -1) rowArr[idxDate] = sell.ts;
  if (idxAmt !== -1) rowArr[idxAmt] = sell.amount;
  if (idxSrc !== -1) rowArr[idxSrc] = "Bibit Redemption";
  if (idxVal !== -1) rowArr[idxVal] = "VERIFIED";
  if (idxForex !== -1) rowArr[idxForex] = "-";
  if (idxRef !== -1) rowArr[idxRef] = refNo;

  sheet.getRange(lastRow + 1, 1, 1, headers.length).setValues([rowArr]);
  return "INSERTED";
}

function debugLatestBibitEmails() {
  const queries = [
    { label: "BAYAR BIBIT", q: TC_CONFIG.BIBIT_GMAIL_QUERY, fn: parseBibitConfirmationEmail_ },
    { label: "UNIT MASUK BIBIT", q: TC_CONFIG.BIBIT_UNIT_SETTLED_GMAIL_QUERY, fn: parseBibitUnitSettledEmail_ },
    { label: "JUAL / CAIR BIBIT", q: TC_CONFIG.BIBIT_SELL_GMAIL_QUERY, fn: (m) => parseBibitRedemptionEmail_(m, getTcOwnerSettings_(getTargetSpreadsheet_())) }
  ];
  queries.forEach(item => {
    const threads = GmailApp.search(item.q, 0, 3);
    Logger.log("=== " + item.label + " (" + threads.length + " thread) ===");
    threads.forEach(th => {
      const ms = th.getMessages();
      const m = ms[ms.length - 1];
      Logger.log("Subject: " + m.getSubject() + "\nParsed: " + JSON.stringify(item.fn(m), null, 2));
    });
  });
}
