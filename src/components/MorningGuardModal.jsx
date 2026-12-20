import React, { useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ArrowUpRight,
  ShieldAlert,
  SlidersHorizontal,
  CheckCircle2,
  X,
  Clock
} from "lucide-react";
import { formatRpWhole } from "../utils/formatters";
import { MorningBriefCastScene, resolveOwnerVariant } from "./AdvisorCast";

const LOSS_PRESETS = [8, 10, 12, 15];

export default function MorningGuardModal({
  open,
  onClose,
  onCompleteToday,
  guard,
  reminderNumber = 1,
  lossThresholdPct = 10,
  onChangeLossThreshold,
  onSaveHoldCommitment,
  onClearHoldCommitment,
  onAnalyzeInDesk,
  accountSettings = null
}) {
  const [expandedSymbol, setExpandedSymbol] = useState(null);
  const [holdFormSymbol, setHoldFormSymbol] = useState(null);
  const [stopPriceInput, setStopPriceInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);

  if (!open || !guard) return null;

  const alerts = guard.alerts || [];
  const activeExpanded =
    expandedSymbol && alerts.some((a) => a.symbol === expandedSymbol)
      ? expandedSymbol
      : null;

  function openHoldForm(item) {
    setHoldFormSymbol(item.symbol);
    setStopPriceInput(
      item.committedStopPrice
        ? String(item.committedStopPrice)
        : String(Math.max(50, Math.round(item.livePrice * 0.94)))
    );
    setNoteInput(item.commitmentNote || "");
  }

  function submitHoldForm(e, symbol) {
    e.preventDefault();
    const px = Number(String(stopPriceInput || "").replace(/[^\d]/g, ""));
    if (!px || px <= 0) return;
    if (onSaveHoldCommitment) {
      onSaveHoldCommitment(symbol, px, noteInput.trim());
    }
    setHoldFormSymbol(null);
  }

  return (
    <div
      className="modal-backdrop mg-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Morning Exit & Liquidity Guard"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) onClose();
      }}
    >
      <div className="modal-card mg-modal">
        <div className="mg-header">
          <div>
            <div className="mg-kicker">
              <Clock size={12} />
              <span>
                {guard.wibClock?.isMorningWindow
                  ? `Pengingat Pagi #${reminderNumber} · ${guard.wibClock.timeLabelWib}`
                  : `Cek Posisi · ${guard.wibClock?.timeLabelWib || "WIB"}`}
              </span>
            </div>
            <h3>Brief Jual &amp; Likuiditas Pagi</h3>
          </div>
          <div className="mg-header-actions">
            <button
              type="button"
              className={`icon-btn ${settingsOpen ? "is-open" : ""}`}
              onClick={() => setSettingsOpen((prev) => !prev)}
              title="Atur Batas Alarm Loss"
              aria-label="Atur Batas Alarm Loss"
            >
              <SlidersHorizontal size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              title="Ingatkan Lagi Nanti"
              aria-label="Tutup sementara"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <MorningBriefCastScene
          ownerVariant={resolveOwnerVariant(accountSettings)}
          hasAlerts={alerts.length > 0}
        />

        {settingsOpen && (
          <div className="mg-settings-bar">
            <span>Alarm otomatis muncul untuk posisi rugi lebih dari:</span>
            <div className="mg-preset-row">
              {LOSS_PRESETS.map((pct) => (
                <button
                  key={pct}
                  type="button"
                  className={`mg-pct-btn ${Number(lossThresholdPct) === pct ? "active" : ""}`}
                  onClick={() => onChangeLossThreshold && onChangeLossThreshold(pct)}
                >
                  -{pct}%
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mg-liquid-strip">
          <div>
            <span className="muted">Total Kas Likuid (RDN + BCA)</span>
            <strong className={guard.isCashCriticallyDry ? "text-danger" : ""}>
              {formatRpWhole(guard.totalLiquidCash)}
            </strong>
          </div>
          <div className="mg-liquid-breakdown num-cell">
            <span>RDN {formatRpWhole(guard.cashRdn)}</span>
            <span>·</span>
            <span>BCA {formatRpWhole(guard.cashBca)}</span>
          </div>
        </div>

        {alerts.length === 0 ? (
          <div className="mg-empty-state">
            <CheckCircle2 size={20} className="text-success" />
            <div>
              <strong>Tidak ada saham di bawah batas -{lossThresholdPct}%</strong>
              <p className="muted">
                {guard.isCashCriticallyDry
                  ? "Kas likuid di RDN + BCA sedang kosong (Rp 0). Pertimbangkan sisihkan sebagian profit agar tetap ada ruang gerak."
                  : "Semua posisi saham masih berada di atas batas alarm cutloss kamu saat ini."}
              </p>
            </div>
          </div>
        ) : (
          <div className="mg-alerts-list">
            {alerts.map((item) => {
              const isExpanded = activeExpanded === item.symbol;
              const isHoldingForm = holdFormSymbol === item.symbol;
              return (
                <div
                  key={item.symbol}
                  className={`mg-alert-card ${item.stopBreached ? "is-critical" : ""}`}
                >
                  <div className="mg-alert-top">
                    <div className="mg-alert-title-row">
                      <span className="mg-sym">{item.symbol}</span>
                      <span className="mg-pnl-pill num-cell">{item.pnlPct}%</span>
                      <span className={`rule-pill ${item.action === "EXIT" ? "rule-danger" : "rule-warn"}`}>
                        {item.action}
                      </span>
                      {item.stopBreached && (
                        <span className="rule-pill rule-danger">TEMBUS BATAS</span>
                      )}
                    </div>
                    <span className="mg-loss-rp num-cell text-danger">
                      {formatRpWhole(item.pnlRp)}
                    </span>
                  </div>

                  <p className="mg-brief-text">{item.briefReason}</p>

                  {item.committedStopPrice > 0 && !item.stopBreached && (
                    <div className="mg-committed-note">
                      <ShieldAlert size={12} />
                      <span>
                        Janji Stop-Loss aktif di <strong>{formatRpWhole(item.committedStopPrice)}</strong>
                        {item.commitmentNote ? ` (${item.commitmentNote})` : ""}
                      </span>
                      {onClearHoldCommitment && (
                        <button
                          type="button"
                          className="mg-link-clear"
                          onClick={() => onClearHoldCommitment(item.symbol)}
                        >
                          Hapus
                        </button>
                      )}
                    </div>
                  )}

                  <div className="mg-card-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm mg-expand-btn"
                      onClick={() => setExpandedSymbol(isExpanded ? null : item.symbol)}
                    >
                      <span>{isExpanded ? "Sembunyikan Rincian" : "Lihat Alasan Lengkap"}</span>
                      {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onAnalyzeInDesk && onAnalyzeInDesk(item.symbol)}
                    >
                      <span>Buka di Trading Desk</span>
                      <ArrowUpRight size={14} />
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="mg-details-box">
                      <div className="mg-detail-grid">
                        <div className="mg-detail-item">
                          <span className="muted">Posisi Sekarang</span>
                          <strong className="num-cell">
                            {item.lots} lot · Avg {formatRpWhole(item.avgPrice)} →{" "}
                            {formatRpWhole(item.livePrice)}
                          </strong>
                        </div>
                        <div className="mg-detail-item">
                          <span className="muted">Bobot di Portofolio Saham</span>
                          <strong className="num-cell">{item.weightPct}%</strong>
                        </div>
                      </div>

                      <div className="mg-reason-block">
                        <strong>1. Realitas Matematika Balik Modal (BEP)</strong>
                        <p>
                          Dari posisi <strong>{item.pnlPct}%</strong>, saham ini harus naik{" "}
                          <strong>+{item.recoveryNeededPct}%</strong> cuma untuk kembali ke harga
                          modalmu ({formatRpWhole(item.avgPrice)}). Jika dibiarkan turun lagi ke{" "}
                          <strong>{item.worseDrawdownPct}%</strong>, kenaikannya harus{" "}
                          <strong>+{item.recoveryIfWorsePct}%</strong> untuk impas.
                        </p>
                      </div>

                      <div className="mg-reason-block">
                        <strong>2. Dampak ke Likuiditas &amp; Peluru Putar Uang</strong>
                        <p>
                          Menjual <strong>{item.suggestedLots} lot</strong> ({item.action}) pada harga{" "}
                          {formatRpWhole(item.livePrice)} langsung mencairkan{" "}
                          <strong>{formatRpWhole(item.freedCashRp)}</strong> ke RDN, sehingga total kas
                          likuid kamu (RDN + BCA) naik menjadi{" "}
                          <strong>{formatRpWhole(item.projectedTotalLiquidRp)}</strong>.
                        </p>
                      </div>

                      <div className="mg-zerobias-box">
                        <AlertTriangle size={14} />
                        <span>{item.zeroBiasQuestion}</span>
                      </div>

                      {!isHoldingForm ? (
                        <div className="mg-hold-row">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => openHoldForm(item)}
                          >
                            Tetap Tahan &amp; Catat Batas Cutloss
                          </button>
                        </div>
                      ) : (
                        <form className="mg-hold-form" onSubmit={(e) => submitHoldForm(e, item.symbol)}>
                          <div className="mg-hold-inputs">
                            <label>
                              <span>Stop-Loss Maksimal (Rp)</span>
                              <input
                                type="number"
                                min="50"
                                step="25"
                                value={stopPriceInput}
                                onChange={(e) => setStopPriceInput(e.target.value)}
                                required
                              />
                            </label>
                            <label style={{ flex: 1 }}>
                              <span>Alasan Tahan (1 kalimat)</span>
                              <input
                                type="text"
                                placeholder="Contoh: Tunggu pantulan support / dividen..."
                                value={noteInput}
                                onChange={(e) => setNoteInput(e.target.value)}
                              />
                            </label>
                          </div>
                          <div className="btn-row">
                            <button type="submit" className="btn btn-primary btn-sm">
                              Simpan Janji Stop
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => setHoldFormSymbol(null)}
                            >
                              Batal
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="mg-footer">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            {guard.wibClock?.isMorningWindow
              ? "Ingatkan Lagi Nanti"
              : "Tutup"}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onCompleteToday}>
            Selesai Pagi Ini
          </button>
        </div>
      </div>
    </div>
  );
}
