import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, MessageSquare, User } from "lucide-react";
import { formatRpWhole } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

const SEAT_DEFS = [
  { id: "deepseek", code: "DS", label: "DeepSeek", shortLabel: "DeepSeek", accent: "#14b8a6" },
  { id: "zai", code: "ZA", label: "Z.ai GLM", shortLabel: "Z.ai", accent: "#a78bfa" },
  { id: "nvidia", code: "NV", label: "NVIDIA", shortLabel: "NVIDIA", accent: "#22c55e" },
  { id: "gemini", code: "GM", label: "Gemini", shortLabel: "Gemini", accent: "#38bdf8" },
  { id: "user", code: "KAMU", label: "Kamu", shortLabel: "Kamu", accent: "#f59e0b" }
];

const SEAT_META = Object.fromEntries(SEAT_DEFS.map((s) => [s.id, s]));

function shortModelName(modelStr = "") {
  const s = String(modelStr || "").trim();
  if (!s) return "";
  const parts = s.split("/");
  return parts[parts.length - 1];
}

function getToneClass(raw) {
  const s = String(raw || "").toUpperCase();
  if (s === "GO" || s === "HOLD" || s.startsWith("ADD") || s === "LONG" || s === "SEPAKAT" || s === "SETUJU") {
    return "is-pos";
  }
  if (s === "GO SMALLER" || s === "TRIM" || s === "NEUTRAL" || s === "DIKOREKSI" || s === "KOREKSI") {
    return "is-warn";
  }
  if (s === "NO-GO" || s === "EXIT" || s === "DIPERDEBATKAN" || s === "BANTAH") {
    return "is-neg";
  }
  return "";
}

function toneHex(toneClass) {
  if (toneClass === "is-pos") return "#10b981";
  if (toneClass === "is-warn") return "#f59e0b";
  if (toneClass === "is-neg") return "#ef4444";
  return "";
}

function kindToIndonesian(kind) {
  if (kind === "thesis") return "Tesis";
  if (kind === "risk") return "Risiko / Batal";
  return "Temuan";
}

function PersonBadgeSvg({ x, y, code, label, status, tone, selected, onClick }) {
  const pillText = `${code} · ${status}`;
  const width = Math.max(88, Math.min(132, pillText.length * 6.9 + 22));
  const strokeColor = selected ? "#10b981" : toneHex(tone) || "var(--rt-badge-border)";
  return (
    <g
      className={`rt-svg-badge ${selected ? "is-selected" : ""}`}
      transform={`translate(${x - width / 2}, ${y})`}
      role="button"
      tabIndex={0}
      aria-label={`${label}: ${status}`}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <rect
        width={width}
        height="24"
        rx="12"
        className="rt-badge-bg"
        stroke={strokeColor}
        strokeWidth={selected ? "2" : "1.2"}
      />
      <text
        x={width / 2}
        y="16"
        textAnchor="middle"
        className={`rt-badge-txt ${tone}`}
      >
        {pillText}
      </text>
    </g>
  );
}

