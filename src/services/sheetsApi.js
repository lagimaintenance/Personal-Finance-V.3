import { STORAGE_KEYS, DEFAULT_SHEETS_CONFIG } from "../config";

export function getSavedCredentials() {
  const apiUrl =
    localStorage.getItem(STORAGE_KEYS.API_URL) || DEFAULT_SHEETS_CONFIG.API_URL || "";
  const password =
    localStorage.getItem(STORAGE_KEYS.PASSWORD) || DEFAULT_SHEETS_CONFIG.AUTO_PASSWORD || "";
  return { apiUrl, password };
}

export function saveCredentials(apiUrl, password) {
  localStorage.setItem(STORAGE_KEYS.API_URL, apiUrl);
  localStorage.setItem(STORAGE_KEYS.PASSWORD, password);
}

export function clearPassword() {
  localStorage.removeItem(STORAGE_KEYS.PASSWORD);
}

export async function apiPost({ apiUrl, password, payload, onUnauthorized }) {
  if (!apiUrl) {
    throw new Error("URL Web App Google Apps Script belum diisi.");
  }

  const res = await fetch(apiUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ ...payload, password })
  });

  if (!res.ok) {
    throw new Error(`HTTP Error ${res.status}`);
  }

  const data = await res.json();
  if (data.status === "error") {
    if (data.code === "UNAUTHORIZED") {
      clearPassword();
      if (onUnauthorized) {
        onUnauthorized("Password tidak cocok atau telah diubah. Silakan masukkan password terbaru.");
      }
    }
    throw new Error(data.message || "Terjadi kesalahan pada server Google Apps Script.");
  }

  return data;
}
