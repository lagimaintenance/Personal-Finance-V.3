import { IDX_EDGE_WORKER_URL } from "../config.js";

const BRAIN_LABELS = {
  gemini: "Gemini",
  deepseek: "DeepSeek",
  nvidia: "NVIDIA",
  zai: "Qwen"
};

const BRAIN_CODES = {
  gemini: "GM",
  deepseek: "DS",
  nvidia: "NV",
  zai: "ZA"
};

function medianNum(nums) {
  const valid = (nums || [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (!valid.length) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
}

function dedupeStrings(arr, limit) {
  const seen = new Set();
  const out = [];
  for (const item of arr || []) {
    const s = String(item || "").trim();
    const k = s.toLowerCase();
    if (s && !seen.has(k)) {
      seen.add(k);
      out.push(s);
      if (limit && out.length >= limit) break;
    }
  }
  return out;
}

export async function checkEdgeProxyHealth(workerUrl = IDX_EDGE_WORKER_URL) {
  if (!workerUrl) return { ok: false, authConfigured: false, configured: {}, activeBrainCount: 0 };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 3000);
  try {
    const res = await fetch(`${workerUrl}/health`, { method: "GET", signal: ac.signal });
    if (!res.ok) return { ok: false, authConfigured: false, configured: {}, activeBrainCount: 0 };
    const data = await res.json();
    return {
      ok: data?.status === "ok",
      authConfigured: Boolean(data?.authConfigured),
      configured: data?.configured || {},
      activeBrainCount: Number(data?.activeBrainCount) || 0,
      geminiPriority: Array.isArray(data?.geminiPriority) ? data.geminiPriority : []
    };
  } catch {
    return { ok: false, authConfigured: false, configured: {}, activeBrainCount: 0 };
  } finally {
    clearTimeout(t);
  }
}

export async function callEdgeBrain({
  workerUrl = IDX_EDGE_WORKER_URL,
  password,
  brain,
  prompt,
  schema = null,
  temperature = 0.25,
  maxTokens = 2600,
  signal
}) {
  const res = await fetch(`${workerUrl}/ai`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-PF-Token": String(password || "")
    },
    body: JSON.stringify({ brain, prompt, schema, temperature, max_tokens: maxTokens }),
    signal
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (res.status === 401 || res.status === 503) {
    const err = new Error(payload?.message || `Edge Proxy HTTP ${res.status}`);
    err.edgeFallback = true;
    err.httpCode = res.status;
    throw err;
  }
  if (!res.ok || !payload?.data?.ok) {
    const msg = payload?.data?.error || payload?.message || `Edge Proxy HTTP ${res.status}`;
    const err = new Error(msg);
    err.brainResult = payload?.data || null;
    err.httpCode = res.status;
    throw err;
  }
  return payload.data;
}

export function buildStrategistPromptAndSchema({
  symbol,
  marketData,
  analysisMode = "new_trade",
  existingPosition = null,
  portfolioContext = null,
  personalProfile = null
}) {
  const base = String(symbol || "BBCA").trim().toUpperCase().replace(/^IDX:/, "").replace(/\.JK$/, "") || "BBCA";
  const tvSymbol = `IDX:${base}`;
  const market = marketData || {};
  const isAudit =
    String(analysisMode).toLowerCase() === "audit_position" &&
    existingPosition &&
    Number(existingPosition.shares) > 0;
  const newsLines = (market.news || [])
    .map((n, idx) => `${idx + 1}. ${n.title}${n.source ? ` (${n.source})` : ""}${n.pubDate ? ` [${n.pubDate}]` : ""}`)
    .join("\n");

  const posBlock = isAudit
    ? `POSISI EKSISTING USER SAAT INI:\n${JSON.stringify(existingPosition)}\nTugas tambahan: evaluasi apakah posisi saat ini masih sehat untuk di-HOLD, layak AVERAGE DOWN / AVERAGE UP, atau sebaiknya dibiarkan / TRIM / EXIT.\n\n`
    : "";
  const fundBlock =
    market.fundamentals && market.fundamentals.available
      ? `FUNDAMENTAL & QUALITY SCORE:\n${JSON.stringify(market.fundamentals)}\n\n`
      : "";
  const portBlock = portfolioContext
    ? `KONTEKS PORTOFOLIO & KAS RDN USER (DATA TERVERIFIKASI):\n${JSON.stringify(portfolioContext)}\n\n`
    : "";
  const dnaBlock = personalProfile
    ? `KONTEKS DNA TRADING & ATURAN PRIBADI USER (Gunakan DNA historis sebagai kalibrasi proporsional — JANGAN menolak setup bagus hanya karena insiden minor/lama; tegakkan tegas hanya jika melanggar aturan_dan_larangan_pribadi eksplisit):\n${JSON.stringify(personalProfile)}\n\n`
    : "";

  const prompt =
    "Kamu adalah Strategist (Lead Quant & Equity Analyst) untuk pasar saham Indonesia (IDX / BEI, Long-Only).\n" +
    `Analisis emiten ${tvSymbol} (${market.companyName || base}) menggunakan data harga, makro, fundamental, backtest, berita, & konteks portofolio user.\n\n` +
    posBlock +
    portBlock +
    dnaBlock +
    `METRIK TEKNIKAL (Close tgl ${market.metrics?.date || "-"}):\n${JSON.stringify(market.metrics || {})}\n\n` +
    fundBlock +
    `MAKRO & REGIME IHSG (^JKSE vs SMA200 & USD/IDR):\n${JSON.stringify(market.macro || {})}\n\n` +
    `MULTI-STRATEGY BACKTEST LOKAL (lag=1, fee 40 bps PP):\n${JSON.stringify(market.backtest || {})}\n\n` +
    `HEADLINE BERITA GOOGLE NEWS IDX:\n${newsLines || "(tidak ada berita RSS terbaru)"}\n\n` +
    "Aturan wajib:\n" +
    "- Pakai HANYA angka nyata di atas. Jangan mengarang harga, rasio fundamental, atau target bombastis.\n" +
    "- Bedakan dengan jelas mana DATA TERVERIFIKASI dan mana ASUMSI / INTERPRETASI AI.\n" +
    "- Jika data fundamental/berita kurang lengkap atau usang, katakan terus terang.\n" +
    "- Bersikap objektif & seimbang: beri direction 'long' bila tren terjaga (Close >= SMA50 atau pullback sehat ke support), likuiditas memadai (>= Rp 5M/hr), dan fundamental/katalis mendukung; beri 'neutral' bila tren patah, likuiditas tipis, atau risiko tidak sepadan.\n" +
    "- Pertimbangkan kas RDN tersedia, bobot Top-3, & posisi eksisting user secara proporsional.\n\n" +
    "Kembalikan SATU JSON object valid Bahasa Indonesia yang ringkas dengan key persis:\n" +
    "- direction: 'long' atau 'neutral'\n" +
    "- horizon: string (misal '2-6 minggu')\n" +
    "- situation_summary: 1-2 kalimat singkat situasi saat ini berbasis tanggal & angka nyata\n" +
    "- key_findings: array tepat 3 string singkat (3 faktor paling penting: tren/teknikal, fundamental/kualitas, berita/risiko likuiditas)\n" +
    "- thesis: 1-2 kalimat kesimpulan tesis utama\n" +
    "- edge: maksimal 3 kalimat mengapa risiko/peluang ini layak atau tidak layak diambil\n" +
    "- other_side: siapa pihak lawan transaksi dan argumen mereka\n" +
    "- invalidation: kondisi/harga yang membatalkan tesis\n" +
    "- news_summary: ringkasan singkat sentimen/berita/dividen terbaru + tanggal jika ada\n" +
    "- key_risks: array 3 string risiko utama";

  const schema = {
    type: "OBJECT",
    properties: {
      direction: { type: "STRING", enum: ["long", "neutral"] },
      horizon: { type: "STRING" },
      situation_summary: { type: "STRING" },
      key_findings: { type: "ARRAY", items: { type: "STRING" } },
      thesis: { type: "STRING" },
      edge: { type: "STRING" },
      other_side: { type: "STRING" },
      invalidation: { type: "STRING" },
      news_summary: { type: "STRING" },
      key_risks: { type: "ARRAY", items: { type: "STRING" } }
    },
    required: [
      "direction", "horizon", "situation_summary", "key_findings",
      "thesis", "edge", "other_side", "invalidation", "news_summary", "key_risks"
    ]
  };
  return { prompt, schema };
}

export function buildStrategistView(result) {
  const code = BRAIN_CODES[result.brain] || String(result.brain || "AI").slice(0, 2).toUpperCase();
  const claims = [];
  if (result.ok && result.data) {
    if (result.data.thesis) {
      claims.push({
        id: `${code}-T`,
        brain: result.brain,
        label: result.label || BRAIN_LABELS[result.brain] || result.brain,
        kind: "thesis",
        text: `[${String(result.data.direction || "neutral").toUpperCase()}] ${String(result.data.thesis).trim()}`
      });
    }
    const findings = Array.isArray(result.data.key_findings) ? result.data.key_findings : [];
    findings.slice(0, 3).forEach((f, idx) => {
      const clean = String(f || "").trim();
      if (clean) {
        claims.push({
          id: `${code}-${idx + 1}`,
          brain: result.brain,
          label: result.label || BRAIN_LABELS[result.brain] || result.brain,
          kind: "finding",
          text: clean
        });
      }
    });
    if (result.data.invalidation) {
      claims.push({
        id: `${code}-R`,
        brain: result.brain,
        label: result.label || BRAIN_LABELS[result.brain] || result.brain,
        kind: "risk",
        text: `Batal/risiko: ${String(result.data.invalidation).trim()}`
      });
    }
  }
  return {
    brain: result.brain,
    label: result.label || BRAIN_LABELS[result.brain] || result.brain,
    model: result.model || "",
    ok: Boolean(result.ok),
    latencyMs: Number(result.latencyMs) || 0,
    isQuota: Boolean(result.isQuota),
    isBilling: Boolean(result.isBilling),
    error: result.error || "",
    plan: result.ok ? result.data : null,
    claims
  };
}

export function extractClaimCatalog(strategistViews) {
  const out = [];
  for (const sv of strategistViews || []) {
    if (!sv?.ok) continue;
    if (Array.isArray(sv.claims) && sv.claims.length) {
      out.push(...sv.claims);
    } else if (sv.plan) {
      out.push(...buildStrategistView({ brain: sv.brain, label: sv.label, ok: true, data: sv.plan }).claims);
    }
  }
  return out;
}

function buildPeerCrossCheckBlock(claimCatalog, currentBrain, strategistViews, fallbackPlan) {
  const others = (claimCatalog || []).filter((c) => c.brain !== currentBrain);
  if (!others.length) {
    return (
      "ANALISIS STRATEGIST:\n" +
      JSON.stringify(
        strategistViews && strategistViews.length
          ? strategistViews
              .filter((v) => v.ok)
              .map((v) => ({
                ai: v.label,
                direction: v.plan?.direction,
                thesis: v.plan?.thesis,
                invalidation: v.plan?.invalidation
              }))
          : fallbackPlan || {}
      )
    );
  }
  const lines = others.map((c) => `- [${c.id}] (${c.label} · ${c.kind}): ${c.text}`);
  return (
    "KLAIM POIN-PER-POIN DARI AI LAIN (WAJIB KAMU CROSSCHECK SATU PER SATU!):\n" +
    lines.join("\n") +
    "\n\nTugas Cross-Check Silang:\n" +
    "- Audit SETIAP poin ID di atas terhadap data angka nyata (harga, ATR, fundamental, IHSG, backtest, berita, kas RDN).\n" +
    "- Untuk tiap ID, isi peer_reviews dengan verdict 'SETUJU' (terbukti oleh data), 'KOREKSI' (kurang tepat/kurang konteks/angka meleset), atau 'BANTAH' (bertentangan dengan data/risiko), lengkap dengan alasan singkat berbasis angka.\n" +
    "- Tulis juga blind_spots (risiko/fakta yang terlewat oleh AI lain) dan revised_stance ('TETAP' atau 'UBAH' jika argumen AI lain membuatmu merevisi keputusan)."
  );
}

export function buildJudgePromptAndSchema({
  symbol,
  marketData,
  plan = null,
  strategistViews = [],
  capital = 20_000_000,
  analysisMode = "new_trade",
  existingPosition = null,
  portfolioContext = null,
  personalProfile = null,
  brainId = "",
  riskProfile = "moderate"
}) {
  const base = String(symbol || "BBCA").trim().toUpperCase().replace(/^IDX:/, "").replace(/\.JK$/, "") || "BBCA";
  const tvSymbol = `IDX:${base}`;
  const market = marketData || {};
  const riskMode = String(riskProfile || "moderate").toLowerCase().trim();
  const riskDirective =
    riskMode === "aggressive"
      ? "PROFIL RISIKO USER: AGRESIF TERUKUR (R:R min 1.25R, max risk 2%/trade, max bobot 25%). Boleh entry early reversal, pullback support kuat, atau breakout momentum tanpa wajib menunggu Close >= SMA50 selama likuiditas >= Rp 5M/hr dan Stop Loss terstruktur jelas. Tetap wajib NO-GO jika Stop Loss tidak jelas, likuiditas tipis, atau R:R < 1.25R."
      : riskMode === "conservative"
      ? "PROFIL RISIKO USER: KONSERVATIF (R:R min 1.8R, max risk 0.75%/trade, max bobot 15%). Wajib tren sehat (Close >= SMA50) dan konfirmasi kuat; hindari setup spekulatif."
      : "PROFIL RISIKO USER: MODERAT SEIMBANG (R:R min 1.5R, max risk 1%/trade, max bobot 20%).";
  const minRrLabel = riskMode === "aggressive" ? "1.25R" : riskMode === "conservative" ? "1.8R" : "1.5R";
  const maxWeightLabel = riskMode === "aggressive" ? "25%" : riskMode === "conservative" ? "15%" : "20%";
  const addWeightLabel = riskMode === "aggressive" ? "20%" : riskMode === "conservative" ? "12%" : "15%";
  const isAudit =
    String(analysisMode).toLowerCase() === "audit_position" &&
    existingPosition &&
    Number(existingPosition.shares) > 0;
  const claimCatalog = extractClaimCatalog(strategistViews);
  const newsLines = (market.news || [])
    .map((n, idx) => `${idx + 1}. ${n.title}${n.source ? ` (${n.source})` : ""}${n.pubDate ? ` [${n.pubDate}]` : ""}`)
    .join("\n");
  const portfolioCtxLine =
    (portfolioContext ? `\nKONTEKS PORTOFOLIO & KAS RDN USER: ${JSON.stringify(portfolioContext)}\n` : "") +
    (personalProfile
      ? `KONTEKS DNA TRADING & ATURAN PRIBADI USER (Gunakan DNA historis secara proporsional — JANGAN mem-veto setup bagus hanya karena insiden minor/lama; tegur/turunkan verdict hanya jika melanggar item eksplisit di aturan_dan_larangan_pribadi): ${JSON.stringify(personalProfile)}\n`
      : "") +
    `${riskDirective}\n`;
  const compactData = {
    data_source: market.source || "Yahoo Finance",
    fetched_at_wib: market.fetched_at_wib || "",
    metrics: market.metrics || {},
    macro: market.macro || {},
    fundamentals: market.fundamentals || { available: false },
    backtest_best: {
      strategy: market.backtest?.strategy,
      total_return_pct: market.backtest?.total_return_pct,
      sharpe: market.backtest?.sharpe,
      t_stat: market.backtest?.t_stat,
      recent_return: market.backtest?.recent_return,
      older_return: market.backtest?.older_return
    }
  };
  const peerHint =
    "- peer_reviews (array object, WAJIB audit setiap ID klaim AI lain): [{ target_id: string, target_ai: string, verdict: 'SETUJU'|'KOREKSI'|'BANTAH', note: string }]\n" +
    "- revised_stance ('TETAP' | 'UBAH'), stance_note (string singkat jika mengubah/mempertahankan posisi setelah crosscheck), blind_spots (array string risiko yang terlewat AI lain)";
  const peerSchema = {
    peer_reviews: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          target_id: { type: "STRING" },
          target_ai: { type: "STRING" },
          verdict: { type: "STRING", enum: ["SETUJU", "KOREKSI", "BANTAH"] },
          note: { type: "STRING" }
        },
        required: ["target_id", "verdict", "note"]
      }
    },
    revised_stance: { type: "STRING", enum: ["TETAP", "UBAH"] },
    stance_note: { type: "STRING" },
    blind_spots: { type: "ARRAY", items: { type: "STRING" } }
  };

  if (isAudit) {
    return {
      prompt:
        `Kamu adalah Portfolio Risk Committee (Bull Advocate, Bear Advocate, Risk Officer) sekaligus Final Judge untuk mengaudit POSISI SAHAM EKSISTING user di pasar IDX (${tvSymbol}, Long-Only).\n` +
        `Total ekuitas trading user: Rp ${Number(capital).toLocaleString("id-ID")}.\n` +
        `${portfolioCtxLine}\nPOSISI SAHAM USER SAAT INI:\n${JSON.stringify(existingPosition)}\n\n` +
        `DATA METRIK, FUNDAMENTAL, REGIME IHSG & BACKTEST:\n${JSON.stringify(compactData)}\n\n` +
        `HEADLINE BERITA TERBARU:\n${newsLines || "(tidak ada berita RSS)"}\n\n` +
        `${buildPeerCrossCheckBlock(claimCatalog, brainId, strategistViews, plan)}\n\n` +
        "Aturan ketat Audit Posisi:\n" +
        "- Jawab langsung pertanyaan inti user: HOLD (biarin aja), ADD_AVG_DOWN (average down terukur), ADD_AVG_UP (tambah saat tren kuat), TRIM (ambil profit/kurangi bobot), atau EXIT (cut loss / keluar penuh)?\n" +
        `- Sesuai profil risiko (${riskMode}): rekomendasikan ADD_AVG_UP jika tren mendukung (atau breakout momentum di mode agresif), bobot masih < ${addWeightLabel} ekuitas, kas RDN cukup, dan forward R:R >= ${minRrLabel}; atau ADD_AVG_DOWN terukur pada saham fundamental kuat yang pullback sehat ke support (bukan jatuh bebas) dengan bobot < ${addWeightLabel}.\n` +
        `- Hindari ADD_AVG_DOWN jika tren patah/jatuh tajam, kas RDN tidak cukup, atau bobot sudah mendekati/melewati ${maxWeightLabel} ekuitas. Pilih TRIM/EXIT hanya bila overextended, overweight > ${maxWeightLabel}, atau tren/tesis rusak.\n` +
        `- Pakai HANYA angka nyata dari data di atas. Last close = ${market.metrics?.last_close} (${market.metrics?.date}), ATR14 = ${market.metrics?.atr14}, Avg Price user = ${existingPosition.avg_price}.\n` +
        "- trailing_stop harus di bawah last_close (0.5-1.5 ATR). Target & add_price hanyalah referensi teknikal ATR (bukan ramalan pasti).\n" +
        "- Berikan action_trigger yang jelas: kapan aksi dilakukan dan kondisi batalnya.\n\n" +
        "Kembalikan SATU JSON object valid Bahasa Indonesia dengan key persis:\n" +
        "- position_action ('HOLD' | 'ADD_AVG_DOWN' | 'ADD_AVG_UP' | 'TRIM' | 'EXIT')\n" +
        "- avg_down_verdict (2-3 kalimat lugas menjawab: perlu average down/tambah lot atau biarkan saja, berbasis angka)\n" +
        "- action_trigger (1-2 kalimat langkah konkret berikutnya & syarat kondisinya)\n" +
        "- trailing_stop, add_price, target_1, target_2, trim_pct (number)\n" +
        "- bull_case, bear_case, risk_officer_note, committee_text (string)\n" +
        "- verdict ('GO' | 'GO SMALLER' | 'NO-GO'), decision ('long' | 'no trade')\n" +
        "- p_win (number 0-1, estimasi kehati-hatian model), thesis, edge (maks 3 kalimat), other_side, invalidation\n" +
        "- paid_risks (array string), unpaid_risks (array string risiko fatal/struktural tanpa kompensasi — KOSONGKAN [] jika tidak ada risiko fatal, jangan mengarang risiko pasar umum), reasons (array 3-5 string berbasis angka)\n" +
        peerHint,
      schema: {
        type: "OBJECT",
        properties: {
          position_action: { type: "STRING", enum: ["HOLD", "ADD_AVG_DOWN", "ADD_AVG_UP", "TRIM", "EXIT"] },
          avg_down_verdict: { type: "STRING" },
          action_trigger: { type: "STRING" },
          trailing_stop: { type: "NUMBER" },
          add_price: { type: "NUMBER" },
          target_1: { type: "NUMBER" },
          target_2: { type: "NUMBER" },
          trim_pct: { type: "NUMBER" },
          bull_case: { type: "STRING" },
          bear_case: { type: "STRING" },
          risk_officer_note: { type: "STRING" },
          committee_text: { type: "STRING" },
          verdict: { type: "STRING", enum: ["GO", "GO SMALLER", "NO-GO"] },
          decision: { type: "STRING", enum: ["long", "no trade"] },
          p_win: { type: "NUMBER" },
          thesis: { type: "STRING" },
          edge: { type: "STRING" },
          other_side: { type: "STRING" },
          invalidation: { type: "STRING" },
          paid_risks: { type: "ARRAY", items: { type: "STRING" } },
          unpaid_risks: { type: "ARRAY", items: { type: "STRING" } },
          reasons: { type: "ARRAY", items: { type: "STRING" } },
          ...peerSchema
        },
        required: [
          "position_action", "avg_down_verdict", "action_trigger", "trailing_stop", "add_price", "target_1", "target_2",
          "bull_case", "bear_case", "risk_officer_note", "committee_text",
          "verdict", "decision", "p_win", "thesis", "edge", "other_side",
          "invalidation", "paid_risks", "unpaid_risks", "reasons"
        ]
      }
    };
  }

  return {
    prompt:
      `Kamu adalah Investment Committee independen (Bull Advocate, Bear Advocate, Risk Officer) sekaligus Final Risk Judge untuk saham IDX (${tvSymbol}, Long-Only).\n` +
      "Tugasmu menguji secara kritis tesis Strategist — jangan asal setuju.\n" +
      `Total ekuitas trading user: Rp ${Number(capital).toLocaleString("id-ID")}.\n` +
      `${portfolioCtxLine}\nDATA METRIK, FUNDAMENTAL, REGIME IHSG & BACKTEST:\n${JSON.stringify(compactData)}\n\n` +
      `HEADLINE BERITA TERBARU:\n${newsLines || "(tidak ada berita RSS)"}\n\n` +
      `${buildPeerCrossCheckBlock(claimCatalog, brainId, strategistViews, plan)}\n\n` +
      "Aturan ketat:\n" +
      "- Hanya boleh 'long' atau 'no trade' (IDX ritel long-only).\n" +
      `- Pakai hanya angka dari data di atas. Last close = ${market.metrics?.last_close} (${market.metrics?.date}), ATR14 = ${market.metrics?.atr14}.\n` +
      "- Level entry/stop/target hanyalah batas teknikal ATR terstruktur (bukan ramalan pasti). Pertimbangkan kas RDN & bobot portofolio user.\n" +
      `- Sesuai profil risiko (${riskMode}): pilih verdict 'GO' atau 'GO SMALLER' dengan decision 'long' bila setup memenuhi syarat (${riskMode === "aggressive" ? "early reversal, pullback support kuat, atau momentum breakout" : "tren sehat Close >= SMA50 atau pullback support kuat"}), likuiditas >= Rp 5M/hr, R:R >= ${minRrLabel}, dan kas RDN memadai.\n` +
      `- Pilih verdict 'NO-GO' dan decision 'no trade' hanya bila tren patah tanpa support, likuiditas tipis, fundamental/berita kritis bermasalah, Stop Loss tidak jelas, atau R:R < ${minRrLabel}.\n\n` +
      "Kembalikan SATU JSON object valid Bahasa Indonesia dengan key persis:\n" +
      "- bull_case, bear_case, risk_officer_note, committee_text (string)\n" +
      "- action_trigger (1-2 kalimat langkah berikutnya & syarat harga/kondisi eksekusi)\n" +
      "- verdict ('GO' | 'GO SMALLER' | 'NO-GO'), decision ('long' | 'no trade')\n" +
      "- entry, stop, target (number Rupiah, atau null jika no trade)\n" +
      "- p_win (number 0-1, estimasi kehati-hatian model), thesis, edge (maks 3 kalimat), other_side, invalidation\n" +
      "- paid_risks (array string), unpaid_risks (array string risiko fatal/struktural tanpa kompensasi — KOSONGKAN [] jika tidak ada risiko fatal, jangan mengarang risiko pasar umum), reasons (array 3-5 string berbasis angka)\n" +
      peerHint,
    schema: {
      type: "OBJECT",
      properties: {
        bull_case: { type: "STRING" },
        bear_case: { type: "STRING" },
        risk_officer_note: { type: "STRING" },
        committee_text: { type: "STRING" },
        action_trigger: { type: "STRING" },
        verdict: { type: "STRING", enum: ["GO", "GO SMALLER", "NO-GO"] },
        decision: { type: "STRING", enum: ["long", "no trade"] },
        entry: { type: "NUMBER", nullable: true },
        stop: { type: "NUMBER", nullable: true },
        target: { type: "NUMBER", nullable: true },
        p_win: { type: "NUMBER" },
        thesis: { type: "STRING" },
        edge: { type: "STRING" },
        other_side: { type: "STRING" },
        invalidation: { type: "STRING" },
        paid_risks: { type: "ARRAY", items: { type: "STRING" } },
        unpaid_risks: { type: "ARRAY", items: { type: "STRING" } },
        reasons: { type: "ARRAY", items: { type: "STRING" } },
        ...peerSchema
      },
      required: [
        "bull_case", "bear_case", "risk_officer_note", "committee_text", "action_trigger",
        "verdict", "decision", "p_win", "thesis", "edge", "other_side",
        "invalidation", "paid_risks", "unpaid_risks", "reasons"
      ]
    }
  };
}

