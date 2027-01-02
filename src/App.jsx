import { validateCore, joinHistory, isCompleteSnapshot } from "./utils/syncSnapshot.js";
import React, { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Sparkles, LayoutGrid, ArrowLeftRight, TrendingUp, ArrowLeft, ShieldCheck } from "lucide-react";
import { STORAGE_KEYS } from "./config";
import {
  getSavedCredentials,
  saveCredentials,
  clearPassword,
  apiPost
} from "./services/sheetsApi";
import {
  getMonthKey,
  generateTxRefNo,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary
} from "./utils/formatters";
import {
  evaluateMorningPortfolioGuard,
  shouldAutoShowMorningGuard
} from "./utils/tradingLaws";
import {
  readCachedSnapshot,
  writeCachedSnapshot,
  clearCachedSnapshots
} from "./utils/localCache";
import { computeLiveCashState, getMonthEndMsFromYm } from "./utils/liveCashEngine";
import { computePersonalDna, buildCompactPersonalProfileForDesk } from "./utils/personalDna";
import { DEFAULT_BUDGET_CONFIG, normalizeBudgetConfig } from "./utils/budgetAnalytics";
import { computeDailyNetWorthSeries } from "./utils/dailyNetWorth";
import {
  normalizeStockTransactions,
  buildBehavioralAndAttributionAudit,
  computeNetWealthHistorySeries
} from "./utils/portfolioAnalytics";
import { buildDemoDataset } from "./utils/demoDataset";
import { isSoundEnabled, setSoundEnabled, playSoftClick } from "./utils/soundFx";
import LoginOverlay from "./components/LoginOverlay";
import Topbar from "./components/Topbar";
import OverviewTab from "./components/OverviewTab";

import {
  buildDefaultManualWalletAccounts,
  loadManualWalletAccounts,
  saveManualWalletAccounts,
  computeWalletSummary,
  applyWalletDeltaFromTransactions,
  upsertManualWalletAccount
} from "./utils/walletAccounts";
import PanelBoundary from "./components/PanelBoundary";
import Toast from "./components/Toast";

const TransactionsTab = lazy(() => import("./components/TransactionsTab"));
const PortfolioTab = lazy(() => import("./components/PortfolioTab"));
const IdxTradingDeskPanel = lazy(() => import("./components/IdxTradingDeskPanel"));
const BackupModal = lazy(() => import("./components/BackupModal"));
const MorningGuardModal = lazy(() => import("./components/MorningGuardModal"));
const DailyNetWorthPage = lazy(() => import("./components/DailyNetWorthPage"));
const WalletTab = lazy(() => import("./components/WalletTab"));
const AiChatWidget = lazy(() => import("./components/AiChatWidget"));

function ViewFallback({ label = "Memuat..." }) {
  return (
    <div className="muted" style={{ padding: "2rem 1rem", textAlign: "center", fontSize: "0.86rem" }}>
      {label}
    </div>
  );
}

const TABS = [
  { id: "overview", label: "Ringkasan", icon: LayoutGrid },
  { id: "transactions", label: "Transaksi", icon: ArrowLeftRight },
  { id: "portfolio", label: "Investasi", icon: TrendingUp }
];

