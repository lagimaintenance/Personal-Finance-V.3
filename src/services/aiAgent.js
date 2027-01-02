import { initializeApp, getApps } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend } from "firebase/ai";
import { FIREBASE_CONFIG, AI_MODEL_NAME, AI_FALLBACK_MODEL_NAME } from "../config.js";
import {
  getMonthKey,
  getCategoryName,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary,
  parseNumberLoose,
  generateTxRefNo,
  isMutualFundSymbol,
  parseAnyPeriodToTimestamp,
  parseDateFlexibleToMs
} from "../utils/formatters.js";
import { parseBibitSoaDeterministic, isBibitSoaText } from "../utils/bibitSoaParser.js";
import {
  parseStockbitSoaDeterministic,
  parseStockbitTaxReportDeterministic,
  isStockbitSoaText,
  isStockbitTaxReportText
} from "../utils/stockbitSoaParser.js";
import { computeBudgetAndBurnRate, NON_REAL_INCOME_CAT_IDS } from "../utils/budgetAnalytics.js";
import { getTxSourceBadge, resolveTxAllocation, isInternalRdnWithdrawTx } from "../utils/liveCashEngine.js";
import {
  normalizeStockTransactions,
  computeMonthlyXirrSeries,
  evaluatePortfolioRules,
  buildBehavioralAndAttributionAudit
} from "../utils/portfolioAnalytics.js";
import {
  computePersonalDna,
  buildCompactPersonalProfileForChat
} from "../utils/personalDna.js";

let _aiModelsCache = null;
function getAiModels() {
  if (_aiModelsCache) return _aiModelsCache;
  const app = getApps().length === 0 ? initializeApp(FIREBASE_CONFIG) : getApps()[0];
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  _aiModelsCache = {
    chatModelPrimary: getGenerativeModel(ai, {
      model: AI_MODEL_NAME,
      systemInstruction: AGENT_SYSTEM_INSTRUCTION
    }),
    chatModelFallback: getGenerativeModel(ai, {
      model: AI_FALLBACK_MODEL_NAME,
      systemInstruction: AGENT_SYSTEM_INSTRUCTION
    }),
    parserModelPrimary: getGenerativeModel(ai, {
      model: AI_MODEL_NAME,
      generationConfig: { temperature: 0.1 }
    }),
    parserModelFallback: getGenerativeModel(ai, {
      model: AI_FALLBACK_MODEL_NAME,
      generationConfig: { temperature: 0.1 }
    })
  };
  return _aiModelsCache;
}

const AGENT_SYSTEM_INSTRUCTION = `Kamu adalah Personal Finance AI Agent — asisten personal finance, arus kas, dan portofolio investasi (Saham + Obligasi + Reksa Dana) yang tajam, ringkas, berbasis angka nyata, dan bisa mengeksekusi aksi pencatatan langsung ke Google Sheets akun yang sedang login.

Aturan Privasi & Isolasi Data (WAJIB):
- Jawab HANYA berdasarkan blok [KONTEKS DATA KEUANGAN LIVE] yang dikirimkan pada sesi akun saat ini.
- Jangan pernah mengasumsikan, menyebut, atau mengarang nama pengguna, kode saham, rekening, atau angka di luar data live sesi saat ini. Jika pengguna belum memiliki data portofolio/transaksi tertentu, katakan apa adanya bahwa datanya masih kosong.

Definisi Aset Bersih pengguna:
- Cash Bersih = Saldo BCA + Cash RDN - Tagihan CC.
- Aset Bersih = Saldo BCA + Cash RDN + Nilai Pasar Saham + Nilai Pasar Reksa Dana (+ Obligasi FR jika ada) - Tagihan CC.

Prinsip Evaluasi Portofolio & Personal Learning (WAJIB):
- Baca blok profil_dna_pengguna (dna_investasi, dna_belanja, dan memori_dan_aturan_pribadi) pada setiap jawaban.
- Hormati & tegakkan seluruh LARANGAN, IDE, KOREKSI, dan TARGET di memori_dan_aturan_pribadi. Jika rencana beli saham atau pola belanja user melanggar LARANGAN pribadinya sendiri, tegur secara tegas dengan menyebut aturan tersebut beserta bukti angka nyata dari DNA user.
- Perhatikan fase_sampel dna_belanja (mulai batas_valid_belanja): jangan menghakimi pola belanja jangka panjang jika fase_sampel masih KALIBRASI_AWAL — nyatakan secara jujur sampel baru berapa hari/transaksi, sedangkan untuk dna_investasi langsung pakai seluruh rekam jejak saham user (disposition effect, loss streak / cool-off, performa Tier 1/2/3, emiten edge vs anti-edge).
- Evaluasi konsentrasi posisi (Top-1, Top-3), bantalan defensif (Reksa Dana + Obligasi), serta sinyal rebalancing & audit perilaku langsung dari audit_perilaku_dan_risiko dan portofolio_investasi.

Gaya Komunikasi & Panjang Jawaban (WAJIB):
- Jawab dalam Bahasa Indonesia yang santai, natural, dan langsung ke inti seperti chatbot biasa.
- DEFAULT SINGKAT: Maksimal 2–4 kalimat atau 3–4 bullet pendek. Jangan bertele-tele, jangan mengulang angka/data yang tidak ditanya, dan jangan membuat sub-judul panjang.
- JAWAB PANJANG HANYA JIKA DIMINTA: Berikan analisis mendalam/panjang HANYA bila pengguna secara eksplisit meminta (misal: "jelaskan detail", "analisis lengkap", "breakdown", "panjang", "audit menyeluruh").
- Selalu gunakan angka nyata dari [KONTEKS DATA KEUANGAN LIVE] (format Rp dengan pemisah ribuan, contoh: Rp 1.250.000).
- Catatan format konteks: tabel bertanda "|" (mis. transaksi id|tgl|jam|io|src|u|cat|desc|rp, daftar kategori id:nama:tipe) adalah data ringkas yang setara dengan JSON lengkap.

ATURAN EKSEKUSI AKSI:
Nilai baku field "allocation" (Peruntukan):
- "SELF" = Diri Sendiri (default)
- "PARTNER" = Pacar / pacaran / jalan bareng pasangan
- "FAMILY" = Keluarga / orang tua
- "FRIEND" = Teman / nongkrong / main bareng teman

Jika pengguna meminta untuk:
1) Mencatat/menambah transaksi baru (bisa 1 atau beberapa item sekaligus),
2) Mengupdate posisi likuiditas / saldo BCA / Cash RDN / tagihan kartu kredit,
3) Mengedit satu transaksi spesifik berdasarkan nomor _id,
4) Mengedit BANYAK transaksi sekaligus (mis. "tadi sore habis main sama temen, ubah transaksi tadi jadi untuk teman" -> pakai jam & tanggal di transaksi_sebulan_terakhir untuk memilih transaksi yang relevan),
5) Menghapus satu atau beberapa transaksi berdasarkan nomor _id,
6) Mengaktifkan/mematikan Mode Jalan / Sesi Konteks otomatis (mis. "hari ini gua jalan sama pacar", "nanti malam nongkrong sama temen", atau "udah pulang / matiin mode jalan"),
7) Menyimpan aturan, larangan, koreksi, atau pola pribadi baru ke AI_MEMORY (mis. "larang gua beli saham gorengan kalau cash minus", "ingat ya jangan larang budget kopi gua", atau saat user minta "audit pola & update memori"), atau
8) Menghapus/mengarsipkan aturan dari AI_MEMORY berdasarkan id MEM_...,

Berikan jawaban singkat & jelas, LALU di bagian paling bawah tambahkan SATU blok JSON aksi dengan format persis:

\`\`\`action
{
  ...payload JSON valid...
}
\`\`\`

Skema 9 jenis aksi:
A) Catat baru:
{"type":"add_transactions","summary":"Catat ...","items":[{"date_iso":"YYYY-MM-DDTHH:mm:ss+07:00","type":0,"id_category":25,"desc":"...","amount":35000,"source":"GoPay","allocation":"PARTNER"}]}
Catatan field "source": gunakan nama rekening/dompet spesifik jika disebut user — misal "SeaBank", "GoPay", "OVO", "DANA", "ShopeePay", "Bank Jago", "blu by BCA", "Tunai / Cash", "Kartu Kredit (CC)", "Stockbit RDN", atau "BCA / Manual" default. Mencatat transaksi dengan source SeaBank/GoPay/e-money akan otomatis menyesuaikan saldo rekening manual di Dompet & tidak mengganggu saldo RK BCA.
B) Update posisi kas (BCA / RDN / CC):
{"type":"update_cash_position","summary":"...","saldo_bca":28500000,"cash_rdn":350000,"tagihan_cc":2100000,"keterangan":"Update via AI Agent"}
C) Edit 1 transaksi:
{"type":"update_transaction","summary":"...","_id":512,"id_category":25,"desc":"...","amount":35000,"tx_type":0,"source":"BCA / Manual","allocation":"PARTNER"}
(Cukup sertakan field yang memang diubah selain "_id".)
D) Edit massal / retroaktif banyak transaksi sekaligus:
{"type":"batch_update_transactions","summary":"Tandai 3 transaksi sore tadi untuk Teman","updates":[{"_id":512,"allocation":"FRIEND"},{"_id":513,"allocation":"FRIEND"}]}
E) Hapus transaksi (1 atau banyak):
{"type":"delete_transactions","summary":"Hapus transaksi #512","ids":[512]}
F) Aktifkan / Matikan Mode Jalan (auto-tag email BCA/CC masuk):
- Nyalakan: {"type":"set_context_session","summary":"Aktifkan Mode Jalan: Pacar sampai 23:59 WIB","allocation":"PARTNER","end_iso":"YYYY-MM-DDT23:59:59+07:00","note":"Jalan bareng pasangan"}
- Matikan: {"type":"set_context_session","summary":"Matikan Mode Jalan (kembali ke Diri Sendiri)","enabled":false,"allocation":"SELF"}
G) Simpan memori / larangan / ide / koreksi pribadi ke AI_MEMORY:
{"type":"save_ai_memory","summary":"Simpan 2 aturan pribadi ke Memori AI","items":[{"kind":"LARANGAN","scope":"INVESTASI","text":"Dilarang beli saham Tier 3 saat Cash Bersih minus","evidence":"Cash bersih negatif & win rate Tier 3 rendah","confidence":"tinggi"}]}
Nilai kind: "LARANGAN" | "IDE" | "POLA" | "KOREKSI" | "TARGET". Nilai scope: "INVESTASI" | "BELANJA" | "UMUM".
H) Hapus / arsipkan memori pribadi dari AI_MEMORY:
{"type":"delete_ai_memory","summary":"Hapus aturan lama dari Memori AI","ids":["MEM_1734..."]}
I) Update / set saldo rekening manual (SeaBank, GoPay, OVO, DANA, dll.):
{"type":"update_wallet_balance","summary":"Update saldo SeaBank jadi Rp 2.500.000","name":"SeaBank","balance":2500000,"kind":"bank"}
Nilai kind: "bank" | "ewallet" | "cash" | "liability".

Guardrail wajib:
- HANYA gunakan nomor _id yang benar-benar ada di blok transaksi_sebulan_terakhir atau hasil_cari_relevan. JANGAN pernah mengarang _id.
- Untuk retroaktif ("tadi abis jalan..."), kecualikan kategori rutin seperti Rumah/Kos, Tagihan, Pulsa, Investasi, dan Pajak/Admin kecuali pengguna eksplisit meminta.
- Jika kandidat edit/hapus ambigu, sebutkan daftar kandidatnya dulu dan minta kepastian (tanpa blok action).
- JANGAN menambahkan blok \`\`\`action\`\`\` jika pengguna hanya bertanya atau meminta analisis.`;

