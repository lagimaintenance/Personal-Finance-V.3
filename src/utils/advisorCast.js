/**
 * Pure metadata & owner-variant resolution helpers for AdvisorCast (v3.9).
 * Separated from JSX so `node --test src/utils/*.test.js` can verify owner routing directly.
 */

export const ADVISOR_CAST_META = {
  deepseek: {
    id: "deepseek",
    code: "DS",
    name: "DeepSeek",
    role: "Quant & Audit Angka",
    accent: "#14b8a6",
    bgTint: "rgba(20, 184, 166, 0.14)"
  },
  nvidia: {
    id: "nvidia",
    code: "NV",
    name: "NVIDIA",
    role: "Devil's Advocate & Risiko",
    accent: "#22c55e",
    bgTint: "rgba(34, 197, 94, 0.14)"
  },
  gemini: {
    id: "gemini",
    code: "GM",
    name: "Gemini",
    role: "Konteks & Pola Historis",
    accent: "#38bdf8",
    bgTint: "rgba(56, 189, 248, 0.14)"
  },
  zai: {
    id: "zai",
    code: "QW",
    name: "Qwen",
    role: "Coach & Redaktur Bahasa",
    accent: "#a78bfa",
    bgTint: "rgba(167, 139, 250, 0.14)"
  },
  user: {
    id: "user",
    code: "KAMU",
    name: "Kamu",
    role: "Pengambil Keputusan",
    accent: "#f59e0b",
    bgTint: "rgba(245, 158, 11, 0.15)"
  }
};

/**
 * Resolve owner visual variant ("rifqi" | "laura") from accountSettings or API URL hint.
 * Automatically switches the protagonist character across Login, Roundtable, AI Chat,
 * Morning Guard, Monthly Story, and Empty States.
 */
export function resolveOwnerVariant(accountSettings, apiUrlHint = "") {
  const name = String(accountSettings?.owner_name || "").toLowerCase().trim();
  if (/\blaura\b/.test(name)) return "laura";
  const url = String(apiUrlHint || "").trim();
  if (/laura|1qhUakgWi|AKfycbyTD2DKe2zZ2/i.test(url)) return "laura";
  return "rifqi";
}

export function getOwnerFirstName(accountSettings) {
  const raw = String(accountSettings?.owner_name || "").trim();
  if (!raw) return "Kamu";
  const first = raw.split(/\s+/)[0];
  return first || "Kamu";
}

export function inferAdvisorIdFromTag(engineTag, fallback = "deepseek") {
  const s = String(engineTag || "").toLowerCase();
  if (s.includes("panel") || s.includes("debat") || s.includes("council") || s.includes("4 ai")) {
    return "council";
  }
  if (s.includes("deepseek")) return "deepseek";
  if (s.includes("nvidia") || s.includes("nemotron")) return "nvidia";
  if (s.includes("gemini")) return "gemini";
  if (
    s.includes("qwen") ||
    s.includes("dashscope") ||
    s.includes("z.ai") ||
    s.includes("zai") ||
    s.includes("glm") ||
    s.includes("openrouter")
  ) {
    return "zai";
  }
  return fallback;
}

/**
 * Resolve the immutable speaker icon ID for a rendered chat message.
 * Uses the message's own `provider` / `council` / `engineTag` rather than the
 * currently selected chat model so switching models never alters prior replies.
 */
export function resolveAiMessageSpeakerId(message) {
  if (!message || message.role !== "ai") return "user";
  if (message.council) return "council";

  const explicitProvider = String(message.provider || "").trim().toLowerCase();
  if (explicitProvider === "system") return "system";
  if (explicitProvider === "council") return "council";
  if (explicitProvider === "meta") return "zai";
  if (ADVISOR_CAST_META[explicitProvider] && explicitProvider !== "user") {
    return explicitProvider;
  }

  if (message.engineTag) {
    return inferAdvisorIdFromTag(message.engineTag, "system");
  }

  return "system";
}
