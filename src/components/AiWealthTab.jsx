import React, { useMemo, useState, useEffect } from "react";
import { Sparkles, Scale, ArrowUpRight, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import {
  formatRpWhole,
  formatCompactRp,
  getUniqueStockPeriods,
  computePeriodPortfolioSummary
} from "../utils/formatters";
import { computeBudgetAndBurnRate } from "../utils/budgetAnalytics";
import { computeStructuredWealthInsights } from "../utils/financeInsights";
import AiChatWidget from "./AiChatWidget";
import IdxTradingDeskPanel from "./IdxTradingDeskPanel";

export default function AiWealthTab({
  initialView = "advisor", // "advisor" | "desk"
  onClearInitialView,
  transactions = [],
  categories = [],
  cashPosition = {},
  monthlyBudgets = [],
  budgetConfig = null,
  contextSession = null,
  stockPortfolio = [],
  stockTransactions = [],
  stockbitCashflow = [],
  mutualFunds = [],
  selectedMonth = "all",
  accountKey = "",
  aiConfig = {},
  postFn,
  onSaveAiConfig,
  onClearContextSession,
  onExecuteAction,
  onRunDeskAction,
  onNavigateToTab,
  isMasked = false,
  showToast
}) {
  const [subView, setSubView] = useState(initialView === "desk" ? "desk" : "advisor");

  useEffect(() => {
    if (initialView === "desk" || initialView === "advisor") {
      setSubView(initialView);
      if (onClearInitialView) onClearInitialView();
    }
  }, [initialView, onClearInitialView]);

  const mask = (text) => (isMasked ? "••••••" : text);

  const periods = useMemo(
    () => getUniqueStockPeriods(stockPortfolio, mutualFunds),
    [stockPortfolio, mutualFunds]
  );
  const latestPeriodObj = periods.length ? periods[periods.length - 1] : null;
  const latestSummary = useMemo(
    () => computePeriodPortfolioSummary(stockPortfolio, latestPeriodObj?.key || "", mutualFunds),
    [stockPortfolio, latestPeriodObj, mutualFunds]
  );

  const budgetData = useMemo(
    () =>
      computeBudgetAndBurnRate({
        transactions,
        categories,
        budgets: monthlyBudgets,
        budgetConfig,
        selectedMonth
      }),
    [transactions, categories, monthlyBudgets, budgetConfig, selectedMonth]
  );

  const insights = useMemo(
    () =>
      computeStructuredWealthInsights({
        transactions,
        categories,
        cashPosition,
        stockPortfolio,
        mutualFunds,
        budgetData,
        selectedMonth
      }),
    [transactions, categories, cashPosition, stockPortfolio, mutualFunds, budgetData, selectedMonth]
  );

  const saldoBca = Number(cashPosition?.saldo_bca) || 0;
  const cashRdn = Number(cashPosition?.cash_rdn) || 0;
  const tagihanCc = Number(cashPosition?.tagihan_cc) || 0;
  const cashBersih = saldoBca + cashRdn - tagihanCc;
  const totalNetWorth = cashBersih + (latestSummary.totalAset || 0);

  return (
    <section className="page-section ed-canvas">
      {/* Header & Sub-View Switcher */}
      <div className="ed-bar">
        <div className="ed-bar-left">
          <h2 className="ed-page-title">AI Wealth Assistant</h2>
        </div>

        <div className="ed-seg" role="tablist" aria-label="Mode AI Wealth">
          <button
            type="button"
            role="tab"
            aria-selected={subView === "advisor"}
            className={`ed-seg-btn ${subView === "advisor" ? "active" : ""}`}
            onClick={() => setSubView("advisor")}
          >
            <Sparkles size={13} />
            <span>Penasihat AI</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === "desk"}
            className={`ed-seg-btn ${subView === "desk" ? "active" : ""}`}
            onClick={() => setSubView("desk")}
          >
            <Scale size={13} />
            <span>AI Trading Desk (IDX)</span>
          </button>
        </div>
      </div>

      {/* Transparent Verified Context Strip (What AI Sees) */}
      <div className="ed-ledger">
        <div className="ed-metric">
          <span className="ed-lbl">Aset Bersih</span>
          <strong className="ed-val num-cell">{mask(formatRpWhole(totalNetWorth))}</strong>
          <span className="ed-sub num-cell">Data portofolio {latestPeriodObj?.label || "-"}</span>
        </div>
        <div className="ed-metric">
          <span className="ed-lbl">Likuiditas / Cash Bersih</span>
          <strong className={`ed-val num-cell ${cashBersih < 0 ? "text-danger" : ""}`}>
            {mask(formatRpWhole(cashBersih))}
          </strong>
          <span className="ed-sub num-cell">
            BCA {mask(formatCompactRp(saldoBca))} · CC {mask(formatCompactRp(tagihanCc))}
          </span>
        </div>
        <div className="ed-metric">
          <span className="ed-lbl">Kas RDN Siap Beli</span>
          <strong className="ed-val num-cell">{mask(formatRpWhole(cashRdn))}</strong>
          <span className="ed-sub num-cell">Batas likuiditas pembelian saham</span>
        </div>
        <div className="ed-metric">
          <span className="ed-lbl">Nilai Portofolio</span>
          <strong className="ed-val num-cell">{mask(formatRpWhole(latestSummary.totalAset || 0))}</strong>
          <span className="ed-sub num-cell">
            {latestSummary.stockHoldings.length} saham · {latestSummary.mfHoldings.length} RD
          </span>
        </div>
      </div>

      {subView === "advisor" ? (
        <div className="wm-assistant-layout">
          <div className="wm-assistant-main">
            <AiChatWidget
              open={true}
              embedded={true}
              accountKey={accountKey}
              aiConfig={aiConfig}
              postFn={postFn}
              onSaveAiConfig={onSaveAiConfig}
              contextSession={contextSession}
              onClearContextSession={onClearContextSession}
              onExecuteAction={onExecuteAction}
              liveState={{
                transactions,
                categories,
                cashPosition,
                monthlyBudgets,
                budgetConfig,
                contextSession,
                stockPortfolio,
                stockTransactions,
                stockbitCashflow,
                mutualFunds,
                activeOverviewMonth: selectedMonth
              }}
            />
          </div>

          <aside className="wm-assistant-side" aria-label="Rekomendasi & Fokus Keuangan">
            <div className="ed-sec-head" style={{ marginBottom: 10 }}>
              <h3>Prioritas Fokus (Otomatis)</h3>
              <span className="muted">Fakta → Aksi</span>
            </div>

            <div className="wm-insights-stack">
              {insights.map((ins) => {
                const Icon =
                  ins.tone === "danger" || ins.tone === "warn"
                    ? AlertTriangle
                    : ins.tone === "ok"
                    ? CheckCircle2
                    : Info;
                return (
                  <div key={ins.id} className={`wm-insight-card tone-${ins.tone}`}>
                    <div className="wm-insight-head">
                      <span className="mono-badge">{ins.category}</span>
                      <Icon size={14} className="wm-insight-icon" />
                    </div>
                    <div className="wm-insight-body">
                      <div className="wm-insight-what">
                        <strong>Terjadi:</strong> {ins.whatHappened}
                      </div>
                      <div className="wm-insight-why muted">
                        <strong>Mengapa penting:</strong> {ins.whyItMatters}
                      </div>
                      <div className="wm-insight-next">
                        <strong>Langkah:</strong> {ins.nextAction}
                      </div>
                    </div>
                    {ins.actionLabel && ins.nav && onNavigateToTab && (
                      <button
                        type="button"
                        className="ed-text-link wm-insight-cta"
                        onClick={() => onNavigateToTab(ins.nav)}
                      >
                        <span>{ins.actionLabel}</span>
                        <ArrowUpRight size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="wm-assistant-shortcut">
              <div className="muted" style={{ fontSize: "0.78rem", lineHeight: 1.45 }}>
                Ingin mengevaluasi saham IDX spesifik berbasis harga penutupan, fundamental, &amp; risiko kas RDN?
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSubView("desk")}
              >
                <Scale size={13} />
                <span>Buka AI Trading Desk IDX</span>
              </button>
            </div>
          </aside>
        </div>
      ) : (
        <div className="ed-section">
          <IdxTradingDeskPanel
            stockHoldings={latestSummary.stockHoldings}
            latestPeriodLabel={latestPeriodObj?.label || "-"}
            defensiveAset={latestSummary.defensiveAset || 0}
            totalPortfolioValue={latestSummary.totalAset || 0}
            cashPosition={cashPosition}
            onRunDeskAction={onRunDeskAction}
            showToast={showToast}
          />
        </div>
      )}
    </section>
  );
}
