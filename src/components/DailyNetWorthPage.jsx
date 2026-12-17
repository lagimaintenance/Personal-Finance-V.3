import React, { useEffect, useMemo, useRef, useState } from "react";
import Chart from "chart.js/auto";
import { ArrowLeft, Calendar, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { formatCompactRp, formatRpWhole } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

function formatSignedRpClean(val) {
  const n = Math.round(Number(val) || 0);
  if (n === 0) return "0";
  const prefix = n > 0 ? "+" : "−";
  return `${prefix}${formatRpWhole(Math.abs(n)).replace(/^Rp\s*/i, "")}`;
}

export default function DailyNetWorthPage({
  dailyData,
  theme = "dark",
  demoMode = false,
  syncing = false,
  onSyncDailyBackfill,
  onBack,
  backLabel = "Ringkasan",
  mask = (s) => s,
  isMasked = false,
  windowDays = 30,
  onChangeWindowDays
}) {
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [showInvestLine, setShowInvestLine] = useState(true);
  const [expandedDate, setExpandedDate] = useState(null);
  const [autoRequested, setAutoRequested] = useState(false);
  const canvasRef = useRef(null);
  const chartRef = useRef(null);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    if (demoMode || syncing || autoRequested) return;
    if (dailyData?.needsBackfill && onSyncDailyBackfill) {
      setAutoRequested(true);
      onSyncDailyBackfill(35).catch(() => {});
    }
  }, [demoMode, syncing, autoRequested, dailyData?.needsBackfill, onSyncDailyBackfill]);

  const rows = dailyData?.rows || [];
  const today = dailyData?.today || {};
  const sevenDays = dailyData?.sevenDays || { deltaRp: 0, deltaPct: 0 };
  const thirtyDays = dailyData?.thirtyDays || { deltaRp: 0, deltaPct: 0 };
  const exactStoredPastCount = dailyData?.exactStoredPastCount || 0;

  const chronoRows = useMemo(() => [...rows].reverse(), [rows]);

  useEffect(() => {
    if (!canvasRef.current || !chronoRows.length) return;
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    const isDark = theme !== "light";
    const textColor = isDark ? "#a1a1aa" : "#52525b";
    const gridColor = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.08)";
    const netVals = chronoRows.map((r) => r.totalAsetBersih);
    const invVals = chronoRows.map((r) => r.investAset);
    const isOverallUp = netVals.length < 2 || netVals[netVals.length - 1] >= netVals[0];
    const lineColor = isOverallUp ? "#10b981" : "#ef4444";
    const fillColor = isOverallUp
      ? isDark
        ? "rgba(16, 185, 129, 0.14)"
        : "rgba(16, 185, 129, 0.12)"
      : isDark
      ? "rgba(239, 68, 68, 0.14)"
      : "rgba(239, 68, 68, 0.12)";

    const combined = showInvestLine ? [...netVals, ...invVals] : netVals;
    const minVal = Math.min(...combined);
    const maxVal = Math.max(...combined);
    const span = Math.max(maxVal - minVal, Math.abs(maxVal) * 0.06, 500_000);
    const yMin =
      minVal > span * 1.3
        ? Math.max(0, Math.floor((minVal - span * 0.18) / 500_000) * 500_000)
        : Math.floor((minVal - span * 0.12) / 500_000) * 500_000;
    const yMax = Math.ceil((maxVal + span * 0.1) / 500_000) * 500_000;

    const datasets = [
      {
        label: "Aset Bersih",
        data: netVals,
        borderColor: lineColor,
        backgroundColor: fillColor,
        borderWidth: 2.2,
        pointRadius: chronoRows.length <= 20 ? 3 : 1.5,
        pointHoverRadius: 5,
        fill: true,
        tension: 0.22
      }
    ];

    if (showInvestLine && invVals.some((v) => v > 0)) {
      datasets.push({
        label: "Investasi",
        data: invVals,
        borderColor: isDark ? "#71717a" : "#94a3b8",
        borderWidth: 1.4,
        borderDash: [4, 4],
        pointRadius: 0,
        pointHoverRadius: 3.5,
        fill: false,
        tension: 0.22
      });
    }

    chartRef.current = new Chart(canvasRef.current, {
      type: "line",
      data: {
        labels: chronoRows.map((r) => r.dateLabel),
        datasets
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            display: datasets.length > 1,
            labels: {
              color: textColor,
              boxWidth: 12,
              font: { size: 11 }
            }
          },
          tooltip: {
            backgroundColor: isDark ? "#18181b" : "#ffffff",
            titleColor: isDark ? "#f4f4f5" : "#09090b",
            bodyColor: isDark ? "#e4e4e7" : "#27272a",
            borderColor: isDark ? "rgba(255,255,255,0.14)" : "rgba(15,23,42,0.12)",
            borderWidth: 1,
            padding: 10,
            callbacks: {
              label: (ctx) => {
                if (isMasked) return `${ctx.dataset.label}: ••••••`;
                return `${ctx.dataset.label}: ${formatRpWhole(ctx.parsed.y)}`;
              },
              afterBody: (items) => {
                const idx = items?.[0]?.dataIndex;
                const row = idx !== undefined ? chronoRows[idx] : null;
                if (!row) return [];
                if (isMasked) return ["P&L Hari: ••••••"];
                const lines = [
                  `Kas Bersih: ${formatCompactRp(row.cashBersih)}`,
                  `Perubahan: ${formatSignedRpClean(row.pnlRp)} (${row.pnlPct >= 0 ? "+" : ""}${row.pnlPct.toFixed(2)}%)`
                ];
                if (row.driverText) lines.push(row.driverText);
                return lines;
              }
            }
          }
        },
        scales: {
          x: {
            ticks: {
              color: textColor,
              font: { size: 10 },
              maxTicksLimit: 8
            },
            grid: { display: false }
          },
          y: {
            min: yMin,
            suggestedMax: yMax,
            ticks: {
              color: textColor,
              font: { size: 11 },
              callback: (val) => (isMasked ? "••••" : formatCompactRp(val))
            },
            grid: { color: gridColor }
          }
        }
      }
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [chronoRows, theme, isMasked, showInvestLine]);

  const visibleRows = onlyChanged ? rows.filter((r) => r.hasActivity) : rows;

  return (
    <section className="dnw-page" aria-label="Halaman Kinerja Aset Bersih Harian">
      <div className="dnw-page-top">
        <div className="dnw-top-left">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              playSoftClick();
              if (onBack) onBack();
            }}
          >
            <ArrowLeft size={14} />
            <span>{backLabel}</span>
          </button>
          <div>
            <h2 className="dnw-page-title">Kinerja Aset Bersih Harian</h2>
            <p className="dnw-sub muted">
              Kas Bersih (BCA + RDN − CC) + Saham + Reksa Dana + Obligasi ·{" "}
              {demoMode
                ? "Simulasi Demo"
                : exactStoredPastCount > 0
                ? `${exactStoredPastCount} hari harga IDX`
                : "Basis arus kas"}
            </p>
          </div>
        </div>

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
      </div>

      {/* 3 Compact Summary KPI Pills */}
      <div className="dnw-kpi-strip num-cell">
        <div className="dnw-kpi-card">
          <span className="muted">Hari Ini</span>
          <strong className={today.pnlRp > 0 ? "text-success" : today.pnlRp < 0 ? "text-danger" : ""}>
            {mask(formatSignedRpClean(today.pnlRp))} ({today.pnlPct >= 0 ? "+" : ""}
            {(Number(today.pnlPct) || 0).toFixed(2)}%)
          </strong>
        </div>
        <div className="dnw-kpi-card">
          <span className="muted">7 Hari</span>
          <strong className={sevenDays.deltaRp > 0 ? "text-success" : sevenDays.deltaRp < 0 ? "text-danger" : ""}>
            {mask(formatSignedRpClean(sevenDays.deltaRp))} ({sevenDays.deltaPct >= 0 ? "+" : ""}
            {(Number(sevenDays.deltaPct) || 0).toFixed(2)}%)
          </strong>
        </div>
        <div className="dnw-kpi-card">
          <span className="muted">{Math.min(30, rows.length || 30)} Hari</span>
          <strong className={thirtyDays.deltaRp > 0 ? "text-success" : thirtyDays.deltaRp < 0 ? "text-danger" : ""}>
            {mask(formatSignedRpClean(thirtyDays.deltaRp))} ({thirtyDays.deltaPct >= 0 ? "+" : ""}
            {(Number(thirtyDays.deltaPct) || 0).toFixed(2)}%)
          </strong>
        </div>
      </div>

      {/* Full Interactive Chart */}
      <div className="dnw-chart-card">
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

          <div className="dnw-tool-right">
            <button
              type="button"
              className={`ed-scope-btn ${showInvestLine ? "active" : ""}`}
              onClick={() => {
                playSoftClick();
                setShowInvestLine((v) => !v);
              }}
              title="Tampilkan garis pembanding Portofolio Investasi"
            >
              <span>Vs Investasi</span>
            </button>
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
        </div>

        <div className="dnw-chart-box">
          <canvas ref={canvasRef} />
        </div>
      </div>

      {/* Stockbit-Style Clean Daily Breakdown List */}
      <div className="dnw-list-card">
        <div className="dnw-table-head num-cell">
          <span>Tanggal</span>
          <span className="text-right">Aset Bersih</span>
          <span className="text-right">Perubahan (P&amp;L)</span>
        </div>

        <div className="dnw-rows-list">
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
    </section>
  );
}
