import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore } from "../dist/testing/index.js";

// The Researchers (B38, §11): a family of profiles layered like the Auditors — the built-in «General researcher / Deep Research» and the
// author's own, with their mandate, prompts, modes, allowlist of tools and providers, depth and limits — read from `researchers/<slug>.md`,
// changed by the account, the saga, the book and the run, field by field. A profile turned off or with problems never runs.

test("the built-in General researcher / Deep Research exists, is on, allows the three modes; the specialised templates are off until the author turns them on", () => {
  const en = engine.builtinResearchers("en");
  const general = en.find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID);
  assert.ok(general);
  assert.equal(general.enabled, true);
  assert.equal(general.builtin, true);
  assert.match(general.name, /General researcher/);
  assert.deepEqual([...general.modes].sort(), ["ai-only", "deep", "internal"]);
  assert.equal(general.defaultMode, "deep");
  assert.deepEqual([...general.providers].sort(), ["brave", "duckduckgo_instant", "gdelt", "tavily", "wikidata", "wikipedia"]);
  assert.match(engine.builtinResearchers("it").find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID).name, /Ricercatore generale/);
  const templates = en.filter((entry) => entry.id !== engine.DEFAULT_RESEARCHER_ID);
  assert.ok(templates.length >= 5);
  assert.ok(templates.every((entry) => entry.enabled === false && entry.builtin));
  const universe = templates.find((entry) => entry.slug === "universe");
  assert.deepEqual(universe.modes, ["internal"], "the specialist of the book's universe reads only the book");
});

test("a researcher file round-trips: unknown keys are kept, an override of a built-in says only what it changes, an edit of the definition is a new version", () => {
  const raw = "---\ntype: researcher\nid: researcher:custom:historian-judea\nname: Historian of Judea\ndescription: First-century Judea.\nmodes: [deep, ai-only]\ndefault_mode: deep\nproviders: [wikipedia, wikidata]\nintents: [encyclopedia]\nfetch_pages: false\ndepth: high\nlimits:\n  max_queries: 3\n  provider_timeout_ms: 9000\ncolour: amber\n---\n\nDistinguish period, social context, evidence and uncertainty. Never assume year zero.\n";
  const read = engine.parseResearcher(raw, { path: "researchers/historian-judea.md" });
  assert.deepEqual(read.warnings, []);
  assert.equal(read.id, "researcher:custom:historian-judea");
  assert.deepEqual(read.modes, ["deep", "ai-only"]);
  assert.deepEqual(read.providers, ["wikipedia", "wikidata"]);
  assert.equal(read.fetchPages, false);
  assert.equal(read.limits.maxQueries, 3);
  assert.equal(read.limits.providerTimeoutMs, 9000);
  assert.equal(read.extra.colour, "amber");
  assert.match(read.mandate, /Never assume year zero/);
  const written = engine.serializeResearcher(read, null, { below: null });
  const again = engine.parseResearcher(written, { path: "researchers/historian-judea.md" });
  assert.equal(again.extra.colour, "amber");
  assert.deepEqual(again.modes, read.modes);
  assert.equal(again.mandate, read.mandate);

  const general = engine.builtinResearchers("en").find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID);
  const override = engine.serializeResearcher({ ...general, enabled: false }, null);
  assert.ok(override.split("\n").length < 8, `an override is a few lines:\n${override}`);
  assert.match(override, /enabled: false/);
  const edited = engine.serializeResearcher({ ...general, mandate: `${general.mandate}\nAlways give dates.` }, null);
  assert.equal(engine.parseResearcher(edited, { path: "researchers/deep-research.md" }).version, general.version + 1);
});

