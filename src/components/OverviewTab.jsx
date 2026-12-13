import React, { useMemo, useEffect, useState, useRef } from "react";
import { AnimatePresence } from "motion/react";
import {
  Check,
  Pencil,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  LayoutGrid,
  X,
  Eye,
  EyeOff,
  Lock,
  Plus,
  Trash2,
  RefreshCw,
  Sparkles,
  AlertTriangle,
  ShieldAlert,
  Info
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
import { computeBudgetAndBurnRate } from "../utils/budgetAnalytics";
import {
  getEndOfPreviousMonthMs,
  toLocalDateTimeValueFromMs,
  formatAnchorShortLabel,
  getTxSourceBadge,
  resolveTxAllocation,
  getAllocationMeta
} from "../utils/liveCashEngine";
import {
  computeWalletMood,
  computeCashflowSankeyData,
  computeDailySpendHeatmap,
  computeMonthlyStory,
  computeSmartAlerts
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
import RunwayAndSandboxPanel from "./RunwayAndSandboxPanel";
import MonthlyStoryModal from "./MonthlyStoryModal";

const PRIVACY_KEY = "rifqi_fin_privacy_mode";
// Non-Latin-lookalike Russian Cyrillic + Greek + cryptographic/math glyphs + digits
const CRYPTO_CIPHER =
  "БГДЖЗИЙЛПФЦЧШЩЪЫЭЮЯбгджзийлпфцчшщъыэюяΓΔΘΛΞΠΣΦΨΩ∆∑§0123456789";
const CRYPTO_SCRAMBLE =
  "БГДЖЗИЙЛПФЦЧШЩЪЫЭЮЯΓΔΘΛΞΠΣΦΨΩ∆∑§#×◈";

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
  onNavigateToPortfolio
}) {
  const [privacyMode, setPrivacyMode] = useState(
    () => localStorage.getItem(PRIVACY_KEY) === "1"
  );
  const [editingCash, setEditingCash] = useState(false);
  const [spendScope, setSpendScope] = useState("konsumsi"); // "konsumsi" | "semua"
  const [spendDim, setSpendDim] = useState("category"); // "category" | "source" | "allocation"
  const [spendView, setSpendView] = useState("breakdown"); // "breakdown" | "sankey" | "heatmap"
  const [storyOpen, setStoryOpen] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const [hoveredCatId, setHoveredCatId] = useState(null);
  const [creatorExpanded, setCreatorExpanded] = useState(false);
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
    let expense = 0;
    let konsumsiExpense = 0;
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
      if (tx.type === 1) {
        income += tx.amount;
      } else {
        expense += tx.amount;
        const cid = Number(tx.id_category);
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

    const net = income - expense;
    const savingsRateNum = income > 0 ? Math.round((net / income) * 100) : null;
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

    const saldoBcaNum = Number(cashPosition.saldo_bca) || 0;
    const cashRdnNum = Number(cashPosition.cash_rdn) || 0;
    const tagihanCcNum = Number(cashPosition.tagihan_cc) || 0;
    const aktualCash = saldoBcaNum + cashRdnNum - tagihanCcNum;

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

    const totalKas = Math.max(0, saldoBcaNum + cashRdnNum);
    const totalAsetBersih = saldoBcaNum + cashRdnNum + stockAset + mfAset + bondAset - tagihanCcNum;
    const grossWealth = totalKas + stockAset + mfAset + bondAset;
    const kasPct = grossWealth > 0 ? (totalKas / grossWealth) * 100 : 0;
    const stockPct = grossWealth > 0 ? (stockAset / grossWealth) * 100 : 0;
    const mfPct = grossWealth > 0 ? (mfAset / grossWealth) * 100 : 0;
    const bondPct = grossWealth > 0 ? (bondAset / grossWealth) * 100 : 0;

    return {
      income,
      expense,
      konsumsiExpense,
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
  }, [transactions, categories, cashPosition, stockPortfolio, mutualFunds, selectedMonth]);

  const budgetData = useMemo(
    () =>
      computeBudgetAndBurnRate({
        transactions,
        categories,
        budgets: monthlyBudgets,
        budgetConfig,
        selectedMonth
      }),
    [transactions, categories, monthlyBudgets, budgetConfig, selectedMonth]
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
        selectedMonth
      }),
    [transactions, categories, selectedMonth]
  );

  const heatmapData = useMemo(
    () =>
      computeDailySpendHeatmap({
        transactions,
        selectedMonth
      }),
    [transactions, selectedMonth]
  );

  const storyData = useMemo(
    () =>
      computeMonthlyStory({
        transactions,
        categories,
        stockPortfolio,
        mutualFunds,
        budgetData,
        selectedMonth
      }),
    [transactions, categories, stockPortfolio, mutualFunds, budgetData, selectedMonth]
  );

  const smartAlerts = useMemo(
    () =>
      computeSmartAlerts({
        transactions,
        categories,
        stockPortfolio,
        mutualFunds,
        budgetData,
        selectedMonth
      }),
    [transactions, categories, stockPortfolio, mutualFunds, budgetData, selectedMonth]
  );

  useEffect(() => {
    if (!zenLocked && walletMood.celebrate && !celebratedRef.current) {
      celebratedRef.current = true;
      playCelebrateChime();
    }
  }, [zenLocked, walletMood.celebrate]);

  function handleSmartAlertClick(alert) {
    playSoftClick();
    if (!alert?.nav) return;
    if (alert.nav.tab === "transactions" && onNavigateToTransactions) {
      onNavigateToTransactions(alert.nav.filter || { month: selectedMonth });
    } else if (alert.nav.tab === "budget" && onNavigateToBudget) {
      onNavigateToBudget(alert.nav.month || selectedMonth);
    } else if (alert.nav.tab === "portfolio" && onNavigateToPortfolio) {
      onNavigateToPortfolio();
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
        await onSaveCashAnchors(
          [
            { account: "BCA", anchor_date_ms: anchorMs, anchor_amount: Math.round(Number(saldoBca) || 0), note: noteText },
            { account: "RDN", anchor_date_ms: anchorMs, anchor_amount: Math.round(Number(cashRdn) || 0), note: noteText },
            { account: "CC", anchor_date_ms: anchorMs, anchor_amount: Math.round(Number(tagihanCc) || 0), note: noteText }
          ],
          noteText
        );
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
        await onSaveCashAnchors(
          [
            { account: "BCA", anchor_date_ms: nowMs, anchor_amount: Number(saldoBca) || 0, note: noteText },
            { account: "RDN", anchor_date_ms: nowMs, anchor_amount: Number(cashRdn) || 0, note: noteText },
            { account: "CC", anchor_date_ms: nowMs, anchor_amount: Number(tagihanCc) || 0, note: noteText }
          ],
          noteText
        );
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
    } finally {
      setSavingCash(false);
    }
  }

  async function handleSubmitCcPayment(e) {
    e.preventDefault();
    if (!onAddCashTransfer || !Number(ccPayAmount)) return;
    setSavingCcPay(true);
    try {
      const dtMs = ccPayDate ? new Date(ccPayDate).getTime() : Date.now();
      await onAddCashTransfer({
        date_ms: Number.isFinite(dtMs) ? dtMs : Date.now(),
        kind: "CC_PAYMENT",
        amount: Math.round(Number(ccPayAmount)),
        desc: "Pelunasan Kartu Kredit BCA",
        source: "Manual Web"
      });
      setCcPayAmount("");
      setCcPayOpen(false);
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

  // Zen First-Screen + Swipeable/Scrollable Detail Deck state
  const DECK_SLIDES = [
    { id: "liquidity", label: "Likuiditas & Kas" },
    { id: "spending", label: "Pengeluaran & Peta" },
    { id: "runway", label: "Runway & Simulasi" },
    { id: "allocation", label: "Alokasi & Posisi" }
  ];
  const [activeDeckSlide, setActiveDeckSlide] = useState(0);
  const [showAllDecks, setShowAllDecks] = useState(false);
  const [deckHeight, setDeckHeight] = useState(null);
  const deckSectionRef = useRef(null);
  const deckTrackRef = useRef(null);

  useEffect(() => {
    if (showAllDecks) {
      setDeckHeight(null);
      return;
    }
    const track = deckTrackRef.current;
    const activeSlide = track?.children?.[activeDeckSlide];
    if (!activeSlide) return;

    const measure = () => {
      const h = activeSlide.offsetHeight;
      if (h > 0) setDeckHeight(h);
    };
    measure();

    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(measure);
      ro.observe(activeSlide);
    }
    window.addEventListener("resize", measure);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [activeDeckSlide, showAllDecks, zenLocked, editingCash, ccPayOpen, spendView, spendDim, spendScope, showAllCats]);

  function scrollTrackToSlide(idx) {
    playSoftClick();
    const clamped = Math.max(0, Math.min(DECK_SLIDES.length - 1, idx));
    setActiveDeckSlide(clamped);
    const el = deckTrackRef.current;
    if (el && el.children && el.children[clamped]) {
      el.scrollTo({
        left: el.children[clamped].offsetLeft,
        behavior: "smooth"
      });
    }
  }

  function jumpToDeckSlide(idx) {
    playSoftClick();
    const clamped = Math.max(0, Math.min(DECK_SLIDES.length - 1, idx));
    setActiveDeckSlide(clamped);
    if (deckSectionRef.current) {
      deckSectionRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    window.setTimeout(() => {
      const el = deckTrackRef.current;
      if (el && el.children && el.children[clamped]) {
        el.scrollTo({
          left: el.children[clamped].offsetLeft,
          behavior: "smooth"
        });
      }
    }, 140);
  }

  function handleDeckScroll(e) {
    if (showAllDecks) return;
    const el = e.currentTarget;
    if (!el || !el.clientWidth) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    if (idx >= 0 && idx < DECK_SLIDES.length && idx !== activeDeckSlide) {
      setActiveDeckSlide(idx);
    }
  }

  function openLiquidityEditor() {
    setEditingCash((prev) => {
      const next = !prev;
      if (next) {
        jumpToDeckSlide(0);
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
                className="ov-story-trigger"
                data-testid="open-story-btn"
                onClick={() => {
                  playSoftClick();
                  setStoryOpen(true);
                }}
                title={`Buka Monthly Story (${storyData.monthLabel})`}
              >
                <Sparkles size={13} />
                <span>Story</span>
              </button>
              <button
                type="button"
                className={`ed-icon-ghost ${privacyMode ? "is-active" : ""}`}
                onClick={togglePrivacy}
                title={privacyMode ? "Dekripsi angka" : "Enkripsi angka"}
                aria-label="Mode Privasi Kriptografi"
              >
                {privacyMode ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
              {onRelockZen && (
                <button
                  type="button"
                  className="ed-icon-ghost"
                  onClick={() => {
                    playVaultLock();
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
                {walletMood.celebrate && <Sparkles size={11} aria-hidden="true" />}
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
              {isMasked && (
                <span className="ov-crypto-pill" title="Saldo terenkripsi — klik 2x untuk membuka">
                  <Lock size={10} />
                  <span>ENCRYPTED</span>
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
                    {shownHeroStr}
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
            <div
              className="ed-micro-bar ov-hero-bar"
              title={`Kas ${metrics.kasPct.toFixed(0)}% · Saham ${metrics.stockPct.toFixed(0)}% · Reksa Dana & Obligasi ${(metrics.mfPct + metrics.bondPct).toFixed(0)}%`}
            >
              {metrics.kasPct > 0 && <i className="sh-2" style={{ width: `${metrics.kasPct}%` }} />}
              {metrics.stockPct > 0 && <i className="sh-0" style={{ width: `${metrics.stockPct}%` }} />}
              {metrics.mfPct + metrics.bondPct > 0 && (
                <i className="sh-4" style={{ width: `${metrics.mfPct + metrics.bondPct}%` }} />
              )}
            </div>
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
                  <ArrowUpRight size={13} />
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
                      <button
                        type="button"
                        className="ed-text-link ed-mb-edit-link"
                        onClick={() => onNavigateToBudget(selectedMonth)}
                      >
                        <span>Atur</span>
                        <ArrowUpRight size={12} />
                      </button>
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

        {/* 3. CREATIVE INTERACTIVE REVEAL DOCK (CLICK OR SCROLL/SWIPE DOWN) */}
        <div className="ov-reveal-dock">
          <div className="ov-reveal-pills" role="navigation" aria-label="Lompat ke ringkasan detail">
            {DECK_SLIDES.map((sl, idx) => (
              <button
                key={sl.id}
                type="button"
                className={`ov-reveal-pill ${activeDeckSlide === idx ? "is-active" : ""}`}
                onClick={() => jumpToDeckSlide(idx)}
              >
                <span>{sl.label}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="ov-scroll-cue"
            onClick={() => jumpToDeckSlide(activeDeckSlide)}
          >
            <span>Scroll atau geser untuk ringkasan lengkap</span>
            <ChevronDown size={14} className="ov-cue-chevron" />
          </button>
        </div>
      </div>

      {/* ==================== SMART ANOMALY & DRIFT ALERTS (0 AI TOKENS) ==================== */}
      {!zenLocked && smartAlerts.length > 0 && (
        <div className="ov-alerts-strip" data-testid="smart-alerts-strip" aria-label="Peringatan Finansial Otomatis">
          <div className="ov-alerts-head">
            <span className="ed-lbl">Radar Anomali &amp; Drift</span>
            <span className="muted num-cell">{smartAlerts.length} temuan</span>
          </div>
          <div className="ov-alerts-list">
            {smartAlerts.map((al) => {
              const IconComp =
                al.severity === "danger"
                  ? ShieldAlert
                  : al.severity === "warn"
                  ? AlertTriangle
                  : Info;
              return (
                <button
                  key={al.id}
                  type="button"
                  className={`ov-alert-row sev-${al.severity}`}
                  onClick={() => handleSmartAlertClick(al)}
                >
                  <span className="ov-alert-left">
                    <IconComp size={14} className="ov-alert-icon" />
                    <span className="ov-alert-copy">
                      <strong>{al.title}</strong>
                      <span className="muted"> · {al.detail}</span>
                    </span>
                  </span>
                  <span className="ov-alert-cta">
                    <span>{al.actionLabel}</span>
                    <ArrowUpRight size={13} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== STAGE 2: SWIPEABLE / SCROLLABLE RINGKASAN DETAIL DECK ==================== */}
      <div className="ov-detail-deck" ref={deckSectionRef}>
        <div className="ov-deck-header">
          <div className="ov-deck-tabs" role="tablist" aria-label="Panel Ringkasan Detail">
            {DECK_SLIDES.map((sl, idx) => (
              <button
                key={sl.id}
                type="button"
                role="tab"
                aria-selected={!showAllDecks && activeDeckSlide === idx}
                className={`ov-deck-tab ${!showAllDecks && activeDeckSlide === idx ? "is-active" : ""}`}
                onClick={() => {
                  setShowAllDecks(false);
                  scrollTrackToSlide(idx);
                }}
              >
                {sl.label}
              </button>
            ))}
          </div>

          <div className="ov-deck-actions">
            {!showAllDecks && (
              <div className="ov-deck-arrows">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => scrollTrackToSlide(activeDeckSlide - 1)}
                  disabled={activeDeckSlide === 0}
                  aria-label="Ringkasan sebelumnya"
                  title="Sebelumnya"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => scrollTrackToSlide(activeDeckSlide + 1)}
                  disabled={activeDeckSlide === DECK_SLIDES.length - 1}
                  aria-label="Ringkasan berikutnya"
                  title="Berikutnya"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}

            <button
              type="button"
              className={`ov-deck-mode-btn ${showAllDecks ? "is-active" : ""}`}
              onClick={() => setShowAllDecks((v) => !v)}
              title={showAllDecks ? "Kembali ke mode geser/swipe" : "Buka semua panel sekaligus"}
            >
              <LayoutGrid size={13} />
              <span>{showAllDecks ? "Mode Geser" : "Semua"}</span>
            </button>
          </div>
        </div>

        <div
          className={`ov-deck-track ${showAllDecks ? "is-expanded-all" : ""}`}
          ref={deckTrackRef}
          onScroll={handleDeckScroll}
          style={!showAllDecks && deckHeight ? { height: `${deckHeight}px` } : undefined}
        >
          {/* SLIDE 1: LIKUIDITAS, ARUS KAS & INVESTASI (+ ANCHOR EDITOR) */}
          <div className="ov-deck-slide">
            <div className="ov-slide-kicker">
              <span className="ov-slide-num">01</span>
              <span className="ov-slide-title">Likuiditas, Arus Kas &amp; Investasi</span>
            </div>

            <div className="ov-kpi-trio">
              {/* Cash Bersih */}
              <div className="ov-kpi-tile">
                <div className="ed-metric-top">
                  <span className="ed-lbl">
                    Cash Bersih
                    {liveCashState?.anyAnchored && (
                      <span className="ed-live-chip" title="Dihitung otomatis dari Anchor + transaksi setelahnya">
                        Live
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="ed-inline-icon"
                    onClick={() => setEditingCash((v) => !v)}
                    title="Edit BCA, RDN & CC"
                    aria-label="Edit Cash Bersih"
                  >
                    {editingCash ? <X size={13} /> : <Pencil size={12} />}
                  </button>
                </div>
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
                </div>
              </div>

              {/* Arus Kas */}
              <div className="ov-kpi-tile">
                <div className="ed-metric-top">
                  <span className="ed-lbl">Arus Kas</span>
                  <span className="ed-lbl-muted num-cell" title={`Savings rate: ${metrics.savingsRate}%`}>
                    {metrics.savingsRateDisplay}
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
                <div className="ed-sub num-cell">
                  ↑ {mask(formatCompactRp(metrics.income))} · ↓ {mask(formatCompactRp(metrics.expense))}
                </div>
              </div>

              {/* Investasi */}
              <button
                type="button"
                className="ov-kpi-tile ed-metric-link"
                onClick={onNavigateToPortfolio}
                title="Buka tab Portofolio"
              >
                <div className="ed-metric-top">
                  <span className="ed-lbl">Investasi</span>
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

            {/* BORDERLESS INLINE LIQUIDITY EDITOR (ONLY WHEN EDITING) */}
      {editingCash && (
        <div className="ed-edit-strip ed-anchor-panel">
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
                <Lock size={13} />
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
                  <Check size={13} />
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
          </div>

          {/* SLIDE 2: PENGELUARAN, ARUS KAS SANKEY & HEATMAP KALENDER */}
          <div className="ov-deck-slide">
            <div className="ov-slide-kicker">
              <span className="ov-slide-num">02</span>
              <span className="ov-slide-title">Pengeluaran, Aliran Dana &amp; Kalender</span>
            </div>
            <div className="ed-sec-head ed-spend-head">
              <div className="ed-sec-title">
                <h3>Pengeluaran</h3>
                <span className="ed-sec-sum num-cell">{mask(formatRpWhole(activeSpendTotal))}</span>
              </div>

              <div className="ov-spend-head-right">
                <div className="ed-scope-pill" role="tablist" aria-label="Tampilan Pengeluaran">
                  {[
                    { id: "breakdown", label: "Rincian" },
                    { id: "sankey", label: "Arus Kas" },
                    { id: "heatmap", label: "Kalender" }
                  ].map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      role="tab"
                      aria-selected={spendView === v.id}
                      className={`ed-scope-btn ${spendView === v.id ? "active" : ""}`}
                      onClick={() => {
                        playSoftClick();
                        setSpendView(v.id);
                      }}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="ed-text-link ed-budget-link"
                  onClick={() => onNavigateToBudget(selectedMonth)}
                  title="Buka Budget di tab Transaksi"
                >
                  <span>Budget</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </div>

            {spendView === "sankey" ? (
              <CashflowSankey
                sankeyData={sankeyData}
                mask={mask}
                onSelectCategory={(catId) =>
                  onNavigateToTransactions({
                    month: selectedMonth,
                    categoryId: String(catId),
                    type: "0"
                  })
                }
              />
            ) : spendView === "heatmap" ? (
              <DailySpendHeatmap
                heatmapData={heatmapData}
                mask={mask}
                onSelectDay={(isoDate) =>
                  onNavigateToTransactions({
                    month: heatmapData.focusMonth,
                    date: isoDate,
                    type: "0"
                  })
                }
              />
            ) : (
              <>
                {/* Single-Line Controls Row: Kategori · Sumber · Peruntukan (left) + Scope Pill (right) */}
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
                </div>

                {/* Single Sleek Segmented Monochrome Bar */}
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

                {/* Clean Borderless Category Rows (click to drill down into Transaksi!) */}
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
                            <ChevronRight size={13} className="ed-row-chev" />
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
              </>
            )}
          </div>

          {/* SLIDE 3: RUNWAY DANA DARURAT, TARGET & SIMULASI MAMPU BELI */}
          <div className="ov-deck-slide">
            <div className="ov-slide-kicker">
              <span className="ov-slide-num">03</span>
              <span className="ov-slide-title">Runway Dana Darurat &amp; Simulasi Beli</span>
            </div>
            <RunwayAndSandboxPanel
              cashPosition={cashPosition}
              transactions={transactions}
              stockPortfolio={stockPortfolio}
              mutualFunds={mutualFunds}
              budgetData={budgetData}
              totalAsetBersih={metrics.totalAsetBersih}
              mask={mask}
            />
          </div>

          {/* SLIDE 4: ALOKASI KEKAYAAN & POSISI UTAMA */}
          <div className="ov-deck-slide">
            <div className="ov-slide-kicker">
              <span className="ov-slide-num">04</span>
              <span className="ov-slide-title">Alokasi Kekayaan &amp; Posisi Utama</span>
            </div>
            {/* Sub-section A: Alokasi Kekayaan */}
          <div className="ed-sec-head">
            <div className="ed-sec-title">
              <h3>Alokasi</h3>
            </div>
            <span className="ed-lbl-muted">{metrics.latestPeriodLabel}</span>
          </div>

          <div className="ed-list">
            <button type="button" className="ed-row" onClick={onNavigateToPortfolio}>
              <span className="ed-row-left">
                <i className="ed-dot sh-0" />
                <span className="ed-row-name">Saham</span>
                <span className="ed-row-meta">{metrics.stockCount}</span>
              </span>
              <span className="ed-row-right num-cell">
                <strong>{mask(formatRpWhole(metrics.stockAset))}</strong>
                <span className="ed-row-pct">{metrics.stockPct.toFixed(0)}%</span>
                <ChevronRight size={13} className="ed-row-chev" />
              </span>
            </button>

            <button type="button" className="ed-row" onClick={onNavigateToPortfolio}>
              <span className="ed-row-left">
                <i className="ed-dot sh-4" />
                <span className="ed-row-name">Reksa Dana</span>
              </span>
              <span className="ed-row-right num-cell">
                <strong>{mask(formatRpWhole(metrics.mfAset))}</strong>
                <span className="ed-row-pct">{metrics.mfPct.toFixed(0)}%</span>
                <ChevronRight size={13} className="ed-row-chev" />
              </span>
            </button>

            {metrics.bondAset > 0 && (
              <button type="button" className="ed-row" onClick={onNavigateToPortfolio}>
                <span className="ed-row-left">
                  <i className="ed-dot sh-3" />
                  <span className="ed-row-name">Obligasi</span>
                </span>
                <span className="ed-row-right num-cell">
                  <strong>{mask(formatRpWhole(metrics.bondAset))}</strong>
                  <span className="ed-row-pct">{metrics.bondPct.toFixed(0)}%</span>
                  <ChevronRight size={13} className="ed-row-chev" />
                </span>
              </button>
            )}

            <button
              type="button"
              className="ed-row"
              onClick={() => openLiquidityEditor()}
              title="Edit Kas BCA & RDN"
            >
              <span className="ed-row-left">
                <i className="ed-dot sh-2" />
                <span className="ed-row-name">Kas</span>
                <span className="ed-row-meta">BCA + RDN</span>
              </span>
              <span className="ed-row-right num-cell">
                <strong>{mask(formatRpWhole(metrics.totalKas))}</strong>
                <span className="ed-row-pct">{metrics.kasPct.toFixed(0)}%</span>
                <Pencil size={11} className="ed-row-chev" />
              </span>
            </button>

            {metrics.tagihanCcNum > 0 && (
              <button
                type="button"
                className="ed-row ed-row-muted"
                onClick={() => openLiquidityEditor()}
              >
                <span className="ed-row-left">
                  <i className="ed-dot ed-dot-danger" />
                  <span className="ed-row-name">Tagihan CC</span>
                </span>
                <span className="ed-row-right num-cell">
                  <span className="text-danger">−{mask(formatRpWhole(metrics.tagihanCcNum))}</span>
                  <span className="ed-row-pct" />
                  <Pencil size={11} className="ed-row-chev" />
                </span>
              </button>
            )}
          </div>

          {/* Sub-section B: Posisi Saham Terbesar */}
          {metrics.topStocks.length > 0 && (
            <div className="ed-subblock">
              <div className="ed-sec-head">
                <div className="ed-sec-title">
                  <h3>Posisi Utama</h3>
                </div>
                <button
                  type="button"
                  className="ed-text-link"
                  onClick={onNavigateToPortfolio}
                >
                  <span>Portofolio</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>

              <div className="ed-list">
                {metrics.topStocks.map((st) => (
                  <button
                    key={st.symbol}
                    type="button"
                    className="ed-row"
                    onClick={onNavigateToPortfolio}
                  >
                    <span className="ed-row-left">
                      <strong className="ed-ticker">{st.symbol}</strong>
                      <span className="ed-row-meta">{st.weight.toFixed(0)}%</span>
                    </span>
                    <span className="ed-row-right num-cell">
                      <span>{mask(formatCompactRp(st.marketValue))}</span>
                      <span
                        className={`ed-pl-col ${
                          st.pct >= 0 ? "text-success" : "text-danger"
                        }`}
                      >
                        {st.pct >= 0 ? "+" : ""}
                        {st.pct.toFixed(1)}%
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          </div>
        </div>

        {!showAllDecks && (
          <div className="ov-deck-dots" role="tablist" aria-label="Indikator slide ringkasan">
            {DECK_SLIDES.map((sl, idx) => (
              <button
                key={sl.id}
                type="button"
                className={`ov-deck-dot ${activeDeckSlide === idx ? "is-active" : ""}`}
                onClick={() => scrollTrackToSlide(idx)}
                aria-label={sl.label}
                title={sl.label}
              />
            ))}
            <span className="ov-swipe-hint muted">Geser samping ⇄</span>
          </div>
        )}
      </div>

      {/* CREATOR CREDIT TOGGLE WIDGET (Under Ringkasan on Web, Bottom of Dashboard on Mobile) */}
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
            <ArrowUpRight size={13} />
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
              <ArrowUpRight size={13} />
            </a>
          </div>
        )}
      </div>

      <AnimatePresence>
        {storyOpen && (
          <MonthlyStoryModal
            open={storyOpen}
            onClose={() => setStoryOpen(false)}
            storyData={storyData}
            initialMasked={isMasked}
            maskFn={mask}
          />
        )}
      </AnimatePresence>
    </section>
  );
}
