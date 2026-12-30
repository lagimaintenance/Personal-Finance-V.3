/**
 * Google Apps Script Backend - Personal Finance v3.0 (Unified Single-Truth Engine)
 * Satu kode identik untuk Rifqi & Laura — otomatis membaca konfigurasi akun dari tab SETTINGS.
 *
 * Setup 1x di Project Settings -> Script Properties:
 *   - APP_PASSWORD   : password login web app
 *   - SPREADSHEET_ID : ID Google Sheets (opsional jika script dibuat dari Extensions -> Apps Script)
 *   - AI_API_KEY     : API key OpenRouter / DeepSeek / Groq (opsional)
 */

// Fail-closed: APP_PASSWORD wajib diisi di Project Settings -> Script Properties.

const SHEET_NAMES = {
  TRANSACT: "TRANSACT",
  CASH_POSITION: "CASH_POSITION",
  CASH_ANCHORS: "CASH_ANCHORS",
  CASH_TRANSFERS: "CASH_TRANSFERS",
  STOCK_PORTFOLIO: "STOCK_PORTFOLIO",
  STOCK_TRANSACTIONS: "STOCK_TRANSACTIONS",
  STOCKBIT_CASHFLOW: "STOCKBIT_CASHFLOW",
  CATEGORY: "CATEGORY",
  CATEGORY_RULES: "CATEGORY_RULES",
  MONTHLY_BUDGET: "MONTHLY_BUDGET",
  SETTINGS: "SETTINGS",
  AI_FEEDBACK: "AI_FEEDBACK",
  AI_MEMORY: "AI_MEMORY",
  NET_WORTH_DAILY: "NET_WORTH_DAILY"
};

const DEFAULT_CATEGORIES = [
  // Pemasukan (TYPE: 1)
  { _id: 1, NAME: "Saldo Awal", TYPE: 1 },
  { _id: 2, NAME: "Dividen / Bunga", TYPE: 1 },
  { _id: 3, NAME: "Gaji", TYPE: 1 },
  { _id: 4, NAME: "Bonus & THR", TYPE: 1 },
  { _id: 5, NAME: "Usaha / Sampingan", TYPE: 1 },
  { _id: 6, NAME: "Investasi (Masuk)", TYPE: 1 },
  { _id: 7, NAME: "Pengembalian Dana / Transfer Masuk", TYPE: 1 },
  { _id: 8, NAME: "Hadiah (Masuk)", TYPE: 1 },
  { _id: 9, NAME: "Hibah / Beasiswa", TYPE: 1 },
  { _id: 10, NAME: "Penjualan Barang", TYPE: 1 },
  { _id: 11, NAME: "Pemberian / Keluarga", TYPE: 1 },
  { _id: 12, NAME: "Pemasukan Lainnya", TYPE: 1 },
  { _id: 41, NAME: "Penyesuaian Pemasukan", TYPE: 1 },
  { _id: 43, NAME: "Reimburse / Kantor", TYPE: 1 },
  // Pengeluaran (TYPE: 0 — kelompok besar, tidak terlalu spesifik)
  { _id: 13, NAME: "Asuransi", TYPE: 0 },
  { _id: 14, NAME: "Keluarga", TYPE: 0 },
  { _id: 15, NAME: "Belanja", TYPE: 0 },
  { _id: 17, NAME: "Donasi & Zakat", TYPE: 0 },
  { _id: 18, NAME: "Elektronik & Gadget", TYPE: 0 },
  { _id: 19, NAME: "Hadiah & Kado", TYPE: 0 },
  { _id: 20, NAME: "Hewan Peliharaan", TYPE: 0 },
  { _id: 21, NAME: "Hiburan", TYPE: 0 },
  { _id: 22, NAME: "Olahraga & Hobi", TYPE: 0 },
  { _id: 24, NAME: "Kesehatan", TYPE: 0 },
  { _id: 25, NAME: "Makanan & Minuman", TYPE: 0 },
  { _id: 26, NAME: "Kendaraan & Servis", TYPE: 0 },
  { _id: 27, NAME: "Pajak & Administrasi", TYPE: 0 },
  { _id: 28, NAME: "Sosial / Sedekah", TYPE: 0 },
  { _id: 30, NAME: "Pakaian & Laundry", TYPE: 0 },
  { _id: 31, NAME: "Pendidikan / Buku", TYPE: 0 },
  { _id: 32, NAME: "Rumah Tangga & Perabot", TYPE: 0 },
  { _id: 33, NAME: "Rumah / Kos", TYPE: 0 },
  { _id: 35, NAME: "Tagihan", TYPE: 0 },
  { _id: 37, NAME: "Pulsa & Data", TYPE: 0 },
  { _id: 38, NAME: "Transportasi", TYPE: 0 },
  { _id: 39, NAME: "Lain-lain", TYPE: 0 },
  { _id: 40, NAME: "Penyesuaian / Lainnya", TYPE: 0 },
  { _id: 42, NAME: "Investasi", TYPE: 0 },
  { _id: 44, NAME: "Perlengkapan Harian", TYPE: 0 },
  { _id: 45, NAME: "Penampilan & Perawatan", TYPE: 0 },
  { _id: 46, NAME: "Utang / Kartu Kredit", TYPE: 0 },
  { _id: 47, NAME: "Travel & Akomodasi", TYPE: 0 }
];

function getConfiguredPassword_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty("APP_PASSWORD");
  return saved && saved.trim() ? saved.trim() : "";
}

function checkAuth_(password) {
  const expected = getConfiguredPassword_();
  if (!expected || !password) return false;
  return constantTimeEquals_(String(password).trim(), expected);
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  if (params.action === "ai_review") {
    return handleAiReviewGet_(params);
  }
  return jsonResponse_({
    status: "ok",
    service: "Personal Finance v3.2.1 API (Full Quant IDX Desk)",
    timestamp: new Date().toISOString()
  });
}

function isWriteAction_(action) {
  const readOnly = {
    verify: 1,
    getAll: 1,
    getCore: 1,
    getHistory: 1,
    td_get_config: 1,
    td_market_data: 1,
    td_strategist: 1,
    td_committee_judge: 1,
    td_aggregate_panel: 1,
    td_get_journal: 1,
    td_portfolio_audit: 1,
    td_scan_watchlist: 1,
    td_test_models: 1,
    aiChat: 1,
    ai_get_feedback: 1
  };
  return !readOnly[String(action || "")];
}

function doPost(e) {
  // Handle HTML form POST for AI Review approve/reject confirmation (HMAC + nonce protected, no password)
  const formParams = (e && e.parameter) || {};
  const postType = String((e && e.postData && e.postData.type) || "").toLowerCase();
  if (
    formParams.action === "ai_review" &&
    (postType.indexOf("application/x-www-form-urlencoded") !== -1 || postType.indexOf("multipart/form-data") !== -1 || !e || !e.postData || !e.postData.contents)
  ) {
    return handleAiReviewPost_(formParams);
  }

  let writeLock = null;
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : "{}";
    const payload = JSON.parse(raw);
    const action = payload.action || "getAll";
    const password = payload.password || "";
    const webhookSecret = payload.webhook_secret || "";
    const isWebhookAllowed = action === "ai_daily_notify" || action === "ai_get_feedback";

    const configuredPw = getConfiguredPassword_();
    const webhookOk = isWebhookAllowed && checkAiWebhookSecret_(webhookSecret);
    if (!configuredPw && !webhookOk) {
      return jsonResponse_({
        status: "error",
        code: "NOT_CONFIGURED",
        message: "Script Property APP_PASSWORD belum diisi di Google Apps Script."
      });
    }
    if (!checkAuth_(password) && !webhookOk) {
      return jsonResponse_({ status: "error", code: "UNAUTHORIZED", message: "Password salah atau tidak valid." });
    }

    if (isWriteAction_(action)) {
      writeLock = LockService.getScriptLock();
      if (!writeLock.tryLock(25000)) {
        return jsonResponse_({ status: "error", message: "Server sedang memproses pembaruan lain. Coba lagi sebentar." });
      }
    }

    const ss = getAppSpreadsheet_();

    if (action === "verify") {
      return jsonResponse_({ status: "ok", message: "Authenticated" });
    }

    if (action === "changePassword") {
      const newPass = String(payload.newPassword || "").trim();
      if (newPass.length < 12) {
        return jsonResponse_({ status: "error", message: "Password baru minimal 12 karakter." });
      }
      PropertiesService.getScriptProperties().setProperty("APP_PASSWORD", newPass);
      return jsonResponse_({ status: "ok", message: "Password berhasil diperbarui." });
    }

    if (action === "getAll") {
      const settings = readSettings_(ss);
      const transactions = readSheetObjects_(ss, SHEET_NAMES.TRANSACT);
      const stockTransactions = readSheetObjects_(ss, SHEET_NAMES.STOCK_TRANSACTIONS);
      const cashAnchors = readCashAnchors_(ss);
      const cashTransfers = readCashTransfers_(ss);
      const latestCashPos = readLatestCashPosition_(ss);
      const computedCashPos = computeLiveCashPositionServer_(
        cashAnchors,
        latestCashPos,
        transactions,
        stockTransactions,
        cashTransfers,
        settings
      );

      return jsonResponse_({
        status: "ok",
        data: {
          settings: settings,
          transactions: transactions,
          cashPosition: computedCashPos,
          cashAnchors: cashAnchors,
          cashTransfers: cashTransfers,
          stockPortfolio: readSheetObjects_(ss, SHEET_NAMES.STOCK_PORTFOLIO),
          stockTransactions: stockTransactions,
          stockbitCashflow: readSheetObjects_(ss, SHEET_NAMES.STOCKBIT_CASHFLOW),
          categories: readCategories_(ss),
          categoryRules: readCategoryRules_(ss),
          monthlyBudgets: readBudgets_(ss),
          budgetConfig: getBudgetConfig_(),
          contextSession: getContextSession_(),
          aiConfig: getAiConfigPublic_(),
          aiMemory: readAiMemory_(ss),
          netWorthDaily: readNetWorthDaily_(ss)
        }
      });
    }

    if (action === "getCore") {
      const settings = readSettings_(ss);
      const transactions = readSheetObjects_(ss, SHEET_NAMES.TRANSACT);
      const stockTransactions = readSheetObjects_(ss, SHEET_NAMES.STOCK_TRANSACTIONS);
      const cashAnchors = readCashAnchors_(ss);
      const cashTransfers = readCashTransfers_(ss);
      const latestCashPos = readLatestCashPosition_(ss);
      const computedCashPos = computeLiveCashPositionServer_(
        cashAnchors,
        latestCashPos,
        transactions,
        stockTransactions,
        cashTransfers,
        settings
      );

      const cutoffMs = Date.now() - 95 * 86400000;
      const toTxMs = tx => {
        const n = Number(tx && tx.date);
        if (isFinite(n) && n > 0) return n;
        const p = Date.parse(String((tx && tx.date) || ""));
        return isFinite(p) && p > 0 ? p : 0;
      };
      let recentTx = transactions.filter(tx => toTxMs(tx) >= cutoffMs);
      if (recentTx.length < 200 && transactions.length > recentTx.length) {
        recentTx = transactions
          .slice()
          .sort((a, b) => (toTxMs(b) - toTxMs(a)) || ((Number(b._id) || 0) - (Number(a._id) || 0)))
          .slice(0, 200);
      }

      return jsonResponse_({
        status: "ok",
        data: {
          partialHistory: true,
          totalTxCount: transactions.length,
          settings: settings,
          transactions: recentTx,
          cashPosition: computedCashPos,
          cashAnchors: cashAnchors,
          cashTransfers: cashTransfers,
          stockPortfolio: readSheetObjects_(ss, SHEET_NAMES.STOCK_PORTFOLIO),
          stockbitCashflow: readSheetObjects_(ss, SHEET_NAMES.STOCKBIT_CASHFLOW),
          categories: readCategories_(ss),
          categoryRules: readCategoryRules_(ss),
          monthlyBudgets: readBudgets_(ss),
          budgetConfig: getBudgetConfig_(),
          contextSession: getContextSession_(),
          aiConfig: getAiConfigPublic_(),
          aiMemory: readAiMemory_(ss)
        }
      });
    }

    if (action === "getHistory") {
      return jsonResponse_({
        status: "ok",
        data: {
          partialHistory: false,
          transactions: readSheetObjects_(ss, SHEET_NAMES.TRANSACT),
          stockTransactions: readSheetObjects_(ss, SHEET_NAMES.STOCK_TRANSACTIONS),
          netWorthDaily: readNetWorthDaily_(ss)
        }
      });
    }

    if (action === "saveSettings") {
      return jsonResponse_(saveSettings_(ss, payload));
    }

    if (action === "saveAiMemory") {
      return jsonResponse_(saveAiMemory_(ss, payload));
    }

    if (action === "deleteAiMemory") {
      return jsonResponse_(deleteAiMemory_(ss, payload));
    }

    if (action === "updateTransaction") {
      const txId = String(payload._id || "").trim();
      if (!txId) {
        return jsonResponse_({ status: "error", message: "_id transaksi wajib diisi." });
      }
      return jsonResponse_(updateSingleTransaction_(ss, txId, payload));
    }

    if (action === "batchUpdateTransactions") {
      const updates = Array.isArray(payload.updates) ? payload.updates : [];
      if (!updates.length) {
        return jsonResponse_({ status: "error", message: "Tidak ada perubahan transaksi untuk disimpan." });
      }
      return jsonResponse_(batchUpdateTransactions_(ss, updates));
    }

    if (action === "saveCategories") {
      const items = Array.isArray(payload.items) ? payload.items : [];
      return jsonResponse_(saveCategories_(ss, items));
    }

    if (action === "saveCategoryRule") {
      return jsonResponse_(saveCategoryRule_(ss, payload));
    }

    if (action === "deleteCategoryRule") {
      return jsonResponse_(deleteCategoryRule_(ss, payload.keyword, payload.tx_type));
    }

    if (action === "addTransactions") {
      const items = Array.isArray(payload.items) ? payload.items : [];
      if (!items.length) {
        return jsonResponse_({ status: "error", message: "Tidak ada transaksi untuk ditambahkan." });
      }
      return jsonResponse_(appendTransactions_(ss, items));
    }

    if (action === "deleteTransaction") {
      const txId = String(payload._id || "").trim();
      if (!txId) {
        return jsonResponse_({ status: "error", message: "_id transaksi wajib diisi." });
      }
      return jsonResponse_(deleteSingleTransaction_(ss, txId));
    }

    if (action === "batchDeleteTransactions") {
      const ids = Array.isArray(payload.ids) ? payload.ids : [];
      if (!ids.length) {
        return jsonResponse_({ status: "error", message: "Tidak ada _id transaksi untuk dihapus." });
      }
      return jsonResponse_(batchDeleteTransactions_(ss, ids));
    }

    if (action === "updateCashPosition") {
      return jsonResponse_(writeCashPosition_(ss, payload));
    }

    if (action === "saveCashAnchors") {
      return jsonResponse_(saveCashAnchors_(ss, payload));
    }

    if (action === "addCashTransfer") {
      return jsonResponse_(addCashTransfer_(ss, payload));
    }

    if (action === "deleteCashTransfer") {
      return jsonResponse_(deleteCashTransfer_(ss, payload.ref_no, payload.date_ms, payload.amount));
    }

    if (action === "saveBudgets") {
      const items = Array.isArray(payload.items) ? payload.items : [];
      const res = saveBudgets_(ss, items);
      if (payload.budgetConfig && typeof payload.budgetConfig === "object") {
        res.budgetConfig = saveBudgetConfigInternal_(payload.budgetConfig);
      } else {
        res.budgetConfig = getBudgetConfig_();
      }
      return jsonResponse_(res);
    }

    if (action === "saveBudgetConfig") {
      return jsonResponse_(saveBudgetConfig_(payload));
    }

    if (action === "setContextSession") {
      return jsonResponse_(setContextSession_(payload));
    }

    if (action === "clearContextSession") {
      return jsonResponse_(clearContextSession_());
    }

    if (action === "saveAiConfig") {
      return jsonResponse_(saveAiConfig_(payload));
    }

    if (action === "aiChat") {
      return jsonResponse_(callExternalAiChat_(payload));
    }

    if (action === "td_get_config") {
      return jsonResponse_(tdActionGetConfig_());
    }

    if (action === "td_save_config") {
      return jsonResponse_(tdActionSaveConfig_(payload));
    }

    if (action === "td_market_data") {
      return jsonResponse_(tdActionMarketData_(payload));
    }

    if (action === "td_strategist") {
      return jsonResponse_(tdActionStrategist_(payload));
    }

    if (action === "td_committee_judge") {
      return jsonResponse_(tdActionCommitteeJudge_(payload));
    }

    if (action === "td_aggregate_panel") {
      return jsonResponse_(tdActionAggregatePanel_(payload));
    }

    if (action === "td_save_journal") {
      return jsonResponse_(tdActionSaveJournal_(ss, payload));
    }

    if (action === "td_get_journal") {
      return jsonResponse_(tdActionGetJournal_(ss));
    }

    if (action === "td_resolve_journal") {
      return jsonResponse_(tdActionResolveJournal_(ss));
    }

    if (action === "td_portfolio_audit") {
      return jsonResponse_(tdActionPortfolioAudit_(payload));
    }

    if (action === "td_scan_watchlist") {
      return jsonResponse_(tdActionScanWatchlist_(payload));
    }

    if (action === "td_test_models") {
      return jsonResponse_(tdActionTestModels_(payload));
    }

    if (action === "upsertStockPeriod") {
      const periodStr = String(payload.period_str || "").trim();
      if (!periodStr) {
        return jsonResponse_({ status: "error", message: "period_str wajib diisi (contoh: Oktober 2026)." });
      }
      return jsonResponse_(upsertStockPeriodData_(ss, periodStr, payload));
    }

    if (action === "ai_save_github_config") {
      return jsonResponse_(saveAiReviewConfig_(payload));
    }

    if (action === "ai_daily_notify") {
      return jsonResponse_(handleAiDailyNotify_(ss, payload));
    }

    if (action === "ai_get_feedback") {
      return jsonResponse_(handleAiGetFeedback_(ss));
    }

    if (action === "nw_snapshot_today") {
      return jsonResponse_(handleNwSnapshotToday_(ss));
    }

    if (action === "nw_backfill_daily") {
      const days = Math.max(7, Math.min(90, Number(payload.days) || 35));
      const forceOverwriteSnapshots = Boolean(payload.forceOverwriteSnapshots || payload.recalcSnapshots);
      return jsonResponse_(handleNwBackfillDaily_(ss, days, forceOverwriteSnapshots));
    }

    return jsonResponse_({ status: "error", message: "Action tidak dikenali: " + action });
  } catch (err) {
    return jsonResponse_({ status: "error", message: err && err.message ? err.message : String(err) });
  } finally {
    if (writeLock) {
      try { writeLock.releaseLock(); } catch (_) {}
    }
  }
}

function readSheetObjects_(ss, sheetName) {
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0].map(h => String(h || "").trim());
  const rows = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(cell => cell === "" || cell === null || cell === undefined)) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c] || ("col_" + c);
      let val = row[c];
      if (val instanceof Date) val = val.getTime();
      obj[key] = val;
    }
    rows.push(obj);
  }
  return rows;
}

function readNetWorthDaily_(ss) {
  const rows = readSheetObjects_(ss, SHEET_NAMES.NET_WORTH_DAILY);
  if (!rows || !rows.length) return [];
  return rows
    .map(r => {
      let ymd = "";
      if (typeof r.date_ymd === "number" && r.date_ymd > 100000000000) {
        ymd = Utilities.formatDate(new Date(r.date_ymd), "Asia/Jakarta", "yyyy-MM-dd");
      } else {
        const s = String(r.date_ymd || "").trim();
        const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (m) ymd = m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2);
      }
      if (!ymd) return null;
      return {
        date_ymd: ymd,
        total_aset_bersih: Math.round(Number(r.total_aset_bersih) || 0),
        cash_bersih: Math.round(Number(r.cash_bersih) || 0),
        saldo_bca: Math.round(Number(r.saldo_bca) || 0),
        cash_rdn: Math.round(Number(r.cash_rdn) || 0),
        tagihan_cc: Math.round(Number(r.tagihan_cc) || 0),
        stock_aset: Math.round(Number(r.stock_aset) || 0),
        mf_aset: Math.round(Number(r.mf_aset) || 0),
        bond_aset: Math.round(Number(r.bond_aset) || 0),
        source: String(r.source || "SNAPSHOT"),
        updated_at: String(r.updated_at || "")
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.date_ymd.localeCompare(b.date_ymd));
}

function handleNwSnapshotToday_(ss) {
  if (typeof snapshotDailyNetWorth_ !== "function") {
    return { status: "error", message: "Fungsi snapshotDailyNetWorth_ belum tersedia." };
  }
  const snap = snapshotDailyNetWorth_(ss);
  return {
    status: "ok",
    data: readNetWorthDaily_(ss),
    snapshot: snap,
    message: snap ? "Snapshot Aset Bersih hari ini (" + snap.date_ymd + ") tersimpan." : "Snapshot disimpan."
  };
}

function handleNwBackfillDaily_(ss, days, forceOverwriteSnapshots) {
  if (typeof backfillNetWorthDaily_ !== "function") {
    return { status: "error", message: "Fungsi backfillNetWorthDaily_ belum tersedia." };
  }
  const forceFlag = Boolean(forceOverwriteSnapshots);
  const res = backfillNetWorthDaily_(ss, days || 35, { forceOverwriteSnapshots: forceFlag });
  const msg = forceFlag
    ? "Berhasil menghitung ulang " + (res.totalRows || 0) + " hari histori" +
      (res.overwrittenSnapshots > 0 ? " (termasuk " + res.overwrittenSnapshots + " snapshot lama)" : "") +
      " dari saldo Live terbaru (Yahoo IDX)."
    : "Berhasil menyusun " + (res.totalRows || 0) + " hari histori Aset Bersih (Yahoo IDX).";
  return {
    status: "ok",
    data: readNetWorthDaily_(ss),
    stats: res,
    message: msg
  };
}

function readCategories_(ss) {
  const defaultMap = {};
  DEFAULT_CATEGORIES.forEach(c => {
    defaultMap[Number(c._id)] = { _id: Number(c._id), NAME: String(c.NAME), TYPE: Number(c.TYPE) };
  });

  const catMap = {};
  const sheet = ss.getSheetByName(SHEET_NAMES.CATEGORY);
  if (sheet && sheet.getLastRow() >= 2) {
    const rows = readSheetObjects_(ss, SHEET_NAMES.CATEGORY);
    rows.forEach(r => {
      const id = Number(r._id || r.id || 0);
      if (!id) return;
      catMap[id] = {
        _id: id,
        NAME: String(r.NAME || r.name || r.category_name || (defaultMap[id] ? defaultMap[id].NAME : "Kategori #" + id)),
        TYPE: Number(r.TYPE !== undefined ? r.TYPE : (r.type !== undefined ? r.type : (defaultMap[id] ? defaultMap[id].TYPE : 0)))
      };
    });
  } else {
    Object.keys(defaultMap).forEach(k => {
      catMap[Number(k)] = defaultMap[Number(k)];
    });
  }

  // Auto-scan TRANSACT agar ID kategori lama tidak pernah hilang / jadi unknown
  const txSheet = ss.getSheetByName(SHEET_NAMES.TRANSACT);
  if (txSheet && txSheet.getLastRow() >= 2) {
    const lastRow = txSheet.getLastRow();
    const lastCol = Math.min(txSheet.getLastColumn(), 5);
    const headers = txSheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());
    const idxCat = headers.indexOf("id_category");
    const idxType = headers.indexOf("type");
    if (idxCat !== -1) {
      const vals = txSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      const missingTypeStats = {};
      for (let i = 0; i < vals.length; i++) {
        const cid = Number(vals[i][idxCat]);
        if (!cid || catMap[cid]) continue;
        if (defaultMap[cid]) {
          catMap[cid] = defaultMap[cid];
        } else {
          if (!missingTypeStats[cid]) missingTypeStats[cid] = { inCount: 0, outCount: 0 };
          const tp = idxType !== -1 ? Number(vals[i][idxType]) : 0;
          if (tp === 1) missingTypeStats[cid].inCount++;
          else missingTypeStats[cid].outCount++;
        }
      }
      Object.keys(missingTypeStats).forEach(k => {
        const cid = Number(k);
        const st = missingTypeStats[cid];
        catMap[cid] = {
          _id: cid,
          NAME: "Kategori #" + cid,
          TYPE: st.inCount > st.outCount ? 1 : 0
        };
      });
    }
  }

  return Object.keys(catMap)
    .map(k => catMap[Number(k)])
    .sort((a, b) => a.NAME.localeCompare(b.NAME));
}

function writeSheetRowsSafely_(sheet, rows, minCols, textCols, oldLastRow, oldLastCol) {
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

function saveCategories_(ss, items) {
  const headers = ["_id", "NAME", "TYPE"];
  let sheet = ss.getSheetByName(SHEET_NAMES.CATEGORY);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.CATEGORY);
    sheet.appendRow(headers);
  }

  const cleanedMap = {};
  (items || []).forEach(it => {
    const id = Number(it._id || 0);
    const name = String(it.NAME || "").trim();
    const type = Number(it.TYPE) === 1 ? 1 : 0;
    if (id > 0 && name) {
      cleanedMap[id] = { _id: id, NAME: name, TYPE: type };
    }
  });

  const sorted = Object.keys(cleanedMap)
    .map(k => cleanedMap[Number(k)])
    .sort((a, b) => a._id - b._id);

  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), headers.length);
  const rowsToWrite = sorted.map(c => [c._id, c.NAME, c.TYPE]);
  writeSheetRowsSafely_(sheet, rowsToWrite, headers.length, [], lastRow, lastCol);

  return {
    status: "ok",
    data: readCategories_(ss),
    message: sorted.length + " kategori berhasil disimpan ke sheet CATEGORY."
  };
}