test("layers: account, saga, book and run change a researcher field by field; a file with problems is reported and never runs", () => {
  const builtins = engine.builtinResearchers("en");
  const account = [engine.parseResearcher("---\nid: researcher:deep-research\nlimits:\n  max_queries: 2\n---\n", { path: "researchers/deep-research.md", source: "account" })];
  const saga = [engine.parseResearcher("---\nid: researcher:deep-research\nmodes: [deep, internal]\n---\n", { path: "researchers/deep-research.md", source: "saga" })];
  const book = [
    engine.parseResearcher("---\nid: researcher:historian\nenabled: true\n---\n", { path: "researchers/historian.md", source: "book" }),
    engine.parseResearcher("---\nid: researcher:custom:broken\nname: Broken\nmodes: [web]\ndepth: deepest\n---\n\nX\n", { path: "researchers/broken.md", source: "book" }),
  ];
  const run = [{ id: "researcher:deep-research", depth: "high", fields: ["depth"] }];
  const merged = engine.mergeResearchers({ builtins, account, saga, book, run });
  const general = merged.find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID);
  assert.equal(general.limits.maxQueries, 2, "the account's limit");
  assert.deepEqual(general.modes, ["deep", "internal"], "the saga's modes");
  assert.equal(general.depth, "high", "the run's depth");
  assert.equal(general.limits.providerTimeoutMs, builtins.find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID).limits.providerTimeoutMs, "what no layer changed stays");
  assert.equal(merged.find((entry) => entry.slug === "historian").enabled, true, "the book turned a template on");
  const broken = merged.find((entry) => entry.id === "researcher:custom:broken");
  assert.ok(broken.warnings.length >= 2, broken.warnings.join("\n"));
});

test("the book's researchers are loaded from `researchers/` over the built-ins; a reset deletes the book's override with the hash it was read with", async () => {
  const store = new MemoryBookStore({ "researchers/deep-research.md": "---\nid: researcher:deep-research\nenabled: false\n---\n", "researchers/my-own.md": "---\nname: My own\nmodes: [internal]\ninternal_sources: [canon, research]\n---\n\nRead only the book.\n" });
  const researchers = await engine.loadBookResearchers(store, "en");
  assert.equal(researchers.find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID).enabled, false);
  const own = researchers.find((entry) => entry.id === "researcher:custom:my-own");
  assert.deepEqual(own.internalSources, ["canon", "research"]);
  assert.equal(own.source, "book");
  const layer = researchers.filter((entry) => entry.source === "book" && entry.id === engine.DEFAULT_RESEARCHER_ID);
  const reset = engine.resetResearcher(layer, engine.DEFAULT_RESEARCHER_ID);
  assert.deepEqual(reset.problems, []);
  assert.equal(reset.changes[0].path, "researchers/deep-research.md");
  assert.equal(reset.changes[0].content, null);
  assert.ok(reset.changes[0].expectedHash);
});

test("the effective policy says what can be used here and why the rest cannot: Brave in a browser, a provider without its key, a mode the profile or the host does not allow", () => {
  const general = engine.builtinResearchers("en").find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID);
  const browser = engine.effectiveResearchPolicy(general, { environment: "browser", network: true, pageFetch: false, internal: true, noWebAi: true, keys: { brave: true, tavily: false }, unavailable: { brave: "Brave Search sends no CORS headers." } });
  const provider = (id) => browser.providers.find((entry) => entry.id === id);
  assert.equal(provider("wikipedia").allowed, true);
  assert.equal(provider("duckduckgo_instant").allowed, true);
  assert.equal(provider("brave").allowed, false);
  assert.equal(provider("brave").reason, "host");
  assert.equal(provider("tavily").allowed, false);
  assert.equal(provider("tavily").reason, "no-key");
  assert.equal(browser.pageFetch.allowed, false);
  assert.equal(browser.pageFetch.reason, "host");
  assert.ok(browser.modes.every((entry) => entry.allowed));
  const server = engine.effectiveResearchPolicy({ ...general, modes: ["deep"], providers: ["wikipedia", "brave"] }, { environment: "server", network: true, pageFetch: true, internal: false, noWebAi: false, keys: { brave: true, tavily: true } });
  assert.equal(server.providers.find((entry) => entry.id === "brave").allowed, true);
  assert.equal(server.providers.find((entry) => entry.id === "tavily").reason, "profile");
  assert.equal(server.modes.find((entry) => entry.mode === "ai-only").reason, "profile");
  const noNetwork = engine.effectiveResearchPolicy(general, { environment: "server", network: false, pageFetch: false, internal: true, noWebAi: false, keys: {} });
  assert.equal(noNetwork.modes.find((entry) => entry.mode === "deep").reason, "host");
  assert.equal(noNetwork.modes.find((entry) => entry.mode === "ai-only").reason, "host");
});
