import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
import { ResearchEgress, serverResearchKeys, serverResearchNetwork } from "../dist/testing.mjs";
import { withServer } from "./helpers.mjs";
import { mcpBook, mcpFixture } from "./mcp-helpers.mjs";
import { rawApi } from "./api-helpers.mjs";
import { done } from "./mcp-outline-helpers.mjs";

// The Deep Research of the personal server (D17, A72, B47, B48): the engine's research with the server's guarded network. Brave Search, which a
// browser cannot call, is called here with the owner's key in its header only; a page or a provider is reached only while its request runs, through
// an origin approved for that request alone; an internal address is never asked nor approved. The MCP of a book lists, reads and makes researches in
// the same archive as the web app. Faked at the boundary: the network of the research and the AI port.

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

/** The research network of the tests: answers by host, records every request with its headers. Nothing reaches the internet. */
function researchNetwork() {
  const requests = [];
  const fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    requests.push({ url, host: parsed.hostname, headers: new Headers(init.headers ?? {}), redirect: init.redirect });
    if (parsed.hostname === "api.search.brave.com") return new Headers(init.headers).get("x-subscription-token") === "BSA-server-key" ? json({ web: { results: [{ title: "Aqueducts of Rome", url: "https://history.example.org/aqueducts", description: "Water by gravity." }] } }) : json({ error: "unauthorized" }, 401);
    if (parsed.hostname === "history.example.org") return new Response("<html><body><p>The aqueducts carried water by gravity over long distances.</p></body></html>", { status: 200, headers: { "content-type": "text/html" } });
    if (parsed.hostname === "en.wikipedia.org") return parsed.pathname.includes("/search/page") ? json({ pages: [] }) : json({});
    if (parsed.hostname === "www.wikidata.org") return json({ search: [] });
    if (parsed.hostname === "api.duckduckgo.com") return json({ Abstract: "", RelatedTopics: [] });
    throw new TypeError(`unexpected request to ${url}`);
  };
  return { fetch, requests };
}

const ai = () => createFakeAutopilotAi({ answer: (request) => (request.json?.name === "research_queries" ? { queries: ["Roman aqueducts"] } : request.json?.name === "research_ai_only" ? { title: "Meals in Judea", answer: "The main meal was in the evening.", claims: [{ text: "Evening meal.", kind: "hypothesis" }], uncertainties: [], to_verify: [] } : undefined) });

