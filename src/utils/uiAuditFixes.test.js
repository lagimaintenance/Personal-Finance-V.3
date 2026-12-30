import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildDemoChatReply,
  buildLiveFinancialContext,
  kirimPesanKeAgen,
  parseBcaStatementWithAI,
  parseInvestmentSoaWithAI
} from "../services/aiAgent.js";
import { buildDemoDataset } from "./demoDataset.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "../..");

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function makeDemoLiveState() {
  const demo = buildDemoDataset();
  return {
    transactions: demo.transactions,
    categories: demo.categories,
    cashPosition: demo.cashPosition,
    monthlyBudgets: demo.monthlyBudgets,
    budgetConfig: demo.budgetConfig,
    stockPortfolio: demo.stockPortfolio,
    stockTransactions: demo.stockTransactions,
    stockbitCashflow: demo.stockbitCashflow,
    mutualFunds: demo.mutualFunds,
    accountSettings: { ...demo.settings, demoMode: true },
    aiMemory: demo.aiMemory || [],
    activeOverviewMonth: "all",
    manualWalletAccounts: [
      { id: "w1", name: "SeaBank", kind: "bank", balance: 1_500_000 },
      { id: "w2", name: "GoPay", kind: "ewallet", balance: 250_000 }
    ]
  };
}

