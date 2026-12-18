import test from "node:test";
import assert from "node:assert/strict";
import {
  isBcaCreditCardStatement,
  cleanBcaCcDescription,
  parseBcaCreditCardDetailed
} from "./bcaCcParser.js";
import { annotateDuplicates } from "./deduplicator.js";

test("parseBcaCreditCardDetailed detects BCA-branded cards alongside VISA and reconciles multi-card subtotals", () => {
  const sampleStatement = [
    "PT BANK CENTRAL ASIA TBK",
    "BCA KARTU KREDIT",
    "REKENING KARTU KREDIT",
    "BCA CARD CENTER",
    "NOMOR CUSTOMER : 0099112233",
    "TANGGAL REKENING : 20 DESEMBER 2026",
    "TAGIHAN SEBELUMNYA   PEMBAYARAN   PEMBELANJAAN   BIAYA ADM/BUNGA   TAGIHAN BARU",
    "1.500.000   1.500.000   2.350.000   10.000   2.360.000",
    "VISA SQ SIGNATURE",
    "4556-33XX-XXXX-1111",
    "05-DES 06-DES PEMBAYARAN - MYBCA 1.500.000 CR",
    "10-DES 11-DES TOKOPEDIA JAKARTA SELATAN ID 1.200.000",
    "SUBTOTAL TRANSAKSI 1.200.000",
    "BCA EVERYDAY CARD",
    "4149-XXXX-XXXX-2222",
    "12-DES 13-DES GRAND LUCKY SUPERSTORE JAKARTA ID 650.000",
    "SUBTOTAL TRANSAKSI 650.000",
    "BCA BLIBLI TIKET",
    "5426-XXXX-XXXX-3333",
    "14-DES 15-DES BLIBLI.COM JAKARTA BARAT ID 500.000",
    "SUBTOTAL TRANSAKSI 500.000",
    "19-DES 20-DES BEA METERAI 10.000",
    "INFORMASI PENTING",
    "BCA CALL 1500888"
  ].join("\n");

  assert.equal(isBcaCreditCardStatement(sampleStatement), true);

  const parsed = parseBcaCreditCardDetailed(sampleStatement);
  assert.deepEqual(parsed.cards, ["VISA SQ SIGNATURE", "BCA EVERYDAY CARD", "BCA BLIBLI TIKET"]);
  assert.equal(parsed.billingInfo.ym, "2026-12");

  const everydayRow = parsed.rows.find((r) => /GRAND LUCKY/i.test(r.desc));
  const blibliRow = parsed.rows.find((r) => /BLIBLI/i.test(r.desc));
  assert.equal(everydayRow?.card_name, "BCA EVERYDAY CARD");
  assert.equal(blibliRow?.card_name, "BCA BLIBLI TIKET");

  assert.ok(parsed.reconciliation);
  assert.equal(parsed.reconciliation.matched, true);
  assert.equal(parsed.reconciliation.cardsCount, 3);
  assert.equal(parsed.reconciliation.cardChecks.length, 3);
  assert.ok(parsed.reconciliation.cardChecks.every((c) => c.diff === 0));
  assert.equal(parsed.reconciliation.dbDiff, 0);
  assert.equal(parsed.reconciliation.crDiff, 0);
});

