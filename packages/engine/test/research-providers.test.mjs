import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The six providers of the Deep Research, each with fixtures of what its service really answers (B43, B47, A60): results, an empty answer,
// a malformed body, a refusal (429, 401), a failure of the network. An error is never «no results», and no result is ever made up.

/** A fake network at the boundary: answers by host (and path when given), records every request with its headers and body. */
function fakeNetwork(handlers, environment = "server") {
  const requests = [];
  const network = {
    environment,
    pageFetch: environment === "server",
    async fetch(url, init = {}) {
      const parsed = new URL(String(url));
      const request = { url: String(url), host: parsed.hostname, path: parsed.pathname, search: parsed.searchParams, method: init.method ?? "GET", headers: new Headers(init.headers ?? {}), body: init.body };
      requests.push(request);
      const handler = handlers[`${parsed.hostname}${parsed.pathname}`] ?? handlers[parsed.hostname];
      if (!handler) throw new TypeError(`Failed to fetch ${url}`);
      return handler(request, init);
    },
  };
  return { network, requests };
}

const json = (value, init = {}) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" }, ...init });
const text = (value, status = 200, type = "text/plain") => new Response(value, { status, headers: { "content-type": type } });
const search = (id, network, extra = {}) => engine.researchProvider(id).search({ query: "Roman aqueduct", depth: "low", language: "en", limit: 3, network, signal: new AbortController().signal, ...extra });

test("Wikipedia: search then summary; the extract is the content, the search markup is removed, the address is the article", async () => {
  const { network, requests } = fakeNetwork({
    "en.wikipedia.org/w/rest.php/v1/search/page": () => json({ pages: [{ key: "Roman_aqueduct", title: "Roman aqueduct", excerpt: 'The <span class="searchmatch">Roman</span> <span class="searchmatch">aqueducts</span> carried water', description: "Water channel" }] }),
    "en.wikipedia.org/api/rest_v1/page/summary/Roman_aqueduct": () => json({ title: "Roman aqueduct", extract: "The Romans constructed aqueducts throughout their Republic.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Roman_aqueduct" } } }),
  });
  const outcome = await search("wikipedia", network);
  assert.equal(outcome.status, "ok");
  assert.equal(outcome.results.length, 1);
  const [result] = outcome.results;
  assert.equal(result.url, "https://en.wikipedia.org/wiki/Roman_aqueduct");
  assert.equal(result.body, "The Romans constructed aqueducts throughout their Republic.");
  assert.equal(result.snippet, "The Roman aqueducts carried water");
  assert.equal(result.provider, "wikipedia");
  assert.ok(requests.every((request) => !request.headers.has("x-subscription-token") && !request.headers.has("authorization")), "no credential goes to Wikipedia");
});

test("Wikipedia: a failed search is an error with its status, never an empty answer; an answer without pages is empty", async () => {
  const failing = fakeNetwork({ "en.wikipedia.org": () => text("Service Unavailable", 503) });
  const failed = await search("wikipedia", failing.network);
  assert.equal(failed.status, "http-error");
  assert.equal(failed.httpStatus, 503);
  assert.equal(failed.results.length, 0);
  const empty = fakeNetwork({ "en.wikipedia.org/w/rest.php/v1/search/page": () => json({ pages: [] }) });
  assert.equal((await search("wikipedia", empty.network)).status, "empty");
  const offline = fakeNetwork({});
  const down = await search("wikipedia", offline.network);
  assert.equal(down.status, "network-error");
  const malformed = fakeNetwork({ "en.wikipedia.org/w/rest.php/v1/search/page": () => text("<html>maintenance</html>", 200, "text/html") });
  assert.equal((await search("wikipedia", malformed.network)).status, "malformed");
});

test("Wikidata: the result links the human page over https (the http concept URI redirects and has no CORS)", async () => {
  const { network, requests } = fakeNetwork({
    "www.wikidata.org/w/api.php": () => json({ search: [{ id: "Q13218676", label: "Roman aqueduct", description: "type of aqueduct", concepturi: "http://www.wikidata.org/entity/Q13218676" }] }),
  });
  const outcome = await search("wikidata", network);
  assert.equal(outcome.status, "ok");
  assert.equal(outcome.results[0].url, "https://www.wikidata.org/wiki/Q13218676");
  assert.equal(outcome.results[0].snippet, "type of aqueduct");
  assert.equal(requests[0].search.get("origin"), "*", "the anonymous CORS form of the API");
});

test("GDELT: 429 with its text body is «rate-limited», a text answer is «malformed» with what it says, articles are results", async () => {
  const limited = fakeNetwork({ "api.gdeltproject.org": () => text("Please limit requests to one every 5 seconds or contact kalev.leetaru5@gmail.com for larger queries.", 429) });
  const outcome = await search("gdelt", limited.network);
  assert.equal(outcome.status, "rate-limited");
  assert.match(outcome.error, /one every 5 seconds/);
  const phrase = fakeNetwork({ "api.gdeltproject.org": () => text("Your search contained a phrase that was too short.", 200, "text/html") });
  const malformed = await search("gdelt", phrase.network);
  assert.equal(malformed.status, "malformed");
  assert.match(malformed.error, /too short/);
  const ok = fakeNetwork({ "api.gdeltproject.org": () => json({ articles: [{ url: "https://news.example.org/a", title: "Aqueduct restored", domain: "news.example.org", seendate: "20261201T100000Z", sourcecountry: "Italy" }, { title: "no url" }] }) });
  const found = await search("gdelt", ok.network);
  assert.equal(found.status, "ok");
  assert.deepEqual(found.results.map((result) => result.url), ["https://news.example.org/a"]);
  assert.equal(engine.researchProvider("gdelt").minIntervalMs >= 5_000, true, "GDELT asks one request every 5 seconds");
});

