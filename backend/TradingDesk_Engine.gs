/**
 * TradingDesk_Engine.gs (v3.2.1 — Full Quant IDX Trading Desk Backend)
 * Porting penuh arsitektur repo awesome-chatgpt-trading untuk pasar saham Indonesia (IDX, Long-Only):
 *   1) Dual-Brain AI (Gemini + NVIDIA Nemotron / OpenRouter) + auto-fallback + Google News RSS
 *   2) Audit Posisi Eksisting (HOLD / ADD_AVG_DOWN / ADD_AVG_UP / TRIM / EXIT) & Rencana Beli Baru
 *   3) Multi-Strategy Local Backtest (SMA20/50, Trend 200d, 52W High, Vol Target 15%) + Sharpe & t-stat
 *   4) IHSG Market Regime Filter (^JKSE vs SMA200: RISK_ON / DEFENSIVE)
 *   5) Auto-Resolve TRADING_JOURNAL (porting score.py) + trigger harian tdDailyResolveJournalTrigger()
 *   6) Portfolio-Level Inverse-Volatility Risk Parity & Volatility Targeting (porting risk_parity.py)
 *   7) Multi-Emiten Watchlist Screener (Momentum + 52W High + Low-Vol + Likuiditas >= Rp 5M/hr)
 *   8) Fundamental Quality Snapshot (PER, PBV, ROE, Margin, DER, Div Yield — fault-tolerant)
 *
 * Seluruh simbol global memakai prefix TD_ / td_ agar 100% bebas bentrok dengan file .gs lain.
 */

const TD_CACHE_TTL_SEC = 1800; // 30 menit
const TD_FUND_CACHE_TTL_SEC = 10800; // 3 jam
const TD_JOURNAL_SHEET = "TRADING_JOURNAL";
const TD_DEFAULT_GEMINI_MODEL = "gemini-helium";
const TD_GEMINI_FALLBACK_MODELS = [
  "gemini-helium",
  "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite"
];
const TD_DEPRECATED_GEMINI_MODELS = {
  "gemini-1.5-flash": 1,
  "gemini-1.5-pro": 1,
  "gemini-2.0-flash": 1,
  "gemini-2.0-flash-exp": 1,
  "gemini-2.5-flash": 1,
  "gemini-2.5-pro": 1
};

function tdSanitizeGeminiModel_(rawModel) {
  let clean = String(rawModel || "").trim().replace(/^models\//i, "");
  if (!clean || TD_DEPRECATED_GEMINI_MODELS[clean.toLowerCase()]) {
    return TD_DEFAULT_GEMINI_MODEL;
  }
  return clean;
}
const TD_DEFAULT_EXT_URL = "https://openrouter.ai/api/v1/chat/completions";
const TD_DEFAULT_EXT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
const TD_DEFAULT_DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const TD_DEFAULT_DEEPSEEK_MODEL = "deepseek-chat";
const TD_DEFAULT_NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const TD_DEFAULT_NVIDIA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b";
const TD_DEFAULT_ZAI_URL = "https://openrouter.ai/api/v1/chat/completions";
const TD_DEFAULT_ZAI_MODEL = "openrouter/free";
const TD_DEFAULT_ZAI_FALLBACK_MODEL = "openrouter/free";
const TD_DEFAULT_MODE = "quad";
const TD_DEFAULT_WATCHLIST = [
  "BBCA", "BBRI", "BMRI", "BBNI", "TLKM", "ASII", "UNTR", "ADRO",
  "ANTM", "INDF", "ICBP", "KLBF", "AMRT", "BRIS", "PGAS", "PTBA"
];

function tdGetConfigInternal_() {
  const props = PropertiesService.getScriptProperties();
  const geminiKey = String(props.getProperty("GEMINI_API_KEY") || "").trim();
  const rawSavedGemini = String(props.getProperty("GEMINI_DESK_MODEL") || "").trim();
  const geminiModel = tdSanitizeGeminiModel_(rawSavedGemini);
  const geminiMigratedFrom =
    rawSavedGemini && rawSavedGemini.replace(/^models\//i, "") !== geminiModel
      ? rawSavedGemini
      : "";

  const dedicatedDeepseekKey = String(props.getProperty("TD_DEEPSEEK_API_KEY") || "").trim();
  const legacyDeepseekProp = String(props.getProperty("DEEPSEEK_API_KEY") || "").trim();
  const dedicatedNvidiaKey = String(props.getProperty("TD_NVIDIA_API_KEY") || "").trim();
  const dedicatedExtKey = String(props.getProperty("TD_EXTERNAL_API_KEY") || "").trim();
  const sharedAiKey = String(props.getProperty("AI_API_KEY") || "").trim();
  const sharedAiProvider = String(props.getProperty("AI_PROVIDER") || "").trim().toLowerCase();
  const sharedAiUrl = String(props.getProperty("AI_API_URL") || "").trim();
  const sharedAiModel = String(props.getProperty("AI_MODEL") || "").trim();

  const deepseekKey =
    dedicatedDeepseekKey ||
    legacyDeepseekProp ||
    (sharedAiProvider === "deepseek" ? sharedAiKey : "");
  const deepseekApiUrl =
    String(
      props.getProperty("TD_DEEPSEEK_API_URL") ||
        (sharedAiProvider === "deepseek" && sharedAiUrl ? sharedAiUrl : "") ||
        TD_DEFAULT_DEEPSEEK_URL
    ).trim() || TD_DEFAULT_DEEPSEEK_URL;
  const deepseekModel =
    String(
      props.getProperty("TD_DEEPSEEK_MODEL") ||
        (sharedAiProvider === "deepseek" && sharedAiModel ? sharedAiModel : "") ||
        TD_DEFAULT_DEEPSEEK_MODEL
    ).trim() || TD_DEFAULT_DEEPSEEK_MODEL;

  const nvidiaKey =
    dedicatedNvidiaKey ||
    dedicatedExtKey ||
    (sharedAiProvider !== "deepseek" ? sharedAiKey : "");
  const legacyExtUrl = String(props.getProperty("TD_EXTERNAL_API_URL") || "").trim();
  const legacyExtModel = String(props.getProperty("TD_EXTERNAL_MODEL") || "").trim();
  const nvidiaApiUrl =
    String(
      props.getProperty("TD_NVIDIA_API_URL") ||
        legacyExtUrl ||
        (sharedAiProvider !== "deepseek" && sharedAiUrl ? sharedAiUrl : "") ||
        TD_DEFAULT_NVIDIA_URL
    ).trim() || TD_DEFAULT_NVIDIA_URL;
  const nvidiaModel =
    String(
      props.getProperty("TD_NVIDIA_MODEL") ||
        legacyExtModel ||
        (sharedAiProvider !== "deepseek" && sharedAiModel ? sharedAiModel : "") ||
        TD_DEFAULT_NVIDIA_MODEL
    ).trim() || TD_DEFAULT_NVIDIA_MODEL;

  const zaiKey = String(props.getProperty("TD_ZAI_API_KEY") || props.getProperty("TD_META_API_KEY") || "").trim();
  const zaiApiUrl =
    String(props.getProperty("TD_ZAI_API_URL") || TD_DEFAULT_ZAI_URL).trim() ||
    TD_DEFAULT_ZAI_URL;
  const zaiModel =
    String(props.getProperty("TD_ZAI_MODEL") || TD_DEFAULT_ZAI_MODEL).trim() ||
    TD_DEFAULT_ZAI_MODEL;

  const externalKey = nvidiaKey || deepseekKey || zaiKey || dedicatedExtKey || sharedAiKey;
  const externalApiUrl =
    legacyExtUrl ||
    (nvidiaKey ? nvidiaApiUrl : deepseekKey ? deepseekApiUrl : zaiKey ? zaiApiUrl : TD_DEFAULT_EXT_URL);
  const externalModel =
    legacyExtModel ||
    (nvidiaKey ? nvidiaModel : deepseekKey ? deepseekModel : zaiKey ? zaiModel : TD_DEFAULT_EXT_MODEL);
  const externalFallbackModel = String(
    props.getProperty("TD_EXTERNAL_FALLBACK_MODEL") || ""
  ).trim();

  const rawMode = String(props.getProperty("TD_ENGINE_MODE") || TD_DEFAULT_MODE)
    .trim()
    .toLowerCase();
  const validModes = {
    quad: 1,
    triple: 1,
    dual: 1,
    dual_reverse: 1,
    external_first: 1,
    gemini_first: 1
  };
  const mode = validModes[rawMode] ? rawMode : TD_DEFAULT_MODE;

  return {
    geminiKey: geminiKey,
    geminiModel: geminiModel,
    geminiMigratedFrom: geminiMigratedFrom,
    deepseekKey: deepseekKey,
    deepseekApiUrl: deepseekApiUrl,
    deepseekModel: deepseekModel,
    nvidiaKey: nvidiaKey,
    nvidiaApiUrl: nvidiaApiUrl,
    nvidiaModel: nvidiaModel,
    zaiKey: zaiKey,
    zaiApiUrl: zaiApiUrl,
    zaiModel: zaiModel,
    externalKey: externalKey,
    usingSharedAiKey: Boolean(!dedicatedExtKey && !dedicatedNvidiaKey && sharedAiKey),
    externalApiUrl: externalApiUrl,
    externalModel: externalModel,
    externalFallbackModel: externalFallbackModel,
    mode: mode
  };
}

function tdActionGetConfig_() {
  const cfg = tdGetConfigInternal_();
  const activeBrainCount =
    (cfg.deepseekKey ? 1 : 0) +
    (cfg.nvidiaKey ? 1 : 0) +
    (cfg.geminiKey ? 1 : 0) +
    (cfg.zaiKey ? 1 : 0);
  return {
    status: "ok",
    data: {
      configured: activeBrainCount > 0,
      activeBrainCount: activeBrainCount,
      geminiConfigured: Boolean(cfg.geminiKey),
      deepseekConfigured: Boolean(cfg.deepseekKey),
      nvidiaConfigured: Boolean(cfg.nvidiaKey),
      zaiConfigured: Boolean(cfg.zaiKey),
      externalConfigured: Boolean(cfg.externalKey),
      usingSharedAiKey: cfg.usingSharedAiKey,
      model: cfg.geminiModel,
      geminiModel: cfg.geminiModel,
      geminiMigratedFrom: cfg.geminiMigratedFrom,
      deepseekApiUrl: cfg.deepseekApiUrl,
      deepseekModel: cfg.deepseekModel,
      nvidiaApiUrl: cfg.nvidiaApiUrl,
      nvidiaModel: cfg.nvidiaModel,
      zaiApiUrl: cfg.zaiApiUrl,
      zaiModel: cfg.zaiModel,
      externalApiUrl: cfg.externalApiUrl,
      externalModel: cfg.externalModel,
      externalFallbackModel: cfg.externalFallbackModel,
      mode: cfg.mode
    }
  };
}

const TD_ALLOWED_AI_API_HOSTS_ = {
  "api.deepseek.com": 1,
  "integrate.api.nvidia.com": 1,
  "openrouter.ai": 1,
  "api.groq.com": 1,
  "dashscope-intl.aliyuncs.com": 1,
  "dashscope.aliyuncs.com": 1,
  "api.openai.com": 1,
  "models.inference.ai.azure.com": 1,
  "models.github.ai": 1,
  "generativelanguage.googleapis.com": 1
};

function tdExtractAiApiHost_(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  if (s.indexOf("@") !== -1 || s.indexOf("\\") !== -1 || s.indexOf("..") !== -1) return "";
  const m = s.match(/^https:\/\/([a-z0-9.-]+)(?:\/|$)/i);
  if (!m) return "";
  return m[1].toLowerCase();
}

function tdValidateAiApiUrl_(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return { ok: true, url: "", host: "" };
  const host = tdExtractAiApiHost_(s);
  if (!host || !TD_ALLOWED_AI_API_HOSTS_[host]) {
    return {
      ok: false,
      message: "URL endpoint AI tidak diizinkan (wajib HTTPS dan host provider resmi)."
    };
  }
  return { ok: true, url: s, host: host };
}

function tdActionSaveConfig_(payload) {
  const props = PropertiesService.getScriptProperties();
  const p = payload || {};

  const dsUrlCheck = tdValidateAiApiUrl_(p.deepseekApiUrl);
  if (!dsUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: dsUrlCheck.message };
  const nvUrlCheck = tdValidateAiApiUrl_(p.nvidiaApiUrl);
  if (!nvUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: nvUrlCheck.message };
  const zaiUrlCheck = tdValidateAiApiUrl_(p.zaiApiUrl || p.metaApiUrl);
  if (!zaiUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: zaiUrlCheck.message };
  const extUrlCheck = tdValidateAiApiUrl_(p.externalApiUrl);
  if (!extUrlCheck.ok) return { status: "error", code: "INVALID_API_URL", message: extUrlCheck.message };

  const curDsHost = tdExtractAiApiHost_(props.getProperty("TD_DEEPSEEK_API_URL") || TD_DEFAULT_DEEPSEEK_URL);
  const curNvHost = tdExtractAiApiHost_(props.getProperty("TD_NVIDIA_API_URL") || TD_DEFAULT_NVIDIA_URL);
  const curZaiHost = tdExtractAiApiHost_(props.getProperty("TD_ZAI_API_URL") || TD_DEFAULT_ZAI_URL);
  const curExtHost = tdExtractAiApiHost_(props.getProperty("TD_EXTERNAL_API_URL") || TD_DEFAULT_EXT_URL);
  const clearedForHostChange = [];

  if (p.clearGeminiKey === true || p.clearKey === true) {
    props.deleteProperty("GEMINI_API_KEY");
  } else if (String(p.geminiKey || p.apiKey || "").trim()) {
    props.setProperty("GEMINI_API_KEY", String(p.geminiKey || p.apiKey).trim());
  }

  const newDsKey = String(p.deepseekKey || "").trim();
  if (p.clearDeepseekKey === true) {
    props.deleteProperty("TD_DEEPSEEK_API_KEY");
  } else if (newDsKey) {
    props.setProperty("TD_DEEPSEEK_API_KEY", newDsKey);
  } else if (dsUrlCheck.url && dsUrlCheck.host !== curDsHost) {
    props.deleteProperty("TD_DEEPSEEK_API_KEY");
    props.deleteProperty("DEEPSEEK_API_KEY");
    clearedForHostChange.push("DeepSeek");
  }

  const newNvKey = String(p.nvidiaKey || "").trim();
  if (p.clearNvidiaKey === true) {
    props.deleteProperty("TD_NVIDIA_API_KEY");
  } else if (newNvKey) {
    props.setProperty("TD_NVIDIA_API_KEY", newNvKey);
  } else if (nvUrlCheck.url && nvUrlCheck.host !== curNvHost) {
    props.deleteProperty("TD_NVIDIA_API_KEY");
    clearedForHostChange.push("NVIDIA");
  }

  const newZaiKey = String(p.zaiKey || p.metaKey || "").trim();
  if (p.clearZaiKey === true || p.clearMetaKey === true) {
    props.deleteProperty("TD_ZAI_API_KEY");
    props.deleteProperty("TD_META_API_KEY");
  } else if (newZaiKey) {
    props.setProperty("TD_ZAI_API_KEY", newZaiKey);
  } else if (zaiUrlCheck.url && zaiUrlCheck.host !== curZaiHost) {
    props.deleteProperty("TD_ZAI_API_KEY");
    props.deleteProperty("TD_META_API_KEY");
    clearedForHostChange.push("Qwen");
  }

  const newExtKey = String(p.externalKey || "").trim();
  if (p.clearExternalKey === true) {
    props.deleteProperty("TD_EXTERNAL_API_KEY");
  } else if (newExtKey) {
    props.setProperty("TD_EXTERNAL_API_KEY", newExtKey);
  } else if (extUrlCheck.url && extUrlCheck.host !== curExtHost) {
    props.deleteProperty("TD_EXTERNAL_API_KEY");
    clearedForHostChange.push("External");
  }

  const gModelRaw = String(p.geminiModel || p.model || "").trim().replace(/^models\//i, "");
  if (gModelRaw) props.setProperty("GEMINI_DESK_MODEL", gModelRaw);

  if (dsUrlCheck.url) props.setProperty("TD_DEEPSEEK_API_URL", dsUrlCheck.url);
  const dsModel = String(p.deepseekModel || "").trim();
  if (dsModel) props.setProperty("TD_DEEPSEEK_MODEL", dsModel);

  if (nvUrlCheck.url) props.setProperty("TD_NVIDIA_API_URL", nvUrlCheck.url);
  const nvModel = String(p.nvidiaModel || "").trim();
  if (nvModel) props.setProperty("TD_NVIDIA_MODEL", nvModel);

  if (zaiUrlCheck.url) props.setProperty("TD_ZAI_API_URL", zaiUrlCheck.url);
  const zaiModel = String(p.zaiModel || p.metaModel || "").trim();
  if (zaiModel) props.setProperty("TD_ZAI_MODEL", zaiModel);

  if (extUrlCheck.url) props.setProperty("TD_EXTERNAL_API_URL", extUrlCheck.url);

  const extModel = String(p.externalModel || "").trim();
  if (extModel) props.setProperty("TD_EXTERNAL_MODEL", extModel);

  if (p.externalFallbackModel !== undefined) {
    const fb = String(p.externalFallbackModel || "").trim();
    if (fb) props.setProperty("TD_EXTERNAL_FALLBACK_MODEL", fb);
    else props.deleteProperty("TD_EXTERNAL_FALLBACK_MODEL");
  }

  const rawMode = String(p.mode || "").trim().toLowerCase();
  if (
    rawMode === "quad" ||
    rawMode === "triple" ||
    rawMode === "dual" ||
    rawMode === "dual_reverse" ||
    rawMode === "external_first" ||
    rawMode === "gemini_first"
  ) {
    props.setProperty("TD_ENGINE_MODE", rawMode);
  }

  const pub = tdActionGetConfig_().data;
  const hostMsg = clearedForHostChange.length
    ? " Key lama (" + clearedForHostChange.join(", ") + ") dihapus karena host berubah; masukkan API key baru."
    : "";
  return {
    status: "ok",
    data: pub,
    message: "Pengaturan Quad-Brain (DeepSeek + NVIDIA + Gemini + Qwen) tersimpan aman di Script Properties." + hostMsg
  };
}

function tdNormalizeSymbol_(rawSym) {
  const base = String(rawSym || "")
    .toUpperCase()
    .replace(/^IDX:/, "")
    .replace(/\.JK$/, "")
    .replace(/[^A-Z0-9]/g, "")
    .trim();
  const cleanBase = base || "BBCA";
  return {
    base: cleanBase,
    jkTicker: cleanBase + ".JK",
    tvSymbol: "IDX:" + cleanBase
  };
}

function tdFetchYahooChart_(yahooTicker, rangeStr) {
  const url =
    "https://query1.finance.yahoo.com/v8/finance/chart/" +
    encodeURIComponent(yahooTicker) +
    "?range=" +
    encodeURIComponent(rangeStr || "2y") +
    "&interval=1d";
  const res = UrlFetchApp.fetch(url, {
    muteHttpExceptions: true,
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    }
  });
  if (res.getResponseCode() !== 200) {
    throw new Error("Yahoo Finance HTTP " + res.getResponseCode() + " untuk " + yahooTicker);
  }
  const json = JSON.parse(res.getContentText());
  const chartRes = json && json.chart && json.chart.result && json.chart.result[0];
  if (!chartRes || !Array.isArray(chartRes.timestamp) || !chartRes.indicators || !chartRes.indicators.quote) {
    throw new Error("Data chart tidak tersedia untuk " + yahooTicker);
  }
  return chartRes;
}

function tdExtractBarsFromChart_(chartRes) {
  const timestamps = chartRes.timestamp || [];
  const quote = (chartRes.indicators && chartRes.indicators.quote && chartRes.indicators.quote[0]) || {};
  const adjArr =
    chartRes.indicators &&
    chartRes.indicators.adjclose &&
    chartRes.indicators.adjclose[0] &&
    chartRes.indicators.adjclose[0].adjclose
      ? chartRes.indicators.adjclose[0].adjclose
      : null;

  const bars = [];
  for (let i = 0; i < timestamps.length; i++) {
    const o = Number(quote.open && quote.open[i]);
    const h = Number(quote.high && quote.high[i]);
    const l = Number(quote.low && quote.low[i]);
    const cRaw = Number(quote.close && quote.close[i]);
    const v = Number(quote.volume && quote.volume[i]);
    if (!isFinite(o) || !isFinite(h) || !isFinite(l) || !isFinite(cRaw) || cRaw <= 0) continue;
    const adjC = adjArr && isFinite(Number(adjArr[i])) && Number(adjArr[i]) > 0 ? Number(adjArr[i]) : cRaw;
    const isoDate = Utilities.formatDate(new Date(timestamps[i] * 1000), "Asia/Jakarta", "yyyy-MM-dd");
    bars.push({
      date: isoDate,
      open: Math.round(o),
      high: Math.round(h),
      low: Math.round(l),
      close: Math.round(cRaw),
      adjClose: Math.round(adjC * 100) / 100,
      volume: isFinite(v) && v >= 0 ? Math.round(v) : 0
    });
  }
  return bars;
}

/**
 * Helper ter-cache 30 menit untuk menarik bar 1y (dipakai Screener, Risk Parity, & Auto-Resolve Jurnal).
 */
function tdFetchBarsCached_(baseSymbol, rangeStr) {
  const symInfo = tdNormalizeSymbol_(baseSymbol);
  const rng = rangeStr || "1y";
  const cache = CacheService.getScriptCache();
  const key = "TD_BARS_" + rng + "_" + symInfo.jkTicker;
  const cached = cache.get(key);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (_) {}
  }

  const chartRes = tdFetchYahooChart_(symInfo.jkTicker, rng);
  const bars = tdExtractBarsFromChart_(chartRes);
  const metaName =
    (chartRes.meta && (chartRes.meta.longName || chartRes.meta.shortName)) || symInfo.base;
  const out = { symbol: symInfo.base, companyName: metaName, bars: bars };

  try {
    const compact = JSON.stringify(out);
    if (compact.length < 95000) {
      cache.put(key, compact, TD_CACHE_TTL_SEC);
    }
  } catch (_) {}
  return out;
}

/**
 * Snapshot Fundamental & Quality Score (porting piotroski-f-score.md & quality-profitability.md).
 * Fault-tolerant: jika Yahoo membatasi quoteSummary tanpa crumb, mengembalikan available: false tanpa error.
 */
function tdParseFundamentalsResponse_(res, key, empty) {
  const cache = CacheService.getScriptCache();
  if (!res || res.getResponseCode() !== 200) {
    try {
      cache.put(key, JSON.stringify(empty), 1800);
    } catch (_) {}
    return empty;
  }

  const json = JSON.parse(res.getContentText());
  const result = json && json.quoteSummary && json.quoteSummary.result && json.quoteSummary.result[0];
  if (!result) return empty;

  const rawVal = function (obj, field) {
    if (!obj || !obj[field]) return null;
    const v = typeof obj[field] === "object" ? obj[field].raw : obj[field];
    return isFinite(Number(v)) ? Number(v) : null;
  };

  const sd = result.summaryDetail || {};
  const ks = result.defaultKeyStatistics || {};
  const fd = result.financialData || {};

  const per = rawVal(sd, "trailingPE") || rawVal(ks, "forwardPE");
  const pbv = rawVal(ks, "priceToBook");
  const roeRaw = rawVal(fd, "returnOnEquity");
  const roePct = roeRaw !== null ? Number((roeRaw * 100).toFixed(1)) : null;
  const marginRaw = rawVal(fd, "profitMargins");
  const marginPct = marginRaw !== null ? Number((marginRaw * 100).toFixed(1)) : null;
  const derRaw = rawVal(fd, "debtToEquity");
  const der = derRaw !== null ? Number((derRaw / 100).toFixed(2)) : null;
  const divRaw = rawVal(sd, "dividendYield");
  const divPct = divRaw !== null ? Number((divRaw * 100).toFixed(2)) : null;
  const mcap = rawVal(sd, "marketCap");

  const hasAny = per !== null || pbv !== null || roePct !== null || marginPct !== null;
  if (!hasAny) return empty;

  let score = 0;
  let checks = 0;
  const notes = [];
  if (roePct !== null) {
    checks++;
    if (roePct >= 12) {
      score++;
      notes.push("ROE solid (" + roePct + "%)");
    } else if (roePct < 5) {
      notes.push("ROE lemah (" + roePct + "%)");
    }
  }
  if (marginPct !== null) {
    checks++;
    if (marginPct >= 8) {
      score++;
      notes.push("Net margin sehat (" + marginPct + "%)");
    }
  }
  if (per !== null) {
    checks++;
    if (per > 0 && per <= 20) {
      score++;
      notes.push("Valuasi PER wajar (" + per.toFixed(1) + "x)");
    } else if (per > 35 || per < 0) {
      notes.push("PER mahal/negatif (" + per.toFixed(1) + "x)");
    }
  }
  if (der !== null) {
    checks++;
    if (der <= 1.5) {
      score++;
      notes.push("Utang terkendali (DER " + der + "x)");
    } else {
      notes.push("Leverage tinggi (DER " + der + "x)");
    }
  }
  if (divPct !== null) {
    checks++;
    if (divPct >= 2) {
      score++;
      notes.push("Dividen rutin (" + divPct + "%)");
    }
  }

  const scaled = checks > 0 ? Math.round((score / checks) * 5) : null;
  const label =
    scaled === null ? "N/A" : scaled >= 4 ? "Tinggi" : scaled >= 2 ? "Cukup" : "Lemah";

  const out = {
    available: true,
    source: "Yahoo Finance",
    fetched_at_wib: Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB",
    per: per !== null ? Number(per.toFixed(2)) : null,
    pbv: pbv !== null ? Number(pbv.toFixed(2)) : null,
    roe_pct: roePct,
    profit_margin_pct: marginPct,
    debt_to_equity: der,
    div_yield_pct: divPct,
    market_cap_rp: mcap !== null ? Math.round(mcap) : null,
    quality_score: scaled,
    quality_label: label,
    notes: notes
  };

  try {
    cache.put(key, JSON.stringify(out), TD_FUND_CACHE_TTL_SEC);
  } catch (_) {}
  return out;
}

function tdEmptyFundamentals_() {
  return {
    available: false,
    per: null,
    pbv: null,
    roe_pct: null,
    profit_margin_pct: null,
    debt_to_equity: null,
    div_yield_pct: null,
    market_cap_rp: null,
    quality_score: null,
    quality_label: "N/A",
    notes: []
  };
}

function tdFetchFundamentals_(jkTicker) {
  const cache = CacheService.getScriptCache();
  const key = "TD_FUND_V1_" + jkTicker;
  const cached = cache.get(key);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (_) {}
  }

  const empty = tdEmptyFundamentals_();

  try {
    const url =
      "https://query1.finance.yahoo.com/v10/finance/quoteSummary/" +
      encodeURIComponent(jkTicker) +
      "?modules=summaryDetail,defaultKeyStatistics,financialData";
    const res = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
      }
    });
    return tdParseFundamentalsResponse_(res, key, empty);
  } catch (_) {
    return empty;
  }
}

