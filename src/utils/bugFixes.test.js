import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  parseNumberLoose,
  formatGroupedNumber,
  parseGroupedNumberInput,
  computePeriodPortfolioSummary,
  getMonthKey,
  getCanonicalPeriodKey
} from "./formatters.js";
import { computeLiveCashState, getTxSourceBadge, isRdnOnlyTx, isInternalRdnWithdrawTx } from "./liveCashEngine.js";
import { annotateDuplicates, buildMonthlyClosingAudit } from "./deduplicator.js";
import { computeMonthlyXirrSeries, normalizeStockTransactions, computeNetWealthHistorySeries, buildBehavioralAndAttributionAudit } from "./portfolioAnalytics.js";
import { parseBcaStatementDetailed } from "./bcaRegexParser.js";
import { parseStockbitSoaDeterministic, parseStockbitTaxReportDeterministic, crossCheckTaxReportDividends } from "./stockbitSoaParser.js";
import { parseBibitSoaDeterministic } from "./bibitSoaParser.js";
import {
  computeIdxSizing,
  computeExistingPositionAudit,
  evaluateMorningPortfolioGuard,
  shouldAutoShowMorningGuard
} from "./tradingLaws.js";
import { normalizeBudgets } from "./budgetAnalytics.js";
import { buildMonthlyRecapData, downloadMonthlyRecapPdf } from "./monthlyRecapPdf.js";
import { buildDemoDataset } from "./demoDataset.js";
import { computeDailyNetWorthSeries } from "./dailyNetWorth.js";
import { resolveOwnerVariant, getOwnerFirstName, inferAdvisorIdFromTag, resolveAiMessageSpeakerId } from "./advisorCast.js";
import {
  buildStrategistPromptAndSchema,
  buildJudgePromptAndSchema,
  aggregateJudgeViewsLocal
} from "./tradingDeskEdge.js";
import {
  kirimPesanKeAgen,
  parseBcaStatementWithAI,
  parseInvestmentSoaWithAI
} from "../services/aiAgent.js";

test("parseNumberLoose handles multi-dot Indonesian thousands without breaking decimals", () => {
  assert.equal(parseNumberLoose("1.500.000"), 1500000);
  assert.equal(parseNumberLoose("1901.231"), 1901.231);
  assert.equal(parseNumberLoose("101.25"), 101.25);
  assert.equal(parseNumberLoose("Rp 2.750.000,50"), 2750000.5);
});

test("formatGroupedNumber & parseGroupedNumberInput format Indonesian thousand dots and parse edits cleanly", () => {
  assert.equal(formatGroupedNumber(1500000), "1.500.000");
  assert.equal(formatGroupedNumber(8500), "8.500");
  assert.equal(formatGroupedNumber(85000.5), "85.000,50");
  assert.equal(formatGroupedNumber("", { allowEmpty: true }), "");
  assert.equal(parseGroupedNumberInput("1.500.000"), 1500000);
  assert.equal(parseGroupedNumberInput("8.500"), 8500);
  assert.equal(parseGroupedNumberInput("85.000,50"), 85000.5);
  assert.equal(parseGroupedNumberInput("5,3"), 5.3);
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

test("liveCashEngine separates Stockbit Withdrawal (RK -> BCA) from RDN-only rows", () => {
  const anchorMs = new Date("2026-11-01T12:00:00+07:00").getTime();
  const wdTx = {
    date: new Date("2026-11-10T10:00:00+07:00").getTime(),
    type: 1,
    amount: 2_000_000,
    source: "Stockbit Withdrawal",
    ref_no: "SB_WD_12345"
  };
  const rdnOnlyTx = {
    date: new Date("2026-11-11T10:00:00+07:00").getTime(),
    type: 1,
    amount: 500_000,
    source: "Stockbit RDN",
    ref_no: "DIV_999"
  };

  assert.equal(getTxSourceBadge(wdTx).code, "RK");
  assert.equal(isRdnOnlyTx(wdTx), false);
  assert.equal(getTxSourceBadge(rdnOnlyTx).code, "RDN");
  assert.equal(isRdnOnlyTx(rdnOnlyTx), true);

  const cash = computeLiveCashState({
    cashAnchors: { BCA: { anchor_date_ms: anchorMs, anchor_amount: 10_000_000 } },
    transactions: [wdTx, rdnOnlyTx]
  });
  // Only Stockbit Withdrawal (+2jt) hits BCA; RDN-only dividend (+500rb) does NOT corrupt BCA
  assert.equal(cash.effectiveCashPosition.saldo_bca, 12_000_000);
});

test("WIB timezone helpers classify 00:30 WIB on 1st of month identically regardless of host TZ", () => {
  const wibMidnightPlus30 = new Date("2026-12-01T00:30:00+07:00").getTime();
  assert.equal(getMonthKey(wibMidnightPlus30), "2026-12");
  assert.equal(getCanonicalPeriodKey("Desember 2026"), "2026-12");
});

test("parseBcaStatementDetailed defaults non-CR table rows (e.g. BIAYA ADM) to debit type 0", () => {
  const sample = `
PERIODE : DESEMBER 2026
TANGGAL   KETERANGAN             MUTASI          SALDO
01/12     BIAYA ADM              15,000.00
`;
  const parsed = parseBcaStatementDetailed(sample);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].type, 0);
  assert.equal(parsed.rows[0].amount, 15000);
});

test("parseStockbitSoaDeterministic keeps exact FR bond units and parses .00 decimals", () => {
  const sample = `
PT. STOCKBIT SEKURITAS DIGITAL
Date : 01/11/2026 - 30/11/2026
Cash Investor : 1,000,000.00
Equity NAB : 25,000,000.00
05/11/2026 07/11/2026 D 123456 Dividend BBCA 1,000 @ 50.00 Tax 0% 0 50,000.00
PORTFOLIO STATEMENT
FR Bonds
FR0100 OBLIGASI NEGARA REPUBLIK INDONESIA 100 101.20 102.50 10,120,000.00 10,250,000.00 130,000.00 1.28
`;
  const soa = parseStockbitSoaDeterministic(sample, "November 2026");
  assert.ok(soa);
  assert.equal(soa.transactionRows.length, 1);
  assert.equal(soa.transactionRows[0].amount, 50000);
  const bond = soa.portfolioRows.find((r) => r.symbol === "OBL:FR0100");
  assert.ok(bond);
  assert.equal(bond.qty, 100);
});

test("parseBibitSoaDeterministic extracts SBN not duplicated in Stockbit", () => {
  const bibitText = `
PT BIBIT TUMBUH BERSAMA
Statement of Account November 2026
Mutual Fund - IDR
Sucorinvest Money Market 1,000.0000 1,800.00 1,850.00 1,800,000 1,850,000
Total Rp 1,850,000
SBN
ORI025 Fixed Rate 10 100 100 10,000,000 10,000,000
FR0100 Indo Bond 100 101.20 102.50 10,120,000 10,250,000
Total Rp 20,250,000
`;
  const existing = [
    { period_str: "November 2026", symbol: "OBL:FR0100", asset_class: "BOND", qty: 100, market_value: 10_250_000 }
  ];
  const bibit = parseBibitSoaDeterministic(bibitText, "November 2026", existing);
  assert.ok(bibit);
  assert.ok(bibit.portfolioRows.some((r) => r.symbol === "RD:Sucorinvest Money Market"));
  assert.ok(bibit.portfolioRows.some((r) => r.symbol === "OBL:ORI025"));
  assert.ok(!bibit.portfolioRows.some((r) => r.symbol === "OBL:FR0100"));
});