test("DuckDuckGo Instant Answer: works without a key, sends no custom header (a simple request: its preflight answers 405), reads application/x-javascript", async () => {
  const { network, requests } = fakeNetwork({
    "api.duckduckgo.com": () => text(JSON.stringify({ Heading: "Roman aqueduct", Abstract: "Aqueducts supplied Roman cities.", AbstractText: "Aqueducts supplied Roman cities with water.", AbstractURL: "https://en.wikipedia.org/wiki/Roman_aqueduct", AbstractSource: "Wikipedia", RelatedTopics: [{ Text: "Aqua Appia - The first Roman aqueduct", FirstURL: "https://duckduckgo.com/Aqua_Appia" }, { Name: "Group", Topics: [{ Text: "Pont du Gard - A bridge", FirstURL: "https://duckduckgo.com/Pont_du_Gard" }] }] }), 200, "application/x-javascript"),
  });
  const outcome = await search("duckduckgo_instant", network);
  assert.equal(outcome.status, "ok");
  assert.equal(outcome.results[0].body, "Aqueducts supplied Roman cities with water.");
  assert.equal(outcome.results.length, 3);
  assert.equal([...requests[0].headers.keys()].length, 0, "no header at all: the request stays simple");
  assert.equal(engine.researchProvider("duckduckgo_instant").requiresKey, false);
  const empty = fakeNetwork({ "api.duckduckgo.com": () => text(JSON.stringify({ Abstract: "", RelatedTopics: [] }), 200, "application/x-javascript") });
  assert.equal((await search("duckduckgo_instant", empty.network)).status, "empty");
  // Seen live (2026-12-02): DuckDuckGo answers some requests 202 with the whole answer in the body.
  const accepted = fakeNetwork({ "api.duckduckgo.com": () => text(JSON.stringify({ Heading: "Aqueduct", Abstract: "Water.", AbstractText: "Water channels.", AbstractURL: "https://en.wikipedia.org/wiki/Aqueduct", RelatedTopics: [] }), 202, "application/x-javascript") });
  assert.equal((await search("duckduckgo_instant", accepted.network)).status, "ok");
});

test("Brave: the key goes only in its header; no key is «not configured» with nothing sent; 401 is «auth»; a browser cannot call it and says why", async () => {
  const { network, requests } = fakeNetwork({ "api.search.brave.com": (request) => request.headers.get("x-subscription-token") === "BSA-key" ? json({ web: { results: [{ title: "Aqueduct", url: "https://example.org/aqueduct", description: "A water channel." }] } }) : text("unauthorized", 401) });
  const none = await search("brave", network);
  assert.equal(none.status, "not-configured");
  assert.equal(requests.length, 0);
  const ok = await search("brave", network, { apiKey: "BSA-key" });
  assert.equal(ok.status, "ok");
  assert.equal(ok.results[0].url, "https://example.org/aqueduct");
  assert.ok(!requests[0].url.includes("BSA-key"), "the key is never in the address");
  assert.equal((await search("brave", network, { apiKey: "wrong" })).status, "auth");
  const brave = engine.researchProvider("brave");
  assert.equal(brave.browser.ok, false);
  assert.match(brave.browser.reason, /CORS|browser/i);
});

test("Tavily: POST with the key in the Authorization header (never in the body), results with their content", async () => {
  const { network, requests } = fakeNetwork({ "api.tavily.com": () => json({ results: [{ title: "Aqueducts", url: "https://example.org/t", content: "Long channels.", published_date: "2025-01-01" }] }) });
  const outcome = await search("tavily", network, { apiKey: "tvly-key" });
  assert.equal(outcome.status, "ok");
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].headers.get("authorization"), "Bearer tvly-key");
  assert.ok(!String(requests[0].body).includes("tvly-key"), "the key is not in the body");
  assert.equal(outcome.results[0].snippet, "Long channels.");
});

test("a malformed answer of any provider is «malformed» or «empty», never an exception and never an invented result", async () => {
  for (const [id, host, body] of [["wikipedia", "en.wikipedia.org", { pages: "x" }], ["wikidata", "www.wikidata.org", { search: 3 }], ["gdelt", "api.gdeltproject.org", { articles: { a: 1 } }], ["tavily", "api.tavily.com", { results: null }], ["brave", "api.search.brave.com", { web: { results: "x" } }]]) {
    const { network } = fakeNetwork({ [host]: () => json(body) });
    const outcome = await search(id, network, { apiKey: "k" });
    assert.ok(["malformed", "empty"].includes(outcome.status), `${id}: ${outcome.status}`);
    assert.deepEqual(outcome.results, [], id);
  }
});
