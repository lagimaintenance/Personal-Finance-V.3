import React, { useMemo, useEffect, useState, useRef } from "react";
import { AnimatePresence } from "motion/react";
import {
  Check,
  Pencil,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  X,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Trash2,
  RefreshCw,
  Sparkles,
  Flame,
  TrendingUp,
  Wallet
} from "lucide-react";
import {
  formatRpWhole,
  formatCompactRp,
  getMonthKey,
  formatMonthLabel,
  getCategoryName,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary
} from "../utils/formatters";
import { computeBudgetAndBurnRate, NON_REAL_INCOME_CAT_IDS } from "../utils/budgetAnalytics";
import {
  getEndOfPreviousMonthMs,
  toLocalDateTimeValueFromMs,
  formatAnchorShortLabel,
  getTxSourceBadge,
  resolveTxAllocation,
  getAllocationMeta,
  isInternalRdnWithdrawTx,
  isCreditCardTx
} from "../utils/liveCashEngine";
import { isCreditCardPayment } from "../utils/deduplicator";
import {
  computeWalletMood,
  computeCashflowSankeyData,
  computeDailySpendHeatmap,
  computeMonthlyStory,
  computeStructuredWealthInsights
} from "../utils/financeInsights";
import {
  playVaultUnlock,
  playVaultLock,
  playSoftClick,
  playCelebrateChime
} from "../utils/soundFx";
import RollingNumber from "./RollingNumber";
import CashflowSankey from "./CashflowSankey";
import DailySpendHeatmap from "./DailySpendHeatmap";
import PanelBoundary from "./PanelBoundary";
const MonthlyStoryModal = React.lazy(() => import("./MonthlyStoryModal"));

const PRIVACY_KEY = "rifqi_fin_privacy_mode";
// Cryptex-inspired cipher: crisp uppercase hex balanced with select Russian Cyrillic & Greek capitals
const CRYPTO_CIPHER = "0123456789ABCDEFДЖЗЛФЦШЭЯΔΛΣΦΨΩ";
const CRYPTO_SCRAMBLE = "ABCDEF0123456789ДЖЗЛФЦШЭЯΔΛΣΦΨΩ";

function scrambleToCrypto(rawStr, tick = 0, useSymbols = false) {
  const s = String(rawStr || "");
  const pool = useSymbols ? CRYPTO_SCRAMBLE : CRYPTO_CIPHER;
  let out = "";
  let dIdx = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch >= "0" && ch <= "9") {
      // Deterministic hash per position + slow tick offset so digits render as a multi-script cipher
      const code = (ch.charCodeAt(0) * 17 + i * 31 + dIdx * 13 + tick * 7) % pool.length;
      out += pool[Math.abs(code)];
      dIdx++;
    } else {
      out += ch;
    }
  }
  return out;
}
const SHADE_CLASSES = ["sh-0", "sh-1", "sh-2", "sh-3", "sh-4", "sh-5"];

const BUDGET_QUOTES = {
  INVEST_GOAL: [
    "Invest 100%, jajan aman. Panutan!",
    "Warren Buffett cabang lokal nih",
    "Portofolio nambah, cashflow adem"
  ],
  SAFE_EARLY: [
    "Masih adem, dompet senyum",
    "Kalem dulu, iman masih kuat",
    "Calon sultan nih kalau tahan promo",
    "Aman sentosa, belum makan mie"
  ],
  FAST_PACE: [
    "Eitsss ngebut banget tuh",
    "Rem dikit bos, masih awal bulan",
    "Laju jajan ngalahin kalender nih",
    "Tarik napas, tutup keranjang dulu"
  ],
  ON_TRACK: [
    "Masih di jalur waras",
    "Boleh ngopi, jangan beli kedainya",
    "Ritme sehat, awas godaan self-reward",
    "Rapi jali, dompet tidur nyenyak"
  ],
  WARNING: [
    "Lampu kuning! Aktifkan mode hemat",
    "Tipis banget, setipis nunggu gajian",
    "Air putih itu sehat & gratis lho",
    "Sejengkal lagi, jauhi flash sale"
  ],
  OVER: [
    "Waduh, plafon resmi jebol!",
    "Bulan depan kita mulai hidup baru",
    "Dompet menatap penuh kecewa...",
    "Mode puasa jajan diaktifkan"
  ],
  NO_BUDGET: [
    "Belum ada plafon — klik buat atur",
    "Hidup tanpa batas, awas saldo nguap"
  ]
};

function getBudgetPulseQuote(budgetData, seedOffset = 0) {
  if (!budgetData || !budgetData.hasAnyBudget) {
    const list = BUDGET_QUOTES.NO_BUDGET;
    return {
      tone: "muted",
      text: list[Math.abs(seedOffset) % list.length]
    };
  }

  const usedPct = budgetData.masterCapActive
    ? budgetData.masterUsedPct
    : budgetData.totalUsedPct;
  const pacingPct = budgetData.pacingPct || 0;
  const investHit =
    budgetData.masterCapActive &&
    budgetData.investTargetAmount > 0 &&
    budgetData.investProgressPct >= 100;

  let key = "ON_TRACK";
  let tone = "ok";

  if (usedPct > 100) {
    key = "OVER";
    tone = "danger";
  } else if (usedPct >= 80) {
    key = "WARNING";
    tone = "warn";
  } else if (investHit && usedPct <= 75) {
    key = "INVEST_GOAL";
    tone = "ok";
  } else if (budgetData.isCurrentMonth && usedPct >= 35 && usedPct > pacingPct + 14) {
    key = "FAST_PACE";
    tone = "warn";
  } else if (usedPct < 35) {
    key = "SAFE_EARLY";
    tone = "ok";
  }

  const list = BUDGET_QUOTES[key];
  const daySeed = new Date().getDate();
  const idx = (daySeed + Math.abs(seedOffset)) % list.length;
  return { tone, text: list[idx] };
}

function SubtleSparkline({ values = [] }) {
  if (!values || values.length < 2) return null;
  const W = 72;
  const H = 20;
  const pad = 2.5;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(max - min, 1);

  const pts = values.map((v, i) => ({
    x: pad + (i / (values.length - 1)) * (W - pad * 2),
    y: pad + (1 - (v - min) / span) * (H - pad * 2)
  }));
  const d = pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const last = pts[pts.length - 1];
  const isUp = values[values.length - 1] >= values[0];

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="ed-spark" aria-hidden="true">
      <path d={d} className={`ed-spark-line ${isUp ? "is-up" : "is-down"}`} fill="none" />
      <circle
        cx={last.x}
        cy={last.y}
        r="2"
        className={`ed-spark-dot ${isUp ? "is-up" : "is-down"}`}
      />
    </svg>
  );
}