test("computeNetWealthHistorySeries accounts for realized P&L retained in RDN cash", () => {
  const periods = [
    { key: "2026-10", label: "Okt 2026", timestamp: new Date("2026-10-01T00:00:00+07:00").getTime() },
    { key: "2026-11", label: "Nov 2026", timestamp: new Date("2026-11-01T00:00:00+07:00").getTime() }
  ];
  const stockPortfolio = [
    { period_str: "Oktober 2026", symbol: "BBCA", asset_class: "STOCK", qty: 1000, avg_price: 9000, last_price: 10000, buy_value: 9_000_000, market_value: 10_000_000 },
    { period_str: "November 2026", symbol: "ASII", asset_class: "STOCK", qty: 1000, avg_price: 5000, last_price: 5000, buy_value: 5_000_000, market_value: 5_000_000 }
  ];
  const stockTransactions = [
    { period_str: "November 2026", date_str: "10/11/2026", category: "Jual", description: "Jual saham BBCA — 1,000 lembar @ Rp 11,000 (TC Ref: 10001)", amount: 11_000_000 },
    { period_str: "November 2026", date_str: "15/11/2026", category: "Beli", description: "Beli saham ASII — 1,000 lembar @ Rp 5,000 (TC Ref: 10002)", amount: 5_000_000 }
  ];
  const normalizedEvents = normalizeStockTransactions(stockTransactions);
  const behaviorAudit = buildBehavioralAndAttributionAudit({ stockPortfolio, mutualFunds: [], normalizedEvents });
  // Suppose current cash (BCA 0 + RDN 6M from 11M sale - 5M buy) = 6M. In Okt 2026 before sale/buy, cash was 0.
  const nw = computeNetWealthHistorySeries({
    periods,
    stockPortfolio,
    transactions: [],
    cashPosition: { saldo_bca: 0, cash_rdn: 6_000_000, tagihan_cc: 0 },
    stockTransactions,
    behaviorAudit
  });
  assert.equal(nw.cashSeries[1], 6_000_000);
  assert.equal(nw.cashSeries[0], 0);
});

test("IDX sizing & add lots are capped by available Cash RDN and normalizeBudgets skips #42", () => {
  const sizing = computeIdxSizing({
    verdict: { entry: 9000, stop: 8500, target_2: 10500 },
    metrics: { last_close: 9000, atr14: 250 },
    capital: 100_000_000,
    cashRdn: 2_000_000
  });
  assert.equal(sizing.lots, 2); // 2 lot * 100 * 9000 = 1.8jt <= 2jt RDN
  assert.equal(sizing.cashCapped, true);

  const audit = computeExistingPositionAudit({
    existingHolding: { symbol: "BBCA", qty: 500, avg_price: 9000, last_price: 9000 },
    verdict: { trailing_stop: 8500, add_price: 9000, target_1: 9500, target_2: 10500 },
    metrics: { last_close: 9000, atr14: 250 },
    capital: 100_000_000,
    cashRdn: 1_000_000
  });
  assert.equal(audit.safeAddLots, 1);
  assert.equal(audit.cashCapped, true);

  const clean = normalizeBudgets([
    { id_category: 42, budget_amount: 5_000_000 },
    { id_category: 25, budget_amount: 2_000_000 }
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].id_category, 25);
});

test("GmailBca_AutoSync treats BCA Credit Card Reversal/Void notifications as failed transactions and cancels unverified match", () => {
  const gsPath = path.resolve(process.cwd(), "backend/GmailBca_AutoSync.gs");
  const gsCode = fs.readFileSync(gsPath, "utf8");
  const ctx = {
    console,
    Utilities: { formatDate: () => "" },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) }
  };
  const exported = vm.runInNewContext(
    `${gsCode}\n({ CONFIG_CC, isBcaCcVoidReversalNotification_, findMatchingPendingVoidIndex_, findMatchingVoidTarget_, parseMoneyToIdr_, parseIndoCcDateTime_, cleanBankDescription_ })`,
    ctx
  );

  assert.match(exported.CONFIG_CC.GMAIL_QUERY, /Credit Card Reversal\/Void Transaction Notification/);

  const sampleBody = `Yth. Pemegang Kartu Kredit BCA,

Kami informasikan adanya transaksi reversal/void:

Nomor Customer\t:\t0000000021999349
Nomor Kartu\t:\t472647XXXX9409
Merchant / ATM\t:\tGoPayID
Jenis Transaksi\t:\tE-COMMERCE
Pada Tanggal\t:\t14-12-2026 07:44:24 WIB
Sejumlah\t:\tRp8.500,00`;

  assert.equal(
    exported.isBcaCcVoidReversalNotification_(
      "Credit Card Reversal/Void Transaction Notification",
      sampleBody,
      "E-COMMERCE",
      "GoPayID"
    ),
    true
  );

  assert.equal(
    exported.isBcaCcVoidReversalNotification_(
      "Credit Card Transaction Notification",
      "Terima kasih telah bertransaksi menggunakan Kartu Kredit BCA:\nMerchant / ATM : GoPayID",
      "E-COMMERCE",
      "GoPayID"
    ),
    false
  );

  const voidMs = exported.parseIndoCcDateTime_("14-12-2026 07:44:24 WIB", new Date());
  const parsedAmt = exported.parseMoneyToIdr_("Rp8.500,00", {}, sampleBody);
  assert.equal(parsedAmt.amountIdr, 8500);

  const cleanDesc = exported.cleanBankDescription_("GoPayID");
  const pendingRows = [
    [101, 15, "gopayid", 0, voidMs - 30000, 8500, "credit_card", "UNVERIFIED", "-", "CC_9409_20261214074354_8500_GOPAYID", ""]
  ];
  assert.equal(
    exported.findMatchingPendingVoidIndex_(pendingRows, {
      dateMs: voidMs,
      amountIdr: 8500,
      desc: cleanDesc,
      cardLast4: "9409"
    }),
    0
  );

  const existing = [
    { _id: 50, date: voidMs - 60000, amount: 8500, type: 0, desc: "gopayid", source: "credit_card", validationStatus: "VERIFIED", refNo: "CC_9409_VER" },
    { _id: 51, date: voidMs - 45000, amount: 8500, type: 0, desc: "gopayid", source: "credit_card", validationStatus: "UNVERIFIED", refNo: "CC_9409_UNV" }
  ];
  const target = exported.findMatchingVoidTarget_(existing, {
    dateMs: voidMs,
    amountIdr: 8500,
    desc: cleanDesc,
    cardLast4: "9409"
  }, new Set(), new Set());
  assert.equal(target?._id, 51);
});

test("parseStockbitTaxReportDeterministic extracts 2024 & 2025 Tax Report dividends accurately and avoids email/SOA double counting", () => {
  const tax2024 = `PT STOCKBIT SEKURITAS DIGITAL
Tax Report
Tanggal 31 Desember 2024
Dividen Tunai Rp744,290
Dividend History
Cash Dividend
Payment Date Symbol Quantity (shares) Dividend Amount Tax(%) Tax (Rp) Net Dividend (Rp)
31/10/2024 ASII 200 98 19,600 0.00% 0 19,600
20/11/2024 SIDO 1,200 18 21,600 0.00% 0 21,600
06/12/2024 ADRO 500 1358.18 679,090 0.00% 0 679,090
27/12/2024 NELY 1,600 15 24,000 0.00% 0 24,000
TOTAL 0 744,290
Stock Dividend`;

  const tax2025 = `PT STOCKBIT SEKURITAS DIGITAL
Tax Report
Tanggal 31 Desember 2025
Dividen Tunai Rp2,689,323
Dividend History
Cash Dividend
15/01/2025 ADRO 700 106.84 74,788 0.00% 0 74,788
23/04/2025 BMRI 1,400 466.18 652,658 0.00% 0 652,658
20/05/2025 DMAS 10,000 29 290,000 0.00% 0 290,000
26/05/2025 SIDO 3,600 21 75,600 0.00% 0 75,600
05/06/2025 ASII 600 308 184,800 0.00% 0 184,800
24/06/2025 NELY 4,800 10 48,000 0.00% 0 48,000
26/06/2025 ADRO 3,300 166.69 550,077 0.00% 0 550,077
26/06/2025 MPMX 2,000 120 240,000 0.00% 0 240,000
17/07/2025 PBSA 7,000 55 385,000 0.00% 0 385,000
31/10/2025 ASII 800 98 78,400 0.00% 0 78,400
20/11/2025 SIDO 5,000 22 110,000 0.00% 0 110,000
TOTAL 0 2,689,323`;

  const p24 = parseStockbitTaxReportDeterministic(tax2024);
  const p25 = parseStockbitTaxReportDeterministic(tax2025);
  assert.ok(p24 && p25);
  assert.equal(p24.taxDividends.length, 4);
  assert.equal(p24.extractedDivTotal, 744290);
  assert.equal(p25.taxDividends.length, 11);
  assert.equal(p25.extractedDivTotal, 2689323);

  // Verify Email + SOA Ref + Tax Report Ref rows on overlapping date/ticker are deduplicated cleanly
  const norm = normalizeStockTransactions([
    { period_str: "Januari 2025", date_str: "15/01/2025", category: "Dividen", description: "Dividend ADRO — 700 lembar @ Rp 106.84 (Dividen Email)", amount: 74788 },
    { period_str: "Januari 2025", date_str: "15/01/2025", category: "Dividen", description: "Dividend ADRO 700 @ 106.84 Tax 0% (SOA Ref: 998877)", amount: 74788 },
    ...p24.transactionRows,
    ...p25.transactionRows
  ]);
  assert.equal(norm.dividends.length, 15);
  const sumTotal = norm.dividends.reduce((a, b) => a + b.amount, 0);
  assert.equal(sumTotal, 744290 + 2689323);

  const audit = buildBehavioralAndAttributionAudit({ stockPortfolio: [], mutualFunds: [], normalizedEvents: norm });
  assert.equal(audit.totalDividends, 3433613);
  assert.deepEqual(audit.dividendsByYear, [
    { year: "2024", totalRp: 744290, count: 4 },
    { year: "2025", totalRp: 2689323, count: 11 }
  ]);

  const ck25 = crossCheckTaxReportDividends(p25, norm.dividends);
  assert.equal(ck25.deltaRp, 0);
  assert.equal(ck25.missingCount, 0);
});

