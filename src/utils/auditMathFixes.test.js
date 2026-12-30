import test from "node:test";
import assert from "node:assert/strict";
import {
  computeLiveCashState,
  isRdnOnlyTx,
  isCashOnlyTx,
  isCreditCardTx,
  parseStockTxDateInfo
} from "./liveCashEngine.js";
import {
  normalizeStockTransactions,
  computeMonthlyXirrSeries,
  buildBehavioralAndAttributionAudit,
  computeNetWealthHistorySeries
} from "./portfolioAnalytics.js";
import {
  computePersonalDna,
  buildCompactPersonalProfileForDesk
} from "./personalDna.js";
import { buildMonthlyRecapData } from "./monthlyRecapPdf.js";
import {
  getWalletStorageKey,
  loadManualWalletAccounts,
  saveManualWalletAccounts,
  applyWalletDeltaFromTransactions,
  upsertManualWalletAccount
} from "./walletAccounts.js";
import { normalizeDateToWibYmd, computeDailyNetWorthSeries } from "./dailyNetWorth.js";
import { normalizeBudgets, computeBudgetAndBurnRate } from "./budgetAnalytics.js";
import {
  computeCashflowSankeyData,
  computeDailySpendHeatmap,
  computeMonthlyStory,
  computeSmartAlerts,
  computeRunwayAndGoals,
  simulateImpulsePurchase,
  computeMonthlyCashflowTrends,
  computeStructuredWealthInsights
} from "./financeInsights.js";
import { annotateDuplicates, buildMonthlyClosingAudit } from "./deduplicator.js";
import { parseBcaStatementDetailed, suggestInitialCategory } from "./bcaRegexParser.js";
import { aggregateJudgeViewsLocal } from "./tradingDeskEdge.js";
import { evaluateIdxDeskLaws, computeIdxSizing } from "./tradingLaws.js";
import { isBondSymbol, computePeriodPortfolioSummary } from "./formatters.js";
import { parseStockbitSoaDeterministic } from "./stockbitSoaParser.js";

