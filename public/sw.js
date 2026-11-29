/* WG App service worker — offline shell + install support */
// Bump on any change to caching behaviour: `activate` deletes every other cache.
const CACHE = "wg-app-v2";
const OFFLINE_URL = "/offline";
const PRECACHE = [
  OFFLINE_URL,
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
];

/**
 * Cache the offline page *and* the CSS/JS/fonts it references. Caching only the
 * HTML meant the offline screen rendered unstyled unless those hashed assets
 * happened to be cached already from an earlier visit.
 */
async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(PRECACHE);
  try {
    const res = await cache.match(OFFLINE_URL);
    const html = res ? await res.text() : "";
    const assets = [...html.matchAll(/(?:href|src)="(\/_next\/static\/[^"]+)"/g)].map(
      (m) => m[1].replace(/&amp;/g, "&")
    );
    await cache.addAll([...new Set(assets)]);
  } catch {
    // Best effort: the offline page still works, just possibly unstyled.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

/** Store a copy only when it is a real, successful same-origin response. */
function remember(request, response) {
  if (!response.ok || response.type !== "basic") return;
  const copy = response.clone();
  caches
    .open(CACHE)
    .then((cache) => cache.put(request, copy))
    .catch(() => {});
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never cache auth hops or API responses.
  if (url.pathname.startsWith("/api/")) return;

  // HTML navigations: network-first, so the flat's data is always fresh when
  // online; fall back to the last copy of that page, then the offline page.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // A redirect (e.g. to /whoami after logout) is not the page asked for.
          if (!response.redirected) remember(request, response);
          return response;
        })
        .catch(() =>
          caches
            .match(request)
            .then((cached) => cached || caches.match(OFFLINE_URL))
        )
    );
    return;
  }

  // Hashed build assets, icons and fonts: cache-first.
  if (
    url.pathname.startsWith("/_next/static/") ||
    /\.(?:css|png|svg|jpg|jpeg|gif|webp|ico|woff2?)$/.test(url.pathname)
  ) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            remember(request, response);
            return response;
          })
      )
    );
    return;
  }

  // Everything else (RSC payloads, Server Actions, manifest, sw.js): network.
});

// Logging out wipes cached pages, so the next person on a shared phone cannot
// open the previous flatmate's pages offline. Posted by ServiceWorkerRegister.
self.addEventListener("message", (event) => {
  if (event.data === "wg:clear-pages") {
    event.waitUntil(
      caches.open(CACHE).then(async (cache) => {
        const keep = new Set(PRECACHE.map((p) => new URL(p, self.location.origin).href));
        for (const req of await cache.keys()) {
          const u = new URL(req.url);
          if (!keep.has(req.url) && !u.pathname.startsWith("/_next/static/") && !/\.\w+$/.test(u.pathname)) {
            await cache.delete(req);
          }
        }
      })
    );
  }
});
