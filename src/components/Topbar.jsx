import React from "react";
import {
  RefreshCw,
  Sun,
  Moon,
  LogOut,
  Sparkles,
  HardDriveDownload,
  Volume2,
  VolumeX
} from "lucide-react";

export default function Topbar({
  tabs,
  activeTab,
  onSelectTab,
  syncStatus,
  syncing,
  theme,
  soundEnabled = true,
  onToggleSound,
  onSync,
  onToggleTheme,
  onOpenBackup,
  onLogout,
  onOpenAi,
  zenLocked = false,
  hiddenOnScroll = false
}) {
  return (
    <>
      <header className={`topbar ${zenLocked ? "is-zen-hidden" : ""} ${!zenLocked && hiddenOnScroll ? "is-scroll-hidden" : ""}`}>
        <div className="topbar-inner">
          <div className="topbar-left">
            <img
              src="/favicon.svg"
              alt=""
              className="brand-logo-img"
              width="26"
              height="26"
            />
            <div className="brand-stack">
              <span className="brand-title">Personal Finance</span>
              <span className="brand-sub">{syncStatus}</span>
            </div>
          </div>

          <nav className="ed-nav nav-desktop" aria-label="Dashboard">
            {tabs.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`ed-nav-item ${activeTab === t.id ? "active" : ""}`}
                  onClick={() => onSelectTab(t.id)}
                >
                  <Icon size={14} />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="topbar-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={onOpenAi}
              title="AI Agent"
              aria-label="AI Agent"
            >
              <Sparkles size={15} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={onOpenBackup}
              title="Export & Recap PDF"
              aria-label="Export & Recap PDF"
            >
              <HardDriveDownload size={15} />
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={onSync}
              disabled={syncing}
              title="Sinkronkan Data"
              aria-label="Sinkronkan Data"
            >
              <RefreshCw size={15} className={syncing ? "spin" : ""} />
            </button>

            {onToggleSound && (
              <button
                type="button"
                className="icon-btn"
                onClick={onToggleSound}
                title={soundEnabled ? "Matikan efek suara taktil" : "Aktifkan efek suara taktil"}
                aria-label={soundEnabled ? "Matikan suara" : "Aktifkan suara"}
              >
                {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              </button>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={onToggleTheme}
              title={theme === "dark" ? "Mode Terang" : "Mode Gelap"}
              aria-label="Ganti Tema"
            >
              {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
            </button>

            <button
              type="button"
              className="icon-btn icon-btn-danger"
              onClick={onLogout}
              title="Keluar Sesi"
              aria-label="Keluar"
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile-only Floating Glass Bottom Navigation Dock */}
      <nav className={`mobile-bottom-dock ${zenLocked ? "is-zen-hidden" : ""}`} aria-label="Navigasi Mobile">
        <div className="mobile-dock-inner">
          {tabs.map((t) => {
            const Icon = t.icon;
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`dock-item ${isActive ? "active" : ""}`}
                onClick={() => onSelectTab(t.id)}
              >
                <Icon size={17} strokeWidth={isActive ? 2.2 : 1.8} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
