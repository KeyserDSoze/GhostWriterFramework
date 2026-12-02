import test from "node:test";
import assert from "node:assert/strict";
import * as sandbox from "../dist/editorial/sandbox/index.js";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The Narrative Sandbox (§19, A64, A77): an alternative of the book (a tragic ending, another chapter, another structure) explored as an overlay
// inside the book's own repository, without touching the active book: every engine feature works in it through its BookStore, its memory is its
// own, no sandbox sees another, and only the part the author chooses is promoted, through a ChangeSet.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const LATER = new Date("2026-12-02T11:00:00.000Z");
const LATEST = new Date("2026-12-02T12:00:00.000Z");

const chapterFile = (slug, number) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;
const sceneFile = (chapter, slug, number, text) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slug}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: Scene ${number}\nsummary: kept summary\nuid: sc-aaaaaaaaaaa${number}\n---\n\n${text}\n`;
const LOCKED = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    decision: Chapter 2 stays as the author wrote it.\n    by: author\n    status: locked\n    chapters: [2]\n---\n";
const BOOK_IDEA = "idea-book-0001";
const BOOK_JOURNAL = engine.recordContributionIdeas(null, { id: "book-consultation", by: "author", target: { kind: "book", label: "The book" }, ideas: [{ id: BOOK_IDEA, title: "The bell", idea: "The bell of the harbour rings at every death." }] }, NOW);

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": chapterFile("001-one", 1),
    "chapters/001-one/001-a.md": sceneFile("001-one", "001-a", 1, "The author's first scene."),
    "chapters/001-one/002-b.md": sceneFile("001-one", "002-b", 2, "The author's second scene."),
    "bible/ideas.yml": BOOK_JOURNAL,
    ...extra,
  });
}

const outside = (store) => Object.fromEntries(Object.entries(store.toObject()).filter(([path]) => !path.startsWith("editorial/sandboxes/")));
const prefixOf = (id) => `editorial/sandboxes/${id}/files/`;

/** An editorial run driven inside the sandbox, through its store: the rewrite of chapter 1, applied (replace) to the sandbox's own version. */
async function runInSandbox(store, id, request = {}, ai = createFakeAutopilotAi()) {
  const sb = sandbox.sandboxBookStore(store, id, { now: () => NOW });
  const created = await engine.createEditorialRun({ store: sb, now: () => NOW }, {
    preset: "chapter-writing",
    mode: "rewrite",
    apply: "replace",
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: ["devils-advocate"], sentinels: [], readers: [], auditors: [], weaver: false },
    scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" },
    ...request,
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store: sb, ai: (req) => ai.complete(req), now: () => NOW }, created.state.config.runId, { maxPhases: 40 });
  return { sb, state, runId: created.state.config.runId, ai };
}

test("a run inside a sandbox writes only the sandbox's overlay: the book, its journal and its files stay as they were (A64)", async () => {
  const store = book();
  const before = outside(store);
  const created = await sandbox.createSandbox(store, { title: "A tragic ending", description: "What if Mira drowns?", scope: { refs: ["chapter:1"], label: "Chapter 1" }, now: NOW, createdBy: "author" });
  assert.match(created.id, /^sb-[0-9a-z]{12}$/);
  assert.equal(created.status, "active");
  assert.equal(created.title, "A tragic ending");
  assert.deepEqual(created.scope, { refs: ["chapter:1"], label: "Chapter 1" });
  assert.ok(store.files.has(sandbox.sandboxManifestPath(created.id)));
  assert.equal(sandbox.sandboxManifestPath(created.id), `editorial/sandboxes/${created.id}/sandbox.json`);
  assert.equal(sandbox.sandboxOverlayPath(created.id, "chapters/001-one/001-a.md"), `${prefixOf(created.id)}chapters/001-one/001-a.md`);

  const { sb, state, runId } = await runInSandbox(store, created.id);
  assert.equal(state.status, "applied", state.open.join("; "));

  // Nothing outside the sandboxes changed in the book.
  assert.deepEqual(outside(store), before, "the active book is untouched");
  assert.ok(![...store.files.keys()].some((path) => path.startsWith("editorial/runs/")), "no run in the book");

  // The run's state, its candidates and the sandbox's journal live in the overlay.
  const prefix = prefixOf(created.id);
  assert.ok(store.files.has(`${prefix}editorial/runs/${runId}/run.json`));
  for (const candidate of state.candidates.filter((entry) => entry.path.startsWith("editorial/runs/"))) assert.ok(store.files.has(`${prefix}${candidate.path}`), candidate.path);
  assert.ok([...store.files.keys()].some((path) => path.startsWith(`${prefix}editorial/candidates/prose/`)), "the proposals of the run are the sandbox's (D11: in their own folder, never in the drafts)");
  assert.ok(store.files.has(`${prefix}bible/ideas.yml`));

  // Inside the sandbox the chapter is the alternative; in the book it is the author's.
  assert.doesNotMatch((await sb.read("chapters/001-one/001-a.md")).content, /The author's first scene\./);
  assert.match((await store.read("chapters/001-one/001-a.md")).content, /The author's first scene\./);
  assert.equal((await sb.read(`editorial/runs/${runId}/run.json`)).content, store.files.get(`${prefix}editorial/runs/${runId}/run.json`));

  // A memory of its own: the book's journal does not know the run, the sandbox's journal has its ideas (and the book's from before the fork).
  assert.equal(store.files.get("bible/ideas.yml"), BOOK_JOURNAL);
  const own = engine.parseIdeasJournal((await sb.read("bible/ideas.yml")).content);
  assert.ok(own.entries.some((entry) => entry.run === runId && entry.ideas.length > 0));
  assert.ok(own.entries.some((entry) => entry.ideas.some((idea) => idea.id === BOOK_IDEA)));
  assert.ok(!engine.parseIdeasJournal(store.files.get("bible/ideas.yml")).entries.some((entry) => entry.run === runId));

  // The manifest knows where each file forked and records the run.
  const read = await sandbox.readSandbox(store, created.id);
  assert.equal(read.manifest.base.get("chapters/001-one/001-a.md"), (await store.read("chapters/001-one/001-a.md")).hash);
  assert.equal(read.manifest.base.get(`editorial/runs/${runId}/run.json`), null);
  assert.deepEqual(read.manifest.history.map((entry) => entry.action), ["created", "run"]);
  assert.equal(read.manifest.history[1].run, runId);
  const listed = (await sb.list()).map((entry) => entry.path);
  assert.ok(listed.includes(`editorial/runs/${runId}/run.json`));
  assert.ok(!listed.some((path) => path.startsWith("editorial/sandboxes/")), "a sandbox does not see its own overlay paths");
});

test("the diff says what the sandbox changed, how, where it forked and whether the book moved since, in a stable order (A64)", async () => {
  const store = book();
  const { id } = await sandbox.createSandbox(store, { title: "A tragic ending", now: NOW });
  const { runId } = await runInSandbox(store, id);
  const activeA = (await store.read("chapters/001-one/001-a.md")).hash;
  const diff = await sandbox.sandboxDiff(store, id);
  const paths = diff.map((entry) => entry.path);
  assert.deepEqual(paths, [...paths].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)), "sorted by path");
  const scene = diff.find((entry) => entry.path === "chapters/001-one/001-a.md");
  assert.deepEqual({ ...scene }, { path: "chapters/001-one/001-a.md", kind: "changed", forkHash: activeA, activeHash: activeA, sandboxHash: (await sandbox.sandboxBookStore(store, id).read("chapters/001-one/001-a.md")).hash, conflict: false, promotable: true });
  assert.equal(diff.find((entry) => entry.path === `editorial/runs/${runId}/run.json`)?.kind, "added");
  assert.equal(diff.find((entry) => entry.path === `editorial/runs/${runId}/run.json`)?.promotable, false);
  assert.equal(diff.find((entry) => entry.path === `editorial/runs/${runId}/run.json`)?.reserved, "editorial");
  assert.equal(diff.find((entry) => entry.path === "bible/ideas.yml")?.reserved, "memory");
  assert.ok(diff.some((entry) => entry.path.startsWith("editorial/candidates/prose/") && entry.kind === "added" && entry.reserved === "editorial" && !entry.promotable), "a proposal of the run is the engine's: never promoted into the book's working drafts (D11)");

  // The author edits the book: the sandbox's file is now in conflict; a deletion in the sandbox is a deletion.
  store.write("chapters/001-one/002-b.md", sceneFile("001-one", "002-b", 2, "The author changed it meanwhile."));
  const sb = sandbox.sandboxBookStore(store, id, { now: () => NOW });
  const plot = await sb.read("plot.md");
  // The run refreshed the plot from the text it adopted (B27), in the sandbox only: the book's plot is the one it forked from.
  const bookPlot = await store.read("plot.md");
  await sb.commit([{ path: "plot.md", content: null, expectedHash: plot.hash }], "The sandbox drops the plot");
  assert.equal(await sb.read("plot.md"), null);
  assert.ok(!(await sb.list()).some((entry) => entry.path === "plot.md"));
  assert.ok(store.files.has("plot.md"), "the book keeps it");
  const again = await sandbox.sandboxDiff(store, id);
  assert.equal(again.find((entry) => entry.path === "chapters/001-one/002-b.md").conflict, true);
  assert.equal(again.find((entry) => entry.path === "chapters/001-one/001-a.md").conflict, false);
  assert.deepEqual({ ...again.find((entry) => entry.path === "plot.md") }, { path: "plot.md", kind: "deleted", forkHash: bookPlot.hash, activeHash: bookPlot.hash, sandboxHash: null, conflict: false, promotable: true });
});

test("promoting a subset writes only that subset in one commit, archives what it replaces and records the promotion; a choice with a refused file promotes nothing", async () => {
  const store = book();
  const { id } = await sandbox.createSandbox(store, { title: "A tragic ending", now: NOW });
  await runInSandbox(store, id);
  const before = outside(store);
  const prefix = prefixOf(id);

  // All or nothing: one file of the choice cannot be promoted, so none is.
  const mixed = await sandbox.promoteSandboxFiles(store, id, ["chapters/001-one/001-a.md", "bible/ideas.yml"], { now: LATER, by: "author" });
  assert.equal(mixed.status, "refused");
  assert.deepEqual(mixed.promoted, []);
  assert.deepEqual(mixed.refused.map((entry) => [entry.path, entry.code]), [["bible/ideas.yml", "reserved"]]);
  assert.deepEqual(outside(store), before);

  const commits = store.commits.length;
  const result = await sandbox.promoteSandboxFiles(store, id, ["chapters/001-one/001-a.md"], { now: LATER, by: "author" });
  assert.equal(result.status, "promoted", JSON.stringify(result.refused));
  assert.deepEqual(result.promoted, ["chapters/001-one/001-a.md"]);
  assert.equal(store.commits.length, commits + 1, "one commit");
  const csId = result.changeset.id;
  assert.deepEqual([...store.commits.at(-1).paths].sort(), ["chapters/001-one/001-a.md", `editorial/changes/${csId}.json`, `editorial/sandboxes/${id}/sandbox.json`, `history/changesets/${csId}.json`].sort());

  // Only the chosen file changed in the book, and it is the sandbox's version.
  assert.equal(store.files.get("chapters/001-one/001-a.md"), store.files.get(`${prefix}chapters/001-one/001-a.md`));
  for (const [path, content] of Object.entries(before)) if (path !== "chapters/001-one/001-a.md") assert.equal(store.files.get(path), content, path);

  // The previous version is archived, the ChangeSet is applied and says where it came from.
  const archive = engine.readChangeSetArchive(store.files.get(`history/changesets/${csId}.json`));
  assert.match(archive.items[0].before, /The author's first scene\./);
  const record = engine.readChangeSet(store.files.get(`editorial/changes/${csId}.json`)).value;
  assert.equal(record.status, "applied");
  assert.equal(record.extra.sandbox, id);
  assert.deepEqual(record.items.map((item) => item.path), ["chapters/001-one/001-a.md"]);

  // The manifest records the promotion; the promoted file is no longer a difference, the others still are.
  const { manifest } = await sandbox.readSandbox(store, id);
  const promoted = manifest.history.find((entry) => entry.action === "promoted");
  assert.deepEqual(promoted.paths, ["chapters/001-one/001-a.md"]);
  assert.equal(promoted.changeSet, csId);
  assert.equal(promoted.by, "author");
  assert.equal(manifest.status, "active");
  const diff = await sandbox.sandboxDiff(store, id);
  assert.ok(!diff.some((entry) => entry.path === "chapters/001-one/001-a.md"));
  assert.ok(diff.some((entry) => entry.path === "chapters/001-one/002-b.md" && !entry.conflict));

  // Closing with the promotion: the sandbox is promoted, and read-only until restored.
  const closing = await sandbox.promoteSandboxFiles(store, id, ["chapters/001-one/002-b.md"], { now: LATER, by: "author", close: true });
  assert.equal(closing.status, "promoted");
  assert.equal((await sandbox.readSandbox(store, id)).manifest.status, "promoted");
});

test("a file the book changed since the sandbox took it is refused as a conflict, and promotable once the author rebases it", async () => {
  const store = book();
  const { id } = await sandbox.createSandbox(store, { title: "A tragic ending", now: NOW });
  await runInSandbox(store, id);
  const edited = sceneFile("001-one", "002-b", 2, "The author changed it meanwhile.");
  store.write("chapters/001-one/002-b.md", edited);
  const commits = store.commits.length;

  const refused = await sandbox.promoteSandboxFiles(store, id, ["chapters/001-one/002-b.md"], { now: LATER, by: "author" });
  assert.equal(refused.status, "refused");
  assert.deepEqual(refused.refused.map((entry) => entry.code), ["conflict"]);
  assert.match(refused.refused[0].message, /changed in the book/);
  assert.equal(store.files.get("chapters/001-one/002-b.md"), edited);
  assert.equal(store.commits.length, commits, "nothing written");

  const rebased = await sandbox.rebaseSandboxFile(store, id, "chapters/001-one/002-b.md", { now: LATER, by: "author" });
  assert.equal(rebased.rebased, true);
  assert.equal(rebased.manifest.base.get("chapters/001-one/002-b.md"), (await store.read("chapters/001-one/002-b.md")).hash);
  const entry = rebased.manifest.history.at(-1);
  assert.equal(entry.action, "rebased");
  assert.equal(entry.path, "chapters/001-one/002-b.md");
  assert.equal((await sandbox.sandboxDiff(store, id)).find((item) => item.path === "chapters/001-one/002-b.md").conflict, false);
  assert.equal((await sandbox.rebaseSandboxFile(store, id, "chapters/001-one/002-b.md", { now: LATER, by: "author" })).rebased, false, "nothing to rebase twice");
  await assert.rejects(sandbox.rebaseSandboxFile(store, id, "notes.md", { now: LATER, by: "author" }), (error) => error.code === "not_in_sandbox");

  const promoted = await sandbox.promoteSandboxFiles(store, id, ["chapters/001-one/002-b.md"], { now: LATEST, by: "author" });
  assert.equal(promoted.status, "promoted", JSON.stringify(promoted.refused));
  assert.equal(store.files.get("chapters/001-one/002-b.md"), store.files.get(`${prefixOf(id)}chapters/001-one/002-b.md`));
  const archive = engine.readChangeSetArchive(store.files.get(`history/changesets/${promoted.changeset.id}.json`));
  assert.match(archive.items[0].before, /The author changed it meanwhile\./, "the author's edit is archived, never lost");
});

test("the sandbox's own work and memory are never promoted, in the author's language; a locked decision holds a promotion", async () => {
  const store = book();
  const { id } = await sandbox.createSandbox(store, { title: "A tragic ending", now: NOW });
  const { runId } = await runInSandbox(store, id);
  const before = outside(store);
  const result = await sandbox.promoteSandboxFiles(store, id, [`editorial/runs/${runId}/run.json`, "bible/ideas.yml", "editorial/memory/archive.yml", "../book.md"], { now: LATER, by: "author", language: "it" });
  assert.equal(result.status, "refused");
  assert.deepEqual(result.refused.map((entry) => [entry.path, entry.code]), [[`editorial/runs/${runId}/run.json`, "reserved"], ["bible/ideas.yml", "reserved"], ["editorial/memory/archive.yml", "reserved"], ["../book.md", "unsafe_path"]]);
  assert.match(result.refused[0].message, /sandbox/);
  assert.match(result.refused[1].message, /memoria/);
  assert.deepEqual(outside(store), before);
  const english = await sandbox.promoteSandboxFiles(store, id, ["bible/ideas.yml"], { now: LATER, by: "author" });
  assert.match(english.refused[0].message, /memory/);
  const nothing = await sandbox.promoteSandboxFiles(store, id, ["notes.md"], { now: LATER, by: "author" });
  assert.deepEqual(nothing.refused.map((entry) => entry.code), ["no_difference"]);

  // A locked decision covers chapter 2: the sandbox may change its entry, the book does not take it.
  const locked = book({ "bible/decisions.md": LOCKED });
  const alternative = await sandbox.createSandbox(locked, { title: "Another chapter 2", now: NOW });
  const sb = sandbox.sandboxBookStore(locked, alternative.id, { now: () => NOW });
  const entry = await sb.read("outline/chapters/002.md");
  await sb.commit([{ path: "outline/chapters/002.md", content: entry.content.replace("Event 2 happens and the story turns.", "Mira drowns in the flood."), expectedHash: entry.hash }], "An alternative chapter 2");
  assert.match((await sb.read("outline/chapters/002.md")).content, /Mira drowns/);
  const held = await sandbox.promoteSandboxFiles(locked, alternative.id, ["outline/chapters/002.md"], { now: LATER, by: "author" });
  assert.equal(held.status, "refused");
  assert.ok(held.refused.some((item) => item.code === "locked_decision" && /d-001/.test(item.message)), JSON.stringify(held.refused));
  assert.ok(held.validations.some((item) => item.code === "locked_decision"));
  assert.equal(locked.files.get("outline/chapters/002.md"), entry.content);
});

test("a sandbox sees neither the other sandboxes nor its own overlay paths, and never writes into them (A77)", async () => {
  const store = book();
  const one = await sandbox.createSandbox(store, { title: "One", now: NOW });
  const two = await sandbox.createSandbox(store, { title: "Two", now: NOW });
  const sb1 = sandbox.sandboxBookStore(store, one.id, { now: () => NOW });
  const sb2 = sandbox.sandboxBookStore(store, two.id, { now: () => NOW });
  const scene = await sb1.read("chapters/001-one/001-a.md");
  await sb1.commit([
    { path: "chapters/001-one/001-a.md", content: scene.content.replace("The author's first scene.", "SB1-ONLY: Mira drowns."), expectedHash: scene.hash },
    { path: "secrets/sb1-only.md", content: "---\ntype: secret\nid: secret:sb1-only\ntitle: Only in one\n---\n\nSB1-ONLY secret.\n", expectedHash: null },
  ], "One's alternative");

  // The second sandbox reads the book, never the first one's alternative.
  assert.match((await sb2.read("chapters/001-one/001-a.md")).content, /The author's first scene\./);
  assert.equal(await sb2.read("secrets/sb1-only.md"), null);
  assert.equal(await sb2.read(`editorial/sandboxes/${one.id}/files/secrets/sb1-only.md`), null);
  assert.equal(await sb2.read(`editorial/sandboxes/${one.id}/sandbox.json`), null);
  const many = await sb2.readMany(["chapters/001-one/001-a.md", "secrets/sb1-only.md", `editorial/sandboxes/${one.id}/files/chapters/001-one/001-a.md`]);
  assert.deepEqual(many.map((file) => file.path), ["chapters/001-one/001-a.md"]);
  assert.match(many[0].content, /The author's first scene\./);
  const listed2 = await sb2.list();
  assert.ok(!listed2.some((entry) => entry.path.startsWith("editorial/sandboxes/")));
  assert.ok(!listed2.some((entry) => entry.path === "secrets/sb1-only.md"));
  assert.ok(!JSON.stringify(listed2).includes("SB1-ONLY"));

  // The first one sees its own alternative under the book's paths only, with the hashes of what it reads.
  const listed1 = await sb1.list();
  assert.ok(listed1.some((entry) => entry.path === "secrets/sb1-only.md"));
  assert.ok(!listed1.some((entry) => entry.path.startsWith("editorial/sandboxes/")));
  assert.equal(listed1.find((entry) => entry.path === "chapters/001-one/001-a.md").hash, (await sb1.read("chapters/001-one/001-a.md")).hash);
  assert.equal(await store.read("secrets/sb1-only.md"), null, "the book never sees it");

  // The narrative network is the sandbox's own too: a thread added in one is in neither the other nor the book.
  const flood = engine.newNarrativeThread({ title: "The flood that takes Mira", kind: "danger" }, (await engine.loadGraphSources(sb1)).threads.value.threads);
  await sb1.commit(engine.applyGraphDelta({ threads: await sb1.read("bible/threads.md"), arcs: null, causality: null, knowledge: null }, { addThreads: [flood] }, NOW), "A thread of the alternative");
  const titles = async (source) => (await engine.loadGraphSources(source)).threads.value.threads.map((thread) => thread.title);
  assert.ok((await titles(sb1)).includes("The flood that takes Mira"));
  assert.ok(!(await titles(sb2)).includes("The flood that takes Mira"));
  assert.ok(!(await titles(store)).includes("The flood that takes Mira"));
  assert.ok(!store.files.has("bible/threads.md"));

  // No sandbox writes into the sandboxes; a stale expected hash is a conflict, as in any store.
  await assert.rejects(sb2.commit([{ path: `editorial/sandboxes/${one.id}/files/x.md`, content: "x", expectedHash: null }], "x"), (error) => error.code === "reserved_path");
  await assert.rejects(sb2.commit([{ path: `editorial/sandboxes/${two.id}/sandbox.json`, content: "{}", expectedHash: undefined }], "x"), (error) => error.code === "reserved_path");
  await assert.rejects(sb1.commit([{ path: "chapters/001-one/001-a.md", content: "x", expectedHash: scene.hash }], "stale"), (error) => error.name === "BookConflictError");
  await assert.rejects(sb1.commit([{ path: "chapters/001-one/002-b.md", content: "x", expectedHash: "0".repeat(64) }], "stale"), (error) => error.name === "BookConflictError");
  await assert.rejects(sb1.commit([{ path: "../escape.md", content: "x", expectedHash: null }], "unsafe"), (error) => error.code === "unsafe_path");
});

test("duplicate keeps the overlay and names its parent; cleanup needs a confirmation, then removes the sandbox and nothing else", async () => {
  const store = book();
  const one = await sandbox.createSandbox(store, { title: "One", description: "The flood", now: NOW });
  const sb1 = sandbox.sandboxBookStore(store, one.id, { now: () => NOW });
  const scene = await sb1.read("chapters/001-one/001-a.md");
  await sb1.commit([{ path: "chapters/001-one/001-a.md", content: scene.content.replace("The author's first scene.", "SB1: Mira drowns."), expectedHash: scene.hash }], "One's alternative");
  const original = (await sandbox.readSandbox(store, one.id)).manifest;

  const copy = await sandbox.duplicateSandbox(store, one.id, { now: LATER, by: "author" });
  assert.notEqual(copy.id, one.id);
  assert.equal(copy.parent, one.id);
  assert.equal(copy.status, "active");
  assert.equal(copy.description, "The flood");
  assert.match(copy.title, /One/);
  assert.deepEqual([...copy.base], [...original.base]);
  assert.deepEqual(copy.history.map((entry) => [entry.action, entry.from]), [["duplicated", one.id]]);
  const sbCopy = sandbox.sandboxBookStore(store, copy.id, { now: () => LATER });
  assert.match((await sbCopy.read("chapters/001-one/001-a.md")).content, /SB1: Mira drowns\./);
  const inCopy = await sbCopy.read("chapters/001-one/001-a.md");
  await sbCopy.commit([{ path: "chapters/001-one/001-a.md", content: inCopy.content.replace("SB1", "COPY"), expectedHash: inCopy.hash }], "The copy goes its way");
  assert.match((await sb1.read("chapters/001-one/001-a.md")).content, /SB1: Mira drowns\./, "the original is untouched");
  assert.deepEqual((await sandbox.listSandboxes(store)).map((entry) => entry.id), [one.id, copy.id]);

  const before = Object.fromEntries(Object.entries(store.toObject()).filter(([path]) => !path.startsWith(`editorial/sandboxes/${copy.id}/`)));
  await assert.rejects(sandbox.cleanupSandbox(store, copy.id, {}), (error) => error.code === "confirm_required" && /confirm/i.test(error.message));
  assert.ok(store.files.has(sandbox.sandboxManifestPath(copy.id)), "nothing deleted without the confirmation");
  const removed = await sandbox.cleanupSandbox(store, copy.id, { confirm: true });
  assert.ok(removed.deleted.includes(`editorial/sandboxes/${copy.id}/sandbox.json`));
  assert.ok(removed.deleted.includes(`editorial/sandboxes/${copy.id}/files/chapters/001-one/001-a.md`));
  assert.ok(![...store.files.keys()].some((path) => path.startsWith(`editorial/sandboxes/${copy.id}/`)));
  assert.deepEqual(store.toObject(), before, "nothing else is deleted");
  assert.equal(await sandbox.readSandbox(store, copy.id), null);
  assert.deepEqual((await sandbox.listSandboxes(store)).map((entry) => entry.id), [one.id]);
  await assert.rejects(sandbox.cleanupSandbox(store, copy.id, { confirm: true }), (error) => error.code === "not_found");
});

test("archive, restore and discard: a sandbox set aside keeps its files and is read-only until restored", async () => {
  const store = book();
  const a = await sandbox.createSandbox(store, { title: "A", now: NOW });
  const b = await sandbox.createSandbox(store, { title: "B", now: LATER, createdBy: "mcp", scope: { refs: ["chapter:1"], label: "Chapter 1" } });
  const listed = await sandbox.listSandboxes(store);
  assert.deepEqual(listed.map((entry) => [entry.id, entry.manifest.status, entry.problems.length]), [[a.id, "active", 0], [b.id, "active", 0]]);
  assert.equal(listed[1].manifest.createdBy, "mcp");

  const sbA = sandbox.sandboxBookStore(store, a.id, { now: () => NOW, language: "it" });
  const notes = await sbA.read("notes.md");
  const plot = await sbA.read("plot.md");
  await sbA.commit([{ path: "plot.md", content: `${plot.content}\nAn alternative plot.\n`, expectedHash: plot.hash }], "An alternative plot");
  assert.equal(notes, null);
  const archived = await sandbox.archiveSandbox(store, a.id, { now: LATER, by: "author" });
  assert.equal(archived.status, "archived");
  assert.match((await sbA.read("plot.md")).content, /An alternative plot/, "reading still works");
  const current = await sbA.read("plot.md");
  await assert.rejects(sbA.commit([{ path: "plot.md", content: "x", expectedHash: current.hash }], "x"), (error) => error.code === "not_active" && /ripristin/i.test(error.message));
  await assert.rejects(sandbox.promoteSandboxFiles(store, a.id, ["plot.md"], { now: LATER, by: "author" }), (error) => error.code === "not_active");
  const restored = await sandbox.restoreSandbox(store, a.id, { now: LATER, by: "author" });
  assert.equal(restored.status, "active");
  await sbA.commit([{ path: "plot.md", content: `${current.content}More.\n`, expectedHash: current.hash }], "More");
  const discarded = await sandbox.discardSandbox(store, a.id, { now: LATEST, by: "author" });
  assert.equal(discarded.status, "discarded");
  assert.ok(store.files.has(`${prefixOf(a.id)}plot.md`), "a discarded alternative keeps its files");
  assert.deepEqual(discarded.history.map((entry) => entry.action), ["created", "archived", "restored", "discarded"]);
  assert.equal(discarded.history[1].from, "active");
  assert.equal((await sandbox.restoreSandbox(store, a.id, { now: LATEST, by: "author" })).status, "active", "a discarded alternative can be recovered");

  await assert.rejects(sandbox.createSandbox(store, { title: "  ", now: NOW }), (error) => error.code === "invalid");
  await assert.rejects(sandbox.createSandbox(store, { title: "x".repeat(sandbox.SANDBOX_TITLE_MAX_CHARS + 1), now: NOW }), (error) => error.code === "invalid");
  await assert.rejects(sandbox.createSandbox(store, { title: "Bad scope", scope: { refs: ["not a ref"] }, now: NOW, language: "it" }), (error) => error.code === "invalid" && /riferiment/i.test(error.message));
  await assert.rejects(sandbox.createSandbox(store, { title: "Taken", id: a.id, now: NOW }), (error) => error.code === "exists");
  await assert.rejects(sandbox.readSandbox(store, "../x"), (error) => error.code === "invalid");
  await assert.rejects(sandbox.sandboxBookStore(store, "sb-nosuchsandbox").read("book.md"), (error) => error.code === "not_found");
});

test("the usage of a sandbox sums its own runs: unknown stays unknown, two currencies are never summed, inherited runs are not counted again", async () => {
  const store = book();
  const { id } = await sandbox.createSandbox(store, { title: "A tragic ending", now: NOW });
  const { state, runId } = await runInSandbox(store, id);
  const usage = await sandbox.sandboxUsage(store, id);
  assert.deepEqual(usage.runs.map((entry) => [entry.runId, entry.inherited]), [[runId, false]]);
  assert.equal(usage.total.runs, 1);
  assert.equal(usage.total.calls, state.usage.calls);
  assert.equal(usage.total.outputTokens, state.usage.outputTokens);
  assert.equal(usage.total.cost, state.usage.cost);

  const sb = sandbox.sandboxBookStore(store, id, { now: () => LATER });
  const fakeRun = (runIdOf, figures) => `${JSON.stringify({ type: "editorial-run", config: { schemaVersion: 1, runId: runIdOf, preset: "synopsis", createdAt: LATER.toISOString() }, status: "completed_proposed", round: 1, steps: [], candidates: [], rounds: [], research: [], usage: figures, open: [], version: 1, updatedAt: LATER.toISOString() }, null, 2)}\n`;
  await sb.commit([
    { path: "editorial/runs/run-aaaaaaaaaaaa/run.json", content: fakeRun("run-aaaaaaaaaaaa", { calls: 2, inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, cost: 0.5, currency: "USD", ms: 100 }), expectedHash: null },
    { path: "editorial/runs/run-bbbbbbbbbbbb/run.json", content: fakeRun("run-bbbbbbbbbbbb", { calls: 1, inputTokens: null, cachedInputTokens: 0, outputTokens: 3, cost: 0.2, currency: "EUR", ms: 50 }), expectedHash: null },
  ], "Two more runs");
  const mixed = await sandbox.sandboxUsage(store, id);
  assert.equal(mixed.total.runs, 3);
  assert.equal(mixed.total.calls, state.usage.calls + 3);
  assert.equal(mixed.total.inputTokens, null, "an unknown figure stays unknown");
  assert.equal(mixed.total.outputTokens, state.usage.outputTokens + 8);
  assert.equal(mixed.total.cost, null, "USD and EUR are never summed");

  // A copy made later lists the runs it was copied with, and does not count them as its own.
  const copy = await sandbox.duplicateSandbox(store, id, { now: LATEST, by: "author" });
  const inherited = await sandbox.sandboxUsage(store, copy.id);
  assert.equal(inherited.runs.length, 3);
  assert.ok(inherited.runs.every((entry) => entry.inherited));
  assert.equal(inherited.total.runs, 0);
  assert.equal(inherited.total.calls, 0);

  // A run whose state cannot be read makes the total unknown, never zero.
  store.write(`${prefixOf(id)}editorial/runs/run-aaaaaaaaaaaa/run.json`, "{ broken");
  const broken = await sandbox.sandboxUsage(store, id);
  assert.ok(broken.runs.some((entry) => entry.runId === "run-aaaaaaaaaaaa" && entry.usage === null && entry.problem));
  assert.equal(broken.total.calls, null);
  assert.equal(broken.total.cost, null);
});

test("an idea of the sandbox goes into the book's memory only by explicit choice, with its provenance and never with the sandbox's decision", async () => {
  const store = book();
  const { id } = await sandbox.createSandbox(store, { title: "A tragic ending", now: NOW });
  const ai = createFakeAutopilotAi({ answer: (request) => (request.json?.name === "editorial_ideas" ? { ideas: [{ title: `Idea of ${request.label}`, idea: `Flood the harbour because of ${request.label}.`, why: "Tension.", impact: "Chapter 1." }] } : undefined) });
  const { sb, runId } = await runInSandbox(store, id, { participants: { provocateurs: ["devils-advocate", "cliche-hunter"], sentinels: [], readers: [], auditors: [], weaver: false } }, ai);
  const sandboxJournal = (await sb.read("bible/ideas.yml")).content;
  const ideas = engine.parseIdeasJournal(sandboxJournal).entries.filter((entry) => entry.run === runId).flatMap((entry) => entry.ideas);
  assert.ok(ideas.length >= 2, "two ideas in the sandbox's memory");
  const chosen = ideas.find((idea) => engine.ideaStatusOf(idea) === "accepted");
  assert.ok(chosen, "the sandbox's Director accepted one");
  const other = ideas.find((idea) => idea.id !== chosen.id);

  const result = await sandbox.importSandboxIdeas(store, id, [chosen.id, BOOK_IDEA, "idea-missing"], { now: LATER, by: "author" });
  assert.deepEqual(result.imported, [chosen.id]);
  assert.deepEqual(result.refused.map((entry) => [entry.id, entry.code]), [[BOOK_IDEA, "already_in_book"], ["idea-missing", "not_found"]]);
  const journal = engine.parseIdeasJournal(store.files.get("bible/ideas.yml"));
  const all = journal.entries.flatMap((entry) => entry.ideas);
  const copy = all.find((idea) => idea.id === chosen.id);
  assert.ok(copy, "the chosen idea is in the book's memory");
  assert.equal(copy.extra.imported_from, `sandbox:${id}`);
  assert.equal(copy.title, chosen.title);
  assert.equal(engine.ideaStatusOf(copy), "proposed", "the sandbox's decision is not the book's");
  assert.equal(copy.decision, undefined);
  assert.ok(!all.some((idea) => idea.id === other.id), "never the others");
  assert.ok(all.some((idea) => idea.id === BOOK_IDEA), "the book's own memory is kept");
  const entry = journal.entries.find((item) => item.ideas.some((idea) => idea.id === chosen.id));
  assert.equal(entry.run, undefined, "the book names no run it does not have");
  assert.equal(entry.extra.imported_from, `sandbox:${id}`);
  assert.equal((await sb.read("bible/ideas.yml")).content, sandboxJournal, "the sandbox's memory is unchanged");
  assert.deepEqual(result.manifest.history.at(-1).ideas, [chosen.id]);
  assert.equal(result.manifest.history.at(-1).action, "imported-ideas");
  const again = await sandbox.importSandboxIdeas(store, id, [chosen.id], { now: LATEST, by: "author", language: "it" });
  assert.deepEqual(again.imported, []);
  assert.match(again.refused[0].message, /già/);

  // The book's memory that cannot be read is never written over.
  store.write("bible/ideas.yml", "entries: [unclosed");
  await assert.rejects(sandbox.importSandboxIdeas(store, id, [other.id], { now: LATEST, by: "author" }), (error) => error.code === "unreadable");
  assert.equal(store.files.get("bible/ideas.yml"), "entries: [unclosed");
});

test("the history keeps its limit: the oldest acts go, and how many went is counted, never dropped in silence", () => {
  const history = Array.from({ length: sandbox.SANDBOX_HISTORY_MAX_ENTRIES }, (_, index) => ({ action: "rebased", at: NOW.toISOString(), path: `notes-${index}.md` }));
  const manifest = sandbox.readSandboxManifest(JSON.stringify({ type: "editorial-sandbox", schemaVersion: 1, id: "sb-abcdef123456", title: "Long", status: "active", createdAt: NOW.toISOString(), createdBy: "author", base: {}, deleted: [], history })).value;
  const next = sandbox.withSandboxHistory(manifest, { action: "archived", at: LATER.toISOString(), by: "author" });
  assert.equal(next.history.length, sandbox.SANDBOX_HISTORY_MAX_ENTRIES);
  assert.equal(next.history[0].path, "notes-1.md");
  assert.equal(next.history.at(-1).action, "archived");
  assert.equal(next.historyTrimmed, 1);
  const again = sandbox.readSandboxManifest(sandbox.serializeSandboxManifest(sandbox.withSandboxHistory(next, { action: "restored", at: LATEST.toISOString(), by: "author" })));
  assert.deepEqual(again.problems, []);
  assert.equal(again.value.historyTrimmed, 2);
});

test("an unreadable sandbox.json is refused, never read as an empty sandbox; the keys it does not know are kept", async () => {
  const store = book();
  const { id } = await sandbox.createSandbox(store, { title: "Fragile", now: NOW });
  const path = sandbox.sandboxManifestPath(id);
  const valid = store.files.get(path);
  const data = JSON.parse(valid);
  assert.equal(data.type, "editorial-sandbox");
  assert.equal(data.schemaVersion, 1);

  // Keys of a later version, in the manifest and in its history, survive a write.
  store.write(path, JSON.stringify({ ...data, future: { a: 1 }, history: data.history.map((entry) => ({ ...entry, note: "kept" })) }, null, 2));
  await sandbox.archiveSandbox(store, id, { now: LATER, by: "author" });
  const kept = JSON.parse(store.files.get(path));
  assert.deepEqual(kept.future, { a: 1 });
  assert.equal(kept.history[0].note, "kept");
  assert.equal(kept.status, "archived");

  for (const broken of ["{ not json", JSON.stringify({ ...data, base: [1, 2] }), JSON.stringify({ ...data, schemaVersion: 2 }), JSON.stringify({ ...data, status: "lost" }), JSON.stringify({ ...data, id: "sb-another0000" })]) {
    store.write(path, broken);
    assert.ok(sandbox.readSandboxManifest(broken, path).problems.length > 0, broken);
    await assert.rejects(sandbox.readSandbox(store, id), (error) => error.code === "unreadable", broken);
    const sb = sandbox.sandboxBookStore(store, id);
    await assert.rejects(sb.read("book.md"), (error) => error.code === "unreadable");
    await assert.rejects(sb.list(), (error) => error.code === "unreadable");
    await assert.rejects(sb.commit([{ path: "notes.md", content: "x", expectedHash: null }], "x"), (error) => error.code === "unreadable");
    await assert.rejects(sandbox.sandboxDiff(store, id), (error) => error.code === "unreadable");
    await assert.rejects(sandbox.archiveSandbox(store, id, { now: LATER, by: "author" }), (error) => error.code === "unreadable");
    const listing = (await sandbox.listSandboxes(store)).find((entry) => entry.id === id);
    assert.ok(listing.problems.length > 0, "listed as unreadable, not as an empty sandbox");
    assert.equal(store.files.get(path), broken, "never written over");
  }
  // Files left without a manifest are listed, not hidden; an explicit cleanup removes a broken sandbox.
  store.write(`${prefixOf(id)}notes.md`, "Left behind.\n");
  store.write(path, null);
  const orphan = (await sandbox.listSandboxes(store)).find((entry) => entry.id === id);
  assert.equal(orphan.manifest, null);
  assert.ok(orphan.problems.length > 0);
  store.write(path, "{ not json");
  const removed = await sandbox.cleanupSandbox(store, id, { confirm: true });
  assert.deepEqual(removed.deleted.sort(), [`${prefixOf(id)}notes.md`, path].sort());
  assert.deepEqual(await sandbox.listSandboxes(store), []);
});
