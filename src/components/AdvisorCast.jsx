import React, { useId } from "react";
import {
  ADVISOR_CAST_META,
  resolveOwnerVariant,
  getOwnerFirstName,
  inferAdvisorIdFromTag,
  resolveAiMessageSpeakerId
} from "../utils/advisorCast";

export {
  ADVISOR_CAST_META,
  resolveOwnerVariant,
  getOwnerFirstName,
  inferAdvisorIdFromTag,
  resolveAiMessageSpeakerId
};

/**
 * Crisp zero-outline flat geometric editorial character bust (viewBox 0 0 80 80),
 * faithful to the flat-business-people vector art style (#fc9f70 skin, #f28f61 shading,
 * #00223d / role-toned tailored blazers, #fff9ee shirts, sculpted dark/chestnut hair).
 */
function CharacterBustPaths({ id, ownerVariant = "rifqi" }) {
  // 1. DEEPSEEK — Male Quant Analyst (swept midnight hair, sleek glasses, deep teal suit)
  if (id === "deepseek") {
    return (
      <g>
        <path d="M12 82 C13 61 24 53 40 53 C56 53 67 61 68 82 Z" fill="#0f766e" />
        <path d="M40 53 C56 53 67 61 68 82 L40 82 Z" fill="#115e59" opacity="0.55" />
        <polygon points="32,53 48,53 40,74" fill="#fff9ee" />
        <polygon points="37.5,56 42.5,56 41.2,76 38.8,76" fill="#00223d" />
        <polygon points="38.2,54 41.8,54 42.4,57.5 37.6,57.5" fill="#14b8a6" />
        <path d="M31 53 L26 67 L38 75 L34 55 Z" fill="#0d9488" opacity="0.72" />
        <path d="M49 53 L54 67 L42 75 L46 55 Z" fill="#0d9488" opacity="0.52" />
        <path d="M34 44 H46 V55 C46 58 34 58 34 55 Z" fill="#f28f61" />
        <circle cx="24.5" cy="34.5" r="3.4" fill="#f28f61" />
        <circle cx="55.5" cy="34.5" r="3.4" fill="#f28f61" />
        <path d="M25 32 C25 19 32 14 40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 C31.5 49 25 43 25 32 Z" fill="#fc9f70" />
        <path d="M40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 L40 14 Z" fill="#f28f61" opacity="0.28" />
        <path d="M23.5 31 C22.5 18 30 10.5 41.5 10.5 C51.5 10.5 57.5 16.5 56.5 31 C54.2 26 51.5 22 47 21.5 C40 20.8 33 23.5 26 26.5 C25 28 24.5 29.8 23.5 31 Z" fill="#07171c" />
        <rect x="28.5" y="29.5" width="9.5" height="6.2" rx="2" fill="rgba(255,249,238,0.16)" stroke="#07171c" strokeWidth="1.5" />
        <rect x="42" y="29.5" width="9.5" height="6.2" rx="2" fill="rgba(255,249,238,0.16)" stroke="#07171c" strokeWidth="1.5" />
        <line x1="38" y1="32.2" x2="42" y2="32.2" stroke="#07171c" strokeWidth="1.4" />
        <circle cx="33.3" cy="32.7" r="1.45" fill="#07171c" />
        <circle cx="46.7" cy="32.7" r="1.45" fill="#07171c" />
        <path d="M36.5 40.5 Q40 43 43.5 40.5" fill="none" stroke="#6e3a28" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    );
  }

  // 2. NVIDIA — Male Risk Strategist (modern styled warm-brown hair, forest-emerald blazer)
  if (id === "nvidia") {
    return (
      <g>
        <path d="M12 82 C13 61 24 53 40 53 C56 53 67 61 68 82 Z" fill="#14532d" />
        <path d="M40 53 C56 53 67 61 68 82 L40 82 Z" fill="#052e16" opacity="0.45" />
        <polygon points="32,53 48,53 40,73" fill="#fff9ee" />
        <polygon points="37.8,56 42.2,56 41.2,76 38.8,76" fill="#10b981" />
        <path d="M31 53 L26 67 L38 75 L34 55 Z" fill="#166534" />
        <path d="M49 53 L54 67 L42 75 L46 55 Z" fill="#166534" opacity="0.72" />
        <path d="M34 44 H46 V55 C46 58 34 58 34 55 Z" fill="#f28f61" />
        <circle cx="24.5" cy="34.5" r="3.4" fill="#f28f61" />
        <circle cx="55.5" cy="34.5" r="3.4" fill="#f28f61" />
        <path d="M25 32 C25 19 32 14 40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 C31.5 49 25 43 25 32 Z" fill="#fc9f70" />
        <path d="M40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 L40 14 Z" fill="#f28f61" opacity="0.28" />
        <path d="M24 32 C22.5 20 27 11.5 39 10.5 C49 9.5 57.5 15 56 32 C54 25.5 51 22 45.5 21 C38 19.5 31 23 26.5 26 C25.2 27.8 24.5 30 24 32 Z" fill="#4a2c22" />
        <path d="M29 14.5 C34 11.5 43 11.5 49 14.5 C44 14 36 14.5 29 14.5 Z" fill="#6b4234" opacity="0.55" />
        <path d="M30 28.5 Q33.5 27.3 36.8 28.6" fill="none" stroke="#3b221a" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M43.2 28.6 Q46.5 27.3 50 28.5" fill="none" stroke="#3b221a" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="33.5" cy="32.8" r="1.55" fill="#07171c" />
        <circle cx="46.5" cy="32.8" r="1.55" fill="#07171c" />
        <path d="M36.5 40.8 Q40.5 42.6 44 39.8" fill="none" stroke="#6e3a28" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    );
  }

  // 3. GEMINI — Male Context Strategist (midnight navy reference suit, sky-blue tie)
  if (id === "gemini") {
    return (
      <g>
        <path d="M12 82 C13 61 24 53 40 53 C56 53 67 61 68 82 Z" fill="#00223d" />
        <path d="M40 53 C56 53 67 61 68 82 L40 82 Z" fill="#00162c" opacity="0.6" />
        <polygon points="32,53 48,53 40,73" fill="#fff9ee" />
        <polygon points="37.8,56 42.2,56 41.2,76 38.8,76" fill="#38bdf8" />
        <path d="M31 53 L26 67 L38 75 L34 55 Z" fill="#075985" opacity="0.72" />
        <path d="M49 53 L54 67 L42 75 L46 55 Z" fill="#075985" opacity="0.52" />
        <polygon points="52,67 59,67 57.5,64 53.5,64" fill="#8cc2d4" />
        <path d="M34 44 H46 V55 C46 58 34 58 34 55 Z" fill="#f28f61" />
        <circle cx="24.5" cy="34.5" r="3.4" fill="#f28f61" />
        <circle cx="55.5" cy="34.5" r="3.4" fill="#f28f61" />
        <path d="M25 32 C25 19 32 14 40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 C31.5 49 25 43 25 32 Z" fill="#fc9f70" />
        <path d="M40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 L40 14 Z" fill="#f28f61" opacity="0.28" />
        <path d="M24 31.5 C23 18.5 29.5 11 40.5 11 C50.5 11 57 17 56 31.5 C53.8 25 50 21.5 44 21 C38 20.5 34 22.8 31 20.5 C28 23.5 26 26.5 24 31.5 Z" fill="#5c382c" />
        <path d="M30 28.8 Q33.5 27.6 36.8 28.8" fill="none" stroke="#4a2c22" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M43.2 28.8 Q46.5 27.6 50 28.8" fill="none" stroke="#4a2c22" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="33.5" cy="32.8" r="1.5" fill="#07171c" />
        <circle cx="46.5" cy="32.8" r="1.5" fill="#07171c" />
        <path d="M36 40.5 Q40 43.2 44 40.5" fill="none" stroke="#6e3a28" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    );
  }

  // 4. Z.AI — Female Editorial Coach (sleek dark bob, plum-violet tailored blazer, cream blouse)
  if (id === "zai") {
    return (
      <g>
        <path d="M20 35 C19 18 27 10 40 10 C53 10 61 18 60 35 C60 47 56 54 52 57 L28 57 C24 54 20 47 20 35 Z" fill="#111827" />
        <path d="M13 82 C14 62 24 54 40 54 C56 54 66 62 67 82 Z" fill="#4c1d95" />
        <path d="M40 54 C56 54 66 62 67 82 L40 82 Z" fill="#3b0764" opacity="0.45" />
        <path d="M31 54 L40 73 L49 54 Z" fill="#fff9ee" />
        <path d="M30 54 L26 67 L38 75 L33 55 Z" fill="#6d28d9" opacity="0.65" />
        <path d="M50 54 L54 67 L42 75 L47 55 Z" fill="#6d28d9" opacity="0.5" />
        <path d="M35 44 H45 V56 C45 58.5 35 58.5 35 56 Z" fill="#f28f61" />
        <path d="M26 32.5 C26 20 32.2 15 40 15 C47.8 15 54 20 54 32.5 C54 42.5 48 48.5 40 48.5 C32 48.5 26 42.5 26 32.5 Z" fill="#fc9f70" />
        <path d="M40 15 C47.8 15 54 20 54 32.5 C54 42.5 48 48.5 40 48.5 L40 15 Z" fill="#f28f61" opacity="0.22" />
        <path d="M24.5 31 C25 18.5 31.5 12.5 41 12.5 C49.5 12.5 55.5 18 55.5 30.5 C52 24.5 47 21 40 21 C34 21 28.5 25 24.5 31 Z" fill="#0f172a" />
        <circle cx="25.5" cy="37.5" r="1.6" fill="#c4b5fd" />
        <circle cx="54.5" cy="37.5" r="1.6" fill="#c4b5fd" />
        <path d="M30.5 29 Q33.5 27.8 36.5 29" fill="none" stroke="#1f2937" strokeWidth="1.35" strokeLinecap="round" />
        <path d="M43.5 29 Q46.5 27.8 49.5 29" fill="none" stroke="#1f2937" strokeWidth="1.35" strokeLinecap="round" />
        <circle cx="33.6" cy="33" r="1.45" fill="#07171c" />
        <circle cx="46.4" cy="33" r="1.45" fill="#07171c" />
        <path d="M36.3 40.5 Q40 43.3 43.7 40.5" fill="none" stroke="#6e3a28" strokeWidth="1.45" strokeLinecap="round" />
      </g>
    );
  }

  // 5B. OWNER: LAURA — Distinct Female Executive Protagonist (exact flat-business-people DNA)
  if (ownerVariant === "laura") {
    return (
      <g>
        <path
          d="M18 39 C17 19 26 9.5 40 9.5 C54 9.5 63 19 62 39 C62.5 55 59 68 55 75 L25 75 C21 68 17.5 55 18 39 Z"
          fill="#3b231d"
        />
        <path
          d="M40 9.5 C54 9.5 63 19 62 39 C62.5 55 59 68 55 75 L40 75 Z"
          fill="#261511"
          opacity="0.35"
        />
        <path d="M13 82 C14 62 24 54 40 54 C56 54 66 62 67 82 Z" fill="#b45309" />
        <path d="M40 54 C56 54 66 62 67 82 L40 82 Z" fill="#92400e" opacity="0.48" />
        <path d="M31 54 L40 73 L49 54 Z" fill="#fff9ee" />
        <path d="M30 54 L26 67 L38 75 L33 55 Z" fill="#d97706" opacity="0.7" />
        <path d="M50 54 L54 67 L42 75 L47 55 Z" fill="#d97706" opacity="0.5" />
        <path d="M35.5 56 Q40 61 44.5 56" fill="none" stroke="#f59e0b" strokeWidth="1.1" />
        <circle cx="40" cy="60.2" r="1.4" fill="#f59e0b" />
        <path d="M35 44 H45 V56 C45 58.5 35 58.5 35 56 Z" fill="#f28f61" />
        <path d="M26 32.5 C26 20 32.2 15 40 15 C47.8 15 54 20 54 32.5 C54 42.5 48 48.5 40 48.5 C32 48.5 26 42.5 26 32.5 Z" fill="#fc9f70" />
        <path d="M40 15 C47.8 15 54 20 54 32.5 C54 42.5 48 48.5 40 48.5 L40 15 Z" fill="#f28f61" opacity="0.22" />
        <path d="M24 33 C24 18.5 31 12 40 12 C49 12 56 18.5 56 33 C53 26.5 49 22 43 20.5 C38 22.5 32 23.5 24 33 Z" fill="#3b231d" />
        <path d="M31 15.5 Q39 13 48 16" fill="none" stroke="#6b4234" strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
        <circle cx="25.2" cy="37.5" r="1.7" fill="#fff9ee" />
        <circle cx="54.8" cy="37.5" r="1.7" fill="#fff9ee" />
        <path d="M30.5 28.8 Q33.5 27.6 36.5 28.8" fill="none" stroke="#3b231d" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M43.5 28.8 Q46.5 27.6 49.5 28.8" fill="none" stroke="#3b231d" strokeWidth="1.3" strokeLinecap="round" />
        <circle cx="33.6" cy="33" r="1.45" fill="#07171c" />
        <circle cx="46.4" cy="33" r="1.45" fill="#07171c" />
        <path d="M36.2 40.3 Q40 43.4 43.8 40.3" fill="none" stroke="#6e3a28" strokeWidth="1.45" strokeLinecap="round" />
      </g>
    );
  }

  // 5A. OWNER: RIFQI — Faithful 1-to-1 to uploaded flat-business-people-collection reference
  return (
    <g>
      <path d="M12 82 C13 61 24 53 40 53 C56 53 67 61 68 82 Z" fill="#00223d" />
      <path d="M40 53 C56 53 67 61 68 82 L40 82 Z" fill="#00162c" opacity="0.58" />
      <polygon points="32,53 48,53 40,74" fill="#fff9ee" />
      <polygon points="37.6,56 42.4,56 41.2,76 38.8,76" fill="#d97706" />
      <polygon points="38.2,54 41.8,54 42.4,57.5 37.6,57.5" fill="#f59e0b" />
      <path d="M31 53 L26 67 L38 75 L34 55 Z" fill="#0c3454" opacity="0.85" />
      <path d="M49 53 L54 67 L42 75 L46 55 Z" fill="#0c3454" opacity="0.6" />
      <polygon points="52,67 59,67 57.5,64 53.5,64" fill="#a4c2cf" />
      <path d="M34 44 H46 V55 C46 58 34 58 34 55 Z" fill="#f28f61" />
      <circle cx="24.5" cy="34.5" r="3.4" fill="#f28f61" />
      <circle cx="55.5" cy="34.5" r="3.4" fill="#f28f61" />
      <path d="M25 32 C25 19 32 14 40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 C31.5 49 25 43 25 32 Z" fill="#fc9f70" />
      <path d="M40 14 C48 14 55 19 55 32 C55 43 48.5 49 40 49 L40 14 Z" fill="#f28f61" opacity="0.28" />
      <path
        d="M23.5 32 C22.5 18 29.5 10 41 10 C51.5 10 58 16.5 56.5 32 C54.5 26 52 22 47.5 21 C41 19.6 34 22.8 26.8 25.5 C25.2 27.5 24.4 29.8 23.5 32 Z"
        fill="#07171c"
      />
      <path d="M30 28.5 Q33.5 27.3 36.8 28.5" fill="none" stroke="#07171c" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M43.2 28.5 Q46.5 27.3 50 28.5" fill="none" stroke="#07171c" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="33.5" cy="32.8" r="1.5" fill="#07171c" />
      <circle cx="46.5" cy="32.8" r="1.5" fill="#07171c" />
      <path d="M36 40.3 Q40 43.3 44 40.3" fill="none" stroke="#6e3a28" strokeWidth="1.55" strokeLinecap="round" />
    </g>
  );
}