test("liveCashEngine deduplicates stockTransactions, parses string amounts, handles ISO Z, preserves distinct txs, and classifies RDN/wallets", () => {
  const anchorMs = Date.parse("2026-12-01T00:00:00+07:00");
  const live = computeLiveCashState({
    cashAnchors: { RDN: { account: "RDN", anchor_date_ms: anchorMs, anchor_amount: 10_000_000 } },
    stockTransactions: [
      { date_str: "05/12/2026", category: "Beli", description: "Beli saham BBCA — 100 lembar @ Rp 10,000.00 (TC Ref: 123456)", amount: 1_001_500 },
      { date_str: "05/12/2026", category: "Beli", description: "B: RG BBCA 100 @ 10,000.00=1,001,500.00 (SOA Ref: 00123456)", amount: 1_001_500 },
      { date_str: "05/12/2026", category: "Beli", description: "Beli saham BMRI — 100 lembar @ Rp 5,000.00 (TC Ref: 2001)", amount: 500_750 },
      { date_str: "05/12/2026", category: "Beli", description: "Beli saham BMRI — 100 lembar @ Rp 5,000.00 (TC Ref: 2002)", amount: 500_750 },
      { date_str: "05/12/2026", category: "Beli", description: "Order manual saham", amount: 100_000 },
      { date_str: "06/12/2026", category: "Beli Obligasi", description: "Beli Obligasi Negara Seri FR0096", amount: 1_000_000 },
      { date_str: "06/12/2026", category: "Beli Obligasi", description: "Beli Obligasi Negara Seri FR0100", amount: 1_000_000 },
      { date_str: "06/12/2026", category: "Kupon Obligasi", description: "Kupon FR0096", amount: 50_000 },
      { date_str: "06/12/2026", category: "Kupon Obligasi", description: "Kupon FR0100", amount: 50_000 },
      { date_str: "06/12/2026", category: "Dividen", description: "Dividend BMRI (SOA Ref: 999)", amount: "1,000,000.00" },
      { date_str: "06/12/2026", category: "Dividen", description: "Dividend BMRI (Tax Report Ref: TAX_2026_06122026_BMRI_1000000)", amount: 1_000_000 },
      { date_str: "07/12/2026", category: "Tarik Dana", description: "Withdraw RDN", amount: 500_000 },
      { date_str: "07/12/2026", category: "Tarik Dana", description: "Withdraw RDN", amount: 500_000 }
    ]
  });

  // Buys: 1,001,500 (dedup BBCA) + 500,750*2 (BMRI distinct refs) + 100,000 (tickerless legacy Beli) + 1,000,000*2 (FR0096/FR0100) = 4,103,000
  assert.equal(live.breakdown.RDN.buyTotal, 4_103_000);
  // Passive: 1,000,000 (dedup div) + 50,000*2 (distinct FR0096/FR0100 coupons) = 1,100,000
  assert.equal(live.breakdown.RDN.dividendTotal, 1_100_000);
  // Two unref'd same-day withdrawals preserved
  assert.equal(live.breakdown.RDN.withdrawTotal, 1_000_000);
  assert.equal(live.effectiveCashPosition.cash_rdn, 5_997_000);

  // ISO UTC Z must preserve exact UTC instant (no -7h shift)
  assert.equal(
    new Date(parseStockTxDateInfo("2026-11-30T17:00:00.000Z").ms).toISOString(),
    "2026-11-30T17:00:00.000Z"
  );

  // Source classifiers
  assert.equal(isRdnOnlyTx({ source: "RDN Stockbit" }), true);
  assert.equal(isCreditCardTx({ source: "Kartu Kredit Lain" }), false);
  assert.equal(isCreditCardTx({ source: "Kartu Kredit (CC)" }), true);
  assert.equal(isCashOnlyTx({ source: "Cash" }), true);
  assert.equal(isCashOnlyTx({ source: "Jenius" }), true);
  assert.equal(isCashOnlyTx({ source: "Kartu Kredit Lain" }), true);
  assert.equal(isCashOnlyTx({ source: "BCA / Manual" }), false);
});

