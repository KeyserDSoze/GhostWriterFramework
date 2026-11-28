const REQUESTED_RELEASE = new URL(self.location.href).searchParams.get("v") || "unknown";
importScripts(`./precache-manifest.js?v=${encodeURIComponent(REQUESTED_RELEASE)}`);

// The registration URL is authoritative. A stale imported manifest must never
// relabel an old asset set as the newly requested release.
const RELEASE = REQUESTED_RELEASE;
if (self.__NARRARIUM_RELEASE__ && self.__NARRARIUM_RELEASE__ !== RELEASE) {
  throw new Error(`Precache release mismatch: requested ${RELEASE}, received ${self.__NARRARIUM_RELEASE__}.`);
}
const PRECACHE_NAME = `narrarium-precache-${RELEASE}`;
const RUNTIME_NAME = `narrarium-runtime-${RELEASE}`;
const OWNED_CACHE_PREFIX = "narrarium-";
const MAX_RUNTIME_ENTRIES = 192;

function scopeUrl() {
  return new URL(self.registration.scope).href;
}

function scopedUrl(path) {
  return new URL(path, scopeUrl()).href;
}

async function trimRuntimeCache(cache) {
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_RUNTIME_ENTRIES)).map((request) => cache.delete(request)));
}

const REPORT_CHANNEL = "narrarium-sw";
// A request that has not answered in this long has failed: a slow mobile connection is waited for, a request that hangs is not.
const FETCH_TIMEOUT_MS = 60_000;
const FETCH_ATTEMPTS = 3;
const FETCH_RETRY_MS = 1_500;
const CRITICAL = self.__NARRARIUM_CRITICAL__ || self.__NARRARIUM_PRECACHE__ || [];
const PRECACHE = self.__NARRARIUM_PRECACHE__ || [];

/** Tells the pages what the install of this release did (the update page says it in words): on a channel, and straight to the pages that cannot hear the channel. */
function report(message) {
  const payload = { type: "NARRARIUM_SW", version: RELEASE, ...message };
  try {
    const channel = new BroadcastChannel(REPORT_CHANNEL);
    channel.postMessage(payload);
    channel.close();
    return;
  } catch {
    // No channel here: the pages are told one by one.
  }
  self.clients.matchAll({ includeUncontrolled: true, type: "window" }).then((clients) => clients.forEach((client) => client.postMessage(payload))).catch(() => undefined);
}

class InstallError extends Error {
  constructor(url, status, reason) {
    super(`${reason}: ${url}${status ? ` (${status})` : ""}`);
    this.url = url;
    this.status = status;
    this.reason = reason;
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const transient = (error) => error.reason !== "http" || error.status === 408 || error.status === 429 || error.status >= 500;

async function fetchInto(cache, url) {
  for (let attempt = 1; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const request = new Request(url, { cache: "reload" });
      const response = await fetch(request, { signal: controller.signal });
      if (!response.ok) throw new InstallError(url, response.status, "http");
      await cache.put(request, response);
      return;
    } catch (cause) {
      const error = cause instanceof InstallError ? cause : new InstallError(url, 0, controller.signal.aborted ? "timeout" : "network");
      if (attempt >= FETCH_ATTEMPTS || !transient(error)) throw error;
      await pause(FETCH_RETRY_MS * attempt);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Runs `task` for every item, a few at a time; the first failure stops the ones not started and is the one that is thrown. */
async function pool(items, task, width) {
  const queue = [...items];
  let failure = null;
  const run = async () => {
    while (queue.length && !failure) {
      const item = queue.shift();
      try {
        await task(item);
      } catch (error) {
        failure ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, Math.max(1, queue.length)) }, run));
  if (failure) throw failure;
}

/** The part of the precache that the install did not wait for: fetched one file at a time, the ones already held skipped, and never failing the release. */
async function cacheRemaining() {
  const cache = await caches.open(PRECACHE_NAME);
  const held = new Set(CRITICAL);
  let failed = 0;
  await pool(PRECACHE.filter((path) => !held.has(path)).map(scopedUrl), async (url) => {
    if (await cache.match(url)) return;
    try {
      await fetchInto(cache, url);
    } catch {
      failed += 1;
    }
  }, 3);
  report({ event: "background-done", failed });
  return failed;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    report({ event: "install-started" });
    try {
      const cache = await caches.open(PRECACHE_NAME);
      await pool([scopeUrl(), ...CRITICAL.map(scopedUrl)], (url) => fetchInto(cache, url), 6);
    } catch (error) {
      // The install fails as a whole, and the pages are told which file it was.
      report({ event: "install-failed", url: error.url, status: error.status, reason: error.reason || "other" });
      throw error;
    }
    report({ event: "install-ok" });
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(OWNED_CACHE_PREFIX) && key !== PRECACHE_NAME && key !== RUNTIME_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
  // The page saw this release installed: the rest of the precache follows, while the release waits.
  if (event.data?.type === "CACHE_REMAINING") event.waitUntil(cacheRemaining().catch(() => undefined));
  if (event.data?.type === "CACHE_APP_SHELL_ASSETS") {
    event.waitUntil(caches.open(PRECACHE_NAME)
      .then((cache) => Promise.allSettled((self.__NARRARIUM_APP_SHELL_ASSETS__ || []).map((path) => cache.add(new Request(scopedUrl(path), { cache: "reload" })))))
      .then(async (results) => {
        event.ports[0]?.postMessage({ failed: results.filter((result) => result.status === "rejected").length });
        await cacheRemaining().catch(() => undefined);
      }));
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const microsoftPopupPath = new URL("msal-popup.html", scopeUrl()).pathname;
  const microsoftCallbackPath = new URL("auth/microsoft-callback.html", scopeUrl()).pathname;
  if (request.mode === "navigate" && (url.pathname === microsoftPopupPath || url.pathname === microsoftCallbackPath)) {
    event.respondWith(fetch(request, { cache: "no-store" }));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      caches.open(PRECACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
        if (cached) return cached;
        const shell = await cache.match(scopeUrl());
        if (shell) return shell;
        return fetch(request);
      }),
    );
    return;
  }

  const assetRoot = new URL("assets/", scopeUrl()).pathname;
  if (!url.pathname.startsWith(assetRoot) && !["worker", "image", "font"].includes(request.destination)) return;

  event.respondWith(
    caches.match(request, { ignoreSearch: true, ignoreVary: true }).then(async (cached) => {
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) {
        const runtime = await caches.open(RUNTIME_NAME);
        await runtime.put(request, response.clone());
        await trimRuntimeCache(runtime);
      }
      return response;
    }),
  );
});
