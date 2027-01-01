import { formatRpWhole } from "./formatters.js";

export function normalizeIdxTicker(rawSymbol = "") {
  const cleaned = String(rawSymbol || "")
    .toUpperCase()
    .replace(/^IDX:/, "")
    .replace(/\.JK$/, "")
    .replace(/[^A-Z0-9]/g, "")
    .trim();
  const base = cleaned || "BBCA";
  return {
    base,
    jkTicker: base + ".JK",
    tvSymbol: "IDX:" + base
  };
}

export function getBeiTickSize(price) {
  const p = Number(price) || 0;
  if (p < 200) return 1;
  if (p < 500) return 2;
  if (p < 2000) return 5;
  if (p < 5000) return 10;
  return 25;
}

export function roundToBeiTick(price, mode = "nearest") {
  const p = Number(price);
  if (!Number.isFinite(p) || p <= 0) return 0;
  const tick = getBeiTickSize(p);
  if (mode === "floor") return Math.max(tick, Math.floor(p / tick) * tick);
  if (mode === "ceil") return Math.max(tick, Math.ceil(p / tick) * tick);
  return Math.max(tick, Math.round(p / tick) * tick);
}

export function getIdxMandate(riskProfile = "moderate") {
  const mode = String(riskProfile || "moderate").toLowerCase().trim();
  const isAggressive = mode === "aggressive";
  const isConservative = mode === "conservative";
  return {
    riskProfile: isAggressive ? "aggressive" : isConservative ? "conservative" : "moderate",
    longOnly: true,
    maxRiskPct: isAggressive ? 2.0 : isConservative ? 0.75 : 1.0,
    maxPositionPct: isAggressive ? 25.0 : isConservative ? 15.0 : 20.0,
    minRewardRisk: isAggressive ? 1.25 : isConservative ? 1.8 : 1.5,
    minStopAtr: 0.5,
    maxEntryGapPct: isAggressive ? 4.5 : 3.0,
    maxEntryAtr: isAggressive ? 1.4 : 1.0,
    minDailyTurnoverRp: 5_000_000_000,
    maxAdvPct: 1.0,
    feeBps: 40.0, // ~0.40% round-trip IDX (~0.15% beli + ~0.25% jual)
    slippageAtr: 0.1,
    pMargin: 0.02,
    kellyFraction: isAggressive ? 0.4 : isConservative ? 0.2 : 0.25,
    gapAtr: 2.0,
    maxGapLossPct: isAggressive ? 4.5 : isConservative ? 2.5 : 3.0,
    maxDataAgeDays: 5.0,
    unpaidRiskCut: isAggressive ? 0.85 : isConservative ? 0.65 : 0.75,
    maxEdgeSentences: 5,
    halfCut: 0.5,
    decayRatio: 0.5,
    minResolved: 20,
    cooloffLosses: 3,
    cooloffHours: 24,
    lotSize: 100
  };
}

export function computeIdxSizing({
  verdict = {},
  metrics = {},
  capital = 20_000_000,
  existingPositionRp = 0,
  cashRdn = null,
  riskProfile = "moderate"
}) {
  const m = getIdxMandate(riskProfile);
  const cap = Math.max(0, Number(capital) || 0);
  const lastClose = Number(metrics?.last_close) || 0;
  const atr = Number(metrics?.atr14) || 0;
  const rawEntry = Number(verdict?.entry);
  const rawStop = Number(verdict?.stop);
  const rawTarget = Number(verdict?.target_2 ?? verdict?.target);

  if (
    !Number.isFinite(rawEntry) ||
    rawEntry <= 0 ||
    !Number.isFinite(rawStop) ||
    rawStop <= 0 ||
    cap <= 0
  ) {
    return null;
  }

  const entry = roundToBeiTick(rawEntry, "nearest");
  const stop = roundToBeiTick(rawStop, "floor");
  const target2 =
    Number.isFinite(rawTarget) && rawTarget > entry
      ? roundToBeiTick(rawTarget, "ceil")
      : roundToBeiTick(entry + 2.5 * Math.max(1, entry - stop), "ceil");
  const target1 = roundToBeiTick(entry + Math.max(1, entry - stop), "ceil");

  const riskPerShare = entry - stop;
  if (riskPerShare <= 0) {
    return {
      entry,
      stop,
      target1,
      target2,
      riskPerShare: 0,
      lots: 0,
      shares: 0,
      positionRp: 0,
      positionPctCapital: 0,
      riskRp: 0,
      riskPctCapital: 0,
      maxRiskBudgetRp: cap * (m.maxRiskPct / 100),
      rewardRisk: 0,
      stopInAtr: atr > 0 ? riskPerShare / atr : null,
      entryVsLastPct: lastClose > 0 ? ((entry / lastClose) - 1) * 100 : 0,
      entryVsLastAtr: 0
    };
  }

  const maxRiskRp = cap * (m.maxRiskPct / 100);
  const maxPosRp = Math.max(
    0,
    cap * (m.maxPositionPct / 100) - Math.max(0, Number(existingPositionRp) || 0)
  );
  const hasCashCap = cashRdn !== null && cashRdn !== undefined && Number.isFinite(Number(cashRdn));
  const sharesByRisk = Math.floor(maxRiskRp / riskPerShare);
  const sharesByCap = Math.floor(maxPosRp / entry);
  const sharesByCash = hasCashCap ? Math.floor(Math.max(0, Number(cashRdn)) / (entry * 1.0015)) : Infinity;
  const maxSharesAllowed = Math.max(0, Math.min(sharesByRisk, sharesByCap, sharesByCash));
  const lots = Math.floor(maxSharesAllowed / m.lotSize);
  const shares = lots * m.lotSize;
  const positionRp = shares * entry;
  const actualRiskRp = shares * riskPerShare;
  const maxLotsByRiskAndCap = Math.floor(Math.max(0, Math.min(sharesByRisk, sharesByCap)) / m.lotSize);
  const maxAffordableLotsByCashRdn = hasCashCap ? Math.floor(sharesByCash / m.lotSize) : null;

  return {
    entry,
    stop,
    target1,
    target2,
    riskPerShare,
    lots,
    shares,
    positionRp,
    positionPctCapital: cap > 0 ? (positionRp / cap) * 100 : 0,
    riskRp: actualRiskRp,
    riskPctCapital: cap > 0 ? (actualRiskRp / cap) * 100 : 0,
    maxRiskBudgetRp: maxRiskRp,
    cashCapped: hasCashCap && maxAffordableLotsByCashRdn < maxLotsByRiskAndCap,
    maxAffordableLotsByCashRdn,
    rewardRisk: (target2 - entry) / riskPerShare,
    stopInAtr: atr > 0 ? riskPerShare / atr : null,
    entryVsLastPct: lastClose > 0 ? ((entry / lastClose) - 1) * 100 : 0,
    entryVsLastAtr: atr > 0 && lastClose > 0 ? (entry - lastClose) / atr : 0
  };
}

const ORDER_RANK = { "NO-GO": 0, "GO SMALLER": 1, GO: 2 };

export function combineVerdicts(a, b) {
  const va = ORDER_RANK[a] !== undefined ? ORDER_RANK[a] : 0;
  const vb = ORDER_RANK[b] !== undefined ? ORDER_RANK[b] : 0;
  return va <= vb ? a || "NO-GO" : b || "NO-GO";
}

function countSentences(text) {
  return String(text || "")
    .replace(/[!?;]+/g, ".")
    .split(".")
    .map((s) => s.trim())
    .filter(Boolean).length;
}

