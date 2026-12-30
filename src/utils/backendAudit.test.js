import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import worker from "../../worker/idx-ai-proxy.js";

function createPropsStore(initial = {}) {
  const store = { ...initial };
  return {
    store,
    api: {
      getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setProperty: (k, v) => { store[k] = String(v); },
      deleteProperty: (k) => { delete store[k]; }
    }
  };
}

function createMemorySheet(name, initialRows = []) {
  const rows = initialRows.map((r) => [...r]);
  const api = {
    name,
    getLastRow: () => rows.length,
    getLastColumn: () => rows.reduce((m, r) => Math.max(m, r.length), 0),
    appendRow: (row) => { rows.push([...row]); },
    getRange: (row, col, numRows = 1, numCols = 1) => ({
      getValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = rows[row - 1 + r] || [];
          const slice = [];
          for (let c = 0; c < numCols; c++) {
            slice.push(src[col - 1 + c] !== undefined ? src[col - 1 + c] : "");
          }
          out.push(slice);
        }
        return out;
      },
      setValues: (vals) => {
        for (let r = 0; r < vals.length; r++) {
          const idx = row - 1 + r;
          while (rows.length <= idx) rows.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            rows[idx][col - 1 + c] = vals[r][c];
          }
        }
      },
      setValue: (v) => {
        const idx = row - 1;
        while (rows.length <= idx) rows.push([]);
        rows[idx][col - 1] = v;
      },
      setNumberFormat: () => ({ setValue: (v) => {
        const idx = row - 1;
        while (rows.length <= idx) rows.push([]);
        rows[idx][col - 1] = v;
      } }),
      clearContent: () => {
        for (let r = 0; r < numRows; r++) {
          const idx = row - 1 + r;
          if (!rows[idx]) continue;
          for (let c = 0; c < numCols; c++) {
            rows[idx][col - 1 + c] = "";
          }
        }
      }
    }),
    rows
  };
  return api;
}

function loadGasCode(relPath, extraCtx = {}) {
  const fullPath = path.resolve(process.cwd(), relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const propsWrap = createPropsStore(extraCtx.initialProps || {});
  const uuidList = extraCtx.uuids || ["nonce-1111", "nonce-2222", "nonce-3333", "nonce-4444"];
  let uuidIdx = 0;
  const ctx = {
    console,
    Date,
    Logger: { log: () => {} },
    PropertiesService: { getScriptProperties: () => propsWrap.api },
    Utilities: {
      computeHmacSha256Signature: (msg, sec) => crypto.createHmac("sha256", sec).update(msg).digest(),
      base64EncodeWebSafe: (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_"),
      formatDate: () => "2026-12-30 09:00",
      getUuid: () => uuidList[uuidIdx++ % uuidList.length]
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (txt) => ({
        body: txt,
        setMimeType() { return this; }
      })
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: "ALLOWALL" },
      createHtmlOutput: (html) => {
        const obj = {
          html,
          title: "",
          xFrameMode: "DEFAULT",
          setTitle(t) { this.title = t; return this; },
          setXFrameOptionsMode(m) { this.xFrameMode = m; return this; }
        };
        return obj;
      }
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        waitLock: () => {},
        releaseLock: () => {}
      })
    },
    ScriptApp: {
      getService: () => ({ getUrl: () => "https://script.google.com/macros/s/authoritative/exec" })
    },
    GmailApp: { sendEmail: () => {} },
    MailApp: { sendEmail: () => {} },
    ...extraCtx.globals
  };
  return { src, ctx, propsStore: propsWrap.store };
}

