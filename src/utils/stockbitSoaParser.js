import {
  buildWibMs,
  parseNumberLoose,
  formatMonthFullLabel,
  getCanonicalPeriodKey,
  parseAnyPeriodToTimestamp
} from "./formatters.js";

export function isStockbitTaxReportText(rawText) {
  const t = String(rawText || "");
  return (
    /PT\s+STOCKBIT\s+SEKURITAS\s+DIGITAL/i.test(t) &&
    /Tax\s+Report/i.test(t) &&
    (/Dividend\s+History/i.test(t) || /Portofolio\s+per\s+31\s+Desember/i.test(t))
  );
}

export function isStockbitSoaText(rawText) {
  const t = String(rawText || "");
  if (isStockbitTaxReportText(t)) return false;
  return (
    /PT\.?\s*STOCKBIT\s+SEKURITAS\s+DIGITAL/i.test(t) ||
    (/PORTFOLIO\s+STATEMENT/i.test(t) && /Equity\s+NAB/i.test(t))
  );
}

function parseDdMmYyyyToTs(ddmmyyyy) {
  const m = String(ddmmyyyy || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return Date.now();
  return buildWibMs(parseInt(m[3], 10), parseInt(m[2], 10), parseInt(m[1], 10), 12, 0, 0);
}

function parseDdMmYyyyToYm(ddmmyyyy) {
  const m = String(ddmmyyyy || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return "";
  return `${m[3]}-${m[2]}`;
}

export function parseStockbitSoaDeterministic(rawText, periodHint = "") {
  const text = String(rawText || "");
  if (!isStockbitSoaText(text)) return null;

  const mDate = text.match(/Date[\s:]+(\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})/i);
  const endDateStr = mDate ? mDate[2] : "";
  const detectedYm = endDateStr ? parseDdMmYyyyToYm(endDateStr) : "";

  const canonicalKey = periodHint.trim()
    ? getCanonicalPeriodKey(periodHint.trim())
    : detectedYm;

  const finalPeriod = /^20\d{2}-\d{2}$/.test(canonicalKey)
    ? formatMonthFullLabel(canonicalKey)
    : periodHint.trim() || "Periode Baru";
  const periodTimestamp = parseAnyPeriodToTimestamp(finalPeriod) || Date.now();

  const getHeaderMetric = (regex) => {
    const m = text.match(regex);
    return m ? parseNumberLoose(m[1]) : 0;
  };
  const cashInvestor = getHeaderMetric(/Cash\s+Investor[\s:]+([-\d,.]+)/i);
  const cashAvail = getHeaderMetric(/(?:^|\n|\s{2})Cash[\s:]+([-\d,.]+)/i);
  const undueTrading = getHeaderMetric(/Undue\s+Trading[\s:]+([-\d,.]+)/i);
  const portfolioHeader = getHeaderMetric(/(?:^|\n|\s{2})Portfolio[\s:]+([-\d,.]+)/i);
  const equityNabHeader = getHeaderMetric(/Equity\s+NAB[\s:]+([-\d,.]+)/i);

  const parts = text.split(/PORTFOLIO\s+STATEMENT/i);
  const ledgerText = parts[0] || "";
  const rawPortText = parts[1] || "";

  const transactionRows = [];
  const cashflowRows = [];
  const seenLedgerKeys = new Set();
  let spilloverSkippedCount = 0;

  let currentTrxDate = endDateStr || "";
  const ledgerLines = ledgerText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of ledgerLines) {
    if (/^---\s*HALAMAN/i.test(line)) continue;

    const mTrxHdr = line.match(/Trx\s+on\s+(\d{2}\/\d{2}\/\d{4})/i);
    if (mTrxHdr) {
      currentTrxDate = mTrxHdr[1];
      continue;
    }

    // A) Stock Trade Line: "0002197  B: RG MPMX 200 @ 1,020.00=204,306.00"
    const mTrade = line.match(
      /(\d{6,8})\s+([BS])\s*:\s*RG\s+([A-Z]{4})\s+([\d,]+)\s*@\s*([\d,.]+)\s*[=-]\s*([\d,.]+)/i
    );
    if (mTrade) {
      const [, ref, sideChar, symbol, qtyStr, priceStr, netStr] = mTrade;
      const qty = Math.round(parseNumberLoose(qtyStr));
      const price = parseNumberLoose(priceStr);
      const netAmt = Math.round(parseNumberLoose(netStr) * 100) / 100;
      const side = sideChar.toUpperCase() === "B" ? "Beli" : "Jual";

      const tradeYm = parseDdMmYyyyToYm(currentTrxDate);
      const isPriorMonthSpillover = Boolean(
        canonicalKey && tradeYm && tradeYm !== canonicalKey
      );

      const dedupKey = `TRD-${currentTrxDate}-${ref}-${side}-${symbol}-${qty}`;
      if (!seenLedgerKeys.has(dedupKey)) {
        seenLedgerKeys.add(dedupKey);
        if (isPriorMonthSpillover) {
          spilloverSkippedCount++;
        } else {
          transactionRows.push({
            period_str: finalPeriod,
            date_str: currentTrxDate,
            category: side,
            description: `${side} saham ${symbol} — ${qty.toLocaleString("en-US")} lembar @ Rp ${price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (SOA Ref: ${ref})`,
            amount: netAmt,
            ref_no: ref,
            symbol,
            qty,
            price
          });
        }
      }
      continue;
    }

    // B) Dividend (capture ONLY "D" accrual line, skip "P" payout mirror)
    const mDiv = line.match(
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+D\s+(\d+)\s+(Dividend\s+[A-Z]{4}\s+[\d,.]+\s*@\s*[\d,.]+[^0-9]*?Tax\s*[\d.,]+%)\s+0\s+([\d,.]+)/i
    );
    if (mDiv) {
      const [, dt, ref, descBody, amtStr] = mDiv;
      const amt = parseNumberLoose(amtStr);
      const dedupKey = `DIV-${dt}-${ref}`;
      if (!seenLedgerKeys.has(dedupKey) && amt > 0) {
        seenLedgerKeys.add(dedupKey);
        transactionRows.push({
          period_str: finalPeriod,
          date_str: dt,
          category: "Dividen",
          description: `${descBody.trim()} (SOA Ref: ${ref})`,
          amount: amt,
          ref_no: ref
        });
        cashflowRows.push({
          period_str: finalPeriod,
          date_str: dt,
          timestamp: parseDdMmYyyyToTs(dt),
          category: "DIVIDEND",
          amount: amt
        });
      }
      continue;
    }

    // C) Bond Interest / Coupon (capture ONLY "D" line, skip "P" mirror)
    const mCoupon = line.match(
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+D\s+(\d+)\s+(Bond\s+Interest\s+[A-Z0-9]+\s+[\d,.]+\s*@\s*[\d,.]+.*?Tax\s*\d+%)\s+0\s+([\d,.]+)/i
    );
    if (mCoupon) {
      const [, dt, ref, descBody, amtStr] = mCoupon;
      const amt = parseNumberLoose(amtStr);
      const dedupKey = `CPN-${dt}-${ref}`;
      if (!seenLedgerKeys.has(dedupKey) && amt > 0) {
        seenLedgerKeys.add(dedupKey);
        transactionRows.push({
          period_str: finalPeriod,
          date_str: dt,
          category: "Kupon Obligasi",
          description: `${descBody.trim()} (SOA Ref: ${ref})`,
          amount: amt,
          ref_no: ref
        });
        cashflowRows.push({
          period_str: finalPeriod,
          date_str: dt,
          timestamp: parseDdMmYyyyToTs(dt),
          category: "BOND_COUPON",
          amount: amt
        });
      }
      continue;
    }

    // D) Bond Buy / Sell (capture ONLY "J" line)
    const mBondTx = line.match(
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+J\s+(\d+)\s+(BUY|SELL)\s+([A-Z0-9]+)\s+([\d,.]+)\s*@([\d.]+)%\s+([\d,.]+)\s+([\d,.]+)/i
    );
    if (mBondTx) {
      const [, dt, ref, sideWord, code, unitStr, pctStr, dbStr, crStr] = mBondTx;
      const isBuy = sideWord.toUpperCase() === "BUY";
      const amt = parseNumberLoose(isBuy ? dbStr : crStr);
      const dedupKey = `BND-${dt}-${ref}`;
      if (!seenLedgerKeys.has(dedupKey) && amt > 0) {
        seenLedgerKeys.add(dedupKey);
        transactionRows.push({
          period_str: finalPeriod,
          date_str: dt,
          category: isBuy ? "Beli Obligasi" : "Jual Obligasi",
          description: `${sideWord.toUpperCase()} ${code} ${unitStr} @ ${pctStr}% (SOA Ref: ${ref})`,
          amount: amt,
          ref_no: ref
        });
      }
      continue;
    }

    // E) Bond Redemption (capture non-P line)
    const mRedeem = line.match(
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+(?:J\s+)?(\d+)\s+(Bond\s+Redemption\s+[A-Z0-9]+\s+[\d,.]+\s*@\s*[\d.]+)\s+0\s+([\d,.]+)/i
    );
    if (mRedeem && !/\sP\s+\d+\s/.test(line)) {
      const [, dt, ref, descBody, amtStr] = mRedeem;
      const amt = parseNumberLoose(amtStr);
      const dedupKey = `RDM-${dt}-${ref}`;
      if (!seenLedgerKeys.has(dedupKey) && amt > 0) {
        seenLedgerKeys.add(dedupKey);
        transactionRows.push({
          period_str: finalPeriod,
          date_str: dt,
          category: "Redeem Obligasi",
          description: `${descBody.trim()} (SOA Ref: ${ref})`,
          amount: amt,
          ref_no: ref
        });
      }
      continue;
    }

    // F) IPO Order / Refund (M line)
    const mIpo = line.match(
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+M\s+(BELI|REFUND)\s+IPO\s+([A-Z]{4})\s+([\d,]+)\s+([\d,]+)/i
    );
    if (mIpo) {
      const [, dt, act, sym, dbStr, crStr] = mIpo;
      const isBuy = act.toUpperCase() === "BELI";
      const amt = parseNumberLoose(isBuy ? dbStr : crStr);
      const dedupKey = `IPO-${dt}-${act}-${sym}-${amt}`;
      if (!seenLedgerKeys.has(dedupKey) && amt > 0) {
        seenLedgerKeys.add(dedupKey);
        transactionRows.push({
          period_str: finalPeriod,
          date_str: dt,
          category: isBuy ? "Beli IPO" : "Refund IPO",
          description: `${act.toUpperCase()} IPO ${sym}`,
          amount: amt
        });
      }
      continue;
    }

    // G) Late Settlement / Margin Interest Penalty (Z line, exclude Estimated Interest)
    const mPen = line.match(
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+Z\s+(Interest\s+\(\d+\)[^0-9]*[\d/]+\s+upto\s+[\d/]+)\s+([\d,.]+)\s+0\b/i
    );
    if (mPen) {
      const [, dt, descBody, amtStr] = mPen;
      const amt = parseNumberLoose(amtStr);
      const dedupKey = `PEN-${dt}-${amt}`;
      if (!seenLedgerKeys.has(dedupKey) && amt > 0) {
        seenLedgerKeys.add(dedupKey);
        transactionRows.push({
          period_str: finalPeriod,
          date_str: dt,
          category: "Denda T+2",
          description: descBody.trim(),
          amount: amt
        });
      }
    }
  }

  // Portfolio Statement (Stocks + FR Bonds)
  const portSection = rawPortText.split(/This\s+statement\s+is\s+taken/i)[0] || "";
  const portNormalized = portSection.replace(/(\d,\d{3},\d{2})\s*\n\s*(\d)\b/g, "$1$2");

  const bondSplitIdx = portNormalized.search(/\bFR\s+Bonds\b/i);
  const stockSec = bondSplitIdx >= 0 ? portNormalized.slice(0, bondSplitIdx) : portNormalized;
  const bondSec = bondSplitIdx >= 0 ? portNormalized.slice(bondSplitIdx) : "";

  const portfolioRows = [];
  const seenSymbols = new Set();

  const stockRe =
    /(?:^|\n)([A-Z]{4})[ \t]+[^\n]*?(?:\n(?![A-Z]{4}[ \t])[^\n]*?){0,2}?\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)\s+([-\d,.]+)\s+([-\d.]+)(?=\s*(?:\n|$))/g;

  let ms;
  while ((ms = stockRe.exec(stockSec)) !== null) {
    const sym = ms[1].toUpperCase();
    if (sym === "IDR" || sym === "TOTA" || sym === "PRIC" || seenSymbols.has(sym)) continue;
    const qty = parseNumberLoose(ms[2]);
    const close = parseNumberLoose(ms[4]);
    if (qty <= 0 || close <= 0) continue;
    seenSymbols.add(sym);

    portfolioRows.push({
      period_str: finalPeriod,
      timestamp: periodTimestamp,
      symbol: sym,
      display_name: sym,
      asset_class: "STOCK",
      qty,
      avg_price: parseNumberLoose(ms[3]),
      last_price: close,
      buy_value: parseNumberLoose(ms[5]),
      market_value: parseNumberLoose(ms[6]),
      unrealized_rp: parseNumberLoose(ms[7]),
      unrealized_pct: parseNumberLoose(ms[8]),
      total_modal: 0,
      total_aset: 0,
      total_unrealized_rp: 0,
      equity_nab: 0
    });
  }

  const bondRe =
    /(?:^|\n)((?:FR|PBS|ORI|SR|ST|SBR)\d{2,4}(?:T\d+)?)[ \t]+(?=[A-Z]{3,})[\s\S]{0,180}?\s+([\d,.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d,.]+)\s+([\d,.]+)\s+([-\d,.]+)\s+([-\d.]+)(?=[ \t]*(?:\n|$))/g;

  let mb;
  while ((mb = bondRe.exec(bondSec)) !== null) {
    const code = mb[1].toUpperCase();
    if (seenSymbols.has(code)) continue;
    const unit = parseNumberLoose(mb[2]);
    const buyVal = parseNumberLoose(mb[5]);

    seenSymbols.add(code);
    portfolioRows.push({
      period_str: finalPeriod,
      timestamp: periodTimestamp,
      symbol: `OBL:${code}`,
      display_name: code,
      asset_class: "BOND",
      qty: unit,
      avg_price: parseNumberLoose(mb[3]),
      last_price: parseNumberLoose(mb[4]),
      buy_value: buyVal,
      market_value: parseNumberLoose(mb[6]),
      unrealized_rp: parseNumberLoose(mb[7]),
      unrealized_pct: parseNumberLoose(mb[8]),
      total_modal: 0,
      total_aset: 0,
      total_unrealized_rp: 0,
      equity_nab: 0
    });
  }

  if (portfolioRows.length === 0) return null;

  const totalModal = portfolioRows.reduce((a, b) => a + b.buy_value, 0);
  const totalAset = portfolioRows.reduce((a, b) => a + b.market_value, 0);
  const totalUnrealized = totalAset - totalModal;
  const equityNab = equityNabHeader || totalAset;

  portfolioRows.forEach((r) => {
    r.total_modal = totalModal;
    r.total_aset = totalAset;
    r.total_unrealized_rp = totalUnrealized;
    r.equity_nab = equityNab;
  });

  return {
    broker: "STOCKBIT",
    parserEngine: "Lokal Instan",
    period_str: finalPeriod,
    canonical_key: canonicalKey,
    headerMeta: {
      cashInvestor,
      cashAvail,
      undueTrading,
      portfolioHeader,
      equityNab: equityNabHeader
    },
    spilloverSkippedCount,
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

/**
 * Deterministic parser for Stockbit Annual Tax Report Saham PDFs (2024, 2025, dst.).
 * Extracts official Cash Dividend History, year-end summary, and cross-checks vs database.
 */
export function parseStockbitTaxReportDeterministic(rawText) {
  const text = String(rawText || "");
  if (!isStockbitTaxReportText(text)) return null;

  const yearM =
    text.match(/Tanggal[\s:]+31\s+Desember\s+(20\d{2})/i) ||
    text.match(/Portofolio\s+per\s+31\s+Desember\s+(20\d{2})/i) ||
    text.match(/Period[\s:]+01\/01\/(20\d{2})\s*-\s*31\/12\/\1/i);
  const taxYear = yearM ? yearM[1] : String(new Date().getFullYear() - 1);
  const canonicalKey = `${taxYear}-12`;
  const finalPeriod = `Desember ${taxYear}`;
  const periodTimestamp = parseAnyPeriodToTimestamp(finalPeriod) || Date.now();

  const reportedDivM = text.match(/D[ie]viden\s+Tunai\s+Rp\s*([\d,.]+)/i);
  const reportedDividendTotal = reportedDivM ? Math.round(parseNumberLoose(reportedDivM[1])) : 0;

  const cashDivIdx = text.search(/\bCash\s+Dividend\b/i);
  const stockDivIdx = text.search(/\bStock\s+Dividend\b/i);
  const divSection =
    cashDivIdx >= 0
      ? text.slice(cashDivIdx, stockDivIdx > cashDivIdx ? stockDivIdx : undefined)
      : text;

  const taxDividends = [];
  const transactionRows = [];
  const seenDivKeys = new Set();

  const lines = divSection
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const m = line.match(
      /^(\d{2}\/\d{2}\/\d{4})\s+([A-Z]{4})\s+([\d,]+)\s+([\d,.]+)\s+([\d,]+)\s+([\d.,]+%)\s+([\d,]+)\s+([\d,]+)$/i
    );
    if (!m) continue;
    const [, payDate, rawSym, qtyStr, dpsStr, grossStr, taxPct, taxRpStr, netStr] = m;
    const symbol = rawSym.toUpperCase();
    const qty = Math.round(parseNumberLoose(qtyStr));
    const dps = parseNumberLoose(dpsStr);
    const grossAmount = Math.round(parseNumberLoose(grossStr));
    const taxRp = Math.round(parseNumberLoose(taxRpStr));
    const netAmount = Math.round(parseNumberLoose(netStr));
    const ym = parseDdMmYyyyToYm(payDate);
    const monthPeriod = /^20\d{2}-\d{2}$/.test(ym) ? formatMonthFullLabel(ym) : finalPeriod;
    const dedupKey = `${payDate}-${symbol}-${netAmount}`;
    if (seenDivKeys.has(dedupKey) || netAmount <= 0) continue;
    seenDivKeys.add(dedupKey);

    const refNo = `TAX_${taxYear}_${payDate.replace(/\//g, "")}_${symbol}_${netAmount}`;
    const desc = `Dividend ${symbol} — ${qty.toLocaleString("en-US")} lembar @ Rp ${dps} (Tax ${taxPct}, Tax Report Ref: ${refNo})`;

    const divItem = {
      date_str: payDate,
      ts: parseDdMmYyyyToTs(payDate),
      period_str: monthPeriod,
      symbol,
      qty,
      dps,
      grossAmount,
      taxPct,
      taxRp,
      amount: netAmount,
      ref_no: refNo
    };
    taxDividends.push(divItem);

    transactionRows.push({
      period_str: monthPeriod,
      date_str: payDate,
      category: "Dividen",
      description: desc,
      amount: netAmount,
      ref_no: refNo,
      symbol,
      isTaxReportDividend: true
    });
  }

  const extractedDivTotal = taxDividends.reduce((a, b) => a + b.amount, 0);
  const totalDivOfficial = reportedDividendTotal || extractedDivTotal;

  // Optional December portfolio snapshot (informative; not overwriting existing Dec SOA)
  const portStart = text.search(/Portofolio\s+per\s+31\s+Desember/i);
  const txHistStart = text.search(/Transaction\s+History\s*-\s*Saham/i);
  const portSection =
    portStart >= 0
      ? text.slice(portStart, txHistStart > portStart ? txHistStart : undefined)
      : "";
  const portfolioRows = [];
  const portLineRe =
    /^([A-Z]{4})\s+([\d,]+)\s+([\d,.]+)\s+([\d,.]+)\s+([\d,]+)\s+([\d,]+)\s+(-?[\d,]+)\s+\(([-+\d.]+)%\)$/i;
  for (const line of portSection.split(/\r?\n/).map((l) => l.trim())) {
    const pm = line.match(portLineRe);
    if (!pm) continue;
    portfolioRows.push({
      period_str: finalPeriod,
      timestamp: periodTimestamp,
      symbol: pm[1].toUpperCase(),
      display_name: pm[1].toUpperCase(),
      asset_class: "STOCK",
      qty: Math.round(parseNumberLoose(pm[2])),
      avg_price: parseNumberLoose(pm[3]),
      last_price: parseNumberLoose(pm[4]),
      buy_value: Math.round(parseNumberLoose(pm[5])),
      market_value: Math.round(parseNumberLoose(pm[6])),
      unrealized_rp: Math.round(parseNumberLoose(pm[7])),
      unrealized_pct: parseNumberLoose(pm[8]),
      total_modal: 0,
      total_aset: 0,
      total_unrealized_rp: 0,
      equity_nab: 0
    });
  }
  const totalModal = portfolioRows.reduce((a, b) => a + b.buy_value, 0);
  const totalAset = portfolioRows.reduce((a, b) => a + b.market_value, 0);
  portfolioRows.forEach((r) => {
    r.total_modal = totalModal;
    r.total_aset = totalAset;
    r.total_unrealized_rp = totalAset - totalModal;
    r.equity_nab = totalAset;
  });

  if (!taxDividends.length && !portfolioRows.length && totalDivOfficial <= 0) return null;

  return {
    broker: "STOCKBIT_TAX_REPORT",
    isTaxReport: true,
    taxYear,
    parserEngine: "Lokal Instan (Tax Report)",
    period_str: finalPeriod,
    canonical_key: canonicalKey,
    reportedDividendTotal: totalDivOfficial,
    extractedDivTotal,
    taxDividends,
    summary: {
      total_modal: totalModal,
      total_aset: totalAset,
      total_unrealized_rp: totalAset - totalModal,
      equity_nab: totalAset
    },
    crosscheck: null,
    spilloverSkippedCount: 0,
    portfolioRows,
    transactionRows,
    cashflowRows: []
  };
}

