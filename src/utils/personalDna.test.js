import test from "node:test";
import assert from "node:assert/strict";
import {
  computePersonalDna,
  buildCompactPersonalProfileForChat,
  buildCompactPersonalProfileForDesk
} from "./personalDna.js";

const REF_DATE = new Date("2026-12-15T19:00:00+07:00");

test("Spending DNA strictly ignores transactions before analytics_valid_from (2026-12-01)", () => {
  const transactions = [
    // Old Nov 2026 huge noisy spend -> MUST be ignored
    {
      _id: 1,
      id_category: 25,
      desc: "Old Archive Spree",
      type: 0,
      date: Date.parse("2026-11-20T20:00:00+07:00"),
      amount: 5000000,
      source: "credit_card"
    },
    // Valid Dec 2026 weekday RK spend
    {
      _id: 2,
      id_category: 25,
      desc: "Fore Coffee",
      type: 0,
      date: Date.parse("2026-12-02T09:00:00+07:00"), // Wed
      amount: 50000,
      source: "normal"
    },
    {
      _id: 3,
      id_category: 25,
      desc: "Fore Coffee",
      type: 0,
      date: Date.parse("2026-12-03T09:30:00+07:00"), // Thu
      amount: 50000,
      source: "normal"
    },
    // Valid Dec 2026 weekend CC evening spend
    {
      _id: 4,
      id_category: 25,
      desc: "Sushi Tei",
      type: 0,
      date: Date.parse("2026-12-05T20:00:00+07:00"), // Sat
      amount: 400000,
      source: "credit_card",
      allocation: "PARTNER"
    },
    {
      _id: 5,
      id_category: 21,
      desc: "Cinema XXI",
      type: 0,
      date: Date.parse("2026-12-06T20:30:00+07:00"), // Sun
      amount: 300000,
      source: "credit_card",
      allocation: "PARTNER"
    },
    {
      _id: 6,
      id_category: 15,
      desc: "Uniqlo",
      type: 0,
      date: Date.parse("2026-12-12T19:30:00+07:00"), // Sat
      amount: 500000,
      source: "credit_card"
    }
  ];

  const dna = computePersonalDna({
    transactions,
    categories: [
      { _id: 25, NAME: "Makanan & Minuman", TYPE: 0 },
      { _id: 21, NAME: "Hiburan", TYPE: 0 },
      { _id: 15, NAME: "Belanja", TYPE: 0 }
    ],
    accountSettings: { analytics_valid_from: "2026-12-01" },
    referenceDate: REF_DATE
  });

  assert.equal(dna.spending.validFrom, "2026-12-01");
  assert.equal(dna.spending.txCount, 5);
  assert.equal(dna.spending.totalConsumptionRp, 1300000);
  assert.equal(dna.spending.maturity, "KALIBRASI_AWAL");
  assert.ok(dna.spending.weekendPremiumPct > 100);
  assert.ok(dna.spending.eveningSharePct > 80);
  assert.equal(dna.spending.topRepeatMerchants[0].merchant, "Fore Coffee");
  assert.equal(dna.spending.topRepeatMerchants[0].count, 2);
});

