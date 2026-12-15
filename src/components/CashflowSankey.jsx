import React, { useMemo, useRef, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { formatRpWhole, formatCompactRp } from "../utils/formatters";
import { playSoftClick } from "../utils/soundFx";

const NODE_WIDTH = 10;
const SVG_WIDTH = 540;
const SVG_HEIGHT = 286;
const PAD_Y = 18;
const NODE_GAP = 12;

function computeSankeyGeometry(sankeyData) {
  const cols = sankeyData?.columns || [[], [], []];
  const links = sankeyData?.links || [];
  const totalFlow = sankeyData?.totalFlow || 0;
  if (totalFlow <= 0) return { nodes: [], paths: [], adjByNode: new Map() };

  const colXs = [10, Math.round(SVG_WIDTH / 2 - NODE_WIDTH / 2), SVG_WIDTH - 10 - NODE_WIDTH];
  const usableH = SVG_HEIGHT - PAD_Y * 2;
  const nodeMap = new Map();
  const nodes = [];

  cols.forEach((col, colIdx) => {
    if (!col.length) return;
    const totalGap = Math.max(0, col.length - 1) * NODE_GAP;
    const availH = Math.max(40, usableH - totalGap);
    const colSum = col.reduce((a, b) => a + b.amount, 0) || totalFlow;

    // Reserve minimum height of 14px per node while preserving proportional scale
    const rawHeights = col.map((n) => Math.max(14, (n.amount / colSum) * availH));
    const sumRaw = rawHeights.reduce((a, b) => a + b, 0);
    const scale = sumRaw > availH ? availH / sumRaw : 1;

    let y = PAD_Y + Math.max(0, (availH - sumRaw * scale) / 2);
    col.forEach((n, idx) => {
      const h = Math.max(10, rawHeights[idx] * scale);
      const geom = {
        ...n,
        colIdx,
        x: colXs[colIdx],
        y,
        w: NODE_WIDTH,
        h,
        outOffset: 0,
        inOffset: 0
      };
      nodeMap.set(n.id, geom);
      nodes.push(geom);
      y += h + NODE_GAP;
    });
  });

  const srcOutTotals = new Map();
  const dstInTotals = new Map();
  const adjByNode = new Map();

  links.forEach((lk) => {
    srcOutTotals.set(lk.source, (srcOutTotals.get(lk.source) || 0) + lk.amount);
    dstInTotals.set(lk.target, (dstInTotals.get(lk.target) || 0) + lk.amount);
    if (!adjByNode.has(lk.source)) adjByNode.set(lk.source, new Set([lk.source]));
    if (!adjByNode.has(lk.target)) adjByNode.set(lk.target, new Set([lk.target]));
    adjByNode.get(lk.source).add(lk.target);
    adjByNode.get(lk.target).add(lk.source);
  });

  const paths = [];
  links.forEach((lk) => {
    const src = nodeMap.get(lk.source);
    const dst = nodeMap.get(lk.target);
    if (!src || !dst) return;

    const srcTotalOut = srcOutTotals.get(src.id) || 0;
    const dstTotalIn = dstInTotals.get(dst.id) || 0;

    const hSrc = srcTotalOut > 0 ? (lk.amount / srcTotalOut) * src.h : 2;
    const hDst = dstTotalIn > 0 ? (lk.amount / dstTotalIn) * dst.h : 2;

    const sy0 = src.y + src.outOffset;
    const sy1 = sy0 + hSrc;
    src.outOffset += hSrc;

    const ty0 = dst.y + dst.inOffset;
    const ty1 = ty0 + hDst;
    dst.inOffset += hDst;

    const x0 = src.x + src.w;
    const x1 = dst.x;
    const mx = (x0 + x1) / 2;

    const d = [
      `M ${x0} ${sy0.toFixed(1)}`,
      `C ${mx.toFixed(1)} ${sy0.toFixed(1)}, ${mx.toFixed(1)} ${ty0.toFixed(1)}, ${x1} ${ty0.toFixed(1)}`,
      `L ${x1} ${ty1.toFixed(1)}`,
      `C ${mx.toFixed(1)} ${ty1.toFixed(1)}, ${mx.toFixed(1)} ${sy1.toFixed(1)}, ${x0} ${sy1.toFixed(1)}`,
      "Z"
    ].join(" ");

    paths.push({
      ...lk,
      sourceLabel: src.label,
      targetLabel: dst.label,
      targetCategoryId: lk.targetCategoryId ?? dst.categoryId ?? null,
      targetAllocation: lk.targetAllocation ?? dst.allocationFilter ?? src.allocationFilter ?? null,
      targetType: lk.targetType ?? dst.txType ?? src.txType ?? "0",
      d
    });
  });

  return { nodes, paths, adjByNode };
}

function buildFlowFilter(item) {
  if (!item) return null;
  const rawCatId =
    item.type === "link"
      ? item.targetCategoryId
      : item.categoryId ?? item.targetCategoryId ?? null;
  const rawAlloc =
    item.type === "link"
      ? item.targetAllocation
      : item.allocationFilter ?? item.targetAllocation ?? null;
  const rawType =
    item.type === "link"
      ? item.targetType
      : item.txType ?? item.targetType ?? "0";

  if (!rawCatId && !rawAlloc) return null;
  return {
    categoryId: rawCatId ? String(rawCatId) : "all",
    allocation: rawAlloc ? String(rawAlloc) : "all",
    type: rawType ? String(rawType) : "0"
  };
}

function CashflowSankey({
  sankeyData,
  mask = (s) => s,
  onSelectCategory,
  onSelectFlow
}) {
  const [hoverTarget, setHoverTarget] = useState(null); // { type: 'node'|'link', id, label, amount, pct, categoryId, pinned }
  const lastPointerTypeRef = useRef("mouse");

  const geom = useMemo(() => computeSankeyGeometry(sankeyData), [sankeyData]);

  // Top clickable nodes for effortless mobile tapping
  const quickTapNodes = useMemo(() => {
    if (!geom.nodes.length) return [];
    const rightNodes = geom.nodes.filter((n) => n.colIdx === 2 && n.amount > 0);
    const midNodes = geom.nodes.filter((n) => n.colIdx === 1 && n.amount > 0);
    return [...midNodes, ...rightNodes].slice(0, 7);
  }, [geom.nodes]);

  if (!sankeyData || sankeyData.totalFlow <= 0 || !geom.nodes.length) {
    return (
      <div className="ed-empty">
        Belum ada cukup arus kas pada periode ini untuk menampilkan peta aliran dana.
      </div>
    );
  }

  function setHoverSafe(next) {
    setHoverTarget((prev) => {
      if (prev?.pinned && next && next.id !== prev.id && !next.pinned) return prev;
      if (prev?.id === next?.id && prev?.pinned === next?.pinned) return prev;
      return next;
    });
  }

  const adjSet =
    hoverTarget?.type === "node" ? geom.adjByNode.get(hoverTarget.id) || null : null;

  const isLinkHighlighted = (lk) => {
    if (!hoverTarget) return true;
    if (hoverTarget.type === "link") return hoverTarget.id === lk.id;
    return lk.source === hoverTarget.id || lk.target === hoverTarget.id;
  };

  const isNodeHighlighted = (nd) => {
    if (!hoverTarget) return true;
    if (hoverTarget.type === "node") {
      if (nd.id === hoverTarget.id) return true;
      return adjSet ? adjSet.has(nd.id) : false;
    }
    return hoverTarget.source === nd.id || hoverTarget.target === nd.id;
  };

  function dispatchFlowFilter(flowFilter) {
    if (!flowFilter) return false;
    if (onSelectFlow) {
      onSelectFlow(flowFilter);
      return true;
    }
    if (flowFilter.categoryId && flowFilter.categoryId !== "all" && onSelectCategory) {
      onSelectCategory(flowFilter.categoryId);
      return true;
    }
    return false;
  }

  function hasFilterHandler() {
    return Boolean(onSelectFlow || onSelectCategory);
  }

  function handleNodeInteraction(nd) {
    playSoftClick();
    const isTouch = lastPointerTypeRef.current === "touch" || lastPointerTypeRef.current === "pen";
    const flowFilter = buildFlowFilter(nd);
    const canNavigate = Boolean(
      flowFilter &&
        (onSelectFlow || (flowFilter.categoryId !== "all" && onSelectCategory))
    );

    if (canNavigate && !isTouch) {
      dispatchFlowFilter(flowFilter);
      return;
    }

    // On touch/tap: 1st tap previews Rupiah detail + shows "Transaksi" button; 2nd tap navigates (if navigable) or clears
    if (hoverTarget?.id === nd.id && hoverTarget?.pinned) {
      if (canNavigate) {
        dispatchFlowFilter(flowFilter);
      } else {
        setHoverTarget(null);
      }
      return;
    }

    setHoverTarget({
      type: "node",
      id: nd.id,
      label: nd.label,
      amount: nd.amount,
      pct: nd.pct,
      categoryId: nd.categoryId || null,
      allocationFilter: nd.allocationFilter || null,
      txType: nd.txType || "0",
      pinned: true
    });
  }

  function handleLinkInteraction(lk) {
    playSoftClick();
    const isTouch = lastPointerTypeRef.current === "touch" || lastPointerTypeRef.current === "pen";
    const flowFilter = buildFlowFilter({ ...lk, type: "link" });
    const canNavigate = Boolean(
      flowFilter &&
        (onSelectFlow || (flowFilter.categoryId !== "all" && onSelectCategory))
    );

    if (canNavigate && !isTouch) {
      dispatchFlowFilter(flowFilter);
      return;
    }

    if (hoverTarget?.id === lk.id && hoverTarget?.pinned) {
      if (canNavigate) {
        dispatchFlowFilter(flowFilter);
      } else {
        setHoverTarget(null);
      }
      return;
    }

    setHoverTarget({
      type: "link",
      id: lk.id,
      source: lk.source,
      target: lk.target,
      targetCategoryId: lk.targetCategoryId || null,
      targetAllocation: lk.targetAllocation || null,
      targetType: lk.targetType || "0",
      label: `${lk.sourceLabel} → ${lk.targetLabel}`,
      amount: lk.amount,
      pct: lk.pct,
      pinned: true
    });
  }

  const activeFlowFilter = buildFlowFilter(hoverTarget);
  const canJumpFromReadout = Boolean(
    activeFlowFilter &&
      (onSelectFlow || (activeFlowFilter.categoryId !== "all" && onSelectCategory))
  );

  return (
    <div
      className="sankey-wrap"
      data-testid="cashflow-sankey"
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType || "mouse";
      }}
    >
      <div className="sankey-readout num-cell" aria-live="polite">
        {hoverTarget ? (
          <div className="sankey-readout-active">
            <span className="sankey-readout-main">
              <strong className="sankey-readout-title">{hoverTarget.label}</strong>
              <span className="sankey-readout-val">
                <strong>{mask(formatRpWhole(hoverTarget.amount))}</strong>
                <span className="muted"> · {hoverTarget.pct.toFixed(1)}%</span>
              </span>
            </span>
            <span className="sankey-readout-actions">
              {canJumpFromReadout && (
                <button
                  type="button"
                  className="sankey-jump-btn"
                  onClick={() => {
                    playSoftClick();
                    dispatchFlowFilter(activeFlowFilter);
                  }}
                >
                  <span>Transaksi</span>
                  <ArrowUpRight size={12} />
                </button>
              )}
              {hoverTarget.pinned && (
                <button
                  type="button"
                  className="sankey-clear-btn"
                  onClick={() => setHoverTarget(null)}
                  aria-label="Reset pilihan"
                >
                  <X size={12} />
                </button>
              )}
            </span>
          </div>
        ) : (
          <div className="sankey-readout-idle">
            <span className="muted sankey-hint-text">Arahkan / ketuk aliran</span>
            <span className="sankey-readout-val">
              <span>Masuk </span>
              <strong className="text-success">{mask(formatCompactRp(sankeyData.totalIncome))}</strong>
              <span className="muted"> · Keluar </span>
              <strong>{mask(formatCompactRp(sankeyData.totalExpense))}</strong>
            </span>
          </div>
        )}
      </div>

      <div
        className="sankey-svg-shell"
        onMouseLeave={() => {
          setHoverTarget((prev) => (prev?.pinned ? prev : null));
        }}
      >
        <svg
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          className="sankey-svg"
          role="img"
          aria-label="Diagram Aliran Arus Kas"
        >
          {/* Flow Ribbons */}
          <g>
            {geom.paths.map((lk) => {
              const active = isLinkHighlighted(lk);
              return (
                <path
                  key={lk.id}
                  d={lk.d}
                  className={`sankey-link kind-${lk.kind} ${
                    hoverTarget ? (active ? "is-active" : "is-dim") : ""
                  }`}
                  onMouseEnter={() =>
                    setHoverSafe({
                      type: "link",
                      id: lk.id,
                      source: lk.source,
                      target: lk.target,
                      targetCategoryId: lk.targetCategoryId || null,
                      targetAllocation: lk.targetAllocation || null,
                      targetType: lk.targetType || "0",
                      label: `${lk.sourceLabel} → ${lk.targetLabel}`,
                      amount: lk.amount,
                      pct: lk.pct,
                      pinned: false
                    })
                  }
                  onClick={() => handleLinkInteraction(lk)}
                />
              );
            })}
          </g>

          {/* Column Nodes + Inline Labels (with generous invisible touch/mouse hitboxes) */}
          <g>
            {geom.nodes.map((nd) => {
              const active = isNodeHighlighted(nd);
              const isLeft = nd.colIdx === 0;
              const isRight = nd.colIdx === 2;
              const labelX = isLeft ? nd.x + nd.w + 8 : isRight ? nd.x - 8 : nd.x + nd.w / 2;
              const anchor = isLeft ? "start" : isRight ? "end" : "middle";
              const labelY = nd.y + nd.h / 2;
              const canClickNode = Boolean(buildFlowFilter(nd) && hasFilterHandler());
              const hitX = isLeft ? Math.max(0, nd.x - 8) : isRight ? nd.x - 42 : nd.x - 28;
              const hitW = isLeft ? 64 : isRight ? 62 : 66;

              return (
                <g
                  key={nd.id}
                  className={`sankey-node-group ${hoverTarget && !active ? "is-dim" : ""} ${
                    canClickNode ? "is-clickable" : ""
                  }`}
                  onMouseEnter={() =>
                    setHoverSafe({
                      type: "node",
                      id: nd.id,
                      label: nd.label,
                      amount: nd.amount,
                      pct: nd.pct,
                      categoryId: nd.categoryId || null,
                      allocationFilter: nd.allocationFilter || null,
                      txType: nd.txType || "0",
                      pinned: false
                    })
                  }
                  onClick={() => handleNodeInteraction(nd)}
                >
                  <rect
                    x={hitX}
                    y={Math.max(0, nd.y - 3)}
                    width={hitW}
                    height={nd.h + 6}
                    fill="transparent"
                  />
                  <rect
                    x={nd.x}
                    y={nd.y}
                    width={nd.w}
                    height={nd.h}
                    rx="4"
                    className={`sankey-node kind-${nd.kind} shade-${nd.shade}`}
                  />
                  {nd.h >= 12 && (
                    <text
                      x={labelX}
                      y={nd.colIdx === 1 ? labelY : nd.h >= 26 ? labelY - 6 : labelY}
                      textAnchor={anchor}
                      dominantBaseline="central"
                      className={`sankey-label ${nd.colIdx === 1 ? "is-center" : ""}`}
                    >
                      {nd.label}
                    </text>
                  )}
                  {nd.h >= 26 && nd.colIdx !== 1 && (
                    <text
                      x={labelX}
                      y={labelY + 9}
                      textAnchor={anchor}
                      dominantBaseline="central"
                      className="sankey-sublabel num-cell"
                    >
                      {mask(formatCompactRp(nd.amount))} · {nd.pct.toFixed(0)}%
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Swipeable Touch-Friendly Flow Chips (great for mobile thumbs & quick filtering) */}
      {quickTapNodes.length > 0 && (
        <div className="sankey-quick-chips" role="list" aria-label="Pilih pos arus kas">
          {quickTapNodes.map((nd) => {
            const isSelected = hoverTarget?.id === nd.id;
            return (
              <button
                key={`chip-${nd.id}`}
                type="button"
                className={`sankey-qchip ${isSelected ? "is-active" : ""}`}
                onClick={() => {
                  playSoftClick();
                  const chipFlow = buildFlowFilter(nd);
                  if (hoverTarget?.id === nd.id && hoverTarget?.pinned) {
                    if (chipFlow && dispatchFlowFilter(chipFlow)) {
                      return;
                    }
                    setHoverTarget(null);
                    return;
                  }
                  setHoverTarget({
                    type: "node",
                    id: nd.id,
                    label: nd.label,
                    amount: nd.amount,
                    pct: nd.pct,
                    categoryId: nd.categoryId || null,
                    allocationFilter: nd.allocationFilter || null,
                    txType: nd.txType || "0",
                    pinned: true
                  });
                }}
              >
                <i className={`sankey-leg-dot kind-${nd.kind}`} />
                <span>{nd.label}</span>
                <strong className="num-cell">{mask(formatCompactRp(nd.amount))}</strong>
              </button>
            );
          })}
        </div>
      )}

      <div className="ov-twin-foot sankey-foot">
        <div className="sankey-legend" aria-hidden="true">
          <span className="sankey-leg-item">
            <i className="sankey-leg-dot kind-income" />
            <span>Masuk</span>
          </span>
          <span className="sankey-leg-item">
            <i className="sankey-leg-dot kind-invest" />
            <span>Invest</span>
          </span>
          <span className="sankey-leg-item">
            <i className="sankey-leg-dot kind-shared" />
            <span>Berbagi</span>
          </span>
          <span className="sankey-leg-item">
            <i className="sankey-leg-dot kind-expense" />
            <span>Konsumsi</span>
          </span>
        </div>
        <span className="muted">Ketuk pos untuk detail</span>
      </div>
    </div>
  );
}

export default React.memo(CashflowSankey);