test("Code.gs AI daily review HMAC signature validates branches, rejects expiry/tampering, and escapes HTML", () => {
  const gsPath = path.resolve(process.cwd(), "backend/Code.gs");
  const gsCode = fs.readFileSync(gsPath, "utf8");
  const ctx = {
    console,
    Utilities: {
      computeHmacSha256Signature: (msg, sec) => crypto.createHmac("sha256", sec).update(msg).digest(),
      base64EncodeWebSafe: (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_")
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) }
  };
  const exported = vm.runInNewContext(
    `${gsCode}\n({ computeAiReviewSignature_, verifyAiReviewSignature_, escapeHtmlText_ })`,
    ctx
  );

  const secret = "test_secret_123";
  const now = 1_797_000_000_000;
  const futureExp = now + 86_400_000;
  const sig = exported.computeAiReviewSignature_("ai/daily-2026-12-14", futureExp, secret);

  assert.equal(exported.verifyAiReviewSignature_("ai/daily-2026-12-14", futureExp, sig, secret, now).ok, true);
  assert.equal(exported.verifyAiReviewSignature_("ai/daily-2026-12-14", futureExp, `${sig}x`, secret, now).code, "INVALID_SIGNATURE");
  assert.equal(exported.verifyAiReviewSignature_("ai/daily-2026-12-14", now - 1000, sig, secret, now).code, "EXPIRED");
  assert.equal(exported.verifyAiReviewSignature_("main", futureExp, sig, secret, now).code, "INVALID_BRANCH");
  assert.equal(exported.escapeHtmlText_("<script>alert('x')</script>"), "&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;");
});

test("evaluateMorningPortfolioGuard catches drawdown, computes recovery math & liquid cash, and ignores thin RDN if BCA + PnL healthy", () => {
  const wib0915 = new Date("2026-12-16T02:15:00.000Z"); // 09:15 WIB
  const guard = evaluateMorningPortfolioGuard({
    stockHoldings: [
      { symbol: "BMRI", qty: 1000, avg_price: 5000, last_price: 4200, buy_value: 5_000_000, market_value: 4_200_000 }, // -16%
      { symbol: "BBCA", qty: 500, avg_price: 9500, last_price: 9600, buy_value: 4_750_000, market_value: 4_800_000 }, // +1.05%
      { symbol: "FR0100", qty: 10000, avg_price: 100, last_price: 85, buy_value: 1_000_000, market_value: 850_000 } // bond ignored
    ],
    cashRdn: 100_000,
    cashBca: 3_000_000,
    lossThresholdPct: 10,
    nowDate: wib0915
  });

  assert.equal(guard.wibClock.isMorningWindow, true);
  assert.equal(guard.alerts.length, 1);
  assert.equal(guard.alerts[0].symbol, "BMRI");
  assert.equal(guard.alerts[0].pnlPct, -16);
  assert.equal(guard.alerts[0].action, "EXIT"); // -16% <= -15% threshold
  assert.equal(Math.round(guard.alerts[0].recoveryNeededPct), 19); // -16% -> +19.05%
  assert.equal(guard.alerts[0].freedCashRp, 4_200_000);
  assert.equal(guard.alerts[0].projectedTotalLiquidRp, 7_300_000);

  // Healthy equities + positive BCA cash -> no false alarm even when cashRdn is small
  const healthy = evaluateMorningPortfolioGuard({
    stockHoldings: [
      { symbol: "BBCA", qty: 500, avg_price: 9500, last_price: 9600, buy_value: 4_750_000, market_value: 4_800_000 }
    ],
    cashRdn: 50_000,
    cashBca: 2_500_000,
    lossThresholdPct: 10,
    nowDate: wib0915
  });
  assert.equal(healthy.hasAlerts, false);
  assert.equal(healthy.alerts.length, 0);
});

test("shouldAutoShowMorningGuard triggers at least twice in 06:00-10:00 WIB window when dismissed without completing", () => {
  const preMarket = new Date("2026-12-16T00:30:00.000Z"); // 07:30 WIB
  const marketOpen = new Date("2026-12-16T02:05:00.000Z"); // 09:05 WIB
  const midday = new Date("2026-12-16T04:00:00.000Z"); // 11:00 WIB

  // 1st show at 07:30 WIB
  assert.equal(shouldAutoShowMorningGuard(null, preMarket, true), true);
  const afterFirst = {
    dateKey: "2026-12-16",
    showCount: 1,
    lastShownMs: preMarket.getTime(),
    completedToday: false
  };
  // 2nd show triggers automatically at 09:05 WIB market open
  assert.equal(shouldAutoShowMorningGuard(afterFirst, marketOpen, true), true);
  const afterSecond = {
    dateKey: "2026-12-16",
    showCount: 2,
    lastShownMs: marketOpen.getTime(),
    completedToday: false
  };
  assert.equal(shouldAutoShowMorningGuard(afterSecond, new Date("2026-12-16T02:45:00.000Z"), true), false);
  // Outside morning window (11:00 WIB) -> false
  assert.equal(shouldAutoShowMorningGuard(null, midday, true), false);
  // Explicitly completed today -> false
  assert.equal(
    shouldAutoShowMorningGuard({ ...afterFirst, completedToday: true }, marketOpen, true),
    false
  );
});

test("monthlyRecapPdf compiles clean white-background single-page Wealth Recap PDF without throwing", () => {
  const demo = buildDemoDataset(new Date("2026-12-15T12:00:00+07:00"));
  const recap = buildMonthlyRecapData({
    monthKey: "2026-12",
    transactions: demo.transactions,
    categories: demo.categories,
    cashPosition: demo.cashPosition,
    budgets: demo.monthlyBudgets,
    stockPortfolio: demo.stockPortfolio,
    stockTransactions: demo.stockTransactions,
    stockbitCashflow: demo.stockbitCashflow,
    mutualFunds: demo.mutualFunds
  });

  const { doc, filename } = downloadMonthlyRecapPdf(recap, { save: false });
  assert.equal(filename, "Wealth_Recap_Desember_2026.pdf");
  assert.equal(doc.getNumberOfPages(), 1);
});

test("Demo Mode never invokes external AI APIs (postFn or Firebase Gemini) in chat or AI document parsers", async () => {
  const demo = buildDemoDataset(new Date("2026-12-15T12:00:00+07:00"));
  let postCalls = 0;
  const guardedPostFn = async () => {
    postCalls++;
    throw new Error("Should not call GAS backend in Demo Mode");
  };

  const liveState = {
    transactions: demo.transactions,
    categories: demo.categories,
    cashPosition: demo.cashPosition,
    monthlyBudgets: demo.monthlyBudgets,
    budgetConfig: demo.budgetConfig,
    stockPortfolio: demo.stockPortfolio,
    stockTransactions: demo.stockTransactions,
    stockbitCashflow: demo.stockbitCashflow,
    mutualFunds: demo.mutualFunds,
    accountSettings: demo.settings,
    aiMemory: []
  };

  for (const prov of ["gemini", "deepseek", "nvidia", "zai", "council"]) {
    const res = await kirimPesanKeAgen("cek portofolio & cash gua", liveState, {
      provider: prov,
      postFn: guardedPostFn,
      accountKey: "demo-sandbox",
      geminiServerConfigured: true,
      demoMode: true
    });
    assert.equal(postCalls, 0);
    assert.match(res.replyText, /Mode Demo aktif/);
    assert.equal(res.action, null);
    if (prov === "council") {
      assert.equal(res.council?.agents?.length, 4);
      assert.ok(res.council?.peerCrossChecks?.length >= 1);
    }
  }

  await assert.rejects(
    () => parseBcaStatementWithAI("MUTASI BCA", demo.categories, null, { demoMode: true }),
    /Mode Demo/
  );
  await assert.rejects(
    () => parseInvestmentSoaWithAI("RANDOM NON-STANDARD TEXT", "Desember 2026", [], null, { demoMode: true }),
    /Mode Demo/
  );
});

