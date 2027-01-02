import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Plus,
  Layers,
  LayoutGrid,
  Wifi,
  Check,
  Trash2,
  Pencil,
  RefreshCw,
  SlidersHorizontal,
  ArrowLeftRight,
  X
} from "lucide-react";
import { formatRp, formatRpWhole, formatCompactRp } from "../utils/formatters";
import {
  WALLET_ACCOUNT_KINDS,
  WALLET_CARD_THEMES,
  WALLET_TEMPLATES,
  computeWalletSummary
} from "../utils/walletAccounts";
import { playSoftClick } from "../utils/soundFx";
import RollingNumber from "./RollingNumber";

function getKindLabel(kind) {
  return WALLET_ACCOUNT_KINDS.find((k) => k.id === kind)?.label || "Rekening";
}

export default function WalletTab({
  cashPosition,
  liveCashState,
  cashTransfers = [],
  accountSettings,
  manualAccounts = [],
  onUpdateManualAccounts,
  onSaveCashPosition,
  onSaveCashAnchors,
  onAddCashTransfer,
  onDeleteCashTransfer,
  onBack,
  isMasked = false
}) {
  const mask = (s) => (isMasked ? "••••••" : s);
  const summary = useMemo(
    () => computeWalletSummary(cashPosition, manualAccounts, accountSettings),
    [cashPosition, manualAccounts, accountSettings]
  );

  const [selectedId, setSelectedId] = useState("auto_bca");
  const [deckView, setDeckView] = useState("grid"); // "grid" | "stack"
  const [addOpen, setAddOpen] = useState(false);
  const [anchorPanelOpen, setAnchorPanelOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  // Selected manual card balance draft
  const selectedCard = useMemo(
    () => summary.cards.find((c) => c.id === selectedId) || summary.cards[0],
    [summary.cards, selectedId]
  );

  const [balanceDraft, setBalanceDraft] = useState("");
  const [editingMeta, setEditingMeta] = useState(false);
  const [metaName, setMetaName] = useState("");
  const [metaInst, setMetaInst] = useState("");
  const [metaLast4, setMetaLast4] = useState("");
  const [metaColor, setMetaColor] = useState("orange");
  const [metaKind, setMetaKind] = useState("bank");

  function handleSelectCard(card) {
    if (!card) return;
    setSelectedId(card.id);
    setBalanceDraft(String(card.balance ?? 0));
    setEditingMeta(false);
    setMetaName(card.name || "");
    setMetaInst(card.institution || "");
    setMetaLast4(card.last4 || "");
    setMetaColor(card.color || "slate");
    setMetaKind(card.kind || "bank");
  }

  useEffect(() => {
    if (!selectedCard) return;
    setBalanceDraft(String(selectedCard.balance ?? 0));
    setEditingMeta(false);
    setMetaError("");
    setMetaName(selectedCard.name || "");
    setMetaInst(selectedCard.institution || "");
    setMetaLast4(selectedCard.last4 || "");
    setMetaColor(selectedCard.color || "slate");
    setMetaKind(selectedCard.kind || "bank");
  }, [selectedCard?.id]);

  useEffect(() => {
    if (!selectedCard) return;
    setBalanceDraft(String(selectedCard.balance ?? 0));
  }, [selectedCard?.balance]);

  useEffect(() => {
    if (!addOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setAddError("");
        setAddOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addOpen]);

  // New account modal state
  const [newName, setNewName] = useState("");
  const [newInst, setNewInst] = useState("");
  const [newKind, setNewKind] = useState("bank");
  const [newBalance, setNewBalance] = useState("0");
  const [newLast4, setNewLast4] = useState("");
  const [newColor, setNewColor] = useState("orange");

  // Auto-account anchor / direct edit state
  const [saldoBcaDraft, setSaldoBcaDraft] = useState(String(summary.saldoBca));
  const [cashRdnDraft, setCashRdnDraft] = useState(String(summary.cashRdn));
  const [tagihanCcDraft, setTagihanCcDraft] = useState(String(summary.tagihanCc));
  const [anchorTargets, setAnchorTargets] = useState({ BCA: true, RDN: true, CC: true });
  const [savingAnchor, setSavingAnchor] = useState(false);

  useEffect(() => {
    setSaldoBcaDraft(String(summary.saldoBca));
    setCashRdnDraft(String(summary.cashRdn));
    setTagihanCcDraft(String(summary.tagihanCc));
  }, [summary.saldoBca, summary.cashRdn, summary.tagihanCc]);

  // Transfer state (Pelunasan CC / Tarik RDN)
  const [cfKind, setCfKind] = useState("CC_PAYMENT");
  const [cfAmount, setCfAmount] = useState("");
  const [cfDesc, setCfDesc] = useState("Pelunasan Kartu Kredit BCA");
  const [savingCf, setSavingCf] = useState(false);

  function handleSaveManualBalance(e) {
    e.preventDefault();
    if (!selectedCard || selectedCard.auto || !onUpdateManualAccounts) return;
    playSoftClick();
    const nextBal = Math.round(Number(balanceDraft) || 0);
    const updated = manualAccounts.map((acc) =>
      acc.id === selectedCard.id
        ? { ...acc, balance: nextBal, updatedAt: new Date().toISOString() }
        : acc
    );
    onUpdateManualAccounts(updated, `Saldo ${selectedCard.name} diperbarui.`);
  }

  const [addError, setAddError] = useState("");
  const [metaError, setMetaError] = useState("");

  function handleSaveManualMeta(e) {
    e.preventDefault();
    if (!selectedCard || selectedCard.auto || !onUpdateManualAccounts) return;
    const trimmedName = metaName.trim() || selectedCard.name;
    const dup = summary.cards.some(
      (c) =>
        c.id !== selectedCard.id &&
        String(c.name || "").trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (dup) {
      setMetaError(`Nama rekening "${trimmedName}" sudah ada.`);
      return;
    }
    setMetaError("");
    playSoftClick();
    const updated = manualAccounts.map((acc) =>
      acc.id === selectedCard.id
        ? {
            ...acc,
            name: trimmedName,
            institution: metaInst.trim() || acc.institution,
            last4: metaLast4.trim().slice(0, 8).toUpperCase() || acc.last4,
            color: metaColor,
            kind: metaKind,
            updatedAt: new Date().toISOString()
          }
        : acc
    );
    onUpdateManualAccounts(updated, `Detail ${trimmedName} disimpan.`);
    setEditingMeta(false);
  }

  function handleDeleteManualCard(card) {
    if (!card || card.auto || !onUpdateManualAccounts) return;
    if (
      typeof window !== "undefined" &&
      typeof window.confirm === "function" &&
      !window.confirm(`Hapus rekening "${card.name}" dari Dompet?`)
    ) {
      return;
    }
    playSoftClick();
    const next = manualAccounts.filter((acc) => acc.id !== card.id);
    onUpdateManualAccounts(next, `${card.name} dihapus dari dompet.`);
    setSelectedId("auto_bca");
  }

  function handleApplyTemplate(tpl) {
    playSoftClick();
    setAddError("");
    setNewName(tpl.name);
    setNewInst(tpl.institution);
    setNewKind(tpl.kind);
    setNewColor(tpl.color);
    setNewLast4(tpl.last4);
  }

  function handleAddManualAccount(e) {
    e.preventDefault();
    if (!onUpdateManualAccounts) return;
    const cleanName = newName.trim() || "Rekening Baru";
    const dup = summary.cards.some(
      (c) => String(c.name || "").trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (dup) {
      setAddError(`Rekening "${cleanName}" sudah terdaftar di Dompet.`);
      return;
    }
    setAddError("");
    playSoftClick();
    const created = {
      id: `manual_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      institution: newInst.trim() || getKindLabel(newKind),
      kind: newKind,
      balance: Math.round(Number(newBalance) || 0),
      last4: newLast4.trim().slice(0, 8).toUpperCase() || "MANUAL",
      color: newColor,
      updatedAt: new Date().toISOString()
    };
    const next = [...manualAccounts, created];
    onUpdateManualAccounts(next, `${created.name} ditambahkan ke Dompet.`);
    setSelectedId(created.id);
    setAddOpen(false);
    setNewName("");
    setNewInst("");
    setNewBalance("0");
    setNewLast4("");
  }

  async function handleSaveAutoAnchors(e) {
    e.preventDefault();
    if (!onSaveCashAnchors && !onSaveCashPosition) return;
    setSavingAnchor(true);
    try {
      const bcaVal = Math.round(Number(saldoBcaDraft) || 0);
      const rdnVal = Math.round(Number(cashRdnDraft) || 0);
      const ccVal = Math.round(Number(tagihanCcDraft) || 0);
      const nowMs = Date.now();
      const anchorsToSave = [];
      if (anchorTargets.BCA) {
        anchorsToSave.push({ account: "BCA", anchor_date_ms: nowMs, anchor_amount: bcaVal });
      }
      if (anchorTargets.RDN) {
        anchorsToSave.push({ account: "RDN", anchor_date_ms: nowMs, anchor_amount: rdnVal });
      }
      if (anchorTargets.CC) {
        anchorsToSave.push({ account: "CC", anchor_date_ms: nowMs, anchor_amount: ccVal });
      }
      if (onSaveCashAnchors && anchorsToSave.length > 0) {
        await onSaveCashAnchors(
          anchorsToSave,
          anchorsToSave.length < 3
            ? `Anchor Partial (${anchorsToSave.map((a) => a.account).join("+")})`
            : "Kalibrasi Anchor Dompet"
        );
      } else if (onSaveCashPosition) {
        await onSaveCashPosition({
          saldo_bca: anchorTargets.BCA ? bcaVal : summary.saldoBca,
          cash_rdn: anchorTargets.RDN ? rdnVal : summary.cashRdn,
          tagihan_cc: anchorTargets.CC ? ccVal : summary.tagihanCc,
          aktual_cash:
            (anchorTargets.BCA ? bcaVal : summary.saldoBca) +
            (anchorTargets.RDN ? rdnVal : summary.cashRdn) -
            (anchorTargets.CC ? ccVal : summary.tagihanCc),
          keterangan: "Update via Dompet Multi-Rekening"
        });
      }
      setAnchorPanelOpen(false);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingAnchor(false);
    }
  }

  async function handleSubmitTransfer(e) {
    e.preventDefault();
    if (!onAddCashTransfer) return;
    const amt = Math.round(Number(cfAmount) || 0);
    if (amt <= 0) return;
    const draftAmt = cfAmount;
    const draftDesc = cfDesc;
    const draftKind = cfKind;
    setSavingCf(true);
    try {
      await onAddCashTransfer(
        {
          date_ms: Date.now(),
          kind: draftKind,
          amount: amt,
          desc:
            draftDesc.trim() ||
            (draftKind === "CC_PAYMENT" ? "Pelunasan Kartu Kredit BCA" : "Tarik Dana RDN ke BCA")
        },
        false,
        {
          background: true,
          onError: () => {
            setCfKind(draftKind);
            setCfAmount(draftAmt);
            setCfDesc(draftDesc);
            setTransferOpen(true);
          }
        }
      );
      setCfAmount("");
      setTransferOpen(false);
    } catch (_) {
      // Error toast surfaced by parent handler
    } finally {
      setSavingCf(false);
    }
  }

  const autoBreakdown = selectedCard?.auto
    ? liveCashState?.breakdown?.[selectedCard.anchorKey]
    : null;

  return (
    <div className="wl-page">
      {/* Top Bar */}
      <div className="wl-topbar">
        <div className="wl-top-left">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              playSoftClick();
              onBack?.();
            }}
          >
            <ArrowLeft size={14} />
            <span>Ringkasan</span>
          </button>
          <div>
            <h2 className="wl-title">Dompet & Multi-Rekening</h2>
            <p className="wl-sub muted">
              Auto-sync RK BCA, RDN, CC BCA + rekening bank lain & e-money
            </p>
          </div>
        </div>

        <div className="wl-top-actions">
          <div className="wl-view-toggle" role="group" aria-label="Mode tampilan kartu">
            <button
              type="button"
              className={`wl-toggle-btn ${deckView === "grid" ? "is-active" : ""}`}
              onClick={() => {
                playSoftClick();
                setDeckView("grid");
              }}
              title="Tampilan Grid"
            >
              <LayoutGrid size={13} />
              <span>Grid</span>
            </button>
            <button
              type="button"
              className={`wl-toggle-btn ${deckView === "stack" ? "is-active" : ""}`}
              onClick={() => {
                playSoftClick();
                setDeckView("stack");
              }}
              title="Tampilan Apple Wallet Stack"
            >
              <Layers size={13} />
              <span>Wallet</span>
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              playSoftClick();
              setAddOpen(true);
            }}
          >
            <Plus size={14} />
            <span>Tambah Rekening</span>
          </button>
        </div>
      </div>

      {/* Inline Anchor Drawer */}
      {anchorPanelOpen && (
        <form className="wl-inline-drawer" onSubmit={handleSaveAutoAnchors}>
          <div className="wl-drawer-head">
            <strong>Kalibrasi Saldo Anchor Otomatis (Bisa Partial)</strong>
            <button type="button" className="btn-icon" onClick={() => setAnchorPanelOpen(false)}>
              <X size={15} />
            </button>
          </div>
          <div className="wl-template-strip">
            {[
              { key: "BCA", label: "RK BCA" },
              { key: "RDN", label: "RDN" },
              { key: "CC", label: "CC BCA" }
            ].map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={`wl-tpl-chip ${anchorTargets[opt.key] ? "is-active" : ""}`}
                onClick={() =>
                  setAnchorTargets((prev) => {
                    const next = { ...prev, [opt.key]: !prev[opt.key] };
                    return next.BCA || next.RDN || next.CC ? next : prev;
                  })
                }
              >
                {anchorTargets[opt.key] ? "✓ " : ""}
                {opt.label}
              </button>
            ))}
            <button
              type="button"
              className="wl-tpl-chip"
              onClick={() => setAnchorTargets({ BCA: true, RDN: false, CC: false })}
            >
              RK BCA Saja
            </button>
            <button
              type="button"
              className="wl-tpl-chip"
              onClick={() => setAnchorTargets({ BCA: false, RDN: true, CC: false })}
            >
              RDN Saja
            </button>
            <button
              type="button"
              className="wl-tpl-chip"
              onClick={() => setAnchorTargets({ BCA: true, RDN: true, CC: true })}
            >
              Semua (3)
            </button>
          </div>
          <div className="wl-drawer-grid">
            <label className="wl-field" style={{ opacity: anchorTargets.BCA ? 1 : 0.45 }}>
              <span>Saldo RK BCA (Rp)</span>
              <input
                type="number"
                disabled={!anchorTargets.BCA}
                value={saldoBcaDraft}
                onChange={(e) => setSaldoBcaDraft(e.target.value)}
              />
            </label>
            <label className="wl-field" style={{ opacity: anchorTargets.RDN ? 1 : 0.45 }}>
              <span>Cash RDN Stockbit (Rp)</span>
              <input
                type="number"
                disabled={!anchorTargets.RDN}
                value={cashRdnDraft}
                onChange={(e) => setCashRdnDraft(e.target.value)}
              />
            </label>
            <label className="wl-field" style={{ opacity: anchorTargets.CC ? 1 : 0.45 }}>
              <span>Tagihan CC BCA (Rp, bisa minus jika lebih bayar)</span>
              <input
                type="number"
                disabled={!anchorTargets.CC}
                value={tagihanCcDraft}
                onChange={(e) => setTagihanCcDraft(e.target.value)}
              />
            </label>
          </div>
          <div className="wl-drawer-foot">
            <span className="muted">
              Anchor menjadi patokan hitung otomatis dari transaksi setelahnya.
            </span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingAnchor}>
              <Check size={14} />
              <span>{savingAnchor ? "Menyimpan..." : "Simpan Anchor"}</span>
            </button>
          </div>
        </form>
      )}

      {/* Inline Transfer Drawer */}
      {transferOpen && (
        <form className="wl-inline-drawer" onSubmit={handleSubmitTransfer}>
          <div className="wl-drawer-head">
            <strong>Catat Mutasi Internal (Pelunasan CC / Tarik RDN)</strong>
            <button type="button" className="btn-icon" onClick={() => setTransferOpen(false)}>
              <X size={15} />
            </button>
          </div>
          <div className="wl-drawer-grid">
            <label className="wl-field">
              <span>Jenis Mutasi</span>
              <select
                value={cfKind}
                onChange={(e) => {
                  const next = e.target.value;
                  setCfKind(next);
                  setCfDesc(
                    next === "CC_PAYMENT" ? "Pelunasan Kartu Kredit BCA" : "Tarik Dana RDN ke BCA"
                  );
                }}
              >
                <option value="CC_PAYMENT">Pelunasan CC (BCA → CC BCA)</option>
                <option value="RDN_WITHDRAW">Tarik RDN (RDN → RK BCA)</option>
              </select>
            </label>
            <label className="wl-field">
              <span>Nominal (Rp)</span>
              <input
                type="number"
                min="1"
                required
                placeholder="Contoh: 1500000"
                value={cfAmount}
                onChange={(e) => setCfAmount(e.target.value)}
              />
            </label>
            <label className="wl-field">
              <span>Catatan</span>
              <input
                type="text"
                value={cfDesc}
                onChange={(e) => setCfDesc(e.target.value)}
              />
            </label>
          </div>
          <div className="wl-drawer-foot">
            <span className="muted">
              Mutasi internal otomatis memperbarui saldo RK BCA & CC/RDN tanpa dihitung sebagai pengeluaran.
            </span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingCf}>
              <Check size={14} />
              <span>{savingCf ? "Mencatat..." : "Catat Mutasi"}</span>
            </button>
          </div>
        </form>
      )}

      {/* Main Split: Grid / Apple Wallet Stack + Inspector */}
      <div className={`wl-stage ${deckView === "grid" ? "is-grid-mode" : ""}`}>
        <div className={`wl-deck ${deckView === "grid" ? "is-grid" : "is-stack"}`}>
          {summary.cards.map((card, idx) => {
            const theme = WALLET_CARD_THEMES[card.color] || WALLET_CARD_THEMES.slate;
            const isSelected = selectedCard?.id === card.id;
            return (
              <button
                key={card.id}
                type="button"
                className={`wl-card ${isSelected ? "is-selected" : ""} ${
                  card.auto ? "is-auto" : "is-manual"
                }`}
                style={{
                  background: theme.bg,
                  "--wl-accent": theme.accent,
                  zIndex: isSelected ? summary.cards.length + 5 : idx + 1
                }}
                onClick={() => {
                  playSoftClick();
                  handleSelectCard(card);
                }}
              >
                <div className="wl-card-top">
                  <div className="wl-card-brand">
                    <span className="wl-card-name">{card.name}</span>
                    <span className="wl-card-inst">{card.institution}</span>
                  </div>
                  <div className="wl-card-badges">
                    <span className={`wl-mode-badge ${card.auto ? "is-auto" : "is-manual"}`}>
                      {card.auto ? "Auto" : "Manual"}
                    </span>
                    <Wifi size={14} className="wl-nfc-icon" />
                  </div>
                </div>

                <div className="wl-card-mid">
                  <span className="wl-card-bal-label">
                    {card.isLiability
                      ? card.balance < 0
                        ? "Kelebihan Bayar (Credit)"
                        : "Tagihan Berjalan"
                      : "Saldo Tersedia"}
                  </span>
                  <div className="wl-card-bal num-cell">
                    {mask(formatRp(card.balance))}
                  </div>
                </div>

                <div className="wl-card-foot">
                  <span className="wl-card-num">•••• {card.last4}</span>
                  <span className="wl-card-kind">
                    {card.isLiability ? "Kewajiban" : getKindLabel(card.kind)}
                  </span>
                </div>
              </button>
            );
          })}

          <button
            type="button"
            className="wl-add-card-slot"
            onClick={() => {
              playSoftClick();
              setAddOpen(true);
            }}
          >
            <Plus size={18} />
            <span>Tambah Bank / E-Money Manual</span>
          </button>
        </div>

        {/* Selected Card Inspector */}
        {selectedCard && (
          <div className="wl-inspector">
            <div className="wl-insp-head">
              <div>
                <div className="wl-insp-kicker">
                  <span
                    className="wl-dot"
                    style={{
                      backgroundColor:
                        (WALLET_CARD_THEMES[selectedCard.color] || WALLET_CARD_THEMES.slate).accent
                    }}
                  />
                  <span>
                    {selectedCard.auto ? "Sinkronisasi Otomatis" : "Input Saldo Manual"} ·{" "}
                    {selectedCard.institution}
                  </span>
                </div>
                <h3 className="wl-insp-title">{selectedCard.name}</h3>
              </div>
              {!selectedCard.auto && (
                <div className="wl-insp-tools">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      playSoftClick();
                      setEditingMeta((v) => !v);
                    }}
                    title="Ubah nama / warna kartu"
                  >
                    <Pencil size={13} />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm text-danger"
                    onClick={() => handleDeleteManualCard(selectedCard)}
                    title="Hapus rekening"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
            </div>

            <div className="wl-insp-balance-box">
              <span className="muted">
                {selectedCard.isLiability ? "Posisi Tagihan CC" : "Saldo Saat Ini"}
              </span>
              <strong className="num-cell">{mask(formatRp(selectedCard.balance))}</strong>
            </div>

            {selectedCard.auto ? (
              <div className="wl-auto-detail">
                {autoBreakdown?.anchored ? (
                  <div className="wl-breakdown-list">
                    <div className="wl-br-row">
                      <span>Anchor ({autoBreakdown.anchorDateStr})</span>
                      <strong className="num-cell">{mask(formatRp(autoBreakdown.anchorAmount))}</strong>
                    </div>
                    {selectedCard.anchorKey === "BCA" && (
                      <>
                        <div className="wl-br-row">
                          <span>Uang Masuk</span>
                          <strong className="num-cell text-success">
                            +{mask(formatRp(autoBreakdown.inflow))}
                          </strong>
                        </div>
                        <div className="wl-br-row">
                          <span>Belanja / Keluar</span>
                          <strong className="num-cell text-danger">
                            -{mask(formatRp(autoBreakdown.outflow))}
                          </strong>
                        </div>
                        <div className="wl-br-row">
                          <span>Bayar CC</span>
                          <strong className="num-cell">
                            -{mask(formatRp(autoBreakdown.ccPaid))}
                          </strong>
                        </div>
                      </>
                    )}
                    {selectedCard.anchorKey === "RDN" && (
                      <>
                        <div className="wl-br-row">
                          <span>Top Up + Jual + Dividen</span>
                          <strong className="num-cell text-success">
                            +{mask(formatRp(autoBreakdown.depositTotal + autoBreakdown.sellTotal + autoBreakdown.dividendTotal))}
                          </strong>
                        </div>
                        <div className="wl-br-row">
                          <span>Beli Saham / Obligasi + Tarik</span>
                          <strong className="num-cell text-danger">
                            -{mask(formatRp(autoBreakdown.buyTotal + autoBreakdown.withdrawTotal))}
                          </strong>
                        </div>
                      </>
                    )}
                    {selectedCard.anchorKey === "CC" && (
                      <>
                        <div className="wl-br-row">
                          <span>Pemakaian CC</span>
                          <strong className="num-cell text-danger">
                            +{mask(formatRp(autoBreakdown.spendTotal))}
                          </strong>
                        </div>
                        <div className="wl-br-row">
                          <span>Refund + Pelunasan</span>
                          <strong className="num-cell text-success">
                            -{mask(formatRp(autoBreakdown.refundTotal + autoBreakdown.paidTotal))}
                          </strong>
                        </div>
                      </>
                    )}
                    <div className="wl-br-row is-total">
                      <span>Delta Live ({autoBreakdown.txCount || autoBreakdown.eventCount || 0} mutasi)</span>
                      <strong className="num-cell">
                        {autoBreakdown.delta >= 0 ? "+" : ""}
                        {mask(formatRp(autoBreakdown.delta))}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <p className="muted" style={{ fontSize: "0.78rem", lineHeight: 1.5 }}>
                    Rekening ini otomatis tersinkron dengan mutasi BCA/RDN/CC. Klik{" "}
                    <strong>Atur Anchor Auto</strong> di atas jika ingin kalibrasi ulang saldo awal.
                  </p>
                )}

                <div className="wl-insp-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      playSoftClick();
                      setAnchorPanelOpen(true);
                    }}
                  >
                    <RefreshCw size={13} />
                    <span>Kalibrasi Anchor</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      playSoftClick();
                      setTransferOpen(true);
                    }}
                  >
                    <ArrowLeftRight size={13} />
                    <span>Catat Pelunasan / Tarik</span>
                  </button>
                </div>

                {cashTransfers.length > 0 && (
                  <div className="wl-recent-cf">
                    <div className="wl-recent-cf-title">Mutasi Internal Terakhir</div>
                    {[...cashTransfers]
                      .sort((a, b) => (Number(b.date_ms) || 0) - (Number(a.date_ms) || 0))
                      .slice(0, 12)
                      .map((cf, i) => (
                        <div key={cf._id || cf.ref_no || i} className="wl-cf-row">
                          <span>
                            {cf.kind === "CC_PAYMENT" ? "Bayar CC" : "Tarik RDN"} ·{" "}
                            <small className="muted">
                              {cf.date_str || "-"}
                              {cf.source ? ` · ${cf.source}` : ""}
                            </small>
                          </span>
                          <div className="wl-cf-right">
                            <strong className="num-cell">{mask(formatCompactRp(cf.amount))}</strong>
                            {onDeleteCashTransfer && (cf.ref_no || cf.date_ms) && (
                              <button
                                type="button"
                                className="btn-icon"
                                onClick={() => onDeleteCashTransfer(cf)}
                                title="Hapus mutasi"
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="wl-manual-detail">
                {editingMeta ? (
                  <form className="wl-meta-form" onSubmit={handleSaveManualMeta}>
                    <label className="wl-field">
                      <span>Nama Rekening</span>
                      <input
                        type="text"
                        value={metaName}
                        onChange={(e) => setMetaName(e.target.value)}
                        required
                      />
                    </label>
                    <label className="wl-field">
                      <span>Institusi / Bank</span>
                      <input
                        type="text"
                        value={metaInst}
                        onChange={(e) => setMetaInst(e.target.value)}
                      />
                    </label>
                    <div className="wl-two-col">
                      <label className="wl-field">
                        <span>Jenis</span>
                        <select value={metaKind} onChange={(e) => setMetaKind(e.target.value)}>
                          {WALLET_ACCOUNT_KINDS.map((k) => (
                            <option key={k.id} value={k.id}>
                              {k.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="wl-field">
                        <span>Label / 4 Digit</span>
                        <input
                          type="text"
                          maxLength={8}
                          value={metaLast4}
                          onChange={(e) => setMetaLast4(e.target.value)}
                        />
                      </label>
                    </div>
                    <div className="wl-color-row">
                      {Object.entries(WALLET_CARD_THEMES).map(([cKey, cVal]) => (
                        <button
                          key={cKey}
                          type="button"
                          className={`wl-color-swatch ${metaColor === cKey ? "is-active" : ""}`}
                          style={{ background: cVal.bg }}
                          onClick={() => setMetaColor(cKey)}
                          title={cVal.label}
                        />
                      ))}
                    </div>
                    <div className="wl-insp-actions">
                      <button type="submit" className="btn btn-primary btn-sm">
                        <Check size={13} />
                        <span>Simpan Detail</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setMetaError("");
                          setEditingMeta(false);
                        }}
                      >
                        Batal
                      </button>
                    </div>
                    {metaError && (
                      <div className="error-box" role="alert" style={{ marginTop: "0.45rem" }}>
                        {metaError}
                      </div>
                    )}
                  </form>
                ) : (
                  <form className="wl-balance-form" onSubmit={handleSaveManualBalance}>
                    <label className="wl-field">
                      <span>Update Saldo Manual (Rp)</span>
                      <input
                        type="number"
                        value={balanceDraft}
                        onChange={(e) => setBalanceDraft(e.target.value)}
                        placeholder="0"
                      />
                    </label>
                    <div className="wl-quick-bumps">
                      {[50_000, 100_000, 500_000, 1_000_000].map((inc) => (
                        <button
                          key={inc}
                          type="button"
                          className="wl-bump-chip"
                          onClick={() => {
                            playSoftClick();
                            setBalanceDraft(String((Number(balanceDraft) || 0) + inc));
                          }}
                        >
                          +{formatCompactRp(inc).replace("Rp ", "")}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="wl-bump-chip"
                        onClick={() => {
                          playSoftClick();
                          setBalanceDraft("0");
                        }}
                      >
                        Reset 0
                      </button>
                    </div>
                    <div className="wl-insp-actions">
                      <button type="submit" className="btn btn-primary btn-sm">
                        <Check size={14} />
                        <span>Simpan Saldo</span>
                      </button>
                    </div>
                    <p className="muted" style={{ fontSize: "0.72rem", marginTop: "0.5rem" }}>
                      Saldo rekening manual otomatis masuk ke hitungan <strong>Cash Bersih</strong> &{" "}
                      <strong>Aset Bersih</strong> di Ringkasan serta terbaca oleh AI Advisor.
                    </p>
                  </form>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact Bottom Total Cash Bersih */}
      <div className="wl-bottom-total">
        <div className="wl-bottom-total-left">
          <span className="wl-bottom-lbl">Total Cash Bersih</span>
          <strong className={`wl-bottom-val num-cell ${summary.cashBersih < 0 ? "text-danger" : ""}`}>
            <RollingNumber
              value={summary.cashBersih}
              formatter={formatRpWhole}
              masked={isMasked}
              maskFn={mask}
            />
          </strong>
        </div>
        <div className="wl-hero-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              playSoftClick();
              setTransferOpen((v) => !v);
              setAnchorPanelOpen(false);
            }}
          >
            <ArrowLeftRight size={13} />
            <span>Pelunasan CC / Tarik RDN</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              playSoftClick();
              setAnchorPanelOpen((v) => !v);
              setTransferOpen(false);
            }}
          >
            <SlidersHorizontal size={13} />
            <span>Atur Anchor Auto</span>
          </button>
        </div>
      </div>

      {/* Add Account Modal */}
      {addOpen && (
        <div
          className="wl-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Tambah Rekening Manual"
          onClick={() => setAddOpen(false)}
        >
          <div className="wl-modal" onClick={(e) => e.stopPropagation()}>
            <div className="wl-drawer-head">
              <strong>Tambah Rekening / E-Money</strong>
              <button type="button" className="btn-icon" onClick={() => setAddOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="wl-template-strip">
              {WALLET_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.name}
                  type="button"
                  className={`wl-tpl-chip ${newName === tpl.name ? "is-active" : ""}`}
                  onClick={() => handleApplyTemplate(tpl)}
                >
                  {tpl.name}
                </button>
              ))}
            </div>

            <form onSubmit={handleAddManualAccount} className="wl-add-form">
              <div className="wl-two-col">
                <label className="wl-field">
                  <span>Nama Rekening / Dompet</span>
                  <input
                    type="text"
                    required
                    placeholder="Mis. SeaBank / GoPay"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <label className="wl-field">
                  <span>Jenis</span>
                  <select value={newKind} onChange={(e) => setNewKind(e.target.value)}>
                    {WALLET_ACCOUNT_KINDS.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="wl-two-col">
                <label className="wl-field">
                  <span>Saldo Awal (Rp)</span>
                  <input
                    type="number"
                    value={newBalance}
                    onChange={(e) => setNewBalance(e.target.value)}
                  />
                </label>
                <label className="wl-field">
                  <span>4 Digit / Kode Kartu</span>
                  <input
                    type="text"
                    maxLength={8}
                    placeholder="Mis. 8810 / GOPAY"
                    value={newLast4}
                    onChange={(e) => setNewLast4(e.target.value)}
                  />
                </label>
              </div>
              <label className="wl-field">
                <span>Institusi (Opsional)</span>
                <input
                  type="text"
                  placeholder="Mis. SeaBank Indonesia"
                  value={newInst}
                  onChange={(e) => setNewInst(e.target.value)}
                />
              </label>
              <div className="wl-field">
                <span>Tema Warna Kartu</span>
                <div className="wl-color-row">
                  {Object.entries(WALLET_CARD_THEMES).map(([cKey, cVal]) => (
                    <button
                      key={cKey}
                      type="button"
                      className={`wl-color-swatch ${newColor === cKey ? "is-active" : ""}`}
                      style={{ background: cVal.bg }}
                      onClick={() => setNewColor(cKey)}
                      title={cVal.label}
                    />
                  ))}
                </div>
              </div>
              <div className="wl-modal-foot">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setAddError("");
                    setAddOpen(false);
                  }}
                >
                  Batal
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  <Plus size={14} />
                  <span>Tambahkan ke Wallet</span>
                </button>
              </div>
              {addError && (
                <div className="error-box" role="alert">
                  {addError}
                </div>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
