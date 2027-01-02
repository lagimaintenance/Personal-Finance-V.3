// The two GAS responses have different ownership. History must never override
// settings, transfers, balances or portfolio metadata from the core response.
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const rows = value => Array.isArray(value) && value.every(isRecord);

export function isCompleteSnapshot(data) {
  return validCore(data) && !data.partialHistory && rows(data.stockTransactions) &&
    rows(data.netWorthDaily) &&
    (data.totalTxCount === undefined || data.transactions.length >= Number(data.totalTxCount)) &&
    !data.transactions.some(tx => Number(tx._id) < 0);
}

function validCore(data) {
  return isRecord(data) && isRecord(data.cashPosition) && isRecord(data.cashAnchors) &&
    ["saldo_bca", "cash_rdn", "tagihan_cc"].every(key => Number.isFinite(data.cashPosition[key])) &&
    ["BCA", "RDN", "CC"].every(key => Object.hasOwn(data.cashAnchors, key)) &&
    isRecord(data.settings) && rows(data.transactions) && rows(data.categories) &&
    rows(data.cashTransfers) && rows(data.stockPortfolio) && rows(data.stockbitCashflow) &&
    (data.mutualFunds === undefined || rows(data.mutualFunds));
}

export function validateCore(data) {
  if (data?.partialHistory === true ? validCore(data) : isCompleteSnapshot(data)) return;
  throw new Error("Data akun belum lengkap. Coba sinkronkan lagi.");
}

export function joinHistory(core, history) {
  const complete = {
    ...core,
    partialHistory: false,
    transactions: history?.transactions,
    stockTransactions: history?.stockTransactions,
    netWorthDaily: history?.netWorthDaily
  };
  if (history?.partialHistory || !isCompleteSnapshot(complete) ||
      complete.transactions.length < core.transactions.length) {
    throw new Error("Riwayat belum lengkap.");
  }
  const ids = new Set(complete.transactions.map(tx => String(tx._id)));
  if (core.transactions.some(tx => !ids.has(String(tx._id)))) {
    throw new Error("Transaksi berubah saat sinkronisasi.");
  }
  return complete;
}