test("computeLiveCashState supports RDN_WITHDRAW in CASH_TRANSFERS without double-counting legacy rows", () => {
  const anchorMs = new Date("2026-12-01T12:00:00+07:00").getTime();
  const rdnWdTransfer = {
    date_ms: new Date("2026-12-16T10:00:00+07:00").getTime(),
    kind: "RDN_WITHDRAW",
    amount: 3_000_000,
    ref_no: "SB_WD_999"
  };
  const ccPayTransfer = {
    date_ms: new Date("2026-12-16T11:00:00+07:00").getTime(),
    kind: "CC_PAYMENT",
    amount: 3_000_000,
    ref_no: "MYBCA_CC_999"
  };

  const res = computeLiveCashState({
    cashAnchors: {
      BCA: { anchor_date_ms: anchorMs, anchor_amount: 5_000_000 },
      RDN: { anchor_date_ms: anchorMs, anchor_amount: 10_000_000 },
      CC: { anchor_date_ms: anchorMs, anchor_amount: 4_000_000 }
    },
    cashTransfers: [rdnWdTransfer, ccPayTransfer],
    transactions: []
  });

  // BCA: 5jt + 3jt (RDN_WITHDRAW) - 3jt (CC_PAYMENT) = 5jt; RDN: 10jt - 3jt = 7jt; CC: 4jt - 3jt = 1jt
  assert.equal(res.effectiveCashPosition.saldo_bca, 5_000_000);
  assert.equal(res.effectiveCashPosition.cash_rdn, 7_000_000);
  assert.equal(res.effectiveCashPosition.tagihan_cc, 1_000_000);

  // Deduplicate if matching Stockbit Withdrawal still exists in STOCK_TRANSACTIONS and legacy TRANSACT
  const legacyWdTx = {
    _id: 77,
    date: new Date("2026-12-16T10:05:00+07:00").getTime(),
    type: 1,
    id_category: 6,
    desc: "Withdraw RDN Stockbit",
    amount: 3_000_000,
    source: "Stockbit Withdrawal",
    ref_no: "SB_WD_999"
  };
  assert.equal(isInternalRdnWithdrawTx(legacyWdTx), true);
  const resDedup = computeLiveCashState({
    cashAnchors: {
      BCA: { anchor_date_ms: anchorMs, anchor_amount: 5_000_000 },
      RDN: { anchor_date_ms: anchorMs, anchor_amount: 10_000_000 },
      CC: { anchor_date_ms: anchorMs, anchor_amount: 4_000_000 }
    },
    cashTransfers: [rdnWdTransfer, ccPayTransfer],
    transactions: [legacyWdTx],
    stockTransactions: [{ period_str: "Desember 2026", date_str: "16/12/2026", category: "Tarik Dana", description: "Withdraw RDN ke BCA", amount: 3_000_000 }]
  });
  assert.equal(resDedup.effectiveCashPosition.saldo_bca, 5_000_000);
  assert.equal(resDedup.effectiveCashPosition.cash_rdn, 7_000_000);
});

test("bcaRegexParser & deduplicator route RDN withdrawal CR rows to EXCLUDED_RDN_WD while keeping closing balanced", () => {
  const sample = `
PERIODE : DESEMBER 2026
SALDO AWAL : 5,000,000.00
MUTASI CR  : 3,000,000.00 1
MUTASI DB  : 3,000,000.00 1
SALDO AKHIR : 5,000,000.00
TANGGAL   KETERANGAN                                   MUTASI          SALDO
16/12     TRSF E-BANKING CR 4994633351 STOCKBIT        3,000,000.00    8,000,000.00
16/12     PEMBAYARAN - TERIMA KASIH KARTU KREDIT       3,000,000.00 DB 5,000,000.00
`;
  const detailed = parseBcaStatementDetailed(sample, { rdn_account_no: "4994633351" });
  const annotated = annotateDuplicates(detailed.rows, []);

  assert.equal(annotated.length, 2);
  assert.equal(annotated[0].dupStatus, "EXCLUDED_RDN_WD");
  assert.equal(annotated[0].selected, false);
  assert.equal(annotated[1].dupStatus, "EXCLUDED_CC");
  assert.equal(annotated[1].selected, false);

  const audit = buildMonthlyClosingAudit({
    annotatedRows: annotated,
    existingTransactions: [],
    statementType: "BCA_DEBIT",
    reconciliation: detailed.reconciliation,
    getSourceCodeFn: (tx) => getTxSourceBadge(tx).code
  });
  assert.equal(audit.balanceCheck.isBalanced, true);
  assert.equal(audit.balanceCheck.inDiff, 0);
  assert.equal(audit.balanceCheck.outDiff, 0);
  assert.equal(audit.balanceCheck.saldoDiff, 0);
});

test("computeDailyNetWorthSeries tracks daily P&L accurately across stock moves, dividends, RDN withdraw & CC payment", () => {
  const cats = [
    { _id: 25, NAME: "Makan", TYPE: 0 },
    { _id: 6, NAME: "Investasi (Masuk)", TYPE: 1 }
  ];
  const stockPortfolio = [
    {
      period_str: "Desember 2026 (Live)",
      symbol: "PBSA",
      asset_class: "STOCK",
      qty: 10000,
      avg_price: 2000,
      last_price: 6000,
      buy_value: 20_000_000,
      market_value: 60_000_000
    }
  ];
  // Yesterday (2026-12-16): Cash 5,000,000 + Stocks 58,000,000 = 63,000,000
  const netWorthDaily = [
    {
      date_ymd: "2026-12-15",
      total_aset_bersih: 62_500_000,
      cash_bersih: 5_000_000,
      stock_aset: 57_500_000,
      mf_aset: 0,
      bond_aset: 0,
      source: "SNAPSHOT"
    },
    {
      date_ymd: "2026-12-16",
      total_aset_bersih: 63_000_000,
      cash_bersih: 5_000_000,
      stock_aset: 58_000_000,
      mf_aset: 0,
      bond_aset: 0,
      source: "SNAPSHOT"
    }
  ];
  // Today (2026-12-17):
  // - Stocks rose +2,000,000 (58M -> 60M)
  // - Dividend +500,000 entered RDN
  // - Spent -100,000 on Makan
  // - Withdrew 3,000,000 RDN -> BCA & paid CC 3,000,000 (0 net change to Cash Bersih!)
  // Today Cash Bersih = 5,000,000 + 500,000 - 100,000 = 5,400,000
  // Today Net Worth = 5,400,000 + 60,000,000 = 65,400,000 => Daily P&L = +2,400,000 (+3.81%)
  const transactions = [
    {
      _id: 1,
      date: new Date("2026-12-17T10:00:00+07:00").getTime(),
      type: 1,
      id_category: 6,
      desc: "Withdraw RDN Stockbit",
      amount: 3_000_000,
      source: "Stockbit Withdrawal",
      ref_no: "SB_WD_17"
    },
    {
      _id: 2,
      date: new Date("2026-12-17T13:00:00+07:00").getTime(),
      type: 0,
      id_category: 25,
      desc: "Makan Siang",
      amount: 100_000,
      source: "normal"
    }
  ];
  const stockTransactions = [
    {
      period_str: "Desember 2026",
      date_str: "17/12/2026",
      category: "Dividen",
      description: "Dividend PBSA — 10,000 lembar @ Rp 50",
      amount: 500_000
    }
  ];

  const res = computeDailyNetWorthSeries({
    netWorthDaily,
    transactions,
    stockPortfolio,
    stockTransactions,
    cashPosition: { saldo_bca: 4_900_000, cash_rdn: 500_000, tagihan_cc: 0 },
    days: 10,
    todayYmd: "2026-12-17"
  });

  assert.equal(res.rows[0].dateYmd, "2026-12-17");
  assert.equal(res.rows[0].totalAsetBersih, 65_400_000);
  assert.equal(res.rows[0].pnlRp, 2_400_000);
  assert.equal(res.rows[0].stockMarketDelta, 2_000_000);
  assert.equal(res.rows[0].passiveDelta, 500_000);
  assert.equal(res.rows[0].spendDelta, -100_000);
  assert.match(res.rows[0].driverText, /Saham/);
  assert.match(res.rows[0].driverText, /Div\/Kupon/);
  assert.equal(res.rows[1].dateYmd, "2026-12-16");
  assert.equal(res.rows[1].pnlRp, 500_000);
  void cats;
});

