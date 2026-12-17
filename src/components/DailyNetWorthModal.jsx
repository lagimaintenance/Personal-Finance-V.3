import React, { useEffect, useMemo, useState } from "react";
import { RefreshCw, TrendingDown, TrendingUp, X, Calendar } from "lucide-react";
import { formatCompactRp, formatRpWhole } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

function formatSignedRpClean(val) {
  const n = Math.round(Number(val) || 0);
  if (n === 0) return "0";
  const prefix = n > 0 ? "+" : "−";
  return `${prefix}${formatRpWhole(Math.abs(n)).replace(/^Rp\s*/i, "")}`;
}

function DailyAreaSparkline({ points = [] }) {
  const geometry = useMemo(() => {
    if (!points || points.length < 2) return null;
    const vals = points.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(1, max - min);
    const w = 480;
    const h = 68;
    const padY = 6;

    const coords = points.map((p, idx) => {
      const x = points.length === 1 ? w / 2 : (idx / (points.length - 1)) * w;
      const y = padY + (1 - (p.value - min) / span) * (h - padY * 2);
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    });

    const lineD = coords
      .map((c, idx) => `${idx === 0 ? "M" : "L"} ${c.x} ${c.y}`)
      .join(" ");
    const areaD = `${lineD} L ${coords[coords.length - 1].x} ${h} L ${coords[0].x} ${h} Z`;
    const isUp = vals[vals.length - 1] >= vals[0];
    return { lineD, areaD, isUp, w, h, last: coords[coords.length - 1] };
  }, [points]);

  if (!geometry) return null;
  const stroke = geometry.isUp ? "var(--accent)" : "var(--danger)";
  const fill = geometry.isUp ? "rgba(16, 185, 129, 0.14)" : "rgba(239, 68, 68, 0.14)";

  return (
    <div className="dnw-spark-wrap" aria-hidden="true">
      <svg viewBox={`0 0 ${geometry.w} ${geometry.h}`} className="dnw-spark-svg" preserveAspectRatio="none">
        <path d={geometry.areaD} fill={fill} />
        <path d={geometry.lineD} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={geometry.last.x} cy={geometry.last.y} r="3.2" fill={stroke} />
      </svg>
    </div>
  );
}

