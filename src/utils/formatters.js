export const BULAN_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

export const BULAN_SHORT_ID = [
  "Jan", "Feb", "Mar", "Apr", "Mei", "Jun",
  "Jul", "Agu", "Sep", "Okt", "Nov", "Des"
];

export function formatRp(val) {
  const num = Number(val) || 0;
  const rounded = Math.round(num * 100) / 100;
  const hasCents = Math.abs(rounded - Math.trunc(rounded)) > 0.001;
  const prefix = rounded < 0 ? "-Rp " : "Rp ";
  return (
    prefix +
    Math.abs(rounded).toLocaleString("id-ID", {
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: hasCents ? 2 : 0
    })
  );
}

export function formatRpWhole(val) {
  const num = Math.round(Number(val) || 0);
  const prefix = num < 0 ? "-Rp " : "Rp ";
  return prefix + Math.abs(num).toLocaleString("id-ID");
}

export function formatGroupedNumber(val, { allowEmpty = false } = {}) {
  if (val === "" || val === null || val === undefined) {
    return allowEmpty ? "" : "0";
  }
  const num = typeof val === "number" ? val : parseGroupedNumberInput(val);
  if (!Number.isFinite(num)) return allowEmpty ? "" : "0";
  const rounded = Math.round(num * 100) / 100;
  const hasCents = Math.abs(rounded - Math.trunc(rounded)) > 0.001;
  return rounded.toLocaleString("id-ID", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0
  });
}

