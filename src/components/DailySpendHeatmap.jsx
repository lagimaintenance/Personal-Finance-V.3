import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { formatRpWhole, formatCompactRp } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

const DAY_HEADERS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

export default function DailySpendHeatmap({
  heatmapData,
  mask = (s) => s,
  onSelectDay
}) {
  const [hoveredCell, setHoveredCell] = useState(null);
  const [pinnedCell, setPinnedCell] = useState(null);
  const lastPointerTypeRef = useRef("mouse");

  useEffect(() => {
    setPinnedCell(null);
    setHoveredCell(null);
  }, [heatmapData?.focusMonth]);

  if (!heatmapData || !heatmapData.cells?.length) {
    return <div className="ed-empty">Belum ada data harian untuk bulan ini.</div>;
  }

  const activeCell = pinnedCell || hoveredCell;

  function handleCellClick(cell, event) {
    if (cell.isFuture) return;
    const isTouch = lastPointerTypeRef.current === "touch" || lastPointerTypeRef.current === "pen";
    // On desktop, ignore the 2nd click of a double-click so onDoubleClick navigates cleanly
    if (!isTouch && event?.detail >= 2) return;

    playSoftClick();
    if (pinnedCell?.iso === cell.iso) {
      if (isTouch && onSelectDay) {
        onSelectDay(cell.iso);
      } else {
        setPinnedCell(null);
      }
      return;
    }
    setPinnedCell(cell);
  }

  function handleCellDoubleClick(cell) {
    if (cell.isFuture || !onSelectDay) return;
    playSoftClick();
    onSelectDay(cell.iso);
  }

  return (
    <div
      className="hm-wrap"
      data-testid="daily-spend-heatmap"
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType || "mouse";
      }}
    >
      {/* Top Interactive Readout Strip (mirrors Arus Kas readout bar) */}
      <div className="sankey-readout hm-top-readout num-cell" aria-live="polite">
        {activeCell ? (
          <div className="sankey-readout-active">
            <span className="sankey-readout-main">
              <strong className="sankey-readout-title">
                {activeCell.day} {heatmapData.monthLabel}
              </strong>
              {activeCell.total > 0 ? (
                <span className="sankey-readout-val">
                  <strong>{mask(formatRpWhole(activeCell.total))}</strong>
                  <span className="hm-readout-desc muted">
                    · {activeCell.count}×{activeCell.topDesc ? ` (${activeCell.topDesc})` : ""}
                  </span>
                </span>
              ) : (
                <span className="sankey-readout-val text-success">
                  <strong>Rp 0</strong>
                  <span className="hm-readout-desc muted">· Hari tanpa konsumsi</span>
                </span>
              )}
            </span>
            {pinnedCell && (
              <span className="sankey-readout-actions">
                {onSelectDay && (
                  <button
                    type="button"
                    className="sankey-jump-btn"
                    onClick={() => {
                      playSoftClick();
                      onSelectDay(pinnedCell.iso);
                    }}
                  >
                    <span>Transaksi</span>
                    <ArrowUpRight size={12} />
                  </button>
                )}
                <button
                  type="button"
                  className="sankey-clear-btn"
                  onClick={() => {
                    setPinnedCell(null);
                    setHoveredCell(null);
                  }}
                  aria-label="Reset pilihan tanggal"
                >
                  <X size={12} />
                </button>
              </span>
            )}
          </div>
        ) : heatmapData.weekdayAvg > 0 || (heatmapData.weekendCount > 0 && heatmapData.weekendAvg > 0) ? (
          <div className="sankey-readout-idle">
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
          </div>
        ) : (
          <span className="muted">Klik tanggal untuk detail · 2× untuk transaksi</span>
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
                  activeCell?.iso === cell.iso ? "is-focused" : ""
                } ${pinnedCell?.iso === cell.iso ? "is-pinned" : ""}`}
                onMouseEnter={() => {
                  if (!pinnedCell) setHoveredCell(cell);
                }}
                onFocus={() => {
                  if (!pinnedCell) setHoveredCell(cell);
                }}
                onMouseLeave={() => setHoveredCell(null)}
                onClick={(e) => handleCellClick(cell, e)}
                onDoubleClick={() => handleCellDoubleClick(cell)}
                title={
                  !cell.isFuture && onSelectDay
                    ? `${titleText} · Klik 2× untuk transaksi`
                    : titleText
                }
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
            <span className="muted">Klik 2× tanggal untuk transaksi</span>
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