/**
 * Guardrail ketat: JANGAN pernah mempelajari aturan untuk keterangan ambigu / transfer antar bank
 * atas nama sendiri (mis. "RIFQI HASPERI") atau e-wallet/bank umum yang tujuannya berubah-ubah.
 */
function isOwnerPersonalName_(text, settings) {
  const s = String(text || "").toLowerCase();
  if (!s) return false;
  const ownerName = String((settings && settings.owner_name) || "").toLowerCase().trim();
  if (!ownerName) return false;
  const tokens = ownerName.split(/\s+/).filter(w => w.length >= 3);
  return tokens.some(tok => new RegExp("\\b" + tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i").test(s));
}

function isAmbiguousRuleKeyword_(kw, settings) {
  const s = String(kw || "").toLowerCase().trim();
  if (!s || s.length < 3 || /^\d+$/.test(s)) return true;
  if (isOwnerPersonalName_(s, settings)) return true;
  const blockedExact = {
    "transfer": 1, "trf": 1, "bi-fast": 1, "bifast": 1, "antar bank": 1, "switching": 1,
    "mybca": 1, "mbca": 1, "klikbca": 1, "bca": 1, "qris": 1, "topup": 1, "top up": 1,
    "tarikan atm": 1, "setoran tunai": 1, "pemindahbukuan": 1, "virtual account": 1,
    "gopay": 1, "go-pay": 1, "shopeepay": 1, "shopee pay": 1, "ovo": 1, "dana": 1,
    "linkaja": 1, "flazz": 1, "pembayaran": 1, "transaksi": 1, "mutasi bca": 1,
    "transfer masuk": 1, "transfer keluar": 1, "biaya admin": 1, "other": 1, "lain-lain": 1
  };
  if (blockedExact[s]) return true;
  if (/^(?:transfer|trf|bi-fast|bifast|topup|top up|qris|va|virtual account)\s+(?:ke|dari|antar|bank|mybca|mbca|bca|gopay|shopeepay|dana|ovo)$/i.test(s)) {
    return true;
  }
  return false;
}

function extractRuleKeyword_(desc, settings) {
  let s = String(desc || "").toLowerCase().trim();
  if (!s) return "";
  if (isOwnerPersonalName_(s, settings)) return "";
  s = s
    .replace(/^(?:qris|trf|transfer|pembayaran|bayar|topup|top up|beli)\s+/g, "")
    .replace(/\bnon3\*ap\d+\b/g, " ")
    .replace(/\*ap\d+\b/g, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/[^a-z0-9\s&'.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = s.split(" ").filter(w => w.length >= 2);
  if (!words.length) return "";
  const kw = words.slice(0, 4).join(" ").slice(0, 40).trim();
  if (isAmbiguousRuleKeyword_(kw, settings)) return "";
  return kw;
}

function readCategoryRules_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.CATEGORY_RULES);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const rows = readSheetObjects_(ss, SHEET_NAMES.CATEGORY_RULES);
  const settings = readSettings_(ss);
  return rows
    .map(r => ({
      keyword: String(r.keyword || "").toLowerCase().trim(),
      tx_type: Number(r.tx_type !== undefined ? r.tx_type : 0),
      id_category: Number(r.id_category || 0),
      category_name: String(r.category_name || ""),
      updated_at: String(r.updated_at || "")
    }))
    .filter(r => r.keyword && r.id_category > 0 && !isAmbiguousRuleKeyword_(r.keyword, settings));
}

function upsertCategoryRulesBatch_(ss, entries) {
  if (!entries || !entries.length) return;
  const headers = ["keyword", "tx_type", "id_category", "category_name", "updated_at"];
  let sheet = ss.getSheetByName(SHEET_NAMES.CATEGORY_RULES);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.CATEGORY_RULES);
    sheet.appendRow(headers);
  }

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
  const lastRow = sheet.getLastRow();
  const existingMap = {};
  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (let i = 0; i < vals.length; i++) {
      const kw = String(vals[i][0] || "").toLowerCase().trim();
      const tp = Number(vals[i][1] || 0);
      if (kw) existingMap[kw + "|" + tp] = i + 2;
    }
  }

  const settings = readSettings_(ss);
  const toAppend = [];
  const inBatchIdx = {};
  entries.forEach(en => {
    const kw = String(en.keyword || "").toLowerCase().trim();
    const tp = Number(en.tx_type) === 1 ? 1 : 0;
    const cid = Number(en.id_category || 0);
    const cname = String(en.category_name || "");
    if (!kw || !cid || cid === 39 || cid === 40 || cid === 41 || isAmbiguousRuleKeyword_(kw, settings)) return;
    const mapKey = kw + "|" + tp;
    const rowValues = [kw, tp, cid, cname, nowStr];
    if (inBatchIdx[mapKey] !== undefined) {
      toAppend[inBatchIdx[mapKey]] = rowValues;
    } else if (existingMap[mapKey]) {
      sheet.getRange(existingMap[mapKey], 1, 1, 5).setValues([rowValues]);
    } else {
      inBatchIdx[mapKey] = toAppend.length;
      toAppend.push(rowValues);
    }
  });

  if (toAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, 5).setValues(toAppend);
  }
}

function saveCategoryRule_(ss, payload) {
  const kw = String(payload.keyword || "").toLowerCase().trim();
  const tp = Number(payload.tx_type) === 1 ? 1 : 0;
  const cid = Number(payload.id_category || 0);
  if (!kw || !cid) return { status: "error", message: "Keyword dan kategori wajib diisi." };
  if (isAmbiguousRuleKeyword_(kw, readSettings_(ss))) {
    return {
      status: "error",
      message: 'Keyword "' + kw + '" terlalu umum / nama pribadi (rawan salah kelompokkan transfer). Gunakan nama merchant spesifik.'
    };
  }
  const cats = readCategories_(ss);
  const found = cats.find(c => Number(c._id) === cid);
  upsertCategoryRulesBatch_(ss, [{
    keyword: kw,
    tx_type: tp,
    id_category: cid,
    category_name: found ? found.NAME : String(payload.category_name || "")
  }]);
  return { status: "ok", data: readCategoryRules_(ss), message: 'Aturan "' + kw + '" tersimpan untuk transaksi ke depan.' };
}

function deleteCategoryRule_(ss, keyword, txType) {
  const sheet = ss.getSheetByName(SHEET_NAMES.CATEGORY_RULES);
  if (!sheet || sheet.getLastRow() < 2) return { status: "ok", data: [] };
  const targetKw = String(keyword || "").toLowerCase().trim();
  const targetTp = Number(txType) === 1 ? 1 : 0;
  const vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][0] || "").toLowerCase().trim() === targetKw && Number(vals[i][1] || 0) === targetTp) {
      sheet.deleteRow(i + 2);
      break;
    }
  }
  return { status: "ok", data: readCategoryRules_(ss), message: "Aturan kategori dihapus." };
}

/**
 * Helper global untuk dipanggil dari GmailBca_AutoSync.gs (forward-only):
 * Mencocokkan deskripsi transaksi email baru terhadap CATEGORY_RULES (longest match wins).
 * Mengembalikan id_category (Number) jika cocok, atau null jika tidak cocok (lanjut ke regex fallback).
 */
function suggestCategoryFromRules_(ss, desc, txType) {
  const rawLower = String(desc || "").toLowerCase().trim();
  if (!rawLower || isOwnerPersonalName_(rawLower, readSettings_(ss))) return null;
  const tp = Number(txType) === 1 ? 1 : 0;
  const rules = readCategoryRules_(ss);
  let best = null;
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (Number(r.tx_type) !== tp) continue;
    if (rawLower.indexOf(r.keyword) !== -1) {
      if (!best || r.keyword.length > best.keyword.length) {
        best = r;
      }
    }
  }
  return best ? Number(best.id_category) : null;
}

function parseWibTimestamp_(str) {
  if (str instanceof Date) return str.getTime();
  const s = String(str || "").trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return 0;
  const iso =
    m[3] + "-" + String(m[2]).padStart(2, "0") + "-" + String(m[1]).padStart(2, "0") +
    "T" + String(m[4] ? parseInt(m[4], 10) : 0).padStart(2, "0") + ":" +
    String(m[5] ? parseInt(m[5], 10) : 0).padStart(2, "0") + ":00+07:00";
  const ms = new Date(iso).getTime();
  return isFinite(ms) ? ms : 0;
}

function readLatestCashPosition_(ss) {
  const props = PropertiesService.getScriptProperties();
  const savedRdnProp = Number(props.getProperty("LAST_CASH_RDN")) || 0;
  const sheet = ss.getSheetByName(SHEET_NAMES.CASH_POSITION);
  if (!sheet || sheet.getLastRow() < 2) {
    return {
      updated_at: "-",
      saldo_bca: 0,
      cash_rdn: savedRdnProp,
      tagihan_cc: 0,
      aktual_cash: savedRdnProp,
      keterangan: ""
    };
  }
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), 5);
  const allVals = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = allVals[0].map(h => String(h || "").trim().toLowerCase());

  const idxUpdated = headers.indexOf("updated_at") !== -1 ? headers.indexOf("updated_at") : 0;
  const idxBca = headers.indexOf("saldo_bca") !== -1 ? headers.indexOf("saldo_bca") : 1;
  const idxCc = headers.indexOf("tagihan_cc") !== -1 ? headers.indexOf("tagihan_cc") : 2;
  const idxKet = headers.indexOf("keterangan") !== -1 ? headers.indexOf("keterangan") : 4;
  const idxRdn = headers.indexOf("cash_rdn");

  let bestRow = null;
  let bestTs = -1;
  let latestValidRdn = null;
  let latestRdnTs = -1;

  for (let i = 1; i < allVals.length; i++) {
    const r = allVals[i];
    const ts = parseWibTimestamp_(r[idxUpdated]);
    const ketRaw = r[idxKet];
    // Lindungi dari baris geser kolom (dimana kolom keterangan malah terisi nominal angka)
    const isShiftedRow =
      ketRaw !== "" && ketRaw !== null && !isNaN(Number(ketRaw)) && Math.abs(Number(ketRaw)) > 1000;

    if (idxRdn !== -1 && r[idxRdn] !== "" && r[idxRdn] !== null && !isNaN(Number(r[idxRdn]))) {
      if (ts >= latestRdnTs) {
        latestRdnTs = ts;
        latestValidRdn = Number(r[idxRdn]);
      }
    }

    if (isShiftedRow) continue;
    if (ts >= bestTs) {
      bestTs = ts;
      bestRow = r;
    }
  }
  if (!bestRow) bestRow = allVals[lastRow - 1];

  const saldoBca = Number(bestRow[idxBca]) || 0;
  const tagihanCc = Number(bestRow[idxCc]) || 0;
  let cashRdn = savedRdnProp;
  if (idxRdn !== -1 && bestRow[idxRdn] !== "" && bestRow[idxRdn] !== null && !isNaN(Number(bestRow[idxRdn]))) {
    cashRdn = Number(bestRow[idxRdn]);
  } else if (latestValidRdn !== null) {
    cashRdn = latestValidRdn;
  }

  const aktualCash = saldoBca + cashRdn - tagihanCc;
  const ket = bestRow[idxKet] !== undefined && bestRow[idxKet] !== null ? String(bestRow[idxKet]) : "";

  return {
    updated_at: String(bestRow[idxUpdated] || "-"),
    saldo_bca: saldoBca,
    cash_rdn: cashRdn,
    tagihan_cc: tagihanCc,
    aktual_cash: aktualCash,
    keterangan: ket
  };
}

/**
 * OPSIONAL (jalankan manual 1x dari toolbar Apps Script jika ingin merapikan header/baris geser CASH_POSITION).
 * Tidak pernah dijalankan otomatis dan tidak menyentuh sheet TRANSACT atau sheet lain.
 */
function fixCashPositionSheetOnce() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log("fixCashPositionSheetOnce dilewati karena proses lain sedang berjalan.");
    return;
  }
  try {
    const ss = getAppSpreadsheet_();
    const sheet = ss.getSheetByName(SHEET_NAMES.CASH_POSITION);
    if (!sheet || sheet.getLastRow() < 2) return;

    const lastRow = sheet.getLastRow();
    const lastCol = Math.max(sheet.getLastColumn(), 6);
    const vals = sheet.getRange(1, 1, lastRow, lastCol).getValues();
    const headers = vals[0].map(h => String(h || "").trim().toLowerCase());
    const idxRdn = headers.indexOf("cash_rdn");

    const cleanRows = [];
    for (let i = 1; i < vals.length; i++) {
      const r = vals[i];
      if (r.every(c => c === "" || c === null || c === undefined)) continue;
      const ketRaw = r[4];
      const isShifted =
        ketRaw !== "" && ketRaw !== null && !isNaN(Number(ketRaw)) && Math.abs(Number(ketRaw)) > 1000;
      if (isShifted) continue; // buang baris geser kolom
      const upd = String(r[0] || "");
      const bca = Number(r[1]) || 0;
      const cc = Number(r[2]) || 0;
      const rdn = idxRdn !== -1 && r[idxRdn] !== "" && !isNaN(Number(r[idxRdn])) ? Number(r[idxRdn]) : 0;
      const aktual = bca + rdn - cc;
      const ket = String(r[4] || "");
      const extraCols = lastCol > 6 ? r.slice(6) : [];
      cleanRows.push({ ts: parseWibTimestamp_(upd), row: [upd, bca, cc, aktual, ket, rdn].concat(extraCols) });
    }

    cleanRows.sort((a, b) => a.ts - b.ts);
    const stdHeaders = ["updated_at", "saldo_bca", "tagihan_cc", "aktual_cash", "keterangan", "cash_rdn"];
    sheet.getRange(1, 1, 1, stdHeaders.length).setValues([stdHeaders]);
    writeSheetRowsSafely_(sheet, cleanRows.map(x => x.row), stdHeaders.length, [1], lastRow, lastCol);
    Logger.log("CASH_POSITION dirapikan: " + cleanRows.length + " baris valid tersusun kronologis (6 kolom standar).");
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function readBudgets_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.MONTHLY_BUDGET);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const rows = readSheetObjects_(ss, SHEET_NAMES.MONTHLY_BUDGET);
  return rows
    .map(r => ({
      id_category: Number(r.id_category || 0),
      category_name: String(r.category_name || ""),
      budget_amount: Number(r.budget_amount || 0),
      budget_group: String(r.budget_group || "VARIABEL").toUpperCase()
    }))
    .filter(b => b.id_category > 0 && b.budget_amount > 0);
}

function saveBudgets_(ss, items) {
  const headers = ["id_category", "category_name", "budget_amount", "budget_group", "updated_at"];
  let sheet = ss.getSheetByName(SHEET_NAMES.MONTHLY_BUDGET);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.MONTHLY_BUDGET);
    sheet.appendRow(headers);
  }
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), headers.length);

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
  const cleaned = [];
  const rowsToWrite = [];

  (items || []).forEach(it => {
    const cid = Number(it.id_category || 0);
    const amt = Math.max(0, Math.round(Number(it.budget_amount) || 0));
    if (cid <= 0 || amt <= 0) return;
    const grp = String(it.budget_group || "VARIABEL").toUpperCase() === "TETAP" ? "TETAP" : "VARIABEL";
    const name = String(it.category_name || "");
    cleaned.push({ id_category: cid, category_name: name, budget_amount: amt, budget_group: grp });
    rowsToWrite.push([cid, name, amt, grp, nowStr]);
  });

  writeSheetRowsSafely_(sheet, rowsToWrite, headers.length, [], lastRow, lastCol);

  return {
    status: "ok",
    data: cleaned,
    message: cleaned.length > 0
      ? (cleaned.length + " pos budget bulanan berhasil disimpan.")
      : "Pengaturan budget bulanan berhasil disimpan."
  };
}

function getBudgetConfig_() {
  const props = PropertiesService.getScriptProperties();
  const rawEnabled = props.getProperty("BUDGET_MASTER_ENABLED");
  const rawPct = props.getProperty("BUDGET_INVEST_TARGET_PCT");
  const enabled = rawEnabled === null ? true : rawEnabled === "1";
  const pctNum = rawPct !== null ? Number(rawPct) : 20;
  const investTargetPct = isFinite(pctNum) ? Math.max(0, Math.min(90, Math.round(pctNum))) : 20;
  return {
    enabled: enabled,
    investTargetPct: investTargetPct
  };
}

function saveBudgetConfigInternal_(payload) {
  const props = PropertiesService.getScriptProperties();
  const enabled = payload && payload.enabled !== undefined ? Boolean(payload.enabled) : true;
  const pctNum = payload && payload.investTargetPct !== undefined ? Number(payload.investTargetPct) : 20;
  const investTargetPct = isFinite(pctNum) ? Math.max(0, Math.min(90, Math.round(pctNum))) : 20;
  props.setProperty("BUDGET_MASTER_ENABLED", enabled ? "1" : "0");
  props.setProperty("BUDGET_INVEST_TARGET_PCT", String(investTargetPct));
  return {
    enabled: enabled,
    investTargetPct: investTargetPct
  };
}

function saveBudgetConfig_(payload) {
  const cfg = saveBudgetConfigInternal_(payload || {});
  return {
    status: "ok",
    data: cfg,
    message: cfg.enabled
      ? ("Master Cap aktif: Target Invest " + cfg.investTargetPct + "% / Maks Konsumsi " + (100 - cfg.investTargetPct) + "%.")
      : "Master Cap dinonaktifkan."
  };
}

function updateSingleTransaction_(ss, txId, payload) {
  const res = batchUpdateTransactions_(ss, [{
    _id: txId,
    id_category: payload.id_category,
    desc: payload.desc,
    type: payload.type,
    amount: payload.amount,
    date: payload.date,
    source: payload.source,
    allocation: payload.allocation
  }]);
  if (res.status !== "ok") return res;
  if (res.updated === 0) {
    return { status: "error", message: "Transaksi dengan _id " + txId + " tidak ditemukan." };
  }
  return {
    status: "ok",
    data: { categoryRules: res.data.categoryRules },
    message: "Transaksi #" + txId + " berhasil diperbarui."
  };
}

/**
 * Cell-targeted batch update: HANYA menyentuh baris yang diubah berdasarkan _id.
 * Tidak pernah menghapus atau me-rewrite sheet TRANSACT.
 * Mempelajari aturan merchant spesifik (NON-ambigu, bukan nama pribadi) untuk transaksi ke depan saja.
 */
function batchUpdateTransactions_(ss, updates) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TRANSACT);
  if (!sheet) return { status: "error", message: "Sheet TRANSACT tidak ditemukan." };
  const lastRow = sheet.getLastRow();
  let lastCol = sheet.getLastColumn();
  if (lastRow < 2) return { status: "error", message: "Sheet TRANSACT kosong." };

  const rawHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  let headers = rawHeaders.map(h => String(h || "").trim());
  const idxId = headers.indexOf("_id");
  const idxCat = headers.indexOf("id_category");
  const idxDesc = headers.indexOf("desc");
  const idxType = headers.indexOf("type");
  const idxAmount = headers.indexOf("amount");
  const idxDate = headers.indexOf("date");
  const idxSource = headers.indexOf("source");
  const idxVal = headers.indexOf("validation_status");
  const idxRef = headers.indexOf("ref_no");
  let idxAlloc = headers.indexOf("allocation");
  const wantsAlloc = (updates || []).some(u => u && u.allocation !== undefined);
  if (wantsAlloc && idxAlloc === -1) {
    idxAlloc = ensureTransactAllocationCol_(sheet);
    lastCol = Math.max(lastCol, idxAlloc + 1);
  }

  if (idxId === -1) return { status: "error", message: "Kolom _id tidak ditemukan." };

  const idColVals = sheet.getRange(2, idxId + 1, lastRow - 1, 1).getValues();
  const rowNumById = {};
  for (let i = 0; i < idColVals.length; i++) {
    const idKey = String(idColVals[i][0]).trim();
    if (idKey) rowNumById[idKey] = i + 2;
  }

  const matchedUpdates = [];
  const seenRowNums = {};
  const uniqueRowNums = [];
  (updates || []).forEach(u => {
    if (!u) return;
    const txId = String(u._id || "").trim();
    const sheetRow = rowNumById[txId];
    if (!sheetRow) return;
    matchedUpdates.push({ u: u, sheetRow: sheetRow });
    if (!seenRowNums[sheetRow]) {
      seenRowNums[sheetRow] = true;
      uniqueRowNums.push(sheetRow);
    }
  });

  if (!matchedUpdates.length) {
    return {
      status: "ok",
      updated: 0,
      learned: 0,
      data: {},
      message: "0 transaksi disimpan."
    };
  }

  const useTargetedReads = uniqueRowNums.length <= 15;
  const rowDataByNum = {};
  if (useTargetedReads) {
    for (let i = 0; i < uniqueRowNums.length; i++) {
      const rNum = uniqueRowNums[i];
      rowDataByNum[rNum] = sheet.getRange(rNum, 1, 1, lastCol).getValues()[0];
    }
  } else {
    const allRows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    for (let i = 0; i < uniqueRowNums.length; i++) {
      const rNum = uniqueRowNums[i];
      rowDataByNum[rNum] = allRows[rNum - 2];
    }
  }

  let catNameById = null;
  let settings = null;
  const learnedRules = [];
  const dirtyRowMap = {};
  let updatedCount = 0;

  for (let i = 0; i < matchedUpdates.length; i++) {
    const u = matchedUpdates[i].u;
    const sheetRow = matchedUpdates[i].sheetRow;
    const rowArr = rowDataByNum[sheetRow];
    if (!rowArr) continue;

    while (rowArr.length < lastCol) rowArr.push("");

    const oldCat = idxCat !== -1 ? Number(rowArr[idxCat]) : 0;
    const oldDesc = idxDesc !== -1 ? String(rowArr[idxDesc] || "") : "";
    const oldType = idxType !== -1 ? Number(rowArr[idxType]) : 0;

    const nextCat = u.id_category !== undefined ? Number(u.id_category) : oldCat;
    const nextDesc = u.desc !== undefined ? String(u.desc) : oldDesc;
    const nextType = u.type !== undefined ? Number(u.type) : oldType;

    if (u.id_category !== undefined && idxCat !== -1) rowArr[idxCat] = nextCat;
    if (u.desc !== undefined && idxDesc !== -1) rowArr[idxDesc] = nextDesc;
    if (u.type !== undefined && idxType !== -1) rowArr[idxType] = nextType;
    if (u.amount !== undefined && idxAmount !== -1) {
      rowArr[idxAmount] = Math.round((Number(u.amount) || 0) * 100) / 100;
    }
    if (u.date !== undefined && idxDate !== -1) rowArr[idxDate] = Number(u.date);
    if (u.source !== undefined && idxSource !== -1) rowArr[idxSource] = String(u.source);
    if (u.validation_status !== undefined && idxVal !== -1) rowArr[idxVal] = String(u.validation_status);
    if (u.ref_no !== undefined && idxRef !== -1 && String(u.ref_no).trim()) {
      rowArr[idxRef] = String(u.ref_no).trim();
    }
    if (u.allocation !== undefined && idxAlloc !== -1) {
      const normAlloc = normalizeAllocationServer_(u.allocation);
      rowArr[idxAlloc] = normAlloc === "SELF" ? "" : normAlloc;
    }

    dirtyRowMap[sheetRow] = true;
    updatedCount++;

    // Forward-only learning: lazy-load CATEGORIES & SETTINGS only when category actually changes
    if (u.id_category !== undefined && nextCat !== oldCat && nextCat !== 39 && nextCat !== 40 && nextCat !== 41) {
      if (!settings) settings = readSettings_(ss);
      const kw = extractRuleKeyword_(nextDesc, settings);
      if (kw) {
        if (!catNameById) {
          catNameById = {};
          readCategories_(ss).forEach(c => { catNameById[Number(c._id)] = c.NAME; });
        }
        learnedRules.push({
          keyword: kw,
          tx_type: nextType,
          id_category: nextCat,
          category_name: catNameById[nextCat] || ""
        });
      }
    }
  }

  // Write dirty rows using contiguous setValues blocks (1 RPC per contiguous run)
  const dirtyNums = Object.keys(dirtyRowMap).map(Number).sort((a, b) => a - b);
  let idxRun = 0;
  while (idxRun < dirtyNums.length) {
    const startRow = dirtyNums[idxRun];
    const runRows = [rowDataByNum[startRow]];
    while (idxRun + 1 < dirtyNums.length && dirtyNums[idxRun + 1] === dirtyNums[idxRun] + 1) {
      idxRun++;
      runRows.push(rowDataByNum[dirtyNums[idxRun]]);
    }
    sheet.getRange(startRow, 1, runRows.length, lastCol).setValues(runRows);
    idxRun++;
  }

  if (learnedRules.length > 0) {
    upsertCategoryRulesBatch_(ss, learnedRules);
  }

  return {
    status: "ok",
    updated: updatedCount,
    learned: learnedRules.length,
    data: learnedRules.length > 0 ? { categoryRules: readCategoryRules_(ss) } : {},
    message: updatedCount + " transaksi disimpan" + (learnedRules.length ? " (" + learnedRules.length + " aturan ke depan dipelajari)" : "") + "."
  };
}