test("an origin is approved only while its own request runs, and an internal address is never asked nor approved", async () => {
  const egress = new ResearchEgress();
  const seen = [];
  const agents = [];
  const network = serverResearchNetwork(egress, async (url, init) => {
    seen.push(egress.origins());
    agents.push(new Headers(init?.headers ?? {}).get("user-agent"));
    return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
  });
  assert.deepEqual(egress.origins(), []);
  await network.fetch("https://api.duckduckgo.com/?q=x&format=json");
  assert.deepEqual(seen, [["https://api.duckduckgo.com"]], "approved while asked");
  assert.deepEqual(egress.origins(), [], "and no longer");
  // Wikimedia answers 429 to a generic agent (Node's own): the server says who it is, as their policy asks.
  assert.match(agents[0], /^Narrarium-DeepResearch\/\S+ \(.*narrarium\.net/);
  for (const address of ["http://169.254.169.254/latest/meta-data/", "http://localhost:24242/api/v1/info", "https://10.0.0.5/admin", "https://nas.local/"]) {
    await assert.rejects(network.fetch(address), /not read by a research/);
  }
  assert.equal(seen.length, 1, "nothing internal was asked");
  assert.deepEqual(egress.origins(), []);
  assert.deepEqual(serverResearchKeys({ NARRARIUM_BRAVE_API_KEY: " BSA-env ", NARRARIUM_TAVILY_API_KEY: "" }), { brave: "BSA-env" });
});

test("through the MCP of a book: a deep research on the server calls Brave with the owner's key in its header, reads the result's page, and saves its report with origin mcp", async () => {
  const network = researchNetwork();
  await withServer(async (server, client) => {
    const { rpc, bookId } = await mcpFixture(server, client);
    const answer = done(await rpc.call("research_run", { query: "How did Roman aqueducts carry water?", intents: ["internet"], depth: "low" }));
    assert.equal(answer.status, "done");
    assert.match(answer.path, /^research\/\d{4}-\d{2}-\d{2}-how-did-roman-aqueducts-carry-water\.md$/);
    const brave = network.requests.filter((request) => request.host === "api.search.brave.com");
    assert.equal(brave.length, 1);
    assert.equal(brave[0].headers.get("x-subscription-token"), "BSA-server-key");
    assert.ok(!brave[0].url.includes("BSA-server-key"), "the key is never in the address");
    const page = network.requests.find((request) => request.host === "history.example.org");
    assert.equal(page?.redirect, "manual", "a page is read without following redirects");
    assert.equal(answer.sources[0].url, "https://history.example.org/aqueducts");
    assert.equal(answer.sources[0].content, "page");
    const report = await readFile(path.join(server.data.bookDirectory(bookId), answer.path), "utf8");
    assert.match(report, /origin: mcp/);
    assert.match(report, /mode: deep/);

    const listed = done(await rpc.call("research_list", { origin: "mcp" }));
    assert.equal(listed.total, 1);
    assert.equal(listed.reports[0].path, answer.path);
    const read = await rpc.call("research_read", { path: answer.path });
    assert.equal(read.isError, false);
    assert.equal(read.data.mode, "deep");
    assert.equal(read.data.sources[0].url, "https://history.example.org/aqueducts");
  }, { ai: ai(), research: { fetch: network.fetch, keys: () => ({ brave: "BSA-server-key" }) } });
});

test("an AI-only research on the server asks no research host; a question that quotes a secret of the book is not sent", async () => {
  const network = researchNetwork();
  await withServer(async (server, client) => {
    const { rpc } = await mcpFixture(server, client);
    const aiOnly = done(await rpc.call("research_run", { query: "When was the main meal in Judea?", mode: "ai-only" }));
    assert.equal(aiOnly.status, "done");
    assert.equal(aiOnly.mode, "ai-only");
    assert.deepEqual(aiOnly.sources, []);
    assert.deepEqual(network.requests, [], "no research host was asked");
    const leak = done(await rpc.call("research_run", { query: "Why did the keeper build the lighthouse to hide a debt?", context: "SECRET-TRUTH-7731: the keeper built the lighthouse to hide a debt." }));
    assert.equal(leak.status, "refused");
    assert.match(leak.problem, /secret/i);
    assert.deepEqual(network.requests, [], "nothing was sent");
  }, { ai: ai(), research: { fetch: network.fetch, keys: () => ({}) } });
});

test("the API of the server: a paired app lists the archive and makes a research through the server's network (Brave with the owner's key), with the author's origin", async () => {
  const network = researchNetwork();
  await withServer(async (server, client) => {
    await mcpBook(client, "glass");
    const api = await rawApi(server, ["read", "write", "run"]);
    const bad = await api("POST", "/api/v1/books/glass/research", { query: "" });
    assert.equal(bad.status, 400);
    const made = await api("POST", "/api/v1/books/glass/research", { query: "How did Roman aqueducts carry water?", intents: ["internet"], depth: "low", language: "en" });
    assert.equal(made.status, 200, made.text);
    assert.equal(made.json.status, "done");
    assert.ok(network.requests.some((request) => request.host === "api.search.brave.com" && request.headers.get("x-subscription-token") === "BSA-server-key"));
    const listed = await api("GET", "/api/v1/books/glass/research?origin=author");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.json.reports.map((report) => report.path), [made.json.path]);
    const readOnly = await rawApi(server, ["read"]);
    assert.equal((await readOnly("POST", "/api/v1/books/glass/research", { query: "x" })).status, 403, "making a research needs the run permission");
  }, { ai: ai(), research: { fetch: network.fetch, keys: () => ({ brave: "BSA-server-key" }) } });
});
