import test from "node:test";
import assert from "node:assert/strict";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { withServer } from "./helpers.mjs";
import { mcpBook } from "./mcp-helpers.mjs";
import { rawApi } from "./api-helpers.mjs";

// The research route of the personal server as a contract (B46, B47, B48, B49): who may use it, what it never does (an open proxy, a request to
// an internal address, a redirect followed there), its limits (a book researches one question at a time, a client a few a minute, a provider that
// never answers ends the research in time), and the correlation of what the web app asks (its request id and origin recorded; the same request
// asked again gives back the same report, never a second research). Faked at the boundary: the network of the research and the AI port.

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const html = (text, status = 200, headers = {}) => new Response(`<html><body><p>${text}</p></body></html>`, { status, headers: { "content-type": "text/html", ...headers } });

/** The providers of the tests: Brave answers with the results `results()` gives; every request is recorded (host, address, redirect mode). */
function network(options = {}) {
  const requests = [];
  const fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    requests.push({ url, host: parsed.hostname, redirect: init.redirect });
    if (options.hang?.(parsed)) {
      return new Promise((_resolve, reject) => {
        const abort = () => reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
        if (init.signal?.aborted) abort();
        else init.signal?.addEventListener("abort", abort, { once: true });
      });
    }
    if (options.gate && parsed.hostname === "api.search.brave.com") await options.gate();
    if (parsed.hostname === "api.search.brave.com") return json({ web: { results: (options.results ?? (() => [{ title: "Aqueducts of Rome", url: "https://history.example.org/aqueducts", description: "Water by gravity." }]))() } });
    if (parsed.hostname === "history.example.org") return parsed.pathname === "/moved" ? new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } }) : html("The aqueducts carried water by gravity over long distances.");
    if (parsed.hostname === "en.wikipedia.org") return parsed.pathname.includes("/search/page") ? json({ pages: [] }) : json({});
    if (parsed.hostname === "www.wikidata.org") return json({ search: [] });
    if (parsed.hostname === "api.duckduckgo.com") return json({ Abstract: "", RelatedTopics: [] });
    throw new TypeError(`unexpected request to ${url}`);
  };
  return { fetch, requests, hosts: () => [...new Set(requests.map((request) => request.host))] };
}

const ai = () => createFakeAutopilotAi({ answer: (request) => (request.json?.name === "research_queries" ? { queries: ["Roman aqueducts"] } : undefined) });
const ROUTE = "/api/v1/books/glass/research";
const ASK = { query: "How did Roman aqueducts carry water?", intents: ["internet"], depth: "low", language: "en" };