// ==================== SERVER-SIDE ANTI-DUPLICATE HELPERS ====================
function toWibDayIndex_(val) {
  let ms = val instanceof Date ? val.getTime() : Number(val);
  if (!isFinite(ms) || ms <= 0) return null;
  return Math.floor((ms + 7 * 3600 * 1000) / 86400000);
}

function isAmountSame_(a, b) {
  const na = Number(a) || 0;
  const nb = Number(b) || 0;
  if (Math.abs(na - nb) < 0.01) return true;
  if ((Math.abs(na % 1) > 0.001 || Math.abs(nb % 1) > 0.001) && Math.round(na) === Math.round(nb)) {
    return true;
  }
  return false;
}

function getAmountSpecificity_(amount) {
  const abs = Math.abs(Number(amount) || 0);
  const rem100 = Math.round((abs % 100) * 100) / 100;
  const rem500 = Math.round((abs % 500) * 100) / 100;
  const rem1000 = Math.round((abs % 1000) * 100) / 100;
  if (rem100 > 0.001 && Math.abs(rem100 - 100) > 0.001) return "ULTRA_UNIQUE";
  if (rem500 > 0.001 && Math.abs(rem500 - 500) > 0.001) return "ULTRA_UNIQUE";
  if (rem1000 > 0.001 && Math.abs(rem1000 - 1000) > 0.001) return "HUNDREDS_500";
  return "ROUND_1000";
}

function extractTokens_(desc) {
  const stop = {
    trf:1, transfer:1, ke:1, dari:1, via:1, bca:1, mybca:1, mbca:1, klikbca:1,
    qris:1, qr:1, db:1, cr:1, cv:1, pt:1, tbk:1, ud:1, bayar:1, pembayaran:1,
    topup:1, top:1, up:1, beli:1, transaksi:1, debit:1, kredit:1, ebanking:1,
    tgl:1, tanggal:1, dan:1, di:1, yg:1, untuk:1, poket:1, setoran:1, awal:1,
    masuk:1, keluar:1, biaya:1, txn:1, bif:1, fast:1, kartu:1, card:1, otomatis:1,
    tarikan:1, payroll:1, pybca:1, ftscy:1, ftfva:1, ftmca:1, ref:1, no:1
  };
  const aliases = { tsel: "telkomsel", idm: "indomaret", fmi: "familymart", adm: "administrasi", kos: "kost", gepre: "geprek", kim: "kimia", wor: "world" };
  const norm = String(desc || "")
    .toLowerCase()
    .replace(/go[\s-]+pay/g, "gopay")
    .replace(/shopee[\s-]+pay/g, "shopeepay")
    .replace(/bi[\s-]+fast/g, "bifast")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!norm) return [];
  const out = [];
  const parts = norm.split(/\s+/);
  for (let i = 0; i < parts.length; i++) {
    let t = parts[i];
    if (!t || t.length < 2) continue;
    if (/^\d{4,}$/.test(t)) continue;
    if (aliases[t]) t = aliases[t];
    if (stop[t]) continue;
    if (out.indexOf(t) === -1) out.push(t);
  }
  return out;
}

function hasCounterpartyOverlap_(descA, descB) {
  const a = extractTokens_(descA);
  const b = extractTokens_(descB);
  if (!a.length || !b.length) return false;
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (a[i] === b[j]) return true;
      const minLen = Math.min(a[i].length, b[j].length);
      if (minLen >= 3 && (a[i].indexOf(b[j]) === 0 || b[j].indexOf(a[i]) === 0)) return true;
    }
  }
  const ca = a.join("");
  const cb = b.join("");
  if (ca.length >= 5 && cb.length >= 5 && (ca.indexOf(cb) !== -1 || cb.indexOf(ca) !== -1)) return true;
  return false;
}

function isCreditCardPayment_(desc) {
  const s = String(desc || "").toLowerCase();
  if (!s || /\bkartu\s+debit\b/.test(s)) return false;
  return (
    /\bkartu\s*kredit(?:\/pl)?\b/.test(s) ||
    /\bbca\s*card\b/.test(s) ||
    /\bcredit\s*card\s*(?:bill|payment|pay)\b/.test(s) ||
    /\b(?:pelunasan|bayar|byr|pembayaran|tagihan|autodebet)\s+(?:kartu\s*kredit|cc)\b/.test(s) ||
    /\bpembayaran\s*[-–]\s*(?:mybca|klikbca|m-bca|mbca|atm|terima\s*kasih)\b/.test(s) ||
    /\bpayment\s*[-–]\s*thank\s*you\b/.test(s) ||
    /\bcc\s*payment\b/.test(s)
  );
}

function isCcInstallmentOrReversal_(desc) {
  const u = String(desc || "").toUpperCase().trim();
  if (!u) return false;
  if (/\b(?:REVERSAL\s+CICILAN|REV\.?\s*CICILAN|KONVERSI\s+CICILAN|UBAH\s+CICILAN|INSTALLMENT\s+REV(?:ERSAL)?)\b/.test(u)) {
    return true;
  }
  if (/^(?:BIAYA|BUNGA|DENDA|BEA|IURAN|ADMIN|FEE)\b/.test(u)) return false;
  return /^(?:CICILAN\s+BCA|CICILAN\s+KE|PEMBATALAN\s+CICILAN|PERCEPATAN\s+CICILAN|PELUNASAN\s+CICILAN|INSTALLMENT\b)/.test(u);
}

function appendTransactions_(ss, items) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TRANSACT);
  if (!sheet) return { status: "error", message: "Sheet TRANSACT tidak ditemukan." };

  const lastRow = sheet.getLastRow();
  let idxAllocPre = ensureTransactAllocationCol_(sheet);
  const lastCol = Math.max(sheet.getLastColumn(), idxAllocPre + 1, 11);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());

  const idxId = headers.indexOf("_id");
  const idxCat = headers.indexOf("id_category");
  const idxDesc = headers.indexOf("desc");
  const idxType = headers.indexOf("type");
  const idxDate = headers.indexOf("date");
  const idxAmount = headers.indexOf("amount");
  const idxSource = headers.indexOf("source");
  const idxVal = headers.indexOf("validation_status");
  const idxForex = headers.indexOf("forex_info");
  const idxRef = headers.indexOf("ref_no");
  const idxAlloc = headers.indexOf("allocation");
  const activeSession = getContextSession_();

  let maxId = 0;
  const existingPool = [];
  const allForceInsert =
    items.length > 0 &&
    items.every(function (it) {
      return Boolean(it && it.force_insert);
    });

  if (lastRow >= 2) {
    if (allForceInsert) {
      if (idxId !== -1) {
        const idColVals = sheet.getRange(2, idxId + 1, lastRow - 1, 1).getValues();
        for (let i = 0; i < idColVals.length; i++) {
          const idVal = Number(idColVals[i][0]);
          if (!isNaN(idVal) && idVal > maxId) maxId = idVal;
        }
      }
    } else {
      const existing = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
      for (let i = 0; i < existing.length; i++) {
        const r = existing[i];
        const idVal = Number(r[idxId]);
        if (!isNaN(idVal) && idVal > maxId) maxId = idVal;
        existingPool.push({
          id: idVal || ("row_" + i),
          type: Number(r[idxType]),
          amount: Number(r[idxAmount]) || 0,
          dayIndex: toWibDayIndex_(r[idxDate]),
          desc: String(r[idxDesc] || ""),
          refNo: idxRef !== -1 && r[idxRef] ? String(r[idxRef]).trim() : "",
          consumed: false
        });
      }
    }
  }

  const newRows = [];
  const insertedRows = [];
  let skipped = 0;
  let skippedCc = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const refNo = it.ref_no ? String(it.ref_no).trim() : "";
    const forceInsert = Boolean(it.force_insert);
    const itType = Number(it.type !== undefined ? it.type : 0);
    const itAmount = Number(it.amount || 0);
    const rawDateNum = Number(it.date);
    const parsedDateMs = isFinite(rawDateNum) && rawDateNum > 100000000000
      ? rawDateNum
      : (typeof it.date === "string" && it.date ? Date.parse(it.date) : NaN);
    const safeItDateMs = isFinite(parsedDateMs) && parsedDateMs > 0 ? parsedDateMs : Date.now();
    const itDay = toWibDayIndex_(safeItDateMs);
    const itActualDay = it.actual_date ? toWibDayIndex_(it.actual_date) : itDay;
    const itDesc = String(it.desc || "");
    const specificity = getAmountSpecificity_(itAmount);

    if (
      !forceInsert &&
      itType === 0 &&
      (it.is_cc_payment || it.is_cc_installment || it.is_cc_reversal || isCreditCardPayment_(itDesc) || isCcInstallmentOrReversal_(itDesc))
    ) {
      skippedCc++;
      continue;
    }

    let matchedEx = null;
    if (!forceInsert) {
      // Pass 1: High-Confidence Tiers 1-4 (Ref, Counterparty, Unique Amount, Hundreds)
      for (let j = 0; j < existingPool.length; j++) {
        const ex = existingPool[j];
        if (ex.consumed) continue;

        if (refNo && ex.refNo && refNo === ex.refNo) {
          matchedEx = ex;
          break;
        }
        if (ex.type !== itType) continue;
        if (!isAmountSame_(itAmount, ex.amount)) continue;
        if (ex.dayIndex === null || itDay === null) continue;

        const diff1 = Math.abs(itDay - ex.dayIndex);
        const diff2 = itActualDay !== null ? Math.abs(itActualDay - ex.dayIndex) : 9999;
        const dayDiff = Math.min(diff1, diff2);
        if (dayDiff > 3) continue;

        if (dayDiff <= 2 && hasCounterpartyOverlap_(itDesc, ex.desc)) {
          matchedEx = ex;
          break;
        }
        if (specificity === "ULTRA_UNIQUE" && dayDiff <= 3) {
          matchedEx = ex;
          break;
        }
        if (specificity === "HUNDREDS_500" && dayDiff <= 1) {
          matchedEx = ex;
          break;
        }
      }
      // Pass 2: Same-day exact amount fallback only if Pass 1 found nothing
      if (!matchedEx) {
        for (let j = 0; j < existingPool.length; j++) {
          const ex = existingPool[j];
          if (ex.consumed || ex.type !== itType || !isAmountSame_(itAmount, ex.amount)) continue;
          if (ex.dayIndex === null || itDay === null) continue;
          const diff1 = Math.abs(itDay - ex.dayIndex);
          const diff2 = itActualDay !== null ? Math.abs(itActualDay - ex.dayIndex) : 9999;
          if (Math.min(diff1, diff2) === 0) {
            matchedEx = ex;
            break;
          }
        }
      }
    }

    if (matchedEx) {
      matchedEx.consumed = true;
      skipped++;
      continue;
    }

    maxId++;
    const catVal = Number(it.id_category || 39);
    const srcVal = String(it.source || "Web App");
    const valStatus = String(it.validation_status || "MANUAL");
    const forexInfo = String(it.forex_info || "");
    let allocFinal = "";
    if (idxAlloc !== -1) {
      let allocVal = normalizeAllocationServer_(it.allocation);
      if (!allocVal && itType === 0) {
        allocVal = resolveContextAllocationServer_(activeSession, safeItDateMs, catVal, itDesc);
      }
      allocFinal = allocVal === "SELF" ? "" : allocVal;
    }

    const rowArr = new Array(headers.length).fill("");
    if (idxId !== -1) rowArr[idxId] = maxId;
    if (idxCat !== -1) rowArr[idxCat] = catVal;
    if (idxDesc !== -1) rowArr[idxDesc] = itDesc;
    if (idxType !== -1) rowArr[idxType] = itType;
    if (idxDate !== -1) rowArr[idxDate] = safeItDateMs;
    if (idxAmount !== -1) rowArr[idxAmount] = itAmount;
    if (idxSource !== -1) rowArr[idxSource] = srcVal;
    if (idxVal !== -1) rowArr[idxVal] = valStatus;
    if (idxForex !== -1) rowArr[idxForex] = forexInfo;
    if (idxRef !== -1) rowArr[idxRef] = refNo;
    if (idxAlloc !== -1) rowArr[idxAlloc] = allocFinal;
    newRows.push(rowArr);
    insertedRows.push({
      _id: maxId,
      id_category: catVal,
      desc: itDesc,
      type: itType,
      date: safeItDateMs,
      amount: itAmount,
      source: srcVal,
      validation_status: valStatus,
      forex_info: forexInfo,
      ref_no: refNo,
      allocation: allocFinal
    });

    // Note: Do NOT add newly inserted rows of THIS batch to existingPool so two legitimate
    // identical same-day rows (e.g. 2x Flazz 100k in a fresh statement) both get inserted.
    // If the same refNo appears twice inside the same request, block it via refNo check only:
    if (refNo) {
      existingPool.push({
        id: maxId,
        type: -99, // won't block distinct same-day legit rows, ONLY exact refNo repeats
        amount: -1,
        dayIndex: null,
        desc: "",
        refNo: refNo,
        consumed: false
      });
    }
  }

  if (newRows.length > 0) {
    sheet.getRange(lastRow + 1, 1, newRows.length, headers.length).setValues(newRows);
  }

  const skipNotes = [];
  if (skipped) skipNotes.push(skipped + " duplikat dilewati");
  if (skippedCc) skipNotes.push(skippedCc + " pelunasan CC dilewati");
  return {
    status: "ok",
    inserted: newRows.length,
    skipped: skipped,
    skippedCc: skippedCc,
    insertedRows: insertedRows,
    message: newRows.length + " transaksi ditambahkan" + (skipNotes.length ? " (" + skipNotes.join(", ") + ")" : "")
  };
}

function deleteSingleTransaction_(ss, txId) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TRANSACT);
  if (!sheet) return { status: "error", message: "Sheet TRANSACT tidak ditemukan." };
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { status: "error", message: "Data kosong." };
  const headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0].map(h => String(h || "").trim().toLowerCase());
  const idxId = headers.indexOf("_id");
  const idCol = idxId !== -1 ? idxId + 1 : 1;

  const ids = sheet.getRange(2, idCol, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === String(txId).trim()) {
      sheet.deleteRow(i + 2);
      return { status: "ok", message: "Transaksi #" + txId + " dihapus." };
    }
  }
  return { status: "error", message: "Transaksi #" + txId + " tidak ditemukan." };
}

function batchDeleteTransactions_(ss, idList) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TRANSACT);
  if (!sheet) return { status: "error", message: "Sheet TRANSACT tidak ditemukan." };
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { status: "error", message: "Data kosong." };
  const headers = sheet.getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1)).getValues()[0].map(h => String(h || "").trim().toLowerCase());
  const idxId = headers.indexOf("_id");
  const idCol = idxId !== -1 ? idxId + 1 : 1;

  const targetSet = {};
  (idList || []).forEach(id => {
    const k = String(id || "").trim();
    if (k) targetSet[k] = true;
  });

  const ids = sheet.getRange(2, idCol, lastRow - 1, 1).getValues();
  const rowsToDelete = [];
  const deletedIds = [];
  for (let i = 0; i < ids.length; i++) {
    const curId = String(ids[i][0]).trim();
    if (curId && targetSet[curId]) {
      rowsToDelete.push(i + 2);
      deletedIds.push(Number(curId) || curId);
    }
  }

  // Delete contiguous row runs strictly from bottom to top so row numbers never shift
  rowsToDelete.sort((a, b) => a - b);
  const runs = [];
  let runIdx = 0;
  while (runIdx < rowsToDelete.length) {
    const startRow = rowsToDelete[runIdx];
    let count = 1;
    while (runIdx + 1 < rowsToDelete.length && rowsToDelete[runIdx + 1] === rowsToDelete[runIdx] + 1) {
      runIdx++;
      count++;
    }
    runs.push({ startRow: startRow, count: count });
    runIdx++;
  }
  for (let j = runs.length - 1; j >= 0; j--) {
    sheet.deleteRows(runs[j].startRow, runs[j].count);
  }

  return {
    status: "ok",
    deleted: rowsToDelete.length,
    deletedIds: deletedIds,
    message: rowsToDelete.length + " transaksi dihapus."
  };
}

function writeCashPosition_(ss, payload) {
  let sheet = ss.getSheetByName(SHEET_NAMES.CASH_POSITION);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.CASH_POSITION);
    sheet.appendRow(["updated_at", "saldo_bca", "tagihan_cc", "aktual_cash", "keterangan", "cash_rdn"]);
  }

  const lastCol = Math.max(sheet.getLastColumn(), 5);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim().toLowerCase());
  const idxUpdated = headers.indexOf("updated_at") !== -1 ? headers.indexOf("updated_at") : 0;
  const idxBca = headers.indexOf("saldo_bca") !== -1 ? headers.indexOf("saldo_bca") : 1;
  const idxCc = headers.indexOf("tagihan_cc") !== -1 ? headers.indexOf("tagihan_cc") : 2;
  const idxAktual = headers.indexOf("aktual_cash") !== -1 ? headers.indexOf("aktual_cash") : 3;
  const idxKet = headers.indexOf("keterangan") !== -1 ? headers.indexOf("keterangan") : 4;
  let idxRdn = headers.indexOf("cash_rdn");
  if (idxRdn === -1) {
    idxRdn = lastCol;
    sheet.getRange(1, idxRdn + 1).setValue("cash_rdn");
  }

  const props = PropertiesService.getScriptProperties();
  const prevRdn = Number(props.getProperty("LAST_CASH_RDN")) || 0;
  const saldoBca = Number(payload.saldo_bca) || 0;
  const cashRdn = payload.cash_rdn !== undefined && payload.cash_rdn !== "" ? (Number(payload.cash_rdn) || 0) : prevRdn;
  const tagihanCc = Number(payload.tagihan_cc) || 0;
  const aktualCash = saldoBca + cashRdn - tagihanCc;
  const keterangan = String(payload.keterangan || "Manual Update Web");
  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";

  props.setProperty("LAST_CASH_RDN", String(cashRdn));
  props.setProperty("LAST_CASH_RDN_TS", String(Date.now()));

  const totalCols = Math.max(lastCol, idxRdn + 1);
  const rowArr = new Array(totalCols).fill("");
  rowArr[idxUpdated] = nowStr;
  rowArr[idxBca] = saldoBca;
  rowArr[idxCc] = tagihanCc;
  rowArr[idxAktual] = aktualCash;
  rowArr[idxKet] = keterangan;
  rowArr[idxRdn] = cashRdn;

  const nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, idxUpdated + 1).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, totalCols).setValues([rowArr]);

  const anchorSheet = ss.getSheetByName(SHEET_NAMES.CASH_ANCHORS);
  if (payload.update_anchors !== false && anchorSheet && anchorSheet.getLastRow() >= 2) {
    const anchorMs = Number(payload.anchor_date_ms) || Date.now();
    upsertCashAnchorsInternal_(ss, [
      { account: "BCA", anchor_date_ms: anchorMs, anchor_amount: saldoBca, note: keterangan },
      { account: "RDN", anchor_date_ms: anchorMs, anchor_amount: cashRdn, note: keterangan },
      { account: "CC", anchor_date_ms: anchorMs, anchor_amount: tagihanCc, note: keterangan }
    ]);
  }

  return {
    status: "ok",
    data: {
      updated_at: nowStr,
      saldo_bca: saldoBca,
      cash_rdn: cashRdn,
      tagihan_cc: tagihanCc,
      aktual_cash: aktualCash,
      keterangan: keterangan
    },
    cashAnchors: readCashAnchors_(ss),
    message: "Posisi likuiditas berhasil diperbarui."
  };
}

function canonicalPeriodKey_(rawVal) {
  if (rawVal instanceof Date) {
    return Utilities.formatDate(rawVal, "Asia/Jakarta", "yyyy-MM");
  }
  const num = Number(rawVal);
  if (isFinite(num) && num > 100000000000) {
    return Utilities.formatDate(new Date(num), "Asia/Jakarta", "yyyy-MM");
  }
  const s = String(rawVal || "").trim().toLowerCase();
  const ym = s.match(/^(20\d{2})[-/](\d{1,2})/);
  if (ym) return ym[1] + "-" + String(parseInt(ym[2], 10)).padStart(2, "0");

  const months = {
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
  const yMatch = s.match(/(20\d{2})/);
  if (yMatch) {
    for (const k in months) {
      if (s.indexOf(k) !== -1) {
        return yMatch[1] + "-" + String(months[k]).padStart(2, "0");
      }
    }
  }
  return s;
}

function isMutualFundSymbol_(sym) {
  const s = String(sym || "").toUpperCase().trim();
  // Hanya Reksa Dana Bibit (RD:/MF:) yang dipisahkan dari slot Stockbit (Stocks + OBL: FR Bonds)
  return s.indexOf("RD:") === 0 || s.indexOf("MF:") === 0;
}

function formatCleanDateStr_(rawVal) {
  if (rawVal instanceof Date) {
    return Utilities.formatDate(rawVal, "Asia/Jakarta", "dd/MM/yyyy");
  }
  const num = Number(rawVal);
  if (isFinite(num) && num > 100000000000) {
    return Utilities.formatDate(new Date(num), "Asia/Jakarta", "dd/MM/yyyy");
  }
  return String(rawVal || "").trim();
}

function upsertStockPeriodData_(ss, periodStr, payload) {
  const broker = String(payload.broker || "STOCKBIT").toUpperCase();
  const isTaxReport = Boolean(payload.isTaxReport) || broker === "STOCKBIT_TAX_REPORT";
  const targetKey = canonicalPeriodKey_(periodStr);
  const skipSnapshot = Boolean(payload && payload.skipSnapshot);
  let nextAnchorYm = "";

  if (isTaxReport) {
    const appendedCount = appendTaxReportDividendsSafely_(ss, payload.transactionRows || []);
    return {
      status: "ok",
      data: skipSnapshot
        ? null
        : { stockTransactions: readSheetObjects_(ss, SHEET_NAMES.STOCK_TRANSACTIONS) },
      message: "Sinkronisasi Tax Report selesai (" + appendedCount + " dividen baru ditambahkan, bebas duplikat & tanpa mengubah portofolio bulanan)."
    };
  }

  if (Array.isArray(payload.portfolioRows) && payload.portfolioRows.length > 0) {
    // Deduplicate incoming rows by symbol first
    const dedupNewMap = {};
    const dedupNewRows = [];
    payload.portfolioRows.forEach(r => {
      const sym = String(r.symbol || "").toUpperCase().trim();
      if (!sym || sym === "IDR") return;
      dedupNewMap[sym] = [
        periodStr, Number(r.timestamp || Date.now()), String(r.symbol || ""),
        Number(r.qty || 0), Number(r.avg_price || 0), Number(r.last_price || 0),
        Number(r.buy_value || 0), Number(r.market_value || 0),
        Number(r.unrealized_rp || 0), Number(r.unrealized_pct || 0),
        Number(r.total_modal || 0), Number(r.total_aset || 0),
        Number(r.total_unrealized_rp || 0), Number(r.equity_nab || 0)
      ];
    });
    for (const k in dedupNewMap) dedupNewRows.push(dedupNewMap[k]);

    replacePortfolioAssetClassRows_(
      ss,
      SHEET_NAMES.STOCK_PORTFOLIO,
      ["period_str", "timestamp", "symbol", "qty", "avg_price", "last_price", "buy_value", "market_value", "unrealized_rp", "unrealized_pct", "total_modal", "total_aset", "total_unrealized_rp", "equity_nab"],
      periodStr,
      broker,
      dedupNewRows
    );

    // Advance LATEST_OFFICIAL_SOA_YM anchor when an official Stockbit SOA is uploaded
    if (broker === "STOCKBIT" && /^20\d{2}-\d{2}$/.test(targetKey)) {
      const props = PropertiesService.getScriptProperties();
      const prevAnchor = props.getProperty("LATEST_OFFICIAL_SOA_YM") || readSettings_(ss).anchor_soa_ym || "2026-10";
      if (targetKey >= prevAnchor) {
        props.setProperty("LATEST_OFFICIAL_SOA_YM", targetKey);
        nextAnchorYm = targetKey;
      }
    }
  }

  if (Array.isArray(payload.transactionRows) && payload.transactionRows.length > 0) {
    mergeSoaTransactionsPreservingTc_(
      ss,
      SHEET_NAMES.STOCK_TRANSACTIONS,
      ["period_str", "date_str", "category", "description", "amount"],
      periodStr,
      payload.transactionRows.map(r => [
        periodStr, formatCleanDateStr_(r.date_str), String(r.category || ""),
        String(r.description || ""), Number(r.amount || 0)
      ]),
      broker
    );
  }

  if (Array.isArray(payload.cashflowRows) && payload.cashflowRows.length > 0) {
    replacePeriodRows_(
      ss,
      SHEET_NAMES.STOCKBIT_CASHFLOW,
      ["period_str", "date_str", "timestamp", "category", "amount"],
      periodStr,
      payload.cashflowRows.map(r => [
        periodStr, formatCleanDateStr_(r.date_str), Number(r.timestamp || Date.now()),
        String(r.category || ""), Number(r.amount || 0)
      ])
    );
  }

  return {
    status: "ok",
    data: skipSnapshot
      ? null
      : {
          stockPortfolio: readSheetObjects_(ss, SHEET_NAMES.STOCK_PORTFOLIO),
          stockTransactions: readSheetObjects_(ss, SHEET_NAMES.STOCK_TRANSACTIONS),
          stockbitCashflow: readSheetObjects_(ss, SHEET_NAMES.STOCKBIT_CASHFLOW),
          anchor_soa_ym: nextAnchorYm || undefined
        },
    message: "Rekonsiliasi " + broker + " periode " + periodStr + " berhasil (data TC tetap terjaga & bebas duplikat)."
  };
}

function replacePortfolioAssetClassRows_(ss, sheetName, defaultHeaders, periodStr, broker, newRows) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(defaultHeaders);
  }
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), defaultHeaders.length);
  const targetIsBibit = broker === "BIBIT";
  const targetKey = canonicalPeriodKey_(periodStr);

  if (lastRow >= 2) {
    const allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    // Keep non-matching periods + opposite asset class; ALSO deduplicate kept rows per (period, symbol)
    const keptMap = {};
    const keptOrder = [];
    allValues.forEach(row => {
      const pKey = canonicalPeriodKey_(row[0]);
      const sym = String(row[2] || "").toUpperCase().trim();
      if (!sym) return;
      const samePeriod = pKey === targetKey;
      const rowIsMf = isMutualFundSymbol_(sym);
      if (samePeriod && (targetIsBibit ? rowIsMf : !rowIsMf)) {
        return; // replace this slot with reconciled SOA rows
      }
      const uKey = pKey + "::" + sym;
      if (!keptMap[uKey]) keptOrder.push(uKey);
      keptMap[uKey] = row.slice(0, lastCol);
    });
    const keptRows = keptOrder.map(k => keptMap[k]);
    const merged = keptRows.concat(newRows);
    writeSheetRowsSafely_(sheet, merged, defaultHeaders.length, [1], lastRow, lastCol);
  } else if (newRows.length > 0) {
    writeSheetRowsSafely_(sheet, newRows, defaultHeaders.length, [1], lastRow, lastCol);
  }
}