export function evaluateIdxDeskLaws({
  judgeVerdict = {},
  strategistPlan = {},
  committeeText = "",
  backtestSummary = null,
  metrics = {},
  macro = null,
  sizing = null,
  capital = 20_000_000,
  journalStats = null,
  today = new Date(),
  riskProfile = "moderate"
}) {
  const k = getIdxMandate(riskProfile);
  const results = [];
  let verdict = "GO";
  let factor = 1.0;

  function pushLaw(id, name, status, detail) {
    results.push({ id, name, status, detail });
    if (status === "fail") {
      verdict = "NO-GO";
    } else if (status === "cut" && verdict === "GO") {
      verdict = "GO SMALLER";
    }
  }

  const decision = String(judgeVerdict?.decision || "").toLowerCase();
  if (decision === "short") {
    pushLaw(
      "long_only",
      "Long-Only IDX (No Short)",
      "fail",
      "Sinyal short diblokir untuk pasar saham IDX ritel."
    );
    return { verdict: "NO-GO", factor: 0, results, numbers: {} };
  }
  if (decision !== "long") {
    pushLaw(
      "why",
      "Know Why You Trade",
      "fail",
      "Judge memutuskan belum ada setup long yang layak."
    );
    return { verdict: "NO-GO", factor: 0, results, numbers: {} };
  }

  const lastClose = Number(metrics?.last_close) || 0;
  const atr = Number(metrics?.atr14) || 0;
  const avgVolShares = Number(metrics?.avg_volume_20d) || 0;
  const avgTurnoverRp = Number(metrics?.avg_turnover_rp) || avgVolShares * lastClose;
  const barDateStr = String(metrics?.date || "");

  // 1. Fail closed on data
  const dataIssues = [];
  if (!sizing || sizing.riskPerShare <= 0) dataIssues.push("level entry/stop tidak valid");
  if (atr <= 0 || lastClose <= 0) dataIssues.push("ATR14 atau harga terakhir kosong");
  if (barDateStr) {
    const barMs = new Date(barDateStr + "T16:00:00+07:00").getTime();
    if (Number.isFinite(barMs)) {
      const ageDays = Math.max(0, (today.getTime() - barMs) / 86_400_000);
      if (ageDays > k.maxDataAgeDays) {
        dataIssues.push("data harga tertinggal " + ageDays.toFixed(1) + " hari");
      }
    }
  }
  pushLaw(
    "data",
    "1. Data & Fraksi BEI",
    dataIssues.length ? "fail" : "pass",
    dataIssues.length
      ? dataIssues.join("; ")
      : "Bar " + (barDateStr || "-") + " · ATR14 " + formatRpWhole(atr)
  );
  if (dataIssues.length) {
    return { verdict: "NO-GO", factor: 0, results, numbers: {} };
  }

  // 2. Thesis & invalidation
  const thesis = String(judgeVerdict?.thesis || "").trim();
  const invalidation = String(judgeVerdict?.invalidation || "").trim();
  pushLaw(
    "why",
    "2. Thesis & Invalidation",
    thesis && invalidation ? "pass" : "fail",
    thesis && invalidation
      ? thesis.slice(0, 120)
      : "Wajib ada tesis jelas dan batas batal (invalidation)."
  );

  // 3. Edge <= 5 sentences
  const edge = String(judgeVerdict?.edge || "").trim();
  const edgeSentences = countSentences(edge);
  pushLaw(
    "edge",
    "3. Edge <= 5 Kalimat",
    edge && edgeSentences <= k.maxEdgeSentences ? "pass" : "fail",
    edge
      ? edgeSentences + " kalimat: " + edge.slice(0, 110)
      : "Edge pasar belum dijelaskan."
  );

  // 4. Adverse selection / other side
  const otherSide = String(judgeVerdict?.other_side || "").trim();
  pushLaw(
    "other_side",
    "4. Adverse Selection (Other Side)",
    otherSide ? "pass" : "fail",
    otherSide ? otherSide.slice(0, 120) : "Pihak lawan transaksi belum diidentifikasi."
  );

  // 5. Two independent yeses
  const planDir = String(strategistPlan?.direction || "").toLowerCase();
  const cText = String(committeeText || "").toLowerCase();
  const hasBear = /bear|risiko|risk|penurunan|koreksi|tekanan|turun/.test(cText);
  if (planDir === "short") {
    pushLaw(
      "two_yes",
      "5. Two Independent Yeses",
      "fail",
      "Strategist berarah short, berlawanan dengan judge long."
    );
  } else if (!cText) {
    factor = Math.min(factor, k.halfCut);
    pushLaw("two_yes", "5. Two Independent Yeses", "cut", "Komite belum jalan — potong ukuran 50%.");
  } else if (!hasBear) {
    factor = Math.min(factor, k.halfCut);
    pushLaw(
      "two_yes",
      "5. Two Independent Yeses",
      "cut",
      "Argumen bear terlalu tipis (rubber stamp) — potong ukuran 50%."
    );
  } else {
    pushLaw(
      "two_yes",
      "5. Two Independent Yeses",
      "pass",
      "Strategist & komite selaras dengan argumen bear tercatat."
    );
  }

  // 6. Anti-chase entry
  const entryAtr = (sizing.entry - lastClose) / atr;
  const entryGapPct = ((sizing.entry / lastClose) - 1) * 100;
  if (entryAtr > k.maxEntryAtr || entryGapPct > k.maxEntryGapPct) {
    pushLaw(
      "chase",
      "6. Anti-Chase Entry",
      "fail",
      "Entry +" +
        entryGapPct.toFixed(2) +
        "% (+" +
        entryAtr.toFixed(2) +
        " ATR) terlalu jauh dari close."
    );
  } else {
    pushLaw(
      "chase",
      "6. Anti-Chase Entry",
      "pass",
      "Entry " +
        (entryGapPct >= 0 ? "+" : "") +
        entryGapPct.toFixed(2) +
        "% (" +
        entryAtr.toFixed(2) +
        " ATR dari close)."
    );
  }

  // 7. Stop beyond noise
  if (sizing.stopInAtr < k.minStopAtr) {
    pushLaw(
      "stop_noise",
      "7. Stop Beyond Noise",
      "fail",
      "Stop hanya " + sizing.stopInAtr.toFixed(2) + " ATR (< min " + k.minStopAtr + " ATR)."
    );
  } else {
    pushLaw(
      "stop_noise",
      "7. Stop Beyond Noise",
      "pass",
      "Jarak stop " + sizing.stopInAtr.toFixed(2) + " ATR (>= " + k.minStopAtr + " ATR)."
    );
  }

  // 8. Reward:Risk minimum
  if (sizing.rewardRisk < k.minRewardRisk) {
    pushLaw(
      "rr",
      "8. Minimum Reward:Risk",
      "fail",
      "R:R " + sizing.rewardRisk.toFixed(2) + "R < minimum " + k.minRewardRisk + "R."
    );
  } else {
    pushLaw(
      "rr",
      "8. Minimum Reward:Risk",
      "pass",
      "R:R " + sizing.rewardRisk.toFixed(2) + "R (>= " + k.minRewardRisk + "R)."
    );
  }

  // 9. Loss streak cool-off
  const h = journalStats || {
    resolved: 0,
    lossStreak: 0,
    lastLossDate: null,
    hitRate: 0.5,
    meanP: 0.5,
    brier: null
  };
  if (h.lossStreak >= k.cooloffLosses && h.lastLossDate) {
    const hoursSinceLoss = (today.getTime() - new Date(h.lastLossDate).getTime()) / 3_600_000;
    if (hoursSinceLoss <= k.cooloffHours) {
      pushLaw(
        "cooloff",
        "9. Cool-Off Loss Streak",
        "fail",
        h.lossStreak + " loss beruntun — cool-off " + k.cooloffHours + " jam aktif."
      );
    } else {
      pushLaw(
        "cooloff",
        "9. Cool-Off Loss Streak",
        "pass",
        "Streak " + h.lossStreak + " (masa cool-off selesai)."
      );
    }
  } else {
    pushLaw("cooloff", "9. Cool-Off Loss Streak", "pass", "Loss streak saat ini: " + h.lossStreak + ".");
  }

  // 10-11. Calibration & Positive EV after IDX costs (40 bps PP + 0.1 ATR slippage)
  const pRaw = Number(judgeVerdict?.p_win);
  if (!Number.isFinite(pRaw) || pRaw <= 0 || pRaw >= 1) {
    pushLaw(
      "ev",
      "10. Positive EV (Fee IDX 0,40%)",
      "fail",
      "p_win tidak valid (harus antara 0 dan 1)."
    );
    return { verdict: "NO-GO", factor: 0, results, numbers: {} };
  }

  let pCal = pRaw;
  if (h.resolved >= k.minResolved && h.meanP > 0) {
    pCal = Math.min(pRaw, Math.max(0.01, Math.min(0.99, (pRaw * h.hitRate) / h.meanP)));
    pushLaw(
      "score",
      "10. Kalibrasi Jurnal (Brier)",
      pCal < pRaw ? "cut" : "pass",
      h.resolved +
        " trade: hit rate " +
        Math.round(h.hitRate * 100) +
        "% vs prediksi " +
        Math.round(h.meanP * 100) +
        "% (p " +
        Math.round(pRaw * 100) +
        "% -> " +
        Math.round(pCal * 100) +
        "%)."
    );
  } else {
    pushLaw(
      "score",
      "10. Kalibrasi Jurnal (Brier)",
      "pass",
      h.resolved + " trade selesai (koreksi otomatis mulai " + k.minResolved + " trade)."
    );
  }

  const pUsed = Math.max(0, pCal - k.pMargin);
  const costRp = sizing.entry * (k.feeBps / 10_000) + k.slippageAtr * atr;
  const costR = costRp / sizing.riskPerShare;
  const t1R = Math.max(0.1, (sizing.target1 - sizing.entry) / sizing.riskPerShare);
  const t2R = Math.max(0.1, (sizing.target2 - sizing.entry) / sizing.riskPerShare);
  // Matches buildIdxExecutionPlan 50% T1 / 50% T2 tranche split
  const avgWinR = 0.5 * t1R + 0.5 * t2R;
  const evR = pUsed * avgWinR - (1 - pUsed) * 1.0 - costR;

  pushLaw(
    "ev",
    "11. Positive EV (Fee IDX 0,40%)",
    evR > 0 ? "pass" : "fail",
    "EV " +
      (evR >= 0 ? "+" : "") +
      evR.toFixed(2) +
      "R (p_win " +
      Math.round(pRaw * 100) +
      "% -> pakai " +
      Math.round(pUsed * 100) +
      "%, biaya " +
      costR.toFixed(2) +
      "R)."
  );

  // 12. Never pay above fair value
  const avgTarget = 0.5 * sizing.target1 + 0.5 * sizing.target2;
  const fairValue = pUsed * avgTarget + (1 - pUsed) * sizing.stop;
  if (sizing.entry > fairValue) {
    pushLaw(
      "value",
      "12. Never Pay Above Value",
      "fail",
      "Entry " + formatRpWhole(sizing.entry) + " > fair value " + formatRpWhole(fairValue) + "."
    );
  } else {
    pushLaw(
      "value",
      "12. Never Pay Above Value",
      "pass",
      "Entry <= fair value (" + formatRpWhole(fairValue) + ")."
    );
  }

  // 13. Quarter-Kelly sizing capped at 1% risk
  const netB = Math.max(avgWinR - costR, 0.05);
  const kelly = pUsed - (1 - pUsed) / netB;
  const kellyRiskPct = kelly * k.kellyFraction * 100;
  if (kelly <= 0) {
    pushLaw("kelly", "13. Quarter-Kelly Sizing", "fail", "Kelly " + kelly.toFixed(3) + " <= 0.");
  } else if (kellyRiskPct < k.maxRiskPct) {
    const kFactor = Math.max(0.1, kellyRiskPct / k.maxRiskPct);
    factor = Math.min(factor, kFactor);
    pushLaw(
      "kelly",
      "13. Quarter-Kelly Sizing",
      "cut",
      "Quarter Kelly " + kellyRiskPct.toFixed(2) + "% < batas 1% (ukuran x" + kFactor.toFixed(2) + ")."
    );
  } else {
    pushLaw(
      "kelly",
      "13. Quarter-Kelly Sizing",
      "pass",
      "Quarter Kelly " + kellyRiskPct.toFixed(2) + "% (dibatasi ceiling 1% modal)."
    );
  }

  // 14. Paid risks only
  const unpaidRisks = Array.isArray(judgeVerdict?.unpaid_risks)
    ? judgeVerdict.unpaid_risks.filter((x) => {
        const s = String(x || "").trim();
        return s.length > 0 && !/^(tidak ada|none|nihil|kosong|-|n\/a)$/i.test(s);
      })
    : [];
  if (unpaidRisks.length > 0) {
    factor = Math.min(factor, k.unpaidRiskCut);
    pushLaw(
      "paid_risk",
      "14. Paid Risks Only",
      "cut",
      unpaidRisks.length + " unpaid risk: " + unpaidRisks.slice(0, 2).join("; ") + " (ukuran x" + k.unpaidRiskCut.toFixed(2) + ")."
    );
  } else {
    pushLaw("paid_risk", "14. Paid Risks Only", "pass", "Tidak ada unpaid risk signifikan.");
  }

  // 15. Backtest edge decay check
  if (backtestSummary) {
    const rec = Number(backtestSummary.recent_return);
    const old = Number(backtestSummary.older_return);
    if (
      Number.isFinite(rec) &&
      Number.isFinite(old) &&
      (rec <= 0 || (old > 0 && rec < k.decayRatio * old))
    ) {
      factor = Math.min(factor, k.halfCut);
      pushLaw(
        "decay",
        "15. Edge Decay Check",
        "cut",
        "Paruh baru " +
          (rec * 100).toFixed(1) +
          "% vs paruh lama " +
          (old * 100).toFixed(1) +
          "% (ukuran x0.50)."
      );
    } else {
      pushLaw(
        "decay",
        "15. Edge Decay Check",
        "pass",
        "Paruh baru " +
          (rec * 100).toFixed(1) +
          "% vs lama " +
          (old * 100).toFixed(1) +
          "% (konsisten)."
      );
    }
  } else {
    pushLaw("decay", "15. Edge Decay Check", "cut", "Data backtest lokal belum tersedia (x0.50).");
    factor = Math.min(factor, k.halfCut);
  }

  // 16. IDX Liquidity & Anti-ARB floor (>= Rp 5B/day & position <= 1% ADV)
  const adjustedShares = Math.floor((sizing.shares * factor) / k.lotSize) * k.lotSize;
  const adjustedPosRp = adjustedShares * sizing.entry;
  if (avgTurnoverRp < k.minDailyTurnoverRp) {
    pushLaw(
      "liquidity",
      "16. Likuiditas IDX & Anti-ARB",
      "fail",
      "Avg transaksi " +
        formatRpWhole(avgTurnoverRp) +
        "/hr < min " +
        formatRpWhole(k.minDailyTurnoverRp) +
        "/hr (rawan ARB)."
    );
  } else if (avgTurnoverRp > 0 && (adjustedPosRp / avgTurnoverRp) * 100 > k.maxAdvPct) {
    const lFactor = Math.max(
      0.1,
      ((k.maxAdvPct / 100) * avgTurnoverRp) / Math.max(1, adjustedPosRp)
    );
    factor *= lFactor;
    pushLaw(
      "liquidity",
      "16. Likuiditas IDX & Anti-ARB",
      "cut",
      "Posisi > 1% rata-rata transaksi harian (ukuran x" + lFactor.toFixed(2) + ")."
    );
  } else {
    pushLaw(
      "liquidity",
      "16. Likuiditas IDX & Anti-ARB",
      "pass",
      "Avg transaksi " + formatRpWhole(avgTurnoverRp) + "/hr (likuid)."
    );
  }

  // 17. Tail / Gap Stress Test (2 ATR gap past stop <= 3% capital)
  const sharesBeforeTail = Math.floor((sizing.shares * factor) / k.lotSize) * k.lotSize;
  const gapLossRp = sharesBeforeTail * (sizing.riskPerShare + k.gapAtr * atr);
  const gapLossPct = capital > 0 ? (gapLossRp / capital) * 100 : 0;
  if (gapLossPct > k.maxGapLossPct) {
    const gFactor = Math.max(0.1, k.maxGapLossPct / gapLossPct);
    factor *= gFactor;
    pushLaw(
      "tail",
      "17. Gap / ARB Stress Test",
      "cut",
      "Gap " +
        k.gapAtr +
        " ATR berpotensi rugi " +
        gapLossPct.toFixed(2) +
        "% > " +
        k.maxGapLossPct +
        "% (x" +
        gFactor.toFixed(2) +
        ")."
    );
  } else {
    pushLaw(
      "tail",
      "17. Gap / ARB Stress Test",
      "pass",
      "Stres gap " + k.gapAtr + " ATR = " + gapLossPct.toFixed(2) + "% modal."
    );
  }

  // 18. Market Regime IHSG (^JKSE vs SMA200)
  const ihsg = macro && macro.ihsg ? macro.ihsg : null;
  if (ihsg && ihsg.regime === "DEFENSIVE") {
    factor = Math.min(factor, k.halfCut);
    pushLaw(
      "ihsg_regime",
      "18. Market Regime IHSG (SMA200)",
      "cut",
      "IHSG (" +
        Number(ihsg.last || 0).toLocaleString("id-ID") +
        ") di bawah SMA200 (" +
        Number(ihsg.sma200 || 0).toLocaleString("id-ID") +
        ") — mode DEFENSIVE (ukuran x0.50)."
    );
  } else if (ihsg) {
    pushLaw(
      "ihsg_regime",
      "18. Market Regime IHSG (SMA200)",
      "pass",
      "IHSG (" +
        Number(ihsg.last || 0).toLocaleString("id-ID") +
        ") di atas SMA200 (" +
        Number(ihsg.sma200 || 0).toLocaleString("id-ID") +
        ") — mode RISK-ON."
    );
  }

  // Final Lot minimum check (100 lembar)
  const cleanShares = Math.floor((sizing.shares * factor) / k.lotSize) * k.lotSize;
  const cleanLots = cleanShares / k.lotSize;
  if (verdict !== "NO-GO" && cleanLots < 1) {
    pushLaw(
      "lot_min",
      "Minimal 1 Lot (100 Lembar)",
      "fail",
      "Ukuran posisi setelah batas risiko di bawah 1 lot."
    );
  }

  return {
    verdict,
    factor: verdict === "NO-GO" ? 0 : factor,
    results,
    numbers: {
      evR: Number(evR.toFixed(2)),
      pRaw,
      pUsed: Number(pUsed.toFixed(2)),
      fairValue: Math.round(fairValue),
      avgTurnoverRp: Math.round(avgTurnoverRp),
      finalLots: verdict === "NO-GO" ? 0 : cleanLots,
      finalShares: verdict === "NO-GO" ? 0 : cleanShares,
      finalPositionRp: verdict === "NO-GO" ? 0 : cleanShares * sizing.entry,
      finalRiskRp: verdict === "NO-GO" ? 0 : cleanShares * sizing.riskPerShare
    }
  };
}

