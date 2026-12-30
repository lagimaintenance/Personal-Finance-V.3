#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const BACKEND_DIR = path.join(ROOT_DIR, "backend");
const CLASP_FALLBACK_BIN = path.join(os.homedir(), ".npm-global", "bin", "clasp");

const TARGETS = {
  primary: {
    name: "primary (default)",
    claspUser: null,
    scriptId: "1fJIP0aTsl5NK92QF8HzTHjRoPDniiR0DptFogZVkC-9a0eJ_GwunUZeu",
    deploymentId: "AKfycbyiF7q5xhn0UyPSAvhhxjKen11PBJE9r2nDBJZq09wfVP5X1w9oK-l1GP14qLEBOuaF",
    fileMap: {
      "Code.gs": "Kode.js",
      "GmailBca_AutoSync.gs": "BCA.js",
      "StockbitTC_AutoSync.gs": "Trade Confirmation.js",
      "DailyStockPrices.gs": "IHSG.js",
      "TradingDesk_Engine.gs": "Trading Desk.js"
    }
  },
  secondary: {
    name: "secondary (akun2)",
    claspUser: "akun2",
    scriptId: "1qhUakgWiH1rWUioFPmWUQNa-EEulEYQwpU0kFB4ynQk-DfZMsrBQNaXR",
    deploymentId: "AKfycbyTD2DKe2zZ2_23oFnS8XgVIZJaKWHj4lNOwztdD_oT65cflBUREwPtIJ2eeAunasg98A",
    fileMap: {
      "Code.gs": "Kode.js",
      "GmailBca_AutoSync.gs": "BCA.js",
      "StockbitTC_AutoSync.gs": "Stockbit.js",
      "DailyStockPrices.gs": "IHSG.js",
      "TradingDesk_Engine.gs": "Trading Desk.js"
    }
  }
};

function parseArgs(argv) {
  const opts = {
    target: "all",
    description: "Personal Finance v3.9",
    checkOnly: false,
    dryRun: false,
    allowDirty: false,
    skipCheck: false
  };
  for (const arg of argv) {
    if (arg === "--check-only") opts.checkOnly = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--allow-dirty") opts.allowDirty = true;
    else if (arg === "--skip-check") opts.skipCheck = true;
    else if (arg.startsWith("--target=")) opts.target = arg.slice("--target=".length);
    else if (arg.startsWith("--desc=")) opts.description = arg.slice("--desc=".length);
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/deploy-gas.mjs [--check-only] [--dry-run] [--allow-dirty] [--skip-check] [--target=all|primary|secondary] [--desc=\"...\"]"
      );
      process.exit(0);
    }
  }
  return opts;
}

function syntaxCheckBackendSources() {
  const files = fs.readdirSync(BACKEND_DIR).filter((f) => f.endsWith(".gs")).sort();
  if (!files.length) {
    throw new Error("No backend/*.gs files found.");
  }
  for (const file of files) {
    const fullPath = path.join(BACKEND_DIR, file);
    const src = fs.readFileSync(fullPath, "utf8");
    execFileSync(process.execPath, ["--input-type=commonjs", "--check"], {
      input: src,
      stdio: ["pipe", "inherit", "inherit"]
    });
  }
  for (const [targetKey, cfg] of Object.entries(TARGETS)) {
    for (const file of files) {
      if (!Object.prototype.hasOwnProperty.call(cfg.fileMap, file)) {
        throw new Error(`backend/${file} is missing from TARGETS.${targetKey}.fileMap`);
      }
    }
  }
  console.log(`✓ Syntax-checked ${files.length} backend/*.gs files (all targets mapped).`);
}

function resolveClaspCmd() {
  try {
    execFileSync("clasp", ["--version"], { stdio: "ignore" });
    return "clasp";
  } catch {
    if (fs.existsSync(CLASP_FALLBACK_BIN)) return CLASP_FALLBACK_BIN;
    return "clasp";
  }
}

function ensurePreflightForDeploy(opts) {
  if (opts.dryRun) return;
  if (!opts.skipCheck) {
    execFileSync("npm", ["run", "check"], { cwd: ROOT_DIR, stdio: "inherit" });
  }
  if (!opts.allowDirty) {
    const dirty = execFileSync("git", ["status", "--porcelain"], {
      cwd: ROOT_DIR,
      encoding: "utf8"
    }).trim();
    if (dirty) {
      throw new Error("Working tree is not clean. Commit/stash changes or pass --allow-dirty.");
    }
  }
}

function runClasp(claspCmd, claspUser, args, cwd) {
  const fullArgs = claspUser ? ["-u", claspUser, ...args] : args;
  return execFileSync(claspCmd, fullArgs, { cwd, stdio: "inherit" });
}

function deployTarget(claspCmd, targetKey, cfg, opts) {
  console.log(`\n==> Preparing ${cfg.name} (${cfg.scriptId})`);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `pf-gas-${targetKey}-`));
  try {
    // Clone live project first so .clasp.json and appsscript.json match remote untouched
    runClasp(claspCmd, cfg.claspUser, ["clone", cfg.scriptId], tmpDir);

    for (const [srcName, remoteName] of Object.entries(cfg.fileMap)) {
      const srcPath = path.join(BACKEND_DIR, srcName);
      const destPath = path.join(tmpDir, remoteName);
      fs.copyFileSync(srcPath, destPath);
      execFileSync(process.execPath, ["--check", destPath], { stdio: "inherit" });
    }
    console.log(`✓ Staged & verified ${Object.keys(cfg.fileMap).length} files for ${cfg.name}`);

    if (opts.dryRun) {
      console.log(`[dry-run] Skipping push/deploy for ${cfg.name}`);
      return;
    }

    runClasp(claspCmd, cfg.claspUser, ["push", "-f"], tmpDir);
    runClasp(
      claspCmd,
      cfg.claspUser,
      ["deploy", "-i", cfg.deploymentId, "-d", opts.description],
      tmpDir
    );
    console.log(`✓ Pushed & redeployed ${cfg.name} (${cfg.deploymentId})`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  syntaxCheckBackendSources();
  if (opts.checkOnly) return;

  const targetKeys =
    opts.target === "all"
      ? ["primary", "secondary"]
      : TARGETS[opts.target]
        ? [opts.target]
        : null;

  if (!targetKeys) {
    throw new Error(`Unknown --target="${opts.target}". Use all, primary, or secondary.`);
  }

  const claspCmd = resolveClaspCmd();
  ensurePreflightForDeploy(opts);
  for (const key of targetKeys) {
    deployTarget(claspCmd, key, TARGETS[key], opts);
  }
}

main();
