import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// Consolidation per level and per unit (mandate 2 §2, §5.2, B03, D15): the records live in `editorial/consolidation/<level>.yml`, only
// `consolidated` and `reopened` are stored (with the fingerprint, the dependencies and the baseline), every other state is derived; reopening
// never touches the freeze, the locks, the scripts, the drafts or the prose; what depends on a unit that changed is said stale, never regenerated.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const LATER = new Date("2026-12-02T11:00:00.000Z");
const DESIGN = "editorial/consolidation/design.yml";

const {
  CONSOLIDATION_LEVELS,
  consolidationLedgerPath,
  readConsolidationLedger,
  serializeConsolidationLedger,
  designUnits,
  designUnitRef,
  consolidateUnits,
  reopenUnits,
  loadConsolidationLedger,
  unitConsolidationState,
  consolidationRecord,
  synopsisConsolidationOf,
  ConsolidationError,
} = engine;

const entry = (number, fields = {}) => engine.serializeOutlineChapter({ number, title: `Chapter ${number}`, body: `What happens in chapter ${number}.`, ...fields });

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles(),
    "outline/book.md": engine.serializeOutlineBook({ title: "Glass", body: "A harbour built on glass." }),
    "outline/chapters/001.md": entry(1, { frontmatter: { uid: "ch-aaaaaaaaaaaa" } }),
    "outline/chapters/002.md": entry(2, { frontmatter: { uid: "ch-bbbbbbbbbbbb" } }),
    "outline/chapters/003.md": entry(3),
    "outline/chapters/004.md": engine.serializeOutlineChapter({ number: 4 }),
    "bible/decisions.md": "---\ntype: bible-decisions\ndecisions:\n  - id: d-001\n    date: 2026-11-30\n    decision: Elio never dies.\n    reason: The author wants it.\n    by: author\n    status: locked\n    chapters: [2]\n    avoid: [Elio dies]\n---\n",
    "chapters/002-two/chapter.md": "---\ntype: chapter\nid: chapter:002-two\nnumber: 2\ntitle: Two\nuid: ch-bbbbbbbbbbbb\nfrozen:\n  at: 2026-11-30T10:00:00.000Z\n  by: author\n  chapter: 0123456789abcdef\n  scenes: {}\n---\n\n# Two\n",
    "chapters/002-two/001-scene.md": "---\ntype: paragraph\nid: paragraph:002-two:001-scene\nnumber: 1\ntitle: Scene\n---\n\nThe prose of chapter two.\n",
    "scripts/002-two/001-scene.md": "---\ntype: script\nid: script:002-two:001-scene\n---\n\n{scene}\n[event] Elio walks in.\n",
    "drafts/002-two/001-scene.md": "---\ntype: paragraph-draft\nid: draft:paragraph:002-two:001-scene\n---\n\nThe author's draft.\n",
    ...extra,
  });
}

async function outlineOf(store) {
  const paths = (await store.list()).map((file) => file.path).filter((path) => path.startsWith("outline/"));
  return engine.parseOutline(await store.readMany(paths));
}

async function units(store) {
  return designUnits(await outlineOf(store));
}

const unit = (list, number) => list.find((item) => item.chapter === number);

test("the design units are the description and every Synopsis entry, each named by its stable uid when it has one", async () => {
  assert.deepEqual([...CONSOLIDATION_LEVELS], ["design", "scripting", "writing"]);
  assert.equal(consolidationLedgerPath("design"), DESIGN);
  const list = await units(book());
  assert.deepEqual(list.map((item) => item.ref), ["outline:book", "chapter:ch-aaaaaaaaaaaa", "chapter:ch-bbbbbbbbbbbb", "chapter:3", "chapter:4"]);
  const outline = await outlineOf(book());
  assert.equal(designUnitRef(outline.chapters[2]), "chapter:3", "an entry written before uids existed is named by its number (legacy)");
  assert.equal(unit(list, 1).fingerprint, outline.chapters[0].contentDigest, "the fingerprint of an entry is its outline digest");
  assert.equal(unit(list, 4).empty, true, "an entry with nothing in it is still to design");
  assert.equal(unit(list, 1).empty, false);
});

