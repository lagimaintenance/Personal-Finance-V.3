import React, { useState } from "react";
import { Flame } from "lucide-react";
import { formatRpWhole, formatCompactRp } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

const DAY_HEADERS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

export default function DailySpendHeatmap({
  heatmapData,
  mask = (s) => s,
  onSelectDay
}) {
  const [hoveredCell, setHoveredCell] = useState(null);

  if (!heatmapData || !heatmapData.cells?.length) {
    return <div className="ed-empty">Belum ada data harian untuk bulan ini.</div>;
  }

  const streakCount =
    heatmapData.currentNoSpendStreak > 0
      ? heatmapData.currentNoSpendStreak
      : heatmapData.longestNoSpendStreak;

  const streakLabel =
    heatmapData.currentNoSpendStreak > 0
      ? `${heatmapData.currentNoSpendStreak} hari berturut puasa jajan`
      : heatmapData.longestNoSpendStreak > 0
      ? `Rekor ${heatmapData.longestNoSpendStreak} hari puasa jajan`
      : "Belum ada hari tanpa jajan";

  return (
    <div className="hm-wrap" data-testid="daily-spend-heatmap">
      {/* Top Insight Bar: No-Spend Streak & Weekend Delta */}
      <div className="hm-summary-row">
        <div className="hm-streak-info">
          <Flame size={14} className={streakCount >= 2 ? "text-success" : "muted-icon"} />
          <span className="hm-streak-text">{streakLabel}</span>
          <span className="muted">· {heatmapData.noSpendDays} hari Rp 0</span>
        </div>

        <div className="hm-weekend-meta num-cell muted">
          {heatmapData.weekdayAvg > 0 || heatmapData.weekendAvg > 0 ? (
            <>
              <span>Hari kerja {mask(formatCompactRp(heatmapData.weekdayAvg))}/hr</span>
              <span>·</span>
              <span className={heatmapData.weekendSpikePct > 30 ? "text-warning" : ""}>
                Akhir pekan {mask(formatCompactRp(heatmapData.weekendAvg))}/hr
                {heatmapData.weekendSpikePct !== 0
                  ? ` (${heatmapData.weekendSpikePct > 0 ? "+" : ""}${heatmapData.weekendSpikePct}%)`
                  : ""}
              </span>
            </>
          ) : (
            <span>Klik tanggal untuk filter transaksi harian</span>
          )}
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="hm-grid-shell">
        <div className="hm-dow-row" aria-hidden="true">
          {DAY_HEADERS.map((d, idx) => (
            <span key={d} className={`hm-dow ${idx >= 5 ? "is-weekend" : ""}`}>
              {d}
            </span>
          ))}
        </div>

        <div className="hm-grid" role="grid" aria-label={`Kalender pengeluaran ${heatmapData.monthLabel}`}>
          {heatmapData.cells.map((cell) => {
            if (cell.empty) {
              return <span key={cell.key} className="hm-cell-pad" aria-hidden="true" />;
            }

            const titleText = cell.isFuture
              ? `${cell.iso} — Belum berlangsung`
              : cell.total > 0
              ? `${cell.iso}: ${mask(formatRpWhole(cell.total))} (${cell.count}×)${
                  cell.topDesc ? ` · ${cell.topDesc}` : ""
                }`
              : `${cell.iso}: Rp 0 (Puasa jajan!)`;

            return (
              <button
                key={cell.key}
                type="button"
                disabled={cell.isFuture}
                className={`hm-cell lvl-${cell.level} ${cell.isToday ? "is-today" : ""} ${
                  cell.isWeekend ? "is-weekend" : ""
                } ${cell.isFuture ? "is-future" : ""} ${
                  hoveredCell?.iso === cell.iso ? "is-focused" : ""
                }`}
                onMouseEnter={() => setHoveredCell(cell)}
                onFocus={() => setHoveredCell(cell)}
                onMouseLeave={() => setHoveredCell(null)}
                onClick={() => {
                  if (cell.isFuture) return;
                  playSoftClick();
                  if (onSelectDay) onSelectDay(cell.iso);
                }}
                title={titleText}
                aria-label={`Tanggal ${cell.day} ${heatmapData.monthLabel}, ${
                  cell.total > 0 ? `${cell.count} transaksi` : "tanpa pengeluaran"
                }`}
              >
                <span className="hm-day-num num-cell">{cell.day}</span>
                {cell.total > 0 && !cell.isFuture && (
                  <span className="hm-cell-amt num-cell">
                    {mask(formatCompactRp(cell.total).replace(/^Rp\s*/, ""))}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive Footer Readout + Legend */}
      <div className="hm-foot">
        <div className="hm-readout num-cell" aria-live="polite">
          {hoveredCell ? (
            hoveredCell.total > 0 ? (
              <>
                <strong>{hoveredCell.day} {heatmapData.monthLabel}</strong>
                <span>·</span>
                <strong>{mask(formatRpWhole(hoveredCell.total))}</strong>
                <span className="muted">
                  ({hoveredCell.count}×{hoveredCell.topDesc ? ` · ${hoveredCell.topDesc}` : ""})
                </span>
              </>
            ) : (
              <>
                <strong>{hoveredCell.day} {heatmapData.monthLabel}</strong>
                <span>·</span>
                <span className="text-success">Rp 0 — Hari tanpa konsumsi</span>
              </>
            )
          ) : heatmapData.peakDay ? (
            <>
              <span className="muted">Puncak belanja:</span>
              <strong>Tgl {heatmapData.peakDay.day}</strong>
              <strong>{mask(formatCompactRp(heatmapData.peakDay.total))}</strong>
              <span className="muted">· klik tanggal untuk detail</span>
            </>
          ) : (
            <span className="muted">Klik tanggal mana saja untuk melihat transaksi hari itu</span>
          )}
        </div>

        <div className="hm-legend" aria-hidden="true">
          <span className="muted">Rp 0</span>
          <i className="hm-swatch lvl-0" />
          <i className="hm-swatch lvl-1" />
          <i className="hm-swatch lvl-2" />
          <i className="hm-swatch lvl-3" />
          <i className="hm-swatch lvl-4" />
          <span className="muted">Tinggi</span>
        </div>
      </div>
    </div>
  );
}
