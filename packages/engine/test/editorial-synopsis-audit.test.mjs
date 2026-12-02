import test from "node:test";
import assert from "node:assert/strict";
import * as editorial from "../dist/editorial/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// Mandate 2 §25 (performance on large books) and §5.2 («the whole Synopsis as pertinent context without sending it whole in every call»): the auditors of a
// Synopsis read it in WINDOWS of chapters with an overlap — never the whole Synopsis in one call, never a part of it cut away in silence —, each window
// a call of its own with the titles of the other chapters for orientation; the findings of the windows are merged, and a finding seen twice in an overlap is
// one finding.

const NOW = new Date("2026-12-02T10:00:00.000Z");
const CHAPTERS = 120;
const pad = (number) => String(number).padStart(3, "0");
const marker = (number) => `MARK-${pad(number)}-END`;
// Some 700 characters an entry: 120 entries are about 84,000 characters, more than the 60,000 a version is rendered with in one call.
const entryText = (number) => `${marker(number)} opens the chapter. ${"The tide turns against the harbour and the glassmakers count what they lost. ".repeat(8)}It closes on ${marker(number)}.`;

function book() {
  const files = { ...seedBookFiles() };
  for (let number = 1; number <= CHAPTERS; number += 1) {
    files[`outline/chapters/${pad(number)}.md`] = `---\ntype: outline-chapter\nid: outline-chapter:${pad(number)}\nnumber: ${number}\ntitle: The tide ${number}\norigin: author\n---\n\n${entryText(number)}\n`;
  }
  files["outline/book.md"] = "---\ntype: outline\nid: outline:book\norigin: author\n---\n\nA town of glassmakers waits for a father who drowned.\n";
  return new MemoryBookStore(files);
}

/** The auditor finds, in each window, the first chapter it reads and chapter 20 when it is there (in the overlap of two windows: the same finding twice). */
function auditor() {
  return createFakeAutopilotAi({
    auditFindings: (request) => {
      const under = /THE TEXT UNDER AUDIT[^\n]*\n([\s\S]*)/.exec(request.user)?.[1] ?? "";
      const seen = [...under.matchAll(/MARK-(\d{3})-END opens/g)].map((match) => Number(match[1]));
      const finding = (number, description) => ({ category: "plot-hole", severity: "medium", certainty: "probable", kind: "semantic", quote: `${marker(number)} opens the chapter.`, description, why: "The reader loses the thread.", evidence: `Chapter ${number}.`, criteria: [] });
      return { findings: [finding(seen[0], `The turn of chapter ${seen[0]} comes from nowhere.`), ...(seen.includes(20) && seen[0] !== 20 ? [finding(20, "The loss of chapter 20 is never paid off.")] : [])] };
    },
  });
}

async function audit(store, ai) {
  const created = await editorial.createEditorialRun({ store, now: () => NOW }, {
    preset: "synopsis",
    mode: "evaluate",
    scope: { kind: "book", ref: "book:self", label: "The Synopsis" },
    rounds: { count: 1, mode: "exact" },
    participants: { provocateurs: [], guardians: [], readers: [], auditors: ["plot-keeper"] },
  }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  return editorial.driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state.config.runId);
}

test("a Synopsis of 120 entries is audited in overlapping windows: never whole in one call, every entry read in full, the findings merged once", async () => {
  const ai = auditor();
  const state = await audit(book(), ai);
  const calls = ai.calls.filter((call) => call.label.startsWith("editorial:auditor:"));
  const windows = editorial.synopsisAuditWindows({ kind: "synopsis", description: "A town of glassmakers waits for a father who drowned.", chapters: Array.from({ length: CHAPTERS }, (_, index) => ({ number: index + 1, title: `The tide ${index + 1}`, text: entryText(index + 1) })) });
  assert.ok(windows.length >= 5, `windows: ${windows.length}`);
  assert.equal(calls.length, windows.length, "one call of the auditor a window");
  const read = new Set();
  for (const [index, call] of calls.entries()) {
    const under = /THE TEXT UNDER AUDIT[^\n]*\n([\s\S]*)/.exec(call.user)[1];
    const opened = [...under.matchAll(/MARK-(\d{3})-END opens/g)].map((match) => Number(match[1]));
    assert.ok(opened.length > 0 && opened.length < CHAPTERS, `call ${index + 1} reads a part of the Synopsis (${opened.length} entries)`);
    assert.ok(opened.length <= editorial.SYNOPSIS_AUDIT_WINDOW_CHAPTERS);
    for (const number of opened) {
      assert.ok(under.includes(`It closes on ${marker(number)}.`), `entry ${number} is read in full, never cut`);
      read.add(number);
    }
    assert.match(call.user, new RegExp(`part ${index + 1} of ${calls.length}`), "the call says which part of the Synopsis it is");
    assert.match(call.user, /THE OTHER CHAPTERS OF THE SYNOPSIS \(titles only/, "the rest of the Synopsis as titles, for orientation");
    assert.doesNotMatch(call.user, /…\n?$/, "nothing cut at the end");
  }
  assert.equal(read.size, CHAPTERS, "every entry is audited in some window");
  // Consecutive windows overlap: what lies across their border is read by both.
  for (let index = 1; index < windows.length; index += 1) assert.ok(windows[index].chapters[0] <= windows[index - 1].chapters.at(-1), `windows ${index} and ${index + 1} overlap`);

  const findings = state.rounds[0].findings.filter((finding) => finding.by.role === "auditor");
  const about20 = findings.filter((finding) => /chapter 20 is never paid off/.test(finding.idea));
  assert.equal(about20.length, 1, "a finding seen in two overlapping windows is one finding");
  assert.equal(findings.length, windows.length + 1, "one finding a window, and the one of the overlap once");
  assert.equal(new Set(findings.map((finding) => finding.id)).size, findings.length, "every finding keeps an id of its own");
  const step = state.steps.find((entry) => entry.role === "auditor");
  assert.equal(step.status, "done");
  assert.equal(step.usage.calls, windows.length, "the step counts every call of its windows");
  const decide = ai.calls.find((call) => call.label === "editorial:director:decide");
  assert.match(decide.user, /chapter 20 is never paid off/, "the Director reads the merged findings");
});

test("a short Synopsis is one window, as before; the windows are pure and cut where an entry ends, never inside one", () => {
  const short = { kind: "synopsis", chapters: [1, 2, 3].map((number) => ({ number, title: `T${number}`, text: entryText(number) })) };
  const one = editorial.synopsisAuditWindows(short);
  assert.equal(one.length, 1);
  assert.deepEqual(one[0].chapters, [1, 2, 3]);
  // A very long entry is a window of its own, whole.
  const long = { kind: "synopsis", chapters: [{ number: 1, title: "Long", text: "x".repeat(50_000) }, { number: 2, title: "Short", text: "y" }] };
  const split = editorial.synopsisAuditWindows(long, { maxChars: 20_000 });
  assert.equal(split[0].text.includes("x".repeat(50_000)), true, "a long entry is never cut");
  assert.deepEqual(split.map((window) => window.chapters), [[1], [2]], "an entry longer than a window is a window of its own");
});
