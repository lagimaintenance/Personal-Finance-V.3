import React, { useState, useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { X, ChevronLeft, ChevronRight, Eye, EyeOff, Flame, Award, TrendingUp, ShoppingBag, Repeat } from "lucide-react";
import { formatRpWhole, formatCompactRp } from "../utils/formatters";
import { playSoftClick, playCelebrateChime } from "../utils/soundFx";
import {
  AdvisorCharacter,
  AdvisorStack,
  resolveOwnerVariant,
  getOwnerFirstName
} from "./AdvisorCast";

const TOTAL_SLIDES = 5;

const CONFETTI_PIECES = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  x: (i * 19 + 7) % 100,
  delay: (i % 6) * 0.08,
  rotate: ((i * 47) % 180) - 90,
  hue: i % 3 === 0 ? "var(--accent-green)" : i % 3 === 1 ? "var(--accent-blue)" : "var(--accent-amber)"
}));

const STORY_HOSTS = [
  { id: "deepseek", role: "Audit Belanja & Angka", pose: "present", motion: "present" },
  { id: "gemini", role: "Pola & Kebiasaan", pose: "action", motion: "celebrate" },
  { id: "nvidia", role: "Sorotan Portofolio", pose: "action", motion: "present" },
  { id: "user", role: "Disiplin Harian", pose: "front", motion: "idle" },
  { id: "zai", role: "Coach & Rapor Akhir", pose: "present", motion: "idle", showStack: true }
];