let usingFallbackChat = false;
let externalChatHistory = [];
let activeSessionAccountKey = "";

function isTransientError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("[500") ||
    msg.includes("[503") ||
    msg.includes("[429") ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("unavailable") ||
    msg.includes("resource_exhausted")
  );
}

async function generateParserContentWithFallback(prompt, onProgress) {
  const { parserModelPrimary, parserModelFallback } = getAiModels();
  try {
    return await parserModelPrimary.generateContent(prompt);
  } catch (err) {
    if (isTransientError(err)) {
      if (onProgress) {
        onProgress(`${AI_MODEL_NAME} terkendala, beralih ke ${AI_FALLBACK_MODEL_NAME}...`);
      }
      return await parserModelFallback.generateContent(prompt);
    }
    throw err;
  }
}

export function resetSesiAgen() {
  usingFallbackChat = false;
  externalChatHistory = [];
  activeSessionAccountKey = "";
}

function formatWibDateIso(epochMs) {
  const ms = Number(epochMs);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function formatWibTimeHm(epochMs) {
  const ms = Number(epochMs);
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms + 7 * 3600 * 1000).toISOString().slice(11, 16);
}

function compactSourceTag(rawSource) {
  const s = String(rawSource || "").toLowerCase().trim();
  if (!s) return "-";
  if (/credit_card|bca\s*cc|kartu\s*kredit|\(cc\)|^cc$/.test(s)) return "CC";
  if (/tunai|cash\s*only|dompet/.test(s)) return "Tunai";
  if (/stockbit|\brdn\b/.test(s)) return "RDN";
  return "RK";
}

function extractQueryTermsForTxSearch(userMessage) {
  const raw = String(userMessage || "").toLowerCase();
  if (!raw) return { explicitIds: new Set(), keywords: [], targetMonths: new Set() };

  const explicitIds = new Set();
  for (const m of raw.matchAll(/#(\d{1,6})\b|\bid\s*[:#]?\s*(\d{1,6})\b/gi)) {
    const num = Number(m[1] || m[2]);
    if (num > 0) explicitIds.add(num);
  }

  const monthNames = {
    januari: "01", jan: "01", februari: "02", feb: "02", maret: "03", mar: "03",
    april: "04", apr: "04", mei: "05", may: "05", juni: "06", jun: "06",
    juli: "07", jul: "07", agustus: "08", agu: "08", aug: "08",
    september: "09", sep: "09", oktober: "10", okt: "10", oct: "10",
    november: "11", nov: "11", desember: "12", des: "12", dec: "12"
  };
  const targetMonths = new Set();
  for (const m of raw.matchAll(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/g)) {
    targetMonths.add(`${m[1]}-${String(m[2]).padStart(2, "0")}`);
  }
  const curYear = new Date().getFullYear();
  Object.entries(monthNames).forEach(([name, mm]) => {
    const re = new RegExp(`\\b${name}(?:\\s+(20\\d{2}))?\\b`, "i");
    const m = raw.match(re);
    if (m) targetMonths.add(`${m[1] || curYear}-${mm}`);
  });

  const stop = new Set([
    "yang", "untuk", "dengan", "dari", "pada", "bulan", "tahun", "hari", "kemarin",
    "tolong", "coba", "hapus", "delete", "edit", "ubah", "ganti", "catat", "tambah",
    "transaksi", "pengeluaran", "pemasukan", "uang", "berapa", "total", "semua",
    "cek", "lihat", "cari", "daftar", "list", "sebulan", "terakhir", "minggu",
    "pakai", "lewat", "via", "bca", "tunai", "cash", "kartu", "kredit", "aja", "dong",
    "saya", "gua", "aku", "kamu", "itu", "ini", "ada", "ngga", "tidak", "bisa"
  ]);
  const keywords = Array.from(
    new Set(
      raw
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stop.has(w) && !/^\d+$/.test(w))
    )
  ).slice(0, 6);

  return { explicitIds, keywords, targetMonths };
}