test("#1 Code.gs fails closed when APP_PASSWORD is unset, uses constant-time auth, and requires >=12 chars on changePassword", () => {
  const { src, ctx, propsStore } = loadGasCode("backend/Code.gs");
  const api = vm.runInNewContext(
    `${src}\n({ getConfiguredPassword_, checkAuth_, doPost, isWriteAction_ })`,
    ctx
  );

  // Unset APP_PASSWORD must fail closed (never fall back to GANTI_PASSWORD_DISINI)
  assert.equal(api.getConfiguredPassword_(), "");
  assert.equal(api.checkAuth_("GANTI_PASSWORD_DISINI"), false);
  assert.equal(api.checkAuth_(""), false);
  assert.equal(api.isWriteAction_("ai_get_feedback"), false);

  const notCfgResp = JSON.parse(
    api.doPost({ postData: { contents: JSON.stringify({ action: "verify", password: "GANTI_PASSWORD_DISINI" }) } }).body
  );
  assert.equal(notCfgResp.status, "error");
  assert.equal(notCfgResp.code, "NOT_CONFIGURED");

  // Configured APP_PASSWORD rejects wrong/default, accepts exact match
  propsStore.APP_PASSWORD = "SuperStrongPassword123!";
  assert.equal(api.checkAuth_("GANTI_PASSWORD_DISINI"), false);
  assert.equal(api.checkAuth_("SuperStrongPassword123"), false);
  assert.equal(api.checkAuth_("SuperStrongPassword123!"), true);

  // changePassword enforces >= 12 chars
  const mockSs = { getSheetByName: () => null, insertSheet: (n) => createMemorySheet(n) };
  const apiWithSs = vm.runInNewContext(
    `${src}\ngetAppSpreadsheet_ = () => mockSs; ({ doPost })`,
    { ...ctx, mockSs }
  );
  const shortPw = JSON.parse(
    apiWithSs.doPost({
      postData: {
        contents: JSON.stringify({
          action: "changePassword",
          password: "SuperStrongPassword123!",
          newPassword: "short"
        })
      }
    }).body
  );
  assert.equal(shortPw.status, "error");
  assert.match(shortPw.message, /12/);
  assert.equal(propsStore.APP_PASSWORD, "SuperStrongPassword123!");
});

