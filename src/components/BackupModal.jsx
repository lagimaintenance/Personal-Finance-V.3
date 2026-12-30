import React, { useState, useMemo, useEffect } from "react";
import { X, Download, Database, FileText } from "lucide-react";
import { exportCkbakBackup, exportStockDbBackup } from "../utils/sqliteBackup";
import { getMonthKey, formatMonthLabel } from "../utils/formatters";
import { buildMonthlyRecapData, downloadMonthlyRecapPdf } from "../utils/monthlyRecapPdf";

export default function BackupModal({
  open,
  onClose,
  categories,
  transactions,
  cashPosition,
  manualWalletAccounts = [],
  monthlyBudgets,
  budgetConfig,
  stockPortfolio,
  stockTransactions,
  stockbitCashflow,
  mutualFunds,
  selectedOverviewMonth,
  showToast
}) {
  const [busyPdf, setBusyPdf] = useState(false);
  const [busyCkbak, setBusyCkbak] = useState(false);
  const [busyStock, setBusyStock] = useState(false);
  const [busyWallet, setBusyWallet] = useState(false);

  const availableMonths = useMemo(() => {
    const set = new Set();
    (transactions || []).forEach((tx) => {
      const mk = getMonthKey(tx.date);
      if (mk !== "Unknown") set.add(mk);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [transactions]);

  const [recapMonth, setRecapMonth] = useState("");

  useEffect(() => {
    if (!open) return;
    if (selectedOverviewMonth && selectedOverviewMonth !== "all") {
      setRecapMonth(selectedOverviewMonth);
    } else if (availableMonths.length > 0) {
      setRecapMonth(availableMonths[0]);
    }
  }, [open, selectedOverviewMonth, availableMonths]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e) {
      if (e.key === "Escape") onClose?.();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleDownloadRecapPdf() {
    setBusyPdf(true);
    try {
      const recap = buildMonthlyRecapData({
        monthKey: recapMonth || availableMonths[0] || "all",
        transactions,
        categories,
        cashPosition,
        budgets: monthlyBudgets,
        budgetConfig,
        stockPortfolio,
        stockTransactions,
        stockbitCashflow,
        mutualFunds
      });
      downloadMonthlyRecapPdf(recap);
      showToast(`Recap ${recap.periodLabel} (.pdf) terunduh.`, "success");
    } catch (err) {
      showToast("Gagal membuat PDF recap: " + err.message, "error");
    } finally {
      setBusyPdf(false);
    }
  }

  async function handleExportCkbak() {
    setBusyCkbak(true);
    try {
      showToast("Menyiapkan .ckbak...", "info");
      await exportCkbakBackup(categories, transactions);
      showToast("File .ckbak terunduh.", "success");
    } catch (err) {
      showToast("Gagal export .ckbak: " + err.message, "error");
    } finally {
      setBusyCkbak(false);
    }
  }

  async function handleExportStockDb() {
    setBusyStock(true);
    try {
      showToast("Menyiapkan .db...", "info");
      await exportStockDbBackup(stockPortfolio, stockTransactions, stockbitCashflow);
      showToast("Database .db terunduh.", "success");
    } catch (err) {
      showToast("Gagal export .db: " + err.message, "error");
    } finally {
      setBusyStock(false);
    }
  }

  function handleExportWalletJson() {
    setBusyWallet(true);
    try {
      const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        cashPosition: cashPosition || {},
        manualWalletAccounts: Array.isArray(manualWalletAccounts) ? manualWalletAccounts : []
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      a.href = url;
      a.download = `backup_dompet_manual_${today}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("Snapshot dompet manual (.json) terunduh.", "success");
    } catch (err) {
      showToast("Gagal export dompet manual: " + err.message, "error");
    } finally {
      setBusyWallet(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-card-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Export & Recap</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={16} />
          </button>
        </div>

        <div className="backup-stack">
          {/* MONTHLY SHORT RECAP PDF */}
          <div className="backup-row backup-row-featured">
            <div className="recap-info-col">
              <div className="backup-title">Short Recap Bulanan (.pdf)</div>
              <div className="muted">
                Bloomberg Terminal Style · Aset, Master Cap, Portofolio & Directives (1 hal A4)
              </div>
              {availableMonths.length > 0 && (
                <select
                  className="select-control select-compact mt-1"
                  value={recapMonth}
                  onChange={(e) => setRecapMonth(e.target.value)}
                  aria-label="Bulan Recap"
                >
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthLabel(m)}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <button
              className="btn btn-primary btn-sm"
              disabled={busyPdf}
              onClick={handleDownloadRecapPdf}
            >
              <FileText size={14} />
              <span>{busyPdf ? "..." : "PDF"}</span>
            </button>
          </div>

          <div className="backup-row">
            <div>
              <div className="backup-title">Catatan Keuangan (.ckbak)</div>
              <div className="muted">
                {categories.length} kategori · {transactions.length} transaksi (Android ready)
              </div>
            </div>
            <button
              className="btn btn-ghost btn-sm"
              disabled={busyCkbak}
              onClick={handleExportCkbak}
            >
              <Download size={14} />
              <span>{busyCkbak ? "..." : ".ckbak"}</span>
            </button>
          </div>

          <div className="backup-row">
            <div>
              <div className="backup-title">Investasi Stockbit & Bibit (.db)</div>
              <div className="muted">
                {stockPortfolio.length} posisi · {stockTransactions.length} trx RDN
              </div>
            </div>
            <button
              className="btn btn-ghost btn-sm"
              disabled={busyStock}
              onClick={handleExportStockDb}
            >
              <Database size={14} />
              <span>{busyStock ? "..." : ".db"}</span>
            </button>
          </div>

          <div className="backup-row">
            <div>
              <div className="backup-title">Dompet &amp; Rekening Manual (.json)</div>
              <div className="muted">
                {Array.isArray(manualWalletAccounts) ? manualWalletAccounts.length : 0} rekening manual (SeaBank, GoPay, dll.) + posisi kas
              </div>
            </div>
            <button
              className="btn btn-ghost btn-sm"
              disabled={busyWallet}
              onClick={handleExportWalletJson}
            >
              <Download size={14} />
              <span>{busyWallet ? "..." : ".json"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