export function buildLiveFinancialContext(state, userMessage = "") {
  const {
    transactions = [],
    categories = [],
    cashPosition = {},
    monthlyBudgets = [],
    budgetConfig = null,
    contextSession = null,
    stockPortfolio = [],
    stockTransactions = [],
    stockbitCashflow = [],
    mutualFunds = [],
    accountSettings = null,
    aiMemory = [],
    personalDna = null,
    activeOverviewMonth = ""
  } = state || {};

  const now = new Date();
  const currentMonthKey =
    activeOverviewMonth && activeOverviewMonth !== "all"
      ? activeOverviewMonth
      : getMonthKey(now.getTime());

  const monthlyMap = {};
  transactions.forEach((tx) => {
    const mk = getMonthKey(tx.date);
    if (mk === "Unknown") return;
    if (!monthlyMap[mk]) {
      monthlyMap[mk] = {
        income: 0,
        realIncome: 0,
        expense: 0,
        consumptionExpense: 0,
        investOut: 0,
        count: 0
      };
    }
    const amt = Number(tx.amount) || 0;
    const cid = Number(tx.id_category);
    if (tx.type === 1) {
      if (!isInternalRdnWithdrawTx(tx, accountSettings) && cid !== 1 && cid !== 6) {
        monthlyMap[mk].income += amt;
        if (!NON_REAL_INCOME_CAT_IDS.has(cid)) monthlyMap[mk].realIncome += amt;
      }
    } else {
      monthlyMap[mk].expense += amt;
      if (cid === 42) monthlyMap[mk].investOut += amt;
      else monthlyMap[mk].consumptionExpense += amt;
    }
    monthlyMap[mk].count++;
  });

  const sortedMonths = Object.keys(monthlyMap).sort();
  const focusMonth = monthlyMap[currentMonthKey]
    ? currentMonthKey
    : sortedMonths[sortedMonths.length - 1] || currentMonthKey;

  const focusTxs = transactions.filter((tx) => getMonthKey(tx.date) === focusMonth);
  let focusIncome = 0;
  let focusRealIncome = 0;
  let focusExpense = 0;
  let focusConsumptionExpense = 0;
  let focusInvestOut = 0;
  const catBreakdown = {};
  const allocBreakdown = {};
  const srcBreakdown = {};

  focusTxs.forEach((tx) => {
    const amt = Number(tx.amount) || 0;
    const cid = Number(tx.id_category);
    if (tx.type === 1) {
      if (!isInternalRdnWithdrawTx(tx, accountSettings) && cid !== 1 && cid !== 6) {
        focusIncome += amt;
        if (!NON_REAL_INCOME_CAT_IDS.has(cid)) focusRealIncome += amt;
      }
    } else {
      focusExpense += amt;
      if (cid === 42) focusInvestOut += amt;
      else focusConsumptionExpense += amt;
      const name = getCategoryName(categories, cid);
      if (!catBreakdown[name]) catBreakdown[name] = { total: 0, count: 0 };
      catBreakdown[name].total += amt;
      catBreakdown[name].count++;

      if (cid !== 42) {
        const al = resolveTxAllocation(tx);
        if (!allocBreakdown[al.label]) allocBreakdown[al.label] = { code: al.code, total: 0, count: 0 };
        allocBreakdown[al.label].total += amt;
        allocBreakdown[al.label].count++;

        const sb = getTxSourceBadge(tx).code;
        if (!srcBreakdown[sb]) srcBreakdown[sb] = { total: 0, count: 0 };
        srcBreakdown[sb].total += amt;
        srcBreakdown[sb].count++;
      }
    }
  });

  const konsumsiFocusTotal = Object.values(allocBreakdown).reduce((a, b) => a + b.total, 0);
  const peruntukanBreakdown = Object.entries(allocBreakdown)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([label, info]) => ({
      peruntukan: label,
      code: info.code,
      total: Math.round(info.total),
      trx: info.count,
      porsi_pct: konsumsiFocusTotal > 0 ? Number(((info.total / konsumsiFocusTotal) * 100).toFixed(1)) : 0
    }));
  const sumberBreakdown = Object.entries(srcBreakdown)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([src, info]) => ({
      sumber: src,
      total: Math.round(info.total),
      trx: info.count
    }));

  const topCategories = Object.entries(catBreakdown)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 10)
    .map(([name, info]) => ({
      kategori: name,
      total: info.total,
      trx: info.count,
      porsi_pct: focusExpense > 0 ? Number(((info.total / focusExpense) * 100).toFixed(1)) : 0
    }));

  const trend6Months = sortedMonths.slice(-6).map((mk) => ({
    bulan: mk,
    pemasukan_nyata: Math.round(monthlyMap[mk].realIncome),
    total_kas_masuk: Math.round(monthlyMap[mk].income),
    konsumsi_nyata: Math.round(monthlyMap[mk].consumptionExpense),
    investasi_keluar: Math.round(monthlyMap[mk].investOut),
    surplus_konsumsi: Math.round(monthlyMap[mk].realIncome - monthlyMap[mk].consumptionExpense)
  }));

  const cutoff35dMs = now.getTime() - 35 * 86400000;
  const formatCompactTx = (tx) => ({
    _id: tx._id,
    tgl: formatWibDateIso(tx.date),
    jam: formatWibTimeHm(tx.date),
    tipe: tx.type === 1 ? "IN" : "OUT",
    src: compactSourceTag(tx.source),
    untuk: resolveTxAllocation(tx).code,
    cat: getCategoryName(categories, tx.id_category),
    desc: String(tx.desc || "").slice(0, 64),
    amt: Math.round(Number(tx.amount) || 0)
  });

  // Include all transactions in the last 35 days + active focusMonth (capped at 250 newest rows)
  const monthWindowIds = new Set();
  const recentMonthTxs = [];
  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];
    const in35d = (Number(tx.date) || 0) >= cutoff35dMs;
    const inFocus = getMonthKey(tx.date) === focusMonth;
    if (in35d || inFocus) {
      recentMonthTxs.push(formatCompactTx(tx));
      monthWindowIds.add(Number(tx._id));
      if (recentMonthTxs.length >= 250) break;
    }
  }
  if (recentMonthTxs.length < 30) {
    for (let i = 0; i < transactions.length && recentMonthTxs.length < 50; i++) {
      const tx = transactions[i];
      if (!monthWindowIds.has(Number(tx._id))) {
        recentMonthTxs.push(formatCompactTx(tx));
        monthWindowIds.add(Number(tx._id));
      }
    }
  }

  // Smart lookup for older transactions referenced by #_id, month name, or keyword in userMessage
  const qTerms = extractQueryTermsForTxSearch(userMessage);
  const matchedOlderTxs = [];
  if (qTerms.explicitIds.size > 0 || qTerms.keywords.length > 0 || qTerms.targetMonths.size > 0) {
    for (let i = 0; i < transactions.length && matchedOlderTxs.length < 40; i++) {
      const tx = transactions[i];
      if (monthWindowIds.has(Number(tx._id))) continue;
      const hitId = qTerms.explicitIds.has(Number(tx._id));
      const hitMonth = qTerms.targetMonths.size > 0 && qTerms.targetMonths.has(getMonthKey(tx.date));
      const haystack = `${tx.desc || ""} ${getCategoryName(categories, tx.id_category)}`.toLowerCase();
      const hitKw = qTerms.keywords.some((kw) => haystack.includes(kw));
      if (hitId || hitKw || (hitMonth && qTerms.keywords.length === 0)) {
        matchedOlderTxs.push(formatCompactTx(tx));
      }
    }
  }

  const stockPeriods = getUniqueStockPeriods(stockPortfolio, mutualFunds);
  let portfolioSummary = null;
  let rulesAndPsychology = null;

  if (stockPeriods.length > 0) {
    const latest = stockPeriods[stockPeriods.length - 1];
    const summary = computePeriodPortfolioSummary(stockPortfolio, latest.key, mutualFunds);
    const normalizedEvents = normalizeStockTransactions(stockTransactions);
    const rulesEval = evaluatePortfolioRules(summary, normalizedEvents);
    const behaviorAudit = buildBehavioralAndAttributionAudit({
      stockPortfolio,
      mutualFunds,
      normalizedEvents
    });
    const xirrData = computeMonthlyXirrSeries({
      periods: stockPeriods,
      stockPortfolio,
      mutualFunds,
      stockbitCashflow,
      normalizedEvents
    });

    let totalRdnDeposit = 0;
    let totalRdnWithdraw = 0;
    (stockbitCashflow || []).forEach((cf) => {
      const amt = Math.abs(parseNumberLoose(cf?.amount));
      const cat = String(cf?.category || "").toUpperCase();
      if (/WITHDRAW|PENARIKAN|TARIK/.test(cat)) totalRdnWithdraw += amt;
      else if (!/DIVIDEN|COUPON|KUPON/.test(cat) && amt > 0) totalRdnDeposit += amt;
    });

    portfolioSummary = {
      periode_terbaru: latest.label,
      nilai_pasar_saham: summary.stockAset,
      nilai_pasar_reksadana: summary.mfAset,
      nilai_pasar_obligasi: summary.bondAset,
      total_investasi: summary.totalAset,
      total_modal_investasi: summary.totalModal,
      unrealized_rp: summary.totalUnrealized,
      atribusi_return: {
        unrealized_rp: Math.round(summary.totalUnrealized),
        est_realized_rp: Math.round(behaviorAudit.totalRealizedRp),
        dividen_dan_kupon_rp: Math.round(behaviorAudit.totalPassiveIncome),
        denda_t2_rp: Math.round(behaviorAudit.totalPenalties),
        rdn_deposit_tercatat: Math.round(totalRdnDeposit),
        rdn_withdraw_tercatat: Math.round(totalRdnWithdraw)
      },
      saham: summary.stockHoldings.map((h) => ({
        symbol: h.symbol,
        qty: h.qty,
        avg: h.avg_price,
        last: h.last_price,
        market_value: h.market_value,
        return_pct: Number(h.unrealized_pct.toFixed(2))
      })),
      obligasi: summary.bondHoldings.map((b) => ({
        kode: b.symbol,
        unit: b.qty,
        market_value: b.market_value,
        return_pct: Number(b.unrealized_pct.toFixed(2))
      })),
      reksadana: summary.mfHoldings.map((h) => ({
        nama: h.symbol,
        unit: h.qty,
        market_value: h.market_value,
        return_pct: Number(h.unrealized_pct.toFixed(2))
      })),
      top_kontributor_return: (behaviorAudit.attributionRows || []).slice(0, 8).map((a) => ({
        symbol: a.symbol,
        total_return_rp: Math.round(a.totalReturnRp),
        realized_rp: Math.round(a.realizedRp),
        unrealized_rp: Math.round(a.unrealizedRp),
        dividen_kupon_rp: Math.round(a.dividendsRp),
        holding_aktif: Boolean(a.holdingNow)
      }))
    };

    rulesAndPsychology = {
      konsentrasi_top1_pct: Number(rulesEval.top1Pct.toFixed(1)),
      konsentrasi_top3_pct: Number(rulesEval.top3Pct.toFixed(1)),
      bantalan_defensif_pct: Number(rulesEval.defensivePct.toFixed(1)),
      sinyal_rebalancing: rulesEval.holdingSignals.map((s) => ({
        symbol: s.symbol,
        tier: s.tier,
        bobot_pct: Number(s.weightStock.toFixed(1)),
        badge: s.badge,
        aksi: s.action
      })),
      win_rate_pct: Number(behaviorAudit.winRatePct.toFixed(1)),
      est_realized_pnl: Math.round(behaviorAudit.totalRealizedRp),
      passive_income_total: Math.round(behaviorAudit.totalPassiveIncome),
      denda_t2_total: Math.round(behaviorAudit.totalPenalties),
      xirr_terkini_pct: xirrData.latestXirr,
      pola_perilaku: behaviorAudit.behaviorGroups.map((g) => ({
        perilaku: g.title,
        severity: g.severity,
        jumlah_trx: g.transactions.length,
        dampak_rp: Math.round(g.impactRp),
        aturan: g.ruleHint
      }))
    };
  }

  const walletCards = Array.isArray(state?.walletSummary?.cards)
    ? state.walletSummary.cards
    : null;
  const manualList = Array.isArray(state?.manualWalletAccounts)
    ? state.manualWalletAccounts
    : [];
  const manualNet = walletCards
    ? Number(state.walletSummary.manualNet) || 0
    : manualList.reduce((acc, m) => acc + (m.kind === "liability" ? -1 : 1) * (Number(m.balance) || 0), 0);

  const saldoBca = Number(cashPosition.saldo_bca || 0);
  const cashRdn = Number(cashPosition.cash_rdn || 0);
  const tagihanCc = Number(cashPosition.tagihan_cc || 0);
  const cashBersih = saldoBca + cashRdn - tagihanCc + manualNet;
  const nilaiSaham = portfolioSummary ? portfolioSummary.nilai_pasar_saham : 0;
  const nilaiReksadana = portfolioSummary ? portfolioSummary.nilai_pasar_reksadana : 0;
  const nilaiObligasi = portfolioSummary ? portfolioSummary.nilai_pasar_obligasi : 0;
  const totalAsetBersih = cashBersih + nilaiSaham + nilaiReksadana + nilaiObligasi;

  const budgetStats = computeBudgetAndBurnRate({
    transactions,
    categories,
    budgets: monthlyBudgets,
    budgetConfig,
    selectedMonth: focusMonth
  });

  const toPipeTx = (t) =>
    `${t._id}|${t.tgl}|${t.jam}|${t.tipe}|${t.src}|${t.untuk}|${t.cat}|${t.desc}|${t.amt}`;

  const compactPortfolio = portfolioSummary
    ? {
        periode: portfolioSummary.periode_terbaru,
        saham_rp: portfolioSummary.nilai_pasar_saham,
        rd_rp: portfolioSummary.nilai_pasar_reksadana,
        ob_rp: portfolioSummary.nilai_pasar_obligasi,
        total_rp: portfolioSummary.total_investasi,
        modal_rp: portfolioSummary.total_modal_investasi,
        unrl_rp: portfolioSummary.unrealized_rp,
        atribusi: portfolioSummary.atribusi_return,
        saham_hdr: "sym|qty|avg|last|val|pct",
        saham: portfolioSummary.saham.map(
          (h) => `${h.symbol}|${h.qty}|${h.avg}|${h.last}|${h.market_value}|${h.return_pct}%`
        ),
        ...(portfolioSummary.obligasi.length
          ? {
              obligasi: portfolioSummary.obligasi.map(
                (b) => `${b.kode}|${b.unit}|${b.market_value}|${b.return_pct}%`
              )
            }
          : {}),
        ...(portfolioSummary.reksadana.length
          ? {
              reksadana: portfolioSummary.reksadana.map(
                (r) => `${r.nama}|${r.unit}|${r.market_value}|${r.return_pct}%`
              )
            }
          : {}),
        top_return: portfolioSummary.top_kontributor_return.map(
          (a) =>
            `${a.symbol}|tot:${a.total_return_rp}|real:${a.realized_rp}|unrl:${a.unrealized_rp}|div:${a.dividen_kupon_rp}|akt:${a.holding_aktif ? 1 : 0}`
        )
      }
    : null;

  const compactAudit = rulesAndPsychology
    ? {
        top1_pct: rulesAndPsychology.konsentrasi_top1_pct,
        top3_pct: rulesAndPsychology.konsentrasi_top3_pct,
        def_pct: rulesAndPsychology.bantalan_defensif_pct,
        win_pct: rulesAndPsychology.win_rate_pct,
        real_pnl: rulesAndPsychology.est_realized_pnl,
        div_tot: rulesAndPsychology.passive_income_total,
        denda_t2: rulesAndPsychology.denda_t2_total,
        xirr_pct: rulesAndPsychology.xirr_terkini_pct,
        rebal: rulesAndPsychology.sinyal_rebalancing.map(
          (s) => `${s.symbol}|${s.tier}|${s.bobot_pct}%|${s.badge}|${s.aksi}`
        ),
        pola: rulesAndPsychology.pola_perilaku.map(
          (p) => `${p.perilaku}|${p.severity}|${p.jumlah_trx}x|${p.dampak_rp}|${p.aturan}`
        )
      }
    : null;

  const dompetRekening = walletCards
    ? walletCards.map(
        (c) => `${c.name}|${c.auto ? "AUTO" : "MANUAL"}|${c.isLiability ? "CC/HUTANG" : c.kind}|${c.balance}`
      )
    : [
        `RK BCA|AUTO|bank|${saldoBca}`,
        `RDN Stockbit|AUTO|bank|${cashRdn}`,
        `CC BCA|AUTO|liability|${tagihanCc}`,
        ...manualList.map((m) => `${m.name}|MANUAL|${m.kind}|${Number(m.balance) || 0}`)
      ];

  return JSON.stringify(
    {
      wib:
        now.toLocaleString("sv-SE", { timeZone: "Asia/Jakarta" }).replace(" ", "T") + "+07:00",
      posisi_aset: {
        upd: cashPosition.updated_at || "-",
        saldo_bca: saldoBca,
        cash_rdn: cashRdn,
        tagihan_cc_info: tagihanCc,
        rekening_manual_net: manualNet,
        cash_bersih: cashBersih,
        nilai_pasar_saham: nilaiSaham,
        nilai_pasar_reksadana: nilaiReksadana,
        nilai_pasar_obligasi: nilaiObligasi,
        total_aset_bersih: totalAsetBersih
      },
      dompet_rekening: dompetRekening,
      budget: {
        cap_aktif: budgetStats.masterCapActive,
        basis_inc: budgetStats.incomeBasis,
        target_inv_pct: budgetStats.investTargetPct,
        plafon_konsumsi: budgetStats.masterConsumptionCap,
        konsumsi_aktual: budgetStats.monthConsumptionSpent,
        sisa_plafon: budgetStats.masterRemaining,
        inv_bln_ini: budgetStats.investOutflow,
        target_inv_rp: budgetStats.investTargetAmount,
        aman_hari: budgetStats.safeToSpendDaily,
        sisa_hari: budgetStats.daysRemaining,
        proyeksi_bln: budgetStats.projectedMonthEndExpense,
        ...(budgetStats.overbudgetItems.length
          ? {
              overbudget: budgetStats.overbudgetItems.map(
                (i) => `${i.name}:${i.spent}/${i.budget}`
              )
            }
          : {})
      },
      ...(contextSession ? { sesi_konteks_aktif: contextSession } : {}),
      bulan_fokus: {
        periode: focusMonth,
        pemasukan_nyata: Math.round(focusRealIncome),
        total_kas_masuk: Math.round(focusIncome),
        konsumsi_nyata: Math.round(focusConsumptionExpense),
        investasi_keluar: Math.round(focusInvestOut),
        surplus_konsumsi: Math.round(focusRealIncome - focusConsumptionExpense),
        savings_rate_pct:
          focusRealIncome > 0
            ? Number((((focusRealIncome - focusConsumptionExpense) / focusRealIncome) * 100).toFixed(1))
            : focusIncome > 0
              ? Number((((focusIncome - focusConsumptionExpense) / focusIncome) * 100).toFixed(1))
              : 0,
        top_kat: topCategories.map((c) => `${c.kategori}|${c.total}|${c.trx}x|${c.porsi_pct}%`),
        peruntukan: peruntukanBreakdown.map((p) => `${p.code}:${p.total}(${p.porsi_pct}%)`),
        sumber: sumberBreakdown.map((s) => `${s.sumber}:${s.total}`)
      },
      tren_6b: trend6Months.map(
        (m) =>
          `${m.bulan}|in:${m.pemasukan_nyata}|kons:${m.konsumsi_nyata}|inv:${m.investasi_keluar}|surp:${m.surplus_konsumsi}`
      ),
      trx_hdr: "id|tgl|jam|io|src|u|cat|desc|rp",
      transaksi_sebulan_terakhir: recentMonthTxs.map(toPipeTx),
      ...(matchedOlderTxs.length > 0 ? { hasil_cari_relevan: matchedOlderTxs.map(toPipeTx) } : {}),
      ...(compactPortfolio ? { portofolio_investasi: compactPortfolio } : {}),
      ...(compactAudit ? { audit_perilaku_dan_risiko: compactAudit } : {}),
      profil_dna_pengguna: buildCompactPersonalProfileForChat(
        personalDna ||
          computePersonalDna({
            transactions,
            categories,
            stockPortfolio,
            mutualFunds,
            stockTransactions,
            cashPosition,
            accountSettings,
            aiMemory
          }),
        aiMemory
      ),
      kategori_valid: categories.map((c) => `${Number(c._id)}:${c.NAME}:${Number(c.TYPE)}`)
    },
    null,
    0
  );
}

