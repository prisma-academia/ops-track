/*
 * UX-012 (todov1/11 §6): OpsTrack service worker.
 *
 *  - Pages: network first. A field screen that loaded once is kept, so it
 *    still opens on a bad network; anything else falls back to /offline.html.
 *  - Built assets (/_next/static, hashed names) and icons: cache first.
 *  - Other API calls, auth and uploads are never cached or replayed here: queued
 *    writes live in the page's outbox (lib/client/outbox.ts), which replays
 *    them with their original Idempotency-Key.
 *  - Reference data (UX-012 sweep): a short allow-list of read-only lookup
 *    APIs the field screens load (stations, waybill suppliers/depots/
 *    transporters, the measurement mode) is network first and the last good
 *    answer is kept, so a form still has its pick lists on a bad network. A
 *    copy served from the cache carries `X-OpsTrack-Offline-Copy: 1`. Cleared
 *    at sign-out with the saved pages.
 */
const VERSION = "v1";
const SHELL = `opstrack-shell-${VERSION}`;
const PAGES = `opstrack-pages-${VERSION}`;
const ASSETS = `opstrack-assets-${VERSION}`;
const OFFLINE_URL = "/offline.html";
const MAX_PAGES = 30;
// Only field screens are kept for offline use (privacy on shared phones): the rest show the offline page.
// FLT-011 follow-up: the driver's trip page (signed trip link) opens again without signal; taps queue on the phone.
const FIELD_PAGES = ["/admin/station/clients/dispense", "/admin/station/waybills/create", "/admin/finance/expenses", "/admin/station/expenses", "/admin/command/today", "/admin/driver"];
const isFieldPage = (path) => FIELD_PAGES.some((p) => path === p || path.startsWith(`${p}/`));
const REFERENCE = `opstrack-reference-${VERSION}`;
const MAX_REFERENCE = 40;
// Exact paths only (query strings are part of the cache key): lists, never records.
const REFERENCE_APIS = ["/api/tenant/stations", "/api/tenant/waybills/lookups", "/api/tenant/policy/measurement-mode"];
const isReferenceApi = (path) => REFERENCE_APIS.includes(path);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((c) => c.addAll([OFFLINE_URL, "/assets/images/opstrack-icon.png"])).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("opstrack-") && ![SHELL, PAGES, ASSETS, REFERENCE].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function networkFirstPage(request) {
  try {
    const response = await fetch(request);
    // Only plain successful pages are kept (no redirects to login, no errors).
    if (response.ok && response.type === "basic" && !response.redirected && isFieldPage(new URL(request.url).pathname)) {
      const copy = response.clone();
      caches.open(PAGES).then((c) => c.put(request, copy)).then(() => trim(PAGES, MAX_PAGES));
    }
    return response;
  } catch {
    const cached = await caches.match(request, { cacheName: PAGES });
    return cached || (await caches.match(OFFLINE_URL)) || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const copy = response.clone();
    caches.open(ASSETS).then((c) => c.put(request, copy));
  }
  return response;
}

// Reference lookups: network first; keep the last 200 answer; on a network
// failure serve that copy, marked so a screen can say it may be out of date.
async function networkFirstReference(request) {
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic" && !response.redirected) {
      const copy = response.clone();
      caches.open(REFERENCE).then((c) => c.put(request, copy)).then(() => trim(REFERENCE, MAX_REFERENCE));
    }
    return response;
  } catch (err) {
    const cached = await caches.match(request, { cacheName: REFERENCE });
    if (!cached) throw err;
    const headers = new Headers(cached.headers);
    headers.set("X-OpsTrack-Offline-Copy", "1");
    return new Response(await cached.blob(), { status: cached.status, statusText: cached.statusText, headers });
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isReferenceApi(url.pathname) && !request.headers.has("authorization")) {
    event.respondWith(networkFirstReference(request));
    return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/data") || url.pathname.includes("/auth/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));
  }
});

// Sign-out clears saved pages and reference data so the next person on a shared phone sees none of them.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "opstrack:clear-pages") {
    event.waitUntil(Promise.all([caches.delete(PAGES), caches.delete(REFERENCE)]));
  }
});
