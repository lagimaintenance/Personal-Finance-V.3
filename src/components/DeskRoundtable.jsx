import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, MessageSquare, User } from "lucide-react";
import { formatRpWhole } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";
import { AdvisorAvatar, resolveOwnerVariant, getOwnerFirstName } from "./AdvisorCast";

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

function ThinkingDotsSvg({ x, y, color = "#10b981" }) {
  return (
    <g className="rt-think-bubble" transform={`translate(${x}, ${y})`}>
      <rect width="34" height="17" rx="8.5" className="rt-think-bg" stroke={color} strokeWidth="1.2" />
      <circle cx="9.5" cy="8.5" r="2.2" fill={color} className="rt-think-dot d1" />
      <circle cx="17" cy="8.5" r="2.2" fill={color} className="rt-think-dot d2" />
      <circle cx="24.5" cy="8.5" r="2.2" fill={color} className="rt-think-dot d3" />
    </g>
  );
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
  personalProfile = null,
  accountSettings = null
}) {
  const ownerVariant = resolveOwnerVariant(accountSettings);
  const ownerChairLabel = getOwnerFirstName(accountSettings).toUpperCase().slice(0, 7);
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
      gemini: cfgState?.geminiModel || "gemini-helium",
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
          viewBox="0 0 860 412"
          role="img"
          aria-label={`Ruang diskusi ${tvSymbol} dengan 4 AI dan kamu duduk mengelilingi meja bundar`}
        >
          {/* Soft Room Floor Shadow */}
          <ellipse cx="430" cy="364" rx="315" ry="18" className="rt-floor-shadow" />
          <ellipse cx="164" cy="364" rx="68" ry="8" className="rt-chair-shadow" />
          <ellipse cx="696" cy="364" rx="68" ry="8" className="rt-chair-shadow" />

          {/* Wall Whiteboard / Status Display */}
          <g className="rt-whiteboard">
            <rect
              x="276"
              y="22"
              width="308"
              height="136"
              rx="8"
              className={`rt-wb-bg ${centerStage.pulse ? "is-pulsing" : ""}`}
            />
            <rect x="270" y="155" width="320" height="5.5" rx="2.75" className="rt-wb-tray" />
            <rect x="330" y="152" width="18" height="3" rx="1.5" fill="#10b981" opacity="0.7" />
            <rect x="354" y="152" width="14" height="3" rx="1.5" fill="#38bdf8" opacity="0.6" />
            {centerStage.pulse && (
              <circle cx="566" cy="39" r="4.5" fill="#10b981" className="rt-svg-pulse-dot" />
            )}
            <text x="430" y="49" textAnchor="middle" className="rt-wb-ticker">
              {tvSymbol}
            </text>
            <text x="430" y="87" textAnchor="middle" className={`rt-wb-title ${centerStage.tone}`}>
              {centerStage.title}
            </text>
            <text x="430" y="112" textAnchor="middle" className="rt-wb-sub">
              {centerStage.sub}
            </text>
            <path
              d="M348 139 L376 130 L402 136 L432 122 L462 130 L492 119 L514 126"
              fill="none"
              className="rt-wb-spark"
            />
            <circle cx="514" cy="126" r="3" fill="#10b981" opacity="0.85" />
          </g>

          {/* ==================== BACK-LEFT: Z.AI GLM ==================== */}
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
            {/* Chair behind */}
            <path
              d="M276 172 c0 -12 8 -18 22 -18 l36 0 c14 0 22 6 22 18 l6 58 -92 0z"
              className="rt-chair-back"
            />
            {/* Head group only (subtle CSS nod when thinking; torso/table stay still) */}
            <g className="rt-head-anim">
              {/* Flowing dark wavy hair back */}
              <path
                d="M312 106 c-18 0-30 11-31 28 -1 11-9 18-13 28 -4 11 4 21 15 21 l14 -3 38 -2 c10 -3 12 -14 5 -22 -6 -7 -6 -16 -6 -24 0 -16 -7 -26 -22 -26z"
                className="rt-hair"
              />
              {/* Neck */}
              <path d="M310 156 h14 v18 l-7 5 -7 -5z" className="rt-skin-shade" />
              {/* Sculpted face slightly facing right */}
              <path
                d="M303 129 c0 -14 9 -20 20 -19 10 1 16 9 15 21 -1 10 -6 21 -15 23 -9 2 -18 -5 -19 -16z"
                className="rt-skin"
              />
              {/* Nose & brow hint */}
              <path d="M329 135 l2.5 4.5 -2.5 1" fill="none" stroke="rgba(120,66,38,0.35)" strokeWidth="1.2" strokeLinecap="round" />
              {/* Soft side hair bangs */}
              <path
                d="M300 129 c2 -14 14 -21 27 -17 6 2 10 6 11 11 -8 -5 -19 -5 -26 2 -5 5 -6 11 -7 16 -4 -2 -5 -7 -5 -12z"
                className="rt-hair"
              />
            </g>
            {/* Blazer & white blouse (static) */}
            <path
              d="M276 238 c4 -38 14 -59 35 -64 l13 4 12 -4 c22 5 33 26 37 64z"
              fill="#4c1d95"
              className="rt-suit"
            />
            {/* White blouse V */}
            <path d="M309 174 l9 32 9 -32z" className="rt-shirt" />
            {/* Lapels */}
            <path d="M309 174 l-9 22 18 14 -6 -36z" fill="#5b21b6" />
            <path d="M327 174 l9 22 -18 14 6 -36z" fill="#5b21b6" />
            {/* Arms resting neatly on table (static) */}
            <path d="M276 226 l26 -6 3 18 -26 5z" fill="#4c1d95" />
            <path d="M366 226 l-28 -6 -3 18 28 5z" fill="#4c1d95" />
            {/* Hands only (subtle tapping when thinking) */}
            <g className="rt-hand-anim">
              <ellipse cx="305" cy="233" rx="7" ry="4" className="rt-skin" />
              <ellipse cx="335" cy="233" rx="7" ry="4" className="rt-skin" />
            </g>
            {/* Subtle accent focus halo */}
            <ellipse cx="318" cy="134" rx="28" ry="30" fill="none" stroke="#a78bfa" strokeWidth="1.6" strokeDasharray="4 4" className="rt-speak-ring" />
            {za.thinking && <ThinkingDotsSvg x={240} y={94} color="#a78bfa" />}
          </g>

          {/* ==================== BACK-RIGHT: NVIDIA ==================== */}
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
            {/* Chair behind */}
            <path
              d="M504 170 c0 -12 8 -18 22 -18 l36 0 c14 0 22 6 22 18 l6 60 -92 0z"
              className="rt-chair-back"
            />
            <g className="rt-head-anim">
              {/* Neck */}
              <path d="M535 154 h15 v20 l-7.5 5 -7.5 -5z" className="rt-skin-shade" />
              {/* Head slightly turned left */}
              <path
                d="M526 126 c-1 -12 6 -21 17 -21 11 0 20 8 20 21 0 11 -7 23 -16 25 -10 2 -18 -5 -20 -16z"
                className="rt-skin"
              />
              {/* Ear */}
              <circle cx="562" cy="131" r="4" className="rt-skin-shade" />
              {/* Styled modern brown hair */}
              <path
                d="M523 125 c0 -16 11 -26 26 -24 12 2 19 10 17 24 -3 -4 -6 -8 -10 -10 -11 -5 -24 -4 -33 10z"
                className="rt-hair-brown"
              />
            </g>
            {/* Tailored forest-slate blazer (static) */}
            <path
              d="M498 238 c4 -38 16 -61 38 -66 l9 5 9 -5 c22 5 34 28 38 66z"
              fill="#14532d"
              className="rt-suit"
            />
            {/* Crisp shirt */}
            <path d="M534 172 l9 32 9 -32z" className="rt-shirt" />
            {/* Blazer lapels */}
            <path d="M534 172 l-10 24 19 14 -6 -38z" fill="#166534" />
            <path d="M552 172 l10 24 -19 14 6 -38z" fill="#166534" />
            {/* Hands near laptop (subtle typing motion) */}
            <g className="rt-hand-anim">
              <ellipse cx="520" cy="233" rx="7" ry="4" className="rt-skin" />
              <ellipse cx="560" cy="233" rx="7" ry="4" className="rt-skin" />
            </g>
            <ellipse cx="544" cy="132" rx="28" ry="30" fill="none" stroke="#22c55e" strokeWidth="1.6" strokeDasharray="4 4" className="rt-speak-ring" />
            {nv.thinking && <ThinkingDotsSvg x={586} y={94} color="#22c55e" />}
          </g>

          {/* ==================== ROUND CONFERENCE TABLE ==================== */}
          <g className="rt-table">
            {/* Base legs */}
            <rect x="418" y="264" width="24" height="76" rx="4" className="rt-table-leg" />
            <path d="M430 326 L326 352 L338 358 L430 338 L522 358 L534 352 Z" className="rt-table-leg" />
            <path d="M430 336 L430 356" strokeWidth="9" strokeLinecap="round" className="rt-table-strut" />
            {/* Tabletop thickness & smooth oval surface */}
            <ellipse cx="430" cy="256" rx="224" ry="31" className="rt-table-rim" />
            <ellipse cx="430" cy="246" rx="224" ry="29" className="rt-table-top" />
            {/* Crisp documents, coffee mug, tablet & laptop on table */}
            <polygon points="326,247 380,247 390,259 334,259" className="rt-paper" />
            <line x1="338" y1="251" x2="375" y2="251" stroke="#94a3b8" strokeWidth="1" opacity="0.55" />
            <line x1="341" y1="255" x2="372" y2="255" stroke="#94a3b8" strokeWidth="1" opacity="0.4" />
            <polygon points="402,239 456,239 462,251 408,251" className="rt-paper-alt" />
            <polygon points="278,237 324,237 316,223 272,223" className="rt-laptop-dark" />
            {/* Coffee cup accent */}
            <rect x="387" y="232" width="9" height="10" rx="2" fill="#f8fafc" opacity="0.9" />
            {/* Open laptop facing NVIDIA (glows subtly emerald when thinking) */}
            <polygon points="496,238 552,238 545,204 490,204" className={`rt-laptop ${nv.thinking ? "is-glow" : ""}`} />
            <polygon points="480,247 538,247 552,238 496,238" className="rt-table-leg" />
            {/* Right tablet near Gemini */}
            <polygon points="562,253 602,253 594,242 554,242" className="rt-laptop-dark" />
          </g>

          {/* ==================== FOREGROUND-LEFT: DEEPSEEK ==================== */}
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
            {/* Swivel base & wheels */}
            <rect x="139" y="302" width="12" height="36" rx="3" className="rt-chair-base" />
            <path d="M145 332 L92 354 L101 359 L145 343 L189 359 L198 354 Z" className="rt-chair-base" />
            <circle cx="96" cy="360" r="4.5" className="rt-hair" />
            <circle cx="194" cy="360" r="4.5" className="rt-hair" />
            <circle cx="145" cy="356" r="4" className="rt-hair" />
            {/* Seated dark trousers + bent legs + loafers */}
            <path
              d="M128 268 l82 2 c18 1 28 11 33 28 l18 52 -20 4 -19 -48 -11 -16 -74 0 c-14 0 -16 -12 -9 -22z"
              className="rt-pants-dark"
            />
            <path
              d="M138 282 l66 0 c15 0 24 8 30 22 l28 46 -18 8 -30 -44 -70 0z"
              className="rt-pants-dark-hi"
            />
            {/* Shoes */}
            <path d="M238 350 h26 c7 0 11 4 11 9 0 3 -2 4 -5 4 h-32z" className="rt-shoe" />
            <path d="M248 344 l24 6 c6 2 8 7 4 11 h-28z" className="rt-shoe" opacity="0.88" />
            {/* Curved ergonomic Scandinavian chair shell */}
            <path
              d="M84 196 c-3 -12 10 -15 18 0 l26 84 c5 13 13 17 28 17 h48 c12 0 12 14 -2 14 h-62 c-18 0 -27 -8 -32 -25z"
              className="rt-chair-shell"
            />
            {/* Head group only (subtle tilt when thinking; torso/chair/table stay still) */}
            <g className="rt-head-anim">
              {/* Neck */}
              <path d="M150 158 h16 l3 22 -18 4z" className="rt-skin-shade" />
              {/* Profile head facing right (jaw, chin, nose, forehead) */}
              <path
                d="M144 134 c0 -15 10 -24 24 -22 12 1 18 10 18 19 0 4 4 7 4 10 0 3 -4 4 -4 7 0 7 -4 14 -12 15 -14 2 -28 -8 -30 -29z"
                className="rt-skin"
              />
              {/* Ear */}
              <circle cx="151" cy="140" r="4.5" className="rt-skin-shade" />
              {/* Crisp short swept dark hair */}
              <path
                d="M136 142 c-4 -20 9 -36 30 -34 15 1 24 8 23 18 -6 -2 -10 -4 -18 -3 -10 1 -15 9 -18 19 -2 5 -5 7 -11 7 -3 0 -5 -3 -6 -7z"
                className="rt-hair"
              />
            </g>
            {/* Tailored teal-slate blazer + shoulder (static) */}
            <path
              d="M114 268 c0 -52 14 -88 46 -90 22 -1 38 14 45 40 l16 26 -62 24 c-22 8 -45 6 -45 0z"
              fill="#0f766e"
              className="rt-suit"
            />
            {/* Shirt collar & dark tie accent */}
            <path d="M170 176 l14 24 -9 4 -12 -24z" className="rt-shirt" />
            <path d="M177 184 l7 16 -4 2 -6 -16z" fill="#18181b" />
            {/* Sleeve angled toward left rim of table (static) */}
            <path
              d="M150 202 l18 32 76 6 c8 1 9 14 -2 15 l-84 -3 c-10 -1 -17 -7 -22 -16 l-10 -22z"
              fill="#115e59"
            />
            {/* Resting hand only (subtle motion when thinking) */}
            <g className="rt-hand-anim">
              <path d="M242 239 h22 c6 0 7 9 -2 10 h-20z" className="rt-skin" />
            </g>
            <ellipse cx="164" cy="138" rx="31" ry="33" fill="none" stroke="#14b8a6" strokeWidth="1.7" strokeDasharray="4 4" className="rt-speak-ring" />
            {ds.thinking && <ThinkingDotsSvg x={194} y={104} color="#14b8a6" />}
          </g>

          {/* ==================== FOREGROUND-RIGHT: GEMINI ==================== */}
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
            {/* Swivel base & wheels */}
            <rect x="709" y="302" width="12" height="36" rx="3" className="rt-chair-base" />
            <path d="M715 332 L662 354 L671 359 L715 343 L759 359 L768 354 Z" className="rt-chair-base" />
            <circle cx="666" cy="360" r="4.5" className="rt-hair" />
            <circle cx="764" cy="360" r="4.5" className="rt-hair" />
            <circle cx="715" cy="356" r="4" className="rt-hair" />
            {/* Seated trousers + legs + shoes */}
            <path
              d="M732 268 l-82 2 c-18 1 -28 11 -33 28 l-18 52 20 4 19 -48 11 -16 74 0 c14 0 16 -12 9 -22z"
              className="rt-pants-slate"
            />
            <path
              d="M722 282 l-66 0 c-15 0 -24 8 -30 22 l-28 46 18 8 30 -44 70 0z"
              className="rt-pants-slate-hi"
            />
            <path d="M622 350 h-26 c-7 0 -11 4 -11 9 0 3 2 4 5 4 h32z" className="rt-shoe" />
            <path d="M612 344 l-24 6 c-6 2 -8 7 -4 11 h28z" className="rt-shoe" opacity="0.88" />
            {/* Curved ergonomic chair shell (mirrored) */}
            <path
              d="M776 196 c3 -12 -10 -15 -18 0 l-26 84 c-5 13 -13 17 -28 17 h-48 c-12 0 -12 14 2 14 h62 c18 0 27 -8 32 -25z"
              className="rt-chair-shell"
            />
            <g className="rt-head-anim">
              {/* Neck */}
              <path d="M710 158 h-16 l-3 22 18 4z" className="rt-skin-shade" />
              {/* Profile head facing left */}
              <path
                d="M716 134 c0 -15 -10 -24 -24 -22 -12 1 -18 10 -18 19 0 4 -4 7 -4 10 0 3 4 4 4 7 0 7 4 14 12 15 14 2 28 -8 30 -29z"
                className="rt-skin"
              />
              {/* Ear */}
              <circle cx="709" cy="140" r="4.5" className="rt-skin-shade" />
              {/* Crisp swept brown hair */}
              <path
                d="M724 142 c4 -20 -9 -36 -30 -34 -15 1 -24 8 -23 18 6 -2 10 -4 18 -3 10 1 15 9 18 19 2 5 5 7 11 7 3 0 5 -3 6 -7z"
                className="rt-hair-brown"
              />
            </g>
            {/* Tailored navy-blue blazer (static) */}
            <path
              d="M746 268 c0 -52 -14 -88 -46 -90 -22 -1 -38 14 -45 40 l-16 26 62 24 c22 8 45 6 45 0z"
              fill="#075985"
              className="rt-suit"
            />
            {/* Shirt collar */}
            <path d="M690 176 l-14 24 9 4 12 -24z" className="rt-shirt" />
            {/* Sleeve angled toward right rim of table (static) */}
            <path
              d="M710 202 l-18 32 -76 6 c-8 1 -9 14 2 15 l84 -3 c10 -1 17 -7 22 -16 l10 -22z"
              fill="#0c4a6e"
            />
            <g className="rt-hand-anim">
              <path d="M618 239 h-22 c-6 0 -7 9 2 10 h20z" className="rt-skin" />
            </g>
            <ellipse cx="696" cy="138" rx="31" ry="33" fill="none" stroke="#38bdf8" strokeWidth="1.7" strokeDasharray="4 4" className="rt-speak-ring" />
            {gm.thinking && <ThinkingDotsSvg x={632} y={104} color="#38bdf8" />}
          </g>

          {/* ==================== FRONT-CENTER: KAMU (BACK VIEW) ==================== */}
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
            <rect x="424" y="336" width="12" height="24" rx="3" className="rt-chair-base" />
            <path d="M430 352 L380 364 L388 369 L430 359 L472 369 L480 364 Z" className="rt-chair-base" />
            <circle cx="384" cy="369" r="3.5" className="rt-hair" />
            <circle cx="476" cy="369" r="3.5" className="rt-hair" />
            {/* Dynamic Owner Back Silhouette: Rifqi (midnight-navy suit + short swept hair) vs Laura (warm amber blazer + flowing dark-chestnut hair) */}
            {ownerVariant === "laura" ? (
              <>
                <path
                  d="M382 302 c0 -26 17 -44 48 -44 31 0 48 18 48 44z"
                  fill="#b45309"
                  className="rt-suit"
                />
                <path d="M421 258 h18 l-3 12 h-12z" className="rt-skin-shade" />
                <path
                  d="M407 242 c0 -16 9 -25 23 -25 14 0 23 9 23 25 2 18 0 36 -5 46 h-36 c-5 -10 -7 -28 -5 -46z"
                  fill="#3b231d"
                />
                <path
                  d="M416 226 q14 -5 28 0"
                  fill="none"
                  stroke="#6b4234"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  opacity="0.55"
                />
              </>
            ) : (
              <>
                <path
                  d="M380 302 c0 -28 18 -46 50 -46 32 0 50 18 50 46z"
                  fill="#00223d"
                  className="rt-suit"
                />
                <path d="M417 256 h26 l-5 8 h-16z" fill="#fff9ee" opacity="0.9" />
                <path d="M419 258 h22 l-4 14 h-14z" className="rt-skin-shade" />
                <circle cx="411" cy="240" r="3.5" className="rt-skin-shade" />
                <circle cx="449" cy="240" r="3.5" className="rt-skin-shade" />
                <path
                  d="M411 242 c0 -15 8 -24 19 -24 11 0 19 9 19 24 0 12 -6 20 -19 20 -13 0 -19 -8 -19 -20z"
                  fill="#07171c"
                />
              </>
            )}
            {/* Sleek curved executive backrest */}
            <path
              d="M388 292 c0 -10 8 -16 20 -16 h44 c12 0 20 6 20 16 l-6 46 c-1 7 -6 11 -13 11 h-46 c-7 0 -12 -4 -13 -11z"
              className="rt-chair-user"
            />
            <text x="430" y="319" textAnchor="middle" className="rt-chair-user-lbl">
              {ownerChairLabel}
            </text>
          </g>

          {/* FLOATING LIVE STATUS BADGES (WELL SPACED, ZERO OVERLAP) */}
          <PersonBadgeSvg
            x={116}
            y={78}
            code="DS"
            label="DeepSeek"
            status={ds.status}
            tone={ds.tone}
            selected={selectedSeat === "deepseek"}
            onClick={() => handleSelectSeat("deepseek")}
          />
          <PersonBadgeSvg
            x={196}
            y={30}
            code="ZA"
            label="Z.ai GLM"
            status={za.status}
            tone={za.tone}
            selected={selectedSeat === "zai"}
            onClick={() => handleSelectSeat("zai")}
          />
          <PersonBadgeSvg
            x={664}
            y={30}
            code="NV"
            label="NVIDIA"
            status={nv.status}
            tone={nv.tone}
            selected={selectedSeat === "nvidia"}
            onClick={() => handleSelectSeat("nvidia")}
          />
          <PersonBadgeSvg
            x={744}
            y={78}
            code="GM"
            label="Gemini"
            status={gm.status}
            tone={gm.tone}
            selected={selectedSeat === "gemini"}
            onClick={() => handleSelectSeat("gemini")}
          />
          <PersonBadgeSvg
            x={430}
            y={378}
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
            {dialogueOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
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
                      <User size={12} />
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
                      <AdvisorAvatar id={speakerMeta.id || "deepseek"} ownerVariant={ownerVariant} size={26} />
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
                              <AdvisorAvatar id={rMeta.id || "deepseek"} ownerVariant={ownerVariant} size={20} />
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
                          <AdvisorAvatar id={m.id || "deepseek"} ownerVariant={ownerVariant} size={26} />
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