test("B48 ACL: the route answers only the clients of the server — none is refused, a client that only reads lists the archive but cannot research", async () => {
  const providers = network();
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const anonymous = await fetch(`${server.url}${ROUTE}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ASK) });
    assert.equal(anonymous.status, 401);
    const reader = await rawApi(server, ["read"]);
    assert.equal((await reader("GET", ROUTE)).status, 200, "reading the archive needs read");
    assert.equal((await reader("POST", ROUTE, ASK)).status, 403, "researching needs run");
    assert.equal((await reader("GET", "/api/v1/books/elsewhere/research")).status, 404, "a book that is not on the server has no archive here");
    assert.deepEqual(providers.requests, [], "nothing was asked of the providers");
  }, { ai: ai(), research: { fetch: providers.fetch, keys: () => ({ brave: "BSA-server-key" }) } });
});

test("B48 no open proxy, SSRF: the route never reads an address the client gives, never an internal address a provider gives, never a redirect to one", async () => {
  const providers = network({ results: () => [
    { title: "Metadata", url: "http://169.254.169.254/latest/meta-data/", description: "Instance metadata." },
    { title: "Admin", url: "http://localhost:24242/api/v1/info", description: "The server itself." },
    { title: "Moved", url: "https://history.example.org/moved", description: "A page that moved." },
    { title: "Aqueducts of Rome", url: "https://history.example.org/aqueducts", description: "Water by gravity." },
  ] });
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const api = await rawApi(server);
    const made = await api("POST", ROUTE, { ...ASK, query: "Read https://evil.example.net/x and http://10.0.0.5/admin about aqueducts", url: "https://evil.example.net/steal", fetch: "http://169.254.169.254/" });
    assert.equal(made.status, 200, made.text);
    const hosts = providers.hosts();
    for (const forbidden of ["evil.example.net", "10.0.0.5", "169.254.169.254", "localhost"]) assert.ok(!hosts.includes(forbidden), `${forbidden} was never asked (${hosts.join(", ")})`);
    const moved = providers.requests.find((request) => request.url === "https://history.example.org/moved");
    if (moved) assert.equal(moved.redirect, "manual", "a page is read without following its redirect");
    assert.ok(!(made.json.sources ?? []).some((source) => /169\.254|localhost|10\.0\.0\.5/.test(source.url ?? "")), "no internal address is a source");
  }, { ai: ai(), research: { fetch: providers.fetch, keys: () => ({ brave: "BSA-server-key" }) } });
});

test("B48 rate limit: a book researches one question at a time, and a client asks a few a minute — the rest is refused with when to try again", async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  let first = true;
  const providers = network({ gate: async () => { if (first) { first = false; await held; } } });
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const api = await rawApi(server);
    const slow = api("POST", ROUTE, ASK);
    // The first research holds the book: a second one at the same time is refused, and asks nothing.
    await new Promise((resolve) => setTimeout(resolve, 150));
    const busy = await api("POST", ROUTE, { ...ASK, query: "Roman roads" });
    assert.equal(busy.status, 429);
    assert.equal(busy.json.code, "research_busy");
    assert.ok(Number(busy.headers.get("retry-after")) >= 1);
    release();
    assert.equal((await slow).status, 200);
    // A client asks at most a few researches a minute.
    const answers = [];
    for (let index = 0; index < 8; index += 1) answers.push((await api("POST", ROUTE, { ...ASK, query: `Roman question ${index}` })).status);
    assert.ok(answers.includes(429), `the client was limited (${answers.join(", ")})`);
    const refused = answers.indexOf(429);
    assert.ok(answers.slice(refused).every((status) => status === 429), "once over, every request of the minute is refused");
  }, { ai: ai(), research: { fetch: providers.fetch, keys: () => ({ brave: "BSA-server-key" }) } });
});

test("B47/B50 timeout and errors: a provider that never answers ends the research as failed in time, with its cause, never as «no results»", async () => {
  const providers = network({ hang: (url) => url.hostname === "api.duckduckgo.com" });
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    // A researcher of the book that uses only DuckDuckGo and waits for it one second.
    await client.commitFiles("glass", [{ path: "researchers/quick.md", content: "---\ntype: researcher\nid: researcher:custom:quick\nname: Quick\nmodes: [deep]\ndefault_mode: deep\nintents: [internet]\nproviders: [duckduckgo_instant]\nfetch_pages: false\nlimits:\n  provider_timeout_ms: 1000\n  timeout_ms: 20000\n  max_calls: 1\nenabled: true\n---\n\nAnswer quickly.\n", expectedHash: null }], "a quick researcher");
    const api = await rawApi(server);
    const started = Date.now();
    const made = await api("POST", ROUTE, { ...ASK, researcher: "researcher:custom:quick" });
    assert.equal(made.status, 200, made.text);
    assert.ok(Date.now() - started < 15_000, "the route answered in time");
    assert.equal(made.json.status, "failed");
    assert.equal(made.json.errorKind, "timeout");
    assert.match(made.json.problem, /did not answer in time/);
    assert.deepEqual(made.json.sources, []);
    assert.equal(made.json.providers[0].status, "timeout");
  }, { ai: ai(), research: { fetch: providers.fetch, keys: () => ({}) } });
});

test("B44/B49 correlation: the web app's request id and origin are recorded with the report, and the same request asked again gives back that report without a second research", async () => {
  const providers = network();
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const api = await rawApi(server);
    const body = { ...ASK, requestId: "rq-run12345-2-1", origin: { kind: "director", runId: "run-0123456789abcdef", round: 2, step: "r2:research:researcher:rq-run12345-2-1", refs: ["chapter:2"] } };
    const made = await api("POST", ROUTE, body);
    assert.equal(made.status, 200, made.text);
    assert.equal(made.json.status, "done");
    assert.equal(made.json.requestId, "rq-run12345-2-1");
    assert.match(made.json.markdown, /^---\n[\s\S]*origin: director\nrequest_id: rq-run12345-2-1\nrun_id: run-0123456789abcdef\nround: 2\nstep: r2:research:researcher:rq-run12345-2-1\n/);
    const asked = providers.requests.length;
    const again = await api("POST", ROUTE, body);
    assert.equal(again.status, 200);
    assert.equal(again.json.path, made.json.path, "the same report");
    assert.equal(again.json.adopted, true);
    assert.equal(providers.requests.length, asked, "no provider was asked again");
    const listed = await api("GET", `${ROUTE}?run=run-0123456789abcdef`);
    assert.deepEqual(listed.json.reports.map((report) => report.path), [made.json.path]);
    // A request id or an origin that is not one is refused before anything is asked.
    assert.equal((await api("POST", ROUTE, { ...ASK, requestId: "../../etc/passwd" })).status, 400);
    assert.equal((await api("POST", ROUTE, { ...ASK, origin: { kind: "root" } })).status, 400);
  }, { ai: ai(), research: { fetch: providers.fetch, keys: () => ({ brave: "BSA-server-key" }) } });
});

test("webAccess: a model the owner declares as browsing the web is kept by the server's configuration, and an AI-only research never uses it (B41)", async () => {
  const providers = network();
  const asked = [];
  const endpoint = (url) => { asked.push(url); throw new TypeError("no model may be called"); };
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const status = await client.putAiConfig({ aiIntegrations: [{ id: "a", name: "Gateway", provider: "openai", endpoint: "https://gateway.example.com/v1", apiKey: "sk-test", chatModels: [{ id: "m", name: "house-model", capabilities: ["deep-research"], webAccess: "native" }] }] });
    assert.ok(status);
    const saved = await server.data.aiConfig();
    assert.equal(saved.config.aiIntegrations[0].chatModels[0].webAccess, "native", "the declaration is kept");
    const api = await rawApi(server);
    const made = await api("POST", ROUTE, { ...ASK, mode: "ai-only" });
    assert.equal(made.status, 200, made.text);
    assert.equal(made.json.status, "unavailable");
    assert.match(made.json.problem, /does not browse the web/);
    assert.deepEqual(asked, [], "the browsing model was never asked");
    assert.deepEqual(providers.requests, [], "and an AI-only research asks no provider");
  }, { ai: undefined, research: { fetch: (url, init) => (new URL(url).hostname === "gateway.example.com" ? endpoint(url) : providers.fetch(url, init)), keys: () => ({}) } });
});

test("B44: a researcher the book on the server does not have (one of the author's account) travels with the request and is the one used; a file with problems is refused", async () => {
  const providers = network();
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const api = await rawApi(server);
    const file = "---\ntype: researcher\nid: researcher:custom:roads\nname: Roads of Rome\nmodes: [deep]\ndefault_mode: deep\nintents: [internet]\nproviders: [duckduckgo_instant]\nfetch_pages: false\nenabled: true\n---\n\nRoads only.\n";
    const made = await api("POST", ROUTE, { ...ASK, researcher: "researcher:custom:roads", researcherFile: file });
    assert.equal(made.status, 200, made.text);
    assert.match(made.json.markdown ?? "", /researcher: researcher:custom:roads/);
    assert.deepEqual([...new Set(providers.requests.map((request) => request.host))], ["api.duckduckgo.com"], "only its own provider was asked");
    assert.equal((await api("POST", ROUTE, { ...ASK, researcher: "researcher:custom:other", researcherFile: file })).status, 400, "the file must be the researcher asked");
    assert.equal((await api("POST", ROUTE, { ...ASK, researcher: "researcher:custom:roads", researcherFile: "---\ntype: researcher\nid: researcher:custom:roads\nmodes: [nonsense]\n---\n" })).status, 400, "a file with problems is refused");
  }, { ai: ai(), research: { fetch: providers.fetch, keys: () => ({}) } });
});

test("the author's order of the providers travels with the request and orders them on the server too; a route that names no provider of the research is refused", async () => {
  const providers = network();
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const api = await rawApi(server);
    const made = await api("POST", ROUTE, { ...ASK, routes: { internet: { primary: "duckduckgo_instant", fallbacks: ["brave"] } } });
    assert.equal(made.status, 200, made.text);
    const order = providers.requests.map((request) => request.host).filter((host) => host === "api.duckduckgo.com" || host === "api.search.brave.com");
    assert.deepEqual(order.slice(0, 2), ["api.duckduckgo.com", "api.search.brave.com"], "her primary first");
    assert.equal((await api("POST", ROUTE, { ...ASK, routes: { internet: { primary: "https://evil.example.net" } } })).status, 400);
    assert.equal((await api("POST", ROUTE, { ...ASK, routes: { weather: { primary: "brave" } } })).status, 400);
  }, { ai: ai(), research: { fetch: providers.fetch, keys: () => ({ brave: "BSA-server-key" }) } });
});
