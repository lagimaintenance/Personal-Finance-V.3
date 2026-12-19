import test from "node:test";
import assert from "node:assert/strict";
import { buildHumanDeskSummary } from "./deskSummary.js";

test("buildHumanDeskSummary produces jargon-free 5-second ADRO audit summary & price map", () => {
  const summary = buildHumanDeskSummary({
    symbol: "ADRO",
    analysisMode: "audit_position",
    finalVerdict: "HOLD",
    finalLots: 50,
    marketData: {
      metrics: {
        last_close: 2360,
        date: "2026-12-18",
        chg_20d_pct: 11.33,
        above_sma20: true,
        above_sma50: true,
        above_sma200: true,
        rsi14: 58.7,
        avg_turnover_rp: 82_970_000_000
      },
      macro: { ihsg: { regime: "DEFENSIVE", last: 5191.5 } },
      fundamentals: { available: false },
      news: [{ title: "Restrukturisasi kepemilikan ADRO-AADI dan masuknya Persada Capital 12,27%" }]
    },
    posAudit: {
      lots: 50,
      avgPrice: 2090,
      livePrice: 2360,
      livePnlPct: 12.92,
      livePnlRp: 1_350_000,
      weightPct: 20.64,
      remainingRoomRp: 0,
      trailingStop: 2265,
      target1: 2480,
      target2: 2620,
      isBreakevenProtected: true
    },
    posLawsEval: { finalAction: "HOLD", overrideNote: "" },
    cashRdnValue: 3_130_000,
    capitalNum: 57_000_000,
    portfolioConcentration: { top3Pct: 73.9 },
    judge: {
      thesis: "ADRO dalam tren naik (DATA TERVERIFIKASI) reliable=false emiten_edge",
      unpaid_risks: []
    }
  });

  assert.equal(summary.actionTitle, "Tahan Dulu (HOLD)");
  assert.equal(summary.checks.length, 3);
  assert.ok(summary.tldr.includes("ADRO"));
  assert.ok(summary.tldr.includes("Rp 1.350.000"));
  assert.ok(!/SMA20|DEFENSIVE|DATA TERVERIFIKASI|reliable=false|emiten_edge/i.test(summary.tldr));
  assert.ok(summary.priceMap);
  assert.equal(summary.priceMap.markers.length, 5); // avg, stop, live, t1, t2
  assert.ok(summary.steps.length >= 2);
  assert.ok(summary.cautions.some((c) => /IHSG sedang lesu/i.test(c)));
});

test("buildHumanDeskSummary handles new_trade GO cleanly with full Rupiah", () => {
  const summary = buildHumanDeskSummary({
    symbol: "BBCA",
    analysisMode: "new_trade",
    finalVerdict: "GO",
    finalLots: 10,
    finalPositionRp: 9_500_000,
    finalRiskRp: 400_000,
    marketData: {
      metrics: {
        last_close: 9500,
        chg_20d_pct: 4.5,
        above_sma20: true,
        above_sma50: true,
        above_sma200: true,
        rsi14: 55,
        avg_turnover_rp: 400_000_000_000
      },
      macro: { ihsg: { regime: "RISK_ON" } },
      fundamentals: { available: true, quality_label: "Tinggi", per: 18.2, roe_pct: 21.5 }
    },
    sizing: {
      entry: 9500,
      stop: 9100,
      target1: 9900,
      target2: 10500,
      rewardRisk: 2.5
    },
    lawsEval: { verdict: "GO", results: [] },
    cashRdnValue: 15_000_000,
    capitalNum: 50_000_000,
    judge: { verdict: "GO", decision: "long" }
  });

  assert.equal(summary.actionTitle, "Layak Beli (10 lot)");
  assert.ok(summary.tldr.includes("Rp 9.500.000"));
  assert.equal(summary.checks[0].tone, "ok");
  assert.equal(summary.checks[1].tone, "ok");
  assert.equal(summary.checks[2].tone, "ok");
  assert.ok(summary.steps[0].includes("10 lot"));
});