function tdParseNewsResponse_(res, key) {
  const items = [];
  try {
    if (res && res.getResponseCode() === 200) {
      const xml = XmlService.parse(res.getContentText());
      const rootEl = xml.getRootElement();
      const channel = rootEl ? rootEl.getChild("channel") : null;
      const entries = channel ? channel.getChildren("item") : [];
      const limit = Math.min(entries.length, 5);
      for (let i = 0; i < limit; i++) {
        const el = entries[i];
        const title = String(el.getChildText("title") || "").trim();
        const link = String(el.getChildText("link") || "").trim();
        const pubDate = String(el.getChildText("pubDate") || "").trim();
        const sourceEl = el.getChild("source");
        const source = sourceEl ? String(sourceEl.getText() || "").trim() : "";
        if (title) {
          items.push({ title: title, source: source, pubDate: pubDate, link: link });
        }
      }
    }
  } catch (_) {}

  try {
    CacheService.getScriptCache().put(key, JSON.stringify(items), TD_CACHE_TTL_SEC);
  } catch (_) {}
  return items;
}

function tdFetchIdxNews_(baseSymbol) {
  const sym = tdNormalizeSymbol_(baseSymbol).base;
  const cache = CacheService.getScriptCache();
  const key = "TD_NEWS_V1_" + sym;
  const cached = cache.get(key);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (_) {}
  }

  try {
    const query = "saham " + sym + " IDX";
    const url =
      "https://news.google.com/rss/search?q=" +
      encodeURIComponent(query) +
      "&hl=id&gl=ID&ceid=ID:id";
    const res = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; PersonalFinanceBot/1.0)" }
    });
    return tdParseNewsResponse_(res, key);
  } catch (_) {
    return [];
  }
}

function tdParseMacroFromCharts_(ihsgChart, fxChart, key) {
  const out = {
    source: "Yahoo Finance",
    fetched_at_wib: Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB",
    ihsg: null,
    usdidr: null
  };

  try {
    if (ihsgChart && ihsgChart.indicators && ihsgChart.indicators.quote) {
      const q = ihsgChart.indicators.quote[0] || {};
      const closes = (q.close || []).filter(function (v) { return isFinite(Number(v)) && Number(v) > 0; });
      if (closes.length >= 25) {
        const last = Number(closes[closes.length - 1]);
        const prev = Number(closes[closes.length - 2]);
        const c20 = Number(closes[Math.max(0, closes.length - 21)]);
        const sma200 = tdSma_(closes, Math.min(200, closes.length)) || last;
        const sma50 = tdSma_(closes, Math.min(50, closes.length)) || last;
        const vol20 = tdAnnVol_(closes, 20);
        const above200 = last >= sma200;
        out.ihsg = {
          last: Math.round(last * 100) / 100,
          chg_1d_pct: prev > 0 ? Number((((last - prev) / prev) * 100).toFixed(2)) : 0,
          chg_20d_pct: c20 > 0 ? Number((((last - c20) / c20) * 100).toFixed(2)) : 0,
          sma50: Math.round(sma50),
          sma200: Math.round(sma200),
          above_sma200: above200,
          vol20_ann_pct: vol20,
          regime: above200 ? "RISK_ON" : "DEFENSIVE"
        };
      }
    }
  } catch (_) {}

  try {
    if (fxChart && fxChart.indicators && fxChart.indicators.quote) {
      const qFx = fxChart.indicators.quote[0] || {};
      const closesFx = (qFx.close || []).filter(function (v) { return isFinite(Number(v)) && Number(v) > 0; });
      if (closesFx.length >= 2) {
        const last = Number(closesFx[closesFx.length - 1]);
        const prev = Number(closesFx[closesFx.length - 2]);
        const first = Number(closesFx[0]);
        out.usdidr = {
          last: Math.round(last * 100) / 100,
          chg_1d_pct: prev > 0 ? Number((((last - prev) / prev) * 100).toFixed(2)) : 0,
          chg_20d_pct: first > 0 ? Number((((last - first) / first) * 100).toFixed(2)) : 0
        };
      }
    }
  } catch (_) {}

  try {
    CacheService.getScriptCache().put(key, JSON.stringify(out), TD_CACHE_TTL_SEC);
  } catch (_) {}
  return out;
}

/**
 * Makro + Market Regime IHSG (^JKSE 1y untuk SMA200: RISK_ON vs DEFENSIVE).
 */
function tdFetchMacroSnapshot_() {
  const cache = CacheService.getScriptCache();
  const key = "TD_MACRO_V2";
  const cached = cache.get(key);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (_) {}
  }

  let ihsgChart = null;
  let fxChart = null;
  try { ihsgChart = tdFetchYahooChart_("^JKSE", "1y"); } catch (_) {}
  try { fxChart = tdFetchYahooChart_("IDR=X", "1mo"); } catch (_) {}
  return tdParseMacroFromCharts_(ihsgChart, fxChart, key);
}

function tdFetchIdxHistory_(baseSymbol) {
  const symInfo = tdNormalizeSymbol_(baseSymbol);
  const cache = CacheService.getScriptCache();
  const cacheKey = "TD_IDX_V4_" + symInfo.jkTicker;
  const cachedStr = cache.get(cacheKey);
  if (cachedStr) {
    try {
      return JSON.parse(cachedStr);
    } catch (_) {}
  }

  const macroKey = "TD_MACRO_V2";
  const newsKey = "TD_NEWS_V1_" + symInfo.base;
  const fundKey = "TD_FUND_V1_" + symInfo.jkTicker;

  let macro = null;
  let news = null;
  let fundamentals = null;
  try { const s = cache.get(macroKey); if (s) macro = JSON.parse(s); } catch (_) {}
  try { const s = cache.get(newsKey); if (s) news = JSON.parse(s); } catch (_) {}
  try { const s = cache.get(fundKey); if (s) fundamentals = JSON.parse(s); } catch (_) {}

  const yahooHeaders = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
  };
  const batchReqs = [];
  const batchTags = [];

  batchTags.push("chart");
  batchReqs.push({
    url:
      "https://query1.finance.yahoo.com/v8/finance/chart/" +
      encodeURIComponent(symInfo.jkTicker) +
      "?range=2y&interval=1d",
    muteHttpExceptions: true,
    headers: yahooHeaders
  });

  if (!macro) {
    batchTags.push("ihsg");
    batchReqs.push({
      url: "https://query1.finance.yahoo.com/v8/finance/chart/%5EJKSE?range=1y&interval=1d",
      muteHttpExceptions: true,
      headers: yahooHeaders
    });
    batchTags.push("fx");
    batchReqs.push({
      url: "https://query1.finance.yahoo.com/v8/finance/chart/IDR%3DX?range=1mo&interval=1d",
      muteHttpExceptions: true,
      headers: yahooHeaders
    });
  }
  if (!news) {
    batchTags.push("news");
    batchReqs.push({
      url:
        "https://news.google.com/rss/search?q=" +
        encodeURIComponent("saham " + symInfo.base + " IDX") +
        "&hl=id&gl=ID&ceid=ID:id",
      muteHttpExceptions: true,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; PersonalFinanceBot/1.0)" }
    });
  }
  if (!fundamentals) {
    batchTags.push("fund");
    batchReqs.push({
      url:
        "https://query1.finance.yahoo.com/v10/finance/quoteSummary/" +
        encodeURIComponent(symInfo.jkTicker) +
        "?modules=summaryDetail,defaultKeyStatistics,financialData",
      muteHttpExceptions: true,
      headers: yahooHeaders
    });
  }

  let chartRes = null;
  let responses = null;
  try {
    responses = UrlFetchApp.fetchAll(batchReqs);
  } catch (_) {
    responses = null;
  }

  if (responses && responses.length === batchTags.length) {
    const resMap = {};
    for (let i = 0; i < batchTags.length; i++) resMap[batchTags[i]] = responses[i];

    const cRes = resMap.chart;
    if (!cRes || cRes.getResponseCode() !== 200) {
      throw new Error("Yahoo Finance HTTP " + (cRes ? cRes.getResponseCode() : 0) + " untuk " + symInfo.jkTicker);
    }
    const cJson = JSON.parse(cRes.getContentText());
    chartRes = cJson && cJson.chart && cJson.chart.result && cJson.chart.result[0];
    if (!chartRes || !Array.isArray(chartRes.timestamp) || !chartRes.indicators || !chartRes.indicators.quote) {
      throw new Error("Data chart tidak tersedia untuk " + symInfo.jkTicker);
    }

    if (!macro) {
      let ihsgChart = null;
      let fxChart = null;
      try {
        if (resMap.ihsg && resMap.ihsg.getResponseCode() === 200) {
          const j = JSON.parse(resMap.ihsg.getContentText());
          ihsgChart = j && j.chart && j.chart.result && j.chart.result[0];
        }
      } catch (_) {}
      try {
        if (resMap.fx && resMap.fx.getResponseCode() === 200) {
          const j = JSON.parse(resMap.fx.getContentText());
          fxChart = j && j.chart && j.chart.result && j.chart.result[0];
        }
      } catch (_) {}
      macro = tdParseMacroFromCharts_(ihsgChart, fxChart, macroKey);
    }
    if (!news) {
      news = tdParseNewsResponse_(resMap.news, newsKey);
    }
    if (!fundamentals) {
      try {
        fundamentals = tdParseFundamentalsResponse_(resMap.fund, fundKey, tdEmptyFundamentals_());
      } catch (_) {
        fundamentals = tdEmptyFundamentals_();
      }
    }
  } else {
    chartRes = tdFetchYahooChart_(symInfo.jkTicker, "2y");
    if (!macro) macro = tdFetchMacroSnapshot_();
    if (!news) news = tdFetchIdxNews_(symInfo.base);
    if (!fundamentals) fundamentals = tdFetchFundamentals_(symInfo.jkTicker);
  }

  const bars = tdExtractBarsFromChart_(chartRes);
  if (bars.length < 30) {
    throw new Error("Bar historis " + symInfo.jkTicker + " terlalu sedikit (" + bars.length + " hari).");
  }

  const metrics = tdComputeMetrics_(bars);
  const backtest = tdRunLocalBacktest_(bars);

  const payload = {
    symbol: symInfo.base,
    jkTicker: symInfo.jkTicker,
    tvSymbol: symInfo.tvSymbol,
    companyName: (chartRes.meta && (chartRes.meta.longName || chartRes.meta.shortName)) || symInfo.base,
    source: "Yahoo Finance & Google News RSS",
    fetched_at_wib: Utilities.formatDate(new Date(), "Asia/Jakarta", "dd/MM/yyyy HH:mm") + " WIB",
    metrics: metrics,
    backtest: backtest,
    macro: macro,
    news: news,
    fundamentals: fundamentals
  };

  try {
    cache.put(cacheKey, JSON.stringify(payload), TD_CACHE_TTL_SEC);
  } catch (_) {}

  return payload;
}

