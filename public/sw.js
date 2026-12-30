const CACHE_VERSION = "get-it-v5";
const APP_CACHE = `${CACHE_VERSION}-app`;
const ASSET_CACHE = `${CACHE_VERSION}-assets`;
const VENDOR_CACHE = `${CACHE_VERSION}-vendors`;
const MAX_VENDOR_ENTRIES = 50;
const APP_PATHS = new Set(["/", "/checkout", "/offline"]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll([
        "/", "/checkout", "/offline", "/manifest.webmanifest",
        "/icon.svg", "/icon-192.png", "/icon-512.png",
      ]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith("get-it-") && !key.startsWith(CACHE_VERSION))
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("push", (event) => {
  let payload = { title: "Get It Now", body: "You have a new update.", link: "/" };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {}
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: payload.link || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
    const existing = windowClients.find((client) => client.url === url);
    if (existing) return existing.focus();
    return clients.openWindow(url);
  }));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname === "/api/vendors") {
    const work = vendorResponse(request);
    event.respondWith(work.then(({ response }) => response));
    event.waitUntil(work.then(({ refresh }) => refresh).catch((error) =>
      console.warn("vendor refresh failed; using cached listings", error)));
    return;
  }

  if (request.mode === "navigate" && APP_PATHS.has(url.pathname)) {
    event.respondWith(navigationResponse(request, url.pathname));
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(assetResponse(request));
  }
});

async function vendorResponse(request) {
  const cache = await caches.open(VENDOR_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request).then(async (response) => {
    if (response.ok
      && response.headers.get("content-type")?.includes("application/json")
      && !response.headers.has("set-cookie")
      && !request.headers.has("authorization")) {
      try {
        const cachedResponse = response.clone();
        const headers = new Headers(cachedResponse.headers);
        headers.set("x-get-it-cached-at", String(Date.now()));
        await cache.put(request, new Response(cachedResponse.body, {
          status: cachedResponse.status,
          statusText: cachedResponse.statusText,
          headers,
        }));
        await trimCache(cache);
      } catch (error) {
        console.warn("vendor cache update failed", error);
      }
    }
    return response;
  });

  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set("x-get-it-cache", "stale");
    return { response: new Response(cached.body, { status: cached.status, statusText: cached.statusText, headers }), refresh };
  }

  try {
    return { response: await refresh, refresh: Promise.resolve() };
  } catch {
    return { response: Response.json({ error: "offline_no_cached_vendors" }, { status: 503 }), refresh: Promise.resolve() };
  }
}

async function navigationResponse(request, pathname) {
  try {
    const response = await fetch(request);
    if (response.ok && !response.headers.has("set-cookie")) {
      const cache = await caches.open(APP_CACHE);
      await cache.put(pathname, response.clone());
    }
    return response;
  } catch {
    const cache = await caches.open(APP_CACHE);
    return await cache.match(pathname)
      ?? await cache.match("/offline")
      ?? Response.error();
  }
}

async function assetResponse(request) {
  const cache = await caches.open(ASSET_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw error;
  }
}

async function trimCache(cache) {
  const keys = await cache.keys();
  const oldKeys = keys.slice(0, Math.max(keys.length - MAX_VENDOR_ENTRIES, 0));
  await Promise.all(oldKeys.map((key) => cache.delete(key)));
}
