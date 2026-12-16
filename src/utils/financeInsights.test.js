import test from "node:test";
import assert from "node:assert/strict";
import {
  computeWalletMood,
  computeCashflowSankeyData,
  computeDailySpendHeatmap,
  computeMonthlyStory,
  computeSmartAlerts,
  computeRunwayAndGoals,
  simulateImpulsePurchase,
  computeMonthlyCashflowTrends,
  computeStructuredWealthInsights,
  DEFAULT_FINANCIAL_GOALS
} from "./financeInsights.js";
import { computeBudgetAndBurnRate, getPreviousMonthKey } from "./budgetAnalytics.js";
import { buildDemoDataset } from "./demoDataset.js";

const REF_DATE = new Date(2026, 11, 12, 12, 0, 0); // 12 Dec 2026
const DEMO = buildDemoDataset(REF_DATE);

test("computeWalletMood detects INVEST_GOAL celebrate, OVER, WARNING, and FAST_PACE", () => {
  const investHit = computeWalletMood({
    hasAnyBudget: true,
    masterCapActive: true,
    masterUsedPct: 52,
    pacingPct: 50,
    isCurrentMonth: true,
    investTargetAmount: 3_800_000,
    investProgressPct: 108
  });
  assert.equal(investHit.key, "INVEST_GOAL");
  assert.equal(investHit.celebrate, true);

  const over = computeWalletMood({
    hasAnyBudget: true,
    masterCapActive: true,
    masterUsedPct: 112,
    pacingPct: 50,
    isCurrentMonth: true
  });
  assert.equal(over.key, "OVER");
  assert.equal(over.tone, "danger");

  const fast = computeWalletMood({
    hasAnyBudget: true,
    masterCapActive: true,
    masterUsedPct: 60,
    pacingPct: 30,
    isCurrentMonth: true,
    investTargetAmount: 3_000_000,
    investProgressPct: 20
  });
  assert.equal(fast.key, "FAST_PACE");
  assert.equal(fast.tone, "warn");
});

test("computeCashflowSankeyData conserves flow across 3 columns", () => {
  const sankey = computeCashflowSankeyData({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    selectedMonth: "2026-12"
  });
  assert.ok(sankey.totalFlow > 0);
  assert.equal(sankey.columns.length, 3);
  const sumCol0 = sankey.columns[0].reduce((a, b) => a + b.amount, 0);
  const sumCol1 = sankey.columns[1].reduce((a, b) => a + b.amount, 0);
  const sumCol2 = sankey.columns[2].reduce((a, b) => a + b.amount, 0);
  assert.equal(sumCol0, sankey.totalFlow);
  assert.equal(sumCol1, sankey.totalFlow);
  assert.equal(sumCol2, sankey.totalFlow);
  assert.ok(sankey.links.length > 0);
});