/**
 * Merges SOA transactions into STOCK_TRANSACTIONS while PRESERVING all Trade Confirmation (TC) rows!
 * SOA trades that already exist in TC (matching Ref # or Date+Category+Symbol+Amount) are skipped.
 */
function mergeSoaTransactionsPreservingTc_(ss, sheetName, defaultHeaders, periodStr, newRows, broker) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(defaultHeaders);
  }
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), defaultHeaders.length);
  const targetKey = canonicalPeriodKey_(periodStr);
  const brokerUpper = String(broker || "").toUpperCase().trim();

  const keptRows = [];
  const tcSignatures = {};
  const tcRefs = {};
  const keptSigs = {};
  const incomingPool = newRows.map(nr => {
    const cleanDate = String(nr[1] || "");
    const cat = String(nr[2] || "").trim();
    const desc = String(nr[3] || "");
    const amt = Number(nr[4]) || 0;
    const symM = desc.match(/(?:saham|Dividend|IPO)\s+([A-Z]{4})\b/i);
    return {
      date: cleanDate,
      catLower: cat.toLowerCase(),
      sym: symM ? symM[1].toUpperCase() : "",
      amt: amt,
      sigKey: cleanDate + "|" + cat.toLowerCase() + "|" + Math.round(amt)
    };
  });

  if (lastRow >= 2) {
    const allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    allValues.forEach(row => {
      const pKey = canonicalPeriodKey_(row[0]);
      const cleanDate = formatCleanDateStr_(row[1]);
      const cat = String(row[2] || "").trim();
      const catLower = cat.toLowerCase();
      const desc = String(row[3] || "");
      const amt = Number(row[4]) || 0;
      const extraCols = lastCol > 5 ? row.slice(5) : [];
      const isTcRow = /TC\s+Ref:|\[TC\]/i.test(desc);
      const isDivEmailRow = /\(Dividen Email\)/i.test(desc);
      const isOtherAutoRow = /\(Bibit Ref:|\(WD Ref:|\(WD Email\)|\(Tax\s+Report\s+Ref:/i.test(desc);
      const isMfRow = /reksa\s+dana|\b(?:beli|jual)\s+rd\b|\b(?:rd|mf):/i.test(cat + " " + desc);
      const isExplicitSoaRow = /\bSOA\s+Ref:|^[BS]\s*:\s*RG\s+[A-Z]{4}\b/i.test(desc);
      const isManualOrNonSoaRow = !isExplicitSoaRow;
      const sigKey = cleanDate + "|" + catLower + "|" + Math.round(amt);
      const rowSymM = desc.match(/(?:saham|Dividend|IPO)\s+([A-Z]{4})\b/i);
      const rowSym = rowSymM ? rowSymM[1].toUpperCase() : "";
      const replacedByIncoming = incomingPool.some(inc => {
        if (inc.sigKey === sigKey) return true;
        if (inc.date === cleanDate && inc.catLower === catLower && rowSym && inc.sym === rowSym && Math.abs(inc.amt - amt) <= 5) {
          return true;
        }
        return false;
      });

      if (pKey !== targetKey) {
        const cleanPeriodCell = row[0] instanceof Date
          ? Utilities.formatDate(row[0], "Asia/Jakarta", "yyyy-MM")
          : String(row[0] || "");
        keptRows.push([cleanPeriodCell, cleanDate, cat, desc, amt].concat(extraCols));
      } else if (isTcRow) {
        // Always keep Trade Confirmation rows as primary source
        keptRows.push([periodStr, cleanDate, cat, desc, amt].concat(extraCols));
        keptSigs[sigKey] = true;
        const refM = desc.match(/Ref:\s*(\d{5,8})/i);
        if (refM) tcRefs[refM[1]] = true;
        const symM = desc.match(/saham\s+([A-Z]{4})/i);
        if (symM) {
          tcSignatures[cleanDate + "|" + cat + "|" + symM[1].toUpperCase() + "|" + Math.round(amt)] = true;
        }
      } else if (isDivEmailRow) {
        // Keep Email-synced Dividend rows unless SOA provides the same date+amount dividend
        keptRows.push([periodStr, cleanDate, cat, desc, amt].concat(extraCols));
        keptSigs[sigKey] = true;
        tcSignatures["DIV|" + cleanDate + "|" + Math.round(amt)] = true;
      } else if (isOtherAutoRow) {
        keptRows.push([periodStr, cleanDate, cat, desc, amt].concat(extraCols));
        keptSigs[sigKey] = true;
        const refAutoM = desc.match(/(?:Bibit|WD)\s+Ref:\s*([A-Z0-9_-]+)/i);
        if (refAutoM) tcRefs[refAutoM[1].toUpperCase()] = true;
      } else if ((brokerUpper === "BIBIT" && !isMfRow) || (brokerUpper === "STOCKBIT" && isMfRow)) {
        // Preserve unrelated asset-class rows on broker-specific SOA upload
        keptRows.push([periodStr, cleanDate, cat, desc, amt].concat(extraCols));
        keptSigs[sigKey] = true;
      } else if (isManualOrNonSoaRow && !replacedByIncoming) {
        // Preserve manual/IPO/coupon/bond/fee rows not overwritten by an incoming SOA row
        keptRows.push([periodStr, cleanDate, cat, desc, amt].concat(extraCols));
        keptSigs[sigKey] = true;
        if (/dividen/i.test(cat) || /\bDividend\b/i.test(desc)) {
          tcSignatures["DIV|" + cleanDate + "|" + Math.round(amt)] = true;
        }
        if (rowSym) {
          tcSignatures[cleanDate + "|" + cat + "|" + rowSym + "|" + Math.round(amt)] = true;
        }
      }
    });
  }

  // Only append SOA rows that are NOT already covered by TC or preserved rows
  const filteredNew = newRows.filter(nr => {
    const cleanDate = String(nr[1] || "");
    const cat = String(nr[2] || "").trim();
    const desc = String(nr[3] || "");
    const amt = Number(nr[4]) || 0;
    const sigKey = cleanDate + "|" + cat.toLowerCase() + "|" + Math.round(amt);
    if (keptSigs[sigKey]) return false;
    const refM = desc.match(/Ref:\s*([A-Z0-9_-]+)/i);
    if (refM && tcRefs[refM[1].toUpperCase()]) return false;
    const symM = desc.match(/saham\s+([A-Z]{4})/i);
    if (symM) {
      const sig = cleanDate + "|" + cat + "|" + symM[1].toUpperCase() + "|" + Math.round(amt);
      if (tcSignatures[sig]) return false;
    }
    if (/dividen/i.test(cat) || /\bDividend\b/i.test(desc)) {
      if (tcSignatures["DIV|" + cleanDate + "|" + Math.round(amt)]) return false;
    }
    return true;
  });

  const merged = keptRows.concat(filteredNew);
  writeSheetRowsSafely_(sheet, merged, defaultHeaders.length, [1, 2], lastRow, lastCol);
}

function appendTaxReportDividendsSafely_(ss, rows) {
  if (!Array.isArray(rows) || !rows.length) return 0;
  const headers = ["period_str", "date_str", "category", "description", "amount"];
  let sheet = ss.getSheetByName(SHEET_NAMES.STOCK_TRANSACTIONS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.STOCK_TRANSACTIONS);
    sheet.appendRow(headers);
  }
  const existingDivs = [];
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
    vals.forEach(r => {
      const cat = String(r[2] || "").trim();
      const desc = String(r[3] || "");
      if (!/dividen/i.test(cat) && !/\bDividend\b/i.test(desc)) return;
      const dt = formatCleanDateStr_(r[1]);
      const symM = desc.match(/Dividend\s+([A-Z]{4})\b/i);
      existingDivs.push({
        dateMs: parseDateStrToMsSafe_(dt),
        dateStr: dt,
        sym: symM ? symM[1].toUpperCase() : "",
        amt: Number(r[4]) || 0
      });
    });
  }

  const toAppend = [];
  const WEEK_MS = 7 * 86400000;
  rows.forEach(r => {
    const dt = formatCleanDateStr_(r.date_str);
    const amt = Number(r.amount || 0);
    if (amt <= 0) return;
    const desc = String(r.description || "");
    const symM = desc.match(/Dividend\s+([A-Z]{4})\b/i);
    const sym = symM ? symM[1].toUpperCase() : "";
    const dtMs = parseDateStrToMsSafe_(dt);
    const isDup = existingDivs.some(ex => {
      if (Math.abs(ex.amt - amt) > 5) return false;
      if (ex.sym && sym && ex.sym !== sym) return false;
      if (dtMs > 0 && ex.dateMs > 0) return Math.abs(ex.dateMs - dtMs) <= WEEK_MS;
      return ex.dateStr === dt;
    });
    if (isDup) return;
    const periodStr = String(r.period_str || "").trim() || "Periode Baru";
    toAppend.push([periodStr, dt, String(r.category || "Dividen"), desc, amt]);
    existingDivs.push({ dateMs: dtMs, dateStr: dt, sym, amt });
  });

  if (toAppend.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, toAppend.length, 2).setNumberFormat("@");
    sheet.getRange(startRow, 1, toAppend.length, headers.length).setValues(toAppend);
  }
  return toAppend.length;
}

function parseDateStrToMsSafe_(dmyStr) {
  const m = String(dmyStr || "").match(/^(\d{2})\/(\d{2})\/(20\d{2})$/);
  if (!m) return 0;
  return new Date(`${m[3]}-${m[2]}-${m[1]}T12:00:00+07:00`).getTime();
}

function replacePeriodRows_(ss, sheetName, defaultHeaders, periodStr, newRows) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.appendRow(defaultHeaders);
  }
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), defaultHeaders.length);
  const targetKey = canonicalPeriodKey_(periodStr);

  if (lastRow >= 2) {
    const allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    const keptRows = allValues.filter(row => canonicalPeriodKey_(row[0]) !== targetKey);
    const merged = keptRows.concat(newRows);
    writeSheetRowsSafely_(sheet, merged, defaultHeaders.length, [1, 2], lastRow, lastCol);
  } else if (newRows.length > 0) {
    writeSheetRowsSafely_(sheet, newRows, defaultHeaders.length, [1, 2], lastRow, lastCol);
  }
}


