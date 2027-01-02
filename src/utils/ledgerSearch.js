// Build once per filtered ledger. Keep the original rows and their stable order.
export function indexLedger(rows) {
  return rows.map(tx => ({
    tx,
    text: `${tx._id} ${tx.desc} ${tx.ref_no || ""} ${tx.source || ""}`.toLowerCase()
  }));
}

export function searchLedger(index, query) {
  const q = query.trim().toLowerCase();
  // Explicit Rp prefix keeps numeric ID and reference searches unambiguous.
  const match = /^rp\s*((?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?)$/.exec(q);
  const amount = match ? Number(match[1].replaceAll(".", "").replace(",", ".")) : null;
  const results = [];
  for (const { tx, text } of index) {
    if (amount !== null ? Number(tx.amount) === amount : text.includes(q)) results.push(tx);
  }
  return results;
}