test("computeDailySpendHeatmap counts no-spend streaks and excludes cat #42", () => {
  const hm = computeDailySpendHeatmap({
    transactions: DEMO.transactions,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  assert.equal(hm.focusMonth, "2026-12");
  assert.equal(hm.daysInMonth, 31);
  // Days 4 & 5 have no transactions in DEMO
  assert.ok(hm.noSpendDays >= 2);
  assert.ok(hm.longestNoSpendStreak >= 2);
  assert.ok(hm.peakDay && hm.peakDay.total > 0);
  // Day 10 has 4.1jt cat #42 (invest) + 112rb coffee -> only 112rb counted!
  const day10 = hm.cells.find((c) => !c.empty && c.day === 10);
  assert.equal(day10.total, 112000);
});

test("computeMonthlyStory produces 5-slide wrapped metrics and grade", () => {
  const budgetData = computeBudgetAndBurnRate({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    budgets: DEMO.monthlyBudgets,
    budgetConfig: DEMO.budgetConfig,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  const story = computeMonthlyStory({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    stockPortfolio: DEMO.stockPortfolio,
    mutualFunds: DEMO.mutualFunds,
    budgetData,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  assert.equal(story.focusMonth, "2026-12");
  assert.ok(story.biggestSplurge && story.biggestSplurge.amount >= 3200000);
  assert.ok(story.topMerchant && story.topMerchant.count >= 1);
  assert.ok(story.portfolioSpotlight.topWinner);
  assert.ok(["S", "A", "B", "C"].includes(story.grade.letter));
});

test("computeSmartAlerts detects portfolio drift and uncategorized items locally", () => {
  const budgetData = computeBudgetAndBurnRate({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    budgets: DEMO.monthlyBudgets,
    budgetConfig: DEMO.budgetConfig,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  const alerts = computeSmartAlerts({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    stockPortfolio: DEMO.stockPortfolio,
    mutualFunds: DEMO.mutualFunds,
    budgetData,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  assert.ok(alerts.length >= 2);
  assert.ok(alerts.some((a) => a.kind === "PORTFOLIO_DRIFT"));
  assert.ok(alerts.some((a) => a.kind === "UNCATEGORIZED"));
});

test("computeRunwayAndGoals computes runway months and waterfall goal progress", () => {
  const res = computeRunwayAndGoals({
    cashPosition: DEMO.cashPosition,
    transactions: DEMO.transactions,
    stockPortfolio: DEMO.stockPortfolio,
    mutualFunds: DEMO.mutualFunds,
    goals: DEFAULT_FINANCIAL_GOALS,
    referenceDate: REF_DATE
  });
  assert.ok(res.avgMonthlyBurn > 0);
  assert.ok(res.cashRunwayMonths > 0);
  assert.ok(res.totalBufferMonths > res.cashRunwayMonths);
  assert.equal(res.goals.length, 3);
  assert.equal(res.goals[0].reached, true); // 54.25jt cash covers 45jt EF
});

test("simulateImpulsePurchase calculates runway impact, budget %, and target delay", () => {
  const budgetData = computeBudgetAndBurnRate({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    budgets: DEMO.monthlyBudgets,
    budgetConfig: DEMO.budgetConfig,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  const runway = computeRunwayAndGoals({
    cashPosition: DEMO.cashPosition,
    transactions: DEMO.transactions,
    stockPortfolio: DEMO.stockPortfolio,
    mutualFunds: DEMO.mutualFunds,
    goals: DEFAULT_FINANCIAL_GOALS,
    referenceDate: REF_DATE
  });
  const smallBuy = simulateImpulsePurchase({
    purchaseAmount: 1_500_000,
    cashPosition: DEMO.cashPosition,
    budgetData,
    runwayData: runway,
    currentNetWealth: 220_000_000,
    targetNetWealth: 300_000_000,
    monthlyContribution: 4_000_000,
    annualReturnPct: 10
  });
  assert.equal(smallBuy.verdict, "AMAN");
  assert.ok(smallBuy.newRunwayMonths <= smallBuy.currentRunwayMonths);

  const hugeBuy = simulateImpulsePurchase({
    purchaseAmount: 80_000_000,
    cashPosition: DEMO.cashPosition,
    budgetData,
    runwayData: runway,
    currentNetWealth: 220_000_000,
    targetNetWealth: 300_000_000,
    monthlyContribution: 4_000_000,
    annualReturnPct: 10
  });
  assert.equal(hugeBuy.verdict, "TAHAN DULU");
  assert.ok(hugeBuy.delayMonths > 0);
});

test("computeMonthlyCashflowTrends separates real income, consumption, and invest outflow", () => {
  const trends = computeMonthlyCashflowTrends({ transactions: DEMO.transactions, limit: 6 });
  assert.ok(trends.length >= 2);
  const dec = trends.find((t) => t.monthKey === "2026-12");
  assert.ok(dec);
  assert.ok(dec.realIncome > 0);
  assert.ok(dec.consumptionExpense > 0);
  assert.ok(dec.investOutflow >= 4_100_000);
  assert.equal(dec.surplus, Math.round(dec.incomeBasis - dec.consumptionExpense));
});

test("computeStructuredWealthInsights returns max 3 what->why->next items and safe empty-data notice", () => {
  const emptyInsights = computeStructuredWealthInsights({
    transactions: [],
    categories: DEMO.categories,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  assert.equal(emptyInsights.length, 1);
  assert.equal(emptyInsights[0].id, "insufficient-data");

  const budgetData = computeBudgetAndBurnRate({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    budgets: DEMO.monthlyBudgets,
    budgetConfig: DEMO.budgetConfig,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  const insights = computeStructuredWealthInsights({
    transactions: DEMO.transactions,
    categories: DEMO.categories,
    cashPosition: DEMO.cashPosition,
    stockPortfolio: DEMO.stockPortfolio,
    mutualFunds: DEMO.mutualFunds,
    budgetData,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  assert.ok(insights.length >= 1 && insights.length <= 3);
  for (const ins of insights) {
    assert.ok(ins.whatHappened && ins.whyItMatters && ins.nextAction);
    assert.ok(["danger", "warn", "ok", "info"].includes(ins.tone));
  }
});

test("computeSmartAlerts formats category spend spike without ReferenceError", () => {
  const cats = [{ _id: 5, NAME: "Makan", TYPE: 0 }];
  const txs = [
    { _id: 1, date: new Date(2026, 9, 10).getTime(), amount: 500_000, type: 0, id_category: 5 },
    { _id: 2, date: new Date(2026, 10, 10).getTime(), amount: 500_000, type: 0, id_category: 5 },
    { _id: 3, date: new Date(2026, 11, 10).getTime(), amount: 1_200_000, type: 0, id_category: 5 }
  ];
  const alerts = computeSmartAlerts({
    transactions: txs,
    categories: cats,
    selectedMonth: "2026-12",
    referenceDate: REF_DATE
  });
  const spike = alerts.find((a) => a.kind === "SPEND_SPIKE");
  assert.ok(spike);
  assert.match(spike.detail, /2 bulan aktif terakhir/);
});

test("getPreviousMonthKey and computeBudgetAndBurnRate align strictly to WIB (UTC+7) across month boundaries", () => {
  assert.equal(getPreviousMonthKey("2026-01"), "2025-12");
  assert.equal(getPreviousMonthKey("2026-03"), "2026-02");
  assert.equal(getPreviousMonthKey("2026-13"), "");
  assert.equal(getPreviousMonthKey("all"), "");

  // 00:30 WIB on 1 Dec 2026 == 17:30 UTC on 30 Nov 2026
  const wibDec1Early = new Date("2026-12-01T00:30:00+07:00");
  const cats = [
    { _id: 33, NAME: "Rumah / Kos", TYPE: 0 },
    { _id: 25, NAME: "Makan", TYPE: 0 },
    { _id: 2, NAME: "Gaji", TYPE: 1 }
  ];
  const budgets = [
    { id_category: 33, budget_amount: 3_000_000, budget_group: "TETAP" },
    { id_category: 25, budget_amount: 2_000_000, budget_group: "VARIABEL" }
  ];
  const txs = [
    { _id: 1, date: new Date("2026-11-25T12:00:00+07:00").getTime(), amount: 10_000_000, type: 1, id_category: 2 },
    { _id: 2, date: new Date("2026-11-28T12:00:00+07:00").getTime(), amount: 1_500_000, type: 0, id_category: 25 },
    { _id: 3, date: new Date("2026-12-01T00:15:00+07:00").getTime(), amount: 100_000, type: 0, id_category: 25 },
    { _id: 4, date: new Date("2026-12-01T00:20:00+07:00").getTime(), amount: -50_000, type: 0, id_category: 25 }
  ];

  const decBudget = computeBudgetAndBurnRate({
    transactions: txs,
    categories: cats,
    budgets,
    budgetConfig: { enabled: true, investTargetPct: 20 },
    selectedMonth: "2026-12",
    referenceDate: wibDec1Early
  });
  assert.equal(decBudget.isCurrentMonth, true);
  assert.equal(decBudget.isPastMonth, false);
  assert.equal(decBudget.daysElapsed, 1);
  assert.equal(decBudget.daysInMonth, 31);
  assert.equal(decBudget.daysRemaining, 31);
  assert.equal(decBudget.pendingFixedReserve, 3_000_000);
  assert.equal(decBudget.monthConsumptionSpent, 100_000);

  const novBudget = computeBudgetAndBurnRate({
    transactions: txs,
    categories: cats,
    budgets,
    budgetConfig: { enabled: true, investTargetPct: 20 },
    selectedMonth: "2026-11",
    referenceDate: wibDec1Early
  });
  assert.equal(novBudget.isCurrentMonth, false);
  assert.equal(novBudget.isPastMonth, true);
  assert.equal(novBudget.daysElapsed, 30);
  assert.equal(novBudget.daysRemaining, 0);
  assert.equal(novBudget.pendingFixedReserve, 0);

  const emptyFallback = computeBudgetAndBurnRate({
    transactions: [],
    categories: cats,
    selectedMonth: "all",
    referenceDate: wibDec1Early
  });
  assert.equal(emptyFallback.focusMonth, "2026-12");
  assert.equal(emptyFallback.isCurrentMonth, true);
});

test("computeCashflowSankeyData propagates allocationFilter for SELF and PARTNER nodes/links", () => {
  const cats = [
    { _id: 2, NAME: "Gaji", TYPE: 1 },
    { _id: 25, NAME: "Makan", TYPE: 0 },
    { _id: 38, NAME: "Pacaran & Sosial", TYPE: 0 }
  ];
  const txs = [
    { _id: 1, date: new Date("2026-12-01T10:00:00+07:00").getTime(), amount: 5_000_000, type: 1, id_category: 2 },
    { _id: 2, date: new Date("2026-12-05T12:00:00+07:00").getTime(), amount: 400_000, type: 0, id_category: 25, allocation: "SELF" },
    { _id: 3, date: new Date("2026-12-06T19:00:00+07:00").getTime(), amount: 300_000, type: 0, id_category: 25, allocation: "PARTNER" },
    { _id: 4, date: new Date("2026-12-07T20:00:00+07:00").getTime(), amount: 600_000, type: 0, id_category: 38, allocation: "PARTNER" }
  ];

  const sankey = computeCashflowSankeyData({
    transactions: txs,
    categories: cats,
    selectedMonth: "2026-12"
  });

  const midSelf = sankey.columns[1].find((n) => n.id === "mid_self");
  const midShared = sankey.columns[1].find((n) => n.id === "mid_shared");
  assert.equal(midSelf.allocationFilter, "SELF");
  assert.equal(midShared.allocationFilter, "PARTNER");

  const makanNode = sankey.columns[2].find((n) => n.id === "out_cat_25");
  const pacaranNode = sankey.columns[2].find((n) => n.id === "out_cat_38");
  assert.equal(makanNode.allocationFilter, null); // mixed SELF + PARTNER
  assert.equal(pacaranNode.allocationFilter, "PARTNER"); // 100% PARTNER

  const selfMakanLink = sankey.links.find((l) => l.id === "mid_self__out_cat_25");
  const partnerMakanLink = sankey.links.find((l) => l.id === "mid_shared__out_cat_25");
  assert.equal(selfMakanLink.targetCategoryId, 25);
  assert.equal(selfMakanLink.targetAllocation, "SELF");
  assert.equal(partnerMakanLink.targetCategoryId, 25);
  assert.equal(partnerMakanLink.targetAllocation, "PARTNER");
});

test("computeCashflowSankeyData uses SHARED allocationFilter when multiple non-SELF allocations exist", () => {
  const cats = [
    { _id: 25, NAME: "Makan", TYPE: 0 },
    { _id: 14, NAME: "Keluarga", TYPE: 0 }
  ];
  const txs = [
    { _id: 1, date: new Date("2026-12-06T19:00:00+07:00").getTime(), amount: 300_000, type: 0, id_category: 25, allocation: "PARTNER" },
    { _id: 2, date: new Date("2026-12-08T19:00:00+07:00").getTime(), amount: 500_000, type: 0, id_category: 14, allocation: "FAMILY" }
  ];

  const sankey = computeCashflowSankeyData({
    transactions: txs,
    categories: cats,
    selectedMonth: "2026-12"
  });

  const midShared = sankey.columns[1].find((n) => n.id === "mid_shared");
  assert.equal(midShared.allocationFilter, "SHARED");

  const partnerMakanLink = sankey.links.find((l) => l.id === "mid_shared__out_cat_25");
  assert.equal(partnerMakanLink.targetAllocation, "PARTNER");
});

test("computeCashflowSankeyData excludes internal Withdraw RDN Stockbit (#6/SB_WD) & Saldo Awal (#1) from income flows", () => {
  const cats = [
    { _id: 1, NAME: "Saldo Awal", TYPE: 1 },
    { _id: 6, NAME: "Investasi (Masuk)", TYPE: 1 },
    { _id: 25, NAME: "Makanan & Minuman", TYPE: 0 }
  ];
  const txs = [
    {
      _id: 1,
      date: new Date("2026-12-01T08:00:00+07:00").getTime(),
      amount: 10_000_000,
      type: 1,
      id_category: 1,
      desc: "Saldo Awal"
    },
    {
      _id: 2,
      date: new Date("2026-12-16T09:00:00+07:00").getTime(),
      amount: 3_000_000,
      type: 1,
      id_category: 6,
      desc: "Withdraw RDN Stockbit",
      source: "Stockbit Withdrawal",
      ref_no: "SB_WD_123"
    },
    {
      _id: 3,
      date: new Date("2026-12-10T12:00:00+07:00").getTime(),
      amount: 500_000,
      type: 0,
      id_category: 25,
      desc: "Lunch",
      source: "credit_card",
      allocation: "SELF"
    }
  ];

  const sankey = computeCashflowSankeyData({
    transactions: txs,
    categories: cats,
    selectedMonth: "2026-12"
  });

  assert.equal(sankey.totalIncome, 0);
  assert.equal(sankey.totalExpense, 500_000);
  assert.equal(sankey.deficitDraw, 500_000);
  assert.equal(sankey.columns[0].some((n) => n.id === "in_6" || n.id === "in_1"), false);
  assert.equal(sankey.columns[0][0].id, "in_reserve");
});
