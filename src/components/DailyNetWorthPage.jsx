import React, { useEffect, useMemo, useRef, useState } from "react";
import Chart from "chart.js/auto";
import { ArrowLeft, Calendar, RefreshCw, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import { formatCompactRp, formatRpWhole } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

const ROW_INITIAL_CAP = 35;

function formatSignedRpClean(val) {
  const n = Math.round(Number(val) || 0);
  if (n === 0) return "0";
  const prefix = n > 0 ? "+" : "−";
  return `${prefix}${formatRpWhole(Math.abs(n)).replace(/^Rp\s*/i, "")}`;
}

function getSourceTagMeta(source) {
  if (source === "LIVE") return { text: "Live", cls: "src-live" };
  if (source === "SNAPSHOT") return { text: "Snap", cls: "src-snap" };
  if (source === "BACKFILL") return { text: "IDX", cls: "src-idx" };
  if (source === "SOA") return { text: "SOA", cls: "src-idx" };
  return { text: "Kas", cls: "src-kas" };
}

export default function DailyNetWorthPage({
  dailyData,
  monthlyData = null,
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
  const [viewMode, setViewMode] = useState("daily"); // "daily" | "monthly"
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [showInvestLine, setShowInvestLine] = useState(true);
  const [expandedKey, setExpandedKey] = useState(null);
  const [showAllRows, setShowAllRows] = useState(false);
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

  const isMonthly = viewMode === "monthly";
  const dailyRows = dailyData?.rows || [];
  const monthlyRows = monthlyData?.monthlyRows || [];
  const today = dailyData?.today || {};
  const sevenDays = dailyData?.sevenDays || { deltaRp: 0, deltaPct: 0 };
  const exactStoredPastCount = dailyData?.exactStoredPastCount || 0;

  const dailyPeriodLabel =
    windowDays === 90
      ? `${Math.min(90, dailyRows.length || 90)} Hari`
      : `${Math.min(30, dailyRows.length || 30)} Hari`;
  const dailyPeriodDelta =
    windowDays === 90
      ? dailyData?.windowChange || dailyData?.thirtyDays || { deltaRp: 0, deltaPct: 0 }
      : dailyData?.thirtyDays || { deltaRp: 0, deltaPct: 0 };

  const kpiCards = useMemo(() => {
    if (isMonthly) {
      const mLatest = monthlyData?.latestMonth || { label: "Bulan Ini", deltaRp: 0, deltaPct: 0 };
      const mMid = monthlyData?.midWindow || { label: "12 Bulan", deltaRp: 0, deltaPct: 0 };
      const mStart = monthlyData?.sinceStart || { label: "Sejak Awal", deltaRp: 0, deltaPct: 0 };
      return [
        { label: mLatest.label, deltaRp: mLatest.deltaRp, deltaPct: mLatest.deltaPct },
        { label: mMid.label, deltaRp: mMid.deltaRp, deltaPct: mMid.deltaPct },
        { label: mStart.label, deltaRp: mStart.deltaRp, deltaPct: mStart.deltaPct }
      ];
    }
    return [
      { label: "Hari Ini", deltaRp: today.pnlRp, deltaPct: today.pnlPct },
      { label: "7 Hari", deltaRp: sevenDays.deltaRp, deltaPct: sevenDays.deltaPct },
      {
        label: dailyPeriodLabel,
        deltaRp: dailyPeriodDelta.deltaRp,
        deltaPct: dailyPeriodDelta.deltaPct
      }
    ];
  }, [
    isMonthly,
    monthlyData,
    today.pnlRp,
    today.pnlPct,
    sevenDays.deltaRp,
    sevenDays.deltaPct,
    dailyPeriodLabel,
    dailyPeriodDelta.deltaRp,
    dailyPeriodDelta.deltaPct
  ]);

  const chronoPoints = useMemo(() => {
    if (isMonthly) return monthlyData?.monthlyChrono || [];
    return [...dailyRows].reverse();
  }, [isMonthly, monthlyData?.monthlyChrono, dailyRows]);

  useEffect(() => {
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }
    if (!canvasRef.current || !chronoPoints.length) return;

    const isDark = theme !== "light";
    const textColor = isDark ? "#a1a1aa" : "#52525b";
    const gridColor = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.08)";
    const netVals = chronoPoints.map((r) => r.totalAsetBersih);
    const invVals = chronoPoints.map((r) => r.investAset);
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
        pointRadius: chronoPoints.length <= 24 ? 3 : 1.5,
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
        labels: chronoPoints.map((r) => r.dateLabel),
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
              title: (items) => {
                const idx = items?.[0]?.dataIndex;
                const row = idx !== undefined ? chronoPoints[idx] : null;
                return isMonthly && row?.label ? row.label : items?.[0]?.label || "";
              },
              label: (ctx) => {
                if (isMasked) return `${ctx.dataset.label}: ••••••`;
                return `${ctx.dataset.label}: ${formatRpWhole(ctx.parsed.y)}`;
              },
              afterBody: (items) => {
                const idx = items?.[0]?.dataIndex;
                const row = idx !== undefined ? chronoPoints[idx] : null;
                if (!row) return [];
                if (isMasked) return [`Perubahan: ••••••`];
                const lines = [`Kas Bersih: ${formatCompactRp(row.cashBersih)}`];
                if (isMonthly && row.totalModal > 0) {
                  lines.push(`Modal Disetor: ${formatCompactRp(row.totalModal)}`);
                }
                lines.push(
                  `${isMonthly ? "Perubahan MoM" : "Perubahan"}: ${formatSignedRpClean(
                    row.pnlRp
                  )} (${row.pnlPct >= 0 ? "+" : ""}${row.pnlPct.toFixed(2)}%)`
                );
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
              maxTicksLimit: isMonthly ? 9 : 8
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
  }, [chronoPoints, isMonthly, theme, isMasked, showInvestLine]);

  const filteredRows = isMonthly
    ? monthlyRows
    : onlyChanged
    ? dailyRows.filter((r) => r.hasActivity)
    : dailyRows;

  const displayedRows =
    showAllRows || filteredRows.length <= ROW_INITIAL_CAP
      ? filteredRows
      : filteredRows.slice(0, ROW_INITIAL_CAP);

  const hasMoreRows = filteredRows.length > displayedRows.length;

  return (
    <section className="dnw-page" aria-label="Halaman Kinerja Aset Bersih">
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
            <h2 className="dnw-page-title">Kinerja Aset Bersih</h2>
            <p className="dnw-sub muted">
              {isMonthly
                ? `Kas Bersih + Investasi · Rekap bulanan sejak ${
                    monthlyData?.firstYear || "awal"
                  } (${monthlyRows.length} bulan)`
                : `Kas Bersih (BCA + RDN − CC) + Saham + RD + Obligasi · Harian maks 3 bln · ${
                    demoMode
                      ? "Simulasi Demo"
                      : exactStoredPastCount > 0
                      ? `${exactStoredPastCount} hari harga IDX`
                      : "Basis arus kas"
                  }`}
            </p>
          </div>
        </div>

        {!isMonthly && !demoMode && onSyncDailyBackfill && (
          <div className="dnw-top-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={syncing}
              onClick={() => {
                playSoftClick();
                onSyncDailyBackfill(Math.min(90, Math.max(35, windowDays)));
              }}
              title="Sinkronkan hingga 90 hari (3 bulan) penutupan harga saham Yahoo Finance IDX tanpa menimpa snapshot lama"
            >
              <RefreshCw size={14} className={syncing ? "spin" : ""} />
              <span>{syncing ? "Menyinkronkan..." : "Sinkron Harga IDX"}</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={syncing}
              onClick={() => {
                playSoftClick();
                const targetDays = Math.min(90, Math.max(35, windowDays));
                const ok = window.confirm(
                  `Hitung ulang seluruh snapshot masa lalu (${targetDays} hari) dari saldo Live terbaru & harga penutupan IDX?\n\nGunakan opsi ini setelah memperbaiki mutasi CC / RDN / Anchor agar grafik harian tidak loncat.`
                );
                if (ok) {
                  onSyncDailyBackfill(targetDays, { forceOverwriteSnapshots: true });
                }
              }}
              title="Hitung ulang seluruh snapshot lama dari posisi Live terbaru + harga penutupan IDX"
            >
              <RotateCcw size={14} />
              <span>Hitung Ulang Snapshot</span>
            </button>
          </div>
        )}
      </div>

      {/* 3 Compact Summary KPI Pills */}
      <div className="dnw-kpi-strip num-cell">
        {kpiCards.map((kpi) => {
          const val = Number(kpi.deltaRp) || 0;
          const pct = Number(kpi.deltaPct) || 0;
          return (
            <div key={kpi.label} className="dnw-kpi-card">
              <span className="muted">{kpi.label}</span>
              <strong className={val > 0 ? "text-success" : val < 0 ? "text-danger" : ""}>
                {mask(formatSignedRpClean(val))} ({pct >= 0 ? "+" : ""}
                {pct.toFixed(2)}%)
              </strong>
            </div>
          );
        })}
      </div>

      {/* Full Interactive Chart */}
      <div className="dnw-chart-card">
        <div className="dnw-toolbar">
          <div className="segmented-mini">
            {[14, 30, 90].map((d) => (
              <button
                key={d}
                type="button"
                className={`seg-btn ${!isMonthly && windowDays === d ? "active" : ""}`}
                onClick={() => {
                  playSoftClick();
                  setViewMode("daily");
                  setExpandedKey(null);
                  setShowAllRows(false);
                  if (onChangeWindowDays) onChangeWindowDays(d);
                }}
              >
                {d}H
              </button>
            ))}
            <button
              type="button"
              className={`seg-btn ${isMonthly ? "active" : ""}`}
              onClick={() => {
                playSoftClick();
                setViewMode("monthly");
                setExpandedKey(null);
                setShowAllRows(false);
              }}
            >
              Bulanan
            </button>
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
            {!isMonthly && (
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
            )}
          </div>
        </div>

        <div className="dnw-chart-box">
          {chronoPoints.length > 0 ? (
            <canvas ref={canvasRef} />
          ) : (
            <div className="ed-empty">Belum ada data pada rentang waktu ini.</div>
          )}
        </div>
      </div>

      {/* Stockbit-Style Clean Breakdown List */}
      <div className="dnw-list-card">
        <div className="dnw-table-head num-cell">
          <span>{isMonthly ? "Bulan" : "Tanggal"}</span>
          <span className="text-right">Aset Bersih</span>
          <span className="text-right">{isMonthly ? "Perubahan (MoM)" : "Perubahan (P&L)"}</span>
        </div>

        <div className="dnw-rows-list">
          {!displayedRows.length ? (
            <div className="ed-empty">
              {isMonthly
                ? "Belum ada rekap portofolio bulanan yang tersimpan."
                : "Belum ada pergerakan harian pada rentang ini."}
            </div>
          ) : (
            displayedRows.map((row) => {
              const rowKey = isMonthly ? row.periodKey : row.dateYmd;
              const isPos = row.pnlRp > 0;
              const isNeg = row.pnlRp < 0;
              const isExpanded = expandedKey === rowKey;
              const toneCls = isPos ? "text-success" : isNeg ? "text-danger" : "muted";
              const tag = getSourceTagMeta(row.source);

              return (
                <div key={rowKey} className={`dnw-row-wrap ${isExpanded ? "is-open" : ""}`}>
                  <button
                    type="button"
                    className="dnw-row num-cell"
                    onClick={() => setExpandedKey(isExpanded ? null : rowKey)}
                  >
                    <div className="dnw-col-date">
                      <span className="dnw-date-main">{row.dateLabel}</span>
                      <span className={`dnw-src-tag ${tag.cls}`}>{tag.text}</span>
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
                      {isMonthly && row.totalModal > 0 && (
                        <span>
                          Modal Disetor: <strong>{mask(formatCompactRp(row.totalModal))}</strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {hasMoreRows && (
            <button
              type="button"
              className="dnw-showmore-btn"
              onClick={() => {
                playSoftClick();
                setShowAllRows(true);
              }}
            >
              Tampilkan semua ({filteredRows.length} {isMonthly ? "bulan" : "hari"})
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
