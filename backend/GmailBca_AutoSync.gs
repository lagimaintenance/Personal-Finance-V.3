/**
 * GmailBca_AutoSync.gs (v3.0 — Unified Rifqi & Laura, Single-Truth Anchor Architecture)
 * Gabungan Script 1 (myBCA + Tarik Tunai Cardless) + Script 2 (Kartu Kredit BCA Notification)
 *
 * Arsitektur v3.0:
 * 1. Membaca owner_name, bca_account_no, dan rdn_account_no otomatis dari tab SETTINGS (nol fork Rifqi/Laura).
 * 2. Murni mencatat mutasi ke TRANSACT & pelunasan CC ke CASH_TRANSFERS — TIDAK menulis ulang saldo
 *    berjalan ke CASH_POSITION (Single Source of Truth: CASH_ANCHORS + mutasi setelahnya).
 * 3. Kategorisasi forward-only via CATEGORY_RULES + guardrail anti nama pribadi dinamis + auto-tag Mode Jalan.
 */

const CONFIG_MYBCA = {
  SPREADSHEET_ID: '',
  GMAIL_QUERY: 'from:bca@bca.co.id (subject:"Internet Transaction Journal" OR subject:"Cash Withdrawal Successful") newer_than:7d',
  BIBIT_VA_PREFIX: '33339',
  RECORD_INTERNAL_POCKET: false,
  DEFAULT_FX_RATES: {
    IDR: 1, HKD: 2310, USD: 16775, SGD: 12450, MYR: 3750, THB: 485,
    EUR: 18100, JPY: 112, AUD: 10900, GBP: 21200, CNY: 2320, KRW: 12.2
  }
};

const CONFIG_CC = {
  GMAIL_QUERY: 'from:kartukreditbca@bca.co.id (subject:"Credit Card Transaction Notification" OR subject:"Credit Card Reversal/Void Transaction Notification" OR subject:"Reversal/Void") newer_than:7d',
  IGNORE_ZERO_AMOUNT_AUTH: true
};

// ==================== SCRIPT 1: myBCA EMAIL SYNC ====================
function syncMyBcaEmails() { withLock_(syncMyBcaEmailsCore_); }

function syncMyBcaEmailsCore_() {
  const ss = getBcaTargetSpreadsheet_();
  ensureExtendedTransactSchema_(ss);
  const acct = getBcaOwnerSettings_(ss);

  const transactSheet = ss.getSheetByName('TRANSACT');
  const logSheet = ensureBcaEmailLogSheet_(ss);
  const rules = loadCategoryRules_(ss, acct);
  const existingState = loadExistingState_(transactSheet, logSheet);

  const threads = GmailApp.search(CONFIG_MYBCA.GMAIL_QUERY, 0, 100);
  const newTransactRows = [];
  const newLogRows = [];
  let nextTxId = existingState.maxTxId + 1;

  const messages = [];
  threads.forEach(t => t.getMessages().forEach(m => messages.push(m)));
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  for (const msg of messages) {
    const msgId = msg.getId();
    if (existingState.loggedMsgIds.has(msgId)) continue;
    try {
      const importedAt = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'dd/MM/yyyy');
      const fields = extractHtmlAndTextFields_(msg);
      const bodyText = msg.getPlainBody() || '';

      const subjMyBca = String(msg.getSubject() || '');
      const statusRaw = (fields['Status'] || fields['Transaction Status'] || '').trim();
      const status = statusRaw.toLowerCase();
      const isFailedMyBca =
        (status && status !== 'successful' && status !== 'berhasil' && status !== 'lunas' && status !== 'sukses') ||
        /\b(failed|gagal|unsuccessful|reversal\s*\/?\s*void|void\s*\/?\s*reversal)\b/i.test(subjMyBca);
      if (isFailedMyBca) {
        newLogRows.push([msgId, '', '', `skipped (status: ${statusRaw || subjMyBca || 'not successful'})`, '', importedAt]);
        existingState.loggedMsgIds.add(msgId);
        continue;
      }

      const txTypeLabel = (fields['Transaction Type'] || fields['Transfer Type'] || '').trim();
      const txTypeLower = txTypeLabel.toLowerCase();
      const billerLower = (fields['Company/Product Name'] || fields['Biller'] || fields['To Account Name'] || '').toLowerCase();
      const baseRefNo = (fields['Reference No.'] || fields['Reference No'] || `MYBCA_${msgId}`).trim();
      const txDateMs = parseBcaDateTime_(fields['Transaction Date'] || fields['Date/Time'], msg.getDate());

      extractAndCacheExchangeRate_(fields, bodyText);

      // Pelunasan Kartu Kredit BCA -> dicatat ke CASH_TRANSFERS (bukan TRANSACT) agar saldo BCA & CC otomatis sinkron tanpa double pengeluaran
      if (
        txTypeLower.includes('credit card') ||
        txTypeLower.includes('kartu kredit') ||
        billerLower.includes('kartu kredit') ||
        billerLower.includes('bca card') ||
        (txTypeLower.includes('paylater') && fields['Card No. / Customer No.'])
      ) {
        const paidIdr = (parseMoneyToIdr_(fields['Total Payment'] || fields['Amount'] || '') || {}).amountIdr || 0;
        if (paidIdr > 0) {
          recordCcPaymentTransferBca_(ss, txDateMs, paidIdr, baseRefNo, txTypeLabel || 'Pelunasan Kartu Kredit BCA');
          newLogRows.push([
            msgId,
            baseRefNo,
            '',
            `skipped (cc_bill_payment: Rp${paidIdr.toLocaleString('id-ID')})`,
            paidIdr,
            importedAt
          ]);
          existingState.loggedMsgIds.add(msgId);
        } else {
          recordMsgError_(
            existingState,
            newLogRows,
            msgId,
            new Error(`cc_bill_payment needs_review/unparseable amount (${baseRefNo})`)
          );
        }
        continue;
      }

      const beneficiaryAcc = (
        fields['Beneficiary Account'] ||
        fields['Beneficiary Account No.'] ||
        fields['Beneficiary Account No'] ||
        fields['To Account'] ||
        fields['Destination Account'] ||
        fields['Parent Account'] ||
        ''
      ).replace(/\D/g, '');

      const vaNo = (
        fields['BCA Virtual Account No.'] ||
        fields['BCA Virtual Account No'] ||
        fields['Virtual Account No.'] ||
        fields['Virtual Account No'] ||
        ''
      ).replace(/\D/g, '');

      const isRdnStockbitAcc = Boolean(
        acct.rdnAccountNo &&
        ((beneficiaryAcc && beneficiaryAcc === acct.rdnAccountNo) || bodyText.indexOf(acct.rdnAccountNo) !== -1)
      );

      const companyProduct = String(fields['Company/Product Name'] || fields['Product'] || '').trim();
      const bibitContextStr = `${companyProduct} ${fields['Payment to'] || ''} ${fields['Merchant Name'] || ''} ${fields['Description'] || ''}`;
      const isBibitTopup =
        !isRdnStockbitAcc &&
        (
          /\bbibit(?:\.id)?\b/i.test(bibitContextStr) ||
          (vaNo && vaNo.indexOf(CONFIG_MYBCA.BIBIT_VA_PREFIX) === 0 && /midtrans|bibit/i.test(`${companyProduct} ${bodyText}`))
        );

      const isCardlessWithdrawal =
        /cardless|withdraw\s+cash|tarik\s+tunai/i.test(`${txTypeLabel} ${msg.getSubject() || ''}`);

      const matchesOwnBca = Boolean(
        beneficiaryAcc && (
          (acct.bcaAccountExact && beneficiaryAcc === acct.bcaAccountExact) ||
          (acct.bcaPrefix && acct.bcaSuffix && beneficiaryAcc.startsWith(acct.bcaPrefix) && beneficiaryAcc.endsWith(acct.bcaSuffix))
        )
      );
      const isInternalPocket =
        !isRdnStockbitAcc &&
        (
          /forex pockets?/i.test(txTypeLabel) ||
          (matchesOwnBca && isOwnerNameMatchBca_(fields['Beneficiary Name'] || '', acct))
        );

      if (isInternalPocket && !CONFIG_MYBCA.RECORD_INTERNAL_POCKET) {
        newLogRows.push([
          msgId,
          baseRefNo,
          '',
          'skipped (internal_forex_pocket_transfer)',
          '',
          importedAt
        ]);
        existingState.loggedMsgIds.add(msgId);
        continue;
      }

      const parsedItems = buildMyBcaLineItems_(fields, bodyText, txTypeLabel, baseRefNo, {
        isRdnStockbitAcc,
        isBibitTopup,
        isCardlessWithdrawal
      });
      if (!parsedItems.length) {
        newLogRows.push([msgId, baseRefNo, '', 'skipped (unparseable amount)', '', importedAt]);
        existingState.loggedMsgIds.add(msgId);
        continue;
      }

      const paidByCard = /\bKKI\b|kartu kredit|credit card/i.test(fields['Source of Fund'] || '');
      const rdnContextStr = [
        fields['Beneficiary Name'] || '',
        fields['Beneficiary Bank'] || '',
        fields['Payment to'] || '',
        fields['Merchant Name'] || '',
        companyProduct,
        fields['Remark'] || '',
        fields['Description'] || '',
        txTypeLabel
      ].join(' ');

      for (const item of parsedItems) {
        if (existingState.loggedRefNos.has(item.refNo)) {
          newLogRows.push([msgId, item.refNo, '', `skipped (duplicate ref_no: ${item.desc})`, item.amountIdr, importedAt]);
          continue;
        }

        const fuzzyDupId = findFuzzyDuplicateInTransact_(existingState.recentTransacts, {
          dateMs: txDateMs,
          amount: item.amountIdr,
          type: item.flowType,
          desc: item.desc,
          family: 'MYBCA'
        }, existingState.claimedTxIds);

        if (fuzzyDupId !== null) {
          newLogRows.push([
            msgId,
            item.refNo,
            fuzzyDupId,
            `skipped (duplicate_in_transact #${fuzzyDupId}: ${item.desc})`,
            item.amountIdr,
            importedAt
          ]);
          existingState.loggedRefNos.add(item.refNo);
          existingState.claimedTxIds.add(fuzzyDupId);
          continue;
        }

        const catId = classifyTransaction_(item.desc, item.flowType, rules, acct);
        const allocTag = resolveAutoAllocationBca_(txDateMs, item.flowType, catId, item.desc);
        const txId = nextTxId++;

        newTransactRows.push([
          txId,
          catId,
          item.desc,
          item.flowType,
          txDateMs,
          item.amountIdr,
          paidByCard ? 'credit_card' : 'normal',
          'UNVERIFIED',
          item.forexInfo,
          item.refNo,
          allocTag
        ]);

        newLogRows.push([msgId, item.refNo, txId, item.desc, item.amountIdr, importedAt]);

        existingState.loggedRefNos.add(item.refNo);
        existingState.recentTransacts.push({
          _id: txId,
          date: txDateMs,
          amount: item.amountIdr,
          type: item.flowType,
          desc: item.desc,
          refNo: item.refNo
        });

      }

      existingState.loggedMsgIds.add(msgId);
    } catch (err) {
      recordMsgError_(existingState, newLogRows, msgId, err);
    }
  }

  if (newTransactRows.length > 0) {
    transactSheet
      .getRange(transactSheet.getLastRow() + 1, 1, newTransactRows.length, 11)
      .setValues(newTransactRows);
  }

  if (newLogRows.length > 0) {
    logSheet
      .getRange(logSheet.getLastRow() + 1, 1, newLogRows.length, 6)
      .setValues(newLogRows);
  }
}

