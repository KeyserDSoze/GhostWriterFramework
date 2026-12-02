import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore } from "../dist/testing/index.js";
import { fakeNetwork, forbiddenNetwork, json, scriptedAi, wikipedia } from "./research-fakes.mjs";

// The three modes of a Researcher, enforced by the engine (B40–B42, B45, A60): «deep» uses only the providers its profile allows, «ai-only»
// never receives a network (no search, no fetch, no web tool, no model that browses on its own: fallbacks included) and its report says it is
// not verified, «internal» reads only the book's sources its profile allows. A research never invents a source, and an error is never «no results».

const NOW = new Date("2026-12-02T10:00:00.000Z");
const profile = (patch = {}) => ({ ...engine.builtinResearchers("en").find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID), ...patch });
const ask = (patch = {}) => ({ id: "rq-1", query: "How did Roman aqueducts carry water?", language: "en", depth: "low", origin: { kind: "author", refs: [] }, ...patch });
const frontmatterOf = (store, path) => engine.parseMarkdown(store.files.get(path)).frontmatter;

test("deep: only the providers the profile allows are asked; the report is saved in the archive with what was asked, allowed, used and found", async () => {
  const store = new MemoryBookStore();
  const { network, hosts } = fakeNetwork({ "en.wikipedia.org": wikipedia() });
  const ai = scriptedAi();
  const result = await engine.runResearch(profile({ providers: ["wikipedia"] }), ask({ intents: ["auto"] }), { ai, network, archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(result.status, "done");
  assert.equal(result.mode, "deep");
  assert.deepEqual(hosts(), ["en.wikipedia.org"], "only the allowed provider was asked");
  assert.match(result.path, /^research\/2026-12-02-how-did-roman-aqueducts-carry-water\.md$/);
  const front = frontmatterOf(store, result.path);
  assert.equal(front.schema, 2);
  assert.equal(front.mode, "deep");
  assert.equal(front.status, "done");
  assert.equal(front.researcher, engine.DEFAULT_RESEARCHER_ID);
  assert.equal(typeof front.researcher_version, "number");
  assert.equal(front.origin, "author");
  assert.equal(front.request_id, "rq-1");
  assert.deepEqual(front.queries, ["Roman aqueduct"]);
  assert.deepEqual(front.providers_allowed, ["wikipedia"]);
  assert.deepEqual(front.providers, ["wikipedia"]);
  assert.equal(front.sources.length, 1);
  assert.equal(front.sources[0].url, "https://en.wikipedia.org/wiki/Roman_aqueduct");
  assert.equal(front.sources[0].accessed, NOW.toISOString());
  assert.equal(front.sources[0].content, "provider-text");
  assert.equal(front.calls, 2);
  assert.equal(front.costEur, 0.02);
  assert.equal(front.currency, "EUR");
  assert.ok(ai.calls.every((request) => request.capability === profile().capability && request.label.endsWith("#rq-1")), "every call is routed by the researcher's capability and carries the request id");
  assert.equal(result.usage.calls, 2);
});

test("deep: when every provider fails the research is «failed» with the cause (offline), not «no results»; nothing is synthesised and no source appears", async () => {
  const store = new MemoryBookStore();
  const { network } = fakeNetwork({});
  const ai = scriptedAi();
  const result = await engine.runResearch(profile(), ask(), { ai, network, archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(result.status, "failed");
  assert.equal(result.errorKind, "offline");
  assert.doesNotMatch(result.problem, /no results/i);
  assert.deepEqual(ai.calls.map((request) => request.label.split("#")[0]), ["deep-research:plan"], "no synthesis without sources");
  assert.deepEqual(result.sources, []);
  const front = frontmatterOf(store, result.path);
  assert.equal(front.status, "failed");
  assert.equal(front.sources, undefined);
  assert.ok(front.errors.length > 0);
});

test("deep: providers that answer with nothing make the research «insufficient», and a source the model wrote that was not found is not a source", async () => {
  const empty = fakeNetwork({ "en.wikipedia.org": () => json({ pages: [] }), "www.wikidata.org": () => json({ search: [] }), "api.duckduckgo.com": () => json({ Abstract: "", RelatedTopics: [] }) });
  const none = await engine.runResearch(profile(), ask(), { ai: scriptedAi(), network: empty.network, now: () => NOW });
  assert.equal(none.status, "insufficient");
  assert.deepEqual(none.sources, []);

  const store = new MemoryBookStore();
  const { network } = fakeNetwork({ "en.wikipedia.org": wikipedia() });
  const ai = scriptedAi({ synthesize: () => ({ text: "# Aqueducts\n\nWater ran by gravity [1], see also https://invented.example.org/fake-study and [a paper](https://another.example.net/p).\n\n## Sources\n\n- https://en.wikipedia.org/wiki/Roman_aqueduct\n- https://invented.example.org/fake-study\n" }) });
  const result = await engine.runResearch(profile({ providers: ["wikipedia"] }), ask({ intents: ["encyclopedia"] }), { ai, network, archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(result.status, "done");
  const saved = store.files.get(result.path);
  assert.doesNotMatch(saved.replace(/^---[\s\S]*?\n---\n/, ""), /https:\/\/invented\.example\.org|https:\/\/another\.example\.net/, "an address that is not a source is not a link of the report");
  const front = frontmatterOf(store, result.path);
  assert.deepEqual(front.unverified_addresses, ["https://invented.example.org/fake-study", "https://another.example.net/p"]);
  assert.deepEqual(front.sources.map((source) => source.url), ["https://en.wikipedia.org/wiki/Roman_aqueduct"]);
});

test("deep: a result a provider gives that points at an internal address is never read and never a source (A61, B48)", async () => {
  const store = new MemoryBookStore();
  const duck = () => json({ Heading: "Aqueduct", AbstractText: "", RelatedTopics: [
    { Text: "Metadata - the instance's secrets", FirstURL: "http://169.254.169.254/latest/meta-data/" },
    { Text: "Admin - the server itself", FirstURL: "http://localhost:24242/api/v1/info" },
    { Text: "Roman aqueduct - water by gravity", FirstURL: "https://duckduckgo.com/Roman_aqueduct" },
  ] });
  const fake = fakeNetwork({ "api.duckduckgo.com": duck, "duckduckgo.com": () => new Response("<html><body><p>Water by gravity.</p></body></html>", { status: 200, headers: { "content-type": "text/html" } }) });
  const result = await engine.runResearch(profile({ providers: ["duckduckgo_instant"] }), ask({ intents: ["internet"] }), { ai: scriptedAi(), network: fake.network, archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(result.status, "done");
  assert.ok(!fake.hosts().some((host) => host === "169.254.169.254" || host === "localhost"), `nothing internal was asked (${fake.hosts().join(", ")})`);
  assert.deepEqual(result.sources.map((source) => source.url), ["https://duckduckgo.com/Roman_aqueduct"], "only the public result is a source");
  assert.ok(frontmatterOf(store, result.path).errors.some((line) => /internal address/.test(line)), "the report says a result was left out");
});

test("ai-only never receives a network: no search, no fetch; its report is labelled as not verified and has no source, even when the model writes addresses", async () => {
  const store = new MemoryBookStore();
  const forbidden = forbiddenNetwork();
  const ai = scriptedAi({ "ai-only": () => ({ json: { title: "Meals in Judea", answer: "The main meal was in the evening (see https://made-up.example.org/source).", claims: [{ text: "The main meal was in the evening.", kind: "hypothesis" }, { text: "Bread was the staple.", kind: "model-knowledge" }], uncertainties: ["Practice varied by class."], to_verify: ["Rabbinic sources on meal times."] } }) });
  const result = await engine.runResearch(profile(), ask({ mode: "ai-only", query: "When was the main meal in Judea at the time of Jesus?" }), { ai: scriptedAi(), noWebAi: ai, network: forbidden.network, archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(result.status, "done");
  assert.equal(result.mode, "ai-only");
  assert.deepEqual(forbidden.requests, [], "the network was never used");
  assert.equal(ai.calls.length, 1);
  assert.equal(ai.calls[0].json?.name, "research_ai_only");
  assert.doesNotMatch(JSON.stringify(ai.calls[0].json), /web_search|browse|url/i, "no web tool is offered to the model");
  assert.deepEqual(result.sources, []);
  const front = frontmatterOf(store, result.path);
  assert.equal(front.mode, "ai-only");
  assert.equal(front.verified, false);
  assert.equal(front.sources, undefined);
  assert.deepEqual(front.providers_allowed, undefined);
  assert.deepEqual(front.unverified_addresses, ["https://made-up.example.org/source"]);
  const body = store.files.get(result.path);
  assert.match(body, /not verified against external sources/i);
  assert.match(body, /hypothesis/i);
  assert.doesNotMatch(body.replace(/^---[\s\S]*?\n---\n/, ""), /https:\/\/made-up\.example\.org/);
});

test("ai-only refuses a model that browses the web on its own: the host's port without such models is required, and a reply from one is refused and not saved", async () => {
  const store = new MemoryBookStore();
  const none = await engine.runResearch(profile(), ask({ mode: "ai-only" }), { ai: scriptedAi(), archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(none.status, "unavailable", "without a port that excludes the models that browse, no AI-only research");
  const browsing = scriptedAi({ "ai-only": () => ({ model: "sonar-pro", json: { title: "x", answer: "y", claims: [], uncertainties: [], to_verify: [] } }) });
  const refused = await engine.runResearch(profile(), ask({ mode: "ai-only" }), { ai: scriptedAi(), noWebAi: browsing, archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(refused.status, "refused");
  assert.equal(refused.errorKind, "browsing-model");
  assert.equal(store.files.size, 0, "nothing is saved");
  assert.equal(engine.modelBrowsesWeb({ model: "gpt-4o-search-preview" }).browses, true);
  assert.equal(engine.modelBrowsesWeb({ model: "perplexity/sonar-reasoning" }).browses, true);
  assert.equal(engine.modelBrowsesWeb({ model: "openai/gpt-4.1:online" }).browses, true);
  assert.equal(engine.modelBrowsesWeb({ model: "my-deployment", underlyingModel: "gpt-4o-mini-search-preview" }).browses, true);
  assert.equal(engine.modelBrowsesWeb({ model: "custom-proxy-model", webAccess: "native" }).browses, true, "the author's declaration");
  assert.equal(engine.modelBrowsesWeb({ model: "gpt-4.1" }).browses, false, "default: does not browse");
});

test("ai-only through the real AI client: a browsing primary of the route is never called, the fallback is, and the request carries no web tool (B41)", async () => {
  const requests = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ host: new URL(url).hostname, body });
    return Response.json({ choices: [{ message: { tool_calls: [{ function: { arguments: JSON.stringify({ title: "Meals", answer: "Evening.", claims: [], uncertainties: [], to_verify: [] }) } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
  };
  const settings = {
    aiIntegrations: [
      { id: "web", name: "Web", provider: "openai", endpoint: "https://web.example.com/v1", apiKey: "k1", chatModels: [{ id: "s", name: "gpt-4o-search-preview", capabilities: ["default"] }] },
      { id: "plain", name: "Plain", provider: "openai", endpoint: "https://plain.example.com/v1", apiKey: "k2", chatModels: [{ id: "p", name: "gpt-4.1", capabilities: ["default"] }] },
    ],
    taskRouting: { [profile().capability]: { primary: { integrationId: "web", model: "gpt-4o-search-preview" }, fallbacks: [{ integrationId: "plain", model: "gpt-4.1" }] } },
  };
  const { settings: clean, removed } = engine.withoutBrowsingModels(settings);
  assert.deepEqual(removed.map((entry) => entry.model), ["gpt-4o-search-preview"]);
  const noWebAi = engine.createFetchAi(engine.pickAiRuntimeConfig(clean), { fetch });
  const result = await engine.runResearch(profile(), ask({ mode: "ai-only" }), { ai: scriptedAi(), noWebAi, now: () => NOW });
  assert.equal(result.status, "done");
  assert.deepEqual(requests.map((request) => request.host), ["plain.example.com"], "the browsing model was never asked, not even as a fallback");
  for (const request of requests) {
    assert.equal(request.body.model, "gpt-4.1");
    assert.ok(!("web_search_options" in request.body) && !("plugins" in request.body));
    assert.ok((request.body.tools ?? []).every((tool) => tool.type === "function"), "only the function of the reply");
  }
  const onlyBrowsing = engine.withoutBrowsingModels({ ...settings, taskRouting: { [profile().capability]: { primary: { integrationId: "web", model: "gpt-4o-search-preview" } } }, aiIntegrations: [settings.aiIntegrations[0]] });
  const unavailable = await engine.runResearch(profile(), ask({ mode: "ai-only" }), { ai: scriptedAi(), noWebAi: engine.createFetchAi(engine.pickAiRuntimeConfig(onlyBrowsing.settings), { fetch }), now: () => NOW });
  assert.equal(unavailable.status, "unavailable");
  assert.equal(requests.length, 1, "nothing more was sent");
});

test("a mode the profile does not allow, a profile turned off or with problems: refused with the reason, nothing called", async () => {
  const ai = scriptedAi();
  const forbidden = forbiddenNetwork();
  const noAiOnly = await engine.runResearch(profile({ modes: ["deep"] }), ask({ mode: "ai-only" }), { ai, noWebAi: ai, network: forbidden.network, now: () => NOW });
  assert.equal(noAiOnly.status, "refused");
  assert.match(noAiOnly.problem, /ai-only/);
  const off = await engine.runResearch(profile({ enabled: false }), ask(), { ai, network: forbidden.network, now: () => NOW });
  assert.equal(off.status, "refused");
  const broken = await engine.runResearch(profile({ warnings: ["researchers/x.md: modes «web» is not one of deep, ai-only, internal"] }), ask(), { ai, network: forbidden.network, now: () => NOW });
  assert.equal(broken.status, "refused");
  assert.equal(ai.calls.length, 0);
  assert.deepEqual(forbidden.requests, []);
});

const BOOK = {
  "characters/mira.md": "---\ntype: character\nid: character:mira\nname: Mira Vale\n---\n\nMira is a glassmaker of the harbour who reads the tide.\n",
  "secrets/the-wall.md": "---\ntype: secret\nid: secret:the-wall\ntitle: The wall\n---\n\nThe council hides that the sea wall of the harbour cracked.\n",
  "chapters/001-arrival/001-the-quay.md": "---\ntype: paragraph\n---\n\nMira walked along the harbour quay at dawn.\n",
  "research/2026-01-01-glass.md": "---\ntitle: Glass in the harbour\n---\n\nHarbour glass was blown in workshops.\n",
};

test("internal: only the kinds of the book's sources the profile allows are read, secrets only when allowed, never the network or the manuscript", async () => {
  const store = new MemoryBookStore(BOOK);
  const forbidden = forbiddenNetwork();
  const ai = scriptedAi();
  const result = await engine.runResearch(profile({ internalSources: ["canon"], secrets: "never" }), ask({ mode: "internal", query: "What do we know about the harbour and Mira?" }), { ai, network: forbidden.network, internal: engine.bookInternalSources(store), archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(result.status, "done");
  assert.deepEqual(forbidden.requests, []);
  const prompt = ai.calls[0].user;
  assert.match(prompt, /glassmaker of the harbour/);
  assert.doesNotMatch(prompt, /sea wall/, "a secret is not read without the author's permission");
  assert.doesNotMatch(prompt, /walked along the harbour quay/, "the manuscript is not an internal source");
  assert.doesNotMatch(prompt, /blown in workshops/, "the archive is not allowed by this profile");
  assert.deepEqual(result.sources.map((source) => source.path), ["characters/mira.md"]);
  assert.ok(result.sources[0].hash);
  const front = frontmatterOf(store, result.path);
  assert.equal(front.mode, "internal");
  assert.equal(front.secrets_read, undefined);

  const withSecrets = scriptedAi();
  const secret = await engine.runResearch(profile({ internalSources: ["canon", "research"], secrets: "author" }), ask({ id: "rq-2", mode: "internal", query: "harbour wall glass" }), { ai: withSecrets, internal: engine.bookInternalSources(store), archive: engine.bookStoreResearchArchive(store), now: () => NOW });
  assert.equal(secret.status, "done");
  assert.match(withSecrets.calls[0].user, /sea wall/);
  assert.match(withSecrets.calls[0].user, /blown in workshops/);
  assert.equal(frontmatterOf(store, secret.path).secrets_read, true);
});

test("the editorial engine's port runs the same research and saves the Director's report in the same archive with its origin (A58, B44)", async () => {
  const store = new MemoryBookStore();
  const { network } = fakeNetwork({ "en.wikipedia.org": wikipedia() });
  const port = engine.createResearchPort({ profile: () => profile({ providers: ["wikipedia"] }), ports: () => ({ ai: scriptedAi(), network, archive: engine.bookStoreResearchArchive(store), now: () => NOW }) });
  const request = { id: "rq-abc-1-1", query: "How did Roman aqueducts carry water?", questions: ["What slope?"], context: "Rome, 1st century", reason: "Chapter 2 has an aqueduct.", depth: "low", language: "en", origin: { kind: "director", runId: "run-000000000001", round: 1, refs: ["chapter:2"] } };
  const outcome = await port.run(request, {});
  assert.equal(outcome.status, "done");
  assert.equal(outcome.calls, 2);
  assert.equal(outcome.report.sources[0].url, "https://en.wikipedia.org/wiki/Roman_aqueduct");
  const front = frontmatterOf(store, outcome.report.path);
  assert.equal(front.origin, "director");
  assert.equal(front.request_id, "rq-abc-1-1");
  assert.equal(front.run_id, "run-000000000001");
  assert.deepEqual(front.scope_refs, ["chapter:2"]);
  const found = await port.find(request);
  assert.deepEqual(found.map((report) => report.path), [outcome.report.path]);
  assert.equal(found[0].origin.requestId, "rq-abc-1-1");
  const offline = engine.createResearchPort({ profile: () => profile(), ports: () => ({ ai: scriptedAi(), network: fakeNetwork({}).network, now: () => NOW }) });
  const failed = await offline.run(request, {});
  assert.equal(failed.status, "failed");
  assert.equal(failed.report, undefined, "no report is invented");
});
