import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The router of the Deep Research (B43, B47, B50): intents → providers in the author's order, a provider that fails gives its place to the
// next one (it does not consume the depth's slot), the internet works without keys (DuckDuckGo), what the profile does not allow is never
// asked, a provider that a browser cannot reach is never asked from a browser, every provider has its own time limit, GDELT is paced and a
// provider that answered 429 is not asked again in the same research.

function fakeNetwork(handlers, environment = "server", unavailable = {}) {
  const requests = [];
  const network = {
    environment,
    pageFetch: false,
    unavailable,
    async fetch(url, init = {}) {
      const parsed = new URL(String(url));
      requests.push({ url: String(url), host: parsed.hostname });
      const handler = handlers[parsed.hostname];
      if (!handler) throw new TypeError(`Failed to fetch ${url}`);
      return handler(init, parsed);
    },
  };
  return { network, requests };
}

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const ddg = () => new Response(JSON.stringify({ Heading: "Aqueduct", Abstract: "Water.", AbstractText: "Water channels.", AbstractURL: "https://en.wikipedia.org/wiki/Aqueduct", RelatedTopics: [] }), { status: 200, headers: { "content-type": "application/x-javascript" } });
const wiki = (key = "Aqueduct") => (_init, url) => url.pathname.includes("/search/page") ? json({ pages: [{ key, title: key, excerpt: key }] }) : json({ title: key, extract: `${key} text.`, content_urls: { desktop: { page: `https://en.wikipedia.org/wiki/${key}` } } });
const hosts = (requests) => [...new Set(requests.map((request) => request.host))];

const ROUTES = { news: { primary: "gdelt", fallbacks: [] }, encyclopedia: { primary: "wikipedia", fallbacks: ["wikidata"] }, internet: { primary: "brave", fallbacks: ["duckduckgo_instant"] } };

test("a provider that fails does not consume the slot of the depth: at low depth a failing Brave gives its place to DuckDuckGo", async () => {
  const { network, requests } = fakeNetwork({ "api.search.brave.com": () => json({ error: "boom" }, 500), "api.duckduckgo.com": ddg });
  const out = await engine.searchResearchProviders({ query: "aqueduct", depth: "low", language: "en", intents: ["internet"], network, routes: ROUTES, keys: { brave: "BSA" } });
  assert.deepEqual(hosts(requests), ["api.search.brave.com", "api.duckduckgo.com"]);
  assert.equal(out.results.length, 1);
  assert.deepEqual(out.usage.map((entry) => [entry.provider, entry.status]), [["brave", "http-error"], ["duckduckgo_instant", "ok"]]);
});

test("the internet works without any key: Brave and Tavily are «not configured» (nothing sent) and DuckDuckGo answers", async () => {
  const { network, requests } = fakeNetwork({ "api.duckduckgo.com": ddg });
  const out = await engine.searchResearchProviders({ query: "aqueduct", depth: "medium", language: "en", intents: ["internet"], network, routes: ROUTES, keys: {} });
  assert.deepEqual(hosts(requests), ["api.duckduckgo.com"]);
  assert.equal(out.results.length, 1);
  assert.ok(out.usage.some((entry) => entry.provider === "brave" && entry.status === "not-configured"));
});

test("a provider the profile does not allow is never asked, at any depth", async () => {
  const { network, requests } = fakeNetwork({ "en.wikipedia.org": wiki(), "www.wikidata.org": () => json({ search: [{ id: "Q1", label: "x" }] }) });
  const out = await engine.searchResearchProviders({ query: "aqueduct", depth: "high", language: "en", intents: ["encyclopedia"], network, routes: ROUTES, allowed: ["wikipedia"] });
  assert.deepEqual(hosts(requests), ["en.wikipedia.org"]);
  assert.ok(out.usage.every((entry) => entry.provider !== "wikidata"));
});

test("from a browser Brave is never asked (no CORS), with the reason; DuckDuckGo takes the internet", async () => {
  const { network, requests } = fakeNetwork({ "api.duckduckgo.com": ddg }, "browser", { brave: "Brave Search sends no CORS headers: a browser cannot call it. Use it through the personal server." });
  const out = await engine.searchResearchProviders({ query: "aqueduct", depth: "low", language: "en", intents: ["internet"], network, routes: ROUTES, keys: { brave: "BSA" } });
  assert.deepEqual(hosts(requests), ["api.duckduckgo.com"]);
  const brave = out.usage.find((entry) => entry.provider === "brave");
  assert.equal(brave.status, "unavailable");
  assert.match(brave.error, /CORS/);
});

test("every provider has its own time limit: one that never answers is cut and the next one is asked", async () => {
  const { network, requests } = fakeNetwork({
    "en.wikipedia.org": (init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true })),
    "www.wikidata.org": () => json({ search: [{ id: "Q1", label: "Aqueduct", description: "a channel" }] }),
  });
  const started = Date.now();
  const out = await engine.searchResearchProviders({ query: "aqueduct", depth: "low", language: "en", intents: ["encyclopedia"], network, routes: ROUTES, providerTimeoutMs: 50 });
  assert.ok(Date.now() - started < 3_000);
  assert.deepEqual(out.usage.map((entry) => [entry.provider, entry.status]), [["wikipedia", "timeout"], ["wikidata", "ok"]]);
  assert.deepEqual(hosts(requests), ["en.wikipedia.org", "www.wikidata.org"]);
});

test("GDELT is asked at most once every five seconds across the queries of a research, and a 429 is not asked again in that research", async () => {
  let clock = 1_000_000;
  const waits = [];
  const pacer = engine.createResearchPacer({ now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
  let calls = 0;
  const { network } = fakeNetwork({ "api.gdeltproject.org": () => { calls += 1; clock += 200; return json({ articles: [{ url: `https://news.example.org/${calls}`, title: `Story ${calls}` }] }); } });
  const ask = (query) => engine.searchResearchProviders({ query, depth: "low", language: "en", intents: ["news"], network, routes: ROUTES, pacer });
  await ask("aqueduct news");
  await ask("aqueduct today");
  assert.equal(calls, 2);
  assert.equal(waits.length, 1);
  assert.ok(waits[0] >= 4_800, `waited ${waits[0]} ms`);

  const limited = engine.createResearchPacer({ now: () => clock, sleep: async (ms) => { clock += ms; } });
  let asked = 0;
  const busy = fakeNetwork({ "api.gdeltproject.org": () => { asked += 1; return new Response("Please limit requests to one every 5 seconds", { status: 429 }); } });
  const first = await engine.searchResearchProviders({ query: "a", depth: "low", language: "en", intents: ["news"], network: busy.network, routes: ROUTES, pacer: limited });
  const second = await engine.searchResearchProviders({ query: "b", depth: "low", language: "en", intents: ["news"], network: busy.network, routes: ROUTES, pacer: limited });
  assert.equal(asked, 1, "no retry storm after a 429");
  assert.equal(first.usage[0].status, "rate-limited");
  assert.equal(second.usage[0].status, "rate-limited");
  assert.match(second.usage[0].error, /earlier|already|429/i);
});

test("intents: news only when the question asks for it; a historical question goes to the encyclopedia and the internet", () => {
  assert.deepEqual(engine.resolveResearchIntents("What did people eat in Judea in the first century?", ["auto"]), ["encyclopedia", "internet"]);
  assert.deepEqual(engine.resolveResearchIntents("latest news about the aqueduct restoration", ["auto"]), ["news", "internet"]);
  assert.deepEqual(engine.resolveResearchIntents("anything", ["encyclopedia", "news"]), ["encyclopedia", "news"]);
});
