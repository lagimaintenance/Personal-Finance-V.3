/**
 * Cloudflare Worker — IDX Trading Desk Edge AI Proxy (pf-idx-ai-proxy)
 *
 * Proxy AI ringan & aman (zero GAS redirect, Jakarta PoP edge) untuk memanggil
 * Gemini, DeepSeek, NVIDIA NIM, dan Qwen (OpenRouter / Groq / Alibaba Intl) secara paralel.
 *
 * Encrypted Secrets (set di Cloudflare Dashboard -> Workers & Pages -> pf-idx-ai-proxy -> Settings -> Variables and Secrets):
 *   - APP_PASSWORD      : password login web app (WAJIB; diverifikasi SHA-256 + timingSafeEqual)
 *   - GEMINI_API_KEY    : Google AI Studio API Key
 *   - DEEPSEEK_API_KEY  : DeepSeek API Key
 *   - TD_NVIDIA_API_KEY : NVIDIA NIM / OpenRouter API Key
 *   - TD_ZAI_API_KEY    : OpenRouter / Groq / Alibaba DashScope API Key untuk Qwen (Slot 4)
 */

const ALLOWED_ORIGINS = [
  "https://personalfinance-2980b.web.app"
];
const GEMINI_CHAIN = ["gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
const DEFAULTS = {
  deepseekUrl: "https://api.deepseek.com/chat/completions",
  deepseekModel: "deepseek-chat",
  nvidiaUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
  nvidiaModel: "nvidia/nemotron-3-ultra-550b-a55b",
  zaiUrl: "https://openrouter.ai/api/v1/chat/completions",
  zaiModel: "openrouter/free",
  zaiFallback: "openrouter/free"
};
const MAX_BODY_BYTES = 262144;

function getAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (!origin) return "";
  const extra = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return ALLOWED_ORIGINS.includes(origin) || extra.includes(origin) ? origin : "";
}

function corsHeaders(origin) {
  const h = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-PF-Token",
    "Access-Control-Max-Age": "86400"
  };
  if (origin) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function jsonResp(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(origin) }
  });
}

async function timingSafeMatches(provided, expected) {
  const enc = new TextEncoder();
  const [aHash, bHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(provided || ""))),
    crypto.subtle.digest("SHA-256", enc.encode(String(expected || "")))
  ]);
  if (typeof crypto.subtle.timingSafeEqual === "function") return crypto.subtle.timingSafeEqual(aHash, bHash);
  const a = new Uint8Array(aHash);
  const b = new Uint8Array(bHash);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function configuredMap(env) {
  return {
    gemini: Boolean(String(env.GEMINI_API_KEY || "").trim()),
    deepseek: Boolean(String(env.DEEPSEEK_API_KEY || "").trim()),
    nvidia: Boolean(String(env.TD_NVIDIA_API_KEY || "").trim()),
    zai: Boolean(String(env.TD_ZAI_API_KEY || "").trim())
  };
}

function brainLabel(b) {
  return { gemini: "Gemini", deepseek: "DeepSeek", nvidia: "NVIDIA", zai: "Qwen" }[b] || b;
}

function geminiList(primary) {
  const clean = String(primary || "").trim().replace(/^models\//i, "");
  const list = clean && !GEMINI_CHAIN.includes(clean) ? [clean, ...GEMINI_CHAIN] : [...GEMINI_CHAIN];
  return [...new Set(list.filter(Boolean))];
}

function isQuota(msg, code) {
  return Number(code) === 429 || /\b429\b|resource_exhausted|quota|rate\s*limit|too\s+many\s+requests|exceeded/i.test(String(msg || ""));
}

function isBilling(msg, code) {
  return Number(code) === 402 || /billing_not_configured|billing_error|billing issue|payment required/i.test(String(msg || ""));
}

function errMsgFrom(raw, code) {
  try {
    const j = JSON.parse(raw);
    if (j?.error) {
      const st = j.error.status ? ` [${j.error.status}]` : "";
      const m = j.error.message || (typeof j.error === "string" ? j.error : "");
      if (m) return `HTTP ${code}${st}: ${String(m).slice(0, 180)}`;
    }
  } catch { /* ignore */ }
  return `HTTP ${code}: ${String(raw || "").slice(0, 160)}`;
}

function extractJson(rawText) {
  let s = String(rawText || "").trim().replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  if (!s) throw new Error("Respon teks kosong dari model AI.");
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) s = fence[1].trim();
  const tryObj = (str) => {
    try {
      const v = JSON.parse(str);
      return v && typeof v === "object" && !Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  };
  const direct = tryObj(s);
  if (direct) return direct;
  const i = s.indexOf("{");
  const j = s.lastIndexOf("}");
  if (i !== -1 && j > i) {
    const sliced = s.slice(i, j + 1);
    const strict = tryObj(sliced);
    if (strict) return strict;
    const cleaned = sliced.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
    const cleanParsed = tryObj(cleaned);
    if (cleanParsed) return cleanParsed;
    const noTrailing = tryObj(cleaned.replace(/,\s*([}\]])(?=\s*(?:[}\]]|$))/g, "$1"));
    if (noTrailing) return noTrailing;
    JSON.parse(sliced); // surface exact position error
  }
  throw new Error("Respon model bukan JSON object valid.");
}