test("parseBcaCreditCardDetailed classifies payments, cicilan, reversals, fees, and real refunds accurately", () => {
  const sampleStatement = [
    "REKENING KARTU KREDIT",
    "TANGGAL REKENING : 15 DES 2026",
    "TAGIHAN SEBELUMNYA   PEMBAYARAN   PEMBELANJAAN   BIAYA ADM/BUNGA   TAGIHAN BARU",
    "2.000.000   5.350.000   3.500.000   50.000   200.000",
    "BCA CARD PLATINUM",
    "01-DES 02-DES PEMBAYARAN - MYBCA 2.000.000 CR",
    "03-DES 04-DES APPLE.COM/BILL 3.000.000",
    "05-DES 05-DES REVERSAL CICILAN BCA 3.000.000 CR",
    "06-DES 06-DES PEMBATALAN CICILAN BCA 200.000 CR",
    "07-DES 07-DES CICILAN BCA KE 01 DARI 06 500.000",
    "08-DES 08-DES BIAYA KONVERSI CICILAN 50.000",
    "10-DES 11-DES TOKOPEDIA REFUND 150.000 CR",
    "SUBTOTAL TRANSAKSI 200.000"
  ].join("\n");

  const parsed = parseBcaCreditCardDetailed(sampleStatement);
  assert.equal(parsed.billingInfo.ym, "2026-12");

  const byDesc = (pattern) => parsed.rows.find((r) => pattern.test(r.raw_desc));
  assert.equal(byDesc(/PEMBAYARAN/)?.cc_kind, "EXCLUDED_CC_PAYMENT");
  assert.equal(byDesc(/APPLE/)?.cc_kind, "ACTUAL_EXPENSE");
  assert.equal(byDesc(/REVERSAL CICILAN/)?.cc_kind, "EXCLUDED_REVERSAL_CICILAN");
  assert.equal(byDesc(/PEMBATALAN CICILAN/)?.cc_kind, "EXCLUDED_REVERSAL_CICILAN");
  assert.equal(byDesc(/CICILAN BCA KE/)?.cc_kind, "EXCLUDED_CICILAN");
  assert.equal(byDesc(/BIAYA KONVERSI CICILAN/)?.cc_kind, "ACTUAL_EXPENSE");

  const refundRow = byDesc(/TOKOPEDIA REFUND/);
  assert.equal(refundRow?.cc_kind, "ACTUAL_REFUND_CR");
  assert.equal(refundRow?.type, 1);
  assert.equal(refundRow?.id_category, 7);

  assert.equal(parsed.reconciliation?.matched, true);
  assert.equal(parsed.reconciliation?.actualExpenseTotal, 3_050_000);
  assert.equal(parsed.reconciliation?.actualRefundTotal, 150_000);

  const annotated = annotateDuplicates(parsed.rows, []);
  const statusOf = (pattern) => annotated.find((r) => pattern.test(r.raw_desc))?.dupStatus;
  assert.equal(statusOf(/PEMBAYARAN/), "EXCLUDED_CC");
  assert.equal(statusOf(/REVERSAL CICILAN/), "EXCLUDED_REVERSAL");
  assert.equal(statusOf(/PEMBATALAN CICILAN/), "EXCLUDED_REVERSAL");
  assert.equal(statusOf(/CICILAN BCA KE/), "EXCLUDED_CICILAN");
  assert.equal(statusOf(/APPLE/), "NEW");
  assert.equal(statusOf(/TOKOPEDIA REFUND/), "NEW");
});

test("parseBcaCreditCardDetailed reconciles net-CR subtotals, credit balances, cross-year dates, and forex lines", () => {
  const sampleStatement = [
    "REKENING KARTU KREDIT",
    "TANGGAL REKENING : 05 JANUARI 2027",
    "TAGIHAN SEBELUMNYA   PEMBAYARAN   PEMBELANJAAN   BIAYA ADM/BUNGA   TAGIHAN BARU",
    "100.000 CR   500.000 CR   250.000   0   350.000 CR",
    "BCA UNIONPAY",
    "28-DES 29-DES MERCH SINGAPORE SG 250.000,00",
    "SGD 20.00",
    "KURS : 12.500",
    "02-JAN 03-JAN CASHBACK PROMO 500.000 CR",
    "SUBTOTAL TRANSAKSI 250.000 CR"
  ].join("\n");

  const parsed = parseBcaCreditCardDetailed(sampleStatement);
  assert.deepEqual(parsed.cards, ["BCA UNIONPAY"]);
  assert.equal(parsed.rows.length, 2);

  const decTx = parsed.rows[0];
  const janTx = parsed.rows[1];
  assert.equal(decTx.amount, 250_000);
  assert.equal(decTx.forex_info, "SGD 20.00 | KURS : 12.500");
  assert.equal(new Date(decTx.date + 7 * 3600 * 1000).getUTCFullYear(), 2026);
  assert.equal(new Date(janTx.date + 7 * 3600 * 1000).getUTCFullYear(), 2027);

  assert.ok(parsed.reconciliation);
  assert.equal(parsed.reconciliation.tagihanBaru, -350_000);
  assert.equal(parsed.reconciliation.cardChecks[0].expected, -250_000);
  assert.equal(parsed.reconciliation.cardChecks[0].parsed, -250_000);
  assert.equal(parsed.reconciliation.matched, true);
  assert.equal(cleanBcaCcDescription("GOPAYID JAKARTA SELATAN ID"), "GOPAY");
});
