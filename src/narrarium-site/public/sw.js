const REQUESTED_RELEASE = new URL(self.location.href).searchParams.get("v") || "unknown";
importScripts(`./precache-manifest.js?v=${encodeURIComponent(REQUESTED_RELEASE)}`);

function versionParts(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version || "");
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

function isNewer(candidate, current) {
  const next = versionParts(candidate);
  const installed = versionParts(current);
  if (!next || !installed) return false;
  for (let index = 0; index < 3; index += 1) if (next[index] !== installed[index]) return next[index] > installed[index];
  return false;
}

// The registration URL is authoritative. A stale imported manifest must never relabel an old asset set as the newly requested release: a manifest OLDER than the URL says is refused.
// A manifest NEWER than it is the other way round: this is the browser looking again at a registration that was made for a release the site has since left (it looks again on every reload),
// and the files of that release are gone. The worker then MIGRATES: it installs the release the manifest names, and takes over by itself once it holds it (see the install), because the
// pages the old worker serves ask for files that no longer exist and cannot fetch the new ones themselves (#133).
const MANIFEST_RELEASE = self.__NARRARIUM_RELEASE__;
const MIGRATING = Boolean(MANIFEST_RELEASE) && MANIFEST_RELEASE !== REQUESTED_RELEASE && isNewer(MANIFEST_RELEASE, REQUESTED_RELEASE);
if (MANIFEST_RELEASE && MANIFEST_RELEASE !== REQUESTED_RELEASE && !MIGRATING) {
  throw new Error(`Precache release mismatch: requested ${REQUESTED_RELEASE}, received ${MANIFEST_RELEASE}.`);
}
const RELEASE = MIGRATING ? MANIFEST_RELEASE : REQUESTED_RELEASE;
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
const transient = (error) => (error.reason !== "retired" && error.reason !== "http") || error.status === 408 || error.status === 429 || error.status >= 500;

/** Set by `RETIRE` (the page is taking the app files away): from then on this worker writes no cache, whatever it had under way (#133). */
let retired = false;

