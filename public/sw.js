const PREFIX = "personal-finance-shell-v";
const CACHE_NAME = PREFIX + "3103";
const SHELL = ["/index.html", "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Keep the last installed worker if a new shell or its entry bundle fails.
    await cache.addAll(SHELL.map(path => new Request(new URL(path, self.location.origin), { cache: "reload" })));
    const html = await (await cache.match("/index.html")).text();
    const entries = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(m => m[1]);
    if (entries.length) await cache.addAll([...new Set(entries)]);
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(key => key.startsWith(PREFIX) && key !== CACHE_NAME);
    await Promise.all(old.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function staticAsset(request) {
  const cache = await caches.open(CACHE_NAME).catch(() => null);
  const hit = await cache?.match(request).catch(() => null);
  if (hit) return hit;
  const response = await fetch(request);
  // Firebase can return the SPA HTML fallback for an expired chunk URL.
  if (cache && response.status === 200 && response.type === "basic" &&
      !response.headers.get("Content-Type")?.includes("text/html")) {
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return (await cache.match("/index.html")) || Response.error();
    }));
  } else if (url.pathname.startsWith("/assets/") || SHELL.slice(1).includes(url.pathname)) {
    event.respondWith(staticAsset(req));
  }
});