export default function DeskRoundtable({
  symbol = "BBCA",
  tvSymbol = "IDX:BBCA",
  analysisMode = "new_trade",
  running = false,
  marketData = null,
  plan = null,
  planMeta = null,
  judge = null,
  judgeMeta = null,
  finalVerdict = "",
  cfgState = {},
  existingHolding = null,
  existingLots = 0,
  existingWeightPct = 0,
  capitalNum = 0,
  cashRdnValue = 0,
  personalProfile = null
}) {
  const [selectedSeat, setSelectedSeat] = useState("all");
  const [dialogueOpen, setDialogueOpen] = useState(false);

  const hasAnyDiscussion = Boolean(
    running ||
      (planMeta?.strategistViews && planMeta.strategistViews.length > 0) ||
      (judgeMeta?.judgeViews && judgeMeta.judgeViews.length > 0) ||
      (judgeMeta?.crossCheck?.claims && judgeMeta.crossCheck.claims.length > 0)
  );

  useEffect(() => {
    if (running || planMeta?.strategistViews?.length || judgeMeta?.crossCheck?.claims?.length) {
      setDialogueOpen(true);
    }
  }, [running, planMeta?.strategistViews?.length, judgeMeta?.crossCheck?.claims?.length]);

  const strategistByBrain = useMemo(() => {
    const m = {};
    (planMeta?.strategistViews || []).forEach((sv) => {
      if (sv?.brain) m[sv.brain] = sv;
    });
    return m;
  }, [planMeta?.strategistViews]);

  const judgeByBrain = useMemo(() => {
    const m = {};
    (judgeMeta?.judgeViews || []).forEach((jv) => {
      if (jv?.brain) m[jv.brain] = jv;
    });
    return m;
  }, [judgeMeta?.judgeViews]);

  const seatStateMap = useMemo(() => {
    const isCfg = {
      deepseek: Boolean(cfgState?.deepseekConfigured),
      nvidia: Boolean(cfgState?.nvidiaConfigured),
      gemini: Boolean(cfgState?.geminiConfigured),
      zai: Boolean(cfgState?.zaiConfigured)
    };
    const modelNames = {
      deepseek: cfgState?.deepseekModel || "deepseek-chat",
      nvidia: cfgState?.nvidiaModel || "nemotron-3-ultra",
      gemini: cfgState?.geminiModel || "gemini-4-hydrogen",
      zai: cfgState?.zaiModel || "z-ai/glm-5.3:free"
    };

    const out = {};
    ["deepseek", "zai", "nvidia", "gemini"].forEach((id) => {
      const sv = strategistByBrain[id];
      const jv = judgeByBrain[id];
      const configured = isCfg[id];
      let status = configured ? "Siap" : "Off";
      let tone = "";
      let speech = configured ? shortModelName(modelNames[id]) : "Key belum diisi";
      let thinking = false;

      if (running && configured) {
        if (!marketData) {
          status = "Tunggu";
          speech = "Menunggu data pasar...";
        } else if (!sv) {
          status = "Riset...";
          tone = "is-warn";
          speech = "Menyusun tesis & klaim...";
          thinking = true;
        } else if (!jv && sv.ok) {
          status = "Audit...";
          tone = "is-warn";
          speech = sv.plan?.thesis || "Meng-crosscheck poin AI lain...";
          thinking = true;
        }
      }

      if (jv) {
        if (jv.ok) {
          status =
            analysisMode === "audit_position"
              ? jv.judge?.position_action || jv.judge?.verdict || "HOLD"
              : jv.judge?.verdict || "NO-GO";
          tone = getToneClass(status);
          speech = jv.judge?.avg_down_verdict || jv.judge?.thesis || "Selesai menilai.";
        } else {
          status = jv.isBilling ? "402" : jv.isQuota ? "Quota" : "Skip";
          tone = "is-warn";
          speech = jv.error || "Dilewati pada ronde ini.";
        }
      } else if (sv && !running) {
        if (sv.ok) {
          status = String(sv.plan?.direction || "neutral").toUpperCase();
          tone = getToneClass(status);
          speech = sv.plan?.thesis || "Klaim ronde 1 siap.";
        } else {
          status = sv.isBilling ? "402" : sv.isQuota ? "Quota" : "Skip";
          tone = "is-warn";
          speech = sv.error || "Dilewati.";
        }
      }

      out[id] = { status, tone, speech, thinking, configured: configured || Boolean(sv || jv) };
    });

    out.user = {
      status: existingHolding ? `${existingLots} lot` : "Siap",
      tone: "is-warn",
      speech: existingHolding
        ? `Pegang ${existingLots} lot ${symbol} (Avg ${formatRpWhole(existingHolding.avg_price)}, bobot ${existingWeightPct.toFixed(1)}%) · RDN ${formatRpWhole(cashRdnValue)}`
        : `Modal ${formatRpWhole(capitalNum)} · Kas RDN tersedia ${formatRpWhole(cashRdnValue)}`,
      thinking: false,
      configured: true
    };
    return out;
  }, [
    cfgState,
    strategistByBrain,
    judgeByBrain,
    running,
    marketData,
    analysisMode,
    existingHolding,
    existingLots,
    existingWeightPct,
    symbol,
    capitalNum,
    cashRdnValue
  ]);

  const centerStage = useMemo(() => {
    if (running) {
      if (!marketData) return { title: "1/3 Data Pasar", sub: "Mengambil harga & berita...", tone: "", pulse: true };
      if (!plan) return { title: "2/3 Riset 4 Meja", sub: "Menyusun klaim bernomor...", tone: "is-warn", pulse: true };
      return { title: "3/3 Saling Sanggah", sub: "Audit poin antar meja...", tone: "is-warn", pulse: true };
    }
    if (judge && finalVerdict) {
      const counts = judgeMeta?.crossCheck?.counts;
      const sub = counts
        ? `${counts.agreedCount || 0} sepakat · ${counts.correctedCount || 0} koreksi · ${counts.disputedCount || 0} debat`
        : judge.p_win !== undefined
        ? `p_win ${Math.round(Number(judge.p_win) * 100)}%`
        : "Konsensus final";
      return { title: finalVerdict, sub, tone: getToneClass(finalVerdict), pulse: false };
    }
    if (plan) {
      return { title: "Ronde 1 Selesai", sub: "Menunggu audit silang...", tone: "is-warn", pulse: false };
    }
    return {
      title: "Meja Siap",
      sub: analysisMode === "audit_position" ? "Mode Audit Posisi" : "4 AI + Kamu",
      tone: "",
      pulse: false
    };
  }, [running, marketData, plan, judge, finalVerdict, judgeMeta?.crossCheck?.counts, analysisMode]);

  const dialogueClaims = useMemo(() => {
    const ccClaims = judgeMeta?.crossCheck?.claims;
    if (Array.isArray(ccClaims) && ccClaims.length > 0) return ccClaims;
    const out = [];
    (planMeta?.strategistViews || []).forEach((sv) => {
      if (!sv?.ok) return;
      if (Array.isArray(sv.claims) && sv.claims.length > 0) {
        sv.claims.forEach((c) => out.push({ ...c, reviews: [], status: "RONDE_1" }));
      } else if (sv.plan?.thesis) {
        const meta = SEAT_META[sv.brain] || { code: "AI" };
        out.push({
          id: `${meta.code}-T`,
          brain: sv.brain,
          label: sv.label,
          kind: "thesis",
          text: `[${String(sv.plan.direction || "neutral").toUpperCase()}] ${sv.plan.thesis}`,
          reviews: [],
          status: "RONDE_1"
        });
      }
    });
    return out;
  }, [judgeMeta?.crossCheck?.claims, planMeta?.strategistViews]);

  const filteredClaims = useMemo(() => {
    if (selectedSeat === "all") return dialogueClaims;
    if (selectedSeat === "user") return [];
    return dialogueClaims.filter(
      (c) =>
        c.brain === selectedSeat ||
        (Array.isArray(c.reviews) && c.reviews.some((rv) => rv.reviewerBrain === selectedSeat))
    );
  }, [dialogueClaims, selectedSeat]);

  const stanceRevisions = useMemo(() => {
    const list = judgeMeta?.crossCheck?.stanceRevisions || [];
    if (selectedSeat === "all") return list;
    return list.filter((sr) => sr.brain === selectedSeat);
  }, [judgeMeta?.crossCheck?.stanceRevisions, selectedSeat]);

  const blindSpots = judgeMeta?.crossCheck?.blindSpots || [];

  const userSummaryText = useMemo(() => {
    const capTxt = formatRpWhole(capitalNum);
    const rdnTxt = formatRpWhole(cashRdnValue);
    if (existingHolding) {
      const pct = Number(existingHolding.unrealized_pct) || 0;
      return `Saya pegang ${existingLots} lot ${symbol} (Avg ${formatRpWhole(
        existingHolding.avg_price
      )}, bobot ${existingWeightPct.toFixed(1)}% dari ekuitas ${capTxt}, P&L ${
        pct >= 0 ? "+" : ""
      }${pct.toFixed(2)}%). Kas RDN tersedia ${rdnTxt}. Apakah perlu HOLD, tambah, TRIM, atau EXIT?`;
    }
    return `Saya mempertimbangkan masuk ${symbol} dengan patokan modal ${capTxt} dan Kas RDN tersedia ${rdnTxt}. Tolong uji peluang & risikonya secara ketat.`;
  }, [existingHolding, existingLots, existingWeightPct, symbol, capitalNum, cashRdnValue]);

  const userRulesLine = useMemo(() => {
    const notes = [];
    if (personalProfile?.trading?.gaya_singkat) notes.push(personalProfile.trading.gaya_singkat);
    if (Array.isArray(personalProfile?.aturan_aktif) && personalProfile.aturan_aktif.length > 0) {
      notes.push(`${personalProfile.aturan_aktif.length} aturan pribadi aktif`);
    }
    return notes.join(" · ");
  }, [personalProfile]);

  // Spotlight line directly beneath the conference room scene
  const spotlightSeatId =
    selectedSeat !== "all"
      ? selectedSeat
      : judgeByBrain.deepseek?.ok
      ? "deepseek"
      : Object.keys(judgeByBrain).find((k) => judgeByBrain[k]?.ok) ||
        Object.keys(strategistByBrain).find((k) => strategistByBrain[k]?.ok) ||
        "user";
  const spotlightMeta = SEAT_META[spotlightSeatId] || SEAT_META.user;
  const spotlightInfo = seatStateMap[spotlightSeatId] || seatStateMap.user;

  function handleSelectSeat(id) {
    playSoftClick();
    setSelectedSeat((prev) => (prev === id ? "all" : id));
    setDialogueOpen(true);
  }

  const ds = seatStateMap.deepseek;
  const za = seatStateMap.zai;
  const nv = seatStateMap.nvidia;
  const gm = seatStateMap.gemini;
  const me = seatStateMap.user;

  return (
    <div className="rt-shell" aria-label="Meja Diskusi 5 Orang (4 AI + Kamu)">
      {/* 5-PERSON CONFERENCE ROOM SVG SCENE */}
      <div className="rt-scene-wrap">
        <svg
          className="rt-svg"
          viewBox="0 0 820 392"
          role="img"
          aria-label={`Ruang diskusi ${tvSymbol} dengan 4 AI dan kamu duduk mengelilingi meja bundar`}
        >
          {/* Floor Shadow */}
          <ellipse cx="410" cy="348" rx="285" ry="18" className="rt-floor-shadow" />

          {/* Wall Whiteboard / Status Display */}
          <g className="rt-whiteboard">
            <rect
              x="246"
              y="22"
              width="328"
              height="140"
              rx="8"
              className={`rt-wb-bg ${centerStage.pulse ? "is-pulsing" : ""}`}
            />
            <rect x="242" y="159" width="336" height="5" rx="2.5" className="rt-wb-tray" />
            {centerStage.pulse && (
              <circle cx="556" cy="40" r="4.5" fill="#10b981" className="rt-svg-pulse-dot" />
            )}
            <text x="410" y="50" textAnchor="middle" className="rt-wb-ticker">
              {tvSymbol}
            </text>
            <text x="410" y="88" textAnchor="middle" className={`rt-wb-title ${centerStage.tone}`}>
              {centerStage.title}
            </text>
            <text x="410" y="114" textAnchor="middle" className="rt-wb-sub">
              {centerStage.sub}
            </text>
            {/* Minimal subtle chart sparkline accent inside bottom of whiteboard */}
            <path
              d="M326 141 L354 133 L378 138 L406 125 L438 132 L468 122 L494 128"
              fill="none"
              className="rt-wb-spark"
            />
          </g>

          {/* BACK-LEFT PERSON: Z.AI GLM */}
          <g
            className={`rt-person ${selectedSeat === "zai" ? "is-selected" : ""} ${
              za.thinking ? "is-thinking" : ""
            } ${!za.configured ? "is-off" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Meja Z.ai GLM: ${za.status}`}
            onClick={() => handleSelectSeat("zai")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSelectSeat("zai");
              }
            }}
          >
            {/* Chair back */}
            <rect x="248" y="160" width="70" height="58" rx="12" className="rt-chair-back" />
            {/* Silhouette torso & hair */}
            <path
              d="M286 112 c-19 0-30 14-31 32 -1 12 -5 20 -9 27 8 4 17 5 25 3 l27 -1 c12 -1 19 -12 16 -24 -3 -12 -5 -18 -7 -23 -4 -9 -11 -14 -21 -14z"
              className="rt-hair"
            />
            <circle cx="288" cy="134" r="17" className="rt-skin" />
            <path d="M273 128 c5 -10 22 -12 31 0 -8 -2 -22 -2 -31 0z" className="rt-hair" />
            {/* Jacket / shoulders */}
            <path
              d="M244 236 c2 -38 18 -64 44 -64 26 0 42 26 45 64z"
              fill="#6d28d9"
              className="rt-suit"
            />
            <path d="M280 172 l8 24 8 -24z" fill="rgba(255,255,255,0.82)" />
            {/* Accent lapel ring */}
            <circle cx="288" cy="172" r="24" fill="none" stroke="#a78bfa" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="3 4" className="rt-speak-ring" />
          </g>

          {/* BACK-RIGHT PERSON: NVIDIA */}
          <g
            className={`rt-person ${selectedSeat === "nvidia" ? "is-selected" : ""} ${
              nv.thinking ? "is-thinking" : ""
            } ${!nv.configured ? "is-off" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Meja NVIDIA: ${nv.status}`}
            onClick={() => handleSelectSeat("nvidia")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSelectSeat("nvidia");
              }
            }}
          >
            {/* Chair back */}
            <rect x="502" y="158" width="72" height="60" rx="12" className="rt-chair-back" />
            {/* Hair & head */}
            <circle cx="534" cy="132" r="17.5" className="rt-skin" />
            <path
              d="M516 128 c0 -15 11 -22 22 -21 10 1 18 7 16 19 -6 -7 -16 -9 -26 -6 -5 1 -9 4 -12 8z"
              className="rt-hair"
            />
            {/* Jacket / shoulders */}
            <path
              d="M488 236 c3 -38 20 -66 47 -66 26 0 43 28 45 66z"
              fill="#15803d"
              className="rt-suit"
            />
            <path d="M526 170 l9 24 9 -24z" fill="rgba(255,255,255,0.82)" />
            <circle cx="534" cy="170" r="24" fill="none" stroke="#22c55e" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="3 4" className="rt-speak-ring" />
          </g>

          {/* ROUND CONFERENCE TABLE */}
          <g className="rt-table">
            {/* Pedestal leg & base */}
            <rect x="398" y="256" width="24" height="72" rx="4" className="rt-table-leg" />
            <path d="M410 320 L318 340 L328 346 L410 330 L492 346 L502 340 Z" className="rt-table-leg" />
            {/* Tabletop underside & rim */}
            <ellipse cx="410" cy="249" rx="212" ry="30" className="rt-table-rim" />
            <ellipse cx="410" cy="242" rx="212" ry="28" className="rt-table-top" />
            {/* Papers & Laptops on table */}
            <polygon points="315,244 366,244 374,254 322,254" className="rt-paper" />
            <polygon points="392,237 444,237 450,247 398,247" className="rt-paper-alt" />
            {/* Laptop in front of NVIDIA */}
            <polygon points="484,236 534,236 527,204 477,204" className="rt-laptop" />
            <polygon points="468,244 522,244 534,236 484,236" className="rt-table-leg" />
            {/* Small sleek tablet/folder near Z.ai */}
            <polygon points="274,238 318,238 310,224 268,224" className="rt-laptop-dark" />
          </g>

          {/* FOREGROUND-LEFT PERSON: DEEPSEEK */}
          <g
            className={`rt-person ${selectedSeat === "deepseek" ? "is-selected" : ""} ${
              ds.thinking ? "is-thinking" : ""
            } ${!ds.configured ? "is-off" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Meja DeepSeek: ${ds.status}`}
            onClick={() => handleSelectSeat("deepseek")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSelectSeat("deepseek");
              }
            }}
          >
            {/* Office Chair */}
            <path d="M126 324 L84 344 L94 349 L136 334 L178 349 L188 344 L146 324 Z" className="rt-chair-base" />
            <rect x="132" y="294" width="12" height="32" rx="3" className="rt-chair-base" />
            <circle cx="88" cy="348" r="4" className="rt-hair" />
            <circle cx="184" cy="348" r="4" className="rt-hair" />
            <path
              d="M78 192 c-4 -10 10 -12 18 4 l24 80 c4 12 12 16 26 16 l46 0 c12 0 12 14 -2 14 l-60 0 c-16 0 -24 -8 -28 -24z"
              className="rt-chair-shell"
            />
            {/* Legs & shoes */}
            <path
              d="M126 286 l76 0 c14 0 22 8 28 24 l14 34 -18 4 -18 -40 -66 0 c-14 0 -18 -10 -16 -22z"
              className="rt-pants-dark"
            />
            <path d="M222 344 l28 0 c6 0 7 9 -2 9 l-28 0z" className="rt-shoe" />
            {/* Head & hair facing right */}
            <circle cx="152" cy="144" r="19" className="rt-skin" />
            <path
              d="M132 143 c-2 -20 12 -30 28 -28 11 1 17 8 15 16 -8 -2 -14 0 -20 4 -6 4 -7 12 -9 18 -7 -1 -12 -5 -14 -10z"
              className="rt-hair"
            />
            {/* Jacket torso & arm on table */}
            <path
              d="M114 268 c2 -48 16 -84 44 -84 22 0 36 16 42 42 l48 6 c8 1 9 14 -1 16 l-58 4 c-8 10 -24 22 -44 22 -20 0 -31 -4 -31 -6z"
              fill="#0f766e"
              className="rt-suit"
            />
            <path d="M242 232 l20 3 c6 1 6 10 -2 10 l-20 -1z" className="rt-skin" />
            <circle cx="152" cy="144" r="26" fill="none" stroke="#14b8a6" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="3 4" className="rt-speak-ring" />
          </g>

          {/* FOREGROUND-RIGHT PERSON: GEMINI */}
          <g
            className={`rt-person ${selectedSeat === "gemini" ? "is-selected" : ""} ${
              gm.thinking ? "is-thinking" : ""
            } ${!gm.configured ? "is-off" : ""}`}
            role="button"
            tabIndex={0}
            aria-label={`Meja Gemini: ${gm.status}`}
            onClick={() => handleSelectSeat("gemini")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSelectSeat("gemini");
              }
            }}
          >
            {/* Office Chair (mirrored) */}
            <path d="M684 324 L642 344 L652 349 L694 334 L736 349 L746 344 L704 324 Z" className="rt-chair-base" />
            <rect x="688" y="294" width="12" height="32" rx="3" className="rt-chair-base" />
            <circle cx="646" cy="348" r="4" className="rt-hair" />
            <circle cx="742" cy="348" r="4" className="rt-hair" />
            <path
              d="M744 192 c4 -10 -10 -12 -18 4 l-24 80 c-4 12 -12 16 -26 16 l-46 0 c-12 0 -12 14 2 14 l60 0 c16 0 24 -8 28 -24z"
              className="rt-chair-shell"
            />
            {/* Legs & shoes */}
            <path
              d="M694 286 l-76 0 c-14 0 -22 8 -28 24 l-14 34 18 4 18 -40 66 0 c14 0 18 -10 16 -22z"
              className="rt-pants-slate"
            />
            <path d="M598 344 l-28 0 c-6 0 -7 9 2 9 l28 0z" className="rt-shoe" />
            {/* Head & hair facing left */}
            <circle cx="668" cy="144" r="19" className="rt-skin" />
            <path
              d="M688 143 c2 -20 -12 -30 -28 -28 -11 1 -17 8 -15 16 8 -2 14 0 20 4 6 4 7 12 9 18 7 -1 12 -5 14 -10z"
              className="rt-hair"
            />
            {/* Jacket torso & arm on table */}
            <path
              d="M706 268 c-2 -48 -16 -84 -44 -84 -22 0 -36 16 -42 42 l-48 6 c-8 1 -9 14 1 16 l58 4 c8 10 24 22 44 22 20 0 31 -4 31 -6z"
              fill="#0369a1"
              className="rt-suit"
            />
            <path d="M578 232 l-20 3 c-6 1 -6 10 2 10 l20 -1z" className="rt-skin" />
            <circle cx="668" cy="144" r="26" fill="none" stroke="#38bdf8" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="3 4" className="rt-speak-ring" />
          </g>

          {/* FRONT-CENTER PERSON: KAMU (BACK-VIEW EXECUTIVE SEAT) */}
          <g
            className={`rt-person rt-person-user ${selectedSeat === "user" ? "is-selected" : ""}`}
            role="button"
            tabIndex={0}
            aria-label="Meja Kamu"
            onClick={() => handleSelectSeat("user")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSelectSeat("user");
              }
            }}
          >
            {/* Swivel base */}
            <rect x="404" y="330" width="12" height="22" rx="3" className="rt-chair-base" />
            <path d="M410 344 L366 355 L372 360 L410 350 L448 360 L454 355 Z" className="rt-chair-base" />
            {/* Silhouette shoulders seen from behind leaning toward table */}
            <path
              d="M366 300 c2 -26 18 -42 44 -42 26 0 42 16 44 42z"
              fill="#b45309"
              className="rt-suit"
            />
            {/* Head (back silhouette) */}
            <circle cx="410" cy="240" r="18" className="rt-hair" />
            {/* Chair backrest */}
            <rect x="369" y="274" width="82" height="60" rx="14" className="rt-chair-user" />
            <text x="410" y="309" textAnchor="middle" className="rt-chair-user-lbl">
              KAMU
            </text>
          </g>

          {/* FLOATING LIVE STATUS BADGES FOR ALL 5 SEATS */}
          <PersonBadgeSvg
            x={146}
            y={82}
            code="DS"
            label="DeepSeek"
            status={ds.status}
            tone={ds.tone}
            selected={selectedSeat === "deepseek"}
            onClick={() => handleSelectSeat("deepseek")}
          />
          <PersonBadgeSvg
            x={216}
            y={42}
            code="ZA"
            label="Z.ai GLM"
            status={za.status}
            tone={za.tone}
            selected={selectedSeat === "zai"}
            onClick={() => handleSelectSeat("zai")}
          />
          <PersonBadgeSvg
            x={604}
            y={42}
            code="NV"
            label="NVIDIA"
            status={nv.status}
            tone={nv.tone}
            selected={selectedSeat === "nvidia"}
            onClick={() => handleSelectSeat("nvidia")}
          />
          <PersonBadgeSvg
            x={674}
            y={82}
            code="GM"
            label="Gemini"
            status={gm.status}
            tone={gm.tone}
            selected={selectedSeat === "gemini"}
            onClick={() => handleSelectSeat("gemini")}
          />
          <PersonBadgeSvg
            x={410}
            y={364}
            code="KAMU"
            label="Kamu"
            status={me.status}
            tone="is-warn"
            selected={selectedSeat === "user"}
            onClick={() => handleSelectSeat("user")}
          />
        </svg>
      </div>

      {/* COMPACT MOBILE-FRIENDLY SEAT CHIPS + LIVE SPOTLIGHT QUOTE */}
      <div className="rt-spotlight">
        <div className="rt-spotlight-head">
          <span className={`rt-avatar-sm is-${spotlightMeta.id}`}>{spotlightMeta.code}</span>
          <strong>{spotlightMeta.label}</strong>
          <span className={`rt-pill ${spotlightInfo.tone}`}>{spotlightInfo.status}</span>
          <span className="rt-spotlight-quote muted">{spotlightInfo.speech}</span>
        </div>
      </div>

      {/* CONVERSATIONAL SPEECH-BUBBLE TRANSCRIPT */}
      <div className="rt-dialogue">
        <div className="rt-dialogue-head">
          <div className="rt-dialogue-title">
            <MessageSquare size={14} />
            <strong>Alur Diskusi Meja</strong>
            <span className="muted">
              {dialogueClaims.length > 0
                ? `${dialogueClaims.length} poin dibahas`
                : "Klik figur di meja untuk fokus"}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setDialogueOpen((v) => !v)}
          >
            <span>{dialogueOpen ? "Ringkas" : "Buka Diskusi"}</span>
            {dialogueOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>

        {dialogueOpen && (
          <>
            <div className="rt-filter-row" role="tablist" aria-label="Filter suara meja">
              <button
                type="button"
                className={`rt-filter-chip ${selectedSeat === "all" ? "is-active" : ""}`}
                onClick={() => setSelectedSeat("all")}
              >
                Semua
              </button>
              {SEAT_DEFS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`rt-filter-chip is-${s.id} ${selectedSeat === s.id ? "is-active" : ""}`}
                  onClick={() => setSelectedSeat(s.id)}
                >
                  {s.shortLabel}
                </button>
              ))}
            </div>

            <div className="rt-feed">
              {(selectedSeat === "all" || selectedSeat === "user") && (
                <div className="rt-msg is-user">
                  <div className="rt-msg-head">
                    <span className="rt-avatar is-user">
                      <User size={11} />
                    </span>
                    <strong>Kamu</strong>
                    <span className="rt-msg-tag">
                      {existingHolding ? "Posisi Eksisting" : "Rencana Beli"}
                    </span>
                  </div>
                  <div className="rt-msg-body">{userSummaryText}</div>
                  {userRulesLine && <div className="rt-msg-foot muted">Profil: {userRulesLine}</div>}
                </div>
              )}

              {!hasAnyDiscussion && selectedSeat !== "user" && (
                <div className="rt-empty muted">
                  Klik <strong>Jalankan Analisis</strong> atau <strong>Audit Posisi</strong>. Keempat AI
                  akan membuka pendapatnya dari kursi masing-masing lalu saling menyanggah poin AI lain.
                </div>
              )}

              {filteredClaims.map((cl) => {
                const speakerMeta = SEAT_META[cl.brain] || { code: "AI", id: cl.brain, label: cl.label };
                const statusTone = getToneClass(cl.status);
                const statusText =
                  cl.status === "RONDE_1" ? "Menunggu Audit" : cl.status || "BELUM_DICEK";
                return (
                  <div key={cl.id} className={`rt-msg is-${speakerMeta.id || "default"}`}>
                    <div className="rt-msg-head">
                      <span className={`rt-avatar is-${speakerMeta.id || "default"}`}>
                        {speakerMeta.code}
                      </span>
                      <strong>{cl.label || speakerMeta.label}</strong>
                      <span className="rt-msg-tag">
                        [{cl.id}] {kindToIndonesian(cl.kind)}
                      </span>
                      <span className={`rt-pill ${statusTone}`}>{statusText}</span>
                    </div>
                    <div className="rt-msg-body">{cl.text}</div>

                    {Array.isArray(cl.reviews) && cl.reviews.length > 0 && (
                      <div className="rt-replies">
                        {cl.reviews.map((rv, idx) => {
                          const rMeta = SEAT_META[rv.reviewerBrain] || {
                            code: "AI",
                            id: rv.reviewerBrain,
                            label: rv.reviewerLabel
                          };
                          return (
                            <div
                              key={`${cl.id}-${rv.reviewerBrain}-${idx}`}
                              className={`rt-reply is-${rMeta.id || "default"}`}
                            >
                              <span className={`rt-avatar-sm is-${rMeta.id || "default"}`}>
                                {rMeta.code}
                              </span>
                              <div className="rt-reply-content">
                                <div className="rt-reply-head">
                                  <strong>{rv.reviewerLabel || rMeta.label}</strong>
                                  <span className={`rt-verdict-chip ${getToneClass(rv.verdict)}`}>
                                    {rv.verdict}
                                  </span>
                                </div>
                                <span className="muted">{rv.note}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {!filteredClaims.length &&
                selectedSeat !== "user" &&
                Array.isArray(judgeMeta?.judgeViews) &&
                judgeMeta.judgeViews
                  .filter((jv) => selectedSeat === "all" || jv.brain === selectedSeat)
                  .map((jv) => {
                    const m = SEAT_META[jv.brain] || { code: "AI", id: jv.brain, label: jv.label };
                    const vTxt = jv.ok
                      ? analysisMode === "audit_position"
                        ? jv.judge?.position_action || jv.judge?.verdict
                        : jv.judge?.verdict
                      : jv.isBilling
                      ? "BILLING 402"
                      : jv.isQuota
                      ? "QUOTA"
                      : "SKIP";
                    return (
                      <div key={`jv-${jv.brain}`} className={`rt-msg is-${m.id}`}>
                        <div className="rt-msg-head">
                          <span className={`rt-avatar is-${m.id}`}>{m.code}</span>
                          <strong>{jv.label}</strong>
                          <span className={`rt-pill ${getToneClass(vTxt)}`}>{vTxt}</span>
                        </div>
                        <div className="rt-msg-body">
                          {jv.ok ? jv.judge?.avg_down_verdict || jv.judge?.thesis || "-" : jv.error}
                        </div>
                      </div>
                    );
                  })}

              {stanceRevisions.length > 0 && selectedSeat !== "user" && (
                <div className="rt-summary-strip">
                  <strong>Keputusan Sikap Setelah Cross-Check</strong>
                  <div className="rt-stance-row">
                    {stanceRevisions.map((sr) => (
                      <span
                        key={sr.brain}
                        className={`rt-pill ${sr.revisedStance === "UBAH" ? "is-warn" : "is-pos"}`}
                        title={sr.note || ""}
                      >
                        {sr.label}: {sr.revisedStance === "UBAH" ? "Revisi Sikap" : "Tetap"}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {blindSpots.length > 0 && selectedSeat === "all" && (
                <div className="rt-summary-strip is-blind">
                  <strong>Blind Spot / Risiko yang Diangkat Panel</strong>
                  <ul>
                    {blindSpots.map((bs, idx) => (
                      <li key={idx} className="muted">
                        {bs}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
