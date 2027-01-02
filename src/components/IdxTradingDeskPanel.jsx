import React, { useMemo, useState, useEffect, useRef } from "react";
import {
  Play,
  Copy,
  Download,
  BookmarkCheck,
  Settings,
  Check,
  BookOpen,
  RefreshCw,
  AlertTriangle,
  ShieldCheck,
  Search,
  Layers,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText
} from "lucide-react";
import { formatRpWhole } from "../utils/formatters";
import DeskRoundtable from "./DeskRoundtable";
import { AdvisorStack, resolveOwnerVariant } from "./AdvisorCast";
import { IDX_EDGE_WORKER_URL } from "../config";
import {
  checkEdgeProxyHealth,
  callEdgeBrain,
  buildStrategistPromptAndSchema,
  buildStrategistView,
  buildJudgePromptAndSchema,
  aggregateJudgeViewsLocal
} from "../utils/tradingDeskEdge";
import {
  normalizeIdxTicker,
  computeIdxSizing,
  evaluateIdxDeskLaws,
  computeExistingPositionAudit,
  evaluatePositionAuditLaws,
  buildIdxExecutionPlan,
  combineVerdicts,
  renderIdxPineScript
} from "../utils/tradingLaws";
import { buildHumanDeskSummary } from "../utils/deskSummary";

function sanitizeExternalHttpUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return "";
  } catch {
    return "";
  }
}

const MODE_OPTIONS = [
  {
    value: "quad",
    label: "Quad-Brain Cross-Check (DeepSeek + NVIDIA + Gemini + Qwen)"
  },
  {
    value: "triple",
    label: "Panel Consensus (Semua AI aktif, kompatibel Tri-Brain)"
  },
  {
    value: "dual",
    label: "Dual-Brain (Gemini Strategist + External Judge)"
  },
  {
    value: "dual_reverse",
    label: "Dual-Brain Reverse (External Strategist + Gemini Judge)"
  },
  {
    value: "external_first",
    label: "External Utama -> Fallback Gemini"
  },
  {
    value: "gemini_first",
    label: "Gemini Utama -> Fallback External"
  }
];

const DEFAULT_LQ45_STR =
  "BBCA, BBRI, BMRI, BBNI, TLKM, ASII, UNTR, ADRO, ANTM, INDF, ICBP, KLBF, AMRT, BRIS, PGAS, PTBA";

const DEFAULT_PBSA_RADAR_STR =
  "PBSA, CUAN, BREN, PTRO, PANI, RAJA, ENRG, MEDC, ESSA, HEAL, MIKA, SIDO, JPFA, CPIN, NCKL, MBMA, AMMN, MAPA, MAPI, EXCL";

const WATCHLIST_STORAGE_KEYS = {
  core: "pf_td_watchlist_core_v1",
  pbsa: "pf_td_watchlist_pbsa_v1"
};

function readSavedWatchlist(mode) {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEYS[mode] || "");
    if (raw && raw.trim()) return raw.trim();
  } catch (_) {}
  return mode === "pbsa" ? DEFAULT_PBSA_RADAR_STR : DEFAULT_LQ45_STR;
}

const GEMINI_MODEL_PRESETS = [
  { id: "gemini-helium", label: "gemini-helium (Prioritas)" },
  { id: "gemini-4-hydrogen", label: "gemini-4-hydrogen (Cadangan)" },
  { id: "gemini-3.8-flash", label: "gemini-3.8-flash (Free Tier)" },
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Free Cepat)" },
  { id: "gemini-4-neon", label: "gemini-4-neon (Reasoning)" }
];

const DEEPSEEK_MODEL_PRESETS = [
  { id: "deepseek-chat", label: "deepseek-chat (V3 Cepat)" },
  { id: "deepseek-reasoner", label: "deepseek-reasoner (R1)" }
];