function buildMyBcaLineItems_(fields, bodyText, txTypeLabel, baseRefNo, flags = {}) {
  const items = [];
  const rawMerchant =
    fields['Payment to'] ||
    fields['Merchant Name'] ||
    fields['Merchant'] ||
    fields['Beneficiary Name'] ||
    fields['Company/Product Name'] ||
    fields['Product'] ||
    fields['Biller'] ||
    txTypeLabel;

  let cleanDescBase = cleanBankDescription_(rawMerchant);
  if (flags.isRdnStockbitAcc) {
    cleanDescBase = 'deposit rdn stockbit';
  } else if (flags.isBibitTopup) {
    cleanDescBase = 'topup bibit.id';
  } else if (flags.isCardlessWithdrawal) {
    const atmCode = String(fields['ATM Code'] || '').trim();
    cleanDescBase = atmCode ? `tarikan atm (${atmCode})` : 'tarikan atm';
  }
  const flowType = 0;

  const feeParsed = parseMoneyToIdr_(fields['Admin Fee'] || fields['Transaction Fee'] || fields['Fee'] || '');

  const rawAmountStr =
    fields['Total Payment'] ||
    fields['Bill Total'] ||
    fields['Transfer Amount'] ||
    fields['Amount'] ||
    fields['Total Forex Pockets Conversion'] ||
    fields['Nominal'] ||
    '';

  const primary = parseMoneyToIdr_(rawAmountStr, fields, bodyText);
  if (!primary || primary.amountIdr <= 0) return [];

  let principalIdr = primary.amountIdr;
  if (fields['Total Payment'] && feeParsed && feeParsed.amountIdr > 0 && principalIdr > feeParsed.amountIdr) {
    principalIdr -= feeParsed.amountIdr;
  }

  const descWithForex = primary.currency !== 'IDR'
    ? `${cleanDescBase} (${primary.currency} ${primary.originalAmount.toFixed(2)})`
    : cleanDescBase;

  items.push({
    refNo: feeParsed && feeParsed.amountIdr > 0 ? `${baseRefNo}_PRINCIPAL` : baseRefNo,
    desc: descWithForex,
    flowType: flowType,
    amountIdr: principalIdr,
    forexInfo: primary.forexInfo,
    isFee: false
  });

  if (feeParsed && feeParsed.amountIdr > 0) {
    items.push({
      refNo: `${baseRefNo}_FEE`,
      desc: `biaya transfer ${cleanDescBase}`.trim(),
      flowType: 0,
      amountIdr: feeParsed.amountIdr,
      forexInfo: '-',
      isFee: true
    });
  }

  return items;
}