/**
 * Kalkulator Audit Posisi Eksisting (v3.1.2):
 * Menguji saham yang sudah dimiliki user (qty, avg_price) terhadap harga pasar terkini,
 * ATR14, batas bobot 20%, risiko 1%, serta simulasi Average Down / Average Up & Trailing Stop.
 */
export function computeExistingPositionAudit({
  existingHolding = null,
  verdict = {},
  metrics = {},
  capital = 20_000_000,
  cashRdn = null,
  riskProfile = "moderate"
}) {
  if (!existingHolding) return null;
  const m = getIdxMandate(riskProfile);
  const cap = Math.max(0, Number(capital) || 0);
  const shares = Math.max(0, Math.round(Number(existingHolding.qty) || 0));
  const lots = Math.floor(shares / m.lotSize);
  const avgPrice = Number(existingHolding.avg_price) || 0;
  const livePrice = Number(metrics?.last_close) || Number(existingHolding.last_price) || 0;
  const atr = Number(metrics?.atr14) || 0;

  if (shares <= 0 || avgPrice <= 0 || livePrice <= 0) return null;

  const costBasis = shares * avgPrice;
  const liveMarketValue = shares * livePrice;
  const livePnlRp = liveMarketValue - costBasis;
  const livePnlPct = costBasis > 0 ? (livePnlRp / costBasis) * 100 : 0;
  const weightPct = cap > 0 ? (liveMarketValue / cap) * 100 : 0;

  const maxPosRp = cap * (m.maxPositionPct / 100);
  const remainingRoomRp = Math.max(0, maxPosRp - liveMarketValue);

  const rawStop = Number(verdict?.trailing_stop ?? verdict?.stop);
  const defaultStop = Math.max(1, livePrice - Math.max(1, 1.5 * atr));
  const trailingStop = roundToBeiTick(
    Number.isFinite(rawStop) && rawStop > 0 && rawStop < livePrice ? rawStop : defaultStop,
    "floor"
  );

  const rawAdd = Number(verdict?.add_price ?? verdict?.entry);
  const addPrice = roundToBeiTick(
    Number.isFinite(rawAdd) && rawAdd > 0 ? rawAdd : livePrice,
    "nearest"
  );

  const riskFromLive = Math.max(1, livePrice - trailingStop);
  const rawT1 = Number(verdict?.target_1);
  const rawT2 = Number(verdict?.target_2 ?? verdict?.target);
  const target1 = roundToBeiTick(
    Number.isFinite(rawT1) && rawT1 > livePrice ? rawT1 : livePrice + Math.max(riskFromLive, atr),
    "ceil"
  );
  const target2 = roundToBeiTick(
    Number.isFinite(rawT2) && rawT2 > target1
      ? rawT2
      : livePrice + Math.max(2 * riskFromLive, 2.5 * atr),
    "ceil"
  );

  const hasCashCap = cashRdn !== null && cashRdn !== undefined && Number.isFinite(Number(cashRdn));
  const riskPerAddShare = Math.max(0, addPrice - trailingStop);
  const maxRiskRp = cap * (m.maxRiskPct / 100);
  const addSharesByRisk = riskPerAddShare > 0 ? Math.floor(maxRiskRp / riskPerAddShare) : 0;
  const addSharesByCap = addPrice > 0 ? Math.floor(remainingRoomRp / addPrice) : 0;
  const addSharesByCash = hasCashCap && addPrice > 0 ? Math.floor(Math.max(0, Number(cashRdn)) / (addPrice * 1.0015)) : Infinity;
  const maxAddByRiskCapLots = Math.max(0, Math.floor(Math.min(addSharesByRisk, addSharesByCap) / m.lotSize));
  const safeAddLots = Math.max(0, Math.floor(Math.min(addSharesByRisk, addSharesByCap, addSharesByCash) / m.lotSize));
  const safeAddShares = safeAddLots * m.lotSize;
  const safeAddValueRp = safeAddShares * addPrice;
  const projectedTotalShares = shares + safeAddShares;
  const projectedAvgPrice =
    projectedTotalShares > 0
      ? Math.round((costBasis + safeAddValueRp) / projectedTotalShares)
      : Math.round(avgPrice);
  const projectedWeightPct =
    cap > 0 ? ((liveMarketValue + safeAddValueRp) / cap) * 100 : weightPct;

  const trimPctRaw = Number(verdict?.trim_pct);
  const trimPct =
    Number.isFinite(trimPctRaw) && trimPctRaw > 0 && trimPctRaw <= 100 ? Math.round(trimPctRaw) : 50;
  const suggestedTrimLots = Math.max(1, Math.min(lots, Math.round((lots * trimPct) / 100)));

  return {
    shares,
    lots,
    avgPrice: Math.round(avgPrice),
    livePrice: Math.round(livePrice),
    costBasis: Math.round(costBasis),
    liveMarketValue: Math.round(liveMarketValue),
    livePnlRp: Math.round(livePnlRp),
    livePnlPct,
    weightPct,
    maxPosRp: Math.round(maxPosRp),
    remainingRoomRp: Math.round(remainingRoomRp),
    trailingStop,
    stopInAtr: atr > 0 ? (livePrice - trailingStop) / atr : null,
    isBreakevenProtected: trailingStop >= avgPrice,
    downsideToStopRp: Math.round(Math.max(0, livePrice - trailingStop) * shares),
    downsideToStopPctCap: cap > 0 ? (Math.max(0, livePrice - trailingStop) * shares / cap) * 100 : 0,
    pnlAtStopRp: Math.round((trailingStop - avgPrice) * shares),
    addPrice,
    isAvgDown: addPrice < avgPrice,
    target1,
    target2,
    rewardRiskFromLive: riskFromLive > 0 ? (target2 - livePrice) / riskFromLive : 0,
    safeAddLots,
    cashCapped: hasCashCap && Math.floor(addSharesByCash / m.lotSize) < maxAddByRiskCapLots,
    safeAddShares,
    safeAddValueRp: Math.round(safeAddValueRp),
    projectedAvgPrice,
    projectedWeightPct,
    trimPct,
    suggestedTrimLots
  };
}