const NVIDIA_MODEL_PRESETS = [
  { id: "nvidia/nemotron-3-ultra-550b-a55b", label: "Nemotron 3 Ultra (NIM)", url: "https://integrate.api.nvidia.com/v1/chat/completions" },
  { id: "nvidia/nemotron-3-super-120b-a12b", label: "Nemotron 3 Super (NIM)", url: "https://integrate.api.nvidia.com/v1/chat/completions" },
  { id: "nvidia/llama-3.3-nemotron-super-49b-v1.5", label: "Llama 3.3 Nemotron 49B (NIM)", url: "https://integrate.api.nvidia.com/v1/chat/completions" },
  { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra (OpenRouter)", url: "https://openrouter.ai/api/v1/chat/completions" }
];

const ZAI_MODEL_PRESETS = [
  { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B (Groq Free)", url: "https://api.groq.com/openai/v1/chat/completions" },
  { id: "qwen3.8-flash", label: "Qwen 3.8 Flash (Alibaba Intl)", url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions" },
  { id: "qwen3.7-plus", label: "Qwen 3.7 Plus (Alibaba Intl)", url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions" },
  { id: "openrouter/free", label: "openrouter/free (OpenRouter Free)", url: "https://openrouter.ai/api/v1/chat/completions" }
];

function getVerdictToneClass(v) {
  const s = String(v || "").toUpperCase();
  if (s === "GO" || s === "HOLD" || s.startsWith("ADD")) return "is-go";
  if (s === "GO SMALLER" || s === "TRIM") return "is-smaller";
  return "is-nogo";
}

function shortModelLabel(modelStr = "") {
  const s = String(modelStr || "").trim();
  if (!s) return "-";
  const parts = s.split("/");
  return parts[parts.length - 1];
}

export default function IdxTradingDeskPanel({
  demoMode = false,
  apiPassword = "",
  stockHoldings = [],
  latestPeriodLabel = "",
  defensiveAset = 0,
  totalPortfolioValue = 0,
  cashPosition = {},
  personalProfile = null,
  focusSymbolRequest = null,
  onRunDeskAction,
  onVerdictChange,
  showToast,
  accountSettings = null
}) {
  const roundtableRef = useRef(null);
  const ownerVariant = resolveOwnerVariant(accountSettings);
  // 3-View Workspace: "desk" | "parity" | "screener"
  const [activeView, setActiveView] = useState("desk");
  const [resultTab, setResultTab] = useState("exec");
  const [lawsFilter, setLawsFilter] = useState("all");
  const [showFullAiDetail, setShowFullAiDetail] = useState(false);

  const totalStockMarketValue = useMemo(() => {
    return (stockHoldings || []).reduce((acc, h) => acc + (Number(h.market_value) || 0), 0);
  }, [stockHoldings]);

  const cashRdnValue = useMemo(
    () => Math.max(0, Math.round(Number(cashPosition?.cash_rdn) || 0)),
    [cashPosition]
  );

  const totalTradingEquity = useMemo(() => {
    const combined = Math.round(totalStockMarketValue + cashRdnValue);
    return combined >= 1_000_000 ? combined : cashRdnValue >= 1_000_000 ? cashRdnValue : 20_000_000;
  }, [totalStockMarketValue, cashRdnValue]);

  const [symbolInput, setSymbolInput] = useState(() => {
    const first = stockHoldings && stockHoldings[0] ? String(stockHoldings[0].symbol || "") : "";
    return /^[A-Z]{4}$/.test(first) ? first : "BBCA";
  });
  const [capitalInput, setCapitalInput] = useState(() => String(totalTradingEquity));
  const [capitalTouched, setCapitalTouched] = useState(false);

  const symInfo = useMemo(() => normalizeIdxTicker(symbolInput), [symbolInput]);
  const capitalNum = Math.max(0, Number(capitalInput) || 0);

  const portfolioConcentration = useMemo(() => {
    const sorted = [...(stockHoldings || [])].sort(
      (a, b) => (Number(b.market_value) || 0) - (Number(a.market_value) || 0)
    );
    const totalPort = Math.max(totalPortfolioValue, totalStockMarketValue);
    const top3Val = sorted.slice(0, 3).reduce((acc, h) => acc + (Number(h.market_value) || 0), 0);
    return {
      stockCount: sorted.length,
      top3Pct: totalPort > 0 ? Number(((top3Val / totalPort) * 100).toFixed(1)) : 0,
      defensivePct: totalPort > 0 ? Number(((Number(defensiveAset) / totalPort) * 100).toFixed(1)) : 0
    };
  }, [stockHoldings, totalPortfolioValue, totalStockMarketValue, defensiveAset]);

  const existingHolding = useMemo(() => {
    return (
      (stockHoldings || []).find(
        (h) => String(h.symbol || "").toUpperCase() === symInfo.base && Number(h.qty) > 0
      ) || null
    );
  }, [stockHoldings, symInfo.base]);

  const [analysisMode, setAnalysisMode] = useState(() =>
    existingHolding ? "audit_position" : "new_trade"
  );

  useEffect(() => {
    if (!capitalTouched && totalTradingEquity > 0) {
      setCapitalInput(String(totalTradingEquity));
    }
  }, [totalTradingEquity, capitalTouched]);

  useEffect(() => {
    setAnalysisMode(existingHolding ? "audit_position" : "new_trade");
  }, [symInfo.base, existingHolding]);

  useEffect(() => {
    if (focusSymbolRequest && focusSymbolRequest.symbol) {
      selectSymbol(normalizeIdxTicker(focusSymbolRequest.symbol).base);
      setActiveView("desk");
    }
  }, [focusSymbolRequest]);

  const [running, setRunning] = useState(false);
  const [stepLabel, setStepLabel] = useState("");
  const [marketData, setMarketData] = useState(null);
  const [plan, setPlan] = useState(null);
  const [planMeta, setPlanMeta] = useState(null);
  const [judge, setJudge] = useState(null);
  const [judgeMeta, setJudgeMeta] = useState(null);
  const [runAnalysisMode, setRunAnalysisMode] = useState("new_trade");
  const [savingJournal, setSavingJournal] = useState(false);

  // Quad-Brain API Config Drawer (DeepSeek + NVIDIA + Gemini + Qwen)
  const [cfgOpen, setCfgOpen] = useState(false);
  const [cfgState, setCfgState] = useState({
    configured: null,
    activeBrainCount: 0,
    geminiConfigured: false,
    deepseekConfigured: false,
    nvidiaConfigured: false,
    zaiConfigured: false,
    externalConfigured: false,
    usingSharedAiKey: false,
    geminiModel: "gemini-helium",
    deepseekApiUrl: "https://api.deepseek.com/chat/completions",
    deepseekModel: "deepseek-chat",
    nvidiaApiUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    nvidiaModel: "nvidia/nemotron-3-ultra-550b-a55b",
    zaiApiUrl: "https://openrouter.ai/api/v1/chat/completions",
    zaiModel: "openrouter/free",
    externalApiUrl: "https://openrouter.ai/api/v1/chat/completions",
    externalModel: "nvidia/nemotron-3-ultra-550b-a55b:free",
    externalFallbackModel: "",
    mode: "quad"
  });
  const [cfgDeepseekKey, setCfgDeepseekKey] = useState("");
  const [cfgDeepseekUrl, setCfgDeepseekUrl] = useState("https://api.deepseek.com/chat/completions");
  const [cfgDeepseekModel, setCfgDeepseekModel] = useState("deepseek-chat");
  const [cfgNvidiaKey, setCfgNvidiaKey] = useState("");
  const [cfgNvidiaUrl, setCfgNvidiaUrl] = useState("https://integrate.api.nvidia.com/v1/chat/completions");
  const [cfgNvidiaModel, setCfgNvidiaModel] = useState("nvidia/nemotron-3-ultra-550b-a55b");
  const [cfgGeminiKey, setCfgGeminiKey] = useState("");
  const [cfgGeminiModel, setCfgGeminiModel] = useState("gemini-helium");
  const [cfgZaiKey, setCfgZaiKey] = useState("");
  const [cfgZaiUrl, setCfgZaiUrl] = useState("https://openrouter.ai/api/v1/chat/completions");
  const [cfgZaiModel, setCfgZaiModel] = useState("openrouter/free");
  const [cfgMode, setCfgMode] = useState("quad");
  const [savingCfg, setSavingCfg] = useState(false);
  const [testingModels, setTestingModels] = useState(false);
  const [testResults, setTestResults] = useState(null);
  const [edgeHealth, setEdgeHealth] = useState(null);
  const [preferGasProxy, setPreferGasProxy] = useState(() => {
    try {
      return window.localStorage.getItem("pf_td_prefer_gas_v1") === "1";
    } catch {
      return false;
    }
  });
  const [riskProfile, setRiskProfile] = useState(() => {
    try {
      const saved = window.localStorage.getItem("pf_td_risk_profile_v1");
      return saved === "conservative" || saved === "aggressive" || saved === "moderate"
        ? saved
        : "moderate";
    } catch {
      return "moderate";
    }
  });
  const handleChangeRiskProfile = (nextProfile) => {
    setRiskProfile(nextProfile);
    try {
      window.localStorage.setItem("pf_td_risk_profile_v1", nextProfile);
    } catch {}
  };

  function updatePreferGasProxy(nextVal) {
    const val = Boolean(nextVal);
    setPreferGasProxy(val);
    try {
      window.localStorage.setItem("pf_td_prefer_gas_v1", val ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  // Journal Drawer + Auto-Resolve (score.py)
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalData, setJournalData] = useState({ rows: [], stats: null });
  const [loadingJournal, setLoadingJournal] = useState(false);
  const [resolvingJournal, setResolvingJournal] = useState(false);

  // View 2: Portfolio Risk Parity State
  const [parityData, setParityData] = useState(null);
  const [loadingParity, setLoadingParity] = useState(false);

  // View 3: IDX Watchlist Screener State (Core vs Next PBSA Radar)
  const [radarBasket, setRadarBasket] = useState("core");
  const [watchlistInput, setWatchlistInput] = useState(() => readSavedWatchlist("core"));
  const [screenerData, setScreenerData] = useState(null);
  const [loadingScreener, setLoadingScreener] = useState(false);

  function handleSwitchRadarBasket(nextBasket) {
    const mode = nextBasket === "pbsa" ? "pbsa" : "core";
    try {
      window.localStorage.setItem(WATCHLIST_STORAGE_KEYS[radarBasket], String(watchlistInput || "").trim());
    } catch (_) {}
    setRadarBasket(mode);
    setWatchlistInput(readSavedWatchlist(mode));
    setScreenerData(null);
  }

  const existingHoldingRp = existingHolding ? Number(existingHolding.market_value) || 0 : 0;
  const existingLots = existingHolding ? Math.floor((Number(existingHolding.qty) || 0) / 100) : 0;
  const existingWeightPct =
    existingHolding && capitalNum > 0 ? (existingHoldingRp / capitalNum) * 100 : 0;

  function hydrateConfigFields(d) {
    if (!d) return;
    const rawZaiUrl = String(d.zaiApiUrl || "").trim();
    const isOrUrl = !rawZaiUrl || rawZaiUrl.includes("openrouter.ai");
    const isGroqUrl = rawZaiUrl.includes("api.groq.com");
    const migratedZaiModel =
      isOrUrl &&
      (d.zaiModel === "qwen/qwen3.8-27b:free" || d.zaiModel === "qwen/qwen3.6-plus:free")
        ? "openrouter/free"
        : isGroqUrl &&
            (d.zaiModel === "qwen/qwen3-32b" || d.zaiModel === "qwen/qwen3.6-27b")
          ? "qwen/qwen3.8-27b"
          : d.zaiModel;
    setCfgState((prev) => ({
      ...prev,
      ...d,
      ...(migratedZaiModel ? { zaiModel: migratedZaiModel } : {})
    }));
    if (d.geminiModel || d.model) setCfgGeminiModel(d.geminiModel || d.model);
    if (d.deepseekApiUrl) setCfgDeepseekUrl(d.deepseekApiUrl);
    if (d.deepseekModel) setCfgDeepseekModel(d.deepseekModel);
    if (d.nvidiaApiUrl) setCfgNvidiaUrl(d.nvidiaApiUrl);
    if (d.nvidiaModel) setCfgNvidiaModel(d.nvidiaModel);
    if (d.zaiApiUrl) setCfgZaiUrl(d.zaiApiUrl);
    if (migratedZaiModel) setCfgZaiModel(migratedZaiModel);
    if (d.mode) setCfgMode(d.mode);
  }

  // Each feed settles independently. A slow health probe cannot hold the
  // journal hostage, and a new save invalidates any older read of that feed.
  const revisions = useRef({ journal: 0, config: 0, edge: 0 });
  const [feedErrors, setFeedErrors] = useState({});
  const journalFetchedAt = useRef(0);

  function acceptJournal(data) {
    revisions.current.journal++;
    journalFetchedAt.current = Date.now();
    setJournalData(data);
    setLoadingJournal(false);
    setFeedErrors(prev => ({ ...prev, journal: false }));
  }

  async function refreshFeed(feed) {
    if (demoMode || !onRunDeskAction) return;
    const ticket = ++revisions.current[feed];
    const current = () => ticket === revisions.current[feed];
    if (feed === "journal") setLoadingJournal(true);
    try {
      if (feed === "edge") {
        const health = await checkEdgeProxyHealth(IDX_EDGE_WORKER_URL);
        if (current()) setEdgeHealth(health);
        return;
      }
      const action = feed === "journal" ? "td_get_journal" : "td_get_config";
      const res = await onRunDeskAction({ action });
      if (!current()) return;
      if (!res?.data || (feed === "journal" && !Array.isArray(res.data.rows))) {
        throw new Error("Respons tidak lengkap");
      }
      if (feed === "journal") acceptJournal(res.data);
      else {
        hydrateConfigFields(res.data);
        setFeedErrors(prev => ({ ...prev, config: false }));
      }
    } catch {
      if (current() && feed !== "edge") setFeedErrors(prev => ({ ...prev, [feed]: true }));
    } finally {
      if (feed === "journal" && current()) setLoadingJournal(false);
    }
  }

  useEffect(() => {
    for (const feed of ["journal", "config", "edge"]) refreshFeed(feed);
    return () => {
      for (const feed of Object.keys(revisions.current)) revisions.current[feed]++;
    };
  }, []);

  function blockDemoDeskAction() {
    if (!demoMode) return false;
    if (showToast) {
      showToast(
        "Mode Demo: Koneksi API AI & IDX Trading Desk dinonaktifkan agar kuota API Anda aman.",
        "info"
      );
    }
    return true;
  }

  async function handleSaveConfig(e) {
    e.preventDefault();
    if (blockDemoDeskAction() || !onRunDeskAction) return;
    revisions.current.config++;
    setSavingCfg(true);
    try {
      const res = await onRunDeskAction({
        action: "td_save_config",
        deepseekKey: cfgDeepseekKey.trim(),
        deepseekApiUrl: cfgDeepseekUrl.trim(),
        deepseekModel: cfgDeepseekModel.trim() || "deepseek-chat",
        nvidiaKey: cfgNvidiaKey.trim(),
        nvidiaApiUrl: cfgNvidiaUrl.trim(),
        nvidiaModel: cfgNvidiaModel.trim() || "nvidia/nemotron-3-ultra-550b-a55b",
        geminiKey: cfgGeminiKey.trim(),
        geminiModel: cfgGeminiModel.trim() || "gemini-helium",
        zaiKey: cfgZaiKey.trim(),
        zaiApiUrl: cfgZaiUrl.trim(),
        zaiModel: cfgZaiModel.trim() || "openrouter/free",
        mode: cfgMode
      });
      const savedNewKey = Boolean(
        cfgDeepseekKey.trim() || cfgNvidiaKey.trim() || cfgGeminiKey.trim() || cfgZaiKey.trim()
      );
      if (res?.data) {
        revisions.current.config++;
        hydrateConfigFields(res.data);
        setFeedErrors(prev => ({ ...prev, config: false }));
      }
      setCfgDeepseekKey("");
      setCfgNvidiaKey("");
      setCfgGeminiKey("");
      setCfgZaiKey("");
      if (savedNewKey && edgeHealth?.ok && !preferGasProxy) {
        updatePreferGasProxy(true);
      }
      setCfgOpen(false);
      if (showToast) {
        showToast(
          savedNewKey && edgeHealth?.ok && !preferGasProxy
            ? "Pengaturan tersimpan & Trading Desk dialihkan ke Apps Script Langsung agar key baru langsung dipakai."
            : res?.message || "Pengaturan Quad-Brain tersimpan.",
          "success"
        );
      }
    } catch (err) {
      if (showToast) showToast(err.message || "Gagal menyimpan pengaturan.", "error");
    } finally {
      setSavingCfg(false);
    }
  }

  async function handleTestModels() {
    if (blockDemoDeskAction() || !onRunDeskAction) return;
    setTestingModels(true);
    setTestResults(null);
    try {
      const res = await onRunDeskAction({
        action: "td_test_models",
        deepseekKey: cfgDeepseekKey.trim(),
        deepseekApiUrl: cfgDeepseekUrl.trim(),
        deepseekModel: cfgDeepseekModel.trim() || "deepseek-chat",
        nvidiaKey: cfgNvidiaKey.trim(),
        nvidiaApiUrl: cfgNvidiaUrl.trim(),
        nvidiaModel: cfgNvidiaModel.trim() || "nvidia/nemotron-3-ultra-550b-a55b",
        geminiKey: cfgGeminiKey.trim(),
        geminiModel: cfgGeminiModel.trim() || "gemini-helium",
        zaiKey: cfgZaiKey.trim(),
        zaiApiUrl: cfgZaiUrl.trim(),
        zaiModel: cfgZaiModel.trim() || "openrouter/free"
      });
      if (res?.data) {
        setTestResults(res.data);
        const okCount = (res.data.results || []).filter((r) => r.ok).length;
        if (showToast) {
          showToast(
            okCount > 0
              ? "Tes selesai: " + okCount + " koneksi model aktif."
              : "Tes selesai: belum ada model yang merespons OK — lihat detail error.",
            okCount > 0 ? "success" : "error"
          );
        }
      }
    } catch (err) {
      if (showToast) showToast(err.message || "Gagal menguji koneksi model.", "error");
    } finally {
      setTestingModels(false);
    }
  }

  async function handleResolveJournal() {
    if (blockDemoDeskAction() || !onRunDeskAction) return;
    setResolvingJournal(true);
    try {
      const res = await onRunDeskAction({ action: "td_resolve_journal" });
      if (res?.data) acceptJournal(res.data);
      if (showToast) showToast(res?.message || "Auto-Resolve jurnal selesai.", "success");
    } catch (err) {
      if (showToast) showToast(err.message || "Gagal auto-resolve jurnal.", "error");
    } finally {
      setResolvingJournal(false);
    }
  }

  async function handleRunPortfolioAudit() {
    if (blockDemoDeskAction() || !onRunDeskAction) return;
    const validHoldings = (stockHoldings || [])
      .filter((h) => Number(h.qty) > 0 && Number(h.market_value) > 0)
      .map((h) => ({
        symbol: String(h.symbol || "").toUpperCase(),
        qty: Number(h.qty) || 0,
        lots: Math.floor((Number(h.qty) || 0) / 100),
        avg_price: Number(h.avg_price) || 0,
        market_value: Number(h.market_value) || 0,
        unrealized_pct: Number(h.unrealized_pct) || 0
      }));
    if (!validHoldings.length) {
      if (showToast) showToast("Belum ada saham aktif di portofolio untuk diaudit.", "info");
      return;
    }
    setLoadingParity(true);
    try {
      const res = await onRunDeskAction({
        action: "td_portfolio_audit",
        holdings: validHoldings,
        capital: capitalNum || totalTradingEquity
      });
      if (res?.data) setParityData(res.data);
      if (showToast) showToast("Audit Risk Parity portofolio selesai.", "success");
    } catch (err) {
      if (showToast) showToast(err.message || "Gagal menjalankan Audit Portofolio.", "error");
    } finally {
      setLoadingParity(false);
    }
  }

  async function handleRunWatchlistScan(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (blockDemoDeskAction() || !onRunDeskAction) return;
    const list = String(watchlistInput || "")
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z]{4}$/.test(s.replace(/\.JK$/, "")));
    if (!list.length) {
      if (showToast) showToast("Masukkan minimal 1 kode emiten 4 huruf (misal BBCA, BBRI).", "error");
      return;
    }
    try {
      window.localStorage.setItem(WATCHLIST_STORAGE_KEYS[radarBasket], list.slice(0, 20).join(", "));
    } catch (_) {}
    setLoadingScreener(true);
    try {
      const res = await onRunDeskAction({
        action: "td_scan_watchlist",
        radar_mode: radarBasket,
        symbols: list.slice(0, 20)
      });
      if (res?.data) setScreenerData(res.data);
      if (showToast) {
        showToast(
          (radarBasket === "pbsa" ? "Next PBSA Radar" : "Core Watchlist") +
            " selesai memindai " +
            (res?.data?.scanned || list.length) +
            " emiten IDX.",
          "success"
        );
      }
    } catch (err) {
      if (showToast) showToast(err.message || "Gagal menjalankan Watchlist Screener.", "error");
    } finally {
      setLoadingScreener(false);
    }
  }

  function selectSymbol(ticker) {
    if (running || savingJournal) return;
    // A verdict, price or journal payload must never migrate to another ticker.
    if (!ticker.trim() || normalizeIdxTicker(ticker).base !== symInfo.base) {
      setMarketData(null);
      setJudge(null);
      setJudgeMeta(null);
      setPlan(null);
      setPlanMeta(null);
      setStepLabel("");
      setResultTab("exec");
    }
    setSymbolInput(ticker);
  }

  function handleJumpToDesk(ticker) {
    if (running || savingJournal) return;
    selectSymbol(ticker);
    setActiveView("desk");
    if (showToast) {
      showToast(
        ticker + " dimuat ke Analisis Desk — klik Jalankan Desk / Audit Posisi untuk lanjut.",
        "info"
      );
    }
  }

  async function handleRunDesk(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (blockDemoDeskAction()) return;
    if (!onRunDeskAction) {
      if (showToast) showToast("Koneksi backend IDX Desk belum tersedia.", "error");
      return;
    }

    if (running || savingJournal) return;
    if (!/[A-Z0-9]/i.test(symbolInput.trim().replace(/^IDX:/i, "").replace(/\.JK$/i, ""))) {
      showToast?.("Gunakan kode emiten IDX, misalnya BBCA.", "error");
      return;
    }
    const activeSym = normalizeIdxTicker(symbolInput);
    const activeCap = Math.max(100_000, Number(capitalInput) || totalTradingEquity);
    const activeMode =
      analysisMode === "audit_position" && existingHolding ? "audit_position" : "new_trade";

    setSymbolInput(activeSym.base);
    setRunAnalysisMode(activeMode);
    setRunning(true);
    setMarketData(null);
    setResultTab("exec");
    setShowFullAiDetail(false);
    setPlan(null);
    setPlanMeta(null);
    setJudge(null);
    setJudgeMeta(null);

    try {
      setStepLabel("1/3 Data .JK, fundamental, regime IHSG, berita RSS & 4-strategi backtest...");
      const mRes = await onRunDeskAction({
        action: "td_market_data",
        symbol: activeSym.base
      });
      const mData = mRes?.data || null;
      if (!mData || !mData.metrics) {
        throw new Error("Data harga Yahoo Finance untuk " + activeSym.jkTicker + " gagal dimuat.");
      }
      setMarketData(mData);

      let existingPosPayload = null;
      if (existingHolding) {
        const shares = Math.round(Number(existingHolding.qty) || 0);
        const avgPx = Math.round(Number(existingHolding.avg_price) || 0);
        const livePx = Number(mData.metrics.last_close) || Number(existingHolding.last_price) || 0;
        const cost = shares * avgPx;
        const mktVal = shares * livePx;
        const pnlRp = mktVal - cost;
        const pnlPct = cost > 0 ? Number(((pnlRp / cost) * 100).toFixed(2)) : 0;
        existingPosPayload = {
          symbol: activeSym.base,
          lots: Math.floor(shares / 100),
          shares,
          avg_price: avgPx,
          live_price: livePx,
          market_value: Math.round(mktVal),
          unrealized_rp: Math.round(pnlRp),
          unrealized_pct: pnlPct,
          weight_pct_equity: activeCap > 0 ? Number(((mktVal / activeCap) * 100).toFixed(2)) : 0
        };
      }

      const portfolioContextPayload = {
        portfolio_period: latestPeriodLabel || "Terkini",
        cash_rdn: cashRdnValue,
        saldo_bca: Math.max(0, Math.round(Number(cashPosition?.saldo_bca) || 0)),
        total_equity: activeCap,
        stock_count: portfolioConcentration.stockCount,
        top3_pct: portfolioConcentration.top3Pct,
        defensive_pct: portfolioConcentration.defensivePct,
        existing_holding: existingPosPayload
      };

      const BRAIN_ORDER = ["gemini", "deepseek", "nvidia", "zai"];
      const BRAIN_LABELS = { gemini: "Gemini", deepseek: "DeepSeek", nvidia: "NVIDIA", zai: "Qwen" };
      const isTransientDeskErr = (err) => {
        const txt = String(err?.message || "");
        if (/API Key|GEMINI_API_KEY|Belum ada API Key/i.test(txt)) return false;
        return /fetch|timeout|network|500|502|503|504|429|UNAVAILABLE|Semua AI gagal|JSON/i.test(txt);
      };

      const runDeskStageWithRetry = async (reqPayload, retryLabel) => {
        try {
          return await onRunDeskAction(reqPayload);
        } catch (stageErr) {
          if (!isTransientDeskErr(stageErr)) throw stageErr;
          setStepLabel(retryLabel);
          return await onRunDeskAction(reqPayload);
        }
      };

      // Jalankan semua agen secara paralel (jeda mikro 120ms agar GAS stabil); begitu 2 agen cepat selesai,
      // beri tenggang 4.5 detik untuk agen lambat. Jika baru <2 agen yang berhasil, tunggu & retry 1 gelombang
      // agen non-billing agar minimal 2 AI ikut saling cross-check.
      const formatFallbackErr = (msg) => {
        const s = String(msg || "Gagal dihubungi.");
        if (/more credits,\s*or fewer max_tokens/i.test(s)) {
          const affMatch = s.match(/can only afford\s+(\d+)/i);
          const affNote = affMatch ? ` (saldo cukup ${affMatch[1]} token)` : "";
          return `OpenRouter menolak limit 131072 token${affNote}. Update worker/idx-ai-proxy.js di Cloudflare, ganti ke model :free, atau alihkan ke Apps Script / NVIDIA NIM Direct.`;
        }
        return s;
      };

      const runQuorumWave = (brains, makePayload, onBrainUpdate, opts = {}) =>
        new Promise((resolve) => {
          const targetQuorum = Math.min(opts.quorumMin ?? 2, opts.totalMax ?? brains.length);
          const existingOk = opts.existingOk ?? 0;
          const GRACE_AFTER_QUORUM_MS = opts.graceMs ?? 4500;
          const SINGLE_WAIT_MS = opts.singleWaitMs ?? 35000;
          const HARD_WAIT_MS = opts.hardWaitMs ?? 45000;
          const STAGGER_MS = opts.staggerMs ?? 120;

          const waveController = typeof AbortController !== "undefined" ? new AbortController() : null;
          const map = new Map();
          const timers = [];
          let okCount = existingOk;
          let settledCount = 0;
          let done = false;
          let graceTimer = null;
          let singleTimer = null;
          let hardTimer = null;

          const clearTimers = () => {
            if (graceTimer) clearTimeout(graceTimer);
            if (singleTimer) clearTimeout(singleTimer);
            if (hardTimer) clearTimeout(hardTimer);
            timers.forEach((t) => clearTimeout(t));
            graceTimer = null;
            singleTimer = null;
            hardTimer = null;
          };

          const finish = () => {
            if (done) return;
            done = true;
            clearTimers();
            if (waveController && !waveController.signal.aborted) {
              try {
                waveController.abort();
              } catch {
                /* ignore */
              }
            }
            const entries = brains.map((brain) => {
              if (map.has(brain)) return map.get(brain);
              return {
                brain,
                label: BRAIN_LABELS[brain] || brain,
                model: "",
                ok: false,
                isTimeout: true,
                isQuota: false,
                isBilling: false,
                error:
                  okCount >= targetQuorum
                    ? "Lambat (> 4.5s setelah 2 agen siap) — dilewati"
                    : "Timeout menunggu respons"
              };
            });
            resolve(entries);
          };

          hardTimer = setTimeout(finish, HARD_WAIT_MS);

          brains.forEach((brain, idx) => {
            const label = BRAIN_LABELS[brain] || brain;
            const launch = () => {
              if (done) return;
              Promise.resolve()
                .then(() => makePayload(brain, waveController?.signal))
                .then((res) => ({ ok: true, res }))
                .catch((err) => ({ ok: false, err }))
                .then((outcome) => {
                  if (done) return;
                  settledCount += 1;
                  let entry;
                  if (outcome.ok) {
                    entry = {
                      brain,
                      label,
                      ok: true,
                      resData: outcome.res?.data || null
                    };
                    okCount += 1;
                  } else {
                    const errMsg = formatFallbackErr(outcome.err?.message || "Gagal dihubungi.");
                    entry = {
                      brain,
                      label,
                      model: "",
                      ok: false,
                      isQuota: /\b429\b|quota|rate\s*limit/i.test(errMsg),
                      isBilling: /\b402\b|billing/i.test(errMsg),
                      error: errMsg
                    };
                  }
                  map.set(brain, entry);
                  if (onBrainUpdate) onBrainUpdate(Array.from(map.values()));

                  if (settledCount >= brains.length) {
                    finish();
                    return;
                  }
                  if (okCount >= targetQuorum && !graceTimer) {
                    if (singleTimer) {
                      clearTimeout(singleTimer);
                      singleTimer = null;
                    }
                    graceTimer = setTimeout(finish, GRACE_AFTER_QUORUM_MS);
                  } else if (okCount === 1 && !singleTimer) {
                    singleTimer = setTimeout(finish, SINGLE_WAIT_MS);
                  }
                });
            };
            if (idx === 0 || STAGGER_MS <= 0) {
              launch();
            } else {
              timers.push(setTimeout(launch, idx * STAGGER_MS));
            }
          });
        });

      const runFastQuorumBrains = async (brains, makePayload, onBrainUpdate, stageTag) => {
        const wave1 = await runQuorumWave(brains, makePayload, onBrainUpdate, {
          quorumMin: Math.min(2, brains.length),
          totalMax: brains.length,
          existingOk: 0,
          graceMs: 4500,
          singleWaitMs: 35000,
          hardWaitMs: 45000,
          staggerMs: 120
        });
        const ok1 = wave1.filter((e) => e.ok);
        if (ok1.length >= Math.min(2, brains.length)) return wave1;

        const retryTargets = wave1
          .filter((e) => !e.ok && !e.isBilling)
          .map((e) => e.brain);
        if (!retryTargets.length) return wave1;

        setStepLabel(
          ok1.length === 1
            ? `${stageTag} Baru ${ok1[0].label} yang merespons — mencoba ulang ${retryTargets.map((b) => BRAIN_LABELS[b]).join(", ")} agar minimal 2 AI cross-check...`
            : `${stageTag} Mencoba ulang ${retryTargets.map((b) => BRAIN_LABELS[b]).join(", ")}...`
        );

        const merged = new Map(wave1.map((e) => [e.brain, e]));
        const emitMerged = (partial) => {
          partial.forEach((e) => merged.set(e.brain, e));
          if (onBrainUpdate) onBrainUpdate(Array.from(merged.values()));
        };

        const wave2 = await runQuorumWave(retryTargets, makePayload, emitMerged, {
          quorumMin: Math.min(2, brains.length),
          totalMax: brains.length,
          existingOk: ok1.length,
          graceMs: 3500,
          singleWaitMs: 25000,
          hardWaitMs: 28000,
          staggerMs: 150
        });
        wave2.forEach((e) => merged.set(e.brain, e));
        return brains.map((b) => merged.get(b));
      };

      const isPanelMode = cfgMode === "quad" || cfgMode === "triple";
      const liveEdge =
        preferGasProxy || demoMode
          ? null
          : edgeHealth || (await checkEdgeProxyHealth(IDX_EDGE_WORKER_URL));
      if (!preferGasProxy && !edgeHealth && liveEdge) setEdgeHealth(liveEdge);
      const edgeReady = Boolean(
        !preferGasProxy && !demoMode && apiPassword && liveEdge?.ok && liveEdge?.authConfigured
      );
      const isGasBrainConfigured = (id) => {
        if (id === "gemini") return Boolean(cfgState?.geminiConfigured);
        if (id === "deepseek") return Boolean(cfgState?.deepseekConfigured);
        if (id === "nvidia") return Boolean(cfgState?.nvidiaConfigured);
        if (id === "zai") return Boolean(cfgState?.zaiConfigured);
        return false;
      };
      const configuredBrains = BRAIN_ORDER.filter((id) => {
        if (edgeReady && liveEdge?.configured?.[id]) return true;
        return isGasBrainConfigured(id);
      });
      const useFastParallel = isPanelMode && configuredBrains.length >= 2;

      const runEdgeOrGasBrain = async (stage, brain, gasPayload, signal) => {
        if (edgeReady && liveEdge?.configured?.[brain]) {
          try {
            const built =
              stage === "strategist"
                ? buildStrategistPromptAndSchema({
                    symbol: activeSym.base,
                    marketData: mData,
                    analysisMode: activeMode,
                    existingPosition: activeMode === "audit_position" ? existingPosPayload : null,
                    portfolioContext: portfolioContextPayload,
                    personalProfile
                  })
                : buildJudgePromptAndSchema({
                    symbol: activeSym.base,
                    marketData: mData,
                    plan: gasPayload.plan,
                    strategistViews: gasPayload.strategistViews,
                    capital: activeCap,
                    analysisMode: activeMode,
                    existingPosition: activeMode === "audit_position" ? existingPosPayload : null,
                    portfolioContext: portfolioContextPayload,
                    personalProfile,
                    brainId: brain,
                    riskProfile
                  });
            const edgeRes = await callEdgeBrain({
              workerUrl: IDX_EDGE_WORKER_URL,
              password: apiPassword,
              brain,
              prompt: built.prompt,
              schema: built.schema,
              temperature: stage === "strategist" ? 0.3 : 0.2,
              maxTokens: 2600,
              signal
            });
            return {
              data:
                stage === "strategist"
                  ? { strategistViews: [buildStrategistView(edgeRes)] }
                  : {
                      judgeViews: [
                        {
                          brain: edgeRes.brain,
                          label: edgeRes.label,
                          model: edgeRes.model,
                          ok: true,
                          latencyMs: edgeRes.latencyMs || 0,
                          isQuota: false,
                          isBilling: false,
                          error: "",
                          judge: edgeRes.data
                        }
                      ]
                    }
            };
          } catch (edgeErr) {
            if (signal?.aborted || edgeErr?.name === "AbortError") {
              throw edgeErr;
            }
            const errTxt = String(edgeErr?.message || "");
            const canTryGasFallback =
              edgeErr?.edgeFallback ||
              /Failed to fetch|NetworkError/i.test(errTxt) ||
              (isGasBrainConfigured(brain) &&
                /\b(?:401|402|403|404)\b|more credits|fewer max_tokens|billing/i.test(errTxt));
            if (!canTryGasFallback) {
              throw edgeErr;
            }
          }
        }
        return onRunDeskAction({ ...gasPayload, onlyBrain: brain });
      };

      setStepLabel(
        useFastParallel
          ? `2/3 Menjalankan ${configuredBrains.length} AI paralel${edgeReady ? " via Edge Proxy" : preferGasProxy ? " via Apps Script" : ""} (cepat lanjut begitu 2 siap)...`
          : isPanelMode
          ? activeMode === "audit_position"
            ? "2/3 Dewan Strategist (4 AI) mengaudit posisi..."
            : "2/3 Dewan Strategist (4 AI) menyusun klaim bernomor..."
          : activeMode === "audit_position"
          ? "2/3 Otak 1 — Strategist mengaudit posisi & berita emiten..."
          : "2/3 Otak 1 — Strategist menyusun tesis (+ berita & auto-fallback)..."
      );

      let planObj = null;
      let strategistViews = [];
      let strategistErrMsg = "";
      let sRes = null;
      const billingBlockedBrains = new Set();

      if (useFastParallel) {
        const stratBasePayload = {
          action: "td_strategist",
          symbol: activeSym.base,
          marketData: mData,
          analysisMode: activeMode,
          existingPosition: activeMode === "audit_position" ? existingPosPayload : null,
          portfolioContext: portfolioContextPayload,
          personalProfile,
          mode: cfgMode
        };
        const toStratView = (entry) => {
          if (entry.ok && entry.resData?.strategistViews?.[0]) {
            return entry.resData.strategistViews[0];
          }
          return {
            brain: entry.brain,
            label: entry.label,
            model: entry.model || "",
            ok: false,
            isQuota: Boolean(entry.isQuota),
            isBilling: Boolean(entry.isBilling),
            error: entry.error || "Gagal dihubungi.",
            plan: null,
            claims: []
          };
        };

        const rawStratEntries = await runFastQuorumBrains(
          configuredBrains,
          (brain, signal) => runEdgeOrGasBrain("strategist", brain, stratBasePayload, signal),
          (partial) => {
            const views = partial.map(toStratView);
            const okLabels = views.filter((v) => v.ok).map((v) => v.label);
            if (okLabels.length) {
              setStepLabel(
                okLabels.length >= 2
                  ? `2/3 ${okLabels.join(" & ")} siap — menunggu sebentar agen lain lalu lanjut cross-check...`
                  : `2/3 ${okLabels.join(" & ")} selesai — menunggu minimal 1 agen lagi agar bisa cross-check...`
              );
            }
            setPlanMeta({
              provider: views.filter((v) => v.ok).map((v) => v.brain).join("+"),
              model: views.filter((v) => v.ok).map((v) => `${v.label}: ${v.model}`).join(" | "),
              usedSearch: false,
              fallbackUsed: views.some((v) => !v.ok),
              activeBrains: views.filter((v) => v.ok).map((v) => ({ brain: v.brain, label: v.label, model: v.model })),
              skippedBrains: views.filter((v) => !v.ok),
              strategistViews: views,
              geminiQuotaExhausted: false,
              geminiSkipReason: "",
              attemptedErrors: views.filter((v) => !v.ok).map((v) => `${v.label}: ${v.error}`)
            });
          },
          "2/3"
        );

        strategistViews = rawStratEntries.map(toStratView);
        strategistViews.forEach((sv) => {
          if (sv.isBilling) billingBlockedBrains.add(sv.brain);
        });
        const okStratViews = strategistViews.filter((sv) => sv.ok && sv.plan);
        const skippedStratViews = strategistViews.filter((sv) => !sv.ok);

        if (okStratViews.length > 0) {
          const longVotes = okStratViews.filter(
            (sv) => String(sv.plan.direction || "").toLowerCase() === "long"
          ).length;
          const mergedRisks = [];
          const seenRisk = new Set();
          okStratViews.forEach((sv) => {
            (Array.isArray(sv.plan.key_risks) ? sv.plan.key_risks : []).forEach((k) => {
              const t = String(k || "").trim();
              if (t && !seenRisk.has(t.toLowerCase()) && mergedRisks.length < 5) {
                seenRisk.add(t.toLowerCase());
                mergedRisks.push(t);
              }
            });
          });
          planObj = {
            ...okStratViews[0].plan,
            direction: longVotes >= Math.ceil(okStratViews.length / 2) ? "long" : "neutral",
            key_risks: mergedRisks
          };
          setPlan(planObj);
          setPlanMeta({
            provider: okStratViews.map((v) => v.brain).join("+"),
            model: okStratViews.map((v) => `${v.label}: ${v.model}`).join(" | "),
            usedSearch: false,
            fallbackUsed: skippedStratViews.length > 0,
            activeBrains: okStratViews.map((v) => ({ brain: v.brain, label: v.label, model: v.model })),
            skippedBrains: skippedStratViews,
            strategistViews,
            geminiQuotaExhausted: false,
            geminiSkipReason: "",
            attemptedErrors: skippedStratViews.map((s) =>
              `${s.label}${s.model ? ` (${s.model})` : ""}: ${s.error}`
            )
          });
        } else {
          strategistErrMsg = "Semua agen lambat/gagal di Ronde 1.";
          setPlanMeta({
            provider: "",
            model: "",
            usedSearch: false,
            fallbackUsed: true,
            activeBrains: [],
            skippedBrains: skippedStratViews,
            strategistViews,
            geminiQuotaExhausted: false,
            geminiSkipReason: "",
            attemptedErrors: skippedStratViews.map((s) => `${s.label}: ${s.error}`)
          });
        }
      } else {
        try {
          sRes = await runDeskStageWithRetry(
            {
              action: "td_strategist",
              symbol: activeSym.base,
              marketData: mData,
              analysisMode: activeMode,
              existingPosition: activeMode === "audit_position" ? existingPosPayload : null,
              portfolioContext: portfolioContextPayload,
              personalProfile,
              mode: cfgMode
            },
            "2/3 Koneksi AI tersendat — mengulang Strategist dengan model yang tersedia..."
          );
          planObj = sRes?.data?.plan || null;
          strategistViews = Array.isArray(sRes?.data?.strategistViews)
            ? sRes.data.strategistViews
            : [];
          setPlan(planObj);
          setPlanMeta({
            provider: sRes?.data?.provider || "",
            model: sRes?.data?.model || "",
            usedSearch: Boolean(sRes?.data?.usedSearch),
            fallbackUsed: Boolean(sRes?.data?.fallbackUsed),
            activeBrains: Array.isArray(sRes?.data?.activeBrains) ? sRes.data.activeBrains : [],
            skippedBrains: Array.isArray(sRes?.data?.skippedBrains) ? sRes.data.skippedBrains : [],
            strategistViews,
            geminiQuotaExhausted: Boolean(sRes?.data?.geminiQuotaExhausted),
            geminiSkipReason: sRes?.data?.geminiSkipReason || "",
            attemptedErrors: Array.isArray(sRes?.data?.attemptedErrors) ? sRes.data.attemptedErrors : []
          });
        } catch (stratErr) {
          if (!isTransientDeskErr(stratErr)) throw stratErr;
          strategistErrMsg = stratErr?.message || "Strategist gagal dihubungi.";
          setPlanMeta({
            provider: "",
            model: "",
            usedSearch: false,
            fallbackUsed: true,
            activeBrains: [],
            skippedBrains: [],
            strategistViews: [],
            geminiQuotaExhausted: false,
            geminiSkipReason: "",
            attemptedErrors: [`Strategist dilewati: ${strategistErrMsg}`]
          });
        }
      }

      const judgeBrains = useFastParallel
        ? configuredBrains.filter((b) => !billingBlockedBrains.has(b))
        : [];

      setStepLabel(
        useFastParallel
          ? `3/3 Cross-Check paralel (${judgeBrains.map((b) => BRAIN_LABELS[b]).join(", ")}) — lanjut begitu 2 siap...`
          : strategistErrMsg
          ? "3/3 Strategist dilewati, melanjutkan Komite dengan model yang tersedia..."
          : isPanelMode
          ? activeMode === "audit_position"
            ? "3/3 Cross-Check Silang Poin-per-Poin & voting audit posisi..."
            : "3/3 Cross-Check Silang Poin-per-Poin & voting final..."
          : activeMode === "audit_position"
          ? "3/3 Otak 2 — Komite memutuskan HOLD / AVG DOWN / TRIM / EXIT..."
          : "3/3 Otak 2 — Komite & Final Judge menguji tesis (+ auto-fallback)..."
      );

      let jRes = null;
      let judgeErrMsg = "";
      try {
        const judgePayload = {
          action: "td_committee_judge",
          symbol: activeSym.base,
          marketData: mData,
          plan: planObj,
          strategistViews,
          geminiQuotaExhausted:
            useFastParallel || strategistErrMsg
              ? false
              : Boolean(sRes?.data?.geminiQuotaExhausted),
          geminiSkipReason:
            useFastParallel || strategistErrMsg ? "" : sRes?.data?.geminiSkipReason || "",
          capital: activeCap,
          analysisMode: activeMode,
          existingPosition: activeMode === "audit_position" ? existingPosPayload : null,
          portfolioContext: portfolioContextPayload,
          personalProfile,
          mode: cfgMode
        };

        if (useFastParallel && judgeBrains.length >= 2) {
          const toJudgeView = (entry) => {
            if (entry.ok && entry.resData?.judgeViews?.[0]) {
              return entry.resData.judgeViews[0];
            }
            return {
              brain: entry.brain,
              label: entry.label,
              model: entry.model || "",
              ok: false,
              latencyMs: 0,
              isQuota: Boolean(entry.isQuota),
              isBilling: Boolean(entry.isBilling),
              error: entry.error || "Gagal dihubungi.",
              judge: null
            };
          };

          const rawJudgeEntries = await runFastQuorumBrains(
            judgeBrains,
            (brain, signal) => runEdgeOrGasBrain("judge", brain, judgePayload, signal),
            (partial) => {
              const views = partial.map(toJudgeView);
              const okLabels = views.filter((v) => v.ok).map((v) => v.label);
              if (okLabels.length) {
                setStepLabel(
                  okLabels.length >= 2
                    ? `3/3 ${okLabels.join(" & ")} selesai cross-check — merangkum konsensus...`
                    : `3/3 ${okLabels.join(" & ")} selesai — menunggu minimal 1 agen lagi agar bisa saling cross-check...`
                );
              }
              setJudgeMeta({
                provider: views.filter((v) => v.ok).map((v) => v.brain).join("+"),
                model: views.filter((v) => v.ok).map((v) => `${v.label}: ${v.model}`).join(" | "),
                fallbackUsed: views.some((v) => !v.ok),
                activeBrains: views.filter((v) => v.ok).map((v) => ({ brain: v.brain, label: v.label, model: v.model })),
                skippedBrains: views.filter((v) => !v.ok),
                judgeViews: views,
                crossCheck: null,
                attemptedErrors: views.filter((v) => !v.ok).map((v) => `${v.label}: ${v.error}`)
              });
            },
            "3/3"
          );

          const collectedJudgeViews = rawJudgeEntries.map(toJudgeView);
          const okCount = collectedJudgeViews.filter((v) => v.ok && v.judge).length;
          if (okCount === 0) {
            throw new Error("Semua agen Komite AI gagal atau terlalu lambat.");
          }
          const isAuditRun =
            activeMode === "audit_position" &&
            existingPosPayload &&
            Number(existingPosPayload.shares) > 0;
          jRes = {
            data: aggregateJudgeViewsLocal(
              collectedJudgeViews,
              isAuditRun,
              mData.metrics,
              strategistViews,
              riskProfile
            )
          };
        } else {
          try {
            jRes = await onRunDeskAction(judgePayload);
          } catch (firstJudgeErr) {
            if (!isTransientDeskErr(firstJudgeErr)) throw firstJudgeErr;
            setStepLabel("3/3 Mengulang Komite dengan model yang tersedia (helium → hydrogen)...");
            jRes = await onRunDeskAction({
              ...judgePayload,
              geminiQuotaExhausted: false,
              geminiSkipReason: ""
            });
          }
        }
        setJudge(jRes?.data?.judge || null);
        setJudgeMeta({
          provider: jRes?.data?.provider || "",
          model: jRes?.data?.model || "",
          fallbackUsed: Boolean(jRes?.data?.fallbackUsed || strategistErrMsg),
          activeBrains: Array.isArray(jRes?.data?.activeBrains) ? jRes.data.activeBrains : [],
          skippedBrains: Array.isArray(jRes?.data?.skippedBrains) ? jRes.data.skippedBrains : [],
          judgeViews: Array.isArray(jRes?.data?.judgeViews) ? jRes.data.judgeViews : [],
          crossCheck: jRes?.data?.crossCheck || null,
          attemptedErrors: Array.isArray(jRes?.data?.attemptedErrors) ? jRes.data.attemptedErrors : []
        });
      } catch (judgeErr) {
        if (!planObj) throw judgeErr;
        judgeErrMsg = judgeErr?.message || "Komite AI gagal dihubungi.";
        setJudgeMeta({
          provider: "",
          model: "",
          fallbackUsed: true,
          activeBrains: [],
          skippedBrains: [],
          judgeViews: [],
          crossCheck: null,
          attemptedErrors: [`Komite AI dilewati: ${judgeErrMsg}`]
        });
      }

      if (judgeErrMsg) {
        setStepLabel("Selesai sebagian (Komite AI sedang tidak terjangkau)");
        if (showToast) {
          showToast(
            `Ronde 1 ${activeSym.tvSymbol} tetap tampil; Komite AI gagal dihubungi.`,
            "warning"
          );
        }
      } else if (strategistErrMsg) {
        setStepLabel("Selesai (dilanjutkan langsung ke Komite AI)");
        if (showToast) {
          showToast(
            `Strategist gagal, analisis ${activeSym.tvSymbol} tetap dilanjutkan oleh Komite AI.`,
            "warning"
          );
        }
      } else {
        const activeJudgeCount = Array.isArray(jRes?.data?.activeBrains)
          ? jRes.data.activeBrains.length
          : 0;
        const limitedPanel = useFastParallel && activeJudgeCount === 1;
        setStepLabel(
          limitedPanel
            ? "Selesai (hanya 1 AI merespons — cek Catatan AI Fallback)"
            : "Selesai"
        );
        if (showToast) {
          showToast(
            limitedPanel
              ? `${activeSym.tvSymbol} selesai, tapi baru 1 AI yang merespons setelah retry. Cek Catatan AI Fallback.`
              : (activeMode === "audit_position" ? "Audit posisi " : "Analisis IDX Desk ") +
                  activeSym.tvSymbol +
                  " selesai.",
            limitedPanel ? "info" : "success"
          );
        }
      }
    } catch (err) {
      setStepLabel("");
      const msg = err?.message || "Gagal menjalankan IDX Desk.";
      if (/API Key|GEMINI_API_KEY/i.test(msg)) {
        setCfgOpen(true);
      }
      if (showToast) showToast(msg, "error");
    } finally {
      setRunning(false);
    }
  }

  // --- NEW TRADE EVALUATION ---
  const sizing = useMemo(() => {
    if (runAnalysisMode !== "new_trade" || !judge || !marketData?.metrics) return null;
    return computeIdxSizing({
      verdict: judge,
      metrics: marketData.metrics,
      capital: capitalNum,
      existingPositionRp: existingHoldingRp,
      cashRdn: cashRdnValue,
      riskProfile
    });
  }, [runAnalysisMode, judge, marketData, capitalNum, existingHoldingRp, cashRdnValue, riskProfile]);

  const lawsEval = useMemo(() => {
    if (runAnalysisMode !== "new_trade" || !judge || !marketData?.metrics) return null;
    return evaluateIdxDeskLaws({
      judgeVerdict: judge,
      strategistPlan: plan || {},
      committeeText: judge?.committee_text || "",
      backtestSummary: marketData.backtest || null,
      metrics: marketData.metrics,
      macro: marketData.macro || null,
      sizing,
      capital: capitalNum,
      journalStats: journalData?.stats || null,
      riskProfile
    });
  }, [runAnalysisMode, judge, marketData, plan, sizing, capitalNum, journalData, riskProfile]);

  // --- EXISTING POSITION AUDIT EVALUATION ---
  const posAudit = useMemo(() => {
    if (runAnalysisMode !== "audit_position" || !judge || !marketData?.metrics || !existingHolding) {
      return null;
    }
    return computeExistingPositionAudit({
      existingHolding,
      verdict: judge,
      metrics: marketData.metrics,
      capital: capitalNum,
      cashRdn: cashRdnValue,
      riskProfile
    });
  }, [runAnalysisMode, judge, marketData, existingHolding, capitalNum, cashRdnValue, riskProfile]);

  const posLawsEval = useMemo(() => {
    if (runAnalysisMode !== "audit_position" || !judge || !marketData?.metrics || !posAudit) {
      return null;
    }
    return evaluatePositionAuditLaws({
      judgeVerdict: judge,
      backtestSummary: marketData.backtest || null,
      metrics: marketData.metrics,
      macro: marketData.macro || null,
      posAudit,
      capital: capitalNum,
      riskProfile
    });
  }, [runAnalysisMode, judge, marketData, posAudit, capitalNum, riskProfile]);

  const finalVerdict = useMemo(() => {
    if (!judge) return null;
    if (runAnalysisMode === "audit_position" && posLawsEval) {
      return posLawsEval.finalAction;
    }
    if (runAnalysisMode === "new_trade" && lawsEval) {
      return combineVerdicts(judge.verdict || "NO-GO", lawsEval.verdict || "NO-GO");
    }
    return null;
  }, [judge, runAnalysisMode, posLawsEval, lawsEval]);

  useEffect(() => {
    if (onVerdictChange) {
      onVerdictChange(finalVerdict ? { symbol: symInfo.base, verdict: finalVerdict } : null);
    }
  }, [finalVerdict, symInfo.base, onVerdictChange]);

  const finalLots = useMemo(() => {
    if (runAnalysisMode === "audit_position") {
      if (!posAudit || !posLawsEval) return 0;
      if (posLawsEval.finalAction.startsWith("ADD")) return posLawsEval.numbers.finalAddLots;
      if (posLawsEval.finalAction === "TRIM") return posLawsEval.numbers.suggestedTrimLots;
      return posAudit.lots;
    }
    if (!finalVerdict || finalVerdict === "NO-GO" || !sizing) return 0;
    return Math.max(0, Math.floor((sizing.lots || 0) * (lawsEval?.factor ?? 1)));
  }, [runAnalysisMode, posAudit, posLawsEval, finalVerdict, sizing, lawsEval]);

  const finalPositionRp = finalLots * 100 * (sizing?.entry || 0);
  const finalRiskRp = finalLots * 100 * (sizing?.riskPerShare || 0);

  // 2-Tranche Stockbit Execution Plan (port of paper.py)
  const execPlan = useMemo(() => {
    if (!judge || !finalVerdict) return null;
    if (runAnalysisMode === "audit_position" && posAudit && posLawsEval) {
      const planEntry =
        finalVerdict === "TRIM" || finalVerdict === "EXIT"
          ? posAudit.lastPrice || posAudit.addPrice
          : posAudit.addPrice;
      return buildIdxExecutionPlan({
        symbol: symInfo.base,
        action: finalVerdict,
        entry: planEntry,
        stop: posAudit.trailingStop,
        target1: posAudit.target1,
        target2: posAudit.target2,
        lots: finalLots,
        avgPrice: posLawsEval.finalAction.startsWith("ADD")
          ? posLawsEval.numbers.finalProjectedAvg
          : posAudit.avgPrice
      });
    }
    if (sizing) {
      return buildIdxExecutionPlan({
        symbol: symInfo.base,
        action: finalVerdict,
        entry: sizing.entry,
        stop: sizing.stop,
        target1: sizing.target1,
        target2: sizing.target2,
        lots: finalLots,
        avgPrice: sizing.entry
      });
    }
    return null;
  }, [judge, finalVerdict, runAnalysisMode, posAudit, posLawsEval, sizing, symInfo.base, finalLots]);

  const humanSummary = useMemo(() => {
    if (!judge || !finalVerdict) return null;
    return buildHumanDeskSummary({
      symbol: symInfo.base,
      analysisMode: runAnalysisMode,
      finalVerdict,
      finalLots,
      finalPositionRp,
      finalRiskRp,
      marketData,
      posAudit,
      posLawsEval,
      sizing,
      lawsEval,
      cashRdnValue,
      capitalNum,
      portfolioConcentration,
      judge,
      plan
    });
  }, [
    judge,
    finalVerdict,
    symInfo.base,
    runAnalysisMode,
    finalLots,
    finalPositionRp,
    finalRiskRp,
    marketData,
    posAudit,
    posLawsEval,
    sizing,
    lawsEval,
    cashRdnValue,
    capitalNum,
    portfolioConcentration,
    plan
  ]);

  const pineCode = useMemo(() => {
    if (!judge || !finalVerdict) return "";
    if (runAnalysisMode === "audit_position" && posAudit) {
      return renderIdxPineScript({
        symbol: symInfo.base,
        side: finalVerdict === "EXIT" ? "none" : "long",
        verdict: finalVerdict,
        avgPrice: posAudit.avgPrice,
        entry: posAudit.addPrice,
        stop: posAudit.trailingStop,
        t1: posAudit.target1,
        t2: posAudit.target2,
        lots: posAudit.lots + (posLawsEval?.numbers?.finalAddLots || 0),
        thesis: judge.avg_down_verdict || judge.thesis || ""
      });
    }
    if (sizing) {
      return renderIdxPineScript({
        symbol: symInfo.base,
        side: judge.decision === "long" ? "long" : "none",
        verdict: finalVerdict,
        avgPrice: existingHolding ? Math.round(Number(existingHolding.avg_price) || 0) : 0,
        entry: sizing.entry,
        stop: sizing.stop,
        t1: sizing.target1,
        t2: sizing.target2,
        lots: finalLots,
        thesis: judge.thesis || plan?.thesis || ""
      });
    }
    return "";
  }, [
    judge,
    finalVerdict,
    runAnalysisMode,
    posAudit,
    posLawsEval,
    sizing,
    symInfo.base,
    existingHolding,
    finalLots,
    plan
  ]);

  async function handleCopyText(text, okMsg) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      if (showToast) showToast(okMsg, "success");
    } catch (_) {
      if (showToast) showToast("Salin manual teks dari kotak tampilan.", "info");
    }
  }

  function handleDownloadPine() {
    if (!pineCode) return;
    const blob = new Blob([pineCode], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "IDX_" + symInfo.base + "_desk.pine";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function handleSaveJournal() {
    if (blockDemoDeskAction() || !onRunDeskAction || !judge || !finalVerdict) return;
    if (savingJournal || running) return;
    setSavingJournal(true);
    try {
      const isAudit = runAnalysisMode === "audit_position" && posAudit && posLawsEval;
      const entryPayload = isAudit
        ? {
            symbol: symInfo.base,
            final_verdict: finalVerdict,
            decision: finalVerdict === "EXIT" ? "exit" : "long",
            entry: posAudit.addPrice,
            stop: posAudit.trailingStop,
            target_1: posAudit.target1,
            target_2: posAudit.target2,
            p_win: judge.p_win || 0,
            lots: posLawsEval.finalAction.startsWith("ADD")
              ? posLawsEval.numbers.finalAddLots
              : posAudit.lots,
            shares:
              (posLawsEval.finalAction.startsWith("ADD")
                ? posLawsEval.numbers.finalAddLots
                : posAudit.lots) * 100,
            position_rp: posLawsEval.finalAction.startsWith("ADD")
              ? posLawsEval.numbers.finalAddValueRp
              : posAudit.liveMarketValue,
            ev_r: posLawsEval.numbers.evR || 0,
            thesis: judge.avg_down_verdict || judge.thesis || ""
          }
        : {
            symbol: symInfo.base,
            final_verdict: finalVerdict,
            decision: judge.decision || "no trade",
            entry: sizing?.entry || 0,
            stop: sizing?.stop || 0,
            target_1: sizing?.target1 || 0,
            target_2: sizing?.target2 || 0,
            p_win: judge.p_win || 0,
            lots: finalLots,
            shares: finalLots * 100,
            position_rp: finalPositionRp,
            ev_r: lawsEval?.numbers?.evR || 0,
            thesis: judge.thesis || plan?.thesis || ""
          };

      const res = await onRunDeskAction({
        action: "td_save_journal",
        entry: entryPayload
      });
      if (res?.data) acceptJournal(res.data);
      if (showToast) showToast(res?.message || "Tersimpan ke TRADING_JOURNAL.", "success");
    } catch (err) {
      if (showToast) showToast(err.message || "Gagal menyimpan jurnal.", "error");
    } finally {
      setSavingJournal(false);
    }
  }

  const quickTickers = useMemo(() => {
    const held = (stockHoldings || [])
      .filter((h) => Number(h.qty) > 0)
      .map((h) => String(h.symbol || "").toUpperCase().trim())
      .filter((s) => /^[A-Z]{4}$/.test(s));
    const defaults = ["BBCA", "BBRI", "BMRI", "ASII", "ADRO"];
    return Array.from(new Set([...held, ...defaults])).slice(0, 8);
  }, [stockHoldings]);

  const heldSet = useMemo(() => {
    return new Set(
      (stockHoldings || [])
        .filter((h) => Number(h.qty) > 0)
        .map((h) => String(h.symbol || "").toUpperCase().trim())
    );
  }, [stockHoldings]);

  const jStats = journalData?.stats;
  const activeLawResults =
    runAnalysisMode === "audit_position" ? posLawsEval?.results || [] : lawsEval?.results || [];
  const ihsgMacro = marketData?.macro?.ihsg || parityData?.macro?.ihsg || screenerData?.macro?.ihsg || null;

  const issueLawCount = useMemo(
    () => activeLawResults.filter((lr) => lr.status !== "pass").length,
    [activeLawResults]
  );

  const filteredLawResults = useMemo(() => {
    if (lawsFilter === "issues") {
      return activeLawResults.filter((lr) => lr.status !== "pass");
    }
    return activeLawResults;
  }, [activeLawResults, lawsFilter]);

  const activeEvR =
    runAnalysisMode === "audit_position" ? posLawsEval?.numbers?.evR : lawsEval?.numbers?.evR;

  return (
    <div className="td-panel td-panel-v33">
      {/* TOP WORKSPACE SUB-TABS + IHSG REGIME + GLOBAL JOURNAL / API BUTTONS */}
      <div className="td-workspace-bar">
        <div className="td-mode-pills td-scroll-rail">
          <button
            type="button"
            className={"td-mode-pill" + (activeView === "desk" ? " is-active" : "")}
            onClick={() => setActiveView("desk")}
          >
            Analisis &amp; Audit
          </button>
          <button
            type="button"
            className={"td-mode-pill" + (activeView === "parity" ? " is-active" : "")}
            onClick={() => setActiveView("parity")}
          >
            Risk Parity
          </button>
          <button
            type="button"
            className={"td-mode-pill" + (activeView === "screener" ? " is-active" : "")}
            onClick={() => setActiveView("screener")}
          >
            Screener IDX
          </button>
        </div>

        <div className="btn-row td-workspace-right">
          {demoMode && (
            <span className="rule-pill rule-warn" title="Kuota API AI dilindungi di Mode Demo">
              Demo · AI API Nonaktif
            </span>
          )}
          {ihsgMacro && (
            <span
              className={
                "rule-pill " + (ihsgMacro.regime === "RISK_ON" ? "rule-profit" : "rule-warn")
              }
              title={
                "IHSG " +
                ihsgMacro.last +
                " vs SMA200 " +
                ihsgMacro.sma200 +
                " (Vol 20d " +
                ihsgMacro.vol20_ann_pct +
                "%)"
              }
            >
              IHSG {ihsgMacro.regime === "RISK_ON" ? "RISK-ON" : "DEFENSIVE"}
            </span>
          )}

          <button
            type="button"
            className={"btn btn-ghost btn-sm" + (journalOpen ? " td-btn-active" : "")}
            onClick={() => {
              const next = !journalOpen;
              setJournalOpen(next);
              if (next && !loadingJournal && Date.now() - journalFetchedAt.current > 60000) refreshFeed("journal");
            }}
            title="Riwayat TRADING_JOURNAL, Auto-Resolve & Kalibrasi Brier"
          >
            <BookOpen size={14} />
            <span>Jurnal{jStats && jStats.total > 0 ? " (" + jStats.total + ")" : ""}</span>
          </button>

          <button
            type="button"
            className={"btn btn-ghost btn-sm" + (cfgOpen ? " td-btn-active" : "")}
            onClick={() => setCfgOpen((v) => !v)}
            title="Atur Quad-Brain (DeepSeek + NVIDIA + Gemini + Qwen) & Auto-Fallback"
          >
            <Settings size={14} />
            <span>Model &amp; API</span>
          </button>
        </div>
      </div>

      {["config", "journal"].map(feed => feedErrors[feed] && (
        <div className="sync-notice failed" key={feed} role="status">
          <span>{feed === "config" ? "Konfigurasi" : "Jurnal"} gagal diperbarui.</span>
          <button type="button" onClick={() => refreshFeed(feed)}>Coba lagi</button>
        </div>
      ))}
      {/* QUAD-BRAIN MODEL & API SETTINGS DRAWER */}
      {cfgOpen && (
        <form onSubmit={handleSaveConfig} className="td-subbox">
          <div className="card-header">
            <h3>Pengaturan Quad-Brain (DeepSeek + NVIDIA + Gemini + Qwen)</h3>
            <div className="btn-row">
              <span
                className={
                  "rule-pill " +
                  (preferGasProxy
                    ? "rule-warn"
                    : edgeHealth?.ok && edgeHealth?.authConfigured && edgeHealth?.activeBrainCount > 0
                    ? "rule-profit"
                    : "rule-warn")
                }
                title={IDX_EDGE_WORKER_URL}
              >
                Edge Proxy:{" "}
                {preferGasProxy
                  ? "Dilewati (Apps Script)"
                  : edgeHealth?.ok && edgeHealth?.authConfigured && edgeHealth?.activeBrainCount > 0
                  ? `Aktif (${edgeHealth.activeBrainCount} AI)`
                  : "Menunggu Secret (via GAS)"}
              </span>
              <span
                className={
                  "rule-pill " + (cfgState.deepseekConfigured ? "rule-profit" : "rule-warn")
                }
              >
                DeepSeek: {cfgState.deepseekConfigured ? "Aktif" : "Kosong"}
              </span>
              <span
                className={
                  "rule-pill " + (cfgState.nvidiaConfigured ? "rule-profit" : "rule-warn")
                }
              >
                NVIDIA: {cfgState.nvidiaConfigured ? "Aktif" : "Kosong"}
              </span>
              <span
                className={
                  "rule-pill " + (cfgState.geminiConfigured ? "rule-profit" : "rule-warn")
                }
              >
                Gemini: {cfgState.geminiConfigured ? "Aktif" : "Kosong"}
              </span>
              <span
                className={
                  "rule-pill " + (cfgState.zaiConfigured ? "rule-profit" : "rule-warn")
                }
              >
                Qwen: {cfgState.zaiConfigured ? "Aktif" : "Kosong"}
              </span>
            </div>
          </div>

          <div className="td-field">
            <span>Mode Eksekusi &amp; Konsensus</span>
            <select
              className="select-control"
              value={cfgMode}
              onChange={(e) => setCfgMode(e.target.value)}
            >
              {MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="td-field">
            <span>Sumber Routing AI (Trading Desk)</span>
            <div className="td-quick-row">
              <button
                type="button"
                className={"td-ticker-chip" + (!preferGasProxy ? " is-active" : "")}
                onClick={() => updatePreferGasProxy(false)}
              >
                Edge Proxy Cloudflare (Cepat)
              </button>
              <button
                type="button"
                className={"td-ticker-chip" + (preferGasProxy ? " is-active" : "")}
                onClick={() => updatePreferGasProxy(true)}
              >
                Apps Script Langsung (Pakai Key di Web)
              </button>
            </div>
            <div className="muted" style={{ fontSize: "0.71rem", lineHeight: 1.45, marginTop: 4 }}>
              Jika kamu baru mengganti API key di form web ini tanpa update Cloudflare Worker, pilih{" "}
              <strong>Apps Script Langsung</strong> agar key baru langsung terpakai.
            </div>
          </div>

          <div className="td-tri-cfg-grid mt-2">
            {/* BRAIN 1: DEEPSEEK */}
            <div className="td-brain-card">
              <div className="td-brain-head">
                <strong>1. DeepSeek</strong>
                <span className={"rule-pill " + (cfgState.deepseekConfigured ? "rule-profit" : "rule-warn")}>
                  {cfgState.deepseekConfigured ? "Tersimpan" : "Belum diisi"}
                </span>
              </div>
              <label className="td-field">
                <span>DeepSeek API Key</span>
                <input
                  type="password"
                  value={cfgDeepseekKey}
                  onChange={(e) => setCfgDeepseekKey(e.target.value)}
                  placeholder={
                    cfgState.deepseekConfigured
                      ? "Tersimpan aman (kosongkan jika tidak ganti)"
                      : "Tempel sk-..."
                  }
                  autoComplete="off"
                />
              </label>
              <div className="td-field">
                <span>Model DeepSeek</span>
                <input
                  type="text"
                  value={cfgDeepseekModel}
                  onChange={(e) => setCfgDeepseekModel(e.target.value)}
                  placeholder="deepseek-chat"
                />
                <div className="td-quick-row mt-1">
                  {DEEPSEEK_MODEL_PRESETS.map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      className={"td-ticker-chip" + (cfgDeepseekModel === pm.id ? " is-active" : "")}
                      onClick={() => setCfgDeepseekModel(pm.id)}
                      title={pm.label}
                    >
                      {pm.id}
                    </button>
                  ))}
                </div>
              </div>
              <label className="td-field">
                <span>Endpoint DeepSeek</span>
                <input
                  type="url"
                  value={cfgDeepseekUrl}
                  onChange={(e) => setCfgDeepseekUrl(e.target.value)}
                  placeholder="https://api.deepseek.com/chat/completions"
                />
              </label>
            </div>

            {/* BRAIN 2: NVIDIA */}
            <div className="td-brain-card">
              <div className="td-brain-head">
                <strong>2. NVIDIA (NIM / OpenRouter)</strong>
                <span className={"rule-pill " + (cfgState.nvidiaConfigured ? "rule-profit" : "rule-warn")}>
                  {cfgState.nvidiaConfigured ? "Tersimpan" : "Belum diisi"}
                </span>
              </div>
              <label className="td-field">
                <span>NVIDIA / OpenRouter API Key</span>
                <input
                  type="password"
                  value={cfgNvidiaKey}
                  onChange={(e) => setCfgNvidiaKey(e.target.value)}
                  placeholder={
                    cfgState.nvidiaConfigured
                      ? "Tersimpan aman (kosongkan jika tidak ganti)"
                      : "Tempel nvapi-... atau sk-or-v1-..."
                  }
                  autoComplete="off"
                />
              </label>
              <div className="td-field">
                <span>Model NVIDIA</span>
                <input
                  type="text"
                  value={cfgNvidiaModel}
                  onChange={(e) => setCfgNvidiaModel(e.target.value)}
                  placeholder="nvidia/nemotron-3-ultra-550b-a55b"
                />
                <div className="td-quick-row mt-1">
                  {NVIDIA_MODEL_PRESETS.map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      className={"td-ticker-chip" + (cfgNvidiaModel === pm.id ? " is-active" : "")}
                      onClick={() => {
                        setCfgNvidiaModel(pm.id);
                        if (pm.id.endsWith(":free")) {
                          setCfgNvidiaUrl("https://openrouter.ai/api/v1/chat/completions");
                        } else {
                          setCfgNvidiaUrl("https://integrate.api.nvidia.com/v1/chat/completions");
                        }
                      }}
                      title={pm.label}
                    >
                      {shortModelLabel(pm.id)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="td-field">
                <span>Endpoint NVIDIA</span>
                <input
                  type="url"
                  value={cfgNvidiaUrl}
                  onChange={(e) => setCfgNvidiaUrl(e.target.value)}
                  placeholder="https://integrate.api.nvidia.com/v1/chat/completions"
                />
                <div className="td-quick-row mt-1">
                  <button
                    type="button"
                    className={
                      "td-ticker-chip" +
                      (cfgNvidiaUrl.includes("integrate.api.nvidia.com") ? " is-active" : "")
                    }
                    onClick={() => setCfgNvidiaUrl("https://integrate.api.nvidia.com/v1/chat/completions")}
                  >
                    NVIDIA NIM Direct
                  </button>
                  <button
                    type="button"
                    className={
                      "td-ticker-chip" + (cfgNvidiaUrl.includes("openrouter.ai") ? " is-active" : "")
                    }
                    onClick={() => setCfgNvidiaUrl("https://openrouter.ai/api/v1/chat/completions")}
                  >
                    OpenRouter
                  </button>
                </div>
              </div>
            </div>

            {/* BRAIN 3: GEMINI */}
            <div className="td-brain-card">
              <div className="td-brain-head">
                <strong>3. Gemini (Google AI Studio)</strong>
                <span className={"rule-pill " + (cfgState.geminiConfigured ? "rule-profit" : "rule-warn")}>
                  {cfgState.geminiConfigured ? "Tersimpan" : "Belum diisi"}
                </span>
              </div>
              <label className="td-field">
                <span>GEMINI_API_KEY</span>
                <input
                  type="password"
                  value={cfgGeminiKey}
                  onChange={(e) => setCfgGeminiKey(e.target.value)}
                  placeholder={
                    cfgState.geminiConfigured
                      ? "Tersimpan aman (kosongkan jika tidak ganti)"
                      : "Tempel AIzaSy..."
                  }
                  autoComplete="off"
                />
              </label>
              <div className="td-field">
                <span>Model Gemini</span>
                <input
                  type="text"
                  value={cfgGeminiModel}
                  onChange={(e) => setCfgGeminiModel(e.target.value)}
                  placeholder="gemini-helium"
                />
                <div className="td-quick-row mt-1">
                  {GEMINI_MODEL_PRESETS.map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      className={"td-ticker-chip" + (cfgGeminiModel === pm.id ? " is-active" : "")}
                      onClick={() => setCfgGeminiModel(pm.id)}
                      title={pm.label}
                    >
                      {pm.id}
                    </button>
                  ))}
                </div>
              </div>
              <div className="muted" style={{ fontSize: "0.71rem", lineHeight: 1.45 }}>
                Jika Gemini out of quota (429), desk &amp; audit otomatis jalan terus dengan{" "}
                <strong>DeepSeek + NVIDIA + Qwen</strong>.
              </div>
            </div>

            {/* BRAIN 4: QWEN (OPENROUTER / GROQ / ALIBABA) */}
            <div className="td-brain-card">
              <div className="td-brain-head">
                <strong>4. Qwen (OpenRouter / Groq / Alibaba)</strong>
                <span className={"rule-pill " + (cfgState.zaiConfigured ? "rule-profit" : "rule-warn")}>
                  {cfgState.zaiConfigured ? "Tersimpan" : "Belum diisi"}
                </span>
              </div>
              <label className="td-field">
                <span>TD_ZAI_API_KEY (Qwen / OpenRouter / Groq / DashScope)</span>
                <input
                  type="password"
                  value={cfgZaiKey}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCfgZaiKey(val);
                    const k = val.trim();
                    if (/^gsk_/i.test(k)) {
                      setCfgZaiUrl("https://api.groq.com/openai/v1/chat/completions");
                      setCfgZaiModel("qwen/qwen3.8-27b");
                    } else if (/^sk-or-/i.test(k)) {
                      setCfgZaiUrl("https://openrouter.ai/api/v1/chat/completions");
                      if (cfgZaiModel !== "openrouter/free") {
                        setCfgZaiModel("openrouter/free");
                      }
                    } else if (/^sk-(?!or-)/i.test(k)) {
                      setCfgZaiUrl("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions");
                      if (!/^qwen\d/i.test(cfgZaiModel)) {
                        setCfgZaiModel("qwen3.8-flash");
                      }
                    }
                  }}
                  placeholder={
                    cfgState.zaiConfigured
                      ? "Tersimpan aman (kosongkan jika tidak ganti)"
                      : "Tempel sk-or-v1-... / gsk_... / sk-..."
                  }
                  autoComplete="off"
                />
              </label>
              <div className="td-field">
                <span>Model Qwen</span>
                <input
                  type="text"
                  value={cfgZaiModel}
                  onChange={(e) => setCfgZaiModel(e.target.value)}
                  placeholder="openrouter/free"
                />
                <div className="td-quick-row mt-1">
                  {ZAI_MODEL_PRESETS.map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      className={"td-ticker-chip" + (cfgZaiModel === pm.id ? " is-active" : "")}
                      onClick={() => {
                        setCfgZaiModel(pm.id);
                        if (pm.url) {
                          setCfgZaiUrl(pm.url);
                        } else {
                          setCfgZaiUrl("https://openrouter.ai/api/v1/chat/completions");
                        }
                      }}
                      title={pm.label}
                    >
                      {shortModelLabel(pm.id)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="td-field">
                <span>Endpoint Qwen</span>
                <input
                  type="url"
                  value={cfgZaiUrl}
                  onChange={(e) => setCfgZaiUrl(e.target.value)}
                  placeholder="https://openrouter.ai/api/v1/chat/completions"
                />
                <div className="td-quick-row mt-1">
                  <button
                    type="button"
                    className={
                      "td-ticker-chip" + (cfgZaiUrl.includes("openrouter.ai") ? " is-active" : "")
                    }
                    onClick={() => {
                      setCfgZaiUrl("https://openrouter.ai/api/v1/chat/completions");
                      if (cfgZaiModel !== "openrouter/free") {
                        setCfgZaiModel("openrouter/free");
                      }
                    }}
                  >
                    OpenRouter Free
                  </button>
                  <button
                    type="button"
                    className={
                      "td-ticker-chip" + (cfgZaiUrl.includes("api.groq.com") ? " is-active" : "")
                    }
                    onClick={() => {
                      setCfgZaiUrl("https://api.groq.com/openai/v1/chat/completions");
                      setCfgZaiModel("qwen/qwen3.8-27b");
                    }}
                  >
                    Groq Free (Qwen 3.8)
                  </button>
                  <button
                    type="button"
                    className={
                      "td-ticker-chip" + (cfgZaiUrl.includes("aliyuncs.com") ? " is-active" : "")
                    }
                    onClick={() => {
                      setCfgZaiUrl("https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions");
                      if (!/^qwen\d/i.test(cfgZaiModel)) {
                        setCfgZaiModel("qwen3.8-flash");
                      }
                    }}
                  >
                    Alibaba Intl (DashScope)
                  </button>
                </div>
              </div>
              <div className="muted" style={{ fontSize: "0.71rem", lineHeight: 1.45 }}>
                Jika memakai OpenRouter, otomatis fallback ke <strong>openrouter/free</strong> bila pool Qwen rate-limit (429).
              </div>
            </div>
          </div>

          <div className="btn-row mt-2">
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingCfg}>
              <Check size={14} />
              <span>{savingCfg ? "Menyimpan..." : "Simpan ke Script Properties"}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleTestModels}
              disabled={testingModels}
              title="Uji koneksi DeepSeek, NVIDIA, Gemini, dan Qwen sekaligus"
            >
              <RefreshCw size={14} className={testingModels ? "spin" : ""} />
              <span>{testingModels ? "Menguji 4 AI..." : "Tes Koneksi 4 AI"}</span>
            </button>
            <span className="muted">
              Dalam mode Quad-Brain, keempat AI saling meng-crosscheck setiap poin dari AI lain sebelum voting final.
            </span>
          </div>

          {cfgState.geminiMigratedFrom && (
            <div className="muted mt-1">
              Info: model lawas <strong>{cfgState.geminiMigratedFrom}</strong> otomatis ditingkatkan ke{" "}
              <strong>{cfgState.geminiModel}</strong>. Klik Simpan untuk memperbarui permanen.
            </div>
          )}

          {testResults && Array.isArray(testResults.results) && (
            <div className="td-diag-box mt-2">
              <div className="card-header">
                <strong>Hasil Diagnostik 4 AI</strong>
                {testResults.recommendedGeminiModel &&
                  testResults.recommendedGeminiModel !== cfgGeminiModel && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => setCfgGeminiModel(testResults.recommendedGeminiModel)}
                    >
                      Pakai {testResults.recommendedGeminiModel}
                    </button>
                  )}
              </div>
              {testResults.results.map((tr, i) => {
                const displayLabel = tr.provider === "zai" ? "Qwen" : tr.label || tr.provider;
                const rawMsg = String(tr.message || "");
                const needsOpenRouterFix =
                  /more credits,\s*or fewer max_tokens|131072|HTTP 402/i.test(rawMsg);
                const isRetiredGroq =
                  /does not exist or you do not have access/i.test(rawMsg) &&
                  /qwen3-32b|qwen3\.6-27b/i.test(rawMsg);
                const displayMsg = needsOpenRouterFix
                  ? rawMsg +
                    (tr.provider === "zai"
                      ? " — Tip: OpenRouter menagih kredit untuk model Qwen ini (GAS lama meminta 131072 token). Ganti Model ke openrouter/free, atau pakai Groq Free (qwen/qwen3.8-27b) / Alibaba Intl (qwen3.8-flash)."
                      : " — Tip: Ganti ke NVIDIA NIM langsung (integrate.api.nvidia.com) atau Groq Free agar bebas kuota kredit OpenRouter.")
                  : isRetiredGroq
                    ? rawMsg +
                      " — Tip: Model ini sudah dipensiunkan oleh Groq. Klik chip Groq Free (qwen/qwen3.8-27b) lalu Simpan & Tes lagi."
                    : rawMsg;
                return (
                  <div key={tr.provider + "-" + tr.model + "-" + i} className="td-diag-row">
                    <div>
                      <strong>
                        {displayLabel} · {shortModelLabel(tr.model)}
                      </strong>
                      <div className="muted">{displayMsg}</div>
                    </div>
                    <span className={"rule-pill " + (tr.ok ? "rule-profit" : tr.isQuota ? "rule-warn" : "rule-danger")}>
                      {tr.ok ? "OK · " + tr.latencyMs + "ms" : tr.isQuota ? "Quota 429" : "Gagal"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </form>
      )}

      {/* TRADING JOURNAL & AUTO-RESOLVE DRAWER (DESKTOP TABLE + MOBILE CARDS) */}
      {journalOpen && (
        <div className="td-subbox">
          <div className="card-header">
            <div className="title-with-badge">
              <h3>Trading Journal &amp; Kalibrasi</h3>
              {jStats && (
                <span className="muted num-cell">
                  {jStats.total} call · {jStats.resolved} selesai ({jStats.wins}W/{jStats.losses}L) · 
                  {jStats.open} open
                  {jStats.resolved > 0
                    ? " · Hit " +
                      Math.round(jStats.hitRate * 100) +
                      "% · Brier " +
                      (jStats.brier ?? "-")
                    : ""}
                  {jStats.lossStreak > 0 ? " · Streak " + jStats.lossStreak : ""}
                </span>
              )}
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleResolveJournal}
                disabled={resolvingJournal}
                title="Cek harga High/Low Yahoo Finance setelah tanggal call untuk menandai WIN/LOSS otomatis"
              >
                <CheckCircle2 size={12} />
                <span>{resolvingJournal ? "Memeriksa..." : "Auto-Resolve"}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => refreshFeed("journal")}
                disabled={loadingJournal}
              >
                <RefreshCw size={12} className={loadingJournal ? "spin" : ""} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {loadingJournal && !journalData.rows.length ? (
            <div className="muted" role="status">Memuat jurnal…</div>
          ) : feedErrors.journal && !journalData.rows.length ? null : !journalData.rows.length ? (
            <div className="muted">
              Belum ada catatan di sheet <strong>TRADING_JOURNAL</strong>. Jalankan IDX Desk lalu
              klik <strong>Simpan Jurnal</strong> untuk mulai melacak win-rate &amp; kalibrasi Brier.
            </div>
          ) : (
            <>
              <div className="table-responsive max-h-300 td-desktop-table">
                <table className="data-table ed-table">
                  <thead>
                    <tr>
                      <th>Waktu</th>
                      <th>Emiten</th>
                      <th>Vonis</th>
                      <th className="text-right">Entry/Ref</th>
                      <th className="text-right">Stop / T1</th>
                      <th className="text-right">Lot</th>
                      <th className="text-right">p_win</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {journalData.rows.map((r, idx) => (
                      <tr key={r.time_wib + "-" + r.symbol + "-" + idx}>
                        <td className="nowrap muted">{r.time_wib.slice(0, 16)}</td>
                        <td>
                          <strong>{r.symbol}</strong>
                        </td>
                        <td>
                          <span
                            className={
                              "rule-pill " +
                              (r.final_verdict === "GO" ||
                              r.final_verdict === "HOLD" ||
                              r.final_verdict.startsWith("ADD")
                                ? "rule-profit"
                                : r.final_verdict === "GO SMALLER" || r.final_verdict === "TRIM"
                                ? "rule-warn"
                                : "rule-danger")
                            }
                          >
                            {r.final_verdict}
                          </span>
                        </td>
                        <td className="text-right num-cell">{formatRpWhole(r.entry)}</td>
                        <td className="text-right num-cell muted">
                          {formatRpWhole(r.stop)} / {formatRpWhole(r.target_1)}
                        </td>
                        <td className="text-right num-cell">{r.lots}</td>
                        <td className="text-right num-cell">{Math.round((r.p_win || 0) * 100)}%</td>
                        <td>
                          <span
                            className={
                              "rule-pill " +
                              (r.outcome === "WIN"
                                ? "rule-profit"
                                : r.outcome === "LOSS"
                                ? "rule-danger"
                                : "rule-ok")
                            }
                          >
                            {r.outcome}
                            {r.resolved_on ? " · " + r.resolved_on.slice(5) : ""}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="td-mobile-cards">
                {journalData.rows.map((r, idx) => (
                  <div key={r.time_wib + "-" + r.symbol + "-m-" + idx} className="td-m-card">
                    <div className="td-m-card-top">
                      <div className="title-with-badge">
                        <strong>{r.symbol}</strong>
                        <span
                          className={
                            "rule-pill " +
                            (r.final_verdict === "GO" ||
                            r.final_verdict === "HOLD" ||
                            r.final_verdict.startsWith("ADD")
                              ? "rule-profit"
                              : r.final_verdict === "GO SMALLER" || r.final_verdict === "TRIM"
                              ? "rule-warn"
                              : "rule-danger")
                          }
                        >
                          {r.final_verdict}
                        </span>
                      </div>
                      <span
                        className={
                          "rule-pill " +
                          (r.outcome === "WIN"
                            ? "rule-profit"
                            : r.outcome === "LOSS"
                            ? "rule-danger"
                            : "rule-ok")
                        }
                      >
                        {r.outcome}
                      </span>
                    </div>
                    <div className="td-m-card-grid num-cell">
                      <div>
                        <span className="muted">Entry</span>
                        <strong>{formatRpWhole(r.entry)}</strong>
                      </div>
                      <div>
                        <span className="muted">Stop / T1</span>
                        <strong>
                          {formatRpWhole(r.stop)} / {formatRpWhole(r.target_1)}
                        </strong>
                      </div>
                      <div>
                        <span className="muted">Lot · p_win</span>
                        <strong>
                          {r.lots} lot · {Math.round((r.p_win || 0) * 100)}%
                        </strong>
                      </div>
                      <div>
                        <span className="muted">Waktu</span>
                        <strong>{r.time_wib.slice(0, 16)}</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== VIEW 2: PORTFOLIO RISK PARITY & VOL TARGETING ==================== */}
      {activeView === "parity" && (
        <div className="td-panel">
          <div className="td-controls-bar">
            <div>
              <strong>Audit Seluruh Portofolio (Risk Parity + Vol Targeting 15%)</strong>
              <div className="muted">
                Bandingkan bobot saham kamu saat ini vs bobot ideal berbasis volatilitas 6 bulan
                (0 token AI).
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleRunPortfolioAudit}
              disabled={loadingParity}
            >
              <Layers size={14} />
              <span>{loadingParity ? "Menghitung..." : "Audit Seluruh Portofolio"}</span>
            </button>
          </div>

          {parityData && parityData.summary && (
            <>
              <div className="ed-ledger-sm">
                <div className="ed-metric">
                  <span className="ed-lbl">Volatilitas Portofolio (6m)</span>
                  <strong className="mini-stat-val num-cell">
                    {parityData.summary.portfolio_vol_ann_pct}%
                  </strong>
                  <span className="kpi-meta">Target volatilitas seimbang: 15%</span>
                </div>

                <div className="ed-metric">
                  <span className="ed-lbl">Saran Eksposur Ekuitas</span>
                  <strong className="mini-stat-val num-cell text-success">
                    {parityData.summary.suggested_equity_exposure_pct}%
                  </strong>
                  <span className="kpi-meta">
                    {parityData.macro?.ihsg?.regime === "DEFENSIVE"
                      ? "Dibatasi maks 60% (IHSG DEFENSIVE)"
                      : "Formula Vol-Target: 15% / Vol Portofolio"}
                  </span>
                </div>

                <div className="ed-metric">
                  <span className="ed-lbl">Regime IHSG (^JKSE)</span>
                  <strong
                    className={
                      "mini-stat-val " +
                      (parityData.macro?.ihsg?.regime === "RISK_ON"
                        ? "text-success"
                        : "text-danger")
                    }
                  >
                    {parityData.macro?.ihsg?.regime || "-"}
                  </strong>
                  <span className="kpi-meta num-cell">
                    {parityData.macro?.ihsg
                      ? "Close " +
                        parityData.macro.ihsg.last.toLocaleString("id-ID") +
                        " vs SMA200 " +
                        parityData.macro.ihsg.sma200.toLocaleString("id-ID")
                      : "-"}
                  </span>
                </div>

                <div className="ed-metric">
                  <span className="ed-lbl">Konsentrasi &amp; Likuiditas</span>
                  <strong className="mini-stat-val num-cell">
                    {parityData.summary.overweight_count} overweight · 
                    {parityData.summary.illiquid_count} tipis
                  </strong>
                  <span className="kpi-meta">
                    Total Saham: {formatRpWhole(parityData.summary.total_stock_rp)}
                  </span>
                </div>
              </div>

              <div className="table-responsive td-desktop-table">
                <table className="data-table ed-table">
                  <thead>
                    <tr>
                      <th>Emiten</th>
                      <th className="text-right">Bobot Aktual</th>
                      <th className="text-right">Target Risk Parity</th>
                      <th className="text-right">Selisih</th>
                      <th className="text-right">Kontribusi Risiko</th>
                      <th className="text-right">Vol 6m</th>
                      <th>Tren</th>
                      <th>Status</th>
                      <th className="text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(parityData.holdings || []).map((row) => (
                      <tr key={row.symbol}>
                        <td>
                          <strong>{row.symbol}</strong>
                          <div className="muted num-cell">{row.lots} lot</div>
                        </td>
                        <td className="text-right num-cell">
                          <strong>{row.actual_weight_pct}%</strong>
                          <div className="muted">{row.equity_weight_pct}% eq</div>
                        </td>
                        <td className="text-right num-cell text-success">{row.rp_target_pct}%</td>
                        <td
                          className={
                            "text-right num-cell " +
                            (row.delta_vs_rp_pct > 10
                              ? "text-danger"
                              : row.delta_vs_rp_pct < -8
                              ? "td-text-blue"
                              : "muted")
                          }
                        >
                          {row.delta_vs_rp_pct >= 0 ? "+" : ""}
                          {row.delta_vs_rp_pct}%
                        </td>
                        <td className="text-right num-cell">
                          <strong>{row.risk_contrib_pct}%</strong>
                        </td>
                        <td className="text-right num-cell">{row.vol_126d_ann_pct}%</td>
                        <td className="nowrap">
                          <span
                            className={
                              "rule-pill " +
                              (row.above_sma50 && row.above_sma200
                                ? "rule-profit"
                                : row.above_sma50
                                ? "rule-warn"
                                : "rule-danger")
                            }
                          >
                            {row.above_sma50 && row.above_sma200
                              ? "UPTREND"
                              : row.above_sma50
                              ? "RECOVERY"
                              : "DOWNTREND"}
                          </span>
                        </td>
                        <td>
                          <span
                            className={
                              "rule-pill " +
                              (row.status === "OVERWEIGHT"
                                ? "rule-danger"
                                : row.status === "UNDERWEIGHT"
                                ? "rule-warn"
                                : "rule-profit")
                            }
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleJumpToDesk(row.symbol)}
                          >
                            Audit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="td-mobile-cards">
                {(parityData.holdings || []).map((row) => (
                  <div key={row.symbol + "-m"} className="td-m-card">
                    <div className="td-m-card-top">
                      <div className="title-with-badge">
                        <strong>{row.symbol}</strong>
                        <span className="muted num-cell">{row.lots} lot</span>
                        <span
                          className={
                            "rule-pill " +
                            (row.status === "OVERWEIGHT"
                              ? "rule-danger"
                              : row.status === "UNDERWEIGHT"
                              ? "rule-warn"
                              : "rule-profit")
                          }
                        >
                          {row.status}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleJumpToDesk(row.symbol)}
                      >
                        Audit
                      </button>
                    </div>
                    <div className="td-m-card-grid num-cell">
                      <div>
                        <span className="muted">Aktual vs Target RP</span>
                        <strong>
                          {row.actual_weight_pct}% → 
                          <span className="text-success">{row.rp_target_pct}%</span>
                        </strong>
                      </div>
                      <div>
                        <span className="muted">Kontribusi Risiko</span>
                        <strong>{row.risk_contrib_pct}%</strong>
                      </div>
                      <div>
                        <span className="muted">Vol 6m · Selisih</span>
                        <strong>
                          {row.vol_126d_ann_pct}% (
                          {row.delta_vs_rp_pct >= 0 ? "+" : ""}
                          {row.delta_vs_rp_pct}%)
                        </strong>
                      </div>
                      <div>
                        <span className="muted">Tren</span>
                        <strong>
                          {row.above_sma50 && row.above_sma200
                            ? "UPTREND"
                            : row.above_sma50
                            ? "RECOVERY"
                            : "DOWNTREND"}
                        </strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {!parityData && !loadingParity && (
            <div className="ed-empty">
              Klik <strong>Audit Seluruh Portofolio</strong> untuk mengecek apakah komposisi saham
              kamu sudah seimbang secara risiko (<em>Inverse-Volatility Risk Parity</em>) dan berapa
              persen porsi saham ideal di kondisi IHSG saat ini.
            </div>
          )}
        </div>
      )}

      {/* ==================== VIEW 3: IDX WATCHLIST SCREENER (CORE vs NEXT PBSA RADAR) ==================== */}
      {activeView === "screener" && (
        <div className="td-panel">
          <div className="td-radar-basket-bar">
            <button
              type="button"
              className={"td-radar-pill" + (radarBasket === "core" ? " is-active" : "")}
              onClick={() => handleSwitchRadarBasket("core")}
              disabled={loadingScreener}
            >
              <strong>Keranjang Core</strong>
              <span>Stabil &amp; Dividen (LQ45)</span>
            </button>
            <button
              type="button"
              className={"td-radar-pill is-pbsa" + (radarBasket === "pbsa" ? " is-active" : "")}
              onClick={() => handleSwitchRadarBasket("pbsa")}
              disabled={loadingScreener}
            >
              <strong>Next PBSA Radar</strong>
              <span>Breakout · Lonjakan Volume · Mid-Cap</span>
            </button>
          </div>

          <form onSubmit={handleRunWatchlistScan} className="td-controls-bar">
            <label className="td-field" style={{ flex: 1, minWidth: 220 }}>
              <span>
                {radarBasket === "pbsa"
                  ? "Watchlist Asymmetric / Next PBSA (maks 20 kode, tersimpan otomatis)"
                  : "Watchlist Core / Defensif (maks 20 kode, tersimpan otomatis)"}
              </span>
              <input
                type="text"
                value={watchlistInput}
                onChange={(e) => setWatchlistInput(e.target.value)}
                placeholder={radarBasket === "pbsa" ? DEFAULT_PBSA_RADAR_STR : DEFAULT_LQ45_STR}
              />
            </label>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  setWatchlistInput(
                    radarBasket === "pbsa" ? DEFAULT_PBSA_RADAR_STR : DEFAULT_LQ45_STR
                  )
                }
                disabled={loadingScreener}
              >
                {radarBasket === "pbsa" ? "Reset Radar PBSA" : "Reset Core LQ45"}
              </button>
              {quickTickers.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setWatchlistInput(quickTickers.join(", "))}
                  disabled={loadingScreener}
                >
                  Portofolio Saya
                </button>
              )}
              <button type="submit" className="btn btn-primary btn-sm" disabled={loadingScreener}>
                <Search size={14} />
                <span>
                  {loadingScreener
                    ? "Memindai..."
                    : radarBasket === "pbsa"
                    ? "Scan PBSA Radar"
                    : "Scan Core (0 Token)"}
                </span>
              </button>
            </div>
          </form>

          {screenerData && screenerData.rows && (
            <>
              <div className="table-responsive td-desktop-table">
                <table className="data-table ed-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Emiten</th>
                      <th className="text-right">Close</th>
                      <th className="text-right">
                        {screenerData.radar_mode === "pbsa" ? "Mom 3m / 1m" : "Mom 6m / 3m"}
                      </th>
                      <th className="text-right">Jarak 52W High</th>
                      <th className="text-right">
                        {screenerData.radar_mode === "pbsa" ? "Vol Spike" : "Vol 6m"}
                      </th>
                      <th className="text-right">RSI14</th>
                      <th className="text-right">Likuiditas/hr</th>
                      <th className="text-right">Skor</th>
                      <th>Sinyal</th>
                      <th className="text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {screenerData.rows.map((r, idx) => (
                      <tr key={r.symbol}>
                        <td className="muted num-cell">{idx + 1}</td>
                        <td>
                          <strong>{r.symbol}</strong>
                          {heldSet.has(r.symbol) && <span className="src-mini">Hold</span>}
                        </td>
                        <td className="text-right num-cell">{formatRpWhole(r.last_close)}</td>
                        <td
                          className={
                            "text-right num-cell " +
                            ((screenerData.radar_mode === "pbsa" ? r.chg_60d_pct : r.chg_126d_pct) >= 0
                              ? "text-success"
                              : "text-danger")
                          }
                        >
                          {screenerData.radar_mode === "pbsa" ? (
                            <>
                              {r.chg_60d_pct >= 0 ? "+" : ""}
                              {r.chg_60d_pct}%{" "}
                              <span className="muted">
                                / {r.chg_20d_pct >= 0 ? "+" : ""}
                                {r.chg_20d_pct}%
                              </span>
                            </>
                          ) : (
                            <>
                              {r.chg_126d_pct >= 0 ? "+" : ""}
                              {r.chg_126d_pct}%{" "}
                              <span className="muted">
                                / {r.chg_60d_pct >= 0 ? "+" : ""}
                                {r.chg_60d_pct}%
                              </span>
                            </>
                          )}
                        </td>
                        <td className="text-right num-cell">{r.dist_52w_high_pct}%</td>
                        <td
                          className={
                            "text-right num-cell " +
                            (screenerData.radar_mode === "pbsa" && Number(r.vol_spike_ratio) >= 1.5
                              ? "text-success"
                              : "")
                          }
                        >
                          {screenerData.radar_mode === "pbsa"
                            ? `${Number(r.vol_spike_ratio || 1).toFixed(2)}x`
                            : `${r.vol_126d_ann_pct}%`}
                        </td>
                        <td className="text-right num-cell">{r.rsi14}</td>
                        <td
                          className={
                            "text-right num-cell " + (r.liquid_ok ? "muted" : "text-danger")
                          }
                        >
                          {formatRpWhole(r.avg_turnover_rp)}
                        </td>
                        <td className="text-right num-cell">
                          <strong>{r.composite_score}</strong>
                        </td>
                        <td>
                          <span
                            className={
                              "rule-pill " +
                              (r.signal_tag === "TOP PICK" ||
                              r.signal_tag === "BREAKOUT" ||
                              r.signal_tag === "RADAR"
                                ? "rule-profit"
                                : r.signal_tag === "WATCH"
                                ? "rule-warn"
                                : "rule-danger")
                            }
                          >
                            {r.signal_tag}
                          </span>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => handleJumpToDesk(r.symbol)}
                          >
                            Uji di Desk
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="td-mobile-cards">
                {screenerData.rows.map((r, idx) => (
                  <div key={r.symbol + "-sc-m"} className="td-m-card">
                    <div className="td-m-card-top">
                      <div className="title-with-badge">
                        <span className="muted num-cell">#{idx + 1}</span>
                        <strong>{r.symbol}</strong>
                        {heldSet.has(r.symbol) && <span className="src-mini">Hold</span>}
                        <span
                          className={
                            "rule-pill " +
                            (r.signal_tag === "TOP PICK" ||
                            r.signal_tag === "BREAKOUT" ||
                            r.signal_tag === "RADAR"
                              ? "rule-profit"
                              : r.signal_tag === "WATCH"
                              ? "rule-warn"
                              : "rule-danger")
                          }
                        >
                          {r.signal_tag}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => handleJumpToDesk(r.symbol)}
                      >
                        Uji
                      </button>
                    </div>
                    <div className="td-m-card-grid num-cell">
                      <div>
                        <span className="muted">Close · Skor</span>
                        <strong>
                          {formatRpWhole(r.last_close)} · Skor {r.composite_score}
                        </strong>
                      </div>
                      <div>
                        <span className="muted">
                          {screenerData.radar_mode === "pbsa" ? "Mom 3m / 1m" : "Mom 6m / 3m"}
                        </span>
                        <strong
                          className={
                            (screenerData.radar_mode === "pbsa" ? r.chg_60d_pct : r.chg_126d_pct) >= 0
                              ? "text-success"
                              : "text-danger"
                          }
                        >
                          {screenerData.radar_mode === "pbsa"
                            ? `${r.chg_60d_pct >= 0 ? "+" : ""}${r.chg_60d_pct}% / ${
                                r.chg_20d_pct >= 0 ? "+" : ""
                              }${r.chg_20d_pct}%`
                            : `${r.chg_126d_pct >= 0 ? "+" : ""}${r.chg_126d_pct}% / ${
                                r.chg_60d_pct >= 0 ? "+" : ""
                              }${r.chg_60d_pct}%`}
                        </strong>
                      </div>
                      <div>
                        <span className="muted">
                          {screenerData.radar_mode === "pbsa" ? "Vol Spike · 52W" : "52W High · RSI"}
                        </span>
                        <strong>
                          {screenerData.radar_mode === "pbsa"
                            ? `${Number(r.vol_spike_ratio || 1).toFixed(2)}x · ${r.dist_52w_high_pct}%`
                            : `${r.dist_52w_high_pct}% · RSI ${r.rsi14}`}
                        </strong>
                      </div>
                      <div>
                        <span className="muted">Likuiditas/hr</span>
                        <strong className={r.liquid_ok ? "" : "text-danger"}>
                          {formatRpWhole(r.avg_turnover_rp)}
                        </strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {!screenerData && !loadingScreener && (
            <div className="ed-empty">
              {radarBasket === "pbsa" ? (
                <>
                  <strong>Next PBSA Radar:</strong> memindai saham mid-cap/growth tanpa menghabiskan kuota AI.
                  Skor diprioritaskan pada <strong>Momentum 1–3 Bulan (35%)</strong>,{" "}
                  <strong>Kedekatan 52W High (30%)</strong>,{" "}
                  <strong>Lonjakan Volume vs Rata-Rata 20 Hari (20%)</strong>,{" "}
                  <strong>Tren SMA50/200 &amp; RSI 48–76 (15%)</strong>, serta likuiditas minimal Rp 3 Miliar/hari.
                </>
              ) : (
                <>
                  <strong>Keranjang Core (Defensif):</strong> pindai hingga 20 saham stabil tanpa kuota AI.
                  Ranking dihitung dari <strong>Momentum 3–6 Bulan (40%)</strong>,{" "}
                  <strong>Kedekatan 52-Week High (25%)</strong>,{" "}
                  <strong>Volatilitas Rendah (20%)</strong>, <strong>Tren SMA50/200 (15%)</strong>, dan
                  filter likuiditas minimal Rp 5 Miliar/hari.
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== VIEW 1: ANALISIS & AUDIT EMITEN (EXECUTIVE CARD + 4 SUB-TABS) ==================== */}
      {activeView === "desk" && (
        <>
          <form onSubmit={handleRunDesk} className="td-controls-bar">
            <div className="td-inputs-grid">
              <label className="td-field td-field-sym">
                <span>Emiten IDX</span>
                <input
                  type="text"
                  className="td-ticker-input"
                  value={symbolInput}
                  disabled={running || savingJournal}
                  autoComplete="off" spellCheck={false}
                  onChange={(e) => selectSymbol(e.target.value.toUpperCase())}
                  placeholder="BBCA"
                  maxLength={8}
                  required
                />
              </label>

              <label className="td-field td-field-cap">
                <span>Total Ekuitas Trading (Rp)</span>
                <input
                  type="number"
                  min="100000"
                  step="1"
                  inputMode="numeric"
                  className="num-cell"
                  value={capitalInput}
                  onChange={(e) => {
                    setCapitalTouched(true);
                    setCapitalInput(e.target.value);
                  }}
                  required
                />
              </label>

              <div className="td-field">
                <span>Mode Analisis</span>
                <div className="td-mode-pills">
                  <button
                    type="button"
                    className={
                      "td-mode-pill" + (analysisMode === "audit_position" ? " is-active" : "")
                    }
                    onClick={() => setAnalysisMode("audit_position")}
                    disabled={!existingHolding || running}
                    title={
                      existingHolding
                        ? "Audit posisi saham eksisting (HOLD / AVG DOWN / TRIM / EXIT)"
                        : "Emiten ini belum ada di portofolio kamu"
                    }
                  >
                    Audit Posisi Saya
                  </button>
                  <button
                    type="button"
                    className={"td-mode-pill" + (analysisMode === "new_trade" ? " is-active" : "")}
                    onClick={() => setAnalysisMode("new_trade")}
                    disabled={running}
                  >
                    Rencana Beli Baru
                  </button>
                </div>
              </div>

              <div className="td-field">
                <span>Profil Risiko</span>
                <div className="td-mode-pills">
                  {[
                    { id: "conservative", label: "Konservatif", tip: "Ketat: R:R min 1.8R · max risk 0.75% · max bobot 15%" },
                    { id: "moderate", label: "Moderat", tip: "Seimbang: R:R min 1.5R · max risk 1% · max bobot 20%" },
                    { id: "aggressive", label: "Agresif", tip: "Terukur: R:R min 1.25R · max risk 2% · max bobot 25%" }
                  ].map((rp) => (
                    <button
                      key={rp.id}
                      type="button"
                      className={"td-mode-pill" + (riskProfile === rp.id ? " is-active" : "")}
                      onClick={() => handleChangeRiskProfile(rp.id)}
                      disabled={running}
                      title={rp.tip}
                    >
                      {rp.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="btn-row">
              <button type="submit" className="btn btn-primary btn-sm" disabled={running}>
                <Play size={14} />
                <span>
                  {running
                    ? "Menganalisis..."
                    : analysisMode === "audit_position" && existingHolding
                    ? "Audit Posisi"
                    : "Jalankan Desk"}
                </span>
              </button>
            </div>
          </form>

          {/* SINGLE-ROW SCROLLABLE QUICK-PICK TICKER & EQUITY PRESETS */}
          <div className="td-quick-row td-scroll-rail">
            <span className="muted nowrap">Emiten:</span>
            {quickTickers.map((tk) => {
              const isHeld = heldSet.has(tk);
              return (
                <button
                  key={tk}
                  type="button"
                  className={"td-ticker-chip" + (symInfo.base === tk ? " is-active" : "")}
                  onClick={() => selectSymbol(tk)}
                  disabled={running}
                  title={isHeld ? "Ada di portofolio kamu (otomatis Mode Audit Posisi)" : "Watchlist"}
                >
                  {tk}
                  {isHeld ? " · Hold" : ""}
                </button>
              );
            })}

            {totalStockMarketValue + cashRdnValue >= 1_000_000 && (
              <button
                type="button"
                className="td-ticker-chip td-chip-blue"
                onClick={() => {
                  setCapitalTouched(false);
                  setCapitalInput(String(Math.round(totalStockMarketValue + cashRdnValue)));
                }}
                disabled={running}
                title="Patokan risiko 1% & cap 20% dari total ekuitas (Saham + Cash RDN)"
              >
                Ekuitas Saham+RDN ({formatRpWhole(totalStockMarketValue + cashRdnValue)})
              </button>
            )}

            {cashRdnValue >= 1_000_000 && (
              <button
                type="button"
                className="td-ticker-chip"
                onClick={() => {
                  setCapitalTouched(true);
                  setCapitalInput(String(cashRdnValue));
                }}
                disabled={running}
                title="Pakai saldo Cash RDN saja sebagai patokan"
              >
                Cash RDN ({formatRpWhole(cashRdnValue)})
              </button>
            )}
          </div>

          {/* EXISTING HOLDING CONTEXT STRIP */}
          {existingHolding && (
            <div className="td-holding-strip">
              <div className="td-holding-head">
                <ShieldCheck size={14} className="td-accent-icon" />
                <strong>Posisi {symInfo.base} Kamu</strong>
              </div>
              <div className="td-holding-metrics num-cell">
                <span>
                  <strong>{existingLots} lot</strong> (
                  {Math.round(existingHolding.qty).toLocaleString("id-ID")} lbr)
                </span>
                <span>
                  Avg <strong>{formatRpWhole(existingHolding.avg_price)}</strong>
                </span>
                <span>
                  Nilai <strong>{formatRpWhole(existingHoldingRp)}</strong> (
                  {existingWeightPct.toFixed(1)}% eq)
                </span>
                <span
                  className={
                    Number(existingHolding.unrealized_rp) >= 0 ? "text-success" : "text-danger"
                  }
                >
                  {Number(existingHolding.unrealized_rp) >= 0 ? "+" : ""}
                  {formatRpWhole(existingHolding.unrealized_rp)} (
                  {Number(existingHolding.unrealized_pct) >= 0 ? "+" : ""}
                  {Number(existingHolding.unrealized_pct || 0).toFixed(2)}%)
                </span>
              </div>
            </div>
          )}

          {/* PIPELINE STEPPER (COMPACT DURING / AFTER RUN) */}
          {(running || stepLabel || marketData) && (
            <div className="td-steps-row td-scroll-rail">
              <span
                className={
                  "td-step-chip " + (marketData ? "is-done" : running ? "is-active" : "")
                }
              >
                1. Data &amp; Backtest
              </span>
              <span
                className={
                  "td-step-chip " + (plan ? "is-done" : marketData && running ? "is-active" : "")
                }
              >
                2. Strategist{planMeta?.model ? " (" + shortModelLabel(planMeta.model) + ")" : ""}
              </span>
              <span
                className={
                  "td-step-chip " + (judge ? "is-done" : plan && running ? "is-active" : "")
                }
              >
                3. Judge{judgeMeta?.model ? " (" + shortModelLabel(judgeMeta.model) + ")" : ""}
              </span>
              <span className={"td-step-chip " + (lawsEval || posLawsEval ? "is-done" : "")}>
                4. {runAnalysisMode === "audit_position" ? "11 Audit Rules" : "18 Laws BEI"}
              </span>
              {running && stepLabel && <span className="muted nowrap">{stepLabel}</span>}
            </div>
          )}

          {/* ACTIVE MODELS & FALLBACK LOG */}
          {(planMeta?.model || judgeMeta?.model) && (
            <div className="td-model-strip-wrap">
              <div className="td-model-strip">
                {judgeMeta?.activeBrains && judgeMeta.activeBrains.length > 0 ? (
                  <>
                    {judgeMeta.activeBrains.map((b) => (
                      <span key={b.brain} className="td-model-badge">
                        {b.label} · {shortModelLabel(b.model)}
                      </span>
                    ))}
                    {(judgeMeta.skippedBrains || []).map((sb) => (
                      <span key={"skip-" + sb.brain} className="td-model-badge is-fallback">
                        {sb.label}: {sb.isQuota ? "Out of Quota (Dilewati)" : "Gagal"}
                      </span>
                    ))}
                  </>
                ) : (
                  <>
                    {planMeta?.model && (
                      <span className={"td-model-badge" + (planMeta.fallbackUsed ? " is-fallback" : "")}>
                        Strategist: {shortModelLabel(planMeta.model)}
                        {planMeta.usedSearch ? " + Search" : ""}
                        {planMeta.fallbackUsed ? " (Fallback)" : ""}
                      </span>
                    )}
                    {judgeMeta?.model && (
                      <span className={"td-model-badge" + (judgeMeta.fallbackUsed ? " is-fallback" : "")}>
                        Judge: {shortModelLabel(judgeMeta.model)}
                        {judgeMeta.fallbackUsed ? " (Fallback)" : ""}
                      </span>
                    )}
                  </>
                )}
              </div>
              {((planMeta?.attemptedErrors && planMeta.attemptedErrors.length > 0) ||
                (judgeMeta?.attemptedErrors && judgeMeta.attemptedErrors.length > 0)) && (
                <div className="td-fallback-log">
                  <strong>Catatan AI Fallback:</strong>{" "}
                  {Array.from(
                    new Set([
                      ...(planMeta?.attemptedErrors || []),
                      ...(judgeMeta?.attemptedErrors || [])
                    ])
                  ).join(" | ")}
                </div>
              )}
            </div>
          )}

          {/* 5-SEAT ROUNDTABLE DISCUSSION (4 AI + KAMU) */}
          <div ref={roundtableRef}>
          <DeskRoundtable
            accountSettings={accountSettings}
            symbol={symInfo.base}
            tvSymbol={symInfo.tvSymbol}
            analysisMode={analysisMode}
            running={running}
            stepLabel={stepLabel}
            marketData={marketData}
            plan={plan}
            planMeta={planMeta}
            judge={judge}
            judgeMeta={judgeMeta}
            finalVerdict={finalVerdict}
            cfgState={cfgState}
            existingHolding={existingHolding}
            existingLots={existingLots}
            existingWeightPct={existingWeightPct}
            capitalNum={capitalNum}
            cashRdnValue={cashRdnValue}
            personalProfile={personalProfile}
          />
          </div>

          {/* INTERMEDIATE MARKET SNAPSHOT WHILE WAITING FOR AI JUDGE */}
          {marketData && !judge && (
            <div className="ed-ledger-sm">
              <div className="ed-metric">
                <span className="ed-lbl">
                  {marketData.tvSymbol} · Close ({marketData.metrics.date})
                </span>
                <strong className="mini-stat-val num-cell">
                  {formatRpWhole(marketData.metrics.last_close)}
                </strong>
                <span
                  className={
                    "kpi-meta num-cell " +
                    (marketData.metrics.chg_1d_pct >= 0 ? "text-success" : "text-danger")
                  }
                >
                  1d {marketData.metrics.chg_1d_pct >= 0 ? "+" : ""}
                  {marketData.metrics.chg_1d_pct}% · RSI {marketData.metrics.rsi14}
                </span>
              </div>
              <div className="ed-metric">
                <span className="ed-lbl">ATR14 &amp; SMA</span>
                <strong className="mini-stat-val num-cell">
                  {formatRpWhole(marketData.metrics.atr14)}
                </strong>
                <span className="kpi-meta num-cell">
                  SMA20 {formatRpWhole(marketData.metrics.sma20)} · SMA50 
                  {formatRpWhole(marketData.metrics.sma50)}
                </span>
              </div>
              <div className="ed-metric">
                <span className="ed-lbl">Likuiditas (Avg 20d)</span>
                <strong className="mini-stat-val num-cell">
                  {formatRpWhole(marketData.metrics.avg_turnover_rp)}
                </strong>
                <span className="kpi-meta num-cell">Min Rp 5.000.000.000/hr</span>
              </div>
              <div className="ed-metric">
                <span className="ed-lbl">Best Backtest</span>
                <strong
                  className={
                    "mini-stat-val num-cell " +
                    (marketData.backtest.total_return_pct >= 0 ? "text-success" : "text-danger")
                  }
                >
                  {marketData.backtest.total_return_pct >= 0 ? "+" : ""}
                  {marketData.backtest.total_return_pct}%
                </strong>
                <span className="kpi-meta num-cell">
                  Sharpe {marketData.backtest.sharpe ?? 0} · t-stat {marketData.backtest.t_stat ?? 0}
                </span>
              </div>
            </div>
          )}

          {/* ==================== EXECUTIVE DECISION CARD + 4 RESULT SUB-TABS ==================== */}
          {judge && finalVerdict && (
            <div className="td-result-shell">
              {/* 1. ALWAYS-VISIBLE EXECUTIVE DECISION CARD */}
              <div className={"td-verdict-banner " + getVerdictToneClass(finalVerdict)}>
                <div className="td-verdict-top">
                  <div className="title-with-badge">
                    <span className={"td-verdict-badge " + getVerdictToneClass(finalVerdict)}>
                      {finalVerdict}
                    </span>
                    <strong className="td-verdict-title">
                      {symInfo.tvSymbol} · {humanSummary?.actionTitle || (runAnalysisMode === "audit_position" ? "Audit Posisi" : String(judge.decision || "no trade").toUpperCase())}
                    </strong>
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={handleSaveJournal}
                    disabled={savingJournal}
                  >
                    <BookmarkCheck size={14} />
                    <span>{savingJournal ? "Menyimpan..." : "Simpan Jurnal"}</span>
                  </button>
                </div>

                <p className="td-verdict-thesis">
                  {humanSummary?.tldr || judge.thesis}
                </p>

                <div className="td-verdict-footer">
                  <span className="td-verdict-meta num-cell">
                    Close {formatRpWhole(marketData?.metrics?.last_close || 0)} ({marketData?.metrics?.date || "-"}) · Kas RDN{" "}
                    {formatRpWhole(cashRdnValue)}
                    {plan?.horizon ? ` · Horizon ${plan.horizon}` : ""}
                  </span>
                </div>
              </div>

              {/* COMPACT HARD-RULE / SIMULATION CALLOUT (ONLY WHEN TRIGGERED) */}
              {runAnalysisMode === "audit_position" &&
                posAudit &&
                posLawsEval &&
                (posLawsEval.overrideNote ||
                  (posLawsEval.finalAction.startsWith("ADD") && posLawsEval.numbers.finalAddLots > 0)) && (
                  <div className="td-audit-callout">
                    {posLawsEval.overrideNote && (
                      <div className="text-danger">
                        <strong>Proteksi Hard Rule:</strong> {posLawsEval.overrideNote}
                      </div>
                    )}
                    {posLawsEval.finalAction.startsWith("ADD") &&
                      posLawsEval.numbers.finalAddLots > 0 && (
                        <div className="td-sim-avg-pill num-cell">
                          Simulasi Tambah <strong>+{posLawsEval.numbers.finalAddLots} lot</strong> @{" "}
                          {formatRpWhole(posAudit.addPrice)} (
                          {formatRpWhole(posLawsEval.numbers.finalAddValueRp)}) → Avg Baru{" "}
                          <strong>{formatRpWhole(posLawsEval.numbers.finalProjectedAvg)}</strong>
                        </div>
                      )}
                  </div>
                )}

              {/* 5 KEY LEVEL BOXES (ALWAYS VISIBLE AT A GLANCE) */}
              {runAnalysisMode === "audit_position" && posAudit && posLawsEval && (
                <div className="td-levels-grid">
                  <div className="td-level-box">
                    <span className="ed-lbl">Avg Kamu vs Close</span>
                    <strong className="mini-stat-val num-cell">
                      {formatRpWhole(posAudit.avgPrice)}
                    </strong>
                    <span
                      className={
                        "kpi-meta num-cell " +
                        (posAudit.livePnlRp >= 0 ? "text-success" : "text-danger")
                      }
                    >
                      {posAudit.livePnlRp >= 0 ? "+" : ""}
                      {posAudit.livePnlPct.toFixed(2)}% ({posAudit.livePnlRp >= 0 ? "+" : ""}
                      {formatRpWhole(posAudit.livePnlRp)})
                    </span>
                  </div>

                  <div className="td-level-box">
                    <span className="ed-lbl">Trailing Stop / Cut Loss</span>
                    <strong className="mini-stat-val num-cell text-danger">
                      {formatRpWhole(posAudit.trailingStop)}
                    </strong>
                    <span className="kpi-meta num-cell">
                      {posAudit.isBreakevenProtected
                        ? "RISK-FREE (di atas Avg)"
                        : "P&L di Stop: " + formatRpWhole(posAudit.pnlAtStopRp)}
                    </span>
                  </div>

                  <div className="td-level-box">
                    <span className="ed-lbl">Target 1 / Target 2</span>
                    <strong className="mini-stat-val num-cell text-success">
                      {formatRpWhole(posAudit.target1)} / {formatRpWhole(posAudit.target2)}
                    </strong>
                    <span className="kpi-meta num-cell">
                      Forward R:R {posAudit.rewardRiskFromLive.toFixed(2)}R
                    </span>
                  </div>

                  <div className="td-level-box">
                    <span className="ed-lbl">Aksi Lot Disarankan</span>
                    <strong className="mini-stat-val num-cell">
                      {posLawsEval.finalAction.startsWith("ADD")
                        ? "+" + posLawsEval.numbers.finalAddLots + " lot"
                        : posLawsEval.finalAction === "TRIM"
                        ? "-" + posLawsEval.numbers.suggestedTrimLots + " lot"
                        : posLawsEval.finalAction === "EXIT"
                        ? "Jual " + posAudit.lots + " lot"
                        : "Tahan " + posAudit.lots + " lot"}
                    </strong>
                    <span className="kpi-meta num-cell">
                      {posLawsEval.finalAction.startsWith("ADD")
                        ? "Area beli: " + formatRpWhole(posAudit.addPrice)
                        : "Bobot: " + posAudit.weightPct.toFixed(1) + "% ekuitas"}
                    </span>
                  </div>

                  <div className="td-level-box">
                    <span className="ed-lbl">Sisa Ruang Cap 20%</span>
                    <strong className="mini-stat-val num-cell">
                      {formatRpWhole(posAudit.remainingRoomRp)}
                    </strong>
                    <span className="kpi-meta num-cell">
                      Risiko ke Stop: {formatRpWhole(posAudit.downsideToStopRp)} (
                      {posAudit.downsideToStopPctCap.toFixed(2)}%)
                    </span>
                  </div>
                </div>
              )}

              {runAnalysisMode === "new_trade" && sizing && (
                <div className="td-levels-grid">
                  <div className="td-level-box">
                    <span className="ed-lbl">Entry (Fraksi BEI)</span>
                    <strong className="mini-stat-val num-cell">{formatRpWhole(sizing.entry)}</strong>
                    <span className="kpi-meta num-cell">
                      {sizing.entryVsLastPct >= 0 ? "+" : ""}
                      {sizing.entryVsLastPct.toFixed(2)}% vs close
                    </span>
                  </div>
                  <div className="td-level-box">
                    <span className="ed-lbl">Stop Loss</span>
                    <strong className="mini-stat-val num-cell text-danger">
                      {formatRpWhole(sizing.stop)}
                    </strong>
                    <span className="kpi-meta num-cell">
                      {sizing.stopInAtr !== null ? sizing.stopInAtr.toFixed(2) + " ATR" : "-"}
                    </span>
                  </div>
                  <div className="td-level-box">
                    <span className="ed-lbl">Target 1 (1R) / Target 2</span>
                    <strong className="mini-stat-val num-cell text-success">
                      {formatRpWhole(sizing.target1)} / {formatRpWhole(sizing.target2)}
                    </strong>
                    <span className="kpi-meta num-cell">R:R {sizing.rewardRisk.toFixed(2)}R</span>
                  </div>
                  <div className="td-level-box">
                    <span className="ed-lbl">Ukuran Posisi Aman</span>
                    <strong className="mini-stat-val num-cell">
                      {finalLots} lot 
                      <span className="muted">
                        ({(finalLots * 100).toLocaleString("id-ID")} lbr)
                      </span>
                    </strong>
                    <span className="kpi-meta num-cell">
                      Risiko: {formatRpWhole(finalRiskRp)}
                      {sizing.cashCapped ? " · Dibatasi Kas RDN" : ""}
                    </span>
                  </div>
                  <div className="td-level-box">
                    <span className="ed-lbl">Nilai Posisi</span>
                    <strong className="mini-stat-val num-cell">
                      {formatRpWhole(finalPositionRp)}
                    </strong>
                    <span className="kpi-meta num-cell">
                      {capitalNum > 0
                        ? ((finalPositionRp / capitalNum) * 100).toFixed(1) + "% dari ekuitas"
                        : "-"}
                    </span>
                  </div>
                </div>
              )}

              {/* 2. CLEAN 4-SUBTAB RESULT EXPLORER (NO LONG WALL OF TEXT) */}
              <div className="td-result-tabs td-scroll-rail" role="tablist" aria-label="Detail Hasil IDX Desk">
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === "exec"}
                  className={"td-result-tab" + (resultTab === "exec" ? " is-active" : "")}
                  onClick={() => setResultTab("exec")}
                >
                  Ringkasan &amp; Eksekusi
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === "debate"}
                  className={"td-result-tab" + (resultTab === "debate" ? " is-active" : "")}
                  onClick={() => setResultTab("debate")}
                >
                  Debat &amp; Berita
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === "rules"}
                  className={"td-result-tab" + (resultTab === "rules" ? " is-active" : "")}
                  onClick={() => setResultTab("rules")}
                >
                  <span>Aturan &amp; Backtest</span>
                  {issueLawCount > 0 && (
                    <span className="td-tab-count">{issueLawCount}</span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === "pine"}
                  className={"td-result-tab" + (resultTab === "pine" ? " is-active" : "")}
                  onClick={() => setResultTab("pine")}
                >
                  Script TV (Opsional)
                </button>
              </div>

              {/* SUB-TAB 1: RINGKASAN CEPAT (5 DETIK) + DETAIL LENGKAP AI (COLLAPSIBLE) */}
              {resultTab === "exec" && (
                <div className="td-result-pane">
                  {/* A. KARTU RINGKASAN CEPAT — SCANNABLE, TANPA JARGON BERAT */}
                  {humanSummary && (
                    <div className="td-quick-card">
                      <div className="td-quick-head">
                        <div>
                          <h3>Ringkasan Cepat</h3>
                          <span className="muted">
                            Inti keputusan dalam 5 detik · detail penuh AI tetap tersimpan di bawah
                          </span>
                        </div>
                        <div className="td-quick-head-right">
                          <button
                            type="button"
                            className="adv-verified-pill"
                            onClick={() => {
                              if (roundtableRef.current) {
                                roundtableRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
                              }
                            }}
                            title="Lihat debat 4 Analis di meja Roundtable"
                          >
                            <AdvisorStack
                              ids={["deepseek", "nvidia", "gemini", "zai"]}
                              ownerVariant={ownerVariant}
                              size={20}
                            />
                            <span>Diverifikasi 4 Analis</span>
                          </button>
                          <span className="muted num-cell">
                            {marketData?.metrics?.date || "-"}
                          </span>
                        </div>
                      </div>

                      {/* 3 Traffic-Light Quick Check Cards */}
                      <div className="td-qcheck-grid">
                        {humanSummary.checks.map((ck, idx) => (
                          <div key={idx} className={"td-qcheck-item is-" + ck.tone}>
                            <div className="td-qcheck-top">
                              <span className="td-qcheck-lbl">{ck.label}</span>
                              <span className={"td-qcheck-dot is-" + ck.tone} aria-hidden="true" />
                            </div>
                            <strong className="td-qcheck-status num-cell">{ck.status}</strong>
                            <p className="td-qcheck-detail num-cell">{ck.detail}</p>
                          </div>
                        ))}
                      </div>

                      {/* Visual Horizontal Price Map (Stop -> Live -> Target 1 -> Target 2) */}
                      {humanSummary.priceMap && (
                        <div className="td-pmap-card">
                          <div className="td-pmap-head">
                            <span className="td-qcheck-lbl">Peta Harga (Stop → Sekarang → Target)</span>
                            <span className="td-pmap-span num-cell">
                              {humanSummary.priceMap.downsidePct !== null && (
                                <span className="text-danger">
                                  Risiko {humanSummary.priceMap.downsidePct}%
                                </span>
                              )}
                              {humanSummary.priceMap.downsidePct !== null &&
                                humanSummary.priceMap.upsidePct !== null && <span> · </span>}
                              {humanSummary.priceMap.upsidePct !== null && (
                                <span className="text-success">
                                  Potensi +{humanSummary.priceMap.upsidePct}%
                                </span>
                              )}
                            </span>
                          </div>

                          <div className="td-pmap-track" aria-hidden="true">
                            {humanSummary.priceMap.stopPct < humanSummary.priceMap.livePct && (
                              <div
                                className="td-pmap-zone is-risk"
                                style={{
                                  left: `${humanSummary.priceMap.stopPct}%`,
                                  width: `${Math.max(2, humanSummary.priceMap.livePct - humanSummary.priceMap.stopPct)}%`
                                }}
                              />
                            )}
                            {humanSummary.priceMap.targetPct > humanSummary.priceMap.livePct && (
                              <div
                                className="td-pmap-zone is-reward"
                                style={{
                                  left: `${humanSummary.priceMap.livePct}%`,
                                  width: `${Math.max(2, humanSummary.priceMap.targetPct - humanSummary.priceMap.livePct)}%`
                                }}
                              />
                            )}
                            {humanSummary.priceMap.markers.map((mk) => (
                              <span
                                key={mk.id}
                                className={"td-pmap-pin is-" + mk.tone}
                                style={{ left: `${mk.pct}%` }}
                                title={`${mk.label}: ${formatRpWhole(mk.price)}`}
                              />
                            ))}
                          </div>

                          <div className="td-pmap-legend num-cell">
                            {humanSummary.priceMap.markers.map((mk) => (
                              <div key={mk.id} className={"td-pmap-chip is-" + mk.tone}>
                                <span className="td-pmap-chip-lbl">{mk.label}</span>
                                <strong>{formatRpWhole(mk.price)}</strong>
                                {mk.id !== "live" && (
                                  <span className="td-pmap-chip-diff">
                                    {mk.diffPct > 0 ? "+" : ""}
                                    {mk.diffPct}%
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* 2-Column Practical Action Steps & Cautions */}
                      <div className="td-qaction-grid">
                        <div className="td-qaction-box">
                          <div className="td-qcheck-lbl">Langkah Praktis</div>
                          <ul className="td-qlist num-cell">
                            {humanSummary.steps.map((st, idx) => (
                              <li key={idx}>{st}</li>
                            ))}
                          </ul>
                        </div>

                        <div className="td-qaction-box">
                          <div className="td-qcheck-lbl">Perlu Diwaspadai</div>
                          <ul className="td-qlist is-caution num-cell">
                            {humanSummary.cautions.map((ct, idx) => (
                              <li key={idx}>{ct}</li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {humanSummary.newsHighlight && (
                        <div className="td-qnews-strip">
                          <span className="td-qcheck-lbl">Katalis / Berita Terkini:</span>{" "}
                          <span>{humanSummary.newsHighlight}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* B. DETAIL LENGKAP RESPON AI (100% UTUH — TERLIPAT SECARA DEFAULT) */}
                  <div className="td-brief-card td-detail-collapsible">
                    <button
                      type="button"
                      className={"td-detail-toggle" + (showFullAiDetail ? " is-open" : "")}
                      onClick={() => setShowFullAiDetail((v) => !v)}
                      aria-expanded={showFullAiDetail}
                    >
                      <span className="td-detail-toggle-left">
                        <FileText size={14} />
                        <strong>Detail Lengkap Respon AI &amp; Angka Teknis</strong>
                        <span className="muted">
                          (Tesis penuh, SMA/RSI/ATR, Sisi Lawan, &amp; Rencana Aksi)
                        </span>
                      </span>
                      <span className="td-detail-toggle-right">
                        <span>{showFullAiDetail ? "Sembunyikan" : "Buka Detail"}</span>
                        {showFullAiDetail ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </span>
                    </button>

                    {showFullAiDetail && (
                      <div className="td-brief-list td-detail-body">
                        {(judge.thesis || judge.avg_down_verdict) && (
                          <div className="td-brief-row">
                            <div className="td-brief-lbl">
                              <span className="td-brief-num">00</span>
                              <span>Tesis Penuh AI</span>
                              <span className="td-src-tag is-ai">AI</span>
                            </div>
                            <div className="td-brief-body">
                              {judge.thesis && <p className="td-brief-p">{judge.thesis}</p>}
                              {judge.avg_down_verdict && judge.avg_down_verdict !== judge.thesis && (
                                <p className="td-brief-p muted">
                                  <strong>Audit Average Down:</strong> {judge.avg_down_verdict}
                                </p>
                              )}
                            </div>
                          </div>
                        )}
                      <div className="td-brief-row">
                        <div className="td-brief-lbl">
                          <span className="td-brief-num">01</span>
                          <span>Situasi</span>
                          <span className="td-src-tag is-fact">Fakta</span>
                        </div>
                        <div className="td-brief-body">
                          {plan?.situation_summary ||
                            `${symInfo.tvSymbol} tutup di ${formatRpWhole(marketData?.metrics?.last_close || 0)} (${marketData?.metrics?.date || "-"}), IHSG ${marketData?.macro?.ihsg?.regime || "-"}, bobot Top-3 portofolio ${portfolioConcentration.top3Pct}%, kas RDN ${formatRpWhole(cashRdnValue)}.`}
                        </div>
                      </div>

                      {((Array.isArray(plan?.key_findings) && plan.key_findings.length > 0) ||
                        (Array.isArray(judge?.reasons) && judge.reasons.length > 0)) && (
                        <div className="td-brief-row">
                          <div className="td-brief-lbl">
                            <span className="td-brief-num">02</span>
                            <span>Temuan Utama</span>
                          </div>
                          <div className="td-brief-body">
                            <ul className="td-brief-ul">
                              {(Array.isArray(plan?.key_findings) && plan.key_findings.length > 0
                                ? plan.key_findings
                                : judge.reasons
                              )
                                .slice(0, 3)
                                .map((f, idx) => (
                                  <li key={idx}>{f}</li>
                                ))}
                            </ul>
                          </div>
                        </div>
                      )}

                      <div className="td-brief-row">
                        <div className="td-brief-lbl">
                          <span className="td-brief-num">03</span>
                          <span>Risiko &amp; Batal</span>
                          <span className="td-src-tag is-ai">AI</span>
                        </div>
                        <div className="td-brief-body">
                          {Array.isArray(judge?.unpaid_risks) && judge.unpaid_risks.length > 0 && (
                            <p className="td-brief-p">
                              <strong>Tak terkompensasi:</strong> {judge.unpaid_risks.slice(0, 2).join("; ")}.
                            </p>
                          )}
                          {Array.isArray(judge?.paid_risks) && judge.paid_risks.length > 0 && (
                            <p className="td-brief-p">
                              <strong>Terkompensasi:</strong> {judge.paid_risks.slice(0, 2).join("; ")}.
                            </p>
                          )}
                          <p className="td-brief-p muted">
                            <strong>Batal jika:</strong> {judge.invalidation || "-"}
                          </p>
                        </div>
                      </div>

                      {judge.edge && (
                        <div className="td-brief-row">
                          <div className="td-brief-lbl">
                            <span className="td-brief-num">04</span>
                            <span>Argumen AI</span>
                            <span className="td-src-tag is-ai">AI</span>
                          </div>
                          <div className="td-brief-body">
                            <p className="td-brief-p">{judge.edge}</p>
                            {judge.other_side && (
                              <p className="td-brief-p muted">
                                <strong>Sisi lawan:</strong> {judge.other_side}
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      {Array.isArray(marketData?.fundamentals?.notes) &&
                        marketData.fundamentals.notes.length > 0 && (
                          <div className="td-brief-row">
                            <div className="td-brief-lbl">
                              <span className="td-brief-num">—</span>
                              <span>Fundamental</span>
                              <span className="td-src-tag is-fact">Fakta</span>
                            </div>
                            <div className="td-brief-body muted">
                              {marketData.fundamentals.notes.join(" · ")}
                            </div>
                          </div>
                        )}

                      <div className="td-brief-row">
                        <div className="td-brief-lbl">
                          <span className="td-brief-num">05</span>
                          <span>Rencana Aksi</span>
                        </div>
                        <div className="td-brief-body">
                          <p className="td-brief-p">
                            {judge.action_trigger ||
                              (execPlan?.active
                                ? `Eksekusi ${finalLots} lot sesuai rencana 2-tranche di bawah; patuhi batas stop loss ${formatRpWhole(execPlan.stop || sizing?.stop || posAudit?.trailingStop || 0)}.`
                                : "Tahan / tunggu konfirmasi struktur harga sebelum masuk modal baru.")}
                          </p>
                          {Number.isFinite(Number(judge.p_win)) && (
                            <p className="td-brief-p muted" style={{ fontSize: "0.76rem" }}>
                              Catatan: p_win AI {Math.round(Number(judge.p_win) * 100)}% hanya asumsi model, bukan jaminan.
                            </p>
                          )}
                        </div>
                      </div>
                      </div>
                    )}
                  </div>
                  {execPlan && execPlan.active && (
                    <div className="td-subbox">
                      <div className="card-header">
                        <h3>Rencana Eksekusi Stockbit (Split 2-Tranche T1 / T2)</h3>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            handleCopyText(
                              execPlan.checklistText,
                              "Checklist order Stockbit disalin ke clipboard."
                            )
                          }
                        >
                          <Copy size={14} />
                          <span>Salin Order Plan</span>
                        </button>
                      </div>
                      <div className="td-tranche-grid">
                        {execPlan.tranches.map((tr, i) => (
                          <div key={i} className="td-level-box">
                            <span className="ed-lbl">{tr.label}</span>
                            <strong className="mini-stat-val num-cell">
                              {tr.lots} lot @ {formatRpWhole(tr.price)}
                            </strong>
                            <span className="kpi-meta">{tr.note}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {marketData && (
                    <>
                      <div className="ed-ledger-sm">
                        <div className="ed-metric">
                          <span className="ed-lbl">
                            {marketData.tvSymbol} · Close ({marketData.metrics.date})
                          </span>
                          <strong className="mini-stat-val num-cell">
                            {formatRpWhole(marketData.metrics.last_close)}
                          </strong>
                          <span
                            className={
                              "kpi-meta num-cell " +
                              (marketData.metrics.chg_1d_pct >= 0 ? "text-success" : "text-danger")
                            }
                          >
                            1d {marketData.metrics.chg_1d_pct >= 0 ? "+" : ""}
                            {marketData.metrics.chg_1d_pct}% · 20d 
                            {marketData.metrics.chg_20d_pct >= 0 ? "+" : ""}
                            {marketData.metrics.chg_20d_pct}% · RSI {marketData.metrics.rsi14}
                          </span>
                        </div>

                        <div className="ed-metric">
                          <span className="ed-lbl">ATR14 &amp; Moving Averages</span>
                          <strong className="mini-stat-val num-cell">
                            {formatRpWhole(marketData.metrics.atr14)}
                          </strong>
                          <span className="kpi-meta num-cell">
                            SMA20 {formatRpWhole(marketData.metrics.sma20)} · SMA50 
                            {formatRpWhole(marketData.metrics.sma50)}
                          </span>
                        </div>

                        <div className="ed-metric">
                          <span className="ed-lbl">Likuiditas Harian (Avg 20d)</span>
                          <strong className="mini-stat-val num-cell">
                            {formatRpWhole(marketData.metrics.avg_turnover_rp)}
                          </strong>
                          <span className="kpi-meta num-cell">
                            {marketData.macro?.ihsg
                              ? "IHSG " +
                                marketData.macro.ihsg.last.toLocaleString("id-ID") +
                                " (" +
                                marketData.macro.ihsg.regime +
                                ")"
                              : "Min Rp 5.000.000.000/hr"}
                          </span>
                        </div>

                        <div className="ed-metric">
                          <span className="ed-lbl">Best Backtest (Fee 0,40%)</span>
                          <strong
                            className={
                              "mini-stat-val num-cell " +
                              (marketData.backtest.total_return_pct >= 0
                                ? "text-success"
                                : "text-danger")
                            }
                          >
                            {marketData.backtest.total_return_pct >= 0 ? "+" : ""}
                            {marketData.backtest.total_return_pct}%
                          </strong>
                          <span className="kpi-meta num-cell">
                            Sharpe {marketData.backtest.sharpe ?? 0} · t-stat 
                            {marketData.backtest.t_stat ?? 0} · B&amp;H 
                            {marketData.backtest.buy_hold_return_pct >= 0 ? "+" : ""}
                            {marketData.backtest.buy_hold_return_pct}%
                          </span>
                        </div>
                      </div>

                      {marketData.fundamentals && marketData.fundamentals.available && (
                        <div className="td-fund-strip num-cell">
                          <span
                            className={
                              "rule-pill " +
                              (marketData.fundamentals.quality_score >= 4
                                ? "rule-profit"
                                : marketData.fundamentals.quality_score >= 2
                                ? "rule-warn"
                                : "rule-danger")
                            }
                          >
                            Quality {marketData.fundamentals.quality_score}/5 (
                            {marketData.fundamentals.quality_label})
                          </span>
                          {marketData.fundamentals.per !== null && (
                            <span>
                              PER <strong>{marketData.fundamentals.per}x</strong>
                            </span>
                          )}
                          {marketData.fundamentals.pbv !== null && (
                            <span>
                              PBV <strong>{marketData.fundamentals.pbv}x</strong>
                            </span>
                          )}
                          {marketData.fundamentals.roe_pct !== null && (
                            <span>
                              ROE <strong>{marketData.fundamentals.roe_pct}%</strong>
                            </span>
                          )}
                          {marketData.fundamentals.profit_margin_pct !== null && (
                            <span>
                              Margin <strong>{marketData.fundamentals.profit_margin_pct}%</strong>
                            </span>
                          )}
                          {marketData.fundamentals.debt_to_equity !== null && (
                            <span>
                              DER <strong>{marketData.fundamentals.debt_to_equity}x</strong>
                            </span>
                          )}
                          {marketData.fundamentals.div_yield_pct !== null && (
                            <span>
                              Div Yield <strong>{marketData.fundamentals.div_yield_pct}%</strong>
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* SUB-TAB 2: BULL / BEAR / RISK & BERITA TERKINI */}
              {resultTab === "debate" && (
                <div className="td-result-pane">
                  <div className="td-debate-grid">
                    <div className="td-debate-col is-bull">
                      <strong className="text-success">Bull Case</strong>
                      <div className="muted">{judge.bull_case}</div>
                    </div>
                    <div className="td-debate-col is-bear">
                      <strong className="text-danger">Bear Case</strong>
                      <div className="muted">{judge.bear_case}</div>
                    </div>
                    <div className="td-debate-col is-risk">
                      <strong className="td-text-blue">Risk Officer &amp; Invalidation</strong>
                      <div className="muted">{judge.risk_officer_note}</div>
                      <div className="muted mt-1">
                        <strong>Batal jika:</strong> {judge.invalidation}
                      </div>
                    </div>
                  </div>

                  {(plan?.news_summary || (marketData?.news && marketData.news.length > 0)) && (
                    <div className="td-news-strip">
                      <AlertTriangle size={14} className="td-text-blue shrink-0" />
                      <div>
                        {plan?.news_summary && (
                          <div className="muted">
                            <strong>Sentimen &amp; Berita Terkini:</strong> {plan.news_summary}
                          </div>
                        )}
                        {marketData?.news && marketData.news.length > 0 && (
                          <div className="td-news-list">
                            {marketData.news.slice(0, 4).map((n, i) => {
                              const safeHref = sanitizeExternalHttpUrl(n.link);
                              return (
                                <div key={i} className="td-news-item">
                                  •{" "}
                                  {safeHref ? (
                                    <a href={safeHref} target="_blank" rel="noopener noreferrer">
                                      {n.title}
                                    </a>
                                  ) : (
                                    n.title
                                  )}
                                  {n.source ? " (" + n.source + ")" : ""}
                                  {n.pubDate ? " · " + n.pubDate : ""}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SUB-TAB 3: ATURAN RISIKO (FILTERABLE) + 4-STRATEGY BACKTEST */}
              {resultTab === "rules" && (
                <div className="td-result-pane">
                  <div className="td-subbox">
                    <div className="card-header">
                      <div className="title-with-badge">
                        <h3>
                          {runAnalysisMode === "audit_position"
                            ? "11 Hard Rules Audit Posisi IDX"
                            : "18 Trading Laws & Hard Rules IDX"}
                        </h3>
                        <span
                          className={
                            "rule-pill " +
                            (finalVerdict === "GO" ||
                            finalVerdict === "HOLD" ||
                            finalVerdict.startsWith("ADD")
                              ? "rule-profit"
                              : finalVerdict === "GO SMALLER" || finalVerdict === "TRIM"
                              ? "rule-warn"
                              : "rule-danger")
                          }
                        >
                          {finalVerdict}
                        </span>
                      </div>
                      <div className="td-mode-pills">
                        <button
                          type="button"
                          className={"td-mode-pill" + (lawsFilter === "all" ? " is-active" : "")}
                          onClick={() => setLawsFilter("all")}
                        >
                          Semua ({activeLawResults.length})
                        </button>
                        <button
                          type="button"
                          className={"td-mode-pill" + (lawsFilter === "issues" ? " is-active" : "")}
                          onClick={() => setLawsFilter("issues")}
                        >
                          Fail &amp; Cut ({issueLawCount})
                        </button>
                      </div>
                    </div>

                    {!filteredLawResults.length ? (
                      <div className="muted">
                        Bersih — seluruh aturan risiko lulus (PASS).
                      </div>
                    ) : (
                      <div className="td-law-list td-law-list-tall">
                        {filteredLawResults.map((lr) => (
                          <div key={lr.id} className="td-law-row">
                            <div>
                              <strong>{lr.name}</strong>
                              <div className="muted">{lr.detail}</div>
                            </div>
                            <span
                              className={
                                "rule-pill " +
                                (lr.status === "pass"
                                  ? "rule-profit"
                                  : lr.status === "cut"
                                  ? "rule-warn"
                                  : "rule-danger")
                              }
                            >
                              {lr.status.charAt(0).toUpperCase() + lr.status.slice(1).toLowerCase()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {Array.isArray(marketData?.backtest?.strategies) &&
                    marketData.backtest.strategies.length > 0 && (
                      <div className="td-subbox">
                        <div className="card-header">
                          <h3>4 Strategi Backtest Lokal (Lag=1, Fee IDX 0,40% PP)</h3>
                          <span className="muted">t-stat &gt;= 2.0 = konsistensi layak</span>
                        </div>
                        <div className="table-responsive td-desktop-table">
                          <table className="data-table ed-table">
                            <thead>
                              <tr>
                                <th>Strategi</th>
                                <th className="text-right">Total Return</th>
                                <th className="text-right">CAGR</th>
                                <th className="text-right">Sharpe</th>
                                <th className="text-right">t-stat</th>
                                <th className="text-right">Max DD</th>
                                <th className="text-right">Win Rate</th>
                              </tr>
                            </thead>
                            <tbody>
                              {marketData.backtest.strategies.map((st) => {
                                const isBest = st.id === marketData.backtest.best_strategy;
                                return (
                                  <tr key={st.id}>
                                    <td>
                                      <strong>{st.label}</strong>
                                      {isBest && <span className="src-mini">Terbaik</span>}
                                    </td>
                                    <td
                                      className={
                                        "text-right num-cell " +
                                        (st.total_return_pct >= 0 ? "text-success" : "text-danger")
                                      }
                                    >
                                      {st.total_return_pct >= 0 ? "+" : ""}
                                      {st.total_return_pct}%
                                    </td>
                                    <td className="text-right num-cell">
                                      {st.cagr_pct >= 0 ? "+" : ""}
                                      {st.cagr_pct}%
                                    </td>
                                    <td className="text-right num-cell">
                                      <strong>{st.sharpe}</strong>
                                    </td>
                                    <td
                                      className={
                                        "text-right num-cell " +
                                        (st.reliable ? "text-success" : "muted")
                                      }
                                    >
                                      {st.t_stat}
                                      {st.reliable ? " ✓" : ""}
                                    </td>
                                    <td className="text-right num-cell text-danger">
                                      {st.max_dd_pct}%
                                    </td>
                                    <td className="text-right num-cell muted">
                                      {st.trades > 0
                                        ? st.win_rate_pct + "% (" + st.trades + ")"
                                        : "—"}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        <div className="td-mobile-cards">
                          {marketData.backtest.strategies.map((st) => {
                            const isBest = st.id === marketData.backtest.best_strategy;
                            return (
                              <div key={st.id + "-m"} className="td-m-card">
                                <div className="td-m-card-top">
                                  <div className="title-with-badge">
                                    <strong>{st.label}</strong>
                                    {isBest && <span className="src-mini">Terbaik</span>}
                                  </div>
                                  <strong
                                    className={
                                      "num-cell " +
                                      (st.total_return_pct >= 0 ? "text-success" : "text-danger")
                                    }
                                  >
                                    {st.total_return_pct >= 0 ? "+" : ""}
                                    {st.total_return_pct}%
                                  </strong>
                                </div>
                                <div className="td-m-card-grid num-cell">
                                  <div>
                                    <span className="muted">CAGR</span>
                                    <strong>
                                      {st.cagr_pct >= 0 ? "+" : ""}
                                      {st.cagr_pct}%
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="muted">Sharpe · t-stat</span>
                                    <strong>
                                      {st.sharpe} · {st.t_stat}{st.reliable ? " ✓" : ""}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="muted">Max DD</span>
                                    <strong className="text-danger">{st.max_dd_pct}%</strong>
                                  </div>
                                  <div>
                                    <span className="muted">Win Rate</span>
                                    <strong>
                                      {st.trades > 0
                                        ? st.win_rate_pct + "% (" + st.trades + ")"
                                        : "—"}
                                    </strong>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                </div>
              )}

              {/* SUB-TAB 4: PINE SCRIPT V6 */}
              {resultTab === "pine" && (
                <div className="td-result-pane">
                  <div className="td-pine-box">
                    <div className="card-header">
                      <h3>TradingView Pine Script v6</h3>
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            handleCopyText(pineCode, "Pine Script v6 disalin ke clipboard.")
                          }
                        >
                          <Copy size={14} />
                          <span>Salin</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={handleDownloadPine}
                        >
                          <Download size={14} />
                          <span>.pine</span>
                        </button>
                      </div>
                    </div>
                    <div className="muted">
                      Tempel di TradingView Pine Editor pada chart 
                      <strong>{symInfo.tvSymbol}</strong> untuk menggambar garis 
                      <strong>Avg Price kamu</strong>, Stop, Target &amp; kotak Risiko/Reward
                      otomatis.
                    </div>
                    <pre className="td-pine-code td-pine-code-tall">{pineCode}</pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {!judge && !running && (
            <div className="ed-empty">
              Klik emiten berlabel <strong>Hold</strong> untuk mengaudit posisi saham kamu (
              <strong>Average Down / Hold / Trim / Exit</strong>), atau pakai tab 
              <strong>Risk Parity</strong> &amp; <strong>Screener IDX</strong> di atas untuk
              memindai seluruh portofolio dan saham LQ45 tanpa kuota AI.
            </div>
          )}
        </>
      )}
    </div>
  );
}