test("#2 Code.gs ai_review binds mode|branch|commit_sha|exp|nonce, uses GET confirm + POST merge, rejects replay, drops ALLOWALL, ignores payload.webapp_url", () => {
  const feedbackSheet = createMemorySheet("AI_FEEDBACK", [
    ["timestamp_ms", "date_str", "branch", "title", "preview_url", "status", "reason", "commit_sha"]
  ]);
  const settingsSheet = createMemorySheet("SETTINGS", [["key", "value"]]);
  const mockSs = {
    getName: () => "DB_Keuangan_Rifqi",
    getSheetByName: (n) => (n === "AI_FEEDBACK" ? feedbackSheet : n === "SETTINGS" ? settingsSheet : null),
    insertSheet: (n) => (n === "SETTINGS" ? settingsSheet : feedbackSheet)
  };
  let sentHtml = "";
  const ghCalls = [];
  const commitSha = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
  const branch = "ai/daily-2026-12-30";

  const { src, ctx } = loadGasCode("backend/Code.gs", {
    initialProps: {
      APP_PASSWORD: "SuperStrongPassword123!",
      AI_REVIEW_SECRET: "hmac-secret-test",
      AI_GITHUB_PAT: "pat-placeholder-test"
    },
    uuids: ["aaaa-1111", "bbbb-2222"],
    globals: {
      GmailApp: {
        sendEmail: (_to, _subj, _txt, opts) => { sentHtml = opts.htmlBody; }
      },
      UrlFetchApp: {
        fetch: (url, opts) => {
          ghCalls.push({ url, method: opts.method, payload: opts.payload });
          if (opts.method === "get" && url.includes("/git/ref/heads/")) {
            return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ object: { sha: commitSha } }) };
          }
          if (opts.method === "get" && url.includes("/pulls?")) {
            return { getResponseCode: () => 200, getContentText: () => JSON.stringify([]) };
          }
          if (opts.method === "post" && url.includes("/merges")) {
            return { getResponseCode: () => 201, getContentText: () => JSON.stringify({ sha: "merged" }) };
          }
          if (opts.method === "delete" && url.includes("/git/refs/heads/")) {
            return { getResponseCode: () => 204, getContentText: () => "" };
          }
          return { getResponseCode: () => 404, getContentText: () => "{}" };
        }
      }
    }
  });

  const api = vm.runInNewContext(
    `${src}\ngetAppSpreadsheet_ = () => mockSs; ({ computeAiReviewSignature_, verifyAiReviewSignature_, handleAiDailyNotify_, handleAiReviewGet_, doPost, renderAiReviewHtml_ })`,
    { ...ctx, mockSs }
  );

  // Notify ignores caller-supplied webapp_url
  const notifyRes = api.handleAiDailyNotify_(mockSs, {
    branch,
    commit_sha: commitSha,
    title: "Test Review",
    webapp_url: "https://evil.example/phish"
  });
  assert.equal(notifyRes.status, "ok");
  assert.ok(!sentHtml.includes("evil.example"));
  assert.ok(sentHtml.includes("script.google.com/macros/s/authoritative/exec"));

  // Extract approve and reject link query params from sent HTML
  const approveMatch = sentHtml.match(/href="([^"]*mode=approve[^"]*)"/);
  const rejectMatch = sentHtml.match(/href="([^"]*mode=reject[^"]*)"/);
  assert.ok(approveMatch && rejectMatch);
  const approveUrl = new URL(approveMatch[1].replace(/&amp;/g, "&"));
  const rejectUrl = new URL(rejectMatch[1].replace(/&amp;/g, "&"));

  // Reject flipping mode=reject -> mode=approve
  const flipped = api.verifyAiReviewSignature_(
    branch,
    rejectUrl.searchParams.get("exp"),
    rejectUrl.searchParams.get("sig"),
    "hmac-secret-test",
    Date.now(),
    {
      mode: "approve",
      commitSha: rejectUrl.searchParams.get("sha"),
      nonce: rejectUrl.searchParams.get("nonce"),
      requireBinding: true
    }
  );
  assert.equal(flipped.ok, false);
  assert.equal(flipped.code, "INVALID_SIGNATURE");

  // GET approve renders confirmation form with NO GitHub API mutation and NO ALLOWALL framing
  const getHtml = api.handleAiReviewGet_(Object.fromEntries(approveUrl.searchParams.entries()));
  assert.equal(ghCalls.length, 0);
  assert.equal(getHtml.xFrameMode, "DEFAULT");
  assert.match(getHtml.html, /method="post"/i);
  assert.match(getHtml.html, /value="confirm_approve"/);

  // Extract POST confirm sig from confirmation HTML
  const sigM = getHtml.html.match(/name="sig" value="([^"]+)"/);
  assert.ok(sigM);
  const postEvent = {
    postData: { type: "application/x-www-form-urlencoded", contents: "action=ai_review" },
    parameter: {
      action: "ai_review",
      mode: "confirm_approve",
      branch,
      exp: approveUrl.searchParams.get("exp"),
      sha: commitSha,
      nonce: approveUrl.searchParams.get("nonce"),
      sig: sigM[1]
    }
  };

  // First POST succeeds, checks HEAD SHA, merges pinned SHA, deletes branch without %2F
  const postRes1 = api.doPost(postEvent);
  assert.match(postRes1.html, /Berhasil Go Live/);
  const mergeCall = ghCalls.find((c) => c.method === "post" && c.url.includes("/merges"));
  assert.ok(mergeCall);
  assert.equal(JSON.parse(mergeCall.payload).head, commitSha);
  const deleteCall = ghCalls.find((c) => c.method === "delete");
  assert.ok(deleteCall);
  assert.ok(deleteCall.url.endsWith(`/git/refs/heads/${branch}`));
  assert.ok(!deleteCall.url.includes("%2F"));

  // Replay of same POST nonce fails
  const postRes2 = api.doPost(postEvent);
  assert.match(postRes2.html, /Sudah Diproses|Nonce Tidak Valid/);
});