test("consolidating selected entries writes one commit with the records and their baselines, and leaves the entries untouched", async () => {
  const store = book();
  const before = new Map(store.files);
  const list = await units(store);
  const result = await consolidateUnits(store, { level: "design", units: list.filter((item) => [1, 2, 3, 4].includes(item.chapter)), now: NOW });
  assert.deepEqual(result.outcomes.map((item) => [item.ref, item.outcome, item.reason ?? null]), [
    ["chapter:ch-aaaaaaaaaaaa", "consolidated", null],
    ["chapter:ch-bbbbbbbbbbbb", "consolidated", null],
    ["chapter:3", "consolidated", null],
    ["chapter:4", "skipped", "empty"],
  ]);
  assert.equal(store.commits.length, 1, "one commit for the whole selection");
  for (const [path, content] of before) assert.equal(store.files.get(path), content, `${path} is untouched: a pending draft of the entry stays valid`);
  const ledger = readConsolidationLedger(store.files.get(DESIGN), "design");
  assert.deepEqual(ledger.problems, []);
  const record = consolidationRecord(ledger.value, "chapter:ch-bbbbbbbbbbbb");
  assert.equal(record.status, "consolidated");
  assert.equal(record.fingerprint, unit(list, 2).fingerprint);
  assert.equal(record.by, "author");
  assert.equal(record.via, "batch", "a selection is a batch");
  assert.equal(record.at, NOW.toISOString());
  assert.ok(record.baseline?.path.startsWith("editorial/consolidation/baselines/design/"));
  assert.equal(store.files.get(record.baseline.path), before.get("outline/chapters/002.md"), "the baseline is the entry as it was consolidated");
  assert.equal(record.baseline.fingerprint, record.fingerprint);

  const again = await consolidateUnits(store, { level: "design", units: await units(store).then((all) => all.filter((item) => item.chapter === 1)), now: LATER });
  assert.deepEqual(again.outcomes.map((item) => [item.outcome, item.reason]), [["skipped", "already"]]);
  assert.equal(store.commits.length, 1, "nothing to write: no commit");
});

test("reopening selected chapters keeps the baseline and never touches locks, the freeze, scripts, drafts or prose", async () => {
  const store = book();
  await consolidateUnits(store, { level: "design", units: (await units(store)).filter((item) => item.chapter), now: NOW });
  const before = new Map(store.files);
  const result = await reopenUnits(store, { level: "design", refs: ["chapter:ch-bbbbbbbbbbbb", "chapter:3", "chapter:9"], note: "Rethink the middle.", now: LATER });
  assert.deepEqual(result.outcomes.map((item) => [item.ref, item.outcome, item.reason ?? null]), [
    ["chapter:ch-bbbbbbbbbbbb", "reopened", null],
    ["chapter:3", "reopened", null],
    ["chapter:9", "skipped", "not-consolidated"],
  ]);
  const changed = [...store.files.keys()].filter((path) => store.files.get(path) !== before.get(path));
  assert.deepEqual(changed, [DESIGN], "only the ledger changes");
  for (const path of ["bible/decisions.md", "chapters/002-two/chapter.md", "chapters/002-two/001-scene.md", "scripts/002-two/001-scene.md", "drafts/002-two/001-scene.md"]) {
    assert.equal(store.files.get(path), before.get(path), `${path} is byte-identical`);
  }
  const ledger = readConsolidationLedger(store.files.get(DESIGN), "design").value;
  const record = consolidationRecord(ledger, "chapter:ch-bbbbbbbbbbbb");
  assert.equal(record.status, "reopened");
  assert.equal(record.note, "Rethink the middle.");
  assert.ok(record.baseline && store.files.get(record.baseline.path), "the last consolidated version stays as the baseline");
  assert.equal(record.history.at(-1).status, "reopened");
  assert.equal(record.history.at(-2).status, "consolidated");
  assert.equal(consolidationRecord(ledger, "chapter:ch-aaaaaaaaaaaa").status, "consolidated", "the chapters not selected stay as they were");
});

