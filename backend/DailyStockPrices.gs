/**
 * Daily Auto-Update Harga Penutupan Saham IDX -> Unified Multi-Owner (v3.0)
 * - Memastikan jumlah lot Live selalu sinkron dengan SOA + Trade Confirmation (via rebuildLivePortfolioFromAnchor_)
 * - Mengambil harga penutupan IDX dari Yahoo Finance ({TICKER}.JK) + fallback GOOGLEFINANCE
 * - Menjaga carry-forward Reksa Dana Bibit (RD:*) tetap utuh di periode (Live)
 */

const PRICE_SYNC_CONFIG = {
  SPREADSHEET_ID: "",
  SPREADSHEET_NAME: "DB_Keuangan_Rifqi",
  DEFAULT_ANCHOR_SOA_YM: "2026-10",
  LIVE_PRICES_SHEET: "LIVE_PRICES",
  PORTFOLIO_SHEET: "STOCK_PORTFOLIO"
};

const BULAN_ID_PRICE = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

function syncDailyStockPrices() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log("syncDailyStockPrices dilewati karena proses lain sedang berjalan.");
    return;
  }
  try {
    syncDailyStockPricesCore_();
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function syncDailyStockPricesCore_() {
  const ss = priceGetSpreadsheet_();

  // Pastikan lot Live sudah sinkron dengan SOA Okt 2026 + semua TC terbaru sebelum update harga
  if (typeof rebuildLivePortfolioFromAnchor_ === "function") {
    rebuildLivePortfolioFromAnchor_(ss);
  }

  const portSheet = ss.getSheetByName(PRICE_SYNC_CONFIG.PORTFOLIO_SHEET);
  if (!portSheet || portSheet.getLastRow() < 2) {
    Logger.log("Sheet STOCK_PORTFOLIO kosong.");
    return;
  }

  const headers = [
    "period_str", "timestamp", "symbol", "qty", "avg_price", "last_price",
    "buy_value", "market_value", "unrealized_rp", "unrealized_pct",
    "total_modal", "total_aset", "total_unrealized_rp", "equity_nab"
  ];
  const lastRow = portSheet.getLastRow();
  const lastCol = Math.max(portSheet.getLastColumn(), headers.length);
  const allRows = portSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

  const props = PropertiesService.getScriptProperties();
  const settingsAnchorYm = typeof readSettings_ === "function" ? readSettings_(ss).anchor_soa_ym : "";
  const anchorYm = props.getProperty("LATEST_OFFICIAL_SOA_YM") || settingsAnchorYm || PRICE_SYNC_CONFIG.DEFAULT_ANCHOR_SOA_YM;
  const now = new Date();
  const currentYm = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM");

  if (currentYm <= anchorYm) {
    Logger.log(`Bulan ${currentYm} sudah terkunci oleh SOA resmi (${anchorYm}).`);
    return;
  }

  const keptRows = [];
  let liveStockRows = [];
  const liveMfRows = [];

  allRows.forEach(row => {
    const rawPeriod = String(row[0] || "");
    const pKey = priceCanonicalYm_(rawPeriod);
    const sym = String(row[2] || "").toUpperCase().trim();
    if (!pKey || !sym || sym === "IDR") return;

    const isMf = sym.startsWith("RD:") || sym.startsWith("MF:");
    const isLive = /\(live\)/i.test(rawPeriod);

    if (isLive && isMf) {
      liveMfRows.push(row.slice(0, lastCol));
    } else if (!isMf && (isLive || pKey > anchorYm)) {
      liveStockRows.push(row.slice(0, lastCol));
    } else {
      keptRows.push(row.slice(0, lastCol));
    }
  });

  if (liveStockRows.length === 0) {
    Logger.log("Tidak ada posisi saham (Live) untuk diupdate.");
    return;
  }

  const liveBySym = {};
  liveStockRows.forEach(r => {
    const sym = String(r[2] || "").toUpperCase().trim();
    if (sym) liveBySym[sym] = r;
  });
  liveStockRows = Object.values(liveBySym);

  const stockTickers = liveStockRows
    .map(r => String(r[2] || "").toUpperCase().trim())
    .filter(sym => /^[A-Z]{4}$/.test(sym) && sym !== "IDR");

  const priceMap = {};
  const livePriceTableRows = [];
  const updatedAtStr = Utilities.formatDate(now, "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";

  stockTickers.forEach(sym => {
    let quote = fetchYahooIdxPrice_(sym);
    if (!quote || !quote.price) {
      quote = fetchGoogleFinanceFallback_(ss, sym);
    }
    if (quote && quote.price > 0) {
      priceMap[sym] = quote;
      livePriceTableRows.push([
        sym, quote.price, quote.prevClose || 0, quote.changePct || 0, quote.source, updatedAtStr
      ]);
      Logger.log(`${sym}: Rp ${quote.price} (${quote.changePct >= 0 ? "+" : ""}${quote.changePct}%) [${quote.source}]`);
    }
    Utilities.sleep(250);
  });

  if (livePriceTableRows.length > 0) {
    saveLivePricesSheet_(ss, livePriceTableRows);
  }

  const [cy, cm] = currentYm.split("-").map(n => parseInt(n, 10));
  const livePeriodLabel = `${BULAN_ID_PRICE[cm - 1]} ${cy} (Live)`;
  const liveTs = new Date(`${cy}-${String(cm).padStart(2, "0")}-01T00:00:00+07:00`).getTime();

  let updatedCount = 0;
  liveStockRows.forEach(row => {
    const sym = String(row[2] || "").toUpperCase().trim();
    const qty = Number(row[3]) || 0;
    const buyVal = Number(row[6]) || Math.round(qty * (Number(row[4]) || 0));

    row[0] = livePeriodLabel;
    row[1] = liveTs;

    if (priceMap[sym] && priceMap[sym].price > 0) {
      const newPrice = priceMap[sym].price;
      const newMktVal = Math.round(qty * newPrice);
      const newUnRp = newMktVal - buyVal;
      const newUnPct = buyVal > 0 ? priceRound2_((newUnRp / buyVal) * 100) : 0;

      row[5] = newPrice;
      row[7] = newMktVal;
      row[8] = newUnRp;
      row[9] = newUnPct;
      updatedCount++;
    }
  });

  const totalModal = liveStockRows.reduce((acc, r) => acc + (Number(r[6]) || 0), 0);
  const totalAset = liveStockRows.reduce((acc, r) => acc + (Number(r[7]) || 0), 0);
  const totalUnreal = totalAset - totalModal;

  liveStockRows.forEach(r => {
    r[10] = totalModal;
    r[11] = totalAset;
    r[12] = totalUnreal;
    r[13] = totalAset;
  });

  liveMfRows.forEach(r => {
    r[0] = livePeriodLabel;
    r[1] = liveTs;
  });

  const merged = keptRows.concat(liveStockRows).concat(liveMfRows);
  priceWriteRowsSafely_(portSheet, merged, headers.length, [1], lastRow, lastCol);

  Logger.log(`Selesai: ${updatedCount}/${stockTickers.length} harga saham diupdate (${livePeriodLabel}). Total Saham: Rp ${totalAset.toLocaleString("id-ID")} + ${liveMfRows.length} Reksa Dana.`);

  try {
    snapshotDailyNetWorth_(ss);
  } catch (nwErr) {
    Logger.log("Snapshot Net Worth harian dilewati: " + (nwErr && nwErr.message ? nwErr.message : nwErr));
  }
}

function fetchYahooIdxPrice_(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}.JK?interval=1d&range=5d`;
  try {
    const res = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" }
    });
    if (res.getResponseCode() !== 200) return null;
    const json = JSON.parse(res.getContentText());
    const result = json && json.chart && json.chart.result && json.chart.result[0];
    if (!result) return null;
    const meta = result.meta || {};
    let price = Number(meta.regularMarketPrice) || 0;
    const prevClose = Number(meta.chartPreviousClose || meta.previousClose) || 0;
    if (!price && result.indicators && result.indicators.quote && result.indicators.quote[0]) {
      const closes = result.indicators.quote[0].close || [];
      for (let i = closes.length - 1; i >= 0; i--) {
        if (closes[i] && Number(closes[i]) > 0) { price = Number(closes[i]); break; }
      }
    }
    if (!price || price <= 0) return null;
    const changePct = prevClose > 0 ? priceRound2_(((price - prevClose) / prevClose) * 100) : 0;
    return { price: Math.round(price), prevClose: Math.round(prevClose), changePct, source: "Yahoo IDX" };
  } catch (err) {
    Logger.log(`Yahoo error [${symbol}]: ${err.message}`);
    return null;
  }
}

function fetchGoogleFinanceFallback_(ss, symbol) {
  try {
    const sheet = priceGetOrCreateSheet_(ss, PRICE_SYNC_CONFIG.LIVE_PRICES_SHEET, [
      "symbol", "last_price", "prev_close", "change_pct", "source", "updated_at"
    ]);
    const cell = sheet.getRange("H1");
    cell.setFormula(`=IFERROR(GOOGLEFINANCE("IDX:${symbol}", "price"), 0)`);
    SpreadsheetApp.flush();
    Utilities.sleep(800);
    const val = Number(cell.getValue()) || 0;
    cell.clearContent();
    if (val > 0) return { price: Math.round(val), prevClose: 0, changePct: 0, source: "GoogleFinance" };
  } catch (_) {}
  return null;
}

function priceWriteRowsSafely_(sheet, rows, minCols, textCols, oldLastRow, oldLastCol) {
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

function saveLivePricesSheet_(ss, rows) {
  const headers = ["symbol", "last_price", "prev_close", "change_pct", "source", "updated_at"];
  const sheet = priceGetOrCreateSheet_(ss, PRICE_SYNC_CONFIG.LIVE_PRICES_SHEET, headers);
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), headers.length);
  priceWriteRowsSafely_(sheet, rows, headers.length, [6], lastRow, lastCol);
}

function priceGetSpreadsheet_() {
  if (PRICE_SYNC_CONFIG.SPREADSHEET_ID) return SpreadsheetApp.openById(PRICE_SYNC_CONFIG.SPREADSHEET_ID);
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

function priceGetOrCreateSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) { sheet = ss.insertSheet(name); sheet.appendRow(headers); }
  return sheet;
}

function priceRound2_(num) {
  return Math.round((Number(num) || 0) * 100) / 100;
}

function priceCanonicalYm_(rawVal) {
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

// ==================== DAILY NET WORTH SNAPSHOT & BACKFILL (NET_WORTH_DAILY) ====================
const NW_DAILY_SHEET = "NET_WORTH_DAILY";
const NW_DAILY_HEADERS = [
  "date_ymd", "total_aset_bersih", "cash_bersih", "saldo_bca", "cash_rdn",
  "tagihan_cc", "stock_aset", "mf_aset", "bond_aset", "source", "updated_at"
];

function isNwMutualFundSym_(sym) {
  const s = String(sym || "").toUpperCase().trim();
  return s.indexOf("RD:") === 0 || s.indexOf("MF:") === 0;
}

function isNwBondSym_(sym) {
  const s = String(sym || "").toUpperCase().trim();
  if (s.indexOf("OBL:") === 0 || s.indexOf("SBN:") === 0) return true;
  return /^(FR|PBS|ORI|SR|ST|SBR)\d{2,4}$/.test(s);
}

function nwCanonicalYmd_(rawVal) {
  if (rawVal instanceof Date) {
    return Utilities.formatDate(rawVal, "Asia/Jakarta", "yyyy-MM-dd");
  }
  const num = Number(rawVal);
  if (isFinite(num) && num > 100000000000) {
    return Utilities.formatDate(new Date(num), "Asia/Jakarta", "yyyy-MM-dd");
  }
  const s = String(rawVal || "").trim();
  if (!s) return "";
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${("0" + iso[2]).slice(-2)}-${("0" + iso[3]).slice(-2)}`;
  }
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${("0" + dmy[2]).slice(-2)}-${("0" + dmy[1]).slice(-2)}`;
  }
  return "";
}

function nwAddDaysYmd_(ymd, deltaDays) {
  const parts = String(ymd).split("-").map(n => parseInt(n, 10));
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
  const y = dt.getUTCFullYear();
  const m = ("0" + (dt.getUTCMonth() + 1)).slice(-2);
  const d = ("0" + dt.getUTCDate()).slice(-2);
  return `${y}-${m}-${d}`;
}

function readLatestLivePortfolioStateServer_(ss) {
  const portSheet = ss.getSheetByName(PRICE_SYNC_CONFIG.PORTFOLIO_SHEET);
  const rows = portSheet && portSheet.getLastRow() >= 2
    ? portSheet.getRange(2, 1, portSheet.getLastRow() - 1, Math.max(portSheet.getLastColumn(), 10)).getValues()
    : [];

  let targetYm = "";
  rows.forEach(r => {
    const pKey = priceCanonicalYm_(r[0]);
    const isLive = /\(live\)/i.test(String(r[0] || ""));
    if (isLive) targetYm = "LIVE";
    else if (targetYm !== "LIVE" && /^\d{4}-\d{2}$/.test(pKey) && pKey > targetYm) targetYm = pKey;
  });

  const stockHoldings = {};
  let stockAset = 0;
  let mfAset = 0;
  let bondAset = 0;

  rows.forEach(r => {
    const rawPeriod = String(r[0] || "");
    const pKey = priceCanonicalYm_(rawPeriod);
    const isLive = /\(live\)/i.test(rawPeriod);
    if (targetYm === "LIVE" ? !isLive : pKey !== targetYm) return;

    const sym = String(r[2] || "").toUpperCase().trim();
    if (!sym || sym === "IDR") return;
    const qty = Number(r[3]) || 0;
    const lastPx = Number(r[5]) || 0;
    const mktVal = Number(r[7]) || Math.round(qty * lastPx);
    if (qty <= 0 && mktVal <= 0) return;

    if (isNwMutualFundSym_(sym)) {
      mfAset += mktVal;
    } else if (isNwBondSym_(sym)) {
      bondAset += mktVal;
    } else if (/^[A-Z]{4}$/.test(sym)) {
      stockHoldings[sym] = {
        symbol: sym,
        qty: (stockHoldings[sym] ? stockHoldings[sym].qty : 0) + qty,
        last_price: lastPx,
        market_value: (stockHoldings[sym] ? stockHoldings[sym].market_value : 0) + mktVal
      };
      stockAset += mktVal;
    }
  });

  return {
    stockHoldings,
    stockAset: Math.round(stockAset),
    mfAset: Math.round(mfAset),
    bondAset: Math.round(bondAset)
  };
}

function readExistingNetWorthDailyMap_(ss) {
  const sheet = ss.getSheetByName(NW_DAILY_SHEET);
  const map = {};
  if (!sheet || sheet.getLastRow() < 2) return map;
  const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, NW_DAILY_HEADERS.length).getValues();
  vals.forEach(r => {
    const ymd = nwCanonicalYmd_(r[0]);
    if (!ymd) return;
    map[ymd] = {
      date_ymd: ymd,
      total_aset_bersih: Math.round(Number(r[1]) || 0),
      cash_bersih: Math.round(Number(r[2]) || 0),
      saldo_bca: Math.round(Number(r[3]) || 0),
      cash_rdn: Math.round(Number(r[4]) || 0),
      tagihan_cc: Math.round(Number(r[5]) || 0),
      stock_aset: Math.round(Number(r[6]) || 0),
      mf_aset: Math.round(Number(r[7]) || 0),
      bond_aset: Math.round(Number(r[8]) || 0),
      source: String(r[9] || "SNAPSHOT"),
      updated_at: String(r[10] || "")
    };
  });
  return map;
}

function writeNetWorthDailyMap_(ss, map) {
  const sheet = priceGetOrCreateSheet_(ss, NW_DAILY_SHEET, NW_DAILY_HEADERS);
  const list = Object.values(map).sort((a, b) => a.date_ymd.localeCompare(b.date_ymd));
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), NW_DAILY_HEADERS.length);
  const rows = list.map(it => [
    it.date_ymd,
    Math.round(it.total_aset_bersih || 0),
    Math.round(it.cash_bersih || 0),
    Math.round(it.saldo_bca || 0),
    Math.round(it.cash_rdn || 0),
    Math.round(it.tagihan_cc || 0),
    Math.round(it.stock_aset || 0),
    Math.round(it.mf_aset || 0),
    Math.round(it.bond_aset || 0),
    String(it.source || "SNAPSHOT"),
    String(it.updated_at || "")
  ]);
  priceWriteRowsSafely_(sheet, rows, NW_DAILY_HEADERS.length, [1, 11], lastRow, lastCol);
}

function snapshotDailyNetWorth_(ss) {
  const now = new Date();
  const todayYmd = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd");
  const updatedAt = Utilities.formatDate(now, "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";

  const settings = typeof readSettings_ === "function" ? readSettings_(ss) : {};
  const transactions = typeof readSheetObjects_ === "function" ? readSheetObjects_(ss, "TRANSACT") : [];
  const stockTransactions = typeof readSheetObjects_ === "function" ? readSheetObjects_(ss, "STOCK_TRANSACTIONS") : [];
  const cashAnchors = typeof readCashAnchors_ === "function" ? readCashAnchors_(ss) : {};
  const cashTransfers = typeof readCashTransfers_ === "function" ? readCashTransfers_(ss) : [];
  const latestPos = typeof readLatestCashPosition_ === "function" ? readLatestCashPosition_(ss) : {};

  const cashPos = typeof computeLiveCashPositionServer_ === "function"
    ? computeLiveCashPositionServer_(cashAnchors, latestPos, transactions, stockTransactions, cashTransfers, settings)
    : latestPos;

  const pf = readLatestLivePortfolioStateServer_(ss);
  const saldoBca = Math.round(Number(cashPos.saldo_bca) || 0);
  const cashRdn = Math.round(Number(cashPos.cash_rdn) || 0);
  const tagihanCc = Math.round(Number(cashPos.tagihan_cc) || 0);
  const cashBersih = Math.round(saldoBca + cashRdn - tagihanCc);
  const totalAsetBersih = Math.round(cashBersih + pf.stockAset + pf.mfAset + pf.bondAset);

  const rowObj = {
    date_ymd: todayYmd,
    total_aset_bersih: totalAsetBersih,
    cash_bersih: cashBersih,
    saldo_bca: saldoBca,
    cash_rdn: cashRdn,
    tagihan_cc: tagihanCc,
    stock_aset: pf.stockAset,
    mf_aset: pf.mfAset,
    bond_aset: pf.bondAset,
    source: "SNAPSHOT",
    updated_at: updatedAt
  };

  const map = readExistingNetWorthDailyMap_(ss);
  map[todayYmd] = rowObj;
  writeNetWorthDailyMap_(ss, map);
  return rowObj;
}

function fetchYahooDailySeriesBatch_(symbols, rangeStr) {
  const unique = [];
  const seen = {};
  (symbols || []).forEach(s => {
    const clean = String(s || "").toUpperCase().trim();
    if (/^[A-Z]{4}$/.test(clean) && !seen[clean]) {
      seen[clean] = true;
      unique.push(clean);
    }
  });
  const seriesBySym = {};
  if (!unique.length) return seriesBySym;

  const requests = unique.map(sym => ({
    url: `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}.JK?interval=1d&range=${encodeURIComponent(rangeStr || "2mo")}`,
    muteHttpExceptions: true,
    headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36" }
  }));

  try {
    const responses = UrlFetchApp.fetchAll(requests);
    responses.forEach((res, idx) => {
      const sym = unique[idx];
      seriesBySym[sym] = {};
      if (!res || res.getResponseCode() !== 200) return;
      try {
        const json = JSON.parse(res.getContentText());
        const result = json && json.chart && json.chart.result && json.chart.result[0];
        if (!result) return;
        const timestamps = result.timestamp || [];
        const quotes = result.indicators && result.indicators.quote && result.indicators.quote[0];
        const closes = quotes && quotes.close ? quotes.close : [];
        for (let i = 0; i < timestamps.length; i++) {
          const ts = Number(timestamps[i]) * 1000;
          const cl = Number(closes[i]);
          if (ts > 0 && isFinite(cl) && cl > 0) {
            const ymd = Utilities.formatDate(new Date(ts), "Asia/Jakarta", "yyyy-MM-dd");
            seriesBySym[sym][ymd] = Math.round(cl);
          }
        }
      } catch (_) {}
    });
  } catch (err) {
    Logger.log("fetchYahooDailySeriesBatch_ error: " + (err && err.message ? err.message : err));
  }
  return seriesBySym;
}

function backfillNetWorthDaily_(ss, days, options) {
  const forceOverwriteSnapshots = Boolean(options && options.forceOverwriteSnapshots);
  const lookbackDays = Math.max(7, Math.min(90, Number(days) || 35));
  const now = new Date();
  const todayYmd = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd");
  const updatedAt = Utilities.formatDate(now, "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";

  const settings = typeof readSettings_ === "function" ? readSettings_(ss) : {};
  const transactions = typeof readSheetObjects_ === "function" ? readSheetObjects_(ss, "TRANSACT") : [];
  const stockTransactions = typeof readSheetObjects_ === "function" ? readSheetObjects_(ss, "STOCK_TRANSACTIONS") : [];
  const cashAnchors = typeof readCashAnchors_ === "function" ? readCashAnchors_(ss) : {};
  const cashTransfers = typeof readCashTransfers_ === "function" ? readCashTransfers_(ss) : [];
  const latestPos = typeof readLatestCashPosition_ === "function" ? readLatestCashPosition_(ss) : {};

  const cashPos = typeof computeLiveCashPositionServer_ === "function"
    ? computeLiveCashPositionServer_(cashAnchors, latestPos, transactions, stockTransactions, cashTransfers, settings)
    : latestPos;

  const livePf = readLatestLivePortfolioStateServer_(ss);
  const startCutoffYmd = nwAddDaysYmd_(todayYmd, -(lookbackDays + 15));

  // Deduplicate Stock BUY/SELL transactions identically to client portfolioAnalytics (TC wins over SOA)
  const rawTrades = [];
  const cashDeltaByYmd = {};
  const mfDeltaByYmd = {};
  const bondDeltaByYmd = {};
  const addMap = (m, k, v) => { m[k] = (m[k] || 0) + v; };

  const seenDivSig = {};
  const seenPenSig = {};

  (stockTransactions || []).forEach(st => {
    const ymd = nwCanonicalYmd_(st.date_str);
    if (!ymd || ymd < startCutoffYmd || ymd > todayYmd) return;
    const cat = String(st.category || "").trim();
    const desc = String(st.description || "").trim();
    const amt = Number(st.amount) || 0;
    if (amt <= 0) return;

    if (/dividen/i.test(cat) || /Dividend\s+[A-Z]{4}\b/i.test(desc)) {
      const refM = desc.match(/Ref:\s*([A-Z0-9_-]+)/i);
      const symM = desc.match(/Dividend\s+([A-Z]{4})\b/i);
      const sig = refM ? refM[1] : `${ymd}|${symM ? symM[1] : ""}|${Math.round(amt)}`;
      if (!seenDivSig[sig]) {
        seenDivSig[sig] = true;
        addMap(cashDeltaByYmd, ymd, amt);
      }
      return;
    }
    if (/kupon/i.test(cat) || /Bond\s+Interest/i.test(desc)) {
      const sig = `CPN|${ymd}|${Math.round(amt)}`;
      if (!seenDivSig[sig]) {
        seenDivSig[sig] = true;
        addMap(cashDeltaByYmd, ymd, amt);
      }
      return;
    }
    if (/denda/i.test(cat) || /^Interest\s+\(\d+\)/i.test(desc)) {
      const sig = `PEN|${ymd}|${Math.round(amt)}`;
      if (!seenPenSig[sig]) {
        seenPenSig[sig] = true;
        addMap(cashDeltaByYmd, ymd, -amt);
      }
      return;
    }
    if (/^Beli\s+Obligasi$/i.test(cat)) {
      addMap(cashDeltaByYmd, ymd, -amt);
      addMap(bondDeltaByYmd, ymd, amt);
      return;
    }
    if (/^(Jual\s+Obligasi|Redeem\s+Obligasi)$/i.test(cat)) {
      addMap(cashDeltaByYmd, ymd, amt);
      addMap(bondDeltaByYmd, ymd, -amt);
      return;
    }
    if (/^Beli\s+Reksa\s+Dana$/i.test(cat)) {
      addMap(mfDeltaByYmd, ymd, amt);
      if (/\bvia\s+rdn\b/i.test(desc)) addMap(cashDeltaByYmd, ymd, -amt);
      return;
    }
    if (/^Jual\s+Reksa\s+Dana$/i.test(cat)) {
      addMap(mfDeltaByYmd, ymd, -amt);
      if (/(?:->|ke)\s*rdn\b/i.test(desc)) addMap(cashDeltaByYmd, ymd, amt);
      return;
    }
    if (/^Beli\s+IPO$/i.test(cat)) {
      addMap(cashDeltaByYmd, ymd, -amt);
      return;
    }
    if (/^Refund\s+IPO$/i.test(cat)) {
      addMap(cashDeltaByYmd, ymd, amt);
      return;
    }

    let side = "";
    let sym = "";
    let qty = 0;
    const mId = desc.match(/^(Beli|Jual)\s+saham\s+([A-Z]{4})\s*[—\-–]\s*([\d,]+)\s*lembar/i);
    const mSoa = desc.match(/([BS])\s*:\s*RG\s+([A-Z]{4})\s+([\d,]+)\s*@/i);
    if (mId) {
      side = mId[1].toLowerCase() === "beli" ? "BUY" : "SELL";
      sym = mId[2].toUpperCase();
      qty = Math.round(Number(mId[3].replace(/,/g, "")) || 0);
    } else if (mSoa) {
      side = mSoa[1].toUpperCase() === "B" ? "BUY" : "SELL";
      sym = mSoa[2].toUpperCase();
      qty = Math.round(Number(mSoa[3].replace(/,/g, "")) || 0);
    }
    if (side && sym && qty > 0) {
      const refM = desc.match(/(?:TC\s+|SOA\s+)?Ref:\s*(\d{5,8})/i);
      const isTc = /\bTC\s+Ref:/i.test(desc) || /\[TC\]/i.test(desc);
      rawTrades.push({ ymd, side, sym, qty, amt: Math.round(amt), ref: refM ? refM[1] : "", isTc });
    }
  });

  // Sort TC first for exact dedup
  rawTrades.sort((a, b) => (a.isTc === b.isTc ? 0 : a.isTc ? -1 : 1));
  const tradesByYmd = {};
  const seenRefs = {};
  const seenSig = {};
  rawTrades.forEach(tr => {
    if (tr.ref) {
      const rk = `${tr.ymd}|${tr.ref}|${tr.sym}`;
      if (seenRefs[rk]) return;
      seenRefs[rk] = true;
    }
    const sk = `${tr.ymd}|${tr.side}|${tr.sym}|${tr.qty}|${tr.amt}`;
    if (seenSig[sk] !== undefined && (!tr.ref || !seenSig[sk] || seenSig[sk] === tr.ref)) return;
    if (seenSig[sk] === undefined) seenSig[sk] = tr.ref || "";
    if (!tradesByYmd[tr.ymd]) tradesByYmd[tr.ymd] = [];
    tradesByYmd[tr.ymd].push(tr);
    addMap(cashDeltaByYmd, tr.ymd, tr.side === "BUY" ? -tr.amt : tr.amt);
  });

  // Process TRANSACT cash deltas (excluding internal RDN deposits/withdrawals & RDN-only rows)
  (transactions || []).forEach(tx => {
    const dt = Number(tx.date) || 0;
    if (dt <= 0) return;
    const ymd = Utilities.formatDate(new Date(dt), "Asia/Jakarta", "yyyy-MM-dd");
    if (ymd < startCutoffYmd || ymd > todayYmd) return;
    const amt = Number(tx.amount) || 0;
    if (amt <= 0) return;
    if (typeof isRdnOnlyTxServer_ === "function" && isRdnOnlyTxServer_(tx)) return;
    if (Number(tx.type) === 1) {
      if (typeof isWithdrawRdnTxServer_ === "function" && isWithdrawRdnTxServer_(tx, settings)) return;
      if (Number(tx.id_category) === 1) return;
      addMap(cashDeltaByYmd, ymd, amt);
    } else {
      const isDep = typeof isDepositRdnTxServer_ === "function" && isDepositRdnTxServer_(tx, settings);
      if (isDep) return; // Internal BCA -> RDN transfer (0 delta to cashBersih)
      addMap(cashDeltaByYmd, ymd, -amt);
      if (Number(tx.id_category) === 42 && !mfDeltaByYmd[ymd]) {
        // Unmirrored Bibit / Reksa Dana purchase from BCA
        addMap(mfDeltaByYmd, ymd, amt);
      }
    }
  });

  const tickerSet = {};
  Object.keys(livePf.stockHoldings).forEach(s => { tickerSet[s] = true; });
  Object.values(tradesByYmd).forEach(list => list.forEach(tr => { tickerSet[tr.sym] = true; }));
  const allTickers = Object.keys(tickerSet);
  const yahooRange = lookbackDays > 45 ? "6mo" : "3mo";
  const priceSeries = fetchYahooDailySeriesBatch_(allTickers, yahooRange);

  const qtyBySym = {};
  const fallbackPx = {};
  Object.keys(livePf.stockHoldings).forEach(s => {
    qtyBySym[s] = livePf.stockHoldings[s].qty;
    fallbackPx[s] = livePf.stockHoldings[s].last_price;
  });

  function resolveClosePrice_(sym, targetYmd) {
    const m = priceSeries[sym] || {};
    if (m[targetYmd] > 0) return m[targetYmd];
    for (let back = 1; back <= 10; back++) {
      const prevD = nwAddDaysYmd_(targetYmd, -back);
      if (m[prevD] > 0) return m[prevD];
    }
    return fallbackPx[sym] || 0;
  }

  let curCashBersih = Math.round((Number(cashPos.saldo_bca) || 0) + (Number(cashPos.cash_rdn) || 0) - (Number(cashPos.tagihan_cc) || 0));
  let curMfAset = livePf.mfAset;
  let curBondAset = livePf.bondAset;

  const existingMap = readExistingNetWorthDailyMap_(ss);
  let overwrittenSnapshots = 0;

  for (let k = 0; k < lookbackDays; k++) {
    const dYmd = nwAddDaysYmd_(todayYmd, -k);
    let dayStockAset = 0;
    if (k === 0) {
      dayStockAset = livePf.stockAset;
    } else {
      Object.keys(qtyBySym).forEach(sym => {
        const q = Number(qtyBySym[sym]) || 0;
        if (q > 0) {
          dayStockAset += Math.round(q * resolveClosePrice_(sym, dYmd));
        }
      });
    }

    const rowTotal = Math.round(curCashBersih + dayStockAset + curMfAset + curBondAset);
    const hadPastSnap = k > 0 && existingMap[dYmd] && existingMap[dYmd].source === "SNAPSHOT";
    const keepExistingSnap = !forceOverwriteSnapshots && hadPastSnap;

    if (!keepExistingSnap) {
      if (forceOverwriteSnapshots && hadPastSnap) overwrittenSnapshots++;
      existingMap[dYmd] = {
        date_ymd: dYmd,
        total_aset_bersih: rowTotal,
        cash_bersih: Math.round(curCashBersih),
        saldo_bca: k === 0 ? Math.round(Number(cashPos.saldo_bca) || 0) : 0,
        cash_rdn: k === 0 ? Math.round(Number(cashPos.cash_rdn) || 0) : 0,
        tagihan_cc: k === 0 ? Math.round(Number(cashPos.tagihan_cc) || 0) : 0,
        stock_aset: Math.round(dayStockAset),
        mf_aset: Math.round(curMfAset),
        bond_aset: Math.round(curBondAset),
        source: k === 0 ? "SNAPSHOT" : "BACKFILL",
        updated_at: updatedAt
      };
    }

    // Undo dYmd's activity before moving to dYmd - 1
    (tradesByYmd[dYmd] || []).forEach(tr => {
      const curQ = Number(qtyBySym[tr.sym]) || 0;
      qtyBySym[tr.sym] = tr.side === "BUY" ? Math.max(0, curQ - tr.qty) : curQ + tr.qty;
    });
    curCashBersih = Math.round(curCashBersih - (cashDeltaByYmd[dYmd] || 0));
    curMfAset = Math.max(0, Math.round(curMfAset - (mfDeltaByYmd[dYmd] || 0)));
    curBondAset = Math.max(0, Math.round(curBondAset - (bondDeltaByYmd[dYmd] || 0)));
  }

  writeNetWorthDailyMap_(ss, existingMap);
  return { totalRows: Object.keys(existingMap).length, tickers: allTickers.length, overwrittenSnapshots: overwrittenSnapshots };
}
