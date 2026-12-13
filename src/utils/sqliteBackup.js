import { parseNumberLoose, formatPeriodDisplay, parseAnyPeriodToTimestamp } from "./formatters.js";

async function getSqlEngine() {
  if (!window.initSqlJs) {
    throw new Error("Library sql.js belum termuat. Periksa koneksi internet lalu refresh.");
  }
  return await window.initSqlJs({
    locateFile: (file) => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/${file}`
  });
}

function downloadBlob(uint8Array, filename, mime) {
  const blob = new Blob([uint8Array], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function exportCkbakBackup(categories, transactions) {
  const SQL = await getSqlEngine();
  const db = new SQL.Database();

  db.run(`
    CREATE TABLE CATEGORY (
      _id INTEGER PRIMARY KEY,
      NAME TEXT,
      TYPE INTEGER
    );
    CREATE TABLE TRANSACT (
      _id INTEGER PRIMARY KEY,
      id_category INTEGER,
      desc TEXT,
      type INTEGER,
      date INTEGER,
      amount TEXT
    );
  `);

  const stmtCat = db.prepare("INSERT INTO CATEGORY (_id, NAME, TYPE) VALUES (?, ?, ?)");
  categories.forEach((c) => {
    stmtCat.run([Number(c._id), String(c.NAME), Number(c.TYPE)]);
  });
  stmtCat.free();

  const stmtTx = db.prepare(
    "INSERT INTO TRANSACT (_id, id_category, desc, type, date, amount) VALUES (?, ?, ?, ?, ?, ?)"
  );
  transactions.forEach((tx) => {
    stmtTx.run([
      Number(tx._id),
      Number(tx.id_category),
      String(tx.desc || ""),
      Number(tx.type),
      Number(tx.date),
      String(tx.amount)
    ]);
  });
  stmtTx.free();

  db.run("PRAGMA journal_mode = DELETE;");
  db.run("VACUUM;");
  db.run("REINDEX;");
  db.run("ANALYZE;");

  const binaryArray = db.export();
  db.close();

  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  downloadBlob(binaryArray, `backup_catatan_keuangan_${today}.ckbak`, "application/x-sqlite3");
}

export async function exportStockDbBackup(stockPortfolio, stockTransactions, stockbitCashflow) {
  const SQL = await getSqlEngine();
  const db = new SQL.Database();

  db.run(`
    CREATE TABLE STOCK_PORTFOLIO (
      period_str TEXT, timestamp INTEGER, symbol TEXT, qty REAL,
      avg_price REAL, last_price REAL, buy_value REAL, market_value REAL,
      unrealized_rp REAL, unrealized_pct REAL, total_modal REAL,
      total_aset REAL, total_unrealized_rp REAL, equity_nab REAL
    );
    CREATE TABLE STOCK_TRANSACTIONS (
      period_str TEXT, date_str TEXT, category TEXT, description TEXT, amount REAL
    );
    CREATE TABLE STOCKBIT_CASHFLOW (
      period_str TEXT, date_str TEXT, timestamp INTEGER, category TEXT, amount REAL
    );
  `);

  const s1 = db.prepare("INSERT INTO STOCK_PORTFOLIO VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  stockPortfolio.forEach((r) => {
    const pLabel = formatPeriodDisplay(r.period_str);
    const pTs = parseAnyPeriodToTimestamp(r.period_str, Number(r.timestamp || 0));
    s1.run([
      pLabel,
      pTs,
      r.symbol || "",
      parseNumberLoose(r.qty),
      parseNumberLoose(r.avg_price),
      parseNumberLoose(r.last_price),
      parseNumberLoose(r.buy_value),
      parseNumberLoose(r.market_value),
      parseNumberLoose(r.unrealized_rp),
      parseNumberLoose(r.unrealized_pct),
      parseNumberLoose(r.total_modal),
      parseNumberLoose(r.total_aset),
      parseNumberLoose(r.total_unrealized_rp),
      parseNumberLoose(r.equity_nab)
    ]);
  });
  s1.free();

  const s2 = db.prepare("INSERT INTO STOCK_TRANSACTIONS VALUES (?,?,?,?,?)");
  stockTransactions.forEach((r) => {
    s2.run([
      formatPeriodDisplay(r.period_str),
      r.date_str || "",
      r.category || "",
      r.description || "",
      parseNumberLoose(r.amount)
    ]);
  });
  s2.free();

  const s3 = db.prepare("INSERT INTO STOCKBIT_CASHFLOW VALUES (?,?,?,?,?)");
  stockbitCashflow.forEach((r) => {
    s3.run([
      formatPeriodDisplay(r.period_str),
      r.date_str || "",
      Number(r.timestamp || 0),
      r.category || "",
      parseNumberLoose(r.amount)
    ]);
  });
  s3.free();

  db.run("VACUUM;");
  const binaryArray = db.export();
  db.close();

  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  downloadBlob(binaryArray, `backup_investasi_stockbit_${today}.db`, "application/x-sqlite3");
}
