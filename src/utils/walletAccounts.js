/**
 * Multi-Account Wallet State & Aggregation Helpers (Apple Wallet Concept)
 * - Auto-synced accounts: RK BCA, RDN Stockbit, CC BCA (from liveCashEngine)
 * - Manual accounts: SeaBank, GoPay (default seeded) + user-added Banks / E-Money / Cash / Other CC
 */

export const WALLET_ACCOUNT_KINDS = [
  { id: "bank", label: "Bank Lain", badge: "BANK", isLiability: false },
  { id: "ewallet", label: "E-Money / Dompet", badge: "E-MONEY", isLiability: false },
  { id: "cash", label: "Tunai / Cash", badge: "TUNAI", isLiability: false },
  { id: "liability", label: "Kartu Kredit / Hutang", badge: "KREDIT", isLiability: true }
];

export const WALLET_CARD_THEMES = {
  bca: { label: "BCA Sapphire", bg: "linear-gradient(135deg, #0f294a 0%, #174b87 55%, #0c1f3a 100%)", accent: "#38bdf8" },
  rdn: { label: "RDN Emerald", bg: "linear-gradient(135deg, #082f2a 0%, #0f5247 58%, #07221f 100%)", accent: "#10b981" },
  cc: { label: "CC Obsidian", bg: "linear-gradient(135deg, #27121b 0%, #4c1d2e 55%, #180c12 100%)", accent: "#fb7185" },
  orange: { label: "SeaBank Amber", bg: "linear-gradient(135deg, #431a05 0%, #9a3412 58%, #2a1004 100%)", accent: "#fb923c" },
  sky: { label: "GoPay Sky", bg: "linear-gradient(135deg, #082f49 0%, #0284c7 58%, #0c1f33 100%)", accent: "#38bdf8" },
  violet: { label: "OVO Violet", bg: "linear-gradient(135deg, #221042 0%, #5b21b6 58%, #15092b 100%)", accent: "#a78bfa" },
  slate: { label: "Slate Titanium", bg: "linear-gradient(135deg, #18181b 0%, #3f3f46 58%, #111113 100%)", accent: "#a1a1aa" },
  sage: { label: "Cash Sage", bg: "linear-gradient(135deg, #14291d 0%, #1f4d36 58%, #0e1d15 100%)", accent: "#4ade80" }
};

export const WALLET_TEMPLATES = [
  { name: "SeaBank", institution: "SeaBank Indonesia", kind: "bank", color: "orange", last4: "8810" },
  { name: "GoPay", institution: "GoTo Financial", kind: "ewallet", color: "sky", last4: "GOPAY" },
  { name: "OVO", institution: "OVO Digital", kind: "ewallet", color: "violet", last4: "OVO" },
  { name: "DANA", institution: "DANA Indonesia", kind: "ewallet", color: "sky", last4: "DANA" },
  { name: "Bank Jago", institution: "Bank Jago", kind: "bank", color: "orange", last4: "JAGO" },
  { name: "blu by BCA", institution: "BCA Digital", kind: "bank", color: "bca", last4: "BLU" },
  { name: "Tunai / Dompet", institution: "Kas Fisik", kind: "cash", color: "sage", last4: "CASH" },
  { name: "Kartu Kredit Lain", institution: "Bank Lain", kind: "liability", color: "cc", last4: "CC" }
];

export function buildDefaultManualWalletAccounts() {
  return [
    {
      id: "manual_seabank_seed",
      name: "SeaBank",
      institution: "SeaBank Indonesia",
      kind: "bank",
      balance: 0,
      last4: "8810",
      color: "orange",
      updatedAt: ""
    },
    {
      id: "manual_gopay_seed",
      name: "GoPay",
      institution: "GoTo Financial",
      kind: "ewallet",
      balance: 0,
      last4: "GOPAY",
      color: "sky",
      updatedAt: ""
    }
  ];
}