async function fetchInto(cache, url) {
  for (let attempt = 1; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const request = new Request(url, { cache: "reload" });
      const response = await fetch(request, { signal: controller.signal });
      if (!response.ok) throw new InstallError(url, response.status, "http");
      if (retired) throw new InstallError(url, 0, "retired");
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

/**
 * The part of the precache that the install did not wait for: fetched a few files at a time, the ones already held skipped, and never failing the release. Answers the first file it could not have.
 * `waiting`: the author asked for the update and waits for it: more files at once, and the pages are told how many of the release's files are held (`update-progress`).
 */
async function cacheRemaining({ waiting = false } = {}) {
  // A worker whose precache is gone (the app files were taken away, `reinstallAppFiles`) does not make it again: it owns nothing and is on its way out.
  if (retired || !(await caches.has(PRECACHE_NAME))) return { failed: 0, first: null, absent: true };
  const cache = await caches.open(PRECACHE_NAME);
  const held = new Set(CRITICAL);
  let failed = 0;
  let first = null;
  const urls = PRECACHE.filter((path) => !held.has(path)).map(scopedUrl);
  const total = PRECACHE.length;
  let done = total - urls.length;
  let last = 0;
  const tell = (force) => {
    if (!waiting) return;
    const now = Date.now();
    if (!force && now - last < 120) return;
    last = now;
    report({ event: "update-progress", done, total });
  };
  tell(true);
  await pool(urls, async (url) => {
    if (await cache.match(url)) { done += 1; tell(false); return; }
    try {
      await fetchInto(cache, url);
      done += 1;
      tell(false);
    } catch (error) {
      failed += 1;
      first ??= error;
    }
  }, waiting ? 8 : 3);
  tell(true);
  report({ event: "background-done", failed, ...(first ? { url: first.url, status: first.status, reason: first.reason } : {}) });
  return { failed, first };
}

/** The files without which the release cannot answer a page: fetched into the precache, all or nothing. */
async function precacheCritical() {
  if (retired) throw new InstallError("", 0, "retired");
  const cache = await caches.open(PRECACHE_NAME);
  await pool([scopeUrl(), ...CRITICAL.map(scopedUrl)], (url) => fetchInto(cache, url), 6);
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    report({ event: "install-started" });
    try {
      await precacheCritical();
    } catch (error) {
      // The install fails as a whole, and the pages are told which file it was. A worker retired by a reinstall (#133) is not a failed install: nothing is reported, so that nothing is retried.
      if (error.reason !== "retired") report({ event: "install-failed", url: error.url, status: error.status, reason: error.reason || "other" });
      throw error;
    }
    report({ event: "install-ok" });
    if (MIGRATING) {
      // The release in use is gone from the site: this one takes over as soon as it holds all its files (what cannot be had is not waited for: the old one cannot be used either).
      await cacheRemaining().catch(() => undefined);
      await self.skipWaiting();
    }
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
  // A release takes over the pages only when it holds every file of its precache: the pages it serves to every reload must not ask the site for a file that the site no longer has.
  // One that cannot complete (a file is gone: the site has moved on) is not put over the one that works, and the page is told.
  if (event.data?.type === "SKIP_WAITING") {
    // `rebuild`: a page of this very release asks for the takeover of a worker that a reinstall retired and whose precache was taken away (the registration came back with it, and nothing installs again).
    // That worker holds its files anew, all of them, before it takes over; it is never asked by a page of another release, and a retired worker is not brought back by anything else.
    const rebuild = event.data.rebuild === true && event.data.version === RELEASE;
    event.waitUntil((async () => {
      if (rebuild && (retired || !(await caches.has(PRECACHE_NAME)))) {
        retired = false;
        await precacheCritical();
      }
      const { failed, first, absent } = await cacheRemaining({ waiting: true });
      if (absent) report({ event: "activate-refused", failed: -1, reason: "absent" });
      else if (failed === 0) {
        report({ event: "update-activating" });
        await self.skipWaiting();
      }
      else report({ event: "activate-refused", failed, url: first?.url, status: first?.status, reason: first?.reason });
    })().catch(() => report({ event: "activate-refused", failed: -1 })));
  }
  // The page saw this release installed: the rest of the precache follows, while the release waits.
  if (event.data?.type === "RETIRE") retired = true;
  if (event.data?.type === "CACHE_REMAINING") event.waitUntil(cacheRemaining().catch(() => undefined));
  if (event.data?.type === "CACHE_APP_SHELL_ASSETS" && !retired) {
    event.waitUntil(caches.has(PRECACHE_NAME).then((held) => { if (!held || retired) throw new Error("no precache"); return caches.open(PRECACHE_NAME); })
      .then((cache) => Promise.allSettled((self.__NARRARIUM_APP_SHELL_ASSETS__ || []).map((path) => cache.add(new Request(scopedUrl(path), { cache: "reload" })))))
      .then(async (results) => {
        event.ports[0]?.postMessage({ failed: results.filter((result) => result.status === "rejected").length });
        await cacheRemaining().catch(() => undefined);
      })
      .catch(() => event.ports[0]?.postMessage({ failed: -1 })));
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
      // Without its precache this worker owns no pages: the network answers, and nothing is opened (`caches.open` would make the cache again).
      caches.has(PRECACHE_NAME).then((held) => (held && !retired ? caches.open(PRECACHE_NAME) : null)).then(async (cache) => {
        const cached = cache && await cache.match(request, { ignoreSearch: true, ignoreVary: true });
        if (cached) return cached;
        const shell = cache && await cache.match(scopeUrl());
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
      if (response.ok && !retired && await caches.has(PRECACHE_NAME)) {
        const runtime = await caches.open(RUNTIME_NAME);
        if (retired) return response;
        await runtime.put(request, response.clone());
        await trimRuntimeCache(runtime);
      }
      return response;
    }),
  );
});