test("personalDna preserves allocation codes, catches falling knife ID, populates tier, keeps 1x T+2 quiet, and escalates >=2x", () => {
  const now = new Date("2026-12-20T12:00:00+07:00");
  const stockTransactionsSingleT2 = [
    { period_str: "Desember 2026", date_str: "10/12/2026", category: "Denda T+2", description: "Interest (5) 05/12/2026 upto 10/12/2026", amount: 500_000 },
    { period_str: "Desember 2026", date_str: "01/12/2026", category: "Beli", description: "Beli saham BBCA — 100 lembar @ Rp 10,000.00 (TC Ref: 111111)", amount: 1_001_500 },
    { period_str: "Desember 2026", date_str: "05/12/2026", category: "Beli", description: "Beli saham BBCA — 100 lembar @ Rp 8,500.00 (TC Ref: 222222)", amount: 851_275 },
    { period_str: "Desember 2026", date_str: "06/12/2026", category: "Dividen", description: "Dividend BBCA (SOA Ref: 333)", amount: 200_000 }
  ];

  const dna = computePersonalDna({
    transactions: [
      { _id: 1, date: Date.parse("2026-12-05T12:00:00+07:00"), type: 0, id_category: 25, desc: "Dinner", amount: 200_000, allocation: "SELF", source: "BCA / Manual" },
      { _id: 2, date: Date.parse("2026-12-06T20:00:00+07:00"), type: 0, id_category: 25, desc: "Date", amount: 500_000, allocation: "PARTNER", source: "BCA CC" },
      { _id: 3, date: Date.parse("2026-12-07T12:00:00+07:00"), type: 0, id_category: 14, desc: "Ortu", amount: 300_000, allocation: "FAMILY", source: "BCA / Manual" }
    ],
    categories: [{ _id: 25, NAME: "Makan" }, { _id: 14, NAME: "Keluarga" }],
    stockPortfolio: [{ period_str: "Desember 2026", symbol: "BBCA", qty: 200, avg_price: 9250, last_price: 9500, buy_value: 1_850_000, market_value: 1_900_000 }],
    stockTransactions: stockTransactionsSingleT2,
    referenceDate: now
  });

  const allocByCode = Object.fromEntries(dna.spending.allocationBreakdown.map((a) => [a.code, a.total]));
  assert.deepEqual(allocByCode, { PARTNER: 500_000, FAMILY: 300_000, SELF: 200_000 });
  assert.equal(dna.suggestedMemories.some((m) => /pisau jatuh/i.test(m.text)), true);
  assert.equal(dna.trading.edgeTickers[0]?.symbol, "BBCA");
  assert.equal(dna.trading.edgeTickers[0]?.tier, 1);

  // Single T+2 penalty (even Rp 500k and recent) must NOT escalate to DANGER or appear in Trading Desk kelemahan_historis
  const normSingle = normalizeStockTransactions(stockTransactionsSingleT2);
  const auditSingle = buildBehavioralAndAttributionAudit({ normalizedEvents: normSingle });
  const t2Single = auditSingle.behaviorGroups.find((g) => g.id === "t2_discipline");
  assert.equal(t2Single.severity, "WATCH");
  assert.equal(t2Single.badge, "CATATAN 1X");

  const deskSingle = buildCompactPersonalProfileForDesk(dna, []);
  assert.equal(deskSingle.trading_dna.kelemahan_historis.some((s) => /T\+2|Denda/i.test(s)), false);

  // Recurring T+2 penalties (count >= 2, recent & material) MUST escalate to DANGER and reach Trading Desk
  const stockTransactionsRecurringT2 = [
    ...stockTransactionsSingleT2,
    { period_str: "Desember 2026", date_str: "14/12/2026", category: "Denda T+2", description: "Interest (3) 11/12/2026 upto 14/12/2026", amount: 75_000 }
  ];
  const normRec = normalizeStockTransactions(stockTransactionsRecurringT2);
  const auditRec = buildBehavioralAndAttributionAudit({ normalizedEvents: normRec });
  assert.equal(auditRec.behaviorGroups.find((g) => g.id === "t2_discipline").severity, "DANGER");

  const dnaRec = computePersonalDna({ stockTransactions: stockTransactionsRecurringT2, referenceDate: now });
  const deskRec = buildCompactPersonalProfileForDesk(dnaRec, []);
  assert.equal(deskRec.trading_dna.kelemahan_historis.some((s) => /T\+2|Denda/i.test(s)), true);
});

