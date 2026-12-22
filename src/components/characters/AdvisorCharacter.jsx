import React, { useMemo, useState } from "react";
import { CAST_VIEWBOX, EXTRACTED_CAST_POSES } from "./extractedCastData";
import { RIFQI_CAST_POSES } from "./rifqiCastData";

const CAST_REGISTRY = {
  ...EXTRACTED_CAST_POSES,
  rifqi: RIFQI_CAST_POSES
};

export const TURN_CYCLE = [
  { pose: "front", flipX: false, label: "Depan" },
  { pose: "present", flipX: false, label: "Presentasi" },
  { pose: "side", flipX: false, label: "Samping Kiri" },
  { pose: "back", flipX: false, label: "Belakang" },
  { pose: "side", flipX: true, label: "Samping Kanan" },
  { pose: "action", flipX: false, label: "Aksi" }
];

const BUST_CROP_OVERRIDES = {
  rifqi: { x: 45, dy: -4, size: 90 }
};

export function resolveCharacterId(id = "deepseek", ownerVariant = "rifqi") {
  if (id === "user" || id === "owner") {
    return ownerVariant === "laura" ? "laura" : "rifqi";
  }
  if (id === "laura" || id === "rifqi") return id;
  if (CAST_REGISTRY[id]) return id;
  return "deepseek";
}

export function getCharacterPose(id = "deepseek", pose = "front", ownerVariant = "rifqi") {
  const charId = resolveCharacterId(id, ownerVariant);
  const poses = CAST_REGISTRY[charId] || CAST_REGISTRY.deepseek;
  const poseName = poses[pose] ? pose : "front";
  const data = poses[poseName] || poses.front;
  return {
    charId,
    poseName,
    headY: data.headY ?? 40,
    paths: data.paths || []
  };
}

export function getCharacterViewBox(charId, headY, crop = "full") {
  if (crop === "bust") {
    const cfg = BUST_CROP_OVERRIDES[charId] || { x: 46, dy: -6, size: 88 };
    const vy = Math.max(0, Math.round((headY + cfg.dy) * 10) / 10);
    return `${cfg.x} ${vy} ${cfg.size} ${cfg.size}`;
  }
  if (crop === "half") {
    return "4 8 172 232";
  }
  return CAST_VIEWBOX;
}

/**
 * Renders pure vector <g> paths for a character inside an existing <svg> canvas
 * (for example DeskRoundtable conference room seats).
 */
export function AdvisorCharacterGroup({
  id = "deepseek",
  ownerVariant = "rifqi",
  pose = "front",
  flipX = false,
  showShadow = true,
  x = 0,
  y = 0,
  scale = 1,
  className = ""
}) {
  const { paths } = useMemo(
    () => getCharacterPose(id, pose, ownerVariant),
    [id, pose, ownerVariant]
  );

  const outerTransform = `translate(${x}, ${y}) scale(${scale})`;
  const innerTransform = flipX ? "translate(180, 0) scale(-1, 1)" : undefined;

  return (
    <g transform={outerTransform} className={className || undefined}>
      <g transform={innerTransform}>
        {paths.map((p, idx) => {
          if (p.sh && !showShadow) return null;
          return (
            <path
              key={idx}
              d={p.d}
              fill={p.f || "none"}
              stroke={p.s || undefined}
              strokeWidth={p.w || undefined}
              strokeLinecap={p.s ? "round" : undefined}
              strokeLinejoin={p.s ? "round" : undefined}
            />
          );
        })}
      </g>
    </g>
  );
}

/**
 * Standalone multi-pose vector character with optional 360-degree turn-around & motion.
 */
export function AdvisorCharacter({
  id = "deepseek",
  ownerVariant = "rifqi",
  pose = "front",
  flipX = false,
  crop = "full",
  motion = "idle",
  showShadow,
  interactive = false,
  width,
  height,
  className = "",
  style,
  title,
  onClick,
  onPoseChange
}) {
  const [turnIndex, setTurnIndex] = useState(null);

  const activeTurn = turnIndex !== null ? TURN_CYCLE[turnIndex % TURN_CYCLE.length] : null;
  const effectivePose = activeTurn ? activeTurn.pose : pose;
  const effectiveFlipX = activeTurn ? activeTurn.flipX : flipX;

  const { charId, poseName, headY, paths } = useMemo(
    () => getCharacterPose(id, effectivePose, ownerVariant),
    [id, effectivePose, ownerVariant]
  );

  const resolvedShowShadow = showShadow !== undefined ? showShadow : crop === "full";
  const viewBox = getCharacterViewBox(charId, headY, crop);

  const handleClick = (e) => {
    if (interactive) {
      e.stopPropagation();
      const baseIdx = TURN_CYCLE.findIndex(
        (step) => step.pose === effectivePose && step.flipX === effectiveFlipX
      );
      const nextIdx = (baseIdx >= 0 ? baseIdx + 1 : 1) % TURN_CYCLE.length;
      setTurnIndex(nextIdx);
      if (onPoseChange) {
        onPoseChange(TURN_CYCLE[nextIdx]);
      }
    }
    if (onClick) onClick(e);
  };

  const motionClass = motion && motion !== "none" ? `adv-char--${motion}` : "";
  const interactiveClass = interactive ? "adv-char--interactive" : "";

  return (
    <svg
      viewBox={viewBox}
      width={width}
      height={height}
      className={`adv-char adv-char--${crop} ${motionClass} ${interactiveClass} ${className}`.trim()}
      style={style}
      onClick={interactive || onClick ? handleClick : undefined}
      role={interactive ? "button" : "img"}
      tabIndex={interactive ? 0 : undefined}
      onKeyDown={
        interactive
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleClick(e);
              }
            }
          : undefined
      }
      aria-label={title || `${charId} (${poseName})`}
    >
      {title && <title>{interactive ? `${title} — klik untuk putar pose` : title}</title>}
      <g
        className="adv-char-body"
        transform={effectiveFlipX ? "translate(180, 0) scale(-1, 1)" : undefined}
      >
        {paths.map((p, idx) => {
          if (p.sh && !resolvedShowShadow) return null;
          return (
            <path
              key={idx}
              d={p.d}
              fill={p.f || "none"}
              stroke={p.s || undefined}
              strokeWidth={p.w || undefined}
              strokeLinecap={p.s ? "round" : undefined}
              strokeLinejoin={p.s ? "round" : undefined}
            />
          );
        })}
      </g>
    </svg>
  );
}

export default AdvisorCharacter;