export function parseGroupedNumberInput(rawVal) {
  if (typeof rawVal === "number") return Number.isFinite(rawVal) ? rawVal : NaN;
  const raw = String(rawVal ?? "").trim().replace(/Rp\.?\s*/gi, "").replace(/\s+/g, "");
  if (!raw || raw === "-") return NaN;

  let cleaned = raw;
  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");
  if (hasComma && hasDot) {
    cleaned =
      cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : cleaned.replace(/,/g, "");
  } else if (hasComma) {
    const parts = cleaned.split(",");
    cleaned = parts.length === 2 && parts[1].length <= 2 ? cleaned.replace(",", ".") : cleaned.replace(/,/g, "");
  } else if (hasDot) {
    const dotParts = cleaned.split(".");
    if (dotParts.length > 2 || (dotParts.length === 2 && dotParts[1].length === 3)) {
      cleaned = cleaned.replace(/\./g, "");
    }
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.max(0, n) : NaN;
}

export function formatCompactRp(val) {
  const num = Number(val) || 0;
  const abs = Math.abs(num);
  const sign = num < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(2)} M`;
  if (abs >= 1_000_000) return `${sign}Rp ${(abs / 1_000_000).toFixed(1)} jt`;
  if (abs >= 1_000) return `${sign}Rp ${(abs / 1_000).toFixed(0)} rb`;
  return formatRp(num);
}

const WIB_OFFSET_MS = 7 * 3600 * 1000;

export function buildWibMs(year, month1Based, day = 1, hour = 12, minute = 0, second = 0) {
  return Date.UTC(year, month1Based - 1, day, hour, minute, second) - WIB_OFFSET_MS;
}

export function getMonthKey(epochMs) {
  if (!epochMs || Number.isNaN(Number(epochMs))) return "Unknown";
  const d = new Date(Number(epochMs) + WIB_OFFSET_MS);
  if (Number.isNaN(d.getTime())) return "Unknown";
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function formatMonthLabel(ymKey) {
  if (!ymKey || ymKey === "all") return "Semua Periode";
  const [y, m] = String(ymKey).split("-");
  const idx = parseInt(m, 10) - 1;
  return `${BULAN_SHORT_ID[idx] || m} ${y}`;
}

export function formatMonthFullLabel(ymKey) {
  if (!ymKey || ymKey === "all") return "Semua Periode";
  const [y, m] = String(ymKey).split("-");
  const idx = parseInt(m, 10) - 1;
  return `${BULAN_ID[idx] || m} ${y}`;
}

export function formatDateShort(epochMs) {
  if (!epochMs || Number.isNaN(Number(epochMs))) return "-";
  const d = new Date(Number(epochMs));
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

/**
 * Parse ANY date value (epoch ms like 1764522000000, DD/MM/YYYY, YYYY-MM-DD, Date string)
 * into epoch milliseconds cleanly.
 */
export function parseDateFlexibleToMs(rawVal) {
  if (rawVal === null || rawVal === undefined || rawVal === "") return 0;
  if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
    if (rawVal > 100_000_000_000) return rawVal;
    if (rawVal > 100_000_000) return rawVal * 1000;
  }
  const s = String(rawVal).trim();
  if (!s) return 0;

  // Numeric string representing epoch ms (e.g. "1764522000000" from Google Sheets Date cell)
  if (/^\d{12,14}$/.test(s)) {
    return Number(s);
  }
  if (/^\d{10}$/.test(s)) {
    return Number(s) * 1000;
  }

  // DD/MM/YYYY or D/M/YYYY (with optional HH:MM) in WIB
  const dmyTime = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})/);
  if (dmyTime) {
    return buildWibMs(
      parseInt(dmyTime[3], 10),
      parseInt(dmyTime[2], 10),
      parseInt(dmyTime[1], 10),
      parseInt(dmyTime[4], 10),
      parseInt(dmyTime[5], 10),
      0
    );
  }
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) {
    return buildWibMs(
      parseInt(dmy[3], 10),
      parseInt(dmy[2], 10),
      parseInt(dmy[1], 10),
      12,
      0,
      0
    );
  }

  // YYYY-MM-DD (without explicit timezone -> 12:00 WIB)
  const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (ymd) {
    return buildWibMs(
      parseInt(ymd[1], 10),
      parseInt(ymd[2], 10),
      parseInt(ymd[3], 10),
      12,
      0,
      0
    );
  }
  const ymdLocalTime = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})/);
  if (ymdLocalTime) {
    return buildWibMs(
      parseInt(ymdLocalTime[1], 10),
      parseInt(ymdLocalTime[2], 10),
      parseInt(ymdLocalTime[3], 10),
      parseInt(ymdLocalTime[4], 10),
      parseInt(ymdLocalTime[5], 10),
      0
    );
  }

  const parsed = Date.parse(s);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Format any date string or epoch ms (e.g. 1764522000000 -> "01 Des 2025")
 */
export function formatFlexibleDateDisplay(rawVal) {
  const ms = parseDateFlexibleToMs(rawVal);
  if (ms > 0) return formatDateShort(ms);
  return String(rawVal || "-").trim() || "-";
}

/**
 * Convert any date representation into canonical "DD/MM/YYYY" key for deduplication
 */
export function toCanonicalDmy(rawVal) {
  const ms = parseDateFlexibleToMs(rawVal);
  if (ms > 0) {
    const d = new Date(ms + WIB_OFFSET_MS);
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = d.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return String(rawVal || "").trim();
}

export function toLocalDateTimeInputValue(dateObj = new Date()) {
  const ms = dateObj instanceof Date ? dateObj.getTime() : Date.now();
  return new Date(ms + WIB_OFFSET_MS).toISOString().slice(0, 16);
}

export function toIsoDateInputValue(epochMs) {
  const d = new Date((Number(epochMs) || Date.now()) + WIB_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseNumberLoose(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (val === null || val === undefined) return 0;
  let s = String(val).trim().replace(/Rp\.?\s*/gi, "").replace(/%/g, "").replace(/\s+/g, "");
  if (!s || s === "-") return 0;
  if (s.startsWith("(") && s.endsWith(")")) {
    s = "-" + s.slice(1, -1);
  }
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  if (hasComma && hasDot) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (hasComma) {
    const parts = s.split(",");
    if (parts.length === 2 && parts[1].length <= 2) {
      s = s.replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (hasDot) {
    const dotParts = s.split(".");
    if (dotParts.length > 2) {
      s = s.replace(/\./g, "");
    }
  }
  const num = Number(s);
  return Number.isFinite(num) ? num : 0;
}

export function getCategoryName(categories, catId) {
  const found = (categories || []).find((c) => Number(c._id) === Number(catId));
  return found ? found.NAME : `Kategori #${catId}`;
}