/**
 * Reusable circular avatar bust for any advisor or owner (Rifqi / Laura).
 */
export function AdvisorAvatar({
  id = "deepseek",
  ownerVariant = "rifqi",
  size = 28,
  ring = false,
  thinking = false,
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
      className={`adv-avatar is-${safeId} ${ring ? "has-ring" : ""} ${thinking ? "is-thinking" : ""} ${className}`}
      style={{
        width: size,
        height: size,
        "--adv-accent": meta.accent,
        "--adv-tint": meta.bgTint
      }}
      title={resolvedTitle}
      aria-hidden={title ? undefined : "true"}
    >
      <svg viewBox="0 0 80 80" width={size} height={size} className="adv-avatar-svg">
        <rect x="0" y="0" width="80" height="80" rx="40" fill={meta.bgTint} />
        <CharacterBustPaths id={safeId} ownerVariant={ownerVariant} />
      </svg>
    </span>
  );
}

/**
 * Overlapping avatar stack for Multi-AI Council, 5-Second Desk Verification Badge, and Login cast strip.
 */
export function AdvisorStack({
  ids = ["deepseek", "nvidia", "gemini", "zai"],
  ownerVariant = "rifqi",
  size = 24,
  moderatorId = "",
  className = ""
}) {
  return (
    <span className={`adv-stack ${className}`} aria-hidden="true">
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
 */
export function LoginCastHeader({ ownerVariant = "rifqi" }) {
  return (
    <div className="adv-login-stage" aria-hidden="true">
      <div className="adv-login-cast-row">
        <AdvisorAvatar id="deepseek" size={34} className="adv-login-side" />
        <AdvisorAvatar id="zai" size={38} className="adv-login-mid" />
        <AdvisorAvatar id="user" ownerVariant={ownerVariant} size={46} ring className="adv-login-center" />
        <AdvisorAvatar id="nvidia" size={38} className="adv-login-mid" />
        <AdvisorAvatar id="gemini" size={34} className="adv-login-side" />
      </div>
      <div className="adv-login-caption">
        <span>Tim Analis AI Pribadi</span>
        <span className="adv-login-sep">·</span>
        <span>4 Agen + {ownerVariant === "laura" ? "Laura" : "Kamu"}</span>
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
      <AdvisorStack
        ids={["nvidia", "gemini", "user"]}
        ownerVariant={ownerVariant}
        size={30}
        moderatorId={hasAlerts ? "nvidia" : "gemini"}
      />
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
 * Relaxed flat-vector Empty State Scene (Rifqi or Laura with coffee cup & ledger pad).
 * Uses React.useId() for collision-free SVG clipPath across responsive mobile/desktop mounts.
 */
export function OwnerCoffeeEmptyScene({
  ownerVariant = "rifqi",
  title = "Belum ada transaksi di filter ini",
  subtitle = "Ubah filter bulan/sumber atau catat transaksi baru kapan saja."
}) {
  const uid = useId();
  const clipId = `advEmptyClip_${ownerVariant}_${uid.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <div className="adv-empty-scene">
      <div className="adv-empty-art" aria-hidden="true">
        <svg viewBox="0 0 180 110" width="160" height="98" className="adv-empty-svg">
          <defs>
            <clipPath id={clipId}>
              <rect x="0" y="0" width="80" height="75" rx="14" />
            </clipPath>
          </defs>
          <ellipse cx="90" cy="98" rx="64" ry="7" fill="currentColor" opacity="0.08" />
          <rect x="26" y="74" width="128" height="5" rx="2.5" fill="currentColor" opacity="0.16" />
          <rect x="108" y="54" width="34" height="20" rx="4" fill="var(--bg-subtle)" stroke="var(--border-strong)" strokeWidth="1.2" />
          <line x1="114" y1="61" x2="136" y2="61" stroke="#10b981" strokeWidth="2" strokeLinecap="round" />
          <line x1="114" y1="67" x2="129" y2="67" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.35" />
          <rect x="42" y="59" width="14" height="15" rx="3" fill="#fff9ee" stroke="var(--border-strong)" strokeWidth="1.2" />
          <path d="M56 63 C60 63 60 70 56 70" fill="none" stroke="var(--border-strong)" strokeWidth="1.4" />
          <path d="M46 55 Q48 51 46 48" fill="none" stroke="#10b981" strokeWidth="1.3" strokeLinecap="round" opacity="0.7" />
          <path d="M51 55 Q53 51 51 48" fill="none" stroke="#10b981" strokeWidth="1.3" strokeLinecap="round" opacity="0.45" />
          <g transform="translate(56, 10) scale(0.85)" clipPath={`url(#${clipId})`}>
            <CharacterBustPaths id="user" ownerVariant={ownerVariant} />
          </g>
        </svg>
      </div>
      <div className="adv-empty-title">{title}</div>
      <div className="adv-empty-sub muted">{subtitle}</div>
    </div>
  );
}
