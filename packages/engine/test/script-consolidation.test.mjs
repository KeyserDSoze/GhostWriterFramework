import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// B17/B19: the Scripts of a scene and of a chapter are consolidated and reopened with the one consolidation of the environments (level scripting):
// the baseline is kept, the drafts and the prose are never touched, the prose that depends on a reopened Script is said to be possibly stale; a change of
// the Synopsis entry marks the Scripts consolidated on it as possibly stale and rewrites nothing.

const CHAPTER = "001-the-harbour";
const ENTRY = "outline/chapters/001.md";
const entryFile = (body) => `---\ntype: outline-chapter\nid: outline-chapter:001\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\norigin: author\n---\n\n${body}\n`;
const scriptFile = (slug, number, uid, body) => `---\ntype: script\nid: script:${CHAPTER}:${slug}\nchapter: chapter:${CHAPTER}\nparagraph: paragraph:${CHAPTER}:${slug}\nnumber: ${number}\ntitle: Scene ${number}\nscene_uid: ${uid}\n---\n\n${body}\n`;

function book() {
  return new MemoryBookStore({
    ...seedBookFiles(),
    [ENTRY]: entryFile("Mira returns to the harbour and finds the ledger."),
    [`chapters/${CHAPTER}/chapter.md`]: `---\ntype: chapter\nid: chapter:${CHAPTER}\nnumber: 1\ntitle: The Harbour\nuid: ch-harbour0001\n---\n`,
    [`chapters/${CHAPTER}/001-the-door.md`]: `---\ntype: paragraph\nid: paragraph:${CHAPTER}:001-the-door\nchapter: chapter:${CHAPTER}\nnumber: 1\ntitle: The door\nuid: sc-door000001\n---\n\nThe door creaked.\n`,
    [`drafts/${CHAPTER}/001-the-door.md`]: "---\ntype: paragraph-draft\ntitle: The door\n---\n\nA draft.\n",
    [`scripts/${CHAPTER}/001-the-door.md`]: scriptFile("001-the-door", 1, "sc-door000001", "[action] Mira opens the door."),
    [`scripts/${CHAPTER}/002-the-bell.md`]: scriptFile("002-the-bell", 2, "sc-bell000001", "[action] Orrin rings the bell."),
  });
}

async function units(store) {
  const outline = await engine.parseOutline([await store.read(ENTRY)].filter(Boolean));
  const entry = outline.chapters[0];
  const scenes = await Promise.all(["001-the-door", "002-the-bell"].map(async (slot, index) => {
    const path = `scripts/${CHAPTER}/${slot}.md`;
    const file = await store.read(path);
    return { chapter: CHAPTER, chapterNumber: 1, slot, title: `Scene ${index + 1}`, sceneUid: index ? "sc-bell000001" : "sc-door000001", path, content: file?.content ?? null, entry };
  }));
  return { entry, scenes: scenes.map(script.scriptingSceneUnit), chapter: script.scriptingChapterUnit({ number: 1, title: "The Harbour", uid: "ch-harbour0001", entry, scenes: scenes.map((scene) => ({ slot: scene.slot, content: scene.content })) }) };
}

test("the units of Scripting share the identities of Design and depend on the chapter's entry", async () => {
  const store = book();
  const { scenes, chapter } = await units(store);
  assert.deepEqual(scenes.map((unit) => unit.ref), ["scene:sc-door000001", "scene:sc-bell000001"]);
  assert.equal(chapter.ref, "chapter:ch-harbour0001");
  assert.deepEqual(scenes[0].dependencies.map((dependency) => [dependency.level, dependency.ref]), [["design", "chapter:ch-harbour0001"]]);
  assert.equal(script.scriptingSceneRef({ chapter: CHAPTER, slot: "003-x" }), `scene:${CHAPTER}#003-x`);
  // Recording an id in the frontmatter is not a change of the Script.
  const content = (await store.read(`scripts/${CHAPTER}/001-the-door.md`)).content;
  assert.equal(script.scriptFingerprint(content), script.scriptFingerprint(content.replace("scene_uid:", "chapter_uid: ch-x\nscene_uid:")));
});