// ==================== STANDALONE SPREADSHEET FALLBACK ====================
function getAppSpreadsheet_() {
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

// ==================== TRI-BRAIN AI CHAT PROXY (DEEPSEEK / NVIDIA / GEMINI) ====================
function getAiConfigInternal_() {
  const props = PropertiesService.getScriptProperties();
  const tdCfg = typeof tdGetConfigInternal_ === "function" ? tdGetConfigInternal_() : null;

  const sharedAiKey = String(props.getProperty("AI_API_KEY") || "").trim();
  const sharedProvider = String(props.getProperty("AI_PROVIDER") || "deepseek").trim().toLowerCase();
  const sharedApiUrl = String(props.getProperty("AI_API_URL") || "").trim();
  const sharedModel = String(props.getProperty("AI_MODEL") || "").trim();

  const deepseekKey = tdCfg
    ? tdCfg.deepseekKey
    : String(
        props.getProperty("TD_DEEPSEEK_API_KEY") ||
          props.getProperty("DEEPSEEK_API_KEY") ||
          (sharedProvider === "deepseek" ? sharedAiKey : "")
      ).trim();
  const deepseekApiUrl = tdCfg
    ? tdCfg.deepseekApiUrl
    : String(
        props.getProperty("TD_DEEPSEEK_API_URL") ||
          (sharedProvider === "deepseek" && sharedApiUrl ? sharedApiUrl : "") ||
          "https://api.deepseek.com/chat/completions"
      ).trim();
  const deepseekModel = tdCfg
    ? tdCfg.deepseekModel
    : String(
        props.getProperty("TD_DEEPSEEK_MODEL") ||
          (sharedProvider === "deepseek" && sharedModel ? sharedModel : "") ||
          "deepseek-chat"
      ).trim();

  const nvidiaKey = tdCfg
    ? tdCfg.nvidiaKey
    : String(
        props.getProperty("TD_NVIDIA_API_KEY") ||
          props.getProperty("TD_EXTERNAL_API_KEY") ||
          (sharedProvider !== "deepseek" ? sharedAiKey : "")
      ).trim();
  const nvidiaApiUrl = tdCfg
    ? tdCfg.nvidiaApiUrl
    : String(
        props.getProperty("TD_NVIDIA_API_URL") ||
          props.getProperty("TD_EXTERNAL_API_URL") ||
          (sharedProvider !== "deepseek" && sharedApiUrl ? sharedApiUrl : "") ||
          "https://integrate.api.nvidia.com/v1/chat/completions"
      ).trim();
  const nvidiaModel = tdCfg
    ? tdCfg.nvidiaModel
    : String(
        props.getProperty("TD_NVIDIA_MODEL") ||
          props.getProperty("TD_EXTERNAL_MODEL") ||
          (sharedProvider !== "deepseek" && sharedModel ? sharedModel : "") ||
          "nvidia/nemotron-3-ultra-550b-a55b"
      ).trim();

  const geminiKey = tdCfg
    ? tdCfg.geminiKey
    : String(props.getProperty("GEMINI_API_KEY") || "").trim();
  const geminiModel = tdCfg
    ? tdCfg.geminiModel
    : String(props.getProperty("GEMINI_DESK_MODEL") || "gemini-helium")
        .trim()
        .replace(/^models\//i, "") || "gemini-helium";

  const zaiKey = tdCfg
    ? tdCfg.zaiKey
    : String(props.getProperty("TD_ZAI_API_KEY") || props.getProperty("TD_META_API_KEY") || "").trim();
  const zaiApiUrl = tdCfg
    ? tdCfg.zaiApiUrl
    : String(props.getProperty("TD_ZAI_API_URL") || "https://openrouter.ai/api/v1/chat/completions").trim() ||
      "https://openrouter.ai/api/v1/chat/completions";
  const zaiModel = tdCfg
    ? tdCfg.zaiModel
    : String(props.getProperty("TD_ZAI_MODEL") || "openrouter/free").trim() || "openrouter/free";

  const activeProvider = deepseekKey
    ? "deepseek"
    : nvidiaKey
      ? (sharedProvider === "openrouter" || sharedProvider === "groq" ? sharedProvider : "nvidia")
      : geminiKey
        ? "gemini"
        : zaiKey
          ? "zai"
          : sharedProvider || "deepseek";

  return {
    apiKey: sharedAiKey || deepseekKey || nvidiaKey,
    provider: activeProvider,
    apiUrl:
      sharedApiUrl ||
      (activeProvider === "deepseek" ? deepseekApiUrl : activeProvider === "zai" ? zaiApiUrl : nvidiaApiUrl),
    model:
      sharedModel ||
      (activeProvider === "deepseek"
        ? deepseekModel
        : activeProvider === "gemini"
          ? geminiModel
          : activeProvider === "zai"
            ? zaiModel
            : nvidiaModel),
    deepseekKey,
    deepseekApiUrl,
    deepseekModel,
    nvidiaKey,
    nvidiaApiUrl,
    nvidiaModel,
    geminiKey,
    geminiModel,
    zaiKey,
    zaiApiUrl,
    zaiModel
  };
}

function getAiConfigPublic_() {
  const cfg = getAiConfigInternal_();
  return {
    configured: Boolean(cfg.deepseekKey || cfg.nvidiaKey || cfg.geminiKey || cfg.zaiKey || cfg.apiKey),
    deepseekConfigured: Boolean(cfg.deepseekKey),
    nvidiaConfigured: Boolean(cfg.nvidiaKey),
    geminiConfigured: Boolean(cfg.geminiKey),
    zaiConfigured: Boolean(cfg.zaiKey),
    deepseekApiUrl: cfg.deepseekApiUrl,
    deepseekModel: cfg.deepseekModel,
    nvidiaApiUrl: cfg.nvidiaApiUrl,
    nvidiaModel: cfg.nvidiaModel,
    geminiModel: cfg.geminiModel,
    zaiApiUrl: cfg.zaiApiUrl,
    zaiModel: cfg.zaiModel,
    provider: cfg.provider,
    apiUrl: cfg.apiUrl,
    model: cfg.model
  };
}

const ALLOWED_AI_API_HOSTS_ = {
  "api.deepseek.com": 1,
  "integrate.api.nvidia.com": 1,
  "openrouter.ai": 1,
  "api.groq.com": 1,
  "dashscope-intl.aliyuncs.com": 1,
  "dashscope.aliyuncs.com": 1,
  "api.openai.com": 1,
  "models.inference.ai.azure.com": 1,
  "models.github.ai": 1,
  "generativelanguage.googleapis.com": 1
};

function extractAiApiHost_(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  if (s.indexOf("@") !== -1 || s.indexOf("\\") !== -1 || s.indexOf("..") !== -1) return "";
  const m = s.match(/^https:\/\/([a-z0-9.-]+)(?:\/|$)/i);
  if (!m) return "";
  return m[1].toLowerCase();
}

function validateAiApiUrl_(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return { ok: true, url: "", host: "" };
  const host = extractAiApiHost_(s);
  if (!host || !ALLOWED_AI_API_HOSTS_[host]) {
    return {
      ok: false,
      message: "URL endpoint AI tidak diizinkan (wajib HTTPS dan host provider resmi)."
    };
  }
  return { ok: true, url: s, host: host };
}

function saveAiConfig_(payload) {
  const props = PropertiesService.getScriptProperties();
  const p = payload || {};

  const dsUrlCheck = validateAiApiUrl_(p.deepseekApiUrl);
  if (!dsUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: dsUrlCheck.message };
  const nvUrlCheck = validateAiApiUrl_(p.nvidiaApiUrl);
  if (!nvUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: nvUrlCheck.message };
  const zaiUrlCheck = validateAiApiUrl_(p.zaiApiUrl || p.metaApiUrl);
  if (!zaiUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: zaiUrlCheck.message };
  const legacyUrlCheck = validateAiApiUrl_(p.apiUrl);
  if (!legacyUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: legacyUrlCheck.message };

  const curDsHost = extractAiApiHost_(props.getProperty("TD_DEEPSEEK_API_URL") || "https://api.deepseek.com/chat/completions");
  const curNvHost = extractAiApiHost_(props.getProperty("TD_NVIDIA_API_URL") || "https://integrate.api.nvidia.com/v1/chat/completions");
  const curZaiHost = extractAiApiHost_(props.getProperty("TD_ZAI_API_URL") || "https://openrouter.ai/api/v1/chat/completions");
  const curLegacyHost = extractAiApiHost_(props.getProperty("AI_API_URL") || "");
  const clearedForHostChange = [];

  // Support unified 3-brain fields (shared with IDX Trading Desk) + legacy single-provider payload
  const newDsKey = String(p.deepseekKey || "").trim();
  if (p.clearDeepseekKey === true) {
    props.deleteProperty("TD_DEEPSEEK_API_KEY");
    props.deleteProperty("DEEPSEEK_API_KEY");
  } else if (newDsKey) {
    props.setProperty("TD_DEEPSEEK_API_KEY", newDsKey);
  } else if (dsUrlCheck.url && dsUrlCheck.host !== curDsHost) {
    props.deleteProperty("TD_DEEPSEEK_API_KEY");
    props.deleteProperty("DEEPSEEK_API_KEY");
    clearedForHostChange.push("DeepSeek");
  }
  if (dsUrlCheck.url) {
    props.setProperty("TD_DEEPSEEK_API_URL", dsUrlCheck.url);
  }
  if (String(p.deepseekModel || "").trim()) {
    props.setProperty("TD_DEEPSEEK_MODEL", String(p.deepseekModel).trim());
  }

  const newNvKey = String(p.nvidiaKey || "").trim();
  if (p.clearNvidiaKey === true) {
    props.deleteProperty("TD_NVIDIA_API_KEY");
    props.deleteProperty("TD_EXTERNAL_API_KEY");
  } else if (newNvKey) {
    props.setProperty("TD_NVIDIA_API_KEY", newNvKey);
  } else if (nvUrlCheck.url && nvUrlCheck.host !== curNvHost) {
    props.deleteProperty("TD_NVIDIA_API_KEY");
    props.deleteProperty("TD_EXTERNAL_API_KEY");
    clearedForHostChange.push("NVIDIA");
  }
  if (nvUrlCheck.url) {
    props.setProperty("TD_NVIDIA_API_URL", nvUrlCheck.url);
  }
  if (String(p.nvidiaModel || "").trim()) {
    props.setProperty("TD_NVIDIA_MODEL", String(p.nvidiaModel).trim());
  }

  if (p.clearGeminiKey === true) {
    props.deleteProperty("GEMINI_API_KEY");
  } else if (String(p.geminiKey || "").trim()) {
    props.setProperty("GEMINI_API_KEY", String(p.geminiKey).trim());
  }
  if (String(p.geminiModel || "").trim()) {
    props.setProperty(
      "GEMINI_DESK_MODEL",
      String(p.geminiModel).trim().replace(/^models\//i, "")
    );
  }

  const newZaiKey = String(p.zaiKey || p.metaKey || "").trim();
  if (p.clearZaiKey === true || p.clearMetaKey === true) {
    props.deleteProperty("TD_ZAI_API_KEY");
    props.deleteProperty("TD_META_API_KEY");
  } else if (newZaiKey) {
    props.setProperty("TD_ZAI_API_KEY", newZaiKey);
  } else if (zaiUrlCheck.url && zaiUrlCheck.host !== curZaiHost) {
    props.deleteProperty("TD_ZAI_API_KEY");
    props.deleteProperty("TD_META_API_KEY");
    clearedForHostChange.push("Qwen");
  }
  if (zaiUrlCheck.url) {
    props.setProperty("TD_ZAI_API_URL", zaiUrlCheck.url);
  }
  if (String(p.zaiModel || p.metaModel || "").trim()) {
    props.setProperty("TD_ZAI_MODEL", String(p.zaiModel || p.metaModel).trim());
  }

  // Legacy single-provider compatibility
  const legacyKey = String(p.apiKey || "").trim();
  const legacyProvider = String(p.provider || "").trim().toLowerCase();
  const legacyModel = String(p.model || "").trim();
  if (p.clearKey === true) {
    props.deleteProperty("AI_API_KEY");
    props.deleteProperty("DEEPSEEK_API_KEY");
  } else if (legacyKey) {
    props.setProperty("AI_API_KEY", legacyKey);
    if (legacyProvider === "deepseek") {
      props.setProperty("TD_DEEPSEEK_API_KEY", legacyKey);
    } else if (legacyProvider === "gemini") {
      props.setProperty("GEMINI_API_KEY", legacyKey);
    } else if (legacyProvider) {
      props.setProperty("TD_NVIDIA_API_KEY", legacyKey);
    }
  } else if (legacyUrlCheck.url && legacyUrlCheck.host !== curLegacyHost) {
    props.deleteProperty("AI_API_KEY");
    clearedForHostChange.push("Legacy AI");
  }
  if (legacyProvider) props.setProperty("AI_PROVIDER", legacyProvider);
  if (legacyUrlCheck.url) props.setProperty("AI_API_URL", legacyUrlCheck.url);
  if (legacyModel) props.setProperty("AI_MODEL", legacyModel);

  const pub = getAiConfigPublic_();
  const activeCount =
    (pub.deepseekConfigured ? 1 : 0) +
    (pub.nvidiaConfigured ? 1 : 0) +
    (pub.geminiConfigured ? 1 : 0) +
    (pub.zaiConfigured ? 1 : 0);
  const hostMsg = clearedForHostChange.length
    ? " Key lama (" + clearedForHostChange.join(", ") + ") dihapus karena host berubah; masukkan API key baru."
    : "";

  return {
    status: "ok",
    data: pub,
    message:
      (p.clearKey || p.clearDeepseekKey || p.clearNvidiaKey || p.clearGeminiKey || p.clearZaiKey || p.clearMetaKey
        ? "Konfigurasi AI Chat diperbarui (" + activeCount + "/4 aktif)."
        : "Pengaturan AI Chat (" + activeCount + "/4 engine aktif, sinkron dengan IDX Desk) tersimpan aman di server.") +
      hostMsg
  };
}

function buildOpenAiChatSpec_(brainId, providerLabel, apiKey, apiUrl, modelName, systemPrompt, messagesIn, temperature) {
  const fullMessages = [];
  if (systemPrompt) {
    fullMessages.push({ role: "system", content: systemPrompt });
  }
  messagesIn.forEach(function (m) {
    const role = m && m.role === "assistant" ? "assistant" : "user";
    const content = String((m && m.content) || "");
    if (content) fullMessages.push({ role: role, content: content });
  });

  const isOpenAiReasoning =
    String(apiUrl || "").indexOf("api.openai.com") !== -1 &&
    /^(?:gpt-5|o1|o3|o4)/i.test(String(modelName || ""));
  const body = {
    model: modelName,
    messages: fullMessages,
    stream: false
  };
  if (isOpenAiReasoning) {
    body.max_completion_tokens = 2600;
  } else {
    body.max_tokens = 2600;
  }
  if (!/reasoner/i.test(String(modelName || "")) && !isOpenAiReasoning) {
    body.temperature = typeof temperature === "number" ? temperature : 0.4;
  }

  const headers = {
    "Authorization": "Bearer " + apiKey,
    "Content-Type": "application/json"
  };
  if (String(apiUrl || "").indexOf("openrouter.ai") !== -1) {
    headers["HTTP-Referer"] = "https://personalfinance-2980b.web.app";
    headers["X-Title"] = "Personal Finance";
  }

  return {
    brain: brainId,
    label: providerLabel,
    kind: "openai",
    model: modelName,
    request: {
      url: apiUrl,
      method: "post",
      headers: headers,
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    }
  };
}

function buildGeminiChatSpec_(geminiKey, cleanModel, systemPrompt, messagesIn, temperature) {
  const contents = [];
  messagesIn.forEach(function (m) {
    const role = m && m.role === "assistant" ? "model" : "user";
    const text = String((m && m.content) || "");
    if (text) contents.push({ role: role, parts: [{ text: text }] });
  });

  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(cleanModel) +
    ":generateContent";
  const genConfig = {
    temperature: typeof temperature === "number" ? temperature : 0.4,
    maxOutputTokens: 2600
  };
  if (/^gemini-helium$|^gemini-4-hydrogen$/i.test(String(cleanModel || ""))) {
    genConfig.thinkingConfig = { thinkingLevel: "medium" };
  }
  const body = {
    contents: contents,
    generationConfig: genConfig
  };
  if (systemPrompt) {
    body.systemInstruction = { parts: [{ text: systemPrompt }] };
  }

  return {
    brain: "gemini",
    label: "Gemini",
    kind: "gemini",
    model: cleanModel,
    request: {
      url: url,
      method: "post",
      contentType: "application/json",
      headers: { "x-goog-api-key": geminiKey },
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    }
  };
}

function parseChatSpecResponse_(spec, res, startedMs) {
  const latencyMs = Math.max(0, Date.now() - (startedMs || Date.now()));
  const code = res.getResponseCode();
  const rawTxt = res.getContentText();

  if (code < 200 || code >= 300) {
    const errMsg =
      typeof tdParseHttpErrorMessage_ === "function"
        ? tdParseHttpErrorMessage_(rawTxt, code)
        : "HTTP " + code + ": " + String(rawTxt || "").slice(0, 180);
    const isQuota =
      typeof tdIsQuotaError_ === "function"
        ? tdIsQuotaError_(errMsg, code)
        : code === 429 || /quota|rate\s*limit|resource_exhausted/i.test(errMsg);
    const isBilling =
      typeof tdIsBillingError_ === "function"
        ? tdIsBillingError_(errMsg, code)
        : code === 402 || /billing_not_configured|billing_error|billing issue|payment required/i.test(errMsg);
    return {
      ok: false,
      brain: spec.brain,
      label: spec.label,
      model: spec.model,
      httpCode: code,
      isQuota: isQuota,
      isBilling: isBilling,
      code: isBilling ? "AI_BILLING_REQUIRED" : isQuota ? "AI_QUOTA_EXCEEDED" : "AI_UPSTREAM_ERROR",
      error: errMsg,
      latencyMs: latencyMs
    };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(rawTxt);
  } catch (_) {}

  if (spec.kind === "gemini") {
    const parts =
      parsed &&
      parsed.candidates &&
      parsed.candidates[0] &&
      parsed.candidates[0].content &&
      parsed.candidates[0].content.parts
        ? parsed.candidates[0].content.parts
        : [];
    const answerParts = parts.filter(function (p) { return p && !p.thought && p.text; });
    const textOut = (answerParts.length ? answerParts : parts)
      .map(function (p) { return p && p.text ? p.text : ""; })
      .join("")
      .trim();
    if (!textOut) {
      return {
        ok: false,
        brain: spec.brain,
        label: spec.label,
        model: spec.model,
        httpCode: code,
        isQuota: false,
        code: "AI_EMPTY_RESPONSE",
        error: "Respon kosong dari Gemini (" + spec.model + ").",
        latencyMs: latencyMs
      };
    }
    return {
      ok: true,
      brain: spec.brain,
      label: spec.label,
      model: spec.model,
      text: textOut,
      latencyMs: latencyMs
    };
  }

  const reply =
    parsed &&
    parsed.choices &&
    parsed.choices[0] &&
    parsed.choices[0].message &&
    parsed.choices[0].message.content
      ? String(parsed.choices[0].message.content).trim()
      : "";
  if (!reply) {
    return {
      ok: false,
      brain: spec.brain,
      label: spec.label,
      model: spec.model,
      httpCode: code,
      isQuota: false,
      code: "AI_EMPTY_RESPONSE",
      error: "Respon kosong dari " + spec.label + ".",
      latencyMs: latencyMs
    };
  }

  return {
    ok: true,
    brain: spec.brain,
    label: spec.label,
    model: (parsed && parsed.model) || spec.model,
    text: reply,
    latencyMs: latencyMs
  };
}

function fetchChatSpecsParallel_(specs) {
  if (!specs || !specs.length) return [];
  const t0 = Date.now();
  const out = new Array(specs.length);
  let responses = null;
  try {
    responses = UrlFetchApp.fetchAll(specs.map(function (s) { return s.request; }));
  } catch (_) {
    responses = null;
  }
  for (let i = 0; i < specs.length; i++) {
    if (responses && responses[i]) {
      out[i] = parseChatSpecResponse_(specs[i], responses[i], t0);
    } else {
      try {
        const singleRes = UrlFetchApp.fetch(specs[i].request.url, specs[i].request);
        out[i] = parseChatSpecResponse_(specs[i], singleRes, t0);
      } catch (err) {
        out[i] = {
          ok: false,
          brain: specs[i].brain,
          label: specs[i].label,
          model: specs[i].model,
          httpCode: 0,
          isQuota: false,
          isBilling: false,
          code: "AI_NETWORK_ERROR",
          error: String((err && err.message) || err),
          latencyMs: Math.max(0, Date.now() - t0)
        };
      }
    }
  }
  return out;
}

function callOpenAiCompatibleChat_(providerLabel, apiKey, apiUrl, modelName, systemPrompt, messagesIn, temperature) {
  const spec = buildOpenAiChatSpec_(
    providerLabel.toLowerCase(),
    providerLabel,
    apiKey,
    apiUrl,
    modelName,
    systemPrompt,
    messagesIn,
    temperature
  );
  const t0 = Date.now();
  let out;
  try {
    const res = UrlFetchApp.fetch(spec.request.url, spec.request);
    out = parseChatSpecResponse_(spec, res, t0);
  } catch (err) {
    return {
      status: "error",
      code: "AI_NETWORK_ERROR",
      message: "Error dari " + providerLabel + ": " + String((err && err.message) || err)
    };
  }
  if (!out.ok) {
    return {
      status: "error",
      code: out.code,
      message: "Error dari " + providerLabel + ": " + out.error
    };
  }
  return {
    status: "ok",
    data: {
      text: out.text,
      provider: out.brain,
      model: out.model
    }
  };
}

function callGeminiNativeChat_(geminiKey, primaryModel, systemPrompt, messagesIn, temperature) {
  const models =
    typeof tdBuildGeminiModelList_ === "function"
      ? tdBuildGeminiModelList_(primaryModel)
      : [
          String(primaryModel || "gemini-helium").trim().replace(/^models\//i, ""),
          "gemini-helium",
          "gemini-4-hydrogen",
          "gemini-3.8-flash",
          "gemini-3.5-flash-lite"
        ].filter(Boolean);

  let lastErrMsg = "Gemini gagal dihubungi.";
  let sawQuota = false;
  const startedAt = Date.now();

  for (let i = 0; i < models.length; i++) {
    if (i > 0 && Date.now() - startedAt > 28000) break;
    const spec = buildGeminiChatSpec_(geminiKey, models[i], systemPrompt, messagesIn, temperature);
    const t0 = Date.now();
    let out;
    try {
      const res = UrlFetchApp.fetch(spec.request.url, spec.request);
      out = parseChatSpecResponse_(spec, res, t0);
    } catch (err) {
      out = {
        ok: false,
        httpCode: 0,
        isQuota: false,
        code: "AI_NETWORK_ERROR",
        error: String((err && err.message) || err)
      };
    }
    if (out.ok) {
      return {
        status: "ok",
        data: {
          text: out.text,
          provider: "gemini",
          model: out.model
        }
      };
    }

    lastErrMsg = out.error;
    if (out.isQuota) sawQuota = true;

    if (!(out.isQuota || out.httpCode === 404 || out.httpCode === 500 || out.httpCode === 503 || out.code === "AI_EMPTY_RESPONSE")) {
      break;
    }
  }

  return {
    status: "error",
    code: sawQuota ? "AI_QUOTA_EXCEEDED" : "AI_UPSTREAM_ERROR",
    message: "Error dari Gemini: " + lastErrMsg
  };
}

function callTriBrainDebateChat_(cfg, payload, systemPrompt, messagesIn, temperature) {
  const tStart = Date.now();
  const specs = [];
  const statuses = [];
  const nvKey = cfg.nvidiaKey || cfg.apiKey;
  const nvUrl = cfg.nvidiaApiUrl || cfg.apiUrl || "https://integrate.api.nvidia.com/v1/chat/completions";
  const nvModel = cfg.nvidiaModel || cfg.model || "nvidia/nemotron-3-ultra-550b-a55b";
  const zaiKey = cfg.zaiKey;
  const zaiUrl = cfg.zaiApiUrl || "https://openrouter.ai/api/v1/chat/completions";
  const zaiModel = cfg.zaiModel || "openrouter/free";

  const brainRoles = {
    deepseek: "Quant & Audit Angka",
    nvidia: "Devil's Advocate & Risiko",
    gemini: "Konteks & Pola Historis",
    zai: "Coach & Redaktur Bahasa"
  };
  const roleDirectivesR1 = {
    deepseek: "PERAN KHUSUS (QUANT & AUDIT ANGKA): Fokus pada ketepatan nominal Rp, persentase, _id transaksi, saldo kas, rasio tabungan/risiko, serta potensi duplikasi atau salah hitung.",
    nvidia: "PERAN KHUSUS (DEVIL'S ADVOCATE & RISIKO): Cari celah keputusan, bias perilaku (impulsif/sayang cut loss), risiko makro/likuiditas, dan skenario terburuk.",
    gemini: "PERAN KHUSUS (KONTEKS & POLA HISTORIS): Hubungkan pertanyaan dengan pola riwayat transaksi, alokasi portofolio, konsistensi tabungan, dan aturan/DNA pribadi pengguna.",
    zai: "PERAN KHUSUS (COACH PRAKTIS & BAHASA): Jawab dari sudut pandang praktis yang paling mudah dipahami investor ritel early-career dalam Bahasa Indonesia jernih dan actionable."
  };
  const roleDirectivesR2 = {
    deepseek: "Fokus auditmu di Round 2: verifikasi ulang semua angka Rp, persentase, _id, dan hitungan matematis dari klaim AI lain.",
    nvidia: "Fokus auditmu di Round 2: tantang asumsi terlalu optimistis dan cari risiko atau skenario gagal yang luput dari AI lain.",
    gemini: "Fokus auditmu di Round 2: cek keselarasan klaim AI lain dengan riwayat transaksi, alokasi aset, dan aturan pribadi pengguna.",
    zai: "Fokus auditmu di Round 2: cek apakah saran AI lain cukup realistis, jelas, dan mudah dieksekusi tanpa jargon membingungkan."
  };
  const round1SysFor = function (brainId) {
    return (
      systemPrompt +
      "\n\n" +
      (roleDirectivesR1[brainId] || "") +
      "\nFORMAT PANEL ROUND 1: Jawab ringkas dengan poin bernomor (1., 2., 3.) agar mudah di-crosscheck poin-per-poin oleh AI lain. Sertakan nominal/angka asli dari konteks."
    );
  };

  if (cfg.deepseekKey) {
    specs.push(
      buildOpenAiChatSpec_(
        "deepseek",
        "DeepSeek",
        cfg.deepseekKey,
        cfg.deepseekApiUrl,
        cfg.deepseekModel || "deepseek-chat",
        round1SysFor("deepseek"),
        messagesIn,
        temperature
      )
    );
  } else {
    statuses.push({ brain: "deepseek", label: "DeepSeek", role: brainRoles.deepseek, model: cfg.deepseekModel, ok: false, skipped: true, error: "API Key belum diisi." });
  }

  if (nvKey) {
    specs.push(
      buildOpenAiChatSpec_(
        "nvidia",
        "NVIDIA",
        nvKey,
        nvUrl,
        nvModel,
        round1SysFor("nvidia"),
        messagesIn,
        temperature
      )
    );
  } else {
    statuses.push({ brain: "nvidia", label: "NVIDIA", role: brainRoles.nvidia, model: nvModel, ok: false, skipped: true, error: "API Key belum diisi." });
  }

  if (cfg.geminiKey) {
    const cleanGemini = String(cfg.geminiModel || "gemini-helium").trim().replace(/^models\//i, "");
    specs.push(
      buildGeminiChatSpec_(cfg.geminiKey, cleanGemini, round1SysFor("gemini"), messagesIn, temperature)
    );
  } else {
    statuses.push({ brain: "gemini", label: "Gemini", role: brainRoles.gemini, model: cfg.geminiModel, ok: false, skipped: true, error: "API Key belum diisi." });
  }

  if (zaiKey) {
    specs.push(
      buildOpenAiChatSpec_(
        "zai",
        "Qwen",
        zaiKey,
        zaiUrl,
        zaiModel,
        round1SysFor("zai"),
        messagesIn,
        temperature
      )
    );
  } else {
    statuses.push({ brain: "zai", label: "Qwen", role: brainRoles.zai, model: zaiModel, ok: false, skipped: true, error: "API Key belum diisi." });
  }

  if (!specs.length) {
    return {
      status: "error",
      code: "AI_NOT_CONFIGURED",
      message: "Minimal 1 API Key (DeepSeek / NVIDIA / Gemini / Qwen) harus diatur dulu di ikon gear."
    };
  }

  // Round 1: Parallel independent analysis across all configured AI agents
  const r1Outs = fetchChatSpecsParallel_(specs);
  const succeeded = [];
  const brainOrder = { deepseek: 1, nvidia: 2, gemini: 3, zai: 4 };
  const brainCode = { deepseek: "DS", nvidia: "NV", gemini: "GM", zai: "ZA" };

  for (let i = 0; i < specs.length; i++) {
    let parsedOut = r1Outs[i];

    // Quick 1-step Gemini fallback if primary model hit quota/404/503 and time budget permits
    if (
      !parsedOut.ok &&
      specs[i].brain === "gemini" &&
      (parsedOut.isQuota || parsedOut.httpCode === 404 || parsedOut.httpCode === 503) &&
      Date.now() - tStart < 14000
    ) {
      const gList =
        typeof tdBuildGeminiModelList_ === "function"
          ? tdBuildGeminiModelList_(cfg.geminiModel)
          : [specs[i].model, "gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
      for (let g = 1; g < gList.length; g++) {
        if (gList[g] === specs[i].model || Date.now() - tStart >= 22000) continue;
        const fbSpec = buildGeminiChatSpec_(cfg.geminiKey, gList[g], round1SysFor("gemini"), messagesIn, temperature);
        const fbT0 = Date.now();
        let fbOut;
        try {
          const fbRes = UrlFetchApp.fetch(fbSpec.request.url, fbSpec.request);
          fbOut = parseChatSpecResponse_(fbSpec, fbRes, fbT0);
        } catch (err) {
          fbOut = {
            ok: false,
            brain: fbSpec.brain,
            label: fbSpec.label,
            model: fbSpec.model,
            httpCode: 0,
            isQuota: false,
            isBilling: false,
            error: String((err && err.message) || err),
            latencyMs: Math.max(0, Date.now() - fbT0)
          };
        }
        if (fbOut.ok) {
          parsedOut = fbOut;
          break;
        }
        parsedOut = fbOut;
        if (!fbOut.isQuota && fbOut.httpCode !== 404 && fbOut.httpCode !== 503) break;
      }
    }

    // Quick 1-step OpenRouter :free fallback if Qwen slot hit temporary upstream 429/404/503
    if (
      !parsedOut.ok &&
      specs[i].brain === "zai" &&
      String(zaiUrl).indexOf("openrouter.ai") !== -1 &&
      specs[i].model !== "openrouter/free" &&
      (parsedOut.isQuota || parsedOut.httpCode === 404 || parsedOut.httpCode === 503) &&
      Date.now() - tStart < 14000
    ) {
      const zFbSpec = buildOpenAiChatSpec_("zai", "Qwen", zaiKey, zaiUrl, "openrouter/free", round1SysFor("zai"), messagesIn, temperature);
      const zFbT0 = Date.now();
      try {
        const zFbRes = UrlFetchApp.fetch(zFbSpec.request.url, zFbSpec.request);
        const zFbOut = parseChatSpecResponse_(zFbSpec, zFbRes, zFbT0);
        if (zFbOut.ok) {
          parsedOut = zFbOut;
        }
      } catch (_) {}
    }

    statuses.push({
      brain: parsedOut.brain,
      label: parsedOut.label,
      role: brainRoles[parsedOut.brain] || "",
      model: parsedOut.model,
      ok: parsedOut.ok,
      skipped: false,
      isQuota: Boolean(parsedOut.isQuota),
      isBilling: Boolean(parsedOut.isBilling),
      latencyMs: parsedOut.latencyMs,
      text: parsedOut.ok ? parsedOut.text : "",
      error: parsedOut.ok ? "" : parsedOut.error
    });
    if (parsedOut.ok) {
      succeeded.push(parsedOut);
    }
  }

  statuses.sort(function (a, b) {
    return (brainOrder[a.brain] || 9) - (brainOrder[b.brain] || 9);
  });

  if (!succeeded.length) {
    const errSummary = statuses
      .filter(function (s) { return !s.skipped; })
      .map(function (s) { return s.label + ": " + s.error; })
      .join(" | ");
    return {
      status: "error",
      message: "Semua agen panel gagal merespons. " + errSummary
    };
  }

  const latestUserContent = String(messagesIn[messagesIn.length - 1].content || "");

  // Round 2: True parallel peer cross-check — EVERY AI checks EVERY OTHER AI's Round 1 points
  const peerCrossChecks = [];
  let round2Done = false;

  if (succeeded.length >= 2 && Date.now() - tStart < 22000) {
    const r2Specs = [];
    const r2Sys =
      systemPrompt +
      "\n\nPERAN ROUND 2 (CROSSCHECK SILANG): Audit SETIAP poin & angka dari AI lain terhadap data keuangan live asli. Jangan basa-basi, langsung tandai [SETUJU], [KOREKSI], atau [BANTAH] beserta koreksi angka/logikanya.";

    succeeded.forEach(function (ag) {
      const othersBlock = succeeded
        .filter(function (o) { return o.brain !== ag.brain; })
        .map(function (o) {
          const tag = brainCode[o.brain] || "AI";
          return "=== POIN [" + tag + "] " + o.label.toUpperCase() + " (" + o.model + ") ===\n" + o.text;
        })
        .join("\n\n");

      const r2UserMsg =
        latestUserContent +
        "\n\n[ROUND 1 — POIN AI LAIN YANG WAJIB KAMU CROSSCHECK]\n" +
        othersBlock +
        "\n\n[INSTRUKSI CROSSCHECK RINGKAS]\n" +
        "Periksa satu per satu poin utama AI lain di atas:\n" +
        "- Tulis bullet dengan format: `[KODE_AI] SETUJU / KOREKSI / BANTAH: <alasan singkat berbasis angka data live>`\n" +
        "- Sebutkan 1 hal/risiko penting yang luput dari AI lain (jika ada).\n" +
        "- Akhiri dengan: `Sikap Akhir: TETAP` atau `Sikap Akhir: BERUBAH (<alasan singkat>)`.\n" +
        "- JANGAN sertakan blok ```action``` di Round 2.";

      const r2SysForBrain =
        r2Sys + (roleDirectivesR2[ag.brain] ? "\n" + roleDirectivesR2[ag.brain] : "");
      const r2Msgs = [{ role: "user", content: r2UserMsg }];
      if (ag.brain === "deepseek") {
        r2Specs.push(buildOpenAiChatSpec_("deepseek", "DeepSeek", cfg.deepseekKey, cfg.deepseekApiUrl, cfg.deepseekModel || "deepseek-chat", r2SysForBrain, r2Msgs, 0.2));
      } else if (ag.brain === "nvidia") {
        r2Specs.push(buildOpenAiChatSpec_("nvidia", "NVIDIA", nvKey, nvUrl, nvModel, r2SysForBrain, r2Msgs, 0.2));
      } else if (ag.brain === "zai") {
        r2Specs.push(buildOpenAiChatSpec_("zai", "Qwen", zaiKey, zaiUrl, ag.model || zaiModel, r2SysForBrain, r2Msgs, 0.2));
      } else {
        r2Specs.push(buildGeminiChatSpec_(cfg.geminiKey, ag.model || cfg.geminiModel, r2SysForBrain, r2Msgs, 0.2));
      }
    });

    if (r2Specs.length) {
      const r2Outs = fetchChatSpecsParallel_(r2Specs);
      for (let i = 0; i < r2Specs.length; i++) {
        const r2Out = r2Outs[i];
        peerCrossChecks.push({
          brain: r2Out.brain,
          label: r2Out.label,
          role: brainRoles[r2Out.brain] || "",
          model: r2Out.model,
          ok: r2Out.ok,
          latencyMs: r2Out.latencyMs,
          text: r2Out.ok ? r2Out.text : "",
          error: r2Out.ok ? "" : r2Out.error
        });
      }
      round2Done = peerCrossChecks.some(function (x) { return x.ok; });
    }
  }

  // Round 3: Moderator synthesis combining Round 1 + ALL Round 2 peer cross-checks
  let finalText = succeeded[0].text;
  let judgeInfo = null;
  let round2Error = "";

  if (succeeded.length >= 2 && Date.now() - tStart < 40000) {
    const agentBlocks = succeeded
      .map(function (a) {
        return "=== ROUND 1 [" + (brainCode[a.brain] || "AI") + "] " + a.label.toUpperCase() + " (" + a.model + ") ===\n" + a.text;
      })
      .join("\n\n");

    const okCross = peerCrossChecks.filter(function (c) { return c.ok && c.text; });
    const crossBlocks = okCross.length
      ? "\n\n[HASIL ROUND 2 — AUDIT SILANG ANTAR AI]\n" +
        okCross
          .map(function (c) {
            return "=== CROSSCHECK OLEH " + c.label.toUpperCase() + " ===\n" + c.text;
          })
          .join("\n\n")
      : "";

    const debateUserPrompt =
      latestUserContent +
      "\n\n[HASIL ROUND 1 PANEL " + succeeded.length + " AI]\n" +
      agentBlocks +
      crossBlocks +
      "\n\n[INSTRUKSI MODERATOR DEBAT FINAL]\n" +
      "Bandingkan semua pendapat Round 1 DAN hasil audit silang Round 2 terhadap [KONTEKS DATA KEUANGAN LIVE] asli.\n" +
      "1) Cek ulang semua nominal Rp, persentase, _id transaksi, dan logika risiko.\n" +
      "2) DEFAULT SINGKAT (WAJIB): Tulis jawaban langsung ke inti seperti chatbot normal (2-4 kalimat atau maks 3 bullet pendek). JANGAN bertele-tele atau membuat sub-judul panjang KECUALI pengguna secara eksplisit meminta detail/analisis lengkap/breakdown.\n" +
      "3) ATURAN BLOK ACTION: Jika pengguna meminta mencatat/edit/hapus transaksi, update posisi kas, atau atur Mode Jalan dan mayoritas panel setuju, taruh MAKSIMAL SATU blok ```action ... ``` valid di baris paling bawah (pastikan _id benar-benar ada di data live). Jika hanya analisis/tanya, JANGAN sertakan blok ```action```.";

    const judgeSys =
      systemPrompt +
      "\n\nPERAN MODERATOR & REDAKTUR FINAL ROUND 3: Rangkum hasil debat 4 AI (Quant DeepSeek, Devil's Advocate NVIDIA, Konteks Gemini, Coach Qwen) dalam Bahasa Indonesia yang jernih, alami, dan langsung ke inti. WAJIB pertahankan angka terverifikasi (Rp, %, _id) dari data live/audit DeepSeek tanpa mengubah satu angka pun.";

    // Prefer Qwen (strongest Indonesian phrasing) -> DeepSeek -> Gemini -> NVIDIA
    const judgeBrain =
      succeeded.find(function (a) { return a.brain === "zai"; }) ||
      succeeded.find(function (a) { return a.brain === "deepseek"; }) ||
      succeeded.find(function (a) { return a.brain === "gemini"; }) ||
      succeeded[0];

    const judgeMsgs = [{ role: "user", content: debateUserPrompt }];
    let judgeRes = null;
    try {
      if (judgeBrain.brain === "deepseek") {
        judgeRes = callOpenAiCompatibleChat_("DeepSeek", cfg.deepseekKey, cfg.deepseekApiUrl, cfg.deepseekModel || "deepseek-chat", judgeSys, judgeMsgs, 0.2);
      } else if (judgeBrain.brain === "zai") {
        judgeRes = callOpenAiCompatibleChat_("Qwen", zaiKey, zaiUrl, judgeBrain.model || zaiModel, judgeSys, judgeMsgs, 0.2);
      } else if (judgeBrain.brain === "nvidia") {
        judgeRes = callOpenAiCompatibleChat_("NVIDIA", nvKey, nvUrl, nvModel, judgeSys, judgeMsgs, 0.2);
      } else {
        judgeRes = callGeminiNativeChat_(cfg.geminiKey, judgeBrain.model || cfg.geminiModel, judgeSys, judgeMsgs, 0.2);
      }

      if (judgeRes && judgeRes.status === "ok" && judgeRes.data && judgeRes.data.text) {
        finalText = judgeRes.data.text;
        judgeInfo = {
          brain: judgeBrain.brain,
          label: judgeBrain.label,
          model: judgeRes.data.model || judgeBrain.model,
          latencyMs: Date.now() - tStart
        };
      } else if (judgeRes && judgeRes.message) {
        round2Error = judgeRes.message;
      }
    } catch (err) {
      round2Error = err && err.message ? err.message : String(err);
    }
  }

  const activeNames = succeeded.map(function (a) { return a.label; }).join(" + ");
  return {
    status: "ok",
    data: {
      text: finalText,
      provider: "council",
      model: judgeInfo
        ? "Panel " + succeeded.length + " AI (" + activeNames + ") · Crosscheck" + (round2Done ? " 3 Ronde" : "") + " · Mod: " + judgeInfo.label
        : "Panel " + succeeded.length + " AI (" + activeNames + ")",
      council: {
        synthesized: Boolean(judgeInfo),
        round2Done: round2Done,
        round2Error: round2Error,
        moderator: judgeInfo,
        agents: statuses,
        peerCrossChecks: peerCrossChecks,
        totalLatencyMs: Date.now() - tStart
      }
    }
  };
}

function callExternalAiChat_(payload) {
  const cfg = getAiConfigInternal_();
  const p = payload || {};
  const systemPrompt = String(p.systemPrompt || "");
  const messagesIn = Array.isArray(p.messages) ? p.messages : [];
  if (!messagesIn.length) {
    return { status: "error", message: "Pesan AI kosong." };
  }

  const reqProvider = String(p.provider || cfg.provider || "deepseek").trim().toLowerCase();
  const temperature = typeof p.temperature === "number" ? p.temperature : 0.4;

  try {
    if (reqProvider === "council" || reqProvider === "debat" || reqProvider === "triple" || reqProvider === "3ai" || reqProvider === "quad" || reqProvider === "4ai") {
      return callTriBrainDebateChat_(cfg, p, systemPrompt, messagesIn, temperature);
    }

    if (reqProvider === "zai" || reqProvider === "meta") {
      if (!cfg.zaiKey) {
        return {
          status: "error",
          code: "AI_NOT_CONFIGURED",
          message: "API Key Qwen / OpenRouter belum diatur. Klik ikon gear di header chat AI untuk memasukkan key."
        };
      }
      const zOut = callOpenAiCompatibleChat_(
        "Qwen",
        cfg.zaiKey,
        cfg.zaiApiUrl || "https://openrouter.ai/api/v1/chat/completions",
        p.model || cfg.zaiModel || "openrouter/free",
        systemPrompt,
        messagesIn,
        temperature
      );
      if (
        zOut &&
        zOut.status === "error" &&
        zOut.code === "AI_QUOTA_EXCEEDED" &&
        String(cfg.zaiApiUrl || "https://openrouter.ai/api/v1/chat/completions").indexOf("openrouter.ai") !== -1 &&
        (p.model || cfg.zaiModel || "openrouter/free") !== "openrouter/free"
      ) {
        return callOpenAiCompatibleChat_(
          "Qwen",
          cfg.zaiKey,
          cfg.zaiApiUrl || "https://openrouter.ai/api/v1/chat/completions",
          "openrouter/free",
          systemPrompt,
          messagesIn,
          temperature
        );
      }
      return zOut;
    }

    if (reqProvider === "gemini") {
      if (!cfg.geminiKey) {
        return {
          status: "error",
          code: "AI_NOT_CONFIGURED",
          message: "API Key Gemini belum diatur di Apps Script."
        };
      }
      return callGeminiNativeChat_(
        cfg.geminiKey,
        p.model || cfg.geminiModel,
        systemPrompt,
        messagesIn,
        temperature
      );
    }

    if (reqProvider === "deepseek") {
      if (!cfg.deepseekKey) {
        return {
          status: "error",
          code: "AI_NOT_CONFIGURED",
          message: "API Key DeepSeek belum diatur. Klik ikon gear di header chat AI untuk memasukkan key."
        };
      }
      return callOpenAiCompatibleChat_(
        "DeepSeek",
        cfg.deepseekKey,
        cfg.deepseekApiUrl,
        p.model || cfg.deepseekModel || "deepseek-chat",
        systemPrompt,
        messagesIn,
        temperature
      );
    }

    // "nvidia" or legacy "external" / "openrouter" / "groq"
    const nvKey = cfg.nvidiaKey || cfg.apiKey;
    if (!nvKey) {
      return {
        status: "error",
        code: "AI_NOT_CONFIGURED",
        message: "API Key NVIDIA / OpenRouter belum diatur. Klik ikon gear di header chat AI untuk memasukkan key."
      };
    }
    const nvUrl = cfg.nvidiaApiUrl || cfg.apiUrl || "https://integrate.api.nvidia.com/v1/chat/completions";
    const nvModel = p.model || cfg.nvidiaModel || cfg.model || "nvidia/nemotron-3-ultra-550b-a55b";
    const nvOut = callOpenAiCompatibleChat_(
      "NVIDIA",
      nvKey,
      nvUrl,
      nvModel,
      systemPrompt,
      messagesIn,
      temperature
    );
    if (
      nvOut &&
      nvOut.status === "error" &&
      String(nvUrl).indexOf("openrouter.ai") !== -1 &&
      nvModel !== "openrouter/free"
    ) {
      const fbModel = nvModel !== "nvidia/nemotron-3.5-super-vl:free"
        ? "nvidia/nemotron-3.5-super-vl:free"
        : "openrouter/free";
      const nvFb = callOpenAiCompatibleChat_("NVIDIA", nvKey, nvUrl, fbModel, systemPrompt, messagesIn, temperature);
      if (nvFb && nvFb.status === "ok") return nvFb;
      if (fbModel !== "openrouter/free") {
        return callOpenAiCompatibleChat_("NVIDIA", nvKey, nvUrl, "openrouter/free", systemPrompt, messagesIn, temperature);
      }
      return nvFb;
    }
    return nvOut;
  } catch (err) {
    return {
      status: "error",
      message: "Gagal menghubungi server AI: " + (err && err.message ? err.message : String(err))
    };
  }
}


// ==================== ANCHOR-BASED DYNAMIC LIVE CASH ENGINE (v2.16) ====================
function readCashAnchors_(ss) {
  const out = { BCA: null, RDN: null, CC: null };
  const sheet = ss.getSheetByName(SHEET_NAMES.CASH_ANCHORS);
  if (!sheet || sheet.getLastRow() < 2) return out;
  const rows = readSheetObjects_(ss, SHEET_NAMES.CASH_ANCHORS);
  rows.forEach(r => {
    const acc = String(r.account || "").toUpperCase().trim();
    if (acc !== "BCA" && acc !== "RDN" && acc !== "CC") return;
    const ms = Number(r.anchor_date_ms) || 0;
    if (ms <= 0) return;
    out[acc] = {
      account: acc,
      anchor_date_ms: ms,
      anchor_date_str: String(r.anchor_date_str || ""),
      anchor_amount: Math.round(Number(r.anchor_amount) || 0),
      note: String(r.note || ""),
      updated_at: String(r.updated_at || "")
    };
  });
  return out;
}

function upsertCashAnchorsInternal_(ss, items) {
  const headers = ["account", "anchor_date_ms", "anchor_date_str", "anchor_amount", "note", "updated_at"];
  let sheet = ss.getSheetByName(SHEET_NAMES.CASH_ANCHORS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.CASH_ANCHORS);
    sheet.appendRow(headers);
  }

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
  const current = readCashAnchors_(ss);
  const props = PropertiesService.getScriptProperties();

  (items || []).forEach(it => {
    if (!it) return;
    const acc = String(it.account || "").toUpperCase().trim();
    if (acc !== "BCA" && acc !== "RDN" && acc !== "CC") return;
    const ms = Number(it.anchor_date_ms) || Date.now();
    const amt = Math.round(Number(it.anchor_amount) || 0);
    const dateStr = Utilities.formatDate(new Date(ms), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
    const note = String(it.note || "Anchor Web");

    current[acc] = {
      account: acc,
      anchor_date_ms: ms,
      anchor_date_str: dateStr,
      anchor_amount: amt,
      note: note,
      updated_at: nowStr
    };

    if (acc === "RDN") {
      props.setProperty("LAST_CASH_RDN", String(amt));
      props.setProperty("LAST_CASH_RDN_TS", String(ms));
    }
  });

  const order = ["BCA", "RDN", "CC"];
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), headers.length);
  const matrix = [];
  order.forEach(k => {
    if (current[k]) {
      const c = current[k];
      matrix.push([c.account, c.anchor_date_ms, c.anchor_date_str, c.anchor_amount, c.note, c.updated_at]);
    }
  });
  writeSheetRowsSafely_(sheet, matrix, headers.length, [3, 6], lastRow, lastCol);

  return current;
}

function saveCashAnchors_(ss, payload) {
  const items = Array.isArray(payload.anchors) ? payload.anchors : [];
  if (!items.length) {
    return { status: "error", message: "Data anchor tidak boleh kosong." };
  }

  const updatedAnchors = upsertCashAnchorsInternal_(ss, items);
  const transactions = readSheetObjects_(ss, SHEET_NAMES.TRANSACT);
  const stockTransactions = readSheetObjects_(ss, SHEET_NAMES.STOCK_TRANSACTIONS);
  const cashTransfers = readCashTransfers_(ss);
  const latestCashPos = readLatestCashPosition_(ss);
  const livePos = computeLiveCashPositionServer_(
    updatedAnchors,
    latestCashPos,
    transactions,
    stockTransactions,
    cashTransfers,
    readSettings_(ss)
  );

  writeCashPosition_(ss, {
    saldo_bca: livePos.saldo_bca,
    cash_rdn: livePos.cash_rdn,
    tagihan_cc: livePos.tagihan_cc,
    keterangan: String(payload.note || (items[0] && items[0].note) || "Kunci Anchor Saldo"),
    update_anchors: false
  });

  return {
    status: "ok",
    data: {
      cashAnchors: updatedAnchors,
      cashPosition: livePos
    },
    message: "Anchor saldo dikunci & saldo live dihitung ulang."
  };
}

function readCashTransfers_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.CASH_TRANSFERS);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const rows = readSheetObjects_(ss, SHEET_NAMES.CASH_TRANSFERS);
  return rows
    .map(r => ({
      date_ms: Number(r.date_ms) || 0,
      date_str: String(r.date_str || ""),
      kind: String(r.kind || "").toUpperCase().trim(),
      amount: Math.round(Number(r.amount) || 0),
      desc: String(r.desc || ""),
      ref_no: String(r.ref_no || ""),
      source: String(r.source || "")
    }))
    .filter(r => r.date_ms > 0 && r.amount > 0);
}

function addCashTransfer_(ss, payload) {
  const items = Array.isArray(payload.items) ? payload.items : [payload];
  const headers = ["date_ms", "date_str", "kind", "amount", "desc", "ref_no", "source"];
  let sheet = ss.getSheetByName(SHEET_NAMES.CASH_TRANSFERS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.CASH_TRANSFERS);
    sheet.appendRow(headers);
  }

  const existing = readCashTransfers_(ss);
  const existingRefs = {};
  const existingTransfers = [];
  existing.forEach(e => {
    const refKey = String(e.ref_no || "").trim();
    if (refKey) existingRefs[refKey] = true;
    const dayKey = Math.floor((e.date_ms + 7 * 3600 * 1000) / 86400000);
    existingTransfers.push({ kind: e.kind, dayKey: dayKey, amount: e.amount, refNo: refKey });
  });

  const isOfficialTransferRef_ = function(refStr) {
    const r = String(refStr || "").trim();
    if (!r || r.length < 8) return false;
    if (/^(CF_|MYBCA_CC_|MANUAL_|BCA_PDF_)/i.test(r)) return false;
    if (/^SB_WD_\d{8}_\d+$/i.test(r)) return false;
    return true;
  };

  const toAppend = [];
  items.forEach((it, idx) => {
    const dtMs = Number(it.date_ms) || Date.now();
    const kind = String(it.kind || "CC_PAYMENT").toUpperCase().trim();
    const amt = Math.round(Number(it.amount) || 0);
    if (amt <= 0) return;
    const forceInsert = Boolean(it.force_insert || payload.force_insert);
    let refNo = String(it.ref_no || ("CF_" + dtMs + "_" + amt + (idx > 0 ? ("_" + idx) : ""))).trim();
    if (forceInsert && !it.ref_no && existingRefs[refNo]) {
      refNo = refNo + "_" + Date.now().toString(36);
    }
    const dayKey = Math.floor((dtMs + 7 * 3600 * 1000) / 86400000);

    const dupByRef = Boolean(existingRefs[refNo]);
    const hasOfficialNew = isOfficialTransferRef_(refNo);
    const dupByWindow = !forceInsert && existingTransfers.some(ex => {
      if (ex.kind !== kind || Math.abs(ex.amount - amt) >= 5) return false;
      // Distinct official bank / Stockbit reference numbers are ALWAYS separate transactions
      if (hasOfficialNew && isOfficialTransferRef_(ex.refNo) && ex.refNo !== refNo) return false;
      return Math.abs(ex.dayKey - dayKey) <= (kind === "CC_PAYMENT" ? 1 : 0);
    });
    if (dupByRef || dupByWindow) return;
    existingRefs[refNo] = true;
    existingTransfers.push({ kind: kind, dayKey: dayKey, amount: amt, refNo: refNo });

    const dateStr = Utilities.formatDate(new Date(dtMs), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
    const defaultDesc = kind === "RDN_WITHDRAW" ? "Withdraw RDN Stockbit -> BCA" : "Pelunasan Kartu Kredit BCA";
    toAppend.push([
      dtMs,
      dateStr,
      kind,
      amt,
      String(it.desc || defaultDesc),
      refNo,
      String(it.source || "Manual Web")
    ]);
  });

  if (toAppend.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 2, toAppend.length, 1).setNumberFormat("@");
    sheet.getRange(startRow, 1, toAppend.length, headers.length).setValues(toAppend);
  }

  return {
    status: "ok",
    inserted: toAppend.length,
    data: readCashTransfers_(ss),
    message: toAppend.length > 0 ? (toAppend.length + " mutasi transfer kas dicatat.") : "Mutasi transfer kas sudah tercatat sebelumnya."
  };
}

function deleteCashTransfer_(ss, refNo, dateMs, amount) {
  const sheet = ss.getSheetByName(SHEET_NAMES.CASH_TRANSFERS);
  if (!sheet || sheet.getLastRow() < 2) return { status: "ok", data: [] };
  const lastRow = sheet.getLastRow();
  const vals = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  const targetRef = String(refNo || "").trim();
  const targetMs = Number(dateMs) || 0;
  const targetAmt = Math.round(Number(amount) || 0);

  for (let i = vals.length - 1; i >= 0; i--) {
    const rRef = String(vals[i][5] || "").trim();
    const rMs = Number(vals[i][0]) || 0;
    const rAmt = Math.round(Number(vals[i][3]) || 0);
    if ((targetRef && rRef === targetRef) || (targetMs > 0 && rMs === targetMs && rAmt === targetAmt)) {
      sheet.deleteRow(i + 2);
      break;
    }
  }
  return { status: "ok", data: readCashTransfers_(ss), message: "Mutasi pelunasan CC dihapus." };
}

function parseStockDateInfoServer_(rawVal) {
  if (rawVal instanceof Date) return { ms: rawVal.getTime(), hasTime: true };
  const num = Number(rawVal);
  if (isFinite(num) && num > 100000000000) return { ms: num, hasTime: true };
  const s = String(rawVal || "").trim();
  const dmyTime = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})\s+(\d{1,2}):(\d{2})/);
  if (dmyTime) {
    const ms = new Date(
      dmyTime[3] + "-" + String(dmyTime[2]).padStart(2, "0") + "-" + String(dmyTime[1]).padStart(2, "0") +
      "T" + String(dmyTime[4]).padStart(2, "0") + ":" + String(dmyTime[5]).padStart(2, "0") + ":00+07:00"
    ).getTime();
    return { ms: isFinite(ms) ? ms : 0, hasTime: true };
  }
  const dmy = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (dmy) {
    const ms = new Date(dmy[3] + "-" + String(dmy[2]).padStart(2, "0") + "-" + String(dmy[1]).padStart(2, "0") + "T12:00:00+07:00").getTime();
    return { ms: isFinite(ms) ? ms : 0, hasTime: false };
  }
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s](\d{1,2}):(\d{2}))?/);
  if (iso) {
    const hasT = Boolean(iso[4] && iso[5]);
    const hh = hasT ? String(iso[4]).padStart(2, "0") : "12";
    const mi = hasT ? String(iso[5]).padStart(2, "0") : "00";
    const ms = new Date(iso[1] + "-" + String(iso[2]).padStart(2, "0") + "-" + String(iso[3]).padStart(2, "0") + "T" + hh + ":" + mi + ":00+07:00").getTime();
    return { ms: isFinite(ms) ? ms : 0, hasTime: hasT };
  }
  return { ms: 0, hasTime: false };
}