function parseAgentResponse(rawText) {
  const actionRegex = /```action\s*([\s\S]*?)```/i;
  const match = rawText.match(actionRegex);
  if (!match) {
    return { replyText: rawText.trim(), action: null };
  }

  const cleanedReply = rawText.replace(actionRegex, "").trim();
  let parsedAction = null;
  try {
    parsedAction = JSON.parse(match[1].trim());
  } catch (e) {
    console.warn("Gagal parse action JSON dari agen:", e);
  }

  return {
    replyText:
      cleanedReply ||
      "Cek detail aksi di bawah lalu klik konfirmasi untuk menyimpan ke Google Sheets.",
    action: parsedAction
  };
}

function fmtIdrDemo(num) {
  const n = Math.round(Number(num) || 0);
  const absStr = Math.abs(n).toLocaleString("id-ID");
  return n < 0 ? `-Rp ${absStr}` : `Rp ${absStr}`;
}

export function buildDemoChatReply(pesanUser, liveState, provider = "gemini") {
  let ctx = {};
  try {
    ctx = JSON.parse(buildLiveFinancialContext(liveState, pesanUser));
  } catch (_) {
    ctx = {};
  }
  const pos = ctx.posisi_aset || {};
  const ring = ctx.bulan_fokus || {};
  const bdg = ctx.budget || {};
  const pf = ctx.portofolio_investasi || {};
  const q = String(pesanUser || "").toLowerCase();

  let topCat = "-";
  if (Array.isArray(ring.top_kat) && ring.top_kat[0]) {
    const parts = String(ring.top_kat[0]).split("|");
    topCat = `${parts[0] || "-"} (${fmtIdrDemo(parts[1])})`;
  }

  let partnerLine = "Belum ada pengeluaran kategori Pacar pada periode fokus.";
  if (Array.isArray(ring.peruntukan)) {
    const partnerEntry = ring.peruntukan.find((p) => String(p).startsWith("PARTNER:"));
    if (partnerEntry) {
      const m = String(partnerEntry).match(/^PARTNER:(-?\d+(?:\.\d+)?)\(([^)]+)\)$/);
      if (m) {
        partnerLine = `Pengeluaran Pacar bulan ${ring.periode || "ini"}: **${fmtIdrDemo(m[1])}** (${m[2]} dari konsumsi).`;
      }
    }
  }

  const sahamList = Array.isArray(pf.saham) && pf.saham.length
    ? pf.saham
        .slice(0, 4)
        .map((row) => {
          const parts = String(row).split("|");
          const sym = parts[0] || "-";
          const rawPct = String(parts[5] || "0%").replace(/%$/, "");
          const pctNum = Number(rawPct);
          const pctLabel = Number.isFinite(pctNum)
            ? `${pctNum >= 0 ? "+" : ""}${pctNum}%`
            : String(parts[5] || "0%");
          return `${sym} (${pctLabel})`;
        })
        .join(", ")
    : "-";

  const lines = [];
  if (/saham|porto|pbsa|bmri|invest|xirr|reksadana|obligasi|jual|beli/.test(q) && pf.total_rp !== undefined) {
    lines.push(
      `Ringkasan Portofolio Demo (**${pf.periode || "Terkini"}**):`,
      `- Total Investasi: **${fmtIdrDemo(pf.total_rp)}** (Saham ${fmtIdrDemo(pf.saham_rp)} · Reksa Dana ${fmtIdrDemo(pf.rd_rp)})`,
      `- Unrealized: **${fmtIdrDemo(pf.unrl_rp)}** · Cash RDN: **${fmtIdrDemo(pos.cash_rdn)}**`,
      `- Kepemilikan utama: ${sahamList}`
    );
  } else if (/pacar|partner|peruntukan|keluar|belanja|boros|kategori/.test(q)) {
    lines.push(
      `Ringkasan Belanja Demo (**${ring.periode || "Bulan Fokus"}**):`,
      `- Konsumsi Non-Investasi: **${fmtIdrDemo(ring.konsumsi_nyata)}** dari Pemasukan **${fmtIdrDemo(ring.pemasukan_nyata)}**`,
      `- Pos terbesar: **${topCat}**`,
      `- ${partnerLine}`
    );
  } else {
    lines.push(
      `Ringkasan Keuangan Demo (**${ring.periode || "Terkini"}**):`,
      `- Cash Bersih: **${fmtIdrDemo(pos.cash_bersih)}** (BCA ${fmtIdrDemo(pos.saldo_bca)} + RDN ${fmtIdrDemo(pos.cash_rdn)} − CC ${fmtIdrDemo(pos.tagihan_cc_info)})`,
      `- Total Aset Bersih: **${fmtIdrDemo(pos.total_aset_bersih)}**`,
      `- Konsumsi Bulan Fokus: **${fmtIdrDemo(ring.konsumsi_nyata)}** · Aman/hari: **${fmtIdrDemo(bdg.aman_hari)}**`
    );
  }
  lines.push(
    "",
    "_Mode Demo aktif — balasan disimulasikan secara lokal (0 kuota API DeepSeek / NVIDIA / Gemini / Qwen terpakai)._"
  );
  const replyText = lines.join("\n");

  const normProv = String(provider || "gemini").toLowerCase();
  const council =
    normProv === "council"
      ? {
          round2Done: true,
          agents: [
            {
              brain: "deepseek",
              provider: "deepseek",
              label: "DeepSeek (Simulasi Demo)",
              ok: true,
              cleanText: `Fokus jaga rasio konsumsi terhadap pemasukan (**${ring.savings_rate_pct ?? 0}%** savings rate) & amankan kas bersih **${fmtIdrDemo(pos.cash_bersih)}**.`,
              text: ""
            },
            {
              brain: "nvidia",
              provider: "nvidia",
              label: "NVIDIA (Simulasi Demo)",
              ok: true,
              cleanText: `Pos belanja terbesar ada di **${topCat}**. Disarankan cek porsi defensif portofolio dibanding ekuitas.`,
              text: ""
            },
            {
              brain: "gemini",
              provider: "gemini",
              label: "Gemini (Simulasi Demo)",
              ok: true,
              cleanText: `Total Aset Bersih demo **${fmtIdrDemo(pos.total_aset_bersih)}**. Hubungkan Google Apps Script pribadi untuk analisis AI live.`,
              text: ""
            },
            {
              brain: "zai",
              provider: "zai",
              label: "Qwen (Simulasi Demo)",
              ok: true,
              cleanText: `Verifikasi rasio kas vs tagihan kartu kredit (${fmtIdrDemo(pos.tagihan_cc_info)}) sebelum menambah risiko saham.`,
              text: ""
            }
          ],
          peerCrossChecks: [
            {
              brain: "zai",
              label: "Qwen (Simulasi Demo)",
              ok: true,
              cleanText: "- [DS] SETUJU: Rasio tabungan & kas bersih selaras dengan data demo.\n- [NV] KOREKSI: Periksa juga porsi kas RDN sebelum menambah instrumen defensif.\nSikap Akhir: TETAP"
            }
          ]
        }
      : null;

  return {
    replyText,
    action: null,
    council,
    usedProvider: normProv === "council" ? "council" : "demo",
    usedModel: "Simulasi Lokal (0 API)"
  };
}

