import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore } from "../dist/testing/index.js";
import { fakeNetwork, scriptedAi, wikipedia } from "./research-fakes.mjs";

// One archive for every research (B44, A59, §13): `research/`, every mode in it, a name of its own for every report (two researches of the
// same day with the same words are two reports, the Director's «Deepen» included), its origin recorded, the snapshots the MCP writes in
// `research/wikipedia/` listed with the rest, and the reports of before (v1) still read.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const general = () => engine.builtinResearchers("en").find((entry) => entry.id === engine.DEFAULT_RESEARCHER_ID);
const ask = (patch = {}) => ({ id: "rq-1", query: "Roman aqueducts", language: "en", depth: "low", intents: ["encyclopedia"], origin: { kind: "author", refs: [] }, ...patch });

test("two researches of the same day with the same words are two reports: the second never overwrites the first, a deepening neither", async () => {
  const store = new MemoryBookStore();
  const archive = engine.bookStoreResearchArchive(store);
  const ports = () => ({ ai: scriptedAi(), network: fakeNetwork({ "en.wikipedia.org": wikipedia() }).network, archive, now: () => NOW });
  const first = await engine.runResearch(general(), ask(), ports());
  const second = await engine.runResearch(general(), ask({ id: "rq-2", origin: { kind: "copilot", refs: [] } }), ports());
  const deeper = await engine.runResearch(general(), ask({ id: "rq-3", depth: "medium", deepenedFrom: first.path, origin: { kind: "author", refs: [] } }), ports());
  assert.equal(first.path, "research/2026-12-02-roman-aqueducts.md");
  assert.equal(second.path, "research/2026-12-02-roman-aqueducts-2.md");
  assert.equal(deeper.path, "research/2026-12-02-roman-aqueducts-3.md");
  assert.ok(store.commits.every((commit) => commit.paths.length === 1));
  assert.equal(engine.parseMarkdown(store.files.get(second.path)).frontmatter.origin, "copilot");
  const deepened = engine.parseMarkdown(store.files.get(deeper.path)).frontmatter;
  assert.equal(deepened.deepened_from, first.path);
  assert.equal(deepened.request_id, "rq-3");
  assert.equal(engine.parseMarkdown(store.files.get(first.path)).frontmatter.request_id, "rq-1", "the first report is untouched");
});

test("a report is created only where nothing is: a name taken meanwhile by another device takes the next one", async () => {
  const store = new MemoryBookStore();
  let raced = false;
  store.beforeCommit = (changes) => {
    if (raced) return;
    raced = true;
    store.files.set(changes[0].path, "---\ntitle: Written meanwhile\n---\n\nAnother device.\n");
  };
  const saved = await engine.saveResearchReport(engine.bookStoreResearchArchive(store), { date: NOW, query: "Roman aqueducts", content: "---\ntitle: x\n---\n\nBody\n", message: "Add research" });
  assert.equal(saved.path, "research/2026-12-02-roman-aqueducts-2.md");
  assert.match(store.files.get("research/2026-12-02-roman-aqueducts.md"), /Another device/, "what the other device wrote is kept");
});

test("a host that cannot list its archive still never writes over a report: a name refused by a conflict is not tried again", async () => {
  const files = new Map([["research/2026-12-02-roman-aqueducts.md", "---\ntitle: First\n---\n"], ["research/2026-12-02-roman-aqueducts-2.md", "---\ntitle: Second\n---\n"]]);
  const archive = {
    list: async () => [],
    read: async (path) => (files.has(path) ? { content: files.get(path) } : null),
    create: async (path, content) => {
      if (files.has(path)) throw new engine.BookConflictError(`File changed since it was read: ${path}`, path);
      files.set(path, content);
      return {};
    },
  };
  const saved = await engine.saveResearchReport(archive, { date: NOW, query: "Roman aqueducts", content: "---\ntitle: Third\n---\n", message: "Add research" });
  assert.equal(saved.path, "research/2026-12-02-roman-aqueducts-3.md");
  assert.match(files.get("research/2026-12-02-roman-aqueducts.md"), /First/);
});