export function evaluatePositionAuditLaws({
  judgeVerdict = {},
  backtestSummary = null,
  metrics = {},
  macro = null,
  posAudit = null,
  capital = 20_000_000,
  riskProfile = "moderate"
}) {
  if (!posAudit) return null;
  const k = getIdxMandate(riskProfile);
  const results = [];
  let addFactor = 1.0;
  let blockAddReason = "";

  function pushLaw(id, name, status, detail) {
    results.push({ id, name, status, detail });
  }

  const lastClose = Number(metrics?.last_close) || posAudit.livePrice;
  const sma20 = Number(metrics?.sma20) || lastClose;
  const sma50 = Number(metrics?.sma50) || lastClose;
  const atr = Number(metrics?.atr14) || 0;
  const avgTurnoverRp =
    Number(metrics?.avg_turnover_rp) || (Number(metrics?.avg_volume_20d) || 0) * lastClose;

  // 1. Bobot posisi vs batas 20% ekuitas
  if (posAudit.weightPct > k.maxPositionPct) {
    blockAddReason = "Bobot saat ini sudah melewati batas maksimal 20% ekuitas.";
    pushLaw(
      "pos_weight",
      "1. Batas Konsentrasi 20%",
      "fail",
      "Bobot " +
        posAudit.weightPct.toFixed(1) +
        "% > 20% (overweight " +
        formatRpWhole(posAudit.liveMarketValue - posAudit.maxPosRp) +
        ") — dilarang tambah posisi."
    );
  } else if (posAudit.weightPct > 15) {
    addFactor = Math.min(addFactor, 0.5);
    pushLaw(
      "pos_weight",
      "1. Batas Konsentrasi 20%",
      "cut",
      "Bobot " +
        posAudit.weightPct.toFixed(1) +
        "% (sisa ruang " +
        formatRpWhole(posAudit.remainingRoomRp) +
        " menuju 20%)."
    );
  } else {
    pushLaw(
      "pos_weight",
      "1. Batas Konsentrasi 20%",
      "pass",
      "Bobot " +
        posAudit.weightPct.toFixed(1) +
        "% <= 20% (sisa ruang " +
        formatRpWhole(posAudit.remainingRoomRp) +
        ")."
    );
  }

  // 2. Anti-Pisau Jatuh (Tren & Guardrail Average Down)
  const aboveSma50 = lastClose >= sma50;
  const aboveSma20 = lastClose >= sma20;
  if (!aboveSma50 && posAudit.livePnlPct <= -12) {
    if (!blockAddReason) {
      blockAddReason = "Harga masih di bawah SMA50 dengan floating loss > 12% (risiko pisau jatuh).";
    }
    pushLaw(
      "falling_knife",
      "2. Guardrail Anti-Pisau Jatuh",
      "fail",
      "Close " +
        formatRpWhole(lastClose) +
        " < SMA50 (" +
        formatRpWhole(sma50) +
        ") & floating " +
        posAudit.livePnlPct.toFixed(1) +
        "% — jangan avg down sebelum stabil."
    );
  } else if (!aboveSma50) {
    addFactor = Math.min(addFactor, 0.5);
    pushLaw(
      "falling_knife",
      "2. Guardrail Anti-Pisau Jatuh",
      "cut",
      "Harga di bawah SMA50 (" +
        formatRpWhole(sma50) +
        ") — bila avg down, ukuran wajib dipotong 50%."
    );
  } else {
    pushLaw(
      "falling_knife",
      "2. Guardrail Anti-Pisau Jatuh",
      "pass",
      "Tren terjaga (Close >= SMA50 " +
        formatRpWhole(sma50) +
        (aboveSma20 ? " & >= SMA20)." : ", pullback sehat di bawah SMA20).")
    );
  }

  // 3. Proteksi Stop Loss / Trailing Stop
  if (posAudit.stopInAtr !== null && posAudit.stopInAtr < k.minStopAtr) {
    pushLaw(
      "stop_guard",
      "3. Jarak Trailing Stop / Cut Loss",
      "cut",
      "Stop " +
        formatRpWhole(posAudit.trailingStop) +
        " terlalu mepet (" +
        posAudit.stopInAtr.toFixed(2) +
        " ATR, rawan kena noise)."
    );
  } else {
    pushLaw(
      "stop_guard",
      "3. Jarak Trailing Stop / Cut Loss",
      "pass",
      "Stop " +
        formatRpWhole(posAudit.trailingStop) +
        " (" +
        (posAudit.stopInAtr !== null ? posAudit.stopInAtr.toFixed(2) + " ATR" : "-") +
        ")" +
        (posAudit.isBreakevenProtected
          ? " · Sudah RISK-FREE di atas Avg Price."
          : " · P&L jika tersentuh: " + formatRpWhole(posAudit.pnlAtStopRp) + ".")
    );
  }

  // 4. Reward:Risk ke depan dari harga live
  if (posAudit.rewardRiskFromLive < k.minRewardRisk) {
    if (!blockAddReason) {
      blockAddReason = "R:R ke depan dari harga saat ini < 1.5R (upside terbatas dibanding risiko stop).";
    }
    pushLaw(
      "forward_rr",
      "4. Forward Reward:Risk (>= 1.5R)",
      "fail",
      "R:R ke depan " +
        posAudit.rewardRiskFromLive.toFixed(2) +
        "R < 1.5R (T2 " +
        formatRpWhole(posAudit.target2) +
        " vs Stop " +
        formatRpWhole(posAudit.trailingStop) +
        ")."
    );
  } else {
    pushLaw(
      "forward_rr",
      "4. Forward Reward:Risk (>= 1.5R)",
      "pass",
      "R:R ke depan " + posAudit.rewardRiskFromLive.toFixed(2) + "R (layak dipertahankan)."
    );
  }

  // 5. Positive Forward EV (Fee IDX 0.40%)
  const pRaw = Number(judgeVerdict?.p_win);
  const pSafe = Number.isFinite(pRaw) && pRaw > 0 && pRaw < 1 ? pRaw : 0.45;
  const pUsed = Math.max(0.05, pSafe - k.pMargin);
  const riskPerShare = Math.max(1, posAudit.livePrice - posAudit.trailingStop);
  const costRp = posAudit.livePrice * (k.feeBps / 10_000) + k.slippageAtr * atr;
  const costR = costRp / riskPerShare;
  const t1R = Math.max(0.1, (posAudit.target1 - posAudit.livePrice) / riskPerShare);
  const t2R = Math.max(0.1, (posAudit.target2 - posAudit.livePrice) / riskPerShare);
  const evR = pUsed * (0.5 * t1R + 0.5 * t2R) - (1 - pUsed) * 1.0 - costR;
  if (evR <= 0) {
    if (!blockAddReason) blockAddReason = "Expected Value (EV) ke depan negatif setelah biaya transaksi.";
    pushLaw(
      "forward_ev",
      "5. Positive Forward EV (Fee 0,40%)",
      "fail",
      "EV " + evR.toFixed(2) + "R <= 0 (p_win " + Math.round(pSafe * 100) + "%)."
    );
  } else {
    pushLaw(
      "forward_ev",
      "5. Positive Forward EV (Fee 0,40%)",
      "pass",
      "EV +" + evR.toFixed(2) + "R (p_win " + Math.round(pSafe * 100) + "% -> pakai " + Math.round(pUsed * 100) + "%)."
    );
  }

  // 6. Likuiditas Harian IDX (kemudahan keluar / jual)
  const advSharePct = avgTurnoverRp > 0 ? (posAudit.liveMarketValue / avgTurnoverRp) * 100 : 100;
  if (avgTurnoverRp < k.minDailyTurnoverRp) {
    if (!blockAddReason) blockAddReason = "Likuiditas harian di bawah Rp 5 M/hari (rawan susah jual/ARB).";
    pushLaw(
      "liquidity",
      "6. Likuiditas Harian & Exit Safety",
      "fail",
      "Avg transaksi " +
        formatRpWhole(avgTurnoverRp) +
        "/hr < Rp 5.000.000.000/hr — hati-hati susah jual jika terjadi ARB."
    );
  } else if (advSharePct > k.maxAdvPct) {
    addFactor = Math.min(addFactor, 0.5);
    pushLaw(
      "liquidity",
      "6. Likuiditas Harian & Exit Safety",
      "cut",
      "Nilai posisi " + advSharePct.toFixed(2) + "% dari transaksi harian (> 1% ADV)."
    );
  } else {
    pushLaw(
      "liquidity",
      "6. Likuiditas Harian & Exit Safety",
      "pass",
      "Avg transaksi " + formatRpWhole(avgTurnoverRp) + "/hr (posisi " + advSharePct.toFixed(3) + "% ADV — sangat mudah keluar)."
    );
  }

  // 7. Gap / ARB Stress Test pada posisi berjalan
  const gapLossRp = posAudit.shares * (riskPerShare + k.gapAtr * atr);
  const gapLossPct = capital > 0 ? (gapLossRp / capital) * 100 : 0;
  if (gapLossPct > k.maxGapLossPct) {
    if (!blockAddReason) {
      blockAddReason = "Eksposur gap 2 ATR pada posisi eksisting sudah melewati 3% total ekuitas.";
    }
    pushLaw(
      "tail_pos",
      "7. Gap / ARB Stress Test Posisi",
      "fail",
      "Jika gap " +
        k.gapAtr +
        " ATR menembus stop, risiko = " +
        gapLossPct.toFixed(2) +
        "% ekuitas (> 3% batas aman — pertimbangkan trim)."
    );
  } else {
    pushLaw(
      "tail_pos",
      "7. Gap / ARB Stress Test Posisi",
      "pass",
      "Stres gap " + k.gapAtr + " ATR = " + gapLossPct.toFixed(2) + "% dari total ekuitas (<= 3%)."
    );
  }

  // 8. Unpaid Risks
  const unpaidRisks = Array.isArray(judgeVerdict?.unpaid_risks)
    ? judgeVerdict.unpaid_risks.filter((x) => {
        const s = String(x || "").trim();
        return s.length > 0 && !/^(tidak ada|none|nihil|kosong|-|n\/a)$/i.test(s);
      })
    : [];
  if (unpaidRisks.length > 0) {
    addFactor = Math.min(addFactor, k.unpaidRiskCut);
    pushLaw(
      "unpaid",
      "8. Paid Risks Only",
      "cut",
      unpaidRisks.length + " risiko tanpa kompensasi: " + unpaidRisks.slice(0, 2).join("; ")
    );
  } else {
    pushLaw("unpaid", "8. Paid Risks Only", "pass", "Tidak ada unpaid risk kritis terdeteksi.");
  }

  // 9. Backtest Decay Check
  if (backtestSummary) {
    const rec = Number(backtestSummary.recent_return);
    const old = Number(backtestSummary.older_return);
    if (Number.isFinite(rec) && Number.isFinite(old) && (rec <= 0 || (old > 0 && rec < k.decayRatio * old))) {
      addFactor = Math.min(addFactor, 0.5);
      pushLaw(
        "decay",
        "9. Backtest Momentum Check",
        "cut",
        "Momentum paruh baru (" + (rec * 100).toFixed(1) + "%) melemah vs lama (" + (old * 100).toFixed(1) + "%)."
      );
    } else {
      pushLaw(
        "decay",
        "9. Backtest Momentum Check",
        "pass",
        "Paruh baru " + (rec * 100).toFixed(1) + "% vs lama " + (old * 100).toFixed(1) + "%."
      );
    }
  }

  // 10. Thesis & Invalidation
  const thesis = String(judgeVerdict?.thesis || "").trim();
  const invalidation = String(judgeVerdict?.invalidation || "").trim();
  pushLaw(
    "thesis",
    "10. Keutuhan Tesis & Batas Batal",
    thesis && invalidation ? "pass" : "fail",
    invalidation ? "Batal jika: " + invalidation.slice(0, 110) : "Batas invalidation belum ditentukan."
  );

  // 11. Market Regime IHSG (SMA200)
  const ihsgPos = macro && macro.ihsg ? macro.ihsg : null;
  if (ihsgPos && ihsgPos.regime === "DEFENSIVE") {
    addFactor = Math.min(addFactor, 0.5);
    pushLaw(
      "ihsg_regime_pos",
      "11. Market Regime IHSG (SMA200)",
      "cut",
      "IHSG di bawah SMA200 (" +
        Number(ihsgPos.sma200 || 0).toLocaleString("id-ID") +
        ") — kurangi agresivitas tambah posisi (x0.50)."
    );
  } else if (ihsgPos) {
    pushLaw(
      "ihsg_regime_pos",
      "11. Market Regime IHSG (SMA200)",
      "pass",
      "IHSG di atas SMA200 — kondisi pasar RISK-ON."
    );
  }

  // Determine final guarded action
  const aiActionRaw = String(judgeVerdict?.position_action || "HOLD").toUpperCase().trim();
  let finalAction = "HOLD";
  let overrideNote = "";

  if (aiActionRaw === "EXIT") {
    finalAction = "EXIT";
  } else if (aiActionRaw === "TRIM") {
    finalAction = "TRIM";
  } else if (aiActionRaw === "ADD_AVG_DOWN" || aiActionRaw === "ADD_AVG_UP" || aiActionRaw === "ADD") {
    const adjustedAddLots = Math.floor(posAudit.safeAddLots * addFactor);
    if (blockAddReason) {
      finalAction = posAudit.weightPct > k.maxPositionPct ? "TRIM" : "HOLD";
      overrideNote = "Hard Rule menahan saran tambah posisi: " + blockAddReason;
    } else if (adjustedAddLots < 1) {
      finalAction = "HOLD";
      overrideNote = "Ruang tambah posisi di bawah 1 lot sesuai batas risiko 1% & cap 20% — biarkan dulu (HOLD).";
    } else {
      finalAction = posAudit.isAvgDown ? "ADD (AVG DOWN)" : "ADD (AVG UP)";
    }
  } else {
    if (posAudit.weightPct > k.maxPositionPct + 5) {
      finalAction = "TRIM";
      overrideNote = "Bobot posisi > 25% ekuitas — disarankan trim sebagian untuk jaga risiko.";
    } else {
      finalAction = "HOLD";
    }
  }

  const finalAddLots =
    finalAction.startsWith("ADD") ? Math.max(0, Math.floor(posAudit.safeAddLots * addFactor)) : 0;
  const finalAddValueRp = finalAddLots * k.lotSize * posAudit.addPrice;
  const finalProjectedAvg =
    finalAddLots > 0
      ? Math.round((posAudit.costBasis + finalAddValueRp) / (posAudit.shares + finalAddLots * k.lotSize))
      : posAudit.avgPrice;

  return {
    finalAction,
    overrideNote,
    addFactor,
    results,
    numbers: {
      evR: Number(evR.toFixed(2)),
      pRaw: pSafe,
      pUsed: Number(pUsed.toFixed(2)),
      avgTurnoverRp: Math.round(avgTurnoverRp),
      finalAddLots,
      finalAddShares: finalAddLots * k.lotSize,
      finalAddValueRp: Math.round(finalAddValueRp),
      finalProjectedAvg,
      suggestedTrimLots: finalAction === "TRIM" ? posAudit.suggestedTrimLots : finalAction === "EXIT" ? posAudit.lots : 0
    }
  };
}

