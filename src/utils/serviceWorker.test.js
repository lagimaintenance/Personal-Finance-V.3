import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function harness() {
  const listeners = {};
  const deleted = [];
  const batches = [];
  const origin = "https://app.invalid";
  const cache = {
    addAll: async urls => batches.push(urls),
    match: async key => key === "/index.html" ? new Response('<script src="/assets/app-abc.js"></script><link href="/assets/main-abc.css">') : null
  };
  const calls = [];
  vm.runInNewContext(readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8"), {
    self: {
      addEventListener: (name, listener) => { listeners[name] = listener; },
      location: { origin }, clients: { claim() {} }
    },
    caches: {
      open: async () => cache,
      keys: async () => ["other-app", "personal-finance-shell-v391", "personal-finance-shell-v3102"],
      delete: async key => deleted.push(key)
    },
    fetch: async r => { calls.push(r); throw Error("offline"); },
    Request, Response, URL
  });
  const run = name => new Promise(resolve => listeners[name]({waitUntil: resolve}));
  function request(path, method = "GET", mode = "cors") {
    let response;
    listeners.fetch({ request: { url: new URL(path, origin).href, method, mode },
      respondWith: value => { response = value; } });
    return response;
  }
  return {run, request, deleted, cache, calls, batches};
}

test("shell installation caches entry bundles, rejects failed installs and scopes cleanup", async () => {
  const { run, deleted, batches, cache } = harness();
  await run("install");
  assert.deepEqual([...batches[1]], ["/assets/app-abc.js", "/assets/main-abc.css"]);
  await run("activate");
  assert.deepEqual(deleted, ["personal-finance-shell-v391"]);
  cache.addAll = async () => { throw Error("missing asset"); };
  await assert.rejects(run("install"), /missing asset/);
});

test("offline navigation and asset hits work without intercepting API requests", async () => {
  const { request, calls, cache } = harness();
  assert.equal(request("/assets/file.js", "POST"), undefined);
  assert.equal(request("/api/data"), undefined);
  assert.equal(request("https://other.invalid/assets/main.js"), undefined);
  assert.match(await (await request("/", "GET", "navigate")).text(), /app-abc/);
  cache.match = async () => new Response("cached");
  assert.equal(await (await request("/assets/app-abc.js")).text(), "cached");
  assert.equal(calls.length, 1);
});