export default function MonthlyStoryModal({
  open,
  onClose,
  storyData,
  initialMasked = false,
  maskFn,
  accountSettings = null
}) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [storyMasked, setStoryMasked] = useState(initialMasked);

  useEffect(() => {
    if (open) {
      setSlideIdx(0);
      setStoryMasked(initialMasked);
    }
  }, [open, initialMasked]);

  useEffect(() => {
    if (!open) return;
    if (slideIdx === 4 && (storyData?.grade?.letter === "S" || storyData?.grade?.letter === "A")) {
      playCelebrateChime();
    }
  }, [open, slideIdx, storyData?.grade?.letter]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" || e.key === " ") {
        e.preventDefault();
        setSlideIdx((i) => Math.min(TOTAL_SLIDES - 1, i + 1));
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSlideIdx((i) => Math.max(0, i - 1));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !storyData) return null;

  const fmt = (val) => (storyMasked && maskFn ? maskFn(val) : val);

  const goPrev = () => {
    playSoftClick();
    setSlideIdx((i) => Math.max(0, i - 1));
  };

  const goNext = () => {
    playSoftClick();
    if (slideIdx < TOTAL_SLIDES - 1) {
      setSlideIdx((i) => i + 1);
    } else {
      onClose();
    }
  };

  const slides = [
    // Slide 0: Biggest Splurge
    {
      kicker: "01 · Belanja Terbesar",
      icon: ShoppingBag,
      tone: "neutral",
      render: () => (
        <div className="story-slide-body">
          <p className="story-lead">Transaksi tunggal terbesar bulan {storyData.monthLabel}</p>
          {storyData.biggestSplurge ? (
            <>
              <div className="story-big-num num-cell">
                {fmt(formatRpWhole(storyData.biggestSplurge.amount))}
              </div>
              <div className="story-highlight-title">{storyData.biggestSplurge.desc}</div>
              <div className="story-meta-line muted">
                <span>{storyData.biggestSplurge.categoryName}</span>
                <span>·</span>
                <span>{storyData.biggestSplurge.dateLabel}</span>
              </div>
            </>
          ) : (
            <div className="story-highlight-title">Belum ada pengeluaran konsumsi bulan ini</div>
          )}
          <div className="story-foot-stat num-cell">
            <span>Total konsumsi bulan ini</span>
            <strong>{fmt(formatRpWhole(storyData.consumptionExpense))}</strong>
          </div>
        </div>
      )
    },
    // Slide 1: Most Visited Merchant
    {
      kicker: "02 · Langganan Favorit",
      icon: Repeat,
      tone: "blue",
      render: () => (
        <div className="story-slide-body">
          <p className="story-lead">Tempat atau pos paling sering muncul di mutasimu</p>
          {storyData.topMerchant ? (
            <>
              <div className="story-big-num num-cell">{storyData.topMerchant.count}×</div>
              <div className="story-highlight-title">{storyData.topMerchant.label}</div>
              <div className="story-meta-line muted num-cell">
                <span>Total di pos ini</span>
                <strong>{fmt(formatRpWhole(storyData.topMerchant.total))}</strong>
              </div>
            </>
          ) : (
            <div className="story-highlight-title">Belum ada pola berulang bulan ini</div>
          )}
          {storyData.topMerchants.length > 1 && (
            <div className="story-rank-list num-cell">
              {storyData.topMerchants.slice(1).map((m) => (
                <div key={m.label} className="story-rank-row">
                  <span>{m.label}</span>
                  <span className="muted">
                    {m.count}× · {fmt(formatCompactRp(m.total))}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )
    },
    // Slide 2: Portfolio Winner & Loser
    {
      kicker: "03 · Sorotan Portofolio",
      icon: TrendingUp,
      tone: "emerald",
      render: () => {
        const pf = storyData.portfolioSpotlight;
        return (
          <div className="story-slide-body">
            <p className="story-lead">Performa portofolio periode {pf.periodLabel}</p>
            <div className={`story-big-num num-cell ${pf.totalUnrealized >= 0 ? "text-success" : "text-danger"}`}>
              {pf.totalUnrealized >= 0 ? "+" : ""}
              {pf.pctTotal}%
            </div>
            <div className="story-meta-line muted num-cell">
              <span>Nilai aset {fmt(formatCompactRp(pf.totalAset))}</span>
              <span>·</span>
              <span>
                P/L {pf.totalUnrealized >= 0 ? "+" : ""}
                {fmt(formatCompactRp(pf.totalUnrealized))}
              </span>
            </div>

            <div className="story-duo-cards num-cell">
              <div className="story-duo-cell">
                <span className="muted">Paling Cuan</span>
                {pf.topWinner ? (
                  <>
                    <strong>{pf.topWinner.symbol}</strong>
                    <span className={pf.topWinner.pct >= 0 ? "text-success" : "text-danger"}>
                      {pf.topWinner.pct >= 0 ? "+" : ""}
                      {pf.topWinner.pct.toFixed(1)}% ({fmt(formatCompactRp(pf.topWinner.rp))})
                    </span>
                  </>
                ) : (
                  <span className="muted">—</span>
                )}
              </div>
              <div className="story-duo-cell">
                <span className="muted">Paling Tertinggal</span>
                {pf.topLoser ? (
                  <>
                    <strong>{pf.topLoser.symbol}</strong>
                    <span className={pf.topLoser.pct >= 0 ? "text-success" : "text-danger"}>
                      {pf.topLoser.pct >= 0 ? "+" : ""}
                      {pf.topLoser.pct.toFixed(1)}% ({fmt(formatCompactRp(pf.topLoser.rp))})
                    </span>
                  </>
                ) : (
                  <span className="muted">—</span>
                )}
              </div>
            </div>
          </div>
        );
      }
    },
    // Slide 3: No-Spend Streak & Rhythm
    {
      kicker: "04 · Ritme Puasa Jajan",
      icon: Flame,
      tone: "amber",
      render: () => (
        <div className="story-slide-body">
          <p className="story-lead">Hari tanpa transaksi konsumsi di {storyData.monthLabel}</p>
          <div className="story-big-num num-cell">{storyData.streak.noSpendDays} hari</div>
          <div className="story-highlight-title">
            Rekor beruntun: {storyData.streak.longestNoSpendStreak} hari Rp 0
          </div>
          <div className="story-foot-stat num-cell">
            <span>Pola akhir pekan vs hari kerja</span>
            <strong className={storyData.streak.weekendSpikePct > 30 ? "text-warning" : "text-success"}>
              {storyData.streak.weekendSpikePct > 0 ? "+" : ""}
              {storyData.streak.weekendSpikePct}%
            </strong>
          </div>
        </div>
      )
    },
    // Slide 4: Final Financial Grade
    {
      kicker: "05 · Rapor Keuangan",
      icon: Award,
      tone: storyData.grade.letter === "S" || storyData.grade.letter === "A" ? "emerald" : "neutral",
      render: () => (
        <div className="story-slide-body">
          <p className="story-lead">Evaluasi menyeluruh {storyData.monthLabel}</p>
          <div className={`story-grade-badge grade-${storyData.grade.letter.toLowerCase()}`}>
            {storyData.grade.letter}
          </div>
          <div className="story-highlight-title">{storyData.grade.title}</div>
          <p className="muted story-grade-desc">{storyData.grade.summary}</p>
          <div className="story-grade-stats num-cell">
            <div>
              <span className="muted">Savings Rate</span>
              <strong>{storyData.savingsRate}%</strong>
            </div>
            <div>
              <span className="muted">Plafon Terpakai</span>
              <strong>
                {storyData.grade.budgetUsedPct !== null ? `${storyData.grade.budgetUsedPct}%` : "—"}
              </strong>
            </div>
            <div>
              <span className="muted">Setor Invest</span>
              <strong>{fmt(formatCompactRp(storyData.investOutflow))}</strong>
            </div>
          </div>
        </div>
      )
    }
  ];

  const active = slides[slideIdx];
  const Icon = active.icon;
  const ownerVariant = resolveOwnerVariant(accountSettings);
  const ownerFirst = getOwnerFirstName(accountSettings);
  const activeHost = STORY_HOSTS[slideIdx] || STORY_HOSTS[0];
  const hostName =
    activeHost.id === "user"
      ? ownerFirst
      : activeHost.id === "deepseek"
        ? "DeepSeek"
        : activeHost.id === "gemini"
          ? "Gemini"
          : activeHost.id === "nvidia"
            ? "NVIDIA"
            : "Z.ai";
  const showCelebration =
    slideIdx === 4 && (storyData.grade.letter === "S" || storyData.grade.letter === "A");

  return (
    <div
      className="story-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Monthly Story ${storyData.monthLabel}`}
      onClick={onClose}
    >
      <motion.div
        className={`story-card tone-${active.tone}`}
        initial={{ opacity: 0, scale: 0.94, y: 18 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 14 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        data-testid="monthly-story-modal"
      >
        {/* Subtle confetti shower on Grade S / A */}
        {showCelebration && (
          <div className="story-confetti" aria-hidden="true">
            {CONFETTI_PIECES.slice(0, 12).map((p) => (
              <span
                key={p.id}
                className="story-confetti-piece"
                style={{
                  left: `${p.x}%`,
                  background: p.hue,
                  animationDelay: `${p.delay}s`,
                  "--rot": `${p.rotate}deg`
                }}
              />
            ))}
          </div>
        )}

        {/* Top Progress Bars */}
        <div className="story-progress-row" role="tablist" aria-label="Slide Story">
          {slides.map((s, idx) => (
            <button
              key={s.kicker}
              type="button"
              className="story-prog-seg"
              onClick={() => {
                playSoftClick();
                setSlideIdx(idx);
              }}
              aria-label={`Slide ${idx + 1}: ${s.kicker}`}
              aria-selected={idx === slideIdx}
            >
              <span
                className={`story-prog-fill ${
                  idx < slideIdx ? "is-done" : idx === slideIdx ? "is-active" : ""
                }`}
              />
            </button>
          ))}
        </div>

        {/* Header */}
        <div className="story-head">
          <div className="story-head-left">
            <Icon size={16} className="story-head-icon" />
            <span>{active.kicker}</span>
          </div>
          <div className="story-head-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                playSoftClick();
                setStoryMasked((v) => !v);
              }}
              title={storyMasked ? "Tampilkan angka asli" : "Sembunyikan nominal (aman untuk screenshot)"}
              aria-label={storyMasked ? "Tampilkan angka" : "Sembunyikan nominal"}
            >
              {storyMasked ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              title="Tutup Story (Esc)"
              aria-label="Tutup Story"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Dedicated Editorial Cast Host per Slide */}
        <div className="story-host-strip">
          <div className="story-host-left">
            <div className="story-host-char">
              <AdvisorCharacter
                key={activeHost.id}
                id={activeHost.id}
                ownerVariant={ownerVariant}
                pose={activeHost.pose}
                crop="half"
                motion={activeHost.motion}
                interactive
                width={44}
                height={56}
                title={`${hostName} · ${activeHost.role}`}
              />
            </div>
            <div className="story-host-meta">
              <strong>{hostName}</strong>
              <span>{activeHost.role}</span>
            </div>
          </div>
          {activeHost.showStack && (
            <AdvisorStack
              ids={["deepseek", "nvidia", "gemini", "zai"]}
              ownerVariant={ownerVariant}
              size={22}
              moderatorId="zai"
            />
          )}
        </div>

        {/* Slide Content with AnimatePresence */}
        <div className="story-stage">
          <AnimatePresence mode="wait">
            <motion.div
              key={slideIdx}
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -18 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="story-slide-anim"
            >
              {active.render()}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Footer Controls */}
        <div className="story-nav-foot">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={goPrev}
            disabled={slideIdx === 0}
          >
            <ChevronLeft size={14} />
            <span>Sebelumnya</span>
          </button>

          <span className="muted num-cell">
            {slideIdx + 1} / {TOTAL_SLIDES}
          </span>

          <button type="button" className="btn btn-primary btn-sm" onClick={goNext}>
            <span>{slideIdx === TOTAL_SLIDES - 1 ? "Selesai" : "Lanjut"}</span>
            {slideIdx < TOTAL_SLIDES - 1 && <ChevronRight size={14} />}
          </button>
        </div>
      </motion.div>
    </div>
  );
}
