import { isCompleteSnapshot } from "./syncSnapshot.js";
/**
 * IndexedDB Stale-While-Revalidate Local Cache (v2.15)
 * Memuat snapshot data keuangan terakhir dalam < 100ms saat web / APK dibuka,
 * lalu memperbarui diam-diam di background saat Apps Script selesai merespons.
 * Tidak dibatasi kuota 5MB seperti localStorage dan otomatis dibersihkan saat logout.
 */

const DB_NAME = "personal_finance_cache_v1";
const STORE_NAME = "snapshots";

function openCacheDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      resolve(null);
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function makeCacheKey(apiUrl) {
  const clean = String(apiUrl || "").trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `snap_${(hash >>> 0).toString(36)}`;
}

export async function readCachedSnapshot(apiUrl) {
  if (!apiUrl) return null;
  try {
    const db = await openCacheDb();
    if (!db) return null;
    const key = makeCacheKey(apiUrl);
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch (_) {
    return null;
  }
}

export async function writeCachedSnapshot(apiUrl, payload) {
  if (!apiUrl || !isCompleteSnapshot(payload)) return;
  try {
    const db = await openCacheDb();
    if (!db) return;
    const key = makeCacheKey(apiUrl);
    const record = {
      ...payload,
      cachedAt: Date.now()
    };
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (_) {
    // Silent fallback — cache is purely an accelerator
  }
}

export async function clearCachedSnapshots() {
  try {
    const db = await openCacheDb();
    if (!db) return;
    await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (_) {}
}