async function readBoundedBodyText(request, maxBytes) {
  const clHeader = request.headers.get("Content-Length");
  if (clHeader !== null && clHeader !== "") {
    const cl = Number(clHeader);
    if (Number.isFinite(cl) && cl > maxBytes) {
      return { ok: false, status: 413 };
    }
  }
  if (!request.body || typeof request.body.getReader !== "function") {
    const text = await request.text();
    const byteLen = new TextEncoder().encode(text).byteLength;
    return byteLen > maxBytes ? { ok: false, status: 413 } : { ok: true, text };
  }
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* ignore */ }
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

async function fetchTimed(url, init, ms = 24000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...init, signal: ac.signal }); } finally { clearTimeout(t); }
}

async function callGeminiOne(key, model, prompt, schema, temp, maxTokens = 2600, timeoutMs = 22000) {
  const t0 = Date.now();
  const genConfig = {
    temperature: temp,
    maxOutputTokens: maxTokens,
    responseMimeType: "application/json"
  };
  if (/^gemini-helium$|^gemini-4-hydrogen$/i.test(model)) genConfig.thinkingConfig = { thinkingLevel: "medium" };
  if (schema) genConfig.responseSchema = schema;
  try {
    const res = await fetchTimed(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: genConfig })
      },
      timeoutMs
    );
    const raw = await res.text();
    if (!res.ok) {
      const error = errMsgFrom(raw, res.status);
      return { brain: "gemini", label: "Gemini", model, ok: false, httpCode: res.status, isQuota: isQuota(error, res.status), isBilling: isBilling(error, res.status), isTimeout: false, latencyMs: Date.now() - t0, error };
    }
    const parsedResp = JSON.parse(raw);
    const candidate = parsedResp?.candidates?.[0];
    if (candidate?.finishReason === "MAX_TOKENS") {
      return { brain: "gemini", label: "Gemini", model, ok: false, httpCode: res.status, isQuota: false, isBilling: false, isTimeout: false, isTruncated: true, latencyMs: Date.now() - t0, error: "Respon Gemini terpotong (MAX_TOKENS)." };
    }
    const parts = candidate?.content?.parts || [];
    const text = (parts.filter((p) => p && !p.thought && p.text).length ? parts.filter((p) => p && !p.thought && p.text) : parts).map((p) => p?.text || "").join("").trim();
    return { brain: "gemini", label: "Gemini", model, ok: true, httpCode: res.status, latencyMs: Date.now() - t0, data: extractJson(text) };
  } catch (e) {
    const isTimeout = e?.name === "AbortError";
    const error = isTimeout ? "Timeout menghubungi Gemini" : String(e?.message || e);
    return { brain: "gemini", label: "Gemini", model, ok: false, httpCode: 0, isQuota: isQuota(error, 0), isBilling: false, isTimeout, latencyMs: Date.now() - t0, error };
  }
}

async function callGeminiChain(env, prompt, schema, temp, maxTokens = 2600) {
  const key = String(env.GEMINI_API_KEY || "").trim();
  const models = geminiList(env.GEMINI_MODEL);
  if (!key) return { brain: "gemini", label: "Gemini", model: models[0], ok: false, httpCode: 0, isQuota: false, isBilling: false, latencyMs: 0, error: "GEMINI_API_KEY belum diisi." };
  let last = null;
  let sawQuota = false;
  const trail = [];
  const t0 = Date.now();
  const budgetMs = 28000;
  for (let i = 0; i < models.length; i++) {
    const elapsed = Date.now() - t0;
    if (i > 0 && elapsed >= budgetMs) break;
    const remainMs = Math.max(4000, Math.min(22000, budgetMs + 4000 - elapsed));
    let r = await callGeminiOne(key, models[i], prompt, schema, temp, maxTokens, remainMs);
    if (r.ok) return r;
    if (r.httpCode === 400 && schema && Date.now() - t0 < budgetMs) {
      const retryRemainMs = Math.max(4000, Math.min(22000, budgetMs + 4000 - (Date.now() - t0)));
      r = await callGeminiOne(key, models[i], prompt, null, temp, maxTokens, retryRemainMs);
      if (r.ok) return r;
    }
    last = r;
    if (r.isQuota) sawQuota = true;
    trail.push(`${r.model}: ${r.error}`);
    if (r.isTimeout || r.isTruncated) break;
    if (!r.isQuota && r.httpCode !== 404 && r.httpCode !== 0 && r.httpCode < 500 && !(r.httpCode >= 200 && r.httpCode < 300)) break;
  }
  const msg = trail.slice(-2).join(" -> ");
  return { brain: "gemini", label: "Gemini", model: last?.model || models[0], ok: false, httpCode: last?.httpCode || 0, isQuota: sawQuota, isBilling: Boolean(last?.isBilling), isTimeout: Boolean(last?.isTimeout), isTruncated: Boolean(last?.isTruncated), latencyMs: Date.now() - t0, error: sawQuota ? `Out of Quota (${msg})` : msg };
}