test("the derived states: to design, in design, in review, awaiting a decision, consolidated, reopened, and the flags beside them", async () => {
  const store = book();
  let list = await units(store);
  let { ledger } = await loadConsolidationLedger(store, "design");
  assert.equal(unitConsolidationState(unit(list, 4), ledger).phase, "todo");
  assert.equal(unitConsolidationState(unit(list, 1), ledger).phase, "working");
  assert.equal(unitConsolidationState(unit(list, 1), ledger, { activity: { review: true } }).phase, "review");
  assert.equal(unitConsolidationState(unit(list, 1), ledger, { activity: { review: true, decision: true } }).phase, "decision");

  await consolidateUnits(store, { level: "design", units: list.filter((item) => item.chapter === 1 || item.chapter === 2), now: NOW });
  await reopenUnits(store, { level: "design", refs: ["chapter:ch-bbbbbbbbbbbb"], now: LATER });
  ({ ledger } = await loadConsolidationLedger(store, "design"));
  const one = unitConsolidationState(unit(list, 1), ledger, { activity: { decision: true } });
  assert.equal(one.phase, "consolidated", "a proposal waiting does not unconsolidate the active version");
  assert.equal(one.flags.proposal, true);
  assert.equal(unitConsolidationState(unit(list, 2), ledger).phase, "reopened");
  assert.equal(unitConsolidationState(unit(list, 2), ledger, { activity: { decision: true } }).phase, "decision");
  assert.equal(unitConsolidationState(unit(list, 2), ledger, { activity: { decision: true } }).flags.reopened, true);

  // A consolidated entry changed by hand (or by a tool) since: still consolidated, said modified.
  await store.commit([{ path: "outline/chapters/001.md", content: entry(1, { body: "Something else.", frontmatter: { uid: "ch-aaaaaaaaaaaa" } }) }], "edit");
  list = await units(store);
  const modified = unitConsolidationState(unit(list, 1), ledger);
  assert.equal(modified.phase, "consolidated");
  assert.equal(modified.flags.modified, true);
});

test("reconsolidating a changed upstream unit marks the downstream records stale, and a reopened upstream is said, without touching them", async () => {
  const store = book();
  const design = await units(store);
  await consolidateUnits(store, { level: "design", units: design.filter((item) => item.chapter === 2), now: NOW });
  // A Writing unit of chapter 2 that depends on its design (what Scripting and Writing build in their environments).
  const writing = { level: "writing", ref: "chapter:ch-bbbbbbbbbbbb", label: "Chapter 2", fingerprint: "1111111111111111", empty: false, path: "chapters/002-two/chapter.md", dependencies: [{ level: "design", ref: "chapter:ch-bbbbbbbbbbbb", fingerprint: unit(design, 2).fingerprint }] };
  const written = await consolidateUnits(store, { level: "writing", units: [writing], now: NOW });
  assert.equal(written.outcomes[0].outcome, "consolidated");
  const writingLedger = () => loadConsolidationLedger(store, "writing").then((loaded) => loaded.ledger);
  const designLedger = () => loadConsolidationLedger(store, "design").then((loaded) => loaded.ledger);
  assert.deepEqual(unitConsolidationState(writing, await writingLedger(), { upstream: { design: await designLedger() } }).flags.stale, []);

  await reopenUnits(store, { level: "design", refs: ["chapter:ch-bbbbbbbbbbbb"], now: LATER });
  const reopened = unitConsolidationState(writing, await writingLedger(), { upstream: { design: await designLedger() } });
  assert.deepEqual(reopened.flags.upstreamReopened, ["chapter:ch-bbbbbbbbbbbb"]);
  assert.equal(reopened.phase, "consolidated", "the prose stays consolidated: reopening the design deletes nothing");

  // The author edits the entry and consolidates it again: the writing record still names the old fingerprint.
  await store.commit([{ path: "outline/chapters/002.md", content: entry(2, { body: "A new middle.", frontmatter: { uid: "ch-bbbbbbbbbbbb" } }) }], "edit");
  const changed = await units(store);
  const again = await consolidateUnits(store, { level: "design", units: changed.filter((item) => item.chapter === 2), now: LATER });
  assert.equal(again.outcomes[0].outcome, "reconsolidated");
  const current = { ...writing, dependencies: [{ level: "design", ref: "chapter:ch-bbbbbbbbbbbb", fingerprint: unit(changed, 2).fingerprint }] };
  const stale = unitConsolidationState(current, await writingLedger(), { upstream: { design: await designLedger() } });
  assert.deepEqual(stale.flags.stale.map((dependency) => dependency.ref), ["chapter:ch-bbbbbbbbbbbb"]);
  assert.deepEqual(stale.flags.upstreamReopened, []);
  assert.equal(store.files.get("chapters/002-two/chapter.md").includes("frozen:"), true, "nothing downstream was regenerated or unfrozen");
  const record = consolidationRecord(await designLedger(), "chapter:ch-bbbbbbbbbbbb");
  assert.equal(record.fingerprint, unit(changed, 2).fingerprint);
  assert.equal(store.files.get(record.baseline.path), store.files.get("outline/chapters/002.md"), "the baseline is the version consolidated last");
  assert.ok(record.history.length >= 3);
});

