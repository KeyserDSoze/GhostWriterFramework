import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// B27, F-W6 (wave 2): what a promotion leaves to refresh with an AI call (the summaries the proposal did not bring, the chapter's resume, the total
// resume) is refreshed ON DEMAND through the engine's maintenance paths (the simple-tasks summaries of the shared client), from the ADOPTED text only:
// each reply committed as it arrives, the record emptied as it is done, plot.md rebuilt from the fresh summaries. A proposal that waits is never read.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const later = (minutes) => new Date(NOW.getTime() + minutes * 60_000);
const scene = (slot, number, title, uid, body) => `---\ntype: paragraph\nid: paragraph:001-the-bell:${slot}\nchapter: chapter:001-the-bell\nnumber: ${number}\ntitle: ${title}\nuid: ${uid}\nsummary: OLD-SUMMARY-${number}\n---\n\n${body}\n`;

function book() {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 1 }),
    "chapters/001-the-bell/chapter.md": "---\ntype: chapter\nid: chapter:001-the-bell\nnumber: 1\ntitle: The Bell\nuid: ch-bell00000001\nsummary: OLD-CHAPTER-SUMMARY\n---\n\n# The Bell\n",
    "chapters/001-the-bell/001-night.md": scene("001-night", 1, "Night", "sc-night0000001", "OLD-TEXT-1 The bell rang twice."),
    "chapters/001-the-bell/002-rope.md": scene("002-rope", 2, "Rope", "sc-rope00000001", "OLD-TEXT-2 The rope was cut."),
    "resumes/chapters/001-the-bell.md": "---\ntype: resume\nid: resume:chapter:001-the-bell\ntitle: Resume 001-the-bell\nchapter: chapter:001-the-bell\nstate_changes:\n  knowledge_gain:\n    - Mira knows the rope was cut\n---\n\n# Chapter Summary\n\nOLD-CHAPTER-RESUME\n\n# Canon Hooks\n\n- POV: Mira\n",
    "resumes/total.md": "---\ntype: resume\nid: resume:total\ntitle: Total Resume\n---\n\n# Book So Far\n\n## Chapter 001 The Bell\n\nOLD-TOTAL-SECTION\n\n# Story State Overview\n\n- Snapshot: state/current.md\n",
  });
}

function maintenanceAi() {
  return createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name === "scene_summary") return { summary: `FRESH-SCENE-SUMMARY of ${/NEW-TEXT-(\d)/.exec(request.user)?.[1] ?? "?"}` };
      if (request.json?.name === "chapter_summary") return { summary: "FRESH-CHAPTER-SUMMARY the bell, the rope." };
      return undefined;
    },
  });
}

async function promoted(store) {
  // A proposal without summaries (an editorial run's), used: its summaries, the chapter's resume and the total resume are left to refresh.
  const write = await engine.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-the-bell", number: 1, title: "The Bell" }, scenes: [{ slug: "001-night", number: 1, title: "Night", body: "NEW-TEXT-1 The bell rang three times." }, { slug: "002-rope", number: 2, title: "Rope", body: "NEW-TEXT-2 The rope was cut clean." }], origin: "editorial", now: NOW });
  await store.commit(write.changes, "proposal");
  const used = await engine.promoteWritingProposal({ store, now: () => later(1) }, { candidateId: write.id, by: "author" });
  assert.equal(used.status, "applied");
  // Another proposal waits: what it says must never reach what is derived.
  const other = await engine.writeProseCandidate({ read: (path) => store.read(path), chapter: { slug: "001-the-bell", number: 1, title: "The Bell" }, scenes: [{ slug: "001-night", number: 1, title: "Night", body: "WAITING-PROPOSAL-TEXT never adopted." }], origin: "ghostwriter", now: later(2) });
  await store.commit(other.changes, "another proposal");
}

