/**
 * Deterministic Demo Dataset for exploring Personal Finance without a live Google Sheets backend.
 * Uses relative dates anchored to the current month so budget pacing, heatmap, and alerts are always realistic.
 */
export function buildDemoDataset(referenceDate = new Date()) {
  const year = referenceDate.getFullYear();
  const monthIdx = referenceDate.getMonth(); // 0-indexed
  const todayDay = Math.min(28, Math.max(12, referenceDate.getDate()));

  const mkMs = (mOffset, day, hour = 12) => {
    return Date.UTC(year, monthIdx + mOffset, Math.min(28, Math.max(1, day)), hour - 7, 15, 0);
  };

  const ymLabel = (mOffset) => {
    const d = new Date(year, monthIdx + mOffset, 1);
    const months = [
      "Januari", "Februari", "Maret", "April", "Mei", "Juni",
      "Juli", "Agustus", "September", "Oktober", "November", "Desember"
    ];
    return `${months[d.getMonth()]} ${d.getFullYear()}`;
  };

  const categories = [
    { _id: 2, NAME: "Gaji", TYPE: 1 },
    { _id: 5, NAME: "Dividen & Kupon", TYPE: 1 },
    { _id: 15, NAME: "Transportasi", TYPE: 0 },
    { _id: 21, NAME: "Hiburan & Hobi", TYPE: 0 },
    { _id: 24, NAME: "Belanja & Gadget", TYPE: 0 },
    { _id: 25, NAME: "Makan & Kopi", TYPE: 0 },
    { _id: 30, NAME: "Kesehatan & Gym", TYPE: 0 },
    { _id: 33, NAME: "Rumah / Kos", TYPE: 0 },
    { _id: 35, NAME: "Tagihan & Utilitas", TYPE: 0 },
    { _id: 37, NAME: "Pulsa & Data", TYPE: 0 },
    { _id: 38, NAME: "Pacaran & Sosial", TYPE: 0 },
    { _id: 39, NAME: "Lainnya", TYPE: 0 },
    { _id: 42, NAME: "Investasi", TYPE: 0 }
  ];

  const transactions = [
    // --- 2 MONTHS AGO ---
    { _id: 1001, date: mkMs(-2, 25), type: 1, id_category: 2, desc: "Gaji Bulanan PT Teknologi", amount: 18500000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1002, date: mkMs(-2, 2), type: 0, id_category: 33, desc: "Sewa Apartemen Bulanan", amount: 3200000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1003, date: mkMs(-2, 5), type: 0, id_category: 35, desc: "Listrik PLN & Internet Biznet", amount: 720000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1004, date: mkMs(-2, 9), type: 0, id_category: 25, desc: "Makan & Kopi Harian", amount: 1950000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1005, date: mkMs(-2, 14), type: 0, id_category: 38, desc: "Dinner Weekend & Bioskop", amount: 850000, source: "BCA CC", allocation: "PARTNER", validation_status: "VERIFIED" },
    { _id: 1006, date: mkMs(-2, 18), type: 0, id_category: 15, desc: "Bensin & Tol & Parkir", amount: 640000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1007, date: mkMs(-2, 26), type: 0, id_category: 42, desc: "Topup RDN Stockbit Rutin", amount: 4000000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },

    // --- PREVIOUS MONTH (basis for Master Consumption Cap!) ---
    { _id: 1101, date: mkMs(-1, 25), type: 1, id_category: 2, desc: "Gaji Bulanan PT Teknologi", amount: 19000000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1102, date: mkMs(-1, 12), type: 1, id_category: 5, desc: "Dividen Tunai BMRI", amount: 950000, source: "RDN Stockbit", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1103, date: mkMs(-1, 2), type: 0, id_category: 33, desc: "Sewa Apartemen Bulanan", amount: 3200000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1104, date: mkMs(-1, 5), type: 0, id_category: 35, desc: "Listrik PLN & Internet Biznet", amount: 740000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1105, date: mkMs(-1, 10), type: 0, id_category: 25, desc: "Makan & Kopi Harian", amount: 2100000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1106, date: mkMs(-1, 15), type: 0, id_category: 38, desc: "Kopi & Makan Malam", amount: 920000, source: "BCA CC", allocation: "PARTNER", validation_status: "VERIFIED" },
    { _id: 1107, date: mkMs(-1, 19), type: 0, id_category: 15, desc: "Transportasi & Grab", amount: 680000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1108, date: mkMs(-1, 22), type: 0, id_category: 30, desc: "Membership Gym Bulanan", amount: 550000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1109, date: mkMs(-1, 26), type: 0, id_category: 42, desc: "Topup RDN Stockbit & Bibit", amount: 4200000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },

    // --- CURRENT MONTH (Rich daily spread with no-spend streaks, spike, and uncategorized items) ---
    { _id: 1201, date: mkMs(0, 1, 9), type: 1, id_category: 2, desc: "Gaji & Bonus Kinerja", amount: 19500000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1202, date: mkMs(0, 1, 11), type: 0, id_category: 33, desc: "Sewa Apartemen Bulanan", amount: 3200000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1203, date: mkMs(0, 2, 10), type: 0, id_category: 35, desc: "Listrik PLN & Biznet Fiber", amount: 760000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1204, date: mkMs(0, 2, 14), type: 0, id_category: 25, desc: "Fore Coffee Oat Latte", amount: 48000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1205, date: mkMs(0, 3, 13), type: 0, id_category: 25, desc: "Fore Coffee Americano", amount: 38000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1206, date: mkMs(0, 3, 19), type: 0, id_category: 38, desc: "Sushi Tei Grand Indonesia", amount: 485000, source: "BCA CC", allocation: "PARTNER", validation_status: "VERIFIED" },
    // Days 4-5: No-spend streak!
    { _id: 1207, date: mkMs(0, 6, 12), type: 0, id_category: 25, desc: "Bakmi GM & Es Teh", amount: 92000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1208, date: mkMs(0, 6, 16), type: 0, id_category: 15, desc: "Isi Bensin Pertamax", amount: 340000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1209, date: mkMs(0, 7, 15), type: 0, id_category: 24, desc: "Mechanical Keyboard Keychron", amount: 1850000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1210, date: mkMs(0, 8, 11), type: 0, id_category: 25, desc: "Fore Coffee Matcha & Croissant", amount: 74000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1211, date: mkMs(0, 8, 20), type: 0, id_category: 38, desc: "Nonton IMAX & Makan Malam", amount: 520000, source: "BCA CC", allocation: "PARTNER", validation_status: "VERIFIED" },
    { _id: 1212, date: mkMs(0, 9, 10), type: 0, id_category: 30, desc: "Membership Gym Bulanan", amount: 550000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1213, date: mkMs(0, 9, 14), type: 0, id_category: 37, desc: "Paket Data Telkomsel Halo", amount: 165000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1214, date: mkMs(0, 10, 9), type: 0, id_category: 42, desc: "Topup RDN Stockbit (Auto Invest)", amount: 4100000, source: "RK BCA", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1215, date: mkMs(0, 10, 13), type: 0, id_category: 25, desc: "Fore Coffee & Makan Siang", amount: 112000, source: "Tunai", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1216, date: mkMs(0, 11, 18), type: 0, id_category: 25, desc: "Belanja Mingguan Ranch Market", amount: 620000, source: "BCA CC", allocation: "SELF", validation_status: "VERIFIED" },
    { _id: 1217, date: mkMs(0, Math.min(todayDay, 12), 14), type: 0, id_category: 39, desc: "QRIS Merchant Plaza Senayan", amount: 145000, source: "RK BCA", allocation: "SELF", validation_status: "PENDING" },
    { _id: 1218, date: mkMs(0, Math.min(todayDay, 12), 17), type: 0, id_category: 39, desc: "Transfer Admin Kurir Paket", amount: 65000, source: "RK BCA", allocation: "SELF", validation_status: "PENDING" }
  ];

  const monthlyBudgets = [
    { id_category: 33, category_name: "Rumah / Kos", budget_amount: 3200000, budget_group: "TETAP" },
    { id_category: 35, category_name: "Tagihan & Utilitas", budget_amount: 850000, budget_group: "TETAP" },
    { id_category: 25, category_name: "Makan & Kopi", budget_amount: 2500000, budget_group: "VARIABEL" },
    { id_category: 38, category_name: "Pacaran & Sosial", budget_amount: 1500000, budget_group: "VARIABEL" },
    { id_category: 15, category_name: "Transportasi", budget_amount: 900000, budget_group: "VARIABEL" },
    { id_category: 24, category_name: "Belanja & Gadget", budget_amount: 1500000, budget_group: "VARIABEL" }
  ];

  const pPrev2 = ymLabel(-2);
  const pPrev1 = ymLabel(-1);
  const pCurr = ymLabel(0);

  const stockPortfolio = [
    // Historical snapshot -2
    { period_str: pPrev2, symbol: "BBCA", asset_class: "STOCK", qty: 4000, avg_price: 9250, last_price: 9600, buy_value: 37000000, market_value: 38400000 },
    { period_str: pPrev2, symbol: "BMRI", asset_class: "STOCK", qty: 5000, avg_price: 6100, last_price: 6450, buy_value: 30500000, market_value: 32250000 },
    { period_str: pPrev2, symbol: "ADRO", asset_class: "STOCK", qty: 8000, avg_price: 2650, last_price: 2520, buy_value: 21200000, market_value: 20160000 },
    { period_str: pPrev2, symbol: "ASII", asset_class: "STOCK", qty: 3500, avg_price: 5100, last_price: 5250, buy_value: 17850000, market_value: 18375000 },
    // Historical snapshot -1
    { period_str: pPrev1, symbol: "BBCA", asset_class: "STOCK", qty: 4500, avg_price: 9300, last_price: 9950, buy_value: 41850000, market_value: 44775000 },
    { period_str: pPrev1, symbol: "BMRI", asset_class: "STOCK", qty: 5000, avg_price: 6100, last_price: 6700, buy_value: 30500000, market_value: 33500000 },
    { period_str: pPrev1, symbol: "ADRO", asset_class: "STOCK", qty: 8000, avg_price: 2650, last_price: 2480, buy_value: 21200000, market_value: 19840000 },
    { period_str: pPrev1, symbol: "ASII", asset_class: "STOCK", qty: 3500, avg_price: 5100, last_price: 5300, buy_value: 17850000, market_value: 18550000 },
    // Current live snapshot (BBCA intentionally > 35% to showcase Drift Alert!)
    { period_str: `${pCurr} (Live)`, symbol: "BBCA", asset_class: "STOCK", qty: 4800, avg_price: 9320, last_price: 10450, buy_value: 44736000, market_value: 50160000 },
    { period_str: `${pCurr} (Live)`, symbol: "BMRI", asset_class: "STOCK", qty: 5200, avg_price: 6120, last_price: 6950, buy_value: 31824000, market_value: 36140000 },
    { period_str: `${pCurr} (Live)`, symbol: "ADRO", asset_class: "STOCK", qty: 8000, avg_price: 2650, last_price: 2390, buy_value: 21200000, market_value: 19120000 },
    { period_str: `${pCurr} (Live)`, symbol: "ASII", asset_class: "STOCK", qty: 3600, avg_price: 5100, last_price: 5475, buy_value: 18360000, market_value: 19710000 }
  ];

  const mutualFunds = [
    { period_str: pPrev2, name: "Sucorinvest Money Market Fund", unit: 12000, avg_price: 1750, current_price: 1820, invested: 21000000, market_value: 21840000 },
    { period_str: pPrev1, name: "Sucorinvest Money Market Fund", unit: 13000, avg_price: 1755, current_price: 1835, invested: 22815000, market_value: 23855000 },
    { period_str: pCurr, name: "Sucorinvest Money Market Fund", unit: 14000, avg_price: 1760, current_price: 1850, invested: 24640000, market_value: 25900000 },
    { period_str: pCurr, name: "ABF Indonesia Bond Index", unit: 4000, avg_price: 3650, current_price: 3820, invested: 14600000, market_value: 15280000 }
  ];

  // Deterministic 35-day daily Net Worth series (mode demo simulation)
  const netWorthDaily = [];
  const demoBaseDate = new Date(year, monthIdx, todayDay, 12, 0, 0);
  let runningStock = 125_130_000;
  const mfVal = 41_180_000;
  const cashBase = 54_250_000;
  for (let i = 0; i < 34; i++) {
    const dt = new Date(demoBaseDate.getTime() - i * 86400000);
    const ymd = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(
      dt.getDate()
    ).padStart(2, "0")}`;
    const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
    const cashStep = i === 0 ? cashBase : cashBase + ((i * 195_000) % 2_400_000) - 900_000;
    netWorthDaily.push({
      date_ymd: ymd,
      total_aset_bersih: Math.round(cashStep + runningStock + mfVal),
      cash_bersih: Math.round(cashStep),
      saldo_bca: Math.round(cashStep - 5_750_000),
      cash_rdn: 9_200_000,
      tagihan_cc: 3_450_000,
      stock_aset: Math.round(runningStock),
      mf_aset: mfVal,
      bond_aset: 0,
      source: i === 0 ? "SNAPSHOT" : "BACKFILL"
    });
    if (!isWeekend) {
      const wave = ((i * 7) % 5) - 2; // subtle realistic -2..+2 step backward
      runningStock = Math.max(90_000_000, runningStock - wave * 520_000);
    }
  }
  netWorthDaily.reverse();

  return {
    categories,
    categoryRules: [],
    transactions,
    cashPosition: {
      updated_at: "Mode Demo Live",
      saldo_bca: 48500000,
      cash_rdn: 9200000,
      tagihan_cc: 3450000,
      aktual_cash: 54250000,
      keterangan: "Data Demo Interaktif"
    },
    cashAnchors: { BCA: null, RDN: null, CC: null },
    cashTransfers: [],
    monthlyBudgets,
    budgetConfig: { enabled: true, investTargetPct: 20 },
    stockPortfolio,
    mutualFunds,
    stockTransactions: [],
    stockbitCashflow: [],
    netWorthDaily,
    aiConfig: {
      configured: false,
      deepseekConfigured: false,
      nvidiaConfigured: false,
      geminiConfigured: false,
      zaiConfigured: false,
      deepseekApiUrl: "https://api.deepseek.com/chat/completions",
      deepseekModel: "deepseek-chat",
      nvidiaApiUrl: "https://integrate.api.nvidia.com/v1/chat/completions",
      nvidiaModel: "nvidia/nemotron-3-ultra-550b-a55b",
      geminiModel: "gemini-4-hydrogen",
      zaiApiUrl: "https://openrouter.ai/api/v1/chat/completions",
      zaiModel: "z-ai/glm-5.3:free",
      provider: "deepseek",
      model: "deepseek-chat",
      apiUrl: "https://api.deepseek.com/chat/completions"
    },
    contextSession: null,
    settings: { demoMode: true }
  };
}
