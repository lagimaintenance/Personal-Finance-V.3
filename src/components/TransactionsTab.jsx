import { indexLedger, searchLedger } from "../utils/ledgerSearch.js";
import React, { useMemo, useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import {
  Plus,
  Trash2,
  Check,
  X,
  FileUp,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Zap,
  Upload,
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ShieldCheck,
  AlertTriangle,
  SlidersHorizontal,
  Tag,
  Calendar,
  Pencil,
  History
} from "lucide-react";
import { playSoftClick } from "../utils/soundFx";
import {
  formatRp,
  formatCompactRp,
  formatGroupedNumber,
  parseGroupedNumberInput,
  getMonthKey,
  getCategoryName,
  formatMonthLabel,
  formatDateShort,
  toLocalDateTimeInputValue,
  toIsoDateInputValue
} from "../utils/formatters";
import { extractTextFromUploadedFile } from "../utils/pdfExtractor";
import { parseBcaStatementWithAI } from "../services/aiAgent";
import { parseBcaStatementDetailed } from "../utils/bcaRegexParser";
import { isBcaCreditCardStatement, parseBcaCreditCardDetailed } from "../utils/bcaCcParser";
import {
  annotateDuplicates,
  buildMonthlyClosingAudit,
  isCreditCardPayment,
  isRdnWithdrawalRow
} from "../utils/deduplicator";
import { buildHistoricalMerchantMap, predictSmartCategory } from "../utils/categoryEngine";
import {
  getTxSourceBadge,
  sourceCodeToCanonicalValue,
  ALLOCATION_OPTIONS,
  resolveTxAllocation,
  isInternalRdnWithdrawTx,
  normalizeCashAnchors,
  computeLiveCashState
} from "../utils/liveCashEngine";
import {
  computeBudgetAndBurnRate,
  normalizeBudgets,
  normalizeBudgetConfig,
  DEFAULT_FIXED_CAT_IDS,
  SUGGESTED_BUDGET_CAT_IDS
} from "../utils/budgetAnalytics";

function isOrphanAutoCategory(cat) {
  return /^Kategori\s*#\d+$/i.test(String(cat?.NAME || "").trim());
}

function getRowCategoryOptions(categories, currentCatId) {
  const curId = Number(currentCatId);
  return (categories || []).filter(
    (c) => !isOrphanAutoCategory(c) || Number(c._id) === curId
  );
}

function FormattedAmountInput({
  value,
  onValueChange,
  allowEmpty = false,
  className = "",
  onFocus,
  onBlur,
  ...rest
}) {
  const [focused, setFocused] = useState(false);
  const [rawDraft, setRawDraft] = useState("");

  const displayVal = focused
    ? rawDraft
    : formatGroupedNumber(value, { allowEmpty });

  function handleFocus(e) {
    setFocused(true);
    const num = parseGroupedNumberInput(value);
    if (
      value === "" ||
      value === null ||
      value === undefined ||
      (allowEmpty && (!Number.isFinite(num) || num === 0))
    ) {
      setRawDraft("");
    } else if (Number.isFinite(num)) {
      setRawDraft(String(num).replace(".", ","));
    } else {
      setRawDraft(String(value));
    }
    if (onFocus) onFocus(e);
  }

  function handleChange(e) {
    const nextRaw = e.target.value;
    setRawDraft(nextRaw);
    if (String(nextRaw).trim() === "") {
      onValueChange(allowEmpty ? "" : "0");
      return;
    }
    const parsed = parseGroupedNumberInput(nextRaw);
    if (Number.isFinite(parsed)) {
      onValueChange(String(parsed));
    }
  }

  function handleBlur(e) {
    setFocused(false);
    if (onBlur) onBlur(e);
  }

  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      className={className}
      value={displayVal}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );
}

