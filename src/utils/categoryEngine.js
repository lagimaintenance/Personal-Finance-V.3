/**
 * 3-Layer Forward-Only Self-Learning Category Engine
 * Hanya berlaku untuk transaksi MASUK / BARU ke depan (Import PDF/CSV, tambah transaksi baru, Gmail auto-sync).
 * TIDAK PERNAH mengubah transaksi lama secara retroaktif.
 *
 * Guardrail ketat: Mengabaikan nama pribadi pemilik akun (dari SETTINGS) dan transfer antar bank/e-wallet umum
 * agar transaksi dengan tujuan berbeda-beda tidak pernah salah dikelompokkan.
 */

import { suggestInitialCategory } from "./bcaRegexParser.js";

const GENERIC_CAT_IDS = new Set([39, 40, 41]);

const BLOCKED_EXACT = new Set([
  "transfer", "trf", "bi-fast", "bifast", "antar bank", "switching",
  "mybca", "mbca", "klikbca", "bca", "qris", "topup", "top up",
  "tarikan atm", "setoran tunai", "pemindahbukuan", "virtual account",
  "gopay", "go-pay", "shopeepay", "shopee pay", "ovo", "dana",
  "linkaja", "flazz", "pembayaran", "transaksi", "mutasi bca",
  "transfer masuk", "transfer keluar", "biaya admin", "other", "lain-lain"
]);

function matchesOwnerPersonalName(text, ownerName = "") {
  const s = String(text || "").toLowerCase();
  const o = String(ownerName || "").toLowerCase().trim();
  if (!s || !o) return false;
  const tokens = o.split(/\s+/).filter((w) => w.length >= 3);
  return tokens.some((tok) => {
    const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("\\b" + escaped + "\\b", "i").test(s);
  });
}

export function isAmbiguousMerchantKey(kw, ownerName = "") {
  const s = String(kw || "").toLowerCase().trim();
  if (!s || s.length < 3 || /^\d+$/.test(s)) return true;
  if (matchesOwnerPersonalName(s, ownerName)) return true;
  if (BLOCKED_EXACT.has(s)) return true;
  if (
    /^(?:transfer|trf|bi-fast|bifast|topup|top up|qris|va|virtual account)\s+(?:ke|dari|antar|bank|mybca|mbca|bca|gopay|shopeepay|dana|ovo)$/i.test(
      s
    )
  ) {
    return true;
  }
  return false;
}

export function extractMerchantKey(desc, ownerName = "") {
  let s = String(desc || "").toLowerCase().trim();
  if (!s || matchesOwnerPersonalName(s, ownerName)) return "";
  s = s
    .replace(/^(?:qris|trf|transfer|pembayaran|bayar|topup|top up|beli)\s+/g, "")
    .replace(/\bnon3\*ap\d+\b/g, " ")
    .replace(/\*ap\d+\b/g, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/[^a-z0-9\s&'.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = s.split(" ").filter((w) => w.length >= 2);
  if (!words.length) return "";
  const kw = words.slice(0, 4).join(" ").slice(0, 40).trim();
  if (isAmbiguousMerchantKey(kw, ownerName)) return "";
  return kw;
}

/**
 * Build read-only historical merchant memory from past TRANSACT rows
 * (used ONLY to predict categories for NEW incoming transactions).
 */
export function buildHistoricalMerchantMap(transactions = [], accountSettings = null) {
  const ownerName = accountSettings?.owner_name || "";
  const counts = new Map();

  (transactions || []).forEach((tx) => {
    const cid = Number(tx.id_category);
    if (!cid || GENERIC_CAT_IDS.has(cid)) return;
    const tp = Number(tx.type) === 1 ? 1 : 0;
    const mk = extractMerchantKey(tx.desc, ownerName);
    if (!mk) return;

    const mapKey = `${mk}|${tp}`;
    if (!counts.has(mapKey)) counts.set(mapKey, new Map());
    const catMap = counts.get(mapKey);
    catMap.set(cid, (catMap.get(cid) || 0) + 1);
  });

  const bestMap = new Map();
  counts.forEach((catMap, mapKey) => {
    let bestCat = 0;
    let bestCount = 0;
    let total = 0;
    catMap.forEach((cnt, cid) => {
      total += cnt;
      if (cnt > bestCount) {
        bestCount = cnt;
        bestCat = cid;
      }
    });
    // Require clear majority (>= 65%) so multi-purpose merchants don't overfit
    if (bestCat > 0 && bestCount / total >= 0.65) {
      bestMap.set(mapKey, { id_category: bestCat, count: bestCount, total });
    }
  });

  return bestMap;
}

/**
 * Forward-only 3-layer prediction for NEW incoming transactions.
 */
export function predictSmartCategory({
  desc,
  type = 0,
  categoryRules = [],
  historicalMap = null,
  validCategoryIds = null,
  accountSettings = null
}) {
  const ownerName = accountSettings?.owner_name || "";
  const tp = Number(type) === 1 ? 1 : 0;
  const rawLower = String(desc || "").toLowerCase().trim();
  const mk = extractMerchantKey(desc, ownerName);
  const isValid = (cid) => !validCategoryIds || validCategoryIds.has(Number(cid));

  // Never force-categorize self-transfers ("pemilik akun") via learned rules or history
  const isSelfTransfer = matchesOwnerPersonalName(rawLower, ownerName);

  // Layer 1: Explicit CATEGORY_RULES (longest matching keyword wins)
  if (!isSelfTransfer && rawLower && Array.isArray(categoryRules) && categoryRules.length > 0) {
    let bestRule = null;
    for (const r of categoryRules) {
      if (Number(r.tx_type) !== tp) continue;
      const kw = String(r.keyword || "").toLowerCase().trim();
      const cid = Number(r.id_category || 0);
      if (!kw || !cid || isAmbiguousMerchantKey(kw, ownerName) || !isValid(cid)) continue;
      if (rawLower.includes(kw) || (mk && (mk === kw || mk.includes(kw)))) {
        if (!bestRule || kw.length > bestRule.keyword.length) {
          bestRule = { keyword: kw, id_category: cid };
        }
      }
    }
    if (bestRule) {
      return { id_category: bestRule.id_category, source: "RULE" };
    }
  }

  // Layer 2: Historical Merchant Memory (from past categorized transactions)
  if (!isSelfTransfer && mk && historicalMap && historicalMap.size > 0) {
    const exact = historicalMap.get(`${mk}|${tp}`);
    if (exact && isValid(exact.id_category)) {
      return { id_category: exact.id_category, source: "HISTORY" };
    }

    const words = mk.split(" ");
    if (words.length >= 2) {
      const short2 = words.slice(0, 2).join(" ");
      if (short2.length >= 5 && !isAmbiguousMerchantKey(short2, ownerName)) {
        const hit2 = historicalMap.get(`${short2}|${tp}`);
        if (hit2 && isValid(hit2.id_category)) {
          return { id_category: hit2.id_category, source: "HISTORY" };
        }
      }
    }
  }

  // Layer 3: Broad Macro-Category Regex Fallback
  const regId = suggestInitialCategory(desc, tp, accountSettings);
  if (isValid(regId)) {
    return { id_category: regId, source: "REGEX" };
  }
  return { id_category: tp === 1 ? 41 : 39, source: "REGEX" };
}