function toWibYmdServer_(ms) {
  const n = Number(ms);
  if (!isFinite(n) || n <= 0) return "";
  return Utilities.formatDate(new Date(n), "Asia/Jakarta", "yyyy-MM-dd");
}

function toWibHourServer_(ms) {
  const n = Number(ms);
  if (!isFinite(n) || n <= 0) return 0;
  return Number(Utilities.formatDate(new Date(n), "Asia/Jakarta", "H")) || 0;
}

function shouldIncludeStockTxAfterAnchorServer_(rawDateStr, anchorMs) {
  const info = parseStockDateInfoServer_(rawDateStr);
  if (info.ms <= 0 || !anchorMs || anchorMs <= 0) return false;
  if (info.hasTime) return info.ms > anchorMs;
  const txDay = toWibYmdServer_(info.ms);
  const anchorDay = toWibYmdServer_(anchorMs);
  if (!txDay || !anchorDay) return info.ms > anchorMs;
  if (txDay > anchorDay) return true;
  if (txDay < anchorDay) return false;
  // Same calendar day without clock time: include if anchor was set in morning (<12:00), exclude if afternoon/evening ("Samakan Sekarang" / "23:59")
  return toWibHourServer_(anchorMs) < 12;
}

function isCcTxServer_(tx) {
  const src = String(tx.source || "").toLowerCase().trim();
  const ref = String(tx.ref_no || "").toUpperCase().trim();
  return src === "cc" || /credit_card|bca\s*cc|kartu\s*kredit|\(cc\)/i.test(src) || /^CC[_-]/.test(ref);
}

function isCashOnlyTxServer_(tx) {
  return /\b(seabank|gopay|ovo|dana|shopeepay|linkaja|jago|blu|mandiri|bni|bri|cimb|permata|maybank|tunai|cash\s*only|dompet|e-?money)\b/i.test(String(tx.source || ""));
}

function isRdnOnlyTxServer_(tx) {
  const srcLower = String(tx.source || "").toLowerCase().trim();
  const refUpper = String(tx.ref_no || "").toUpperCase().trim();
  if (/stockbit\s*withdrawal/i.test(srcLower) || /^SB_WD_/.test(refUpper)) return false;
  return /\bstockbit\s*rdn\b|\bstockbit\s*dividend\b|^rdn$/i.test(srcLower) || /^DIV_/.test(refUpper);
}

function isDepositRdnTxServer_(tx, settings) {
  if (Number(tx.type) !== 0 || isCcTxServer_(tx) || isCashOnlyTxServer_(tx) || isRdnOnlyTxServer_(tx)) return false;
  const d = String(tx.desc || "").toLowerCase();
  if (!d || /^biaya\s+transfer|^biaya\s+bi-fast|^biaya\s+adm/i.test(d)) return false;
  if (/\bbibit\b|\bbareksa\b|\breksa\s*dana\b/i.test(d)) return false;
  const rdnAcc = String((settings && settings.rdn_account_no) || "").replace(/\D/g, "");
  if (rdnAcc && d.replace(/[\s-]/g, "").indexOf(rdnAcc) !== -1) return true;
  if (/deposit\s+rdn|top\s*up\s+rdn|setor\s+rdn|rekening\s+dana\s+nasabah/i.test(d)) return true;
  return Number(tx.id_category) === 42 && /\brdn\b|\bstockbit\b/i.test(d);
}

function isWithdrawRdnTxServer_(tx, settings) {
  if (Number(tx.type) !== 1) return false;
  const srcLower = String(tx.source || "").toLowerCase().trim();
  const refUpper = String(tx.ref_no || "").toUpperCase().trim();
  if (/stockbit\s*withdrawal/i.test(srcLower) || /^SB_WD_/.test(refUpper)) return true;
  const d = String(tx.desc || "").toLowerCase();
  const rdnAcc = String((settings && settings.rdn_account_no) || "").replace(/\D/g, "");
  if (rdnAcc && d.replace(/[\s-]/g, "").indexOf(rdnAcc) !== -1) return true;
  if (/withdraw\s+rdn|tarik\s+dana\s+rdn|pencairan\s+rdn/i.test(d)) return true;
  if (/\bbibit\b|\bbareksa\b|\breksa\s*dana\b|\brdpu\b|\brdpt\b|\bobligasi\b|\bsbn\b/.test(d)) return false;
  return Number(tx.id_category) === 6 && /\brdn\b|\bstockbit\b|\bwithdraw\b|\btarik\s*dana\b/i.test(d);
}

function extractRdnWdRefServer_(rawStr) {
  const s = String(rawStr || "").trim();
  if (!s) return "";
  const mDesc = s.match(/WD\s+Ref:\s*([A-Za-z0-9_-]+)/i);
  if (mDesc && !/^\d{8}_\d+$/.test(mDesc[1])) return mDesc[1].toUpperCase();
  const mSb = s.match(/^SB_WD_([A-Za-z0-9_-]+)$/i);
  if (mSb && !/^\d{8}_\d+$/.test(mSb[1])) return mSb[1].toUpperCase();
  return "";
}

function consumeMatchingWdEntryServer_(pool, flagKey, dayNum, amt, refToken) {
  const sameAmt = item => Math.abs(item.amt - amt) < 5;
  const refsConflict = item => Boolean(refToken && item.ref && item.ref !== refToken);

  if (refToken) {
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i][flagKey] && pool[i].ref === refToken && sameAmt(pool[i])) {
        pool[i][flagKey] = true;
        return true;
      }
    }
  }
  for (let i = 0; i < pool.length; i++) {
    if (!pool[i][flagKey] && !refsConflict(pool[i]) && pool[i].dayNum === dayNum && sameAmt(pool[i])) {
      pool[i][flagKey] = true;
      return true;
    }
  }
  for (let i = 0; i < pool.length; i++) {
    if (!pool[i][flagKey] && !refsConflict(pool[i]) && Math.abs(pool[i].dayNum - dayNum) === 1 && sameAmt(pool[i])) {
      pool[i][flagKey] = true;
      return true;
    }
  }
  return false;
}

