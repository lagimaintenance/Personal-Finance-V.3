import React, { useId, useState } from "react";
import {
  ADVISOR_CAST_META,
  resolveOwnerVariant,
  getOwnerFirstName,
  inferAdvisorIdFromTag,
  resolveAiMessageSpeakerId
} from "../utils/advisorCast";
import {
  AdvisorCharacter,
  AdvisorCharacterGroup,
  TURN_CYCLE,
  getCharacterPose,
  resolveCharacterId
} from "./characters/AdvisorCharacter";

export {
  ADVISOR_CAST_META,
  resolveOwnerVariant,
  getOwnerFirstName,
  inferAdvisorIdFromTag,
  resolveAiMessageSpeakerId,
  AdvisorCharacter,
  AdvisorCharacterGroup,
  getCharacterPose,
  resolveCharacterId
};

/**
 * Reusable circular avatar bust for any advisor or owner (Rifqi / Laura).
 * Uses real multi-pose vector character bust crop.
 */
export function AdvisorAvatar({
  id = "deepseek",
  ownerVariant = "rifqi",
  size = 28,
  ring = false,
  thinking = false,
  pose = "front",
  className = "",
  title = ""
}) {
  const safeId = ADVISOR_CAST_META[id] ? id : "deepseek";
  const meta = ADVISOR_CAST_META[safeId];
  const resolvedTitle =
    title ||
    (safeId === "user"
      ? ownerVariant === "laura"
        ? "Laura · Pemilik Akun"
        : "Rifqi · Pemilik Akun"
      : `${meta.name} · ${meta.role}`);

  return (
    <span
      className={`adv-avatar is-${safeId} ${ring ? "has-ring" : ""} ${thinking ? "is-thinking" : ""} ${className}`.trim()}
      style={{
        width: size,
        height: size,
        backgroundColor: meta.bgTint,
        "--adv-accent": meta.accent,
        "--adv-tint": meta.bgTint
      }}
      title={resolvedTitle}
      aria-hidden={title ? undefined : "true"}
    >
      <AdvisorCharacter
        id={safeId}
        ownerVariant={ownerVariant}
        pose={pose}
        crop="bust"
        motion={thinking ? "thinking" : "none"}
        showShadow={false}
        width={size}
        height={size}
        className="adv-avatar-svg"
      />
    </span>
  );
}

/**
 * Overlapping avatar stack for Multi-AI Council, Desk Verification Badge, and summary strips.
 */
export function AdvisorStack({
  ids = ["deepseek", "nvidia", "gemini", "zai"],
  ownerVariant = "rifqi",
  size = 24,
  moderatorId = "",
  className = ""
}) {
  return (
    <span className={`adv-stack ${className}`.trim()} aria-hidden="true">
      {ids.map((id) => (
        <AdvisorAvatar
          key={id}
          id={id}
          ownerVariant={ownerVariant}
          size={size}
          ring={Boolean(moderatorId && moderatorId === id)}
          className="adv-stack-item"
        />
      ))}
    </span>
  );
}

/**
 * Editorial flat-vector Login Banner — 4 AI Advisors flanking the Owner (Rifqi / Laura).
 * Half-body ensemble using the authentic extracted vector characters.
 */
export function LoginCastHeader({ ownerVariant = "rifqi" }) {
  const ownerLabel = ownerVariant === "laura" ? "Laura" : "Kamu";

  return (
    <div className="adv-login-stage" aria-hidden="true">
      <div className="adv-login-cast-ensemble">
        <div className="adv-login-figure is-side" style={{ "--adv-tint": ADVISOR_CAST_META.deepseek.bgTint }}>
          <AdvisorCharacter
            id="deepseek"
            pose="action"
            crop="half"
            motion="idle"
            width={50}
            height={66}
          />
        </div>
        <div className="adv-login-figure is-mid" style={{ "--adv-tint": ADVISOR_CAST_META.zai.bgTint }}>
          <AdvisorCharacter
            id="zai"
            pose="present"
            crop="half"
            motion="idle"
            width={54}
            height={72}
          />
        </div>
        <div className="adv-login-figure is-center" style={{ "--adv-tint": ADVISOR_CAST_META.user.bgTint }}>
          <AdvisorCharacter
            id="user"
            ownerVariant={ownerVariant}
            pose="front"
            crop="half"
            motion="idle"
            width={62}
            height={82}
          />
        </div>
        <div className="adv-login-figure is-mid" style={{ "--adv-tint": ADVISOR_CAST_META.nvidia.bgTint }}>
          <AdvisorCharacter
            id="nvidia"
            pose="present"
            flipX
            crop="half"
            motion="idle"
            width={54}
            height={72}
          />
        </div>
        <div className="adv-login-figure is-side" style={{ "--adv-tint": ADVISOR_CAST_META.gemini.bgTint }}>
          <AdvisorCharacter
            id="gemini"
            pose="present"
            flipX
            crop="half"
            motion="idle"
            width={50}
            height={66}
          />
        </div>
      </div>
      <div className="adv-login-horizon" />
      <div className="adv-login-caption">
        <span>Tim Analis AI Pribadi</span>
        <span className="adv-login-sep">·</span>
        <span>4 Agen + {ownerLabel}</span>
      </div>
    </div>
  );
}