export default function OverviewTab({
  transactions,
  categories,
  accountSettings = null,
  cashPosition,
  liveCashState = null,
  cashTransfers = [],
  monthlyBudgets = [],
  budgetConfig = null,
  contextSession = null,
  onClearContextSession,
  stockPortfolio,
  mutualFunds = [],
  selectedMonth,
  onSelectMonth,
  onSaveCashPosition,
  onSaveCashAnchors,
  onAddCashTransfer,
  onDeleteCashTransfer,
  zenLocked = false,
  onUnlockZen,
  onRelockZen,
  onNavigateToBudget,
  onNavigateToTransactions,
  onNavigateToPortfolio,
  walletSummary,
  onOpenWallet,
  onOpenAi,
  onOpenDailyNetWorth
}) {
  const [privacyMode, setPrivacyMode] = useState(
    () => localStorage.getItem(PRIVACY_KEY) === "1"
  );
  const [editingCash, setEditingCash] = useState(false);
  const [spendScope, setSpendScope] = useState("konsumsi"); // "konsumsi" | "semua"
  const [spendDim, setSpendDim] = useState("category"); // "category" | "source" | "allocation"
  const [calendarMonth, setCalendarMonth] = useState(() => selectedMonth);
  const [storyOpen, setStoryOpen] = useState(false);
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [creatorExpanded, setCreatorExpanded] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const [hoveredCatId, setHoveredCatId] = useState(null);
  const [quoteOffset, setQuoteOffset] = useState(0);
  const [barHoverZone, setBarHoverZone] = useState(null); // null | 'spent' | 'remain'
  const [barPointerPct, setBarPointerPct] = useState(50);
  const [barDetailOpen, setBarDetailOpen] = useState(false);
  const celebratedRef = useRef(false);

  const [saldoBca, setSaldoBca] = useState(cashPosition.saldo_bca || 0);
  const [cashRdn, setCashRdn] = useState(cashPosition.cash_rdn || 0);
  const [tagihanCc, setTagihanCc] = useState(cashPosition.tagihan_cc || 0);
  const [anchorDateTime, setAnchorDateTime] = useState(() => toLocalDateTimeValueFromMs(Date.now()));
  const [keterangan, setKeterangan] = useState(cashPosition.keterangan || "");
  const [savingCash, setSavingCash] = useState(false);
  const [anchorTargets, setAnchorTargets] = useState({ BCA: true, RDN: true, CC: true });

  const [ccPayOpen, setCcPayOpen] = useState(false);
  const [customAnchorTimeOpen, setCustomAnchorTimeOpen] = useState(false);
  const [ccPayDate, setCcPayDate] = useState(() => toLocalDateTimeValueFromMs(Date.now()));
  const [ccPayAmount, setCcPayAmount] = useState("");
  const [savingCcPay, setSavingCcPay] = useState(false);

  useEffect(() => {
    setSaldoBca(cashPosition.saldo_bca || 0);
    setCashRdn(cashPosition.cash_rdn || 0);
    setTagihanCc(cashPosition.tagihan_cc || 0);
    setKeterangan(cashPosition.keterangan || "");
  }, [cashPosition]);

  const [cryptoTick, setCryptoTick] = useState(1);
  const [cryptoPhase, setCryptoPhase] = useState("idle"); // "idle" | "decoding" | "encoding"
  const [heroDisplayOverride, setHeroDisplayOverride] = useState(null);
  const [hintPulse, setHintPulse] = useState(false);
  const lastTapMsRef = useRef(0);
  const lastTriggerMsRef = useRef(0);
  const animRafRef = useRef(null);
  const hintTimerRef = useRef(null);

  const isMasked = zenLocked || privacyMode;

  // Ambient subtle cryptographic shimmer while masked (slow, calm, 1-2 glyphs shifting every 1.4s)
  useEffect(() => {
    if (!isMasked || cryptoPhase !== "idle") return;
    const id = window.setInterval(() => {
      setCryptoTick((t) => (t + 1) % 997);
    }, 1400);
    return () => window.clearInterval(id);
  }, [isMasked, cryptoPhase]);

  useEffect(() => {
    return () => {
      if (animRafRef.current) window.cancelAnimationFrame(animRafRef.current);
      if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    };
  }, []);

  function runCryptoTransition(realText, direction, onDone) {
    if (animRafRef.current) window.cancelAnimationFrame(animRafRef.current);
    const duration = direction === "decode" ? 520 : 320;
    const startTs = performance.now();
    setCryptoPhase(direction === "decode" ? "decoding" : "encoding");

    const step = (now) => {
      const elapsed = now - startTs;
      const progress = Math.min(1, elapsed / duration);
      const len = realText.length;
      const resolvedCount = Math.floor(progress * len);
      const frameSalt = Math.floor(elapsed / 38);
      let out = "";
      let dIdx = 0;

      for (let i = 0; i < len; i++) {
        const ch = realText[i];
        if (ch < "0" || ch > "9") {
          out += ch;
          continue;
        }
        if (direction === "decode") {
          if (i < resolvedCount) {
            out += ch;
          } else {
            const idx = (i * 19 + frameSalt * 11 + ch.charCodeAt(0)) % CRYPTO_SCRAMBLE.length;
            out += CRYPTO_SCRAMBLE[idx];
          }
        } else {
          if (i < resolvedCount) {
            const idx = (ch.charCodeAt(0) * 17 + i * 31 + dIdx * 13 + cryptoTick * 7) % CRYPTO_CIPHER.length;
            out += CRYPTO_CIPHER[idx];
          } else {
            const idx = (i * 13 + frameSalt * 7) % CRYPTO_SCRAMBLE.length;
            out += CRYPTO_SCRAMBLE[idx];
          }
        }
        dIdx++;
      }

      setHeroDisplayOverride(out);
      if (progress < 1) {
        animRafRef.current = window.requestAnimationFrame(step);
      } else {
        animRafRef.current = null;
        setHeroDisplayOverride(null);
        setCryptoPhase("idle");
        if (onDone) onDone();
      }
    };

    animRafRef.current = window.requestAnimationFrame(step);
  }

  function triggerBalanceToggle(realHeroText) {
    const now = Date.now();
    if (now - lastTriggerMsRef.current < 380) return;
    lastTriggerMsRef.current = now;

    if (zenLocked) {
      // Unlock fullscreen chrome (Topbar, Bottom Dock, AI) + decode balance
      playVaultUnlock();
      setPrivacyMode(false);
      localStorage.setItem(PRIVACY_KEY, "0");
      if (onUnlockZen) onUnlockZen();
      runCryptoTransition(realHeroText, "decode");
      return;
    }

    if (privacyMode) {
      playVaultUnlock();
      setPrivacyMode(false);
      localStorage.setItem(PRIVACY_KEY, "0");
      runCryptoTransition(realHeroText, "decode");
    } else {
      playVaultLock();
      runCryptoTransition(realHeroText, "encode", () => {
        setPrivacyMode(true);
        localStorage.setItem(PRIVACY_KEY, "1");
      });
    }
  }

  function pulseDecryptHint() {
    setHintPulse(true);
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => setHintPulse(false), 650);
  }

  function togglePrivacy() {
    if (zenLocked) {
      triggerBalanceToggle(formatRpWhole(metrics.totalAsetBersih));
      return;
    }
    setPrivacyMode((prev) => {
      const next = !prev;
      localStorage.setItem(PRIVACY_KEY, next ? "1" : "0");
      return next;
    });
  }

  const mask = (str) => (isMasked ? scrambleToCrypto(str, cryptoTick, false) : str);

  const availableMonths = useMemo(() => {
    const set = new Set();
    const currentMk = getMonthKey(Date.now());
    if (currentMk !== "Unknown") set.add(currentMk);
    transactions.forEach((tx) => {
      const mk = getMonthKey(tx.date);
      if (mk !== "Unknown") set.add(mk);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const metrics = useMemo(() => {
    const txs =
      selectedMonth === "all"
        ? transactions
        : transactions.filter((tx) => getMonthKey(tx.date) === selectedMonth);

    let income = 0;
    let realIncome = 0;
    let expense = 0;
    let konsumsiExpense = 0;
    let investExpense = 0;
    const allCatMap = {};
    const konsumsiCatMap = {};
    const allSrcMap = {};
    const konsumsiSrcMap = {};
    const allAllocMap = {};
    const konsumsiAllocMap = {};

    const srcLabels = {
      RK: "Rekening BCA (RK)",
      CC: "Kartu Kredit (CC)",
      TUNAI: "Tunai / Cash",
      RDN: "RDN Stockbit",
      OTHER: "Lainnya / Tanpa Tag"
    };

    txs.forEach((tx) => {
      const cid = Number(tx.id_category);
      if (tx.type === 1) {
        if (isInternalRdnWithdrawTx(tx, accountSettings) || cid === 1 || cid === 6) return;
        income += tx.amount;
        if (!NON_REAL_INCOME_CAT_IDS.has(cid)) realIncome += tx.amount;
      } else {
        if (!isCreditCardTx(tx) && isCreditCardPayment(tx)) return;
        expense += tx.amount;
        if (cid === 42) investExpense += tx.amount;
        const name = getCategoryName(categories, cid);
        const srcBadge = getTxSourceBadge(tx);
        const srcCode = srcBadge.code || "OTHER";
        const srcName = srcLabels[srcCode] || srcBadge.label || "Lainnya";
        const alloc = resolveTxAllocation(tx);

        if (!allCatMap[cid]) allCatMap[cid] = { id: cid, name, total: 0, count: 0 };
        allCatMap[cid].total += tx.amount;
        allCatMap[cid].count++;

        if (!allSrcMap[srcCode]) allSrcMap[srcCode] = { id: srcCode, name: srcName, total: 0, count: 0 };
        allSrcMap[srcCode].total += tx.amount;
        allSrcMap[srcCode].count++;

        if (!allAllocMap[alloc.code]) allAllocMap[alloc.code] = { id: alloc.code, name: alloc.label, total: 0, count: 0 };
        allAllocMap[alloc.code].total += tx.amount;
        allAllocMap[alloc.code].count++;

        if (cid !== 42) {
          konsumsiExpense += tx.amount;
          if (!konsumsiCatMap[cid]) konsumsiCatMap[cid] = { id: cid, name, total: 0, count: 0 };
          konsumsiCatMap[cid].total += tx.amount;
          konsumsiCatMap[cid].count++;

          if (!konsumsiSrcMap[srcCode]) konsumsiSrcMap[srcCode] = { id: srcCode, name: srcName, total: 0, count: 0 };
          konsumsiSrcMap[srcCode].total += tx.amount;
          konsumsiSrcMap[srcCode].count++;

          if (!konsumsiAllocMap[alloc.code]) konsumsiAllocMap[alloc.code] = { id: alloc.code, name: alloc.label, total: 0, count: 0 };
          konsumsiAllocMap[alloc.code].total += tx.amount;
          konsumsiAllocMap[alloc.code].count++;
        }
      }
    });

    const incomeBasis = realIncome > 0 ? realIncome : income;
    const net = incomeBasis - konsumsiExpense;
    const savingsRateNum = incomeBasis > 0 ? Math.round((net / incomeBasis) * 100) : null;
    const savingsRate = savingsRateNum !== null ? String(savingsRateNum) : "0";
    const savingsRateDisplay =
      savingsRateNum !== null && savingsRateNum >= -99
        ? `${savingsRateNum}%`
        : net < 0
        ? "Defisit"
        : "0%";
    const sortedAllCats = Object.values(allCatMap).sort((a, b) => b.total - a.total);
    const sortedKonsumsiCats = Object.values(konsumsiCatMap).sort((a, b) => b.total - a.total);
    const sortedAllSrcs = Object.values(allSrcMap).sort((a, b) => b.total - a.total);
    const sortedKonsumsiSrcs = Object.values(konsumsiSrcMap).sort((a, b) => b.total - a.total);
    const sortedAllAllocs = Object.values(allAllocMap).sort((a, b) => b.total - a.total);
    const sortedKonsumsiAllocs = Object.values(konsumsiAllocMap).sort((a, b) => b.total - a.total);

    const saldoBcaNum = walletSummary.saldoBca;
    const cashRdnNum = walletSummary.cashRdn;
    const tagihanCcNum = walletSummary.tagihanCc;
    const manualWalletNet = walletSummary.manualNet;
    const aktualCash = walletSummary.cashBersih;

    const periods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
    let latestPeriodLabel = "-";
    let stockAset = 0;
    let mfAset = 0;
    let bondAset = 0;
    let totalInvestasi = 0;
    let investUnrealizedRp = 0;
    let investUnrealizedPct = "0.0";
    let topStocks = [];
    let stockCount = 0;
    const sparklineValues = [];

    if (periods.length > 0) {
      periods.slice(-10).forEach((p) => {
        const s = computePeriodPortfolioSummary(stockPortfolio, p.key, mutualFunds);
        if (s.totalAset > 0) sparklineValues.push(s.totalAset);
      });

      const latest = periods[periods.length - 1];
      latestPeriodLabel = latest.label;
      const summary = computePeriodPortfolioSummary(stockPortfolio, latest.key, mutualFunds);
      stockAset = summary.stockAset;
      mfAset = summary.mfAset;
      bondAset = summary.bondAset;
      totalInvestasi = summary.totalAset;
      investUnrealizedRp = summary.totalUnrealized;
      investUnrealizedPct = summary.pctTotal;
      stockCount = summary.stockHoldings.length;

      topStocks = summary.stockHoldings.slice(0, 5).map((h) => ({
        symbol: h.symbol,
        marketValue: h.market_value,
        weight: summary.stockAset > 0 ? (h.market_value / summary.stockAset) * 100 : 0,
        pct: h.unrealized_pct
      }));
    }

    const totalKas = Math.max(0, walletSummary.totalAssets);
    const totalAsetBersih = walletSummary.cashBersih + stockAset + mfAset + bondAset;
    const grossWealth = totalKas + stockAset + mfAset + bondAset;
    const kasPct = grossWealth > 0 ? (totalKas / grossWealth) * 100 : 0;
    const stockPct = grossWealth > 0 ? (stockAset / grossWealth) * 100 : 0;
    const mfPct = grossWealth > 0 ? (mfAset / grossWealth) * 100 : 0;
    const bondPct = grossWealth > 0 ? (bondAset / grossWealth) * 100 : 0;

    return {
      income,
      realIncome: incomeBasis,
      expense,
      konsumsiExpense,
      investExpense,
      net,
      savingsRate,
      savingsRateDisplay,
      sortedAllCats,
      sortedKonsumsiCats,
      sortedAllSrcs,
      sortedKonsumsiSrcs,
      sortedAllAllocs,
      sortedKonsumsiAllocs,
      saldoBcaNum,
      cashRdnNum,
      tagihanCcNum,
      manualWalletNet,
      aktualCash,
      latestPeriodLabel,
      stockAset,
      mfAset,
      bondAset,
      totalInvestasi,
      investUnrealizedRp,
      investUnrealizedPct,
      topStocks,
      stockCount,
      sparklineValues,
      totalKas,
      totalAsetBersih,
      kasPct,
      stockPct,
      mfPct,
      bondPct
    };
  }, [transactions, categories, accountSettings, cashPosition, walletSummary, stockPortfolio, mutualFunds, selectedMonth]);

  const allocation = isMasked ? [] : [
    ["Kas", metrics.kasPct, "sh-2"],
    ["IDX", metrics.stockPct, "sh-0"],
    ["RD", metrics.mfPct, "sh-4"],
    ["Obligasi", metrics.bondPct, "sh-1"]
  ].filter(([, share]) => share > 0);

  const budgetData = useMemo(
    () =>
      computeBudgetAndBurnRate({
        transactions,
        categories,
        budgets: monthlyBudgets,
        budgetConfig,
        accountSettings,
        selectedMonth
      }),
    [transactions, categories, monthlyBudgets, budgetConfig, accountSettings, selectedMonth]
  );

  const budgetQuote = useMemo(
    () => getBudgetPulseQuote(budgetData, quoteOffset),
    [budgetData, quoteOffset]
  );

  const walletMood = useMemo(() => computeWalletMood(budgetData), [budgetData]);

  const sankeyData = useMemo(
    () =>
      computeCashflowSankeyData({
        transactions,
        categories,
        accountSettings,
        selectedMonth
      }),
    [transactions, categories, accountSettings, selectedMonth]
  );

  useEffect(() => {
    setCalendarMonth(selectedMonth);
  }, [selectedMonth]);

  const heatmapData = useMemo(
    () =>
      computeDailySpendHeatmap({
        transactions,
        selectedMonth: calendarMonth
      }),
    [transactions, calendarMonth]
  );

  const storyData = useMemo(
    () =>
      computeMonthlyStory({
        transactions,
        categories,
        stockPortfolio,
        mutualFunds,
        budgetData,
        accountSettings,
        selectedMonth
      }),
    [transactions, categories, stockPortfolio, mutualFunds, budgetData, accountSettings, selectedMonth]
  );

  const structuredInsights = useMemo(
    () =>
      computeStructuredWealthInsights({
        transactions,
        categories,
        cashPosition,
        stockPortfolio,
        mutualFunds,
        budgetData,
        accountSettings,
        selectedMonth
      }),
    [transactions, categories, cashPosition, stockPortfolio, mutualFunds, budgetData, accountSettings, selectedMonth]
  );

  useEffect(() => {
    if (!zenLocked && walletMood.celebrate && !celebratedRef.current) {
      celebratedRef.current = true;
      playCelebrateChime();
    }
  }, [zenLocked, walletMood.celebrate]);

  function handleInsightClick(insight) {
    playSoftClick();
    if (!insight?.nav) return;
    if (insight.nav.tab === "overview-cash") {
      openLiquidityEditor();
    } else if (insight.nav.tab === "transactions" && onNavigateToTransactions) {
      onNavigateToTransactions(insight.nav.filter || { month: selectedMonth });
    } else if (insight.nav.tab === "budget" && onNavigateToBudget) {
      onNavigateToBudget(insight.nav.month || selectedMonth);
    } else if (insight.nav.tab === "portfolio" && onNavigateToPortfolio) {
      onNavigateToPortfolio();
    } else if (insight.nav.tab === "assistant" && onOpenAi) {
      onOpenAi();
    }
  }

  async function handleSubmitCash(e) {
    e.preventDefault();
    setSavingCash(true);
    try {
      const parsedMs = anchorDateTime ? new Date(anchorDateTime).getTime() : Date.now();
      const anchorMs = Number.isFinite(parsedMs) && parsedMs > 0 ? parsedMs : Date.now();
      const noteText = keterangan.trim() || "Anchor Manual Web";

      if (onSaveCashAnchors) {
        const bcaVal = Math.round(Number(saldoBca) || 0);
        const rdnVal = Math.round(Number(cashRdn) || 0);
        const ccVal = Math.round(Number(tagihanCc) || 0);
        const anchorsToSave = [];
        if (anchorTargets.BCA) {
          anchorsToSave.push({ account: "BCA", anchor_date_ms: anchorMs, anchor_amount: bcaVal, note: noteText });
        }
        if (anchorTargets.RDN) {
          anchorsToSave.push({ account: "RDN", anchor_date_ms: anchorMs, anchor_amount: rdnVal, note: noteText });
        }
        if (anchorTargets.CC) {
          anchorsToSave.push({ account: "CC", anchor_date_ms: anchorMs, anchor_amount: ccVal, note: noteText });
        }
        const finalAnchors = anchorsToSave.length > 0
          ? anchorsToSave
          : [
              { account: "BCA", anchor_date_ms: anchorMs, anchor_amount: bcaVal, note: noteText },
              { account: "RDN", anchor_date_ms: anchorMs, anchor_amount: rdnVal, note: noteText },
              { account: "CC", anchor_date_ms: anchorMs, anchor_amount: ccVal, note: noteText }
            ];
        await onSaveCashAnchors(finalAnchors, noteText);
      } else {
        await onSaveCashPosition({
          saldo_bca: Number(saldoBca) || 0,
          cash_rdn: Number(cashRdn) || 0,
          tagihan_cc: Number(tagihanCc) || 0,
          keterangan: noteText
        });
      }
      setEditingCash(false);
      setCustomAnchorTimeOpen(false);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingCash(false);
    }
  }

  async function handleSamakanSekarang() {
    setSavingCash(true);
    try {
      const nowMs = Date.now();
      const noteText = keterangan.trim() || "Samakan Saldo Aktual";
      if (onSaveCashAnchors) {
        const bcaVal = Math.round(Number(saldoBca) || 0);
        const rdnVal = Math.round(Number(cashRdn) || 0);
        const ccVal = Math.round(Number(tagihanCc) || 0);
        const bd = liveCashState?.breakdown;
        const anchorsToSave = [];
        if (!bd?.BCA?.anchored || bcaVal !== bd.BCA.liveAmount) {
          anchorsToSave.push({ account: "BCA", anchor_date_ms: nowMs, anchor_amount: bcaVal, note: noteText });
        }
        if (!bd?.RDN?.anchored || rdnVal !== bd.RDN.liveAmount) {
          anchorsToSave.push({ account: "RDN", anchor_date_ms: nowMs, anchor_amount: rdnVal, note: noteText });
        }
        if (!bd?.CC?.anchored || ccVal !== bd.CC.liveAmount) {
          anchorsToSave.push({ account: "CC", anchor_date_ms: nowMs, anchor_amount: ccVal, note: noteText });
        }
        const finalAnchors = anchorsToSave.length > 0
          ? anchorsToSave
          : [
              { account: "BCA", anchor_date_ms: nowMs, anchor_amount: bcaVal, note: noteText },
              { account: "RDN", anchor_date_ms: nowMs, anchor_amount: rdnVal, note: noteText },
              { account: "CC", anchor_date_ms: nowMs, anchor_amount: ccVal, note: noteText }
            ];
        await onSaveCashAnchors(finalAnchors, noteText);
      } else {
        await onSaveCashPosition({
          saldo_bca: Number(saldoBca) || 0,
          cash_rdn: Number(cashRdn) || 0,
          tagihan_cc: Number(tagihanCc) || 0,
          keterangan: noteText
        });
      }
      setEditingCash(false);
      setCustomAnchorTimeOpen(false);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingCash(false);
    }
  }

  async function handleSubmitCcPayment(e) {
    e.preventDefault();
    if (!onAddCashTransfer || !Number(ccPayAmount)) return;
    const draftDate = ccPayDate;
    const draftAmount = ccPayAmount;
    setSavingCcPay(true);
    try {
      const dtMs = draftDate ? new Date(draftDate).getTime() : Date.now();
      await onAddCashTransfer(
        {
          date_ms: Number.isFinite(dtMs) ? dtMs : Date.now(),
          kind: "CC_PAYMENT",
          amount: Math.round(Number(draftAmount)),
          desc: "Pelunasan Kartu Kredit BCA",
          source: "Manual Web",
          force_insert: true
        },
        false,
        {
          background: true,
          onError: () => {
            setCcPayDate(draftDate);
            setCcPayAmount(draftAmount);
            setCcPayOpen(true);
          }
        }
      );
      setCcPayAmount("");
      setCcPayOpen(false);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingCcPay(false);
    }
  }

  const prevMonthEndMs = useMemo(() => getEndOfPreviousMonthMs(), []);
  const prevMonthEndLabel = useMemo(() => formatAnchorShortLabel(prevMonthEndMs), [prevMonthEndMs]);
  const recentCcPayments = useMemo(
    () =>
      (cashTransfers || [])
        .filter((cf) => String(cf.kind || "").toUpperCase() === "CC_PAYMENT")
        .sort((a, b) => (Number(b.date_ms) || 0) - (Number(a.date_ms) || 0))
        .slice(0, 4),
    [cashTransfers]
  );

  const activeCats =
    spendDim === "source"
      ? spendScope === "konsumsi"
        ? metrics.sortedKonsumsiSrcs
        : metrics.sortedAllSrcs
      : spendDim === "allocation"
      ? spendScope === "konsumsi"
        ? metrics.sortedKonsumsiAllocs
        : metrics.sortedAllAllocs
      : spendScope === "konsumsi"
      ? metrics.sortedKonsumsiCats
      : metrics.sortedAllCats;
  const activeSpendTotal =
    spendScope === "konsumsi" ? metrics.konsumsiExpense : metrics.expense;
  const visibleCats = showAllCats ? activeCats : activeCats.slice(0, 5);

  // Segmented monochrome bar items (top 5 + rest)
  const barSegments = useMemo(() => {
    if (activeSpendTotal <= 0 || !activeCats.length) return [];
    const top = activeCats.slice(0, 5).map((c, idx) => ({
      id: c.id,
      name: c.name,
      pct: (c.total / activeSpendTotal) * 100,
      shade: SHADE_CLASSES[idx]
    }));
    const restTotal = activeCats.slice(5).reduce((a, b) => a + b.total, 0);
    if (restTotal > 0) {
      top.push({
        id: -1,
        name: "Lainnya",
        pct: (restTotal / activeSpendTotal) * 100,
        shade: SHADE_CLASSES[5]
      });
    }
    return top;
  }, [activeCats, activeSpendTotal]);

  const previewNetCash =
    (Number(saldoBca) || 0) + (Number(cashRdn) || 0) - (Number(tagihanCc) || 0);

  const cashEditorRef = useRef(null);
  const sankeySectionRef = useRef(null);

  function scrollToSankey() {
    playSoftClick();
    sankeySectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openLiquidityEditor() {
    playSoftClick();
    setEditingCash((prev) => {
      const next = !prev;
      if (next) {
        window.setTimeout(() => {
          cashEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 60);
      }
      return next;
    });
  }

  const heroBudgetPct = budgetData.masterCapActive
    ? budgetData.masterUsedPct
    : budgetData.hasBudgets
    ? budgetData.totalUsedPct
    : 0;

  return (
    <section className="page-section ed-canvas ov-canvas-v33">
      {/* ==================== STAGE 1: ZEN FIRST-SCREEN HERO (TRUE FULLSCREEN + CRYPTO BALANCE) ==================== */}
      <div
        className={`ov-zen-stage tone-${walletMood.tone} ${zenLocked ? "is-fullscreen-locked" : ""}`}
        data-wallet-mood={walletMood.key}
      >
        {/* Ambient Wallet Mood Radial Glow */}
        <div
          className={`ov-mood-glow tone-${walletMood.tone}`}
          style={{ "--mood-glow": walletMood.glowColor }}
          aria-hidden="true"
        />

        {/* 1. QUIET BORDERLESS CONTROL ROW (TERSEMBUNYI SAAT FULLSCREEN AWAL) */}
        {!zenLocked && (
          <div className="ed-bar ov-zen-topbar">
            <select
              className="ed-period-select"
              value={selectedMonth}
              onChange={(e) => onSelectMonth(e.target.value)}
              aria-label="Periode"
            >
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
              <option value="all">Semua</option>
            </select>

            <div className="ed-period-right">
              {contextSession && contextSession.allocation && contextSession.allocation !== "SELF" && (
                <button
                  type="button"
                  className="ed-ctx-pill"
                  onClick={() => onClearContextSession && onClearContextSession()}
                  title={`Mode Jalan aktif (${getAllocationMeta(contextSession.allocation).label}) sampai ${
                    contextSession.end_label || "23:59 WIB"
                  } — klik untuk matikan`}
                >
                  <span className="ed-ctx-dot" aria-hidden="true" />
                  <span>Mode {getAllocationMeta(contextSession.allocation).label}</span>
                  <X size={11} />
                </button>
              )}
              <button
                type="button"
                className={`ed-icon-ghost ${editingCash ? "is-active" : ""}`}
                onClick={openLiquidityEditor}
                title="Samakan Saldo Kas (BCA / RDN / CC) & Bayar CC"
                aria-label="Edit Saldo Kas"
              >
                {editingCash ? <X size={14} /> : <Pencil size={14} />}
              </button>
              <button
                type="button"
                className="ov-story-trigger"
                data-testid="open-story-btn"
                onClick={() => {
                  playSoftClick();
                  setStoryOpen(true);
                }}
                title={`Buka Monthly Story (${storyData.monthLabel})`}
              >
                <Sparkles size={14} />
                <span>Story</span>
              </button>
              <button
                type="button"
                className={`ed-icon-ghost ${privacyMode ? "is-active" : ""}`}
                onClick={togglePrivacy}
                title={privacyMode ? "Dekripsi angka" : "Enkripsi angka"}
                aria-label="Mode Privasi Kriptografi"
              >
                {privacyMode ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              {onRelockZen && (
                <button
                  type="button"
                  className="ed-icon-ghost"
                  onClick={() => {
                    playVaultLock();
                    setSummaryExpanded(false);
                    onRelockZen();
                  }}
                  title="Kunci kembali ke mode Fullscreen Zen"
                  aria-label="Kunci Fullscreen Zen"
                >
                  <Lock size={14} />
                </button>
              )}
            </div>
          </div>
        )}

        {/* 2. CENTERED ZEN FOCUS: CRYPTO ASET BERSIH + BUDGET % */}
        <div className="ov-zen-center">
          <div className="ov-hero-wealth">
            <div className="ov-hero-eyebrow">
              <span className="ed-lbl">Aset Bersih</span>
              <span className="muted" aria-hidden="true">·</span>
              <span
                className={`ov-mood-label tone-${walletMood.tone}`}
                title={walletMood.sublabel}
                data-testid="wallet-mood-label"
              >
                {walletMood.celebrate && <Sparkles size={12} aria-hidden="true" />}
                <span>{walletMood.label}</span>
              </span>
              {liveCashState?.anyAnchored && (
                <>
                  <span className="muted" aria-hidden="true">·</span>
                  <span className="ed-live-chip" title="Kas dihitung otomatis dari Anchor + transaksi live">
                    Live
                  </span>
                </>
              )}
              {!zenLocked && onOpenDailyNetWorth && (
                <button
                  type="button"
                  className="ov-hero-hist-btn"
                  onClick={() => {
                    playSoftClick();
                    onOpenDailyNetWorth(isMasked);
                  }}
                  title="Buka halaman kinerja Aset Bersih harian"
                  aria-label="Buka halaman kinerja Aset Bersih harian"
                >
                  <TrendingUp size={14} />
                </button>
              )}
              {isMasked && (
                <span className="ov-crypto-pill" title="Saldo terenkripsi — klik 2x untuk membuka">
                  <Lock size={12} />
                  <span>Encrypted</span>
                </span>
              )}
            </div>

            {(() => {
              const realHeroStr = formatRpWhole(metrics.totalAsetBersih);
              const shownHeroStr =
                heroDisplayOverride !== null
                  ? heroDisplayOverride
                  : isMasked
                  ? scrambleToCrypto(realHeroStr, cryptoTick, false)
                  : realHeroStr;

              return (
                <>
                  <button
                    type="button"
                    className={`ov-hero-amount ov-hero-amount-btn num-cell ${
                      cryptoPhase !== "idle"
                        ? "is-crypto-decoding"
                        : isMasked
                        ? "is-crypto-locked"
                        : ""
                    }`}
                    onDoubleClick={() => triggerBalanceToggle(realHeroStr)}
                    onPointerUp={(e) => {
                      if (e.pointerType === "touch" || e.pointerType === "pen") {
                        const now = Date.now();
                        if (now - lastTapMsRef.current < 380) {
                          lastTapMsRef.current = 0;
                          triggerBalanceToggle(realHeroStr);
                        } else {
                          lastTapMsRef.current = now;
                          if (zenLocked) pulseDecryptHint();
                        }
                      }
                    }}
                    onClick={(e) => {
                      if (e.detail === 1 && zenLocked) {
                        pulseDecryptHint();
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        triggerBalanceToggle(realHeroStr);
                      }
                    }}
                    title={
                      zenLocked
                        ? "Klik 2× untuk dekripsi saldo & tampilkan navigasi"
                        : isMasked
                        ? "Klik 2× untuk dekripsi saldo"
                        : "Klik 2× untuk enkripsi saldo"
                    }
                    aria-label="Aset Bersih — ketuk dua kali untuk dekripsi atau enkripsi"
                  >
                    {(() => {
                      const rpHero =
                        !isMasked && cryptoPhase === "idle"
                          ? String(shownHeroStr || "").match(/^([+\-−]?)(Rp\s+)(.+)$/)
                          : null;
                      if (!rpHero) return shownHeroStr;
                      return (
                        <>
                          {rpHero[1] && <span className="rp-sign">{rpHero[1]}</span>}
                          <span className="rp-prefix">{rpHero[2].trim()}</span>
                          <span className="rp-digits">{rpHero[3]}</span>
                        </>
                      );
                    })()}
                  </button>

                  {zenLocked && (
                    <div className={`ov-crypto-hint ${hintPulse ? "is-pulsing" : ""}`}>
                      <span className="ov-crypto-dot" aria-hidden="true" />
                      <span>Ketuk 2× angka untuk dekripsi &amp; buka navigasi</span>
                    </div>
                  )}
                </>
              );
            })()}
            <div className="ed-micro-bar ov-hero-bar" aria-hidden="true">
              {allocation.map(([label, share, shade]) => (
                <i key={label} className={shade} style={{ flex: share }} />
              ))}
            </div>
            {allocation.length > 0 && (
              <div className="ov-asset-key" role="group" aria-label="Komposisi aset bruto">
                {allocation.map(([label, share, shade]) => (
                  <span key={label}>
                    <i className={shade} aria-hidden="true" />
                    {label} <b>{share.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%</b>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="ov-hero-budget">
            <div className="ov-hero-budget-head">
              <div className="ov-hero-budget-title">
                <span className="ed-lbl">Budget Bulanan</span>
                {budgetData.hasAnyBudget && (
                  <span
                    className={`ov-hero-pct-pill num-cell ${
                      heroBudgetPct > 100
                        ? "is-danger"
                        : heroBudgetPct >= 80
                        ? "is-warn"
                        : "is-ok"
                    }`}
                  >
                    {Math.round(heroBudgetPct)}% terpakai
                  </span>
                )}
              </div>
              {!zenLocked && (
                <button
                  type="button"
                  className="ed-text-link ed-budget-link"
                  onClick={() => onNavigateToBudget(selectedMonth)}
                  title="Atur Budget di tab Transaksi"
                >
                  <span>Atur Budget</span>
                  <ArrowUpRight size={14} />
                </button>
              )}
            </div>

            {/* Sub-section B (Left Column): Minimal Interactive Budget Bar */}
          {(() => {
            const activePct = budgetData.masterCapActive
              ? budgetData.masterUsedPct
              : budgetData.hasBudgets
              ? budgetData.totalUsedPct
              : 0;
            const clampedPct = Math.min(100, Math.max(0, activePct));
            const activeSpent = budgetData.masterCapActive
              ? budgetData.monthConsumptionSpent
              : budgetData.totalBudgetedSpent;
            const activeCap = budgetData.masterCapActive
              ? budgetData.masterConsumptionCap
              : budgetData.totalBudget;
            const activeRem = budgetData.masterCapActive
              ? budgetData.masterRemaining
              : budgetData.totalRemaining;
            const barTone =
              activePct > 100
                ? "is-danger"
                : activePct >= 80
                ? "is-warn"
                : "is-default";
            const showPacingTick =
              budgetData.hasAnyBudget &&
              budgetData.isCurrentMonth &&
              budgetData.pacingPct > 3 &&
              budgetData.pacingPct < 97;

            function handleBarPointerMove(e) {
              if (e.pointerType === "touch") return;
              const rect = e.currentTarget.getBoundingClientRect();
              if (!rect.width) return;
              const pctX = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
              setBarPointerPct(pctX);
              setBarHoverZone(pctX <= clampedPct ? "spent" : "remain");
            }

            function handleBarClick() {
              if (!budgetData.hasAnyBudget) {
                onNavigateToBudget(selectedMonth);
                return;
              }
              setBarDetailOpen((v) => !v);
            }

            function handleShuffleQuote(e) {
              e.stopPropagation();
              playSoftClick();
              setQuoteOffset((n) => n + 1);
            }

            // Dynamic bottom-left & bottom-right caption on desktop hover
            let captionLeft = null;
            let captionRight = `${Math.round(activePct)}%`;
            let captionRightClass = activePct > 100 ? "text-danger" : "";

            if (!budgetData.hasAnyBudget) {
              captionLeft = (
                <>
                  <span className="muted">Burn</span>{" "}
                  <strong>{mask(formatCompactRp(budgetData.dailyVariableBurn))}/hr</strong>
                </>
              );
              captionRight = "Atur ↗";
            } else if (barHoverZone === "spent") {
              captionLeft = (
                <>
                  <span className="muted">Terpakai</span>{" "}
                  <strong>{mask(formatCompactRp(activeSpent))}</strong>
                  <span className="muted"> · Est. </span>
                  <strong>{mask(formatCompactRp(budgetData.projectedMonthEndExpense))}</strong>
                </>
              );
              captionRight = `${Math.round(activePct)}%`;
            } else if (barHoverZone === "remain") {
              captionLeft = (
                <>
                  <span className="muted">{activeRem >= 0 ? "Sisa" : "Lewat"}</span>{" "}
                  <strong className={activeRem >= 0 ? "text-success" : "text-danger"}>
                    {mask(formatCompactRp(Math.abs(activeRem)))}
                  </strong>
                  {budgetData.isCurrentMonth && (
                    <>
                      <span className="muted"> · Aman </span>
                      <strong className={budgetData.isOverSafePool ? "text-danger" : ""}>
                        {budgetData.isOverSafePool
                          ? `Over ${mask(formatCompactRp(Math.abs(budgetData.safePoolRemaining)))}`
                          : `${mask(formatCompactRp(budgetData.safeToSpendDaily))}/hr`}
                      </strong>
                    </>
                  )}
                </>
              );
              const remPct = Math.max(0, Math.round(100 - activePct));
              captionRight = activeRem >= 0 ? `Sisa ${remPct}%` : `+${Math.round(activePct - 100)}%`;
              captionRightClass = activeRem >= 0 ? "text-success" : "text-danger";
            } else {
              captionLeft = (
                <>
                  <strong>{mask(formatRpWhole(activeSpent))}</strong>
                  <span className="muted"> / {mask(formatRpWhole(activeCap))}</span>
                </>
              );
            }

            const shuffleOnFill = clampedPct >= 86;

            return (
              <div className="ed-subblock ed-min-budget">
                <div
                  className={`ed-mb-bar ${barTone} ${barHoverZone ? "is-hovering" : ""}`}
                  style={{
                    "--bp-pct": `${clampedPct}%`,
                    "--bp-mouse": `${barPointerPct}%`
                  }}
                  onPointerMove={handleBarPointerMove}
                  onPointerLeave={() => setBarHoverZone(null)}
                  onClick={handleBarClick}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleBarClick();
                    }
                  }}
                  title={
                    budgetData.hasAnyBudget
                      ? "Klik untuk lihat detail plafon & progres invest · Klik ↻ untuk ganti quote"
                      : "Klik untuk mengatur budget bulanan"
                  }
                >
                  {/* Layer 1: Base track + text (readable on remaining side) */}
                  <span key={`b-${quoteOffset}`} className="ed-mb-quote ed-mb-quote-base">
                    {budgetQuote.text}
                  </span>

                  {/* Layer 2: Clipped filled overlay + inverted text (readable on filled side) */}
                  <div className="ed-mb-fill" aria-hidden="true">
                    <span key={`f-${quoteOffset}`} className="ed-mb-quote ed-mb-quote-fill">
                      {budgetQuote.text}
                    </span>
                  </div>

                  {/* Subtle today pacing hairline (appears gently on desktop hover) */}
                  {showPacingTick && (
                    <span
                      className="ed-mb-tick"
                      style={{ left: `${budgetData.pacingPct}%` }}
                      aria-hidden="true"
                    />
                  )}

                  {/* Dedicated Quote Shuffle Icon Button */}
                  <button
                    type="button"
                    className={`ed-mb-shuffle-btn ${shuffleOnFill ? "on-fill" : ""}`}
                    onClick={handleShuffleQuote}
                    title="Ganti quote"
                    aria-label="Ganti quote"
                  >
                    <RefreshCw size={12} />
                  </button>
                </div>

                {/* Single clean footer line matching Pengeluaran/budget  |  % */}
                <button
                  type="button"
                  className="ed-mb-caption num-cell"
                  onClick={handleBarClick}
                  title={budgetData.hasAnyBudget ? "Klik untuk detail ringkas" : "Atur Budget"}
                >
                  <span className="ed-mb-cap-left">{captionLeft}</span>
                  <span className={`ed-mb-cap-right ${captionRightClass}`}>{captionRight}</span>
                </button>

                {/* Expandable concise detail drawer (with Target Invest 20% mini-bar) */}
                {barDetailOpen && budgetData.hasAnyBudget && (
                  <div className="ed-mb-drawer-wrap">
                    <div className="ed-mb-drawer num-cell">
                      <span>
                        {budgetData.masterCapActive
                          ? `Plafon ${budgetData.spendCapPct}% (${formatMonthLabel(
                              budgetData.prevMonthKey
                            )})`
                          : "Budget Kategori"}
                      </span>
                      {budgetData.isCurrentMonth && (
                        <>
                          <span>·</span>
                          <span>
                            Aman{" "}
                            <strong className={budgetData.isOverSafePool ? "text-danger" : ""}>
                              {budgetData.isOverSafePool
                                ? `Over ${mask(formatCompactRp(Math.abs(budgetData.safePoolRemaining)))}`
                                : `${mask(formatCompactRp(budgetData.safeToSpendDaily))}/hr`}
                            </strong>
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span>
                        Est.{" "}
                        <strong>{mask(formatCompactRp(budgetData.projectedMonthEndExpense))}</strong>
                      </span>
                      {!zenLocked && (
                        <button
                          type="button"
                          className="ed-text-link ed-mb-edit-link"
                          onClick={() => onNavigateToBudget(selectedMonth)}
                        >
                          <span>Atur</span>
                          <ArrowUpRight size={12} />
                        </button>
                      )}
                    </div>

                    {budgetData.masterCapActive && budgetData.investTargetAmount > 0 && (
                      <div className="ed-mb-invest-mini">
                        <div className="ed-mb-invest-head num-cell">
                          <span className="muted" title="Murni dana baru keluar dari Rekening BCA (kategori #42); beli saham/RD dari saldo RDN atau dividen adalah bonus compounding">Target Invest {budgetData.investTargetPct}% · BCA</span>
                          <span>
                            <strong
                              className={
                                budgetData.investProgressPct >= 100 ? "text-success" : ""
                              }
                            >
                              {mask(formatCompactRp(budgetData.investOutflow))}
                            </strong>
                            <span className="muted">
                              {" "}
                              / {mask(formatCompactRp(budgetData.investTargetAmount))} (
                              {Math.round(budgetData.investProgressPct)}%)
                            </span>
                          </span>
                        </div>
                        <div className="ed-mb-invest-track">
                          <div
                            className={`ed-mb-invest-fill ${
                              budgetData.investProgressPct >= 100 ? "is-done" : ""
                            }`}
                            style={{
                              width: `${Math.min(100, Math.max(0, budgetData.investProgressPct))}%`
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
          </div>
        </div>

      </div>

      {/* ==================== STAGE 2: UNIFIED ANALYTICAL BENTO (KPIs + TWINS + BREAKDOWN + INSIGHTS) ==================== */}
      <div className="ov-visual-stage">
        <button
          type="button"
          className="ov-summary-toggle"
          aria-expanded={summaryExpanded}
          aria-controls="overview-summary"
          onClick={() => setSummaryExpanded((expanded) => !expanded)}
        >
          {summaryExpanded ? "Tutup rincian" : "Lihat saldo & investasi"}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        <div id="overview-summary" className="ov-kpi-trio" aria-label="Ringkasan Saldo dan Investasi">
          {/* Cash Bersih — Klik untuk buka Dompet & Multi-Rekening */}
          <div className="ov-kpi-tile is-wallet-link">
            <div className="ed-metric-top">
              <span className="ed-lbl">
                Cash Bersih
                {liveCashState?.anyAnchored && (
                  <span className="ed-live-chip" title="Dihitung otomatis dari Anchor + transaksi setelahnya">
                    Live
                  </span>
                )}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                <button
                  type="button"
                  className="ed-inline-icon"
                  onClick={() => openLiquidityEditor()}
                  title="Edit BCA, RDN & CC"
                  aria-label="Edit Cash Bersih"
                >
                  {editingCash ? <X size={13} /> : <Pencil size={12} />}
                </button>
                {onOpenWallet && (
                  <button
                    type="button"
                    className="ed-inline-icon"
                    onClick={() => onOpenWallet()}
                    title="Buka Dompet & Multi-Rekening"
                    aria-label="Buka Dompet & Multi-Rekening"
                  >
                    <Wallet size={13} />
                  </button>
                )}
              </span>
            </div>
            {onOpenWallet ? (
              <button
                type="button"
                className="ov-kpi-tile-main"
                onClick={() => onOpenWallet()}
                title="Buka Dompet & Multi-Rekening"
                style={{
                  all: "unset",
                  display: "block",
                  width: "100%",
                  cursor: "pointer",
                  textAlign: "left"
                }}
              >
                <div className={`ed-val num-cell ${metrics.aktualCash < 0 ? "text-danger" : ""}`}>
                  <RollingNumber
                    value={metrics.aktualCash}
                    formatter={formatRpWhole}
                    masked={isMasked}
                    maskFn={mask}
                  />
                </div>
                <div className="ed-sub num-cell">
                  BCA {mask(formatCompactRp(metrics.saldoBcaNum))}
                  {metrics.cashRdnNum > 0 ? ` · RDN ${mask(formatCompactRp(metrics.cashRdnNum))}` : ""} · CC{" "}
                  {mask(formatCompactRp(metrics.tagihanCcNum))}
                  {metrics.manualWalletNet !== 0
                    ? ` · Lain ${mask(formatCompactRp(metrics.manualWalletNet))}`
                    : ""}
                </div>
              </button>
            ) : (
              <>
                <div className={`ed-val num-cell ${metrics.aktualCash < 0 ? "text-danger" : ""}`}>
                  <RollingNumber
                    value={metrics.aktualCash}
                    formatter={formatRpWhole}
                    masked={isMasked}
                    maskFn={mask}
                  />
                </div>
                <div className="ed-sub num-cell">
                  BCA {mask(formatCompactRp(metrics.saldoBcaNum))}
                  {metrics.cashRdnNum > 0 ? ` · RDN ${mask(formatCompactRp(metrics.cashRdnNum))}` : ""} · CC{" "}
                  {mask(formatCompactRp(metrics.tagihanCcNum))}
                  {metrics.manualWalletNet !== 0
                    ? ` · Lain ${mask(formatCompactRp(metrics.manualWalletNet))}`
                    : ""}
                </div>
              </>
            )}
          </div>

          {/* Arus Kas */}
          <button
            type="button"
            className="ov-kpi-tile ed-metric-link"
            onClick={scrollToSankey}
            title="Lihat peta aliran Arus Kas"
          >
            <div className="ed-metric-top">
              <span className="ed-lbl">Arus Kas</span>
              <span className="ed-lbl-muted num-cell" title={`Savings rate: ${metrics.savingsRate}%`}>
                {metrics.savingsRateDisplay} ↘
              </span>
            </div>
            <div className={`ed-val num-cell ${metrics.net >= 0 ? "text-success" : "text-danger"}`}>
              <RollingNumber
                value={metrics.net}
                prefix={metrics.net >= 0 ? "+" : ""}
                formatter={formatRpWhole}
                masked={isMasked}
                maskFn={mask}
              />
            </div>
            <div className="ed-sub num-cell" title={metrics.investExpense > 0 ? `Keluar Investasi (#42): ${formatRpWhole(metrics.investExpense)}` : undefined}>
              ↑ {mask(formatCompactRp(metrics.realIncome))} · ↓ {mask(formatCompactRp(metrics.konsumsiExpense))}
              {metrics.investExpense > 0 ? ` · Inv ${mask(formatCompactRp(metrics.investExpense))}` : ""}
            </div>
          </button>

          {/* Investasi */}
          <button
            type="button"
            className="ov-kpi-tile ed-metric-link"
            onClick={onNavigateToPortfolio}
            title={`Buka tab Portofolio (${metrics.latestPeriodLabel})`}
          >
            <div className="ed-metric-top">
              <span className="ed-lbl">Investasi {metrics.latestPeriodLabel !== "-" ? `· ${metrics.latestPeriodLabel}` : ""}</span>
              <ArrowUpRight size={14} className="ed-arrow" />
            </div>
            <div className="ed-val num-cell">
              <RollingNumber
                value={metrics.totalInvestasi}
                formatter={formatRpWhole}
                masked={isMasked}
                maskFn={mask}
              />
            </div>
            <div className="ed-sub-spark">
              <span
                className={`ed-sub num-cell ${
                  metrics.investUnrealizedRp >= 0 ? "text-success" : "text-danger"
                }`}
              >
                {metrics.investUnrealizedRp >= 0 ? "+" : ""}
                {mask(formatCompactRp(metrics.investUnrealizedRp))} ({metrics.investUnrealizedPct}%)
              </span>
              <SubtleSparkline values={metrics.sparklineValues} />
            </div>
          </button>
        </div>

        {/* OPTIONAL INLINE ANCHOR EDITOR (ONLY WHEN EDITING) */}
        {editingCash && (
          <div ref={cashEditorRef} className="ed-edit-strip ed-anchor-panel">
          {liveCashState?.anyAnchored && (
            <div className="anchor-breakdown-grid">
              {[
                { key: "BCA", label: "BCA", data: liveCashState.breakdown.BCA },
                { key: "RDN", label: "RDN", data: liveCashState.breakdown.RDN },
                { key: "CC", label: "CC", data: liveCashState.breakdown.CC }
              ].map(({ key, label, data }) => (
                <div key={key} className="anchor-bd-row num-cell">
                  <span className="anchor-bd-acc">{label}</span>
                  {data.anchored ? (
                    <span className="anchor-bd-formula muted">
                      Anchor {mask(formatCompactRp(data.anchorAmount))} (
                      {formatAnchorShortLabel(data.anchorDateMs)})
                      {" "}
                      <span
                        className={
                          data.delta > 0
                            ? key === "CC"
                              ? "text-danger"
                              : "text-success"
                            : data.delta < 0
                            ? key === "CC"
                              ? "text-success"
                              : "text-danger"
                            : ""
                        }
                      >
                        {data.delta >= 0 ? "+" : "−"}
                        {mask(formatCompactRp(Math.abs(data.delta)))}
                      </span>
                      {" "}
                      ({data.txCount ?? data.eventCount ?? 0} mutasi) →{" "}
                      <strong className="anchor-bd-live">
                        {mask(formatRpWhole(data.liveAmount))}
                      </strong>
                    </span>
                  ) : (
                    <span className="anchor-bd-formula muted">
                      Belum dikunci anchor · Saat ini {mask(formatRpWhole(data.liveAmount))}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (customAnchorTimeOpen) {
                handleSubmitCash(e);
              } else {
                handleSamakanSekarang();
              }
            }}
            className="anchor-form"
          >
            <div className="ed-edit-fields">
              <label className="ed-field">
                <span>Saldo BCA Aktual</span>
                <input
                  type="number"
                  step="1"
                  value={saldoBca}
                  onChange={(e) => setSaldoBca(e.target.value)}
                  required
                />
              </label>
              <label className="ed-field">
                <span>Cash RDN Aktual</span>
                <input
                  type="number"
                  step="1"
                  value={cashRdn}
                  onChange={(e) => setCashRdn(e.target.value)}
                  required
                />
              </label>
              <label className="ed-field">
                <span>Tagihan CC Aktual</span>
                <input
                  type="number"
                  step="1"
                  value={tagihanCc}
                  onChange={(e) => setTagihanCc(e.target.value)}
                  required
                />
              </label>
              <label className="ed-field">
                <span>Catatan</span>
                <input
                  type="text"
                  value={keterangan}
                  onChange={(e) => setKeterangan(e.target.value)}
                  placeholder="Samakan Saldo Aktual"
                />
              </label>
            </div>

            <div className="anchor-preset-btns" style={{ marginBottom: "0.45rem" }}>
              <span className="muted" style={{ fontSize: "0.72rem", marginRight: "0.25rem" }}>
                Kunci Partial:
              </span>
              {[
                { key: "BCA", label: "RK BCA" },
                { key: "RDN", label: "RDN" },
                { key: "CC", label: "CC BCA" }
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`anchor-chip-btn ${anchorTargets[opt.key] ? "is-active" : ""}`}
                  style={
                    anchorTargets[opt.key]
                      ? { borderColor: "var(--accent-green)", color: "var(--accent-green)" }
                      : { opacity: 0.55 }
                  }
                  onClick={() =>
                    setAnchorTargets((prev) => {
                      const next = { ...prev, [opt.key]: !prev[opt.key] };
                      return next.BCA || next.RDN || next.CC ? next : prev;
                    })
                  }
                >
                  {anchorTargets[opt.key] ? "✓ " : ""}
                  {opt.label}
                </button>
              ))}
              <button
                type="button"
                className="anchor-chip-btn"
                onClick={() => setAnchorTargets({ BCA: true, RDN: false, CC: false })}
              >
                RK Saja
              </button>
              <button
                type="button"
                className="anchor-chip-btn"
                onClick={() => setAnchorTargets({ BCA: false, RDN: true, CC: false })}
              >
                RDN Saja
              </button>
            </div>

            {customAnchorTimeOpen && (
              <div className="anchor-time-row">
                <label className="ed-field anchor-dt-field">
                  <span>Waktu Kunci Khusus</span>
                  <input
                    type="datetime-local"
                    value={anchorDateTime}
                    onChange={(e) => setAnchorDateTime(e.target.value)}
                    required
                  />
                </label>
                <div className="anchor-preset-btns">
                  <button
                    type="button"
                    className="anchor-chip-btn"
                    onClick={() => {
                      setAnchorDateTime(toLocalDateTimeValueFromMs(prevMonthEndMs));
                      if (!keterangan || keterangan === "Samakan Saldo Aktual") {
                        setKeterangan(`Saldo Akhir ${prevMonthEndLabel}`);
                      }
                    }}
                  >
                    Akhir Bln Lalu ({prevMonthEndLabel})
                  </button>
                  <button
                    type="button"
                    className="anchor-chip-btn"
                    onClick={() => {
                      setAnchorDateTime(toLocalDateTimeValueFromMs(Date.now()));
                      setKeterangan("Samakan Saldo Aktual");
                    }}
                  >
                    Sekarang
                  </button>
                </div>
              </div>
            )}

            <div className="ed-edit-actions">
              <div className="anchor-left-tools">
                <span className="ed-sub num-cell">
                  Cash Bersih <strong>{mask(formatRpWhole(previewNetCash))}</strong>
                </span>
                <button
                  type="button"
                  className="ed-text-link"
                  onClick={() => setCustomAnchorTimeOpen((v) => !v)}
                >
                  <span>{customAnchorTimeOpen ? "Tutup waktu" : "Waktu khusus"}</span>
                </button>
                {onAddCashTransfer && (
                  <button
                    type="button"
                    className="ed-text-link"
                    onClick={() => setCcPayOpen((v) => !v)}
                  >
                    <Plus size={12} />
                    <span>Bayar CC</span>
                  </button>
                )}
              </div>
              <button type="submit" disabled={savingCash} className="ed-save-btn">
                <Lock size={14} />
                <span>
                  {savingCash
                    ? "..."
                    : customAnchorTimeOpen
                    ? "Kunci Waktu Khusus"
                    : "Samakan Sekarang"}
                </span>
              </button>
            </div>
          </form>

          {ccPayOpen && onAddCashTransfer && (
            <form onSubmit={handleSubmitCcPayment} className="cc-pay-strip">
              <div className="cc-pay-head muted">
                Catat pelunasan tagihan CC (mengurangi Saldo BCA &amp; Tagihan CC tanpa menambah pengeluaran bulanan):
              </div>
              <div className="cc-pay-fields">
                <input
                  type="datetime-local"
                  value={ccPayDate}
                  onChange={(e) => setCcPayDate(e.target.value)}
                  required
                />
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={ccPayAmount}
                  onChange={(e) => setCcPayAmount(e.target.value)}
                  placeholder="Nominal bayar CC (Rp)"
                  required
                />
                <button type="submit" disabled={savingCcPay} className="btn btn-primary btn-sm">
                  <Check size={14} />
                  <span>{savingCcPay ? "..." : "Catat"}</span>
                </button>
              </div>
              {recentCcPayments.length > 0 && (
                <div className="cc-pay-recent">
                  {recentCcPayments.map((cf) => (
                    <div key={cf.ref_no || `${cf.date_ms}-${cf.amount}`} className="cc-pay-item num-cell">
                      <span className="muted">
                        {formatAnchorShortLabel(cf.date_ms)} · {cf.source || "Transfer"}
                      </span>
                      <strong>{mask(formatRpWhole(cf.amount))}</strong>
                      {onDeleteCashTransfer && (
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          onClick={() => onDeleteCashTransfer(cf)}
                          title="Hapus catatan pelunasan"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </form>
          )}
        </div>
      )}

        <div className="ov-twin-grid">
          {/* Twin 1: Arus Kas Sankey Flow */}
          <section className="ov-twin-card" ref={sankeySectionRef} aria-label="Diagram Aliran Arus Kas">
            <div className="ov-twin-head">
              <div className="ov-twin-title-wrap">
                <h3>Arus Kas</h3>
                <span
                  className={`ov-twin-badge num-cell ${
                    metrics.net >= 0 ? "is-positive" : "is-negative"
                  }`}
                  title={`Savings rate: ${metrics.savingsRate}%`}
                >
                  {metrics.savingsRateDisplay}
                </span>
              </div>
              <div className={`ov-twin-meta num-cell ${metrics.net >= 0 ? "text-success" : "text-danger"}`}>
                {metrics.net >= 0 ? "+" : "−"}
                {mask(formatCompactRp(Math.abs(metrics.net)))}
              </div>
            </div>

            <CashflowSankey
              sankeyData={sankeyData}
              mask={mask}
              onSelectFlow={(flow) =>
                onNavigateToTransactions({
                  month: selectedMonth,
                  categoryId: flow?.categoryId ?? "all",
                  allocation: flow?.allocation ?? "all",
                  type: flow?.type ?? "0"
                })
              }
              onSelectCategory={(catId) =>
                onNavigateToTransactions({
                  month: selectedMonth,
                  categoryId: String(catId),
                  type: "0"
                })
              }
            />
          </section>

          {/* Twin 2: Kalender Pengeluaran Harian */}
          <section className="ov-twin-card" aria-label="Kalender Pengeluaran Harian">
            <div className="ov-twin-head">
              <div className="ov-twin-title-wrap">
                <h3>Kalender</h3>
                {(() => {
                  const streak =
                    heatmapData.currentNoSpendStreak > 0
                      ? heatmapData.currentNoSpendStreak
                      : heatmapData.longestNoSpendStreak;
                  const label =
                    heatmapData.currentNoSpendStreak > 0
                      ? `${heatmapData.currentNoSpendStreak}h puasa jajan`
                      : heatmapData.longestNoSpendStreak > 0
                      ? `Rekor ${heatmapData.longestNoSpendStreak}h`
                      : "Aktif";
                  return (
                    <span className={`ov-twin-badge ${streak >= 2 ? "is-positive" : ""}`}>
                      <Flame size={12} />
                      <span>{label}</span>
                    </span>
                  );
                })()}
              </div>
              <div className="ov-twin-meta muted num-cell">
                {heatmapData.noSpendDays || 0} hari Rp 0
              </div>
            </div>

            <DailySpendHeatmap
              heatmapData={heatmapData}
              availableMonths={availableMonths}
              onChangeMonth={setCalendarMonth}
              mask={mask}
              onSelectDay={(isoDate) =>
                onNavigateToTransactions({
                  month: heatmapData.focusMonth,
                  date: isoDate,
                  type: "0"
                })
              }
            />
          </section>
        </div>

        {/* Full-Width Compact Expense Breakdown Card */}
        <section className="ov-breakdown-card" aria-label="Rincian Pengeluaran">
          <div className="ed-sec-head ed-spend-head">
            <div className="ed-sec-title">
              <h3>Rincian Pengeluaran</h3>
              <span className="ed-sec-sum num-cell">{mask(formatRpWhole(activeSpendTotal))}</span>
            </div>

            <div className="ov-spend-head-right">
              <div className="ed-scope-pill" role="group" aria-label="Cakupan Pengeluaran">
                <button
                  type="button"
                  className={`ed-scope-btn ${spendScope === "konsumsi" ? "active" : ""}`}
                  onClick={() => setSpendScope("konsumsi")}
                >
                  Konsumsi
                </button>
                <button
                  type="button"
                  className={`ed-scope-btn ${spendScope === "semua" ? "active" : ""}`}
                  onClick={() => setSpendScope("semua")}
                >
                  Semua
                </button>
              </div>

              <button
                type="button"
                className="ed-text-link ed-budget-link"
                onClick={() => onNavigateToBudget(selectedMonth)}
                title="Buka Budget di tab Transaksi"
              >
                <span>Budget</span>
                <ArrowUpRight size={14} />
              </button>
            </div>
          </div>

          <div className="ed-spend-controls">
            <div className="ed-dim-tabs" role="tablist" aria-label="Dimensi Pengeluaran">
              {[
                { id: "category", label: "Kategori" },
                { id: "source", label: "Sumber" },
                { id: "allocation", label: "Peruntukan" }
              ].map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={spendDim === d.id}
                  className={`ed-dim-btn ${spendDim === d.id ? "active" : ""}`}
                  onClick={() => {
                    setSpendDim(d.id);
                    setShowAllCats(false);
                    setHoveredCatId(null);
                  }}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {barSegments.length > 0 && (
            <div className="ed-seg-bar" aria-hidden="true">
              {barSegments.map((seg) => (
                <span
                  key={seg.id}
                  className={`ed-seg ${seg.shade} ${
                    hoveredCatId !== null && hoveredCatId !== seg.id ? "is-dim" : ""
                  }`}
                  style={{ width: `${Math.max(1.5, seg.pct)}%` }}
                  onMouseEnter={() => setHoveredCatId(seg.id)}
                  onMouseLeave={() => setHoveredCatId(null)}
                  title={`${seg.name} · ${seg.pct.toFixed(0)}%`}
                />
              ))}
            </div>
          )}

          <div className="ed-list">
            {!visibleCats.length ? (
              <div className="ed-empty">Belum ada pengeluaran.</div>
            ) : (
              visibleCats.map((cat, idx) => {
                const pct = activeSpendTotal > 0 ? (cat.total / activeSpendTotal) * 100 : 0;
                const shade = SHADE_CLASSES[Math.min(idx, SHADE_CLASSES.length - 1)];
                const isDim = hoveredCatId !== null && hoveredCatId !== cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`ed-row ${isDim ? "is-dim" : ""}`}
                    onMouseEnter={() => setHoveredCatId(cat.id)}
                    onMouseLeave={() => setHoveredCatId(null)}
                    onClick={() => {
                      if (spendDim === "source") {
                        onNavigateToTransactions({
                          month: selectedMonth,
                          source: String(cat.id),
                          type: "0"
                        });
                      } else if (spendDim === "allocation") {
                        onNavigateToTransactions({
                          month: selectedMonth,
                          allocation: String(cat.id),
                          type: "0"
                        });
                      } else {
                        onNavigateToTransactions({
                          month: selectedMonth,
                          categoryId: String(cat.id),
                          type: "0"
                        });
                      }
                    }}
                    title={`Lihat transaksi ${cat.name}`}
                  >
                    <span className="ed-row-left">
                      <i className={`ed-dot ${shade}`} />
                      <span className="ed-row-name">{cat.name}</span>
                      <span className="ed-row-meta">{cat.count}×</span>
                    </span>
                    <span className="ed-row-right num-cell">
                      <strong>{mask(formatRpWhole(cat.total))}</strong>
                      <span className="ed-row-pct">{pct.toFixed(0)}%</span>
                      <ChevronRight size={14} className="ed-row-chev" />
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {activeCats.length > 5 && (
            <button
              type="button"
              className="ed-more-btn"
              onClick={() => setShowAllCats((s) => !s)}
            >
              {showAllCats ? "Ringkas" : `+${activeCats.length - 5} kategori`}
            </button>
          )}
        </section>

        {/* ==================== FOKUS FINANSIAL (MAX 3 INSIGHTS: WHAT -> WHY -> NEXT) ==================== */}
        {!zenLocked && structuredInsights.length > 0 && (
          <section className="wm-insights-section" aria-label="Fokus Finansial Bulan Ini">
            <div className="ed-sec-head">
              <span className="ed-lbl">Fokus &amp; Arah Keputusan</span>
              {onOpenAi && (
                <button
                  type="button"
                  className="ed-text-link"
                  onClick={() => {
                    playSoftClick();
                    onOpenAi();
                  }}
                >
                  <Sparkles size={12} />
                  <span>Tanya AI Agent</span>
                  <ArrowUpRight size={12} />
                </button>
              )}
            </div>
            <div className="wm-insights-grid" data-testid="structured-insights-grid">
              {structuredInsights.map((ins) => (
                <article key={ins.id} className={`wm-insight-card tone-${ins.tone}`}>
                  <div className="wm-insight-head">
                    <span className={`wm-insight-tone tone-${ins.tone}`}>
                      {ins.tone === "danger"
                        ? "Perhatian"
                        : ins.tone === "warn"
                        ? "Pantau"
                        : ins.tone === "ok"
                        ? "Sehat"
                        : "Info"}
                    </span>
                    <strong className="wm-insight-title">{ins.category}</strong>
                  </div>
                  <div className="wm-insight-body">
                    <p>
                      <span className="wm-step-tag">Fakta:</span> {ins.whatHappened}
                    </p>
                    <p>
                      <span className="wm-step-tag">Dampak:</span> {ins.whyItMatters}
                    </p>
                    <p>
                      <span className="wm-step-tag">Langkah:</span> {ins.nextAction}
                    </p>
                  </div>
                  {ins.actionLabel && ins.nav && (
                    <button
                      type="button"
                      className="wm-insight-cta"
                      onClick={() => handleInsightClick(ins)}
                    >
                      <span>{ins.actionLabel}</span>
                      <ArrowUpRight size={14} />
                    </button>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* CREATOR CREDIT TOGGLE WIDGET (Bottom of Dashboard) */}
      {!zenLocked && (
        <div className="creator-strip">
          <div className="creator-bar">
            <button
              type="button"
              className={`creator-toggle-btn ${creatorExpanded ? "is-open" : ""}`}
              onClick={() => setCreatorExpanded((v) => !v)}
              aria-expanded={creatorExpanded}
            >
              <span className={`creator-switch ${creatorExpanded ? "is-on" : ""}`} aria-hidden="true">
                <i className="creator-switch-knob" />
              </span>
              <span className="creator-label">
                Built by <strong>Rifqi Hasperi</strong>
              </span>
            </button>

            <a
              href="https://rifqihasperi-21.web.app/"
              target="_blank"
              rel="noopener noreferrer"
              className="creator-link"
            >
              <span>rifqihasperi-21.web.app</span>
              <ArrowUpRight size={14} />
            </a>
          </div>

          {creatorExpanded && (
            <div className="creator-detail">
              <span className="creator-bio">
                Personal Finance — dirancang &amp; dibangun secara independen oleh Rifqi Hasperi.
              </span>
              <a
                href="https://rifqihasperi-21.web.app/"
                target="_blank"
                rel="noopener noreferrer"
                className="creator-visit-pill"
              >
                <span>Kunjungi Web</span>
                <ArrowUpRight size={14} />
              </a>
            </div>
          )}
        </div>
      )}

      <PanelBoundary label="Story">
      <React.Suspense fallback={null}>
      <AnimatePresence>
        {storyOpen && (
          <MonthlyStoryModal
            open={storyOpen}
            onClose={() => setStoryOpen(false)}
            storyData={storyData}
            initialMasked={isMasked}
            maskFn={mask}
            accountSettings={accountSettings}
          />
        )}
      </AnimatePresence>
      </React.Suspense>
      </PanelBoundary>
    </section>
  );
}
