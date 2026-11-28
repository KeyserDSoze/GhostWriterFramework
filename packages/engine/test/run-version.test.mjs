import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// #131: a run of the design keeps, in the commit that starts it, the Synopsis and the Bible as they were before it began: the version the author compares its end with.

const { AutopilotSession, parseAutopilotState, readDesignSnapshot, serializeOutlineBook, serializeOutlineChapter } = engine;

const STATE = "autopilot/state.json";
const clock = () => new Date("2026-11-28T08:00:00.000Z");

function bookFiles() {
  const files = seedBookFiles({ chapters: 0, title: "The Glass Harbor" });
  files["outline/book.md"] = serializeOutlineBook({ body: "A harbor town built on glass hides a lie that the tide will tell.", origin: "author" });
  files["outline/chapters/001.md"] = serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives at the glass harbor.", origin: "author" });
  files["bible/world.md"] = "---\ntype: bible\nid: bible:world\nrules:\n  - Glass breaks.\n---\n";
  return files;
}

async function start(store, input) {
  const session = new AutopilotSession({ bookId: "book", store, ai: createFakeAutopilotAi(), host: "browser", hostLabel: "test", retryDelayMs: 0, now: clock });
  await session.start(input);
  await session.waitForIdle();
  return parseAutopilotState(store.files.get(STATE));
}

const runVersions = (store) => [...store.files.keys()].filter((path) => /^history\/design\/.+-run\.json$/.test(path)).sort();

test("a design run keeps, in the commit that starts it, the Synopsis and the Bible as they were before it began: without the empty entries it adds", async () => {
  const store = new MemoryBookStore(bookFiles());
  const state = await start(store, { design: { chapters: 3 }, options: { readersOnPlan: false, pauseAfterPlan: false } });
  assert.deepEqual(runVersions(store), ["history/design/2026-11-28T08-00-00-000Z-run.json"]);
  const version = readDesignSnapshot(store.files.get(runVersions(store)[0]));
  assert.equal(version.reason, "run");
  assert.equal(version.run, state.design.startedAt);
  assert.deepEqual(Object.keys(version.files), ["bible/world.md", "outline/book.md", "outline/chapters/001.md"], "the entries the design added are not in it");
  const started = store.commits.find((commit) => commit.message === "Autopilot: started");
  assert.ok(started.paths.includes(runVersions(store)[0]), "kept in the commit that starts the run");
  assert.ok(started.paths.includes("outline/chapters/002.md"));
});

test("a design that goes on keeps no other version; a review on request and «Review and complete» keep theirs when they begin", async () => {
  const store = new MemoryBookStore(bookFiles());
  const going = { startedAt: "2026-11-27T08:00:00.000Z", chapters: 1, rounds: [] };
  await store.commit([{ path: STATE, content: JSON.stringify({ ...JSON.parse(engine.serializeAutopilotState(engine.createAutopilotState(new Date("2026-11-27T08:00:00.000Z"), { idea: "A harbor town." }))), design: going }), expectedHash: null }], "A design that goes on");
  await start(store, { design: {}, options: { readersOnPlan: false, pauseAfterPlan: false } });
  assert.deepEqual(runVersions(store), [], "the design that went on began before: its version is its own");

  const review = new MemoryBookStore(bookFiles());
  await start(review, { design: { reviewOnly: true } });
  assert.deepEqual(runVersions(review), ["history/design/2026-11-28T08-00-00-000Z-run.json"]);
  assert.equal(readDesignSnapshot(review.files.get(runVersions(review)[0])).run, "2026-11-28T08:00:00.000Z");

  const complete = new MemoryBookStore(bookFiles());
  await start(complete, { design: { mode: "complete" }, options: { readersOnPlan: false, pauseAfterPlan: false } });
  assert.deepEqual(runVersions(complete), ["history/design/2026-11-28T08-00-00-000Z-run.json"]);
  assert.ok(readDesignSnapshot(complete.files.get(runVersions(complete)[0])).files["outline/chapters/001.md"].includes("Mira arrives at the glass harbor."));
});

test("a run that is no run of the design keeps no version", async () => {
  const store = new MemoryBookStore(bookFiles());
  await start(store, { options: { pauseAfterPlan: true, readersOnPlan: false } });
  assert.deepEqual(runVersions(store), []);
});