/**
 * Compact Stand-Up Briefing Header for Morning Guard Modal:
 * NVIDIA (Risiko) & Gemini (Pasar) briefing the owner (Rifqi / Laura).
 */
export function MorningBriefCastScene({ ownerVariant = "rifqi", hasAlerts = false }) {
  return (
    <div className={`adv-mg-brief ${hasAlerts ? "has-alerts" : "is-calm"}`}>
      <div className="adv-mg-brief-cast" aria-hidden="true">
        <div className="adv-mg-char" style={{ "--adv-accent": ADVISOR_CAST_META.nvidia.accent }}>
          <AdvisorCharacter
            id="nvidia"
            pose={hasAlerts ? "action" : "present"}
            crop="half"
            motion={hasAlerts ? "present" : "idle"}
            width={38}
            height={50}
          />
        </div>
        <div className="adv-mg-char" style={{ "--adv-accent": ADVISOR_CAST_META.gemini.accent }}>
          <AdvisorCharacter
            id="gemini"
            pose={hasAlerts ? "present" : "action"}
            crop="half"
            motion={hasAlerts ? "idle" : "celebrate"}
            width={38}
            height={50}
          />
        </div>
        <div className="adv-mg-char is-owner" style={{ "--adv-accent": ADVISOR_CAST_META.user.accent }}>
          <AdvisorCharacter
            id="user"
            ownerVariant={ownerVariant}
            pose="side"
            crop="half"
            motion="idle"
            width={38}
            height={50}
          />
        </div>
      </div>
      <div className="adv-mg-brief-copy">
        <strong>{hasAlerts ? "NVIDIA & Gemini · Siaga Risiko Pagi" : "NVIDIA & Gemini · Posisi Terjaga"}</strong>
        <span>
          {hasAlerts
            ? "Ada posisi butuh cek batas rugi sebelum sesi IDX berjalan."
            : "Tidak ada alarm loss kritis — disiplin eksekusi tetap on-track."}
        </span>
      </div>
    </div>
  );
}

/**
 * Relaxed flat-vector Empty State Scene (Rifqi or Laura standing by desk with coffee cup & ledger pad).
 * Clicking the character rotates through poses (front -> present -> side -> back).
 */
export function OwnerCoffeeEmptyScene({
  ownerVariant = "rifqi",
  title = "Belum ada transaksi di filter ini",
  subtitle = "Ubah filter bulan/sumber atau catat transaksi baru kapan saja."
}) {
  const uid = useId();
  const clipId = `advEmptyClip_${ownerVariant}_${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [turnIdx, setTurnIdx] = useState(1); // start in relaxed present pose
  const turnStep = TURN_CYCLE[turnIdx % TURN_CYCLE.length];

  return (
    <div className="adv-empty-scene">
      <div
        className="adv-empty-art adv-empty-interactive"
        onClick={() => setTurnIdx((prev) => (prev + 1) % TURN_CYCLE.length)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setTurnIdx((prev) => (prev + 1) % TURN_CYCLE.length);
          }
        }}
        title={`Pose ${turnStep.label} — klik untuk memutar karakter`}
      >
        <svg viewBox="0 0 200 128" width="184" height="118" className="adv-empty-svg">
          <defs>
            <clipPath id={clipId}>
              <rect x="35" y="0" width="130" height="86" rx="10" />
            </clipPath>
          </defs>
          <ellipse cx="100" cy="112" rx="74" ry="8" fill="currentColor" opacity="0.08" />
          <g clipPath={`url(#${clipId})`} className="adv-char--idle">
            <AdvisorCharacterGroup
              id="user"
              ownerVariant={ownerVariant}
              pose={turnStep.pose}
              flipX={turnStep.flipX}
              showShadow={false}
              x={64}
              y={4}
              scale={0.4}
            />
          </g>
          {/* Desk surface in front of character */}
          <rect x="24" y="86" width="152" height="6" rx="3" fill="currentColor" opacity="0.18" />
          {/* Ledger notepad */}
          <rect
            x="122"
            y="64"
            width="38"
            height="22"
            rx="4"
            fill="var(--bg-subtle)"
            stroke="var(--border-strong)"
            strokeWidth="1.2"
          />
          <line x1="128" y1="71" x2="154" y2="71" stroke="#10b981" strokeWidth="2" strokeLinecap="round" />
          <line x1="128" y1="78" x2="145" y2="78" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.35" />
          {/* Steaming coffee cup */}
          <rect
            x="40"
            y="70"
            width="16"
            height="16"
            rx="3.5"
            fill="#fff9ee"
            stroke="var(--border-strong)"
            strokeWidth="1.2"
          />
          <path d="M56 74 C61 74 61 81 56 81" fill="none" stroke="var(--border-strong)" strokeWidth="1.4" />
          <path d="M45 66 Q47 61 45 58" fill="none" stroke="#10b981" strokeWidth="1.3" strokeLinecap="round" opacity="0.7" />
          <path d="M51 66 Q53 61 51 58" fill="none" stroke="#10b981" strokeWidth="1.3" strokeLinecap="round" opacity="0.45" />
        </svg>
      </div>
      <div className="adv-empty-title">{title}</div>
      <div className="adv-empty-sub muted">{subtitle}</div>
    </div>
  );
}
