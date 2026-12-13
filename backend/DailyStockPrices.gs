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
      liveMfRows.push(row.slice(0, headers.length));
    } else if (!isMf && (isLive || pKey > anchorYm)) {
      liveStockRows.push(row.slice(0, headers.length));
    } else {
      keptRows.push(row.slice(0, headers.length));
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
  portSheet.getRange(2, 1, lastRow - 1, lastCol).clearContent();
  if (merged.length > 0) {
    portSheet.getRange(2, 1, merged.length, 1).setNumberFormat("@");
    portSheet.getRange(2, 1, merged.length, headers.length).setValues(merged);
  }

  Logger.log(`Selesai: ${updatedCount}/${stockTickers.length} harga saham diupdate (${livePeriodLabel}). Total Saham: Rp ${totalAset.toLocaleString("id-ID")} + ${liveMfRows.length} Reksa Dana.`);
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

function saveLivePricesSheet_(ss, rows) {
  const headers = ["symbol", "last_price", "prev_close", "change_pct", "source", "updated_at"];
  const sheet = priceGetOrCreateSheet_(ss, PRICE_SYNC_CONFIG.LIVE_PRICES_SHEET, headers);
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) sheet.getRange(2, 1, lastRow - 1, headers.length).clearContent();
  sheet.getRange(2, 6, rows.length, 1).setNumberFormat("@");
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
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