function extractCurrencyTokens_(str) {
  const s = String(str || '')
    .replace(/\|/g, ' ')
    .replace(/(\d)\s+([.,])\s*(\d)/g, '$1$2$3')
    .replace(/(\d)([.,])\s+(\d)/g, '$1$2$3')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return [];

  const tokens = [];
  const usedRanges = [];
  const markUsed = (start, end) => usedRanges.push([start, end]);
  const isUsed = (start, end) => usedRanges.some(([a, b]) => start < b && end > a);

  // 1) Currency BEFORE number: "USD 5,30", "USD5.3", "Rp 50.000", "IDR: 88,907"
  const ccyFirstRe = /(?:^|[^A-Za-z])(RP|IDR|USD|HKD|SGD|EUR|JPY|MYR|THB|AUD|GBP|CNY|KRW|TWD)\s*:?\s*([0-9][0-9.,]*)/gi;
  let m;
  while ((m = ccyFirstRe.exec(s)) !== null) {
    const rawCcy = m[1].toUpperCase();
    const currency = rawCcy === 'RP' ? 'IDR' : rawCcy;
    const matchStart = m.index + m[0].indexOf(m[1]);
    const matchEnd = m.index + m[0].length;
    const val = parseLocalizedNumber_(m[2], currency);
    if (isFinite(val) && val > 0) {
      tokens.push({ currency, val, rawNum: m[2], index: matchStart });
      markUsed(matchStart, matchEnd);
    }
  }

  // 2) Number BEFORE currency: "5,3 USD", "5.30 USD", "5,30USD"
  const numFirstRe = /([0-9][0-9.,]*)\s*(RP|IDR|USD|HKD|SGD|EUR|JPY|MYR|THB|AUD|GBP|CNY|KRW|TWD)(?![A-Za-z])/gi;
  while ((m = numFirstRe.exec(s)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (isUsed(start, end)) continue;
    const rawCcy = m[2].toUpperCase();
    const currency = rawCcy === 'RP' ? 'IDR' : rawCcy;
    const val = parseLocalizedNumber_(m[1], currency);
    if (isFinite(val) && val > 0) {
      tokens.push({ currency, val, rawNum: m[1], index: start });
      markUsed(start, end);
    }
  }

  tokens.sort((a, b) => a.index - b.index);
  return tokens;
}

function parseMoneyToIdr_(rawStr, fields = {}, bodyText = '') {
  if (!rawStr) return null;
  const normalized = String(rawStr)
    .replace(/\|/g, ' ')
    .replace(/(\d)\s+([.,])\s*(\d)/g, '$1$2$3')
    .replace(/(\d)([.,])\s+(\d)/g, '$1$2$3')
    .replace(/\s+/g, ' ')
    .trim();

  const tokens = extractCurrencyTokens_(normalized);
  let currency = 'IDR';
  let numericVal = NaN;
  let idrFromRaw = 0;

  if (tokens.length > 0) {
    const foreignTok = tokens.find(t => t.currency !== 'IDR');
    const idrTok = tokens.find(t => t.currency === 'IDR');
    if (foreignTok) {
      currency = foreignTok.currency;
      numericVal = foreignTok.val;
      if (idrTok) idrFromRaw = Math.round(idrTok.val);
    } else {
      currency = 'IDR';
      numericVal = tokens[0].val;
    }
  } else {
    const numMatch = normalized.match(/([0-9][0-9.,]*)/);
    if (!numMatch) return null;
    numericVal = parseLocalizedNumber_(numMatch[1], 'IDR');
  }

  if (isNaN(numericVal) || numericVal <= 0) return null;

  if (currency === 'IDR') {
    return { currency: 'IDR', originalAmount: numericVal, amountIdr: Math.round(numericVal), forexInfo: '-' };
  }

  const fieldIdrCandidate =
    fields['Amount in IDR'] ||
    fields['Equivalent Amount'] ||
    fields['Nominal IDR'] ||
    fields['Debit Amount'] ||
    '';
  const fieldIdrTokens = fieldIdrCandidate ? extractCurrencyTokens_(fieldIdrCandidate) : [];
  const fieldIdrVal = (fieldIdrTokens.find(t => t.currency === 'IDR') || {}).val || 0;

  const explicitIdrMatch = !idrFromRaw && !fieldIdrVal
    ? String(bodyText || '').match(
        /(?:Equivalent(?:\s+to)?|Total\s+Payment|Amount\s+in\s+IDR|Nominal\s+IDR|equals\s+to)\s*:?\s*(?:IDR|Rp)\s*([0-9][0-9.,]*)/i
      )
    : null;
  const rateInfo = extractAndCacheExchangeRate_(fields, bodyText, currency);

  let amountIdr = idrFromRaw || Math.round(fieldIdrVal) || 0;
  let usedRate = rateInfo.rate;

  if (amountIdr > 0) {
    if (!usedRate && numericVal > 0) usedRate = +(amountIdr / numericVal).toFixed(2);
  } else if (explicitIdrMatch) {
    amountIdr = Math.round(parseLocalizedNumber_(explicitIdrMatch[1], 'IDR'));
    if (!usedRate && numericVal > 0) usedRate = +(amountIdr / numericVal).toFixed(2);
  } else {
    if (!usedRate) usedRate = getFxRateToIdr_(currency);
    amountIdr = Math.round(numericVal * usedRate);
  }

  return {
    currency: currency,
    originalAmount: numericVal,
    amountIdr: amountIdr,
    forexInfo: `${currency} ${numericVal.toFixed(2)} @ ${usedRate}`
  };
}

function extractAndCacheExchangeRate_(fields, bodyText, fallbackCcy = '') {
  const rateSource = (fields['Exchange Rate'] || fields['Kurs'] || fields['Forex Pockets Details'] || bodyText || '');
  const m =
    rateSource.match(/\b([A-Z]{3})\s*1(?:[.,]00)?\s*=\s*(?:IDR|Rp)\s*([0-9][0-9.,]*)/i) ||
    rateSource.match(/\b1(?:[.,]00)?\s*([A-Z]{3})\s*=\s*(?:IDR|Rp)\s*([0-9][0-9.,]*)/i);
  if (m) {
    const ccy = m[1].toUpperCase();
    const rate = parseLocalizedNumber_(m[2], 'IDR');
    if (rate > 100) {
      const props = PropertiesService.getScriptProperties();
      props.setProperty(`FX_RATE_${ccy}`, String(rate));
      props.setProperty(`FX_RATE_${ccy}_TS`, String(Date.now()));
      return { currency: ccy, rate: rate };
    }
  }
  if (fallbackCcy) {
    const props = PropertiesService.getScriptProperties();
    const cached = Number(props.getProperty(`FX_RATE_${fallbackCcy}`));
    const cachedTs = Number(props.getProperty(`FX_RATE_${fallbackCcy}_TS`)) || 0;
    // Reuse email-extracted rate only if reasonably fresh (<= 24 hours)
    if (cached > 0 && cachedTs > 0 && Date.now() - cachedTs < 24 * 3600 * 1000) {
      return { currency: fallbackCcy, rate: cached };
    }
  }
  return { currency: fallbackCcy, rate: 0 };
}

function getFxRateToIdr_(currency) {
  const props = PropertiesService.getScriptProperties();
  const cached = Number(props.getProperty(`FX_RATE_${currency}`));
  const cachedTs = Number(props.getProperty(`FX_RATE_${currency}_TS`)) || 0;
  // Refresh live FX rate every 12 hours instead of pinning a stale cached rate forever
  if (cached > 0 && cachedTs > 0 && Date.now() - cachedTs < 12 * 3600 * 1000) {
    return cached;
  }

  try {
    const res = UrlFetchApp.fetch(`https://open.er-api.com/v6/latest/${currency}`, { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      const json = JSON.parse(res.getContentText());
      const liveRate = json && json.rates && Number(json.rates.IDR);
      if (liveRate > 0) {
        props.setProperty(`FX_RATE_${currency}`, String(liveRate));
        props.setProperty(`FX_RATE_${currency}_TS`, String(Date.now()));
        return liveRate;
      }
    }
  } catch (e) {}
  return cached > 0 ? cached : (CONFIG_MYBCA.DEFAULT_FX_RATES[currency] || 1);
}

// ==================== SCRIPT 2: BCA CREDIT CARD EMAIL SYNC ====================
function syncBcaCreditCardEmails() { withLock_(syncBcaCreditCardEmailsCore_); }

function syncBcaCreditCardEmailsCore_() {
  const ss = getBcaTargetSpreadsheet_();
  ensureExtendedTransactSchema_(ss);
  const acct = getBcaOwnerSettings_(ss);

  const transactSheet = ss.getSheetByName('TRANSACT');
  const logSheet = ensureBcaEmailLogSheet_(ss);
  const rules = loadCategoryRules_(ss, acct);
  const existingState = loadExistingState_(transactSheet, logSheet);

  const threads = GmailApp.search(CONFIG_CC.GMAIL_QUERY, 0, 100);
  const newTransactRows = [];
  const newLogRows = [];
  const voidIdsToDeleteFromSheet = new Set();
  let nextTxId = existingState.maxTxId + 1;

  const messages = [];
  threads.forEach(t => t.getMessages().forEach(m => messages.push(m)));
  messages.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  for (const msg of messages) {
    const msgId = msg.getId();
    if (existingState.loggedMsgIds.has(msgId)) continue;
    try {
      const importedAt = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'dd/MM/yyyy');
      const fields = extractHtmlAndTextFields_(msg);
      const bodyText = msg.getPlainBody() || '';
      const subjectStr = String(msg.getSubject() || '');

      const cardNo = (fields['Nomor Kartu'] || fields['Card Number'] || '').trim();
      const cardLast4 = cardNo.slice(-4) || 'CC';
      const rawMerchant = (fields['Merchant / ATM'] || fields['Merchant/ATM'] || fields['Merchant'] || '').trim();
      const jenisTx = (fields['Jenis Transaksi'] || fields['Transaction Type'] || '').trim();
      const rawTanggal = (fields['Pada Tanggal'] || fields['Transaction Date'] || fields['Date / Time'] || '').trim();
      const rawSejumlah = (fields['Sejumlah'] || fields['Amount'] || fields['Total Amount'] || '').trim();

      if (!rawMerchant || !rawSejumlah) {
        newLogRows.push([msgId, '', '', 'skipped (cc unparseable fields)', '', importedAt]);
        existingState.loggedMsgIds.add(msgId);
        continue;
      }

      // Guardrail Actual-Expense: lewati notifikasi cicilan / reversal konversi cicilan jika muncul di email
      const checkCcSystem = `${jenisTx} ${rawMerchant}`.toUpperCase();
      if (
        /\b(REVERSAL\s+CICILAN|KONVERSI\s+CICILAN|UBAH\s+CICILAN|PEMBATALAN\s+CICILAN|CICILAN\s+BCA\s+KE)\b/.test(checkCcSystem) &&
        !/^(BIAYA|BUNGA)\b/.test(rawMerchant.toUpperCase())
      ) {
        newLogRows.push([msgId, '', '', `skipped (cc_installment_or_reversal: ${rawMerchant})`, '', importedAt]);
        existingState.loggedMsgIds.add(msgId);
        continue;
      }

      const parsedAmount = parseMoneyToIdr_(rawSejumlah, fields, bodyText);
      if (!parsedAmount || (CONFIG_CC.IGNORE_ZERO_AMOUNT_AUTH && parsedAmount.amountIdr <= 0)) {
        newLogRows.push([msgId, '', '', `skipped (cc zero/invalid amount: ${rawSejumlah})`, 0, importedAt]);
        existingState.loggedMsgIds.add(msgId);
        continue;
      }

      const txDateMs = parseIndoCcDateTime_(rawTanggal, msg.getDate());
      const cleanMerchant = cleanBankDescription_(rawMerchant);
      const descFinal = parsedAmount.currency !== 'IDR'
        ? `${cleanMerchant} (${parsedAmount.currency} ${parsedAmount.originalAmount.toFixed(2)})`
        : cleanMerchant;

      const dateStamp = Utilities.formatDate(new Date(txDateMs), 'Asia/Jakarta', 'yyyyMMddHHmmss');
      const merchantSlug = cleanMerchant.replace(/[^a-z0-9]/gi, '').slice(0, 16).toUpperCase();
      const syntheticRefNo = `CC_${cardLast4}_${dateStamp}_${parsedAmount.amountIdr}_${merchantSlug}`;

      // Guardrail Transaksi Gagal / Reversal / Void (email "Credit Card Reversal/Void Transaction Notification"):
      // Jangan catat ke pengeluaran atau pemasukan, dan batalkan baris UNVERIFIED yang sepadan jika sempat tercatat.
      if (isBcaCcVoidReversalNotification_(subjectStr, bodyText, jenisTx, rawMerchant)) {
        let cancelledNote = `skipped (cc_failed_void: ${descFinal})`;
        let matchedTxId = '';

        const pendingIdx = findMatchingPendingVoidIndex_(newTransactRows, {
          dateMs: txDateMs,
          amountIdr: parsedAmount.amountIdr,
          desc: descFinal,
          cardLast4
        });

        if (pendingIdx !== -1) {
          newTransactRows.splice(pendingIdx, 1);
          cancelledNote = `skipped (cc_failed_void cancelled pending: ${descFinal})`;
        } else {
          const existingTarget = findMatchingVoidTarget_(existingState.recentTransacts, {
            dateMs: txDateMs,
            amountIdr: parsedAmount.amountIdr,
            desc: descFinal,
            cardLast4
          }, existingState.claimedTxIds, voidIdsToDeleteFromSheet);

          if (existingTarget) {
            voidIdsToDeleteFromSheet.add(existingTarget._id);
            existingState.claimedTxIds.add(existingTarget._id);
            matchedTxId = existingTarget._id;
            cancelledNote = `skipped (cc_failed_void removed tx #${existingTarget._id}: ${descFinal})`;
          }
        }

        newLogRows.push([msgId, syntheticRefNo, matchedTxId, cancelledNote, parsedAmount.amountIdr, importedAt]);
        existingState.loggedMsgIds.add(msgId);
        existingState.loggedRefNos.add(syntheticRefNo);
        continue;
      }

      const isRefundOrReversal = /\brefund\b/i.test(`${subjectStr} ${jenisTx} ${rawMerchant}`);
      const flowType = isRefundOrReversal ? 1 : 0;

      if (existingState.loggedRefNos.has(syntheticRefNo)) {
        newLogRows.push([msgId, syntheticRefNo, '', `skipped (duplicate cc ref: ${descFinal})`, parsedAmount.amountIdr, importedAt]);
        existingState.loggedMsgIds.add(msgId);
        continue;
      }

      const fuzzyDupId = findFuzzyDuplicateInTransact_(existingState.recentTransacts, {
        dateMs: txDateMs,
        amount: parsedAmount.amountIdr,
        type: flowType,
        desc: descFinal,
        family: 'CC'
      }, existingState.claimedTxIds);

      if (fuzzyDupId !== null) {
        newLogRows.push([
          msgId,
          syntheticRefNo,
          fuzzyDupId,
          `skipped (duplicate_in_transact #${fuzzyDupId}: ${descFinal})`,
          parsedAmount.amountIdr,
          importedAt
        ]);
        existingState.loggedRefNos.add(syntheticRefNo);
        existingState.loggedMsgIds.add(msgId);
        existingState.claimedTxIds.add(fuzzyDupId);
        continue;
      }

      const catId = classifyTransaction_(descFinal, flowType, rules, acct);
      const allocTag = resolveAutoAllocationBca_(txDateMs, flowType, catId, descFinal);
      const txId = nextTxId++;

      newTransactRows.push([
        txId, catId, descFinal, flowType, txDateMs, parsedAmount.amountIdr,
        'credit_card', 'UNVERIFIED', parsedAmount.forexInfo, syntheticRefNo, allocTag
      ]);

      newLogRows.push([msgId, syntheticRefNo, txId, `[CC-${cardLast4}] ${descFinal}`, parsedAmount.amountIdr, importedAt]);

      existingState.loggedMsgIds.add(msgId);
      existingState.loggedRefNos.add(syntheticRefNo);
      existingState.recentTransacts.push({
        _id: txId, date: txDateMs, amount: parsedAmount.amountIdr, type: flowType, desc: descFinal, refNo: syntheticRefNo
      });

    } catch (err) {
      recordMsgError_(existingState, newLogRows, msgId, err);
    }
  }

  if (voidIdsToDeleteFromSheet.size > 0) {
    const curLast = transactSheet.getLastRow();
    if (curLast >= 2) {
      const idCol = transactSheet.getRange(2, 1, curLast - 1, 1).getValues();
      for (let r = idCol.length - 1; r >= 0; r--) {
        const rowId = Number(idCol[r][0]) || 0;
        if (voidIdsToDeleteFromSheet.has(rowId)) {
          transactSheet.deleteRow(r + 2);
        }
      }
    }
  }
  if (newTransactRows.length > 0) {
    transactSheet.getRange(transactSheet.getLastRow() + 1, 1, newTransactRows.length, 11).setValues(newTransactRows);
  }
  if (newLogRows.length > 0) {
    logSheet.getRange(logSheet.getLastRow() + 1, 1, newLogRows.length, 6).setValues(newLogRows);
  }
}

// ==================== SHARED HELPERS (COLLISION-FREE) ====================
function getBcaTargetSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  if (CONFIG_MYBCA.SPREADSHEET_ID && CONFIG_MYBCA.SPREADSHEET_ID.trim()) {
    return SpreadsheetApp.openById(CONFIG_MYBCA.SPREADSHEET_ID.trim());
  }

  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('SPREADSHEET_ID');
  if (savedId) return SpreadsheetApp.openById(savedId);

  const names = ['DB_Keuangan_Rifqi', 'DB_Keuangan_Laura'];
  for (let i = 0; i < names.length; i++) {
    const files = DriveApp.getFilesByName(names[i]);
    if (files.hasNext()) {
      const id = files.next().getId();
      props.setProperty('SPREADSHEET_ID', id);
      return SpreadsheetApp.openById(id);
    }
  }
  throw new Error('Spreadsheet database tidak ditemukan. Isi Script Property SPREADSHEET_ID.');
}