function TransactionRow({
  tx,
  categories,
  draft,
  onStageEdit,
  onSaveSingle,
  onDelete
}) {
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const curType = draft && draft.type !== undefined ? Number(draft.type) : Number(tx.type);
  const curCatId =
    draft && draft.id_category !== undefined ? Number(draft.id_category) : Number(tx.id_category);
  const curDesc = draft && draft.desc !== undefined ? draft.desc : tx.desc || "";
  const curAmount =
    draft && draft.amount !== undefined ? draft.amount : String(tx.amount ?? 0);
  const curSource =
    draft && draft.source !== undefined ? draft.source : tx.source || "";
  const curAlloc =
    draft && draft.allocation !== undefined
      ? draft.allocation
      : resolveTxAllocation(tx).code;

  const srcBadge = getTxSourceBadge({ ...tx, source: curSource });
  const allocMeta = resolveTxAllocation({ ...tx, allocation: curAlloc });
  const isDirty = Boolean(draft);

  function updateField(field, val) {
    const next = {
      type: curType,
      id_category: curCatId,
      desc: curDesc,
      amount: curAmount,
      source: curSource,
      allocation: curAlloc,
      [field]: val
    };
    onStageEdit(tx, next);
  }

  async function handleSave() {
    setSaving(true);
    try {
      await onSaveSingle(tx, {
        type: curType,
        id_category: Number(curCatId),
        desc: String(curDesc),
        amount: Math.max(0, Number(curAmount) || 0),
        source: String(curSource),
        allocation: String(curAlloc)
      });
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Hapus transaksi #${tx._id}?`)) return;
    setDeleting(true);
    try {
      await onDelete(tx._id);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setDeleting(false);
    }
  }

  return (
    <tr className={isDirty ? "row-dirty" : ""}>
      <td className="muted num-cell">#{tx._id}</td>
      <td className="nowrap muted">{formatDateShort(tx.date)}</td>
      <td>
        <button
          type="button"
          className={`sign-badge sign-toggle-btn ${curType === 1 ? "sign-in" : "sign-out"}`}
          onClick={() => updateField("type", curType === 1 ? 0 : 1)}
          title="Klik untuk ganti Masuk (+) / Keluar (−)"
          aria-label="Ubah tipe transaksi"
        >
          {curType === 1 ? "+" : "−"}
        </button>
      </td>
      <td>
        <select
          className={`tx-src-select src-${srcBadge.variant}`}
          value={srcBadge.code}
          onChange={(e) => {
            const code = e.target.value;
            if (code === "WALLET") {
              updateField("source", tx.source || "");
              return;
            }
            updateField("source", code === "OTHER" ? "" : sourceCodeToCanonicalValue(code));
          }}
          title={`Sumber: ${srcBadge.title} (klik untuk ubah)`}
          aria-label="Sumber transaksi"
        >
          <option value="RK">RK</option>
          <option value="CC">CC</option>
          <option value="RDN">RDN</option>
          <option value="TUNAI">Tunai</option>
          {srcBadge.code === "WALLET" && <option value="WALLET">{srcBadge.label}</option>}
          {srcBadge.code === "OTHER" && <option value="OTHER">{srcBadge.label}</option>}
        </select>
      </td>
      <td>
        <select
          className="select-control inline-select"
          value={curCatId}
          onChange={(e) => updateField("id_category", Number(e.target.value))}
          aria-label="Kategori"
        >
          {getRowCategoryOptions(categories, curCatId).map((cat) => (
            <option key={cat._id} value={cat._id}>
              {cat.NAME}
            </option>
          ))}
        </select>
      </td>
      <td>
        <select
          className={`tx-alloc-select alloc-${allocMeta.variant}`}
          value={curAlloc}
          onChange={(e) => updateField("allocation", e.target.value)}
          title={`Peruntukan: ${allocMeta.label}`}
          aria-label="Peruntukan"
        >
          {ALLOCATION_OPTIONS.map((opt) => (
            <option key={opt.code} value={opt.code}>
              {opt.short}
            </option>
          ))}
        </select>
      </td>
      <td>
        <input
          type="text"
          className="inline-desc"
          value={curDesc}
          onChange={(e) => updateField("desc", e.target.value)}
          placeholder="Deskripsi..."
          aria-label="Deskripsi"
        />
      </td>
      <td className="text-right">
        <div className={`tx-amount-cell ${curType === 1 ? "text-success" : "text-danger"}`}>
          <span className="tx-rp-sign" aria-hidden="true">
            {curType === 1 ? "+Rp" : "-Rp"}
          </span>
          <FormattedAmountInput
            className={`inline-amount-ed num-cell text-right ${
              curType === 1 ? "text-success" : "text-danger"
            }`}
            value={curAmount}
            onValueChange={(val) => updateField("amount", val)}
            aria-label="Nominal transaksi"
          />
        </div>
      </td>
      <td className="action-cell text-center">
        <div className="action-cell-inner">
          <button
            type="button"
            className={`icon-btn ${isDirty ? "icon-btn-active" : ""}`}
            onClick={handleSave}
            disabled={saving}
            title="Simpan baris ini"
            aria-label="Simpan baris"
          >
            <Check size={14} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            onClick={handleDelete}
            disabled={deleting}
            title="Hapus baris"
            aria-label="Hapus baris"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </td>
    </tr>
  );
}

function MobileTransactionItem({
  tx,
  categories,
  draft,
  onStageEdit,
  onSaveSingle,
  onDelete
}) {
  const [expanded, setExpanded] = useState(false);
  const [swipeOpen, setSwipeOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const draggedRef = useRef(false);

  const curType = draft && draft.type !== undefined ? Number(draft.type) : Number(tx.type);
  const curCatId =
    draft && draft.id_category !== undefined ? Number(draft.id_category) : Number(tx.id_category);
  const curDesc = draft && draft.desc !== undefined ? draft.desc : tx.desc || "";
  const curAmount =
    draft && draft.amount !== undefined ? draft.amount : String(tx.amount ?? 0);
  const curSource =
    draft && draft.source !== undefined ? draft.source : tx.source || "";
  const curAlloc =
    draft && draft.allocation !== undefined
      ? draft.allocation
      : resolveTxAllocation(tx).code;

  const srcBadge = getTxSourceBadge({ ...tx, source: curSource });
  const allocMeta = resolveTxAllocation({ ...tx, allocation: curAlloc });
  const isDirty = Boolean(draft);
  const isIn = curType === 1;
  const catName = getCategoryName(categories, curCatId);

  function updateField(field, val) {
    const next = {
      type: curType,
      id_category: curCatId,
      desc: curDesc,
      amount: curAmount,
      source: curSource,
      allocation: curAlloc,
      [field]: val
    };
    onStageEdit(tx, next);
  }

  async function handleSave(e) {
    e.stopPropagation();
    setSaving(true);
    try {
      await onSaveSingle(tx, {
        type: curType,
        id_category: Number(curCatId),
        desc: String(curDesc),
        amount: Math.max(0, Number(curAmount) || 0),
        source: String(curSource),
        allocation: String(curAlloc)
      });
      setExpanded(false);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(e) {
    e.stopPropagation();
    if (!window.confirm(`Hapus transaksi #${tx._id}?`)) return;
    setDeleting(true);
    try {
      await onDelete(tx._id);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className={`tx-mob-item ${isDirty ? "is-dirty" : ""}`}>
      <div className="tx-mob-swipe-wrap">
        <div className="tx-mob-swipe-actions" aria-hidden={!swipeOpen}>
          <button
            type="button"
            className="tx-mob-swipe-btn is-edit"
            onClick={(e) => {
              e.stopPropagation();
              playSoftClick();
              setSwipeOpen(false);
              setExpanded(true);
            }}
            aria-label="Edit transaksi"
          >
            <Pencil size={14} />
            <span>Edit</span>
          </button>
          <button
            type="button"
            className="tx-mob-swipe-btn is-del"
            onClick={handleDelete}
            disabled={deleting}
            aria-label="Hapus transaksi"
          >
            <Trash2 size={14} />
            <span>Hapus</span>
          </button>
        </div>

        <motion.div
          className="tx-mob-swipe-fg"
          drag="x"
          dragDirectionLock
          dragConstraints={{ left: -128, right: 0 }}
          dragElastic={0.12}
          animate={{ x: swipeOpen ? -128 : 0 }}
          transition={{ type: "spring", stiffness: 360, damping: 32 }}
          onDragStart={() => {
            draggedRef.current = true;
          }}
          onDragEnd={(_, info) => {
            if (info.offset.x < -44 || info.velocity.x < -280) {
              setSwipeOpen(true);
            } else if (info.offset.x > 30 || info.velocity.x > 250) {
              setSwipeOpen(false);
            }
            window.setTimeout(() => {
              draggedRef.current = false;
            }, 60);
          }}
        >
          <button
            type="button"
            className="tx-mob-main"
            onClick={() => {
              if (draggedRef.current) return;
              if (swipeOpen) {
                setSwipeOpen(false);
                return;
              }
              setExpanded((v) => !v);
            }}
            aria-expanded={expanded}
          >
            <div className="tx-mob-left">
              <div className="tx-mob-desc">{curDesc || catName}</div>
              <div className="tx-mob-meta">
                <span>{formatDateShort(tx.date)}</span>
                {srcBadge.label !== "—" && (
                  <span className={`tx-src-pill src-${srcBadge.variant}`} title={srcBadge.title}>
                    {srcBadge.label}
                  </span>
                )}
                <span>·</span>
                <span className="tx-mob-cat">{catName}</span>
                {allocMeta.code !== "SELF" && (
                  <span className={`tx-alloc-pill alloc-${allocMeta.variant}`}>
                    {allocMeta.short}
                  </span>
                )}
              </div>
            </div>
            <div className={`tx-mob-amt num-cell ${isIn ? "text-success" : "text-danger"}`}>
              {isIn ? "+" : "−"}
              {formatRp(Number(curAmount) || 0)}
            </div>
          </button>
        </motion.div>
      </div>

      {expanded && (
        <div className="tx-mob-editor">
          <div className="tx-mob-fields">
            <div className="tx-mob-three">
              <select
                className="select-control"
                value={curType}
                onChange={(e) => updateField("type", Number(e.target.value))}
                aria-label="Tipe"
              >
                <option value={0}>− Keluar</option>
                <option value={1}>+ Masuk</option>
              </select>
              <select
                className="select-control"
                value={srcBadge.code}
                onChange={(e) => {
                  const code = e.target.value;
                  if (code === "WALLET") {
                    updateField("source", tx.source || "");
                    return;
                  }
                  updateField("source", code === "OTHER" ? "" : sourceCodeToCanonicalValue(code));
                }}
                aria-label="Sumber"
              >
                <option value="RK">RK</option>
                <option value="CC">CC</option>
                <option value="RDN">RDN</option>
                <option value="TUNAI">Tunai</option>
                {srcBadge.code === "WALLET" && <option value="WALLET">{srcBadge.label}</option>}
                {srcBadge.code === "OTHER" && <option value="OTHER">{srcBadge.label}</option>}
              </select>
              <FormattedAmountInput
                className="num-cell text-right"
                value={curAmount}
                onValueChange={(val) => updateField("amount", val)}
                placeholder="Nominal Rp"
                aria-label="Nominal"
              />
            </div>
            <div className="tx-mob-two">
              <select
                className="select-control"
                value={curCatId}
                onChange={(e) => updateField("id_category", Number(e.target.value))}
                aria-label="Kategori"
              >
                {getRowCategoryOptions(categories, curCatId).map((cat) => (
                  <option key={cat._id} value={cat._id}>
                    {cat.NAME}
                  </option>
                ))}
              </select>
              <select
                className="select-control"
                value={curAlloc}
                onChange={(e) => updateField("allocation", e.target.value)}
                aria-label="Peruntukan"
              >
                {ALLOCATION_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              value={curDesc}
              onChange={(e) => updateField("desc", e.target.value)}
              placeholder="Deskripsi..."
              aria-label="Deskripsi"
            />
          </div>
          <div className="tx-mob-actions">
            <span className="muted num-cell">#{tx._id}</span>
            <div className="btn-row">
              <button
                type="button"
                className="icon-btn icon-btn-danger"
                onClick={handleDelete}
                disabled={deleting}
                title="Hapus"
              >
                <Trash2 size={14} />
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleSave}
                disabled={saving}
              >
                <Check size={14} />
                <span>{saving ? "..." : "Simpan"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TransactionsTab({
  demoMode = false,
  accountSettings = null,
  transactions,
  categories,
  categoryRules = [],
  cashPosition = {},
  cashTransfers = [],
  cashAnchors = null,
  onSaveCashPosition,
  onSaveCashAnchors,
  onAddCashTransfer,
  monthlyBudgets = [],
  budgetConfig = null,
  contextSession = null,
  onSaveBudgets,
  onSaveCategories,
  onSaveCategoryRule,
  onDeleteCategoryRule,
  defaultMonth = "all",
  initialWorkspace = "ledger",
  onClearInitialWorkspace,
  initialOpenBudget = false,
  onClearInitialOpenBudget,
  initialFilter = null,
  onClearInitialFilter,
  onUpdateTransaction,
  onBatchUpdateTransactions,
  onDeleteTransaction,
  onBatchDeleteTransactions,
  onAddTransactions,
  showToast
}) {
  const [filterMonth, setFilterMonth] = useState(() =>
    initialFilter?.month !== undefined
      ? initialFilter.month
      : defaultMonth && defaultMonth !== "all"
      ? defaultMonth
      : "all"
  );
  const [filterDate, setFilterDate] = useState(() => initialFilter?.date || "");
  const [filterType, setFilterType] = useState(() => initialFilter?.type ?? "all");
  const [filterSource, setFilterSource] = useState(() => initialFilter?.source ?? "all");
  const [filterAllocation, setFilterAllocation] = useState(() => initialFilter?.allocation ?? "all");
  const [filterCategory, setFilterCategory] = useState(() => initialFilter?.categoryId ?? "all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState("date_desc");
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 50;

  // Pending Multi-Row Edits (Simpan Massal)
  const [pendingEdits, setPendingEdits] = useState({});
  const [batchSaving, setBatchSaving] = useState(false);

  // Workspace Sub-Views: "ledger" | "import" | "budget"
  const [workspace, setWorkspace] = useState(() =>
    initialOpenBudget ? "budget" : initialWorkspace || "ledger"
  );
  const [budgetSubTab, setBudgetSubTab] = useState("budget"); // "budget" | "categories"
  const [catDrawerTab, setCatDrawerTab] = useState("categories"); // "categories" | "rules"
  const [draftCategories, setDraftCategories] = useState([]);
  const [newCatName, setNewCatName] = useState("");
  const [newCatType, setNewCatType] = useState(0);
  const [savingCats, setSavingCats] = useState(false);

  const [newRuleKw, setNewRuleKw] = useState("");
  const [newRuleType, setNewRuleType] = useState(0);
  const [newRuleCatId, setNewRuleCatId] = useState(25);
  const [savingRule, setSavingRule] = useState(false);

  // Budget Bulanan State
  const [editingBudget, setEditingBudget] = useState(false);
  const [draftBudgets, setDraftBudgets] = useState([]);
  const [draftMasterEnabled, setDraftMasterEnabled] = useState(true);
  const [draftInvestPct, setDraftInvestPct] = useState(20);
  const [addCatId, setAddCatId] = useState("");
  const [savingBudget, setSavingBudget] = useState(false);

  useEffect(() => {
    if (initialOpenBudget) {
      setWorkspace("budget");
      setBudgetSubTab("budget");
      if (onClearInitialOpenBudget) onClearInitialOpenBudget();
    }
  }, [initialOpenBudget, onClearInitialOpenBudget]);

  useEffect(() => {
    if (initialWorkspace && ["ledger", "import", "budget"].includes(initialWorkspace)) {
      setWorkspace(initialWorkspace);
      if (onClearInitialWorkspace) onClearInitialWorkspace();
    }
  }, [initialWorkspace, onClearInitialWorkspace]);

  useEffect(() => {
    if (initialFilter) {
      setWorkspace("ledger");
      if (initialFilter.month !== undefined) setFilterMonth(initialFilter.month);
      if (initialFilter.date !== undefined) setFilterDate(initialFilter.date || "");
      if (initialFilter.categoryId !== undefined) setFilterCategory(initialFilter.categoryId);
      if (initialFilter.source !== undefined) setFilterSource(initialFilter.source);
      if (initialFilter.allocation !== undefined) setFilterAllocation(initialFilter.allocation);
      if (initialFilter.type !== undefined) setFilterType(initialFilter.type);
      if (onClearInitialFilter) onClearInitialFilter();
    }
  }, [initialFilter, onClearInitialFilter]);

  // BCA Import State
  const [rawText, setRawText] = useState("");
  const [parsedRows, setParsedRows] = useState([]);
  const [previewFilter, setPreviewFilter] = useState("ALL"); // "ALL" | "NEW" | "SKIPPED"
  const [parseMeta, setParseMeta] = useState(null);
  const [statusMsg, setStatusMsg] = useState("");
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [syncingPdfBal, setSyncingPdfBal] = useState(false);
  const [parserMode, setParserMode] = useState("regex");
  const [closingMode, setClosingMode] = useState(true);
  const [closingFxChecks, setClosingFxChecks] = useState({});
  const [closingOrphanChecks, setClosingOrphanChecks] = useState({});
  const [verifyMatchedEmail, setVerifyMatchedEmail] = useState(true);
  const [migratingRdnWd, setMigratingRdnWd] = useState(false);

  // Add Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [newDate, setNewDate] = useState(() => toLocalDateTimeInputValue());
  const [newType, setNewType] = useState(0);
  const [newCat, setNewCat] = useState(25);
  const [newDesc, setNewDesc] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newSource, setNewSource] = useState("BCA / Manual");
  const [newAllocation, setNewAllocation] = useState("SELF");
  const [adding, setAdding] = useState(false);

  const availableMonths = useMemo(() => {
    const set = new Set();
    const currentMk = getMonthKey(Date.now());
    if (currentMk !== "Unknown") set.add(currentMk);
    transactions.forEach((tx) => {
      const mk = getMonthKey(tx.date);
      if (mk !== "Unknown") set.add(mk);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const selectableCategories = useMemo(
    () => (categories || []).filter((c) => !isOrphanAutoCategory(c)),
    [categories]
  );

  const expenseCategories = useMemo(
    () => selectableCategories.filter((c) => Number(c.TYPE) === 0 && Number(c._id) !== 42),
    [selectableCategories]
  );

  const budgetData = useMemo(
    () =>
      computeBudgetAndBurnRate({
        transactions,
        categories,
        budgets: monthlyBudgets,
        budgetConfig,
        selectedMonth: filterMonth
      }),
    [transactions, categories, monthlyBudgets, budgetConfig, filterMonth]
  );

  function openBudgetEditor() {
    const normCfg = normalizeBudgetConfig(budgetConfig);
    setDraftMasterEnabled(normCfg.enabled);
    setDraftInvestPct(normCfg.investTargetPct);
    const existing = normalizeBudgets(monthlyBudgets);
    if (existing.length > 0) {
      setDraftBudgets(
        existing.map((b) => ({
          id_category: b.id_category,
          category_name: getCategoryName(categories, b.id_category),
          budget_amount: b.budget_amount,
          budget_group: b.budget_group
        }))
      );
    } else {
      const suggested = SUGGESTED_BUDGET_CAT_IDS.filter((id) =>
        expenseCategories.some((c) => Number(c._id) === id)
      ).map((id) => ({
        id_category: id,
        category_name: getCategoryName(categories, id),
        budget_amount: "",
        budget_group: DEFAULT_FIXED_CAT_IDS.has(id) ? "TETAP" : "VARIABEL"
      }));
      setDraftBudgets(suggested);
    }
    setAddCatId("");
    setEditingBudget(true);
  }

  function handleAddBudgetRow() {
    const cid = Number(addCatId);
    if (!cid || draftBudgets.some((d) => Number(d.id_category) === cid)) return;
    setDraftBudgets((prev) => [
      ...prev,
      {
        id_category: cid,
        category_name: getCategoryName(categories, cid),
        budget_amount: "",
        budget_group: DEFAULT_FIXED_CAT_IDS.has(cid) ? "TETAP" : "VARIABEL"
      }
    ]);
    setAddCatId("");
  }

  function updateDraftBudget(idx, patch) {
    setDraftBudgets((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  function removeDraftBudget(idx) {
    setDraftBudgets((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSaveBudgetSubmit(e) {
    e.preventDefault();
    if (!onSaveBudgets) return;
    const cleaned = draftBudgets
      .map((d) => ({
        id_category: Number(d.id_category),
        category_name: getCategoryName(categories, d.id_category),
        budget_amount: Math.max(0, Math.round(Number(d.budget_amount) || 0)),
        budget_group: d.budget_group === "TETAP" ? "TETAP" : "VARIABEL"
      }))
      .filter((d) => d.id_category > 0 && d.budget_amount > 0);

    const nextConfig = normalizeBudgetConfig({
      enabled: draftMasterEnabled,
      investTargetPct: Number(draftInvestPct)
    });

    setSavingBudget(true);
    try {
      await onSaveBudgets(cleaned, nextConfig);
      setEditingBudget(false);
    } finally {
      setSavingBudget(false);
    }
  }

  const unusedExpenseCategories = expenseCategories.filter(
    (c) => !draftBudgets.some((d) => Number(d.id_category) === Number(c._id))
  );

  const renderBudgetItemRow = (it) => {
    const fillClass =
      it.status === "OVER" ? "fill-danger" : it.status === "WARN" ? "fill-warn" : "";
    const statusTextClass =
      it.status === "OVER" ? "text-danger" : it.status === "WARN" ? "text-warning" : "";
    return (
      <div key={it.id_category} className="budget-row">
        <div className="budget-row-top">
          <span className="budget-cat-name">{it.name}</span>
          <span className="num-cell budget-nums">
            <strong className={statusTextClass}>{formatCompactRp(it.spent)}</strong>
            <span className="muted"> / {formatCompactRp(it.budget)}</span>
            {it.status === "OVER" && (
              <span className="over-tag">+{formatCompactRp(Math.abs(it.remaining))}</span>
            )}
          </span>
        </div>
        <div className="progress-track">
          <div
            className={`progress-fill ${fillClass}`}
            style={{ width: `${Math.min(100, it.pct)}%` }}
          />
        </div>
      </div>
    );
  };

  const ledgerIndex = useMemo(() => {
    const list = transactions.filter((tx) => {
      if (filterMonth !== "all" && getMonthKey(tx.date) !== filterMonth) return false;
      if (filterDate && toIsoDateInputValue(tx.date) !== filterDate) return false;
      if (filterType !== "all" && String(tx.type) !== filterType) return false;
      if (filterSource !== "all" && getTxSourceBadge(tx).code !== filterSource) return false;
      if (filterAllocation === "SHARED") {
        if (resolveTxAllocation(tx).code === "SELF") return false;
      } else if (filterAllocation !== "all" && resolveTxAllocation(tx).code !== filterAllocation) {
        return false;
      }
      if (filterCategory !== "all" && String(tx.id_category) !== filterCategory) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "date_asc") return a.date - b.date || a._id - b._id;
      if (sortBy === "amount_desc") return b.amount - a.amount || b.date - a.date;
      if (sortBy === "amount_asc") return a.amount - b.amount || b.date - a.date;
      return b.date - a.date || b._id - a._id;
    });
    return indexLedger(list);
  }, [transactions, filterMonth, filterDate, filterType, filterSource, filterAllocation, filterCategory, sortBy]);

  const filteredAndSortedTx = useMemo(
    () => searchLedger(ledgerIndex, searchQuery),
    [ledgerIndex, searchQuery]
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [filterMonth, filterDate, filterType, filterSource, filterAllocation, filterCategory, searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedTx.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const pageSlice = filteredAndSortedTx.slice((safePage - 1) * pageSize, safePage * pageSize);

  const previewCounts = useMemo(() => {
    const selected = parsedRows.filter((r) => r.selected).length;
    const newOnly = parsedRows.filter((r) => r.dupStatus === "NEW").length;
    const dupSure = parsedRows.filter((r) => r.dupStatus === "DUPLICATE").length;
    const dupPossible = parsedRows.filter((r) => r.dupStatus === "POSSIBLE").length;
    const excludedCc = parsedRows.filter((r) => r.dupStatus === "EXCLUDED_CC").length;
    const excludedRdnWd = parsedRows.filter((r) => r.dupStatus === "EXCLUDED_RDN_WD").length;
    const excludedCicilan = parsedRows.filter((r) => r.dupStatus === "EXCLUDED_CICILAN").length;
    const excludedReversal = parsedRows.filter((r) => r.dupStatus === "EXCLUDED_REVERSAL").length;
    return {
      selected,
      newOnly,
      dupSure,
      dupPossible,
      excludedCc,
      excludedRdnWd,
      excludedCicilan,
      excludedReversal,
      skipped: dupSure + dupPossible + excludedCc + excludedRdnWd + excludedCicilan + excludedReversal
    };
  }, [parsedRows]);

  const visiblePreviewRows = useMemo(() => {
    return parsedRows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (previewFilter === "NEW") return row.dupStatus === "NEW";
        if (previewFilter === "SKIPPED") return row.dupStatus !== "NEW";
        return true;
      });
  }, [parsedRows, previewFilter]);

  function toggleHeaderSort(field) {
    setSortBy((prev) => {
      if (field === "date") return prev === "date_desc" ? "date_asc" : "date_desc";
      if (field === "amount") return prev === "amount_desc" ? "amount_asc" : "amount_desc";
      return "date_desc";
    });
  }

  function renderSortIcon(field) {
    if (sortBy === `${field}_desc`) return <ArrowDown size={12} />;
    if (sortBy === `${field}_asc`) return <ArrowUp size={12} />;
    return <ArrowUpDown size={12} className="muted-icon" />;
  }

  function openAddModal() {
    setNewDate(toLocalDateTimeInputValue());
    setNewAllocation(contextSession?.allocation || "SELF");
    if (categories.length && !categories.some((c) => Number(c._id) === Number(newCat))) {
      setNewCat(Number(categories[0]._id));
    }
    setModalOpen(true);
  }

  async function handleAddSubmit(e) {
    e.preventDefault();
    const parsedAmt = parseGroupedNumberInput(newAmount);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      if (showToast) showToast("Nominal transaksi harus lebih dari 0.", "error");
      return;
    }
    const draftDesc = newDesc;
    const draftAmount = newAmount;
    const draftDate = newDate;
    const draftType = newType;
    const draftCat = newCat;
    const draftSource = newSource;
    const draftAlloc = newAllocation;
    setAdding(true);
    try {
      const epochMs = draftDate ? new Date(draftDate).getTime() : Date.now();
      await onAddTransactions(
        [
          {
            date: epochMs,
            type: Number(draftType),
            id_category: Number(draftCat),
            desc: draftDesc.trim(),
            amount: parsedAmt,
            source: draftSource.trim() || "Manual Web",
            allocation: draftAlloc || "SELF",
            force_insert: true
          }
        ],
        {
          background: true,
          syncWallet: true,
          onError: () => {
            setNewDate(draftDate);
            setNewType(draftType);
            setNewCat(draftCat);
            setNewDesc(draftDesc);
            setNewAmount(draftAmount);
            setNewSource(draftSource);
            setNewAllocation(draftAlloc);
            setModalOpen(true);
          }
        }
      );
      setModalOpen(false);
      setNewDesc("");
      setNewAmount("");
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setAdding(false);
    }
  }

  const validCategoryIds = useMemo(
    () => new Set((categories || []).map((c) => Number(c._id))),
    [categories]
  );

  // Read-only historical merchant memory (STRICTLY for predicting NEW incoming transactions forward)
  const historicalMerchantMap = useMemo(
    () => buildHistoricalMerchantMap(transactions, accountSettings),
    [transactions, accountSettings]
  );

  const legacyRdnWithdrawTxs = useMemo(
    () => (transactions || []).filter((tx) => isInternalRdnWithdrawTx(tx, accountSettings)),
    [transactions, accountSettings]
  );

  async function handleMigrateRdnWithdraws() {
    if (demoMode || !onAddCashTransfer || !onBatchDeleteTransactions || !legacyRdnWithdrawTxs.length) {
      return;
    }
    const totalAmt = legacyRdnWithdrawTxs.reduce((a, b) => a + (Number(b.amount) || 0), 0);
    if (
      !window.confirm(
        `Pindahkan ${legacyRdnWithdrawTxs.length} mutasi Withdraw RDN Stockbit (${formatRp(
          totalAmt
        )}) dari Riwayat Transaksi ke Cash Transfers (RDN → BCA)? Saldo BCA & Cash RDN tetap akurat.`
      )
    ) {
      return;
    }
    setMigratingRdnWd(true);
    try {
      const transferItems = legacyRdnWithdrawTxs.map((tx) => ({
        date_ms: Number(tx.date) || Date.now(),
        kind: "RDN_WITHDRAW",
        amount: Math.round(Number(tx.amount) || 0),
        desc: tx.desc || "Withdraw RDN Stockbit -> BCA",
        ref_no: tx.ref_no || `MIG_WD_${tx._id}`,
        source: tx.source || "Stockbit Withdrawal"
      }));
      await onAddCashTransfer(transferItems, true);
      await onBatchDeleteTransactions(legacyRdnWithdrawTxs.map((tx) => Number(tx._id)));
      showToast(
        `${legacyRdnWithdrawTxs.length} mutasi Withdraw RDN dipindahkan ke Cash Transfers.`,
        "success"
      );
    } catch (err) {
      showToast(err?.message || "Gagal memindahkan Withdraw RDN ke Cash Transfers.", "error");
    } finally {
      setMigratingRdnWd(false);
    }
  }

  const filteredSummary = useMemo(() => {
    let inc = 0;
    let exp = 0;
    filteredAndSortedTx.forEach((tx) => {
      if (isInternalRdnWithdrawTx(tx, accountSettings)) return;
      if (Number(tx.type) === 1) inc += Number(tx.amount) || 0;
      else exp += Number(tx.amount) || 0;
    });
    return { income: inc, expense: exp, net: inc - exp };
  }, [filteredAndSortedTx, accountSettings]);

  const pendingList = useMemo(() => Object.values(pendingEdits), [pendingEdits]);

  function handleStageEdit(tx, nextVals) {
    const idKey = Number(tx._id);
    const sameType = Number(nextVals.type) === Number(tx.type);
    const sameCat = Number(nextVals.id_category) === Number(tx.id_category);
    const sameDesc = String(nextVals.desc ?? "") === String(tx.desc ?? "");
    const sameSource = String(nextVals.source ?? "") === String(tx.source ?? "");
    const origAlloc = resolveTxAllocation(tx).code;
    const nextAlloc = String(nextVals.allocation || origAlloc);
    const sameAlloc = nextAlloc === origAlloc;
    const nextAmtNum = Number(nextVals.amount);
    const origAmtNum = Number(tx.amount);
    const sameAmt =
      String(nextVals.amount).trim() !== "" &&
      Number.isFinite(nextAmtNum) &&
      Math.abs(nextAmtNum - origAmtNum) < 0.005;

    setPendingEdits((prev) => {
      const copy = { ...prev };
      if (sameType && sameCat && sameDesc && sameAmt && sameSource && sameAlloc) {
        delete copy[idKey];
      } else {
        copy[idKey] = {
          _id: idKey,
          type: Number(nextVals.type),
          id_category: Number(nextVals.id_category),
          desc: String(nextVals.desc ?? ""),
          amount: nextVals.amount,
          source: String(nextVals.source ?? ""),
          allocation: nextAlloc
        };
      }
      return copy;
    });
  }

  async function handleSaveSingleRow(tx, patch) {
    await onUpdateTransaction(tx._id, patch, undefined, { background: true });
    setPendingEdits((prev) => {
      if (!prev[Number(tx._id)]) return prev;
      const copy = { ...prev };
      delete copy[Number(tx._id)];
      return copy;
    });
  }

  async function handleSaveAllPending() {
    if (!pendingList.length || !onBatchUpdateTransactions) return;
    setBatchSaving(true);
    try {
      const payload = pendingList.map((p) => ({
        _id: Number(p._id),
        type: Number(p.type),
        id_category: Number(p.id_category),
        desc: String(p.desc ?? ""),
        amount: Math.max(0, Number(p.amount) || 0),
        source: String(p.source ?? ""),
        allocation: String(p.allocation ?? "")
      }));
      await onBatchUpdateTransactions(payload, { background: true });
      setPendingEdits({});
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setBatchSaving(false);
    }
  }

  function syncDraftCategories() {
    setDraftCategories(
      (categories || [])
        .map((c) => ({ _id: Number(c._id), NAME: String(c.NAME || ""), TYPE: Number(c.TYPE) === 1 ? 1 : 0 }))
        .sort((a, b) => a._id - b._id)
    );
  }

  function openBudgetWorkspace(sub = "budget") {
    playSoftClick();
    setWorkspace("budget");
    setBudgetSubTab(sub);
    if (sub === "categories") {
      syncDraftCategories();
    }
  }

  function handleAddDraftCategory() {
    const trimmed = newCatName.trim();
    if (!trimmed) return;
    const maxId = draftCategories.reduce((m, c) => Math.max(m, Number(c._id) || 0), 47);
    setDraftCategories((prev) => [
      ...prev,
      { _id: maxId + 1, NAME: trimmed, TYPE: Number(newCatType) === 1 ? 1 : 0 }
    ]);
    setNewCatName("");
  }

  async function handleSaveCategoriesSubmit(e) {
    e.preventDefault();
    if (!onSaveCategories) return;
    setSavingCats(true);
    try {
      await onSaveCategories(draftCategories);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingCats(false);
    }
  }

  async function handleAddRuleSubmit(e) {
    e.preventDefault();
    if (!onSaveCategoryRule || !newRuleKw.trim()) return;
    setSavingRule(true);
    try {
      await onSaveCategoryRule({
        keyword: newRuleKw.trim().toLowerCase(),
        tx_type: Number(newRuleType) === 1 ? 1 : 0,
        id_category: Number(newRuleCatId)
      });
      setNewRuleKw("");
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingRule(false);
    }
  }

  async function runParser(textToParse, mode = parserMode) {
    if (!textToParse.trim()) {
      showToast("Pilih file PDF/CSV atau tempel teks mutasi.", "error");
      return;
    }

    setParsing(true);
    setParseMeta(null);
    setPreviewFilter("ALL");
    try {
      let rawParsed = [];
      let meta = null;

      if (mode === "ai") {
        if (demoMode) {
          showToast(
            "Mode Demo: Parser AI (Gemini) dimatikan (0 token). Gunakan mode Auto (PDF/Regex) yang berjalan 100% lokal.",
            "info"
          );
          setParserMode("regex");
          return;
        }
        setStatusMsg("AI memproses mutasi...");
        rawParsed = await parseBcaStatementWithAI(
          textToParse,
          categories,
          (msg) => setStatusMsg(msg),
          { demoMode }
        );
      } else if (isBcaCreditCardStatement(textToParse)) {
        const detailedCc = parseBcaCreditCardDetailed(textToParse);
        rawParsed = detailedCc.rows;
        meta = {
          statementType: "BCA_CC",
          billingInfo: detailedCc.billingInfo,
          cards: detailedCc.cards,
          skippedPages: detailedCc.skippedPages,
          reconciliation: detailedCc.reconciliation
        };
      } else {
        const detailed = parseBcaStatementDetailed(textToParse, accountSettings);
        rawParsed = detailed.rows;
        meta = {
          statementType: "BCA_DEBIT",
          skippedPages: detailed.skippedPages,
          reconciliation: detailed.reconciliation
        };
      }

      // Apply 3-layer forward-only Smart Categorization (CATEGORY_RULES -> Historical Memory -> Broad Regex)
      const smartCategorized = rawParsed.map((row) => {
        if (
          row.is_cc_payment ||
          row.is_cc_installment ||
          row.is_cc_reversal ||
          row.is_cc_refund ||
          row.is_rdn_withdraw
        ) {
          return row;
        }
        const pred = predictSmartCategory({
          desc: row.desc,
          type: row.type,
          categoryRules,
          historicalMap: historicalMerchantMap,
          validCategoryIds
        ,
          accountSettings
        });
        return { ...row, id_category: pred.id_category };
      });

      // Run 2-Pass 1-to-1 Smart Anti-Duplicate + CC Cicilan/Reversal check against ALL existing Sheets rows
      const annotated = annotateDuplicates(smartCategorized, transactions);
      setParsedRows(annotated);
      setParseMeta(meta);
      setClosingFxChecks({});
      setClosingOrphanChecks({});
      setVerifyMatchedEmail(true);
      const detYm = meta?.reconciliation?.statementYm || "";
      if (detYm && detYm < "2026-12") {
        setClosingMode(false);
      } else if (detYm >= "2026-12") {
        setClosingMode(true);
      }

      const newCount = annotated.filter((r) => r.dupStatus === "NEW").length;
      const dupCount = annotated.filter(
        (r) => r.dupStatus === "DUPLICATE" || r.dupStatus === "POSSIBLE"
      ).length;
      const cicilanCount = annotated.filter((r) => r.dupStatus === "EXCLUDED_CICILAN").length;
      const revCount = annotated.filter((r) => r.dupStatus === "EXCLUDED_REVERSAL").length;
      const ccCount = annotated.filter((r) => r.dupStatus === "EXCLUDED_CC").length;
      const rdnWdCount = annotated.filter((r) => r.dupStatus === "EXCLUDED_RDN_WD").length;

      const extraNotes = [];
      if (cicilanCount) extraNotes.push(`${cicilanCount} cicilan`);
      if (revCount) extraNotes.push(`${revCount} reversal CR`);
      if (ccCount) extraNotes.push(`${ccCount} bayar CC`);
      if (rdnWdCount) extraNotes.push(`${rdnWdCount} withdraw RDN`);
      if (meta?.skippedPages?.length) {
        extraNotes.push(
          `hal ${meta.skippedPages.map((s) => `${s.page} (${s.currency})`).join(", ")}`
        );
      }
      const modeTag = meta?.statementType === "BCA_CC" ? "[CC BCA] " : "";
      const extraStr = extraNotes.length ? ` · dilewati: ${extraNotes.join(", ")}` : "";

      setStatusMsg(
        `${modeTag}${annotated.length} baris dibaca · ${newCount} baru · ${dupCount} duplikat${extraStr}`
      );

      if (!annotated.length) {
        showToast(
          mode === "regex"
            ? "Format belum dikenali parser otomatis. Coba switch ke mode AI."
            : "Tidak ada transaksi terdeteksi.",
          "info"
        );
      }
    } catch (err) {
      setStatusMsg(err.message);
      showToast(err.message, "error");
    } finally {
      setParsing(false);
    }
  }

  async function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    setStatusMsg(`Membaca ${file.name}...`);

    try {
      const { text } = await extractTextFromUploadedFile(file, (msg) => setStatusMsg(msg));
      setRawText(text);
      await runParser(text, parserMode);
    } catch (err) {
      setStatusMsg(err.message);
      showToast(err.message, "error");
      setParsing(false);
    } finally {
      e.target.value = "";
    }
  }

  function updateParsedRow(idx, patch) {
    setParsedRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  function removeParsedRow(idx) {
    setParsedRows((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSyncBalanceFromPdf() {
    if (!parseMeta?.reconciliation) return;
    const rec = parseMeta.reconciliation;
    setSyncingPdfBal(true);
    try {
      if (rec.statementType === "BCA_CC" && rec.tagihanBaru !== null && rec.tagihanBaru !== undefined) {
        const note = `Anchor PDF CC${rec.billingLabel ? ` (${rec.billingLabel})` : ""}`;
        if (onSaveCashAnchors) {
          await onSaveCashAnchors(
            [
              {
                account: "CC",
                anchor_date_ms: rec.billingEndMs || Date.now(),
                anchor_amount: Math.round(Number(rec.tagihanBaru) || 0),
                note
              }
            ],
            note
          );
        } else if (onSaveCashPosition) {
          await onSaveCashPosition({
            saldo_bca: Number(cashPosition.saldo_bca) || 0,
            cash_rdn: Number(cashPosition.cash_rdn) || 0,
            tagihan_cc: Math.round(Number(rec.tagihanBaru) || 0),
            keterangan: note
          });
        }
      } else if (rec.saldoAkhir !== null && rec.saldoAkhir !== undefined) {
        const note = `Anchor RK BCA${rec.statementPeriodLabel ? ` (${rec.statementPeriodLabel})` : ""}`;
        if (onSaveCashAnchors) {
          await onSaveCashAnchors(
            [
              {
                account: "BCA",
                anchor_date_ms: rec.statementEndMs || Date.now(),
                anchor_amount: Math.round(Number(rec.saldoAkhir) || 0),
                note
              }
            ],
            note
          );
        } else if (onSaveCashPosition) {
          await onSaveCashPosition({
            saldo_bca: Math.round(Number(rec.saldoAkhir) || 0),
            cash_rdn: Number(cashPosition.cash_rdn) || 0,
            tagihan_cc: Number(cashPosition.tagihan_cc) || 0,
            keterangan: note
          });
        }
      }
    } finally {
      setSyncingPdfBal(false);
    }
  }

  const closingAudit = useMemo(() => {
    if (!parsedRows.length || !parseMeta) return null;
    return buildMonthlyClosingAudit({
      annotatedRows: parsedRows,
      existingTransactions: transactions,
      statementType: parseMeta.statementType || "BCA_DEBIT",
      reconciliation: parseMeta.reconciliation || null,
      getSourceCodeFn: (tx) => getTxSourceBadge(tx).code
    });
  }, [parsedRows, parseMeta, transactions]);

  const activeClosingFxCount = useMemo(() => {
    if (!closingMode || !closingAudit) return 0;
    return closingAudit.fxMismatches.filter((f) =>
      closingFxChecks[f._id] !== undefined ? closingFxChecks[f._id] : f.selected
    ).length;
  }, [closingMode, closingAudit, closingFxChecks]);

  const activeClosingOrphanCount = useMemo(() => {
    if (!closingMode || !closingAudit) return 0;
    return closingAudit.orphanExisting.filter((o) => Boolean(closingOrphanChecks[o._id])).length;
  }, [closingMode, closingAudit, closingOrphanChecks]);

  const activeClosingVerifyCount =
    closingMode && verifyMatchedEmail && closingAudit
      ? closingAudit.verifiableMatches.length
      : 0;

  const closingBalancePreview = useMemo(() => {
    if (!parsedRows.length) return null;
    const fxChecked =
      closingMode && closingAudit
        ? closingAudit.fxMismatches.filter((f) =>
            closingFxChecks[f._id] !== undefined ? closingFxChecks[f._id] : f.selected
          )
        : [];
    const fxPdfSet = new Set(fxChecked.map((f) => f.pdfIndex));
    const fxPatchMap = new Map(fxChecked.map((f) => [Number(f._id), f.pdfAmount]));
    const orphanDeleteSet = new Set(
      closingMode && closingAudit
        ? closingAudit.orphanExisting
            .filter((o) => Boolean(closingOrphanChecks[o._id]))
            .map((o) => Number(o._id))
        : []
    );
    const toAdd = parsedRows
      .map((r, idx) => ({ r, idx }))
      .filter(
        ({ r, idx }) =>
          r.selected &&
          !fxPdfSet.has(idx) &&
          r.dupStatus !== "EXCLUDED_CC" &&
          r.dupStatus !== "EXCLUDED_RDN_WD" &&
          !isCreditCardPayment(r) &&
          !isRdnWithdrawalRow(r)
      )
      .map(({ r }, i) => ({
        _id: -(900000 + i),
        date: r.date,
        type: Number(r.type) || 0,
        id_category: Number(r.id_category) || 39,
        desc: r.desc,
        amount: Number(r.amount) || 0,
        source: r.source
      }));

    const simTxs = [
      ...(transactions || [])
        .filter((tx) => !orphanDeleteSet.has(Number(tx._id)))
        .map((tx) =>
          fxPatchMap.has(Number(tx._id)) ? { ...tx, amount: fxPatchMap.get(Number(tx._id)) } : tx
        ),
      ...toAdd
    ];

    const anchors = normalizeCashAnchors(cashAnchors);
    const beforeState = computeLiveCashState({
      cashAnchors,
      cashPosition,
      transactions,
      cashTransfers,
      accountSettings
    });

    let simTransfers = [...(cashTransfers || [])];
    if (parseMeta?.statementType !== "BCA_CC") {
      const minBcaAnchorMs = Math.max(
        Number(anchors.BCA?.anchor_date_ms) || 0,
        Number(anchors.CC?.anchor_date_ms) || 0
      );
      const minRdnAnchorMs = Number(anchors.RDN?.anchor_date_ms) || 0;
      const winStart = Number(closingAudit?.windowStartMs) || 0;
      const winEnd = Number(closingAudit?.windowEndMs) || 0;
      const bufMs = 3 * 86400000;
      const inPeriod = (ms) => (!winStart || !winEnd ? true : ms >= winStart - bufMs && ms <= winEnd + bufMs);
      const pool = simTransfers.map((cf) => ({
        kind: String(cf.kind || "").toUpperCase().trim(),
        rawDateMs: Number(cf.date_ms) || 0,
        dayKey: Math.floor(((Number(cf.date_ms) || 0) + 7 * 3600 * 1000) / 86400000),
        amount: Math.round(Number(cf.amount) || 0),
        refNo: String(cf.ref_no || "").trim(),
        consumed: false
      }));
      const consumeCf = (kind, dtMs, amt, refStr) => {
        const dayKey = Math.floor(((Number(dtMs) || 0) + 7 * 3600 * 1000) / 86400000);
        const cleanRef = String(refStr || "").trim();
        const hit = pool.find((ex) => {
          if (ex.consumed || ex.kind !== kind) return false;
          if (cleanRef && ex.refNo && cleanRef === ex.refNo) return true;
          return Math.abs(ex.amount - amt) < 500 && Math.abs(ex.dayKey - dayKey) <= 3;
        });
        if (hit) {
          hit.consumed = true;
          return true;
        }
        return false;
      };
      const existingCc = pool
        .filter((ex) => ex.kind === "CC_PAYMENT" && inPeriod(ex.rawDateMs))
        .reduce((a, b) => a + b.amount, 0);
      const ccRows = parsedRows.filter(
        (r) => r.dupStatus === "EXCLUDED_CC" && Number(r.type) === 0 && Number(r.amount) > 0
      );
      const totalCc = ccRows.reduce((a, b) => a + Math.round(Number(b.amount) || 0), 0);
      if (existingCc < totalCc - 500) {
        ccRows.forEach((r) => {
          const dtMs = Number(r.actual_date || r.date) || 0;
          const amt = Math.round(Number(r.amount) || 0);
          if (minBcaAnchorMs > 0 && dtMs <= minBcaAnchorMs) return;
          if (!consumeCf("CC_PAYMENT", dtMs, amt, r.ref_no)) {
            simTransfers.push({ date_ms: dtMs, kind: "CC_PAYMENT", amount: amt });
          }
        });
      }
      const existingRdn = pool
        .filter((ex) => ex.kind === "RDN_WITHDRAW" && inPeriod(ex.rawDateMs))
        .reduce((a, b) => a + b.amount, 0);
      const rdnRows = parsedRows.filter(
        (r) =>
          r.dupStatus === "EXCLUDED_RDN_WD" &&
          !r.matchedExisting &&
          Number(r.type) === 1 &&
          Number(r.amount) > 0
      );
      const totalRdn = rdnRows.reduce((a, b) => a + Math.round(Number(b.amount) || 0), 0);
      if (existingRdn < totalRdn - 500) {
        rdnRows.forEach((r) => {
          const dtMs = Number(r.actual_date || r.date) || 0;
          const amt = Math.round(Number(r.amount) || 0);
          if (minRdnAnchorMs > 0 && dtMs <= minRdnAnchorMs) return;
          if (!consumeCf("RDN_WITHDRAW", dtMs, amt, r.ref_no)) {
            simTransfers.push({ date_ms: dtMs, kind: "RDN_WITHDRAW", amount: amt });
          }
        });
      }
    }

    const afterState = computeLiveCashState({
      cashAnchors,
      cashPosition,
      transactions: simTxs,
      cashTransfers: simTransfers,
      accountSettings
    });

    return {
      beforeBca: beforeState.saldo_bca,
      afterBca: afterState.saldo_bca,
      beforeCc: beforeState.tagihan_cc,
      afterCc: afterState.tagihan_cc
    };
  }, [
    parsedRows,
    closingMode,
    closingAudit,
    closingFxChecks,
    closingOrphanChecks,
    transactions,
    cashAnchors,
    cashPosition,
    cashTransfers,
    accountSettings,
    parseMeta
  ]);

  async function handleCommitImport() {
    const fxCheckedList =
      closingMode && closingAudit
        ? closingAudit.fxMismatches.filter((f) =>
            closingFxChecks[f._id] !== undefined ? closingFxChecks[f._id] : f.selected
          )
        : [];
    const fxHandledPdfIdx = new Set(fxCheckedList.map((f) => f.pdfIndex));

    const toSave = parsedRows
      .map((r, idx) => ({ r, idx }))
      .filter(
        ({ r, idx }) =>
          r.selected &&
          !fxHandledPdfIdx.has(idx) &&
          r.dupStatus !== "EXCLUDED_CC" &&
          r.dupStatus !== "EXCLUDED_RDN_WD" &&
          !isCreditCardPayment(r) &&
          !isRdnWithdrawalRow(r)
      )
      .map(({ r }) => ({
        date: r.date,
        actual_date: r.actual_date || r.date,
        type: r.type,
        id_category: r.id_category,
        desc: r.desc,
        amount: r.amount,
        source: r.source,
        validation_status: "VERIFIED",
        forex_info: r.forex_info || "",
        ref_no: r.ref_no,
        force_insert: r.dupStatus !== "NEW"
      }));

    const closingUpdatesMap = new Map();
    if (closingMode && closingAudit && verifyMatchedEmail) {
      closingAudit.verifiableMatches.forEach((m) => {
        closingUpdatesMap.set(m._id, {
          _id: m._id,
          validation_status: "VERIFIED",
          ...(m.pdfRef ? { ref_no: m.pdfRef } : {})
        });
      });
    }
    fxCheckedList.forEach((f) => {
      closingUpdatesMap.set(f._id, {
        ...(closingUpdatesMap.get(f._id) || {}),
        _id: f._id,
        amount: f.pdfAmount,
        validation_status: "VERIFIED",
        ...(f.pdfRef ? { ref_no: f.pdfRef } : {})
      });
    });
    const closingUpdates = Array.from(closingUpdatesMap.values());

    const orphanIdsToDelete =
      closingMode && closingAudit
        ? closingAudit.orphanExisting
            .filter((o) => Boolean(closingOrphanChecks[o._id]))
            .map((o) => o._id)
        : [];

    if (!toSave.length && !closingUpdates.length && !orphanIdsToDelete.length) {
      showToast("Tidak ada transaksi atau aksi rekonsiliasi yang dipilih.", "info");
      return;
    }

    if (
      orphanIdsToDelete.length > 0 &&
      !window.confirm(
        `Hapus ${orphanIdsToDelete.length} transaksi yang tidak ada di PDF e-Statement ini?`
      )
    ) {
      return;
    }

    setCommitting(true);
    try {
      if (toSave.length > 0) {
        await onAddTransactions(toSave);
      }
      if (closingUpdates.length > 0 && onBatchUpdateTransactions) {
        await onBatchUpdateTransactions(closingUpdates);
      }
      if (orphanIdsToDelete.length > 0 && onBatchDeleteTransactions) {
        await onBatchDeleteTransactions(orphanIdsToDelete);
      }
      if (onAddCashTransfer && parseMeta?.statementType !== "BCA_CC") {
        const anchors = normalizeCashAnchors(cashAnchors);
        const minBcaAnchorMs = Math.max(
          Number(anchors.BCA?.anchor_date_ms) || 0,
          Number(anchors.CC?.anchor_date_ms) || 0
        );
        const minRdnAnchorMs = Number(anchors.RDN?.anchor_date_ms) || 0;
        const cfPool = (cashTransfers || []).map((cf) => ({
          kind: String(cf.kind || "").toUpperCase().trim(),
          rawDateMs: Number(cf.date_ms) || 0,
          dayKey: Math.floor(((Number(cf.date_ms) || 0) + 7 * 3600 * 1000) / 86400000),
          amount: Math.round(Number(cf.amount) || 0),
          refNo: String(cf.ref_no || "").trim(),
          consumed: false
        }));
        const consumeExistingTransfer = (kind, dtMs, amt, refStr) => {
          const dayKey = Math.floor(((Number(dtMs) || 0) + 7 * 3600 * 1000) / 86400000);
          const cleanRef = String(refStr || "").trim();
          const hit = cfPool.find((ex) => {
            if (ex.consumed || ex.kind !== kind) return false;
            if (cleanRef && ex.refNo && cleanRef === ex.refNo) return true;
            return Math.abs(ex.amount - amt) < 500 && Math.abs(ex.dayKey - dayKey) <= 3;
          });
          if (hit) {
            hit.consumed = true;
            return true;
          }
          return false;
        };

        const winStart = Number(closingAudit?.windowStartMs) || 0;
        const winEnd = Number(closingAudit?.windowEndMs) || 0;
        const bufMs = 3 * 86400000;
        const inPeriod = (ms) => {
          if (!winStart || !winEnd) return true;
          return ms >= winStart - bufMs && ms <= winEnd + bufMs;
        };
        const existingCcInPeriod = cfPool
          .filter((ex) => ex.kind === "CC_PAYMENT" && inPeriod(Number(ex.rawDateMs) || 0))
          .reduce((a, b) => a + b.amount, 0);
        const existingRdnInPeriod = cfPool
          .filter((ex) => ex.kind === "RDN_WITHDRAW" && inPeriod(Number(ex.rawDateMs) || 0))
          .reduce((a, b) => a + b.amount, 0);

        const allCcPdfRows = parsedRows.filter(
          (r) => r.dupStatus === "EXCLUDED_CC" && Number(r.type) === 0 && Number(r.amount) > 0
        );
        const totalCcPdf = allCcPdfRows.reduce((a, b) => a + Math.round(Number(b.amount) || 0), 0);
        const ccAlreadyCovered = existingCcInPeriod >= totalCcPdf - 500;

        const allRdnPdfRows = parsedRows.filter(
          (r) =>
            r.dupStatus === "EXCLUDED_RDN_WD" &&
            !r.matchedExisting &&
            Number(r.type) === 1 &&
            Number(r.amount) > 0
        );
        const totalRdnPdf = allRdnPdfRows.reduce((a, b) => a + Math.round(Number(b.amount) || 0), 0);
        const rdnAlreadyCovered = existingRdnInPeriod >= totalRdnPdf - 500;

        const ccPayRows = ccAlreadyCovered
          ? []
          : allCcPdfRows
              .filter((r) => {
                const dtMs = Number(r.actual_date || r.date) || 0;
                const amt = Math.round(Number(r.amount) || 0);
                if (minBcaAnchorMs > 0 && dtMs <= minBcaAnchorMs) return false;
                return !consumeExistingTransfer("CC_PAYMENT", dtMs, amt, r.ref_no);
              })
              .map((r) => ({
                date_ms: r.actual_date || r.date,
                kind: "CC_PAYMENT",
                amount: Math.round(Number(r.amount) || 0),
                desc: r.desc || "Pelunasan Kartu Kredit BCA",
                ref_no: r.ref_no || "",
                source: "BCA PDF Import"
              }));
        const rdnWdRows = rdnAlreadyCovered
          ? []
          : allRdnPdfRows
              .filter((r) => {
                const dtMs = Number(r.actual_date || r.date) || 0;
                const amt = Math.round(Number(r.amount) || 0);
                if (minRdnAnchorMs > 0 && dtMs <= minRdnAnchorMs) return false;
                return !consumeExistingTransfer("RDN_WITHDRAW", dtMs, amt, r.ref_no);
              })
              .map((r) => ({
                date_ms: r.actual_date || r.date,
                kind: "RDN_WITHDRAW",
                amount: Math.round(Number(r.amount) || 0),
                desc: r.desc || "Withdraw RDN Stockbit -> BCA",
                ref_no: r.ref_no || "",
                source: "BCA PDF Import"
              }));
        const transferRows = [...ccPayRows, ...rdnWdRows];
        if (transferRows.length > 0) {
          try {
            await onAddCashTransfer(transferRows, true);
          } catch (_) {}
        }
      }
      setParsedRows([]);
      setParseMeta(null);
      setClosingFxChecks({});
      setClosingOrphanChecks({});
      setRawText("");
      setStatusMsg("");
      setWorkspace("ledger");
    } finally {
      setCommitting(false);
    }
  }

  const hasActiveFilter =
    filterMonth !== "all" ||
    filterDate !== "" ||
    filterType !== "all" ||
    filterSource !== "all" ||
    filterAllocation !== "all" ||
    filterCategory !== "all" ||
    searchQuery.trim() !== "";

  function resetAllFilters() {
    setFilterMonth("all");
    setFilterDate("");
    setFilterType("all");
    setFilterSource("all");
    setFilterAllocation("all");
    setFilterCategory("all");
    setSearchQuery("");
  }

  return (
    <section className="page-section ed-canvas">
      <div className="ed-bar ed-bar-3col">
        <div className="ed-bar-left">
          <select
            className="ed-period-select"
            value={filterMonth}
            onChange={(e) => {
              setFilterMonth(e.target.value);
              setFilterDate("");
            }}
            aria-label="Filter Bulan"
          >
            <option value="all">Semua Bulan</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>
          {filterDate && (
            <button
              type="button"
              className="tx-date-filter-btn num-cell"
              data-testid="active-date-filter"
              onClick={() => {
                playSoftClick();
                setFilterDate("");
              }}
              title="Klik untuk hapus filter tanggal"
            >
              <Calendar size={12} />
              <span>{filterDate}</span>
              <X size={11} />
            </button>
          )}
          {hasActiveFilter && (
            <button
              type="button"
              className="ed-text-link"
              onClick={resetAllFilters}
              title="Reset semua filter"
            >
              Reset
            </button>
          )}
        </div>

        <div className="tx-workspace-nav" role="tablist" aria-label="Area Kerja Transaksi">
          {[
            {
              id: "ledger",
              label: `Riwayat (${transactions.length})`,
              icon: History
            },
            {
              id: "import",
              label: "Import & Tutup Buku",
              icon: FileUp
            },
            {
              id: "budget",
              label: "Budget & Kategori",
              icon: SlidersHorizontal,
              alertDot: budgetData.overbudgetItems.length > 0
            }
          ].map((w) => {
            const Icon = w.icon;
            return (
              <button
                key={w.id}
                type="button"
                role="tab"
                aria-selected={workspace === w.id}
                aria-label={w.label}
                title={w.label}
                className={`tx-ws-pill ${workspace === w.id ? "active" : ""}`}
                onClick={() => {
                  playSoftClick();
                  if (w.id === "budget" && budgetSubTab === "categories") {
                    syncDraftCategories();
                  }
                  setWorkspace(w.id);
                }}
              >
                <Icon size={16} />
                {w.alertDot && <span className="btn-dot-danger tx-ws-dot" />}
              </button>
            );
          })}
        </div>

        <div className="ed-bar-actions">
          <button type="button" className="ed-primary-pill" onClick={openAddModal}>
            <Plus size={14} />
            <span>Baru</span>
          </button>
        </div>
      </div>

      {workspace === "budget" && (
        <div className="tx-budget-subnav">
          <div className="segmented-mini">
            <button
              type="button"
              className={`seg-btn ${budgetSubTab === "budget" ? "active" : ""}`}
              onClick={() => setBudgetSubTab("budget")}
            >
              <SlidersHorizontal size={14} />
              <span>Budget &amp; Master Cap</span>
            </button>
            <button
              type="button"
              className={`seg-btn ${budgetSubTab === "categories" ? "active" : ""}`}
              onClick={() => openBudgetWorkspace("categories")}
            >
              <Tag size={14} />
              <span>Kategori &amp; Aturan ({categories.length})</span>
            </button>
          </div>
        </div>
      )}

      {workspace === "budget" && budgetSubTab === "categories" && (
        <div className="ed-drawer tx-workspace-panel">
          <div className="card-header">
            <div className="title-with-badge">
              <h3>Kategori &amp; Aturan</h3>
              <div className="segmented-mini">
                <button
                  type="button"
                  className={`seg-btn ${catDrawerTab === "categories" ? "active" : ""}`}
                  onClick={() => setCatDrawerTab("categories")}
                >
                  Kategori ({draftCategories.length})
                </button>
                <button
                  type="button"
                  className={`seg-btn ${catDrawerTab === "rules" ? "active" : ""}`}
                  onClick={() => setCatDrawerTab("rules")}
                >
                  Aturan Ke Depan ({categoryRules.length})
                </button>
              </div>
            </div>
          </div>

          {catDrawerTab === "categories" ? (
            <form onSubmit={handleSaveCategoriesSubmit} className="cat-mgr-wrap">
              <div className="muted cat-mgr-note">
                Ubah nama kategori lama (seperti Kategori #12) atau tambah kelompok besar baru. Tidak mengubah riwayat transaksi.
              </div>
              <div className="cat-mgr-grid">
                {draftCategories.map((c, idx) => (
                  <div key={c._id} className="cat-mgr-row">
                    <span className="muted num-cell cat-id-col">#{c._id}</span>
                    <input
                      type="text"
                      value={c.NAME}
                      onChange={(e) =>
                        setDraftCategories((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, NAME: e.target.value } : row))
                        )
                      }
                      aria-label={`Nama kategori #${c._id}`}
                    />
                    <select
                      className="select-control cat-type-sel"
                      value={c.TYPE}
                      onChange={(e) =>
                        setDraftCategories((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, TYPE: Number(e.target.value) } : row
                          )
                        )
                      }
                    >
                      <option value={0}>Keluar</option>
                      <option value={1}>Masuk</option>
                    </select>
                  </div>
                ))}
              </div>

              <div className="cat-add-bar">
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="+ Nama kategori baru..."
                />
                <select
                  className="select-control cat-type-sel"
                  value={newCatType}
                  onChange={(e) => setNewCatType(Number(e.target.value))}
                >
                  <option value={0}>Keluar</option>
                  <option value={1}>Masuk</option>
                </select>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleAddDraftCategory}
                  disabled={!newCatName.trim()}
                >
                  <Plus size={14} />
                  <span>Tambah</span>
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingCats}>
                  <Check size={14} />
                  <span>{savingCats ? "..." : "Simpan ke Sheet"}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="cat-mgr-wrap">
              <div className="muted cat-mgr-note">
                Aturan ini <strong>hanya berlaku ke depan</strong> saat import PDF/CSV &amp; auto-sync email baru (tidak pernah mengubah transaksi lama). Transfer atas nama pribadi otomatis diabaikan agar tidak salah kelompok.
              </div>

              <form onSubmit={handleAddRuleSubmit} className="cat-add-bar">
                <input
                  type="text"
                  value={newRuleKw}
                  onChange={(e) => setNewRuleKw(e.target.value)}
                  placeholder="Kata kunci merchant (mis. verte cafe)"
                />
                <select
                  className="select-control cat-type-sel"
                  value={newRuleType}
                  onChange={(e) => setNewRuleType(Number(e.target.value))}
                >
                  <option value={0}>Keluar</option>
                  <option value={1}>Masuk</option>
                </select>
                <select
                  className="select-control"
                  value={newRuleCatId}
                  onChange={(e) => setNewRuleCatId(Number(e.target.value))}
                >
                  {selectableCategories.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.NAME}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={savingRule || !newRuleKw.trim()}
                >
                  <Plus size={14} />
                  <span>{savingRule ? "..." : "Tambah"}</span>
                </button>
              </form>

              {!categoryRules.length ? (
                <div className="muted py-4">
                  Belum ada aturan tersimpan. Saat kamu mengoreksi kategori transaksi, merchant spesifik otomatis dipelajari di sini.
                </div>
              ) : (
                <div className="rules-list">
                  {categoryRules.map((r) => (
                    <div key={`${r.keyword}-${r.tx_type}`} className="rule-item-row">
                      <span className="rule-kw">{r.keyword}</span>
                      <span className="muted">
                        {Number(r.tx_type) === 1 ? "+" : "−"} →{" "}
                        <strong>{getCategoryName(categories, r.id_category)}</strong>
                      </span>
                      <button
                        type="button"
                        className="icon-btn icon-btn-danger"
                        onClick={() => onDeleteCategoryRule && onDeleteCategoryRule(r.keyword, r.tx_type)}
                        title="Hapus aturan"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {workspace === "budget" && budgetSubTab === "budget" && (
        <div className="ed-drawer tx-workspace-panel">
          <div className="card-header">
            <div className="title-with-badge">
              <h3>Budget Bulanan</h3>
              <span className="muted">{formatMonthLabel(budgetData.focusMonth)}</span>
              {budgetData.masterCapActive && budgetData.masterStatus === "OVER" && (
                <span className="rule-pill rule-danger">Plafon {budgetData.spendCapPct}% Jebol</span>
              )}
              {budgetData.overbudgetItems.length > 0 && (
                <span className="rule-pill rule-danger">
                  {budgetData.overbudgetItems.length} Pos Over
                </span>
              )}
            </div>

            {!editingBudget ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={openBudgetEditor}
              >
                <SlidersHorizontal size={14} />
                <span>Atur</span>
              </button>
            ) : (
              <button
                type="button"
                className="icon-btn"
                onClick={() => setEditingBudget(false)}
                title="Tutup Editor"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {editingBudget ? (
            <form onSubmit={handleSaveBudgetSubmit} className="budget-editor">
              {/* MASTER CAP SETTING (BASED ON PREV MONTH REAL INCOME) */}
              <div className="master-cap-editor">
                <div className="master-cap-editor-head">
                  <label className="master-cap-toggle">
                    <input
                      type="checkbox"
                      className="row-check"
                      checked={draftMasterEnabled}
                      onChange={(e) => setDraftMasterEnabled(e.target.checked)}
                    />
                    <span>
                      <strong>Master Cap Pengeluaran Aktual</strong>{" "}
                      <span className="muted">
                        (berbasis Income Riil {formatMonthLabel(budgetData.prevMonthKey)})
                      </span>
                    </span>
                  </label>
                </div>

                {draftMasterEnabled && (
                  <div className="master-cap-editor-body">
                    <div className="master-cap-input-row">
                      <label className="ed-field">
                        <span>Target Investasi / Tabungan (%)</span>
                        <input
                          type="number"
                          min="0"
                          max="90"
                          step="1"
                          className="num-cell"
                          value={draftInvestPct}
                          onChange={(e) => setDraftInvestPct(e.target.value)}
                        />
                      </label>
                      <div className="master-cap-presets">
                        {[10, 20, 30, 40].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            className={`anchor-chip-btn ${
                              Number(draftInvestPct) === pct ? "is-active" : ""
                            }`}
                            onClick={() => setDraftInvestPct(pct)}
                          >
                            {pct}%
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="master-cap-preview num-cell">
                      <span>
                        Basis Income Riil ({formatMonthLabel(budgetData.prevMonthKey)}):{" "}
                        <strong>{formatRp(budgetData.incomeBasis)}</strong>
                      </span>
                      <span>
                        Maks Konsumsi ({Math.max(0, 100 - (Number(draftInvestPct) || 0))}%):{" "}
                        <strong>
                          {formatRp(
                            Math.round(
                              budgetData.incomeBasis *
                                (Math.max(0, 100 - (Number(draftInvestPct) || 0)) / 100)
                            )
                          )}
                        </strong>
                      </span>
                      <span>
                        Target Invest ({Number(draftInvestPct) || 0}%):{" "}
                        <strong className="text-success">
                          {formatRp(
                            Math.round(
                              budgetData.incomeBasis * ((Number(draftInvestPct) || 0) / 100)
                            )
                          )}
                        </strong>
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="budget-group-label mt-1">
                <span>Sub-Limit per Kategori (Opsional)</span>
                <span className="muted">Tetap &amp; Variabel</span>
              </div>

              <div className="budget-editor-list">
                {draftBudgets.map((row, idx) => (
                  <div key={`${row.id_category}-${idx}`} className="budget-edit-row">
                    <span className="budget-edit-name">{row.category_name}</span>
                    <select
                      className="select-control budget-group-select"
                      value={row.budget_group}
                      onChange={(e) => updateDraftBudget(idx, { budget_group: e.target.value })}
                    >
                      <option value="TETAP">Tetap</option>
                      <option value="VARIABEL">Variabel</option>
                    </select>
                    <FormattedAmountInput
                      allowEmpty
                      className="text-right num-cell"
                      value={row.budget_amount}
                      onValueChange={(val) => updateDraftBudget(idx, { budget_amount: val })}
                      placeholder="Nominal Rp"
                    />
                    <button
                      type="button"
                      className="icon-btn icon-btn-danger"
                      onClick={() => removeDraftBudget(idx)}
                      title="Hapus"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>

              {unusedExpenseCategories.length > 0 && (
                <div className="budget-add-bar">
                  <select
                    className="select-control"
                    value={addCatId}
                    onChange={(e) => setAddCatId(e.target.value)}
                  >
                    <option value="">+ Tambah sub-limit kategori...</option>
                    {unusedExpenseCategories.map((c) => (
                      <option key={c._id} value={c._id}>
                        {c.NAME}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={handleAddBudgetRow}
                    disabled={!addCatId}
                  >
                    <Plus size={14} />
                  </button>
                </div>
              )}

              <div className="budget-editor-footer">
                <span className="muted">
                  Total Sub-Limit:{" "}
                  <strong className="num-cell">
                    {formatRp(
                      draftBudgets.reduce((a, b) => a + (Number(b.budget_amount) || 0), 0)
                    )}
                  </strong>
                </span>
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setEditingBudget(false)}
                    disabled={savingBudget}
                  >
                    Batal
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingBudget}>
                    <Check size={14} />
                    <span>{savingBudget ? "..." : "Simpan"}</span>
                  </button>
                </div>
              </div>
            </form>
          ) : (
            <>
              {/* MASTER CONSUMPTION CAP MONITOR */}
              {budgetData.masterCapActive ? (
                <div className="master-cap-box">
                  <div className="master-cap-top">
                    <div className="master-cap-title">
                      <strong>Plafon Konsumsi {budgetData.spendCapPct}%</strong>
                      <span className="muted">
                        Basis income riil {formatMonthLabel(budgetData.prevMonthKey)}:{" "}
                        {formatCompactRp(budgetData.incomeBasis)}
                      </span>
                    </div>
                    <div className="master-cap-right num-cell">
                      <strong
                        className={
                          budgetData.masterStatus === "OVER"
                            ? "text-danger"
                            : budgetData.masterStatus === "WARN"
                            ? "text-warning"
                            : ""
                        }
                      >
                        {formatRp(budgetData.monthConsumptionSpent)}
                      </strong>
                      <span className="muted"> / {formatRp(budgetData.masterConsumptionCap)}</span>
                      <span
                        className={`master-pct-pill ${
                          budgetData.masterStatus === "OVER"
                            ? "is-over"
                            : budgetData.masterStatus === "WARN"
                            ? "is-warn"
                            : "is-ok"
                        }`}
                      >
                        {Math.round(budgetData.masterUsedPct)}%
                      </span>
                    </div>
                  </div>

                  <div className="progress-track progress-track-lg">
                    <div
                      className={`progress-fill ${
                        budgetData.masterStatus === "OVER"
                          ? "fill-danger"
                          : budgetData.masterStatus === "WARN"
                          ? "fill-warn"
                          : ""
                      }`}
                      style={{ width: `${Math.min(100, budgetData.masterUsedPct)}%` }}
                    />
                  </div>

                  <div className="master-cap-sub num-cell">
                    <span>
                      Semua kategori kecuali Investasi (#42) ·{" "}
                      {budgetData.masterRemaining >= 0 ? (
                        <span className="text-success">
                          Sisa {formatRp(budgetData.masterRemaining)}
                        </span>
                      ) : (
                        <span className="text-danger">
                          Over {formatRp(Math.abs(budgetData.masterRemaining))}
                        </span>
                      )}
                    </span>
                    {budgetData.investTargetAmount > 0 && (
                      <span>
                        Target Invest {budgetData.investTargetPct}% (Dana Baru BCA):{" "}
                        <strong
                          className={
                            budgetData.investProgressPct >= 100 ? "text-success" : ""
                          }
                        >
                          {formatCompactRp(budgetData.investOutflow)}
                        </strong>{" "}
                        / {formatCompactRp(budgetData.investTargetAmount)} (
                        {Math.round(budgetData.investProgressPct)}%)
                      </span>
                    )}
                  </div>

                  {budgetData.categoryExceedsMaster && (
                    <div className="master-cap-warn">
                      <AlertTriangle size={14} />
                      <span>
                        Total sub-limit kategori ({formatCompactRp(budgetData.totalBudget)}) melebihi
                        plafon {budgetData.spendCapPct}% ({formatCompactRp(budgetData.masterConsumptionCap)}).
                      </span>
                    </div>
                  )}
                </div>
              ) : budgetData.masterCapEnabled ? (
                <div className="master-cap-empty muted">
                  Master Cap {budgetData.spendCapPct}% menunggu data income riil bulan sebelumnya (
                  {formatMonthLabel(budgetData.prevMonthKey)}: Rp 0).
                </div>
              ) : null}

              <div className="ed-inline-strip">
                <div className="burn-cell">
                  <span className="kpi-label">
                    {budgetData.hasAnyBudget
                      ? budgetData.isCurrentMonth
                        ? `Aman / Hari (sisa ${budgetData.daysRemaining} hr)`
                        : budgetData.masterCapActive
                        ? `Sisa Plafon ${budgetData.spendCapPct}%`
                        : "Sisa Budget"
                      : "Burn Rate Konsumsi"}
                  </span>
                  <strong
                    className={`burn-val num-cell ${
                      budgetData.isOverSafePool ? "text-danger" : ""
                    }`}
                  >
                    {budgetData.hasAnyBudget
                      ? budgetData.isCurrentMonth
                        ? budgetData.isOverSafePool
                          ? `Over ${formatCompactRp(Math.abs(budgetData.safePoolRemaining))}`
                          : formatRp(budgetData.safeToSpendDaily)
                        : (() => {
                            const rem = budgetData.masterCapActive
                              ? budgetData.masterRemaining
                              : budgetData.totalRemaining;
                            return `${rem >= 0 ? "+" : ""}${formatRp(rem)}`;
                          })()
                      : `${formatRp(budgetData.dailyVariableBurn)}/hr`}
                  </strong>
                </div>

                <div className="burn-divider" />

                <div className="burn-cell">
                  <span className="kpi-label">
                    {budgetData.isPastMonth ? "Total Konsumsi" : "Proyeksi Akhir Bulan"}
                  </span>
                  <div className="burn-val-row">
                    <strong className="burn-val num-cell">
                      {formatCompactRp(budgetData.projectedMonthEndExpense)}
                    </strong>
                    {budgetData.projectedVsBudget !== null ? (
                      <span
                        className={`burn-delta num-cell ${
                          budgetData.projectedVsBudget >= 0 ? "text-success" : "text-danger"
                        }`}
                      >
                        {budgetData.projectedVsBudget >= 0 ? "Sisa " : "Lewat "}
                        {formatCompactRp(Math.abs(budgetData.projectedVsBudget))}
                      </span>
                    ) : budgetData.projectedSurplus !== null ? (
                      <span
                        className={`burn-delta num-cell ${
                          budgetData.projectedSurplus >= 0 ? "text-success" : "text-danger"
                        }`}
                      >
                        {budgetData.projectedSurplus >= 0 ? "+" : ""}
                        {formatCompactRp(budgetData.projectedSurplus)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              {!budgetData.hasBudgets ? (
                <div className="budget-empty">
                  <div className="muted">
                    {budgetData.masterCapActive
                      ? "Master Cap sudah melindungi seluruh pengeluaran. Tambah sub-limit kategori jika ingin membatasi pos tertentu."
                      : "Belum ada sub-limit kategori bulanan (kos, tagihan, makan, dll.)."}
                  </div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={openBudgetEditor}
                  >
                    <SlidersHorizontal size={14} />
                    <span>Atur Budget &amp; Master Cap</span>
                  </button>
                </div>
              ) : (
                <div className="grid-1-1">
                  {budgetData.fixedItems.length > 0 && (
                    <div className="budget-group-block">
                      <div className="budget-group-label">
                        <span>Tetap</span>
                        <span className="num-cell">
                          {formatCompactRp(budgetData.fixedSpent)} /{" "}
                          {formatCompactRp(budgetData.fixedBudget)}
                        </span>
                      </div>
                      {budgetData.fixedItems.map(renderBudgetItemRow)}
                    </div>
                  )}

                  {budgetData.variableItems.length > 0 && (
                    <div className="budget-group-block">
                      <div className="budget-group-label">
                        <span>Variabel</span>
                        <span className="num-cell">
                          {formatCompactRp(budgetData.varSpent)} /{" "}
                          {formatCompactRp(budgetData.varBudget)}
                        </span>
                      </div>
                      {budgetData.variableItems.map(renderBudgetItemRow)}
                    </div>
                  )}
                </div>
              )}

              {budgetData.unbudgetedConsumption > 0 && (
                <div className="budget-unbudgeted-line mt-2">
                  <span className="muted">
                    Pos fleksibel / belum dibatasi ({budgetData.unbudgetedConsumptionItems.length}{" "}
                    kategori · ikut terhitung di Master Cap)
                  </span>
                  <span className="num-cell">
                    <strong>{formatRp(budgetData.unbudgetedConsumption)}</strong>
                    {budgetData.masterCapActive && budgetData.unallocatedCap !== null && (
                      <span className="muted">
                        {" "}
                        / sisa ruang {formatCompactRp(Math.max(0, budgetData.unallocatedCap))}
                      </span>
                    )}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {workspace === "import" && (
        <div className="ed-drawer tx-workspace-panel">
          <div className="card-header">
            <h3>Import e-Statement BCA (Rekening &amp; Kartu Kredit)</h3>
            <div className="btn-row">
              <label
                className="closing-mode-toggle"
                title="Cek arus kas Saldo Awal + Masuk − Keluar = Saldo Akhir, verifikasi UNVERIFIED -> VERIFIED, & samakan kurs valas (disarankan mulai Des 2026+)"
              >
                <input
                  type="checkbox"
                  className="row-check"
                  checked={closingMode}
                  onChange={(e) => setClosingMode(e.target.checked)}
                />
                <span>Mode Tutup Buku</span>
              </label>
              <div className="segmented-mini">
              <button
                type="button"
                className={`seg-btn ${parserMode === "regex" ? "active" : ""}`}
                onClick={() => setParserMode("regex")}
                title="Parser Otomatis Presisi (instan untuk e-Statement Rekening BCA & Kartu Kredit BCA)"
              >
                <Zap size={14} />
                <span>Auto (PDF)</span>
              </button>
              <button
                type="button"
                className={`seg-btn ${parserMode === "ai" ? "active" : ""}`}
                disabled={demoMode}
                onClick={() => {
                  if (!demoMode) setParserMode("ai");
                }}
                title={
                  demoMode
                    ? "Nonaktif di Mode Demo untuk melindungi kuota API AI"
                    : "Fallback AI Parser untuk format teks non-standar"
                }
              >
                <Sparkles size={14} />
                <span>{demoMode ? "AI (Nonaktif)" : "AI"}</span>
              </button>
              </div>
            </div>
          </div>

          <div className="grid-1-1">
            <label className="upload-dropzone">
              <Upload size={18} />
              <span>
                <strong>Upload PDF / CSV</strong> Rekening Tahapan atau Kartu Kredit BCA
              </span>
              <input
                type="file"
                accept=".pdf,.csv,.txt"
                onChange={handleFileUpload}
                disabled={parsing}
                className="hidden"
              />
            </label>

            <div className="paste-col">
              <textarea
                rows={3}
                className="textarea-control"
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Atau paste baris mutasi di sini..."
              />
              <div className="paste-actions">
                <span className="muted">{statusMsg}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={parsing || !rawText.trim()}
                  onClick={() => runParser(rawText, parserMode)}
                >
                  {parsing ? "Memproses..." : "Proses Teks"}
                </button>
              </div>
            </div>
          </div>

          {parseMeta?.reconciliation && (
            <div
              className={`crosscheck-box mt-2 ${
                parseMeta.reconciliation.matched ? "cc-match" : "cc-warn"
              }`}
            >
              <div className="cc-top">
                {parseMeta.reconciliation.matched ? (
                  <ShieldCheck size={16} className="text-success" />
                ) : (
                  <AlertTriangle size={16} className="text-warning" />
                )}
                <strong>
                  {parseMeta.reconciliation.matched
                    ? parseMeta.reconciliation.statementType === "BCA_CC"
                      ? `Rekonsiliasi PDF Kartu Kredit Cocok 100% (${parseMeta.reconciliation.cardsCount} Kartu${
                          parseMeta.reconciliation.billingLabel
                            ? ` · ${parseMeta.reconciliation.billingLabel}`
                            : ""
                        })`
                      : "Rekonsiliasi PDF Cocok 100%"
                    : "Ada Selisih dengan Total PDF"}
                </strong>
                {parsedRows.length > 0 && (
                  <span className="mono-badge">
                    {previewCounts.newOnly} Baru · {previewCounts.dupSure + previewCounts.dupPossible}{" "}
                    Duplikat
                    {previewCounts.excludedCicilan > 0
                      ? ` · ${previewCounts.excludedCicilan} Cicilan`
                      : ""}
                    {previewCounts.excludedReversal > 0
                      ? ` · ${previewCounts.excludedReversal} Reversal CR`
                      : ""}
                    {previewCounts.excludedCc > 0
                      ? ` · ${previewCounts.excludedCc} Bayar CC`
                      : ""}
                    {previewCounts.excludedRdnWd > 0
                      ? ` · ${previewCounts.excludedRdnWd} Withdraw RDN`
                      : ""}
                  </span>
                )}
              </div>
              {parseMeta.reconciliation.statementType === "BCA_CC" ? (
                <div className="muted">
                  Belanja Aktual (dicatat penuh):{" "}
                  <strong>{parseMeta.reconciliation.actualExpenseCount} trx</strong> (
                  {formatRp(parseMeta.reconciliation.actualExpenseTotal)})
                  {parseMeta.reconciliation.actualRefundCount > 0
                    ? ` · Refund CR: ${parseMeta.reconciliation.actualRefundCount} trx (${formatRp(
                        parseMeta.reconciliation.actualRefundTotal
                      )})`
                    : ""}{" "}
                  · Total Billing PDF: DB{" "}
                  <strong>{formatRp(parseMeta.reconciliation.parsedDbTotal)}</strong> / CR{" "}
                  <strong>{formatRp(parseMeta.reconciliation.parsedCrTotal)}</strong>
                  {parseMeta.reconciliation.sisaCicilan
                    ? ` · Sisa Cicilan: ${formatRp(parseMeta.reconciliation.sisaCicilan)}`
                    : ""}
                </div>
              ) : (
                <div className="muted">
                  Masuk: <strong>{parseMeta.reconciliation.parsedCrCount} trx</strong> (
                  {formatRp(parseMeta.reconciliation.parsedCrTotal)}
                  {parseMeta.reconciliation.expectedCrTotal !== null
                    ? ` / PDF ${formatRp(parseMeta.reconciliation.expectedCrTotal)}`
                    : ""}
                  ) · Keluar: <strong>{parseMeta.reconciliation.parsedDbCount} trx</strong> (
                  {formatRp(parseMeta.reconciliation.parsedDbTotal)}
                  {parseMeta.reconciliation.expectedDbTotal !== null
                    ? ` / PDF ${formatRp(parseMeta.reconciliation.expectedDbTotal)}`
                    : ""}
                  )
                </div>
              )}

              {onSaveCashPosition &&
                ((parseMeta.reconciliation.statementType === "BCA_CC" &&
                  parseMeta.reconciliation.tagihanBaru !== null &&
                  parseMeta.reconciliation.tagihanBaru !== undefined) ||
                  (parseMeta.reconciliation.statementType !== "BCA_CC" &&
                    parseMeta.reconciliation.saldoAkhir !== null &&
                    parseMeta.reconciliation.saldoAkhir !== undefined)) && (
                  <div className="pdf-bal-sync-row">
                    {parseMeta.reconciliation.statementType === "BCA_CC" ? (
                      <>
                        <span className="muted num-cell">
                          Tagihan Baru PDF:{" "}
                          <strong>{formatRp(parseMeta.reconciliation.tagihanBaru)}</strong>
                          {Math.abs(
                            (Number(cashPosition.tagihan_cc) || 0) -
                              (Number(parseMeta.reconciliation.tagihanBaru) || 0)
                          ) >= 1 && (
                            <>
                              {" "}
                              · Sistem Live: {formatRp(Number(cashPosition.tagihan_cc) || 0)} (Selisih{" "}
                              {formatRp(
                                (Number(cashPosition.tagihan_cc) || 0) -
                                  (Number(parseMeta.reconciliation.tagihanBaru) || 0)
                              )}
                              )
                            </>
                          )}
                          {" · "}
                          <em>Anchor tidak dikunci otomatis</em>
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={syncingPdfBal}
                          onClick={handleSyncBalanceFromPdf}
                        >
                          <Check size={14} />
                          <span>
                            {syncingPdfBal
                              ? "Mengunci..."
                              : `Kunci Anchor CC${parseMeta.reconciliation.billingLabel ? ` (${parseMeta.reconciliation.billingLabel})` : ""} (Opsional)`}
                          </span>
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="muted num-cell">
                          Saldo Akhir RK PDF:{" "}
                          <strong>{formatRp(parseMeta.reconciliation.saldoAkhir)}</strong>
                          {Math.abs(
                            (Number(cashPosition.saldo_bca) || 0) -
                              (Number(parseMeta.reconciliation.saldoAkhir) || 0)
                          ) >= 1 && (
                            <>
                              {" "}
                              · Sistem Live: {formatRp(Number(cashPosition.saldo_bca) || 0)} (Selisih{" "}
                              {formatRp(
                                (Number(cashPosition.saldo_bca) || 0) -
                                  (Number(parseMeta.reconciliation.saldoAkhir) || 0)
                              )}
                              )
                            </>
                          )}
                          {" · "}
                          <em>Anchor tidak dikunci otomatis</em>
                        </span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={syncingPdfBal}
                          onClick={handleSyncBalanceFromPdf}
                        >
                          <Check size={14} />
                          <span>
                            {syncingPdfBal
                              ? "Mengunci..."
                              : `Kunci Anchor BCA${parseMeta.reconciliation.statementPeriodLabel ? ` (${parseMeta.reconciliation.statementPeriodLabel})` : ""} (Opsional)`}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                )}

              {closingMode && closingAudit && (
                <div className="closing-audit-panel">
                  <div className="closing-audit-head">
                    <span className="closing-audit-title">
                      <strong>Tutup Buku {closingAudit.targetAccountCode}</strong>
                      {closingAudit.statementYm && (
                        <span className="muted"> · {formatMonthLabel(closingAudit.statementYm)}</span>
                      )}
                    </span>
                    {closingAudit.balanceCheck && (
                      <span
                        className={`rule-pill ${
                          closingAudit.balanceCheck.isBalanced ? "rule-profit" : "rule-warn"
                        }`}
                      >
                        {closingAudit.balanceCheck.isBalanced
                          ? "BALANCE (≤ Rp500)"
                          : `SELISIH ${formatRp(Math.abs(closingAudit.balanceCheck.saldoDiff))}`}
                      </span>
                    )}
                  </div>

                  {!closingAudit.isRecommendedPeriod && closingAudit.statementYm && (
                    <div className="closing-caution muted">
                      Catatan: Periode sebelum Des 2026 banyak memakai input manual/pembulatan — periksa dulu sebelum menghapus baris.
                    </div>
                  )}

                  {closingAudit.balanceCheck && (
                    <div className="closing-formula num-cell muted">
                      {closingAudit.balanceCheck.kind === "BCA_DEBIT" ? (
                        <>
                          <span>
                            Sheet RK: +{formatCompactRp(closingAudit.balanceCheck.sheetInTotal)} / −
                            {formatCompactRp(closingAudit.balanceCheck.sheetOutTotal)}
                          </span>
                          <span>·</span>
                          <span>
                            PDF: +{formatCompactRp(closingAudit.balanceCheck.pdfIn)} / −
                            {formatCompactRp(closingAudit.balanceCheck.pdfOut)}
                          </span>
                          {closingAudit.balanceCheck.ccPayPdf > 0 && (
                            <>
                              <span>·</span>
                              <span>Bayar CC {formatCompactRp(closingAudit.balanceCheck.ccPayPdf)}</span>
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <span>
                            Sheet CC: {formatCompactRp(closingAudit.balanceCheck.sheetOutTotal)}
                          </span>
                          <span>·</span>
                          <span>PDF Aktual: {formatCompactRp(closingAudit.balanceCheck.pdfOut)}</span>
                        </>
                      )}
                    </div>
                  )}

                  {closingAudit.verifiableMatches.length > 0 && (
                    <label className="closing-check-row">
                      <input
                        type="checkbox"
                        className="row-check"
                        checked={verifyMatchedEmail}
                        onChange={(e) => setVerifyMatchedEmail(e.target.checked)}
                      />
                      <span>
                        Upgrade <strong>{closingAudit.verifiableMatches.length}</strong> transaksi
                        email yang cocok PDF dari <code>UNVERIFIED</code> → <code>VERIFIED</code>
                      </span>
                    </label>
                  )}

                  {closingAudit.fxMismatches.length > 0 && (
                    <div className="closing-sublist">
                      <div className="closing-sublist-lbl">
                        Selisih Kurs / Nominal ({closingAudit.fxMismatches.length} trx — samakan ke PDF):
                      </div>
                      {closingAudit.fxMismatches.map((fx) => {
                        const checked =
                          closingFxChecks[fx._id] !== undefined
                            ? closingFxChecks[fx._id]
                            : fx.selected;
                        return (
                          <label key={fx._id} className="closing-check-row num-cell">
                            <input
                              type="checkbox"
                              className="row-check"
                              checked={checked}
                              onChange={(e) =>
                                setClosingFxChecks((prev) => ({
                                  ...prev,
                                  [fx._id]: e.target.checked
                                }))
                              }
                            />
                            <span className="closing-item-desc">
                              #{fx._id} · {formatDateShort(fx.date)} · {fx.desc}
                            </span>
                            <span className="closing-item-amt">
                              <span className="muted">{formatRp(fx.sheetAmount)}</span> →{" "}
                              <strong>{formatRp(fx.pdfAmount)}</strong>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  {closingAudit.orphanExisting.length > 0 && (
                    <div className="closing-sublist">
                      <div className="closing-sublist-lbl text-warning">
                        Ada di Sheet ({closingAudit.targetAccountCode}), tidak ada di PDF (
                        {closingAudit.orphanExisting.length} baris — centang jika ingin dihapus):
                      </div>
                      {closingAudit.orphanExisting.map((o) => (
                        <label key={o._id} className="closing-check-row num-cell">
                          <input
                            type="checkbox"
                            className="row-check"
                            checked={Boolean(closingOrphanChecks[o._id])}
                            onChange={(e) =>
                              setClosingOrphanChecks((prev) => ({
                                ...prev,
                                [o._id]: e.target.checked
                              }))
                            }
                          />
                          <span className="closing-item-desc">
                            #{o._id} · {formatDateShort(o.date)} · {o.desc}
                          </span>
                          <span className={o.type === 1 ? "text-success" : "text-danger"}>
                            {o.type === 1 ? "+" : "−"}
                            {formatRp(o.amount)}
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {parsedRows.length > 0 && (
            <div className="mt-2">
              {closingBalancePreview && (
                <div
                  className="recon-box mb-2"
                  style={{
                    padding: "0.55rem 0.75rem",
                    fontSize: "0.78rem",
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "0.45rem 1rem",
                    alignItems: "center"
                  }}
                >
                  <strong style={{ fontSize: "0.75rem" }}>Estimasi Saldo Setelah Simpan:</strong>
                  <span className="num-cell">
                    RK BCA:{" "}
                    <span className="muted">{formatRp(closingBalancePreview.beforeBca)}</span> →{" "}
                    <strong className={closingBalancePreview.afterBca < 0 ? "text-danger" : ""}>
                      {formatRp(closingBalancePreview.afterBca)}
                    </strong>
                  </span>
                  <span className="num-cell">
                    CC BCA:{" "}
                    <span className="muted">{formatRp(closingBalancePreview.beforeCc)}</span> →{" "}
                    <strong className={closingBalancePreview.afterCc < 0 ? "text-danger" : ""}>
                      {formatRp(closingBalancePreview.afterCc)}
                    </strong>
                  </span>
                </div>
              )}
              <div className="card-header">
                <div className="segmented-mini">
                  <button
                    type="button"
                    className={`seg-btn ${previewFilter === "ALL" ? "active" : ""}`}
                    onClick={() => setPreviewFilter("ALL")}
                  >
                    Semua ({parsedRows.length})
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${previewFilter === "NEW" ? "active" : ""}`}
                    onClick={() => setPreviewFilter("NEW")}
                  >
                    Baru ({previewCounts.newOnly})
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${previewFilter === "SKIPPED" ? "active" : ""}`}
                    onClick={() => setPreviewFilter("SKIPPED")}
                  >
                    Dilewati ({previewCounts.skipped})
                  </button>
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={
                    committing ||
                    (previewCounts.selected === 0 &&
                      activeClosingVerifyCount === 0 &&
                      activeClosingFxCount === 0 &&
                      activeClosingOrphanCount === 0)
                  }
                  onClick={handleCommitImport}
                >
                  <Check size={14} />
                  <span>
                    {committing
                      ? "Memproses..."
                      : closingMode &&
                        (activeClosingVerifyCount > 0 ||
                          activeClosingFxCount > 0 ||
                          activeClosingOrphanCount > 0)
                      ? `Terapkan Tutup Buku (+${Math.max(
                          0,
                          previewCounts.selected - activeClosingFxCount
                        )} · ${activeClosingVerifyCount + activeClosingFxCount} verif${
                          activeClosingOrphanCount > 0 ? ` · −${activeClosingOrphanCount}` : ""
                        })`
                      : `Simpan ${previewCounts.selected} Transaksi Baru`}
                  </span>
                </button>
              </div>

              <div className="table-responsive max-h-300">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th className="text-center">Pilih</th>
                      <th>Status</th>
                      <th>Tanggal</th>
                      <th>+/−</th>
                      <th>Kategori</th>
                      <th>Deskripsi</th>
                      <th className="text-right">Nominal</th>
                      <th className="text-center" />
                    </tr>
                  </thead>
                  <tbody>
                    {visiblePreviewRows.map(({ row, idx }) => (
                      <tr
                        key={`${row.ref_no}-${idx}`}
                        className={!row.selected ? "row-dup-skipped" : ""}
                      >
                        <td className="text-center">
                          <input
                            type="checkbox"
                            className="row-check"
                            checked={Boolean(row.selected)}
                            onChange={(e) => updateParsedRow(idx, { selected: e.target.checked })}
                            aria-label="Pilih untuk disimpan"
                          />
                        </td>
                        <td className="status-col">
                          {row.dupStatus === "NEW" ? (
                            row.is_cc_refund ? (
                              <div className="dup-meta">
                                <span className="status-pill status-refund">Refund CR</span>
                                <span className="dup-hint" title={row.dupReason}>
                                  {row.card_name || "Refund/Cashback"}
                                </span>
                              </div>
                            ) : (
                              <div className="dup-meta">
                                <span className="status-pill status-new">Baru</span>
                                {row.card_name && (
                                  <span className="dup-hint" title={row.forex_info || row.card_name}>
                                    {row.card_name}
                                    {row.forex_info ? ` · ${row.forex_info}` : ""}
                                  </span>
                                )}
                              </div>
                            )
                          ) : row.dupStatus === "EXCLUDED_CICILAN" ? (
                            <div className="dup-meta">
                              <span className="status-pill status-cicilan">Cicilan</span>
                              <span className="dup-hint" title={row.dupReason}>
                                Nilai penuh dicatat di awal
                              </span>
                            </div>
                          ) : row.dupStatus === "EXCLUDED_REVERSAL" ? (
                            <div className="dup-meta">
                              <span className="status-pill status-reversal">Reversal CR</span>
                              <span className="dup-hint" title={row.dupReason}>
                                Konversi cicilan (bukan refund)
                              </span>
                            </div>
                          ) : row.dupStatus === "EXCLUDED_CC" ? (
                            <div className="dup-meta">
                              <span className="status-pill status-cc">Bayar CC</span>
                              <span className="dup-hint" title={row.dupReason}>
                                Pelunasan tagihan CC
                              </span>
                            </div>
                          ) : row.dupStatus === "EXCLUDED_RDN_WD" ? (
                            <div className="dup-meta">
                              <span className="status-pill status-cc">Transfer RDN</span>
                              <span className="dup-hint" title={row.dupReason}>
                                {row.matchedExisting
                                  ? `Ada di Sheet #${row.matchedExisting._id}`
                                  : "RDN → BCA (Non-Arus Kas)"}
                              </span>
                            </div>
                          ) : row.dupStatus === "DUPLICATE" ? (
                            <div className="dup-meta">
                              <span className="status-pill status-dup">Duplikat</span>
                              <span className="dup-hint" title={row.dupReason}>
                                #{row.matchedExisting?._id} · {row.matchedExisting?.desc}
                              </span>
                            </div>
                          ) : (
                            <div className="dup-meta">
                              <span className="status-pill status-possible">Mirip</span>
                              <span className="dup-hint" title={row.dupReason}>
                                #{row.matchedExisting?._id} · {row.matchedExisting?.desc}
                              </span>
                            </div>
                          )}
                        </td>
                        <td>
                          <input
                            type="date"
                            className="inline-date"
                            value={toIsoDateInputValue(row.date)}
                            onChange={(e) => {
                              const ms = new Date(`${e.target.value}T12:00:00+07:00`).getTime();
                              if (!Number.isNaN(ms)) updateParsedRow(idx, { date: ms });
                            }}
                          />
                        </td>
                        <td>
                          <select
                            className="select-control inline-select-xs"
                            value={row.type}
                            onChange={(e) => updateParsedRow(idx, { type: Number(e.target.value) })}
                          >
                            <option value={0}>−</option>
                            <option value={1}>+</option>
                          </select>
                        </td>
                        <td>
                          <select
                            className="select-control inline-select"
                            value={row.id_category}
                            onChange={(e) =>
                              updateParsedRow(idx, { id_category: Number(e.target.value) })
                            }
                          >
                            {selectableCategories.map((c) => (
                              <option key={c._id} value={c._id}>
                                {c.NAME}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <input
                            type="text"
                            className="inline-desc"
                            value={row.desc}
                            onChange={(e) => updateParsedRow(idx, { desc: e.target.value })}
                          />
                        </td>
                        <td className="text-right">
                          <FormattedAmountInput
                            className="inline-num text-right"
                            value={row.amount}
                            onValueChange={(val) =>
                              updateParsedRow(idx, { amount: parseGroupedNumberInput(val) || 0 })
                            }
                          />
                        </td>
                        <td className="text-center">
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            onClick={() => removeParsedRow(idx)}
                            title="Hapus"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== LEDGER WORKSPACE (FILTER + MOBILE LIST + TABLE) ==================== */}
      {workspace === "ledger" && (
        <>
      {/* BORDERLESS SINGLE-LINE FILTER & PAGER BAR */}
      <div className="ed-filter-bar">
        <div className="ed-search-wrap">
          <Search size={14} className="ed-search-icon" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari transaksi atau Rp 50.000"
            aria-label="Cari transaksi, referensi, atau nominal tepat dengan awalan Rp"
            onKeyDown={e => { if (e.key === "Escape") setSearchQuery(""); }}
          />
        </div>

        <div className="ed-filter-controls">
          <select
            className="ed-select-clean"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            aria-label="Filter Tipe"
          >
            <option value="all">+/−</option>
            <option value="0">− Keluar</option>
            <option value="1">+ Masuk</option>
          </select>

          <select
            className="ed-select-clean"
            value={filterSource}
            onChange={(e) => setFilterSource(e.target.value)}
            aria-label="Filter Sumber"
          >
            <option value="all">Sumber</option>
            <option value="RK">RK</option>
            <option value="CC">CC</option>
            <option value="RDN">RDN</option>
            <option value="TUNAI">Tunai</option>
          </select>

          <select
            className="ed-select-clean"
            value={filterAllocation}
            onChange={(e) => setFilterAllocation(e.target.value)}
            aria-label="Filter Peruntukan"
          >
            <option value="all">Untuk</option>
            {ALLOCATION_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
              </option>
            ))}
            <option value="SHARED">Partner / Lainnya</option>
          </select>

          <select
            className="ed-select-clean"
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            aria-label="Filter Kategori"
          >
            <option value="all">Kategori</option>
            {selectableCategories.map((c) => (
              <option key={c._id} value={c._id}>
                {c.NAME}
              </option>
            ))}
          </select>

          <select
            className="ed-select-clean"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Urutkan"
          >
            <option value="date_desc">Tgl ↓</option>
            <option value="date_asc">Tgl ↑</option>
            <option value="amount_desc">Rp ↓</option>
            <option value="amount_asc">Rp ↑</option>
          </select>

          <div className="ed-pager">
            <span className="muted num-cell ed-filter-subtotal" title="Total transaksi pada filter aktif">
              {filteredAndSortedTx.length} trx
              {filteredAndSortedTx.length > 0 && (
                <>
                  {" · "}
                  <strong
                    className={
                      filteredSummary.net > 0
                        ? "text-success"
                        : filteredSummary.net < 0
                        ? "text-danger"
                        : ""
                    }
                  >
                    {filteredSummary.net > 0 ? "+" : filteredSummary.net < 0 ? "−" : ""}
                    {formatCompactRp(Math.abs(filteredSummary.net))}
                  </strong>
                </>
              )}
              {" · "}
              {safePage}/{totalPages}
            </span>
            <button
              type="button"
              className="ed-pager-btn"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              title="Sebelumnya"
            >
              ‹
            </button>
            <button
              type="button"
              className="ed-pager-btn"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              title="Berikutnya"
            >
              ›
            </button>
          </div>
        </div>
      </div>

      {!demoMode && legacyRdnWithdrawTxs.length > 0 && onAddCashTransfer && onBatchDeleteTransactions && (
        <div className="info-banner-subtle mb-2" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", flexWrap: "wrap" }}>
          <span className="muted num-cell">
            <strong>{legacyRdnWithdrawTxs.length}</strong> mutasi <strong>Withdraw RDN Stockbit</strong> lama (
            {formatRp(legacyRdnWithdrawTxs.reduce((a, b) => a + (Number(b.amount) || 0), 0))}) masih berada di daftar
            Transaksi. Sudah otomatis dikecualikan dari Arus Kas, atau pindahkan ke <strong>Cash Transfers</strong> agar daftar
            lebih bersih.
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={migratingRdnWd}
            onClick={handleMigrateRdnWithdraws}
          >
            {migratingRdnWd ? "Memindahkan..." : "Pindah ke Cash Transfers"}
          </button>
        </div>
      )}

      {/* MOBILE BOX-FREE TRANSACTION LIST (<= 640px) */}
      <div className="tx-mobile-list">
        {!pageSlice.length ? (
          <div className="ed-empty text-center">
            <Search size={24} className="muted" style={{ marginBottom: "0.4rem", opacity: 0.6 }} />
            <div style={{ fontWeight: 600 }}>Belum ada transaksi di filter ini</div>
            <div className="muted" style={{ fontSize: "0.78rem", marginTop: "0.2rem" }}>
              Coba ubah filter bulan/sumber atau catat transaksi baru.
            </div>
          </div>
        ) : (
          pageSlice.map((tx) => (
            <MobileTransactionItem
              key={tx._id}
              tx={tx}
              categories={categories}
              draft={pendingEdits[Number(tx._id)]}
              onStageEdit={handleStageEdit}
              onSaveSingle={handleSaveSingleRow}
              onDelete={onDeleteTransaction}
            />
          ))
        )}
      </div>

      {/* DESKTOP BOX-FREE FLAT LEDGER TABLE (> 640px) */}
      <div className="ed-table-wrap tx-desktop-table">
        <div className="table-responsive">
          <table className="data-table ed-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>
                  <button
                    type="button"
                    className={`th-sort-btn ${sortBy.startsWith("date_") ? "active" : ""}`}
                    onClick={() => toggleHeaderSort("date")}
                  >
                    <span>Tanggal</span>
                    {renderSortIcon("date")}
                  </button>
                </th>
                <th>+/−</th>
                <th>Sumber</th>
                <th>Kategori</th>
                <th>Untuk</th>
                <th>Deskripsi</th>
                <th className="text-right">
                  <button
                    type="button"
                    className={`th-sort-btn th-sort-right ${
                      sortBy.startsWith("amount_") ? "active" : ""
                    }`}
                    onClick={() => toggleHeaderSort("amount")}
                  >
                    <span>Nominal</span>
                    {renderSortIcon("amount")}
                  </button>
                </th>
                <th className="text-center">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {!pageSlice.length ? (
                <tr>
                  <td colSpan="9" className="text-center muted" style={{ padding: "2rem 1rem" }}>
                    <Search size={22} style={{ marginBottom: "0.35rem", opacity: 0.55 }} />
                    <div style={{ fontWeight: 600, color: "var(--text)" }}>Belum ada transaksi di filter ini</div>
                    <div style={{ fontSize: "0.78rem", marginTop: "0.18rem" }}>
                      Coba ubah filter bulan/sumber atau catat transaksi baru.
                    </div>
                  </td>
                </tr>
              ) : (
                pageSlice.map((tx) => (
                  <TransactionRow
                    key={tx._id}
                    tx={tx}
                    categories={categories}
                    draft={pendingEdits[Number(tx._id)]}
                    onStageEdit={handleStageEdit}
                    onSaveSingle={handleSaveSingleRow}
                    onDelete={onDeleteTransaction}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pendingList.length > 0 && (
        <div className="batch-save-bar" role="status" aria-live="polite">
          <span className="batch-save-count num-cell">
            <strong>{pendingList.length}</strong> perubahan belum disimpan
          </span>
          <div className="batch-save-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={batchSaving}
              onClick={() => setPendingEdits({})}
            >
              Batal
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={batchSaving}
              onClick={handleSaveAllPending}
            >
              <Check size={14} />
              <span>{batchSaving ? "Menyimpan..." : `Simpan Semua (${pendingList.length})`}</span>
            </button>
          </div>
        </div>
      )}
        </>
      )}

      {modalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>Transaksi Baru</h3>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setModalOpen(false)}
                  aria-label="Tutup"
                >
                  <X size={16} />
                </button>
              </div>
              <form onSubmit={handleAddSubmit} className="stack-form">
                <div className="form-group">
                  <label htmlFor="newTxDate">Waktu</label>
                  <input
                    id="newTxDate"
                    type="datetime-local"
                    value={newDate}
                    onChange={(e) => setNewDate(e.target.value)}
                    required
                  />
                </div>

                <div className="grid-1-1">
                  <div className="form-group">
                    <label htmlFor="newTxType">Tipe</label>
                    <select
                      id="newTxType"
                      className="select-control"
                      value={newType}
                      onChange={(e) => setNewType(Number(e.target.value))}
                    >
                      <option value={0}>Pengeluaran (−)</option>
                      <option value={1}>Pemasukan (+)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label htmlFor="newTxCategory">Kategori</label>
                    <select
                      id="newTxCategory"
                      className="select-control"
                      value={newCat}
                      onChange={(e) => setNewCat(Number(e.target.value))}
                    >
                      {selectableCategories.map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.NAME}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="newTxDesc">Deskripsi</label>
                  <input
                    id="newTxDesc"
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Contoh: Makan siang"
                    required
                  />
                </div>

                <div className="grid-1-1">
                  <div className="form-group">
                    <label htmlFor="newTxAmount">Nominal (Rp)</label>
                    <FormattedAmountInput
                      id="newTxAmount"
                      allowEmpty
                      className="num-cell text-right"
                      value={newAmount}
                      onValueChange={(val) => setNewAmount(val)}
                      placeholder="45.000"
                      required
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="newTxSource">Rekening / Sumber</label>
                    <select
                      id="newTxSource"
                      className="select-control"
                      value={newSource}
                      onChange={(e) => setNewSource(e.target.value)}
                    >
                      <option value="BCA / Manual">RK (Rekening BCA)</option>
                      <option value="Kartu Kredit (CC)">CC (Kartu Kredit BCA)</option>
                      <option value="SeaBank">SeaBank</option>
                      <option value="GoPay">GoPay</option>
                      <option value="OVO">OVO</option>
                      <option value="DANA">DANA</option>
                      <option value="Bank Jago">Bank Jago</option>
                      <option value="blu by BCA">blu by BCA</option>
                      <option value="Tunai / Cash">Tunai / Dompet</option>
                    </select>
                  </div>
                </div>
                <div className="form-group">
                  <label htmlFor="newTxAlloc">Peruntukan</label>
                  <select
                    id="newTxAlloc"
                    className="select-control"
                    value={newAllocation}
                    onChange={(e) => setNewAllocation(e.target.value)}
                  >
                    {ALLOCATION_OPTIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <button type="submit" disabled={adding} className="btn btn-primary btn-full">
                  {adding ? "Menyimpan..." : "Simpan"}
                </button>
              </form>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
