import {
  parseNumberLoose,
  formatMonthFullLabel,
  getCanonicalPeriodKey,
  parseAnyPeriodToTimestamp
} from "./formatters.js";

export function isStockbitSoaText(rawText) {
  const t = String(rawText || "");
  return (
    /PT\.\s*STOCKBIT\s+SEKURITAS\s+DIGITAL/i.test(t) ||
    (/PORTFOLIO\s+STATEMENT/i.test(t) && /Equity\s+NAB/i.test(t))
  );
}

function parseDdMmYyyyToTs(ddmmyyyy) {
  const m = String(ddmmyyyy || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return Date.now();
  return new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10), 12, 0, 0).getTime();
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
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+D\s+(\d+)\s+(Dividend\s+[A-Z]{4}\s+[\d,]+\s*@\s*[\d,.]+[^0-9]*?Tax\s*\d+%)\s+0\s+([\d,]+)/i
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
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+D\s+(\d+)\s+(Bond\s+Interest\s+[A-Z0-9]+\s+[\d,]+\s*@\s*[\d,.]+.*?Tax\s*\d+%)\s+0\s+([\d,]+)/i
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
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+J\s+(\d+)\s+(BUY|SELL)\s+([A-Z0-9]+)\s+([\d,]+)\s*@([\d.]+)%\s+([\d,]+)\s+([\d,]+)/i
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
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+(?:J\s+)?(\d+)\s+(Bond\s+Redemption\s+[A-Z0-9]+\s+[\d,]+\s*@\s*[\d.]+)\s+0\s+([\d,]+)/i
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
      /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+Z\s+(Interest\s+\(\d+\)[^0-9]*[\d/]+\s+upto\s+[\d/]+)\s+([\d,]+)\s+0\b/i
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
    /(?:^|\n)([A-Z]{4})[ \t]+[^\n]*?(?:\n(?![A-Z]{4}[ \t])[^\n]*?){0,2}?\s+([\d,]+)\s+([\d,.]+)\s+([\d,.]+)\s+([\d,]+)\s+([\d,]+)\s+([-\d,]+)\s+([-\d.]+)(?=\s*(?:\n|$))/g;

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
    /(?:^|\n)((?:FR|PBS|ORI|SR|ST|SBR)\d{2,4})[ \t]+(?=[A-Z]{3,})[\s\S]{0,180}?\s+([\d,]+)\s+([\d.]+)\s+([\d.]+)\s+([\d,]+)\s+([\d,]+)\s+([-\d,]+)\s+([-\d.]+)(?=[ \t]*(?:\n|$))/g;

  let mb;
  while ((mb = bondRe.exec(bondSec)) !== null) {
    const code = mb[1].toUpperCase();
    if (seenSymbols.has(code)) continue;
    let unit = parseNumberLoose(mb[2]);
    const buyVal = parseNumberLoose(mb[5]);
    if (unit > 0 && buyVal > 0 && buyVal / unit > 5) unit = unit * 10;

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
