import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, X } from "lucide-react";
import { formatRpWhole, formatCompactRp, formatMonthFullLabel } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

const DAY_HEADERS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

function shiftMonthKey(ym, delta) {
  const [y, m] = String(ym || "").split("-").map((n) => parseInt(n, 10));
  if (!y || !m || m < 1 || m > 12) return "";
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function getCurrentWibYm() {
  const wib = new Date(Date.now() + 7 * 3600 * 1000);
  return `${wib.getUTCFullYear()}-${String(wib.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function DailySpendHeatmap({
  heatmapData,
  availableMonths = [],
  onChangeMonth,
  mask = (s) => s,
  onSelectDay
}) {
  const [hoveredIso, setHoveredIso] = useState(null);
  const [pinnedIso, setPinnedIso] = useState(null);
  const lastPointerTypeRef = useRef("mouse");

  useEffect(() => {
    setPinnedIso(null);
    setHoveredIso(null);
  }, [heatmapData?.focusMonth]);

  const cellByIso = useMemo(() => {
    const map = new Map();
    for (const c of heatmapData?.cells || []) {
      if (!c.empty && c.iso) map.set(c.iso, c);
    }
    return map;
  }, [heatmapData?.cells]);

  const todayYm = getCurrentWibYm();
  const focusMonth = heatmapData?.focusMonth || todayYm;

  const { monthOptions, minMonth, maxMonth } = useMemo(() => {
    const valid = (availableMonths || []).filter((m) => /^\d{4}-\d{2}$/.test(m)).sort();
    const fallbackMin = shiftMonthKey(todayYm, -11);
    const candidatesMax = [todayYm, focusMonth, valid[valid.length - 1]].filter(Boolean).sort();
    const candidatesMin = [fallbackMin, focusMonth, valid[0]].filter(Boolean).sort();
    const maxM = candidatesMax[candidatesMax.length - 1] || todayYm;
    const minM = candidatesMin[0] || fallbackMin;

    const list = [];
    let cur = maxM;
    for (let i = 0; i < 120 && cur && cur >= minM; i++) {
      list.push(cur);
      cur = shiftMonthKey(cur, -1);
    }
    return { monthOptions: list, minMonth: minM, maxMonth: maxM };
  }, [availableMonths, focusMonth, todayYm]);

  const monthSpendTotal = useMemo(() => {
    if (!heatmapData?.cells?.length) return 0;
    return heatmapData.cells.reduce(
      (sum, c) => sum + (c.empty || c.isFuture ? 0 : Number(c.total) || 0),
      0
    );
  }, [heatmapData]);

  if (!heatmapData || !heatmapData.cells?.length) {
    return <div className="ed-empty">Belum ada data harian untuk bulan ini.</div>;
  }

  const prevMonth = shiftMonthKey(focusMonth, -1);
  const nextMonth = shiftMonthKey(focusMonth, 1);
  const canPrev = Boolean(onChangeMonth && prevMonth && prevMonth >= minMonth);
  const canNext = Boolean(onChangeMonth && nextMonth && nextMonth <= maxMonth);
  const isNotTodayMonth = focusMonth !== todayYm && todayYm >= minMonth && todayYm <= maxMonth;
  const pinnedCell = pinnedIso ? cellByIso.get(pinnedIso) || null : null;
  const hoveredCell = hoveredIso ? cellByIso.get(hoveredIso) || null : null;
  const activeCell = pinnedCell || hoveredCell;

  function handleMouseHover(iso) {
    if (lastPointerTypeRef.current === "touch" || lastPointerTypeRef.current === "pen") return;
    if (!pinnedIso) setHoveredIso(iso);
  }

  function handleMouseLeave() {
    if (lastPointerTypeRef.current === "touch" || lastPointerTypeRef.current === "pen") return;
    setHoveredIso(null);
  }

  function handleCellClick(cell, event) {
    if (cell.isFuture) return;
    const isKeyboard = event?.detail === 0;
    const isTouch =
      !isKeyboard &&
      (lastPointerTypeRef.current === "touch" || lastPointerTypeRef.current === "pen");
    // On desktop mouse, ignore the 2nd click of a double-click so onDoubleClick navigates cleanly
    if (!isTouch && !isKeyboard && event?.detail >= 2) return;

    playSoftClick();
    if (pinnedIso === cell.iso) {
      if (isTouch && onSelectDay) {
        onSelectDay(cell.iso);
      } else {
        setPinnedIso(null);
      }
      return;
    }
    setPinnedIso(cell.iso);
    setHoveredIso(null);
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
      onKeyDown={(e) => {
        if (e.key === "Escape" && (pinnedIso || hoveredIso)) {
          e.stopPropagation();
          setPinnedIso(null);
          setHoveredIso(null);
        }
      }}
    >
      {/* Real Calendar Month Switcher */}
      {onChangeMonth && (
        <div className="hm-cal-nav" role="group" aria-label="Navigasi bulan kalender">
          <div className="hm-nav-group">
            <button
              type="button"
              className="hm-nav-btn"
              disabled={!canPrev}
              onClick={() => {
                playSoftClick();
                onChangeMonth(prevMonth);
              }}
              aria-label="Bulan sebelumnya"
              title="Bulan sebelumnya"
            >
              <ChevronLeft size={14} />
            </button>

            <select
              className="hm-month-select"
              value={focusMonth}
              onChange={(e) => {
                playSoftClick();
                onChangeMonth(e.target.value);
              }}
              aria-label="Pilih bulan kalender"
            >
              {monthOptions.map((ym) => (
                <option key={ym} value={ym}>
                  {formatMonthFullLabel(ym)}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="hm-nav-btn"
              disabled={!canNext}
              onClick={() => {
                playSoftClick();
                onChangeMonth(nextMonth);
              }}
              aria-label="Bulan berikutnya"
              title="Bulan berikutnya"
            >
              <ChevronRight size={14} />
            </button>
          </div>

          {isNotTodayMonth ? (
            <button
              type="button"
              className="hm-today-btn"
              onClick={() => {
                playSoftClick();
                onChangeMonth(todayYm);
              }}
              title={`Kembali ke ${formatMonthFullLabel(todayYm)}`}
            >
              Bulan ini
            </button>
          ) : (
            <span className="hm-month-total num-cell muted">
              Total {mask(formatCompactRp(monthSpendTotal))}
            </span>
          )}
        </div>
      )}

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
                    setPinnedIso(null);
                    setHoveredIso(null);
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
          <span className="muted">Pilih tanggal untuk detail · 2× untuk transaksi</span>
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

        <div
          key={focusMonth}
          className="hm-grid"
          role="grid"
          aria-label={`Kalender pengeluaran ${heatmapData.monthLabel}`}
        >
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
                aria-pressed={pinnedCell?.iso === cell.iso}
                onMouseEnter={() => handleMouseHover(cell.iso)}
                onFocus={() => {
                  if (!pinnedIso) setHoveredIso(cell.iso);
                }}
                onBlur={() => setHoveredIso(null)}
                onMouseLeave={handleMouseLeave}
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