test("#3 Code.gs and TradingDesk_Engine.gs enforce HTTPS provider host allowlist and clear keys on host change", () => {
  const codeLoaded = loadGasCode("backend/Code.gs", {
    initialProps: {
      TD_DEEPSEEK_API_KEY: "ds-old-key",
      TD_DEEPSEEK_API_URL: "https://api.deepseek.com/chat/completions"
    }
  });
  const codeApi = vm.runInNewContext(
    `${codeLoaded.src}\n({ validateAiApiUrl_, saveAiConfig_ })`,
    codeLoaded.ctx
  );

  assert.equal(codeApi.validateAiApiUrl_("http://api.deepseek.com/chat/completions").ok, false);
  assert.equal(codeApi.validateAiApiUrl_("https://evil.example/steal").ok, false);
  assert.equal(codeApi.validateAiApiUrl_("https://api.deepseek.com@evil.example/steal").ok, false);
  assert.equal(codeApi.validateAiApiUrl_("https://openrouter.ai/api/v1/chat/completions").ok, true);

  const badSave = codeApi.saveAiConfig_({ deepseekApiUrl: "https://evil.example/steal" });
  assert.equal(badSave.status, "error");
  assert.equal(badSave.code, "INVALID_API_URL");
  assert.equal(codeLoaded.propsStore.TD_DEEPSEEK_API_KEY, "ds-old-key");

  // Switching to another allowlisted host without a new key clears stored key
  const hostSwitch = codeApi.saveAiConfig_({
    deepseekApiUrl: "https://openrouter.ai/api/v1/chat/completions"
  });
  assert.equal(hostSwitch.status, "ok");
  assert.equal(codeLoaded.propsStore.TD_DEEPSEEK_API_KEY, undefined);

  const tdLoaded = loadGasCode("backend/TradingDesk_Engine.gs", {
    initialProps: {
      TD_NVIDIA_API_KEY: "nv-old-key",
      TD_NVIDIA_API_URL: "https://integrate.api.nvidia.com/v1/chat/completions"
    }
  });
  const tdApi = vm.runInNewContext(
    `${tdLoaded.src}\n({ tdValidateAiApiUrl_, tdActionSaveConfig_ })`,
    tdLoaded.ctx
  );
  assert.equal(tdApi.tdActionSaveConfig_({ nvidiaApiUrl: "https://attacker.invalid/x" }).code, "INVALID_API_URL");
  assert.equal(tdLoaded.propsStore.TD_NVIDIA_API_KEY, "nv-old-key");
  const tdSwitch = tdApi.tdActionSaveConfig_({ nvidiaApiUrl: "https://openrouter.ai/api/v1/chat/completions" });
  assert.equal(tdSwitch.status, "ok");
  assert.equal(tdLoaded.propsStore.TD_NVIDIA_API_KEY, undefined);
});

test("#6 Code.gs encodes GitHub branch ref path segments, rejects '..' traversal, and surfaces delete failures", () => {
  const { src, ctx } = loadGasCode("backend/Code.gs", {
    globals: {
      UrlFetchApp: {
        fetch: () => ({ getResponseCode: () => 500, getContentText: () => "boom" })
      }
    }
  });
  const api = vm.runInNewContext(
    `${src}\n({ isValidAiBranch_, encodeGitHubRefPath_, deleteGitHubBranchRef_ })`,
    ctx
  );
  assert.equal(api.isValidAiBranch_("ai/daily-2026-12-30"), true);
  assert.equal(api.isValidAiBranch_("ai/../main"), false);
  assert.equal(api.isValidAiBranch_("ai/foo..bar"), false);
  assert.equal(api.encodeGitHubRefPath_("ai/daily-2026-12-30"), "ai/daily-2026-12-30");
  const delFail = api.deleteGitHubBranchRef_("ai/daily-2026-12-30", "pat");
  assert.equal(delFail.ok, false);
  assert.equal(delFail.code, 500);
});