export default function App() {
  const [theme, setTheme] = useState(
    () => localStorage.getItem(STORAGE_KEYS.THEME) || "dark"
  );
  const [soundEnabled, setSoundEnabledState] = useState(() => isSoundEnabled());
  const [demoMode, setDemoMode] = useState(false);
  const [activeTab, setActiveTab] = useState("overview");
  const [openBudgetOnTx, setOpenBudgetOnTx] = useState(false);
  const [txInitialFilter, setTxInitialFilter] = useState(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [advisorMounted, setAdvisorMounted] = useState(false);
  function openAdvisor() {
    setAdvisorMounted(true);
    setAiOpen(true);
  }
  const [backupOpen, setBackupOpen] = useState(false);
  const [morningGuardOpen, setMorningGuardOpen] = useState(false);
  const [dailyNwReturnTab, setDailyNwReturnTab] = useState("overview");
  const [dailyNwWindowDays, setDailyNwWindowDays] = useState(30);
  const [dailyNwMasked, setDailyNwMasked] = useState(false);
  const [syncingDailyNw, setSyncingDailyNw] = useState(false);
  const [morningReminderNum, setMorningReminderNum] = useState(1);
  const [morningLossPct, setMorningLossPct] = useState(() => {
    try {
      const n = Number(localStorage.getItem("pf_morning_guard_loss_pct_v1"));
      return Number.isFinite(n) && n >= 3 && n <= 40 ? n : 10;
    } catch (_) {
      return 10;
    }
  });
  const [holdCommitments, setHoldCommitments] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("pf_hold_commitments_v1") || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch (_) {
      return {};
    }
  });
  const [focusDeskRequest, setFocusDeskRequest] = useState(null);
  const [deskVerdictBadge, setDeskVerdictBadge] = useState(null);
  const [zenLocked, setZenLocked] = useState(true);

  const [topbarHidden, setTopbarHidden] = useState(false);
  const lastScrollYRef = useRef(0);
  const ambientBgRef = useRef(null);
  const [creds, setCreds] = useState(() => getSavedCredentials());
  const [loginVisible, setLoginVisible] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [syncStatus, setSyncStatus] = useState("...");
  const [syncing, setSyncing] = useState(false);

  const [categories, setCategories] = useState([]);
  const [categoryRules, setCategoryRules] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [cashPosition, setCashPosition] = useState({
    updated_at: "-",
    saldo_bca: 0,
    cash_rdn: 0,
    tagihan_cc: 0,
    aktual_cash: 0,
    keterangan: ""
  });
  const [cashAnchors, setCashAnchors] = useState({ BCA: null, RDN: null, CC: null });
  const [cashTransfers, setCashTransfers] = useState([]);
  const [monthlyBudgets, setMonthlyBudgets] = useState([]);
  const [budgetConfig, setBudgetConfig] = useState({ ...DEFAULT_BUDGET_CONFIG });
  const [aiConfig, setAiConfig] = useState({
    configured: false,
    deepseekConfigured: false,
    nvidiaConfigured: false,
    geminiConfigured: false,
    zaiConfigured: false,
    deepseekApiUrl: "https://api.deepseek.com/chat/completions",
    deepseekModel: "deepseek-chat",
    nvidiaApiUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
    nvidiaModel: "nvidia/nemotron-3-ultra-550b-a55b",
    geminiModel: "gemini-helium",
    zaiApiUrl: "https://openrouter.ai/api/v1/chat/completions",
    zaiModel: "z-ai/glm-5.3:free",
    provider: "deepseek",
    model: "deepseek-chat",
    apiUrl: "https://api.deepseek.com/chat/completions"
  });
  const [stockPortfolio, setStockPortfolio] = useState([]);
  const [mutualFunds, setMutualFunds] = useState([]);
  const [stockTransactions, setStockTransactions] = useState([]);
  const [stockbitCashflow, setStockbitCashflow] = useState([]);
  const [netWorthDaily, setNetWorthDaily] = useState([]);
  const [selectedOverviewMonth, setSelectedOverviewMonth] = useState("all");
  const [accountSettings, setAccountSettings] = useState(null);
  const [manualWalletAccounts, setManualWalletAccounts] = useState(() =>
    buildDefaultManualWalletAccounts()
  );
  const [contextSession, setContextSession] = useState(null);
  const [aiMemory, setAiMemory] = useState([]);

  const txEditSeqRef = useRef(new Map());
  const txSeqCounterRef = useRef(0);
  const budgetsSeqRef = useRef(0);
  const categoriesSeqRef = useRef(0);
  const aiMemorySeqRef = useRef(0);
  const validFromSeqRef = useRef(0);
  const loadSeqRef = useRef(0);
  const [syncPhase, setSyncPhase] = useState("loading");
  const completeAccount = useRef(null);
  const changeRevision = useRef(0);
  const [historyPartial, setHistoryPartial] = useState(false);

  useEffect(() => {
    if (demoMode) {
      setManualWalletAccounts(buildDefaultManualWalletAccounts());
      return;
    }
    if (!creds.apiUrl || loginVisible) {
      return;
    }
    setManualWalletAccounts(
      loadManualWalletAccounts(accountSettings, { accountKey: creds.apiUrl, demoMode })
    );
  }, [demoMode, creds.apiUrl, loginVisible, accountSettings?.owner_name]);

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const showToast = useCallback((message, type = "success") => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const handleUpdateManualWalletAccounts = useCallback(
    (nextAccounts, toastMsg = "") => {
      if (demoMode) {
        setManualWalletAccounts(Array.isArray(nextAccounts) ? nextAccounts : []);
        if (toastMsg) showToast(`${toastMsg} (Mode Demo)`, "success");
        return;
      }
      const saved = saveManualWalletAccounts(accountSettings, nextAccounts, {
        accountKey: creds.apiUrl,
        demoMode
      });
      setManualWalletAccounts(saved);
      if (toastMsg) showToast(toastMsg, "success");
    },
    [demoMode, creds.apiUrl, accountSettings, showToast]
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
  }, [theme]);

  const handleUnauthorized = useCallback((msg) => {
    setLoginError(msg);
    setLoginVisible(true);
  }, []);

  const post = useCallback(
    async (payload, overrideCreds = null) => {
      if (demoMode && !overrideCreds) {
        throw new Error(
          "Mode Demo: Aksi ke Google Apps Script / API AI dinonaktifkan untuk melindungi kuota & database."
        );
      }
      const activeCreds = overrideCreds || creds;
      // A read started before a local edit must not roll that edit back.
      if (/^(add|update|delete|batch|upsert|save|clear|setContext|nw_backfill)/.test(payload.action)) {
        changeRevision.current++;
      }
      return await apiPost({
        apiUrl: activeCreds.apiUrl,
        password: activeCreds.password,
        payload,
        onUnauthorized: handleUnauthorized
      });
    },
    [creds, demoMode, handleUnauthorized]
  );

  const applyDatasetToState = useCallback((d, isAutoLogin = false, options = {}) => {
    const isPartial = Boolean(d?.partialHistory);
    const preserveOlder = Boolean(
      options?.preserveOlderTx || (isPartial && options?.mergeRecentOnly)
    );
    const sortedCats = [...(d.categories || [])].sort((a, b) =>
      String(a.NAME || "").localeCompare(String(b.NAME || ""))
    );
    const normalizeRows = (rows) =>
      (rows || [])
        .map((tx) => ({
          ...tx,
          _id: Number(tx._id),
          id_category: Number(tx.id_category),
          type: Number(tx.type),
          date: Number(tx.date),
          amount: Number(tx.amount) || 0,
          desc: String(tx.desc || "")
        }))
        .sort((a, b) => b.date - a.date || b._id - a._id);
    const normalizedTx = normalizeRows(d.transactions);

    setHistoryPartial(isPartial);
    setCategories(sortedCats);
    setCategoryRules(d.categoryRules || []);
    setTransactions((prev) => {
      const inFlightOptimistic = isAutoLogin
        ? []
        : prev.filter((t) => Number(t._id) < 0);
      if (isPartial && preserveOlder && prev.length > 0) {
        const freshIdSet = new Set(normalizedTx.map((t) => Number(t._id)));
        const recentCutoffMs =
          normalizedTx.length > 0
            ? Math.min(...normalizedTx.map((t) => Number(t.date) || 0))
            : Infinity;
        const olderKept = prev.filter(
          (t) =>
            Number(t._id) >= 0 &&
            (Number(t.date) || 0) < recentCutoffMs &&
            !freshIdSet.has(Number(t._id))
        );
        return [...inFlightOptimistic, ...normalizedTx, ...olderKept].sort(
          (a, b) => b.date - a.date || b._id - a._id
        );
      }
      if (!inFlightOptimistic.length) return normalizedTx;
      return [...inFlightOptimistic, ...normalizedTx].sort(
        (a, b) => b.date - a.date || b._id - a._id
      );
    });
    setCashPosition(
      d.cashPosition || {
        updated_at: "-",
        saldo_bca: 0,
        cash_rdn: 0,
        tagihan_cc: 0,
        aktual_cash: 0,
        keterangan: ""
      }
    );
    if (d.settings) setAccountSettings(d.settings);
    if (d.cashAnchors) setCashAnchors(d.cashAnchors);
    if (Array.isArray(d.cashTransfers)) setCashTransfers(d.cashTransfers);
    setMonthlyBudgets(d.monthlyBudgets || []);
    if (d.budgetConfig) setBudgetConfig(normalizeBudgetConfig(d.budgetConfig));
    setContextSession(d.contextSession || null);
    if (d.aiConfig) setAiConfig(d.aiConfig);
    if (Array.isArray(d.aiMemory)) setAiMemory(d.aiMemory);
    setStockPortfolio(d.stockPortfolio || []);
    if (Array.isArray(d.mutualFunds) || !isPartial) {
      setMutualFunds(d.mutualFunds || []);
    }
    if (Array.isArray(d.stockTransactions) || !isPartial) {
      setStockTransactions(d.stockTransactions || []);
    }
    setStockbitCashflow(d.stockbitCashflow || []);
    if (Array.isArray(d.netWorthDaily) || !isPartial) {
      setNetWorthDaily(Array.isArray(d.netWorthDaily) ? d.netWorthDaily : []);
    }

    const currentMonth = getMonthKey(Date.now());
    const fallbackMonth = normalizedTx.length > 0 ? getMonthKey(normalizedTx[0].date) : "all";
    const defaultMonth = currentMonth !== "Unknown" ? currentMonth : fallbackMonth;
    setSelectedOverviewMonth((prev) => (prev === "all" && isAutoLogin ? defaultMonth : prev));

    return { sortedCats, normalizedTx };
  }, []);

  const loadAllData = useCallback(
    async (isAutoLogin = false, overrideCreds = null, hasWarmCache = false, silent = false) => {
      const activeCreds = overrideCreds || creds;
      if (!activeCreds.apiUrl || !activeCreds.password) {
        if (!silent) setLoginVisible(true);
        return false;
      }

      const loadSeq = ++loadSeqRef.current;

      let receivedCore = false;
      const revision = changeRevision.current;
      const keepSnapshot = completeAccount.current?.url === activeCreds.apiUrl;
      setSyncing(true);
      setSyncPhase("loading");
      if (!silent) {
        setSyncStatus(hasWarmCache ? "Cache lokal · Memperbarui…" : "Sync...");
      }

      try {
        let res;
        let tryingFull = keepSnapshot;
        try {
          // A warm screen already has a complete view. One full read avoids
          // two sequential Sheets scans and a mixed-time core/history pair.
          if (keepSnapshot) {
            res = await post({ action: "getAll" }, activeCreds);
            if (loadSeq !== loadSeqRef.current) return false;
            // Confirm a possible truncation via the counted core protocol.
            if (!isCompleteSnapshot(res.data) ||
                res.data.transactions.length < completeAccount.current.count) {
              tryingFull = false;
              res = await post({ action: "getCore" }, activeCreds);
            }
          } else {
            res = await post({ action: "getCore" }, activeCreds);
          }
        } catch (coreErr) {
          const coreMsg = String(coreErr?.message || "");
          if (/unknown action|aksi tidak dikenal|tidak dikenal|not supported|tidak didukung/i.test(coreMsg)) {
            res = tryingFull
              ? await post({ action: "getCore" }, activeCreds)
              : await post({ action: "getAll" }, activeCreds);
          } else {
            throw coreErr;
          }
        }
        if (loadSeq !== loadSeqRef.current) return false;
        // getCore omits the optional mutualFunds field on some deployments.
        // Only inherit it from a confirmed snapshot for this exact endpoint.
        const d = keepSnapshot && res.data && res.data.mutualFunds === undefined
          ? { ...res.data, mutualFunds: completeAccount.current.mutualFunds }
          : res.data;
        validateCore(d);
        if (revision !== changeRevision.current) throw new Error("Data berubah saat sinkronisasi.");
        const isPartial = Boolean(d.partialHistory);

        saveCredentials(activeCreds.apiUrl, activeCreds.password);
        setCreds(activeCreds);
        setLoginVisible(false);
        setLoginError("");

        // On a cold start keep the recent view interactive. On refresh keep
        // the last complete view together until both reads succeed.
        if (!isPartial || !keepSnapshot) {
          applyDatasetToState(d, isAutoLogin, {
            mergeRecentOnly: isPartial,
            preserveOlderTx: isPartial
          });
        }
        receivedCore = true;
        let finalCount = d.transactions.length;
        if (!isPartial) {
          // Simpan snapshot lengkap ke IndexedDB untuk Instant Load pada kunjungan berikutnya
          writeCachedSnapshot(activeCreds.apiUrl, d);
        } else {
          setSyncPhase("history");
          setSyncStatus(keepSnapshot ? "Memperbarui riwayat…" : "Memuat riwayat…");
          const hRes = await post({ action: "getHistory" }, activeCreds);
          if (loadSeq !== loadSeqRef.current) return false;
          if (revision !== changeRevision.current) throw new Error("Data berubah saat sinkronisasi.");
          const fullDataset = joinHistory(d, hRes.data);
          applyDatasetToState(fullDataset, false);
          finalCount = fullDataset.transactions.length;
          writeCachedSnapshot(activeCreds.apiUrl, fullDataset);
        }
        completeAccount.current = { url: activeCreds.apiUrl, mutualFunds: d.mutualFunds, count: finalCount, at: Date.now() };
        const time = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
        setSyncStatus(`${finalCount.toLocaleString("id-ID")} trx · ${time}`);
        setSyncPhase("live");
        if (!isAutoLogin && !silent) showToast("Tersinkron.", "success");
        return true;
      } catch (err) {
        if (loadSeq !== loadSeqRef.current) return false;
        const isAuthErr = /password|unauthorized|tidak valid/i.test(String(err?.message || ""));
        setSyncPhase("failed");
        if (!isAuthErr && (receivedCore || keepSnapshot || silent)) {
          const at = completeAccount.current?.at;
          const stamp = at ? new Date(at).toLocaleString("id-ID", {
            day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"
          }) : "";
          setSyncStatus(keepSnapshot
            ? `${navigator.onLine === false ? "Offline" : "Pembaruan gagal"} · Data terakhir ${stamp}`
            : "Riwayat belum lengkap · Saldo sementara");
        } else {
          setSyncStatus("Offline");
          showToast(err.message, "error");
          if (isAutoLogin || isAuthErr) {
            setLoginError(err.message);
            setLoginVisible(true);
          }
        }
        return false;
      } finally {
        if (loadSeq === loadSeqRef.current) setSyncing(false);
      }
    },
    [creds, post, showToast, applyDatasetToState]
  );

  const enterDemoMode = useCallback(
    (unlockImmediately = false) => {
      loadSeqRef.current += 1;
      completeAccount.current = null;
      setSyncPhase("demo");
      setSyncing(false);
      const demo = buildDemoDataset();
      setDemoMode(true);
      setLoginVisible(false);
      setLoginError("");
      const { normalizedTx } = applyDatasetToState(demo, true);
      if (unlockImmediately) setZenLocked(false);
      setSyncStatus(`Demo · ${normalizedTx.length} trx`);

    },
    [applyDatasetToState, showToast]
  );

  // Hydrate a validated snapshot before the first server refresh.
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      const params = new URLSearchParams(window.location.search);
      const wantDemo = params.get("demo") === "1" || params.get("autostart") === "1";
      const wantUnlocked = params.get("autostart") === "1" || params.get("unlocked") === "1";
      if (wantDemo) {
        enterDemoMode(wantUnlocked);
        return;
      }

      const saved = getSavedCredentials();
      if (!saved.apiUrl || !saved.password) {
        setSyncStatus("Belum terhubung");
        setLoginVisible(true);
        return;
      }

      setCreds(saved);
      let warmed = false;
      const cached = await readCachedSnapshot(saved.apiUrl);
      if (!cancelled && isCompleteSnapshot(cached)) {
        completeAccount.current = { url: saved.apiUrl, mutualFunds: cached.mutualFunds, count: cached.transactions.length, at: cached.cachedAt };
        applyDatasetToState(cached, true);
        setLoginVisible(false);
        warmed = true;
      }

      if (!cancelled) {
        loadAllData(true, saved, warmed);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep local IndexedDB snapshot warm whenever user edits/saves data
  useEffect(() => {
    if (demoMode || historyPartial || !creds.apiUrl || loginVisible || transactions.length === 0) return;
    if (syncPhase !== "live") return;
    const timer = setTimeout(() => {
      writeCachedSnapshot(creds.apiUrl, {
        settings: accountSettings,
        transactions,
        categories,
        categoryRules,
        cashPosition,
        cashAnchors,
        cashTransfers,
        monthlyBudgets,
        budgetConfig,
        contextSession,
        aiConfig,
        aiMemory,
        stockPortfolio,
        mutualFunds,
        stockTransactions,
        stockbitCashflow,
        netWorthDaily
      });
    }, 600);
    return () => clearTimeout(timer);
  }, [
    demoMode,
    historyPartial,
    syncPhase,
    creds.apiUrl,
    loginVisible,
    accountSettings,
    transactions,
    categories,
    categoryRules,
    cashPosition,
    cashAnchors,
    cashTransfers,
    monthlyBudgets,
    budgetConfig,
    contextSession,
    aiConfig,
    aiMemory,
    stockPortfolio,
    mutualFunds,
    stockTransactions,
    stockbitCashflow,
    netWorthDaily
  ]);

  function clearInMemoryAccountState() {
    setActiveTab("overview");
    setZenLocked(true);
    setMorningGuardOpen(false);
    setBackupOpen(false);
    loadSeqRef.current += 1;
    setHistoryPartial(false);
    completeAccount.current = null;
    setSyncing(false);
    setSyncPhase("loading");
    setDeskVerdictBadge(null);
    setFocusDeskRequest(null);
    setAdvisorMounted(false);
    setAiOpen(false);
    setTransactions([]);
    setCashPosition({
      updated_at: "-",
      saldo_bca: 0,
      cash_rdn: 0,
      tagihan_cc: 0,
      aktual_cash: 0,
      keterangan: ""
    });
    setCashAnchors({ BCA: null, RDN: null, CC: null });
    setCashTransfers([]);
    setMonthlyBudgets([]);
    setBudgetConfig({ ...DEFAULT_BUDGET_CONFIG });
    setCategoryRules([]);
    setStockPortfolio([]);
    setMutualFunds([]);
    setStockTransactions([]);
    setStockbitCashflow([]);
    setNetWorthDaily([]);
    setAccountSettings(null);
    setManualWalletAccounts(buildDefaultManualWalletAccounts());
    setContextSession(null);
    setAiMemory([]);
    setAiConfig({
      configured: false,
      geminiConfigured: false,
      deepseekConfigured: false,
      nvidiaConfigured: false,
      zaiConfigured: false,
      geminiModel: "gemini-helium",
      deepseekModel: "deepseek-chat",
      nvidiaModel: "nvidia/nemotron-3-ultra-550b-a55b",
      zaiModel: "z-ai/glm-5.3:free",
      provider: "gemini",
      model: "gemini-helium"
    });
  }

  async function handleLogin(apiUrl, password) {
    const nextCreds = { apiUrl, password };
    setDemoMode(false);
    if (creds.apiUrl && creds.apiUrl !== apiUrl) {
      clearInMemoryAccountState();
    }
    await post({ action: "verify" }, nextCreds);
    await loadAllData(false, nextCreds);
  }

  function handleLogout() {
    if (demoMode) {
      setDemoMode(false);
      clearInMemoryAccountState();
      setLoginVisible(true);
      setSyncStatus("Belum terhubung");
      return;
    }
    if (!window.confirm("Hapus sesi & cache lokal di perangkat ini?")) return;
    clearPassword();
    clearCachedSnapshots();
    clearInMemoryAccountState();
    setCreds((prev) => ({ ...prev, password: "" }));
    setLoginError("");
    setLoginVisible(true);
  }

  function handleToggleSound() {
    setSoundEnabledState((prev) => {
      const next = !prev;
      setSoundEnabled(next);
      if (next) playSoftClick();
      return next;
    });
  }

  // Reactive Anchor-Based Live Cash State (auto-updates immediately on any tx add/edit/delete!)
  const liveCashState = useMemo(
    () =>
      computeLiveCashState({
        cashAnchors,
        cashPosition,
        transactions,
        stockTransactions,
        cashTransfers,
        accountSettings
      }),
    [cashAnchors, cashPosition, transactions, stockTransactions, cashTransfers, accountSettings]
  );

  const effectiveCashPosition = liveCashState.effectiveCashPosition;

  const walletSummary = useMemo(
    () => computeWalletSummary(effectiveCashPosition, manualWalletAccounts, accountSettings),
    [effectiveCashPosition, manualWalletAccounts, accountSettings]
  );

  const dailyNetWorthData = useMemo(
    () =>
      activeTab === "networth" && computeDailyNetWorthSeries({
        netWorthDaily,
        transactions,
        stockPortfolio,
        mutualFunds,
        stockTransactions,
        cashPosition: effectiveCashPosition,
        accountSettings,
        days: dailyNwWindowDays
      }),
    [
      netWorthDaily,
      transactions,
      stockPortfolio,
      mutualFunds,
      stockTransactions,
      effectiveCashPosition,
      accountSettings,
      dailyNwWindowDays, activeTab
    ]
  );

  const monthlyNetWorthData = useMemo(() => {
    if (activeTab !== "networth") return null;
    const normalizedEvents = normalizeStockTransactions(stockTransactions);
    const behaviorAudit = buildBehavioralAndAttributionAudit({
      stockPortfolio,
      mutualFunds,
      normalizedEvents
    });
    return computeNetWealthHistorySeries({
      stockPortfolio,
      mutualFunds,
      transactions,
      cashPosition: effectiveCashPosition,
      stockTransactions,
      behaviorAudit,
      accountSettings
    });
  }, [
    activeTab,
    stockPortfolio,
    mutualFunds,
    transactions,
    effectiveCashPosition,
    stockTransactions,
    accountSettings
  ]);

  const handleSyncDailyBackfill = useCallback(
    async (days = 35, opts = {}) => {
      if (demoMode) {
        showToast("Mode Demo: sinkronisasi Yahoo Finance dinonaktifkan.", "info");
        return;
      }
      const forceOverwriteSnapshots = Boolean(opts && opts.forceOverwriteSnapshots);
      setSyncingDailyNw(true);
      try {
        const res = await post({
          action: "nw_backfill_daily",
          days,
          forceOverwriteSnapshots
        });
        if (Array.isArray(res?.data)) setNetWorthDaily(res.data);
        showToast(
          res?.message ||
            (forceOverwriteSnapshots
              ? "Snapshot & histori Aset Bersih berhasil dihitung ulang."
              : "Histori Aset Bersih harian diperbarui."),
          "success"
        );
      } catch (err) {
        showToast(err?.message || "Gagal menyinkronkan histori harian.", "error");
      } finally {
        setSyncingDailyNw(false);
      }
    },
    [demoMode, post, showToast]
  );

  const needsProfile = aiOpen || activeTab === "desk";
  const personalDna = useMemo(
    () =>
      needsProfile && computePersonalDna({
        transactions,
        categories,
        stockPortfolio,
        mutualFunds,
        stockTransactions,
        cashPosition: effectiveCashPosition,
        accountSettings,
        aiMemory
      }),
    [
      transactions,
      categories,
      stockPortfolio,
      mutualFunds,
      stockTransactions,
      effectiveCashPosition,
      accountSettings,
      aiMemory, needsProfile
    ]
  );

  const personalDeskProfile = useMemo(
    () => activeTab === "desk" ? buildCompactPersonalProfileForDesk(personalDna, aiMemory) : null,
    [personalDna, aiMemory, activeTab]
  );

  async function handleSaveCashPosition({ saldo_bca, cash_rdn, tagihan_cc, keterangan }) {
    if (demoMode) {
      const nextRdn =
        cash_rdn !== undefined ? Number(cash_rdn) || 0 : Number(effectiveCashPosition.cash_rdn) || 0;
      setCashPosition((prev) => ({
        ...prev,
        saldo_bca: Number(saldo_bca) || 0,
        cash_rdn: nextRdn,
        tagihan_cc: Number(tagihan_cc) || 0,
        aktual_cash: (Number(saldo_bca) || 0) + nextRdn - (Number(tagihan_cc) || 0),
        keterangan: keterangan || prev.keterangan
      }));
      showToast("Likuiditas diperbarui (Mode Demo).", "success");
      return;
    }
    try {
      const res = await post({
        action: "updateCashPosition",
        saldo_bca,
        cash_rdn:
          cash_rdn !== undefined
            ? Number(cash_rdn) || 0
            : Number(effectiveCashPosition.cash_rdn) || 0,
        tagihan_cc,
        keterangan
      });
      setCashPosition(res.data);
      if (res.cashAnchors) setCashAnchors(res.cashAnchors);
      showToast("Likuiditas tersimpan.", "success");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleSaveCashAnchors(anchorsList, note) {
    if (demoMode) {
      const nextAnchors = { ...cashAnchors };
      (anchorsList || []).forEach((a) => {
        if (a?.account) {
          nextAnchors[a.account] = {
            anchor_date_ms: a.anchor_date_ms,
            anchor_amount: Number(a.anchor_amount) || 0,
            note: a.note || note || "Anchor Demo"
          };
        }
      });
      setCashAnchors(nextAnchors);
      showToast("Anchor saldo diperbarui (Mode Demo).", "success");
      return;
    }
    try {
      const res = await post({
        action: "saveCashAnchors",
        anchors: anchorsList,
        note: note || "Kunci Anchor Saldo"
      });
      if (res?.data?.cashAnchors) setCashAnchors(res.data.cashAnchors);
      if (res?.data?.cashPosition) setCashPosition(res.data.cashPosition);
      showToast(res.message || "Anchor saldo dikunci.", "success");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleAddCashTransfer(transferPayload, silent = false, options = {}) {
    const incoming = Array.isArray(transferPayload) ? transferPayload : [transferPayload];
    const optimisticAdded = incoming
      .filter((it) => it && Number(it.amount) > 0)
      .map((it, idx) => ({
        date_ms: Number(it.date_ms) || Date.now(),
        kind: String(it.kind || "CC_PAYMENT").toUpperCase(),
        amount: Math.round(Number(it.amount) || 0),
        desc: String(it.desc || "Pelunasan Kartu Kredit BCA"),
        ref_no: String(it.ref_no || `TMP_CF_${Date.now()}_${idx}`),
        source: String(it.source || (demoMode ? "Demo Mode" : "Manual Web"))
      }));
    const tempRefSet = new Set(optimisticAdded.map((it) => it.ref_no));

    if (demoMode) {
      if (optimisticAdded.length > 0) {
        setCashTransfers((prev) => [...prev, ...optimisticAdded]);
      }
      if (!silent) showToast("Pelunasan CC dicatat (Mode Demo).", "success");
      return;
    }

    if (optimisticAdded.length > 0) {
      setCashTransfers((prev) => [...prev, ...optimisticAdded]);
    }
    if (options?.background && !silent) {
      showToast("Tersimpan.", "success");
    }

    const syncPromise = (async () => {
      try {
        const res = await post({
          action: "addCashTransfer",
          ...(Array.isArray(transferPayload) ? { items: transferPayload } : transferPayload)
        });
        if (Array.isArray(res.data)) {
          setCashTransfers((prev) => {
            const otherPending = prev.filter(
              (cf) =>
                typeof cf.ref_no === "string" &&
                cf.ref_no.startsWith("TMP_CF_") &&
                !tempRefSet.has(cf.ref_no)
            );
            return otherPending.length ? [...res.data, ...otherPending] : res.data;
          });
        }
        if (!options?.background && !silent) {
          showToast(res.message || "Pelunasan CC dicatat.", "success");
        }
      } catch (err) {
        setCashTransfers((prev) => prev.filter((cf) => !tempRefSet.has(cf.ref_no)));
        if (typeof options?.onError === "function") options.onError(err);
        if (!silent) showToast(err.message, "error");
        if (!options?.background) throw err;
      }
    })();

    if (options?.background) return;
    await syncPromise;
  }

  async function handleDeleteCashTransfer(item) {
    if (!item || typeof item !== "object") {
      showToast("Data mutasi internal tidak valid.", "error");
      return;
    }
    if (!demoMode && typeof item.ref_no === "string" && item.ref_no.startsWith("TMP_CF_")) {
      showToast("Mutasi baru masih disinkronkan ke Sheet, coba sebentar lagi.", "info");
      return;
    }
    const matchesTransfer = (cf) =>
      (item.ref_no && cf.ref_no === item.ref_no) ||
      (Number(cf.date_ms) === Number(item.date_ms) &&
        Math.round(Number(cf.amount)) === Math.round(Number(item.amount)));
    if (demoMode) {
      setCashTransfers((prev) => prev.filter((cf) => !matchesTransfer(cf)));
      showToast("Pelunasan CC dihapus (Mode Demo).", "success");
      return;
    }
    try {
      const res = await post({
        action: "deleteCashTransfer",
        ref_no: item.ref_no,
        date_ms: item.date_ms,
        amount: item.amount
      });
      if (Array.isArray(res.data)) {
        setCashTransfers((prev) => {
          const pending = prev.filter(
            (cf) => typeof cf.ref_no === "string" && cf.ref_no.startsWith("TMP_CF_")
          );
          return pending.length ? [...res.data, ...pending] : res.data;
        });
      }
      showToast(res.message || "Pelunasan CC dihapus.", "success");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleReconcileCashRdn(newRdnVal, note, canonicalYm = "") {
    const anchorMs = (canonicalYm && getMonthEndMsFromYm(canonicalYm)) || Date.now();
    await handleSaveCashAnchors(
      [
        {
          account: "RDN",
          anchor_date_ms: anchorMs,
          anchor_amount: Math.round(Number(newRdnVal) || 0),
          note: note || "Rekonsiliasi Cash RDN dari SOA"
        }
      ],
      note || "Rekonsiliasi Cash RDN dari SOA"
    );
  }

  async function handleSaveBudgets(items, nextBudgetConfig = null) {
    const normalizedCfg =
      nextBudgetConfig && typeof nextBudgetConfig === "object"
        ? normalizeBudgetConfig(nextBudgetConfig)
        : null;
    if (demoMode) {
      setMonthlyBudgets(items || []);
      if (normalizedCfg) setBudgetConfig(normalizedCfg);
      showToast("Budget tersimpan (Mode Demo).", "success");
      return;
    }
    const reqSeq = ++budgetsSeqRef.current;
    const prevBudgets = monthlyBudgets;
    const prevCfg = budgetConfig;
    setMonthlyBudgets(items || []);
    if (normalizedCfg) setBudgetConfig(normalizedCfg);
    try {
      const payload = {
        action: "saveBudgets",
        items
      };
      if (normalizedCfg) {
        payload.budgetConfig = normalizedCfg;
      }
      const res = await post(payload);
      if (reqSeq === budgetsSeqRef.current) {
        if (Array.isArray(res.data)) setMonthlyBudgets(res.data);
        if (res.budgetConfig) {
          setBudgetConfig(normalizeBudgetConfig(res.budgetConfig));
        }
      }
      showToast(res.message || "Budget tersimpan.", "success");
    } catch (err) {
      if (reqSeq === budgetsSeqRef.current) {
        setMonthlyBudgets(prevBudgets);
        setBudgetConfig(prevCfg);
      }
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleSaveAiConfig(cfg) {
    if (demoMode) {
      setAiConfig((prev) => ({
        ...prev,
        ...cfg,
        deepseekConfigured: Boolean(cfg?.deepseekKey || prev?.deepseekConfigured),
        nvidiaConfigured: Boolean(cfg?.nvidiaKey || prev?.nvidiaConfigured),
        geminiConfigured: Boolean(cfg?.geminiKey || prev?.geminiConfigured),
        zaiConfigured: Boolean(cfg?.zaiKey || cfg?.metaKey || prev?.zaiConfigured),
        configured: Boolean(
          cfg?.deepseekKey ||
            cfg?.nvidiaKey ||
            cfg?.geminiKey ||
            cfg?.zaiKey ||
            cfg?.metaKey ||
            cfg?.apiKey ||
            prev?.configured
        )
      }));
      showToast("Pengaturan AI diperbarui (Mode Demo).", "success");
      return;
    }
    try {
      const res = await post({
        action: "saveAiConfig",
        ...cfg
      });
      if (res.data) setAiConfig(res.data);
      showToast(res.message || "Pengaturan AI tersimpan.", "success");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleSetContextSession(cfg) {
    if (demoMode) {
      const startMs = cfg?.start_iso ? new Date(cfg.start_iso).getTime() : Date.now();
      const endMs = cfg?.end_iso ? new Date(cfg.end_iso).getTime() : Date.now() + 4 * 3600 * 1000;
      setContextSession({
        allocation: cfg?.allocation || "PARTNER",
        start_ms: Number.isFinite(startMs) ? startMs : Date.now(),
        end_ms: Number.isFinite(endMs) ? endMs : Date.now() + 4 * 3600 * 1000,
        end_label: "Demo",
        note: cfg?.note || ""
      });
      showToast("Mode Jalan diperbarui (Mode Demo).", "success");
      return;
    }
    try {
      const res = await post({
        action: "setContextSession",
        ...cfg
      });
      setContextSession(res.data || null);
      showToast(res.message || "Mode Jalan diperbarui.", "success");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleClearContextSession() {
    if (demoMode) {
      setContextSession(null);
    setAiMemory([]);
      showToast("Mode Jalan dimatikan (Mode Demo).", "info");
      return;
    }
    try {
      const res = await post({ action: "clearContextSession" });
      setContextSession(null);
    setAiMemory([]);
      showToast(res.message || "Mode Jalan dimatikan.", "info");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleUpdateTransaction(txId, patchOrCatId, maybeDesc, options = {}) {
    if (!demoMode && Number(txId) < 0) {
      showToast("Transaksi baru masih disinkronkan ke Sheet, coba sebentar lagi.", "info");
      return;
    }
    const patch =
      typeof patchOrCatId === "object" && patchOrCatId !== null
        ? patchOrCatId
        : { id_category: Number(patchOrCatId), desc: String(maybeDesc ?? "") };
    const applySinglePatch = (list) => {
      const next = list.map((t) => (Number(t._id) === Number(txId) ? { ...t, ...patch } : t));
      return patch.date !== undefined
        ? next.sort((a, b) => b.date - a.date || b._id - a._id)
        : next;
    };
    if (demoMode) {
      setTransactions(applySinglePatch);
      showToast(`#${txId} tersimpan (Mode Demo).`, "success");
      return;
    }
    const idNum = Number(txId);
    const prevRow = transactions.find((t) => Number(t._id) === idNum) || null;
    const reqSeq = ++txSeqCounterRef.current;
    txEditSeqRef.current.set(idNum, reqSeq);
    setTransactions(applySinglePatch);
    if (options?.background) {
      showToast(`#${txId} tersimpan.`, "success");
    }
    const syncPromise = (async () => {
      try {
        const res = await post({
          action: "updateTransaction",
          _id: txId,
          ...patch
        });
        if (res?.data?.categoryRules) setCategoryRules(res.data.categoryRules);
        if (!options?.background) showToast(`#${txId} tersimpan.`, "success");
      } catch (err) {
        if (txEditSeqRef.current.get(idNum) === reqSeq && prevRow) {
          setTransactions((prev) =>
            prev
              .map((t) => (Number(t._id) === idNum ? prevRow : t))
              .sort((a, b) => b.date - a.date || b._id - a._id)
          );
        }
        showToast(err.message, "error");
        if (!options?.background) throw err;
      }
    })();
    if (options?.background) return;
    await syncPromise;
  }

  async function handleBatchUpdateTransactions(updates, options = {}) {
    if (!Array.isArray(updates) || !updates.length) return;
    const safeUpdates = demoMode
      ? updates
      : updates.filter((u) => Number.isFinite(Number(u?._id)) && Number(u._id) > 0);
    if (!demoMode && safeUpdates.length !== updates.length) {
      showToast(
        "Sebagian transaksi baru masih disinkronkan ke Sheet dan dilewati sementara.",
        "info"
      );
    }
    if (!safeUpdates.length) return;
    const patchById = new Map(safeUpdates.map((u) => [Number(u._id), u]));
    const applyPatchList = (list) =>
      list.map((t) => {
        const p = patchById.get(Number(t._id));
        if (!p) return t;
        return {
          ...t,
          ...(p.id_category !== undefined ? { id_category: Number(p.id_category) } : {}),
          ...(p.desc !== undefined ? { desc: String(p.desc) } : {}),
          ...(p.amount !== undefined ? { amount: Number(p.amount) || 0 } : {}),
          ...(p.type !== undefined ? { type: Number(p.type) } : {}),
          ...(p.source !== undefined ? { source: String(p.source) } : {}),
          ...(p.allocation !== undefined ? { allocation: String(p.allocation) } : {}),
          ...(p.validation_status !== undefined ? { validation_status: String(p.validation_status) } : {}),
          ...(p.ref_no !== undefined ? { ref_no: String(p.ref_no) } : {})
        };
      });
    if (demoMode) {
      setTransactions(applyPatchList);
      showToast(`${safeUpdates.length} transaksi tersimpan (Mode Demo).`, "success");
      return;
    }
    const prevRowMap = new Map();
    const seqById = new Map();
    safeUpdates.forEach((u) => {
      const idNum = Number(u._id);
      const found = transactions.find((t) => Number(t._id) === idNum);
      if (found) prevRowMap.set(idNum, found);
      const seq = ++txSeqCounterRef.current;
      txEditSeqRef.current.set(idNum, seq);
      seqById.set(idNum, seq);
    });
    setTransactions(applyPatchList);
    if (options?.background) {
      showToast(`${safeUpdates.length} transaksi tersimpan.`, "success");
    }
    const syncPromise = (async () => {
      try {
        const res = await post({
          action: "batchUpdateTransactions",
          updates: safeUpdates
        });
        if (res?.data?.categoryRules) setCategoryRules(res.data.categoryRules);
        if (!options?.background) {
          showToast(res.message || `${safeUpdates.length} transaksi tersimpan.`, "success");
        }
      } catch (err) {
        setTransactions((prev) =>
          prev.map((t) => {
            const idNum = Number(t._id);
            if (prevRowMap.has(idNum) && txEditSeqRef.current.get(idNum) === seqById.get(idNum)) {
              return prevRowMap.get(idNum);
            }
            return t;
          })
        );
        showToast(err.message, "error");
        if (!options?.background) throw err;
      }
    })();
    if (options?.background) return;
    await syncPromise;
  }

  async function handleSaveCategories(items) {
    const nextCats = [...(items || [])].sort((a, b) =>
      String(a.NAME || "").localeCompare(String(b.NAME || ""))
    );
    if (demoMode) {
      setCategories(nextCats);
      showToast("Kategori tersimpan (Mode Demo).", "success");
      return;
    }
    const reqSeq = ++categoriesSeqRef.current;
    const prevSnapshot = categories;
    setCategories(nextCats);
    try {
      const res = await post({
        action: "saveCategories",
        items
      });
      if (reqSeq === categoriesSeqRef.current && Array.isArray(res.data)) {
        setCategories(
          [...res.data].sort((a, b) =>
            String(a.NAME || "").localeCompare(String(b.NAME || ""))
          )
        );
      }
      showToast(res.message || "Kategori tersimpan.", "success");
    } catch (err) {
      if (reqSeq === categoriesSeqRef.current) setCategories(prevSnapshot);
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleSaveCategoryRule(rulePayload) {
    const kw = String(rulePayload?.keyword || "").toLowerCase().trim();
    const tp = Number(rulePayload?.tx_type) === 1 ? 1 : 0;
    const cid = Number(rulePayload?.id_category || 0);
    const applyRuleOptimistic = (prev) => {
      if (!kw || !cid) return prev;
      return [
        ...prev.filter((r) => !(String(r.keyword).toLowerCase() === kw && Number(r.tx_type) === tp)),
        { keyword: kw, tx_type: tp, id_category: cid }
      ];
    };
    if (demoMode) {
      setCategoryRules(applyRuleOptimistic);
      showToast("Aturan kategori tersimpan (Mode Demo).", "success");
      return;
    }
    const prevRule =
      categoryRules.find(
        (r) => String(r.keyword).toLowerCase() === kw && Number(r.tx_type) === tp
      ) || null;
    setCategoryRules(applyRuleOptimistic);
    try {
      const res = await post({
        action: "saveCategoryRule",
        ...rulePayload
      });
      if (res.data) setCategoryRules(res.data);
      showToast(res.message || "Aturan kategori tersimpan.", "success");
    } catch (err) {
      setCategoryRules((prev) => {
        const filtered = prev.filter(
          (r) => !(String(r.keyword).toLowerCase() === kw && Number(r.tx_type) === tp)
        );
        return prevRule ? [...filtered, prevRule] : filtered;
      });
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleDeleteCategoryRule(keyword, txType) {
    const kw = String(keyword || "").toLowerCase().trim();
    const tp = Number(txType) === 1 ? 1 : 0;
    const applyDeleteOptimistic = (prev) =>
      prev.filter((r) => !(String(r.keyword).toLowerCase() === kw && Number(r.tx_type) === tp));
    if (demoMode) {
      setCategoryRules(applyDeleteOptimistic);
      showToast("Aturan kategori dihapus (Mode Demo).", "success");
      return;
    }
    const removedRule =
      categoryRules.find(
        (r) => String(r.keyword).toLowerCase() === kw && Number(r.tx_type) === tp
      ) || null;
    setCategoryRules(applyDeleteOptimistic);
    try {
      const res = await post({
        action: "deleteCategoryRule",
        keyword,
        tx_type: txType
      });
      if (res.data) setCategoryRules(res.data);
      showToast(res.message || "Aturan kategori dihapus.", "success");
    } catch (err) {
      if (removedRule) {
        setCategoryRules((prev) => {
          const exists = prev.some(
            (r) => String(r.keyword).toLowerCase() === kw && Number(r.tx_type) === tp
          );
          return exists ? prev : [...prev, removedRule];
        });
      }
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleDeleteTransaction(txId) {
    if (!demoMode && Number(txId) < 0) {
      showToast("Transaksi baru masih disinkronkan ke Sheet, coba sebentar lagi.", "info");
      return;
    }
    if (demoMode) {
      setTransactions((prev) => prev.filter((t) => Number(t._id) !== Number(txId)));
      showToast(`#${txId} dihapus (Mode Demo).`, "success");
      return;
    }
    const idNum = Number(txId);
    const removedRow = transactions.find((t) => Number(t._id) === idNum) || null;
    setTransactions((prev) => prev.filter((t) => Number(t._id) !== idNum));
    try {
      await post({ action: "deleteTransaction", _id: txId });
      showToast(`#${txId} dihapus.`, "success");
    } catch (err) {
      if (removedRow) {
        setTransactions((prev) =>
          prev.some((t) => Number(t._id) === idNum)
            ? prev
            : [removedRow, ...prev].sort((a, b) => b.date - a.date || b._id - a._id)
        );
      }
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleBatchDeleteTransactions(ids) {
    if (!Array.isArray(ids) || !ids.length) return;
    const safeIds = demoMode
      ? ids.map((x) => Number(x))
      : ids.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
    if (!demoMode && safeIds.length !== ids.length) {
      showToast(
        "Sebagian transaksi baru masih disinkronkan ke Sheet dan tidak dapat dihapus dulu.",
        "info"
      );
    }
    if (!safeIds.length) return;
    const optimisticSet = new Set(safeIds);
    if (demoMode) {
      setTransactions((prev) => prev.filter((t) => !optimisticSet.has(Number(t._id))));
      showToast(`${safeIds.length} transaksi dihapus (Mode Demo).`, "success");
      return;
    }
    const removedRows = transactions.filter((t) => optimisticSet.has(Number(t._id)));
    setTransactions((prev) => prev.filter((t) => !optimisticSet.has(Number(t._id))));
    try {
      const res = await post({
        action: "batchDeleteTransactions",
        ids: safeIds
      });
      if (Array.isArray(res?.deletedIds) && res.deletedIds.length !== safeIds.length) {
        const serverDelSet = new Set(res.deletedIds.map((x) => Number(x)));
        const restoreRows = removedRows.filter((t) => !serverDelSet.has(Number(t._id)));
        if (restoreRows.length) {
          setTransactions((prev) => {
            const existing = new Set(prev.map((t) => Number(t._id)));
            const toAdd = restoreRows.filter((t) => !existing.has(Number(t._id)));
            return toAdd.length
              ? [...toAdd, ...prev].sort((a, b) => b.date - a.date || b._id - a._id)
              : prev;
          });
        }
      }
      showToast(res.message || `${safeIds.length} transaksi dihapus.`, "success");
    } catch (err) {
      if (removedRows.length) {
        setTransactions((prev) => {
          const existing = new Set(prev.map((t) => Number(t._id)));
          const toAdd = removedRows.filter((t) => !existing.has(Number(t._id)));
          return toAdd.length
            ? [...toAdd, ...prev].sort((a, b) => b.date - a.date || b._id - a._id)
            : prev;
        });
      }
      showToast(err.message, "error");
      throw err;
    }
  }


  async function handleAddTransactions(items, options = {}) {
    const list = Array.isArray(items) ? items : [];
    const applyWalletWithRollback = (txItems) => {
      if (!options?.syncWallet || !txItems.length) return null;
      const walletDelta = applyWalletDeltaFromTransactions(manualWalletAccounts, txItems);
      if (!walletDelta.changed) return null;
      const deltaByAccId = new Map();
      walletDelta.accounts.forEach((nextAcc) => {
        const prevAcc = manualWalletAccounts.find((a) => a.id === nextAcc.id);
        if (prevAcc && Number(prevAcc.balance) !== Number(nextAcc.balance)) {
          deltaByAccId.set(nextAcc.id, {
            diff: Number(nextAcc.balance) - Number(prevAcc.balance),
            prevUpdatedAt: prevAcc.updatedAt || ""
          });
        }
      });
      if (!demoMode) {
        saveManualWalletAccounts(accountSettings, walletDelta.accounts, {
          accountKey: creds.apiUrl,
          demoMode
        });
      }
      setManualWalletAccounts(walletDelta.accounts);
      return {
        touchedNames: walletDelta.touchedNames,
        rollback: () => {
          setManualWalletAccounts((prev) => {
            const reverted = prev.map((acc) => {
              const entry = deltaByAccId.get(acc.id);
              if (!entry) return acc;
              return {
                ...acc,
                balance: Math.round((Number(acc.balance) || 0) - entry.diff),
                updatedAt: entry.prevUpdatedAt
              };
            });
            if (!demoMode) {
              saveManualWalletAccounts(accountSettings, reverted, {
                accountKey: creds.apiUrl,
                demoMode
              });
            }
            return reverted;
          });
        }
      };
    };

    if (demoMode) {
      const maxId = transactions.reduce((m, t) => Math.max(m, Number(t._id) || 0), 1000);
      const added = list.map((it, idx) => ({
        ...it,
        _id: maxId + idx + 1,
        type: Number(it.type) || 0,
        id_category: Number(it.id_category) || 39,
        date: Number(it.date) || Date.now(),
        amount: Number(it.amount) || 0,
        desc: String(it.desc || "")
      }));
      setTransactions((prev) => [...added, ...prev].sort((a, b) => b.date - a.date || b._id - a._id));
      const wRes = applyWalletWithRollback(added);
      const wNote = wRes?.touchedNames?.length ? ` · Saldo ${wRes.touchedNames.join(", ")} disesuaikan` : "";
      showToast(`${added.length} transaksi ditambahkan${wNote} (Mode Demo).`, "success");
      return;
    }

    if (!list.length) return;

    const baseTempId = Date.now() * 100;
    const optimisticItems = list.map((it, idx) => ({
      ...it,
      _id: -(baseTempId + idx + 1),
      type: Number(it.type) || 0,
      id_category: Number(it.id_category) || 39,
      date: Number(it.date) || Date.now(),
      amount: Number(it.amount) || 0,
      desc: String(it.desc || ""),
      source: String(it.source || "Web App"),
      validation_status: String(it.validation_status || "MANUAL"),
      allocation:
        it.allocation && it.allocation !== "SELF"
          ? String(it.allocation)
          : contextSession?.allocation &&
              contextSession.allocation !== "SELF" &&
              Number(it.type) === 0
            ? String(contextSession.allocation)
            : ""
    }));
    const tempIdSet = new Set(optimisticItems.map((x) => Number(x._id)));

    setTransactions((prev) =>
      [...optimisticItems, ...prev].sort((a, b) => b.date - a.date || b._id - a._id)
    );
    const walletApplied = applyWalletWithRollback(list);
    if (options?.background) {
      const wNote = walletApplied?.touchedNames?.length
        ? ` · Saldo ${walletApplied.touchedNames.join(", ")} disesuaikan.`
        : "";
      showToast(`Tersimpan.${wNote}`, "success");
    }

    const syncPromise = (async () => {
      try {
        const res = await post({ action: "addTransactions", items: list });
        const serverRows = Array.isArray(res?.insertedRows) ? res.insertedRows : null;
        if (serverRows) {
          const normalizedAdded = serverRows.map((tx) => ({
            ...tx,
            _id: Number(tx._id),
            id_category: Number(tx.id_category),
            type: Number(tx.type),
            date: Number(tx.date),
            amount: Number(tx.amount) || 0,
            desc: String(tx.desc || "")
          }));
          const addedIdSet = new Set(normalizedAdded.map((r) => r._id));
          setTransactions((prev) =>
            [
              ...normalizedAdded,
              ...prev.filter((t) => !tempIdSet.has(Number(t._id)) && !addedIdSet.has(Number(t._id)))
            ].sort((a, b) => b.date - a.date || b._id - a._id)
          );
        } else {
          const insertedCount = Number(res?.inserted);
          if (!Number.isNaN(insertedCount) && insertedCount === 0) {
            setTransactions((prev) => prev.filter((t) => !tempIdSet.has(Number(t._id))));
            walletApplied?.rollback();
          } else {
            // Reconcile server-assigned _id silently without wiping other in-flight optimistic rows
            loadAllData(false, null, false, true).then((syncedOk) => {
              if (syncedOk) {
                setTransactions((prev) => prev.filter((t) => !tempIdSet.has(Number(t._id))));
              }
            });
          }
        }
        if (!options?.background) {
          showToast(res.message || "Tersimpan.", "success");
        }
      } catch (err) {
        setTransactions((prev) => prev.filter((t) => !tempIdSet.has(Number(t._id))));
        walletApplied?.rollback();
        if (typeof options?.onError === "function") options.onError(err);
        showToast(err.message || "Gagal menyimpan transaksi.", "error");
        if (!options?.background) throw err;
      }
    })();

    if (options?.background) {
      return;
    }
    await syncPromise;
  }

  function applyStockSnapshotFromRes(d) {
    if (!d || typeof d !== "object") return false;
    let applied = false;
    if (Array.isArray(d.stockPortfolio)) {
      setStockPortfolio(d.stockPortfolio);
      applied = true;
    }
    if (Array.isArray(d.stockTransactions)) {
      setStockTransactions(d.stockTransactions);
      applied = true;
    }
    if (Array.isArray(d.stockbitCashflow)) {
      setStockbitCashflow(d.stockbitCashflow);
      applied = true;
    }
    if (d.anchor_soa_ym) {
      setAccountSettings((prev) => ({ ...(prev || {}), anchor_soa_ym: d.anchor_soa_ym }));
    }
    return applied;
  }

  async function handleUpsertStockPeriod(payload) {
    if (demoMode) {
      showToast("Mode Demo: import/edit SOA tidak disimpan ke Google Sheets.", "info");
      return;
    }
    try {
      const res = await post({
        action: "upsertStockPeriod",
        ...payload
      });
      if (!applyStockSnapshotFromRes(res?.data)) {
        await loadAllData(false);
      }
      showToast(res.message || "SOA tersimpan.", "success");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleUpsertStockPeriodsBatch(payloadList, onProgress) {
    if (demoMode) {
      showToast("Mode Demo: import/edit batch SOA tidak disimpan ke Google Sheets.", "info");
      return;
    }
    try {
      let lastRes = null;
      for (let i = 0; i < payloadList.length; i++) {
        const item = payloadList[i];
        if (onProgress) {
          onProgress(`Menyimpan ${i + 1}/${payloadList.length}: ${item.broker} ${item.period_str}...`);
        }
        lastRes = await post({
          action: "upsertStockPeriod",
          skipSnapshot: i < payloadList.length - 1,
          ...item
        });
      }
      if (!applyStockSnapshotFromRes(lastRes?.data)) {
        await loadAllData(false);
      }
      showToast(`${payloadList.length} periode SOA berhasil tersimpan.`, "success");
    } catch (err) {
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleSaveAiMemory(itemsOrSingle) {
    const items = Array.isArray(itemsOrSingle) ? itemsOrSingle : [itemsOrSingle];
    const cleanItems = items
      .filter((it) => it && String(it.text || "").trim())
      .map((it) => ({
        id: it.id ? String(it.id).trim() : "",
        kind: String(it.kind || "LARANGAN").toUpperCase().trim(),
        scope: String(it.scope || "UMUM").toUpperCase().trim(),
        text: String(it.text || "").trim(),
        evidence: String(it.evidence || "").trim(),
        confidence: String(it.confidence || "tinggi").trim()
      }));
    if (!cleanItems.length) return;
    const applyOptimistic = (prev) => {
      const next = [...prev];
      cleanItems.forEach((it, idx) => {
        const id = it.id || `MEM_TEMP_${Date.now()}_${idx}`;
        const exIdx = next.findIndex((m) => m.id === id || m.text.toLowerCase() === it.text.toLowerCase());
        const rec = { ...it, id, status: "ACTIVE", updated_at: demoMode ? "Demo" : "Baru" };
        if (exIdx >= 0) next[exIdx] = rec;
        else next.push(rec);
      });
      return next;
    };
    if (demoMode) {
      setAiMemory(applyOptimistic);
      showToast(`${cleanItems.length} memori/aturan disimpan (Demo).`, "success");
      return;
    }
    const reqSeq = ++aiMemorySeqRef.current;
    const prevSnapshot = aiMemory;
    setAiMemory(applyOptimistic);
    try {
      const res = await post({ action: "saveAiMemory", items: cleanItems });
      if (reqSeq === aiMemorySeqRef.current && Array.isArray(res.data)) setAiMemory(res.data);
      showToast(res.message || "Memori pribadi tersimpan.", "success");
    } catch (err) {
      if (reqSeq === aiMemorySeqRef.current) setAiMemory(prevSnapshot);
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleDeleteAiMemory(idsOrSingle) {
    const ids = (Array.isArray(idsOrSingle) ? idsOrSingle : [idsOrSingle])
      .map((x) => String(x || "").trim())
      .filter(Boolean);
    if (!ids.length) return;
    const delSet = new Set(ids);
    if (demoMode) {
      setAiMemory((prev) => prev.filter((m) => !delSet.has(m.id)));
      showToast("Memori dihapus (Demo).", "info");
      return;
    }
    const reqSeq = ++aiMemorySeqRef.current;
    const removedMemories = aiMemory.filter((m) => delSet.has(m.id));
    setAiMemory((prev) => prev.filter((m) => !delSet.has(m.id)));
    try {
      const res = await post({ action: "deleteAiMemory", ids });
      if (reqSeq === aiMemorySeqRef.current && Array.isArray(res.data)) setAiMemory(res.data);
      showToast(res.message || "Memori diarsipkan.", "success");
    } catch (err) {
      if (removedMemories.length) {
        setAiMemory((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const toRestore = removedMemories.filter((m) => !existingIds.has(m.id));
          return toRestore.length ? [...prev, ...toRestore] : prev;
        });
      }
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleSaveAnalyticsValidFrom(isoDate) {
    const clean = String(isoDate || "").trim();
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(clean)) {
      showToast("Format tanggal tidak valid (YYYY-MM-DD).", "error");
      return;
    }
    if (demoMode) {
      setAccountSettings((prev) => ({ ...(prev || {}), analytics_valid_from: clean }));
      showToast(`Batas data valid belanja diset mulai ${clean} (Demo).`, "success");
      return;
    }
    const reqSeq = ++validFromSeqRef.current;
    const prevValidFrom = accountSettings?.analytics_valid_from;
    setAccountSettings((prev) => ({ ...(prev || {}), analytics_valid_from: clean }));
    try {
      const res = await post({ action: "saveSettings", analytics_valid_from: clean });
      if (reqSeq === validFromSeqRef.current && res.data) setAccountSettings(res.data);
      showToast(`Batas data valid belanja tersimpan (${clean}).`, "success");
    } catch (err) {
      if (reqSeq === validFromSeqRef.current) {
        setAccountSettings((prev) => ({
          ...(prev || {}),
          analytics_valid_from: prevValidFrom
        }));
      }
      showToast(err.message, "error");
      throw err;
    }
  }

  async function handleExecuteAiAction(action) {
    if (!action || !action.type) return;

    if (action.type === "add_transactions" && Array.isArray(action.items)) {
      const formattedItems = action.items.map((it) => {
        const ms = it.date_iso ? new Date(it.date_iso).getTime() : Date.now();
        const safeMs = Number.isNaN(ms) ? Date.now() : ms;
        const amount = Math.round((Number(it.amount) || 0) * 100) / 100;
        const type = Number(it.type) === 1 ? 1 : 0;
        const desc = String(it.desc || "Transaksi AI").trim();
        return {
          date: safeMs,
          type,
          id_category: Number(it.id_category || (type === 1 ? 41 : 39)),
          desc,
          amount,
          source: String(it.source || "AI Chat"),
          allocation: String(it.allocation || contextSession?.allocation || "SELF"),
          ref_no: generateTxRefNo("AI", safeMs, type, amount, desc),
          force_insert: true
        };
      });
      await handleAddTransactions(formattedItems, { background: true, syncWallet: true });
      return;
    }

    if (action.type === "update_wallet_balance") {
      const up = upsertManualWalletAccount(manualWalletAccounts, {
        name: action.name,
        balance: action.balance,
        kind: action.kind,
        institution: action.institution
      });
      if (up.updated) {
        handleUpdateManualWalletAccounts(
          up.accounts,
          `Saldo ${up.name} diperbarui via AI.`
        );
      }
      return;
    }

    if (action.type === "update_cash_position") {
      await handleSaveCashPosition({
        saldo_bca: Number(action.saldo_bca) || 0,
        cash_rdn:
          action.cash_rdn !== undefined
            ? Number(action.cash_rdn) || 0
            : Number(effectiveCashPosition.cash_rdn) || 0,
        tagihan_cc: Number(action.tagihan_cc) || 0,
        keterangan: String(action.keterangan || "Update via AI")
      });
      return;
    }

    if (action.type === "update_transaction") {
      const txId = Number(action._id);
      const existing = transactions.find((t) => Number(t._id) === txId);
      if (!existing) {
        throw new Error(`Transaksi #${txId} tidak ditemukan di database.`);
      }
      const patch = {
        id_category:
          action.id_category !== undefined
            ? Number(action.id_category)
            : Number(existing.id_category || 39),
        desc:
          action.desc !== undefined ? String(action.desc) : String(existing.desc || "")
      };
      if (action.amount !== undefined && Number(action.amount) >= 0) {
        patch.amount = Math.round((Number(action.amount) || 0) * 100) / 100;
      }
      if (action.tx_type !== undefined || action.flow_type !== undefined) {
        patch.type = Number(action.tx_type ?? action.flow_type) === 1 ? 1 : 0;
      }
      if (action.source !== undefined) {
        patch.source = String(action.source);
      }
      if (action.allocation !== undefined) {
        patch.allocation = String(action.allocation);
      }
      await handleUpdateTransaction(txId, patch);
      return;
    }

    if (action.type === "batch_update_transactions" && Array.isArray(action.updates)) {
      const validUpdates = action.updates
        .map((u) => {
          const txId = Number(u?._id);
          if (!Number.isFinite(txId) || txId <= 0) return null;
          if (!transactions.some((t) => Number(t._id) === txId)) return null;
          const out = { _id: txId };
          if (u.id_category !== undefined) out.id_category = Number(u.id_category);
          if (u.desc !== undefined) out.desc = String(u.desc);
          if (u.amount !== undefined && Number(u.amount) >= 0) {
            out.amount = Math.round((Number(u.amount) || 0) * 100) / 100;
          }
          if (u.tx_type !== undefined || u.flow_type !== undefined || u.type !== undefined) {
            out.type = Number(u.tx_type ?? u.flow_type ?? u.type) === 1 ? 1 : 0;
          }
          if (u.source !== undefined) out.source = String(u.source);
          if (u.allocation !== undefined) out.allocation = String(u.allocation);
          return out;
        })
        .filter(Boolean);
      if (!validUpdates.length) {
        throw new Error("Tidak ada transaksi valid untuk diperbarui.");
      }
      await handleBatchUpdateTransactions(validUpdates);
      return;
    }

    if (action.type === "set_context_session") {
      if (action.enabled === false || String(action.allocation || "").toUpperCase() === "SELF") {
        await handleClearContextSession();
      } else {
        await handleSetContextSession({
          allocation: action.allocation || "PARTNER",
          start_iso: action.start_iso || "",
          end_iso: action.end_iso || "",
          note: action.note || ""
        });
      }
      return;
    }

    if (action.type === "delete_transactions" || action.type === "delete_transaction") {
      const rawIds = Array.isArray(action.ids)
        ? action.ids
        : action._id !== undefined
        ? [action._id]
        : [];
      const validIds = Array.from(
        new Set(
          rawIds
            .map((id) => Number(id))
            .filter((id) => Number.isFinite(id) && id > 0 && transactions.some((t) => Number(t._id) === id))
        )
      );
      if (!validIds.length) {
        throw new Error("Transaksi target tidak ditemukan atau sudah terhapus.");
      }
      if (validIds.length === 1) {
        await handleDeleteTransaction(validIds[0]);
      } else {
        await handleBatchDeleteTransactions(validIds);
      }
      return;
    }

    if (action.type === "save_ai_memory") {
      const items = Array.isArray(action.items)
        ? action.items
        : action.text
          ? [action]
          : [];
      if (!items.length) {
        throw new Error("Tidak ada aturan/memori valid untuk disimpan.");
      }
      await handleSaveAiMemory(items);
      return;
    }

    if (action.type === "delete_ai_memory") {
      const ids = Array.isArray(action.ids)
        ? action.ids
        : action.id
          ? [action.id]
          : [];
      if (!ids.length) {
        throw new Error("ID memori target tidak ditemukan.");
      }
      await handleDeleteAiMemory(ids);
      return;
    }

    throw new Error(`Aksi tidak didukung: ${action.type}`);
  }

  const effectiveZenLocked = zenLocked && activeTab === "overview" && !loginVisible;

  const latestPortfolio = useMemo(() => {
    const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
    const latestKey = periods.length ? periods[periods.length - 1].key : "";
    if (!latestKey) return null;
    const summary = computePeriodPortfolioSummary(stockPortfolio, latestKey, mutualFunds);
    return { ...summary, latestPeriodLabel: periods.at(-1).label };
  }, [stockPortfolio, mutualFunds]);

  const latestStockHoldings = latestPortfolio?.stockHoldings;
  const morningGuard = useMemo(
    () =>
      evaluateMorningPortfolioGuard({
        stockHoldings: latestStockHoldings || [],
        cashRdn: Number(effectiveCashPosition?.cash_rdn) || 0,
        cashBca: Number(effectiveCashPosition?.saldo_bca) || 0,
        lossThresholdPct: morningLossPct,
        holdCommitments
      }),
    [latestStockHoldings, effectiveCashPosition, morningLossPct, holdCommitments]
  );

  useEffect(() => {
    if (loginVisible || effectiveZenLocked || demoMode || !latestStockHoldings?.length) return;

    const tryAutoOpenMorningGuard = () => {
      try {
        const key = "pf_morning_guard_state_v1";
        const stored = JSON.parse(localStorage.getItem(key) || "null");
        const now = new Date();
        if (!shouldAutoShowMorningGuard(stored, now, morningGuard.hasAlerts)) return;
        const dateKey = morningGuard.wibClock.dateKeyWib;
        const prevCount = stored && stored.dateKey === dateKey ? Number(stored.showCount) || 0 : 0;
        const nextCount = prevCount + 1;
        localStorage.setItem(
          key,
          JSON.stringify({
            dateKey,
            showCount: nextCount,
            lastShownMs: now.getTime(),
            completedToday: false
          })
        );
        setMorningReminderNum(nextCount);
        setMorningGuardOpen(true);
      } catch (_) {}
    };

    tryAutoOpenMorningGuard();
    const timer = setInterval(tryAutoOpenMorningGuard, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [loginVisible, effectiveZenLocked, demoMode, latestStockHoldings?.length, morningGuard]);

  function handleCompleteMorningGuardToday() {
    try {
      const key = "pf_morning_guard_state_v1";
      const stored = JSON.parse(localStorage.getItem(key) || "null");
      const dateKey = morningGuard.wibClock.dateKeyWib;
      localStorage.setItem(
        key,
        JSON.stringify({
          dateKey,
          showCount: stored && stored.dateKey === dateKey ? Number(stored.showCount) || 1 : 1,
          lastShownMs: Date.now(),
          completedToday: true
        })
      );
    } catch (_) {}
    setMorningGuardOpen(false);
  }

  function handleChangeLossThreshold(pct) {
    const clean = Math.min(40, Math.max(3, Number(pct) || 10));
    setMorningLossPct(clean);
    try {
      localStorage.setItem("pf_morning_guard_loss_pct_v1", String(clean));
    } catch (_) {}
  }

  function handleSaveHoldCommitment(symbol, stopPrice, note) {
    const sym = String(symbol || "").toUpperCase().trim();
    if (!sym) return;
    setHoldCommitments((prev) => {
      const next = {
        ...prev,
        [sym]: { stopPrice, note, savedAt: Date.now() }
      };
      try {
        localStorage.setItem("pf_hold_commitments_v1", JSON.stringify(next));
      } catch (_) {}
      return next;
    });
    showToast(`Batas cutloss ${sym} dicatat di Rp ${Number(stopPrice).toLocaleString("id-ID")}.`, "success");
  }

  function handleClearHoldCommitment(symbol) {
    const sym = String(symbol || "").toUpperCase().trim();
    setHoldCommitments((prev) => {
      const next = { ...prev };
      delete next[sym];
      try {
        localStorage.setItem("pf_hold_commitments_v1", JSON.stringify(next));
      } catch (_) {}
      return next;
    });
  }

  const deskPortfolioInfo = latestPortfolio;

  function handleAnalyzeInDeskFromGuard(symbol) {
    setMorningGuardOpen(false);
    setZenLocked(false);
    setActiveTab("desk");
    setFocusDeskRequest({ symbol, ts: Date.now() });
    window.scrollTo?.(0, 0);
  }

  useEffect(() => {
    setTopbarHidden(false);
    lastScrollYRef.current = window.scrollY || 0;
  }, [activeTab, effectiveZenLocked]);

  useEffect(() => {
    if (effectiveZenLocked) {
      setTopbarHidden(false);
      return;
    }
    let ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        const y = Math.max(0, window.scrollY || 0);
        const prev = lastScrollYRef.current;
        const delta = y - prev;
        if (y <= 24) {
          setTopbarHidden(false);
        } else if (delta > 6 && y > 44) {
          setTopbarHidden(true);
        } else if (delta < -12) {
          setTopbarHidden(false);
        }
        lastScrollYRef.current = y;
        ticking = false;
      });
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [effectiveZenLocked]);

  useEffect(() => {
    const updateAmbientScroll = () => {
      const el = ambientBgRef.current;
      if (!el) return;
      const y = Math.max(0, window.scrollY || 0);
      const docMax = Math.max(
        480,
        (document.documentElement?.scrollHeight || 0) - window.innerHeight
      );
      const progress = Math.min(1, y / docMax);
      el.style.setProperty("--pf-scroll", progress.toFixed(4));
    };

    updateAmbientScroll();
    let rafId = 0;
    const onAmbientScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        updateAmbientScroll();
      });
    };
    window.addEventListener("scroll", onAmbientScroll, { passive: true });
    window.addEventListener("resize", onAmbientScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onAmbientScroll);
      window.removeEventListener("resize", onAmbientScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activeTab, effectiveZenLocked]);

  function handleUnlockZen() {
    setZenLocked(false);
    setTopbarHidden(false);
  }

  function handleRelockZen() {
    setAiOpen(false);
    setActiveTab("overview");
    setZenLocked(true);
    setTopbarHidden(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className={`app-shell ${effectiveZenLocked ? "is-zen-locked" : ""}`}>
      <div className="pf-ambient-bg" ref={ambientBgRef} aria-hidden="true">
        <span className="pf-orb-track pf-track-1">
          <span className="pf-orb pf-orb-1" />
        </span>
        <span className="pf-orb-track pf-track-2">
          <span className="pf-orb pf-orb-2" />
        </span>
        <span className="pf-orb-track pf-track-3">
          <span className="pf-orb pf-orb-3" />
        </span>
        <span className="pf-ambient-sheen" />
      </div>
      <LoginOverlay
        visible={loginVisible}
        initialUrl={creds.apiUrl}
        initialPassword={creds.password}
        errorMessage={loginError}
        onLogin={handleLogin}
        onEnterDemo={() => enterDemoMode(false)}
      />

      <Topbar
        tabs={TABS}
        activeTab={activeTab}
        onSelectTab={(tabId) => {
          playSoftClick();
          setZenLocked(false);
          setActiveTab(tabId);
        }}
        zenLocked={effectiveZenLocked}
        hiddenOnScroll={topbarHidden}
        syncPhase={syncPhase}
        syncStatus={syncStatus}
        syncing={syncing}
        theme={theme}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        onSync={() => (demoMode ? enterDemoMode(true) : loadAllData(false))}
        onToggleTheme={() => {
          playSoftClick();
          setTheme((t) => (t === "dark" ? "light" : "dark"));
        }}
        onOpenBackup={() => {
          playSoftClick();
          setBackupOpen(true);
        }}
        onLogout={handleLogout}
        onOpenAi={() => {
          playSoftClick();
          openAdvisor();
        }}
        onOpenMorningGuard={() => {
          playSoftClick();
          setMorningGuardOpen(true);
        }}
        morningAlertCount={morningGuard.alerts.length}
      />

      <main className="container">
        {!loginVisible && !demoMode && (syncPhase === "failed" || syncPhase === "history") && (
          <div className={`sync-notice ${syncPhase}`} role="status">
            <span>{syncStatus}{historyPartial && syncPhase === "history" ? " Saldo sementara." : ""}</span>
            {syncPhase === "failed" && (
              <button type="button" onClick={() => loadAllData(false)}>Coba lagi</button>
            )}
          </div>
        )}
        <AnimatePresence mode="wait">
          {activeTab === "overview" && (
            <motion.div
              key="tab-overview"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <OverviewTab
                transactions={transactions}
                categories={categories}
                accountSettings={accountSettings}
                cashPosition={effectiveCashPosition}
                liveCashState={liveCashState}
                cashTransfers={cashTransfers}
                monthlyBudgets={monthlyBudgets}
                budgetConfig={budgetConfig}
                contextSession={contextSession}
                onClearContextSession={handleClearContextSession}
                stockPortfolio={stockPortfolio}
                mutualFunds={mutualFunds}
                selectedMonth={selectedOverviewMonth}
                onSelectMonth={setSelectedOverviewMonth}
                theme={theme}
                onSaveCashPosition={handleSaveCashPosition}
                onSaveCashAnchors={handleSaveCashAnchors}
                onAddCashTransfer={handleAddCashTransfer}
                onDeleteCashTransfer={handleDeleteCashTransfer}
                zenLocked={effectiveZenLocked}
                onUnlockZen={handleUnlockZen}
                onRelockZen={handleRelockZen}
                onNavigateToBudget={(monthKey) => {
                  setZenLocked(false);
                  if (monthKey) setTxInitialFilter({ month: monthKey, date: "", categoryId: "all", source: "all", allocation: "all", type: "all" });
                  setOpenBudgetOnTx(true);
                  setActiveTab("transactions");
                }}
                onNavigateToTransactions={(filterObj) => {
                  setZenLocked(false);
                  if (filterObj && typeof filterObj === "object") {
                    setTxInitialFilter({
                      month: filterObj.month ?? "all",
                      date: filterObj.date ?? "",
                      categoryId: filterObj.categoryId ?? "all",
                      source: filterObj.source ?? "all",
                      allocation: filterObj.allocation ?? "all",
                      type: filterObj.type ?? "0"
                    });
                  }
                  setActiveTab("transactions");
                }}
                onNavigateToPortfolio={() => {
                  setZenLocked(false);
                  setActiveTab("portfolio");
                }}
                onOpenDailyNetWorth={(maskedFlag = false) => {
                  playSoftClick();
                  setDailyNwReturnTab("overview");
                  setDailyNwMasked(Boolean(maskedFlag));
                  setZenLocked(false);
                  setActiveTab("networth");
                }}
                walletSummary={walletSummary}
                onOpenWallet={() => {
                  playSoftClick();
                  setZenLocked(false);
                  setActiveTab("wallet");
                }}
                onOpenAi={() => {
                  playSoftClick();
                  openAdvisor();
                }}
              />
            </motion.div>
          )}

          {activeTab === "transactions" && (
            <motion.div
              key="tab-transactions"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <Suspense fallback={<ViewFallback label="Memuat Transaksi..." />}>
              <TransactionsTab
                demoMode={demoMode}
                transactions={transactions}
                accountSettings={accountSettings}
                categories={categories}
                categoryRules={categoryRules}
                cashPosition={effectiveCashPosition}
                cashTransfers={cashTransfers}
                cashAnchors={cashAnchors}
                onSaveCashPosition={handleSaveCashPosition}
                onSaveCashAnchors={handleSaveCashAnchors}
                onAddCashTransfer={handleAddCashTransfer}
                monthlyBudgets={monthlyBudgets}
                budgetConfig={budgetConfig}
                contextSession={contextSession}
                onSaveBudgets={handleSaveBudgets}
                onSaveCategories={handleSaveCategories}
                onSaveCategoryRule={handleSaveCategoryRule}
                onDeleteCategoryRule={handleDeleteCategoryRule}
                defaultMonth={selectedOverviewMonth}
                initialOpenBudget={openBudgetOnTx}
                onClearInitialOpenBudget={() => setOpenBudgetOnTx(false)}
                initialFilter={txInitialFilter}
                onClearInitialFilter={() => setTxInitialFilter(null)}
                onUpdateTransaction={handleUpdateTransaction}
                onBatchUpdateTransactions={handleBatchUpdateTransactions}
                onDeleteTransaction={handleDeleteTransaction}
                onBatchDeleteTransactions={handleBatchDeleteTransactions}
                onAddTransactions={handleAddTransactions}
                showToast={showToast}
              />
              </Suspense>
            </motion.div>
          )}

          {activeTab === "portfolio" && (
            <motion.div
              key="tab-portfolio"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <Suspense fallback={<ViewFallback label="Memuat Portofolio..." />}>
              <PortfolioTab
                demoMode={demoMode}
                stockPortfolio={stockPortfolio}
                stockTransactions={stockTransactions}
                stockbitCashflow={stockbitCashflow}
                mutualFunds={mutualFunds}
                transactions={transactions}
                cashPosition={effectiveCashPosition}
                accountSettings={accountSettings}
                budgetConfig={budgetConfig}
                theme={theme}
                onUpsertStockPeriod={handleUpsertStockPeriod}
                onUpsertStockPeriodsBatch={handleUpsertStockPeriodsBatch}
                onReconcileCashRdn={handleReconcileCashRdn}
                onOpenDesk={() => {
                  playSoftClick();
                  setZenLocked(false);
                  setActiveTab("desk");
                  window.scrollTo?.(0, 0);
                }}
                deskVerdictBadge={deskVerdictBadge}
                onOpenMorningGuard={() => {
                  playSoftClick();
                  setMorningGuardOpen(true);
                }}
                morningAlertCount={morningGuard.alerts.length}
                onOpenDailyNetWorth={(maskedFlag = false) => {
                  playSoftClick();
                  setDailyNwReturnTab("portfolio");
                  setDailyNwMasked(Boolean(maskedFlag));
                  setZenLocked(false);
                  setActiveTab("networth");
                }}
                showToast={showToast}
              />
              </Suspense>
            </motion.div>
          )}

          {activeTab === "desk" && (
            <motion.div
              key="desk"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              <section className="td-fullpage" aria-label="Halaman IDX AI Trading Desk">
                <div className="dnw-page-top">
                  <div className="dnw-top-left">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        playSoftClick();
                        setActiveTab("portfolio");
                      }}
                    >
                      <ArrowLeft size={14} />
                      <span>Investasi</span>
                    </button>
                    <div>
                      <h2 className="dnw-page-title">IDX AI Trading Desk</h2>
                      <p className="dnw-sub muted">
                        Meja Diskusi 5 Sisi · DeepSeek · NVIDIA · Gemini · Qwen · Kamu
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    className={"btn btn-ghost btn-sm " + (morningGuard.alerts.length > 0 ? "mg-btn-warn" : "")}
                    onClick={() => {
                      playSoftClick();
                      setMorningGuardOpen(true);
                    }}
                    title="Buka Pengingat Jual & Likuiditas Pagi"
                  >
                    <ShieldCheck size={13} />
                    <span>
                      {morningGuard.alerts.length > 0
                        ? `Guard (${morningGuard.alerts.length})`
                        : "Morning Guard"}
                    </span>
                  </button>
                </div>

                <Suspense fallback={<ViewFallback label="Memuat IDX Trading Desk..." />}>
                <IdxTradingDeskPanel
                  demoMode={demoMode}
                  apiPassword={demoMode ? "" : creds.password}
                  stockHoldings={deskPortfolioInfo?.stockHoldings || []}
                  latestPeriodLabel={deskPortfolioInfo?.latestPeriodLabel || ""}
                  defensiveAset={deskPortfolioInfo?.defensiveAset || 0}
                  totalPortfolioValue={deskPortfolioInfo?.totalAset || 0}
                  cashPosition={effectiveCashPosition}
                  personalProfile={personalDeskProfile}
                  focusSymbolRequest={focusDeskRequest}
                  onRunDeskAction={
                    demoMode
                      ? async () => {
                          throw new Error(
                            "Mode Demo: Koneksi AI & IDX Trading Desk dinonaktifkan agar kuota API Anda aman."
                          );
                        }
                      : (deskPayload) => post(deskPayload)
                  }
                  onVerdictChange={setDeskVerdictBadge}
                  showToast={showToast}
                  accountSettings={accountSettings}
                />
                </Suspense>
              </section>
            </motion.div>
          )}

          {activeTab === "wallet" && (
            <motion.div
              key="wallet"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <Suspense fallback={<ViewFallback label="Memuat Dompet..." />}>
              <WalletTab
                cashPosition={effectiveCashPosition}
                liveCashState={liveCashState}
                cashTransfers={cashTransfers}
                accountSettings={accountSettings}
                manualAccounts={manualWalletAccounts}
                onUpdateManualAccounts={handleUpdateManualWalletAccounts}
                onSaveCashPosition={handleSaveCashPosition}
                onSaveCashAnchors={handleSaveCashAnchors}
                onAddCashTransfer={handleAddCashTransfer}
                onDeleteCashTransfer={handleDeleteCashTransfer}
                onBack={() => setActiveTab("overview")}
                isMasked={effectiveZenLocked}
              />
              </Suspense>
            </motion.div>
          )}

          {activeTab === "networth" && (
            <motion.div
              key="networth"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              <Suspense fallback={<ViewFallback label="Memuat Histori Aset Bersih..." />}>
              <DailyNetWorthPage
                dailyData={dailyNetWorthData}
                monthlyData={monthlyNetWorthData}
                theme={theme}
                demoMode={demoMode}
                syncing={syncingDailyNw}
                onSyncDailyBackfill={handleSyncDailyBackfill}
                onBack={() => setActiveTab(dailyNwReturnTab || "overview")}
                backLabel={dailyNwReturnTab === "portfolio" ? "Investasi" : "Ringkasan"}
                isMasked={dailyNwMasked || effectiveZenLocked}
                mask={(str) => (dailyNwMasked || effectiveZenLocked ? "••••••" : str)}
                windowDays={dailyNwWindowDays}
                onChangeWindowDays={(d) =>
                  setDailyNwWindowDays(Math.min(90, Math.max(7, Number(d) || 30)))
                }
              />
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {morningGuardOpen && !effectiveZenLocked && !loginVisible && (
        <PanelBoundary label="Morning Guard" onClose={() => { setMorningGuardOpen(false); }}>
        <Suspense fallback={null}>
        <MorningGuardModal
          open={morningGuardOpen && !effectiveZenLocked && !loginVisible}
          onClose={() => setMorningGuardOpen(false)}
          onCompleteToday={handleCompleteMorningGuardToday}
          guard={morningGuard}
          reminderNumber={morningReminderNum}
          lossThresholdPct={morningLossPct}
          onChangeLossThreshold={handleChangeLossThreshold}
          onSaveHoldCommitment={handleSaveHoldCommitment}
          onClearHoldCommitment={handleClearHoldCommitment}
          onAnalyzeInDesk={handleAnalyzeInDeskFromGuard}
          accountSettings={accountSettings}
        />
        </Suspense>
        </PanelBoundary>
      )}

      {backupOpen && (
        <PanelBoundary label="Backup" onClose={() => { setBackupOpen(false); }}>
        <Suspense fallback={null}>
        <BackupModal
          open={backupOpen}
          onClose={() => setBackupOpen(false)}
          categories={categories}
          transactions={transactions}
          cashPosition={effectiveCashPosition}
          manualWalletAccounts={manualWalletAccounts}
          monthlyBudgets={monthlyBudgets}
          budgetConfig={budgetConfig}
          stockPortfolio={stockPortfolio}
          stockTransactions={stockTransactions}
          stockbitCashflow={stockbitCashflow}
          mutualFunds={mutualFunds}
          selectedOverviewMonth={selectedOverviewMonth}
          showToast={showToast}
        />
        </Suspense>
        </PanelBoundary>
      )}

      {!advisorMounted && !effectiveZenLocked && !loginVisible && (
        <div className="ai-widget-anchor">
          <button className="ai-fab" onClick={openAdvisor} title="AI Assistant" aria-label="AI Assistant">
            <Sparkles size={16} />
          </button>
        </div>
      )}
      {advisorMounted && (
        <PanelBoundary label="Advisor" onClose={() => { setAdvisorMounted(false); setAiOpen(false); }}>
        <Suspense fallback={<div className="ai-widget-anchor"><span className="ai-fab" role="status" aria-label="Memuat Advisor"><Sparkles size={18} className="spin" /></span></div>}>
        <AiChatWidget
          key={demoMode ? "demo" : creds.apiUrl}
          open={aiOpen}
          onSetOpen={setAiOpen}
          demoMode={demoMode}
          accountKey={demoMode ? "demo-sandbox" : creds.apiUrl || ""}
          aiConfig={aiConfig}
          postFn={demoMode ? null : post}
          onSaveAiConfig={handleSaveAiConfig}
          contextSession={contextSession}
          onClearContextSession={handleClearContextSession}
          aiMemory={aiMemory}
          personalDna={personalDna}
          accountSettings={accountSettings}
          onSaveAiMemory={handleSaveAiMemory}
          onDeleteAiMemory={handleDeleteAiMemory}
          onSaveAnalyticsValidFrom={handleSaveAnalyticsValidFrom}
          liveState={{
            transactions,
            categories,
            cashPosition: effectiveCashPosition,
            manualWalletAccounts,
            walletSummary,
            monthlyBudgets,
            budgetConfig,
            contextSession,
            stockPortfolio,
            stockTransactions,
            stockbitCashflow,
            mutualFunds,
            accountSettings: demoMode
              ? { ...(accountSettings || {}), demoMode: true }
              : accountSettings,
            aiMemory,
            personalDna,
            activeOverviewMonth: selectedOverviewMonth
          }}
          onExecuteAction={handleExecuteAiAction}
        />
        </Suspense>
        </PanelBoundary>
      )}

      <Toast toast={toast} />
    </div>
  );
}
