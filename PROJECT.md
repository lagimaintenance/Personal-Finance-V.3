# Personal Finance V.3 — Architecture & Ops Guide

**North Star:** Build a personal AI Wealth Management Assistant on top of a **simple, distraction-free UI** and **rigorous, single-truth financial analytics** (cashflow, behavior, and investments) tailored for early-career wealth compounding.

---

## Core Design Principles

1. **Simple on the Surface, Strongest Analytically Underneath**
   - Keep day-to-day views calm, compact, and fast (Zen Lock mode, swipeable Overview decks, clean topbar).
   - Back every metric with deterministic, reconciled math in pure JS/GAS before any AI commentary touches it.
2. **Single Source of Truth (`CASH_ANCHORS` + Post-Anchor Ledger)**
   - Live cash (`Saldo BCA`, `Cash RDN`, `Tagihan CC`) is anchored at official/verified checkpoints and updated deterministically from post-anchor transactions and `CASH_TRANSFERS`.
   - Auto-sync scripts (`GmailBca_AutoSync.gs`, `StockbitTC_AutoSync.gs`) never overwrite historical anchor balances blindly.
3. **Strict Multi-Account & Secret Isolation**
   - One shared codebase in `backend/*.gs` automatically adapts per owner via the Google Sheets `SETTINGS` tab.
   - Passwords, `SPREADSHEET_ID`, and API keys live exclusively in Google Apps Script **Script Properties** — never commit credentials or keys into the repository.

---

## Repository Structure

### Frontend (`src/`)
- **Entry & Shell:** `src/App.jsx`, `src/config.js`, `src/styles.css`
- **Main Views (`src/components/`):**
  - `OverviewTab.jsx` — Zen Lock + Cryptex privacy cipher, liquid net worth hero, swipeable analytics decks
  - `TransactionsTab.jsx` — Ledger, BCA / CC PDF statement import & reconciliation, forward-only category rules
  - `PortfolioTab.jsx` — Stock, Mutual Fund, and Bond positions, SOA import, XIRR & attribution
  - `IdxTradingDeskPanel.jsx` — Quant IDX Trading Desk + Tri-Brain AI Consensus (`DeepSeek` + `NVIDIA` + `Gemini`)
  - `AiChatWidget.jsx` — Tri-Brain AI Assistant + **`3 AI Debat`** parallel crosscheck council
  - `CashflowSankey.jsx`, `DailySpendHeatmap.jsx`, `RunwayAndSandboxPanel.jsx`, `MonthlyStoryModal.jsx`, `BackupModal.jsx`, `Topbar.jsx`
- **Analytical Engines & Parsers (`src/utils/`):**
  - Cash & Budget: `liveCashEngine.js`, `budgetAnalytics.js`, `financeInsights.js`
  - Portfolio & Quant: `portfolioAnalytics.js`, `tradingLaws.js`
  - Statement Parsers & Deduplication: `bcaRegexParser.js`, `bcaCcParser.js`, `stockbitSoaParser.js`, `bibitSoaParser.js`, `deduplicator.js`, `categoryEngine.js`, `pdfExtractor.js`
  - Utilities & Export: `formatters.js`, `localCache.js`, `monthlyRecapPdf.js`, `sqliteBackup.js`, `soundFx.js`
- **AI Client Service:** `src/services/aiAgent.js` (Apps Script proxy for `DeepSeek`, `NVIDIA`, `Gemini`, `3 AI Debat` + browser Firebase AI fallback for Gemini)

### Backend (`backend/` — Google Apps Script)
| Repo File | Primary Account Remote Name | Secondary Account Remote Name | Purpose |
| :--- | :--- | :--- | :--- |
| `backend/Code.gs` | `Kode.js` | `Kode.js` | Web App `doGet`/`doPost` API, Sheet CRUD, `LockService`, Tri-Brain AI Chat & `3 AI Debat` proxy |
| `backend/GmailBca_AutoSync.gs` | `BCA.js` | `BCA.js` | myBCA & BCA Credit Card email sync, localized forex decimal parsing, live FX cache TTL, `CC_PAYMENT` capture |
| `backend/StockbitTC_AutoSync.gs` | `Trade Confirmation.js` | `Stockbit.js` | Stockbit TC, Dividends, Withdrawals, and Bibit email auto-sync |
| `backend/DailyStockPrices.gs` | `IHSG.js` | `IHSG.js` | Daily IDX price sync + anchor portfolio rebuild |
| `backend/TradingDesk_Engine.gs` | `Trading Desk.js` | `Trading Desk.js` | Tri-Brain quant desk, Yahoo/RSS market & macro data, journal scoring |

---

## Deployment Targets

### 1. Frontend — Firebase Hosting
- **Project:** `personalfinance-2980b` (`.firebaserc`, `firebase.json`)
- **CI/CD:** Pushing/merging to `main` automatically triggers `.github/workflows/firebase-hosting-merge.yml` (`npm install --legacy-peer-deps && npm run build` → Firebase Hosting `live` channel).

### 2. Backend — Google Apps Script (Multi-Account via `clasp`)
Always preserve existing **Script Properties**, Google Sheets tabs, and active **Deployment IDs** (so Web App `/exec` URLs never change):

- **Primary (`default` clasp profile):**
  - Script ID: `1fJIP0aTsl5NK92QF8HzTHjRoPDniiR0DptFogZVkC-9a0eJ_GwunUZeu`
  - Active Web App Deployment ID: `AKfycbyiF7q5xhn0UyPSAvhhxjKen11PBJE9r2nDBJZq09wfVP5X1w9oK-l1GP14qLEBOuaF`
- **Secondary (`akun2` clasp profile):**
  - Script ID: `1qhUakgWiH1rWUioFPmWUQNa-EEulEYQwpU0kFB4ynQk-DfZMsrBQNaXR`
  - Active Web App Deployment ID: `AKfycbyTD2DKe2zZ2_23oFnS8XgVIZJaKWHj4lNOwztdD_oT65cflBUREwPtIJ2eeAunasg98A`

Use `npm run deploy:gas` (`scripts/deploy-gas.mjs`) for syntax-checked, filename-mapped pushes without overwriting `appsscript.json` manifests or creating orphaned deployments.

---

## Verification Checklist Before Every Push

```bash
npm run check
npm run build
```

This runs:
1. `tsc --noEmit` (`npm run lint`)
2. `node --test src/utils/*.test.js`
3. Syntax check on every `backend/*.gs` file via `node --input-type=commonjs --check`
4. `vite build`