test("#8 Worker enforces prod CORS, X-PF-Token header only, UTF-8 byte cap, no AbortError or identical openrouter/free retries, rejects arrays and truncation", async () => {
  const origFetch = globalThis.fetch;
  try {
    // Default ALLOWED_ORIGINS must not allow localhost; env.ALLOWED_ORIGINS can enable dev origin
    const preDefault = await worker.fetch(
      new Request("https://proxy.example/health", { method: "OPTIONS", headers: { Origin: "http://localhost:5173" } }),
      {}
    );
    assert.equal(preDefault.headers.get("Access-Control-Allow-Origin"), null);
    const preEnv = await worker.fetch(
      new Request("https://proxy.example/health", { method: "OPTIONS", headers: { Origin: "http://localhost:5173" } }),
      { ALLOWED_ORIGINS: "http://localhost:5173" }
    );
    assert.equal(preEnv.headers.get("Access-Control-Allow-Origin"), "http://localhost:5173");

    // Rejects body.password fallback without X-PF-Token header
    const noHdr = await worker.fetch(
      new Request("https://proxy.example/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "secret", brain: "zai", prompt: "hi" })
      }),
      { APP_PASSWORD: "secret", TD_ZAI_API_KEY: "k" }
    );
    assert.equal(noHdr.status, 401);

    // Rejects oversized Content-Length after auth check
    const bigCl = await worker.fetch(
      new Request("https://proxy.example/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PF-Token": "secret", "Content-Length": "300000" },
        body: "{}"
      }),
      { APP_PASSWORD: "secret" }
    );
    assert.equal(bigCl.status, 413);

    // Rejects oversized UTF-8 multi-byte body even if JS UTF-16 length <= 262144
    const utf8Over = "€".repeat(100000); // 100k chars, 300k UTF-8 bytes
    const bigUtf8 = await worker.fetch(
      new Request("https://proxy.example/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PF-Token": "secret" },
        body: utf8Over
      }),
      { APP_PASSWORD: "secret" }
    );
    assert.equal(bigUtf8.status, 413);

    // Does NOT retry identical openrouter/free on 429
    let zaiCalls = 0;
    globalThis.fetch = async () => {
      zaiCalls++;
      return new Response(JSON.stringify({ error: { message: "rate limit" } }), { status: 429 });
    };
    const zaiRes = await worker.fetch(
      new Request("https://proxy.example/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PF-Token": "secret" },
        body: JSON.stringify({ brain: "zai", prompt: "analisa BBCA" })
      }),
      { APP_PASSWORD: "secret", TD_ZAI_API_KEY: "k", ZAI_MODEL: "openrouter/free" }
    );
    assert.equal(zaiRes.status, 502);
    assert.equal(zaiCalls, 1);

    // Does NOT retry AbortError timeout
    let timeoutCalls = 0;
    globalThis.fetch = async () => {
      timeoutCalls++;
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    };
    const toRes = await worker.fetch(
      new Request("https://proxy.example/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PF-Token": "secret" },
        body: JSON.stringify({ brain: "deepseek", prompt: "analisa BBCA" })
      }),
      { APP_PASSWORD: "secret", DEEPSEEK_API_KEY: "k" }
    );
    assert.equal(toRes.status, 502);
    assert.equal(timeoutCalls, 1);

    // Rejects finish_reason: "length" without retry
    let truncCalls = 0;
    globalThis.fetch = async () => {
      truncCalls++;
      return new Response(
        JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "{\"a\":1" } }] }),
        { status: 200 }
      );
    };
    const truncRes = await worker.fetch(
      new Request("https://proxy.example/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PF-Token": "secret" },
        body: JSON.stringify({ brain: "deepseek", prompt: "analisa BBCA" })
      }),
      { APP_PASSWORD: "secret", DEEPSEEK_API_KEY: "k" }
    );
    assert.equal(truncRes.status, 502);
    assert.equal(truncCalls, 1);

    // Rejects JSON array [] response (must be plain object)
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "[1,2,3]" } }] }), {
        status: 200
      });
    const arrRes = await worker.fetch(
      new Request("https://proxy.example/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-PF-Token": "secret" },
        body: JSON.stringify({ brain: "deepseek", prompt: "analisa BBCA" })
      }),
      { APP_PASSWORD: "secret", DEEPSEEK_API_KEY: "k" }
    );
    assert.equal(arrRes.status, 502);
  } finally {
    globalThis.fetch = origFetch;
  }

  // TradingDesk_Engine.gs rejects JSON arrays and skips identical openrouter/free retry
  let tdFetchCalls = 0;
  const tdLoaded = loadGasCode("backend/TradingDesk_Engine.gs", {
    initialProps: { TD_ZAI_API_KEY: "k", TD_ZAI_MODEL: "openrouter/free" },
    globals: {
      UrlFetchApp: {
        fetchAll: () => {
          tdFetchCalls++;
          return [{ getResponseCode: () => 429, getContentText: () => '{"error":{"message":"rate limit"}}' }];
        },
        fetch: () => {
          tdFetchCalls++;
          return { getResponseCode: () => 429, getContentText: () => '{"error":{"message":"rate limit"}}' };
        }
      }
    }
  });
  const tdApi = vm.runInNewContext(
    `${tdLoaded.src}\n({ tdExtractJsonObject_, tdRunTriplePanel_, tdGetConfigInternal_ })`,
    tdLoaded.ctx
  );
  assert.throws(() => tdApi.tdExtractJsonObject_("[1, 2, 3]"), /JSON object valid/);
  assert.throws(() => tdApi.tdRunTriplePanel_(tdApi.tdGetConfigInternal_(), "test", null, 0.2, "", null, "zai"));
  assert.equal(tdFetchCalls, 1);
});

