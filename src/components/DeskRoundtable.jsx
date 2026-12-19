import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, MessageSquare, User } from "lucide-react";
import { formatRpWhole } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

const SEAT_DEFS = [
  { id: "deepseek", code: "DS", label: "DeepSeek", shortLabel: "DeepSeek", slot: "tl" },
  { id: "nvidia", code: "NV", label: "NVIDIA", shortLabel: "NVIDIA", slot: "tr" },
  { id: "gemini", code: "GM", label: "Gemini", shortLabel: "Gemini", slot: "mr" },
  { id: "zai", code: "ZA", label: "Z.ai GLM", shortLabel: "Z.ai", slot: "ml" },
  { id: "user", code: "KAMU", label: "Kamu", shortLabel: "Kamu", slot: "bc" }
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

function kindToIndonesian(kind) {
  if (kind === "thesis") return "Tesis";
  if (kind === "risk") return "Risiko / Batal";
  return "Temuan";
}

export default function DeskRoundtable({
  symbol = "BBCA",
  tvSymbol = "IDX:BBCA",
  analysisMode = "new_trade",
  running = false,
  stepLabel = "",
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

  // Auto-open live dialogue when a discussion runs or returns results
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

  const isConfiguredMap = {
    deepseek: Boolean(cfgState?.deepseekConfigured),
    nvidia: Boolean(cfgState?.nvidiaConfigured),
    gemini: Boolean(cfgState?.geminiConfigured),
    zai: Boolean(cfgState?.zaiConfigured)
  };

  const modelMap = {
    deepseek: cfgState?.deepseekModel || "deepseek-chat",
    nvidia: cfgState?.nvidiaModel || "nemotron-3-ultra",
    gemini: cfgState?.geminiModel || "gemini-4-hydrogen",
    zai: cfgState?.zaiModel || "z-ai/glm-5.3:free"
  };

  const centerStage = useMemo(() => {
    if (running) {
      if (!marketData) return { title: "1/3 Data Pasar", sub: "Ambil harga, fundamental & berita...", pulse: true };
      if (!plan) return { title: "2/3 Riset 4 Meja", sub: "Tiap AI menyusun poin bernomor...", pulse: true };
      return { title: "3/3 Saling Sanggah", sub: "AI mengaudit klaim meja lain...", pulse: true };
    }
    if (judge && finalVerdict) {
      const counts = judgeMeta?.crossCheck?.counts;
      const sub = counts
        ? `${counts.agreedCount || 0} sepakat · ${counts.correctedCount || 0} koreksi · ${counts.disputedCount || 0} debat`
        : judge.p_win !== undefined
        ? `Estimasi p_win ${Math.round(Number(judge.p_win) * 100)}%`
        : "Konsensus selesai";
      return { title: finalVerdict, sub, pulse: false, isVerdict: true };
    }
    if (plan) {
      return { title: "Ronde 1 Selesai", sub: "Menunggu voting & audit silang...", pulse: false };
    }
    return {
      title: "Meja Siap",
      sub: analysisMode === "audit_position" ? "Mode Audit Posisi" : "4 AI + Kamu",
      pulse: false
    };
  }, [running, marketData, plan, judge, finalVerdict, judgeMeta?.crossCheck?.counts, analysisMode]);

  // Build claim list (from crossCheck matrix if Stage 2 complete, else from Stage 1 strategistViews)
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

  function handleSelectSeat(id) {
    playSoftClick();
    setSelectedSeat((prev) => (prev === id ? "all" : id));
    setDialogueOpen(true);
  }

  return (
    <div className="rt-shell" aria-label="Meja Diskusi 5 Sisi Quad-Brain">
      {/* 5-SEAT PENTAGON ROUNDTABLE */}
      <div className="rt-stage">
        {/* CENTER TABLE */}
        <div
          className={
            "rt-table-core " +
            (centerStage.pulse ? "is-pulsing " : "") +
            (centerStage.isVerdict ? getToneClass(centerStage.title) : "")
          }
        >
          <span className="rt-core-ticker">{tvSymbol}</span>
          <strong className={"rt-core-status " + (centerStage.isVerdict ? getToneClass(centerStage.title) : "")}>
            {centerStage.title}
          </strong>
          <span className="rt-core-sub">{centerStage.sub}</span>
        </div>

        {/* 5 SEAT CARDS */}
        {SEAT_DEFS.map((seat) => {
          const isSelected = selectedSeat === seat.id;
          if (seat.id === "user") {
            return (
              <button
                key={seat.id}
                type="button"
                className={`rt-seat rt-seat-${seat.slot} rt-seat-user ${isSelected ? "is-selected" : ""}`}
                onClick={() => handleSelectSeat("user")}
                title="Lihat konteks & posisi kamu di meja diskusi"
              >
                <div className="rt-seat-head">
                  <span className="rt-avatar is-user">
                    <User size={12} />
                  </span>
                  <div className="rt-seat-meta">
                    <strong>Kamu</strong>
                    <span className="muted">
                      {existingHolding ? `${existingLots} lot · ${existingWeightPct.toFixed(0)}%` : "Investor"}
                    </span>
                  </div>
                  <span className="rt-pill is-user">
                    {existingHolding ? "Audit" : "Rencana"}
                  </span>
                </div>
                <p className="rt-bubble-line">
                  Kas RDN <strong>{formatRpWhole(cashRdnValue)}</strong>
                  {existingHolding
                    ? ` · Avg ${formatRpWhole(existingHolding.avg_price)} (${
                        Number(existingHolding.unrealized_pct) >= 0 ? "+" : ""
                      }${Number(existingHolding.unrealized_pct || 0).toFixed(1)}%)`
                    : ` · Ekuitas ${formatRpWhole(capitalNum)}`}
                </p>
              </button>
            );
          }

          const sv = strategistByBrain[seat.id];
          const jv = judgeByBrain[seat.id];
          const configured = isConfiguredMap[seat.id];
          let pillText = configured ? "Siap" : "Off";
          let pillTone = configured ? "" : "is-muted";
          let speech = configured
            ? shortModelName(modelMap[seat.id])
            : "API Key belum diisi";
          let isThinking = false;

          if (running && configured) {
            if (!marketData) {
              pillText = "Tunggu";
              speech = "Menunggu data pasar...";
            } else if (!sv) {
              pillText = "Riset...";
              pillTone = "is-warn";
              speech = "Menyusun tesis & klaim...";
              isThinking = true;
            } else if (!jv && sv.ok) {
              pillText = "Audit...";
              pillTone = "is-warn";
              speech = sv.plan?.thesis || "Meng-crosscheck poin AI lain...";
              isThinking = true;
            }
          }

          if (jv) {
            if (jv.ok) {
              pillText =
                analysisMode === "audit_position"
                  ? jv.judge?.position_action || jv.judge?.verdict || "HOLD"
                  : jv.judge?.verdict || "NO-GO";
              pillTone = getToneClass(pillText);
              speech = jv.judge?.avg_down_verdict || jv.judge?.thesis || "Selesai menilai.";
            } else {
              pillText = jv.isBilling ? "402" : jv.isQuota ? "Quota" : "Skip";
              pillTone = "is-warn";
              speech = jv.error || "Dilewati pada ronde ini.";
            }
          } else if (sv && !running) {
            if (sv.ok) {
              pillText = String(sv.plan?.direction || "neutral").toUpperCase();
              pillTone = getToneClass(pillText);
              speech = sv.plan?.thesis || "Klaim ronde 1 siap.";
            } else {
              pillText = sv.isBilling ? "402" : sv.isQuota ? "Quota" : "Skip";
              pillTone = "is-warn";
              speech = sv.error || "Dilewati.";
            }
          }

          return (
            <button
              key={seat.id}
              type="button"
              className={`rt-seat rt-seat-${seat.slot} rt-brand-${seat.id} ${isSelected ? "is-selected" : ""} ${
                isThinking ? "is-thinking" : ""
              } ${!configured && !sv && !jv ? "is-off" : ""}`}
              onClick={() => handleSelectSeat(seat.id)}
              title={`Klik untuk filter ucapan ${seat.label}`}
            >
              <div className="rt-seat-head">
                <span className={`rt-avatar is-${seat.id}`}>{seat.code}</span>
                <div className="rt-seat-meta">
                  <strong>{seat.label}</strong>
                  <span className="muted">
                    {shortModelName(jv?.model || sv?.model || modelMap[seat.id])}
                    {jv?.ok && jv.judge?.revised_stance === "UBAH" ? " · Revisi" : ""}
                  </span>
                </div>
                <span className={`rt-pill ${pillTone}`}>{pillText}</span>
              </div>
              <p className="rt-bubble-line">{speech}</p>
            </button>
          );
        })}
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
                : "Klik meja mana pun untuk fokus"}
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
              {/* KAMU'S OPENING STATEMENT */}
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

              {/* EMPTY / WAITING STATE */}
              {!hasAnyDiscussion && selectedSeat !== "user" && (
                <div className="rt-empty muted">
                  Klik <strong>Jalankan Analisis</strong> atau <strong>Audit Posisi</strong> di atas.
                  Keempat AI akan membuka pendapatnya masing-masing lalu saling menyanggah poin AI lain langsung di sini.
                </div>
              )}

              {/* STAGE 1 CLAIMS + STAGE 2 THREADED CROSS-CHECK REPLIES */}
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

              {/* FALLBACK: IF DUAL-BRAIN / JUDGE VIEWS WITHOUT CLAIM CATALOG */}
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

              {/* STANCE REVISIONS & BLIND SPOTS */}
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
