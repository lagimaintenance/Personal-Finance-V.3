import React, { useMemo, useState } from "react";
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
  if (totalFlow <= 0) return { nodes: [], paths: [] };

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

  const paths = [];
  links.forEach((lk) => {
    const src = nodeMap.get(lk.source);
    const dst = nodeMap.get(lk.target);
    if (!src || !dst) return;

    const srcTotalOut = links
      .filter((x) => x.source === src.id)
      .reduce((a, b) => a + b.amount, 0);
    const dstTotalIn = links
      .filter((x) => x.target === dst.id)
      .reduce((a, b) => a + b.amount, 0);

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
      d
    });
  });

  return { nodes, paths };
}

export default function CashflowSankey({
  sankeyData,
  mask = (s) => s,
  onSelectCategory
}) {
  const [hoverTarget, setHoverTarget] = useState(null); // { type: 'node'|'link', id, label, amount, pct, sub }

  const geom = useMemo(() => computeSankeyGeometry(sankeyData), [sankeyData]);

  if (!sankeyData || sankeyData.totalFlow <= 0 || !geom.nodes.length) {
    return (
      <div className="ed-empty">
        Belum ada cukup arus kas pada periode ini untuk menampilkan peta aliran dana.
      </div>
    );
  }

  const isLinkHighlighted = (lk) => {
    if (!hoverTarget) return true;
    if (hoverTarget.type === "link") return hoverTarget.id === lk.id;
    return lk.source === hoverTarget.id || lk.target === hoverTarget.id;
  };

  const isNodeHighlighted = (nd) => {
    if (!hoverTarget) return true;
    if (hoverTarget.type === "node") {
      if (nd.id === hoverTarget.id) return true;
      return geom.paths.some(
        (p) =>
          (p.source === hoverTarget.id && p.target === nd.id) ||
          (p.target === hoverTarget.id && p.source === nd.id)
      );
    }
    return hoverTarget.source === nd.id || hoverTarget.target === nd.id;
  };

  return (
    <div className="sankey-wrap" data-testid="cashflow-sankey">
      <div className="sankey-readout num-cell" aria-live="polite">
        {hoverTarget ? (
          <>
            <span className="sankey-readout-title">{hoverTarget.label}</span>
            <span className="sankey-readout-val">
              <strong>{mask(formatRpWhole(hoverTarget.amount))}</strong>
              <span className="muted"> · {hoverTarget.pct.toFixed(1)}% dari aliran</span>
            </span>
          </>
        ) : (
          <>
            <span className="muted">Arahkan kursor atau sentuh aliran untuk detail Rupiah</span>
            <span className="sankey-readout-val">
              <span>Masuk </span>
              <strong className="text-success">{mask(formatCompactRp(sankeyData.totalIncome))}</strong>
              <span className="muted"> · Keluar </span>
              <strong>{mask(formatCompactRp(sankeyData.totalExpense))}</strong>
            </span>
          </>
        )}
      </div>

      <div className="sankey-svg-shell">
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
                    setHoverTarget({
                      type: "link",
                      id: lk.id,
                      source: lk.source,
                      target: lk.target,
                      label: `${lk.sourceLabel} → ${lk.targetLabel}`,
                      amount: lk.amount,
                      pct: lk.pct
                    })
                  }
                  onMouseLeave={() => setHoverTarget(null)}
                  onClick={() => {
                    playSoftClick();
                    setHoverTarget((prev) =>
                      prev?.id === lk.id
                        ? null
                        : {
                            type: "link",
                            id: lk.id,
                            source: lk.source,
                            target: lk.target,
                            label: `${lk.sourceLabel} → ${lk.targetLabel}`,
                            amount: lk.amount,
                            pct: lk.pct
                          }
                    );
                  }}
                />
              );
            })}
          </g>

          {/* Column Nodes + Inline Labels */}
          <g>
            {geom.nodes.map((nd) => {
              const active = isNodeHighlighted(nd);
              const isLeft = nd.colIdx === 0;
              const isRight = nd.colIdx === 2;
              const labelX = isLeft ? nd.x + nd.w + 8 : isRight ? nd.x - 8 : nd.x + nd.w / 2;
              const anchor = isLeft ? "start" : isRight ? "end" : "middle";
              const labelY = nd.y + nd.h / 2;
              const canClickCat = Boolean(nd.categoryId && onSelectCategory);

              return (
                <g
                  key={nd.id}
                  className={`sankey-node-group ${hoverTarget && !active ? "is-dim" : ""} ${
                    canClickCat ? "is-clickable" : ""
                  }`}
                  onMouseEnter={() =>
                    setHoverTarget({
                      type: "node",
                      id: nd.id,
                      label: nd.label,
                      amount: nd.amount,
                      pct: nd.pct
                    })
                  }
                  onMouseLeave={() => setHoverTarget(null)}
                  onClick={() => {
                    playSoftClick();
                    if (canClickCat) {
                      onSelectCategory(nd.categoryId);
                    } else {
                      setHoverTarget((prev) =>
                        prev?.id === nd.id
                          ? null
                          : {
                              type: "node",
                              id: nd.id,
                              label: nd.label,
                              amount: nd.amount,
                              pct: nd.pct
                            }
                      );
                    }
                  }}
                >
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
        <span className="muted">Klik kategori untuk transaksi</span>
      </div>
    </div>
  );
}