/**
 * Compares Tax Report Cash Dividend rows against normalized DB dividends (±7 days, ±Rp 5).
 */
export function crossCheckTaxReportDividends(taxReport, existingDividends = []) {
  if (!taxReport || !Array.isArray(taxReport.taxDividends)) return null;
  const yearStr = String(taxReport.taxYear || "");
  const WEEK_MS = 7 * 86400000;

  const dbInYear = (existingDividends || []).filter((d) => {
    if (!yearStr) return true;
    if (/^\d{4}-\d{2}$/.test(d.periodKey)) return d.periodKey.startsWith(yearStr);
    return String(d.dateStr || "").endsWith(yearStr);
  });

  const usedDbIndices = new Set();
  const rows = taxReport.taxDividends.map((td) => {
    let matchedIdx = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < dbInYear.length; i++) {
      if (usedDbIndices.has(i)) continue;
      const ex = dbInYear[i];
      if (Math.abs(ex.amount - td.amount) > 5) continue;
      const symMatch = !ex.symbol || ex.symbol === td.symbol;
      if (!symMatch) continue;
      const diff = td.ts > 0 && ex.ts > 0 ? Math.abs(ex.ts - td.ts) : ex.dateStr === td.date_str ? 0 : Infinity;
      if (diff <= WEEK_MS && diff < bestDiff) {
        bestDiff = diff;
        matchedIdx = i;
      }
    }
    if (matchedIdx !== -1) usedDbIndices.add(matchedIdx);
    return {
      ...td,
      status: matchedIdx !== -1 ? "MATCHED" : "MISSING",
      matchedDb: matchedIdx !== -1 ? dbInYear[matchedIdx] : null
    };
  });

  const unmatchedInDb = dbInYear.filter((_, idx) => !usedDbIndices.has(idx));
  const dbTotalYear = dbInYear.reduce((a, b) => a + (Number(b.amount) || 0), 0);
  const officialTotal = Number(taxReport.reportedDividendTotal || taxReport.extractedDivTotal || 0);
  const missingRows = rows.filter((r) => r.status === "MISSING");
  const missingTotal = missingRows.reduce((a, b) => a + b.amount, 0);

  return {
    taxYear: yearStr,
    officialTotal,
    dbTotalYear: Math.round(dbTotalYear),
    deltaRp: Math.round(dbTotalYear - officialTotal),
    matchedCount: rows.length - missingRows.length,
    missingCount: missingRows.length,
    missingTotal: Math.round(missingTotal),
    unmatchedInDbCount: unmatchedInDb.length,
    unmatchedInDb,
    rows
  };
}
