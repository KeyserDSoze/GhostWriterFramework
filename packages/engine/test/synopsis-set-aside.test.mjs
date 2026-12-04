import test from "node:test";
import assert from "node:assert/strict";
import * as versions from "../dist/editorial/versions/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { readOutlineChapter } from "../dist/book/outline.js";

// Two drafts of one entry (the one a loop made and the one it was redone as): the author keeps one and sets the other aside, without touching the Synopsis. The one set aside stays
// readable, with who set it aside, when, and in favour of what.

const NOW = new Date("2026-12-01T09:00:00.000Z");
const LATER = new Date("2026-12-01T10:00:00.000Z");
const ENTRY = "---\ntype: outline-chapter\nid: outline-chapter:003\nnumber: 3\ntitle: The Harbour\norigin: author\nuid: ch-a1b2c3d4e5f6\n---\nMira reaches the harbour at dawn.\n";

async function book() {
  const store = new MemoryBookStore({ ...seedBookFiles(), "outline/chapters/003.md": ENTRY });
  const file = await store.read("outline/chapters/003.md");
  const { entry } = await readOutlineChapter(file.path, 3, file.content, file.hash);
  for (const [id, body] of [["cand-first", "Mira arrives at night."], ["cand-second", "Mira arrives in a storm."]]) {
    const change = versions.writeSynopsisCandidate({ id, target: { kind: "entry", number: 3, uid: "ch-a1b2c3d4e5f6" }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-7", round: 1, now: NOW, title: "The Harbour", body, note: "A proposal." });
    store.write(change.path, change.content);
  }
  return { store, entry };
}

const read = async (store, id) => {
  const path = versions.synopsisCandidatePath(id);
  return versions.readSynopsisCandidate(store.files.get(path), path, (await store.read(path)).hash).value;
};

test("a draft set aside in favour of another is superseded, with its choice and its history; the Synopsis and the proposal stay as they are", async () => {
  const { store, entry } = await book();
  const first = await read(store, "cand-first");
  const changes = versions.setAsideChanges(first, "superseded", "author", LATER, { preferred: "cand-second" });
  assert.deepEqual(changes.map((change) => [change.path, change.expectedHash]), [[first.path, first.hash]]);
  await store.commit(changes, "set aside");
  assert.equal(store.files.get("outline/chapters/003.md"), ENTRY, "the Synopsis does not change");
  const aside = await read(store, "cand-first");
  assert.equal(aside.status, "superseded");
  assert.equal(aside.body, "Mira arrives at night.", "the proposal is kept, readable");
  assert.deepEqual([aside.choice.action, aside.choice.by, aside.choice.at], ["set_aside", "author", LATER.toISOString()]);
  assert.equal(aside.choice.rationale, "In favour of cand-second.");
  assert.deepEqual(aside.history.map((item) => [item.from, item.to, item.by]), [["proposed", "superseded", "author"]]);
  assert.equal(versions.synopsisCandidateState(aside, { ...entry }), "discarded");
  assert.equal((await read(store, "cand-second")).status, "proposed", "the other one is untouched");
});

test("a draft let go (no other preferred, or the Director's reason) is discarded, with the reason when there is one", async () => {
  const { store } = await book();
  const second = await read(store, "cand-second");
  const [change] = versions.setAsideChanges(second, "discarded", "director", LATER, { rationale: "  The first says more.  " });
  await store.commit([change], "discard");
  const gone = await read(store, "cand-second");
  assert.equal(gone.status, "discarded");
  assert.deepEqual([gone.choice.by, gone.choice.rationale], ["director", "The first says more."]);
  const [plain] = versions.setAsideChanges(await read(store, "cand-first"), "discarded", "author", LATER);
  await store.commit([plain], "plain");
  assert.equal((await read(store, "cand-first")).choice.rationale, undefined);
});

test("a draft that was chosen already cannot be set aside: it is applied or kept, not a draft any more", async () => {
  const { store } = await book();
  const first = await read(store, "cand-first");
  await store.commit(versions.keepCurrentChanges(first, "author", LATER), "keep");
  const kept = await read(store, "cand-first");
  assert.throws(() => versions.setAsideChanges(kept, "discarded", "author", LATER), /already|chosen|applied|kept/i);
});

test("a draft set aside is kept with a choice of its own: its action is named set_aside", async () => {
  const { store } = await book();
  const first = await read(store, "cand-first");
  await store.commit(versions.setAsideChanges(first, "discarded", "author", LATER), "discard");
  assert.ok(versions.SYNOPSIS_CHOICE_ACTIONS.includes("set_aside"));
  assert.match(store.files.get(versions.synopsisCandidatePath("cand-first")), /action: set_aside/);
});