test("portfolioAnalytics fixes leading-zero refs, dot-grouped qty, XIRR reinvested gain, cash_rdn, cache key, and cat #46", () => {
  const norm = normalizeStockTransactions([
    { date_str: "05/12/2026", category: "Beli", description: "Beli saham BBCA — 1.200 lembar @ Rp 10,000.00 (TC Ref: 123456)", amount: 12_018_000 },
    { date_str: "05/12/2026", category: "Beli", description: "B: RG BBCA 1,200 @ 10,000.00=12,018,000.00 (SOA Ref: 00123456)", amount: 12_018_000 }
  ]);
  assert.equal(norm.trades.length, 1);
  assert.equal(norm.trades[0].qty, 1200);

  // Reinvested realized gain (10M -> sell for 15M -> buy 15M) must NOT show 0% XIRR
  const sp = [
    { period_str: "Januari 2026", symbol: "BBCA", qty: 1000, avg_price: 10_000, last_price: 10_000, buy_value: 10_000_000, market_value: 10_000_000 },
    { period_str: "April 2026", symbol: "BMRI", qty: 1500, avg_price: 10_000, last_price: 10_000, buy_value: 15_000_000, market_value: 15_000_000 }
  ];
  const stReinvest = normalizeStockTransactions([
    { period_str: "Januari 2026", date_str: "10/01/2026", category: "Beli", description: "Beli saham BBCA — 1,000 lembar @ Rp 10,000.00 (TC Ref: 10001)", amount: 10_000_000 },
    { period_str: "April 2026", date_str: "10/04/2026", category: "Jual", description: "Jual saham BBCA — 1,000 lembar @ Rp 15,000.00 (TC Ref: 10002)", amount: 15_000_000 },
    { period_str: "April 2026", date_str: "12/04/2026", category: "Beli", description: "Beli saham BMRI — 1,500 lembar @ Rp 10,000.00 (TC Ref: 10003)", amount: 15_000_000 }
  ]);
  const mf = [];
  const cf = [];
  const x2 = computeMonthlyXirrSeries({
    periods: [
      { key: "2026-01", label: "Jan 2026", timestamp: 0 },
      { key: "2026-04", label: "Apr 2026", timestamp: 0 }
    ],
    stockPortfolio: sp,
    mutualFunds: mf,
    stockbitCashflow: cf,
    normalizedEvents: stReinvest
  });
  assert.ok(x2.values[1] > 100, `Expected strong positive XIRR for +50% in 3 months, got ${x2.values[1]}`);

  // Cache key includes periods slice
  const x1 = computeMonthlyXirrSeries({
    periods: [{ key: "2026-01", label: "Jan 2026", timestamp: 0 }],
    stockPortfolio: sp,
    mutualFunds: mf,
    stockbitCashflow: cf,
    normalizedEvents: stReinvest
  });
  assert.deepEqual(x1.labels, ["Jan 2026"]);

  // Idle cash_rdn included in terminalVal (deposit 10M, invest 5M, idle RDN 5M => 0% return, not -50%)
  const xCash = computeMonthlyXirrSeries({
    periods: [{ key: "2026-01", label: "Jan 2026", timestamp: 0 }],
    stockPortfolio: [{ period_str: "Januari 2026", symbol: "BBCA", qty: 500, avg_price: 10_000, last_price: 10_000, buy_value: 5_000_000, market_value: 5_000_000 }],
    stockbitCashflow: [{ period_str: "Januari 2026", date_str: "05/01/2026", category: "DEPOSIT", amount: -10_000_000 }],
    cashPosition: { cash_rdn: 5_000_000 },
    normalizedEvents: normalizeStockTransactions([])
  });
  assert.equal(xCash.values[0], 0);

  // computeNetWealthHistorySeries excludes cat #46 CC payment from expense
  const nw = computeNetWealthHistorySeries({
    periods: [
      { key: "2026-11", label: "Nov 2026", timestamp: 0 },
      { key: "2026-12", label: "Des 2026", timestamp: 0 }
    ],
    stockPortfolio: [
      { period_str: "November 2026", symbol: "BBCA", qty: 100, avg_price: 10_000, last_price: 10_000, buy_value: 1_000_000, market_value: 1_000_000 },
      { period_str: "Desember 2026", symbol: "BBCA", qty: 100, avg_price: 10_000, last_price: 10_000, buy_value: 1_000_000, market_value: 1_000_000 }
    ],
    transactions: [
      { _id: 1, date: Date.parse("2026-12-10T12:00:00+07:00"), type: 0, id_category: 46, amount: 5_000_000, desc: "Pelunasan CC" }
    ],
    cashPosition: { saldo_bca: 10_000_000, cash_rdn: 0, tagihan_cc: 0 }
  });
  assert.equal(nw.cashSeries[0], 10_000_000);
});