test("computeNetWealthHistorySeries builds monthly breakdown from 2024 without double-counting RDN dividends and caps daily view at 90 days", () => {
  const stockPortfolio = [
    { period_str: "Januari 2024", symbol: "BBCA", asset_class: "STOCK", qty: 1000, avg_price: 9000, last_price: 9500, buy_value: 9_000_000, market_value: 9_500_000 },
    { period_str: "Januari 2025", symbol: "BBCA", asset_class: "STOCK", qty: 1000, avg_price: 9000, last_price: 10000, buy_value: 9_000_000, market_value: 10_000_000 },
    { period_str: "Desember 2026 (Live)", symbol: "BBCA", asset_class: "STOCK", qty: 1000, avg_price: 9000, last_price: 11000, buy_value: 9_000_000, market_value: 11_000_000 }
  ];
  const stockTransactions = [
    {
      period_str: "Januari 2025",
      date_str: "15/01/2025",
      category: "Dividen",
      description: "Dividend BBCA — Ref: DIV-1",
      amount: 300_000
    }
  ];
  // Mirrored RDN-only dividend row in TRANSACT + initial Saldo Awal should not distort cashSeries backwards walk
  const transactions = [
    {
      _id: 1,
      date: new Date("2025-01-15T12:00:00+07:00").getTime(),
      type: 1,
      id_category: 5,
      desc: "Dividen BBCA",
      amount: 300_000,
      source: "Stockbit RDN",
      ref_no: "DIV_20250115"
    },
    {
      _id: 2,
      date: new Date("2025-01-20T12:00:00+07:00").getTime(),
      type: 1,
      id_category: 1,
      desc: "Saldo Awal Penyesuaian",
      amount: 5_000_000,
      source: "normal"
    }
  ];

  const monthly = computeNetWealthHistorySeries({
    stockPortfolio,
    transactions,
    cashPosition: { saldo_bca: 1_000_000, cash_rdn: 300_000, tagihan_cc: 0 },
    stockTransactions
  });

  assert.equal(monthly.firstYear, "2024");
  assert.equal(monthly.monthlyRows.length, 3);
  assert.equal(monthly.monthlyRows[0].periodKey, "2026-12");
  assert.equal(monthly.monthlyRows[0].totalAsetBersih, 12_300_000);
  // 2025-01 added 300k RDN dividend once -> cash before 2025-01 was 1.0M
  assert.equal(monthly.cashSeries[1], 1_300_000);
  assert.equal(monthly.cashSeries[0], 1_000_000);
  assert.equal(monthly.sinceStart.label, "Sejak 2024");
  assert.equal(monthly.sinceStart.deltaRp, 1_800_000);

  const dailyCapped = computeDailyNetWorthSeries({
    stockPortfolio,
    cashPosition: { saldo_bca: 1_000_000, cash_rdn: 300_000, tagihan_cc: 0 },
    days: 365,
    todayYmd: "2026-12-17"
  });
  assert.equal(dailyCapped.windowDays, 90);
  assert.equal(dailyCapped.rows.length, 90);
});

test("isInternalRdnWithdrawTx excludes MF/bond redemptions while computeDailyNetWorthSeries balances same-day MF buy/sell & cat #6", () => {
  const mfRedeemTx = {
    _id: 11,
    date: new Date("2026-12-18T14:00:00+07:00").getTime(),
    type: 1,
    id_category: 6,
    desc: "Pencairan Reksa Dana Bibit",
    amount: 500_000,
    source: "RK BCA"
  };
  assert.equal(isInternalRdnWithdrawTx(mfRedeemTx), false);
  assert.equal(
    isInternalRdnWithdrawTx({ type: 1, id_category: 6, desc: "Pencairan Reksa Dana Bibit ke RDN" }),
    false
  );
  assert.equal(
    isInternalRdnWithdrawTx({ type: 1, id_category: 6, desc: "Pencairan SBN SR020" }),
    false
  );
  assert.equal(
    isInternalRdnWithdrawTx({ type: 1, id_category: 6, desc: "Pencairan RDN Stockbit" }),
    true
  );
  assert.equal(
    isInternalRdnWithdrawTx({ type: 1, id_category: 6, desc: "Tarik Dana Stockbit" }),
    true
  );

  // Live cash: Bibit MF redemption credits BCA (+500k) and must NOT subtract from Cash RDN
  const anchorMs = new Date("2026-12-01T12:00:00+07:00").getTime();
  const liveCash = computeLiveCashState({
    cashAnchors: {
      BCA: { anchor_date_ms: anchorMs, anchor_amount: 4_000_000 },
      RDN: { anchor_date_ms: anchorMs, anchor_amount: 500_000 }
    },
    transactions: [mfRedeemTx]
  });
  assert.equal(liveCash.effectiveCashPosition.saldo_bca, 4_500_000);
  assert.equal(liveCash.effectiveCashPosition.cash_rdn, 500_000);

  const mutualFunds = [
    {
      period_str: "Desember 2026",
      name: "RDPU Pasar Uang",
      unit: 1000,
      avg_price: 2000,
      current_price: 2000,
      invested: 2_000_000,
      market_value: 2_000_000
    }
  ];
  // 2026-12-18 (today):
  // - BCA buys MF 200k (cid 42)
  // - RDN buys MF 300k (via RDN)
  // - Sells MF 500k (Jual Reksa Dana) and receives 500k redemption payout to BCA (cid 6)
  // Net cash delta = +500k (investIn) - 200k (BCA buy) - 300k (RDN buy) = 0
  // Net MF delta   = max(200k, 0) + 300k - 500k = 0
  // So yesterday's CASH_EST must stay exact: cash 5M, MF 2M, total 7M; incomeDelta = 0 and no "Masuk" label!
  const transactions = [
    {
      _id: 10,
      date: new Date("2026-12-18T10:00:00+07:00").getTime(),
      type: 0,
      id_category: 42,
      desc: "Top Up Bibit BCA",
      amount: 200_000,
      source: "RK BCA"
    },
    mfRedeemTx
  ];
  const stockTransactions = [
    {
      period_str: "Desember 2026",
      date_str: "18/12/2026",
      category: "Beli Reksa Dana",
      description: "Beli RDPU via RDN",
      amount: 300_000
    },
    {
      period_str: "Desember 2026",
      date_str: "18/12/2026",
      category: "Jual Reksa Dana",
      description: "Jual RDPU Bibit",
      amount: 500_000
    }
  ];

  const res = computeDailyNetWorthSeries({
    transactions,
    mutualFunds,
    stockTransactions,
    cashPosition: { saldo_bca: 4_500_000, cash_rdn: 500_000, tagihan_cc: 0 },
    days: 7,
    todayYmd: "2026-12-18"
  });

  const todayRow = res.rows[0];
  const yestRow = res.rows[1];
  assert.equal(todayRow.dateYmd, "2026-12-18");
  assert.equal(todayRow.totalAsetBersih, 7_000_000);
  assert.equal(todayRow.incomeDelta, 0);
  assert.doesNotMatch(todayRow.driverText, /Masuk/);
  assert.equal(yestRow.dateYmd, "2026-12-17");
  assert.equal(yestRow.cashBersih, 5_000_000);
  assert.equal(yestRow.mfAset, 2_000_000);
  assert.equal(yestRow.totalAsetBersih, 7_000_000);
  assert.equal(todayRow.pnlRp, 0);
});

