import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore } from "../dist/testing/index.js";
import { deferred } from "./checkpoint-fakes.mjs";

// The journal of the replies of a step (D13): ids recomputed from the step, the call and the prompt; one create-only file per reply, written in
// order as each completes; the replies of an earlier execution given back, never those that appear while the step runs; a refused write writes
// nothing; the commit that completes the step removes the files and counts once what this execution did not pay itself.

const FOLDER = "autopilot/checkpoints/0123456789abcdef";
const request = (label, user = "Write it.") => ({ label, capability: "autopilot", system: "You write.", user, json: { name: "tool", parameters: { type: "object" } } });
const reply = (requestId, label, promptHash, extra = {}) => ({ type: "ai-reply-checkpoint", version: 1, requestId, label, occurrence: 1, promptHash, capability: "autopilot", at: "2026-12-01T09:00:00.000Z", response: { text: "", json: { ok: label }, usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 }, usageKnown: true, cost: 0.01, costKnown: true, currency: "USD" }, ...extra });

test("a call is named by its step, its label, which call of the label it is and its prompt: the same in every execution, another for another prompt", async () => {
  const store = new MemoryBookStore();
  const first = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  const second = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  const a1 = await first.identify(request("writer"));
  const a2 = await first.identify(request("writer"));
  const b1 = await second.identify(request("writer"));
  assert.match(a1.requestId, /^req_[0-9a-f]{16}$/);
  assert.equal(a1.requestId, b1.requestId, "recomputed, never written before the call");
  assert.notEqual(a1.requestId, a2.requestId, "the second call of the label is another request");
  assert.equal(a2.occurrence, 2);
  const other = await (await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" })).identify(request("writer", "Write it again."));
  assert.notEqual(other.requestId, a1.requestId, "another prompt is another request");
  assert.equal(engine.aiRequestIdOf(a1.requestKey), a1.requestId, "the id is the client's id of the key (one id in records and checkpoints)");
  assert.equal(await engine.promptHashOf({ system: "s", user: "u" }), await engine.promptHashOf({ system: "s", user: "u", label: "ignored", capability: "x" }));
});

test("replies are saved one write after the other as each completes, none lost; a reply already saved is not written twice", async () => {
  const store = new MemoryBookStore();
  const gate = deferred();
  const entered = deferred();
  let writes = 0;
  store.beforeCommit = async () => {
    writes += 1;
    if (writes === 1) {
      entered.resolve();
      await gate.promise;
    }
  };
  const journal = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  const ids = await Promise.all(["a", "b", "c"].map((label) => journal.identify(request(label))));
  journal.record(reply(ids[0].requestId, "a", ids[0].promptHash));
  await entered.promise;
  // While the first write is on its way, two more replies complete: they go out together in the next write.
  journal.record(reply(ids[2].requestId, "c", ids[2].promptHash));
  journal.record(reply(ids[1].requestId, "b", ids[1].promptHash));
  journal.record(reply(ids[1].requestId, "b", ids[1].promptHash));
  gate.resolve();
  await journal.settle();
  assert.equal(store.commits.length, 2);
  assert.deepEqual(store.commits[1].paths.length, 2);
  assert.equal((await engine.listReplyCheckpoints(store, FOLDER)).length, 3);
  for (const id of ids) {
    const saved = engine.readReplyCheckpoint(store.files.get(`${FOLDER}/${id.requestId}.json`));
    assert.equal(saved.requestId, id.requestId);
    assert.equal(saved.response.cost, 0.01);
  }
  assert.equal(journal.savedCount, 3);
  assert.ok(journal.last.revision);
});

test("an execution gets back the replies the folder had when it began (same prompt only), never one that appears while it runs", async () => {
  const store = new MemoryBookStore();
  const earlier = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  const a = await earlier.identify(request("a"));
  earlier.record(reply(a.requestId, "a", a.promptHash));
  await earlier.settle();

  const now = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  const again = await now.identify(request("a"));
  assert.equal(now.saved(again)?.response.json.ok, "a", "the reply of the earlier execution is given back");
  assert.equal(now.reusedCount, 1);
  const b = await now.identify(request("b"));
  // A runner that lost the book saves a reply for the same request while this one runs: it is not given back.
  const zombie = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  await zombie.identify(request("a"));
  const zb = await zombie.identify(request("b"));
  zombie.record(reply(zb.requestId, "b", zb.promptHash));
  await zombie.settle();
  assert.equal(now.saved(b), null);
  const changed = await (await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" })).identify(request("a", "Another prompt."));
  assert.equal(now.saved(changed), null, "a changed prompt is a new call");
});

test("a writer that may write no more writes nothing; a store that keeps failing makes `settle` throw after the tries, and a later settle tries again", async () => {
  const store = new MemoryBookStore();
  const refused = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book", mayWrite: () => false });
  const a = await refused.identify(request("a"));
  refused.record(reply(a.requestId, "a", a.promptHash));
  await refused.settle();
  assert.equal(store.commits.length, 0, "a lost lease or a cancelled run writes nothing");

  let failing = 3;
  store.beforeCommit = () => {
    if (failing > 0) {
      failing -= 1;
      throw new Error("disk full");
    }
  };
  const journal = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book", attempts: 2, retryDelayMs: 0 });
  const b = await journal.identify(request("b"));
  journal.record(reply(b.requestId, "b", b.promptHash));
  await assert.rejects(journal.settle(), (error) => error instanceof engine.CheckpointSaveError && /disk full/.test(error.message));
  assert.equal(journal.unsaved, 1, "the reply is still held");
  await journal.settle();
  assert.equal(journal.unsaved, 0);
  assert.ok(store.files.has(`${FOLDER}/${b.requestId}.json`), "saved on the next try");
});

test("completing the step removes every reply of its folder and charges only what this execution did not pay itself", async () => {
  const store = new MemoryBookStore();
  const earlier = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  const a = await earlier.identify(request("a"));
  earlier.record(reply(a.requestId, "a", a.promptHash));
  const stale = await earlier.identify(request("stale"));
  earlier.record(reply(stale.requestId, "stale", stale.promptHash));
  await earlier.settle();
  const other = "autopilot/checkpoints/fedcba9876543210";
  const elsewhere = await engine.CheckpointJournal.open({ store, folder: other, namespace: "book" });
  const z = await elsewhere.identify(request("z"));
  elsewhere.record(reply(z.requestId, "z", z.promptHash));
  await elsewhere.settle();

  const now = await engine.CheckpointJournal.open({ store, folder: FOLDER, namespace: "book" });
  assert.ok(now.saved(await now.identify(request("a"))));
  const b = await now.identify(request("b"));
  now.record(reply(b.requestId, "b", b.promptHash));
  await now.settle();
  const { changes, charge } = await now.completion();
  assert.deepEqual(changes.map((change) => change.content), [null, null, null]);
  assert.ok(changes.every((change) => change.path.startsWith(`${FOLDER}/`) && typeof change.expectedHash === "string"));
  assert.deepEqual(charge.map((entry) => entry.label).sort(), ["a", "stale"], "this execution paid for b itself");
  await store.commit(changes, "step");
  assert.deepEqual([...store.files.keys()].filter((path) => path.startsWith("autopilot/checkpoints/")), [`${other}/${z.requestId}.json`], "another step's replies stay");
  now.record(reply(b.requestId, "late", b.promptHash));
  await now.settle();
  assert.equal(store.files.has(`${FOLDER}/${b.requestId}.json`), false, "nothing is written after the step completed");
});

test("a file that is not a reply is never read as one", () => {
  assert.equal(engine.readReplyCheckpoint("<<<<<<< HEAD"), null);
  assert.equal(engine.readReplyCheckpoint(JSON.stringify({ type: "ai-reply-checkpoint", version: 2, requestId: "req_0123456789abcdef", label: "a", promptHash: "x", response: { text: "" } })), null);
  assert.equal(engine.readReplyCheckpoint(JSON.stringify({ type: "ai-reply-checkpoint", version: 1, requestId: "../x", label: "a", promptHash: "x", response: { text: "" } })), null);
});