test("the refreshes a promotion left are done on demand from the adopted text, one commit per reply, and the record says what is left (B27)", async () => {
  const store = book();
  await promoted(store);
  const pending = engine.pendingWritingMaintenance(store.files.get(engine.WRITING_MAINTENANCE_FILE));
  assert.deepEqual(pending.map((item) => item.kind).sort(), ["chapter-resume", "story-state", "summary", "summary", "total-resume"]);
  const ai = maintenanceAi();
  const commitsBefore = store.commits.length;
  const result = await engine.refreshWritingMaintenance({ store, ai: (request) => ai.complete(request), now: () => later(5) });
  assert.equal(result.calls, 3, "two scene summaries and one chapter summary");
  assert.ok(ai.calls.every((request) => request.capability === engine.AI_CAPABILITIES.summary), "the maintenance task of the router");
  assert.ok(ai.calls.every((request) => !/WAITING-PROPOSAL-TEXT|OLD-TEXT/.test(request.user)), "only the adopted text is read");
  assert.match(ai.calls.find((request) => request.json?.name === "chapter_summary").user, /NEW-TEXT-1[\s\S]*NEW-TEXT-2/);
  assert.ok(store.commits.length - commitsBefore >= 3, "each reply is the book's as soon as it arrives");

  const night = store.files.get("chapters/001-the-bell/001-night.md");
  assert.match(night, /^summary: FRESH-SCENE-SUMMARY of 1$/m);
  assert.match(night, /^uid: sc-night0000001$/m, "every other key kept");
  assert.match(store.files.get("chapters/001-the-bell/chapter.md"), /^summary: FRESH-CHAPTER-SUMMARY the bell, the rope\.$/m);
  const resume = store.files.get("resumes/chapters/001-the-bell.md");
  assert.match(resume, /# Chapter Summary\n\nFRESH-CHAPTER-SUMMARY the bell, the rope\./);
  assert.doesNotMatch(resume, /OLD-CHAPTER-RESUME/);
  assert.match(resume, /Mira knows the rope was cut/, "the story state delta of the resume is kept");
  assert.match(resume, /# Canon Hooks\n\n- POV: Mira/, "the author's other sections are kept");
  const total = store.files.get("resumes/total.md");
  assert.match(total, /## Chapter 001 The Bell\n\nFRESH-CHAPTER-SUMMARY the bell, the rope\./);
  assert.match(total, /# Story State Overview/);
  assert.match(store.files.get("plot.md"), /FRESH-SCENE-SUMMARY of 1/, "plot.md rebuilt from the fresh summaries");
  assert.doesNotMatch(store.files.get("plot.md"), /WAITING-PROPOSAL-TEXT/);

  assert.deepEqual(result.done.map((item) => item.kind).sort(), ["chapter-resume", "summary", "summary", "total-resume"]);
  assert.deepEqual(result.left.map((entry) => entry.item.kind), ["story-state"]);
  assert.match(result.left[0].reason, /sync_story_state/);
  assert.deepEqual(engine.pendingWritingMaintenance(store.files.get(engine.WRITING_MAINTENANCE_FILE)).map((item) => item.kind), ["story-state"]);

  // Asked again: nothing to do, no call.
  const again = maintenanceAi();
  const second = await engine.refreshWritingMaintenance({ store, ai: (request) => again.complete(request), now: () => later(6) });
  assert.equal(second.calls, 0);
  assert.equal(again.calls.length, 0);
});

test("a refresh that stops keeps what it did; a summary whose scene changed meanwhile is left for the next refresh", async () => {
  const store = book();
  await promoted(store);
  const ai = createFakeAutopilotAi({
    answer: (request) => (request.json?.name === "scene_summary" ? { summary: "FIRST-ONLY" } : request.json?.name === "chapter_summary" ? { summary: "never" } : undefined),
    failOn: { call: 2, error: new Error("provider down") },
  });
  const result = await engine.refreshWritingMaintenance({ store, ai: (request) => ai.complete(request), now: () => later(5) });
  assert.equal(result.error, "provider down");
  assert.deepEqual(result.done.map((item) => item.kind), ["summary"], "the first reply was kept");
  const left = engine.pendingWritingMaintenance(store.files.get(engine.WRITING_MAINTENANCE_FILE)).map((item) => item.kind).sort();
  assert.deepEqual(left, ["chapter-resume", "story-state", "summary", "total-resume"]);
});
