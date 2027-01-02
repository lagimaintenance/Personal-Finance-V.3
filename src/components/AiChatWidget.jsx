import React, { useState, useRef, useEffect } from "react";
import {
  Sparkles,
  Send,
  RotateCcw,
  X,
  Check,
  Loader2,
  Maximize2,
  Minimize2,
  Settings,
  Trash2,
  ChevronDown,
  ChevronUp,
  Users,
  Brain,
  Plus
} from "lucide-react";
import { kirimPesanKeAgen, resetSesiAgen } from "../services/aiAgent";
import { AI_CHAT_MODEL_OPTIONS, EXTERNAL_AI_PRESETS, STORAGE_KEYS } from "../config";
import { formatRp, formatDateShort, getCategoryName } from "../utils/formatters";
import { getAllocationMeta } from "../utils/liveCashEngine";
import {
  AdvisorAvatar,
  AdvisorStack,
  resolveAiMessageSpeakerId,
  resolveOwnerVariant,
  getOwnerFirstName
} from "./AdvisorCast";

const memoryLabels = {
  LARANGAN: "Larangan",
  IDE: "Ide / Strategi",
  KOREKSI: "Koreksi AI",
  TARGET: "Target",
  POLA: "Pola",
  INVESTASI: "Investasi",
  BELANJA: "Belanja",
  UMUM: "Umum",
};

function memoryLabel(code) {
  return memoryLabels[String(code).toUpperCase()] ?? code;
}

function getProviderLabel(provider) {
  if (provider === "council") return "4 AI Debat";
  if (provider === "deepseek") return "DeepSeek";
  if (provider === "nvidia") return "NVIDIA";
  if (provider === "zai" || provider === "meta") return "Qwen";
  if (provider === "gemini") return "Gemini";
  return "AI Wealth Advisor";
}

const QUICK_PROMPTS = [
  "Audit pola trading & belanja ku, usulkan larangan pribadi",
  "Diagnosa kondisi keuanganku bulan ini",
  "Evaluasi rasio tabungan & kebocoran belanja",
  "Audit portofolio saham, risiko, & alokasi kas",
  "Catat pengeluaran baru hari ini",
  "Hari ini aku jalan sama pacar"
];

function FormattedMessage({ text }) {
  const lines = String(text || "").split("\n");
  return (
    <div className="ai-msg-content">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="ai-spacer" />;

        const isBullet = /^[-*•]\s+/.test(trimmed);
        const content = isBullet ? trimmed.replace(/^[-*•]\s+/, "") : line;
        const parts = content.split(/(\*\*[^*]+\*\*)/g);

        const rendered = parts.map((part, idx) => {
          if (part.startsWith("**") && part.endsWith("**")) {
            return <strong key={idx}>{part.slice(2, -2)}</strong>;
          }
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        });

        if (isBullet) {
          return (
            <div key={i} className="ai-bullet-line">
              <span className="ai-bullet-dot">•</span>
              <span>{rendered}</span>
            </div>
          );
        }
        return (
          <div key={i} className="ai-text-line">
            {rendered}
          </div>
        );
      })}
    </div>
  );
}

