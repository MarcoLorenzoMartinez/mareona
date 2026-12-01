/*
 * Mareona service worker.
 * Hand-written on purpose: the build uses Turbopack, which the common Workbox/Serwist
 * plugins do not support, and the strategies below are small enough to audit.
 *
 * Scope of offline support is an explicit allowlist (daily games + historical archive).
 * Everything else — live scores, auth, Supabase, API routes, Server Actions — always
 * goes to the network so users never see stale or cross-account data.
 */
const VERSION = "v9";
const SHELL_CACHE = `mareona-shell-${VERSION}`;
const STATIC_CACHE = `mareona-static-${VERSION}`;
const IMAGE_CACHE = `mareona-images-${VERSION}`;
const ACTIVE_CACHES = [SHELL_CACHE, STATIC_CACHE, IMAGE_CACHE];

const OFFLINE_URL = "/offline";
const HOME_SHELL_PATH = "/";
const CRITICAL_IMAGES = ["/logo.png"];
const PRECACHE_PATHS = [
  "/offline",
  "/",
  "/juegos",
  "/historico",
];
const OFFLINE_ROUTES = [
  "/offline",
  "/juegos",
  "/juegos/wordle",
  "/juegos/pregunta-del-dia",
  "/juegos/mas-o-menos",
  "/historico",
  "/historico/efemerides",
  "/historico/legado",
  "/historico/rivales",
];
const ARCHIVE_PREFIX = "/historico/";
const IMAGE_PREFIXES = ["/crests/", "/flags/", "/images/", "/stadiums/", "/icons/", "/_next/image"];

const NAVIGATION_TIMEOUT_MS = 6000;
// The home page shows live match data, so a cached copy is only a last resort when the
// network errors or stays unresponsive far longer than the archive routes tolerate.
const HOME_NETWORK_TIMEOUT_MS = 15000;
const MAX_STATIC_ENTRIES = 300;
const MAX_IMAGE_ENTRIES = 150;
const STATIC_ASSET_PATTERN =
  /\/_next\/static\/[^"'\s\\)<>]+?\.(?:js|css|woff2?)(?:\?[^"'\s\\)<>]*)?/g;

function isOfflineCapable(pathname) {
  return OFFLINE_ROUTES.includes(pathname) || pathname.startsWith(ARCHIVE_PREFIX);
}

function isFastShellRoute(pathname) {
  return pathname === HOME_SHELL_PATH;
}

/** Cache key preserves `?date=` for daily challenges/ephemerides while ignoring UTM/PWA params. */
function pageKey(url) {
  const dateParam = url.searchParams.get("date");
  const normalized = dateParam
    ? `${url.origin}${url.pathname}?date=${encodeURIComponent(dateParam)}`
    : `${url.origin}${url.pathname}`;
  return new Request(normalized);
}

function isCacheablePage(response) {
  return response.status === 200 && !response.redirected;
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  let overflow = keys.length - maxEntries;
  for (let i = 0; i < keys.length && overflow > 0; i += 1) {
    const pathname = new URL(keys[i].url).pathname;
    if (pathname === OFFLINE_URL || CRITICAL_IMAGES.includes(pathname)) continue;
    await cache.delete(keys[i]);
    overflow -= 1;
  }
}

async function precacheStaticAssets(html) {
  const assets = new Set(html.match(STATIC_ASSET_PATTERN) || []);
  const cache = await caches.open(STATIC_CACHE);
  await Promise.allSettled(
    [...assets].map(async (asset) => {
      if (await cache.match(asset)) return;
      const response = await fetch(asset);
      if (response.ok) await cache.put(asset, response);
    })
  );
}

async function precachePage(path) {
  const response = await fetch(path, { cache: "reload" });
  if (!isCacheablePage(response)) throw new Error(`Precache failed for ${path}`);
  const shell = await caches.open(SHELL_CACHE);
  await shell.put(pageKey(new URL(path, self.location.origin)), response.clone());
  // Without the page's JS/CSS the cached HTML would render but never become interactive.
  await precacheStaticAssets(await response.text());
}

async function precacheAll() {
  // Precache critical brand assets so they are guaranteed to exist offline.
  const imageCache = await caches.open(IMAGE_CACHE);
  await Promise.allSettled(
    CRITICAL_IMAGES.map(async (img) => {
      try {
        const response = await fetch(img, { cache: "reload" });
        if (response.ok) await imageCache.put(new Request(img), response);
      } catch {
        // Non-blocking fallback
      }
    })
  );

  // The offline fallback is mandatory: failing here aborts install so it is retried later.
  await precachePage(OFFLINE_URL);
  await Promise.allSettled(PRECACHE_PATHS.filter((p) => p !== OFFLINE_URL).map(precachePage));
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheAll().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((n) => n.startsWith("mareona-") && !ACTIVE_CACHES.includes(n)).map((n) => caches.delete(n))
      );
      await self.clients.claim();
    })()
  );
});