test("monthlyRecapPdf excludes Saldo Awal, RDN withdraw (with accountSettings), #6, and CC payment #46", () => {
  const recap = buildMonthlyRecapData({
    monthKey: "2026-12",
    transactions: [
      { _id: 1, date: Date.parse("2026-12-01T12:00:00+07:00"), type: 1, id_category: 1, desc: "Saldo Awal", amount: 50_000_000, source: "BCA / Manual" },
      { _id: 2, date: Date.parse("2026-12-05T12:00:00+07:00"), type: 1, id_category: 41, desc: "Transfer dari 4994633351", amount: 10_000_000, source: "normal" },
      { _id: 3, date: Date.parse("2026-12-06T12:00:00+07:00"), type: 1, id_category: 6, desc: "Pencairan Bibit", amount: 3_000_000, source: "normal" },
      { _id: 4, date: Date.parse("2026-12-07T12:00:00+07:00"), type: 1, id_category: 3, desc: "Gaji", amount: 15_000_000, source: "normal" },
      { _id: 5, date: Date.parse("2026-12-10T12:00:00+07:00"), type: 0, id_category: 46, desc: "Pelunasan Kartu Kredit BCA", amount: 5_000_000, source: "BCA / Manual" }
    ],
    categories: [{ _id: 1, NAME: "Saldo Awal" }, { _id: 3, NAME: "Gaji" }, { _id: 6, NAME: "Invest" }, { _id: 41, NAME: "Masuk" }, { _id: 46, NAME: "CC" }],
    accountSettings: { rdn_account_no: "4994633351" }
  });
  assert.equal(recap.cashflow.income, 15_000_000);
  assert.equal(recap.cashflow.konsumsiExpense, 0);
  assert.equal(recap.cashflow.savingsRate, 100);
});

test("walletAccounts avoids reverse substring collision, scopes keys by accountKey, migrates legacy balances, and skips writes in demoMode", () => {
  const res = applyWalletDeltaFromTransactions(
    [{ id: "1", name: "blu by BCA", kind: "bank", balance: 1_000_000 }],
    [{ source: "BCA", amount: 250_000, type: 0 }]
  );
  assert.equal(res.changed, false);
  assert.equal(res.accounts[0].balance, 1_000_000);

  const up = upsertManualWalletAccount(
    [{ id: "1", name: "blu by BCA", kind: "bank", balance: 1_000_000 }],
    { name: "BCA", balance: 5_000_000 }
  );
  assert.equal(up.accounts.length, 2);
  assert.equal(up.accounts[0].balance, 1_000_000);

  assert.notEqual(
    getWalletStorageKey({ owner_name: "Same Name" }, { accountKey: "acct-a" }),
    getWalletStorageKey({ owner_name: "Same Name" }, { accountKey: "acct-b" })
  );
  assert.equal(getWalletStorageKey({ owner_name: "Rifqi" }, { demoMode: true }), "pf_wallet_accounts_v1_demo_sandbox");

  const origWindow = globalThis.window;
  let setCount = 0;
  const store = new Map();
  const legacySaved = [
    { id: "m1", name: "SeaBank", institution: "SeaBank Indonesia", kind: "bank", balance: 4_250_000, last4: "8810", color: "orange", updatedAt: "" },
    { id: "m2", name: "GoPay", institution: "GoTo Financial", kind: "ewallet", balance: 315_000, last4: "GOPAY", color: "sky", updatedAt: "" }
  ];
  store.set("pf_wallet_accounts_v1_rifqi_hasperi", JSON.stringify(legacySaved));
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        setCount++;
        store.set(k, v);
      }
    }
  };
  try {
    loadManualWalletAccounts({ owner_name: "Demo" }, { demoMode: true });
    saveManualWalletAccounts({ owner_name: "Demo" }, [{ name: "GoPay", balance: 100 }], { demoMode: true });
    assert.equal(setCount, 0);

    // Non-demo load on a fresh hashed accountKey must preserve legacy owner_name balances without wiping them
    const migrated = loadManualWalletAccounts(
      { owner_name: "Rifqi Hasperi" },
      { accountKey: "https://script.google.com/macros/s/acct-1/exec", demoMode: false }
    );
    assert.equal(migrated.length, 2);
    assert.equal(migrated.find((a) => a.name === "SeaBank").balance, 4_250_000);
    assert.equal(migrated.find((a) => a.name === "GoPay").balance, 315_000);
    // Legacy key remains untouched
    assert.equal(JSON.parse(store.get("pf_wallet_accounts_v1_rifqi_hasperi"))[0].balance, 4_250_000);
  } finally {
    globalThis.window = origWindow;
  }
});

