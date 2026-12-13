import React, { useMemo, useState, useEffect } from "react";
import { Shield, Plus, Trash2, Sparkles, Check, Calculator, X } from "lucide-react";
import { formatRpWhole, formatCompactRp } from "../utils/formatters";
import {
  DEFAULT_FINANCIAL_GOALS,
  computeRunwayAndGoals,
  simulateImpulsePurchase
} from "../utils/financeInsights";
import { playSoftClick } from "../utils/soundFx";

const GOALS_STORAGE_KEY = "pf_rifqi_financial_goals_v1";

function loadSavedGoals() {
  try {
    const raw = window.localStorage.getItem(GOALS_STORAGE_KEY);
    if (!raw) return DEFAULT_FINANCIAL_GOALS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore corrupted localStorage
  }
  return DEFAULT_FINANCIAL_GOALS;
}

const IMPULSE_PRESETS = [
  { label: "Gadget / HP", amount: 8_000_000 },
  { label: "Trip / Liburan", amount: 12_000_000 },
  { label: "Laptop / Upgrade", amount: 20_000_000 }
];

export default function RunwayAndSandboxPanel({
  cashPosition = {},
  transactions = [],
  stockPortfolio = [],
  mutualFunds = [],
  budgetData = null,
  totalAsetBersih = 0,
  mask = (s) => s
}) {
  const [goals, setGoals] = useState(() => loadSavedGoals());
  const [addingGoal, setAddingGoal] = useState(false);
  const [newGoalName, setNewGoalName] = useState("");
  const [newGoalTarget, setNewGoalTarget] = useState("");
  const [newGoalBucket, setNewGoalBucket] = useState("CASH");

  // Impulse Sandbox state
  const [impulseLabel, setImpulseLabel] = useState("Rencana Belanja");
  const [impulseAmount, setImpulseAmount] = useState("8000000");

  useEffect(() => {
    try {
      window.localStorage.setItem(GOALS_STORAGE_KEY, JSON.stringify(goals));
    } catch {
      // ignore quota errors
    }
  }, [goals]);

  const runway = useMemo(
    () =>
      computeRunwayAndGoals({
        cashPosition,
        transactions,
        stockPortfolio,
        mutualFunds,
        goals
      }),
    [cashPosition, transactions, stockPortfolio, mutualFunds, goals]
  );

  const monthlyContribution = useMemo(() => {
    if (budgetData?.investTargetAmount > 0) return budgetData.investTargetAmount;
    if (budgetData?.monthIncome > 0) return Math.round(budgetData.monthIncome * 0.2);
    return 3_000_000;
  }, [budgetData]);

  const simulation = useMemo(
    () =>
      simulateImpulsePurchase({
        purchaseAmount: Number(impulseAmount) || 0,
        cashPosition,
        budgetData,
        runwayData: runway,
        currentNetWealth: totalAsetBersih,
        monthlyContribution,
        annualReturnPct: 10
      }),
    [impulseAmount, cashPosition, budgetData, runway, totalAsetBersih, monthlyContribution]
  );

  function handleAddGoal(e) {
    e.preventDefault();
    const name = newGoalName.trim();
    const target = Math.max(0, Math.round(Number(newGoalTarget) || 0));
    if (!name || target <= 0) return;
    playSoftClick();
    setGoals((prev) => [
      ...prev,
      {
        id: `goal-${Date.now()}`,
        name,
        target,
        bucket: newGoalBucket,
        savedOverride: null
      }
    ]);
    setNewGoalName("");
    setNewGoalTarget("");
    setAddingGoal(false);
  }

  function handleRemoveGoal(id) {
    playSoftClick();
    setGoals((prev) => prev.filter((g) => g.id !== id));
  }

  const runwayTrackPct = Math.min(100, Math.max(0, (runway.cashRunwayMonths / 12) * 100));
  const bufferTrackPct = Math.min(100, Math.max(0, (runway.totalBufferMonths / 12) * 100));

  return (
    <div className="rs-grid" data-testid="runway-sandbox-panel">
      {/* LEFT COLUMN: EMERGENCY FUND & RUNWAY METER + GOALS */}
      <div className="rs-col">
        <div className="ed-sec-head">
          <div className="ed-sec-title">
            <h3>Runway &amp; Dana Darurat</h3>
            <span className={`rs-tier-txt tone-${runway.tierTone}`}>{runway.tierLabel}</span>
          </div>
          <span className="ed-lbl-muted num-cell">
            Basis rata-rata {runway.sampleMonthCount || 1} bln ({mask(formatCompactRp(runway.avgMonthlyBurn))}/bln)
          </span>
        </div>

        {/* Runway Hero Readout */}
        <div className="rs-runway-hero num-cell">
          <div className="rs-runway-main">
            <div className="rs-runway-big">
              <strong>{runway.cashRunwayMonths}</strong>
              <span>bln kas cair</span>
            </div>
            {runway.defensiveAset > 0 && (
              <div className="rs-runway-sub muted">
                <Shield size={13} className="text-success" />
                <span>
                  Total bantalan (+ RD &amp; Obligasi):{" "}
                  <strong className="rs-strong-inline">{runway.totalBufferMonths} bulan</strong>
                </span>
              </div>
            )}
          </div>

          <div className="rs-runway-track-wrap">
            <div className="rs-runway-track" aria-label={`Runway kas ${runway.cashRunwayMonths} bulan dari skala 12 bulan`}>
              <div
                className="rs-runway-fill-buffer"
                style={{ width: `${bufferTrackPct}%` }}
                title={`Total bantalan: ${runway.totalBufferMonths} bulan`}
              />
              <div
                className={`rs-runway-fill-cash tone-${runway.tierTone}`}
                style={{ width: `${runwayTrackPct}%` }}
                title={`Kas cair: ${runway.cashRunwayMonths} bulan`}
              />
              <span className="rs-milestone-mark" style={{ left: "25%" }} title="Minimal 3 bulan" />
              <span className="rs-milestone-mark" style={{ left: "50%" }} title="Ideal 6 bulan" />
            </div>
            <div className="rs-milestone-labels muted num-cell">
              <span>0 bln</span>
              <span>3 bln (Min)</span>
              <span>6 bln (Ideal)</span>
              <span>12+ bln</span>
            </div>
          </div>
        </div>

        {/* Goal Buckets List */}
        <div className="rs-goals-block">
          <div className="rs-subhead">
            <span className="ed-lbl">Pos Target Keuangan</span>
            <button
              type="button"
              className="ed-text-link"
              onClick={() => {
                playSoftClick();
                setAddingGoal((v) => !v);
              }}
            >
              {addingGoal ? <X size={12} /> : <Plus size={12} />}
              <span>{addingGoal ? "Tutup" : "Tambah Target"}</span>
            </button>
          </div>

          {addingGoal && (
            <form onSubmit={handleAddGoal} className="rs-goal-form">
              <input
                type="text"
                value={newGoalName}
                onChange={(e) => setNewGoalName(e.target.value)}
                placeholder="Nama target (mis. Liburan Jepang)"
                aria-label="Nama target keuangan"
                required
              />
              <div className="rs-goal-form-row">
                <input
                  type="number"
                  min="100000"
                  step="100000"
                  value={newGoalTarget}
                  onChange={(e) => setNewGoalTarget(e.target.value)}
                  placeholder="Nominal target (Rp)"
                  aria-label="Nominal target keuangan"
                  required
                />
                <select
                  className="select-control"
                  value={newGoalBucket}
                  onChange={(e) => setNewGoalBucket(e.target.value)}
                  aria-label="Sumber kantong dana"
                >
                  <option value="CASH">Kas Cair (BCA + RDN)</option>
                  <option value="DEFENSIVE">RD &amp; Obligasi</option>
                  <option value="TOTAL">Total Kekayaan</option>
                </select>
                <button type="submit" className="btn btn-primary btn-sm">
                  <Check size={13} />
                  <span>Simpan</span>
                </button>
              </div>
            </form>
          )}

          <div className="rs-goal-list">
            {runway.goals.map((g) => (
              <div key={g.id} className="rs-goal-item">
                <div className="rs-goal-top">
                  <div className="rs-goal-name-wrap">
                    <span className="rs-goal-name">{g.name}</span>
                    <span className="muted rs-goal-bucket">
                      {g.bucket === "DEFENSIVE"
                        ? "RD/Obligasi"
                        : g.bucket === "TOTAL"
                        ? "Total Aset"
                        : "Kas Cair"}
                    </span>
                  </div>
                  <div className="rs-goal-nums num-cell">
                    <strong className={g.reached ? "text-success" : ""}>
                      {mask(formatCompactRp(g.allocated))}
                    </strong>
                    <span className="muted"> / {mask(formatCompactRp(g.target))}</span>
                    <span className="rs-goal-pct">{g.pct}%</span>
                    <button
                      type="button"
                      className="ed-inline-icon"
                      onClick={() => handleRemoveGoal(g.id)}
                      title={`Hapus target ${g.name}`}
                      aria-label={`Hapus target ${g.name}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${g.reached ? "rs-fill-ok" : ""}`}
                    style={{ width: `${g.pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: "MAMPU BELI?" WHAT-IF IMPULSE SANDBOX */}
      <div className="rs-col rs-col-right">
        <div className="ed-sec-head">
          <div className="ed-sec-title">
            <h3>Simulasi &ldquo;Mampu Beli?&rdquo;</h3>
          </div>
          <span className={`rs-verdict-text tone-${simulation.verdictTone}`}>
            {simulation.verdict}
          </span>
        </div>

        <p className="muted rs-sandbox-intro">
          Uji dampak belanja impulsif atau rencana besar terhadap plafon bulan ini, runway dana darurat, dan target aset bersihmu.
        </p>

        <div className="rs-preset-row">
          {IMPULSE_PRESETS.map((pr) => (
            <button
              key={pr.label}
              type="button"
              className={`rs-preset-btn ${Number(impulseAmount) === pr.amount ? "is-active" : ""}`}
              onClick={() => {
                playSoftClick();
                setImpulseLabel(pr.label);
                setImpulseAmount(String(pr.amount));
              }}
            >
              <span>{pr.label}</span>
              <span className="muted num-cell">{formatCompactRp(pr.amount)}</span>
            </button>
          ))}
        </div>

        <div className="rs-sandbox-inputs">
          <label className="ed-field">
            <span>Barang / Rencana</span>
            <input
              type="text"
              value={impulseLabel}
              onChange={(e) => setImpulseLabel(e.target.value)}
              placeholder="Contoh: Kamera, Trip Bali..."
            />
          </label>
          <label className="ed-field">
            <span>Harga (Rp)</span>
            <input
              type="number"
              min="0"
              step="100000"
              value={impulseAmount}
              onChange={(e) => setImpulseAmount(e.target.value)}
              placeholder="8000000"
              aria-label="Nominal simulasi pembelian"
            />
          </label>
        </div>

        {/* Instant Impact Readout */}
        <div className={`rs-impact-box tone-${simulation.verdictTone}`}>
          <div className="rs-impact-head">
            <Calculator size={14} />
            <strong>
              {impulseLabel.trim() || "Transaksi"} · {mask(formatRpWhole(simulation.price))}
            </strong>
          </div>
          <p className="rs-impact-reason">{simulation.verdictReason}</p>

          <div className="rs-impact-metrics num-cell">
            <div className="rs-impact-cell">
              <span className="muted">Sisa Kas Cair</span>
              <strong className={simulation.newLiquidCash < 0 ? "text-danger" : ""}>
                {mask(formatCompactRp(simulation.newLiquidCash))}
              </strong>
            </div>

            <div className="rs-impact-cell">
              <span className="muted">Runway Setelah Beli</span>
              <strong
                className={
                  simulation.newRunwayMonths < 3
                    ? "text-danger"
                    : simulation.newRunwayMonths < 6
                    ? "text-warning"
                    : "text-success"
                }
              >
                {simulation.newRunwayMonths} bln{" "}
                <span className="muted">
                  ({simulation.runwayDeltaMonths >= 0 ? "+" : ""}
                  {simulation.runwayDeltaMonths})
                </span>
              </strong>
            </div>

            <div className="rs-impact-cell">
              <span className="muted">Plafon Bulan Ini</span>
              <strong
                className={
                  simulation.newBudgetPct !== null && simulation.newBudgetPct > 100
                    ? "text-danger"
                    : ""
                }
              >
                {simulation.newBudgetPct !== null ? `${simulation.newBudgetPct}%` : "Tanpa plafon"}
              </strong>
            </div>

            <div className="rs-impact-cell">
              <span className="muted">Tunda Target Aset</span>
              <strong>
                {simulation.delayMonths === null
                  ? "—"
                  : simulation.delayMonths === 0
                  ? "< 1 bulan"
                  : `+${simulation.delayMonths} bulan`}
              </strong>
            </div>
          </div>

          {simulation.delayMonths !== null && simulation.delayMonths > 0 && (
            <div className="rs-impact-foot muted num-cell">
              <Sparkles size={12} />
              <span>
                Basis target {mask(formatCompactRp(simulation.effectiveTarget))} dgn setor{" "}
                {mask(formatCompactRp(monthlyContribution))}/bln
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
