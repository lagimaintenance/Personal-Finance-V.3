import { formatRpWhole } from "./formatters.js";

function cleanAiFragment(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s
    .replace(/\(DATA\s+TERVERIFIKASI(?:\s*\/\s*KETERBATASAN)?\)/gi, "")
    .replace(/\[(?:DeepSeek|NVIDIA|Gemini|Z\.ai)\]\s*/gi, "")
    .replace(/\bDATA\s+TERVERIFIKASI\b[:\s-]*/gi, "")
    .replace(/\breliable\s*=\s*(?:true|false)\b/gi, "")
    .replace(/\bemiten_edge\b/gi, "saham andalan")
    .replace(/\bemiten_anti_edge\b/gi, "saham yang sering rugi")
    .replace(/\bIHSG\s+DEFENSIVE\b/gi, "IHSG sedang lesu")
    .replace(/\bIHSG\s+RISK[_ -]?ON\b/gi, "IHSG sedang kondusif")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  return s;
}

function shortenSentence(text, maxLen = 150) {
  const clean = cleanAiFragment(text);
  if (!clean) return "";
  if (clean.length <= maxLen) return clean;
  const firstPeriod = clean.indexOf(". ");
  if (firstPeriod > 30 && firstPeriod <= maxLen) {
    return clean.slice(0, firstPeriod + 1);
  }
  return clean.slice(0, maxLen - 1).trimEnd() + "…";
}

function fmtSignedPct(val, digits = 1) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0%";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits).replace(".", ",")}%`;
}

