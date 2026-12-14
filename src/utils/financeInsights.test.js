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
import { computeBudgetAndBurnRate } from "./budgetAnalytics.js";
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
