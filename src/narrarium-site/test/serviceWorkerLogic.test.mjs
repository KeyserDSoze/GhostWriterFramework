import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

// The service worker (`public/sw.js`) run in a stub of a worker's scope: what its install holds, when it takes over, and what it does when the site has moved on.

const SOURCE = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const CRITICAL = ["index.html", "app/index.html", "assets/entry.js"];
const REST = ["docs/index.html", "assets/docs.js", "favicon.svg"];

function memoryCaches() {
  const stores = new Map();
  const make = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return {
      put: async (request, response) => { entries.set(request.url, response); },
      match: async (request) => entries.get(typeof request === "string" ? request : request.url),
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      delete: async (request) => entries.delete(request.url),
    };
  };
  const match = async (request) => { for (const entries of stores.values()) { const hit = entries.get(typeof request === "string" ? request : request.url); if (hit) return hit; } return undefined; };
  return { stores, match, open: async (name) => make(name), keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name), has: async (name) => stores.has(name) };
}

/**
 * A worker's scope with the worker run in it. `site` answers a request: a status, or `"drop"`.
 * @param {{ requested: string, manifest: string, site?: (url: string) => number | "drop", existing?: string[] }} options
 */
function boot({ requested, manifest, site = () => 200, existing = [] }) {
  const handlers = {};
  const reports = [];
  const caches = memoryCaches();
  for (const name of existing) caches.stores.set(name, new Map());
  let skipped = 0;
  let claimed = 0;
  const calls = [];
  class Channel {
    postMessage(message) { reports.push(message); }
    close() {}
  }
  const scope = {
    location: { href: `https://x.test/sw.js?v=${requested}`, origin: "https://x.test" },
    registration: { scope: "https://x.test/" },
    addEventListener: (type, handler) => { handlers[type] = handler; },
    skipWaiting: async () => { skipped += 1; },
    clients: { claim: async () => { claimed += 1; }, matchAll: async () => [] },
    importScripts: () => {
      scope.__NARRARIUM_RELEASE__ = manifest;
      scope.__NARRARIUM_PRECACHE__ = [...CRITICAL, ...REST];
      scope.__NARRARIUM_CRITICAL__ = CRITICAL;
      scope.__NARRARIUM_APP_SHELL_ASSETS__ = [];
    },
  };
  const context = vm.createContext({
    self: scope,
    importScripts: () => scope.importScripts(),
    caches,
    BroadcastChannel: Channel,
    URL,
    Request: class { constructor(url, init) { this.url = url; this.init = init; this.mode = "same-origin"; } },
    fetch: async (request) => {
      calls.push(request.url);
      const status = site(request.url);
      if (status === "drop") throw new TypeError("Failed to fetch");
      return { ok: status >= 200 && status < 300, status, clone() { return this; } };
    },
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    Map,
    Error,
  });
  vm.runInContext(SOURCE, context);
  const dispatch = async (type, init = {}) => {
    const pending = [];
    await new Promise((resolve) => {
      handlers[type]({ ...init, waitUntil: (promise) => pending.push(promise), respondWith: (promise) => pending.push(promise) });
      Promise.allSettled(pending).then(resolve);
    });
    return Promise.allSettled(pending);
  };
  return { caches, reports, dispatch, calls, skipped: () => skipped, claimed: () => claimed };
}

const heldBy = (worker, name) => [...(worker.caches.stores.get(name)?.keys() ?? [])].map((url) => url.replace("https://x.test/", "") || "/");

test("an install holds the shell of the app and the critical files, reports it, and waits for the author to take it", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  const [result] = await worker.dispatch("install");
  assert.equal(result.status, "fulfilled");
  assert.deepEqual(heldBy(worker, "narrarium-precache-0.5.0").sort(), ["/", ...CRITICAL].sort());
  assert.deepEqual(worker.reports.map((report) => report.event), ["install-started", "install-ok"]);
  assert.equal(worker.skipped(), 0, "a release that was asked for waits");
});

test("an install that cannot hold a critical file fails as a whole and says which one and what the site answered", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0", site: (url) => (url.endsWith("assets/entry.js") ? 404 : 200) });
  const [result] = await worker.dispatch("install");
  assert.equal(result.status, "rejected", "a release that is not whole is never the one that takes over");
  const failed = worker.reports.find((report) => report.event === "install-failed");
  assert.equal(failed.url, "https://x.test/assets/entry.js");
  assert.equal(failed.status, 404);
  assert.equal(failed.reason, "http");
  assert.equal(worker.calls.filter((url) => url.endsWith("assets/entry.js")).length, 1, "a 404 is final");
});