test("TradingDesk Quad-Brain cross-check excludes self claims, builds SEPAKAT/DIKOREKSI/DIPERDEBATKAN matrix, and detects HTTP 402 billing errors", () => {
  const gsPath = path.resolve(process.cwd(), "backend/TradingDesk_Engine.gs");
  const gsCode = fs.readFileSync(gsPath, "utf8");
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    parseInt,
    parseFloat,
    isFinite
  };
  vm.runInNewContext(gsCode, ctx);

  assert.equal(ctx.tdIsBillingError_("Billing verification failed", 402), true);
  assert.equal(ctx.tdIsBillingError_("billing_not_configured", 400), true);
  assert.equal(ctx.tdIsBillingError_("rate limit exceeded", 429), false);

  const views = [
    {
      brain: "deepseek",
      label: "DeepSeek",
      ok: true,
      plan: {
        direction: "long",
        thesis: "Tren naik di atas SMA50",
        key_findings: ["ROE 21% solid", "Likuiditas tinggi"],
        invalidation: "Break bawah 9000"
      }
    },
    {
      brain: "zai",
      label: "Z.ai",
      ok: true,
      plan: {
        direction: "neutral",
        thesis: "Valuasi mahal dekat resistance",
        key_findings: ["PBV 4.5x premium"],
        invalidation: "IHSG turun bawah SMA200"
      }
    }
  ];

  const catalog = ctx.tdExtractClaimCatalog_(views);
  assert.ok(catalog.some((c) => c.id === "DS-T"));
  assert.ok(catalog.some((c) => c.id === "ZA-1"));

  const zaiPromptBlock = ctx.tdBuildPeerCrossCheckBlock_(catalog, "zai", views, {});
  assert.match(zaiPromptBlock, /\[DS-T\]/);
  assert.match(zaiPromptBlock, /\[DS-1\]/);
  assert.doesNotMatch(zaiPromptBlock, /\[ZA-T\]/);

  const okJudges = [
    {
      brain: "deepseek",
      label: "DeepSeek",
      data: {
        peer_reviews: [
          { target_id: "ZA-T", verdict: "KOREKSI", note: "Valuasi wajar untuk bank besar" },
          { target_id: "DS-T", verdict: "BANTAH", note: "Self review must be ignored" }
        ],
        revised_stance: "TETAP",
        blind_spots: ["Pantau arus asing minggu ini"]
      }
    },
    {
      brain: "zai",
      label: "Z.ai",
      data: {
        peer_reviews: [
          { target_id: "DS-T", verdict: "BANTAH", note: "Volatilitas naik dan IHSG defensif" },
          { target_id: "DS-1", verdict: "SETUJU", note: "ROE sesuai laporan keuangan" }
        ],
        revised_stance: "UBAH",
        blind_spots: ["Risiko ex-dividend"]
      }
    }
  ];

  const matrix = ctx.tdBuildCrossCheckMatrix_(catalog, okJudges);
  const byId = Object.fromEntries(matrix.claims.map((c) => [c.id, c]));
  assert.equal(byId["DS-T"].status, "DIPERDEBATKAN");
  assert.equal(byId["DS-T"].reviews.length, 1); // self review excluded
  assert.equal(byId["DS-1"].status, "SEPAKAT");
  assert.equal(byId["ZA-T"].status, "DIKOREKSI");
  assert.equal(matrix.counts.agreedCount, 1);
  assert.equal(matrix.counts.correctedCount, 1);
  assert.equal(matrix.counts.disputedCount, 1);
  assert.equal(matrix.blindSpots.length, 2);
  assert.equal(matrix.stanceRevisions.length, 2);

  assert.deepEqual(Array.from(ctx.tdBuildGeminiModelList_("")), [
    "gemini-helium",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite"
  ]);
  assert.deepEqual(Array.from(ctx.tdBuildGeminiModelList_("gemini-4-hydrogen")), [
    "gemini-helium",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite"
  ]);
  assert.deepEqual(Array.from(ctx.tdBuildGeminiModelList_("gemini-3.8-flash")), [
    "gemini-helium",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite"
  ]);
  assert.deepEqual(Array.from(ctx.tdBuildGeminiModelList_("gemini-4-neon")), [
    "gemini-4-neon",
    "gemini-helium",
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite"
  ]);
  assert.deepEqual(
    ctx.tdExtractJsonObject_('```json\n{"ok":true,"arr":[1,2,],}\n```'),
    { ok: true, arr: [1, 2] }
  );

  // thinkingLevel medium hanya untuk gemini-helium & gemini-4-hydrogen
  const reqHelium = JSON.parse(
    ctx.tdBuildGeminiFetchRequest_("KEY", "gemini-helium", "hi", null, 0.2).request.payload
  );
  assert.equal(reqHelium.generationConfig.thinkingConfig.thinkingLevel, "medium");
  const reqHydrogen = JSON.parse(
    ctx.tdBuildGeminiFetchRequest_("KEY", "gemini-4-hydrogen", "hi", null, 0.2).request.payload
  );
  assert.equal(reqHydrogen.generationConfig.thinkingConfig.thinkingLevel, "medium");
  const reqFlash = JSON.parse(
    ctx.tdBuildGeminiFetchRequest_("KEY", "gemini-3.8-flash", "hi", null, 0.2).request.payload
  );
  assert.equal(reqFlash.generationConfig.thinkingConfig, undefined);

  // tdActionAggregatePanel_ menggabungkan hasil 2 agen cepat walau agen lain dilewati
  const aggFast = ctx.tdActionAggregatePanel_({
    analysisMode: "new_trade",
    marketMetrics: { last_close: 9000 },
    strategistViews: views,
    judgeViews: [
      {
        brain: "deepseek",
        label: "DeepSeek",
        model: "deepseek-chat",
        ok: true,
        latencyMs: 3200,
        judge: {
          verdict: "GO",
          decision: "long",
          p_win: 0.62,
          entry: 9000,
          stop: 8600,
          target: 9800,
          peer_reviews: [{ target_id: "ZA-T", verdict: "KOREKSI", note: "Momentum kuat" }]
        }
      },
      {
        brain: "zai",
        label: "Z.ai",
        model: "",
        ok: false,
        error: "Lambat (> 4.5s setelah agen cepat siap) — dilewati",
        judge: null
      }
    ]
  });
  assert.equal(aggFast.status, "ok");
  assert.equal(aggFast.data.activeBrains.length, 1);
  assert.equal(aggFast.data.skippedBrains.length, 1);
  assert.equal(aggFast.data.crossCheck.counts.correctedCount, 1);

  // Verify Edge Proxy prompt builders & local aggregator mirror backend cross-check rules
  const edgeStrat = buildStrategistPromptAndSchema({
    symbol: "BBCA",
    marketData: { companyName: "Bank Central Asia", metrics: { date: "2026-12-18", last_close: 9000 } }
  });
  assert.match(edgeStrat.prompt, /IDX:BBCA/);
  const edgeJudge = buildJudgePromptAndSchema({
    symbol: "BBCA",
    marketData: { metrics: { date: "2026-12-18", last_close: 9000, atr14: 180 } },
    strategistViews: views,
    brainId: "zai"
  });
  assert.match(edgeJudge.prompt, /\[DS-T\]/);
  assert.doesNotMatch(edgeJudge.prompt, /\[ZA-T\]/);
  const localAgg = aggregateJudgeViewsLocal(
    [
      {
        brain: "deepseek",
        label: "DeepSeek",
        model: "deepseek-chat",
        ok: true,
        latencyMs: 1200,
        judge: {
          verdict: "GO",
          decision: "long",
          p_win: 0.64,
          entry: 9000,
          stop: 8600,
          target: 9800,
          peer_reviews: [
            { target_id: "ZA-T", verdict: "KOREKSI", note: "Momentum kuat" },
            { target_id: "DS-T", verdict: "BANTAH", note: "Self review ignored" }
          ]
        }
      },
      {
        brain: "zai",
        label: "Z.ai",
        model: "openrouter/free",
        ok: true,
        latencyMs: 1800,
        judge: {
          verdict: "GO",
          decision: "long",
          p_win: 0.58,
          entry: 9100,
          stop: 8500,
          target: 9700,
          peer_reviews: [{ target_id: "DS-1", verdict: "SETUJU", note: "ROE sesuai" }]
        }
      }
    ],
    false,
    { last_close: 9000 },
    views
  );
  assert.equal(localAgg.judge.verdict, "GO");
  assert.equal(localAgg.judge.entry, 9050);
  assert.equal(localAgg.crossCheck.counts.agreedCount, 1);
  assert.equal(localAgg.crossCheck.counts.correctedCount, 1);
  assert.equal(localAgg.crossCheck.counts.disputedCount, 0);
});