function tdSma_(arr, n) {
  if (!arr || arr.length < n || n <= 0) return null;
  let sum = 0;
  for (let i = arr.length - n; i < arr.length; i++) sum += arr[i];
  return sum / n;
}

function tdAnnVol_(closes, lookback) {
  if (!closes || closes.length <= lookback) return 0;
  const logRets = [];
  for (let i = closes.length - lookback; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      logRets.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  if (logRets.length < Math.min(10, lookback)) return 0;
  const mean = logRets.reduce(function (a, b) { return a + b; }, 0) / logRets.length;
  const variance =
    logRets.reduce(function (a, b) { return a + Math.pow(b - mean, 2); }, 0) / logRets.length;
  return Number((Math.sqrt(variance) * Math.sqrt(252) * 100).toFixed(1));
}

function tdRsi14_(closes) {
  const n = 14;
  if (!closes || closes.length <= n) return 50;
  let avgGain = 0;
  let avgLoss = 0;
  const startIdx = Math.max(1, closes.length - 100);
  const initEnd = Math.min(closes.length, startIdx + n);
  for (let i = startIdx; i < initEnd; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  const initLen = Math.max(1, initEnd - startIdx);
  avgGain /= initLen;
  avgLoss /= initLen;
  for (let i = initEnd; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (n - 1) + g) / n;
    avgLoss = (avgLoss * (n - 1) + l) / n;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function tdAtr14_(bars) {
  const n = 14;
  if (!bars || bars.length <= n) return 0;
  const trs = [];
  for (let i = bars.length - n; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trs.push(tr);
  }
  return Math.round(trs.reduce(function (a, b) { return a + b; }, 0) / trs.length);
}

function tdComputeMetrics_(bars) {
  const closes = bars.map(function (b) { return b.close; });
  const adjCloses = bars.map(function (b) { return b.adjClose; });
  const vols = bars.map(function (b) { return b.volume; });
  const last = closes[closes.length - 1];
  const lastBar = bars[bars.length - 1];

  const chgPct = function (lookback) {
    if (adjCloses.length <= lookback) return 0;
    const prev = adjCloses[adjCloses.length - 1 - lookback];
    const cur = adjCloses[adjCloses.length - 1];
    return prev > 0 ? Number((((cur - prev) / prev) * 100).toFixed(2)) : 0;
  };

  let peak = adjCloses[0];
  let maxDd = 0;
  for (let i = 0; i < adjCloses.length; i++) {
    if (adjCloses[i] > peak) peak = adjCloses[i];
    const dd = peak > 0 ? (adjCloses[i] - peak) / peak : 0;
    if (dd < maxDd) maxDd = dd;
  }

  const last252 = bars.slice(-252);
  const high52w = Math.max.apply(null, last252.map(function (b) { return b.high; }));
  const low52w = Math.min.apply(null, last252.map(function (b) { return b.low; }));
  const dist52wHighPct = high52w > 0 ? Number((((last / high52w) - 1) * 100).toFixed(2)) : 0;
  const volSlice = vols.slice(-20);
  const avgVol20d = volSlice.length
    ? Math.round(volSlice.reduce(function (a, b) { return a + b; }, 0) / volSlice.length)
    : 0;

  const lastAdj = Math.round(adjCloses[adjCloses.length - 1]);
  const sma20Val = Math.round(tdSma_(adjCloses, 20) || lastAdj);
  const sma50Val = Math.round(tdSma_(adjCloses, 50) || lastAdj);
  const sma200Val = Math.round(tdSma_(adjCloses, 200) || lastAdj);
  return {
    last_close: last,
    last_adj_close: lastAdj,
    date: lastBar.date,
    bars_count: bars.length,
    chg_1d_pct: chgPct(1),
    chg_5d_pct: chgPct(5),
    chg_20d_pct: chgPct(20),
    chg_60d_pct: chgPct(60),
    chg_126d_pct: chgPct(126),
    chg_250d_pct: chgPct(250),
    sma20: sma20Val,
    sma50: sma50Val,
    sma200: sma200Val,
    above_sma20: lastAdj >= sma20Val,
    above_sma50: lastAdj >= sma50Val,
    above_sma200: lastAdj >= sma200Val,
    rsi14: tdRsi14_(adjCloses),
    atr14: tdAtr14_(bars),
    vol20_ann_pct: tdAnnVol_(adjCloses, 20),
    vol126_ann_pct: tdAnnVol_(adjCloses, Math.min(126, adjCloses.length - 1)),
    max_drawdown_pct: Number((maxDd * 100).toFixed(2)),
    high_52w: high52w,
    low_52w: low52w,
    dist_52w_high_pct: dist52wHighPct,
    avg_volume_20d: avgVol20d,
    avg_turnover_rp: Math.round(avgVol20d * last)
  };
}

/**
 * Evaluasi metrik qtlib.py (CAGR, Sharpe, t-stat, Max DD, Older vs Recent half) dari deret daily net returns.
 */
function tdEvalStrategySeries_(name, label, dailyRets, trades, wins) {
  const n = dailyRets.length;
  if (n < 20) {
    return {
      id: name,
      label: label,
      total_return_pct: 0,
      cagr_pct: 0,
      sharpe: 0,
      t_stat: 0,
      reliable: false,
      max_dd_pct: 0,
      recent_return: 0,
      older_return: 0,
      win_rate_pct: 0,
      trades: trades || 0
    };
  }

  let eq = 1;
  let peak = 1;
  let maxDd = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const r = dailyRets[i];
    sum += r;
    eq *= 1 + r;
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? (eq - peak) / peak : 0;
    if (dd < maxDd) maxDd = dd;
  }

  const mean = sum / n;
  let sqSum = 0;
  for (let i = 0; i < n; i++) {
    sqSum += Math.pow(dailyRets[i] - mean, 2);
  }
  const std = Math.sqrt(sqSum / n);
  const years = Math.max(0.2, n / 252);
  const cagr = eq > 0 ? Math.pow(eq, 1 / years) - 1 : -1;
  const sharpe = std > 0 ? (mean / std) * Math.sqrt(252) : 0;
  const tStat = sharpe * Math.sqrt(years);

  const mid = Math.floor(n / 2);
  const cumRet = function (arr) {
    let e = 1;
    for (let i = 0; i < arr.length; i++) e *= 1 + arr[i];
    return e - 1;
  };

  return {
    id: name,
    label: label,
    total_return_pct: Number(((eq - 1) * 100).toFixed(2)),
    cagr_pct: Number((cagr * 100).toFixed(2)),
    sharpe: Number(sharpe.toFixed(2)),
    t_stat: Number(tStat.toFixed(2)),
    reliable: tStat >= 2.0,
    max_dd_pct: Number((maxDd * 100).toFixed(2)),
    recent_return: Number(cumRet(dailyRets.slice(mid)).toFixed(4)),
    older_return: Number(cumRet(dailyRets.slice(0, mid)).toFixed(4)),
    win_rate_pct: trades > 0 ? Number(((wins / trades) * 100).toFixed(1)) : 0,
    trades: trades || 0
  };
}

/**
 * Multi-Strategy Backtest Engine (porting qtlib.py, gtaa_trend_filter.py, 52-week-high.md, volatility_targeting.py).
 * Semua strategi: Long-Only, lag=1 bar (no look-ahead), biaya 40 bps round-trip (20 bps per sisi turnover).
 */
function tdRunLocalBacktest_(bars) {
  const n = bars.length;
  if (n < 70) {
    return {
      strategy: "sma_20_50_long_only",
      cost_bps_rt: 40,
      total_return_pct: 0,
      buy_hold_return_pct: 0,
      sharpe: 0,
      t_stat: 0,
      recent_return: 0,
      older_return: 0,
      win_rate_pct: 0,
      trades: 0,
      best_strategy: "sma_20_50",
      strategies: [],
      oos_end: bars.length ? bars[bars.length - 1].date : ""
    };
  }

  const adj = bars.map(function (b) { return b.adjClose; });
  const feeSide = 0.002; // 20 bps per sisi = 40 bps PP IDX

  // Precompute rolling SMAs & 20d volatility
  const sma20Arr = new Array(n).fill(null);
  const sma50Arr = new Array(n).fill(null);
  const sma200Arr = new Array(n).fill(null);
  const high252Arr = new Array(n).fill(null);
  const vol20Arr = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    if (i >= 19) sma20Arr[i] = tdSma_(adj.slice(i - 19, i + 1), 20);
    if (i >= 49) sma50Arr[i] = tdSma_(adj.slice(i - 49, i + 1), 50);
    if (i >= 199) sma200Arr[i] = tdSma_(adj.slice(i - 199, i + 1), 200);
    if (i >= 49) {
      const startH = Math.max(0, i - 251);
      let mx = adj[startH];
      for (let k = startH + 1; k <= i; k++) if (adj[k] > mx) mx = adj[k];
      high252Arr[i] = mx;
    }
    if (i >= 20) {
      vol20Arr[i] = tdAnnVol_(adj.slice(i - 20, i + 1), 20) / 100;
    }
  }

  const runWeightedSim = function (id, label, targetWeightFn) {
    const rets = [];
    let heldW = 0;
    let nextW = 0;
    let trades = 0;
    let wins = 0;
    let entryPx = 0;

    for (let i = 50; i < n; i++) {
      const rawRet = adj[i - 1] > 0 ? (adj[i] - adj[i - 1]) / adj[i - 1] : 0;
      const turnover = Math.abs(nextW - heldW);
      let barRet = heldW * rawRet - turnover * feeSide;

      if (heldW <= 0.05 && nextW > 0.05) {
        entryPx = adj[i];
      } else if (heldW > 0.05 && nextW <= 0.05 && entryPx > 0) {
        const trRet = (adj[i] - entryPx) / entryPx - 0.004;
        if (trRet > 0) wins++;
        trades++;
      }
      heldW = nextW;
      rets.push(barRet);

      // Signal decided using data up to bar i only -> applied on bar i+1 (lag = 1)
      nextW = targetWeightFn(i, heldW);
    }

    return tdEvalStrategySeries_(id, label, rets, trades, wins);
  };

  // Strategy 1: SMA 20/50 Crossover
  const stratSma = runWeightedSim("sma_20_50", "SMA 20/50 Crossover", function (i) {
    return sma20Arr[i] !== null && sma50Arr[i] !== null && sma20Arr[i] > sma50Arr[i] ? 1 : 0;
  });

  // Strategy 2: 200-Day Trend Filter (GTAA Faber)
  const stratTrend200 = runWeightedSim("trend_200d", "Trend Filter 200d", function (i) {
    const refMa = sma200Arr[i] !== null ? sma200Arr[i] : sma50Arr[i];
    return refMa !== null && adj[i] > refMa ? 1 : 0;
  });

  // Strategy 3: 52-Week High Momentum (George & Hwang)
  const strat52w = runWeightedSim("high_52w", "52-Week High Momentum", function (i, curW) {
    const hi = high252Arr[i];
    if (!hi || hi <= 0) return 0;
    const ratio = adj[i] / hi;
    if (curW > 0) {
      return ratio >= 0.80 && (sma50Arr[i] === null || adj[i] >= sma50Arr[i] * 0.96) ? 1 : 0;
    }
    return ratio >= 0.88 && (sma50Arr[i] === null || adj[i] >= sma50Arr[i]) ? 1 : 0;
  });

  // Strategy 4: Volatility Targeting 15% (Moreira & Muir)
  const stratVolTarget = runWeightedSim("vol_target_15", "Vol-Targeted 15%", function (i) {
    const v = vol20Arr[i];
    if (!v || v <= 0.02) return 0;
    return Math.min(1.0, Math.max(0.0, 0.15 / v));
  });

  // Benchmark: Buy & Hold from bar 50
  const bhRets = [];
  for (let i = 50; i < n; i++) {
    bhRets.push(adj[i - 1] > 0 ? (adj[i] - adj[i - 1]) / adj[i - 1] : 0);
  }
  const stratBh = tdEvalStrategySeries_("buy_hold", "Buy & Hold", bhRets, 1, adj[n - 1] > adj[50] ? 1 : 0);

  const strategies = [stratSma, stratTrend200, strat52w, stratVolTarget, stratBh];
  const activeOnly = [stratSma, stratTrend200, strat52w, stratVolTarget];
  let best = activeOnly[0];
  for (let i = 1; i < activeOnly.length; i++) {
    if (activeOnly[i].sharpe > best.sharpe) best = activeOnly[i];
  }

  return {
    strategy: best.label + " (lag=1)",
    cost_bps_rt: 40,
    total_return_pct: best.total_return_pct,
    cagr_pct: best.cagr_pct,
    sharpe: best.sharpe,
    t_stat: best.t_stat,
    reliable: best.reliable,
    max_dd_pct: best.max_dd_pct,
    buy_hold_return_pct: stratBh.total_return_pct,
    buy_hold_sharpe: stratBh.sharpe,
    recent_return: best.recent_return,
    older_return: best.older_return,
    win_rate_pct: best.win_rate_pct,
    trades: best.trades,
    best_strategy: best.id,
    strategies: strategies,
    oos_end: bars[n - 1].date
  };
}

function tdExtractJsonObject_(rawText) {
  let s = String(rawText || "").trim();
  if (!s) throw new Error("Respon teks kosong dari model AI.");

  s = s.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  const fenceM = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceM && fenceM[1]) {
    s = fenceM[1].trim();
  }

  const tryParseObj = function (candidate) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch (_) {}
    return null;
  };

  const direct = tryParseObj(s);
  if (direct) return direct;

  const firstBrace = s.indexOf("{");
  const lastBrace = s.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const sliced = s.slice(firstBrace, lastBrace + 1);
    const parsedSliced = tryParseObj(sliced);
    if (parsedSliced) return parsedSliced;

    // Repair ringan jika model menyelipkan trailing comma atau karakter kontrol mentah
    const repaired = sliced
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
      .replace(/,\s*([}\]])/g, "$1");
    const parsedRepaired = tryParseObj(repaired);
    if (parsedRepaired) return parsedRepaired;

    // Lempar error JSON asli agar diagnostik posisi tetap jelas
    const strictCheck = JSON.parse(sliced);
    if (strictCheck && typeof strictCheck === "object" && !Array.isArray(strictCheck)) return strictCheck;
  }

  throw new Error("Respon model bukan JSON object valid.");
}

function tdParseHttpErrorMessage_(rawTxt, code) {
  try {
    const j = JSON.parse(rawTxt);
    if (j && j.error) {
      const st = j.error.status ? " [" + j.error.status + "]" : "";
      const msg = j.error.message || (typeof j.error === "string" ? j.error : "");
      if (msg) return "HTTP " + code + st + ": " + String(msg).slice(0, 180);
    }
  } catch (_) {}
  return "HTTP " + code + ": " + String(rawTxt || "").slice(0, 160);
}

function tdExecuteGeminiRequest_(apiKey, cleanModel, promptText, useSearchGrounding, responseSchema, temperature) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(cleanModel) +
    ":generateContent";

  const genConfig = {
    temperature: typeof temperature === "number" ? temperature : 0.25,
    maxOutputTokens: 2600
  };
  if (/^gemini-helium$|^gemini-4-hydrogen$/i.test(String(cleanModel || ""))) {
    genConfig.thinkingConfig = { thinkingLevel: "medium" };
  }

  let finalPrompt = promptText;
  if (useSearchGrounding) {
    // Hindari bentrok 400 INVALID_ARGUMENT antara google_search dan responseMimeType/responseSchema
    finalPrompt =
      promptText +
      "\n\nPENTING: Kembalikan HANYA SATU JSON object valid tanpa teks pembuka/penutup di luar kurung kurawal.";
  } else {
    genConfig.responseMimeType = "application/json";
    if (responseSchema) {
      genConfig.responseSchema = responseSchema;
    }
  }

  const body = {
    contents: [{ role: "user", parts: [{ text: finalPrompt }] }],
    generationConfig: genConfig
  };

  if (useSearchGrounding) {
    body.tools = [{ google_search: {} }];
  }

  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { "x-goog-api-key": apiKey },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  const rawTxt = res.getContentText();
  if (code < 200 || code >= 300) {
    const err = new Error("Gemini " + tdParseHttpErrorMessage_(rawTxt, code));
    err.httpCode = code;
    throw err;
  }

  const parsed = JSON.parse(rawTxt);
  const parts =
    parsed &&
    parsed.candidates &&
    parsed.candidates[0] &&
    parsed.candidates[0].content &&
    parsed.candidates[0].content.parts
      ? parsed.candidates[0].content.parts
      : [];

  // Model Gemini 3.x / 4 bisa mengirim part dengan thought: true sebelum jawaban JSON utama
  const answerParts = parts.filter(function (p) { return p && !p.thought && p.text; });
  const textOut = (answerParts.length ? answerParts : parts)
    .map(function (p) { return p && p.text ? p.text : ""; })
    .join("")
    .trim();

  return {
    data: tdExtractJsonObject_(textOut),
    provider: "gemini",
    model: cleanModel,
    usedSearch: Boolean(useSearchGrounding)
  };
}