const NORMALIZED_ROW_CACHE = new WeakMap();

export function normalizeRowKeys(row) {
  if (!row || typeof row !== "object") return {};
  const cached = NORMALIZED_ROW_CACHE.get(row);
  if (cached) return cached;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[String(k || "").trim().toLowerCase()] = v;
  }
  NORMALIZED_ROW_CACHE.set(row, out);
  return out;
}

export function parseAnyPeriodToTimestamp(rawPeriod, fallbackTs = 0) {
  if (rawPeriod === null || rawPeriod === undefined || rawPeriod === "") {
    return Number(fallbackTs) || 0;
  }
  const num = Number(rawPeriod);
  if (Number.isFinite(num) && num > 100_000_000_000) {
    return num;
  }
  const str = String(rawPeriod).trim();
  const ymMatch = str.match(/^(20\d{2})[-/](\d{1,2})/);
  if (ymMatch) {
    return buildWibMs(parseInt(ymMatch[1], 10), parseInt(ymMatch[2], 10), 1, 0, 0, 0);
  }

  const months = {
    januari: 0, january: 0, jan: 0,
    februari: 1, february: 1, feb: 1,
    maret: 2, march: 2, mar: 2,
    april: 3, apr: 3,
    mei: 4, may: 4,
    juni: 5, june: 5, jun: 5,
    juli: 6, july: 6, jul: 6,
    agustus: 7, august: 7, agu: 7, aug: 7,
    september: 8, sep: 8,
    oktober: 9, october: 9, okt: 9, oct: 9,
    november: 10, nov: 10,
    desember: 11, december: 11, des: 11, dec: 11
  };
  const lower = str.toLowerCase();
  const yearMatch = lower.match(/(20\d{2})/);
  if (yearMatch) {
    const year = parseInt(yearMatch[1], 10);
    let month = 0;
    for (const [k, v] of Object.entries(months)) {
      if (lower.includes(k)) {
        month = v;
        break;
      }
    }
    return buildWibMs(year, month + 1, 1, 0, 0, 0);
  }

  return Number(fallbackTs) || 0;
}