function hashWalletScope(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function getLegacyWalletStorageKey(accountSettings) {
  const name = String(accountSettings?.owner_name || "default")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return `pf_wallet_accounts_v1_${name || "default"}`;
}

export function getWalletStorageKey(accountSettings, options = {}) {
  if (options?.demoMode || accountSettings?.demoMode) {
    return "pf_wallet_accounts_v1_demo_sandbox";
  }
  const explicitKey = String(options?.accountKey || accountSettings?.accountKey || "").trim();
  if (explicitKey) {
    return `pf_wallet_accounts_v1_k_${hashWalletScope(explicitKey)}`;
  }
  return getLegacyWalletStorageKey(accountSettings);
}

export function normalizeManualWalletAccount(raw, fallbackIdx = 0) {
  if (!raw || typeof raw !== "object") return null;
  const kind = WALLET_ACCOUNT_KINDS.some((k) => k.id === raw.kind) ? raw.kind : "bank";
  const name = String(raw.name || "").trim() || `Rekening ${fallbackIdx + 1}`;
  const institution = String(raw.institution || "").trim() || (kind === "ewallet" ? "E-Money" : "Bank");
  const color = WALLET_CARD_THEMES[raw.color] ? raw.color : kind === "ewallet" ? "sky" : kind === "liability" ? "cc" : "slate";
  return {
    id: String(raw.id || `manual_${Date.now()}_${fallbackIdx}`),
    name,
    institution,
    kind,
    balance: Math.round(Number(raw.balance) || 0),
    last4: String(raw.last4 || "").trim().slice(0, 8).toUpperCase() || "MANUAL",
    color,
    updatedAt: String(raw.updatedAt || "")
  };
}

export function loadManualWalletAccounts(accountSettings, options = {}) {
  const isDemo = Boolean(options?.demoMode || accountSettings?.demoMode);
  if (isDemo) {
    return buildDefaultManualWalletAccounts();
  }
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return buildDefaultManualWalletAccounts();
    }
    const key = getWalletStorageKey(accountSettings, options);
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      // Preserve existing balances stored under the pre-hash owner_name key
      const legacyKey = getLegacyWalletStorageKey(accountSettings);
      if (legacyKey !== key) {
        const legacyRaw = window.localStorage.getItem(legacyKey);
        if (legacyRaw) {
          const legacyParsed = JSON.parse(legacyRaw);
          if (Array.isArray(legacyParsed)) {
            const migrated = legacyParsed
              .map((item, idx) => normalizeManualWalletAccount(item, idx))
              .filter(Boolean);
            try {
              window.localStorage.setItem(key, JSON.stringify(migrated));
            } catch {
              /* ignore quota errors */
            }
            return migrated;
          }
        }
      }
      const seeded = buildDefaultManualWalletAccounts();
      window.localStorage.setItem(key, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return buildDefaultManualWalletAccounts();
    return parsed.map((item, idx) => normalizeManualWalletAccount(item, idx)).filter(Boolean);
  } catch {
    return buildDefaultManualWalletAccounts();
  }
}

export function saveManualWalletAccounts(accountSettings, accounts, options = {}) {
  const clean = (Array.isArray(accounts) ? accounts : [])
    .map((item, idx) => normalizeManualWalletAccount(item, idx))
    .filter(Boolean);
  if (options?.demoMode || accountSettings?.demoMode) {
    return clean;
  }
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(getWalletStorageKey(accountSettings, options), JSON.stringify(clean));
    }
  } catch {
    /* ignore quota errors */
  }
  return clean;
}

export function computeWalletSummary(cashPosition = {}, manualAccounts = [], accountSettings = null) {
  const saldoBca = Math.round(Number(cashPosition?.saldo_bca) || 0);
  const cashRdn = Math.round(Number(cashPosition?.cash_rdn) || 0);
  const tagihanCc = Math.round(Number(cashPosition?.tagihan_cc) || 0);

  const bcaLast4 = String(accountSettings?.bca_last4 || "").trim() || "BCA";
  const rdnNo = String(accountSettings?.rdn_account_no || "").trim();
  const rdnLast4 = rdnNo ? rdnNo.slice(-4) : "RDN";

  const autoCards = [
    {
      id: "auto_bca",
      name: "RK BCA",
      institution: "Bank Central Asia",
      kind: "bank",
      balance: saldoBca,
      last4: bcaLast4,
      color: "bca",
      auto: true,
      isLiability: false,
      anchorKey: "BCA"
    },
    {
      id: "auto_rdn",
      name: "RDN Stockbit",
      institution: "Rekening Dana Nasabah",
      kind: "bank",
      balance: cashRdn,
      last4: rdnLast4,
      color: "rdn",
      auto: true,
      isLiability: false,
      anchorKey: "RDN"
    },
    {
      id: "auto_cc",
      name: "CC BCA",
      institution: "Kartu Kredit BCA",
      kind: "liability",
      balance: tagihanCc,
      last4: "VISA/MC",
      color: "cc",
      auto: true,
      isLiability: true,
      anchorKey: "CC"
    }
  ];

  const cleanManual = (Array.isArray(manualAccounts) ? manualAccounts : [])
    .map((m, idx) => normalizeManualWalletAccount(m, idx))
    .filter(Boolean)
    .map((m) => ({
      ...m,
      auto: false,
      isLiability: m.kind === "liability"
    }));

  let manualAssets = 0;
  let manualLiabilities = 0;
  cleanManual.forEach((m) => {
    if (m.isLiability) manualLiabilities += m.balance;
    else manualAssets += m.balance;
  });

  const autoAssets = saldoBca + cashRdn;
  const totalAssets = autoAssets + manualAssets;
  const totalLiabilities = tagihanCc + manualLiabilities;
  const cashBersih = totalAssets - totalLiabilities;
  const manualNet = manualAssets - manualLiabilities;

  return {
    cards: [...autoCards, ...cleanManual],
    autoCards,
    manualCards: cleanManual,
    saldoBca,
    cashRdn,
    tagihanCc,
    autoAssets,
    manualAssets,
    manualLiabilities,
    manualNet,
    totalAssets,
    totalLiabilities,
    cashBersih
  };
}