function tdCallGeminiProvider_(apiKey, model, promptText, useSearchGrounding, responseSchema, temperature) {
  const cleanModel = String(model || TD_DEFAULT_GEMINI_MODEL).trim().replace(/^models\//i, "");
  try {
    return tdExecuteGeminiRequest_(
      apiKey,
      cleanModel,
      promptText,
      useSearchGrounding,
      responseSchema,
      temperature
    );
  } catch (err) {
    // Jika gagal 400 saat memakai responseSchema (beberapa model menolak field schema tertentu), coba ulang tanpa schema
    if (!useSearchGrounding && responseSchema && err && err.httpCode === 400) {
      return tdExecuteGeminiRequest_(
        apiKey,
        cleanModel,
        promptText,
        false,
        null,
        temperature
      );
    }
    throw err;
  }
}

function tdCallExternalProvider_(apiKey, apiUrl, model, promptText, temperature) {
  const headers = {
    Authorization: "Bearer " + apiKey,
    "Content-Type": "application/json"
  };
  if (apiUrl.indexOf("openrouter.ai") !== -1) {
    headers["HTTP-Referer"] = "https://personalfinance-2980b.web.app";
    headers["X-Title"] = "Personal Finance IDX Desk";
  }

  const isOpenAiReasoning =
    String(apiUrl || "").indexOf("api.openai.com") !== -1 &&
    /^(?:gpt-5|o1|o3|o4)/i.test(String(model || ""));
  const body = {
    model: model,
    messages: [
      {
        role: "system",
        content: "Kamu adalah analis quant saham IDX. Jawab HANYA dengan SATU JSON object valid dalam Bahasa Indonesia tanpa teks tambahan di luar JSON."
      },
      { role: "user", content: promptText }
    ],
    stream: false
  };
  if (isOpenAiReasoning) {
    body.max_completion_tokens = 2600;
  } else {
    body.max_tokens = 2600;
  }
  if (!/reasoner/i.test(String(model || "")) && !isOpenAiReasoning) {
    body.temperature = typeof temperature === "number" ? temperature : 0.25;
  }

  const res = UrlFetchApp.fetch(apiUrl, {
    method: "post",
    headers: headers,
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });

  const code = res.getResponseCode();
  const rawTxt = res.getContentText();
  if (code < 200 || code >= 300) {
    const err = new Error("External AI (" + model + ") " + tdParseHttpErrorMessage_(rawTxt, code));
    err.httpCode = code;
    throw err;
  }

  const json = JSON.parse(rawTxt);
  const msgObj =
    json && json.choices && json.choices[0] && json.choices[0].message
      ? json.choices[0].message
      : null;
  const content = msgObj && msgObj.content ? String(msgObj.content) : "";
  const usedModel = (json && json.model) || model;

  return {
    data: tdExtractJsonObject_(content),
    provider: "external",
    model: usedModel,
    usedSearch: false
  };
}

function tdIsQuotaError_(errMsg, httpCode) {
  if (Number(httpCode) === 429) return true;
  return /\b429\b|resource_exhausted|quota|rate\s*limit|too\s+many\s+requests|exceeded/i.test(
    String(errMsg || "")
  );
}

function tdIsBillingError_(errMsg, httpCode) {
  if (Number(httpCode) === 402) return true;
  return /billing_not_configured|billing_error|billing issue|payment required/i.test(
    String(errMsg || "")
  );
}

function tdBrainCode_(brain) {
  const b = String(brain || "").toLowerCase();
  if (b === "deepseek") return "DS";
  if (b === "nvidia") return "NV";
  if (b === "gemini") return "GM";
  if (b === "zai" || b === "meta") return "ZA";
  return b.slice(0, 2).toUpperCase() || "AI";
}

function tdIsPanelConsensusMode_(modeStr) {
  const m = String(modeStr || "").toLowerCase();
  return m === "quad" || m === "triple";
}

function tdBuildOpenAiFetchRequest_(brain, label, apiKey, apiUrl, model, promptText, temperature, opts) {
  const options = opts || {};
  const headers = {
    Authorization: "Bearer " + apiKey,
    "Content-Type": "application/json"
  };
  if (apiUrl.indexOf("openrouter.ai") !== -1) {
    headers["HTTP-Referer"] = "https://personalfinance-2980b.web.app";
    headers["X-Title"] = "Personal Finance IDX Desk";
  }
  const isOpenAiReasoning =
    String(apiUrl || "").indexOf("api.openai.com") !== -1 &&
    /^(?:gpt-5|o1|o3|o4)/i.test(String(model || ""));
  const body = {
    model: model,
    messages: [
      {
        role: "system",
        content: "Kamu adalah analis quant saham IDX. Jawab HANYA dengan SATU JSON object valid dalam Bahasa Indonesia tanpa teks tambahan di luar JSON."
      },
      { role: "user", content: promptText }
    ],
    stream: false
  };
  if (isOpenAiReasoning) {
    body.max_completion_tokens = 2600;
  } else {
    body.max_tokens = 2600;
  }
  if (!/reasoner/i.test(String(model || "")) && !isOpenAiReasoning) {
    body.temperature = typeof temperature === "number" ? temperature : 0.25;
    if (!options.disableJsonMode && String(apiUrl || "").indexOf("api.deepseek.com") !== -1) {
      body.response_format = { type: "json_object" };
    }
  }
  return {
    brain: brain,
    label: label,
    kind: "openai",
    model: model,
    request: {
      url: apiUrl,
      method: "post",
      headers: headers,
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    }
  };
}

function tdBuildGeminiFetchRequest_(apiKey, cleanModel, promptText, responseSchema, temperature) {
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(cleanModel) +
    ":generateContent";
  const genConfig = {
    temperature: typeof temperature === "number" ? temperature : 0.25,
    maxOutputTokens: 2600,
    responseMimeType: "application/json"
  };
  if (/^gemini-helium$|^gemini-4-hydrogen$/i.test(String(cleanModel || ""))) {
    genConfig.thinkingConfig = { thinkingLevel: "medium" };
  }
  if (responseSchema) {
    genConfig.responseSchema = responseSchema;
  }
  const body = {
    contents: [{ role: "user", parts: [{ text: promptText }] }],
    generationConfig: genConfig
  };
  return {
    brain: "gemini",
    label: "Gemini",
    kind: "gemini",
    model: cleanModel,
    request: {
      url: url,
      method: "post",
      contentType: "application/json",
      headers: { "x-goog-api-key": apiKey },
      payload: JSON.stringify(body),
      muteHttpExceptions: true
    }
  };
}

function tdParseParallelItemResponse_(spec, res) {
  const t0 = spec.t0 || Date.now();
  const code = res.getResponseCode();
  const rawTxt = res.getContentText();
  if (code < 200 || code >= 300) {
    const errMsg = tdParseHttpErrorMessage_(rawTxt, code);
    return {
      brain: spec.brain,
      label: spec.label,
      model: spec.model,
      ok: false,
      httpCode: code,
      isQuota: tdIsQuotaError_(errMsg, code),
      isBilling: tdIsBillingError_(errMsg, code),
      latencyMs: Date.now() - t0,
      error: errMsg
    };
  }

  try {
    if (spec.kind === "gemini") {
      const parsed = JSON.parse(rawTxt);
      const parts =
        parsed &&
        parsed.candidates &&
        parsed.candidates[0] &&
        parsed.candidates[0].content &&
        parsed.candidates[0].content.parts
          ? parsed.candidates[0].content.parts
          : [];
      const answerParts = parts.filter(function (p) { return p && !p.thought && p.text; });
      const textOut = (answerParts.length ? answerParts : parts)
        .map(function (p) { return p && p.text ? p.text : ""; })
        .join("")
        .trim();
      return {
        brain: spec.brain,
        label: spec.label,
        model: spec.model,
        ok: true,
        latencyMs: Date.now() - t0,
        data: tdExtractJsonObject_(textOut)
      };
    }

    const json = JSON.parse(rawTxt);
    const msgObj =
      json && json.choices && json.choices[0] && json.choices[0].message
        ? json.choices[0].message
        : null;
    const content = msgObj && msgObj.content ? String(msgObj.content) : "";
    const usedModel = (json && json.model) || spec.model;
    return {
      brain: spec.brain,
      label: spec.label,
      model: usedModel,
      ok: true,
      latencyMs: Date.now() - t0,
      data: tdExtractJsonObject_(content)
    };
  } catch (parseErr) {
    return {
      brain: spec.brain,
      label: spec.label,
      model: spec.model,
      ok: false,
      httpCode: code,
      isQuota: false,
      latencyMs: Date.now() - t0,
      error: String((parseErr && parseErr.message) || parseErr)
    };
  }
}

function tdExecuteParallelSpecs_(specs) {
  if (!specs || !specs.length) return [];
  const startMs = Date.now();
  specs.forEach(function (sp) { sp.t0 = startMs; });

  const out = new Array(specs.length);
  let responses = null;
  try {
    responses = UrlFetchApp.fetchAll(specs.map(function (sp) { return sp.request; }));
  } catch (_) {
    responses = null;
  }

  for (let i = 0; i < specs.length; i++) {
    const sp = specs[i];
    if (responses && responses[i]) {
      out[i] = tdParseParallelItemResponse_(sp, responses[i]);
    } else {
      try {
        const singleRes = UrlFetchApp.fetch(sp.request.url, sp.request);
        out[i] = tdParseParallelItemResponse_(sp, singleRes);
      } catch (fetchErr) {
        out[i] = {
          brain: sp.brain,
          label: sp.label,
          model: sp.model,
          ok: false,
          httpCode: 0,
          isQuota: tdIsQuotaError_(fetchErr && fetchErr.message, 0),
          latencyMs: Date.now() - startMs,
          error: String((fetchErr && fetchErr.message) || fetchErr)
        };
      }
    }
  }
  return out;
}

function tdRunTriplePanel_(cfg, promptText, schema, temperature, skipGeminiReason, promptMap, onlyBrain) {
  const targetBrain = String(onlyBrain || "").trim().toLowerCase();
  const wantsBrain = function (id) {
    return !targetBrain || targetBrain === id;
  };
  const promptFor = function (brainId) {
    return (promptMap && promptMap[brainId]) ? promptMap[brainId] : promptText;
  };
  const geminiModels = tdBuildGeminiModelList_(cfg.geminiModel);
  const geminiPrimary = geminiModels[0] || TD_DEFAULT_GEMINI_MODEL;

  const runGeminiChain = function (initialErr, skipModelSet) {
    const seenSkip = skipModelSet || {};
    const queue = [];
    if (initialErr && initialErr.httpCode === 400 && initialErr.model) {
      queue.push({ model: initialErr.model, schema: null });
    }
    for (let q = 0; q < geminiModels.length; q++) {
      if (seenSkip[geminiModels[q]]) continue;
      queue.push({ model: geminiModels[q], schema: schema });
    }
    let lastRes = initialErr || null;
    let sawQuota = Boolean(initialErr && initialErr.isQuota);
    const trail = initialErr ? [initialErr.model + ": " + initialErr.error] : [];
    const retryStart = Date.now();
    for (let r = 0; r < queue.length; r++) {
      if (r > 0 && Date.now() - retryStart > 22000) break;
      const attempt = queue[r];
      try {
        const retrySpec = tdBuildGeminiFetchRequest_(
          cfg.geminiKey,
          attempt.model,
          promptFor("gemini"),
          attempt.schema,
          temperature
        );
        const retryRes = tdExecuteParallelSpecs_([retrySpec])[0];
        if (retryRes && retryRes.ok) {
          return retryRes;
        }
        if (retryRes) {
          lastRes = retryRes;
          if (retryRes.isQuota) sawQuota = true;
          trail.push(retryRes.model + ": " + retryRes.error);
          if (
            !retryRes.isQuota &&
            retryRes.httpCode !== 404 &&
            retryRes.httpCode !== 503 &&
            retryRes.httpCode !== 500 &&
            retryRes.httpCode !== 502 &&
            retryRes.httpCode !== 504 &&
            retryRes.httpCode !== 0 &&
            !(retryRes.httpCode >= 200 && retryRes.httpCode < 300)
          ) {
            break;
          }
        }
      } catch (_) {}
    }
    if (!lastRes) return null;
    const trailStr = trail.slice(-2).join(" -> ");
    return {
      brain: "gemini",
      label: "Gemini",
      model: lastRes.model,
      ok: false,
      httpCode: lastRes.httpCode,
      isQuota: sawQuota,
      error: sawQuota ? "Out of Quota (" + trailStr + ")" : trailStr
    };
  };

  // Urutkan Gemini (helium -> hydrogen) lebih dulu agar aman bila fetchAll jatuh ke fallback sekuensial
  const specs = [];
  const skippedFromPrev = [];
  if (wantsBrain("gemini") && cfg.geminiKey && (!skipGeminiReason || targetBrain === "gemini")) {
    specs.push(
      tdBuildGeminiFetchRequest_(
        cfg.geminiKey,
        geminiPrimary,
        promptFor("gemini"),
        schema,
        temperature
      )
    );
  } else if (wantsBrain("gemini") && cfg.geminiKey && skipGeminiReason) {
    skippedFromPrev.push({
      brain: "gemini",
      label: "Gemini",
      model: geminiPrimary,
      ok: false,
      isQuota: true,
      error: skipGeminiReason
    });
  }
  if (wantsBrain("deepseek") && cfg.deepseekKey) {
    specs.push(
      tdBuildOpenAiFetchRequest_(
        "deepseek",
        "DeepSeek",
        cfg.deepseekKey,
        cfg.deepseekApiUrl,
        cfg.deepseekModel,
        promptFor("deepseek"),
        temperature
      )
    );
  }
  if (wantsBrain("nvidia") && cfg.nvidiaKey) {
    specs.push(
      tdBuildOpenAiFetchRequest_(
        "nvidia",
        "NVIDIA",
        cfg.nvidiaKey,
        cfg.nvidiaApiUrl,
        cfg.nvidiaModel,
        promptFor("nvidia"),
        temperature
      )
    );
  }
  if (wantsBrain("zai") && cfg.zaiKey) {
    specs.push(
      tdBuildOpenAiFetchRequest_(
        "zai",
        "Qwen",
        cfg.zaiKey,
        cfg.zaiApiUrl || TD_DEFAULT_ZAI_URL,
        cfg.zaiModel || TD_DEFAULT_ZAI_MODEL,
        promptFor("zai"),
        temperature
      )
    );
  }

  if (!specs.length && !skippedFromPrev.length) {
    throw new Error(
      "Belum ada API Key aktif. Isi API Key DeepSeek, NVIDIA, Gemini, atau Qwen di menu Model & API."
    );
  }

  const results = tdExecuteParallelSpecs_(specs).concat(skippedFromPrev);

  // Jika Gemini gagal (400 schema / 404 / 429 / 500-504 / JSON error), coba rantai prioritas: gemini-helium -> gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.5-flash-lite
  const gIdx = results.findIndex(function (r) { return r.brain === "gemini"; });
  if (gIdx !== -1 && !results[gIdx].ok && cfg.geminiKey && !skipGeminiReason) {
    const gErr = results[gIdx];
    const shouldRetryGem =
      gErr.httpCode === 400 ||
      Boolean(gErr.isQuota) ||
      gErr.httpCode === 404 ||
      gErr.httpCode === 500 ||
      gErr.httpCode === 502 ||
      gErr.httpCode === 503 ||
      gErr.httpCode === 504 ||
      gErr.httpCode === 0 ||
      (gErr.httpCode >= 200 && gErr.httpCode < 300);
    if (shouldRetryGem) {
      const skipSet = {};
      if (gErr.model) skipSet[gErr.model] = true;
      const gFallback = runGeminiChain(gErr, skipSet);
      if (gFallback) results[gIdx] = gFallback;
    }
  }

  // Retry 1x cepat untuk DeepSeek/NVIDIA bila JSON rusak (HTTP 200) atau error jaringan/5xx/400 response_format
  const openAiRetries = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.ok || (r.brain !== "deepseek" && r.brain !== "nvidia")) continue;
    const isJsonOrTransient =
      (r.httpCode >= 200 && r.httpCode < 300) ||
      r.httpCode === 500 ||
      r.httpCode === 502 ||
      r.httpCode === 503 ||
      r.httpCode === 504 ||
      r.httpCode === 0 ||
      (r.brain === "deepseek" && r.httpCode === 400 && /response_format|json_object/i.test(String(r.error || "")));
    if (!isJsonOrTransient) continue;
    const retryOpts =
      r.brain === "deepseek" && r.httpCode === 400 ? { disableJsonMode: true } : undefined;
    openAiRetries.push({
      idx: i,
      spec: tdBuildOpenAiFetchRequest_(
        r.brain,
        r.label,
        r.brain === "deepseek" ? cfg.deepseekKey : cfg.nvidiaKey,
        r.brain === "deepseek" ? cfg.deepseekApiUrl : cfg.nvidiaApiUrl,
        r.brain === "deepseek" ? cfg.deepseekModel : cfg.nvidiaModel,
        promptFor(r.brain),
        temperature,
        retryOpts
      )
    });
  }
  if (openAiRetries.length) {
    try {
      const retryOuts = tdExecuteParallelSpecs_(openAiRetries.map(function (item) { return item.spec; }));
      for (let k = 0; k < openAiRetries.length; k++) {
        if (retryOuts[k] && retryOuts[k].ok) {
          results[openAiRetries[k].idx] = retryOuts[k];
        }
      }
    } catch (_) {}
  }

  // Jika Qwen (OpenRouter) kena rate-limit upstream / 404 / 5xx / JSON rusak, coba 1 fallback ke openrouter/free
  const zIdx = results.findIndex(function (r) { return r.brain === "zai"; });
  const zCurrentModel = String(cfg.zaiModel || TD_DEFAULT_ZAI_MODEL).trim();
  if (
    zIdx !== -1 &&
    !results[zIdx].ok &&
    cfg.zaiKey &&
    String(cfg.zaiApiUrl || TD_DEFAULT_ZAI_URL).indexOf("openrouter.ai") !== -1 &&
    zCurrentModel !== TD_DEFAULT_ZAI_FALLBACK_MODEL &&
    (results[zIdx].isQuota ||
      results[zIdx].httpCode === 404 ||
      results[zIdx].httpCode === 500 ||
      results[zIdx].httpCode === 502 ||
      results[zIdx].httpCode === 503 ||
      results[zIdx].httpCode === 504 ||
      results[zIdx].httpCode === 0 ||
      (results[zIdx].httpCode >= 200 && results[zIdx].httpCode < 300))
  ) {
    try {
      const zRetrySpec = tdBuildOpenAiFetchRequest_(
        "zai",
        "Qwen",
        cfg.zaiKey,
        cfg.zaiApiUrl || TD_DEFAULT_ZAI_URL,
        TD_DEFAULT_ZAI_FALLBACK_MODEL,
        promptFor("zai"),
        temperature
      );
      const zRetryRes = tdExecuteParallelSpecs_([zRetrySpec])[0];
      if (zRetryRes && zRetryRes.ok) {
        results[zIdx] = zRetryRes;
      }
    } catch (_) {}
  }

  // Penyelamatan terakhir: jika semua AI lain gagal dan Gemini tadi sempat di-skip karena tahap sebelumnya, coba helium -> hydrogen sekarang
  let okResults = results.filter(function (r) { return r.ok; });
  if (!okResults.length && !targetBrain && cfg.geminiKey && skipGeminiReason && gIdx !== -1) {
    const rescued = runGeminiChain(null, {});
    if (rescued) {
      results[gIdx] = rescued;
      okResults = results.filter(function (r) { return r.ok; });
    }
  }

  if (!okResults.length) {
    const errText = results
      .map(function (r) { return r.label + " (" + r.model + "): " + r.error; })
      .join(" | ");
    throw new Error("Semua AI gagal merespons (" + errText + ")");
  }

  return results;
}

