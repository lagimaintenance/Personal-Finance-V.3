import React from "react";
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