test("B17: consolidate and reopen a scene and a chapter: the baseline stays, the prose and the drafts are untouched, the prose is said to be possibly stale", async () => {
  const store = book();
  const before = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("chapters/") || path.startsWith("drafts/") || path.startsWith("scripts/")));
  const { scenes, chapter } = await units(store);
  const consolidated = await engine.consolidateUnits(store, { level: "scripting", units: [chapter, ...scenes], now: new Date("2026-12-02T10:00:00Z") });
  assert.deepEqual(consolidated.outcomes.map((outcome) => outcome.outcome), ["consolidated", "consolidated", "consolidated"]);
  const ledger = (await engine.loadConsolidationLedger(store, "scripting")).ledger;
  const record = engine.consolidationRecord(ledger, "scene:sc-door000001");
  assert.equal(record.status, "consolidated");
  assert.match(store.files.get(record.baseline.path), /Mira opens the door/);
  assert.match(store.files.get(engine.consolidationRecord(ledger, "chapter:ch-harbour0001").baseline.path), /Orrin rings the bell/);

  const reopened = await engine.reopenUnits(store, { level: "scripting", refs: ["scene:sc-door000001"], now: new Date("2026-12-02T11:00:00Z") });
  assert.deepEqual(reopened.outcomes.map((outcome) => outcome.outcome), ["reopened"]);
  for (const [path, content] of Object.entries(before)) assert.equal(store.files.get(path), content, `${path} is untouched`);
  const after = (await engine.loadConsolidationLedger(store, "scripting")).ledger;
  assert.equal(engine.consolidationRecord(after, "scene:sc-door000001").baseline.path, record.baseline.path, "the baseline stays");
  // The prose of the scene, whose Script was reopened: its Writing unit depends on the Script and says so.
  const proseUnit = { level: "writing", ref: "scene:sc-door000001", fingerprint: "prose-1", empty: false, dependencies: [script.scriptingDependency(scenes[0])] };
  const proseState = engine.unitConsolidationState(proseUnit, { records: [] }, { upstream: { scripting: after } });
  assert.deepEqual(proseState.flags.upstreamReopened, ["scene:sc-door000001"]);
});

test("B19: a change of the Synopsis entry marks the Scripts consolidated on it as possibly stale, and rewrites nothing", async () => {
  const store = book();
  const first = await units(store);
  await engine.consolidateUnits(store, { level: "scripting", units: [first.chapter, ...first.scenes], now: new Date("2026-12-02T10:00:00Z") });
  const entry = await store.read(ENTRY);
  await store.commit([{ path: ENTRY, content: entryFile("Mira returns to the harbour, finds the ledger and burns it."), expectedHash: entry.hash }], "The author changes the entry");
  const scriptsBefore = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("scripts/")));
  const next = await units(store);
  const ledger = (await engine.loadConsolidationLedger(store, "scripting")).ledger;
  const states = [next.chapter, ...next.scenes].map((unit) => engine.unitConsolidationState(unit, ledger));
  assert.deepEqual(states.map((state) => state.phase), ["consolidated", "consolidated", "consolidated"]);
  assert.ok(states.every((state) => state.flags.stale.length === 1 && state.flags.stale[0].ref === "chapter:ch-harbour0001"));
  assert.deepEqual(Object.fromEntries([...store.files].filter(([path]) => path.startsWith("scripts/"))), scriptsBefore, "no Script is rewritten");
  // A Script made from the earlier entry (it records it) says so even when it was never consolidated.
  const made = `---\ntype: script\nupstream:\n  - level: design\n    ref: chapter:ch-harbour0001\n    fingerprint: ${first.entry.contentDigest}\n---\n\n[action] x\n`;
  assert.deepEqual(script.scriptUpstreamChanges(made, next.entry).map((dependency) => dependency.ref), ["chapter:ch-harbour0001"]);
  assert.deepEqual(script.scriptUpstreamChanges(made, first.entry), []);
});

test("the ref of a chapter's Scripts stays the same when the chapter is written and gets a uid, for an entry without a uid", async () => {
  const entry = { number: 3, title: "T", body: "It happens.", frontmatter: {} };
  const before = script.scriptingChapterRef({ entry, number: 3 });
  assert.equal(before, "chapter:3");
  assert.equal(script.scriptingChapterRef({ entry, uid: "ch-written0003", number: 3 }), before);
  const uid = { number: 3, frontmatter: { uid: "ch-entry000003" } };
  assert.equal(script.scriptingChapterRef({ entry: uid, uid: "ch-written0003", number: 3 }), "chapter:ch-entry000003");
  assert.equal(script.scriptingChapterRef({ uid: "ch-written0003", number: 3 }), "chapter:ch-written0003");
  const units = (uidOfChapter) => script.scriptingChapterUnit({ number: 3, title: "T", ...(uidOfChapter ? { uid: uidOfChapter } : {}), entry, scenes: [{ slot: "001-a", content: "---\ntype: script\n---\n\n[action] x\n" }] });
  assert.equal(units().ref, units("ch-written0003").ref, "the consolidation of the Scripts is still found after the chapter is written");
});