function tdMedianNum_(nums) {
  const valid = (nums || [])
    .map(function (n) { return Number(n); })
    .filter(function (n) { return isFinite(n) && n > 0; })
    .sort(function (a, b) { return a - b; });
  if (!valid.length) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
}

function tdDedupeStrings_(arr, limit) {
  const seen = {};
  const out = [];
  (arr || []).forEach(function (item) {
    const s = String(item || "").trim();
    const k = s.toLowerCase();
    if (s && !seen[k]) {
      seen[k] = true;
      out.push(s);
    }
  });
  return limit ? out.slice(0, limit) : out;
}

function tdBuildGeminiModelList_(primaryModel) {
  const seen = {};
  const list = [];
  const cleanPrimary = String(primaryModel || "").trim().replace(/^models\//i, "");
  const isStandardChainModel =
    cleanPrimary && TD_GEMINI_FALLBACK_MODELS.indexOf(cleanPrimary) !== -1;
  // Selalu prioritaskan gemini-helium lalu gemini-4-hydrogen; model kustom (mis. gemini-4-neon) tetap dicoba dulu
  const rawList =
    cleanPrimary && !isStandardChainModel
      ? [cleanPrimary].concat(TD_GEMINI_FALLBACK_MODELS)
      : TD_GEMINI_FALLBACK_MODELS.slice();
  for (let i = 0; i < rawList.length; i++) {
    const m = String(rawList[i] || "").trim().replace(/^models\//i, "");
    if (m && !seen[m]) {
      seen[m] = true;
      list.push(m);
    }
  }
  return list;
}

function tdRunWithFallback_(stageRole, promptText, schema, temperature, overrideMode) {
  const cfg = tdGetConfigInternal_();
  const mode = overrideMode || cfg.mode || TD_DEFAULT_MODE;

  const geminiOrder = function (allowSearch) {
    const arr = [];
    if (!cfg.geminiKey) return arr;
    const models = tdBuildGeminiModelList_(cfg.geminiModel);
    for (let i = 0; i < models.length; i++) {
      // Search Grounding hanya dicoba pada model pertama Strategist; model fallback langsung pakai RSS News biar cepat
      if (i === 0 && allowSearch) {
        arr.push({ provider: "gemini", model: models[i], useSearch: true });
      }
      arr.push({ provider: "gemini", model: models[i], useSearch: false });
    }
    return arr;
  };

  const externalOrder = function () {
    const arr = [];
    if (!cfg.externalKey) return arr;
    arr.push({ provider: "external", model: cfg.externalModel, apiUrl: cfg.externalApiUrl });
    if (cfg.externalFallbackModel && cfg.externalFallbackModel !== cfg.externalModel) {
      arr.push({ provider: "external", model: cfg.externalFallbackModel, apiUrl: cfg.externalApiUrl });
    }
    return arr;
  };

  let chain = [];
  const allowSearch = stageRole === "strategist";

  if (mode === "dual") {
    chain =
      stageRole === "strategist"
        ? geminiOrder(allowSearch).concat(externalOrder())
        : externalOrder().concat(geminiOrder(false));
  } else if (mode === "dual_reverse") {
    chain =
      stageRole === "strategist"
        ? externalOrder().concat(geminiOrder(allowSearch))
        : geminiOrder(false).concat(externalOrder());
  } else if (mode === "external_first") {
    chain = externalOrder().concat(geminiOrder(allowSearch));
  } else {
    chain = geminiOrder(allowSearch).concat(externalOrder());
  }

  if (!chain.length) {
    throw new Error(
      "Belum ada API Key aktif. Isi GEMINI_API_KEY atau OpenRouter/External API Key di menu Model & API IDX Desk."
    );
  }

  const errors = [];
  const firstModelId = chain[0].provider + "/" + chain[0].model;
  for (let i = 0; i < chain.length; i++) {
    const cand = chain[i];
    try {
      const out =
        cand.provider === "gemini"
          ? tdCallGeminiProvider_(
              cfg.geminiKey,
              cand.model,
              promptText,
              cand.useSearch,
              schema,
              temperature
            )
          : tdCallExternalProvider_(
              cfg.externalKey,
              cand.apiUrl,
              cand.model,
              promptText,
              temperature
            );
      const curModelId = cand.provider + "/" + cand.model;
      out.fallbackUsed = curModelId !== firstModelId;
      out.attemptedErrors = errors;
      return out;
    } catch (err) {
      errors.push(
        cand.provider +
          "/" +
          cand.model +
          (cand.useSearch ? " [search]" : "") +
          ": " +
          String(err.message || err).slice(0, 140)
      );
    }
  }

  throw new Error("Semua model pada rantai fallback gagal (" + errors.join(" | ") + ")");
}

/**
 * Diagnostik Koneksi Model (v3.2.1):
 * Menguji key & model Gemini (plus probing otomatis rantai prioritas gemini-helium, gemini-4-hydrogen, gemini-3.8-flash, gemini-3.5-flash-lite jika model utama gagal)
 * serta endpoint OpenRouter/External agar user langsung melihat kode error asli (400/403/404/429) dan model yang aktif.
 */
function tdActionTestModels_(payload) {
  const cfg = tdGetConfigInternal_();
  const p = payload || {};
  const dsKey = String(p.deepseekKey || "").trim() || cfg.deepseekKey;
  const dsUrl = String(p.deepseekApiUrl || "").trim() || cfg.deepseekApiUrl;
  const dsModel = String(p.deepseekModel || "").trim() || cfg.deepseekModel;

  const nvKey = String(p.nvidiaKey || "").trim() || cfg.nvidiaKey;
  const nvUrl = String(p.nvidiaApiUrl || "").trim() || cfg.nvidiaApiUrl;
  const nvModel = String(p.nvidiaModel || "").trim() || cfg.nvidiaModel;

  const gKey = String(p.geminiKey || "").trim() || cfg.geminiKey;
  const gPrimary = String(p.geminiModel || "").trim().replace(/^models\//i, "") || cfg.geminiModel;

  const zaiKey = String(p.zaiKey || p.metaKey || "").trim() || cfg.zaiKey;
  const zaiUrl = String(p.zaiApiUrl || p.metaApiUrl || "").trim() || cfg.zaiApiUrl || TD_DEFAULT_ZAI_URL;
  const zaiModel = String(p.zaiModel || p.metaModel || "").trim() || cfg.zaiModel || TD_DEFAULT_ZAI_MODEL;

  const pingPrompt = 'Balas HANYA dengan JSON persis ini: {"ok":true,"status":"ready"}';
  const results = [];
  let recommendedGeminiModel = null;

  // Test DeepSeek + NVIDIA + Gemini + Qwen secara paralel
  const specs = [];
  if (!dsKey) {
    results.push({
      provider: "deepseek",
      label: "DeepSeek",
      model: dsModel,
      ok: false,
      latencyMs: 0,
      message: "API Key DeepSeek belum diisi."
    });
  } else {
    specs.push(tdBuildOpenAiFetchRequest_("deepseek", "DeepSeek", dsKey, dsUrl, dsModel, pingPrompt, 0));
  }

  if (!nvKey) {
    results.push({
      provider: "nvidia",
      label: "NVIDIA",
      model: nvModel,
      ok: false,
      latencyMs: 0,
      message: "API Key NVIDIA / OpenRouter belum diisi."
    });
  } else {
    specs.push(tdBuildOpenAiFetchRequest_("nvidia", "NVIDIA", nvKey, nvUrl, nvModel, pingPrompt, 0));
  }

  if (!gKey) {
    results.push({
      provider: "gemini",
      label: "Gemini",
      model: gPrimary,
      ok: false,
      latencyMs: 0,
      message: "GEMINI_API_KEY belum diisi."
    });
  } else {
    specs.push(tdBuildGeminiFetchRequest_(gKey, gPrimary, pingPrompt, null, 0));
  }

  if (!zaiKey) {
    results.push({
      provider: "zai",
      label: "Qwen",
      model: zaiModel,
      ok: false,
      latencyMs: 0,
      message: "API Key Qwen (OpenRouter / Groq / DashScope) belum diisi."
    });
  } else {
    specs.push(tdBuildOpenAiFetchRequest_("zai", "Qwen", zaiKey, zaiUrl, zaiModel, pingPrompt, 0));
  }

  const parallelRes = tdExecuteParallelSpecs_(specs);
  parallelRes.forEach(function (r) {
    if (r.brain === "gemini" && r.ok) {
      recommendedGeminiModel = r.model;
    }
    results.push({
      provider: r.brain,
      label: r.label,
      model: r.model,
      ok: r.ok,
      isQuota: Boolean(r.isQuota),
      isBilling: Boolean(r.isBilling),
      latencyMs: r.latencyMs,
      message: r.ok
        ? "Aktif & siap dipakai (" + r.latencyMs + " ms)"
        : r.isBilling
        ? "Billing belum aktif (HTTP 402): " + r.error
        : (r.isQuota ? "Out of Quota / 429: " : "") + r.error
    });
  });

  // Jika Gemini utama gagal, probe model cadangan agar terlihat status quota per model
  const gemPrimaryRes = parallelRes.find(function (r) { return r.brain === "gemini"; });
  if (gKey && gemPrimaryRes && !gemPrimaryRes.ok) {
    const gModels = tdBuildGeminiModelList_(gPrimary).slice(1);
    for (let i = 0; i < gModels.length; i++) {
      const m = gModels[i];
      const t0 = Date.now();
      try {
        tdExecuteGeminiRequest_(gKey, m, pingPrompt, false, null, 0);
        const ms = Date.now() - t0;
        results.push({
          provider: "gemini",
          label: "Gemini (Cadangan)",
          model: m,
          ok: true,
          latencyMs: ms,
          message: "Aktif & siap dipakai (" + ms + " ms)"
        });
        recommendedGeminiModel = m;
        break;
      } catch (err) {
        const ms = Date.now() - t0;
        results.push({
          provider: "gemini",
          label: "Gemini (Cadangan)",
          model: m,
          ok: false,
          isQuota: tdIsQuotaError_(err && err.message, err && err.httpCode),
          latencyMs: ms,
          message: String((err && err.message) || err)
        });
      }
    }
  }

  return {
    status: "ok",
    data: {
      results: results,
      recommendedGeminiModel: recommendedGeminiModel
    }
  };
}

function tdActionMarketData_(payload) {
  const data = tdFetchIdxHistory_(payload.symbol);
  return { status: "ok", data: data };
}

function tdActionStrategist_(payload) {
  const symInfo = tdNormalizeSymbol_(payload.symbol);
  const market = (payload && payload.marketData) || tdFetchIdxHistory_(symInfo.base);
  const analysisMode = String((payload && payload.analysisMode) || "new_trade").toLowerCase();
  const existingPos = payload && payload.existingPosition ? payload.existingPosition : null;
  const isAudit = analysisMode === "audit_position" && existingPos && Number(existingPos.shares) > 0;

  const newsLines = (market.news || [])
    .map(function (n, idx) {
      return (idx + 1) + ". " + n.title + (n.source ? " (" + n.source + ")" : "") + (n.pubDate ? " [" + n.pubDate + "]" : "");
    })
    .join("\n");

  const posContextBlock = isAudit
    ? "POSISI EKSISTING USER SAAT INI:\n" +
      JSON.stringify(existingPos) +
      "\nTugas tambahan: evaluasi apakah posisi saat ini masih sehat untuk di-HOLD, layak AVERAGE DOWN / AVERAGE UP, atau sebaiknya dibiarkan / TRIM / EXIT.\n\n"
    : "";

  const fundBlock =
    market.fundamentals && market.fundamentals.available
      ? "FUNDAMENTAL & QUALITY SCORE:\n" + JSON.stringify(market.fundamentals) + "\n\n"
      : "";

  const portfolioCtx = payload && payload.portfolioContext ? payload.portfolioContext : null;
  const portfolioCtxBlock = portfolioCtx
    ? "KONTEKS PORTOFOLIO & KAS RDN USER (DATA TERVERIFIKASI):\n" + JSON.stringify(portfolioCtx) + "\n\n"
    : "";

  const personalProf = payload && payload.personalProfile ? payload.personalProfile : null;
  const personalProfBlock = personalProf
    ? "KONTEKS DNA TRADING & ATURAN PRIBADI USER (Gunakan DNA historis sebagai kalibrasi proporsional — JANGAN menolak setup bagus hanya karena insiden minor/lama; tegakkan tegas hanya jika melanggar aturan_dan_larangan_pribadi eksplisit):\n" + JSON.stringify(personalProf) + "\n\n"
    : "";

  const prompt =
    "Kamu adalah Strategist (Lead Quant & Equity Analyst) untuk pasar saham Indonesia (IDX / BEI, Long-Only).\n" +
    "Analisis emiten " + symInfo.tvSymbol + " (" + market.companyName + ") menggunakan data harga, makro, fundamental, backtest, berita, & konteks portofolio user.\n\n" +
    posContextBlock +
    portfolioCtxBlock +
    personalProfBlock +
    "METRIK TEKNIKAL (Close tgl " + (market.metrics && market.metrics.date || "-") + "):\n" + JSON.stringify(market.metrics) + "\n\n" +
    fundBlock +
    "MAKRO & REGIME IHSG (^JKSE vs SMA200 & USD/IDR):\n" + JSON.stringify(market.macro || {}) + "\n\n" +
    "MULTI-STRATEGY BACKTEST LOKAL (lag=1, fee 40 bps PP):\n" + JSON.stringify(market.backtest) + "\n\n" +
    "HEADLINE BERITA GOOGLE NEWS IDX:\n" + (newsLines || "(tidak ada berita RSS terbaru)") + "\n\n" +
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

  const cfg = tdGetConfigInternal_();
  const activeMode = String((payload && payload.mode) || cfg.mode || TD_DEFAULT_MODE).toLowerCase();

  if (tdIsPanelConsensusMode_(activeMode)) {
    const onlyBrain = String((payload && payload.onlyBrain) || "").trim().toLowerCase();
    const panelResults = tdRunTriplePanel_(cfg, prompt, schema, 0.3, "", null, onlyBrain);
    const okBrains = panelResults.filter(function (r) { return r.ok && r.data; });
    const skippedBrains = panelResults
      .filter(function (r) { return !r.ok; })
      .map(function (r) {
        return {
          brain: r.brain,
          label: r.label,
          model: r.model,
          isQuota: Boolean(r.isQuota),
          isBilling: Boolean(r.isBilling),
          error: r.error
        };
      });
    const longVotes = okBrains.filter(function (r) {
      return String(r.data.direction || "").toLowerCase() === "long";
    }).length;
    const primaryPlan = Object.assign({}, okBrains[0].data);
    primaryPlan.direction = longVotes >= Math.ceil(okBrains.length / 2) ? "long" : "neutral";
    const mergedRisks = [];
    okBrains.forEach(function (r) {
      if (Array.isArray(r.data.key_risks)) {
        r.data.key_risks.forEach(function (k) { mergedRisks.push(k); });
      }
    });
    primaryPlan.key_risks = tdDedupeStrings_(mergedRisks, 5);
    const geminiSkipped = skippedBrains.find(function (s) { return s.brain === "gemini" && s.isQuota; });

    const strategistViews = panelResults.map(function (r) {
      const code = tdBrainCode_(r.brain);
      const claims = [];
      if (r.ok && r.data) {
        if (r.data.thesis) {
          claims.push({
            id: code + "-T",
            brain: r.brain,
            label: r.label,
            kind: "thesis",
            text: "[" + String(r.data.direction || "neutral").toUpperCase() + "] " + String(r.data.thesis).trim()
          });
        }
        const findings = Array.isArray(r.data.key_findings) ? r.data.key_findings : [];
        findings.slice(0, 3).forEach(function (f, idx) {
          const clean = String(f || "").trim();
          if (clean) {
            claims.push({
              id: code + "-" + (idx + 1),
              brain: r.brain,
              label: r.label,
              kind: "finding",
              text: clean
            });
          }
        });
        if (r.data.invalidation) {
          claims.push({
            id: code + "-R",
            brain: r.brain,
            label: r.label,
            kind: "risk",
            text: "Batal/risiko: " + String(r.data.invalidation).trim()
          });
        }
      }
      return {
        brain: r.brain,
        label: r.label,
        model: r.model,
        ok: r.ok,
        isQuota: Boolean(r.isQuota),
        isBilling: Boolean(r.isBilling),
        error: r.error || "",
        plan: r.ok ? r.data : null,
        claims: claims
      };
    });

    const claimCatalog = [];
    strategistViews.forEach(function (sv) {
      sv.claims.forEach(function (c) { claimCatalog.push(c); });
    });

    return {
      status: "ok",
      data: {
        plan: primaryPlan,
        provider: okBrains.map(function (r) { return r.brain; }).join("+"),
        model: okBrains.map(function (r) { return r.label + ": " + r.model; }).join(" | "),
        usedSearch: false,
        fallbackUsed: skippedBrains.length > 0,
        geminiQuotaExhausted: Boolean(geminiSkipped),
        geminiSkipReason: geminiSkipped ? geminiSkipped.error : "",
        activeBrains: okBrains.map(function (r) {
          return { brain: r.brain, label: r.label, model: r.model, latencyMs: r.latencyMs };
        }),
        skippedBrains: skippedBrains,
        strategistViews: strategistViews,
        claimCatalog: claimCatalog,
        attemptedErrors: skippedBrains.map(function (s) {
          return s.label + " (" + s.model + "): " + s.error;
        })
      }
    };
  }

  const resObj = tdRunWithFallback_("strategist", prompt, schema, 0.3, payload && payload.mode);

  return {
    status: "ok",
    data: {
      plan: resObj.data,
      provider: resObj.provider,
      model: resObj.model,
      usedSearch: resObj.usedSearch,
      fallbackUsed: resObj.fallbackUsed,
      attemptedErrors: resObj.attemptedErrors || []
    }
  };
}

function tdExtractClaimCatalog_(strategistViews) {
  const catalog = [];
  (strategistViews || []).forEach(function (sv) {
    if (!sv || !sv.ok) return;
    if (Array.isArray(sv.claims) && sv.claims.length) {
      sv.claims.forEach(function (c) {
        if (c && c.id && c.text) catalog.push(c);
      });
      return;
    }
    const p = sv.plan || {};
    const code = tdBrainCode_(sv.brain);
    if (p.thesis) {
      catalog.push({
        id: code + "-T",
        brain: sv.brain,
        label: sv.label,
        kind: "thesis",
        text: "[" + String(p.direction || "neutral").toUpperCase() + "] " + String(p.thesis).trim()
      });
    }
    const findings = Array.isArray(p.key_findings) ? p.key_findings : [];
    findings.slice(0, 3).forEach(function (f, idx) {
      const clean = String(f || "").trim();
      if (clean) {
        catalog.push({ id: code + "-" + (idx + 1), brain: sv.brain, label: sv.label, kind: "finding", text: clean });
      }
    });
    if (p.invalidation) {
      catalog.push({
        id: code + "-R",
        brain: sv.brain,
        label: sv.label,
        kind: "risk",
        text: "Batal/risiko: " + String(p.invalidation).trim()
      });
    }
  });
  return catalog;
}

function tdBuildPeerCrossCheckBlock_(claimCatalog, currentBrain, strategistViews, fallbackPlan) {
  const others = (claimCatalog || []).filter(function (c) { return c.brain !== currentBrain; });
  if (!others.length) {
    return "ANALISIS STRATEGIST:\n" + JSON.stringify(
      strategistViews && strategistViews.length
        ? strategistViews.filter(function (v) { return v.ok; }).map(function (v) {
            return { ai: v.label, direction: v.plan && v.plan.direction, thesis: v.plan && v.plan.thesis, invalidation: v.plan && v.plan.invalidation };
          })
        : fallbackPlan
    );
  }
  const lines = others.map(function (c) {
    return "- [" + c.id + "] (" + c.label + " · " + c.kind + "): " + c.text;
  });
  return (
    "KLAIM POIN-PER-POIN DARI AI LAIN (WAJIB KAMU CROSSCHECK SATU PER SATU!):\n" +
    lines.join("\n") +
    "\n\nTugas Cross-Check Silang:\n" +
    "- Audit SETIAP poin ID di atas terhadap data angka nyata (harga, ATR, fundamental, IHSG, backtest, berita, kas RDN).\n" +
    "- Untuk tiap ID, isi peer_reviews dengan verdict 'SETUJU' (terbukti oleh data), 'KOREKSI' (kurang tepat/kurang konteks/angka meleset), atau 'BANTAH' (bertentangan dengan data/risiko), lengkap dengan alasan singkat berbasis angka.\n" +
    "- Tulis juga blind_spots (risiko/fakta yang terlewat oleh AI lain) dan revised_stance ('TETAP' atau 'UBAH' jika argumen AI lain membuatmu merevisi keputusan)."
  );
}

function tdBuildCrossCheckMatrix_(claimCatalog, okBrains) {
  const claimMap = {};
  const claims = (claimCatalog || []).map(function (c) {
    const entry = {
      id: c.id,
      brain: c.brain,
      label: c.label,
      kind: c.kind,
      text: c.text,
      reviews: [],
      status: "BELUM_DICEK"
    };
    claimMap[String(c.id).toUpperCase()] = entry;
    return entry;
  });

  const blindSpots = [];
  const stanceRevisions = [];

  (okBrains || []).forEach(function (r) {
    const d = r.data || {};
    const rev = Array.isArray(d.peer_reviews) ? d.peer_reviews : [];
    rev.forEach(function (item) {
      if (!item || !item.target_id) return;
      const tid = String(item.target_id).toUpperCase().replace(/^\[|\]$/g, "").trim();
      const target = claimMap[tid];
      if (!target || target.brain === r.brain) return;
      const rawV = String(item.verdict || "SETUJU").toUpperCase().trim();
      const verdict = rawV.indexOf("BANTAH") !== -1
        ? "BANTAH"
        : rawV.indexOf("KOREKSI") !== -1 || rawV.indexOf("RAGU") !== -1
        ? "KOREKSI"
        : "SETUJU";
      target.reviews.push({
        reviewerBrain: r.brain,
        reviewerLabel: r.label,
        verdict: verdict,
        note: String(item.note || "").trim()
      });
    });

    if (Array.isArray(d.blind_spots)) {
      d.blind_spots.forEach(function (bs) {
        const clean = String(bs || "").trim();
        if (clean) blindSpots.push("[" + r.label + "] " + clean);
      });
    }

    const rs = String(d.revised_stance || "").toUpperCase().trim();
    if (rs === "UBAH" || rs === "TETAP") {
      stanceRevisions.push({
        brain: r.brain,
        label: r.label,
        revisedStance: rs,
        note: String(d.stance_note || "").trim()
      });
    }
  });

  let agreedCount = 0;
  let correctedCount = 0;
  let disputedCount = 0;
  claims.forEach(function (c) {
    const hasBantah = c.reviews.some(function (rv) { return rv.verdict === "BANTAH"; });
    const hasKoreksi = c.reviews.some(function (rv) { return rv.verdict === "KOREKSI"; });
    const hasSetuju = c.reviews.some(function (rv) { return rv.verdict === "SETUJU"; });
    if (hasBantah) {
      c.status = "DIPERDEBATKAN";
      disputedCount++;
    } else if (hasKoreksi) {
      c.status = "DIKOREKSI";
      correctedCount++;
    } else if (hasSetuju) {
      c.status = "SEPAKAT";
      agreedCount++;
    } else {
      c.status = "BELUM_DICEK";
    }
  });

  return {
    claims: claims,
    counts: {
      totalClaims: claims.length,
      agreedCount: agreedCount,
      correctedCount: correctedCount,
      disputedCount: disputedCount
    },
    blindSpots: tdDedupeStrings_(blindSpots, 6),
    stanceRevisions: stanceRevisions
  };
}

function tdAggregateTripleJudge_(panelResults, isAudit, marketMetrics, claimCatalog) {
  const okBrains = panelResults.filter(function (r) { return r.ok && r.data; });
  const skippedBrains = panelResults
    .filter(function (r) { return !r.ok; })
    .map(function (r) {
      return {
        brain: r.brain,
        label: r.label,
        model: r.model,
        isQuota: Boolean(r.isQuota),
        isBilling: Boolean(r.isBilling),
        error: r.error
      };
    });

  // Conservative verdict consensus across active AI brains
  const verdictCounts = { GO: 0, "GO SMALLER": 0, "NO-GO": 0 };
  okBrains.forEach(function (r) {
    const v = String(r.data.verdict || "NO-GO").toUpperCase();
    if (verdictCounts[v] !== undefined) verdictCounts[v]++;
    else verdictCounts["NO-GO"]++;
  });
  let consensusVerdict = "GO SMALLER";
  const n = okBrains.length;
  if (verdictCounts["NO-GO"] > n / 2) {
    consensusVerdict = "NO-GO";
  } else if (verdictCounts["NO-GO"] >= n / 2 && verdictCounts.GO === 0) {
    consensusVerdict = "NO-GO";
  } else if (verdictCounts["NO-GO"] > 0) {
    consensusVerdict = "GO SMALLER";
  } else if (verdictCounts.GO >= Math.ceil(n / 2) && verdictCounts["GO SMALLER"] === 0) {
    consensusVerdict = "GO";
  } else if (verdictCounts.GO > verdictCounts["GO SMALLER"]) {
    consensusVerdict = "GO";
  }

  const pWinMed = tdMedianNum_(okBrains.map(function (r) { return r.data.p_win; }));
  const bullJoined = okBrains
    .map(function (r) { return r.data.bull_case ? "[" + r.label + "] " + r.data.bull_case : ""; })
    .filter(Boolean)
    .join(" • ");
  const bearJoined = okBrains
    .map(function (r) { return r.data.bear_case ? "[" + r.label + "] " + r.data.bear_case : ""; })
    .filter(Boolean)
    .join(" • ");
  const riskJoined = okBrains
    .map(function (r) { return r.data.risk_officer_note ? "[" + r.label + "] " + r.data.risk_officer_note : ""; })
    .filter(Boolean)
    .join(" • ");

  const allReasons = [];
  const allPaid = [];
  const allUnpaid = [];
  okBrains.forEach(function (r) {
    if (Array.isArray(r.data.reasons)) r.data.reasons.forEach(function (x) { allReasons.push("[" + r.label + "] " + x); });
    if (Array.isArray(r.data.paid_risks)) r.data.paid_risks.forEach(function (x) { allPaid.push(x); });
    if (Array.isArray(r.data.unpaid_risks)) r.data.unpaid_risks.forEach(function (x) { allUnpaid.push(x); });
  });

  const matchingVerdictBrains = okBrains.filter(function (r) {
    return String(r.data.verdict || "").toUpperCase() === consensusVerdict;
  });
  const primaryCandidate = matchingVerdictBrains.length ? matchingVerdictBrains[0] : okBrains[0];
  const primary = primaryCandidate.data || {};
  const longOkBrains = okBrains.filter(function (r) {
    return String(r.data.decision || "").toLowerCase() === "long";
  });
  const metricPool = longOkBrains.length ? longOkBrains : okBrains;
  const pWinPool = metricPool.map(function (r) { return r.data.p_win; });
  const poolPWinMed = tdMedianNum_(pWinPool);

  const merged = Object.assign({}, primary);
  merged.verdict = consensusVerdict;
  merged.p_win = poolPWinMed !== null ? Number(poolPWinMed.toFixed(2)) : Number(primary.p_win) || 0.5;
  merged.bull_case = bullJoined || primary.bull_case || "";
  merged.bear_case = bearJoined || primary.bear_case || "";
  merged.risk_officer_note = riskJoined || primary.risk_officer_note || "";
  merged.committee_text =
    "BULL: " + merged.bull_case + " | BEAR: " + merged.bear_case + " | RISK: " + merged.risk_officer_note;
  merged.reasons = tdDedupeStrings_(allReasons, 6);
  merged.paid_risks = tdDedupeStrings_(allPaid, 5);
  merged.unpaid_risks = tdDedupeStrings_(allUnpaid, 5);

  if (isAudit) {
    const counts = {};
    okBrains.forEach(function (r) {
      const act = String(r.data.position_action || "HOLD").toUpperCase();
      counts[act] = (counts[act] || 0) + 1;
    });
    const uniqueActs = Object.keys(counts);
    let maxVote = 0;
    uniqueActs.forEach(function (a) { if (counts[a] > maxVote) maxVote = counts[a]; });
    const topActs = uniqueActs.filter(function (a) { return counts[a] === maxVote; });
    let chosenAct = topActs[0] || "HOLD";
    if (topActs.length > 1) {
      const hasBull = topActs.some(function (a) { return a === "ADD_AVG_UP" || a === "ADD_AVG_DOWN"; });
      const hasBear = topActs.some(function (a) { return a === "TRIM" || a === "EXIT"; });
      if (hasBull && hasBear) {
        chosenAct = "HOLD";
      } else if (hasBull && topActs.indexOf("HOLD") !== -1 && merged.p_win >= 0.55) {
        chosenAct = topActs.indexOf("ADD_AVG_UP") !== -1 ? "ADD_AVG_UP" : "ADD_AVG_DOWN";
      } else {
        const balancedPrio = { HOLD: 5, ADD_AVG_UP: 4, ADD_AVG_DOWN: 3, TRIM: 2, EXIT: 1 };
        chosenAct = topActs.sort(function (a, b) {
          return (balancedPrio[b] || 0) - (balancedPrio[a] || 0);
        })[0] || "HOLD";
      }
    }
    const matchingActionBrain = okBrains.find(function (r) {
      return String(r.data.position_action || "").toUpperCase() === chosenAct;
    });
    if (matchingActionBrain && matchingActionBrain.data) {
      merged.thesis = matchingActionBrain.data.thesis || merged.thesis;
      merged.invalidation = matchingActionBrain.data.invalidation || merged.invalidation;
      merged.action_trigger = matchingActionBrain.data.action_trigger || merged.action_trigger;
    }
    merged.position_action = chosenAct;
    merged.decision = chosenAct === "EXIT" ? "no trade" : "long";

    const actionPool = okBrains.filter(function (r) {
      return String(r.data.position_action || "").toUpperCase() === chosenAct;
    });
    const auditNumPool = actionPool.length ? actionPool : okBrains;
    const stopMed = tdMedianNum_(auditNumPool.map(function (r) { return r.data.trailing_stop; }));
    const addMed = tdMedianNum_(auditNumPool.map(function (r) { return r.data.add_price; }));
    const t1Med = tdMedianNum_(auditNumPool.map(function (r) { return r.data.target_1; }));
    const t2Med = tdMedianNum_(auditNumPool.map(function (r) { return r.data.target_2; }));
    const trimMed = tdMedianNum_(auditNumPool.map(function (r) { return r.data.trim_pct; }));
    if (stopMed !== null) merged.trailing_stop = Math.round(stopMed);
    if (addMed !== null) merged.add_price = Math.round(addMed);
    if (t1Med !== null) merged.target_1 = Math.round(t1Med);
    if (t2Med !== null) merged.target_2 = Math.round(t2Med);
    if (trimMed !== null) merged.trim_pct = Math.round(trimMed);

    merged.entry = merged.add_price || (marketMetrics && marketMetrics.last_close) || 0;
    merged.stop = merged.trailing_stop;
    merged.target = merged.target_2;
    merged.avg_down_verdict = okBrains
      .map(function (r) { return r.data.avg_down_verdict ? "[" + r.label + "] " + r.data.avg_down_verdict : ""; })
      .filter(Boolean)
      .join(" ");
  } else {
    const longVotes = longOkBrains.length;
    merged.decision =
      consensusVerdict === "NO-GO" || longVotes < Math.floor(n / 2) || longVotes === 0
        ? "no trade"
        : "long";

    const levelPool = merged.decision === "long" ? longOkBrains : okBrains;
    const entryMed = tdMedianNum_(levelPool.map(function (r) { return r.data.entry; }));
    const stopMed = tdMedianNum_(levelPool.map(function (r) { return r.data.stop; }));
    const targetMed = tdMedianNum_(levelPool.map(function (r) { return r.data.target; }));
    if (entryMed !== null) merged.entry = Math.round(entryMed);
    if (stopMed !== null) merged.stop = Math.round(stopMed);
    if (targetMed !== null) merged.target = Math.round(targetMed);
  }

  return {
    judge: merged,
    provider: okBrains.map(function (r) { return r.brain; }).join("+"),
    model: okBrains.map(function (r) { return r.label + ": " + r.model; }).join(" | "),
    fallbackUsed: skippedBrains.length > 0,
    activeBrains: okBrains.map(function (r) {
      return { brain: r.brain, label: r.label, model: r.model, latencyMs: r.latencyMs };
    }),
    skippedBrains: skippedBrains,
    crossCheck: tdBuildCrossCheckMatrix_(claimCatalog || [], okBrains),
    judgeViews: panelResults.map(function (r) {
      return {
        brain: r.brain,
        label: r.label,
        model: r.model,
        ok: r.ok,
        latencyMs: r.latencyMs || 0,
        isQuota: Boolean(r.isQuota),
        isBilling: Boolean(r.isBilling),
        error: r.error || "",
        judge: r.ok ? r.data : null
      };
    }),
    attemptedErrors: skippedBrains.map(function (s) {
      return s.label + " (" + s.model + "): " + s.error;
    })
  };
}

function tdActionCommitteeJudge_(payload) {
  const symInfo = tdNormalizeSymbol_(payload.symbol);
  const market = (payload && payload.marketData) || tdFetchIdxHistory_(symInfo.base);
  const plan = (payload && payload.plan) || {};
  const strategistViews = Array.isArray(payload && payload.strategistViews) ? payload.strategistViews : [];
  const capital = Number(payload && payload.capital) || 20000000;
  const analysisMode = String((payload && payload.analysisMode) || "new_trade").toLowerCase();
  const existingPos = payload && payload.existingPosition ? payload.existingPosition : null;
  const isAudit = analysisMode === "audit_position" && existingPos && Number(existingPos.shares) > 0;
  const cfg = tdGetConfigInternal_();
  const activeMode = String((payload && payload.mode) || cfg.mode || TD_DEFAULT_MODE).toLowerCase();
  const skipGeminiReason =
    payload && payload.geminiQuotaExhausted
      ? "Gemini Out of Quota di tahap Strategist (" + (payload.geminiSkipReason || "429") + ")"
      : "";

  const newsLines = (market.news || [])
    .map(function (n, idx) {
      return (idx + 1) + ". " + n.title + (n.source ? " (" + n.source + ")" : "") + (n.pubDate ? " [" + n.pubDate + "]" : "");
    })
    .join("\n");

  const portfolioCtx = payload && payload.portfolioContext ? payload.portfolioContext : null;
  const personalProf = payload && payload.personalProfile ? payload.personalProfile : null;
  const portfolioCtxLine =
    (portfolioCtx ? "\nKONTEKS PORTOFOLIO & KAS RDN USER: " + JSON.stringify(portfolioCtx) + "\n" : "") +
    (personalProf
      ? "KONTEKS DNA TRADING & ATURAN PRIBADI USER (Gunakan DNA historis secara proporsional — JANGAN mem-veto setup bagus hanya karena insiden minor/lama; tegur/turunkan verdict hanya jika melanggar item eksplisit di aturan_dan_larangan_pribadi): " +
        JSON.stringify(personalProf) + "\n"
      : "");

  const compactData = {
    data_source: market.source || "Yahoo Finance",
    fetched_at_wib: market.fetched_at_wib || "",
    metrics: market.metrics,
    macro: market.macro || {},
    fundamentals: market.fundamentals || { available: false },
    backtest_best: {
      strategy: market.backtest && market.backtest.strategy,
      total_return_pct: market.backtest && market.backtest.total_return_pct,
      sharpe: market.backtest && market.backtest.sharpe,
      t_stat: market.backtest && market.backtest.t_stat,
      recent_return: market.backtest && market.backtest.recent_return,
      older_return: market.backtest && market.backtest.older_return
    }
  };

  const claimCatalog = tdExtractClaimCatalog_(strategistViews);
  const peerReviewJsonHint =
    "- peer_reviews (array object, WAJIB audit setiap ID klaim AI lain): [{ target_id: string, target_ai: string, verdict: 'SETUJU'|'KOREKSI'|'BANTAH', note: string }]\n" +
    "- revised_stance ('TETAP' | 'UBAH'), stance_note (string singkat jika mengubah/mempertahankan posisi setelah crosscheck), blind_spots (array string risiko yang terlewat AI lain)";
  const peerReviewSchemaProps = {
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
    const buildAuditPromptFor = function (brainId) {
      return (
        "Kamu adalah Portfolio Risk Committee (Bull Advocate, Bear Advocate, Risk Officer) sekaligus Final Judge untuk mengaudit POSISI SAHAM EKSISTING user di pasar IDX (" +
        symInfo.tvSymbol + ", Long-Only).\n" +
        "Total ekuitas trading user: Rp " + capital.toLocaleString("id-ID") + ".\n" +
        portfolioCtxLine + "\n" +
        "POSISI SAHAM USER SAAT INI:\n" + JSON.stringify(existingPos) + "\n\n" +
        "DATA METRIK, FUNDAMENTAL, REGIME IHSG & BACKTEST:\n" + JSON.stringify(compactData) + "\n\n" +
        "HEADLINE BERITA TERBARU:\n" + (newsLines || "(tidak ada berita RSS)") + "\n\n" +
        tdBuildPeerCrossCheckBlock_(claimCatalog, brainId, strategistViews, plan) + "\n\n" +
        "Aturan ketat Audit Posisi:\n" +
        "- Jawab langsung pertanyaan inti user: HOLD (biarin aja), ADD_AVG_DOWN (average down terukur), ADD_AVG_UP (tambah saat tren kuat), TRIM (ambil profit/kurangi bobot), atau EXIT (cut loss / keluar penuh)?\n" +
        "- Bersikap seimbang: rekomendasikan ADD_AVG_UP jika tren sehat (Close >= SMA50), bobot masih < 15% ekuitas, kas RDN cukup, dan forward R:R >= 1.5R; atau ADD_AVG_DOWN terukur pada saham fundamental kuat yang pullback sehat ke support (bukan jatuh bebas) dengan bobot < 15%.\n" +
        "- Hindari ADD_AVG_DOWN jika tren patah/jatuh tajam, kas RDN tidak cukup, atau bobot sudah mendekati/melewati 20% ekuitas. Pilih TRIM/EXIT hanya bila overextended, overweight > 20%, atau tren/tesis rusak.\n" +
        "- Pakai HANYA angka nyata dari data di atas. Last close = " + market.metrics.last_close + " (" + market.metrics.date + "), ATR14 = " + market.metrics.atr14 + ", Avg Price user = " + existingPos.avg_price + ".\n" +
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
        peerReviewJsonHint
      );
    };
    const auditPrompt = buildAuditPromptFor("");

    const auditSchema = {
      type: "OBJECT",
      properties: Object.assign(
        {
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
          reasons: { type: "ARRAY", items: { type: "STRING" } }
        },
        peerReviewSchemaProps
      ),
      required: [
        "position_action", "avg_down_verdict", "action_trigger", "trailing_stop", "add_price", "target_1", "target_2",
        "bull_case", "bear_case", "risk_officer_note", "committee_text",
        "verdict", "decision", "p_win", "thesis", "edge", "other_side",
        "invalidation", "paid_risks", "unpaid_risks", "reasons"
      ]
    };

    if (tdIsPanelConsensusMode_(activeMode)) {
      const onlyBrainAudit = String((payload && payload.onlyBrain) || "").trim().toLowerCase();
      const promptMapAudit = {
        deepseek: buildAuditPromptFor("deepseek"),
        nvidia: buildAuditPromptFor("nvidia"),
        gemini: buildAuditPromptFor("gemini"),
        zai: buildAuditPromptFor("zai")
      };
      const panelAudit = tdRunTriplePanel_(cfg, auditPrompt, auditSchema, 0.2, skipGeminiReason, promptMapAudit, onlyBrainAudit);
      const aggAudit = tdAggregateTripleJudge_(panelAudit, true, market.metrics, claimCatalog);
      return {
        status: "ok",
        data: Object.assign({ analysisMode: "audit_position" }, aggAudit)
      };
    }

    const resAudit = tdRunWithFallback_("judge", auditPrompt, auditSchema, 0.2, payload && payload.mode);
    const outAudit = resAudit.data || {};
    if (!outAudit.committee_text) {
      outAudit.committee_text =
        "BULL: " + (outAudit.bull_case || "") +
        " | BEAR: " + (outAudit.bear_case || "") +
        " | RISK: " + (outAudit.risk_officer_note || "");
    }
    outAudit.entry = outAudit.add_price || market.metrics.last_close;
    outAudit.stop = outAudit.trailing_stop;
    outAudit.target = outAudit.target_2;

    return {
      status: "ok",
      data: {
        judge: outAudit,
        analysisMode: "audit_position",
        provider: resAudit.provider,
        model: resAudit.model,
        fallbackUsed: resAudit.fallbackUsed,
        attemptedErrors: resAudit.attemptedErrors || []
      }
    };
  }

  const buildNewTradePromptFor = function (brainId) {
    return (
      "Kamu adalah Investment Committee independen (Bull Advocate, Bear Advocate, Risk Officer) sekaligus Final Risk Judge untuk saham IDX (" +
      symInfo.tvSymbol + ", Long-Only).\n" +
      "Tugasmu menguji secara kritis tesis Strategist — jangan asal setuju.\n" +
      "Total ekuitas trading user: Rp " + capital.toLocaleString("id-ID") + ".\n" +
      portfolioCtxLine + "\n" +
      "DATA METRIK, FUNDAMENTAL, REGIME IHSG & BACKTEST:\n" + JSON.stringify(compactData) + "\n\n" +
      "HEADLINE BERITA TERBARU:\n" + (newsLines || "(tidak ada berita RSS)") + "\n\n" +
      tdBuildPeerCrossCheckBlock_(claimCatalog, brainId, strategistViews, plan) + "\n\n" +
      "Aturan ketat:\n" +
      "- Hanya boleh 'long' atau 'no trade' (IDX ritel long-only).\n" +
      "- Pakai hanya angka dari data di atas. Last close = " + market.metrics.last_close + " (" + market.metrics.date + "), ATR14 = " + market.metrics.atr14 + ".\n" +
      "- Level entry/stop/target hanyalah batas teknikal ATR terstruktur (bukan ramalan pasti). Pertimbangkan kas RDN & bobot portofolio user.\n" +
      "- Bersikap objektif & seimbang: pilih verdict 'GO' atau 'GO SMALLER' dengan decision 'long' bila tren sehat (Close >= SMA50 atau pullback support kuat), likuiditas >= Rp 5M/hr, R:R >= 1.5R, dan kas RDN memadai.\n" +
      "- Pilih verdict 'NO-GO' dan decision 'no trade' hanya bila tren patah, likuiditas tipis, fundamental/berita kritis bermasalah, atau R:R tidak sepadan.\n\n" +
      "Kembalikan SATU JSON object valid Bahasa Indonesia dengan key persis:\n" +
      "- bull_case, bear_case, risk_officer_note, committee_text (string)\n" +
      "- action_trigger (1-2 kalimat langkah berikutnya & syarat harga/kondisi eksekusi)\n" +
      "- verdict ('GO' | 'GO SMALLER' | 'NO-GO'), decision ('long' | 'no trade')\n" +
      "- entry, stop, target (number Rupiah, atau null jika no trade)\n" +
      "- p_win (number 0-1, estimasi kehati-hatian model), thesis, edge (maks 3 kalimat), other_side, invalidation\n" +
      "- paid_risks (array string), unpaid_risks (array string risiko fatal/struktural tanpa kompensasi — KOSONGKAN [] jika tidak ada risiko fatal, jangan mengarang risiko pasar umum), reasons (array 3-5 string berbasis angka)\n" +
      peerReviewJsonHint
    );
  };
  const prompt = buildNewTradePromptFor("");

  const schema = {
    type: "OBJECT",
    properties: Object.assign(
      {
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
        reasons: { type: "ARRAY", items: { type: "STRING" } }
      },
      peerReviewSchemaProps
    ),
    required: [
      "bull_case", "bear_case", "risk_officer_note", "committee_text", "action_trigger",
      "verdict", "decision", "p_win", "thesis", "edge", "other_side",
      "invalidation", "paid_risks", "unpaid_risks", "reasons"
    ]
  };

  if (tdIsPanelConsensusMode_(activeMode)) {
    const onlyBrainNew = String((payload && payload.onlyBrain) || "").trim().toLowerCase();
    const promptMapNew = {
      deepseek: buildNewTradePromptFor("deepseek"),
      nvidia: buildNewTradePromptFor("nvidia"),
      gemini: buildNewTradePromptFor("gemini"),
      zai: buildNewTradePromptFor("zai")
    };
    const panelRes = tdRunTriplePanel_(cfg, prompt, schema, 0.2, skipGeminiReason, promptMapNew, onlyBrainNew);
    const agg = tdAggregateTripleJudge_(panelRes, false, market.metrics, claimCatalog);
    return {
      status: "ok",
      data: Object.assign({ analysisMode: "new_trade" }, agg)
    };
  }

  const resObj = tdRunWithFallback_("judge", prompt, schema, 0.2, payload && payload.mode);
  const out = resObj.data || {};
  if (!out.committee_text) {
    out.committee_text =
      "BULL: " + (out.bull_case || "") +
      " | BEAR: " + (out.bear_case || "") +
      " | RISK: " + (out.risk_officer_note || "");
  }

  return {
    status: "ok",
    data: {
      judge: out,
      analysisMode: "new_trade",
      provider: resObj.provider,
      model: resObj.model,
      fallbackUsed: resObj.fallbackUsed,
      attemptedErrors: resObj.attemptedErrors || []
    }
  };
}

/**
 * Menggabungkan hasil judgeViews paralel per-agen dari browser memakai logika konsensus & cross-check backend yang persis sama.
 */
function tdActionAggregatePanel_(payload) {
  const p = payload || {};
  const isAudit = String(p.analysisMode || "new_trade").toLowerCase() === "audit_position";
  const marketMetrics = p.marketMetrics || {};
  const strategistViews = Array.isArray(p.strategistViews) ? p.strategistViews : [];
  const rawJudgeViews = Array.isArray(p.judgeViews) ? p.judgeViews : [];
  const panelResults = rawJudgeViews.map(function (jv) {
    return {
      brain: jv.brain,
      label: jv.label,
      model: jv.model || "",
      ok: Boolean(jv.ok && jv.judge),
      latencyMs: Number(jv.latencyMs) || 0,
      isQuota: Boolean(jv.isQuota),
      isBilling: Boolean(jv.isBilling),
      error: jv.error || "",
      data: jv.judge || null
    };
  });
  const okCount = panelResults.filter(function (r) { return r.ok && r.data; }).length;
  if (!okCount) {
    throw new Error("Belum ada hasil Komite AI yang berhasil untuk digabungkan.");
  }
  const claimCatalog = tdExtractClaimCatalog_(strategistViews);
  const agg = tdAggregateTripleJudge_(panelResults, isAudit, marketMetrics, claimCatalog);
  return {
    status: "ok",
    data: Object.assign({ analysisMode: isAudit ? "audit_position" : "new_trade" }, agg)
  };
}

// ==================== TRADING JOURNAL & AUTO-RESOLVE (PORTING score.py) ====================
function tdActionSaveJournal_(ss, payload) {
  const entry = (payload && payload.entry) || {};
  const headers = [
    "time_wib", "symbol", "final_verdict", "decision", "entry", "stop",
    "target_1", "target_2", "p_win", "lots", "shares", "position_rp",
    "ev_r", "outcome", "thesis", "resolved_on"
  ];
  let sheet = ss.getSheetByName(TD_JOURNAL_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(TD_JOURNAL_SHEET);
    sheet.appendRow(headers);
  } else {
    const curCols = sheet.getLastColumn();
    const curHdrs = sheet.getRange(1, 1, 1, Math.max(curCols, 15)).getValues()[0].map(function (h) {
      return String(h || "").trim().toLowerCase();
    });
    if (curHdrs.indexOf("resolved_on") === -1) {
      sheet.getRange(1, Math.max(curCols + 1, 16)).setValue("resolved_on");
    }
  }

  const nowStr = Utilities.formatDate(new Date(), "Asia/Jakarta", "yyyy-MM-dd HH:mm:ss") + " WIB";
  const row = [
    nowStr,
    String(entry.symbol || "").toUpperCase(),
    String(entry.final_verdict || "NO-GO"),
    String(entry.decision || "no trade"),
    Number(entry.entry || 0),
    Number(entry.stop || 0),
    Number(entry.target_1 || 0),
    Number(entry.target_2 || 0),
    Number(entry.p_win || 0),
    Number(entry.lots || 0),
    Number(entry.shares || 0),
    Number(entry.position_rp || 0),
    Number(entry.ev_r || 0),
    "OPEN",
    String(entry.thesis || "").slice(0, 240),
    ""
  ];

  const nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, 1, 1, 4).setNumberFormat("@");
  sheet.getRange(nextRow, 14, 1, 3).setNumberFormat("@");
  sheet.getRange(nextRow, 1, 1, headers.length).setValues([row]);

  return {
    status: "ok",
    data: tdReadJournalSummary_(ss),
    message: "Catatan " + row[1] + " (" + row[2] + ") tersimpan ke sheet " + TD_JOURNAL_SHEET + "."
  };
}

/**
 * Auto-Resolve baris OPEN di TRADING_JOURNAL (porting score.py):
 * Hanya memeriksa bar harian SETELAH tanggal call.
 * Jika Low <= Stop -> LOSS (jika Stop & Target 1 tersentuh di hari yang sama -> tetap LOSS secara konservatif).
 * Jika High >= Target 1 -> WIN. Update bertarget sel (tidak pernah menghapus baris).
 */
function tdActionResolveJournal_(ss) {
  const sheet = ss.getSheetByName(TD_JOURNAL_SHEET);
  if (!sheet || sheet.getLastRow() < 2) {
    return {
      status: "ok",
      resolvedNow: 0,
      data: tdReadJournalSummary_(ss),
      message: "Belum ada baris jurnal untuk di-resolve."
    };
  }

  const lastRow = sheet.getLastRow();
  let lastCol = Math.max(sheet.getLastColumn(), 15);
  const rawHeaders = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) {
    return String(h || "").trim().toLowerCase();
  });
  let idxResolvedOn = rawHeaders.indexOf("resolved_on");
  if (idxResolvedOn === -1) {
    idxResolvedOn = lastCol;
    sheet.getRange(1, idxResolvedOn + 1).setValue("resolved_on");
    lastCol = idxResolvedOn + 1;
  }

  const vals = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const idx = function (name) { return rawHeaders.indexOf(name); };
  const iTime = idx("time_wib");
  const iSym = idx("symbol");
  const iVerdict = idx("final_verdict");
  const iStop = idx("stop");
  const iT1 = idx("target_1");
  const iOutcome = idx("outcome");

  const barsBySym = {};
  let resolvedNow = 0;

  for (let r = 0; r < vals.length; r++) {
    const row = vals[r];
    const outcome = String(row[iOutcome] || "OPEN").toUpperCase().trim();
    if (outcome !== "OPEN" && outcome !== "") continue;

    const verdict = String(row[iVerdict] || "").toUpperCase().trim();
    const isTracked =
      verdict === "GO" || verdict === "GO SMALLER" || verdict === "HOLD" || verdict.indexOf("ADD") === 0;
    if (!isTracked) continue;

    const sym = String(row[iSym] || "").toUpperCase().trim();
    const stopPx = Number(row[iStop] || 0);
    const t1Px = Number(row[iT1] || 0);
    const callDateStr = String(row[iTime] || "").slice(0, 10);
    if (!sym || stopPx <= 0 || t1Px <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(callDateStr)) continue;

    if (!barsBySym[sym]) {
      try {
        barsBySym[sym] = tdFetchBarsCached_(sym, "1y").bars || [];
      } catch (_) {
        barsBySym[sym] = [];
      }
    }

    const bars = barsBySym[sym];
    let hitOutcome = null;
    let hitDate = null;
    for (let b = 0; b < bars.length; b++) {
      if (bars[b].date <= callDateStr) continue;
      if (bars[b].low <= stopPx) {
        hitOutcome = "LOSS";
        hitDate = bars[b].date;
        break;
      }
      if (bars[b].high >= t1Px) {
        hitOutcome = "WIN";
        hitDate = bars[b].date;
        break;
      }
    }

    if (hitOutcome) {
      const sheetRow = r + 2;
      sheet.getRange(sheetRow, iOutcome + 1).setValue(hitOutcome);
      sheet.getRange(sheetRow, idxResolvedOn + 1).setNumberFormat("@").setValue(hitDate);
      resolvedNow++;
    }
  }

  return {
    status: "ok",
    resolvedNow: resolvedNow,
    data: tdReadJournalSummary_(ss),
    message:
      resolvedNow > 0
        ? resolvedNow + " baris TRADING_JOURNAL otomatis ter-resolve (WIN/LOSS)."
        : "Semua posisi OPEN belum menyentuh Stop atau Target 1."
  };
}