test("v3.8.1 computeLiveCashState preserves consecutive-day & same-day same-amount RDN_WITHDRAW & CC_PAYMENT", () => {
  const anchorMs = new Date("2026-11-30T23:59:59+07:00").getTime();
  const transfers = [
    // Dec 16: 1jt WD + 1jt CC
    { date_ms: new Date("2026-12-16T11:04:00+07:00").getTime(), kind: "RDN_WITHDRAW", amount: 1_000_000, ref_no: "SB_WD_46437527" },
    { date_ms: new Date("2026-12-16T11:05:00+07:00").getTime(), kind: "CC_PAYMENT", amount: 1_000_000, ref_no: "9527120261216110450" },
    // Dec 17: ANOTHER 1jt WD + 1jt CC, plus 3jt WD + 3jt CC on the same day!
    { date_ms: new Date("2026-12-17T11:19:00+07:00").getTime(), kind: "RDN_WITHDRAW", amount: 1_000_000, ref_no: "SB_WD_46495565" },
    { date_ms: new Date("2026-12-17T11:19:30+07:00").getTime(), kind: "CC_PAYMENT", amount: 1_000_000, ref_no: "9527120261217111943" },
    { date_ms: new Date("2026-12-17T14:00:00+07:00").getTime(), kind: "RDN_WITHDRAW", amount: 3_000_000, ref_no: "SB_WD_46495599" },
    { date_ms: new Date("2026-12-17T14:01:00+07:00").getTime(), kind: "CC_PAYMENT", amount: 3_000_000, ref_no: "9527120261217140100" },
    // Same-day duplicate amount (another 1jt WD on Dec 17 with distinct ref)
    { date_ms: new Date("2026-12-17T16:00:00+07:00").getTime(), kind: "RDN_WITHDRAW", amount: 1_000_000, ref_no: "SB_WD_46499999" }
  ];

  // Case A: STOCK_TRANSACTIONS mirrors only 2 of the 4 withdrawals (Dec 16 1jt + Dec 17 3jt)
  const stockTxsPartial = [
    { period_str: "Desember 2026", date_str: "16/12/2026", category: "Tarik Dana", description: "Withdraw RDN ke BCA (WD Ref: 46437527)", amount: 1_000_000 },
    { period_str: "Desember 2026", date_str: "17/12/2026", category: "Tarik Dana", description: "Withdraw RDN ke BCA (WD Ref: 46495599)", amount: 3_000_000 }
  ];

  const res = computeLiveCashState({
    cashAnchors: {
      BCA: { anchor_date_ms: anchorMs, anchor_amount: 7_500_000 },
      RDN: { anchor_date_ms: anchorMs, anchor_amount: 10_000_000 },
      CC: { anchor_date_ms: anchorMs, anchor_amount: 14_000_000 }
    },
    cashTransfers: transfers,
    stockTransactions: stockTxsPartial,
    transactions: []
  });

  // Total RDN_WITHDRAW = 1 + 1 + 3 + 1 = 6jt; Total CC_PAYMENT = 1 + 1 + 3 = 5jt
  // BCA: 7.5jt + 6jt - 5jt = 8.5jt
  // RDN: 10jt - 6jt = 4jt (no suppression AND no double-count!)
  // CC: 14jt - 5jt = 9jt
  assert.equal(res.effectiveCashPosition.saldo_bca, 8_500_000);
  assert.equal(res.effectiveCashPosition.cash_rdn, 4_000_000);
  assert.equal(res.effectiveCashPosition.tagihan_cc, 9_000_000);
});


test("v3.9 AdvisorCast resolves Rifqi vs Laura owner variant and AI speaker tags accurately", () => {
  assert.equal(resolveOwnerVariant({ owner_name: "Rifqi Hasperi" }), "rifqi");
  assert.equal(resolveOwnerVariant({ owner_name: "Laura Vida Renata" }), "laura");
  assert.equal(resolveOwnerVariant(null, "https://script.google.com/macros/s/AKfycbyTD2DKe2zZ2_23oFnS8XgVIZJaKWHj4lNOwztdD_oT65cflBUREwPtIJ2eeAunasg98A/exec"), "laura");
  assert.equal(resolveOwnerVariant(null, "https://script.google.com/macros/s/AKfycbyiF7q5xhn0UyPSAvhhxjKen11PBJE9r2nDBJZq09wfVP5X1w9oK-l1GP14qLEBOuaF/exec"), "rifqi");
  assert.equal(getOwnerFirstName({ owner_name: "Laura Vida Renata" }), "Laura");
  assert.equal(getOwnerFirstName({ owner_name: "" }), "Kamu");
  assert.equal(inferAdvisorIdFromTag("Panel 4 AI (DeepSeek + NVIDIA + Gemini + Qwen)"), "council");
  assert.equal(inferAdvisorIdFromTag("DeepSeek · deepseek-chat"), "deepseek");
  assert.equal(inferAdvisorIdFromTag("NVIDIA · nemotron"), "nvidia");
  assert.equal(inferAdvisorIdFromTag("Gemini · gemini-helium"), "gemini");
  assert.equal(inferAdvisorIdFromTag("Qwen · qwen3.8-flash"), "zai");
  assert.equal(inferAdvisorIdFromTag("Z.ai · glm-5.3"), "zai");
  assert.equal(resolveAiMessageSpeakerId({ role: "ai", provider: "system", engineTag: "AI Wealth Advisor" }), "system");
  assert.equal(resolveAiMessageSpeakerId({ role: "ai", provider: "nvidia", engineTag: "NVIDIA (Demo) · Simulasi Lokal (0 API)" }), "nvidia");
  assert.equal(resolveAiMessageSpeakerId({ role: "ai", provider: "zai", engineTag: "Qwen · openrouter/free" }), "zai");
  assert.equal(resolveAiMessageSpeakerId({ role: "ai", provider: "council", engineTag: "DeepSeek + NVIDIA" }), "council");
  assert.equal(resolveAiMessageSpeakerId({ role: "ai", council: { agents: [] }, engineTag: "Custom" }), "council");
  assert.equal(resolveAiMessageSpeakerId({ role: "ai", engineTag: "Gemini · gemini-helium" }), "gemini");
  assert.equal(resolveAiMessageSpeakerId({ role: "ai" }), "system");
});

test("appendTransactions_ reads only _id column for force_insert and returns insertedRows", () => {
  const codePath = path.resolve(process.cwd(), "backend/Code.gs");
  const codeSrc = fs.readFileSync(codePath, "utf8");
  const headers = [
    "_id",
    "id_category",
    "desc",
    "type",
    "date",
    "amount",
    "source",
    "validation_status",
    "forex_info",
    "ref_no",
    "allocation"
  ];
  const existingRows = [
    [101, 25, "Kopi", 0, Date.now() - 86400000, 35000, "BCA / Manual", "MANUAL", "", "", ""],
    [105, 25, "Makan", 0, Date.now() - 3600000, 45000, "BCA / Manual", "MANUAL", "", "", ""]
  ];
  const rangeReads = [];
  const writtenBatches = [];
  const mockSheet = {
    getLastRow: () => 1 + existingRows.length,
    getLastColumn: () => headers.length,
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        rangeReads.push({ row, col, numRows, numCols });
        if (row === 1) return [headers.slice(0, numCols)];
        return existingRows.slice(row - 2, row - 2 + numRows).map((r) => r.slice(col - 1, col - 1 + numCols));
      },
      setValues: (vals) => {
        writtenBatches.push({ row, col, numRows, numCols, vals });
      }
    })
  };
  const mockSs = {
    getSheetByName: (name) => (name === "TRANSACT" ? mockSheet : null)
  };
  const ctx = {
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    Utilities: { formatDate: () => "" }
  };
  const exported = vm.runInNewContext(`${codeSrc}\n({ appendTransactions_ })`, ctx);

  const resFast = exported.appendTransactions_(mockSs, [
    {
      date: 1766390000000,
      type: 0,
      id_category: 25,
      desc: "Nasi Goreng",
      amount: 32000,
      source: "Tunai / Cash",
      allocation: "PARTNER",
      force_insert: true
    }
  ]);

  assert.equal(resFast.status, "ok");
  assert.equal(resFast.inserted, 1);
  assert.equal(resFast.insertedRows.length, 1);
  assert.equal(resFast.insertedRows[0]._id, 106);
  assert.equal(resFast.insertedRows[0].desc, "Nasi Goreng");
  assert.equal(resFast.insertedRows[0].allocation, "PARTNER");
  // Row 2+ read must only read 1 column (_id), not all 11 columns
  const dataReads = rangeReads.filter((r) => r.row >= 2);
  assert.equal(dataReads.length, 1);
  assert.equal(dataReads[0].numCols, 1);
  assert.equal(writtenBatches.length, 1);
  assert.equal(writtenBatches[0].vals[0][0], 106);
});