function buildPriceMap({ livePrice, stopPrice, target1, target2, avgPrice = 0, entryPrice = 0, isAudit = false }) {
  const live = Math.round(Number(livePrice) || 0);
  const stop = Math.round(Number(stopPrice) || 0);
  const t1 = Math.round(Number(target1) || 0);
  const t2 = Math.round(Number(target2) || 0);
  const avg = Math.round(Number(avgPrice) || 0);
  const entry = Math.round(Number(entryPrice) || 0);

  const rawPoints = [];
  if (stop > 0) {
    rawPoints.push({
      id: "stop",
      label: isAudit ? "Batas Aman (Stop)" : "Batas Rugi (Stop)",
      price: stop,
      tone: "danger"
    });
  }
  if (isAudit && avg > 0) {
    rawPoints.push({
      id: "avg",
      label: "Avg Kamu",
      price: avg,
      tone: "muted"
    });
  }
  if (!isAudit && entry > 0 && Math.abs(entry - live) > 0) {
    rawPoints.push({
      id: "entry",
      label: "Area Beli",
      price: entry,
      tone: "info"
    });
  }
  if (live > 0) {
    rawPoints.push({
      id: "live",
      label: "Harga Sekarang",
      price: live,
      tone: "live"
    });
  }
  if (t1 > 0) {
    rawPoints.push({
      id: "t1",
      label: "Target 1",
      price: t1,
      tone: "success-soft"
    });
  }
  if (t2 > 0 && t2 !== t1) {
    rawPoints.push({
      id: "t2",
      label: "Target 2",
      price: t2,
      tone: "success"
    });
  }

  if (rawPoints.length < 2 || live <= 0) return null;

  const prices = rawPoints.map((p) => p.price);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const pad = Math.max((maxP - minP) * 0.08, live * 0.01, 1);
  const lo = Math.max(0, minP - pad);
  const hi = maxP + pad;
  const span = Math.max(hi - lo, 1);

  const toPct = (px) => Number((((px - lo) / span) * 100).toFixed(1));
  const markers = rawPoints
    .map((p) => ({
      ...p,
      pct: toPct(p.price),
      diffPct: live > 0 ? Number((((p.price - live) / live) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => a.price - b.price);

  const stopPct = stop > 0 ? toPct(stop) : 0;
  const livePct = toPct(live);
  const topTarget = t2 > 0 ? t2 : t1;
  const targetPct = topTarget > 0 ? toPct(topTarget) : livePct;

  return {
    markers,
    stopPct,
    livePct,
    targetPct,
    downsidePct: stop > 0 ? Number((((stop - live) / live) * 100).toFixed(1)) : null,
    upsidePct: topTarget > 0 ? Number((((topTarget - live) / live) * 100).toFixed(1)) : null
  };
}

export function buildHumanDeskSummary({
  symbol = "",
  analysisMode = "new_trade",
  finalVerdict = "HOLD",
  finalLots = 0,
  finalPositionRp = 0,
  finalRiskRp = 0,
  marketData = null,
  posAudit = null,
  posLawsEval = null,
  sizing = null,
  lawsEval = null,
  cashRdnValue = 0,
  capitalNum = 0,
  portfolioConcentration = null,
  judge = null,
  plan = null
} = {}) {
  const sym = String(symbol || "").toUpperCase().replace(/^IDX:/, "").trim() || "SAHAM";
  const isAudit = analysisMode === "audit_position" && Boolean(posAudit);
  const verdictUpper = String(finalVerdict || "HOLD").toUpperCase();
  const metrics = marketData?.metrics || {};
  const macro = marketData?.macro || {};
  const fundamentals = marketData?.fundamentals || {};
  const news = Array.isArray(marketData?.news) ? marketData.news : [];

  const livePrice = Math.round(Number(metrics.last_close) || Number(posAudit?.livePrice) || 0);
  const aboveSma20 = Boolean(metrics.above_sma20);
  const aboveSma50 = Boolean(metrics.above_sma50);
  const aboveSma200 = Boolean(metrics.above_sma200);
  const rsi = Number(metrics.rsi14);
  const chg20 = Number(metrics.chg_20d_pct) || 0;
  const turnoverRp =
    Number(metrics.avg_turnover_rp) ||
    Math.round((Number(metrics.avg_volume_20d) || 0) * livePrice);
  const ihsgRegime = String(macro?.ihsg?.regime || "").toUpperCase();

  // 1. Human Action Title
  let actionTitle = "Tahan Posisi";
  let actionTone = "warn";
  if (isAudit) {
    if (verdictUpper === "ADD (AVG UP)" || verdictUpper === "ADD_AVG_UP") {
      actionTitle = finalLots > 0 ? `Boleh Tambah (+${finalLots} lot)` : "Tren Kuat · Boleh Tambah";
      actionTone = "ok";
    } else if (verdictUpper === "ADD (AVG DOWN)" || verdictUpper === "ADD_AVG_DOWN") {
      actionTitle = finalLots > 0 ? `Boleh Cicil Turun (+${finalLots} lot)` : "Boleh Cicil Bertahap";
      actionTone = "ok";
    } else if (verdictUpper === "TRIM") {
      actionTitle = finalLots > 0 ? `Ambil Sebagian Profit (-${finalLots} lot)` : "Kurangi Sebagian Porsi";
      actionTone = "warn";
    } else if (verdictUpper === "EXIT") {
      actionTitle = "Pertimbangkan Keluar (EXIT)";
      actionTone = "danger";
    } else {
      actionTitle = "Tahan Dulu (HOLD)";
      actionTone = posAudit && posAudit.livePnlPct >= 0 ? "ok" : "warn";
    }
  } else {
    if (verdictUpper === "GO") {
      actionTitle = finalLots > 0 ? `Layak Beli (${finalLots} lot)` : "Setup Layak Beli";
      actionTone = "ok";
    } else if (verdictUpper === "GO SMALLER") {
      actionTitle = finalLots > 0 ? `Boleh Masuk Kecil (${finalLots} lot)` : "Masuk Bertahap / Kecil";
      actionTone = "warn";
    } else {
      actionTitle = "Tahan Dulu · Belum Layak Beli";
      actionTone = "danger";
    }
  }

  // 2. Trend & Liquidity Check Card
  let trendStatus = "Sideways / Datar";
  let trendTone = "warn";
  let trendDesc = "Harga sedang konsolidasi; belum ada dorongan naik yang kuat.";
  if (aboveSma20 && aboveSma50 && aboveSma200) {
    trendStatus = Number.isFinite(rsi) && rsi >= 72 ? "Naik Kuat (Agak Panas)" : "Tren Naik Sehat";
    trendTone = Number.isFinite(rsi) && rsi >= 72 ? "warn" : "ok";
    trendDesc =
      Number.isFinite(rsi) && rsi >= 72
        ? `Harga naik ${fmtSignedPct(chg20)} dalam sebulan terakhir dan mulai mendekati area jenuh beli.`
        : `Harga konsisten menguat (${fmtSignedPct(chg20)} dalam 20 hari)${
            ihsgRegime === "DEFENSIVE" ? ", tetap kuat meski IHSG lagi lesu" : ""
          }.`;
  } else if (aboveSma50) {
    trendStatus = "Cukup Kuat (Pullback)";
    trendTone = "ok";
    trendDesc = `Tren menengah masih terjaga (${fmtSignedPct(chg20)} dalam 20 hari) dan sedang koreksi wajar.`;
  } else if (!aboveSma50 && !aboveSma200) {
    trendStatus = "Tren Turun";
    trendTone = "danger";
    trendDesc = `Harga masih melemah (${fmtSignedPct(chg20)} dalam 20 hari) di bawah area tren utama.`;
  } else {
    trendStatus = "Mulai Melemah";
    trendTone = "warn";
    trendDesc = `Momentum jangka pendek melambat (${fmtSignedPct(chg20)} dalam 20 hari); perlu tunggu stabil.`;
  }

  if (turnoverRp > 0 && turnoverRp < 5_000_000_000) {
    trendTone = "danger";
    trendDesc += ` Transaksi harian tipis (${formatRpWhole(turnoverRp)}/hr), agak susah keluar cepat.`;
  } else if (turnoverRp >= 20_000_000_000) {
    trendDesc += " Ramai diperdagangkan & mudah keluar-masuk.";
  }

  // 3. Position / Opportunity Check Card
  let secondCheck;
  if (isAudit) {
    const pnlPct = Number(posAudit.livePnlPct) || 0;
    const pnlRp = Math.round(Number(posAudit.livePnlRp) || 0);
    secondCheck = {
      label: "Posisi Kamu",
      status:
        pnlPct >= 5
          ? `Untung ${fmtSignedPct(pnlPct, 2)}`
          : pnlPct >= 0
            ? `Tipis Hijau ${fmtSignedPct(pnlPct, 2)}`
            : pnlPct <= -10
              ? `Minus Dalam ${fmtSignedPct(pnlPct, 2)}`
              : `Floating ${fmtSignedPct(pnlPct, 2)}`,
      tone: pnlPct >= 0 ? "ok" : pnlPct <= -10 ? "danger" : "warn",
      detail: `${posAudit.lots} lot di rata-rata ${formatRpWhole(posAudit.avgPrice)} (${
        pnlRp >= 0 ? "+" : ""
      }${formatRpWhole(pnlRp)}).`
    };
  } else {
    const rr = Number(sizing?.rewardRisk) || 0;
    const fundAvail = Boolean(fundamentals?.available);
    const qLabel = fundamentals?.quality_label || "";
    secondCheck = {
      label: "Peluang & Kualitas",
      status:
        rr >= 1.5
          ? `Potensi Cuan ${rr.toFixed(1).replace(".", ",")}× Risiko`
          : rr > 0
            ? `Rasio Cuan Tipis (${rr.toFixed(1).replace(".", ",")}×)`
            : "Setup Belum Terbentuk",
      tone: rr >= 1.5 ? "ok" : rr >= 1.0 ? "warn" : "danger",
      detail: fundAvail
        ? `Kualitas fundamental: ${qLabel}${
            fundamentals.per ? ` · PER ${fundamentals.per}×` : ""
          }${fundamentals.roe_pct ? ` · ROE ${fundamentals.roe_pct}%` : ""}.`
        : "Data laporan keuangan otomatis belum tersedia — murni berdasar harga, tren, & berita."
    };
  }

  // 4. Capital / Weight Check Card
  let thirdCheck;
  if (isAudit) {
    const wPct = Number(posAudit.weightPct) || 0;
    const isFull = wPct >= 20;
    const isTight = wPct >= 15 && wPct < 20;
    thirdCheck = {
      label: "Boleh Tambah?",
      status: isFull
        ? `Porsi Penuh (${wPct.toFixed(1).replace(".", ",")}%)`
        : isTight
          ? `Hampir Penuh (${wPct.toFixed(1).replace(".", ",")}%)`
          : `Ruang Lega (${wPct.toFixed(1).replace(".", ",")}%)`,
      tone: isFull ? "danger" : isTight ? "warn" : "ok",
      detail: isFull
        ? `Sudah melewati batas ideal 20% ekuitas · Kas RDN ${formatRpWhole(cashRdnValue)}.`
        : `Sisa ruang ke batas 20%: ${formatRpWhole(posAudit.remainingRoomRp)} · Kas RDN ${formatRpWhole(cashRdnValue)}.`
    };
  } else {
    const posPct = capitalNum > 0 ? (finalPositionRp / capitalNum) * 100 : 0;
    thirdCheck = {
      label: "Alokasi & Risiko",
      status:
        finalLots > 0
          ? `${finalLots} lot (${posPct.toFixed(1).replace(".", ",")}% modal)`
          : "0 lot (Tahan Kas)",
      tone: finalLots > 0 ? (verdictUpper === "GO" ? "ok" : "warn") : "danger",
      detail:
        finalLots > 0
          ? `Nilai beli ${formatRpWhole(finalPositionRp)} · Risiko maksimal ${formatRpWhole(
              finalRiskRp
            )} · RDN ${formatRpWhole(cashRdnValue)}.`
          : `Kas RDN ${formatRpWhole(cashRdnValue)} lebih aman disimpan sambil tunggu setup lebih bersih.`
    };
  }

  const checks = [
    { label: "Tren & Pasar", status: trendStatus, tone: trendTone, detail: trendDesc },
    secondCheck,
    thirdCheck
  ];

  // 5. Crisp 1-2 Sentence Human TL;DR (Zero Jargon!)
  let tldr = "";
  if (isAudit) {
    const pnlPctStr = fmtSignedPct(posAudit.livePnlPct, 2);
    const pnlRpStr = `${posAudit.livePnlRp >= 0 ? "+" : ""}${formatRpWhole(posAudit.livePnlRp)}`;
    const wStr = `${posAudit.weightPct.toFixed(1).replace(".", ",")}%`;
    const stopStr = formatRpWhole(posAudit.trailingStop);

    if (verdictUpper === "HOLD") {
      const reasonWeight =
        posAudit.weightPct >= 18
          ? `Porsinya sudah ${wStr} modal (di batas aman 20%), jadi tidak perlu tambah lot — cukup tahan dan jaga profit di ${stopStr}.`
          : posLawsEval?.overrideNote
            ? `${shortenSentence(posLawsEval.overrideNote, 110)} Biarkan posisi berjalan dengan batas aman di ${stopStr}.`
            : `Belum perlu tambah atau jual sekarang; pantau saja dan pasang batas aman jual otomatis di ${stopStr}.`;
      tldr = `${sym} saat ini ${trendStatus.toLowerCase()} dan posisi ${posAudit.lots} lot kamu ${
        posAudit.livePnlPct >= 0 ? `sudah untung ${pnlPctStr} (${pnlRpStr})` : `sedang minus ${pnlPctStr} (${pnlRpStr})`
      }. ${reasonWeight}`;
    } else if (verdictUpper.startsWith("ADD")) {
      tldr = `${sym} masih ${trendStatus.toLowerCase()} dan porsi kamu baru ${wStr} modal. Boleh tambah terukur +${finalLots} lot di sekitar ${formatRpWhole(
        posAudit.addPrice
      )} dengan batas aman tetap di ${stopStr}.`;
    } else if (verdictUpper === "TRIM") {
      tldr = `Porsi ${sym} (${wStr} modal) sudah terlalu berat atau mulai rawan koreksi. Sebaiknya ambil sebagian profit/kurangi sekitar ${finalLots} lot dan jaga sisa lot dengan batas aman di ${stopStr}.`;
    } else {
      tldr = `Risiko ${sym} saat ini lebih besar daripada peluangnya (${pnlPctStr}). Pertimbangkan keluar bertahap/penuh untuk melindungi modal dan jaga kas RDN.`;
    }
  } else {
    if (verdictUpper === "GO" || verdictUpper === "GO SMALLER") {
      tldr = `${sym} sedang ${trendStatus.toLowerCase()} dengan rasio potensi cuan ${
        sizing?.rewardRisk ? sizing.rewardRisk.toFixed(1).replace(".", ",") : "1,5"
      }× dibanding risikonya. ${
        verdictUpper === "GO SMALLER"
          ? `Masuk bertahap/kecil dulu (${finalLots} lot, ${formatRpWhole(finalPositionRp)})`
          : `Ukuran aman ${finalLots} lot (${formatRpWhole(finalPositionRp)})`
      } di sekitar ${formatRpWhole(sizing?.entry || livePrice)} dengan batas rugi di ${formatRpWhole(
        sizing?.stop || 0
      )}.`;
    } else {
      const failLaw = (lawsEval?.results || []).find((r) => r.status === "fail");
      const whyNo = failLaw
        ? shortenSentence(failLaw.detail, 125)
        : "risiko saat ini belum sepadan dengan potensi kenaikannya.";
      tldr = `${sym} sebaiknya ditahan dulu (belum layak beli sekarang) karena ${whyNo.charAt(0).toLowerCase()}${whyNo.slice(1)}`;
    }
  }

  // 6. Visual Price Map
  const priceMap = isAudit
    ? buildPriceMap({
        livePrice,
        stopPrice: posAudit.trailingStop,
        target1: posAudit.target1,
        target2: posAudit.target2,
        avgPrice: posAudit.avgPrice,
        isAudit: true
      })
    : buildPriceMap({
        livePrice,
        entryPrice: sizing?.entry || livePrice,
        stopPrice: sizing?.stop || 0,
        target1: sizing?.target1 || 0,
        target2: sizing?.target2 || 0,
        isAudit: false
      });

  // 7. Clear 1-Scenario Steps (Max 3 short bullets, 1 consistent stop price!)
  const steps = [];
  if (isAudit) {
    if (verdictUpper === "HOLD") {
      steps.push(
        `Biarkan ${posAudit.lots} lot tetap jalan selama harga bertahan di atas ${formatRpWhole(
          posAudit.trailingStop
        )}.`
      );
      steps.push(
        `Pasang batas jual otomatis (Trailing Stop) di ${formatRpWhole(posAudit.trailingStop)}${
          posAudit.isBreakevenProtected
            ? " — area ini sudah di atas rata-rata belimu (profit terkunci)."
            : ` untuk membatasi risiko.`
        }`
      );
      if (posAudit.target1 > livePrice) {
        steps.push(
          `Area ambil profit bertahap ada di ${formatRpWhole(posAudit.target1)} (Target 1) hingga ${formatRpWhole(
            posAudit.target2
          )} (Target 2).`
        );
      }
    } else if (verdictUpper.startsWith("ADD")) {
      steps.push(
        `Antre tambah maksimal +${finalLots} lot di sekitar ${formatRpWhole(
          posAudit.addPrice
        )} (perkiraan rata-rata baru ${formatRpWhole(
          posLawsEval?.numbers?.finalProjectedAvg || posAudit.avgPrice
        )}).`
      );
      steps.push(
        `Disiplin batas aman di ${formatRpWhole(posAudit.trailingStop)} — jangan tambah lagi kalau tembus bawah.`
      );
      steps.push(
        `Target jual bertahap di ${formatRpWhole(posAudit.target1)} dan ${formatRpWhole(posAudit.target2)}.`
      );
    } else if (verdictUpper === "TRIM") {
      steps.push(
        `Kurangi sekitar ${finalLots} lot di sekitar harga pasar (${formatRpWhole(livePrice)}) agar bobot kembali ideal.`
      );
      steps.push(
        `Jaga sisa posisi dengan batas aman (trailing stop) di ${formatRpWhole(posAudit.trailingStop)}.`
      );
    } else {
      steps.push(
        `Siapkan jual keluar ${posAudit.lots} lot di sekitar ${formatRpWhole(livePrice)} atau saat pantulan ringan.`
      );
      steps.push("Simpan dana hasil jual di RDN sampai ketemu setup dengan tren lebih sehat.");
    }
  } else {
    if ((verdictUpper === "GO" || verdictUpper === "GO SMALLER") && finalLots > 0 && sizing) {
      steps.push(
        `Beli maksimal ${finalLots} lot di sekitar ${formatRpWhole(sizing.entry)} (total ${formatRpWhole(
          finalPositionRp
        )}).`
      );
      steps.push(
        `Wajib pasang batas rugi (Stop Loss) di ${formatRpWhole(
          sizing.stop
        )} agar kerugian maksimal tetap di kisaran ${formatRpWhole(finalRiskRp)}.`
      );
      steps.push(
        `Ambil profit separuh di ${formatRpWhole(sizing.target1)} (Target 1), sisanya bidik ${formatRpWhole(
          sizing.target2
        )} (Target 2).`
      );
    } else {
      steps.push(`Jangan beli ${sym} dulu di harga sekarang (${formatRpWhole(livePrice)}).`);
      if (sizing?.stop > 0 && sizing?.entry > 0) {
        steps.push(
          `Tunggu harga lebih stabil/konfirmasi tren naik baru, atau cari emiten lain di tab Screener IDX.`
        );
      }
    }
  }

  // 8. Clean Cautions (Max 3 concise human bullets)
  const cautions = [];
  if (ihsgRegime === "DEFENSIVE") {
    cautions.push("IHSG sedang lesu di bawah tren panjangnya — saham bagus sekalipun rawan ikut kena guncangan pasar.");
  }
  if (!fundamentals?.available) {
    cautions.push("Data rasio laporan keuangan (PER/PBV/ROE) belum tersedia otomatis, jadi cek cepat valuasinya di Stockbit sebelum eksekusi.");
  }
  if (isAudit && posAudit.weightPct >= 20) {
    cautions.push(
      `Bobot ${sym} sudah ${posAudit.weightPct.toFixed(1).replace(".", ",")}% dari ekuitas (batas sehat 20%) — hindari nambah lot biar risiko nggak numpuk.`
    );
  }
  if (portfolioConcentration && portfolioConcentration.top3Pct >= 65 && cautions.length < 3) {
    cautions.push(
      `Top-3 saham di portofoliomu sudah menguasai ${portfolioConcentration.top3Pct}% ekuitas — tetap jaga diversifikasi.`
    );
  }
  if (cautions.length < 2 && Array.isArray(judge?.unpaid_risks) && judge.unpaid_risks.length > 0) {
    const cleanRisk = shortenSentence(judge.unpaid_risks[0], 130);
    if (cleanRisk && !/^(tidak ada|none|nihil|-)$/i.test(cleanRisk)) {
      cautions.push(cleanRisk);
    }
  }
  if (cautions.length === 0 && judge?.invalidation) {
    cautions.push(`Skenario batal jika: ${shortenSentence(judge.invalidation, 130)}`);
  }

  const newsHighlight =
    news.length > 0 && news[0]?.title
      ? shortenSentence(news[0].title, 120)
      : plan?.news_summary
        ? shortenSentence(plan.news_summary, 120)
        : "";

  return {
    actionTitle,
    actionTone,
    tldr,
    checks,
    priceMap,
    steps: steps.slice(0, 3),
    cautions: cautions.slice(0, 3),
    newsHighlight
  };
}
