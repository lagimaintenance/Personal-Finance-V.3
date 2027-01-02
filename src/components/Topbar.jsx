import React, { useEffect, useRef, useState } from "react";
import {
  RefreshCw,
  Sun,
  Moon,
  LogOut,
  Sparkles,
  HardDriveDownload,
  Volume2,
  VolumeX,
  MoreHorizontal,
  X,
  ShieldAlert
} from "lucide-react";

function BrandSilhouette({ size = 20, idSuffix = "main" }) {
  const maskId = `pf-silhouette-mask-${idSuffix}`;
  return (
    <svg
      className="brand-silhouette-svg"
      viewBox="96 88 320 340"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <defs>
        <mask id={maskId}>
          <rect x="0" y="0" width="512" height="512" fill="#000" />
          <path
            d="M 214 174 C 206 154 190 134 196 118 C 202 104 228 108 242 118 C 250 124 262 124 270 118 C 284 108 310 104 316 118 C 322 134 306 154 298 174 C 296 178 216 178 214 174 Z"
            fill="#fff"
          />
          <rect x="204" y="183" width="104" height="20" rx="10" fill="#a1a1aa" />
          <path
            d="M 210 212 L 302 212 C 324 224 392 268 392 328 C 392 382 350 408 296 408 L 216 408 C 162 408 120 382 120 328 C 120 268 188 224 210 212 Z"
            fill="#fff"
          />
          <line
            x1="256"
            y1="254"
            x2="256"
            y2="370"
            stroke="#000"
            strokeWidth="16"
            strokeLinecap="round"
          />
          <path
            d="M 280 286 C 276 272 262 266 250 268 C 234 270 228 282 232 294 C 236 306 252 310 264 314 C 280 320 286 332 280 344 C 274 356 258 360 242 356 C 234 354 229 348 228 342"
            fill="none"
            stroke="#000"
            strokeWidth="18"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </mask>
      </defs>
      <rect x="0" y="0" width="512" height="512" fill="currentColor" mask={`url(#${maskId})`} />
    </svg>
  );
}

const syncLabels = {
  loading: "Sync…",
  history: "Riwayat…",
  failed: "Cek data",
  demo: "Demo",
  live: "Live"
};