function computeLiveCashPositionServer_(anchors, fallbackPos, transactions, stockTransactions, cashTransfers, settings) {
  let saldoBca = Math.round(Number(fallbackPos.saldo_bca) || 0);
  let cashRdn = Math.round(Number(fallbackPos.cash_rdn) || 0);
  let tagihanCc = Math.round(Number(fallbackPos.tagihan_cc) || 0);

  const txs = transactions || [];
  const stxs = stockTransactions || [];
  const cfs = cashTransfers || [];

  if (anchors && anchors.BCA && anchors.BCA.anchor_date_ms > 0) {
    const ms = anchors.BCA.anchor_date_ms;
    let delta = 0;
    const bcaWdPool = [];
    txs.forEach(tx => {
      const dt = Number(tx.date) || 0;
      if (dt <= ms || isCcTxServer_(tx) || isCashOnlyTxServer_(tx) || isRdnOnlyTxServer_(tx)) return;
      const amt = Number(tx.amount) || 0;
      delta += Number(tx.type) === 1 ? amt : -amt;
      if (isWithdrawRdnTxServer_(tx, settings) && amt > 0) {
        bcaWdPool.push({
          dayNum: Math.floor((dt + 7 * 3600 * 1000) / 86400000),
          amt: Math.round(amt),
          ref: extractRdnWdRefServer_(tx.ref_no) || extractRdnWdRefServer_(tx.desc),
          matchedByCf: false
        });
      }
    });
    cfs.forEach(cf => {
      if (cf.date_ms <= ms) return;
      if (cf.kind === "CC_PAYMENT") {
        delta -= cf.amount;
      } else if (cf.kind === "RDN_WITHDRAW") {
        const amt = Math.round(cf.amount);
        const dayNum = Math.floor((cf.date_ms + 7 * 3600 * 1000) / 86400000);
        const cfRef = extractRdnWdRefServer_(cf.ref_no) || extractRdnWdRefServer_(cf.desc);
        if (!consumeMatchingWdEntryServer_(bcaWdPool, "matchedByCf", dayNum, amt, cfRef)) {
          delta += cf.amount;
        }
      }
    });
    saldoBca = Math.round(anchors.BCA.anchor_amount + delta);
  }

  if (anchors && anchors.RDN && anchors.RDN.anchor_date_ms > 0) {
    const ms = anchors.RDN.anchor_date_ms;
    let delta = 0;
    const countedWdPool = [];

    txs.forEach(tx => {
      if ((Number(tx.date) || 0) <= ms) return;
      if (isDepositRdnTxServer_(tx, settings)) delta += Number(tx.amount) || 0;
    });

    stxs.forEach(st => {
      if (!shouldIncludeStockTxAfterAnchorServer_(st.date_str, ms)) return;
      const dt = parseStockDateInfoServer_(st.date_str).ms;
      const cat = String(st.category || "").trim();
      const desc = String(st.description || "").trim();
      const amt = Number(st.amount) || 0;
      if (amt <= 0) return;

      if (/^(Beli|BUY|Beli\s+IPO|Beli\s+Obligasi|Denda\s+T\+2)$/i.test(cat)) {
        delta -= amt;
      } else if (/^(Jual|SELL|Jual\s+Obligasi|Refund\s+IPO|Redeem\s+Obligasi|Dividen|Kupon\s+Obligasi)$/i.test(cat)) {
        delta += amt;
      } else if (/^Beli\s+Reksa\s+Dana$/i.test(cat) && /\bvia\s+rdn\b/i.test(desc)) {
        delta -= amt;
      } else if (/^Jual\s+Reksa\s+Dana$/i.test(cat) && /(?:->|ke)\s*rdn\b/i.test(desc)) {
        delta += amt;
      } else if (/^(Tarik\s+Dana|Withdraw)$/i.test(cat) || /\bWithdraw\s+RDN\b/i.test(desc)) {
        delta -= amt;
        countedWdPool.push({
          dayNum: Math.floor((dt + 7 * 3600 * 1000) / 86400000),
          amt: Math.round(amt),
          ref: extractRdnWdRefServer_(desc),
          matchedByTx: false,
          matchedByCf: false
        });
      }
    });

    txs.forEach(tx => {
      const dt = Number(tx.date) || 0;
      if (dt <= ms || !isWithdrawRdnTxServer_(tx, settings)) return;
      const amt = Math.round(Number(tx.amount) || 0);
      if (amt <= 0) return;
      const dayNum = Math.floor((dt + 7 * 3600 * 1000) / 86400000);
      const txRef = extractRdnWdRefServer_(tx.ref_no) || extractRdnWdRefServer_(tx.desc);
      if (!consumeMatchingWdEntryServer_(countedWdPool, "matchedByTx", dayNum, amt, txRef)) {
        delta -= amt;
        countedWdPool.push({
          dayNum: dayNum,
          amt: amt,
          ref: txRef,
          matchedByTx: true,
          matchedByCf: false
        });
      }
    });

    cfs.forEach(cf => {
      if (cf.kind !== "RDN_WITHDRAW" || cf.date_ms <= ms) return;
      const amt = Math.round(Number(cf.amount) || 0);
      if (amt <= 0) return;
      const dayNum = Math.floor((cf.date_ms + 7 * 3600 * 1000) / 86400000);
      const cfRef = extractRdnWdRefServer_(cf.ref_no) || extractRdnWdRefServer_(cf.desc);
      if (!consumeMatchingWdEntryServer_(countedWdPool, "matchedByCf", dayNum, amt, cfRef)) {
        delta -= amt;
      }
    });

    cashRdn = Math.max(0, Math.round(anchors.RDN.anchor_amount + delta));
  }

  if (anchors && anchors.CC && anchors.CC.anchor_date_ms > 0) {
    const ms = anchors.CC.anchor_date_ms;
    let delta = 0;
    txs.forEach(tx => {
      const dt = Number(tx.date) || 0;
      if (dt <= ms || !isCcTxServer_(tx)) return;
      const amt = Number(tx.amount) || 0;
      delta += Number(tx.type) === 0 ? amt : -amt;
    });
    cfs.forEach(cf => {
      if (cf.kind === "CC_PAYMENT" && cf.date_ms > ms) delta -= cf.amount;
    });
    tagihanCc = Math.round(anchors.CC.anchor_amount + delta);
  }

  return {
    updated_at: fallbackPos.updated_at || "-",
    saldo_bca: saldoBca,
    cash_rdn: cashRdn,
    tagihan_cc: tagihanCc,
    aktual_cash: saldoBca + cashRdn - tagihanCc,
    keterangan: fallbackPos.keterangan || ""
  };
}


// ==================== ACCOUNT SETTINGS (UNIFIED MULTI-OWNER CONFIG, v3.0) ====================
function getDefaultSettingsForSpreadsheet_(ss) {
  const name = ss ? String(ss.getName() || "").toLowerCase() : "";
  if (name.indexOf("laura") !== -1) {
    return {
      owner_name: "Laura Vida Renata",
      bca_account_no: "7851xxxx02",
      bca_last4: "02",
      rdn_account_no: "6037280153",
      anchor_soa_ym: "2026-11",
      analytics_valid_from: "2026-12-01"
    };
  }
  return {
    owner_name: "Rifqi Hasperi",
    bca_account_no: "0870342578",
    bca_last4: "2578",
    rdn_account_no: "4994633351",
    anchor_soa_ym: "2026-10",
    analytics_valid_from: "2026-12-01"
  };
}

function readSettings_(ss) {
  const defaults = getDefaultSettingsForSpreadsheet_(ss);
  if (!ss) return defaults;
  let sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.SETTINGS);
    sheet.appendRow(["key", "value"]);
    const rows = Object.keys(defaults).map(k => [k, defaults[k]]);
    sheet.getRange(2, 1, rows.length, 2).setNumberFormat("@");
    sheet.getRange(2, 1, rows.length, 2).setValues(rows);
    return defaults;
  }
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return defaults;
  const vals = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
  const out = Object.assign({}, defaults);
  for (let i = 0; i < vals.length; i++) {
    const k = String(vals[i][0] || "").trim();
    const v = String(vals[i][1] || "").trim();
    if (k && v !== "") out[k] = v;
  }
  return out;
}

function saveSettings_(ss, payload) {
  const current = readSettings_(ss);
  const allowedKeys = ["owner_name", "bca_account_no", "bca_last4", "rdn_account_no", "anchor_soa_ym", "analytics_valid_from"];
  allowedKeys.forEach(k => {
    if (payload && payload[k] !== undefined) {
      current[k] = String(payload[k] || "").trim();
    }
  });
  let sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.SETTINGS);
    sheet.appendRow(["key", "value"]);
  }
  const lastRow = sheet.getLastRow();
  const lastCol = Math.max(sheet.getLastColumn(), 2);
  const extraRows = [];
  if (lastRow >= 2) {
    const existingVals = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    existingVals.forEach(r => {
      const k = String(r[0] || "").trim();
      if (k && allowedKeys.indexOf(k) === -1) {
        extraRows.push(r.slice(0, lastCol));
      }
    });
  }
  const rows = allowedKeys.map(k => [k, String(current[k] || "")]).concat(extraRows);
  writeSheetRowsSafely_(sheet, rows, 2, [1, 2], lastRow, lastCol);
  return {
    status: "ok",
    data: current,
    message: "Pengaturan akun tersimpan di tab SETTINGS."
  };
}


// ==================== CONTEXT SESSION ("MODE JALAN") & ALLOCATION HELPERS (v2.19) ====================
function ensureTransactAllocationCol_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 10);
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim());
  const existingIdx = headers.indexOf("allocation");
  if (existingIdx !== -1) return existingIdx;
  const newColIdx = Math.max(lastCol, 10);
  sheet.getRange(1, newColIdx + 1).setValue("allocation");
  return newColIdx;
}

function normalizeAllocationServer_(raw) {
  const s = String(raw || "").toUpperCase().trim();
  if (!s) return "";
  if (s === "SELF" || s === "DIRI SENDIRI" || s === "SENDIRI" || s === "PRIBADI") return "SELF";
  if (s === "PARTNER" || s === "PACAR" || s === "PACARAN" || s === "GF" || s === "BF" || s === "PASANGAN") return "PARTNER";
  if (s === "FAMILY" || s === "KELUARGA" || s === "ORTU" || s === "ORANG TUA") return "FAMILY";
  if (s === "FRIEND" || s === "TEMAN" || s === "TEMEN" || s === "SAHABAT" || s === "NONGKRONG") return "FRIEND";
  return "";
}

function resolveContextAllocationServer_(session, txDateMs, catId, desc) {
  if (/\bgf\b|\bpacar\b|\bpacaran\b/i.test(String(desc || ""))) return "PARTNER";
  if (Number(catId) === 14) return "FAMILY";
  if (!session || !session.allocation || session.allocation === "SELF") return "";
  const excludedCats = { 13: 1, 27: 1, 33: 1, 35: 1, 37: 1, 42: 1, 46: 1 };
  if (excludedCats[Number(catId)]) return "";
  const ms = Number(txDateMs) || 0;
  if (ms >= Number(session.start_ms || 0) && ms <= Number(session.end_ms || 0)) {
    return session.allocation;
  }
  return "";
}

function getContextSession_() {
  const props = PropertiesService.getScriptProperties();
  const raw = props.getProperty("ACTIVE_CONTEXT_SESSION");
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    if (!obj || !obj.allocation || obj.allocation === "SELF") return null;
    const endMs = Number(obj.end_ms) || 0;
    if (endMs > 0 && Date.now() > endMs) {
      props.deleteProperty("ACTIVE_CONTEXT_SESSION");
      return null;
    }
    return {
      allocation: normalizeAllocationServer_(obj.allocation) || "PARTNER",
      start_ms: Number(obj.start_ms) || 0,
      end_ms: endMs,
      end_label: String(obj.end_label || ""),
      note: String(obj.note || ""),
      updated_at: String(obj.updated_at || "")
    };
  } catch (_) {
    return null;
  }
}

function setContextSession_(payload) {
  const props = PropertiesService.getScriptProperties();
  if (payload && payload.enabled === false) {
    return clearContextSession_();
  }
  const alloc = normalizeAllocationServer_(payload && payload.allocation);
  if (!alloc || alloc === "SELF") {
    return clearContextSession_();
  }

  const now = new Date();
  const nowMs = now.getTime();
  const todayIso = Utilities.formatDate(now, "Asia/Jakarta", "yyyy-MM-dd");
  const defaultEndMs = new Date(todayIso + "T23:59:59+07:00").getTime();

  let startMs = Number(payload.start_ms) || (payload.start_iso ? new Date(payload.start_iso).getTime() : nowMs - 5 * 60 * 1000);
  if (!isFinite(startMs) || startMs <= 0) startMs = nowMs - 5 * 60 * 1000;

  let endMs = Number(payload.end_ms) || (payload.end_iso ? new Date(payload.end_iso).getTime() : defaultEndMs);
  if (!isFinite(endMs) || endMs <= startMs) endMs = Math.max(defaultEndMs, nowMs + 4 * 3600 * 1000);

  const endLabel = Utilities.formatDate(new Date(endMs), "Asia/Jakarta", "dd/MM HH:mm") + " WIB";
  const updatedAt = Utilities.formatDate(now, "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";

  const sessionObj = {
    allocation: alloc,
    start_ms: Math.round(startMs),
    end_ms: Math.round(endMs),
    end_label: endLabel,
    note: String(payload.note || "").slice(0, 80),
    updated_at: updatedAt
  };

  props.setProperty("ACTIVE_CONTEXT_SESSION", JSON.stringify(sessionObj));
  const labelMap = { PARTNER: "Pacar", FAMILY: "Keluarga", FRIEND: "Teman" };
  return {
    status: "ok",
    data: sessionObj,
    message: "Mode Jalan aktif (" + (labelMap[alloc] || alloc) + ") sampai " + endLabel + "."
  };
}

function clearContextSession_() {
  PropertiesService.getScriptProperties().deleteProperty("ACTIVE_CONTEXT_SESSION");
  return {
    status: "ok",
    data: null,
    message: "Mode Jalan dinonaktifkan (kembali ke default Diri Sendiri)."
  };
}

// ==================== AI DAILY PREVIEW -> 1-CLICK APPROVE / REJECT WORKFLOW ====================
const AI_GITHUB_REPO = "lagimaintenance/Personal-Finance-V.3";

function getOrCreateAiReviewSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty("AI_REVIEW_SECRET");
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
    props.setProperty("AI_REVIEW_SECRET", secret);
  }
  return secret;
}

function checkAiWebhookSecret_(candidate) {
  if (!candidate) return false;
  const saved = PropertiesService.getScriptProperties().getProperty("AI_WEBHOOK_SECRET");
  if (!saved || !saved.trim()) return false;
  return constantTimeEquals_(String(candidate).trim(), saved.trim());
}

function constantTimeEquals_(a, b) {
  const s1 = String(a || "");
  const s2 = String(b || "");
  if (s1.length !== s2.length || !s1.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

function isValidAiBranch_(branch) {
  const clean = String(branch || "").trim();
  if (!/^ai\/[A-Za-z0-9._-]+$/.test(clean)) return false;
  if (clean.indexOf("..") !== -1) return false;
  if (/\/\.|\.$/.test(clean)) return false;
  return true;
}

function encodeGitHubRefPath_(ref) {
  return String(ref || "")
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
}

function computeAiReviewSignature_(branch, expMs, secret, opts) {
  const b = String(branch || "");
  const exp = String(expMs || 0);
  const raw = opts && (opts.mode || opts.commitSha || opts.nonce)
    ? [
        "v2",
        String(opts.mode || "").trim(),
        b,
        String(opts.commitSha || "").trim().toLowerCase(),
        exp,
        String(opts.nonce || "").trim()
      ].join("|")
    : b + "|" + exp;
  const bytes = Utilities.computeHmacSha256Signature(raw, String(secret || ""));
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, "");
}

function verifyAiReviewSignature_(branch, expStr, sig, secret, nowMs, opts) {
  const cleanBranch = String(branch || "").trim();
  if (!isValidAiBranch_(cleanBranch)) {
    return { ok: false, code: "INVALID_BRANCH", message: "Nama branch tidak valid." };
  }
  const expMs = Number(expStr || 0);
  const refNow = typeof nowMs === "number" ? nowMs : Date.now();
  if (!isFinite(expMs) || expMs <= refNow) {
    return { ok: false, code: "EXPIRED", message: "Tautan review sudah kedaluwarsa (> 7 hari)." };
  }
  const requireBinding = Boolean(opts && opts.requireBinding);
  const hasBindingOpts = Boolean(opts && (opts.mode || opts.commitSha || opts.nonce));
  if (requireBinding) {
    const mode = String((opts && opts.mode) || "").trim();
    const commitSha = String((opts && opts.commitSha) || "").trim().toLowerCase();
    const nonce = String((opts && opts.nonce) || "").trim();
    if (!mode || !/^[a-f0-9]{7,40}$/.test(commitSha) || !nonce) {
      return { ok: false, code: "INVALID_SIGNATURE", message: "Parameter keamanan tautan tidak lengkap." };
    }
    const expectedV2 = computeAiReviewSignature_(cleanBranch, expMs, secret, {
      mode: mode,
      commitSha: commitSha,
      nonce: nonce
    });
    if (!constantTimeEquals_(sig, expectedV2)) {
      return { ok: false, code: "INVALID_SIGNATURE", message: "Tanda tangan tautan tidak valid." };
    }
    return { ok: true, branch: cleanBranch, expMs: expMs, mode: mode, commitSha: commitSha, nonce: nonce };
  }
  const expected = hasBindingOpts
    ? computeAiReviewSignature_(cleanBranch, expMs, secret, opts)
    : computeAiReviewSignature_(cleanBranch, expMs, secret);
  if (!constantTimeEquals_(sig, expected)) {
    return { ok: false, code: "INVALID_SIGNATURE", message: "Tanda tangan tautan tidak valid." };
  }
  return { ok: true, branch: cleanBranch, expMs: expMs };
}

function escapeHtmlText_(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ensureAiFeedbackSheet_(ss) {
  const headers = [
    "timestamp_ms", "date_str", "branch", "title", "preview_url",
    "status", "reason", "commit_sha", "approve_nonce", "reject_nonce", "used_nonces"
  ];
  let sheet = ss.getSheetByName(SHEET_NAMES.AI_FEEDBACK);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.AI_FEEDBACK);
    sheet.appendRow(headers);
  } else {
    const lastCol = Math.max(sheet.getLastColumn(), 8);
    if (lastCol < headers.length) {
      for (let c = lastCol; c < headers.length; c++) {
        sheet.getRange(1, c + 1).setValue(headers[c]);
      }
    }
  }
  return sheet;
}

function readAiFeedbackRow_(ss, branch) {
  const sheet = ensureAiFeedbackSheet_(ss);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const vals = sheet.getRange(2, 1, lastRow - 1, 11).getValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (String(vals[i][2] || "").trim() === branch) {
      return {
        rowNum: i + 2,
        timestamp_ms: Number(vals[i][0]) || 0,
        date_str: String(vals[i][1] || ""),
        branch: String(vals[i][2] || ""),
        title: String(vals[i][3] || ""),
        preview_url: String(vals[i][4] || ""),
        status: String(vals[i][5] || "").toUpperCase().trim(),
        reason: String(vals[i][6] || ""),
        commit_sha: String(vals[i][7] || "").trim().toLowerCase(),
        approve_nonce: String(vals[i][8] || "").trim(),
        reject_nonce: String(vals[i][9] || "").trim(),
        used_nonces: String(vals[i][10] || "").trim()
      };
    }
  }
  return null;
}

function upsertAiFeedbackRow_(ss, branch, patch) {
  const sheet = ensureAiFeedbackSheet_(ss);
  const nowMs = Date.now();
  const dateStr = Utilities.formatDate(new Date(nowMs), "Asia/Jakarta", "yyyy-MM-dd HH:mm") + " WIB";
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, 11).getValues();
    for (let i = vals.length - 1; i >= 0; i--) {
      if (String(vals[i][2] || "").trim() === branch) {
        const rowNum = i + 2;
        const cur = vals[i];
        sheet.getRange(rowNum, 1, 1, 11).setValues([[
          nowMs,
          dateStr,
          branch,
          patch.title !== undefined ? String(patch.title) : String(cur[3] || ""),
          patch.preview_url !== undefined ? String(patch.preview_url) : String(cur[4] || ""),
          patch.status !== undefined ? String(patch.status) : String(cur[5] || "PENDING"),
          patch.reason !== undefined ? String(patch.reason) : String(cur[6] || ""),
          patch.commit_sha !== undefined ? String(patch.commit_sha) : String(cur[7] || ""),
          patch.approve_nonce !== undefined ? String(patch.approve_nonce) : String(cur[8] || ""),
          patch.reject_nonce !== undefined ? String(patch.reject_nonce) : String(cur[9] || ""),
          patch.used_nonces !== undefined ? String(patch.used_nonces) : String(cur[10] || "")
        ]]);
        return;
      }
    }
  }
  sheet.appendRow([
    nowMs,
    dateStr,
    branch,
    String(patch.title || ""),
    String(patch.preview_url || ""),
    String(patch.status || "PENDING"),
    String(patch.reason || ""),
    String(patch.commit_sha || ""),
    String(patch.approve_nonce || ""),
    String(patch.reject_nonce || ""),
    String(patch.used_nonces || "")
  ]);
}

function saveAiReviewConfig_(payload) {
  const props = PropertiesService.getScriptProperties();
  if (payload.github_pat !== undefined) {
    const pat = String(payload.github_pat || "").trim();
    if (pat) props.setProperty("AI_GITHUB_PAT", pat);
  }
  if (payload.webhook_secret !== undefined) {
    const wh = String(payload.webhook_secret || "").trim();
    if (wh) props.setProperty("AI_WEBHOOK_SECRET", wh);
  }
  if (payload.owner_email !== undefined) {
    const em = String(payload.owner_email || "").trim();
    if (em) props.setProperty("AI_OWNER_EMAIL", em);
  }
  getOrCreateAiReviewSecret_();
  return {
    status: "ok",
    message: "Konfigurasi AI Review & Approval tersimpan.",
    hasGithubPat: Boolean(props.getProperty("AI_GITHUB_PAT")),
    hasWebhookSecret: Boolean(props.getProperty("AI_WEBHOOK_SECRET"))
  };
}

function getAiNotifyTargetEmail_(ss) {
  const props = PropertiesService.getScriptProperties();
  const saved = String(props.getProperty("AI_OWNER_EMAIL") || "").trim();
  if (saved && saved.indexOf("@") !== -1) return saved;
  try {
    const eff = Session.getEffectiveUser().getEmail();
    if (eff && eff.indexOf("@") !== -1) return eff;
  } catch (_) {}
  const cfg = typeof readSettings_ === "function" ? readSettings_(ss) : {};
  if (cfg.owner_email && String(cfg.owner_email).indexOf("@") !== -1) return String(cfg.owner_email).trim();
  return "rifqihasperi@gmail.com";
}