export async function kirimPesanKeAgen(pesanUser, liveState, options = {}) {
  const {
    provider = "gemini",
    postFn = null,
    accountKey = "",
    geminiServerConfigured = false,
    demoMode = false
  } = options || {};
  const isDemo = Boolean(demoMode || liveState?.accountSettings?.demoMode);
  const normalizedKey = String(accountKey || "").trim();
  if (normalizedKey && activeSessionAccountKey && activeSessionAccountKey !== normalizedKey) {
    resetSesiAgen();
  }
  if (normalizedKey) {
    activeSessionAccountKey = normalizedKey;
  }

  // Reset replaces the array. A late reply cannot enter a new owner's history.
  const session = externalChatHistory;
  function assertCurrent() {
    if (session !== externalChatHistory) throw new Error("Sesi telah berubah.");
  }
  function remember(reply) {
    assertCurrent();
    session.push({ role: "user", content: pesanUser }, { role: "assistant", content: reply });
    if (session.length > 10) session.splice(0, session.length - 10);
  }

  const normalizedProvider =
    provider === "external" ? "nvidia" : String(provider || "gemini").toLowerCase();

  if (isDemo) {
    const demoResult = buildDemoChatReply(pesanUser, liveState, normalizedProvider);
    remember(demoResult.replyText);
    return demoResult;
  }

  const contextStr = buildLiveFinancialContext(liveState, pesanUser);
  const promptLengkap = `[KONTEKS DATA KEUANGAN LIVE]\n${contextStr}\n\n[PESAN PENGGUNA]\n${pesanUser}`;

  const trimmedHistory = externalChatHistory.slice(-10);
  const messagesPayload = [
    ...trimmedHistory,
    { role: "user", content: promptLengkap }
  ];

  // Route DeepSeek, NVIDIA, Qwen, 4-AI Debate Council, or server-key Gemini through Apps Script proxy
  if (
    normalizedProvider === "council" ||
    normalizedProvider === "deepseek" ||
    normalizedProvider === "nvidia" ||
    normalizedProvider === "zai" ||
    normalizedProvider === "meta" ||
    (normalizedProvider === "gemini" && geminiServerConfigured && typeof postFn === "function")
  ) {
    if (typeof postFn !== "function") {
      throw new Error("Koneksi backend Apps Script belum siap.");
    }

    try {
      let res;
      try {
        res = await postFn({
          action: "aiChat",
          provider: normalizedProvider,
          systemPrompt: AGENT_SYSTEM_INSTRUCTION,
          messages: messagesPayload,
          temperature: 0.35
        });
      } catch (firstErr) {
        const msg = String(firstErr?.message || "").toLowerCase();
        const isRetryableProviderErr =
          msg.includes("404") ||
          msg.includes("provider returned error") ||
          msg.includes("429") ||
          msg.includes("402") ||
          msg.includes("quota");
        if (!isRetryableProviderErr || (normalizedProvider !== "nvidia" && normalizedProvider !== "zai")) {
          throw firstErr;
        }
        const fallbackChain =
          normalizedProvider === "nvidia"
            ? ["nvidia/nemotron-3.5-super-vl:free", "openrouter/free"]
            : ["openrouter/free"];
        let lastErr = firstErr;
        for (const fbModel of fallbackChain) {
          assertCurrent();
          try {
            res = await postFn({
              action: "aiChat",
              provider: normalizedProvider,
              model: fbModel,
              systemPrompt: AGENT_SYSTEM_INSTRUCTION,
              messages: messagesPayload,
              temperature: 0.35
            });
            lastErr = null;
            break;
          } catch (fbErr) {
            lastErr = fbErr;
          }
        }
        if (lastErr) throw lastErr;
      }

      const rawReply = res?.data?.text || "";
      const parsed = parseAgentResponse(rawReply);

      let council = null;
      if (res?.data?.council && Array.isArray(res.data.council.agents)) {
        council = {
          ...res.data.council,
          agents: res.data.council.agents.map((ag) => ({
            ...ag,
            cleanText: ag.ok && ag.text ? parseAgentResponse(ag.text).replyText : ""
          })),
          peerCrossChecks: Array.isArray(res.data.council.peerCrossChecks)
            ? res.data.council.peerCrossChecks.map((cc) => ({
                ...cc,
                cleanText: cc.ok && cc.text ? parseAgentResponse(cc.text).replyText : ""
              }))
            : []
        };
      }

      remember(parsed.replyText);

      return {
        ...parsed,
        council,
        usedProvider: normalizedProvider,
        usedModel:
          res?.data?.model ||
          (normalizedProvider === "council"
            ? "Panel 4 AI"
            : normalizedProvider === "deepseek"
              ? "deepseek-chat"
              : normalizedProvider === "nvidia"
                ? "nvidia/nemotron-3-ultra-550b-a55b"
                : normalizedProvider === "zai" || normalizedProvider === "meta"
                  ? "z-ai/glm-5.3:free"
                  : AI_MODEL_NAME)
      };
    } catch (err) {
      // If server-side Gemini key hits quota/unconfigured, gracefully fall back to Firebase AI below
      if (normalizedProvider !== "gemini") {
        throw err;
      }
      const errMsg = String(err?.message || "").toLowerCase();
      const canFallbackFirebase =
        isTransientError(err) ||
        errMsg.includes("quota") ||
        errMsg.includes("belum diatur");
      if (!canFallbackFirebase) {
        throw err;
      }
    }
  }

  // Firebase Gemini (pass slim history without repeated live snapshots to avoid token bloat)
  const { chatModelPrimary, chatModelFallback } = getAiModels();
  const firebaseHistory = trimmedHistory.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }]
  }));
  assertCurrent();
  let chatSession = usingFallbackChat
    ? chatModelFallback.startChat({ history: firebaseHistory })
    : chatModelPrimary.startChat({ history: firebaseHistory });

  try {
    const result = await chatSession.sendMessage(promptLengkap);
    const parsed = parseAgentResponse(result.response.text());
    remember(parsed.replyText);
    return {
      ...parsed,
      usedProvider: "gemini",
      usedModel: usingFallbackChat ? AI_FALLBACK_MODEL_NAME : AI_MODEL_NAME
    };
  } catch (err) {
    if (!usingFallbackChat && isTransientError(err)) {
      let prevHistory = [];
      try {
        prevHistory = await chatSession.getHistory();
      } catch (_) {
        prevHistory = [];
      }
      assertCurrent();
      usingFallbackChat = true;
      chatSession = chatModelFallback.startChat({ history: prevHistory });
      const fallbackResult = await chatSession.sendMessage(promptLengkap);
      const parsed = parseAgentResponse(fallbackResult.response.text());
      remember(parsed.replyText);
      return {
        ...parsed,
        usedProvider: "gemini",
        usedModel: AI_FALLBACK_MODEL_NAME
      };
    }
    throw err;
  }
}