test("batchUpdateTransactions_ and batchDeleteTransactions_ use targeted row-batched writes and contiguous deleteRows", () => {
  const codePath = path.resolve(process.cwd(), "backend/Code.gs");
  const codeSrc = fs.readFileSync(codePath, "utf8");
  const headers = [
    "_id",
    "id_category",
    "desc",
    "type",
    "date",
    "amount",
    "source",
    "validation_status",
    "forex_info",
    "ref_no",
    "allocation"
  ];
  const rows = [
    [201, 25, "Kopi", 0, 1766300000000, 35000, "BCA / Manual", "MANUAL", "", "", ""],
    [202, 25, "Snack", 0, 1766300100000, 20000, "BCA / Manual", "MANUAL", "", "", ""],
    [203, 25, "Makan", 0, 1766300200000, 50000, "BCA / Manual", "MANUAL", "", "", ""],
    [204, 25, "Parkir", 0, 1766300300000, 5000, "Tunai / Cash", "MANUAL", "", "", ""]
  ];
  const setValueCalls = [];
  const setValuesCalls = [];
  const deleteRowsCalls = [];
  const mockSheet = {
    getLastRow: () => 1 + rows.length,
    getLastColumn: () => headers.length,
    getRange: (row, col, numRows, numCols) => ({
      getValues: () => {
        if (row === 1) return [headers.slice(col - 1, col - 1 + numCols)];
        return rows.slice(row - 2, row - 2 + numRows).map((r) => r.slice(col - 1, col - 1 + numCols));
      },
      setValue: (v) => {
        setValueCalls.push({ row, col, v });
      },
      setValues: (vals) => {
        setValuesCalls.push({ row, col, numRows, numCols, vals });
        for (let r = 0; r < vals.length; r++) {
          rows[row - 2 + r] = vals[r].slice();
        }
      }
    }),
    deleteRows: (startRow, count) => {
      deleteRowsCalls.push({ startRow, count });
      rows.splice(startRow - 2, count);
    },
    deleteRow: (rowNum) => {
      deleteRowsCalls.push({ startRow: rowNum, count: 1 });
      rows.splice(rowNum - 2, 1);
    }
  };
  const mockSs = {
    getSheetByName: (name) => (name === "TRANSACT" ? mockSheet : null)
  };
  const ctx = {
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    Utilities: { formatDate: () => "22/12/2026 12:00" }
  };
  const exported = vm.runInNewContext(
    `${codeSrc}\n({ batchUpdateTransactions_, updateSingleTransaction_, batchDeleteTransactions_ })`,
    ctx
  );

  // Contiguous 2-row update without category change -> 1 single setValues block, 0 setValue calls
  const batchRes = exported.batchUpdateTransactions_(mockSs, [
    { _id: 202, desc: "Snack Sore", amount: 22000, allocation: "PARTNER" },
    { _id: 203, desc: "Makan Malam", amount: 55000, allocation: "FAMILY" }
  ]);
  assert.equal(batchRes.status, "ok");
  assert.equal(batchRes.updated, 2);
  assert.equal(setValueCalls.length, 0);
  assert.equal(setValuesCalls.length, 1);
  assert.equal(setValuesCalls[0].row, 3);
  assert.equal(setValuesCalls[0].numRows, 2);
  assert.equal(rows[1][2], "Snack Sore");
  assert.equal(rows[1][10], "PARTNER");
  assert.equal(rows[2][2], "Makan Malam");
  assert.equal(rows[2][10], "FAMILY");

  // Single update via updateSingleTransaction_
  const singleRes = exported.updateSingleTransaction_(mockSs, 201, {
    desc: "Kopi Susu",
    amount: 38000,
    allocation: "SELF"
  });
  assert.equal(singleRes.status, "ok");
  assert.equal(setValueCalls.length, 0);
  assert.equal(rows[0][2], "Kopi Susu");
  assert.equal(rows[0][5], 38000);
  assert.equal(rows[0][10], "");

  // Contiguous 2-row delete (#202, #203) -> single deleteRows(3, 2)
  const delRes = exported.batchDeleteTransactions_(mockSs, [202, 203]);
  assert.equal(delRes.status, "ok");
  assert.equal(delRes.deleted, 2);
  assert.equal(deleteRowsCalls.length, 1);
  assert.deepEqual(deleteRowsCalls[0], { startRow: 3, count: 2 });
  assert.deepEqual(rows.map((r) => r[0]), [201, 204]);
});

test("computeLiveCashState keeps negative tagihan_cc (credit balance) on CC overpayment", () => {
  const anchorMs = new Date("2026-12-01T00:00:00+07:00").getTime();
  const res = computeLiveCashState({
    cashPosition: { saldo_bca: 10_000_000, cash_rdn: 0, tagihan_cc: 3_000_000 },
    cashAnchors: [
      { account: "BCA", anchor_date_ms: anchorMs, anchor_amount: 10_000_000 },
      { account: "CC", anchor_date_ms: anchorMs, anchor_amount: 3_000_000 }
    ],
    transactions: [],
    cashTransfers: [
      {
        date_ms: new Date("2026-12-24T10:00:00+07:00").getTime(),
        kind: "CC_PAYMENT",
        amount: 3_500_000,
        ref_no: "CC_OVERPAY_1"
      }
    ],
    stockTransactions: [],
    accountSettings: {}
  });
  assert.equal(res.effectiveCashPosition.saldo_bca, 6_500_000);
  assert.equal(res.effectiveCashPosition.tagihan_cc, -500_000);
  assert.equal(res.effectiveCashPosition.aktual_cash, 7_000_000);
});

test("computeWalletSummary combines auto RK BCA/RDN/CC with manual SeaBank & GoPay accounts", async () => {
  const { buildDefaultManualWalletAccounts, computeWalletSummary } = await import("./walletAccounts.js");
  const defaults = buildDefaultManualWalletAccounts();
  assert.equal(defaults.some((d) => d.name === "SeaBank" && d.kind === "bank"), true);
  assert.equal(defaults.some((d) => d.name === "GoPay" && d.kind === "ewallet"), true);

  const manual = defaults.map((d) =>
    d.name === "SeaBank" ? { ...d, balance: 2_500_000 } : { ...d, balance: 350_000 }
  );
  const summary = computeWalletSummary(
    { saldo_bca: 10_000_000, cash_rdn: 5_000_000, tagihan_cc: 1_200_000 },
    manual,
    { owner_name: "Rifqi Hasperi", bca_last4: "2578", rdn_account_no: "4994633351" }
  );
  assert.equal(summary.cards.length, 5);
  assert.equal(summary.autoAssets, 15_000_000);
  assert.equal(summary.manualAssets, 2_850_000);
  assert.equal(summary.totalAssets, 17_850_000);
  assert.equal(summary.totalLiabilities, 1_200_000);
  assert.equal(summary.cashBersih, 16_650_000);
});

test("SeaBank & GoPay transactions do not alter RK BCA and auto-update manual wallet balances", async () => {
  const { buildDefaultManualWalletAccounts, applyWalletDeltaFromTransactions } = await import("./walletAccounts.js");
  const gopayTx = { date: Date.now(), type: 0, amount: 45_000, source: "GoPay", desc: "Kopi" };
  const seabankTx = { date: Date.now(), type: 1, amount: 1_000_000, source: "SeaBank", desc: "Transfer masuk" };

  assert.equal(getTxSourceBadge(gopayTx).label, "GoPay");
  assert.equal(getTxSourceBadge(seabankTx).label, "SeaBank");

  const anchorMs = new Date("2026-12-01T00:00:00+07:00").getTime();
  const live = computeLiveCashState({
    cashPosition: { saldo_bca: 10_000_000, cash_rdn: 0, tagihan_cc: 0 },
    cashAnchors: [{ account: "BCA", anchor_date_ms: anchorMs, anchor_amount: 10_000_000 }],
    transactions: [
      { ...gopayTx, date: anchorMs + 60_000 },
      { ...seabankTx, date: anchorMs + 120_000 }
    ],
    cashTransfers: [],
    stockTransactions: [],
    accountSettings: {}
  });
  assert.equal(live.effectiveCashPosition.saldo_bca, 10_000_000);

  const seeded = buildDefaultManualWalletAccounts().map((a) =>
    a.name === "GoPay" ? { ...a, balance: 200_000 } : { ...a, balance: 500_000 }
  );
  const deltaRes = applyWalletDeltaFromTransactions(seeded, [gopayTx, seabankTx]);
  assert.equal(deltaRes.changed, true);
  assert.equal(deltaRes.accounts.find((a) => a.name === "GoPay").balance, 155_000);
  assert.equal(deltaRes.accounts.find((a) => a.name === "SeaBank").balance, 1_500_000);
});