test("Trading DNA detects Disposition Effect, 3-Loss Cool-Off, and builds Desk + Chat profiles", () => {
  const stockTransactions = [
    // Quick win (held 2 days)
    { period_str: "Oktober 2026", date_str: "01/10/2026", category: "Beli", description: "Beli saham BBCA — 1,000 lembar @ Rp 10000 (TC Ref: 100001)", amount: 10015000 },
    { period_str: "Oktober 2026", date_str: "03/10/2026", category: "Jual", description: "Jual saham BBCA — 1,000 lembar @ Rp 10500 (TC Ref: 100002)", amount: 10473750 },
    // 3 consecutive losses held 20+ days each -> triggers Disposition Effect + Cool-Off
    { period_str: "Oktober 2026", date_str: "05/10/2026", category: "Beli", description: "Beli saham GOTO — 10,000 lembar @ Rp 80 (TC Ref: 100003)", amount: 801200 },
    { period_str: "Oktober 2026", date_str: "27/10/2026", category: "Jual", description: "Jual saham GOTO — 10,000 lembar @ Rp 68 (TC Ref: 100004)", amount: 678300 },
    { period_str: "November 2026", date_str: "01/11/2026", category: "Beli", description: "Beli saham BUMI — 5,000 lembar @ Rp 150 (TC Ref: 100005)", amount: 751125 },
    { period_str: "November 2026", date_str: "25/11/2026", category: "Jual", description: "Jual saham BUMI — 5,000 lembar @ Rp 120 (TC Ref: 100006)", amount: 598500 },
    { period_str: "November 2026", date_str: "10/11/2026", category: "Beli", description: "Beli saham ARTO — 500 lembar @ Rp 2500 (TC Ref: 100007)", amount: 1251875 },
    { period_str: "Desember 2026", date_str: "05/12/2026", category: "Jual", description: "Jual saham ARTO — 500 lembar @ Rp 2100 (TC Ref: 100008)", amount: 1047375 }
  ];

  const aiMemory = [
    {
      id: "MEM_1",
      kind: "LARANGAN",
      scope: "INVESTASI",
      text: "Jangan beli saham gorengan saat Cash Bersih minus",
      status: "ACTIVE"
    },
    {
      id: "MEM_2",
      kind: "LARANGAN",
      scope: "BELANJA",
      text: "Rem jajan weekend di atas Rp 500.000",
      status: "ACTIVE"
    }
  ];

  const dna = computePersonalDna({
    stockTransactions,
    cashPosition: { saldo_bca: 1000000, cash_rdn: 500000, tagihan_cc: 3000000 },
    aiMemory,
    referenceDate: REF_DATE
  });

  assert.equal(dna.trading.closedMatchedTrades, 4);
  assert.equal(dna.trading.winRatePct, 25);
  assert.equal(dna.trading.lossStreak, 3);
  assert.equal(dna.trading.coolOffActive, true);
  assert.equal(dna.trading.dispositionFlag, "TAHAN_RUGI_CEPAT_JUAL_CUAN");
  assert.ok(dna.suggestedMemories.some((s) => /Cool-Off/i.test(s.text)));

  const deskProfile = buildCompactPersonalProfileForDesk(dna, aiMemory);
  assert.equal(deskProfile.aturan_dan_larangan_pribadi.length, 1);
  assert.equal(deskProfile.trading_dna.cool_off_wajib, true);

  const chatProfile = buildCompactPersonalProfileForChat(dna, aiMemory);
  assert.equal(chatProfile.memori_dan_aturan_pribadi.length, 2);
});


test("Minor old 1x T+2 penalty is downgraded to WATCH and excluded from Trading Desk kelemahan_historis", () => {
  const stockTransactions = [
    { period_str: "Oktober 2026", date_str: "01/10/2026", category: "Beli", description: "Beli saham BBCA — 1,000 lembar @ Rp 10000 (TC Ref: 200001)", amount: 10015000 },
    { period_str: "Oktober 2026", date_str: "02/10/2026", category: "Denda T+2", description: "Interest (1) late settlement", amount: 12500 },
    { period_str: "Desember 2026", date_str: "18/12/2026", category: "Jual", description: "Jual saham BBCA — 1,000 lembar @ Rp 10800 (TC Ref: 200002)", amount: 10773000 }
  ];

  const dna = computePersonalDna({
    stockTransactions,
    cashPosition: { saldo_bca: 15000000, cash_rdn: 5000000, tagihan_cc: 1000000 },
    referenceDate: new Date("2026-12-19T12:00:00+07:00")
  });

  assert.equal(dna.trading.negativeBehaviors.some((b) => b.id === "t2_discipline"), false);
  const deskProf = buildCompactPersonalProfileForDesk(dna, []);
  assert.equal(
    (deskProf?.trading_dna?.kelemahan_historis || []).some((s) => /T\+2|Denda/i.test(s)),
    false
  );
});