test("a dropped connection is tried again, and a file that never arrives is the failure", async () => {
  let drops = 0;
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0", site: (url) => (url.endsWith("app/index.html") && drops++ < 1 ? "drop" : 200) });
  const [result] = await worker.dispatch("install");
  assert.equal(result.status, "fulfilled");
  assert.equal(worker.calls.filter((url) => url.endsWith("app/index.html")).length, 2);
});

test("a manifest older than the release the page asked for is refused: it must never relabel an old asset set", () => {
  assert.throws(() => boot({ requested: "0.5.0", manifest: "0.4.0" }), /Precache release mismatch: requested 0.5.0, received 0.4.0/);
});

test("when the site has moved on, a registration for a release it has left migrates to the one the site serves, and takes over once it holds it", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.7.0", existing: ["narrarium-precache-0.5.0", "narrarium-runtime-0.5.0"] });
  const [result] = await worker.dispatch("install");
  assert.equal(result.status, "fulfilled");
  assert.deepEqual(heldBy(worker, "narrarium-precache-0.7.0").sort(), ["/", ...CRITICAL, ...REST].sort(), "the release the site serves, whole");
  assert.equal(worker.caches.stores.has("narrarium-precache-0.5.0"), true, "the old one is deleted when the new one is active, not before");
  assert.equal(worker.skipped(), 1, "the pages of the release that is gone cannot fetch the new files: this one takes over by itself");
  assert.ok(worker.reports.every((report) => report.version === "0.7.0"), "what it tells the pages is the release it installed");
  await worker.dispatch("activate");
  assert.deepEqual([...worker.caches.stores.keys()], ["narrarium-precache-0.7.0"], "the caches of the release that is gone are deleted");
  assert.equal(worker.claimed(), 1);
});

test("a migration takes over although part of the rest could not be had: the release in use is gone, too", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.7.0", site: (url) => (url.endsWith("favicon.svg") ? 404 : 200) });
  const [result] = await worker.dispatch("install");
  assert.equal(result.status, "fulfilled");
  assert.equal(worker.skipped(), 1);
});

test("a release that waits takes over only when it holds every file of its precache", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("install");
  await worker.dispatch("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(worker.skipped(), 1, "the rest was fetched first, then it took over");
  assert.deepEqual(heldBy(worker, "narrarium-precache-0.5.0").sort(), ["/", ...CRITICAL, ...REST].sort());
});

test("while the author waits for the update it says how many files of the release it holds, all of them are fetched at once, and it says it takes over before it does", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("install");
  worker.reports.length = 0;
  await worker.dispatch("message", { data: { type: "SKIP_WAITING" } });
  const progress = worker.reports.filter((report) => report.event === "update-progress");
  assert.deepEqual(progress[0] && { done: progress[0].done, total: progress[0].total }, { done: CRITICAL.length, total: CRITICAL.length + REST.length }, "it starts from what the install holds");
  const finished = progress[progress.length - 1];
  assert.deepEqual({ done: finished.done, total: finished.total }, { done: CRITICAL.length + REST.length, total: CRITICAL.length + REST.length }, "and ends with every file");
  assert.deepEqual(progress.map((report) => report.done), [...progress.map((report) => report.done)].sort((a, b) => a - b), "never backwards");
  const events = worker.reports.map((report) => report.event);
  assert.ok(events.indexOf("update-activating") > events.lastIndexOf("update-progress"), "it takes over after the last file");
  assert.equal(worker.skipped(), 1);
});

test("a release that cannot be completed never says it takes over", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0", site: (url) => (url.endsWith("docs/index.html") ? 404 : 200) });
  await worker.dispatch("install");
  await worker.dispatch("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(worker.reports.some((report) => report.event === "update-activating"), false);
  assert.ok(worker.reports.some((report) => report.event === "activate-refused"));
});

test("a release that cannot be completed is not put over the one that works, and the page is told which file is missing", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0", site: (url) => (url.endsWith("docs/index.html") ? 404 : 200) });
  await worker.dispatch("install");
  await worker.dispatch("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(worker.skipped(), 0);
  const refused = worker.reports.find((report) => report.event === "activate-refused");
  assert.equal(refused.url, "https://x.test/docs/index.html");
  assert.equal(refused.status, 404);
  assert.equal(refused.failed, 1);
});