/**
 * Fungsi trigger opsional (bisa dipasang di Triggers Apps Script: harian jam 17:30-18:00 WIB).
 */
function tdDailyResolveJournalTrigger() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log("tdDailyResolveJournalTrigger dilewati karena proses lain sedang berjalan.");
    return;
  }
  try {
    const ss = getAppSpreadsheet_();
    const res = tdActionResolveJournal_(ss);
    Logger.log("tdDailyResolveJournalTrigger: " + res.message);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function tdReadJournalSummary_(ss) {
  const sheet = ss.getSheetByName(TD_JOURNAL_SHEET);
  const emptyStats = {
    total: 0,
    resolved: 0,
    open: 0,
    wins: 0,
    losses: 0,
    hitRate: 0,
    meanP: 0,
    brier: null,
    lossStreak: 0,
    lastLossDate: null
  };
  if (!sheet || sheet.getLastRow() < 2) {
    return { rows: [], stats: emptyStats };
  }

  const lastRow = sheet.getLastRow();
  const lastCol = Math.min(sheet.getLastColumn(), 16);
  const vals = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = vals[0].map(function (h) { return String(h || "").trim().toLowerCase(); });

  const idx = function (name) { return headers.indexOf(name); };
  const rows = [];
  for (let i = 1; i < vals.length; i++) {
    const r = vals[i];
    const sym = String(r[idx("symbol")] || "").trim();
    if (!sym) continue;
    rows.push({
      time_wib: String(r[idx("time_wib")] || ""),
      symbol: sym,
      final_verdict: String(r[idx("final_verdict")] || ""),
      decision: String(r[idx("decision")] || ""),
      entry: Number(r[idx("entry")] || 0),
      stop: Number(r[idx("stop")] || 0),
      target_1: Number(r[idx("target_1")] || 0),
      target_2: Number(r[idx("target_2")] || 0),
      p_win: Number(r[idx("p_win")] || 0),
      lots: Number(r[idx("lots")] || 0),
      position_rp: Number(r[idx("position_rp")] || 0),
      ev_r: idx("ev_r") !== -1 ? Number(r[idx("ev_r")] || 0) : 0,
      outcome: idx("outcome") !== -1 ? String(r[idx("outcome")] || "OPEN").toUpperCase() : "OPEN",
      thesis: idx("thesis") !== -1 ? String(r[idx("thesis")] || "") : "",
      resolved_on: idx("resolved_on") !== -1 ? String(r[idx("resolved_on")] || "") : ""
    });
  }

  const goCalls = rows.filter(function (x) {
    return (
      x.final_verdict === "GO" ||
      x.final_verdict === "GO SMALLER" ||
      x.final_verdict === "HOLD" ||
      x.final_verdict.indexOf("ADD") === 0
    );
  });
  const done = goCalls.filter(function (x) { return x.outcome === "WIN" || x.outcome === "LOSS"; });
  const wins = done.filter(function (x) { return x.outcome === "WIN"; }).length;
  const losses = done.length - wins;

  let lossStreak = 0;
  let lastLossDate = null;
  for (let i = done.length - 1; i >= 0; i--) {
    if (done[i].outcome !== "LOSS") break;
    lossStreak++;
    if (!lastLossDate) {
      lastLossDate = (done[i].resolved_on || done[i].time_wib || "").slice(0, 10);
    }
  }

  let brier = null;
  let meanP = 0;
  if (done.length > 0) {
    meanP = done.reduce(function (a, b) { return a + b.p_win; }, 0) / done.length;
    const sumSq = done.reduce(function (a, b) {
      const y = b.outcome === "WIN" ? 1 : 0;
      return a + Math.pow((b.p_win || 0.5) - y, 2);
    }, 0);
    brier = Number((sumSq / done.length).toFixed(3));
  }

  return {
    rows: rows.slice(-30).reverse(),
    stats: {
      total: goCalls.length,
      resolved: done.length,
      open: goCalls.length - done.length,
      wins: wins,
      losses: losses,
      hitRate: done.length > 0 ? Number((wins / done.length).toFixed(3)) : 0,
      meanP: Number(meanP.toFixed(3)),
      brier: brier,
      lossStreak: lossStreak,
      lastLossDate: lastLossDate
    }
  };
}

function tdActionGetJournal_(ss) {
  return {
    status: "ok",
    data: tdReadJournalSummary_(ss)
  };
}

// ==================== PORTFOLIO RISK PARITY & VOL TARGETING (PORTING risk_parity.py) ====================
function tdActionPortfolioAudit_(payload) {
  const holdingsIn = Array.isArray(payload && payload.holdings) ? payload.holdings : [];
  const totalCapital = Math.max(0, Number(payload && payload.capital) || 0);
  const macro = tdFetchMacroSnapshot_();

  const cleanHoldings = holdingsIn
    .map(function (h) {
      return {
        symbol: tdNormalizeSymbol_(h.symbol).base,
        market_value: Math.max(0, Number(h.market_value) || 0),
        lots: Math.max(0, Math.floor(Number(h.lots) || (Number(h.qty) || 0) / 100)),
        avg_price: Number(h.avg_price) || 0,
        unrealized_pct: Number(h.unrealized_pct) || 0
      };
    })
    .filter(function (h) { return h.symbol && h.market_value > 0; })
    .slice(0, 15);

  if (!cleanHoldings.length) {
    return {
      status: "ok",
      data: {
        macro: macro,
        holdings: [],
        summary: {
          total_stock_rp: 0,
          portfolio_vol_ann_pct: 0,
          target_vol_pct: 15,
          suggested_equity_exposure_pct: 100,
          overweight_count: 0,
          illiquid_count: 0
        }
      }
    };
  }

  const totalStockRp = cleanHoldings.reduce(function (a, b) { return a + b.market_value; }, 0);
  const items = [];
  const dailyRetMaps = [];

  for (let i = 0; i < cleanHoldings.length; i++) {
    const h = cleanHoldings[i];
    let bars = [];
    try {
      bars = tdFetchBarsCached_(h.symbol, "1y").bars || [];
    } catch (_) {}

    const barsOk = bars.length >= 30;
    const adj = bars.map(function (b) { return b.adjClose; });
    const lastClose = bars.length ? bars[bars.length - 1].close : 0;
    const lastAdj = bars.length ? bars[bars.length - 1].adjClose : 0;
    const vol126 = adj.length >= 30 ? tdAnnVol_(adj, Math.min(126, adj.length - 1)) : 30;
    const vol20 = adj.length >= 21 ? tdAnnVol_(adj, 20) : vol126;
    const sma50 = tdSma_(adj, Math.min(50, adj.length)) || lastAdj;
    const sma200 = tdSma_(adj, Math.min(200, adj.length)) || sma50;
    const avgVol20 = bars.length
      ? Math.round(
          bars.slice(-20).reduce(function (a, b) { return a + b.volume; }, 0) /
            Math.min(20, bars.length)
        )
      : 0;
    const avgTurnoverRp = Math.round(avgVol20 * lastClose);
    const actualWeightPct = totalStockRp > 0 ? (h.market_value / totalStockRp) * 100 : 0;
    const equityWeightPct = totalCapital > 0 ? (h.market_value / totalCapital) * 100 : actualWeightPct;

    if (barsOk) {
      const retMap = {};
      for (let k = 1; k < bars.length; k++) {
        if (bars[k - 1].adjClose > 0) {
          retMap[bars[k].date] = (bars[k].adjClose - bars[k - 1].adjClose) / bars[k - 1].adjClose;
        }
      }
      dailyRetMaps.push({ weight: actualWeightPct / 100, retMap: retMap });
    }

    items.push({
      symbol: h.symbol,
      lots: h.lots,
      market_value: Math.round(h.market_value),
      actual_weight_pct: Number(actualWeightPct.toFixed(1)),
      equity_weight_pct: Number(equityWeightPct.toFixed(1)),
      unrealized_pct: Number(h.unrealized_pct.toFixed(2)),
      vol_126d_ann_pct: Number(Math.max(5, vol126).toFixed(1)),
      vol_20d_ann_pct: Number(Math.max(5, vol20).toFixed(1)),
      above_sma50: barsOk ? lastAdj >= sma50 : null,
      above_sma200: barsOk ? lastAdj >= sma200 : null,
      avg_turnover_rp: avgTurnoverRp,
      liquid_ok: barsOk ? avgTurnoverRp >= 5000000000 : null,
      bars_ok: barsOk
    });
  }

  // Inverse-volatility Risk Parity weights
  const sumInvVol = items.reduce(function (a, it) { return a + 1 / it.vol_126d_ann_pct; }, 0);
  const sumRiskUnits = items.reduce(function (a, it) {
    return a + (it.actual_weight_pct / 100) * it.vol_126d_ann_pct;
  }, 0);

  let overweightCount = 0;
  let illiquidCount = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const rpWeight = sumInvVol > 0 ? ((1 / it.vol_126d_ann_pct) / sumInvVol) * 100 : 0;
    const riskContrib =
      sumRiskUnits > 0 ? (((it.actual_weight_pct / 100) * it.vol_126d_ann_pct) / sumRiskUnits) * 100 : 0;
    const deltaPct = it.actual_weight_pct - rpWeight;

    it.rp_target_pct = Number(rpWeight.toFixed(1));
    it.delta_vs_rp_pct = Number(deltaPct.toFixed(1));
    it.risk_contrib_pct = Number(riskContrib.toFixed(1));

    if (it.equity_weight_pct > 20 || deltaPct > 10) {
      it.status = "OVERWEIGHT";
      overweightCount++;
    } else if (deltaPct < -8) {
      it.status = "UNDERWEIGHT";
    } else {
      it.status = "BALANCED";
    }
    if (it.liquid_ok === false) illiquidCount++;
  }

  // Exact aligned portfolio daily volatility (last 126 trading days)
  const dateSet = {};
  for (let i = 0; i < dailyRetMaps.length; i++) {
    for (const dt in dailyRetMaps[i].retMap) dateSet[dt] = true;
  }
  const allDates = Object.keys(dateSet).sort().slice(-126);
  const portRets = [];
  for (let d = 0; d < allDates.length; d++) {
    const dt = allDates[d];
    let rPort = 0;
    for (let j = 0; j < dailyRetMaps.length; j++) {
      const r = dailyRetMaps[j].retMap[dt];
      if (isFinite(r)) rPort += dailyRetMaps[j].weight * r;
    }
    portRets.push(rPort);
  }
  let portVolAnn = 0;
  if (portRets.length >= 20) {
    const meanP = portRets.reduce(function (a, b) { return a + b; }, 0) / portRets.length;
    const varP =
      portRets.reduce(function (a, b) { return a + Math.pow(b - meanP, 2); }, 0) / portRets.length;
    portVolAnn = Number((Math.sqrt(varP) * Math.sqrt(252) * 100).toFixed(1));
  }

  const targetVol = 15.0;
  let suggestedExposure = portVolAnn > 0 ? Math.min(100, Math.round((targetVol / portVolAnn) * 100)) : 100;
  if (macro.ihsg && macro.ihsg.regime === "DEFENSIVE") {
    suggestedExposure = Math.min(suggestedExposure, 60);
  }

  items.sort(function (a, b) { return b.risk_contrib_pct - a.risk_contrib_pct; });

  return {
    status: "ok",
    data: {
      macro: macro,
      holdings: items,
      summary: {
        total_stock_rp: Math.round(totalStockRp),
        portfolio_vol_ann_pct: portVolAnn,
        target_vol_pct: targetVol,
        suggested_equity_exposure_pct: suggestedExposure,
        overweight_count: overweightCount,
        illiquid_count: illiquidCount
      }
    }
  };
}

