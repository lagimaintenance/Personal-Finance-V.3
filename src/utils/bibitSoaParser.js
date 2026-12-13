import {
  parseNumberLoose,
  computePeriodPortfolioSummary,
  formatMonthFullLabel,
  getCanonicalPeriodKey,
  parseAnyPeriodToTimestamp
} from "./formatters.js";

export function isBibitSoaText(rawText) {
  return /PT\s+BIBIT\s+TUMBUH\s+BERSAMA|Mutual\s+Fund\s*-\s*IDR|Trading\s+Balance/i.test(
    String(rawText || "")
  );
}

/**
 * Deterministic local parser for PT Bibit Tumbuh Bersama monthly SOA PDF.
 * - Extracts ONLY Mutual Fund - IDR (plus SBN/Obligasi FR if non-zero) with prefix "RD:".
 * - Explicitly ignores Stocks & Trading Balance so there is ZERO double counting with Stockbit.
 * - Extracts Bibit's reported Stocks subtotal solely for crosschecking against Stockbit!
 */
export function parseBibitSoaDeterministic(rawText, periodHint = "", existingStockPortfolio = []) {
  const text = String(rawText || "");
  if (!isBibitSoaText(text)) return null;

  const periodMatch =
    text.match(/Statement\s+of\s+Account\s+([A-Za-z]+\s+20\d{2})/i) ||
    text.match(/As\s+of\s+\d{1,2}\s+([A-Za-z]+\s+20\d{2})/i);

  const detectedRawPeriod = periodHint.trim() || (periodMatch ? periodMatch[1].trim() : "");
  const canonicalKey = getCanonicalPeriodKey(detectedRawPeriod);
  const finalPeriod =
    /^20\d{2}-\d{2}$/.test(canonicalKey)
      ? formatMonthFullLabel(canonicalKey)
      : detectedRawPeriod || "Periode Baru";
  const periodTimestamp = parseAnyPeriodToTimestamp(finalPeriod) || Date.now();

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let section = null;
  const mfRows = [];
  const sbnRows = [];
  const reportedStockSymbols = [];
  let reportedStockTotal = 0;
  let reportedStockSum = 0;

  const existingPeriodSummary = computePeriodPortfolioSummary(existingStockPortfolio, finalPeriod);
  const existingBondCodes = new Set(
    (existingPeriodSummary?.bondHoldings || []).map((b) => String(b.symbol || "").toUpperCase())
  );

  for (const line of lines) {
    if (/^Mutual\s+Fund/i.test(line) && !/%/.test(line)) {
      section = "MF";
      continue;
    }
    if (/^(?:SBN|Obligasi|Government\s+Bonds?)\b/i.test(line) && !/%/.test(line)) {
      section = "BOND";
      continue;
    }
    if (/^Stocks\b/i.test(line) && !/Rp/i.test(line) && !/%/.test(line)) {
      section = "STOCKS";
      continue;
    }
    if (/^Cash\b/i.test(line) && !/Rp/i.test(line) && !/%/.test(line)) {
      section = "OTHER";
      continue;
    }
    if (/^(Name\b|As of\b|Statement of Account|Page\s+\d+|PT BIBIT|---|bibit$)/i.test(line)) {
      continue;
    }

    if (section === "MF") {
      if (/^Total\b/i.test(line)) {
        section = null;
        continue;
      }
      // Format: <Fund Name>  <Unit>  <Avg. Price>  <Current Price>  <Invested>  <Market Value>
      const m = line.match(
        /^(.+?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)$/
      );
      if (m) {
        const name = m[1].trim();
        const qty = parseNumberLoose(m[2]);
        const avgPrice = parseNumberLoose(m[3]);
        const lastPrice = parseNumberLoose(m[4]);
        const buyVal = parseNumberLoose(m[5]);
        const mktVal = parseNumberLoose(m[6]);
        const unRp = Math.round((mktVal - buyVal) * 100) / 100;
        const unPct = buyVal > 0 ? Number(((unRp / buyVal) * 100).toFixed(2)) : 0;

        mfRows.push({
          period_str: finalPeriod,
          timestamp: periodTimestamp,
          symbol: `RD:${name}`,
          display_name: name,
          asset_class: "MUTUAL_FUND",
          qty,
          avg_price: avgPrice,
          last_price: lastPrice,
          buy_value: buyVal,
          market_value: mktVal,
          unrealized_rp: unRp,
          unrealized_pct: unPct,
          total_modal: 0,
          total_aset: 0,
          total_unrealized_rp: 0,
          equity_nab: 0
        });
      }
    } else if (section === "BOND") {
      if (/^Total\b/i.test(line)) {
        section = null;
        continue;
      }
      const mBond = line.match(
        /^((?:ORI|SR|ST|SBR|FR|PBS)[A-Z0-9-]+)\b.*?\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)$/i
      );
      if (mBond) {
        const bondCode = mBond[1].toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (!bondCode || existingBondCodes.has(bondCode)) continue;
        const qty = parseNumberLoose(mBond[2]);
        const avgPrice = parseNumberLoose(mBond[3]);
        const lastPrice = parseNumberLoose(mBond[4]);
        const buyVal = parseNumberLoose(mBond[5]);
        const mktVal = parseNumberLoose(mBond[6]);
        if (mktVal <= 0 && buyVal <= 0) continue;
        const unRp = Math.round((mktVal - buyVal) * 100) / 100;
        const unPct = buyVal > 0 ? Number(((unRp / buyVal) * 100).toFixed(2)) : 0;
        sbnRows.push({
          period_str: finalPeriod,
          timestamp: periodTimestamp,
          symbol: `OBL:${bondCode}`,
          display_name: bondCode,
          asset_class: "BOND",
          qty,
          avg_price: avgPrice,
          last_price: lastPrice,
          buy_value: buyVal,
          market_value: mktVal,
          unrealized_rp: unRp,
          unrealized_pct: unPct,
          total_modal: 0,
          total_aset: 0,
          total_unrealized_rp: 0,
          equity_nab: 0
        });
      }
    } else if (section === "STOCKS") {
      const mTot = line.match(/^Total\s+Rp\s*([\d,]+(?:\.\d+)?)/i);
      if (mTot) {
        reportedStockTotal = parseNumberLoose(mTot[1]);
        section = null;
        continue;
      }
      const mSt = line.match(
        /^([A-Z]{4})\s+([\d,]+)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)\s+([\d,]+(?:\.\d+)?)$/
      );
      if (mSt) {
        reportedStockSymbols.push(mSt[1]);
        reportedStockSum += parseNumberLoose(mSt[6]);
      }
    }
  }

  const allRows = [...mfRows, ...sbnRows];
  if (allRows.length === 0) return null;

  // Fallback to summary page Stocks value if Stocks Total line wasn't matched
  if (!reportedStockTotal) {
    reportedStockTotal = reportedStockSum;
    if (!reportedStockTotal) {
      const sumStocksMatch = text.match(/Stocks[\s\S]{0,30}?Rp\s*([\d,]+)/i);
      if (sumStocksMatch) reportedStockTotal = parseNumberLoose(sumStocksMatch[1]);
    }
  }

  const totalMfBuy = allRows.reduce((a, b) => a + b.buy_value, 0);
  const totalMfMkt = allRows.reduce((a, b) => a + b.market_value, 0);

  // Crosscheck against Stockbit stocks for the same canonical month
  const stockbitSavedVal = existingPeriodSummary.stockAset;
  const stockbitSymbols = existingPeriodSummary.stockHoldings.map((h) => h.symbol);

  const diff = reportedStockTotal - stockbitSavedVal;
  let status = "NO_STOCKBIT_PERIOD";
  if (stockbitSavedVal > 0) {
    status = Math.abs(diff) <= 500 ? "MATCH" : "MISMATCH";
  }

  return {
    broker: "BIBIT",
    parserEngine: "Lokal Instan",
    period_str: finalPeriod,
    summary: {
      total_modal: totalMfBuy,
      total_aset: totalMfMkt,
      total_unrealized_rp: totalMfMkt - totalMfBuy,
      equity_nab: totalMfMkt
    },
    crosscheck: {
      bibitReportedStockValue: reportedStockTotal,
      bibitReportedSymbols: reportedStockSymbols,
      stockbitSavedValue: stockbitSavedVal,
      stockbitSavedSymbols: stockbitSymbols,
      diff,
      status
    },
    portfolioRows: allRows,
    transactionRows: [],
    cashflowRows: []
  };
}