export function renderIdxPineScript({
  symbol,
  side = "long",
  verdict = "NO-GO",
  entry = 0,
  stop = 0,
  t1 = 0,
  t2 = 0,
  lots = 0,
  avgPrice = 0,
  thesis = ""
}) {
  const { base, tvSymbol } = normalizeIdxTicker(symbol);
  const cleanThesis = String(thesis || "IDX AI Desk setup")
    .replace(/"/g, "'")
    .replace(/\r?\n/g, " ")
    .slice(0, 72);
  const cleanSide = side === "long" ? "long" : "none";
  const cleanVerdict = String(verdict || "NO-GO").replace(/"/g, "'").slice(0, 20);
  const eNum = Number(entry) || 0;
  const sNum = Number(stop) || 0;
  const t1Num = Number(t1) || 0;
  const t2Num = Number(t2) || 0;
  const avgNum = Number(avgPrice) || 0;
  const safeLots = Math.max(0, Number(lots) || 0);

  const lines = [
    "//@version=6",
    "// IDX AI Trading Desk - Levels & Position Audit for " + tvSymbol + " (" + base + ")",
    "// Research & decision support only. Not financial advice.",
    'indicator("IDX Desk: ' +
      base +
      '", overlay = true, max_boxes_count = 10, max_lines_count = 25, max_labels_count = 20)',
    "",
    'string iSymbol  = input.string("' + tvSymbol + '", "IDX Symbol")',
    'string iSide    = input.string("' + cleanSide + '", "Side", options = ["long", "none"])',
    'string iVerdict = input.string("' + cleanVerdict + '", "Action / Verdict")',
    "float  iAvgPx   = input.float(" + avgNum + ', "My Avg Price (0 = none)")',
    "float  iEntry   = input.float(" + eNum + ', "Entry / Ref Price")',
    "float  iStop    = input.float(" + sNum + ', "Stop / Trailing Stop")',
    "float  iT1      = input.float(" + t1Num + ', "Target 1")',
    "float  iT2      = input.float(" + t2Num + ', "Target 2")',
    "int    iLots    = input.int(" + safeLots + ', "Lots")',
    'string iThesis  = input.string("' + cleanThesis + '", "Thesis")',
    'int    iBarsRt  = input.int(20, "Bars to right", minval = 1)',
    "",
    "color cGreen = #10b981",
    "color cRed   = #ef4444",
    "color cAmber = #eab308",
    "color cBlue  = #38bdf8",
    "color cPanel = #09090b",
    "",
    'bool hasTrade = iSide == "long" and iEntry > 0 and iStop > 0 and iT2 > 0',
    'bool isPositive = iVerdict == "GO" or iVerdict == "HOLD" or str.startswith(iVerdict, "ADD")',
    'bool isWarn = iVerdict == "GO SMALLER" or iVerdict == "TRIM"',
    "color cVerdict = isPositive ? cGreen : isWarn ? cAmber : cRed",
    "",
    "var table panel = table.new(position.top_right, 2, 8, bgcolor = cPanel, frame_color = #27272a, frame_width = 1, border_color = #18181b, border_width = 1)",
    "",
    "if barstate.islast",
    "    int x1 = time",
    "    int x2 = time + iBarsRt * timeframe.in_seconds() * 1000",
    "    if hasTrade",
    '        box.new(x1, iEntry, x2, iStop, xloc = xloc.bar_time, border_color = cRed, bgcolor = color.new(cRed, 78), text = "RISK", text_color = color.white, text_size = size.small)',
    '        box.new(x1, iT2, x2, iEntry, xloc = xloc.bar_time, border_color = cGreen, bgcolor = color.new(cGreen, 78), text = "REWARD", text_color = color.white, text_size = size.small)',
    "        line.new(x1, iEntry, x2, iEntry, xloc = xloc.bar_time, color = cAmber, width = 2)",
    "        line.new(x1, iStop, x2, iStop, xloc = xloc.bar_time, color = cRed, width = 2)",
    "        line.new(x1, iT1, x2, iT1, xloc = xloc.bar_time, color = #34d399, style = line.style_dashed, width = 1)",
    "        line.new(x1, iT2, x2, iT2, xloc = xloc.bar_time, color = cGreen, width = 2)",
    "    if iAvgPx > 0",
    "        line.new(x1 - 15 * timeframe.in_seconds() * 1000, iAvgPx, x2, iAvgPx, xloc = xloc.bar_time, color = cBlue, style = line.style_dashed, width = 2)",
    '    table.cell(panel, 0, 0, "IDX DESK", text_color = #10b981, text_size = size.small)',
    "    table.cell(panel, 1, 0, iSymbol, text_color = color.white, text_size = size.small)",
    "    table.cell(panel, 0, 1, iVerdict, bgcolor = cVerdict, text_color = #09090b, text_size = size.normal)",
    "    table.merge_cells(panel, 0, 1, 1, 1)",
    '    table.cell(panel, 0, 2, "My Avg", text_color = #a1a1aa, text_size = size.small)',
    '    table.cell(panel, 1, 2, iAvgPx > 0 ? str.tostring(iAvgPx, format.mintick) : "-", text_color = cBlue, text_size = size.small)',
    '    table.cell(panel, 0, 3, "Entry/Ref", text_color = #a1a1aa, text_size = size.small)',
    "    table.cell(panel, 1, 3, str.tostring(iEntry, format.mintick), text_color = cAmber, text_size = size.small)",
    '    table.cell(panel, 0, 4, "Stop", text_color = #a1a1aa, text_size = size.small)',
    "    table.cell(panel, 1, 4, str.tostring(iStop, format.mintick), text_color = cRed, text_size = size.small)",
    '    table.cell(panel, 0, 5, "T1 / T2", text_color = #a1a1aa, text_size = size.small)',
    '    table.cell(panel, 1, 5, str.tostring(iT1, format.mintick) + " / " + str.tostring(iT2, format.mintick), text_color = cGreen, text_size = size.small)',
    '    table.cell(panel, 0, 6, "Lots", text_color = #a1a1aa, text_size = size.small)',
    '    table.cell(panel, 1, 6, str.tostring(iLots) + " lot (" + str.tostring(iLots * 100) + " lbr)", text_color = color.white, text_size = size.small)',
    '    table.cell(panel, 0, 7, "Thesis", text_color = #a1a1aa, text_size = size.small)',
    "    table.cell(panel, 1, 7, iThesis, text_color = color.white, text_size = size.tiny)"
  ];
  return lines.join("\n");
}

/**
 * Porting paper.py untuk Stockbit IDX:
 * Memecah eksekusi menjadi 2 Tranche (50% TP di Target 1 + geser Stop ke Breakeven,
 * 50% biarkan jalan ke Target 2) serta menghasilkan checklist order siap tempel.
 */
export function buildIdxExecutionPlan({
  symbol = "",
  action = "NO-GO",
  entry = 0,
  stop = 0,
  target1 = 0,
  target2 = 0,
  lots = 0,
  avgPrice = 0
}) {
  const { base, tvSymbol } = normalizeIdxTicker(symbol);
  const safeLots = Math.max(0, Math.floor(Number(lots) || 0));
  const act = String(action || "NO-GO").toUpperCase();
  const isNoAction = act === "NO-GO" || safeLots <= 0;
  const ePx = Math.round(Number(entry) || 0);
  const sPx = Math.round(Number(stop) || 0);
  const t1Px = Math.round(Number(target1) || 0);
  const t2Px = Math.round(Number(target2) || 0);
  const avgPx = Math.round(Number(avgPrice) || 0);

  if (isNoAction) {
    return {
      active: false,
      symbol: base,
      action: act,
      tranches: [],
      checklistText:
        "[" + tvSymbol + "] Aksi: " + act + " — Tidak ada order beli/jual yang dieksekusi."
    };
  }

  if (act === "EXIT") {
    const text = [
      "=== STOCKBIT EXECUTION PLAN: " + tvSymbol + " (EXIT PENUH) ===",
      "1. Jual seluruh posisi: " + safeLots + " lot (" + (safeLots * 100).toLocaleString("id-ID") + " lbr)",
      "2. Acuan harga pasar / cut loss: " + formatRpWhole(sPx || ePx),
      "3. Hindari menunda keluar jika harga menembus batas invalidation."
    ].join("\n");
    return {
      active: true,
      symbol: base,
      action: act,
      tranches: [
        {
          label: "Exit Penuh",
          lots: safeLots,
          price: sPx || ePx,
          stop: sPx,
          note: "Tutup 100% posisi untuk proteksi modal."
        }
      ],
      checklistText: text
    };
  }

  if (act === "TRIM") {
    const text = [
      "=== STOCKBIT EXECUTION PLAN: " + tvSymbol + " (TRIM SEBAGIAN) ===",
      "1. Kurangi posisi (Sell Limit): " + safeLots + " lot @ " + formatRpWhole(ePx),
      "2. Pasang Trailing Stop untuk sisa lot di: " + formatRpWhole(sPx),
      "3. Biarkan sisa lot menuju Target 1 (" + formatRpWhole(t1Px) + ") / Target 2 (" + formatRpWhole(t2Px) + ")."
    ].join("\n");
    return {
      active: true,
      symbol: base,
      action: act,
      tranches: [
        {
          label: "Trim Sebagian",
          lots: safeLots,
          price: ePx,
          stop: sPx,
          note: "Amankan sebagian profit / turunkan bobot ke <= 20% ekuitas."
        }
      ],
      checklistText: text
    };
  }

  // GO, GO SMALLER, HOLD, ADD (AVG DOWN / AVG UP) -> 2-Tranche Split
  const q1 = safeLots === 1 ? 1 : Math.floor(safeLots / 2);
  const q2 = safeLots === 1 ? 0 : safeLots - q1;
  const bePrice = avgPx > 0 ? avgPx : ePx;

  const tranches =
    q2 > 0
      ? [
          {
            label: "Tranche 1 (Amankan 1R)",
            lots: q1,
            price: t1Px,
            stop: sPx,
            note: "TP 50% posisi di T1 (" + formatRpWhole(t1Px) + "), lalu geser Stop sisa lot ke Breakeven (" + formatRpWhole(bePrice) + ")."
          },
          {
            label: "Tranche 2 (Runner ke T2)",
            lots: q2,
            price: t2Px,
            stop: bePrice,
            note: "Biarkan sisa " + q2 + " lot lari ke T2 (" + formatRpWhole(t2Px) + ") dengan Trailing Stop aktif."
          }
        ]
      : [
          {
            label: "Tranche Tunggal (1 Lot)",
            lots: 1,
            price: t2Px,
            stop: sPx,
            note: "Ukuran 1 lot — pasang Auto-Order Stop Loss di " + formatRpWhole(sPx) + " dan TP di " + formatRpWhole(t2Px) + "."
          }
        ];

  const isBuyAction = act === "GO" || act === "GO SMALLER" || act.startsWith("ADD");
  const lines = [
    "=== STOCKBIT EXECUTION PLAN: " + tvSymbol + " (" + act + ") ===",
    isBuyAction
      ? "Entry Buy Limit: " + safeLots + " lot @ " + formatRpWhole(ePx) + " (Est. " + formatRpWhole(safeLots * 100 * ePx) + ")"
      : "Posisi Ditahan: " + safeLots + " lot (Avg " + formatRpWhole(bePrice) + ")",
    "Auto-Order Stop Loss / Trailing Stop: " + formatRpWhole(sPx),
    q2 > 0
      ? "Take Profit Tranche 1 (50%): " + q1 + " lot @ " + formatRpWhole(t1Px) + " -> setelah kena, geser Stop ke " + formatRpWhole(bePrice)
      : "Take Profit (100%): 1 lot @ " + formatRpWhole(t2Px)
  ];
  if (q2 > 0) {
    lines.push("Take Profit Tranche 2 (50%): " + q2 + " lot @ " + formatRpWhole(t2Px));
  }

  return {
    active: true,
    symbol: base,
    action: act,
    tranches,
    checklistText: lines.join("\n")
  };
}

export function getWibClockInfo(nowDate = new Date()) {
  const ms = nowDate instanceof Date ? nowDate.getTime() : Number(nowDate) || Date.now();
  const wib = new Date(ms + 7 * 3600 * 1000);
  const year = wib.getUTCFullYear();
  const month = String(wib.getUTCMonth() + 1).padStart(2, "0");
  const day = String(wib.getUTCDate()).padStart(2, "0");
  const hourWib = wib.getUTCHours();
  const minuteWib = wib.getUTCMinutes();
  return {
    dateKeyWib: `${year}-${month}-${day}`,
    hourWib,
    minuteWib,
    timeLabelWib: `${String(hourWib).padStart(2, "0")}:${String(minuteWib).padStart(2, "0")} WIB`,
    isMorningWindow: hourWib >= 6 && hourWib < 10
  };
}

function isListedIdxEquitySymbol(symbol = "") {
  const s = String(symbol || "").toUpperCase().trim().replace(/\.JK$/, "");
  if (!/^[A-Z]{4}$/.test(s)) return false;
  if (/^(FR|PBS|SR|ST|SBR|ORI)/.test(s)) return false;
  return true;
}

export function evaluateMorningPortfolioGuard({
  stockHoldings = [],
  cashRdn = 0,
  cashBca = 0,
  lossThresholdPct = 10,
  holdCommitments = {},
  nowDate = new Date()
}) {
  const cleanLossPct = Math.min(40, Math.max(3, Math.abs(Number(lossThresholdPct) || 10)));
  const cleanRdn = Math.max(0, Math.round(Number(cashRdn) || 0));
  const cleanBca = Math.max(0, Math.round(Number(cashBca) || 0));
  const totalLiquidCash = cleanRdn + cleanBca;
  const wibClock = getWibClockInfo(nowDate);

  const equityPositions = (stockHoldings || [])
    .map((raw) => {
      const symbol = String(raw?.symbol || "").toUpperCase().trim();
      const shares = Math.max(0, Math.round(Number(raw?.qty) || 0));
      const lots = Math.floor(shares / 100);
      const avgPrice = Number(raw?.avg_price) || 0;
      const livePrice = Number(raw?.last_price) || Number(raw?.live_price) || avgPrice;
      const buyVal = Number(raw?.buy_value) || shares * avgPrice;
      const marketVal = Number(raw?.market_value) || shares * livePrice;
      const pnlRp = Number.isFinite(Number(raw?.unrealized_rp))
        ? Number(raw.unrealized_rp)
        : marketVal - buyVal;
      const pnlPct = Number.isFinite(Number(raw?.unrealized_pct))
        ? Number(raw.unrealized_pct)
        : buyVal > 0
        ? (pnlRp / buyVal) * 100
        : 0;
      return {
        symbol,
        shares,
        lots,
        avgPrice,
        livePrice,
        buyVal,
        marketVal,
        pnlRp,
        pnlPct
      };
    })
    .filter((p) => isListedIdxEquitySymbol(p.symbol) && p.lots >= 1 && p.marketVal > 0 && p.livePrice > 0);

  const totalStockValue = Math.round(equityPositions.reduce((sum, p) => sum + p.marketVal, 0));
  const equityPlusRdn = totalStockValue + cleanRdn;
  const isCashCriticallyDry = equityPositions.length > 0 && totalLiquidCash <= 0;

  const alerts = [];
  for (let i = 0; i < equityPositions.length; i++) {
    const p = equityPositions[i];
    const weightPct = equityPlusRdn > 0 ? (p.marketVal / equityPlusRdn) * 100 : 0;
    const breachedLoss = p.pnlPct <= -cleanLossPct;
    const dryCashLaggard = isCashCriticallyDry && p.pnlPct <= -5;
    const commitment = holdCommitments && holdCommitments[p.symbol] ? holdCommitments[p.symbol] : null;
    const committedStop = Number(commitment?.stopPrice) || 0;
    const stopBreached = committedStop > 0 && p.livePrice <= committedStop;

    if (!breachedLoss && !dryCashLaggard && !stopBreached) continue;

    const lotValueRp = p.livePrice * 100;
    const severeLoss = p.pnlPct <= -Math.max(15, cleanLossPct * 1.4);
    const suggestedLots =
      stopBreached || severeLoss
        ? p.lots
        : Math.max(1, Math.min(p.lots, Math.round(p.lots * 0.5)));

    const action = suggestedLots >= p.lots ? "EXIT" : "TRIM " + suggestedLots + " LOT";
    const freedCashRp = Math.round(suggestedLots * lotValueRp);
    const projectedRdnRp = cleanRdn + freedCashRp;
    const projectedTotalLiquidRp = totalLiquidCash + freedCashRp;
    const liquidPctBefore = totalStockValue > 0 ? (totalLiquidCash / (totalStockValue + totalLiquidCash)) * 100 : 100;
    const liquidPctAfter = totalStockValue > 0 ? (projectedTotalLiquidRp / (totalStockValue + totalLiquidCash)) * 100 : 100;

    const lossRatio = Math.max(-0.95, p.pnlPct / 100);
    const recoveryNeededPct = lossRatio < 0 ? ((1 / (1 + lossRatio)) - 1) * 100 : 0;
    const worseDrawdownPct = Math.max(-70, Math.min(-25, Math.round(p.pnlPct * 1.75)));
    const recoveryIfWorsePct = ((1 / (1 + worseDrawdownPct / 100)) - 1) * 100;

    const severityScore =
      (stopBreached ? 200 : 0) +
      Math.abs(Math.min(0, p.pnlPct)) * 2 +
      weightPct +
      (isCashCriticallyDry ? 20 : 0);

    const briefReason = stopBreached
      ? `Harga ${formatRpWhole(p.livePrice)} sudah menembus batas cutloss yang kamu catat (${formatRpWhole(committedStop)}). Lepas ${suggestedLots} lot untuk hentikan loss & cairkan ${formatRpWhole(freedCashRp)}.`
      : isCashCriticallyDry
      ? `Sedang ${p.pnlPct.toFixed(1)}% saat kas likuid (RDN + BCA) sedang kosong. Jual ${suggestedLots} lot mencairkan ${formatRpWhole(freedCashRp)} biar punya ruang gerak tanpa panik.`
      : `Sudah ${p.pnlPct.toFixed(1)}% (butuh +${recoveryNeededPct.toFixed(1)}% cuma untuk balik modal). Melepas ${suggestedLots} lot langsung mengamankan ${formatRpWhole(freedCashRp)} likuid dibanding risiko turun lebih dalam.`;

    alerts.push({
      symbol: p.symbol,
      lots: p.lots,
      avgPrice: Math.round(p.avgPrice),
      livePrice: Math.round(p.livePrice),
      marketValue: Math.round(p.marketVal),
      pnlRp: Math.round(p.pnlRp),
      pnlPct: Number(p.pnlPct.toFixed(1)),
      weightPct: Number(weightPct.toFixed(1)),
      action,
      suggestedLots,
      freedCashRp,
      projectedRdnRp,
      projectedTotalLiquidRp,
      liquidPctBefore: Number(liquidPctBefore.toFixed(1)),
      liquidPctAfter: Number(liquidPctAfter.toFixed(1)),
      recoveryNeededPct: Number(recoveryNeededPct.toFixed(1)),
      worseDrawdownPct,
      recoveryIfWorsePct: Number(recoveryIfWorsePct.toFixed(1)),
      stopBreached,
      committedStopPrice: committedStop,
      commitmentNote: commitment?.note || "",
      severityScore,
      briefReason,
      zeroBiasQuestion: `Kalau hari ini di RDN sudah pegang cash ${formatRpWhole(freedCashRp)}, apakah kamu yakin masih mau beli ${p.symbol} di harga ${formatRpWhole(p.livePrice)}?`
    });
  }

  alerts.sort((a, b) => b.severityScore - a.severityScore);

  return {
    totalStockValue,
    cashRdn: cleanRdn,
    cashBca: cleanBca,
    totalLiquidCash,
    isCashCriticallyDry,
    lossThresholdPct: cleanLossPct,
    alerts,
    topAlert: alerts[0] || null,
    hasAlerts: alerts.length > 0 || isCashCriticallyDry,
    wibClock
  };
}

export function shouldAutoShowMorningGuard(storedState = null, nowDate = new Date(), hasAlerts = false) {
  if (!hasAlerts) return false;
  const clock = getWibClockInfo(nowDate);
  if (!clock.isMorningWindow) return false;

  const nowMs = nowDate instanceof Date ? nowDate.getTime() : Number(nowDate) || Date.now();
  const sameDay = storedState && storedState.dateKey === clock.dateKeyWib;
  if (!sameDay) return true; // Reminder 1/2

  if (storedState.completedToday) return false;
  const showCount = Number(storedState.showCount) || 0;
  if (showCount >= 2) return false; // Min 2 automatic reminders (max 2 unless manually reopened)

  const lastMs = Number(storedState.lastShownMs) || 0;
  const lastClock = lastMs > 0 ? getWibClockInfo(lastMs) : null;
  const crossedMarketOpen =
    Boolean(lastClock) &&
    (lastClock.hourWib < 8 || (lastClock.hourWib === 8 && lastClock.minuteWib < 55)) &&
    (clock.hourWib > 8 || (clock.hourWib === 8 && clock.minuteWib >= 55));

  if (crossedMarketOpen) return true; // Reminder 2/2 automatically at 08:55–10:00 market open
  return nowMs - lastMs >= 20 * 60 * 1000; // Or after 20 min later in the morning
}