// ==================== IDX WATCHLIST SCREENER (CORE vs NEXT PBSA RADAR) ====================
function tdActionScanWatchlist_(payload) {
  const radarMode = String((payload && payload.radar_mode) || "core").toLowerCase().trim() === "pbsa" ? "pbsa" : "core";
  const rawList =
    Array.isArray(payload && payload.symbols) && payload.symbols.length
      ? payload.symbols
      : TD_DEFAULT_WATCHLIST;

  const seen = {};
  const symbols = [];
  for (let i = 0; i < rawList.length; i++) {
    const s = tdNormalizeSymbol_(rawList[i]).base;
    if (s && !seen[s]) {
      seen[s] = true;
      symbols.push(s);
    }
    if (symbols.length >= 20) break;
  }

  const macro = tdFetchMacroSnapshot_();
  const minTurnoverRp = radarMode === "pbsa" ? 3000000000 : 5000000000;
  const rows = [];

  for (let i = 0; i < symbols.length; i++) {
    const sym = symbols[i];
    try {
      const fetched = tdFetchBarsCached_(sym, "1y");
      const bars = fetched.bars || [];
      if (bars.length < 40) continue;

      const adj = bars.map(function (b) { return b.adjClose; });
      const lastBar = bars[bars.length - 1];
      const last = lastBar.close;
      const lastVol = Number(lastBar.volume) || 0;
      const lastAdj = adj[adj.length - 1];
      const chg = function (lb) {
        if (adj.length <= lb) return 0;
        const p = adj[adj.length - 1 - lb];
        return p > 0 ? Number((((lastAdj - p) / p) * 100).toFixed(2)) : 0;
      };

      const high52w = Math.max.apply(null, bars.map(function (b) { return b.high; }));
      const dist52w = high52w > 0 ? Number((((last / high52w) - 1) * 100).toFixed(2)) : -50;
      const sma50 = tdSma_(adj, Math.min(50, adj.length)) || lastAdj;
      const sma200 = tdSma_(adj, Math.min(200, adj.length)) || sma50;
      const vol126 = tdAnnVol_(adj, Math.min(126, adj.length - 1));
      const rsi14 = tdRsi14_(adj);
      const avgVol20 = Math.round(
        bars.slice(-20).reduce(function (a, b) { return a + b.volume; }, 0) / Math.min(20, bars.length)
      );
      const volSpikeRatio = avgVol20 > 0 ? Number((lastVol / avgVol20).toFixed(2)) : 1;
      const avgTurnoverRp = Math.round(avgVol20 * last);

      rows.push({
        symbol: sym,
        last_close: last,
        date: lastBar.date,
        chg_20d_pct: chg(20),
        chg_60d_pct: chg(60),
        chg_126d_pct: chg(Math.min(126, adj.length - 1)),
        dist_52w_high_pct: dist52w,
        vol_126d_ann_pct: vol126,
        vol_spike_ratio: volSpikeRatio,
        rsi14: rsi14,
        above_sma50: lastAdj >= sma50,
        above_sma200: lastAdj >= sma200,
        avg_turnover_rp: avgTurnoverRp,
        liquid_ok: avgTurnoverRp >= minTurnoverRp
      });
    } catch (_) {}
  }

  // Cross-sectional percentile scoring (0..100)
  const pctRank = function (values, val, higherIsBetter) {
    if (values.length <= 1) return 50;
    let betterCount = 0;
    for (let k = 0; k < values.length; k++) {
      if (higherIsBetter ? val > values[k] : val < values[k]) betterCount++;
    }
    return (betterCount / (values.length - 1)) * 100;
  };

  const momVals = rows.map(function (r) {
    return radarMode === "pbsa"
      ? (0.55 * r.chg_60d_pct + 0.45 * r.chg_20d_pct)
      : (0.6 * r.chg_126d_pct + 0.4 * r.chg_60d_pct);
  });
  const h52Vals = rows.map(function (r) { return r.dist_52w_high_pct; });
  const volVals = rows.map(function (r) { return r.vol_126d_ann_pct; });
  const spikeVals = rows.map(function (r) { return r.vol_spike_ratio; });

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const momRaw = radarMode === "pbsa"
      ? (0.55 * r.chg_60d_pct + 0.45 * r.chg_20d_pct)
      : (0.6 * r.chg_126d_pct + 0.4 * r.chg_60d_pct);
    const momScore = pctRank(momVals, momRaw, true);
    const h52Score = pctRank(h52Vals, r.dist_52w_high_pct, true);

    if (radarMode === "pbsa") {
      const spikeScore = pctRank(spikeVals, r.vol_spike_ratio, true);
      let pbsaTrend = 0;
      if (r.above_sma50) pbsaTrend += 45;
      if (r.above_sma200) pbsaTrend += 30;
      if (r.rsi14 >= 48 && r.rsi14 <= 76) pbsaTrend += 25;

      let pbsaComp = 0.35 * momScore + 0.30 * h52Score + 0.20 * spikeScore + 0.15 * pbsaTrend;
      if (!r.liquid_ok) pbsaComp *= 0.40;

      r.composite_score = Number(pbsaComp.toFixed(1));
      r.signal_tag = !r.liquid_ok
        ? "ILLIQUID"
        : pbsaComp >= 72 && r.above_sma50 && r.dist_52w_high_pct >= -15
        ? "BREAKOUT"
        : pbsaComp >= 55 && r.above_sma50
        ? "RADAR"
        : pbsaComp >= 42
        ? "WATCH"
        : "WEAK";
    } else {
      const lowVolScore = pctRank(volVals, r.vol_126d_ann_pct, false);
      let trendBonus = 0;
      if (r.above_sma50) trendBonus += 45;
      if (r.above_sma200) trendBonus += 40;
      if (r.rsi14 >= 42 && r.rsi14 <= 72) trendBonus += 15;

      let comp = 0.40 * momScore + 0.25 * h52Score + 0.20 * lowVolScore + 0.15 * trendBonus;
      if (!r.liquid_ok) comp *= 0.45; // penalti keras saham kurang likuid (< Rp 5M/hr)

      r.composite_score = Number(comp.toFixed(1));
      r.signal_tag = !r.liquid_ok
        ? "ILLIQUID"
        : comp >= 70 && r.above_sma50
        ? "TOP PICK"
        : comp >= 52 && r.above_sma50
        ? "WATCH"
        : "WEAK";
    }
  }

  rows.sort(function (a, b) { return b.composite_score - a.composite_score; });

  return {
    status: "ok",
    data: {
      macro: macro,
      radar_mode: radarMode,
      scanned: rows.length,
      rows: rows
    }
  };
}
