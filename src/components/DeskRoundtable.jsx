import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, MessageSquare } from "lucide-react";
import { formatRpWhole } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";
import {
  AdvisorAvatar,
  AdvisorCharacterGroup,
  resolveOwnerVariant,
  getOwnerFirstName
} from "./AdvisorCast";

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
          <defs>
            <clipPath id="rtBackSeatClip">
              <rect x="0" y="0" width="860" height="248" />
            </clipPath>
            <clipPath id="rtUserSeatClip">
              <rect x="330" y="180" width="200" height="175" />
            </clipPath>
          </defs>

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
            <g className="rt-head-anim" clipPath="url(#rtBackSeatClip)">
              <AdvisorCharacterGroup
                id="zai"
                pose={za.thinking ? "present" : selectedSeat === "zai" ? "action" : "front"}
                showShadow={false}
                x={269}
                y={114}
                scale={0.54}
              />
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
            <g className="rt-head-anim" clipPath="url(#rtBackSeatClip)">
              <AdvisorCharacterGroup
                id="nvidia"
                pose={nv.thinking ? "action" : selectedSeat === "nvidia" ? "present" : "front"}
                flipX
                showShadow={false}
                x={492}
                y={98}
                scale={0.58}
              />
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
            <g className={ds.thinking ? "rt-head-anim" : undefined}>
              <AdvisorCharacterGroup
                id="deepseek"
                pose={ds.thinking ? "present" : selectedSeat === "deepseek" ? "action" : "side"}
                flipX={!ds.thinking && selectedSeat !== "deepseek"}
                showShadow={false}
                x={104}
                y={98}
                scale={0.66}
              />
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
            <g className={gm.thinking ? "rt-head-anim" : undefined}>
              <AdvisorCharacterGroup
                id="gemini"
                pose={gm.thinking ? "present" : selectedSeat === "gemini" ? "action" : "side"}
                showShadow={false}
                x={637}
                y={98}
                scale={0.66}
              />
            </g>
            <ellipse cx="696" cy="138" rx="31" ry="33" fill="none" stroke="#38bdf8" strokeWidth="1.7" strokeDasharray="4 4" className="rt-speak-ring" />
            {gm.thinking && <ThinkingDotsSvg x={632} y={104} color="#38bdf8" />}
          </g>

          {/* ==================== FRONT-CENTER: KAMU (TURNS AROUND WHEN SELECTED) ==================== */}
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
            {/* Authentic Rifqi / Laura vector figure facing whiteboard (back), turning to present when selected */}
            <g clipPath="url(#rtUserSeatClip)">
              <AdvisorCharacterGroup
                id="user"
                ownerVariant={ownerVariant}
                pose={selectedSeat === "user" ? "present" : "back"}
                showShadow={false}
                x={369}
                y={188}
                scale={0.68}
              />
            </g>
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
          <AdvisorAvatar id={spotlightMeta.id} ownerVariant={ownerVariant} size={22} ring />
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
                    <AdvisorAvatar id="user" ownerVariant={ownerVariant} size={24} />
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