function escapeWalletRegex(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function walletNameMatchesSource(accName, srcRaw) {
  const nameLower = String(accName || "").toLowerCase().trim();
  const srcLower = String(srcRaw || "").toLowerCase().trim();
  if (!nameLower || !srcLower) return false;
  if (srcLower === nameLower) return true;
  // Require whole-word match of the full wallet name inside source (never reverse substring like "bca" in "blu by bca")
  if (nameLower.length < 3) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escapeWalletRegex(nameLower)}(?:$|[^a-z0-9])`, "i").test(srcLower);
}

/**
 * Adjusts matching manual wallet balances (SeaBank, GoPay, OVO, DANA, etc.)
 * when transactions are recorded via AI chat or manual form.
 * Returns { accounts, changed, touchedNames }.
 */
export function applyWalletDeltaFromTransactions(manualAccounts = [], txItems = []) {
  const list = (Array.isArray(manualAccounts) ? manualAccounts : []).map((a) => ({ ...a }));
  const touched = new Set();
  let changed = false;

  (Array.isArray(txItems) ? txItems : []).forEach((tx) => {
    const src = String(tx?.source || "").toLowerCase().trim();
    const amt = Math.round(Number(tx?.amount) || 0);
    if (!src || amt <= 0) return;

    const matchIdx = list.findIndex((acc) => walletNameMatchesSource(acc?.name, src));
    if (matchIdx === -1) return;

    const acc = list[matchIdx];
    const isIncome = Number(tx?.type) === 1;
    const isLiability = acc.kind === "liability";
    const delta = isLiability ? (isIncome ? -amt : amt) : isIncome ? amt : -amt;
    list[matchIdx] = {
      ...acc,
      balance: Math.round((Number(acc.balance) || 0) + delta),
      updatedAt: new Date().toISOString()
    };
    touched.add(acc.name);
    changed = true;
  });

  return { accounts: list, changed, touchedNames: Array.from(touched) };
}

export function upsertManualWalletAccount(manualAccounts = [], { name, balance, kind, institution } = {}) {
  const cleanName = String(name || "").trim();
  if (!cleanName) return { accounts: manualAccounts, updated: false };
  const list = (Array.isArray(manualAccounts) ? manualAccounts : []).map((a) => ({ ...a }));
  const q = cleanName.toLowerCase();
  const idx = list.findIndex((a) => String(a?.name || "").toLowerCase().trim() === q);
  const nextBal = Math.round(Number(balance) || 0);
  if (idx !== -1) {
    list[idx] = {
      ...list[idx],
      balance: nextBal,
      updatedAt: new Date().toISOString()
    };
    return { accounts: list, updated: true, name: list[idx].name };
  }
  const tpl = WALLET_TEMPLATES.find((t) => t.name.toLowerCase() === cleanName.toLowerCase());
  const created = normalizeManualWalletAccount({
    id: `manual_${Date.now()}_ai`,
    name: tpl?.name || cleanName,
    institution: institution || tpl?.institution || (kind === "ewallet" ? "E-Money" : "Bank"),
    kind: kind || tpl?.kind || "bank",
    balance: nextBal,
    last4: tpl?.last4 || cleanName.slice(0, 6).toUpperCase(),
    color: tpl?.color || "slate",
    updatedAt: new Date().toISOString()
  });
  return { accounts: [...list, created].filter(Boolean), updated: true, name: created.name };
}