export default function Topbar({
  tabs,
  activeTab,
  onSelectTab,
  syncStatus,
  syncPhase,
  syncing,
  theme,
  soundEnabled = true,
  onToggleSound,
  onSync,
  onToggleTheme,
  onOpenBackup,
  onLogout,
  onOpenAi,
  onOpenMorningGuard,
  morningAlertCount = 0,
  zenLocked = false
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [hiddenOnScroll, setHidden] = useState(false);

  // Keep scroll updates inside the navigation. Accumulate small trackpad moves.
  useEffect(() => {
    setHidden(false);
    if (zenLocked || menuOpen) return;
    let last = Math.max(0, window.scrollY);
    let frame = 0;
    function update() {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      if (y <= 30 || y < last - 8) setHidden(false);
      else if (y > last + 10 && y > 60) setHidden(true);
      else return;
      last = y;
    }
    function scroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", scroll);
      cancelAnimationFrame(frame);
    };
  }, [activeTab, zenLocked, menuOpen]);
  const pillRef = useRef(null);
  const syncTone = syncPhase === "failed" ? "warn" : syncing ? "syncing" : "ok";
  const shortSyncLabel = syncLabels[syncPhase];

  useEffect(() => {
    if (zenLocked) setMenuOpen(false);
  }, [zenLocked]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleKey = (e) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const handlePointerDown = (e) => {
      if (pillRef.current && !pillRef.current.contains(e.target)) {
        // Ignore clicks inside the mobile bottom dock/sheet which handles its own backdrop
        if (!e.target.closest(".mobile-bottom-dock") && !e.target.closest(".mobile-utility-sheet")) {
          setMenuOpen(false);
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKey);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [menuOpen]);

  const runAction = (fn) => {
    setMenuOpen(false);
    if (typeof fn === "function") fn();
  };

  return (
    <>
      {/* Desktop: Floating Glass Pill (Mobile uses Zero Topbar) */}
      <header
        inert={zenLocked}
        className={`topbar ${zenLocked ? "is-zen-hidden" : ""} ${
          !zenLocked && hiddenOnScroll && !menuOpen ? "is-scroll-hidden" : ""
        }`}
      >
        <div className="topbar-inner" ref={pillRef}>
          <div className="topbar-left">
            <button
              type="button"
              className="brand-silhouette-btn"
              onClick={() => {
                setMenuOpen(false);
                onSelectTab("overview");
              }}
              title={`Personal Finance · ${syncStatus}`}
              aria-label="Personal Finance — Ke Ringkasan"
            >
              <BrandSilhouette size={18} idSuffix="desktop" />
            </button>
            <span className={`pill-status-chip tone-${syncTone}`} title={syncStatus}>
              <span className={`pill-sync-dot tone-${syncTone}`} aria-hidden="true" />
              <span>{shortSyncLabel}</span>
            </span>
          </div>

          <nav className="ed-nav nav-desktop" aria-label="Dashboard">
            {tabs.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`ed-nav-item ${activeTab === t.id ? "active" : ""}`}
                  onClick={() => {
                    setMenuOpen(false);
                    onSelectTab(t.id);
                  }}
                >
                  <Icon size={16} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="topbar-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={() => runAction(onSync)}
              disabled={syncing}
              title={`Sinkronkan Data (${syncStatus})`}
              aria-label="Sinkronkan Data"
            >
              <RefreshCw size={16} className={syncing ? "spin" : ""} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => runAction(onOpenAi)}
              title="AI Agent"
              aria-label="AI Agent"
            >
              <Sparkles size={16} />
            </button>

            <button
              type="button"
              className={`icon-btn ${menuOpen ? "is-open" : ""}`}
              onClick={() => setMenuOpen((prev) => !prev)}
              title="Menu Utilitas"
              aria-label="Menu Utilitas"
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X size={14} /> : <MoreHorizontal size={16} />}
            </button>
          </div>

          {menuOpen && !zenLocked && (
            <div className="desktop-utility-popover" role="menu" aria-label="Menu Utilitas">
              <div className="utility-status-row">
                <span className={`pill-sync-dot tone-${syncTone}`} aria-hidden="true" />
                <span className="utility-status-text">{syncStatus}</span>
              </div>

              <button
                type="button"
                className="utility-menu-btn"
                onClick={() => runAction(onOpenBackup)}
                role="menuitem"
              >
                <HardDriveDownload size={16} />
                <span>Export &amp; Recap PDF</span>
              </button>

              {onOpenMorningGuard && (
                <button
                  type="button"
                  className="utility-menu-btn"
                  onClick={() => runAction(onOpenMorningGuard)}
                  role="menuitem"
                >
                  <ShieldAlert size={16} />
                  <span>Morning Guard</span>
                  {morningAlertCount > 0 && (
                    <span className="utility-badge is-alert">{morningAlertCount}</span>
                  )}
                </button>
              )}

              {onToggleSound && (
                <button
                  type="button"
                  className="utility-menu-btn"
                  onClick={() => runAction(onToggleSound)}
                  role="menuitem"
                >
                  {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  <span>Efek Suara</span>
                  <span className="utility-badge">{soundEnabled ? "ON" : "OFF"}</span>
                </button>
              )}

              <button
                type="button"
                className="utility-menu-btn"
                onClick={() => runAction(onToggleTheme)}
                role="menuitem"
              >
                {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
                <span>{theme === "dark" ? "Mode Terang" : "Mode Gelap"}</span>
              </button>

              <div className="utility-sep" />

              <button
                type="button"
                className="utility-menu-btn is-danger"
                onClick={() => runAction(onLogout)}
                role="menuitem"
              >
                <LogOut size={16} />
                <span>Keluar Sesi</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Mobile-only Quick Utility Sheet */}
      {menuOpen && !zenLocked && (
        <>
          <div
            className="mobile-utility-backdrop"
            onClick={() => setMenuOpen(false)}
            aria-hidden="true"
          />
          <div
            className="mobile-utility-sheet"
            role="dialog"
            aria-label="Menu Utilitas Mobile"
          >
            <div className="mobile-sheet-header">
              <div className="mobile-sheet-brand">
                <BrandSilhouette size={18} idSuffix="sheet" />
                <span>Personal Finance</span>
              </div>
              <div className="utility-status-pill">
                <span className={`pill-sync-dot tone-${syncTone}`} aria-hidden="true" />
                <span>{syncStatus}</span>
              </div>
            </div>

            <div className="mobile-sheet-grid">
              <button
                type="button"
                className="mobile-quick-tile"
                onClick={() => runAction(onSync)}
                disabled={syncing}
              >
                <RefreshCw size={16} className={syncing ? "spin" : ""} />
                <span>{syncing ? "Menyinkronkan..." : "Sinkronkan Data"}</span>
              </button>

              <button
                type="button"
                className="mobile-quick-tile is-accent"
                onClick={() => runAction(onOpenAi)}
              >
                <Sparkles size={16} />
                <span>AI Agent</span>
              </button>
            </div>

            <div className="mobile-sheet-list">
              <button
                type="button"
                className="utility-menu-btn"
                onClick={() => runAction(onOpenBackup)}
              >
                <HardDriveDownload size={16} />
                <span>Export &amp; Recap PDF</span>
              </button>

              {onOpenMorningGuard && (
                <button
                  type="button"
                  className="utility-menu-btn"
                  onClick={() => runAction(onOpenMorningGuard)}
                >
                  <ShieldAlert size={16} />
                  <span>Morning Guard Pagi</span>
                  {morningAlertCount > 0 && (
                    <span className="utility-badge is-alert">{morningAlertCount}</span>
                  )}
                </button>
              )}

              {onToggleSound && (
                <button
                  type="button"
                  className="utility-menu-btn"
                  onClick={() => runAction(onToggleSound)}
                >
                  {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                  <span>Efek Suara Taktil</span>
                  <span className="utility-badge">{soundEnabled ? "ON" : "OFF"}</span>
                </button>
              )}

              <button
                type="button"
                className="utility-menu-btn"
                onClick={() => runAction(onToggleTheme)}
              >
                {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
                <span>{theme === "dark" ? "Mode Terang" : "Mode Gelap"}</span>
              </button>

              <div className="utility-sep" />

              <button
                type="button"
                className="utility-menu-btn is-danger"
                onClick={() => runAction(onLogout)}
              >
                <LogOut size={16} />
                <span>Keluar Sesi</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Mobile-only Floating Glass Bottom Navigation Dock (3 Tabs + Menu) */}
      <nav
        className={`mobile-bottom-dock ${zenLocked ? "is-zen-hidden" : ""} ${hiddenOnScroll && !menuOpen ? "dock-away" : ""}`}
        inert={zenLocked}
        aria-label="Navigasi Mobile"
      >
        <div className="mobile-dock-inner">
          {tabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.id && !menuOpen;
            return (
              <button
                key={t.id}
                type="button"
                className={`dock-item ${isActive ? "active" : ""}`}
                onClick={() => {
                  setMenuOpen(false);
                  onSelectTab(t.id);
                }}
              >
                <Icon size={18} strokeWidth={isActive ? 2.2 : 1.8} />
                <span>{t.label}</span>
              </button>
            );
          })}

          <button type="button" className="dock-item" onClick={() => runAction(onOpenAi)} aria-label="AI Assistant">
            <Sparkles size={18} /><span>Advisor</span>
          </button>
          <button
            type="button"
            className={`dock-item dock-item-menu ${menuOpen ? "active" : ""}`}
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="Menu & Sinkronisasi"
            aria-expanded={menuOpen}
          >
            <span className="dock-menu-icon-wrap">
              <BrandSilhouette size={18} idSuffix="dock" />
              <span className={`pill-sync-dot tone-${syncTone}`} aria-hidden="true" />
            </span>
            <span>Menu</span>
          </button>
        </div>
      </nav>
    </>
  );
}