export default function DailyNetWorthModal({
  open,
  onClose,
  dailyData,
  demoMode = false,
  syncing = false,
  onSyncDailyBackfill,
  mask = (s) => s,
  windowDays = 30,
  onChangeWindowDays
}) {
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [expandedDate, setExpandedDate] = useState(null);
  const [autoRequested, setAutoRequested] = useState(false);

  useEffect(() => {
    if (!open || demoMode || syncing || autoRequested) return;
    if (dailyData?.needsBackfill && onSyncDailyBackfill) {
      setAutoRequested(true);
      onSyncDailyBackfill(35).catch(() => {});
    }
  }, [open, demoMode, syncing, autoRequested, dailyData?.needsBackfill, onSyncDailyBackfill]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e) {
      if (e.key === "Escape" && onClose) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !dailyData) return null;

  const {
    rows = [],
    today = {},
    sevenDays = { deltaRp: 0, deltaPct: 0 },
    thirtyDays = { deltaRp: 0, deltaPct: 0 },
    sparklinePoints = [],
    exactStoredPastCount = 0
  } = dailyData;

  const visibleRows = onlyChanged ? rows.filter((r) => r.hasActivity) : rows;

  return (
    <div
      className="modal-backdrop mg-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Kinerja Aset Bersih Harian"
      onClick={onClose}
    >
      <div className="modal-card dnw-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header dnw-header">
          <div>
            <h3>Kinerja Aset Bersih Harian</h3>
            <span className="muted dnw-sub">
              Kas Bersih (BCA + RDN − CC) + Saham + Reksa Dana + Obligasi ·{" "}
              {demoMode
                ? "Simulasi Demo"
                : exactStoredPastCount > 0
                ? `${exactStoredPastCount} hari harga IDX`
                : "Basis arus kas"}
            </span>
          </div>
          <div className="dnw-header-actions">
            {!demoMode && onSyncDailyBackfill && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={syncing}
                onClick={() => {
                  playSoftClick();
                  onSyncDailyBackfill(Math.max(35, windowDays));
                }}
                title="Ambil penutupan harga saham Yahoo Finance & simpan snapshot harian"
              >
                <RefreshCw size={13} className={syncing ? "spin" : ""} />
                <span>{syncing ? "Menyinkronkan..." : "Sinkron Harga IDX"}</span>
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Tutup Kinerja Harian"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* 3 Compact Summary KPI Pills */}
        <div className="dnw-kpi-strip num-cell">
          <div className="dnw-kpi-card">
            <span className="muted">Hari Ini</span>
            <strong className={today.pnlRp > 0 ? "text-success" : today.pnlRp < 0 ? "text-danger" : ""}>
              {mask(formatSignedRpClean(today.pnlRp))} ({today.pnlPct >= 0 ? "+" : ""}
              {today.pnlPct}%)
            </strong>
          </div>
          <div className="dnw-kpi-card">
            <span className="muted">7 Hari</span>
            <strong className={sevenDays.deltaRp > 0 ? "text-success" : sevenDays.deltaRp < 0 ? "text-danger" : ""}>
              {mask(formatSignedRpClean(sevenDays.deltaRp))} ({sevenDays.deltaPct >= 0 ? "+" : ""}
              {sevenDays.deltaPct}%)
            </strong>
          </div>
          <div className="dnw-kpi-card">
            <span className="muted">{Math.min(30, rows.length || 30)} Hari</span>
            <strong className={thirtyDays.deltaRp > 0 ? "text-success" : thirtyDays.deltaRp < 0 ? "text-danger" : ""}>
              {mask(formatSignedRpClean(thirtyDays.deltaRp))} ({thirtyDays.deltaPct >= 0 ? "+" : ""}
              {thirtyDays.deltaPct}%)
            </strong>
          </div>
        </div>

        <DailyAreaSparkline points={sparklinePoints} />

        {/* Toolbar: Range + Active-Only toggle */}
        <div className="dnw-toolbar">
          <div className="segmented-mini">
            {[14, 30, 60].map((d) => (
              <button
                key={d}
                type="button"
                className={`seg-btn ${windowDays === d ? "active" : ""}`}
                onClick={() => {
                  playSoftClick();
                  if (onChangeWindowDays) onChangeWindowDays(d);
                }}
              >
                {d}H
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`ed-scope-btn ${onlyChanged ? "active" : ""}`}
            onClick={() => {
              playSoftClick();
              setOnlyChanged((v) => !v);
            }}
            title="Sembunyikan hari tanpa perubahan saldo"
          >
            <Calendar size={12} />
            <span>{onlyChanged ? "Hari Berubah" : "Semua Hari"}</span>
          </button>
        </div>

        {/* Stockbit-Inspired Clean Daily Table */}
        <div className="dnw-table-head num-cell">
          <span>Tanggal</span>
          <span className="text-right">Aset Bersih</span>
          <span className="text-right">Perubahan (P&amp;L)</span>
        </div>

        <div className="dnw-rows-scroll">
          {!visibleRows.length ? (
            <div className="ed-empty">Belum ada pergerakan harian pada rentang ini.</div>
          ) : (
            visibleRows.map((row) => {
              const isPos = row.pnlRp > 0;
              const isNeg = row.pnlRp < 0;
              const isExpanded = expandedDate === row.dateYmd;
              const toneCls = isPos ? "text-success" : isNeg ? "text-danger" : "muted";
              const srcTag =
                row.source === "LIVE"
                  ? "Live"
                  : row.source === "SNAPSHOT"
                  ? "Snap"
                  : row.source === "BACKFILL"
                  ? "IDX"
                  : "Kas";

              return (
                <div key={row.dateYmd} className={`dnw-row-wrap ${isExpanded ? "is-open" : ""}`}>
                  <button
                    type="button"
                    className="dnw-row num-cell"
                    onClick={() => setExpandedDate(isExpanded ? null : row.dateYmd)}
                  >
                    <div className="dnw-col-date">
                      <span className="dnw-date-main">{row.dateLabel}</span>
                      <span className={`dnw-src-tag src-${srcTag.toLowerCase()}`}>{srcTag}</span>
                    </div>

                    <div className="dnw-col-equity">
                      <strong>{mask(formatRpWhole(row.totalAsetBersih).replace(/^Rp\s*/i, ""))}</strong>
                    </div>

                    <div className={`dnw-col-pnl ${toneCls}`}>
                      <span className="dnw-pnl-main">
                        {isPos && <TrendingUp size={12} aria-hidden="true" />}
                        {isNeg && <TrendingDown size={12} aria-hidden="true" />}
                        <span>
                          {mask(formatSignedRpClean(row.pnlRp))} ({row.pnlPct >= 0 ? "+" : ""}
                          {row.pnlPct.toFixed(2)}%)
                        </span>
                      </span>
                      {row.driverText && (
                        <span className="dnw-pnl-driver muted">{mask(row.driverText)}</span>
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="dnw-row-detail num-cell">
                      <span>
                        Kas Bersih: <strong>{mask(formatCompactRp(row.cashBersih))}</strong>
                      </span>
                      <span>
                        Saham: <strong>{mask(formatCompactRp(row.stockAset))}</strong>
                      </span>
                      {(row.mfAset > 0 || row.bondAset > 0) && (
                        <span>
                          RD &amp; Obligasi:{" "}
                          <strong>{mask(formatCompactRp(row.mfAset + row.bondAset))}</strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