test("the archive lists every report — v2, v1 of before, and the MCP's Wikipedia snapshots — with their mode, origin, researcher and status; and filters them", async () => {
  const store = new MemoryBookStore({
    "research/2026-01-01-old.md": "---\nid: research:2026-01-01-old\ntitle: Old report\ncreatedAt: 2026-01-01T00:00:00.000Z\nquery: old question\nsourceMode: internet\ndepth: medium\nproviders: [wikipedia]\nsources:\n  - title: Old\n    url: https://example.org/old\n    provider: wikipedia\n---\n\n# Old report\n",
    "research/2026-11-30-meals.md": "---\nschema: 2\ntitle: Meals in Judea\ncreatedAt: 2026-11-30T10:00:00.000Z\nquery: meals\nmode: ai-only\nstatus: done\nverified: false\nresearcher: researcher:custom:historian\nresearcher_version: 2\norigin: director\nrequest_id: rq-9\nrun_id: run-000000000009\nround: 2\nscope_refs: [chapter:002, scene:002/001]\nsaga: saga:harbour\n---\n\n# Meals\n",
    "research/wikipedia/roman-aqueduct.md": "---\ntype: research-note\nid: research:wikipedia:roman-aqueduct\ntitle: Roman aqueduct\nlang: en\nsource_url: https://en.wikipedia.org/wiki/Roman_aqueduct\nretrieved_at: 2026-10-10T08:00:00.000Z\n---\n\nThe Romans built aqueducts.\n",
    "research/wikipedia/it/acquedotto.md": "---\ntype: research-note\ntitle: Acquedotto\nsource_url: https://it.wikipedia.org/wiki/Acquedotto\nretrieved_at: 2026-10-11T08:00:00.000Z\n---\n\nTesto.\n",
    "research/notes.txt": "not a report",
    "chapters/001/001.md": "---\ntype: paragraph\n---\n\nText.\n",
  });
  const entries = await engine.listResearchArchive(engine.bookStoreResearchArchive(store));
  assert.deepEqual(entries.map((entry) => entry.path).sort(), ["research/2026-01-01-old.md", "research/2026-11-30-meals.md", "research/wikipedia/it/acquedotto.md", "research/wikipedia/roman-aqueduct.md"]);
  const old = entries.find((entry) => entry.path === "research/2026-01-01-old.md");
  assert.equal(old.mode, "deep");
  assert.equal(old.origin.kind, "author");
  assert.equal(old.status, "done");
  assert.equal(old.schema, 1);
  const meals = entries.find((entry) => entry.path === "research/2026-11-30-meals.md");
  assert.equal(meals.mode, "ai-only");
  assert.equal(meals.verified, false);
  assert.equal(meals.researcher.id, "researcher:custom:historian");
  assert.equal(meals.origin.kind, "director");
  assert.equal(meals.origin.runId, "run-000000000009");
  assert.deepEqual(meals.origin.refs, ["chapter:002", "scene:002/001"]);
  const snapshot = entries.find((entry) => entry.path === "research/wikipedia/roman-aqueduct.md");
  assert.equal(snapshot.kind, "snapshot");
  assert.equal(snapshot.origin.kind, "mcp");
  assert.deepEqual(snapshot.sources.map((source) => source.url), ["https://en.wikipedia.org/wiki/Roman_aqueduct"]);
  assert.equal(snapshot.createdAt, "2026-10-10T08:00:00.000Z");

  const filter = (patch) => engine.filterResearchArchive(entries, patch).map((entry) => entry.path).sort();
  assert.deepEqual(filter({ mode: "ai-only" }), ["research/2026-11-30-meals.md"]);
  assert.deepEqual(filter({ origin: "mcp" }), ["research/wikipedia/it/acquedotto.md", "research/wikipedia/roman-aqueduct.md"]);
  assert.deepEqual(filter({ researcher: "researcher:custom:historian" }), ["research/2026-11-30-meals.md"]);
  assert.deepEqual(filter({ run: "run-000000000009" }), ["research/2026-11-30-meals.md"]);
  assert.deepEqual(filter({ ref: "chapter:002" }), ["research/2026-11-30-meals.md"]);
  assert.deepEqual(filter({ saga: "saga:harbour" }), ["research/2026-11-30-meals.md"]);
  assert.deepEqual(filter({ status: "done", text: "old" }), ["research/2026-01-01-old.md"]);
  // A run that persisted its request before the call finds the report of that request after a crash (wave 2 adopts it instead of asking again).
  assert.deepEqual(filter({ requestId: "rq-9" }), ["research/2026-11-30-meals.md"]);
});

test("a report's age and its references say when it may be stale", () => {
  const entry = engine.readResearchArchiveEntry("research/2025-01-01-x.md", "---\nschema: 2\ntitle: X\ncreatedAt: 2025-01-01T00:00:00.000Z\nmode: deep\nstatus: done\n---\n\n# X\n");
  assert.equal(engine.researchStaleness(entry, NOW).stale, true);
  assert.equal(engine.researchStaleness({ ...entry, createdAt: "2026-11-01T00:00:00.000Z" }, NOW).stale, false);
  assert.equal(engine.readResearchArchiveEntry("research/bad.md", "---\ntitle: [unclosed\n---\n"), null, "a report whose frontmatter cannot be read is left out, never rewritten");
});