function parseAffordableTokens(errMsg) {
  const m = String(errMsg || "").match(/can only afford\s+(\d+)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function resolveDefaultModelForUrl(url, fallbackModel) {
  const u = String(url || "").toLowerCase();
  if (u.includes("aliyuncs.com") || u.includes("dashscope")) {
    return "qwen3.8-flash";
  }
  if (u.includes("api.groq.com")) {
    return "qwen/qwen3.8-27b";
  }
  if (u.includes("api.openai.com") || u.includes("models.inference.ai.azure.com") || u.includes("models.github.ai")) {
    return "gpt-4o-mini";
  }
  return fallbackModel;
}

async function callOpenAiOne(brain, key, url, model, prompt, temp, noJsonMode = false, maxTokens = 2600) {
  const t0 = Date.now();
  const headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (url.includes("openrouter.ai")) {
    headers["HTTP-Referer"] = "https://personalfinance-2980b.web.app";
    headers["X-Title"] = "Personal Finance IDX Desk";
  }
  const isOpenAiReasoning =
    url.includes("api.openai.com") && /^(?:gpt-5|o1|o3|o4)/i.test(String(model || ""));
  const body = {
    model,
    messages: [
      { role: "system", content: "Kamu adalah analis quant saham IDX. Jawab HANYA dengan SATU JSON object valid dalam Bahasa Indonesia tanpa teks tambahan di luar JSON." },
      { role: "user", content: prompt }
    ],
    stream: false
  };
  if (isOpenAiReasoning) {
    body.max_completion_tokens = maxTokens;
  } else {
    body.max_tokens = maxTokens;
  }
  if (!/reasoner/i.test(String(model || "")) && !isOpenAiReasoning) {
    body.temperature = temp;
    if (!noJsonMode && url.includes("api.deepseek.com")) body.response_format = { type: "json_object" };
  }
  try {
    const res = await fetchTimed(url, { method: "POST", headers, body: JSON.stringify(body) }, 24000);
    const raw = await res.text();
    if (!res.ok) {
      const error = errMsgFrom(raw, res.status);
      return { brain, label: brainLabel(brain), model, ok: false, httpCode: res.status, isQuota: isQuota(error, res.status), isBilling: isBilling(error, res.status), isTimeout: false, latencyMs: Date.now() - t0, error };
    }
    const json = JSON.parse(raw);
    const choice = json?.choices?.[0];
    if (choice?.finish_reason === "length") {
      return { brain, label: brainLabel(brain), model: json?.model || model, ok: false, httpCode: res.status, isQuota: false, isBilling: false, isTimeout: false, isTruncated: true, latencyMs: Date.now() - t0, error: `Respon ${brainLabel(brain)} terpotong (finish_reason: length).` };
    }
    return { brain, label: brainLabel(brain), model: json?.model || model, ok: true, httpCode: res.status, latencyMs: Date.now() - t0, data: extractJson(String(choice?.message?.content || "")) };
  } catch (e) {
    const isTimeout = e?.name === "AbortError";
    const error = isTimeout ? `Timeout menghubungi ${brainLabel(brain)}` : String(e?.message || e);
    return { brain, label: brainLabel(brain), model, ok: false, httpCode: 0, isQuota: isQuota(error, 0), isBilling: false, isTimeout, latencyMs: Date.now() - t0, error };
  }
}

async function runBrain(brain, env, prompt, schema, temp, maxTokens = 2600) {
  if (brain === "gemini") return callGeminiChain(env, prompt, schema, temp, maxTokens);
  const nvidiaUrl = String(env.NVIDIA_API_URL || DEFAULTS.nvidiaUrl).trim();
  const zaiUrl = String(env.ZAI_API_URL || DEFAULTS.zaiUrl).trim();
  const spec = {
    deepseek: [env.DEEPSEEK_API_KEY, env.DEEPSEEK_API_URL || DEFAULTS.deepseekUrl, env.DEEPSEEK_MODEL || DEFAULTS.deepseekModel],
    nvidia: [
      env.TD_NVIDIA_API_KEY,
      nvidiaUrl,
      env.NVIDIA_MODEL || resolveDefaultModelForUrl(nvidiaUrl, DEFAULTS.nvidiaModel)
    ],
    zai: [
      env.TD_ZAI_API_KEY,
      zaiUrl,
      env.ZAI_MODEL || resolveDefaultModelForUrl(zaiUrl, DEFAULTS.zaiModel)
    ]
  }[brain];
  if (!spec) throw new Error("Brain tidak valid.");
  const key = String(spec[0] || "").trim();
  const url = String(spec[1] || "").trim();
  const model = String(spec[2] || "").trim();
  if (!key) return { brain, label: brainLabel(brain), model, ok: false, httpCode: 0, isQuota: false, isBilling: false, latencyMs: 0, error: `${brainLabel(brain)} API Key belum diisi.` };
  let r = await callOpenAiOne(brain, key, url, model, prompt, temp, false, maxTokens);
  if (r.ok || r.isTimeout || r.isTruncated) return r;
  if (r.isBilling) {
    const affordable = parseAffordableTokens(r.error);
    if (affordable && affordable >= 700) {
      const reducedTokens = Math.max(512, Math.min(maxTokens - 256, affordable - 300));
      if (reducedTokens < maxTokens) {
        return callOpenAiOne(brain, key, url, model, prompt, temp, false, reducedTokens);
      }
    }
    return r;
  }
  if (
    brain === "zai" &&
    url.includes("openrouter.ai") &&
    model !== DEFAULTS.zaiFallback &&
    (r.isQuota || r.httpCode === 404 || r.httpCode >= 500 || r.httpCode === 0 || (r.httpCode >= 200 && r.httpCode < 300))
  ) {
    return callOpenAiOne(brain, key, url, DEFAULTS.zaiFallback, prompt, temp, false, maxTokens);
  }
  if (brain === "deepseek" && r.httpCode === 400 && /response_format|json_object/i.test(r.error)) {
    return callOpenAiOne(brain, key, url, model, prompt, temp, true, maxTokens);
  }
  if (r.httpCode >= 500 || r.httpCode === 0 || (r.httpCode >= 200 && r.httpCode < 300)) {
    return callOpenAiOne(brain, key, url, model, prompt, temp, false, maxTokens);
  }
  return r;
}

export default {
  async fetch(request, env) {
    const origin = getAllowedOrigin(request, env);
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
    if (url.pathname === "/health" && request.method === "GET") {
      const configured = configuredMap(env);
      return jsonResp({
        status: "ok",
        runtime: "cloudflare-workers",
        authConfigured: Boolean(String(env.APP_PASSWORD || "").trim()),
        configured,
        activeBrainCount: Object.values(configured).filter(Boolean).length,
        geminiPriority: geminiList(env.GEMINI_MODEL)
      }, 200, origin);
    }
    if (request.method !== "POST" || url.pathname !== "/ai") {
      return jsonResp({ status: "error", message: "Not found" }, 404, origin);
    }
    const expectedPw = String(env.APP_PASSWORD || "").trim();
    if (!expectedPw) {
      return jsonResp({ status: "error", code: "NOT_CONFIGURED", message: "Secret APP_PASSWORD belum diisi di Cloudflare Worker." }, 503, origin);
    }
    try {
      const provided = request.headers.get("X-PF-Token") || "";
      if (!(await timingSafeMatches(provided, expectedPw))) {
        return jsonResp({ status: "error", code: "UNAUTHORIZED", message: "Token/password Worker tidak cocok." }, 401, origin);
      }
      const bounded = await readBoundedBodyText(request, MAX_BODY_BYTES);
      if (!bounded.ok) {
        return jsonResp({ status: "error", message: "Payload terlalu besar." }, bounded.status || 413, origin);
      }
      const body = JSON.parse(bounded.text || "{}");
      const brain = String(body.brain || "").trim().toLowerCase();
      const prompt = String(body.prompt || "").trim();
      if (!["gemini", "deepseek", "nvidia", "zai"].includes(brain) || !prompt) {
        return jsonResp({ status: "error", message: "Parameter brain/prompt tidak valid." }, 400, origin);
      }
      const temp = Math.max(0, Math.min(1, Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 0.25));
      const reqMaxTokens = Number(body.max_tokens);
      const maxTokens = Number.isFinite(reqMaxTokens) ? Math.max(512, Math.min(4096, Math.round(reqMaxTokens))) : 2600;
      const result = await runBrain(brain, env, prompt, body.schema || null, temp, maxTokens);
      return jsonResp({ status: result.ok ? "ok" : "error", data: result, message: result.ok ? undefined : result.error }, result.ok ? 200 : 502, origin);
    } catch (err) {
      console.error(JSON.stringify({ message: "worker_error", error: err instanceof Error ? err.message : String(err) }));
      return jsonResp({ status: "error", message: "Internal error" }, 500, origin);
    }
  }
};