export function getCanonicalPeriodKey(rawPeriod, fallbackTs = 0) {
  const ts = parseAnyPeriodToTimestamp(rawPeriod, fallbackTs);
  if (ts > 0) {
    const d = new Date(ts + WIB_OFFSET_MS);
    if (!Number.isNaN(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    }
  }
  return String(rawPeriod || "").trim().toLowerCase();
}

export function formatPeriodDisplay(rawPeriod) {
  if (rawPeriod === null || rawPeriod === undefined || rawPeriod === "") return "-";
  const canonical = getCanonicalPeriodKey(rawPeriod);
  if (/^20\d{2}-\d{2}$/.test(canonical)) {
    return formatMonthLabel(canonical);
  }
  return String(rawPeriod).trim();
}

const PORTFOLIO_INDEX_CACHE = new WeakMap();
const EMPTY_ARRAY_KEY = [];

function getPortfolioIndex(stockPortfolio, mutualFunds) {
  const sp = Array.isArray(stockPortfolio) ? stockPortfolio : EMPTY_ARRAY_KEY;
  const mf = Array.isArray(mutualFunds) ? mutualFunds : EMPTY_ARRAY_KEY;

  let byMf = PORTFOLIO_INDEX_CACHE.get(sp);
  if (byMf) {
    const existing = byMf.get(mf);
    if (existing) return existing;
  } else {
    byMf = new WeakMap();
    PORTFOLIO_INDEX_CACHE.set(sp, byMf);
  }

  const seenPeriods = new Map();
  const stockByPeriod = new Map();
  const mfByPeriod = new Map();
  const mfPeriodKeySet = new Set();

  for (let i = 0; i < sp.length; i++) {
    const r = normalizeRowKeys(sp[i]);
    const rawP = r.period_str ?? r.period ?? r.periode ?? "";
    const key = getCanonicalPeriodKey(rawP, Number(r.timestamp || 0));
    if (!key) continue;

    const symUpper = String(r.symbol ?? r.ticker ?? r.name ?? "").toUpperCase().trim();
    const isMfRow = String(r.asset_class || "").toUpperCase() === "MUTUAL_FUND" || isMutualFundSymbol(symUpper);
    const isLive = /\(live\)/i.test(String(rawP));
    const ts = parseAnyPeriodToTimestamp(rawP, Number(r.timestamp || 0));
    if (!seenPeriods.has(key)) {
      seenPeriods.set(key, { key, label: formatPeriodDisplay(rawP), timestamp: ts, isLive });
    } else {
      const prev = seenPeriods.get(key);
      if (ts > prev.timestamp) prev.timestamp = ts;
      if (!isLive && !isMfRow) prev.isLive = false;
    }

    let bucket = stockByPeriod.get(key);
    if (!bucket) {
      bucket = [];
      stockByPeriod.set(key, bucket);
    }
    bucket.push(r);

    if (/^20\d{2}-\d{2}$/.test(key) && isMfRow) {
      mfPeriodKeySet.add(key);
    }
  }

  for (let i = 0; i < mf.length; i++) {
    const r = normalizeRowKeys(mf[i]);
    const rawP = r.period_str ?? r.period ?? r.periode ?? "";
    const key = getCanonicalPeriodKey(rawP, Number(r.timestamp || 0));
    if (!key) continue;

    const isLive = /\(live\)/i.test(String(rawP));
    const ts = parseAnyPeriodToTimestamp(rawP, Number(r.timestamp || 0));
    if (!seenPeriods.has(key)) {
      seenPeriods.set(key, { key, label: formatPeriodDisplay(rawP), timestamp: ts, isLive });
    } else {
      const prev = seenPeriods.get(key);
      if (ts > prev.timestamp) prev.timestamp = ts;
      // Do not clobber (Live) stock status with non-live MUTUAL_FUNDS sheet rows
    }

    let bucket = mfByPeriod.get(key);
    if (!bucket) {
      bucket = [];
      mfByPeriod.set(key, bucket);
    }
    bucket.push(r);

    if (/^20\d{2}-\d{2}$/.test(key)) {
      mfPeriodKeySet.add(key);
    }
  }

  const periods = Array.from(seenPeriods.values()).sort((a, b) => a.timestamp - b.timestamp);
  const mfPeriodKeys = Array.from(mfPeriodKeySet).sort();

  const index = {
    periods,
    stockByPeriod,
    mfByPeriod,
    mfPeriodKeys,
    summaryCache: new Map()
  };
  byMf.set(mf, index);
  return index;
}

export function getUniqueStockPeriods(stockPortfolio = [], mutualFunds = []) {
  return getPortfolioIndex(stockPortfolio, mutualFunds).periods;
}

export function isMutualFundSymbol(symbol) {
  const s = String(symbol || "").toUpperCase().trim();
  return s.startsWith("RD:") || s.startsWith("MF:");
}

export function isBondSymbol(symbol) {
  const s = String(symbol || "").toUpperCase().trim();
  if (s.startsWith("OBL:") || s.startsWith("SBN:")) return true;
  return /^(FR|PBS|ORI|SR|ST|SBR)\d{2,4}(?:T\d+)?$/.test(s);
}

/**
 * Compute deduplicated portfolio summary for a single canonical month.
 * Uses O(N) pre-indexed WeakMap cache so repeated calls across charts/analytics are O(1).
 * STRICTLY deduplicates by (assetClass, symbol) so duplicate sheet rows NEVER double-count qty or value!
 */
export function computePeriodPortfolioSummary(stockPortfolio = [], periodKey, mutualFunds = []) {
  const targetCanonical = getCanonicalPeriodKey(periodKey);
  const index = getPortfolioIndex(stockPortfolio, mutualFunds);
  const cachedSummary = index.summaryCache.get(targetCanonical);
  if (cachedSummary) return cachedSummary;

  const allPeriodRows = index.stockByPeriod.get(targetCanonical) || [];
  const mfSheetRows = index.mfByPeriod.get(targetCanonical) || [];

  const dedupMap = new Map();

  allPeriodRows.forEach((r, rowIdx) => {
    const rawSym = String(r.symbol ?? r.ticker ?? r.emiten ?? r.stock_code ?? "").trim();
    const upperSym = rawSym.toUpperCase();
    if (!upperSym || upperSym === "IDR") return;

    let assetClass = "STOCK";
    if (
      String(r.asset_class || "").toUpperCase() === "MUTUAL_FUND" ||
      isMutualFundSymbol(upperSym)
    ) {
      assetClass = "MUTUAL_FUND";
    } else if (
      String(r.asset_class || "").toUpperCase() === "BOND" ||
      isBondSymbol(upperSym)
    ) {
      assetClass = "BOND";
    }

    const displaySymbol =
      assetClass === "MUTUAL_FUND" || assetClass === "BOND"
        ? rawSym.replace(/^(RD:|MF:|OBL:|SBN:)/i, "").trim()
        : upperSym;

    if (!displaySymbol || displaySymbol === "IDR") return;

    const qty = parseNumberLoose(r.qty ?? r.shares ?? r.unit ?? r.lembar ?? r.volume);
    const avgPrice = parseNumberLoose(r.avg_price ?? r.average_price ?? r.avg);
    const lastPrice = parseNumberLoose(
      r.last_price ?? r.close_price ?? r.current_price ?? r.price ?? r.last
    );
    const buyValue = parseNumberLoose(r.buy_value ?? r.invested ?? r.modal) || qty * avgPrice;
    const marketValue =
      parseNumberLoose(r.market_value ?? r.value ?? r.nilai_pasar) || qty * lastPrice;
    const unrealizedRp =
      r.unrealized_rp !== undefined && r.unrealized_rp !== ""
        ? parseNumberLoose(r.unrealized_rp)
        : marketValue - buyValue;
    const unrealizedPct =
      r.unrealized_pct !== undefined && r.unrealized_pct !== ""
        ? parseNumberLoose(r.unrealized_pct)
        : buyValue > 0
        ? (unrealizedRp / buyValue) * 100
        : 0;

    const dedupKey = `${assetClass}::${displaySymbol.toUpperCase()}`;
    const item = {
      rawSymbol: rawSym,
      symbol: displaySymbol,
      assetClass,
      qty,
      avg_price: avgPrice,
      last_price: lastPrice,
      buy_value: buyValue,
      market_value: marketValue,
      unrealized_rp: unrealizedRp,
      unrealized_pct: unrealizedPct,
      total_modal: parseNumberLoose(r.total_modal),
      total_aset: parseNumberLoose(r.total_aset),
      total_unrealized_rp: parseNumberLoose(r.total_unrealized_rp),
      equity_nab: parseNumberLoose(r.equity_nab),
      _ts: Number(r.timestamp || 0),
      _idx: rowIdx,
      _isLive: /\(live\)/i.test(String(r.period_str ?? ""))
    };

    const existing = dedupMap.get(dedupKey);
    if (!existing) {
      dedupMap.set(dedupKey, item);
    } else {
      if (existing._isLive && !item._isLive) {
        dedupMap.set(dedupKey, item);
      } else if (!existing._isLive && item._isLive) {
        // keep official SOA
      } else if (item._ts >= existing._ts) {
        dedupMap.set(dedupKey, item);
      }
    }
  });

  mfSheetRows.forEach((r, mfIdx) => {
    const name = String(r.name ?? r.fund_name ?? r.symbol ?? "").trim();
    if (!name) return;
    const dedupKey = `MUTUAL_FUND::${name.toUpperCase()}`;
    const mfTs = Number(r.timestamp || 0);
    const existing = dedupMap.get(dedupKey);
    if (existing) {
      if (!existing._fromMfSheet) return;
      if (mfTs < (existing._ts || 0)) return;
    }

    const unit = parseNumberLoose(r.unit ?? r.qty);
    const avgPrice = parseNumberLoose(r.avg_price);
    const curPrice = parseNumberLoose(r.current_price ?? r.last_price);
    const invested = parseNumberLoose(r.invested ?? r.buy_value) || unit * avgPrice;
    const mktVal = parseNumberLoose(r.market_value) || unit * curPrice;
    const unRp =
      r.unrealized_rp !== undefined && r.unrealized_rp !== ""
        ? parseNumberLoose(r.unrealized_rp)
        : mktVal - invested;
    const unPct =
      r.unrealized_pct !== undefined && r.unrealized_pct !== ""
        ? parseNumberLoose(r.unrealized_pct)
        : invested > 0
        ? (unRp / invested) * 100
        : 0;

    dedupMap.set(dedupKey, {
      rawSymbol: `RD:${name}`,
      symbol: name,
      assetClass: "MUTUAL_FUND",
      qty: unit,
      avg_price: avgPrice,
      last_price: curPrice,
      buy_value: invested,
      market_value: mktVal,
      unrealized_rp: unRp,
      unrealized_pct: unPct,
      total_modal: 0,
      total_aset: 0,
      total_unrealized_rp: 0,
      equity_nab: 0,
      _ts: mfTs,
      _idx: mfIdx,
      _fromMfSheet: true
    });
  });

  const parsedItems = Array.from(dedupMap.values());

  const stockHoldings = parsedItems
    .filter((i) => i.assetClass === "STOCK")
    .sort((a, b) => b.market_value - a.market_value);

  const bondHoldings = parsedItems
    .filter((i) => i.assetClass === "BOND")
    .sort((a, b) => b.market_value - a.market_value);

  let mfHoldings = parsedItems
    .filter((i) => i.assetClass === "MUTUAL_FUND" && (i.qty > 0 || i.market_value > 0))
    .sort((a, b) => b.market_value - a.market_value);

  const hasExplicitMfInPeriod = index.mfPeriodKeys.includes(targetCanonical);
  if (mfHoldings.length === 0 && !hasExplicitMfInPeriod && /^20\d{2}-\d{2}$/.test(targetCanonical)) {
    let latestPriorMfKey = "";
    for (let i = index.mfPeriodKeys.length - 1; i >= 0; i--) {
      const pk = index.mfPeriodKeys[i];
      if (pk < targetCanonical) {
        latestPriorMfKey = pk;
        break;
      }
    }

    if (latestPriorMfKey) {
      const cfMap = new Map();
      const priorStockRows = index.stockByPeriod.get(latestPriorMfKey) || [];
      priorStockRows.forEach((r) => {
        const rawSym = String(r.symbol ?? r.ticker ?? "").trim();
        const upperSym = rawSym.toUpperCase();
        if (String(r.asset_class || "").toUpperCase() !== "MUTUAL_FUND" && !isMutualFundSymbol(upperSym)) return;
        const displaySymbol = rawSym.replace(/^(RD:|MF:)/i, "").trim();
        if (!displaySymbol) return;
        const qty = parseNumberLoose(r.qty ?? r.unit);
        const avgPrice = parseNumberLoose(r.avg_price);
        const lastPrice = parseNumberLoose(r.last_price ?? r.current_price);
        const buyValue = parseNumberLoose(r.buy_value ?? r.invested) || qty * avgPrice;
        const marketValue = parseNumberLoose(r.market_value) || qty * lastPrice;
        const unrealizedRp = marketValue - buyValue;
        const unrealizedPct = buyValue > 0 ? (unrealizedRp / buyValue) * 100 : 0;
        cfMap.set(displaySymbol.toUpperCase(), {
          rawSymbol: rawSym,
          symbol: displaySymbol,
          assetClass: "MUTUAL_FUND",
          qty,
          avg_price: avgPrice,
          last_price: lastPrice,
          buy_value: buyValue,
          market_value: marketValue,
          unrealized_rp: unrealizedRp,
          unrealized_pct: unrealizedPct,
          total_modal: 0,
          total_aset: 0,
          total_unrealized_rp: 0,
          equity_nab: 0,
          _carriedForwardFrom: latestPriorMfKey
        });
      });
      const priorMfRows = index.mfByPeriod.get(latestPriorMfKey) || [];
      priorMfRows.forEach((r) => {
        const name = String(r.name ?? r.fund_name ?? r.symbol ?? "").trim();
        if (!name || cfMap.has(name.toUpperCase())) return;
        const unit = parseNumberLoose(r.unit ?? r.qty);
        const avgPrice = parseNumberLoose(r.avg_price);
        const curPrice = parseNumberLoose(r.current_price ?? r.last_price);
        const invested = parseNumberLoose(r.invested ?? r.buy_value) || unit * avgPrice;
        const mktVal = parseNumberLoose(r.market_value) || unit * curPrice;
        const unrealizedRp = mktVal - invested;
        const unrealizedPct = invested > 0 ? (unrealizedRp / invested) * 100 : 0;
        cfMap.set(name.toUpperCase(), {
          rawSymbol: `RD:${name}`,
          symbol: name,
          assetClass: "MUTUAL_FUND",
          qty: unit,
          avg_price: avgPrice,
          last_price: curPrice,
          buy_value: invested,
          market_value: mktVal,
          unrealized_rp: unrealizedRp,
          unrealized_pct: unrealizedPct,
          total_modal: 0,
          total_aset: 0,
          total_unrealized_rp: 0,
          equity_nab: 0,
          _carriedForwardFrom: latestPriorMfKey
        });
      });
      mfHoldings = Array.from(cfMap.values()).sort((a, b) => b.market_value - a.market_value);
    }
  }

  const holdings = [...stockHoldings, ...bondHoldings, ...mfHoldings];

  const stockModal = stockHoldings.reduce((acc, h) => acc + h.buy_value, 0);
  const stockAset = stockHoldings.reduce((acc, h) => acc + h.market_value, 0);
  const stockUnrealized = stockAset - stockModal;

  const bondModal = bondHoldings.reduce((acc, h) => acc + h.buy_value, 0);
  const bondAset = bondHoldings.reduce((acc, h) => acc + h.market_value, 0);
  const bondUnrealized = bondAset - bondModal;

  const mfModal = mfHoldings.reduce((acc, h) => acc + h.buy_value, 0);
  const mfAset = mfHoldings.reduce((acc, h) => acc + h.market_value, 0);
  const mfUnrealized = mfAset - mfModal;

  const totalModal = stockModal + bondModal + mfModal;
  const totalAset = stockAset + bondAset + mfAset;
  const defensiveAset = mfAset + bondAset;
  const totalUnrealized = totalAset - totalModal;

  const candidateNabs = stockHoldings
    .map((h) => h.equity_nab)
    .filter((v) => v > 0 && Math.abs(v - (stockAset + bondAset)) < Math.max(10_000_000, (stockAset + bondAset) * 0.35));
  const officialStockNab = candidateNabs.length ? candidateNabs[candidateNabs.length - 1] : stockAset + bondAset;
  const equityNab = officialStockNab + mfAset;

  const pctTotal = totalModal > 0 ? ((totalUnrealized / totalModal) * 100).toFixed(2) : "0.00";
  const isLivePeriod = stockHoldings.length > 0 && stockHoldings.every((h) => h._isLive);

  const summary = {
    holdings,
    stockHoldings,
    bondHoldings,
    mfHoldings,
    stockModal,
    stockAset,
    stockUnrealized,
    bondModal,
    bondAset,
    bondUnrealized,
    mfModal,
    mfAset,
    mfUnrealized,
    defensiveAset,
    totalModal,
    totalAset,
    totalUnrealized,
    equityNab,
    pctTotal,
    isLivePeriod
  };
  index.summaryCache.set(targetCanonical, summary);
  return summary;
}

export function generateTxRefNo(prefix, epochMs, type, amount, desc) {
  const datePart = toIsoDateInputValue(epochMs).replace(/-/g, "");
  const amtPart = Math.round((Number(amount) || 0) * 100);
  const cleanDesc = String(desc || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 14);
  return `${prefix}-${datePart}-${type}-${amtPart}-${cleanDesc}`;
}