test("Pre-deploy safety: existing short APP_PASSWORD (<12 chars) logs in cleanly, unauthenticated AI blocked, and mergeSoa avoids duplicates & preserves manual/opposite rows", () => {
  let fetchCalled = 0;
  const mockSs = {
    getName: () => "DB_Keuangan_Rifqi",
    getSheetByName: () => null,
    insertSheet: (n) => createMemorySheet(n)
  };
  const { src, ctx } = loadGasCode("backend/Code.gs", {
    initialProps: { APP_PASSWORD: "pw1234", DEEPSEEK_API_KEY: "ds-k" },
    globals: {
      UrlFetchApp: {
        fetch: () => { fetchCalled++; return { getResponseCode: () => 200, getContentText: () => "{}" }; },
        fetchAll: () => { fetchCalled++; return []; }
      }
    }
  });
  const api = vm.runInNewContext(
    `${src}\ngetAppSpreadsheet_ = () => mockSs; ({ doPost, mergeSoaTransactionsPreservingTc_ })`,
    { ...ctx, mockSs }
  );

  // Short existing password MUST still authenticate (no lockout!)
  const loginOk = JSON.parse(
    api.doPost({ postData: { contents: JSON.stringify({ action: "verify", password: "pw1234" }) } }).body
  );
  assert.equal(loginOk.status, "ok");

  // Unauthenticated AI endpoints must be rejected with zero upstream fetch calls
  for (const action of ["aiChat", "td_strategist", "td_committee_judge", "td_portfolio_audit"]) {
    const res = JSON.parse(
      api.doPost({ postData: { contents: JSON.stringify({ action, password: "wrong", prompt: "hi", messages: [{ role: "user", content: "hi" }] }) } }).body
    );
    assert.equal(res.status, "error");
    assert.equal(res.code, "UNAUTHORIZED");
  }
  assert.equal(fetchCalled, 0);

  // mergeSoaTransactionsPreservingTc_ preserves manual/opposite-broker rows and deduplicates +/-1 Rp rounding
  const txSheet = createMemorySheet("STOCK_TRANSACTIONS", [
    ["period_str", "date_str", "category", "description", "amount"],
    ["November 2026", "05/11/2026", "Beli", "Beli saham BBCA — 100 lembar @ Rp 10,000.00 (TC Ref: 123456)", 1000000],
    ["November 2026", "06/11/2026", "Beli Reksa Dana", "Beli RD: Sucorinvest Money Market (Bibit Ref: BBT01)", 500000],
    ["November 2026", "07/11/2026", "Beli IPO", "BUY IPO ABCD", 200000],
    ["November 2026", "08/11/2026", "Beli", "Beli saham ASII — 100 lembar", 500000]
  ]);
  const soaSs = { getSheetByName: (n) => (n === "STOCK_TRANSACTIONS" ? txSheet : null), insertSheet: () => txSheet };
  api.mergeSoaTransactionsPreservingTc_(
    soaSs,
    "STOCK_TRANSACTIONS",
    ["period_str", "date_str", "category", "description", "amount"],
    "November 2026",
    [
      ["November 2026", "07/11/2026", "Beli IPO", "BUY IPO ABCD", 200000],
      ["November 2026", "08/11/2026", "Beli", "Beli saham ASII — 100 lembar @ Rp 5,000.00 (SOA Ref: 999888)", 500001]
    ],
    "STOCKBIT"
  );
  const dataRows = txSheet.rows.slice(1);
  assert.equal(dataRows.length, 4);
  assert.ok(dataRows.some((r) => String(r[3]).includes("TC Ref: 123456")));
  assert.ok(dataRows.some((r) => String(r[3]).includes("Bibit Ref: BBT01")));
  assert.equal(dataRows.filter((r) => String(r[2]) === "Beli IPO").length, 1);
  assert.equal(dataRows.filter((r) => String(r[3]).includes("ASII")).length, 1);
  assert.equal(dataRows.find((r) => String(r[3]).includes("ASII"))[4], 500001);
});