test("an unreadable ledger is never overwritten: consolidating and reopening refuse, and nothing is written", async () => {
  const store = book({ [DESIGN]: "records: [\n  - ref: chapter:1\n  status: [" });
  const before = new Map(store.files);
  const selection = (await units(store)).filter((item) => item.chapter === 1);
  await assert.rejects(() => consolidateUnits(store, { level: "design", units: selection, now: NOW }), (error) => error instanceof ConsolidationError && error.code === "unreadable_ledger");
  await assert.rejects(() => reopenUnits(store, { level: "design", refs: ["chapter:1"], now: NOW }), (error) => error instanceof ConsolidationError && error.code === "unreadable_ledger");
  assert.deepEqual(store.commits, []);
  assert.deepEqual(new Map(store.files), before);
});

test("the ledger keeps the keys it does not know, and its records survive a round trip", () => {
  const raw = "version: 1\nlevel: design\nowner_note: keep me\nrecords:\n  - ref: chapter:3\n    status: consolidated\n    fingerprint: 0123456789abcdef\n    at: 2026-12-02T10:00:00.000Z\n    by: author\n    via: manual\n    revision: 1\n    custom: kept\n  - ref: nonsense\n    status: whatever\n";
  const read = readConsolidationLedger(raw, "design");
  assert.equal(read.unreadable, false);
  assert.equal(read.value.records.length, 1);
  assert.equal(read.problems.length, 1, "a record that is not one is said");
  const written = serializeConsolidationLedger(read.value);
  assert.match(written, /owner_note: keep me/);
  assert.match(written, /custom: kept/);
  assert.deepEqual(readConsolidationLedger(written, "design").value.records, read.value.records);
});

test("D15: consolidating every Synopsis entry with the fingerprints of the plan satisfies the autopilot's synopsis-consolidated gate", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const ai = createFakeAutopilotAi();
  const session = new engine.AutopilotSession({ bookId: "book", store, ai, host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
  await session.start({ brief: { idea: "A harbour built on glass.", wordsPerScene: 150 }, options: { readers: false, readersOnPlan: false, specialists: false, review: { quality: { version: 1, chapter: { directorMinimum: 1 }, book: { directorMinimum: 1 } } } } });
  await session.waitForIdle();
  const read = () => engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  let state = read();
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author");
  const writes = () => ai.calls.filter((call) => call.label.startsWith("autopilot:write:")).length;

  // Only one entry consolidated: the gate still waits, and a Resume is not an acknowledgement.
  const list = await units(store);
  await consolidateUnits(store, { level: "design", units: list.filter((item) => item.chapter === 1), now: NOW });
  assert.equal(synopsisConsolidationOf(await outlineOf(store), (await loadConsolidationLedger(store, "design")).ledger).chapters.size, 1);
  await session.start();
  await session.waitForIdle();
  state = read();
  assert.equal(state.planning.gates["synopsis-consolidated"].status, "waiting-author");

  // Every entry consolidated with the fingerprint the plan followed: the next start crosses the Synopsis gate, in the author's name, and stops at the plan's.
  await consolidateUnits(store, { level: "design", units: (await units(store)).filter((item) => item.chapter), now: NOW });
  await session.start();
  await session.waitForIdle();
  state = read();
  const gate = state.planning.gates["synopsis-consolidated"];
  assert.equal(gate.status, "acknowledged");
  assert.equal(gate.acknowledgement.by, "author");
  assert.match(gate.acknowledgement.note, /consolidat/i);
  assert.equal(state.planning.gates["plan-approved"].status, "waiting-author", "the plan gate is its own act");
  assert.equal(writes(), 0, "no prose before the plan gate");
});

test("D15: an entry changed after it was consolidated does not satisfy the gate", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const session = new engine.AutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "server", hostLabel: "test", retryDelayMs: 0, now: () => NOW });
  await session.start({ brief: { idea: "A harbour built on glass.", wordsPerScene: 150 }, options: { readers: false, readersOnPlan: false, specialists: false } });
  await session.waitForIdle();
  await consolidateUnits(store, { level: "design", units: (await units(store)).filter((item) => item.chapter), now: NOW });
  const path = "outline/chapters/001.md";
  await store.commit([{ path, content: store.files.get(path).replace("Event 1 happens", "Something else happens") }], "edit");
  assert.equal(synopsisConsolidationOf(await outlineOf(store), (await loadConsolidationLedger(store, "design")).ledger).chapters.size, 0, "a consolidation that is not current counts for nothing");
  await session.start();
  await session.waitForIdle();
  const state = engine.parseAutopilotState(store.files.get("autopilot/state.json"));
  assert.notEqual(state.planning?.gates?.["synopsis-consolidated"]?.status, "acknowledged");
});