function ActionConfirmationCard({ action, status, categories, transactions = [], onConfirm, onCancel }) {
  const [executing, setExecuting] = useState(false);
  const [actionError, setActionError] = useState("");

  const confirming = useRef(false);
  async function handleConfirm() {
    if (confirming.current) return;
    confirming.current = true;
    setExecuting(true);
    setActionError("");
    try {
      await onConfirm(action);
    } catch (err) {
      setActionError(err?.message || "Gagal menjalankan aksi. Silakan coba lagi.");
    } finally {
      confirming.current = false;
      setExecuting(false);
    }
  }

  const previewBca = Number(action.saldo_bca) || 0;
  const previewRdn = Number(action.cash_rdn) || 0;
  const previewCc = Number(action.tagihan_cc) || 0;

  const isDeleteAction =
    action.type === "delete_transactions" || action.type === "delete_transaction";
  const deleteIds = isDeleteAction
    ? Array.from(
        new Set(
          (Array.isArray(action.ids) ? action.ids : action._id !== undefined ? [action._id] : [])
            .map((id) => Number(id))
            .filter((id) => Number.isFinite(id) && id > 0)
        )
      )
    : [];
  const deleteTargets = deleteIds.map((id) => ({
    id,
    tx: (transactions || []).find((t) => Number(t._id) === id) || null
  }));
  const validDeleteCount = deleteTargets.filter((d) => Boolean(d.tx)).length;

  return (
    <div className={`ai-action-card status-${status} ${isDeleteAction ? "ai-action-danger" : ""}`}>
      <div className="ai-action-header">
        <span className={`mono-badge ${isDeleteAction ? "rule-danger" : ""}`}>
          {isDeleteAction ? "Hapus" : "Aksi"}
        </span>
        <span className="ai-action-title">{action.summary || action.type}</span>
      </div>

      <div className="ai-action-body">
        {action.type === "add_transactions" && Array.isArray(action.items) && (
          <div className="ai-action-list">
            {action.items.map((it, idx) => (
              <div key={idx} className="ai-action-item">
                <div className="ai-action-item-top">
                  <span className={`sign-badge ${Number(it.type) === 1 ? "sign-in" : "sign-out"}`}>
                    {Number(it.type) === 1 ? "+" : "−"}
                  </span>
                  <span className="ai-action-cat">
                    {getCategoryName(categories, it.id_category)}
                  </span>
                  <strong
                    className={`num-cell ${
                      Number(it.type) === 1 ? "text-success" : "text-danger"
                    }`}
                  >
                    {formatRp(it.amount)}
                  </strong>
                </div>
                <div className="muted">
                  {it.desc}
                  {it.source ? ` · ${it.source}` : ""}
                  {it.allocation && it.allocation !== "SELF"
                    ? ` · ${getAllocationMeta(it.allocation).label}`
                    : ""}
                </div>
              </div>
            ))}
          </div>
        )}

        {action.type === "update_cash_position" && (
          <div className="ai-action-kv">
            <div>
              <span>Saldo BCA:</span>
              <strong className="num-cell">{formatRp(previewBca)}</strong>
            </div>
            {action.cash_rdn !== undefined && (
              <div>
                <span>Cash RDN:</span>
                <strong className="num-cell">{formatRp(previewRdn)}</strong>
              </div>
            )}
            <div>
              <span>Tagihan CC:</span>
              <strong className="num-cell">{formatRp(previewCc)}</strong>
            </div>
            <div className="ai-action-net">
              <span>Cash Bersih:</span>
              <strong className="num-cell">{formatRp(previewBca + previewRdn - previewCc)}</strong>
            </div>
          </div>
        )}

        {action.type === "update_transaction" && (
          <div className="ai-action-kv">
            <div>
              <span>Target:</span>
              <strong>#{action._id}</strong>
            </div>
            {action.id_category !== undefined && (
              <div>
                <span>Kategori:</span>
                <strong>{getCategoryName(categories, action.id_category)}</strong>
              </div>
            )}
            {action.desc !== undefined && (
              <div>
                <span>Deskripsi:</span>
                <strong>{action.desc}</strong>
              </div>
            )}
            {action.amount !== undefined && (
              <div>
                <span>Nominal:</span>
                <strong className="num-cell">{formatRp(action.amount)}</strong>
              </div>
            )}
            {action.source !== undefined && (
              <div>
                <span>Sumber:</span>
                <strong>{action.source}</strong>
              </div>
            )}
            {action.allocation !== undefined && (
              <div>
                <span>Peruntukan:</span>
                <strong>{getAllocationMeta(action.allocation).label}</strong>
              </div>
            )}
          </div>
        )}

        {action.type === "batch_update_transactions" && Array.isArray(action.updates) && (
          <div className="ai-action-list">
            {action.updates.map((u, idx) => {
              const tx = (transactions || []).find((t) => Number(t._id) === Number(u._id));
              return (
                <div key={`${u._id}-${idx}`} className="ai-action-item">
                  <div className="ai-action-item-top">
                    <span className="muted num-cell">#{u._id}</span>
                    <span className="ai-action-cat">
                      {tx ? `${formatDateShort(tx.date)} · ${tx.desc}` : "Transaksi tidak ditemukan"}
                    </span>
                    {tx && <strong className="num-cell">{formatRp(tx.amount)}</strong>}
                  </div>
                  <div className="muted">
                    {u.allocation ? `→ ${getAllocationMeta(u.allocation).label}` : ""}
                    {u.id_category ? ` · ${getCategoryName(categories, u.id_category)}` : ""}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {action.type === "set_context_session" && (
          <div className="ai-action-kv">
            <div>
              <span>Mode Jalan:</span>
              <strong>
                {action.enabled === false || String(action.allocation || "").toUpperCase() === "SELF"
                  ? "Nonaktifkan (Kembali ke Diri Sendiri)"
                  : `Aktifkan → ${getAllocationMeta(action.allocation || "PARTNER").label}`}
              </strong>
            </div>
            {action.enabled !== false && String(action.allocation || "").toUpperCase() !== "SELF" && (
              <div>
                <span>Otomatis Tag:</span>
                <strong>Email myBCA &amp; CC sampai 23:59 WIB</strong>
              </div>
            )}
            {action.note && (
              <div>
                <span>Catatan:</span>
                <strong>{action.note}</strong>
              </div>
            )}
          </div>
        )}

        {action.type === "save_ai_memory" && (
          <div className="ai-action-list">
            {(Array.isArray(action.items) ? action.items : action.text ? [action] : []).map(
              (mem, idx) => (
                <div key={idx} className="ai-action-item">
                  <div className="ai-action-item-top">
                    <span className="ai-action-cat">
                      {memoryLabel(mem.kind || "LARANGAN")} ·{" "}
                      {memoryLabel(mem.scope || "UMUM")}
                    </span>
                    {mem.confidence && <span className="muted">{mem.confidence}</span>}
                  </div>
                  <div><strong>{mem.text}</strong></div>
                  {mem.evidence && <div className="muted">Bukti: {mem.evidence}</div>}
                </div>
              )
            )}
          </div>
        )}

        {action.type === "delete_ai_memory" && (
          <div className="ai-action-kv">
            <div>
              <span>Arsipkan ID Memori:</span>
              <strong>
                {(Array.isArray(action.ids) ? action.ids : [action.id]).filter(Boolean).join(", ")}
              </strong>
            </div>
          </div>
        )}

        {isDeleteAction && (
          <div className="ai-action-list">
            {deleteTargets.map(({ id, tx }) => (
              <div key={id} className="ai-action-item">
                {tx ? (
                  <>
                    <div className="ai-action-item-top">
                      <span className="muted num-cell">#{id}</span>
                      <span className="ai-action-cat">
                        {formatDateShort(tx.date)} · {getCategoryName(categories, tx.id_category)}
                      </span>
                      <strong
                        className={`num-cell ${
                          Number(tx.type) === 1 ? "text-success" : "text-danger"
                        }`}
                      >
                        {Number(tx.type) === 1 ? "+" : "−"}
                        {formatRp(tx.amount)}
                      </strong>
                    </div>
                    <div className="muted">{tx.desc}</div>
                  </>
                ) : (
                  <div className="muted">
                    #{id} — Transaksi tidak ditemukan / sudah dihapus.
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {status === "pending" && (
        <div className="ai-action-footer">
          <button
            className={`btn btn-sm ${isDeleteAction ? "btn-danger-solid" : "btn-primary"}`}
            disabled={executing || (isDeleteAction && validDeleteCount === 0)}
            onClick={handleConfirm}
          >
            {isDeleteAction ? <Trash2 size={14} /> : <Check size={14} />}
            <span>
              {executing
                ? "..."
                : isDeleteAction
                ? `Hapus (${validDeleteCount})`
                : "Konfirmasi"}
            </span>
          </button>
          <button
            className="btn btn-ghost btn-sm"
            disabled={executing}
            onClick={onCancel}
          >
            <span>Batal</span>
          </button>
        </div>
      )}

      {status === "pending" && actionError && (
        <div className="ai-action-result text-danger" role="alert">
          {actionError}
        </div>
      )}

      {status === "done" && (
        <div className="ai-action-result text-success">
          {isDeleteAction ? "Berhasil dihapus dari Sheet." : "Tersimpan ke Sheet."}
        </div>
      )}
      {status === "cancelled" && <div className="ai-action-result muted">Dibatalkan.</div>}
    </div>
  );
}

function CouncilBreakdown({ council, ownerVariant = "rifqi" }) {
  const [expanded, setExpanded] = useState(false);
  if (!council || !Array.isArray(council.agents) || !council.agents.length) return null;

  const activeCount = council.agents.filter((a) => a.ok).length;
  const peerCrossChecks = Array.isArray(council.peerCrossChecks) ? council.peerCrossChecks : [];
  const totalSec = council.totalLatencyMs
    ? `${(council.totalLatencyMs / 1000).toFixed(1)}d`
    : "";

  return (
    <div className="ai-council-box">
      <div className="ai-council-pills">
        {council.agents.map((ag) => {
          const sec = ag.latencyMs ? `${(ag.latencyMs / 1000).toFixed(1)}d` : "";
          const badgeCls = ag.ok
            ? "ok"
            : ag.isBilling
              ? "warn"
              : ag.isQuota
                ? "warn"
                : ag.skipped
                  ? "skip"
                  : "err";
          const statusTxt = ag.ok
            ? `✓ ${sec}`
            : ag.isBilling
              ? "Billing"
              : ag.isQuota
                ? "Quota"
                : ag.skipped
                  ? "Off"
                  : "Gagal";
          return (
            <span
              key={ag.brain}
              className={`ai-council-pill ${badgeCls}`}
              title={ag.error || `${ag.label} (${ag.model})`}
            >
              {ag.label}: {statusTxt}
            </span>
          );
        })}
        {council.round2Done && (
          <span className="ai-council-pill mod">Crosscheck 3 Ronde</span>
        )}
        {council.moderator?.label && (
          <span className="ai-council-pill mod">
            Mod: {council.moderator.label}
          </span>
        )}
      </div>

      <button
        type="button"
        className="ai-council-toggle"
        onClick={() => setExpanded((v) => !v)}
      >
        <Users size={12} />
        <span>
          {expanded ? "Tutup" : "Lihat"} Debat &amp; Crosscheck ({activeCount} AI
          {peerCrossChecks.some((x) => x.ok) ? " · Round 2 Silang" : ""}
          {totalSec ? ` · ${totalSec}` : ""})
        </span>
        {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>

      {expanded && (
        <div className="ai-council-list">
          <div className="ai-council-sec-lbl">Round 1 — Analisis Independen</div>
          {council.agents.map((ag) => (
            <div key={`r1-${ag.brain}`} className="ai-council-item">
              <div className="ai-council-item-head">
                <strong className="adv-inline-label">
                  <AdvisorAvatar
                    id={ag.brain}
                    ownerVariant={ownerVariant}
                    size={22}
                    ring={council.moderator?.brain === ag.brain}
                  />
                  <span>
                    {ag.label}
                    {ag.role ? <span className="ai-council-role"> · {ag.role}</span> : null}
                  </span>
                </strong>
                <span className="muted">
                  {ag.model || ""}
                  {ag.latencyMs ? ` · ${(ag.latencyMs / 1000).toFixed(1)}d` : ""}
                </span>
              </div>
              {ag.ok ? (
                <div className="ai-council-item-body">
                  <FormattedMessage text={ag.cleanText || ag.text} />
                </div>
              ) : (
                <div className="ai-council-item-err">
                  {ag.error || "Tidak merespons"}
                </div>
              )}
            </div>
          ))}

          {peerCrossChecks.length > 0 && (
            <>
              <div className="ai-council-sec-lbl">Round 2 — Saling Crosscheck Antar Agen</div>
              {peerCrossChecks.map((cc) => (
                <div key={`r2-${cc.brain}`} className="ai-council-item is-r2">
                  <div className="ai-council-item-head">
                    <strong className="adv-inline-label">
                      <AdvisorAvatar id={cc.brain} ownerVariant={ownerVariant} size={20} />
                      <span>
                        {cc.label} mengaudit lainnya
                        {cc.role ? <span className="ai-council-role"> · {cc.role}</span> : null}
                      </span>
                    </strong>
                    <span className="muted">
                      {cc.latencyMs ? `${(cc.latencyMs / 1000).toFixed(1)}d` : ""}
                    </span>
                  </div>
                  {cc.ok ? (
                    <div className="ai-council-item-body">
                      <FormattedMessage text={cc.cleanText || cc.text} />
                    </div>
                  ) : (
                    <div className="ai-council-item-err">
                      {cc.error || "Gagal audit silang"}
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Keep each keystroke local to the composer, outside the transcript and settings.
function AdvisorComposer({ draft, loading, demoMode, sendText }) {
  const [input, setInput] = useState(draft.current);
  useEffect(() => { if (loading) setInput(draft.current); }, [loading, draft]);
  function handleFormSubmit(event) {
    event.preventDefault();
    sendText(input, true);
  }
  return (
    <form onSubmit={handleFormSubmit} className="ai-input-bar">
      <input
        aria-label="Pesan untuk Advisor"
        value={input}
        onChange={e => { draft.current = e.target.value; setInput(e.target.value); }}
        placeholder={
          demoMode
            ? "Mode Demo — AI dimatikan (0 token)"
            : "Tulis perintah atau pertanyaan..."
        }
        disabled={loading || demoMode}
      />
      <button
        type="submit"
        disabled={loading || demoMode || !input.trim()}
        className="btn btn-primary btn-sm"
        aria-label="Kirim"
      >
        <Send size={14} />
      </button>
    </form>
  );
}

export default function AiChatWidget({
  open,
  onSetOpen,
  demoMode = false,
  accountKey = "",
  liveState,
  aiConfig = {},
  postFn,
  onSaveAiConfig,
  contextSession = null,
  onClearContextSession,
  aiMemory = [],
  personalDna = null,
  accountSettings = null,
  onSaveAiMemory,
  onDeleteAiMemory,
  onSaveAnalyticsValidFrom,
  onExecuteAction,
  embedded = false,
  hideFab = false
}) {
  const [expanded, setExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memKind, setMemKind] = useState("LARANGAN");
  const [memScope, setMemScope] = useState("INVESTASI");
  const [memText, setMemText] = useState("");
  const [savingMem, setSavingMem] = useState(false);
  const [validFromDraft, setValidFromDraft] = useState(
    accountSettings?.analytics_valid_from || "2026-12-01"
  );
  const [savingValidFrom, setSavingValidFrom] = useState(false);

  useEffect(() => {
    if (accountSettings?.analytics_valid_from) {
      setValidFromDraft(accountSettings.analytics_valid_from);
    }
  }, [accountSettings?.analytics_valid_from]);
  const draft = useRef("");
  const request = useRef(0);
  const [loading, setLoading] = useState(false);

  // Selected engine: "deepseek" | "nvidia" | "gemini" | "zai" | "council"
  function resolveDefaultEngine(cfg) {
    if (cfg?.deepseekConfigured) return "deepseek";
    if (cfg?.nvidiaConfigured) return "nvidia";
    if (cfg?.zaiConfigured) return "zai";
    return "gemini";
  }

  const [engine, setEngine] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AI_PROVIDER);
    if (
      saved === "deepseek" ||
      saved === "nvidia" ||
      saved === "gemini" ||
      saved === "zai" ||
      saved === "council"
    ) {
      return saved;
    }
    if (saved === "meta") return "zai";
    if (saved === "external") {
      return aiConfig?.provider === "deepseek" ? "deepseek" : "nvidia";
    }
    return resolveDefaultEngine(aiConfig);
  });

  // Auto-select DeepSeek / NVIDIA / Qwen if configured on backend and user hasn't explicitly chosen yet
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AI_PROVIDER);
    if (!saved && (aiConfig?.deepseekConfigured || aiConfig?.nvidiaConfigured || aiConfig?.zaiConfigured)) {
      setEngine(resolveDefaultEngine(aiConfig));
    }
  }, [aiConfig?.deepseekConfigured, aiConfig?.nvidiaConfigured, aiConfig?.zaiConfigured]);

  // 4-Brain Settings drawer state (shared with IDX Trading Desk Script Properties)
  const [cfgTab, setCfgTab] = useState("deepseek");
  const [cfgDeepseekKey, setCfgDeepseekKey] = useState("");
  const [cfgDeepseekUrl, setCfgDeepseekUrl] = useState(
    aiConfig?.deepseekApiUrl || EXTERNAL_AI_PRESETS.deepseek.apiUrl
  );
  const [cfgDeepseekModel, setCfgDeepseekModel] = useState(
    aiConfig?.deepseekModel || EXTERNAL_AI_PRESETS.deepseek.model
  );

  const [cfgNvidiaKey, setCfgNvidiaKey] = useState("");
  const [cfgNvidiaUrl, setCfgNvidiaUrl] = useState(
    aiConfig?.nvidiaApiUrl || EXTERNAL_AI_PRESETS.nvidia.apiUrl
  );
  const [cfgNvidiaModel, setCfgNvidiaModel] = useState(
    aiConfig?.nvidiaModel || EXTERNAL_AI_PRESETS.nvidia.model
  );

  const [cfgGeminiKey, setCfgGeminiKey] = useState("");
  const [cfgGeminiModel, setCfgGeminiModel] = useState(
    aiConfig?.geminiModel || "gemini-helium"
  );

  const [cfgZaiKey, setCfgZaiKey] = useState("");
  const [cfgZaiUrl, setCfgZaiUrl] = useState(
    aiConfig?.zaiApiUrl || EXTERNAL_AI_PRESETS.zai.apiUrl
  );
  const [cfgZaiModel, setCfgZaiModel] = useState(
    aiConfig?.zaiModel || EXTERNAL_AI_PRESETS.zai.model
  );
  const [savingCfg, setSavingCfg] = useState(false);

  useEffect(() => {
    if (aiConfig?.deepseekApiUrl) setCfgDeepseekUrl(aiConfig.deepseekApiUrl);
    if (aiConfig?.deepseekModel) setCfgDeepseekModel(aiConfig.deepseekModel);
    if (aiConfig?.nvidiaApiUrl) setCfgNvidiaUrl(aiConfig.nvidiaApiUrl);
    if (aiConfig?.nvidiaModel) setCfgNvidiaModel(aiConfig.nvidiaModel);
    if (aiConfig?.geminiModel) setCfgGeminiModel(aiConfig.geminiModel);
    if (aiConfig?.zaiApiUrl) setCfgZaiUrl(aiConfig.zaiApiUrl);
    if (aiConfig?.zaiModel) setCfgZaiModel(aiConfig.zaiModel);
  }, [
    aiConfig?.deepseekApiUrl,
    aiConfig?.deepseekModel,
    aiConfig?.nvidiaApiUrl,
    aiConfig?.nvidiaModel,
    aiConfig?.geminiModel,
    aiConfig?.zaiApiUrl,
    aiConfig?.zaiModel
  ]);

  const [messages, setMessages] = useState([
    {
      id: "welcome",
      role: "ai",
      provider: "system",
      engineTag: "AI Wealth Advisor",
      text: "Tanya soal pengeluaran, arus kas, atau portofolio. Pilih satu model atau bandingkan pendapat panel.",
      action: null,
      actionStatus: null
    }
  ]);

  const prevAccountRef = useRef(accountKey);
  useEffect(() => () => {
    request.current++;
    resetSesiAgen();
  }, [accountKey]);

  useEffect(() => {
    if (prevAccountRef.current !== accountKey) {
      prevAccountRef.current = accountKey;
      resetSesiAgen();
      setSettingsOpen(false);
      setMessages([
        {
          id: `welcome-${Date.now()}`,
          role: "ai",
          provider: "system",
          engineTag: "AI Wealth Advisor",
          text: "Tanya soal pengeluaran, arus kas, atau portofolio. Pilih satu model atau bandingkan pendapat panel.",
          action: null,
          actionStatus: null
        }
      ]);
    }
  }, [accountKey]);

  const endRef = useRef(null);

  useEffect(() => {
    const pane = endRef.current?.parentElement;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [messages, open, loading]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e) {
      if (e.key === "Escape") onSetOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onSetOpen]);

  function isEngineReady(eng) {
    if (demoMode) return true;
    if (eng === "council") {
      return Boolean(
        aiConfig?.deepseekConfigured ||
          aiConfig?.nvidiaConfigured ||
          aiConfig?.geminiConfigured ||
          aiConfig?.zaiConfigured
      );
    }
    if (eng === "deepseek") return Boolean(aiConfig?.deepseekConfigured);
    if (eng === "nvidia") return Boolean(aiConfig?.nvidiaConfigured);
    if (eng === "zai") return Boolean(aiConfig?.zaiConfigured);
    return true; // Gemini can use server key or Firebase AI fallback
  }

  function handleSelectEngine(nextEngine) {
    if (demoMode) return;
    setEngine(nextEngine);
    localStorage.setItem(STORAGE_KEYS.AI_PROVIDER, nextEngine);
    if (!isEngineReady(nextEngine)) {
      setCfgTab(nextEngine === "council" ? "deepseek" : nextEngine);
      setSettingsOpen(true);
    }
  }

  async function handleAddManualMemory(e) {
    e.preventDefault();
    const text = memText.trim();
    if (!text || !onSaveAiMemory) return;
    setSavingMem(true);
    try {
      await onSaveAiMemory([
        {
          kind: memKind,
          scope: memScope,
          text,
          evidence: "Ditambahkan manual oleh pengguna",
          confidence: "tinggi"
        }
      ]);
      setMemText("");
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingMem(false);
    }
  }

  async function handleAcceptSuggestedMemory(item) {
    if (!onSaveAiMemory || savingMem) return;
    setSavingMem(true);
    try {
      await onSaveAiMemory([item]);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingMem(false);
    }
  }

  async function handleSaveValidFromSubmit(e) {
    e.preventDefault();
    if (!onSaveAnalyticsValidFrom || savingValidFrom) return;
    setSavingValidFrom(true);
    try {
      await onSaveAnalyticsValidFrom(validFromDraft);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingValidFrom(false);
    }
  }

  function handleToggleMemory() {
    setMemoryOpen((prev) => {
      const next = !prev;
      if (next) setSettingsOpen(false);
      return next;
    });
  }

  function handleToggleSettings() {
    setSettingsOpen((prev) => {
      if (!prev) setCfgTab(engine === "council" ? "deepseek" : engine);
      return !prev;
    });
  }

  async function handleSaveSettings(e) {
    e.preventDefault();
    if (demoMode) {
      setSettingsOpen(false);
      return;
    }
    if (!onSaveAiConfig) return;
    setSavingCfg(true);
    try {
      await onSaveAiConfig({
        deepseekKey: cfgDeepseekKey.trim(),
        deepseekApiUrl: cfgDeepseekUrl.trim(),
        deepseekModel: cfgDeepseekModel.trim() || "deepseek-chat",
        nvidiaKey: cfgNvidiaKey.trim(),
        nvidiaApiUrl: cfgNvidiaUrl.trim(),
        nvidiaModel: cfgNvidiaModel.trim() || "nvidia/nemotron-3-ultra-550b-a55b",
        geminiKey: cfgGeminiKey.trim(),
        geminiModel: cfgGeminiModel.trim() || "gemini-helium",
        zaiKey: cfgZaiKey.trim(),
        zaiApiUrl: cfgZaiUrl.trim(),
        zaiModel: cfgZaiModel.trim() || "z-ai/glm-5.3:free"
      });
      setCfgDeepseekKey("");
      setCfgNvidiaKey("");
      setCfgGeminiKey("");
      setCfgZaiKey("");
      setSettingsOpen(false);
    } finally {
      setSavingCfg(false);
    }
  }

  async function sendText(promptText, fromComposer = false) {
    const trimmed = String(promptText || "").trim();
    if (!trimmed || loading) return;
    if (demoMode) {
      setMessages((prev) => [
        ...prev,
        {
          id: `demo-lock-${Date.now()}`,
          role: "ai",
          provider: "system",
          engineTag: "Mode Demo · 0 Token",
          text: "Mode Demo — AI dimatikan (0 token). Hubungkan akun Google Sheets pribadi untuk mengaktifkan AI live.",
          action: null,
          actionStatus: null
        }
      ]);
      return;
    }

    const activeProvider = engine === "meta" ? "zai" : engine;

    if (!isEngineReady(engine)) {
      setCfgTab(engine === "council" ? "deepseek" : engine);
      setSettingsOpen(true);
      const label =
        engine === "council"
          ? "Minimal 1 AI (DeepSeek / NVIDIA / Gemini / Qwen)"
          : engine === "deepseek"
            ? "DeepSeek"
            : engine === "zai"
              ? "Qwen"
              : "NVIDIA";
      setMessages((prev) => [
        ...prev,
        {
          id: `cfg-${Date.now()}`,
          role: "ai",
          provider: activeProvider,
          engineTag: `${getProviderLabel(activeProvider)} · Perlu Konfigurasi`,
          text: `API Key **${label}** belum diisi. Tempel key di panel pengaturan di atas (otomatis sinkron dengan IDX Trading Desk), atau pilih engine lain yang aktif.`,
          action: null,
          actionStatus: null
        }
      ]);
      return;
    }

    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: trimmed }]);
    if (fromComposer) draft.current = "";
    const ticket = ++request.current;
    setLoading(true);

    try {
      const { replyText, action, council, usedProvider, usedModel } = await kirimPesanKeAgen(
        trimmed,
        liveState,
        {
          provider: engine,
          postFn,
          accountKey,
          geminiServerConfigured: Boolean(aiConfig?.geminiConfigured),
          demoMode
        }
      );
      if (ticket !== request.current) return;
      const resolvedProvider =
        usedProvider === "demo"
          ? activeProvider
          : usedProvider === "meta"
            ? "zai"
            : usedProvider || activeProvider;
      const provLabel =
        usedProvider === "demo"
          ? `${getProviderLabel(resolvedProvider)} (Demo)`
          : getProviderLabel(resolvedProvider);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "ai",
          provider: resolvedProvider,
          text: replyText,
          council: council || null,
          engineTag:
            resolvedProvider === "council"
              ? usedModel || "Panel 4 AI Crosscheck"
              : `${provLabel}${usedModel ? ` · ${usedModel}` : ""}`,
          action,
          actionStatus: action ? "pending" : null
        }
      ]);
    } catch (err) {
      if (ticket !== request.current) return;
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          retryText: trimmed,
          role: "ai",
          provider: activeProvider,
          engineTag: `${getProviderLabel(activeProvider)} · Gagal`,
          text: `Gagal memanggil AI: ${err?.message || "Periksa koneksi."}`,
          action: null,
          actionStatus: null
        }
      ]);
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }

  function handleReset() {
    request.current++;
    setLoading(false);
    resetSesiAgen();
    setMessages([
      {
        id: `reset-${Date.now()}`,
        role: "ai",
        provider: "system",
        engineTag: "AI Wealth Advisor",
        text: "Sesi di-reset.",
        action: null,
        actionStatus: null
      }
    ]);
  }

  async function handleConfirmAction(msgId, action) {
    await onExecuteAction(action);
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, actionStatus: "done" } : m))
    );
  }

  function handleCancelAction(msgId) {
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, actionStatus: "cancelled" } : m))
    );
  }

  const configuredCount =
    (aiConfig?.deepseekConfigured ? 1 : 0) +
    (aiConfig?.nvidiaConfigured ? 1 : 0) +
    (aiConfig?.geminiConfigured ? 1 : 0) +
    (aiConfig?.zaiConfigured ? 1 : 0);

  const activeSubtitle = demoMode
    ? "Mode Demo — AI dimatikan (0 token)"
    : engine === "council"
      ? `Panel Debat (${configuredCount}/4 AI aktif)`
      : engine === "deepseek"
        ? aiConfig?.deepseekConfigured
          ? aiConfig.deepseekModel || "deepseek-chat"
          : "Key belum diisi"
        : engine === "nvidia"
          ? aiConfig?.nvidiaConfigured
            ? aiConfig.nvidiaModel || "nvidia/nemotron-3-ultra-550b-a55b"
            : "Key belum diisi"
          : engine === "zai"
            ? aiConfig?.zaiConfigured
              ? aiConfig.zaiModel || "openrouter/free"
              : "Key belum diisi"
            : aiConfig?.geminiConfigured
              ? aiConfig.geminiModel || "gemini-helium"
              : "Gemini (Firebase AI)";

  const isOpen = embedded || open;
  if (!isOpen && hideFab) return null;

  return (
    <div className={embedded ? "ai-widget-embedded" : "ai-widget-anchor"}>
      {isOpen ? (
        <div
          className={`ai-panel ${embedded ? "is-embedded" : ""} ${
            !embedded && expanded ? "ai-panel-expanded" : ""
          }`}
        >
          <div className="ai-panel-header">
            <div className="ai-header-brand">
              <Sparkles size={16} className="ai-brand-icon" />
              <div className="ai-brand-text">
                <div className="ai-title">AI Wealth Advisor</div>
                <div className="ai-subtitle" title={activeSubtitle}>
                  {activeSubtitle}
                </div>
              </div>
            </div>

            <div className="ai-header-actions">
              <button
                type="button"
                className={`icon-btn ai-mem-hdr-btn ${memoryOpen ? "icon-btn-active" : ""}`}
                onClick={handleToggleMemory}
                title="Memori Pribadi & DNA Investasi/Belanja"
                aria-label="Memori & DNA Pribadi"
              >
                <Brain size={16} />
                {aiMemory.length > 0 && <span className="ai-mem-badge">{aiMemory.length}</span>}
              </button>
              <button
                type="button"
                className={`icon-btn ${settingsOpen ? "icon-btn-active" : ""}`}
                onClick={handleToggleSettings}
                title="Pengaturan Quad-Brain AI (DeepSeek / NVIDIA / Gemini / Qwen)"
                aria-label="Pengaturan Model AI"
              >
                <Settings size={16} />
              </button>
              {!embedded && (
                <button
                  type="button"
                  className="icon-btn ai-expand-btn"
                  onClick={() => setExpanded((e) => !e)}
                  title={expanded ? "Perkecil" : "Perbesar"}
                  aria-label={expanded ? "Perkecil" : "Perbesar"}
                >
                  {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={handleReset}
                title="Reset percakapan"
                aria-label="Reset percakapan"
              >
                <RotateCcw size={16} />
              </button>
              {!embedded && onSetOpen && (
                <button
                  type="button"
                  className="icon-btn ai-close-btn"
                  onClick={() => onSetOpen(false)}
                  title="Tutup (Esc)"
                  aria-label="Tutup AI Assistant"
                >
                  <X size={16} />
                </button>
              )}
            </div>
          </div>

          <div className="ai-engine-bar">
            <div className="ai-engine-switch" role="group" aria-label="Pilih Mesin AI">
              <button
                type="button"
                className={`ai-eng-btn ${engine === "deepseek" ? "active" : ""}`}
                disabled={demoMode}
                onClick={() => handleSelectEngine("deepseek")}
                title={demoMode ? "AI dimatikan di Mode Demo (0 token)" : `Pakai DeepSeek (${aiConfig?.deepseekModel || "deepseek-chat"})`}
              >
                <AdvisorAvatar id="deepseek" size={18} className="ai-eng-avatar" />
                DeepSeek
              </button>
              <button
                type="button"
                className={`ai-eng-btn ${engine === "nvidia" ? "active" : ""}`}
                disabled={demoMode}
                onClick={() => handleSelectEngine("nvidia")}
                title={demoMode ? "AI dimatikan di Mode Demo (0 token)" : `Pakai NVIDIA (${aiConfig?.nvidiaModel || "nemotron"})`}
              >
                <AdvisorAvatar id="nvidia" size={18} className="ai-eng-avatar" />
                NVIDIA
              </button>
              <button
                type="button"
                className={`ai-eng-btn ${engine === "gemini" ? "active" : ""}`}
                disabled={demoMode}
                onClick={() => handleSelectEngine("gemini")}
                title={demoMode ? "AI dimatikan di Mode Demo (0 token)" : `Pakai Gemini (${aiConfig?.geminiModel || "gemini-helium"})`}
              >
                <AdvisorAvatar id="gemini" size={18} className="ai-eng-avatar" />
                Gemini
              </button>
              <button
                type="button"
                className={`ai-eng-btn ${engine === "zai" ? "active" : ""}`}
                disabled={demoMode}
                onClick={() => handleSelectEngine("zai")}
                title={demoMode ? "AI dimatikan di Mode Demo (0 token)" : `Pakai Qwen (${aiConfig?.zaiModel || "openrouter/free"})`}
              >
                <AdvisorAvatar id="zai" size={18} className="ai-eng-avatar" />
                Qwen
              </button>
              <button
                type="button"
                className={`ai-eng-btn ${engine === "council" ? "active" : ""}`}
                disabled={demoMode}
                onClick={() => handleSelectEngine("council")}
                title={demoMode ? "AI dimatikan di Mode Demo (0 token)" : "4 AI berperan sesuai kelebihannya (DeepSeek Quant, NVIDIA Risiko, Gemini Konteks, Qwen Bahasa) lalu saling crosscheck 3 ronde"}
              >
                <AdvisorStack ids={["deepseek", "nvidia", "gemini", "zai"]} size={16} className="ai-eng-stack" />
                4 AI Debat
              </button>
            </div>
            <span className="ai-model-pill" title={activeSubtitle}>
              {activeSubtitle}
            </span>
          </div>

          {settingsOpen && (
            <form onSubmit={handleSaveSettings} className="ai-settings-drawer">
              <div className="ai-preset-row">
                {[
                  { id: "deepseek", label: "DeepSeek", ready: aiConfig?.deepseekConfigured },
                  { id: "nvidia", label: "NVIDIA", ready: aiConfig?.nvidiaConfigured },
                  { id: "gemini", label: "Gemini", ready: aiConfig?.geminiConfigured },
                  { id: "zai", label: "Qwen", ready: aiConfig?.zaiConfigured }
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    className={`ai-preset-chip ${cfgTab === tab.id ? "active" : ""}`}
                    onClick={() => setCfgTab(tab.id)}
                  >
                    <span className={`ai-eng-dot ${tab.ready ? "ready" : ""}`} />
                    {tab.label}
                  </button>
                ))}
              </div>

              {cfgTab === "deepseek" && (
                <div className="ai-settings-fields">
                  <input
                    type="password"
                    value={cfgDeepseekKey}
                    onChange={(e) => setCfgDeepseekKey(e.target.value)}
                    placeholder={
                      aiConfig?.deepseekConfigured
                        ? "Key DeepSeek tersimpan (kosongkan jika tidak ganti)"
                        : "Tempel API Key DeepSeek (sk-...)"
                    }
                    autoComplete="off"
                  />
                  <div className="ai-preset-row">
                    {AI_CHAT_MODEL_OPTIONS.deepseek.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`ai-mini-chip ${cfgDeepseekModel === m.id ? "active" : ""}`}
                        onClick={() => setCfgDeepseekModel(m.id)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <div className="ai-settings-two">
                    <input
                      type="text"
                      value={cfgDeepseekModel}
                      onChange={(e) => setCfgDeepseekModel(e.target.value)}
                      placeholder="deepseek-chat"
                      required
                    />
                    <input
                      type="url"
                      value={cfgDeepseekUrl}
                      onChange={(e) => setCfgDeepseekUrl(e.target.value)}
                      placeholder="Endpoint URL"
                      required
                    />
                  </div>
                </div>
              )}

              {cfgTab === "nvidia" && (
                <div className="ai-settings-fields">
                  <input
                    type="password"
                    value={cfgNvidiaKey}
                    onChange={(e) => setCfgNvidiaKey(e.target.value)}
                    placeholder={
                      aiConfig?.nvidiaConfigured
                        ? "Key NVIDIA tersimpan (kosongkan jika tidak ganti)"
                        : "Tempel API Key NVIDIA NIM (nvapi-...)"
                    }
                    autoComplete="off"
                  />
                  <div className="ai-preset-row">
                    {AI_CHAT_MODEL_OPTIONS.nvidia.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`ai-mini-chip ${cfgNvidiaModel === m.id ? "active" : ""}`}
                        onClick={() => {
                          setCfgNvidiaModel(m.id);
                          if (m.id.includes(":free")) {
                            setCfgNvidiaUrl(EXTERNAL_AI_PRESETS.openrouter.apiUrl);
                          } else {
                            setCfgNvidiaUrl(EXTERNAL_AI_PRESETS.nvidia.apiUrl);
                          }
                        }}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <div className="ai-settings-two">
                    <input
                      type="text"
                      value={cfgNvidiaModel}
                      onChange={(e) => setCfgNvidiaModel(e.target.value)}
                      placeholder="nvidia/nemotron-3-ultra-550b-a55b"
                      required
                    />
                    <input
                      type="url"
                      value={cfgNvidiaUrl}
                      onChange={(e) => setCfgNvidiaUrl(e.target.value)}
                      placeholder="Endpoint URL"
                      required
                    />
                  </div>
                </div>
              )}

              {cfgTab === "gemini" && (
                <div className="ai-settings-fields">
                  <input
                    type="password"
                    value={cfgGeminiKey}
                    onChange={(e) => setCfgGeminiKey(e.target.value)}
                    placeholder={
                      aiConfig?.geminiConfigured
                        ? "Key Gemini tersimpan (kosongkan jika tidak ganti)"
                        : "Tempel API Key Gemini (AIza... — opsional, ada Firebase AI)"
                    }
                    autoComplete="off"
                  />
                  <div className="ai-preset-row">
                    {AI_CHAT_MODEL_OPTIONS.gemini.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`ai-mini-chip ${cfgGeminiModel === m.id ? "active" : ""}`}
                        onClick={() => setCfgGeminiModel(m.id)}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={cfgGeminiModel}
                    onChange={(e) => setCfgGeminiModel(e.target.value)}
                    placeholder="gemini-helium"
                    required
                  />
                </div>
              )}

              {cfgTab === "zai" && (
                <div className="ai-settings-fields">
                  <input
                    type="password"
                    value={cfgZaiKey}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCfgZaiKey(val);
                      const k = val.trim();
                      if (/^gsk_/i.test(k)) {
                        setCfgZaiUrl(EXTERNAL_AI_PRESETS.groq.apiUrl);
                        setCfgZaiModel("qwen/qwen3.8-27b");
                      } else if (/^sk-or-/i.test(k)) {
                        setCfgZaiUrl(EXTERNAL_AI_PRESETS.zai.apiUrl);
                        if (cfgZaiModel !== "openrouter/free") {
                          setCfgZaiModel("openrouter/free");
                        }
                      } else if (/^sk-(?!or-)/i.test(k)) {
                        setCfgZaiUrl(EXTERNAL_AI_PRESETS.qwen.apiUrl);
                        if (!/^qwen\d/i.test(cfgZaiModel)) {
                          setCfgZaiModel("qwen3.8-flash");
                        }
                      }
                    }}
                    placeholder={
                      aiConfig?.zaiConfigured
                        ? "Key Qwen tersimpan (kosongkan jika tidak ganti)"
                        : "Tempel API Key Qwen (sk-or-v1-... / gsk_... / sk-...)"
                    }
                    autoComplete="off"
                  />
                  <div className="ai-preset-row">
                    {AI_CHAT_MODEL_OPTIONS.zai.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`ai-mini-chip ${cfgZaiModel === m.id ? "active" : ""}`}
                        onClick={() => {
                          setCfgZaiModel(m.id);
                          if (m.id === "qwen/qwen3.8-27b") {
                            setCfgZaiUrl(EXTERNAL_AI_PRESETS.groq.apiUrl);
                          } else if (m.id === "openrouter/free" || m.id.includes(":free")) {
                            setCfgZaiUrl(EXTERNAL_AI_PRESETS.zai.apiUrl);
                          } else {
                            setCfgZaiUrl(EXTERNAL_AI_PRESETS.qwen.apiUrl);
                          }
                        }}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <div className="ai-preset-row">
                    <button
                      type="button"
                      className={`ai-mini-chip ${cfgZaiUrl.includes("openrouter.ai") ? "active" : ""}`}
                      onClick={() => {
                        setCfgZaiUrl(EXTERNAL_AI_PRESETS.zai.apiUrl);
                        if (cfgZaiModel !== "openrouter/free") {
                          setCfgZaiModel("openrouter/free");
                        }
                      }}
                    >
                      OpenRouter Free
                    </button>
                    <button
                      type="button"
                      className={`ai-mini-chip ${cfgZaiUrl.includes("api.groq.com") ? "active" : ""}`}
                      onClick={() => {
                        setCfgZaiUrl(EXTERNAL_AI_PRESETS.groq.apiUrl);
                        setCfgZaiModel("qwen/qwen3.8-27b");
                      }}
                    >
                      Groq Free (Qwen 3.8)
                    </button>
                    <button
                      type="button"
                      className={`ai-mini-chip ${cfgZaiUrl.includes("aliyuncs.com") ? "active" : ""}`}
                      onClick={() => {
                        setCfgZaiUrl(EXTERNAL_AI_PRESETS.qwen.apiUrl);
                        if (!/^qwen\d/i.test(cfgZaiModel)) {
                          setCfgZaiModel("qwen3.8-flash");
                        }
                      }}
                    >
                      Alibaba Intl (DashScope)
                    </button>
                  </div>
                  <div className="ai-settings-two">
                    <input
                      type="text"
                      value={cfgZaiModel}
                      onChange={(e) => setCfgZaiModel(e.target.value)}
                      placeholder="openrouter/free"
                      required
                    />
                    <input
                      type="url"
                      value={cfgZaiUrl}
                      onChange={(e) => setCfgZaiUrl(e.target.value)}
                      placeholder="https://openrouter.ai/api/v1/chat/completions"
                      required
                    />
                  </div>
                </div>
              )}

              <div className="ai-settings-foot">
                <span className="muted">
                  {demoMode
                    ? "Mode Demo aman: API AI (DeepSeek, NVIDIA, Gemini, Qwen) dikunci agar kuota & billing Anda terlindungi."
                    : "Sinkron otomatis dengan key IDX Trading Desk di Apps Script."}
                </span>
                <button type="submit" disabled={savingCfg || demoMode} className="btn btn-primary btn-sm">
                  <Check size={14} />
                  <span>{savingCfg ? "..." : demoMode ? "Dikunci (Demo)" : "Simpan"}</span>
                </button>
              </div>
            </form>
          )}

          {memoryOpen && (
            <div className="ai-memory-drawer">
              <div className="ai-mem-head">
                <div>
                  <strong>Memori &amp; DNA Pribadi</strong>
                  <span className="muted"> · AI belajar &amp; patuh aturanmu</span>
                </div>
                <button
                  type="button"
                  className="ed-text-link"
                  disabled={loading || demoMode}
                  onClick={() => {
                    if (demoMode) return;
                    setMemoryOpen(false);
                    sendText("Audit pola trading & belanja ku, usulkan larangan pribadi");
                  }}
                >
                  {demoMode ? "Audit AI (Nonaktif)" : "Audit via AI ↗"}
                </button>
              </div>

              {personalDna && (
                <div className="ai-dna-grid">
                  <div className="ai-dna-box">
                    <div className="ai-dna-kicker">DNA Investasi (Semua Histori)</div>
                    {personalDna.trading?.hasData ? (
                      <div className="ai-dna-lines num-cell">
                        <div>
                          Win Rate <strong>{personalDna.trading.winRatePct}%</strong> · Payoff{" "}
                          <strong>{personalDna.trading.payoffRatio}×</strong>
                          {personalDna.trading.coolOffActive && (
                            <span className="ai-mem-pill danger">Cool-Off ({personalDna.trading.lossStreak}L)</span>
                          )}
                        </div>
                        {personalDna.trading.avgHoldDaysWin !== null &&
                          personalDna.trading.avgHoldDaysLoss !== null && (
                            <div className="muted">
                              Hold Cuan {personalDna.trading.avgHoldDaysWin} hr vs Rugi{" "}
                              {personalDna.trading.avgHoldDaysLoss} hr
                              {personalDna.trading.dispositionFlag === "TAHAN_RUGI_CEPAT_JUAL_CUAN"
                                ? " (rawan tahan rugi)"
                                : ""}
                            </div>
                          )}
                        {(personalDna.trading.edgeTickers?.length > 0 ||
                          personalDna.trading.antiEdgeTickers?.length > 0) && (
                          <div className="muted">
                            {personalDna.trading.edgeTickers?.length > 0 && (
                              <>Edge: <strong>{personalDna.trading.edgeTickers.map((e) => e.symbol).join(", ")}</strong></>
                            )}
                            {personalDna.trading.antiEdgeTickers?.length > 0 && (
                              <> · Bocor: <strong>{personalDna.trading.antiEdgeTickers.map((e) => e.symbol).join(", ")}</strong></>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="muted">Belum ada histori transaksi saham.</div>
                    )}
                  </div>

                  <div className="ai-dna-box">
                    <div className="ai-dna-kicker">
                      DNA Belanja ({personalDna.spending?.maturity === "KALIBRASI_AWAL" ? "Kalibrasi Awal" : personalDna.spending?.maturity})
                    </div>
                    <div className="ai-dna-lines num-cell">
                      <div>
                        <strong>{personalDna.spending?.txCount || 0} trx</strong> sejak{" "}
                        <strong>{personalDna.spending?.validFrom}</strong> · Burn{" "}
                        <strong>{formatRp(personalDna.spending?.avgDailyBurnRp || 0)}/hr</strong>
                      </div>
                      <div className="muted">
                        Weekend{" "}
                        <strong>
                          {(personalDna.spending?.weekendPremiumPct || 0) >= 0 ? "+" : ""}
                          {personalDna.spending?.weekendPremiumPct || 0}%
                        </strong>{" "}
                        vs Weekday · Porsi CC <strong>{personalDna.spending?.ccSharePct || 0}%</strong>
                        {personalDna.spending?.ccTicketMultiplier
                          ? ` (${personalDna.spending.ccTicketMultiplier}× tiket RK)`
                          : ""}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {onSaveAnalyticsValidFrom && (
                <form onSubmit={handleSaveValidFromSubmit} className="ai-mem-valid-row">
                  <label className="muted" htmlFor="aiValidFromInput">
                    Data belanja valid mulai:
                  </label>
                  <input
                    id="aiValidFromInput"
                    type="date"
                    value={validFromDraft}
                    onChange={(e) => setValidFromDraft(e.target.value)}
                    required
                  />
                  <button
                    type="submit"
                    disabled={savingValidFrom}
                    className="btn btn-sm"
                  >
                    {savingValidFrom ? "..." : "Set"}
                  </button>
                </form>
              )}

              {personalDna?.suggestedMemories?.length > 0 && (
                <div className="ai-mem-suggest">
                  <div className="ai-dna-kicker">Saran Otomatis dari Data (1-Klik Simpan)</div>
                  <div className="ai-mem-list">
                    {personalDna.suggestedMemories.slice(0, 3).map((sg, idx) => (
                      <div key={idx} className="ai-mem-item is-suggest">
                        <div className="ai-mem-item-body">
                          <span className="ai-mem-pill">{memoryLabel(sg.kind)} · {memoryLabel(sg.scope)}</span>
                          <span>{sg.text}</span>
                          {sg.evidence && <small className="muted">{sg.evidence}</small>}
                        </div>
                        <button
                          type="button"
                          disabled={savingMem}
                          className="btn btn-primary btn-sm"
                          onClick={() => handleAcceptSuggestedMemory(sg)}
                          title="Simpan aturan ini ke AI_MEMORY"
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <form onSubmit={handleAddManualMemory} className="ai-mem-form">
                <div className="ai-mem-selects">
                  <select value={memKind} onChange={(e) => setMemKind(e.target.value)} aria-label="Jenis memori">
                    <option value="LARANGAN">{memoryLabels.LARANGAN}</option>
                    <option value="IDE">{memoryLabels.IDE}</option>
                    <option value="KOREKSI">{memoryLabels.KOREKSI}</option>
                    <option value="TARGET">{memoryLabels.TARGET}</option>
                    <option value="POLA">{memoryLabels.POLA}</option>
                  </select>
                  <select value={memScope} onChange={(e) => setMemScope(e.target.value)} aria-label="Cakupan">
                    <option value="INVESTASI">{memoryLabels.INVESTASI}</option>
                    <option value="BELANJA">{memoryLabels.BELANJA}</option>
                    <option value="UMUM">{memoryLabels.UMUM}</option>
                  </select>
                </div>
                <div className="ai-mem-input-row">
                  <input
                    type="text"
                    value={memText}
                    onChange={(e) => setMemText(e.target.value)}
                    placeholder="Tulis larangan / aturan pribadimu..."
                    disabled={savingMem}
                  />
                  <button
                    type="submit"
                    disabled={savingMem || !memText.trim()}
                    className="btn btn-primary btn-sm"
                  >
                    <Check size={14} />
                  </button>
                </div>
              </form>

              <div className="ai-mem-list">
                {!aiMemory.length ? (
                  <div className="muted">
                    Belum ada aturan tersimpan di tab AI_MEMORY. Tambah manual, klik saran di atas, atau chat langsung ke AI.
                  </div>
                ) : (
                  aiMemory.map((m) => (
                    <div key={m.id} className="ai-mem-item">
                      <div className="ai-mem-item-body">
                        <span className={`ai-mem-pill ${m.kind === "LARANGAN" ? "danger" : ""}`}>
                          {memoryLabel(m.kind)} · {memoryLabel(m.scope)}
                        </span>
                        <span>{m.text}</span>
                        {m.evidence && <small className="muted">{m.evidence}</small>}
                      </div>
                      {onDeleteAiMemory && (
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          onClick={() => onDeleteAiMemory(m.id)}
                          title="Arsipkan memori ini"
                          aria-label="Hapus memori"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {contextSession && contextSession.allocation && contextSession.allocation !== "SELF" && (
            <div className="ai-ctx-strip">
              <span>
                <span className="ed-ctx-dot" aria-hidden="true" /> Mode Jalan aktif:{" "}
                <strong>{getAllocationMeta(contextSession.allocation).label}</strong> (s/d{" "}
                {contextSession.end_label || "23:59 WIB"})
              </span>
              {onClearContextSession && (
                <button
                  type="button"
                  className="ed-text-link"
                  onClick={onClearContextSession}
                >
                  Matikan
                </button>
              )}
            </div>
          )}

          <div className="ai-messages">
            {messages.map((m) => {
              const ownerVar = resolveOwnerVariant(accountSettings);
              const ownerLabel = getOwnerFirstName(accountSettings);
              const speakerId =
                m.role === "ai"
                  ? resolveAiMessageSpeakerId(m)
                  : "user";
              return (
              <div key={m.id} className={`ai-bubble-wrap ${m.role}`}>
                {m.role === "ai" && (
                  <div className="ai-bubble-engine adv-bubble-head">
                    {speakerId === "system" ? (
                      <Sparkles size={14} className="ai-brand-icon" />
                    ) : speakerId === "council" || m.council ? (
                      <AdvisorStack
                        ids={["deepseek", "nvidia", "gemini", "zai"]}
                        ownerVariant={ownerVar}
                        size={19}
                        moderatorId={m.council?.moderator?.brain || ""}
                      />
                    ) : (
                      <AdvisorAvatar id={speakerId} ownerVariant={ownerVar} size={20} />
                    )}
                    <span>{m.engineTag || "AI Wealth Advisor"}</span>
                  </div>
                )}
                {m.role === "user" && (
                  <div className="ai-bubble-engine adv-bubble-head is-user">
                    <span>{ownerLabel}</span>
                    <AdvisorAvatar id="user" ownerVariant={ownerVar} size={18} />
                  </div>
                )}
                <div className={`ai-bubble ${m.role}`}>
                  <FormattedMessage text={m.text} />
                </div>
                {m.retryText && !loading && m === messages.at(-1) && (
                  <button className="ai-chip" type="button" onClick={() => sendText(m.retryText)}>
                    Coba lagi
                  </button>
                )}
                {m.council && <CouncilBreakdown council={m.council} ownerVariant={ownerVar} />}
                {m.action && (
                  <ActionConfirmationCard
                    action={m.action}
                    status={m.actionStatus}
                    categories={liveState.categories}
                    transactions={liveState.transactions}
                    onConfirm={(act) => handleConfirmAction(m.id, act)}
                    onCancel={() => handleCancelAction(m.id)}
                  />
                )}
              </div>
              );
            })}

            {loading && (
              <div className="ai-typing">
                {engine === "council" ? (
                  <AdvisorStack ids={["deepseek", "nvidia", "gemini", "zai"]} size={18} />
                ) : (
                  <AdvisorAvatar id={engine} size={20} thinking />
                )}
                <Loader2 size={14} className="spin" />
                <span>
                  {engine === "council"
                    ? "Panel 4 AI sedang berdebat & crosscheck poin-per-poin..."
                    : "Menganalisis..."}
                </span>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {demoMode && (
            <div className="ai-ctx-strip" role="status">
              <span>
                Mode Demo — AI dimatikan (0 token). Hubungkan akun Google Sheets pribadi untuk mengaktifkan AI live.
              </span>
            </div>
          )}

          <div className="ai-quick-chips">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                className="ai-chip"
                disabled={loading || demoMode}
                onClick={() => sendText(q)}
              >
                {q}
              </button>
            ))}
          </div>

          <AdvisorComposer draft={draft} loading={loading} demoMode={demoMode} sendText={sendText} />
        </div>
      ) : (
        <button
          className="ai-fab"
          onClick={() => onSetOpen(true)}
          title="AI Assistant"
          aria-label="AI Assistant"
        >
          <Sparkles size={16} />
        </button>
      )}
    </div>
  );
}