function contrastRatio(hexA, hexB) {
  const lum = (hex) => {
    const rgb = hex
      .replace("#", "")
      .match(/../g)
      .map((x) => parseInt(x, 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  };
  const la = lum(hexA);
  const lb = lum(hexB);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

test("buildDemoChatReply reads compacted buildLiveFinancialContext keys accurately", () => {
  const liveState = makeDemoLiveState();
  const ctx = JSON.parse(buildLiveFinancialContext(liveState, "ringkasan keuangan"));
  assert.ok(ctx.bulan_fokus, "expected bulan_fokus in context");
  assert.ok(ctx.budget, "expected budget in context");
  assert.ok(ctx.portofolio_investasi, "expected portofolio_investasi in context");

  // 1. Default overview reply
  const overview = buildDemoChatReply("gimana kondisi keuanganku?", liveState, "gemini");
  assert.match(overview.replyText, /Ringkasan Keuangan Demo \(\*\*\d{4}-\d{2}\*\*\)/);
  assert.doesNotMatch(overview.replyText, /undefined|NaN/);
  assert.match(overview.replyText, /Konsumsi Bulan Fokus: \*\*Rp\s[1-9]/);
  assert.ok(overview.replyText.includes(`**${ctx.bulan_fokus.periode}**`));

  // 2. Portfolio reply (pipe-delimited pf.saham + total_rp/saham_rp/rd_rp/unrl_rp)
  const porto = buildDemoChatReply("cek portofolio saham", liveState, "gemini");
  assert.match(porto.replyText, /Ringkasan Portofolio Demo/);
  assert.doesNotMatch(porto.replyText, /undefined|NaN/);
  assert.match(porto.replyText, /Total Investasi: \*\*Rp\s[1-9]/);
  assert.ok(porto.replyText.includes(ctx.portofolio_investasi.periode));
  assert.ok(!porto.replyText.includes("Kepemilikan utama: -"), "expected parsed stock symbols");

  // 3. Spending / category / partner reply
  const spend = buildDemoChatReply("evaluasi belanja kategori pacar", liveState, "gemini");
  assert.match(spend.replyText, /Ringkasan Belanja Demo/);
  assert.doesNotMatch(spend.replyText, /undefined|NaN/);
  assert.match(spend.replyText, /Konsumsi Non-Investasi: \*\*Rp\s[1-9]/);
  assert.ok(!spend.replyText.includes("Pos terbesar: **-**"), "expected parsed top_kat");

  // 4. Council mode reply uses real savings_rate_pct and top_kat
  const councilRes = buildDemoChatReply("audit keuangan", liveState, "council");
  assert.equal(councilRes.usedProvider, "council");
  assert.equal(councilRes.council?.agents?.length, 4);
  const dsMsg = councilRes.council.agents.find((a) => a.brain === "deepseek")?.cleanText || "";
  const nvMsg = councilRes.council.agents.find((a) => a.brain === "nvidia")?.cleanText || "";
  assert.ok(dsMsg.includes(`${ctx.bulan_fokus.savings_rate_pct}%`));
  assert.ok(!nvMsg.includes("**-**"));
});

test("IdxTradingDeskPanel sanitizes external news link URL schemes", () => {
  const src = readRepoFile("src/components/IdxTradingDeskPanel.jsx");
  const match = src.match(/function sanitizeExternalHttpUrl\(rawUrl\) \{[\s\S]*?\n\}/);
  assert.ok(match, "sanitizeExternalHttpUrl helper should exist in IdxTradingDeskPanel.jsx");

  // Execute the pure extracted helper
  const sanitize = new Function(`${match[0]}; return sanitizeExternalHttpUrl;`)();
  assert.equal(sanitize("https://www.idx.co.id/news"), "https://www.idx.co.id/news");
  assert.equal(sanitize("http://example.com/a?b=1"), "http://example.com/a?b=1");
  assert.equal(sanitize("javascript:alert(1)"), "");
  assert.equal(sanitize("JAVASCRIPT:alert(1)"), "");
  assert.equal(sanitize("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(sanitize("file:///etc/passwd"), "");
  assert.equal(sanitize("not a url"), "");
  assert.equal(sanitize(""), "");

  assert.match(src, /const safeHref = sanitizeExternalHttpUrl\(n\.link\)/);
  assert.doesNotMatch(src, /<a href=\{n\.link\}/);
});

test("WalletTab delete cash-transfer contract passes transfer object and guards UX", () => {
  const walletSrc = readRepoFile("src/components/WalletTab.jsx");
  assert.match(walletSrc, /onDeleteCashTransfer && \(cf\.ref_no \|\| cf\.date_ms\)/);
  assert.match(walletSrc, /onClick=\{\(\) => onDeleteCashTransfer\(cf\)\}/);
  assert.doesNotMatch(walletSrc, /onDeleteCashTransfer\(cf\._id\)/);
  assert.match(walletSrc, /window\.confirm\(`Hapus rekening/);
  assert.match(walletSrc, /e\.key === "Escape"/);
  assert.match(walletSrc, /\[selectedCard\?\.id\]/);
  assert.match(walletSrc, /sudah terdaftar di Dompet/);
});

test("TransactionsTab supports WALLET option and syncWallet on manual add", () => {
  const txSrc = readRepoFile("src/components/TransactionsTab.jsx");
  const walletOptionMatches = txSrc.match(/srcBadge\.code === "WALLET" && <option value="WALLET">\{srcBadge\.label\}<\/option>/g) || [];
  assert.equal(walletOptionMatches.length, 2, "both TransactionRow and MobileTransactionItem must render WALLET option");
  assert.match(txSrc, /syncWallet:\s*true/);
  assert.match(txSrc, /if \(code === "WALLET"\)/);
});

test("OverviewTab avoids nested interactive buttons in Cash Bersih card", () => {
  const ovSrc = readRepoFile("src/components/OverviewTab.jsx");
  assert.doesNotMatch(ovSrc, /className="ov-kpi-tile is-wallet-link"[\s\S]{0,120}role="button"/);
  assert.match(ovSrc, /className="ov-kpi-tile-main"/);
});

test("App.jsx enforces lazy loading, targeted rollbacks, temp-ID batch guards, and Demo wallet guard", () => {
  const appSrc = readRepoFile("src/App.jsx");
  assert.match(appSrc, /const TransactionsTab = lazy\(/);
  assert.match(appSrc, /const IdxTradingDeskPanel = lazy\(/);
  assert.match(appSrc, /const AiChatWidget = lazy\(/);
  assert.match(appSrc, /<Suspense /);
  assert.doesNotMatch(appSrc, /setTransactions\(prevSnapshot\)/);
  assert.doesNotMatch(appSrc, /setCashTransfers\(prevSnapshot\)/);
  assert.match(appSrc, /Number\(u\._id\) > 0/);
  assert.match(appSrc, /filter\(\(x\) => Number\.isFinite\(x\) && x > 0\)/);
  assert.match(appSrc, /manualWalletAccounts=\{manualWalletAccounts\}/);
  assert.match(appSrc, /loadManualWalletAccounts\(accountSettings, \{ accountKey: creds\.apiUrl, demoMode \}\)/);
  assert.match(appSrc, /saveManualWalletAccounts\(accountSettings, nextAccounts, \{\s*accountKey: creds\.apiUrl,\s*demoMode\s*\}\)/);
  assert.match(appSrc, /if \(demoMode\) \{\s*setManualWalletAccounts\(buildDefaultManualWalletAccounts\(\)\)/);
  assert.match(appSrc, /if \(demoMode\) \{\s*setManualWalletAccounts\(Array\.isArray\(nextAccounts\)/);
});

test("Security headers, light-theme WCAG AA contrast, and duplicate config cleanup", () => {
  const fb = JSON.parse(readRepoFile("firebase.json"));
  const globalHeaders = fb.hosting.headers.find((h) => h.source === "**")?.headers || [];
  const headerMap = Object.fromEntries(globalHeaders.map((h) => [h.key, h.value]));
  assert.equal(headerMap["X-Content-Type-Options"], "nosniff");
  assert.equal(headerMap["X-Frame-Options"], "DENY");
  assert.equal(headerMap["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.match(headerMap["Content-Security-Policy"], /https:\/\/pf-idx-ai-proxy\.pf-desk-proxy\.workers\.dev/);
  assert.match(headerMap["Content-Security-Policy"], /https:\/\/script\.googleusercontent\.com/);

  const tokens = readRepoFile("src/styles/01-tokens.css");
  const lightBlock = tokens.split('[data-theme="light"]')[1] || "";
  const muted = lightBlock.match(/--text-muted:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const primary = lightBlock.match(/--primary-bg:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const amber = lightBlock.match(/--accent-amber:\s*(#[0-9a-fA-F]{6})/)?.[1];
  assert.ok(muted && primary && amber);
  assert.ok(contrastRatio(muted, "#efeff3") >= 4.5, `light muted on subtle too low: ${muted}`);
  assert.ok(contrastRatio("#ffffff", primary) >= 4.5, `white on light primary too low: ${primary}`);
  assert.ok(contrastRatio(amber, "#ffffff") >= 4.5, `light amber on white too low: ${amber}`);

  assert.equal(fs.existsSync(path.join(ROOT, "vite.config 2.ts")), false);

  const walletCss = readRepoFile("src/styles/10-wallet-tab.css");
  assert.match(walletCss, /\[data-theme="light"\]/);

  const advSrc = readRepoFile("src/components/AdvisorCast.jsx");
  assert.doesNotMatch(advSrc, /LoginCastHeader|MorningBriefCastScene|OwnerCoffeeEmptyScene/);
});

test("Demo Mode strictly blocks all external AI paths (Firebase AI, GAS, Cloudflare Worker)", async () => {
  const liveState = makeDemoLiveState();
  let postCalled = false;
  const mockPost = async () => {
    postCalled = true;
    throw new Error("MUST_NOT_CALL_POST");
  };

  // 1. kirimPesanKeAgen in demoMode never invokes postFn or Firebase AI
  const chatRes = await kirimPesanKeAgen("cek saham", liveState, {
    provider: "council",
    postFn: mockPost,
    accountKey: "demo-sandbox",
    geminiServerConfigured: true,
    demoMode: true
  });
  assert.equal(postCalled, false);
  assert.equal(chatRes.usedModel, "Simulasi Lokal (0 API)");

  // 2. parseBcaStatementWithAI & parseInvestmentSoaWithAI block Gemini fallback in demoMode
  await assert.rejects(
    () => parseBcaStatementWithAI("mutasi teks bebas", liveState.categories, null, { demoMode: true }),
    /Mode Demo/
  );
  await assert.rejects(
    () => parseInvestmentSoaWithAI("teks soa tidak dikenal", "", [], null, { demoMode: true }),
    /Mode Demo/
  );

  // 3. UI & App static guards block GAS, Cloudflare Worker, and interactive AI controls in Demo Mode
  const appSrc = readRepoFile("src/App.jsx");
  assert.match(appSrc, /if \(demoMode && !overrideCreds\)/);
  assert.match(appSrc, /postFn=\{demoMode \? null : post\}/);
  assert.match(appSrc, /apiPassword=\{demoMode \? "" : creds\.password\}/);
  assert.match(appSrc, /accountSettings: demoMode\s*\?\s*\{\s*\.\.\.\(accountSettings \|\| \{\}\), demoMode: true\s*\}/);

  const deskSrc = readRepoFile("src/components/IdxTradingDeskPanel.jsx");
  assert.match(deskSrc, /if \(demoMode \|\| !onRunDeskAction\) return;/);
  assert.match(deskSrc, /preferGasProxy \|\| demoMode\s*\?\s*null\s*:/);
  assert.match(deskSrc, /!preferGasProxy && !demoMode && apiPassword/);

  const chatSrc = readRepoFile("src/components/AiChatWidget.jsx");
  assert.match(chatSrc, /Mode Demo — AI dimatikan \(0 token\)/);
  assert.match(chatSrc, /disabled=\{loading \|\| demoMode\}/);
  assert.match(chatSrc, /if \(demoMode\) return;/);

  const txSrc = readRepoFile("src/components/TransactionsTab.jsx");
  assert.match(txSrc, /if \(mode === "ai"\)\s*\{\s*if \(demoMode\)/);
  assert.match(txSrc, /disabled=\{demoMode\}/);
});

test("App.jsx implements 2-stage getCore + background getHistory hydration safely", () => {
  const appSrc = readRepoFile("src/App.jsx");
  assert.match(appSrc, /post\(\{ action: "getCore" \}, activeCreds\)/);
  assert.match(appSrc, /post\(\{ action: "getAll" \}, activeCreds\)/);
  assert.match(appSrc, /post\(\{ action: "getHistory" \}, activeCreds\)/);
  assert.match(appSrc, /mergeRecentOnly:\s*isPartial/);
  assert.match(appSrc, /preserveOlderTx:\s*isPartial/);
  assert.match(appSrc, /if \(Array\.isArray\(d\.stockTransactions\) \|\| !isPartial\)/);
  assert.match(appSrc, /if \(Array\.isArray\(d\.netWorthDaily\) \|\| !isPartial\)/);
  assert.match(appSrc, /if \(Array\.isArray\(d\.mutualFunds\) \|\| !isPartial\)/);
  assert.match(appSrc, /if \(!isPartial\) \{\s*\/\/ Simpan snapshot lengkap ke IndexedDB[\s\S]*?writeCachedSnapshot\(activeCreds\.apiUrl, d\)/);
  assert.match(appSrc, /if \(demoMode \|\| historyPartial \|\| !creds\.apiUrl \|\| loginVisible \|\| transactions\.length === 0\) return;/);
  assert.match(appSrc, /writeCachedSnapshot\(activeCreds\.apiUrl, fullDataset\)/);
});
