import test from "node:test";
import assert from "node:assert/strict";
import { parseNumberLoose, computePeriodPortfolioSummary } from "./formatters.js";
import { computeLiveCashState } from "./liveCashEngine.js";
import { computeMonthlyXirrSeries, normalizeStockTransactions } from "./portfolioAnalytics.js";
import { parseBcaStatementDetailed } from "./bcaRegexParser.js";

test("parseNumberLoose handles multi-dot Indonesian thousands without breaking decimals", () => {
  assert.equal(parseNumberLoose("1.500.000"), 1500000);
  assert.equal(parseNumberLoose("1901.231"), 1901.231);
  assert.equal(parseNumberLoose("101.25"), 101.25);
  assert.equal(parseNumberLoose("Rp 2.750.000,50"), 2750000.5);
});

test("computePeriodPortfolioSummary carries forward mutualFunds from mfByPeriod", () => {
  const stockPortfolio = [
    {
      period_str: "November 2026",
      symbol: "BBCA",
      asset_class: "STOCK",
      qty: 1000,
      avg_price: 9000,
      last_price: 9500,
      buy_value: 9000000,
      market_value: 9500000
    }
  ];
  const mutualFunds = [
    {
      period_str: "Oktober 2026",
      name: "Sucorinvest Money Market Fund",
      unit: 10000,
      avg_price: 1800,
      current_price: 1850,
      invested: 18000000,
      market_value: 18500000
    }
  ];

  const summary = computePeriodPortfolioSummary(stockPortfolio, "November 2026", mutualFunds);
  assert.equal(summary.mfHoldings.length, 1);
  assert.equal(summary.mfHoldings[0].symbol, "Sucorinvest Money Market Fund");
  assert.equal(summary.mfAset, 18500000);
  assert.equal(summary.stockAset, 9500000);
});

test("computeLiveCashState credits Cash RDN on Jual Obligasi", () => {
  const anchorMs = new Date("2026-11-01T12:00:00+07:00").getTime();
  const state = computeLiveCashState({
    cashAnchors: {
      RDN: { anchor_date_ms: anchorMs, anchor_amount: 1_000_000 }
    },
    stockTransactions: [
      {
        date_str: "10/11/2026",
        category: "Jual Obligasi",
        description: "SELL FR0100 100 @ 101.5%",
        amount: 5_000_000
      }
    ]
  });
  assert.equal(state.effectiveCashPosition.cash_rdn, 6_000_000);
});

test("computeMonthlyXirrSeries preserves deltaModal when period has DIVIDEND in STOCKBIT_CASHFLOW", () => {
  const periods = [
    { key: "2026-10", label: "Okt 2026", timestamp: new Date("2026-10-01T00:00:00+07:00").getTime() },
    { key: "2026-11", label: "Nov 2026", timestamp: new Date("2026-11-01T00:00:00+07:00").getTime() }
  ];
  const stockPortfolio = [
    {
      period_str: "Oktober 2026",
      symbol: "BBCA",
      asset_class: "STOCK",
      qty: 1000,
      buy_value: 10_000_000,
      market_value: 10_500_000
    },
    {
      period_str: "November 2026",
      symbol: "BBCA",
      asset_class: "STOCK",
      qty: 2000,
      buy_value: 20_000_000,
      market_value: 21_500_000
    }
  ];
  const stockbitCashflow = [
    {
      period_str: "November 2026",
      date_str: "15/11/2026",
      timestamp: new Date("2026-11-15T12:00:00+07:00").getTime(),
      category: "DIVIDEND",
      amount: 300_000
    }
  ];

  const series = computeMonthlyXirrSeries({
    periods,
    stockPortfolio,
    stockbitCashflow,
    normalizedEvents: normalizeStockTransactions([])
  });
  assert.equal(series.values.length, 2);
  assert.ok(series.values[1] !== null && Number.isFinite(series.values[1]));
  // With 10M->20M modal injection + 300k div + 1.5M gain (~1.8M on ~15M avg over 2 mo), XIRR should be positive & realistic (not > 200% outlier from missing -10M deltaModal)
  assert.ok(series.values[1] > 0 && series.values[1] < 200);
});

test("parseBcaStatementDetailed forwards accountSettings for RDN account detection", () => {
  const sampleStatement = `
PERIODE : NOVEMBER 2026
05/11  TRSF E-BANKING DB  5,000,000.00  20,000,000.00
4994633351
`;
  const parsed = parseBcaStatementDetailed(sampleStatement, {
    rdn_account_no: "4994633351",
    owner_name: "Rifqi Hasperi"
  });
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].desc, "Deposit RDN Stockbit");
  assert.equal(parsed.rows[0].id_category, 42);
});
