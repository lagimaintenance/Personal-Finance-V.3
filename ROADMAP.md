# Personal Finance V.3 — Wealth & Analytics Roadmap

> **Mission:** Build strong, compoundable early-career wealth first through ultra-clear behavioral & investment analytics, evolving into a trusted **AI Wealth Management Assistant**.

---

## Shipped Foundation

- [x] **Single-Truth Ledger & Reconcilers:** Anchor-based cash engine (`CASH_ANCHORS`, `CASH_TRANSFERS`), BCA Tabungan/CC PDF reconcilers, Stockbit/Bibit SOA parsers, and Gmail auto-sync (`myBCA`, `BCA CC`, `Stockbit`, `Bibit`).
- [x] **Forex Email Parsing Accuracy:** Localized decimal fix (`USD 5,3` → `5.30`), HTML leaf-table extraction, currency-amount token pairing, and 12h live FX cache TTL.
- [x] **Privacy-First Calm UI:** Zen Lock fullscreen mode, Da Vinci Code Cryptex cipher, centered desktop topbar with silhouette logo, and adaptive Overview decks.
- [x] **Tri-Brain AI Infrastructure:** Unified `DeepSeek` + `NVIDIA` + `Gemini` (with 429 quota fallback) powering both **IDX Trading Desk** consensus and **AI Chat** (`DeepSeek` / `NVIDIA` / `Gemini` + parallel **`3 AI Debat`** crosscheck mode).
- [x] **Multi-Account Support:** Identical backend codebase supporting two isolated Gmail/Apps Script deployments (`default` and `akun2`).

---

## Phase 1 — Bulletproof Ground Truth & Zero-Friction Ops
*Goal: Every rupiah masuk, keluar, dan transfer tercatat otomatis dan terpantau statusnya langsung dari web.*

- [ ] **In-App Sync & Health Strip:** Add a `syncNow` `doPost` action + `LAST_SYNC` timestamps in `ScriptProperties` so Topbar shows exact sync health (BCA Email, Stockbit TC, IHSG Prices) and lets you trigger sync on demand.
- [ ] **CI Quality Gates:** Upgrade `.github/workflows/` PR & merge workflows to run `npm run lint`, `node --test src/utils/*.test.js`, and `backend/*.gs` syntax checks before deploying.
- [ ] **Duplicate & Anomaly Guard:** Post-sync scanner flagging potential double entries or uncategorized high-value debits (`Lain-lain`) for 1-click cleanup.
- [ ] **Rule Learning Prompt:** After manually categorizing a transaction, optionally apply the rule to matching uncategorized rows from the current month.

---

## Phase 2 — Deep Early-Career Wealth & Behavior Analytics
*Goal: Keep UI minimal while giving hedge-fund-grade clarity on savings velocity, lifestyle creep, and capital allocation.*

- [ ] **Lifestyle Creep & Savings Velocity Tracker:** Track rolling 3M/6M/12M non-investment burn vs income growth (`Savings Rate %` trend and marginal savings rate on raises/bonuses).
- [ ] **Behavioral Spend Attribution:** Deeper breakdown across `SELF`, `PARTNER`, `FAMILY`, and `FRIEND` (weekday vs weekend velocity, recurring subscription audit, impulse-spend ratio).
- [ ] **True Wealth Attribution (Contributions vs Alpha):** Separate total net-worth growth into **Fresh Capital Saved** vs **Market Returns (XIRR / Realized + Unrealized)** so early-career saving power vs investment skill is never conflated.
- [ ] **Emergency Runway & Leverage Stress Test:** Interactive scenario check (income shock / bonus allocation / CC utilization threshold / equity drawdown).

---

## Phase 3 — Proactive AI Wealth Management Assistant
*Goal: Graduate from passive dashboard + reactive chat to an active, disciplined co-pilot.*

- [ ] **Weekly Wealth & Behavior Briefing:** Scheduled summary highlighting burn pace vs master cap, top behavioral shifts, idle cash (BCA vs RDN), and portfolio drift.
- [ ] **Pre-Warmed IDX Desk & Position Guardrails:** Scheduled market/watchlist cache warm-up + daily check against `TRADING_JOURNAL` stop-loss, take-profit, and single-stock concentration limits.
- [ ] **Goal-Based DCA & Allocation Planner:** Combine monthly investable surplus (`budgetAnalytics`), liquid runway (`RunwayAndSandboxPanel`), and current equity/fixed-income weights to suggest next-month capital deployment across Reksa Dana, Obligasi, and IDX convictions.
- [ ] **Structured Wealth Review Mode in `3 AI Debat`:** Preset monthly review prompts where `DeepSeek`, `NVIDIA`, and `Gemini` audit savings rate, asset allocation, and behavioral leaks with deterministic metrics verified upfront.