test("a worker whose caches were taken away owns nothing and makes none again: the network answers its pages, and it fetches and stores nothing (#133)", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("install");
  // `reinstallAppFiles`: the page takes the registration and the caches of the app away, and the worker, still answering for a moment, is asked for pages and files.
  await worker.caches.delete("narrarium-precache-0.5.0");
  await worker.caches.delete("narrarium-runtime-0.5.0");
  worker.calls.length = 0;
  const page = { method: "GET", url: "https://x.test/app/settings/app", mode: "navigate", destination: "document" };
  const [answered] = await worker.dispatch("fetch", { request: page });
  assert.equal(answered.status, "fulfilled");
  assert.equal(answered.value.status, 200, "the network answered");
  assert.deepEqual(worker.calls, [page.url]);
  await worker.dispatch("fetch", { request: { method: "GET", url: "https://x.test/assets/entry.js", mode: "no-cors", destination: "script" } });
  await worker.dispatch("message", { data: { type: "CACHE_REMAINING" } });
  const [asked] = await worker.dispatch("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(asked.status, "fulfilled");
  assert.deepEqual([...worker.caches.stores.keys()], [], "no cache of the app was made again");
  assert.equal(worker.skipped(), 0, "a worker that owns nothing does not take over either");
});

test("a worker told to retire writes no cache from then on: the rest of its precache that was under way does not put back what the page took away (#133)", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("install");
  await worker.caches.delete("narrarium-precache-0.5.0");
  await worker.caches.open("narrarium-precache-0.5.0");
  await worker.dispatch("message", { data: { type: "RETIRE" } });
  await worker.caches.delete("narrarium-precache-0.5.0");
  await worker.dispatch("message", { data: { type: "CACHE_REMAINING" } });
  await worker.dispatch("message", { data: { type: "CACHE_APP_SHELL_ASSETS" } });
  assert.equal(worker.caches.stores.has("narrarium-precache-0.5.0"), false, "no precache was made again");
  const late = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await late.dispatch("message", { data: { type: "RETIRE" } });
  await late.dispatch("install");
  assert.deepEqual([...late.caches.stores.keys()], [], "an install that was retired first opens nothing");
});

test("a worker retired by a reinstall, whose precache was taken away and that a registration brought back as the one that waits, holds its files anew and takes over when a page of its release asks (#133)", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("install");
  await worker.dispatch("message", { data: { type: "RETIRE" } });
  await worker.caches.delete("narrarium-precache-0.5.0");
  await worker.caches.delete("narrarium-runtime-0.5.0");
  // Asked as any update is: nothing is rebuilt, nothing takes over, and the page is told (no silence).
  worker.reports.length = 0;
  await worker.dispatch("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(worker.skipped(), 0);
  assert.equal(worker.reports.some((r) => r.event === "activate-refused" && r.reason === "absent"), true, "the refusal is reported");
  assert.deepEqual([...worker.caches.stores.keys()], [], "a retired worker does not rebuild by itself");
  // Asked by a page of another release: refused too, and nothing is made.
  await worker.dispatch("message", { data: { type: "SKIP_WAITING", rebuild: true, version: "0.4.0" } });
  assert.equal(worker.skipped(), 0);
  assert.deepEqual([...worker.caches.stores.keys()], []);
  // Asked by a page of its own release after a reinstall: all the files are held again, and then it takes over.
  await worker.dispatch("message", { data: { type: "SKIP_WAITING", rebuild: true, version: "0.5.0" } });
  assert.deepEqual(heldBy(worker, "narrarium-precache-0.5.0").sort(), ["/", ...CRITICAL, ...REST].sort());
  assert.equal(worker.skipped(), 1, "and it takes over");
});

test("an install of a worker retired before it began fails without a report: nothing is retried and nothing is opened (#133)", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("message", { data: { type: "RETIRE" } });
  worker.reports.length = 0;
  await worker.dispatch("install");
  assert.equal(worker.reports.some((r) => r.event === "install-failed"), false);
  assert.deepEqual([...worker.caches.stores.keys()], []);
});

test("an app shell request does not make an absent precache again (#133)", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("install");
  await worker.caches.delete("narrarium-precache-0.5.0");
  await worker.dispatch("message", { data: { type: "CACHE_APP_SHELL_ASSETS" } });
  assert.deepEqual([...worker.caches.stores.keys()], []);
});

test("a worker that holds its precache still answers from it and keeps what it fetches in its runtime cache", async () => {
  const worker = boot({ requested: "0.5.0", manifest: "0.5.0" });
  await worker.dispatch("install");
  const [page] = await worker.dispatch("fetch", { request: { method: "GET", url: "https://x.test/app/index.html", mode: "navigate", destination: "document" } });
  assert.equal(page.status, "fulfilled");
  await worker.dispatch("fetch", { request: { method: "GET", url: "https://x.test/assets/other.js", mode: "no-cors", destination: "script" } });
  assert.deepEqual(heldBy(worker, "narrarium-runtime-0.5.0"), ["assets/other.js"]);
});