export function aggregateJudgeViewsLocal(
  judgeViews,
  isAudit,
  marketMetrics,
  strategistViews,
  riskProfile = "moderate"
) {
  const claimCatalog = extractClaimCatalog(strategistViews);
  const panelResults = (judgeViews || []).map((jv) => ({
    brain: jv.brain,
    label: jv.label || BRAIN_LABELS[jv.brain] || jv.brain,
    model: jv.model || "",
    ok: Boolean(jv.ok && jv.judge),
    latencyMs: Number(jv.latencyMs) || 0,
    isQuota: Boolean(jv.isQuota),
    isBilling: Boolean(jv.isBilling),
    error: jv.error || "",
    data: jv.judge || null
  }));
  const okBrains = panelResults.filter((r) => r.ok && r.data);
  const skippedBrains = panelResults.filter((r) => !r.ok);

  if (okBrains.length === 0) {
    return {
      analysisMode: isAudit ? "audit_position" : "new_trade",
      judge: null,
      provider: "",
      model: "",
      fallbackUsed: true,
      activeBrains: [],
      skippedBrains: skippedBrains.map((s) => ({
        brain: s.brain,
        label: s.label,
        model: s.model,
        isQuota: s.isQuota,
        isBilling: s.isBilling,
        error: s.error
      })),
      crossCheck: {
        claims: [],
        counts: { totalClaims: 0, agreedCount: 0, correctedCount: 0, disputedCount: 0 },
        blindSpots: [],
        stanceRevisions: []
      },
      judgeViews: panelResults.map((r) => ({
        brain: r.brain,
        label: r.label,
        model: r.model,
        ok: false,
        latencyMs: r.latencyMs,
        isQuota: r.isQuota,
        isBilling: r.isBilling,
        error: r.error,
        judge: null
      })),
      attemptedErrors: skippedBrains.map((s) => `${s.label}${s.model ? ` (${s.model})` : ""}: ${s.error}`)
    };
  }

  const verdictCounts = { GO: 0, "GO SMALLER": 0, "NO-GO": 0 };
  for (const r of okBrains) {
    const v = String(r.data.verdict || "NO-GO").toUpperCase();
    if (verdictCounts[v] !== undefined) verdictCounts[v]++;
    else verdictCounts["NO-GO"]++;
  }
  const n = okBrains.length;
  const riskMode = String(riskProfile || "moderate").toLowerCase().trim();
  let consensusVerdict = "GO SMALLER";
  if (riskMode === "aggressive") {
    if (verdictCounts["NO-GO"] > n / 2) consensusVerdict = "NO-GO";
    else if (verdictCounts.GO === 0 && verdictCounts["GO SMALLER"] === 0) consensusVerdict = "NO-GO";
    else if (verdictCounts.GO > verdictCounts["NO-GO"] + verdictCounts["GO SMALLER"]) consensusVerdict = "GO";
    else consensusVerdict = "GO SMALLER";
  } else if (riskMode === "conservative") {
    if (verdictCounts["NO-GO"] >= Math.ceil(n / 2)) consensusVerdict = "NO-GO";
    else if (verdictCounts["NO-GO"] > 0) consensusVerdict = "GO SMALLER";
    else if (verdictCounts.GO >= Math.ceil(n / 2) && verdictCounts["GO SMALLER"] === 0) consensusVerdict = "GO";
    else if (verdictCounts.GO > verdictCounts["GO SMALLER"]) consensusVerdict = "GO";
  } else {
    if (verdictCounts["NO-GO"] > n / 2) consensusVerdict = "NO-GO";
    else if (verdictCounts["NO-GO"] >= n / 2 && verdictCounts.GO === 0) consensusVerdict = "NO-GO";
    else if (verdictCounts["NO-GO"] > 0) consensusVerdict = "GO SMALLER";
    else if (verdictCounts.GO >= Math.ceil(n / 2) && verdictCounts["GO SMALLER"] === 0) consensusVerdict = "GO";
    else if (verdictCounts.GO > verdictCounts["GO SMALLER"]) consensusVerdict = "GO";
  }

  const joinField = (k) =>
    okBrains.map((r) => (r.data[k] ? `[${r.label}] ${r.data[k]}` : "")).filter(Boolean).join(" • ");
  const matchingVerdict = okBrains.filter((r) => String(r.data.verdict || "").toUpperCase() === consensusVerdict);
  const primary = (matchingVerdict[0] || okBrains[0]).data || {};
  const longOkBrains = okBrains.filter((r) => String(r.data.decision || "").toLowerCase() === "long");
  const poolPWinMed = medianNum((longOkBrains.length ? longOkBrains : okBrains).map((r) => r.data.p_win));

  const merged = {
    ...primary,
    verdict: consensusVerdict,
    p_win: poolPWinMed !== null ? Number(poolPWinMed.toFixed(2)) : Number(primary.p_win) || 0.5,
    bull_case: joinField("bull_case") || primary.bull_case || "",
    bear_case: joinField("bear_case") || primary.bear_case || "",
    risk_officer_note: joinField("risk_officer_note") || primary.risk_officer_note || "",
    reasons: dedupeStrings(okBrains.flatMap((r) => (Array.isArray(r.data.reasons) ? r.data.reasons.map((x) => `[${r.label}] ${x}`) : [])), 6),
    paid_risks: dedupeStrings(okBrains.flatMap((r) => (Array.isArray(r.data.paid_risks) ? r.data.paid_risks : [])), 5),
    unpaid_risks: dedupeStrings(okBrains.flatMap((r) => (Array.isArray(r.data.unpaid_risks) ? r.data.unpaid_risks : [])), 5)
  };
  merged.committee_text = `BULL: ${merged.bull_case} | BEAR: ${merged.bear_case} | RISK: ${merged.risk_officer_note}`;

  if (isAudit) {
    const counts = {};
    for (const r of okBrains) {
      const act = String(r.data.position_action || "HOLD").toUpperCase();
      counts[act] = (counts[act] || 0) + 1;
    }
    const uniqueActs = Object.keys(counts);
    const maxVote = Math.max(0, ...Object.values(counts));
    const topActs = uniqueActs.filter((a) => counts[a] === maxVote);
    let chosenAct = topActs[0] || "HOLD";
    if (topActs.length > 1) {
      const hasBull = topActs.some((a) => a === "ADD_AVG_UP" || a === "ADD_AVG_DOWN");
      const hasBear = topActs.some((a) => a === "TRIM" || a === "EXIT");
      if (hasBull && hasBear) {
        chosenAct = "HOLD";
      } else if (hasBull && topActs.includes("HOLD") && merged.p_win >= 0.55) {
        chosenAct = topActs.includes("ADD_AVG_UP") ? "ADD_AVG_UP" : "ADD_AVG_DOWN";
      } else {
        const balancedPrio = { HOLD: 5, ADD_AVG_UP: 4, ADD_AVG_DOWN: 3, TRIM: 2, EXIT: 1 };
        chosenAct = topActs.sort((a, b) => (balancedPrio[b] || 0) - (balancedPrio[a] || 0))[0] || "HOLD";
      }
    }
    const matchAct = okBrains.find((r) => String(r.data.position_action || "").toUpperCase() === chosenAct);
    if (matchAct?.data) {
      merged.thesis = matchAct.data.thesis || merged.thesis;
      merged.invalidation = matchAct.data.invalidation || merged.invalidation;
      merged.action_trigger = matchAct.data.action_trigger || merged.action_trigger;
    }
    merged.position_action = chosenAct;
    merged.decision = chosenAct === "EXIT" ? "no trade" : "long";
    const numPool = okBrains.filter((r) => String(r.data.position_action || "").toUpperCase() === chosenAct);
    const pool = numPool.length ? numPool : okBrains;
    const stopMed = medianNum(pool.map((r) => r.data.trailing_stop));
    const addMed = medianNum(pool.map((r) => r.data.add_price));
    const t1Med = medianNum(pool.map((r) => r.data.target_1));
    const t2Med = medianNum(pool.map((r) => r.data.target_2));
    const trimMed = medianNum(pool.map((r) => r.data.trim_pct));
    if (stopMed !== null) merged.trailing_stop = Math.round(stopMed);
    if (addMed !== null) merged.add_price = Math.round(addMed);
    if (t1Med !== null) merged.target_1 = Math.round(t1Med);
    if (t2Med !== null) merged.target_2 = Math.round(t2Med);
    if (trimMed !== null) merged.trim_pct = Math.round(trimMed);
    merged.entry = merged.add_price || marketMetrics?.last_close || 0;
    merged.stop = merged.trailing_stop;
    merged.target = merged.target_2;
    merged.avg_down_verdict = okBrains
      .map((r) => (r.data.avg_down_verdict ? `[${r.label}] ${r.data.avg_down_verdict}` : ""))
      .filter(Boolean)
      .join(" ");
  } else {
    merged.decision =
      consensusVerdict === "NO-GO" || longOkBrains.length < Math.floor(n / 2) || longOkBrains.length === 0
        ? "no trade"
        : "long";
    const levelPool = merged.decision === "long" ? longOkBrains : okBrains;
    const entryMed = medianNum(levelPool.map((r) => r.data.entry));
    const stopMed = medianNum(levelPool.map((r) => r.data.stop));
    const targetMed = medianNum(levelPool.map((r) => r.data.target));
    if (entryMed !== null) merged.entry = Math.round(entryMed);
    if (stopMed !== null) merged.stop = Math.round(stopMed);
    if (targetMed !== null) merged.target = Math.round(targetMed);
  }

  const claimMap = new Map();
  const claims = claimCatalog.map((c) => {
    const entry = { id: c.id, brain: c.brain, label: c.label, kind: c.kind, text: c.text, reviews: [], status: "BELUM_DICEK" };
    claimMap.set(String(c.id).toUpperCase(), entry);
    return entry;
  });
  const blindSpots = [];
  const stanceRevisions = [];
  for (const r of okBrains) {
    for (const item of Array.isArray(r.data.peer_reviews) ? r.data.peer_reviews : []) {
      if (!item?.target_id) continue;
      const target = claimMap.get(String(item.target_id).toUpperCase().replace(/^\[|\]$/g, "").trim());
      if (!target || target.brain === r.brain) continue;
      const rv = String(item.verdict || "SETUJU").toUpperCase();
      target.reviews.push({
        reviewerBrain: r.brain,
        reviewerLabel: r.label,
        verdict: rv.includes("BANTAH") ? "BANTAH" : rv.includes("KOREKSI") || rv.includes("RAGU") ? "KOREKSI" : "SETUJU",
        note: String(item.note || "").trim()
      });
    }
    for (const bs of Array.isArray(r.data.blind_spots) ? r.data.blind_spots : []) {
      if (String(bs || "").trim()) blindSpots.push(`[${r.label}] ${String(bs).trim()}`);
    }
    const rs = String(r.data.revised_stance || "").toUpperCase().trim();
    if (rs === "UBAH" || rs === "TETAP") {
      stanceRevisions.push({ brain: r.brain, label: r.label, revisedStance: rs, note: String(r.data.stance_note || "").trim() });
    }
  }
  let agreedCount = 0;
  let correctedCount = 0;
  let disputedCount = 0;
  for (const c of claims) {
    if (c.reviews.some((rv) => rv.verdict === "BANTAH")) { c.status = "DIPERDEBATKAN"; disputedCount++; }
    else if (c.reviews.some((rv) => rv.verdict === "KOREKSI")) { c.status = "DIKOREKSI"; correctedCount++; }
    else if (c.reviews.some((rv) => rv.verdict === "SETUJU")) { c.status = "SEPAKAT"; agreedCount++; }
  }

  return {
    analysisMode: isAudit ? "audit_position" : "new_trade",
    judge: merged,
    provider: okBrains.map((r) => r.brain).join("+"),
    model: okBrains.map((r) => `${r.label}: ${r.model}`).join(" | "),
    fallbackUsed: skippedBrains.length > 0,
    activeBrains: okBrains.map((r) => ({ brain: r.brain, label: r.label, model: r.model, latencyMs: r.latencyMs })),
    skippedBrains: skippedBrains.map((s) => ({ brain: s.brain, label: s.label, model: s.model, isQuota: s.isQuota, isBilling: s.isBilling, error: s.error })),
    crossCheck: {
      claims,
      counts: { totalClaims: claims.length, agreedCount, correctedCount, disputedCount },
      blindSpots: dedupeStrings(blindSpots, 8),
      stanceRevisions
    },
    judgeViews: panelResults.map((r) => ({
      brain: r.brain,
      label: r.label,
      model: r.model,
      ok: r.ok,
      latencyMs: r.latencyMs,
      isQuota: r.isQuota,
      isBilling: r.isBilling,
      error: r.error,
      judge: r.ok ? r.data : null
    })),
    attemptedErrors: skippedBrains.map((s) => `${s.label}${s.model ? ` (${s.model})` : ""}: ${s.error}`)
  };
}
