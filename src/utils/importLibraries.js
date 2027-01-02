const sources = {
  pdfjsLib: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  initSqlJs: "https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/sql-wasm.js"
};
const pending = new Map();

export function loadImportLibrary(name) {
  if (window[name]) return Promise.resolve(window[name]);
  if (pending.has(name)) return pending.get(name);
  const request = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.crossOrigin = "anonymous";
    script.src = sources[name];
    const fail = () => {
      script.remove();
      reject(new Error("Gagal memuat pustaka. Periksa koneksi dan coba lagi."));
    };
    script.onerror = fail;
    script.onload = () => window[name] ? resolve(window[name]) : fail();
    document.head.appendChild(script);
  }).finally(() => pending.delete(name));
  pending.set(name, request);
  return request;
}
