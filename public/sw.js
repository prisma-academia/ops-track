/*
 * UX-012 (todov1/11 §6): OpsTrack service worker.
 *
 *  - Pages: network first. A field screen that loaded once is kept, so it
 *    still opens on a bad network; anything else falls back to /offline.html.
 *  - Built assets (/_next/static, hashed names) and icons: cache first.
 *  - API calls, auth and uploads are never cached or replayed here: queued
 *    writes live in the page's outbox (lib/client/outbox.ts), which replays
 *    them with their original Idempotency-Key.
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

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL).then((c) => c.addAll([OFFLINE_URL, "/assets/images/opstrack-icon.png"])).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("opstrack-") && ![SHELL, PAGES, ASSETS].includes(k)).map((k) => caches.delete(k))))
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

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/data") || url.pathname.includes("/auth/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));
  }
});

// Sign-out clears saved pages so the next person on a shared phone sees none of them.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "opstrack:clear-pages") {
    event.waitUntil(caches.delete(PAGES));
  }
});