test("dailyNetWorth converts ISO Z/string epochs, dedups via-rdn MF & IPO flows, and skips cat #46", () => {
  assert.equal(normalizeDateToWibYmd("2026-11-30T17:00:00.000Z"), "2026-12-01");
  assert.equal(normalizeDateToWibYmd("1764522000000"), "2025-12-01");

  const series = computeDailyNetWorthSeries({
    todayYmd: "2026-12-10",
    days: 7,
    cashPosition: { saldo_bca: 10_000_000, cash_rdn: 0, tagihan_cc: 0 },
    stockPortfolio: [],
    transactions: [
      { _id: 1, date: Date.parse("2026-12-09T12:00:00+07:00"), type: 0, id_category: 42, desc: "Beli Reksa Dana via RDN", amount: 1_000_000, source: "BCA / Manual" },
      { _id: 2, date: Date.parse("2026-12-09T12:00:00+07:00"), type: 0, id_category: 46, desc: "Pelunasan CC", amount: 2_000_000, source: "BCA / Manual" }
    ],
    stockTransactions: [
      { date_str: "09/12/2026", category: "Beli Reksa Dana", description: "Beli Reksa Dana X via RDN", amount: 1_000_000 },
      { date_str: "09/12/2026", category: "Beli IPO", description: "BELI IPO ABCD", amount: 500_000 },
      { date_str: "09/12/2026", category: "Refund IPO", description: "REFUND IPO ABCD", amount: 200_000 }
    ]
  });
  const dec08 = series.rows.find((r) => r.dateYmd === "2026-12-08");
  const dec09 = series.rows.find((r) => r.dateYmd === "2026-12-09");
  // MF buy via RDN (1M net wealth neutral) + IPO buy 500k - refund 200k (300k stock net wealth neutral) + cat #46 ignored
  assert.equal(dec09.cashBersih - dec08.cashBersih, -1_300_000);
  assert.equal(dec09.spendDelta, 0);
});

test("budgetAnalytics excludes #46, parses Indonesian single-dot budget, and reuses isCashOnlyTx", () => {
  const norm = normalizeBudgets([{ id_category: 25, budget_amount: "500.000", budget_group: "VARIABEL" }]);
  assert.equal(norm[0].budget_amount, 500_000);

  const b = computeBudgetAndBurnRate({
    transactions: [
      { _id: 1, date: Date.parse("2026-12-05T12:00:00+07:00"), type: 0, id_category: 46, amount: 3_000_000, source: "BCA / Manual" },
      { _id: 2, date: Date.parse("2026-12-06T12:00:00+07:00"), type: 0, id_category: 42, amount: 1_000_000, source: "SeaBank" },
      { _id: 3, date: Date.parse("2026-12-07T12:00:00+07:00"), type: 0, id_category: 42, amount: 2_000_000, source: "BCA / Manual" }
    ],
    categories: [{ _id: 42, NAME: "Investasi" }, { _id: 46, NAME: "CC" }],
    selectedMonth: "2026-12",
    referenceDate: new Date("2026-12-15T12:00:00+07:00")
  });
  assert.equal(b.monthConsumptionSpent, 0);
  assert.equal(b.investOutflow, 2_000_000);
});

