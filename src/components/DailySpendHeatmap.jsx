import React, { useState } from "react";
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

  return (
    <div className="hm-wrap" data-testid="daily-spend-heatmap">
      {/* Top Interactive Readout Strip (mirrors Arus Kas readout bar) */}
      <div className="sankey-readout hm-top-readout num-cell" aria-live="polite">
        {hoveredCell ? (
          hoveredCell.total > 0 ? (
            <>
              <span className="sankey-readout-title">
                {hoveredCell.day} {heatmapData.monthLabel}
              </span>
              <span className="sankey-readout-val">
                <strong>{mask(formatRpWhole(hoveredCell.total))}</strong>
                <span className="muted">
                  · {hoveredCell.count}×{hoveredCell.topDesc ? ` (${hoveredCell.topDesc})` : ""}
                </span>
              </span>
            </>
          ) : (
            <>
              <span className="sankey-readout-title">
                {hoveredCell.day} {heatmapData.monthLabel}
              </span>
              <span className="sankey-readout-val text-success">
                <strong>Rp 0</strong>
                <span className="muted">· Hari tanpa konsumsi</span>
              </span>
            </>
          )
        ) : heatmapData.weekdayAvg > 0 || (heatmapData.weekendCount > 0 && heatmapData.weekendAvg > 0) ? (
          <>
            <span className="muted">
              Kerja {mask(formatCompactRp(heatmapData.weekdayAvg))}/hr
            </span>
            {heatmapData.weekendCount > 0 && (
              <span className="sankey-readout-val">
                <span className={heatmapData.weekendSpikePct > 30 ? "text-warning" : ""}>
                  Akhir pekan {mask(formatCompactRp(heatmapData.weekendAvg))}/hr
                  {heatmapData.weekendSpikePct !== 0
                    ? ` (${heatmapData.weekendSpikePct > 0 ? "+" : ""}${heatmapData.weekendSpikePct}%)`
                    : ""}
                </span>
              </span>
            )}
          </>
        ) : (
          <span className="muted">Arahkan kursor atau sentuh tanggal untuk detail harian</span>
        )}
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

      {/* Footer Legend (aligned with Arus Kas footer baseline) */}
      <div className="ov-twin-foot hm-foot">
        <div className="hm-readout num-cell">
          {heatmapData.peakDay ? (
            <>
              <span className="muted">Puncak:</span>
              <strong>Tgl {heatmapData.peakDay.day}</strong>
              <strong>{mask(formatCompactRp(heatmapData.peakDay.total))}</strong>
            </>
          ) : (
            <span className="muted">Klik tanggal untuk detail</span>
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