function getBcaOwnerSettings_(ss) {
  const cfg = typeof readSettings_ === 'function' ? readSettings_(ss) : {};
  const name = ss ? String(ss.getName() || '').toLowerCase() : '';
  const isLaura = name.indexOf('laura') !== -1;
  const ownerName = String(cfg.owner_name || (isLaura ? 'Laura Vida Renata' : 'Rifqi Hasperi')).trim();
  const bcaRaw = String(cfg.bca_account_no || (isLaura ? '7851xxxx02' : '0870342578')).trim();
  const bcaExact = /^\d{8,12}$/.test(bcaRaw) ? bcaRaw : '';
  const maskedM = bcaRaw.match(/^(\d{3,4})[xX*]+(\d{2,4})$/);
  const rdnAcc = String(cfg.rdn_account_no || (isLaura ? '6037280153' : '4994633351')).replace(/\D/g, '');
  return {
    ownerName,
    ownerTokens: ownerName.toLowerCase().split(/\s+/).filter(w => w.length >= 3),
    bcaAccountExact: bcaExact,
    bcaPrefix: maskedM ? maskedM[1] : '',
    bcaSuffix: maskedM ? maskedM[2] : '',
    rdnAccountNo: rdnAcc
  };
}

function isOwnerNameMatchBca_(text, acct) {
  const s = String(text || '').toLowerCase();
  if (!s || !acct || !acct.ownerTokens || !acct.ownerTokens.length) return false;
  return acct.ownerTokens.some(tok => new RegExp('\\b' + tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(s));
}

function ensureBcaEmailLogSheet_(ss) {
  let sheet = ss.getSheetByName('EMAIL_LOG');
  if (!sheet) {
    sheet = ss.insertSheet('EMAIL_LOG');
    sheet.appendRow(['message_id', 'ref_no', 'tx_id', 'desc / note', 'amount', 'imported_at']);
  }
  return sheet;
}

function ensureExtendedTransactSchema_(ss) {
  const sheet = ss.getSheetByName('TRANSACT');
  if (!sheet) throw new Error('Sheet TRANSACT tidak ditemukan.');
  const headers = sheet.getRange(1, 1, 1, 11).getValues()[0];
  const expected = ['_id', 'id_category', 'desc', 'type', 'date', 'amount', 'source', 'validation_status', 'forex_info', 'ref_no', 'allocation'];
  let changed = false;
  for (let i = 6; i < expected.length; i++) {
    if (!headers[i]) { headers[i] = expected[i]; changed = true; }
  }
  if (changed) sheet.getRange(1, 1, 1, 11).setValues([headers]);
}

function resolveAutoAllocationBca_(txDateMs, flowType, catId, desc) {
  if (Number(flowType) !== 0) return '';
  if (/\bgf\b|\bpacar\b|\bpacaran\b/i.test(String(desc || ''))) return 'PARTNER';
  if (Number(catId) === 14) return 'FAMILY';

  const nonHangoutCats = { 13: 1, 27: 1, 33: 1, 35: 1, 37: 1, 42: 1, 46: 1 };
  if (nonHangoutCats[Number(catId)]) return '';

  try {
    const raw = PropertiesService.getScriptProperties().getProperty('ACTIVE_CONTEXT_SESSION');
    if (!raw) return '';
    const session = JSON.parse(raw);
    if (!session || !session.allocation || session.allocation === 'SELF') return '';
    const startMs = Number(session.start_ms) || 0;
    const endMs = Number(session.end_ms) || 0;
    if (txDateMs >= startMs && txDateMs <= endMs) {
      return String(session.allocation).toUpperCase();
    }
  } catch (_) {}
  return '';
}

function loadExistingState_(transactSheet, logSheet) {
  const loggedMsgIds = new Set();
  const loggedRefNos = new Set();
  const claimedTxIds = new Set();
  const errorMsgIds = new Set();
  const logLast = logSheet.getLastRow();
  if (logLast >= 2) {
    logSheet.getRange(2, 1, logLast - 1, 4).getValues().forEach(r => {
      const note = String(r[3] || '');
      if (r[0]) {
        if (/^error:/.test(note)) errorMsgIds.add(String(r[0]).trim());
        else loggedMsgIds.add(String(r[0]).trim());
      }
      if (r[1]) loggedRefNos.add(String(r[1]).trim());
      if (/^skipped \(duplicate_in_transact #/.test(note) && r[2] !== '') claimedTxIds.add(Number(r[2]));
    });
  }
  let maxTxId = 0;
  const recentTransacts = [];
  const cutoffMs = Date.now() - 90 * 86400000;
  const txLast = transactSheet.getLastRow();
  if (txLast >= 2) {
    const txVals = transactSheet.getRange(2, 1, txLast - 1, 10).getValues();
    txVals.forEach(r => {
      const id = Number(r[0]) || 0;
      if (id > maxTxId) maxTxId = id;
      const ref = String(r[9] || '').trim();
      if (ref) loggedRefNos.add(ref);
      const dt = Number(r[4]) || 0;
      if (dt >= cutoffMs) {
        recentTransacts.push({
          _id: id,
          date: dt,
          amount: Number(r[5]) || 0,
          type: Number(r[3]) || 0,
          desc: String(r[2] || ''),
          source: String(r[6] || '').trim(),
          validationStatus: String(r[7] || '').trim(),
          refNo: ref
        });
      }
    });
  }
  return { loggedMsgIds, loggedRefNos, claimedTxIds, errorMsgIds, maxTxId, recentTransacts };
}

function isBcaCcVoidReversalNotification_(subject, bodyText, jenisTx, rawMerchant) {
  const subj = String(subject || '').toLowerCase();
  const intro = String(bodyText || '').slice(0, 500).toLowerCase();
  const txMeta = `${jenisTx || ''} ${rawMerchant || ''}`.toLowerCase();
  return (
    /\b(reversal\s*\/?\s*void|void\s*\/?\s*reversal|credit card reversal|transaksi reversal|transaksi gagal|transaction failed|pembatalan transaksi)\b/i.test(`${subj} ${intro}`) ||
    /\b(reversal|void)\b/i.test(`${subj} ${txMeta}`)
  );
}

function findMatchingPendingVoidIndex_(pendingRows, voidInfo) {
  const WINDOW_MS = 48 * 3600 * 1000;
  let bestIdx = -1;
  let bestDiff = Infinity;
  const expectedPrefix = `CC_${voidInfo.cardLast4}_`;
  for (let i = pendingRows.length - 1; i >= 0; i--) {
    const row = pendingRows[i];
    if (Number(row[3]) !== 0) continue;
    if (String(row[6] || '').trim() !== 'credit_card') continue;
    const rowRef = String(row[9] || '').trim();
    if (voidInfo.cardLast4 && voidInfo.cardLast4 !== 'CC' && rowRef.indexOf('CC_') === 0 && rowRef.indexOf(expectedPrefix) !== 0) {
      continue;
    }
    if (Math.abs(Number(row[5]) - voidInfo.amountIdr) > 5) continue;
    const diff = Math.abs(Number(row[4]) - voidInfo.dateMs);
    if (diff > WINDOW_MS) continue;
    if (computeTokenSimilarity_(row[2], voidInfo.desc) < 0.5) continue;
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function findMatchingVoidTarget_(recentTransacts, voidInfo, claimedTxIds, voidIdsToDelete) {
  const WINDOW_MS = 48 * 3600 * 1000;
  let best = null;
  let bestDiff = Infinity;
  const expectedPrefix = `CC_${voidInfo.cardLast4}_`;
  for (const tx of recentTransacts || []) {
    if (claimedTxIds && claimedTxIds.has(tx._id)) continue;
    if (voidIdsToDelete && voidIdsToDelete.has(tx._id)) continue;
    if (Number(tx.type) !== 0) continue;
    if (String(tx.source || '').trim() !== 'credit_card') continue;
    if (String(tx.validationStatus || '').trim().toUpperCase() !== 'UNVERIFIED') continue;
    const rowRef = String(tx.refNo || '').trim();
    if (voidInfo.cardLast4 && voidInfo.cardLast4 !== 'CC' && rowRef.indexOf('CC_') === 0 && rowRef.indexOf(expectedPrefix) !== 0) {
      continue;
    }
    if (Math.abs(Number(tx.amount) - voidInfo.amountIdr) > 5) continue;
    const diff = Math.abs(Number(tx.date) - voidInfo.dateMs);
    if (diff > WINDOW_MS) continue;
    if (computeTokenSimilarity_(tx.desc, voidInfo.desc) < 0.5) continue;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = tx;
    }
  }
  return best;
}

function refFamily_(ref) { return /^CC_/.test(ref || '') ? 'CC' : 'MYBCA'; }

function findFuzzyDuplicateInTransact_(recentTransacts, candidate, claimedTxIds) {
  const WINDOW_MS = 36 * 3600 * 1000;
  for (const tx of recentTransacts) {
    if (claimedTxIds && claimedTxIds.has(tx._id)) continue;
    if (tx.refNo && refFamily_(tx.refNo) === candidate.family) continue;
    if (tx.type !== candidate.type) continue;
    if (Math.abs(tx.amount - candidate.amount) > 5) continue;
    if (Math.abs(tx.date - candidate.dateMs) > WINDOW_MS) continue;
    const sim = computeTokenSimilarity_(tx.desc, candidate.desc);
    if (sim >= 0.5) return tx._id;
  }
  return null;
}

function computeTokenSimilarity_(a, b) {
  const tokenize = s => new Set(
    cleanBankDescription_(s)
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 2 && !['pt', 'cv', 'tbk', 'id', 'sby', 'surabaya', 'jakarta', 'non3ds'].includes(w))
  );
  const setA = tokenize(a);
  const setB = tokenize(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  setA.forEach(t => { if (setB.has(t)) inter++; });
  const union = new Set([...setA, ...setB]).size;
  return inter / union;
}

function extractHtmlAndTextFields_(msg) {
  const map = {};
  const html = msg.getBody() || '';
  // Match leaf <tr> elements first so outer wrapper layout tables don't swallow inner rows
  const trRegex = /<tr[^>]*>((?:(?!<tr\b)[\s\S])*?)<\/tr>/gi;
  let trMatch;
  while ((trMatch = trRegex.exec(html)) !== null) {
    const rowHtml = trMatch[1];
    const cells = [];
    const tdRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let tdMatch;
    while ((tdMatch = tdRegex.exec(rowHtml)) !== null) {
      const cleanCell = tdMatch[1]
        .replace(/<\/?(?:br|p|div|li|tr)[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleanCell && cleanCell !== ':') cells.push(cleanCell);
    }
    if (cells.length >= 2) {
      const key = cells[0].replace(/:$/, '').trim();
      const val = cells.slice(1).join(' ').replace(/^:\s*/, '').trim();
      if (key && val && !map[key]) map[key] = val;
    }
  }
  const plainLines = (msg.getPlainBody() || '').split(/\r?\n/);
  for (let i = 0; i < plainLines.length; i++) {
    const line = plainLines[i].replace(/\|/g, ' ').trim();
    const kv = line.match(/^([A-Za-z0-9\s\/().-]+?)\s*:\s*(.+)$/);
    if (kv) {
      const k = kv[1].trim();
      const v = kv[2].trim();
      if (k && v && !map[k]) map[k] = v;
    }
  }
  return map;
}

function parseLocalizedNumber_(numStr, currency = 'IDR') {
  let s = String(numStr || '')
    .trim()
    .replace(/(\d)\s+([.,])\s*(\d)/g, '$1$2$3')
    .replace(/(\d)([.,])\s+(\d)/g, '$1$2$3')
    .replace(/[^0-9.,]/g, '');
  if (!s) return NaN;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  const ccy = String(currency || 'IDR').toUpperCase();

  if (hasComma && hasDot) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = s.split(',');
    if (parts.length === 2) {
      const decLen = parts[1].length;
      // "5,3" (len 1), "5,30" (len 2), "0,125" (int 0), or >=4 decimals -> decimal comma
      if (decLen <= 2 || decLen >= 4 || (parts[0] === '0' && decLen === 3)) {
        s = s.replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = s.split('.');
    if (parts.length === 2) {
      const decLen = parts[1].length;
      if (decLen === 3 && (parts[0] !== '0' || ccy === 'IDR' || ccy === 'JPY' || ccy === 'KRW')) {
        s = s.replace(/\./g, '');
      }
    } else {
      s = s.replace(/\./g, '');
    }
  }
  return parseFloat(s);
}

function parseBcaDateTime_(str, fallbackDate) {
  if (!str) return fallbackDate.getTime();
  const m1 = str.match(/(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (m1) {
    const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const mon = months[m1[2].toLowerCase()];
    if (mon !== undefined) {
      return new Date(`${m1[3]}-${String(mon + 1).padStart(2, '0')}-${m1[1].padStart(2, '0')}T${m1[4]}:${m1[5]}:${m1[6]}+07:00`).getTime();
    }
  }
  const m2 = str.match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (m2) {
    return new Date(`${m2[3]}-${m2[2]}-${m2[1]}T${m2[4]}:${m2[5]}:${m2[6]}+07:00`).getTime();
  }
  return fallbackDate.getTime();
}

function parseIndoCcDateTime_(str, fallbackDate) {
  if (!str) return fallbackDate.getTime();
  const m = str.match(/(\d{2})[-\/](\d{2})[-\/](\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (m) {
    return new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6]}+07:00`).getTime();
  }
  return fallbackDate.getTime();
}

function cleanBankDescription_(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/\b(non3ds|qris payment|trsf e-banking|db|cr|qrc|bif|tfp)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isAmbiguousBcaKeyword_(kw, acct) {
  const s = String(kw || '').toLowerCase().trim();
  if (!s || s.length < 3 || /^\d+$/.test(s)) return true;
  if (isOwnerNameMatchBca_(s, acct)) return true;
  const blocked = {
    'transfer': 1, 'trf': 1, 'bi-fast': 1, 'bifast': 1, 'antar bank': 1, 'switching': 1,
    'mybca': 1, 'mbca': 1, 'klikbca': 1, 'bca': 1, 'qris': 1, 'topup': 1, 'top up': 1,
    'tarikan atm': 1, 'setoran tunai': 1, 'pemindahbukuan': 1, 'virtual account': 1,
    'gopay': 1, 'go-pay': 1, 'shopeepay': 1, 'shopee pay': 1, 'ovo': 1, 'dana': 1,
    'linkaja': 1, 'flazz': 1, 'pembayaran': 1, 'transaksi': 1, 'mutasi bca': 1,
    'transfer masuk': 1, 'transfer keluar': 1, 'biaya admin': 1, 'other': 1, 'lain-lain': 1
  };
  return Boolean(blocked[s]);
}

function loadCategoryRules_(ss, acct) {
  const sheet = ss.getSheetByName('CATEGORY_RULES');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 4).getValues();
  return rows
    .filter(r => r[0] && !isAmbiguousBcaKeyword_(r[0], acct))
    .map(r => ({
      keyword: String(r[0]).toLowerCase().trim(),
      txType: Number(r[1]),
      idCategory: Number(r[2])
    }))
    .filter(r => r.keyword && r.idCategory > 0)
    .sort((a, b) => b.keyword.length - a.keyword.length);
}

function kwMatch_(keyword, desc) {
  const kw = String(keyword || '').trim().toLowerCase();
  const d = String(desc || '').toLowerCase();
  if (!kw || !d) return false;
  if (kw.length <= 3) return new RegExp('\\b' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(d);
  return d.includes(kw);
}

function classifyTransaction_(desc, flowType, customRules, acct) {
  const d = String(desc || '').toLowerCase().trim();
  const isSelfTransfer = isOwnerNameMatchBca_(d, acct);

  // Layer 1: Aturan dari sheet CATEGORY_RULES (otomatis dipelajari dari koreksi web, khusus transaksi ke depan)
  if (!isSelfTransfer) {
    for (const rule of customRules) {
      if (rule.txType === flowType && kwMatch_(rule.keyword, d)) return rule.idCategory;
    }
  }

  // Default pemasukan / refund CC
  if (flowType === 1) return 7;

  // Layer 2: Kelompok besar v2.14 (kopi/cafe -> #25, langganan digital -> #21, travel -> #47)
  const builtIn = [
    { cat: 42, keys: ['ftscy', 'stockbit', 'rdn', 'bibit', 'bareksa', 'investasi'] },
    { cat: 27, keys: ['biaya transfer', 'biaya bi-fast', 'biaya bunga', 'bunga cicilan', 'biaya konversi', 'biaya adm', 'biaya txn', 'biaya kartu', 'iuran tahunan', 'annual fee', 'meterai', 'bea meterai', 'pajak'] },
    { cat: 25, keys: ['shopeefood', 'nasi', 'hokben', 'pempek', 'roti', 'resto', 'mcdonald', 'kfc', 'solaria', 'warung', 'bakso', 'ayam', 'siomay', 'seblak', 'makan', 'depot', 'kantin', 'nasgor', 'kedai', 'coffee', 'kopi', 'kopitiam', 'starbucks', 'fore', 'verte', 'ultra coffee', 'green grind', 'yoohoo', 'kebab', 'ampera', 'padang', 'cafe', 'mie', 'angsle', 'stmj', 'bubur', 'penyetan', 'lalapan', 'sushi', 'sate', 'geprek', 'tahu tek', 'gorengan', 'ice cream', 'burger', 'si mbok', 'nonabi', 'leko', 'sin cia po', 'kajat', 'seafood', 'food'] },
    { cat: 47, keys: ['agoda', 'airbnb', 'tiket.com', 'klook', 'hotel', 'reddoorz', 'garuda', 'airasia', 'citilink'] },
    { cat: 26, keys: ['bengkel', 'servis', 'oli motor'] },
    { cat: 38, keys: ['spbu', 'pertamina', 'bensin', 'grab', 'gojek', 'gocar', 'bluebird', 'bus', 'kereta', 'access by', 'park', 'flazz', 'toll', 'cititrans'] },
    { cat: 18, keys: ['erafone', 'eraspace', 'ibox', 'elektronik', 'stop kontak', 'rice cooker'] },
    { cat: 30, keys: ['oxy', 'clean bright', 'laundry', 'cuci', 'larusso', 'uniqlo'] },
    { cat: 45, keys: ['papa dom', 'barber', 'mitch & elle', 'dr martens', 'the body shop', 'skincare'] },
    { cat: 24, keys: ['apotek', 'kesehatan', 'obat', 'halodoc', 'kimia farma', 'klinik'] },
    { cat: 33, keys: ['kost', 'cuan bersama'] },
    { cat: 35, keys: ['pln', 'listrik', 'pdam', 'indihome', 'wifi'] },
    { cat: 37, keys: ['telkomsel', 'xl', 'paket data', 'pulsa', 'byu'] },
    { cat: 22, keys: ['gym', 'fitness', 'padel', 'badminton', 'futsal'] },
    { cat: 21, keys: ['spotify', 'hbomax', 'hbo', 'netflix', 'youtube', 'icloud', 'google one', 'chatgpt', 'claude', 'canva', 'goers', 'hawai', 'xxi', 'cgv', 'photomatics', 'photobooth', 'aquarium', 'gaming'] },
    { cat: 15, keys: ['tkpd', 'tokopedia', 'idm', 'indomaret', 'alfamart', 'alfagift', 'hypermart', 'shopee', 'ikea', 'aeon', 'blibli', 'supermarket', 'go-pay', 'gopay', 'shopeepay', 'dana', 'kaspro', 'ovo', 'gramedia', 'florist', 'sembako'] }
  ];
  for (const group of builtIn) {
    if (group.keys.some(k => kwMatch_(k, d))) return group.cat;
  }
  return 39;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try { fn(); } finally { lock.releaseLock(); }
}

function recordMsgError_(state, logRows, msgId, err) {
  if (state.errorMsgIds.has(msgId)) return;
  state.errorMsgIds.add(msgId);
  logRows.push([
    msgId, '', '',
    'error: ' + String((err && err.message) || err).slice(0, 200), '',
    Utilities.formatDate(new Date(), 'Asia/Jakarta', 'dd/MM/yyyy')
  ]);
}

function debugLatestEmails() {
  [CONFIG_MYBCA.GMAIL_QUERY, CONFIG_CC.GMAIL_QUERY].forEach(q => {
    const th = GmailApp.search(q, 0, 1);
    if (!th.length) { Logger.log('No email found for: ' + q); return; }
    const ms = th[0].getMessages();
    Logger.log(q + '\n' + JSON.stringify(extractHtmlAndTextFields_(ms[ms.length - 1]), null, 2));
  });
}


/**
 * Mencatat pelunasan Kartu Kredit BCA ke sheet CASH_TRANSFERS secara idempoten (v2.16).
 * Dibaca otomatis oleh Anchor-Based Live Cash Engine agar Saldo BCA & Tagihan CC selalu presisi.
 */
function recordCcPaymentTransferBca_(ss, txDateMs, amountIdr, refNo, descLabel) {
  const amt = Math.round(Number(amountIdr) || 0);
  if (amt <= 0) return;
  const headers = ['date_ms', 'date_str', 'kind', 'amount', 'desc', 'ref_no', 'source'];
  let sheet = ss.getSheetByName('CASH_TRANSFERS');
  if (!sheet) {
    sheet = ss.insertSheet('CASH_TRANSFERS');
    sheet.appendRow(headers);
  }

  const refClean = String(refNo || ('MYBCA_CC_' + txDateMs + '_' + amt)).trim();
  const isOfficialBcaRef_ = function(r) {
    const s = String(r || '').trim();
    return s.length >= 8 && !/^(CF_|MYBCA_CC_|MANUAL_|BCA_PDF_)/i.test(s);
  };
  const hasOfficialNew = isOfficialBcaRef_(refClean);
  const dayKey = Math.floor((txDateMs + 7 * 3600 * 1000) / 86400000);
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const vals = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
    for (let i = 0; i < vals.length; i++) {
      const exRef = String(vals[i][5] || '').trim();
      const exKind = String(vals[i][2] || '').toUpperCase().trim();
      const exAmt = Math.round(Number(vals[i][3]) || 0);
      const exDay = Math.floor(((Number(vals[i][0]) || 0) + 7 * 3600 * 1000) / 86400000);
      if (exRef && exRef === refClean) return;
      // Distinct official myBCA bank references are ALWAYS separate payments (even same-day / consecutive-day same amount)
      if (hasOfficialNew && isOfficialBcaRef_(exRef) && exRef !== refClean) continue;
      if (exKind === 'CC_PAYMENT' && Math.abs(exDay - dayKey) <= 1 && Math.abs(exAmt - amt) < 5) return;
    }
  }

  const dateStr = Utilities.formatDate(new Date(txDateMs), 'Asia/Jakarta', 'dd/MM/yyyy HH:mm') + ' WIB';
  const nextRow = lastRow + 1;
  sheet.getRange(nextRow, 2).setNumberFormat('@');
  sheet.getRange(nextRow, 1, 1, headers.length).setValues([[
    txDateMs, dateStr, 'CC_PAYMENT', amt, String(descLabel || 'Pelunasan Kartu Kredit BCA'), refClean, 'myBCA Email'
  ]]);
}