test("financeInsights excludes #46, fixes partial-month runway, uses effective compounding, and gates early-month praise", () => {
  const txs = [
    { _id: 1, date: Date.parse("2026-11-10T12:00:00+07:00"), type: 0, id_category: 25, desc: "Biaya Nov", amount: 10_000_000 },
    { _id: 2, date: Date.parse("2026-11-12T12:00:00+07:00"), type: 0, id_category: 46, desc: "Pelunasan CC", amount: 5_000_000 },
    { _id: 3, date: Date.parse("2026-12-01T09:00:00+07:00"), type: 1, id_category: 3, desc: "Gaji", amount: 15_000_000 },
    { _id: 4, date: Date.parse("2026-12-01T12:00:00+07:00"), type: 0, id_category: 25, desc: "Kopi", amount: 50_000 },
    { _id: 5, date: Date.parse("2026-12-02T12:00:00+07:00"), type: 0, id_category: 25, desc: "Makan", amount: 50_000 }
  ];
  const cats = [{ _id: 3, NAME: "Gaji" }, { _id: 25, NAME: "Makan" }, { _id: 46, NAME: "CC" }];
  const ref = new Date("2026-12-02T12:00:00+07:00");

  const rw = computeRunwayAndGoals({ cashPosition: { saldo_bca: 30_000_000 }, transactions: txs, referenceDate: ref });
  assert.equal(rw.avgMonthlyBurn, 10_000_000);
  assert.equal(rw.cashRunwayMonths, 3);

  assert.equal(computeCashflowSankeyData({ transactions: txs, categories: cats, selectedMonth: "2026-11" }).totalExpense, 10_000_000);
  assert.equal(computeDailySpendHeatmap({ transactions: txs, selectedMonth: "2026-11", referenceDate: ref }).peakDay.total, 10_000_000);
  assert.equal(computeMonthlyStory({ transactions: txs, categories: cats, selectedMonth: "2026-11", referenceDate: ref }).consumptionExpense, 10_000_000);
  assert.equal(computeSmartAlerts({ transactions: txs, categories: cats, selectedMonth: "2026-11", referenceDate: ref }).length, 0);
  assert.equal(computeMonthlyCashflowTrends({ transactions: txs }).find((m) => m.monthKey === "2026-11").consumptionExpense, 10_000_000);

  const insights = computeStructuredWealthInsights({ transactions: txs, categories: cats, selectedMonth: "2026-12", referenceDate: ref });
  assert.equal(insights[0].id, "savings-early");

  // Effective compounding: 100M at 10% effective annual with 0 added reaches 110M in 12 months (not 11 mo from nominal r/12)
  const sim = simulateImpulsePurchase({
    purchaseAmount: 1_000_000,
    currentNetWealth: 101_000_000,
    targetNetWealth: 110_000_000,
    monthlyContribution: 0,
    annualReturnPct: 10
  });
  assert.equal(sim.afterMonths, 12);
});

test("deduplicator guards Bibit MF, isolates WALLET family, skips domestic fxMismatch, and sums EXCLUDED_CC", () => {
  const dup = annotateDuplicates(
    [{ date: Date.parse("2026-12-10T12:00:00+07:00"), type: 1, amount: 2_000_000, desc: "Withdraw RDN Stockbit", source: "BCA Import", is_rdn_withdraw: true }],
    [{ _id: 77, date: Date.parse("2026-12-10T12:00:00+07:00"), type: 1, id_category: 6, amount: 2_000_000, desc: "Pencairan Reksa Dana Bibit ke RDN", source: "normal" }]
  );
  assert.equal(dup[0].matchedExisting, null);

  const walletDup = annotateDuplicates(
    [{ date: Date.parse("2026-12-10T12:00:00+07:00"), type: 0, amount: 50_000, desc: "KOPI KENANGAN", source: "BCA Import" }],
    [{ _id: 88, date: Date.parse("2026-12-10T12:00:00+07:00"), type: 0, amount: 50_000, desc: "KOPI KENANGAN", source: "SeaBank" }]
  );
  assert.equal(walletDup[0].dupStatus, "NEW");

  const audit = buildMonthlyClosingAudit({
    annotatedRows: [
      { dupStatus: "NEW", date: Date.parse("2026-12-10T12:00:00+07:00"), type: 0, amount: 26_000, desc: "QRIS KOPI KENANGAN", ref_no: "R2" },
      { dupStatus: "EXCLUDED_CC", date: Date.parse("2026-12-11T12:00:00+07:00"), type: 0, amount: 1_500_000, desc: "PEMBAYARAN - MYBCA" }
    ],
    existingTransactions: [{ _id: 9, date: Date.parse("2026-12-08T12:00:00+07:00"), type: 0, amount: 25_000, desc: "KOPI KENANGAN", source: "normal" }],
    statementType: "BCA_DEBIT",
    reconciliation: { statementYm: "2026-12", expectedCrTotal: 0, expectedDbTotal: 1_525_000, excludedCcTotal: 0 },
    getSourceCodeFn: () => "RK"
  });
  assert.equal(audit.fxMismatches.length, 0);
  assert.equal(audit.balanceCheck.ccPayPdf, 1_500_000);
});