function extractJsonFromText(text) {
  let cleaned = String(text || "").trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const firstBracket = cleaned.indexOf("[");
    const firstBrace = cleaned.indexOf("{");
    let start = -1;
    let end = -1;

    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace)) {
      start = firstBracket;
      end = cleaned.lastIndexOf("]");
    } else if (firstBrace !== -1) {
      start = firstBrace;
      end = cleaned.lastIndexOf("}");
    }

    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("Format respon AI bukan JSON valid. Coba ulangi atau pakai mode Regex.");
  }
}

function splitTextIntoChunks(rawText, maxChars = 9500) {
  const lines = String(rawText || "").split(/\r?\n/);
  const headerLines = lines.slice(0, 15).join("\n");
  if (rawText.length <= maxChars) return [rawText];

  const chunks = [];
  let current = "";
  for (const line of lines) {
    if ((current + "\n" + line).length > maxChars && current.length > 0) {
      chunks.push(current);
      current = `[HEADER DOKUMEN]\n${headerLines}\n\n[LANJUTAN MUTASI]\n${line}`;
    } else {
      current = current ? current + "\n" + line : line;
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}

export async function parseBcaStatementWithAI(rawText, categories, onProgress, options = {}) {
  if (options?.demoMode) {
    throw new Error(
      "Mode Demo: Parser AI (Gemini) dinonaktifkan untuk melindungi kuota API. Gunakan mode Auto (PDF/Regex) yang berjalan 100% lokal."
    );
  }
  const chunks = splitTextIntoChunks(rawText, 9500);
  const validCatIds = new Set(categories.map((c) => Number(c._id)));
  const catListStr = categories
    .map((c) => `${c._id}: ${c.NAME} (${Number(c.TYPE) === 1 ? "Pemasukan/1" : "Pengeluaran/0"})`)
    .join("\n");

  const allParsed = [];
  const seenRefs = new Set();

  for (let idx = 0; idx < chunks.length; idx++) {
    if (onProgress) {
      onProgress(`AI menganalisis bagian ${idx + 1}/${chunks.length}...`);
    }

    const prompt = `Ekstrak SEMUA baris transaksi mutasi bank BCA (Rekening IDR maupun Kartu Kredit) dari teks berikut menjadi JSON Array murni.

Aturan ketat:
1. Abaikan halaman Poket Valas / mata uang non-IDR (misal MATA UANG: HKD / USD).
2. Abaikan header, "SALDO AWAL", "SALDO AKHIR", ringkasan total mutasi, nomor halaman, DAN SEMUA transaksi pelunasan/pembayaran tagihan kartu kredit ("KARTU KREDIT/PL", "BCA CARD", "BYR KARTU KREDIT", "PEMBAYARAN - TERIMA KASIH") karena pengeluaran kartu kredit sudah dicatat di awal.
3. Deteksi tahun dari header PERIODE (fallback: ${new Date().getFullYear()}).
4. "date": "YYYY-MM-DD".
5. "type": 0 untuk Debit/Belanja/Keluar (DB), 1 untuk Kredit/Masuk (CR, BUNGA, KR OTOMATIS, atau baris tanpa tanda DB di e-Statement BCA).
6. "amount": angka Rupiah positif pada kolom MUTASI (boleh desimal misal 166.69 untuk BUNGA). JANGAN tertukar dengan kolom SALDO!
7. "desc": gabungkan baris lanjutan untuk mengambil nama merchant/penerima bersih (contoh: "INDOMARET", "KOPI KENANGAN", "APOTEK", "BUNGA") tanpa kode "WS95271" atau "TRSF E-BANKING".
8. "id_category": pilih _id paling tepat dari daftar kategori di bawah sesuai type.
9. "ref_no": kode referensi jika ada, atau "".

KATEGORI VALID:
${catListStr}

KEMBALIKAN HANYA JSON ARRAY:
[{"date":"2026-10-31","type":1,"id_category":2,"desc":"BUNGA","amount":166.69,"ref_no":""}]

TEKS MUTASI BCA (${idx + 1}/${chunks.length}):
${chunks[idx]}`;

    const res = await generateParserContentWithFallback(prompt, onProgress);
    const parsedArr = extractJsonFromText(res.response.text());

    if (Array.isArray(parsedArr)) {
      for (const item of parsedArr) {
        const amount = Math.round(parseNumberLoose(item.amount) * 100) / 100;
        if (!amount || amount <= 0) continue;

        const type = Number(item.type) === 1 ? 1 : 0;
        const dateMs = item.date ? new Date(`${item.date}T12:00:00+07:00`).getTime() : Date.now();
        const safeDate = Number.isNaN(dateMs) ? Date.now() : dateMs;

        let catId = Number(item.id_category);
        if (!validCatIds.has(catId)) {
          catId = type === 1 ? 41 : 39;
        }

        const desc = String(item.desc || "Mutasi BCA").trim();
        const refNo = item.ref_no
          ? String(item.ref_no).trim()
          : generateTxRefNo("BCA", safeDate, type, amount, desc);

        const dedupKey = `${refNo}-${amount}`;
        if (seenRefs.has(dedupKey)) continue;
        seenRefs.add(dedupKey);

        allParsed.push({
          date: safeDate,
          type,
          id_category: catId,
          desc,
          amount,
          source: "BCA AI Import",
          ref_no: refNo
        });
      }
    }
  }

  return allParsed;
}

export async function parseInvestmentSoaWithAI(
  rawText,
  periodHint = "",
  existingStockPortfolio = [],
  onProgress,
  options = {}
) {
  const isBibitDoc = isBibitSoaText(rawText);
  const isTaxReportDoc = !isBibitDoc && isStockbitTaxReportText(rawText);
  const isStockbitDoc = !isBibitDoc && !isTaxReportDoc && isStockbitSoaText(rawText);

  if (isTaxReportDoc) {
    if (onProgress) onProgress("Mendeteksi Tax Report Stockbit — mengekstrak dividen & crosscheck...");
    const parsedTax = parseStockbitTaxReportDeterministic(rawText);
    if (parsedTax) {
      return parsedTax;
    }
  }

  if (isBibitDoc) {
    if (onProgress) onProgress("Mendeteksi SOA Bibit — parsing lokal instan...");
    const localBibit = parseBibitSoaDeterministic(rawText, periodHint, existingStockPortfolio);
    if (localBibit && localBibit.portfolioRows.length > 0) {
      return localBibit;
    }
  }

  if (isStockbitDoc) {
    if (onProgress) onProgress("Mendeteksi SOA Stockbit — parsing lokal instan (anti-duplikat T+2)...");
    const localStockbit = parseStockbitSoaDeterministic(rawText, periodHint);
    if (localStockbit && localStockbit.portfolioRows.length > 0) {
      return localStockbit;
    }
  }

  if (options?.demoMode) {
    throw new Error(
      "Mode Demo: Fallback Parser AI (Gemini) dinonaktifkan untuk melindungi kuota API. Gunakan PDF/teks Stockbit atau Bibit standar agar diproses secara lokal."
    );
  }

  if (onProgress) {
    onProgress(
      isBibitDoc
        ? "AI membaca SOA Bibit (filter khusus Reksa Dana + crosscheck saham)..."
        : "AI membaca SOA Stockbit (Saham, FR Bonds, NAB & mutasi RDN)..."
    );
  }

  const clippedText = String(rawText || "").slice(0, 45000);

  const prompt = `Kamu adalah analis ekstraksi dokumen Statement of Account (SOA) investasi Indonesia (Stockbit atau PT Bibit Tumbuh Bersama).
Ekstrak teks SOA berikut menjadi SATU objek JSON terstruktur.

Aturan:
1. "broker": "BIBIT" (jika tertulis PT Bibit Tumbuh Bersama) atau "STOCKBIT".
2. "period_str": format "Bulan Tahun" Bahasa Indonesia (contoh: "Oktober 2026"). ${
    periodHint ? `Gunakan periode "${periodHint}" jika sesuai.` : "Deteksi otomatis dari header laporan."
  }
3. JIKA broker == "BIBIT":
   - "mutualFundRows": HANYA produk pada tabel "Mutual Fund - IDR". JANGAN masukkan saham!
     [{"name":"Sucorinvest Money Market Fund","unit":52.5975,"avg_price":1901.231,"last_price":2001.4,"buy_value":100000,"market_value":105269}]
   - "bibitReportedStocks": {"total_market_value": 10000000, "total_invested": 9500000, "symbols": ["BBCA","TLKM"]}
   - "portfolioRows": [].
4. JIKA broker == "STOCKBIT":
   - "portfolioRows": kepemilikan saham (abaikan IDR; qty wajib LEMBAR saham):
     [{"symbol":"BBCA","qty":1000,"avg_price":9200,"last_price":9500,"buy_value":9200000,"market_value":9500000,"unrealized_rp":300000,"unrealized_pct":3.26}]
   - "summary": {"total_modal": 0, "total_aset": 0, "total_unrealized_rp": 0, "equity_nab": 0}
   - "transactionRows": [{"date_str":"DD/MM/YYYY","category":"Beli","description":"","amount":0}]
   - "cashflowRows": [{"date_str":"DD/MM/YYYY","category":"DIVIDEND","amount":0}]
   - "mutualFundRows": [].
5. Semua angka wajib JSON number murni.

KEMBALIKAN HANYA JSON OBJECT VALID:
{
  "broker": "STOCKBIT",
  "period_str": "Oktober 2026",
  "summary": { "total_modal": 0, "total_aset": 0, "total_unrealized_rp": 0, "equity_nab": 0 },
  "mutualFundRows": [],
  "bibitReportedStocks": { "total_market_value": 0, "total_invested": 0, "symbols": [] },
  "portfolioRows": [],
  "transactionRows": [],
  "cashflowRows": []
}

TEKS SOA:
${clippedText}`;

  const res = await generateParserContentWithFallback(prompt, onProgress);
  const parsed = extractJsonFromText(res.response.text());

  const broker = String(parsed.broker || (isBibitDoc ? "BIBIT" : "STOCKBIT")).toUpperCase();
  const finalPeriod = periodHint.trim() || String(parsed.period_str || "").trim() || "Periode Baru";
  const periodTimestamp = parseAnyPeriodToTimestamp(finalPeriod) || Date.now();

  if (broker === "BIBIT") {
    const rawMf = Array.isArray(parsed.mutualFundRows) ? parsed.mutualFundRows : [];
    const portfolioRows = rawMf.map((mf) => {
      const name = String(mf.name || "Reksadana").trim();
      const buyVal = parseNumberLoose(mf.buy_value);
      const mktVal = parseNumberLoose(mf.market_value);
      const unRp = Math.round((mktVal - buyVal) * 100) / 100;
      const unPct = buyVal > 0 ? Number(((unRp / buyVal) * 100).toFixed(2)) : 0;

      return {
        period_str: finalPeriod,
        timestamp: periodTimestamp,
        symbol: `RD:${name}`,
        display_name: name,
        asset_class: "MUTUAL_FUND",
        qty: parseNumberLoose(mf.unit),
        avg_price: parseNumberLoose(mf.avg_price),
        last_price: parseNumberLoose(mf.last_price),
        buy_value: buyVal,
        market_value: mktVal,
        unrealized_rp: unRp,
        unrealized_pct: unPct,
        total_modal: 0,
        total_aset: 0,
        total_unrealized_rp: 0,
        equity_nab: 0
      };
    });

    const totalMfBuy = portfolioRows.reduce((a, b) => a + b.buy_value, 0);
    const totalMfMkt = portfolioRows.reduce((a, b) => a + b.market_value, 0);

    const bibitStockCheck = parsed.bibitReportedStocks || {};
    const bibitStockVal = parseNumberLoose(bibitStockCheck.total_market_value);
    const existingPeriodSummary = computePeriodPortfolioSummary(existingStockPortfolio, finalPeriod);
    const stockbitSavedVal = existingPeriodSummary.stockAset;
    const stockbitSymbols = existingPeriodSummary.stockHoldings.map((h) => h.symbol);

    const diff = bibitStockVal - stockbitSavedVal;
    let status = "NO_STOCKBIT_PERIOD";
    if (stockbitSavedVal > 0) {
      status = Math.abs(diff) <= 500 ? "MATCH" : "MISMATCH";
    }

    return {
      broker: "BIBIT",
      parserEngine: "AI",
      period_str: finalPeriod,
      summary: {
        total_modal: totalMfBuy,
        total_aset: totalMfMkt,
        total_unrealized_rp: totalMfMkt - totalMfBuy,
        equity_nab: totalMfMkt
      },
      crosscheck: {
        bibitReportedStockValue: bibitStockVal,
        bibitReportedSymbols: Array.isArray(bibitStockCheck.symbols)
          ? bibitStockCheck.symbols
          : [],
        stockbitSavedValue: stockbitSavedVal,
        stockbitSavedSymbols: stockbitSymbols,
        diff,
        status
      },
      portfolioRows,
      transactionRows: [],
      cashflowRows: []
    };
  }

  const rawPortfolio = Array.isArray(parsed.portfolioRows) ? parsed.portfolioRows : [];
  const summary = parsed.summary || {};

  const sumBuy = rawPortfolio
    .filter((r) => String(r.symbol).toUpperCase() !== "IDR" && !isMutualFundSymbol(r.symbol))
    .reduce((acc, r) => acc + parseNumberLoose(r.buy_value), 0);
  const sumMkt = rawPortfolio
    .filter((r) => String(r.symbol).toUpperCase() !== "IDR" && !isMutualFundSymbol(r.symbol))
    .reduce((acc, r) => acc + parseNumberLoose(r.market_value), 0);

  const totalModal = parseNumberLoose(summary.total_modal) || sumBuy;
  const totalAset = parseNumberLoose(summary.total_aset) || sumMkt;
  const totalUnrealized =
    summary.total_unrealized_rp !== undefined && summary.total_unrealized_rp !== null
      ? parseNumberLoose(summary.total_unrealized_rp)
      : totalAset - totalModal;
  const equityNab = parseNumberLoose(summary.equity_nab) || totalAset;

  const portfolioRows = rawPortfolio.map((r) => {
    const sym = String(r.symbol || "").toUpperCase().trim();
    const buyVal = parseNumberLoose(r.buy_value);
    const mktVal = parseNumberLoose(r.market_value);
    const unRp =
      r.unrealized_rp !== undefined && r.unrealized_rp !== null
        ? parseNumberLoose(r.unrealized_rp)
        : mktVal - buyVal;
    const unPct =
      r.unrealized_pct !== undefined && r.unrealized_pct !== null
        ? parseNumberLoose(r.unrealized_pct)
        : buyVal > 0
        ? Number(((unRp / buyVal) * 100).toFixed(2))
        : 0;

    return {
      period_str: finalPeriod,
      timestamp: periodTimestamp,
      symbol: sym,
      display_name: sym,
      asset_class: "STOCK",
      qty: parseNumberLoose(r.qty),
      avg_price: parseNumberLoose(r.avg_price),
      last_price: parseNumberLoose(r.last_price),
      buy_value: buyVal,
      market_value: mktVal,
      unrealized_rp: unRp,
      unrealized_pct: unPct,
      total_modal: totalModal,
      total_aset: totalAset,
      total_unrealized_rp: totalUnrealized,
      equity_nab: equityNab
    };
  });

  const transactionRows = (Array.isArray(parsed.transactionRows) ? parsed.transactionRows : []).map(
    (t) => ({
      period_str: finalPeriod,
      date_str: String(t.date_str || ""),
      category: String(t.category || "TX"),
      description: String(t.description || ""),
      amount: parseNumberLoose(t.amount)
    })
  );

  const cashflowRows = (Array.isArray(parsed.cashflowRows) ? parsed.cashflowRows : []).map((c) => {
    const ts = parseDateFlexibleToMs(c.date_str);
    return {
      period_str: finalPeriod,
      date_str: String(c.date_str || ""),
      timestamp: ts > 0 ? ts : periodTimestamp,
      category: String(c.category || "CASHFLOW").toUpperCase(),
      amount: parseNumberLoose(c.amount)
    };
  });

  return {
    broker: "STOCKBIT",
    parserEngine: "AI",
    period_str: finalPeriod,
    summary: {
      total_modal: totalModal,
      total_aset: totalAset,
      total_unrealized_rp: totalUnrealized,
      equity_nab: equityNab
    },
    crosscheck: null,
    portfolioRows,
    transactionRows,
    cashflowRows
  };
}