async function offlineFallback() {
  const cache = await caches.open(SHELL_CACHE);
  return (await cache.match(pageKey(new URL(OFFLINE_URL, self.location.origin)))) || Response.error();
}

/**
 * Network-only for the home page while the connection works: it renders the live match
 * result, so serving a stored copy (even for a few seconds) would show an outdated score or
 * kickoff time. The stored copy only covers real offline use, server errors and links that
 * hang past HOME_NETWORK_TIMEOUT_MS. Successful responses keep refreshing that copy and
 * its JS/CSS chunks so the offline fallback can still hydrate.
 */
async function handleHomeNavigation(event, url) {
  const cache = await caches.open(SHELL_CACHE);
  const key = pageKey(url);

  const network = fetch(event.request).then((response) => {
    if (response.status >= 500) throw new Error(`Home responded ${response.status}`);
    if (isCacheablePage(response)) {
      cache.put(key, response.clone());
      response
        .clone()
        .text()
        .then((html) => precacheStaticAssets(html))
        .catch(() => undefined);
    }
    return response;
  });
  event.waitUntil(network.catch(() => undefined));

  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error("Home navigation timed out")), HOME_NETWORK_TIMEOUT_MS)
  );

  try {
    return await Promise.race([network, timeout]);
  } catch {
    return (await cache.match(key)) || offlineFallback();
  }
}

/**
 * Network-first with a short timeout: on a saturated stadium connection a cached
 * copy beats waiting, while the network request keeps running to refresh the cache.
 */
async function handleNavigation(event) {
  const url = new URL(event.request.url);

  if (isFastShellRoute(url.pathname)) {
    return handleHomeNavigation(event, url);
  }

  if (!isOfflineCapable(url.pathname)) {
    try {
      return await fetch(event.request);
    } catch {
      return offlineFallback();
    }
  }

  const cache = await caches.open(SHELL_CACHE);
  const key = pageKey(url);
  const cached = await cache.match(key);

  const network = fetch(event.request).then((response) => {
    if (isCacheablePage(response)) {
      cache.put(key, response.clone());
    }
    return response;
  });
  event.waitUntil(network.catch(() => undefined));

  if (!cached) return network.catch(offlineFallback);

  const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NAVIGATION_TIMEOUT_MS));
  return Promise.race([network, timeout]).catch(() => cached);
}

async function cacheFirst(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    await trimCache(cacheName, maxEntries);
  }
  return response;
}

async function staleWhileRevalidate(event, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(event.request);
  const refresh = fetch(event.request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(event.request, response.clone());
        await trimCache(cacheName, maxEntries);
      }
      return response;
    })
    .catch(() => hit || Response.error());
  event.waitUntil(refresh);
  return hit || refresh;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(event));
    return;
  }

  if (url.pathname.startsWith("/_next/static/") || url.pathname === "/api/wordle/dict") {
    event.respondWith(cacheFirst(request, STATIC_CACHE, MAX_STATIC_ENTRIES));
    return;
  }

  if (
    IMAGE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix)) ||
    CRITICAL_IMAGES.includes(url.pathname)
  ) {
    event.respondWith(staleWhileRevalidate(event, IMAGE_CACHE, MAX_IMAGE_ENTRIES));
  }
});
