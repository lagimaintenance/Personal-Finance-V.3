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
            <button
              type="button"
              className="brand-silhouette-btn"
              onClick={() => onSelectTab("overview")}
              title={`Personal Finance · ${syncStatus}`}
              aria-label="Personal Finance — Ke Ringkasan"
            >
              <svg
                className="brand-silhouette-svg"
                viewBox="96 88 320 340"
                width="24"
                height="24"
                aria-hidden="true"
              >
                <defs>
                  <mask id="pf-silhouette-mask">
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
                <rect
                  x="0"
                  y="0"
                  width="512"
                  height="512"
                  fill="currentColor"
                  mask="url(#pf-silhouette-mask)"
                />
              </svg>
            </button>
            <span className="brand-sub">{syncStatus}</span>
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
              className={`icon-btn ${activeTab === "assistant" ? "active-ai-nav" : ""}`}
              onClick={onOpenAi}
              title="AI Wealth Assistant"
              aria-label="AI Wealth Assistant"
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