function handleAiDailyNotify_(ss, payload) {
  const branch = String(payload.branch || "").trim();
  if (!isValidAiBranch_(branch)) {
    return { status: "error", message: "Nama branch tidak valid untuk notifikasi AI." };
  }
  const commitSha = String(payload.commit_sha || "").trim().toLowerCase();
  if (!/^[a-f0-9]{7,40}$/.test(commitSha)) {
    return { status: "error", message: "commit_sha hex valid (7-40 karakter) wajib diisi." };
  }
  const title = String(payload.title || ("Perbaikan Harian " + branch)).trim();
  const summary = String(payload.summary || "Pembaruan UI/UX & analitik otomatis terverifikasi build + unit test.").trim();
  const previewUrl = String(payload.preview_url || "https://github.com/" + AI_GITHUB_REPO + "/tree/" + branch).trim();
  const changedFiles = Array.isArray(payload.changed_files)
    ? payload.changed_files.join(", ")
    : String(payload.changed_files || "-");
  const commitShaShort = commitSha.slice(0, 8);

  // Always use authoritative ScriptApp URL; never trust caller-supplied payload.webapp_url
  const webAppUrl = String(ScriptApp.getService().getUrl() || "").trim();
  const secret = getOrCreateAiReviewSecret_();
  const expMs = Date.now() + 7 * 86400 * 1000;
  const approveNonce = Utilities.getUuid().replace(/-/g, "");
  const rejectNonce = Utilities.getUuid().replace(/-/g, "");
  const approveSig = computeAiReviewSignature_(branch, expMs, secret, {
    mode: "approve",
    commitSha: commitSha,
    nonce: approveNonce
  });
  const rejectSig = computeAiReviewSignature_(branch, expMs, secret, {
    mode: "reject",
    commitSha: commitSha,
    nonce: rejectNonce
  });

  const commonParams =
    "action=ai_review&branch=" + encodeURIComponent(branch) +
    "&exp=" + encodeURIComponent(String(expMs)) +
    "&sha=" + encodeURIComponent(commitSha);
  const approveUrl = webAppUrl
    ? (webAppUrl + "?" + commonParams + "&nonce=" + encodeURIComponent(approveNonce) + "&sig=" + encodeURIComponent(approveSig) + "&mode=approve")
    : "";
  const rejectUrl = webAppUrl
    ? (webAppUrl + "?" + commonParams + "&nonce=" + encodeURIComponent(rejectNonce) + "&sig=" + encodeURIComponent(rejectSig) + "&mode=reject")
    : "";

  upsertAiFeedbackRow_(ss, branch, {
    title: title,
    preview_url: previewUrl,
    status: "PENDING",
    reason: "",
    commit_sha: commitSha,
    approve_nonce: approveNonce,
    reject_nonce: rejectNonce,
    used_nonces: ""
  });

  const recipient = getAiNotifyTargetEmail_(ss);
  const safeTitle = escapeHtmlText_(title);
  const safeSummary = escapeHtmlText_(summary).replace(/\n/g, "<br>");
  const safeFiles = escapeHtmlText_(changedFiles);
  const safeBranch = escapeHtmlText_(branch);
  const safePreview = escapeHtmlText_(previewUrl);

  const htmlBody = [
    '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;background:#0c0c0f;color:#e4e4e7;padding:24px;border-radius:14px;max-width:560px;margin:0 auto;border:1px solid #27272a">',
    '<div style="font-size:12px;color:#10b981;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:6px">Daily Wealth Web Improver</div>',
    '<h2 style="margin:0 0 10px 0;font-size:18px;color:#ffffff">' + safeTitle + '</h2>',
    '<p style="margin:0 0 12px 0;font-size:13px;line-height:1.55;color:#d4d4d8">' + safeSummary + '</p>',
    '<div style="font-size:12px;color:#a1a1aa;background:#18181b;padding:10px 12px;border-radius:8px;margin-bottom:18px">',
    '<div><strong>Branch:</strong> ' + safeBranch + (commitShaShort ? ' (' + escapeHtmlText_(commitShaShort) + ')' : '') + '</div>',
    '<div style="margin-top:4px"><strong>File:</strong> ' + safeFiles + '</div>',
    '</div>',
    '<div style="display:flex;flex-wrap:wrap;gap:10px;margin-bottom:14px">',
    '<a href="' + safePreview + '" style="display:inline-block;padding:10px 16px;background:#27272a;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px;border:1px solid #3f3f46">Buka Preview</a> ',
    (approveUrl ? '<a href="' + escapeHtmlText_(approveUrl) + '" style="display:inline-block;padding:10px 16px;background:#10b981;color:#052e16;text-decoration:none;border-radius:8px;font-weight:700;font-size:13px">Approve (Go Live)</a> ' : ''),
    (rejectUrl ? '<a href="' + escapeHtmlText_(rejectUrl) + '" style="display:inline-block;padding:10px 16px;background:#3f1d24;color:#fca5a5;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px;border:1px solid #7f1d1d">Reject (Eval Besok)</a>' : ''),
    '</div>',
    '<div style="font-size:11px;color:#71717a">Approve akan langsung menggabungkan branch ke <code>main</code> &amp; deploy ke web utama (~30 detik). Reject akan mencatat alasanmu agar AI mengevaluasinya besok pukul 02:00 WIB.</div>',
    '</div>'
  ].join("");

  const subject = "[Personal Finance AI] " + title + " — Review Preview";
  const textBody = title + "\n\n" + summary + "\n\nPreview: " + previewUrl + "\nApprove (Go Live): " + approveUrl + "\nReject (Eval Besok): " + rejectUrl;
  try {
    GmailApp.sendEmail(recipient, subject, textBody, { htmlBody: htmlBody });
  } catch (gmailErr) {
    MailApp.sendEmail({
      to: recipient,
      subject: subject,
      htmlBody: htmlBody,
      body: textBody
    });
  }

  return { status: "ok", message: "Email review terkirim ke " + recipient, preview_url: previewUrl };
}

function handleAiGetFeedback_(ss) {
  const sheet = ensureAiFeedbackSheet_(ss);
  const lastRow = sheet.getLastRow();
  const rows = [];
  if (lastRow >= 2) {
    const start = Math.max(2, lastRow - 14);
    const count = lastRow - start + 1;
    const vals = sheet.getRange(start, 1, count, 8).getValues();
    for (let i = vals.length - 1; i >= 0; i--) {
      rows.push({
        timestamp_ms: Number(vals[i][0]) || 0,
        date_str: String(vals[i][1] || ""),
        branch: String(vals[i][2] || ""),
        title: String(vals[i][3] || ""),
        preview_url: String(vals[i][4] || ""),
        status: String(vals[i][5] || ""),
        reason: String(vals[i][6] || ""),
        commit_sha: String(vals[i][7] || "")
      });
    }
  }
  return { status: "ok", items: rows };
}

function renderAiReviewHtml_(heading, bodyHtml, isError) {
  const accent = isError ? "#ef4444" : "#10b981";
  const full = [
    '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + escapeHtmlText_(heading) + '</title></head>',
    '<body style="margin:0;background:#0c0c0f;color:#e4e4e7;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px">',
    '<div style="width:100%;max-width:460px;background:#141418;border:1px solid #27272a;border-radius:16px;padding:24px">',
    '<div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:' + accent + ';margin-bottom:8px">Personal Finance · AI Review</div>',
    '<h2 style="margin:0 0 12px 0;font-size:19px;color:#ffffff">' + escapeHtmlText_(heading) + '</h2>',
    bodyHtml,
    '</div></body></html>'
  ].join("");
  return HtmlService.createHtmlOutput(full).setTitle(heading);
}

function callGitHubApi_(path, method, bodyObj, pat) {
  const opts = {
    method: method || "get",
    muteHttpExceptions: true,
    headers: {
      Authorization: "Bearer " + pat,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    }
  };
  if (bodyObj) {
    opts.contentType = "application/json";
    opts.payload = JSON.stringify(bodyObj);
  }
  const resp = UrlFetchApp.fetch("https://api.github.com" + path, opts);
  const code = resp.getResponseCode();
  let json = null;
  try { json = JSON.parse(resp.getContentText() || "{}"); } catch (_) {}
  return { code: code, body: json, raw: resp.getContentText() };
}

function deleteGitHubBranchRef_(branch, pat) {
  const refPath = encodeGitHubRefPath_(branch);
  const res = callGitHubApi_("/repos/" + AI_GITHUB_REPO + "/git/refs/heads/" + refPath, "delete", null, pat);
  if (res.code < 200 || res.code >= 300) {
    if (res.code !== 404) {
      Logger.log("GitHub delete ref gagal (" + branch + "): HTTP " + res.code + " " + String(res.raw || "").slice(0, 200));
    }
    return { ok: res.code === 404, code: res.code, error: (res.body && res.body.message) || ("HTTP " + res.code) };
  }
  return { ok: true, code: res.code };
}

function handleAiReviewGet_(params) {
  const mode = String(params.mode || "").trim();
  if (mode !== "approve" && mode !== "reject") {
    return renderAiReviewHtml_("Mode Tidak Valid", '<p style="color:#fca5a5">Gunakan tautan Approve atau Reject asli dari email.</p>', true);
  }
  const secret = getOrCreateAiReviewSecret_();
  const commitSha = String(params.sha || "").trim().toLowerCase();
  const nonce = String(params.nonce || "").trim();
  const check = verifyAiReviewSignature_(params.branch, params.exp, params.sig, secret, undefined, {
    mode: mode,
    commitSha: commitSha,
    nonce: nonce,
    requireBinding: true
  });
  if (!check.ok) {
    return renderAiReviewHtml_("Tautan Tidak Valid", '<p style="color:#fca5a5">' + escapeHtmlText_(check.message) + '</p>', true);
  }

  const branch = check.branch;
  const webAppUrl = ScriptApp.getService().getUrl();
  const targetMode = mode === "approve" ? "confirm_approve" : "submit_reject";
  const postSig = computeAiReviewSignature_(branch, check.expMs, secret, {
    mode: targetMode,
    commitSha: check.commitSha,
    nonce: check.nonce
  });

  if (mode === "approve") {
    const confirmHtml = [
      '<p style="color:#a1a1aa;font-size:13px;margin:0 0 10px 0">Branch: <code>' + escapeHtmlText_(branch) + '</code></p>',
      '<p style="color:#a1a1aa;font-size:12px;margin:0 0 14px 0">Commit terverifikasi: <code>' + escapeHtmlText_(check.commitSha.slice(0, 8)) + '</code></p>',
      '<p style="color:#d4d4d8;font-size:13px;line-height:1.5;margin:0 0 16px 0">Konfirmasi merge ke <code>main</code> &amp; deploy ke web produksi (tidak dijalankan otomatis saat tautan di-preview/scan).</p>',
      '<form method="post" action="' + escapeHtmlText_(webAppUrl) + '" style="display:flex;flex-direction:column;gap:12px">',
      '<input type="hidden" name="action" value="ai_review">',
      '<input type="hidden" name="mode" value="confirm_approve">',
      '<input type="hidden" name="branch" value="' + escapeHtmlText_(branch) + '">',
      '<input type="hidden" name="exp" value="' + escapeHtmlText_(String(check.expMs)) + '">',
      '<input type="hidden" name="sha" value="' + escapeHtmlText_(check.commitSha) + '">',
      '<input type="hidden" name="nonce" value="' + escapeHtmlText_(check.nonce) + '">',
      '<input type="hidden" name="sig" value="' + escapeHtmlText_(postSig) + '">',
      '<button type="submit" style="padding:10px 16px;border-radius:8px;border:none;background:#10b981;color:#052e16;font-weight:700;font-size:13px;cursor:pointer">Konfirmasi Approve &amp; Go Live</button>',
      '</form>'
    ].join("");
    return renderAiReviewHtml_("Konfirmasi Go Live", confirmHtml, false);
  }

  const formHtml = [
    '<p style="color:#a1a1aa;font-size:13px;margin:0 0 14px 0">Branch: <code>' + escapeHtmlText_(branch) + '</code></p>',
    '<form method="post" action="' + escapeHtmlText_(webAppUrl) + '" style="display:flex;flex-direction:column;gap:12px">',
    '<input type="hidden" name="action" value="ai_review">',
    '<input type="hidden" name="mode" value="submit_reject">',
    '<input type="hidden" name="branch" value="' + escapeHtmlText_(branch) + '">',
    '<input type="hidden" name="exp" value="' + escapeHtmlText_(String(check.expMs)) + '">',
    '<input type="hidden" name="sha" value="' + escapeHtmlText_(check.commitSha) + '">',
    '<input type="hidden" name="nonce" value="' + escapeHtmlText_(check.nonce) + '">',
    '<input type="hidden" name="sig" value="' + escapeHtmlText_(postSig) + '">',
    '<label style="font-size:12px;color:#d4d4d8">Kenapa ditolak? (supaya besok AI lebih tepat sasaran)</label>',
    '<input type="text" name="reason" placeholder="Contoh: UI terlalu ramai / kurang penting / ada bug..." style="padding:10px 12px;border-radius:8px;border:1px solid #3f3f46;background:#0c0c0f;color:#ffffff;font-size:13px" required>',
    '<button type="submit" style="padding:10px 16px;border-radius:8px;border:none;background:#ef4444;color:#ffffff;font-weight:700;font-size:13px;cursor:pointer">Kirim Evaluasi &amp; Tutup Branch</button>',
    '</form>'
  ].join("");
  return renderAiReviewHtml_("Tolak & Evaluasi Besok", formHtml, false);
}

function handleAiReviewPost_(params) {
  const mode = String(params.mode || "").trim();
  if (mode !== "confirm_approve" && mode !== "submit_reject") {
    return renderAiReviewHtml_("Aksi Tidak Valid", '<p style="color:#fca5a5">Mode konfirmasi tidak dikenali.</p>', true);
  }
  const secret = getOrCreateAiReviewSecret_();
  const commitSha = String(params.sha || "").trim().toLowerCase();
  const nonce = String(params.nonce || "").trim();
  const check = verifyAiReviewSignature_(params.branch, params.exp, params.sig, secret, undefined, {
    mode: mode,
    commitSha: commitSha,
    nonce: nonce,
    requireBinding: true
  });
  if (!check.ok) {
    return renderAiReviewHtml_("Tautan Tidak Valid", '<p style="color:#fca5a5">' + escapeHtmlText_(check.message) + '</p>', true);
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    return renderAiReviewHtml_("Server Sibuk", '<p style="color:#fca5a5">Proses lain sedang berjalan. Coba kirim ulang sebentar lagi.</p>', true);
  }
  try {
    const ss = getAppSpreadsheet_();
    const branch = check.branch;
    const row = readAiFeedbackRow_(ss, branch);
    if (!row || row.status !== "PENDING") {
      return renderAiReviewHtml_(
        "Sudah Diproses",
        '<p style="color:#fca5a5">Review untuk branch <code>' + escapeHtmlText_(branch) + '</code> tidak lagi berstatus PENDING.</p>',
        true
      );
    }
    const usedList = row.used_nonces ? row.used_nonces.split(",").filter(Boolean) : [];
    const expectedNonce = mode === "confirm_approve" ? row.approve_nonce : row.reject_nonce;
    if (!expectedNonce || !constantTimeEquals_(nonce, expectedNonce) || usedList.indexOf(nonce) !== -1) {
      return renderAiReviewHtml_("Nonce Tidak Valid", '<p style="color:#fca5a5">Tautan ini sudah digunakan atau tidak cocok.</p>', true);
    }
    if (row.commit_sha && !row.commit_sha.startsWith(check.commitSha) && !check.commitSha.startsWith(row.commit_sha)) {
      return renderAiReviewHtml_("Commit Berubah", '<p style="color:#fca5a5">Commit SHA tidak cocok dengan catatan review.</p>', true);
    }

    const pat = String(PropertiesService.getScriptProperties().getProperty("AI_GITHUB_PAT") || "").trim();
    const nextUsed = usedList.concat([nonce]).join(",");

    if (mode === "confirm_approve") {
      if (!pat) {
        return renderAiReviewHtml_(
          "Token GitHub Belum Diset",
          '<p style="color:#d4d4d8;font-size:13px;line-height:1.5">Isi Script Property <code>AI_GITHUB_PAT</code> di Google Apps Script terlebih dahulu, atau merge manual lewat GitHub PR.</p>',
          true
        );
      }

      const refInfo = callGitHubApi_("/repos/" + AI_GITHUB_REPO + "/git/ref/heads/" + encodeGitHubRefPath_(branch), "get", null, pat);
      const headSha = refInfo.code === 200 && refInfo.body && refInfo.body.object && refInfo.body.object.sha
        ? String(refInfo.body.object.sha).toLowerCase()
        : "";
      if (!headSha || (!headSha.startsWith(check.commitSha) && !check.commitSha.startsWith(headSha))) {
        return renderAiReviewHtml_(
          "Commit Tidak Cocok",
          '<p style="color:#fca5a5;font-size:13px">HEAD branch <code>' + escapeHtmlText_(branch) + '</code> sudah berubah dari commit yang direview (<code>' + escapeHtmlText_(check.commitSha.slice(0, 8)) + '</code>). Merge dibatalkan demi keamanan.</p>',
          true
        );
      }

      const prs = callGitHubApi_("/repos/" + AI_GITHUB_REPO + "/pulls?state=open&head=lagimaintenance:" + encodeURIComponent(branch), "get", null, pat);
      let mergeResult = null;
      if (prs.code === 200 && Array.isArray(prs.body) && prs.body.length > 0) {
        mergeResult = callGitHubApi_(
          "/repos/" + AI_GITHUB_REPO + "/pulls/" + prs.body[0].number + "/merge",
          "put",
          {
            merge_method: "squash",
            sha: headSha,
            commit_title: "Merge AI daily improvement (" + branch + ")"
          },
          pat
        );
      } else {
        mergeResult = callGitHubApi_(
          "/repos/" + AI_GITHUB_REPO + "/merges",
          "post",
          { base: "main", head: headSha, commit_message: "Merge AI daily improvement (" + branch + ")" },
          pat
        );
      }

      if (mergeResult.code < 200 || mergeResult.code >= 300) {
        const errMsg = (mergeResult.body && mergeResult.body.message) || ("HTTP " + mergeResult.code);
        return renderAiReviewHtml_("Gagal Go Live", '<p style="color:#fca5a5;font-size:13px">GitHub merge gagal: ' + escapeHtmlText_(errMsg) + '</p>', true);
      }

      const delRes = deleteGitHubBranchRef_(branch, pat);
      upsertAiFeedbackRow_(ss, branch, { status: "APPROVED", reason: "Approved via Email", used_nonces: nextUsed });
      const cleanupNote = delRes.ok
        ? ""
        : '<p style="color:#fcd34d;font-size:12px">Catatan: branch belum terhapus otomatis (' + escapeHtmlText_(delRes.error || ("HTTP " + delRes.code)) + ').</p>';

      return renderAiReviewHtml_(
        "Berhasil Go Live!",
        '<p style="color:#d4d4d8;font-size:13px;line-height:1.55">Branch <code>' + escapeHtmlText_(branch) + '</code> (' + escapeHtmlText_(headSha.slice(0, 8)) + ') sudah di-merge ke <code>main</code>. Web utama sedang di-deploy (~30 detik).</p>' +
        cleanupNote +
        '<p style="margin-top:18px"><a href="https://personalfinance-2980b.web.app/" style="display:inline-block;padding:10px 16px;background:#10b981;color:#052e16;text-decoration:none;border-radius:8px;font-weight:700;font-size:13px">Buka Web Utama →</a></p>',
        false
      );
    }

    const reason = String(params.reason || "Ditolak tanpa catatan tambahan").trim().slice(0, 300);
    let cleanupNote = "";
    if (pat) {
      const prs = callGitHubApi_("/repos/" + AI_GITHUB_REPO + "/pulls?state=open&head=lagimaintenance:" + encodeURIComponent(branch), "get", null, pat);
      if (prs.code === 200 && Array.isArray(prs.body) && prs.body.length > 0) {
        callGitHubApi_("/repos/" + AI_GITHUB_REPO + "/pulls/" + prs.body[0].number, "patch", { state: "closed" }, pat);
      }
      const delRes = deleteGitHubBranchRef_(branch, pat);
      if (!delRes.ok) {
        cleanupNote = '<p style="color:#fcd34d;font-size:12px">Catatan: branch belum terhapus otomatis (' + escapeHtmlText_(delRes.error || ("HTTP " + delRes.code)) + ').</p>';
      }
    }
    upsertAiFeedbackRow_(ss, branch, { status: "REJECTED", reason: reason, used_nonces: nextUsed });

    return renderAiReviewHtml_(
      "Ditolak & Dicatat untuk Evaluasi Besok",
      '<p style="color:#d4d4d8;font-size:13px;line-height:1.55">Branch <code>' + escapeHtmlText_(branch) + '</code> dibatalkan. Catatan kamu ("<strong>' + escapeHtmlText_(reason) + '</strong>") sudah tersimpan di Sheet <code>AI_FEEDBACK</code> agar AI mengevaluasinya besok pukul 02:00 WIB.</p>' +
      cleanupNote,
      false
    );
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}


// ==================== PERSONAL LEARNING ENGINE: AI_MEMORY (v3.5) ====================
function normalizeAiMemoryKind_(raw) {
  const s = String(raw || "").toUpperCase().trim();
  if (s === "LARANGAN" || s === "ATURAN" || s === "RULE" || s === "VETO") return "LARANGAN";
  if (s === "IDE" || s === "STRATEGI" || s === "PREFERENSI") return "IDE";
  if (s === "POLA" || s === "PATTERN" || s === "INSIGHT") return "POLA";
  if (s === "KOREKSI" || s === "CORRECTION" || s === "OVERRIDE") return "KOREKSI";
  if (s === "TARGET" || s === "GOAL") return "TARGET";
  return "LARANGAN";
}

function normalizeAiMemoryScope_(raw) {
  const s = String(raw || "").toUpperCase().trim();
  if (s === "INVESTASI" || s === "SAHAM" || s === "TRADING" || s === "PORTOFOLIO") return "INVESTASI";
  if (s === "BELANJA" || s === "PENGELUARAN" || s === "CASHFLOW" || s === "BUDGET") return "BELANJA";
  return "UMUM";
}

function ensureAiMemorySheet_(ss) {
  const headers = ["id", "kind", "scope", "text", "evidence", "confidence", "status", "created_at", "updated_at"];
  let sheet = ss.getSheetByName(SHEET_NAMES.AI_MEMORY);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAMES.AI_MEMORY);
    sheet.appendRow(headers);
  }
  return sheet;
}

function readAiMemory_(ss) {
  if (!ss) return [];
  const sheet = ss.getSheetByName(SHEET_NAMES.AI_MEMORY);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const rows = readSheetObjects_(ss, SHEET_NAMES.AI_MEMORY);
  return rows
    .map(r => ({
      id: String(r.id || "").trim(),
      kind: normalizeAiMemoryKind_(r.kind),
      scope: normalizeAiMemoryScope_(r.scope),
      text: String(r.text || "").trim(),
      evidence: String(r.evidence || "").trim(),
      confidence: String(r.confidence || "tinggi").trim(),
      status: String(r.status || "ACTIVE").toUpperCase().trim(),
      created_at: String(r.created_at || ""),
      updated_at: String(r.updated_at || "")
    }))
    .filter(r => r.id && r.text && r.status !== "ARCHIVED");
}

// Caller (doPost writeLock) holds ScriptLock.
function saveAiMemory_(ss, payload) {
  const sheet = ensureAiMemorySheet_(ss);
  const headers = ["id", "kind", "scope", "text", "evidence", "confidence", "status", "created_at", "updated_at"];
  const incomingRaw = Array.isArray(payload && payload.items)
    ? payload.items
    : payload && payload.text
      ? [payload]
      : [];

  if (!incomingRaw.length) {
    return { status: "error", message: "Isi memori/aturan wajib diisi." };
  }

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
  const lastRow = sheet.getLastRow();
  const existingRows = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, headers.length).getValues() : [];

  const byId = {};
  const bySig = {};
  for (let i = 0; i < existingRows.length; i++) {
    const r = existingRows[i];
    const rid = String(r[0] || "").trim();
    const rKind = normalizeAiMemoryKind_(r[1]);
    const rScope = normalizeAiMemoryScope_(r[2]);
    const rText = String(r[3] || "").trim();
    const rStatus = String(r[6] || "ACTIVE").toUpperCase().trim();
    if (rid) byId[rid] = i + 2;
    if (rText && rStatus !== "ARCHIVED") {
      bySig[rKind + "|" + rScope + "|" + rText.toLowerCase()] = i + 2;
    }
  }

  const toAppend = [];
  let savedCount = 0;

  incomingRaw.forEach((it, idx) => {
    if (!it) return;
    const text = String(it.text || "").trim().slice(0, 320);
    if (!text) return;
    const kind = normalizeAiMemoryKind_(it.kind);
    const scope = normalizeAiMemoryScope_(it.scope);
    const evidence = String(it.evidence || "").trim().slice(0, 240);
    const confidence = String(it.confidence || "tinggi").trim().slice(0, 40);
    const reqId = String(it.id || "").trim();
    const sig = kind + "|" + scope + "|" + text.toLowerCase();

    const matchRow = (reqId && byId[reqId]) || bySig[sig] || 0;
    if (matchRow > 0) {
      const prevRow = existingRows[matchRow - 2] || [];
      const finalId = String(prevRow[0] || reqId || ("MEM_" + Date.now() + "_" + idx));
      const createdAt = String(prevRow[7] || nowStr);
      const rowArr = [finalId, kind, scope, text, evidence || String(prevRow[4] || ""), confidence, "ACTIVE", createdAt, nowStr];
      sheet.getRange(matchRow, 1, 1, headers.length).setValues([rowArr]);
      savedCount++;
    } else {
      const newId = reqId || ("MEM_" + Date.now() + "_" + (idx + 1));
      const rowArr = [newId, kind, scope, text, evidence, confidence, "ACTIVE", nowStr, nowStr];
      toAppend.push(rowArr);
      bySig[sig] = lastRow + toAppend.length;
      savedCount++;
    }
  });

  if (toAppend.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 8, toAppend.length, 2).setNumberFormat("@");
    sheet.getRange(startRow, 1, toAppend.length, headers.length).setValues(toAppend);
  }

  return {
    status: "ok",
    saved: savedCount,
    data: readAiMemory_(ss),
    message: savedCount + " memori/aturan pribadi tersimpan ke AI_MEMORY."
  };
}

// Caller (doPost writeLock) holds ScriptLock.
function deleteAiMemory_(ss, payload) {
  const sheet = ss.getSheetByName(SHEET_NAMES.AI_MEMORY);
  if (!sheet || sheet.getLastRow() < 2) {
    return { status: "ok", data: [], message: "AI_MEMORY kosong." };
  }
  const rawIds = Array.isArray(payload && payload.ids)
    ? payload.ids
    : payload && payload.id
      ? [payload.id]
      : [];
  const targetSet = {};
  rawIds.forEach(x => {
    const k = String(x || "").trim();
    if (k) targetSet[k] = true;
  });
  if (!Object.keys(targetSet).length) {
    return { status: "error", message: "id memori wajib diisi." };
  }

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB";
  const lastRow = sheet.getLastRow();
  const vals = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  let archived = 0;
  for (let i = 0; i < vals.length; i++) {
    const rid = String(vals[i][0] || "").trim();
    if (rid && targetSet[rid]) {
      sheet.getRange(i + 2, 7).setValue("ARCHIVED");
      sheet.getRange(i + 2, 9).setNumberFormat("@").setValue(nowStr);
      archived++;
    }
  }
  return {
    status: "ok",
    archived: archived,
    data: readAiMemory_(ss),
    message: archived > 0 ? (archived + " memori/aturan diarsipkan.") : "ID memori tidak ditemukan."
  };
}