test("bcaRegexParser keeps TOKO BUNGA as debit and maps CC fees to #27", () => {
  const parsed = parseBcaStatementDetailed("PERIODE: DESEMBER 2026\n05/12 KARTU DEBIT 150,000.00\nTOKO BUNGA MAWAR\n");
  assert.equal(parsed.rows[0]?.type, 0);
  assert.equal(suggestInitialCategory("IURAN TAHUNAN KARTU KREDIT BCA", 0), 27);
  assert.equal(suggestInitialCategory("PEMBAYARAN KARTU KREDIT BCA", 0), 46);
});

test("tradingDeskEdge handles zero healthy brains and tradingLaws aligns EV to 50/50 split", () => {
  const emptyAgg = aggregateJudgeViewsLocal([{ brain: "gemini", ok: false, error: "429" }], false, {}, []);
  assert.equal(emptyAgg.judge, null);
  assert.equal(emptyAgg.activeBrains.length, 0);

  const metrics = {
    last_close: 1000,
    atr14: 40,
    avg_volume_20d: 10_000_000,
    avg_turnover_rp: 10_000_000_000,
    date: "2026-12-29"
  };
  const sizing = computeIdxSizing({
    verdict: { entry: 1000, stop: 900, target_2: 1200 },
    metrics,
    capital: 50_000_000
  });
  // t1 = 1100 (1R), t2 = 1200 (2R) => 50/50 avgWinR = 1.5R; 35/65 would be 1.65R
  // p_win = 0.45 => pUsed = 0.43; costR = (1000*0.004 + 4)/100 = 0.08R
  // 50/50 EV = 0.43*1.5 - 0.57 - 0.08 = -0.005R (fail), whereas 35/65 EV = +0.0595R (pass!)
  const res = evaluateIdxDeskLaws({
    judgeVerdict: {
      decision: "long",
      p_win: 0.45,
      thesis: "Breakout valid.",
      edge: "Momentum volume.",
      other_side: "Profit takers.",
      invalidation: "Tutup bawah 900."
    },
    strategistPlan: { direction: "long" },
    committeeText: "Bull vs Bear risiko koreksi",
    metrics,
    sizing,
    capital: 50_000_000,
    today: new Date("2026-12-29T17:00:00+07:00")
  });
  const evLaw = res.results.find((r) => r.id === "ev");
  assert.equal(evLaw.status, "fail");
  assert.equal(res.numbers.evR, -0.01);
});

test("formatters & stockbitSoaParser support SBN tenor suffixes and newest mfSheetRows timestamp", () => {
  assert.equal(isBondSymbol("ORI025T3"), true);
  assert.equal(isBondSymbol("SR020T5"), true);

  const soa = parseStockbitSoaDeterministic(
    [
      "PT STOCKBIT SEKURITAS DIGITAL",
      "Date : 01/12/2026 - 31/12/2026",
      "Equity NAB : 10,000,000",
      "PORTFOLIO STATEMENT",
      "FR Bonds",
      "ORI025T3  INDONESIA  10  100.00  101.00  10,000,000  10,100,000  100,000  1.00"
    ].join("\n")
  );
  assert.equal(soa?.portfolioRows[0]?.symbol, "OBL:ORI025T3");

  const summary = computePeriodPortfolioSummary(
    [],
    "2026-12",
    [
      { period_str: "Desember 2026", name: "RDPU Test", unit: 100, avg_price: 1000, current_price: 1000, invested: 100_000, market_value: 100_000, timestamp: 1000 },
      { period_str: "Desember 2026", name: "RDPU Test", unit: 150, avg_price: 1000, current_price: 1100, invested: 150_000, market_value: 165_000, timestamp: 2000 }
    ]
  );
  assert.equal(summary.mfHoldings.length, 1);
  assert.equal(summary.mfHoldings[0].market_value, 165_000);
});
