import test from "node:test";
import assert from "node:assert/strict";
import { isCompleteSnapshot, joinHistory, validateCore } from "./syncSnapshot.js";
import { buildDemoDataset } from "./demoDataset.js";
import { computeLiveCashState } from "./liveCashEngine.js";
import { computePeriodPortfolioSummary, getUniqueStockPeriods } from "./formatters.js";
import { indexLedger, searchLedger } from "./ledgerSearch.js";
import { loadImportLibrary } from "./importLibraries.js";

const data = buildDemoDataset(new Date(2026, 5, 15));
const core = { ...data, partialHistory: true, transactions: data.transactions.slice(0, 2),
  totalTxCount: data.transactions.length };
delete core.stockTransactions;
delete core.netWorthDaily;

test("partial, pending and malformed responses cannot become complete snapshots", () => {
  validateCore(core);
  validateCore(data);
  assert.equal(isCompleteSnapshot(core), false);
  assert.equal(isCompleteSnapshot({ ...data, transactions: [{ _id: -1 }] }), false);
  for (const key of ["transactions", "cashTransfers", "stockPortfolio", "cashAnchors", "settings"]) {
    assert.throws(() => validateCore({ ...core, [key]: null }));
  }
  assert.throws(() => validateCore({ ...core, cashPosition: {} }));
  for (const key of ["transactions", "stockTransactions", "netWorthDaily"]) {
    assert.throws(() => joinHistory(core, { ...data, [key]: undefined }));
  }
  assert.throws(() => joinHistory(core, { ...data, transactions: core.transactions }));
  assert.throws(() => joinHistory(core, { ...data, transactions: data.transactions.map(t => ({ ...t, _id: 888888 })) }));
  assert.throws(() => joinHistory(core, { ...data, partialHistory: true }));
  assert.ok(isCompleteSnapshot(joinHistory({ ...core, transactions: [], totalTxCount: 0 }, { ...data, transactions: [] })));
});

test("hydrating history retains owner, cash anchors, CC, transfers and all portfolio periods", () => {
  const anchor_date_ms = Date.UTC(2026, 3, 1);
  const snapshot = { ...core, settings: { owner_name: "Owner B" },
    cashAnchors: Object.fromEntries(["BCA", "RDN", "CC"].map((account, i) =>
      [account, { account, anchor_date_ms, anchor_amount: 2000000 * (i+1) }])),
    cashTransfers: [{ kind: "CC_PAYMENT", date_ms: anchor_date_ms + 1000, amount: 250000 }]
  };
  const before = structuredClone(snapshot);
  const result = joinHistory(snapshot, { ...data, settings: {}, cashPosition: {}, stockPortfolio: [], mutualFunds: [] });
  assert.deepEqual(snapshot, before);
  assert.equal(result.settings, snapshot.settings);
  assert.equal(result.cashPosition, snapshot.cashPosition);
  assert.equal(result.cashTransfers, snapshot.cashTransfers);
  const cash = d => computeLiveCashState({ ...d, accountSettings: d.settings }).effectiveCashPosition;
  assert.deepEqual(cash(result), cash({ ...data, ...snapshot, transactions: data.transactions }));
  const periods = getUniqueStockPeriods(data.stockPortfolio, data.mutualFunds);
  assert.ok(periods.length);
  for (const {key} of periods) {
    assert.deepEqual(computePeriodPortfolioSummary(result.stockPortfolio, key, result.mutualFunds),
      computePeriodPortfolioSummary(data.stockPortfolio, key, data.mutualFunds));
  }
});

test("indexed ledger preserves text matches, stable order and totals, Rp selects exact amounts", () => {
  const txs = [...data.transactions, { _id: 9001, desc: "Test", ref_no: "AbC", amount: 50000 },
    { _id: 9002, desc: "Test", amount: 50000.25 }];
  const index = indexLedger(txs);
  for (const q of ["", "abc", "900", "test", "bca", "50000"]) {
    const old = txs.filter(t => `${t._id} ${t.desc} ${t.ref_no || ""} ${t.source || ""}`.toLowerCase().includes(q));
    const actual = searchLedger(index, q);
    assert.deepEqual(actual, old);
    const total = a => a.reduce((sum, t) => sum + Number(t.amount), 0);
    assert.equal(total(actual), total(old));
  }
  assert.deepEqual(searchLedger(index, "Rp 50.000"), txs.filter(t => t.amount === 50000));
  assert.deepEqual(searchLedger(index, "rp50000,25"), txs.slice(-1));
});

test("import scripts load once per concurrent request and retry after failure", async t => {
  const scripts = [];
  globalThis.window = {};
  globalThis.document = { createElement: () => ({remove() {}}), head: {appendChild: s => scripts.push(s)} };
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  for (const name of ["pdfjsLib", "initSqlJs"]) {
    const request = loadImportLibrary(name);
    assert.equal(request, loadImportLibrary(name));
    scripts.at(-1).onerror();
    await assert.rejects(request);
    const retry = loadImportLibrary(name);
    window[name] = {};
    scripts.at(-1).onload();
    assert.equal(await retry, window[name]);
    assert.equal(await loadImportLibrary(name), window[name]);
  }
  assert.equal(scripts.length, 4);
});

test("CC payments and RDN withdrawals preserve net cash across the history boundary", () => {
  const anchor_date_ms = Date.UTC(2026, 0, 1);
  const anchor = (account, anchor_amount) => ({ account, anchor_amount, anchor_date_ms });
  const input = {
    ...core, totalTxCount: 0, transactions: [],
    cashAnchors: { BCA: anchor("BCA", 8000000), RDN: anchor("RDN", 3000000), CC: anchor("CC", 2000000) },
    cashTransfers: [
      { kind: "CC_PAYMENT", date_ms: anchor_date_ms + 1000, amount: 500000 },
      { kind: "RDN_WITHDRAW", date_ms: anchor_date_ms + 2000, amount: 200000 },
      { kind: "CC_PAYMENT", date_ms: anchor_date_ms, amount: 100000 }
    ]
  };
  const snapshot = joinHistory(input, { transactions: [], stockTransactions: [], netWorthDaily: [] });
  const pos = computeLiveCashState(snapshot).effectiveCashPosition;
  assert.deepEqual([pos.saldo_bca, pos.cash_rdn, pos.tagihan_cc, pos.aktual_cash],
    [7700000, 2800000, 1500000, 9000000]);
});