test("D16: a NEW Synopsis entry for a written chapter takes that chapter's uid (one identity), never one an entry already holds", async () => {
  const outline = await outlineOf(book());
  // Written chapters 2 (uid b, held by entry 2), 5 (uid e, no entry yet) and 6 (no uid).
  const uidFor = engine.newEntryUids([{ number: 2, uid: "ch-bbbbbbbbbbbb" }, { number: 5, uid: "ch-eeeeeeeeeeee" }, { number: 6 }], outline.chapters);
  assert.equal(uidFor(5), "ch-eeeeeeeeeeee", "the entry of written chapter 5 is chapter 5 in Design too");
  assert.notEqual(uidFor(2), "ch-bbbbbbbbbbbb", "entry 2 holds chapter 2's uid: a new entry at 2 is another chapter");
  assert.ok(engine.isUid(uidFor(6), "chapter"), "a written chapter without uid: a new one");
  assert.ok(engine.isUid(uidFor(9), "chapter"), "no written chapter: a new one");
  assert.notEqual(uidFor(5), "ch-eeeeeeeeeeee", "a uid given in a series is not given twice");

  // Through the composer, as the web app and the MCP tool call it.
  const store = book();
  const source = { index: engine.outlineIndex((await store.list()).filter((file) => file.path.startsWith("outline/")).map((file) => [file.path, file.hash])), paths: (await store.list()).map((file) => file.path).filter((path) => path.startsWith("outline/")), read: (path) => store.read(path).catch(() => null) };
  const composed = await engine.composeOutlineEdits(source, [{ kind: "update", number: 5, entry: { title: "Five", body: "The written chapter five." } }], { uidFor: engine.newEntryUids([{ number: 5, uid: "ch-eeeeeeeeeeee" }], outline.chapters) });
  const created = composed.changes.find((change) => change.path === "outline/chapters/005.md");
  assert.match(created.content, /^uid: ch-eeeeeeeeeeee$/m);
});

test("D16: a host that has not read the entries (the personal server) gives the same uids, and reads the entries only when it adds one at a written chapter's number", async () => {
  const store = book();
  const paths = (await store.list()).map((file) => file.path).filter((path) => path.startsWith("outline/"));
  const source = { index: engine.outlineIndex((await store.list()).filter((file) => paths.includes(file.path)).map((file) => [file.path, file.hash])), paths, read: (path) => store.read(path).catch(() => null) };
  let reads = 0;
  const entries = async () => { reads += 1; return (await outlineOf(store)).chapters; };
  const compose = (uidFor) => engine.composeOutlineEdits(source, [{ kind: "append", entry: { title: "Five" } }], { uidFor });
  const uidOf = (composed) => engine.parseMarkdown(composed.changes.find((change) => change.path === "outline/chapters/005.md").content).frontmatter.uid;

  const elsewhere = await engine.composeWithEntryUids(compose, [{ number: 2, uid: "ch-bbbbbbbbbbbb" }, { number: 9, uid: "ch-999999999999" }], entries);
  assert.equal(reads, 0, "no written chapter at 5: no entry is read");
  assert.ok(engine.isUid(uidOf(elsewhere), "chapter"));
  const written = await engine.composeWithEntryUids(compose, [{ number: 5, uid: "ch-eeeeeeeeeeee" }], entries);
  assert.equal(reads, 1, "the uids the entries hold, read once");
  assert.equal(uidOf(written), "ch-eeeeeeeeeeee");
  const held = await engine.composeWithEntryUids(compose, [{ number: 5, uid: "ch-bbbbbbbbbbbb" }], entries);
  assert.notEqual(uidOf(held), "ch-bbbbbbbbbbbb", "entry 2 holds it");
});

test("a batch says, unit by unit, how each was consolidated (the run of the Director that applied it)", async () => {
  const store = book();
  const list = (await units(store)).filter((item) => item.chapter === 1 || item.chapter === 2);
  const result = await consolidateUnits(store, { level: "design", units: list, by: "director", via: "autopilot", vias: new Map([[list[0].ref, "run:run-aaaaaaaaaaaa"]]), now: NOW });
  assert.equal(result.committed, true);
  const ledger = (await loadConsolidationLedger(store, "design")).ledger;
  assert.deepEqual([consolidationRecord(ledger, list[0].ref).via, consolidationRecord(ledger, list[1].ref).via, consolidationRecord(ledger, list[0].ref).by], ["run:run-aaaaaaaaaaaa", "autopilot", "director"]);
  await assert.rejects(consolidateUnits(store, { level: "design", units: list, vias: new Map([[list[0].ref, "../nope"]]), now: NOW }), (error) => error instanceof ConsolidationError && error.code === "invalid_input");
});