test("getCore and getHistory are read-only, getCore matches getAll cashPosition with partialHistory, and getHistory returns full history", () => {
  const now = Date.now();
  const oldAnchorMs = now - 200 * 86_400_000;
  const txRows = [
    ["_id", "id_category", "desc", "type", "date", "amount", "source", "validation_status", "forex_info", "ref_no", "allocation"]
  ];
  // 220 older rows beyond 95 days + 5 recent rows inside 95 days
  for (let i = 1; i <= 220; i++) {
    txRows.push([i, 25, `Old ${i}`, 0, now - (120 + i) * 86_400_000, 10_000, "BCA / Manual", "MANUAL", "", "", ""]);
  }
  for (let i = 221; i <= 225; i++) {
    txRows.push([i, 25, `Recent ${i}`, 0, now - (226 - i) * 86_400_000, 50_000, "BCA / Manual", "MANUAL", "", "", ""]);
  }
  const sheets = {
    TRANSACT: createMemorySheet("TRANSACT", txRows),
    CASH_ANCHORS: createMemorySheet("CASH_ANCHORS", [
      ["account", "anchor_date_ms", "anchor_date_str", "anchor_amount", "note", "updated_at"],
      ["BCA", oldAnchorMs, "2026-06-01 00:00 WIB", 50_000_000, "Init", "2026-06-01"]
    ]),
    CASH_POSITION: createMemorySheet("CASH_POSITION", [
      ["updated_at", "saldo_bca", "tagihan_cc", "aktual_cash", "keterangan", "cash_rdn"],
      ["2026-06-01 00:00 WIB", 50_000_000, 0, 50_000_000, "Init", 0]
    ]),
    STOCK_TRANSACTIONS: createMemorySheet("STOCK_TRANSACTIONS", [
      ["period_str", "date_str", "category", "description", "amount"],
      ["Desember 2026", "20/12/2026", "Beli", "Beli saham BBCA — 100 lembar @ Rp 10,000.00 (TC Ref: 555666)", 1_000_000]
    ]),
    NET_WORTH_DAILY: createMemorySheet("NET_WORTH_DAILY", [
      ["date_ymd", "total_aset_bersih", "cash_bersih", "saldo_bca", "cash_rdn", "tagihan_cc", "stock_aset", "mf_aset", "bond_aset", "source", "updated_at"],
      ["2026-12-29", 60_000_000, 50_000_000, 50_000_000, 0, 0, 10_000_000, 0, 0, "SNAPSHOT", "29/12/2026"]
    ]),
    SETTINGS: createMemorySheet("SETTINGS", [["key", "value"]])
  };
  const mockSs = {
    getName: () => "DB_Keuangan_Rifqi",
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => { sheets[n] = createMemorySheet(n); return sheets[n]; }
  };

  const { src, ctx } = loadGasCode("backend/Code.gs", {
    initialProps: { APP_PASSWORD: "pw-test-value-123" }
  });
  const api = vm.runInNewContext(
    `${src}\ngetAppSpreadsheet_ = () => mockSs; ({ isWriteAction_, doPost })`,
    { ...ctx, mockSs }
  );

  assert.equal(api.isWriteAction_("getCore"), false);
  assert.equal(api.isWriteAction_("getHistory"), false);

  const allRes = JSON.parse(
    api.doPost({ postData: { contents: JSON.stringify({ action: "getAll", password: "pw-test-value-123" }) } }).body
  );
  const coreRes = JSON.parse(
    api.doPost({ postData: { contents: JSON.stringify({ action: "getCore", password: "pw-test-value-123" }) } }).body
  );
  const histRes = JSON.parse(
    api.doPost({ postData: { contents: JSON.stringify({ action: "getHistory", password: "pw-test-value-123" }) } }).body
  );

  assert.equal(allRes.status, "ok");
  assert.equal(coreRes.status, "ok");
  assert.equal(histRes.status, "ok");

  // getCore matches getAll cashPosition identically (computed from ALL rows including >95d ago)
  assert.deepEqual(coreRes.data.cashPosition, allRes.data.cashPosition);
  assert.equal(coreRes.data.partialHistory, true);
  assert.equal(coreRes.data.totalTxCount, 225);
  assert.equal(coreRes.data.transactions.length, 200); // 5 in 95d -> padded up to 200 newest
  assert.equal(Object.prototype.hasOwnProperty.call(coreRes.data, "stockTransactions"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(coreRes.data, "netWorthDaily"), false);
  assert.ok(coreRes.data.transactions.some((t) => t._id === 225));

  // getHistory returns full history
  assert.equal(histRes.data.partialHistory, false);
  assert.equal(histRes.data.transactions.length, 225);
  assert.equal(histRes.data.stockTransactions.length, 1);
  assert.equal(histRes.data.netWorthDaily.length, 1);
});
