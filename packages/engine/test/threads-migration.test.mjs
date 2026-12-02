import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// The old threads of a book (one setup and one payoff for each thread, `open`, `paid` or `dropped`, no `schema_version`) are converted once, on the
// author's request, into the multi-point format: every id, title, note, status, chapter and key the file has is kept, nothing is read twice and nothing
// is written that the multi-point format would not read whole. A file already in that format comes back as it is; one that cannot be read is refused.

const { migrateLegacyThreadsFile, needsThreadsMigration, readNarrativeThreads, requireNarrativeThreads, serializeNarrativeThreads, parseMarkdown, renderMarkdown, loadGraphSources } = engine;
const md = (frontmatter, body = "") => renderMarkdown(frontmatter, body);

const V1 = `---
type: bible
id: bible:threads
title: Setups and payoffs
custom_file_key: keep me
threads:
  - id: t-001
    title: The keeper's watch
    setup: { chapter: 3, note: The watch stops at midnight., mood: dark }
    payoff: { chapter: 9, note: The watch is found on the wreck. }
    status: paid
    color: blue
  - id: t-002
    title: The letter nobody opens
    setup: { chapter: "chapter:004-the-letter", note: A letter nobody opens. }
    status: open
  - id: t-003
    title: The lamp
    setup:
      - { chapter: 2, note: The lamp is lit at noon. }
      - { chapter: "5", note: Someone trims the wick. }
    payoff: { chapter: 12 }
    status: dropped
  - id: t-004
    title: The bell
    setup: { chapter: prologue, note: A bell nobody rings. }
---

Notes the author keeps.
`;

/** The file the conversion of V1 writes, key by key: the order is the one every later write of the multi-point format keeps. */
const V2 = md({
  type: "bible",
  id: "bible:threads",
  title: "Setups and payoffs",
  schema_version: 2,
  custom_file_key: "keep me",
  threads: [
    {
      id: "t-001", title: "The keeper's watch", kind: "setup", priority: "important", status: "resolved", color: "blue",
      points: [
        // A paid thread has points to verify: no evidence exists, none is made.
        { id: "p-t001setup", role: "setup", target: "chapter:3", design_status: "approved", prose_status: "to_verify", instruction: "The watch stops at midnight.", mood: "dark" },
        { id: "p-t001payoff", role: "payoff", target: "chapter:9", design_status: "approved", prose_status: "to_verify", instruction: "The watch is found on the wreck." },
      ],
    },
    {
      id: "t-002", title: "The letter nobody opens", kind: "setup", priority: "important", status: "open",
      points: [{ id: "p-t002setup", role: "setup", target: "chapter:004-the-letter", design_status: "approved", prose_status: "not_written", instruction: "A letter nobody opens." }],
    },
    {
      id: "t-003", title: "The lamp", kind: "setup", priority: "important", status: "dropped",
      points: [
        { id: "p-t003setup", role: "setup", target: "chapter:2", design_status: "approved", prose_status: "not_written", instruction: "The lamp is lit at noon." },
        { id: "p-t003setup2", role: "setup", target: "chapter:5", design_status: "approved", prose_status: "not_written", instruction: "Someone trims the wick." },
        { id: "p-t003payoff", role: "payoff", target: "chapter:12", design_status: "approved", prose_status: "not_written" },
      ],
    },
    // A setup that names no chapter is kept as it is, under its thread, and said: nothing is lost, nothing is guessed.
    { id: "t-004", title: "The bell", kind: "setup", priority: "important", status: "open", setup: { chapter: "prologue", note: "A bell nobody rings." }, points: [] },
  ],
}, "Notes the author keeps.");

test("an old threads file becomes the multi-point format, key by key: ids, titles, notes, statuses (paid → resolved), chapters, setups and payoffs as points, unknown keys and the notes kept (A43)", () => {
  assert.equal(needsThreadsMigration(V1), true);
  const { content, report } = migrateLegacyThreadsFile(V1);
  assert.equal(content, V2);
  assert.equal(report.outcome, "migrated");
  assert.equal(report.threads, 4);
  assert.equal(report.points, 6);
  assert.deepEqual(report.converted, ["t-001", "t-002", "t-003"]);
  assert.deepEqual(report.resolved, ["t-001"]);
  assert.equal(report.kept.length, 1);
  assert.match(report.kept[0], /the setup of the thread t-004 names no chapter/);
  assert.match(report.kept[0], /prologue/);
  assert.deepEqual(report.problems, []);
  // The ids of the points are the same on every host and every conversion: valid point uids.
  for (const point of requireNarrativeThreads(content).threads.flatMap((thread) => thread.points)) assert.ok(engine.isUid(point.id, "point"), point.id);
});

test("a converted file is read whole by the multi-point reader and written back as it is; a second conversion changes nothing (idempotent)", () => {
  const { content } = migrateLegacyThreadsFile(V1);
  const reading = readNarrativeThreads(content);
  assert.deepEqual(reading.problems, []);
  const [watch, letter, lamp, bell] = reading.value.threads;
  assert.deepEqual([watch.id, watch.title, watch.status, watch.extra], ["t-001", "The keeper's watch", "resolved", { color: "blue" }]);
  assert.deepEqual(watch.points.map((point) => [point.id, point.role, point.target, point.designStatus, point.proseStatus, point.instruction]), [
    ["p-t001setup", "setup", "chapter:3", "approved", "to_verify", "The watch stops at midnight."],
    ["p-t001payoff", "payoff", "chapter:9", "approved", "to_verify", "The watch is found on the wreck."],
  ]);
  assert.deepEqual(watch.points[0].extra, { mood: "dark" });
  assert.ok(watch.points.every((point) => point.evidence === undefined), "no evidence is ever invented");
  assert.equal(letter.points[0].target, "chapter:004-the-letter");
  assert.equal(lamp.status, "dropped");
  assert.deepEqual(lamp.points.map((point) => point.id), ["p-t003setup", "p-t003setup2", "p-t003payoff"]);
  assert.deepEqual(bell.extra, { setup: { chapter: "prologue", note: "A bell nobody rings." } });
  assert.equal(reading.value.notes, "Notes the author keeps.");
  assert.equal(serializeNarrativeThreads(reading.value, content), content, "the next write of the format changes nothing");

  assert.equal(needsThreadsMigration(content), false);
  const again = migrateLegacyThreadsFile(content);
  assert.equal(again.content, content);
  assert.equal(again.report.outcome, "unchanged");
  assert.match(again.report.message, /already in the multi-point format/);
  assert.equal(again.report.points, 0);
});

test("the reader of the multi-point format says that an old file can be converted, and how; a file of an unknown version cannot be", () => {
  const [problem] = readNarrativeThreads(V1).problems;
  assert.match(problem, /^bible\/threads\.md is not in the multi-point format \(schema_version 2\)/);
  assert.match(problem, /can be converted/);
  assert.match(problem, /Convert to the multi-point format/);
  assert.match(problem, /edit_network with migrate: true/);
  assert.deepEqual(readNarrativeThreads(V1).value.threads, [], "nothing of it is read before it is converted");
  const newer = md({ type: "bible", schema_version: 3, threads: [] });
  assert.match(readNarrativeThreads(newer).problems[0], /schema_version is «3»/);
  assert.doesNotMatch(readNarrativeThreads(newer).problems[0], /can be converted/);
  assert.equal(needsThreadsMigration(newer), false);
  assert.equal(needsThreadsMigration(md({ type: "bible", schema_version: 1, threads: [] })), true);
  for (const nothing of [null, undefined, "", " \n"]) assert.equal(needsThreadsMigration(nothing), false);
});

test("a file that cannot be read whole is refused: no content, the reasons said, nothing guessed (A76)", () => {
  const cases = [
    ["---\nthreads: [\n---\n", /frontmatter cannot be read/],
    ["---\nthreads: nope\n---\n", /threads must be a list/],
    [md({ type: "bible", schema_version: 3, threads: [{ id: "t-001", title: "x" }] }), /schema_version «3»/],
    [md({ type: "bible", threads: ["not-a-thread"] }), /thread 1 is not a mapping/],
    [md({ type: "bible", threads: [{ title: "No id" }] }), /thread 1 has no id/],
    [md({ type: "bible", threads: [{ id: "t-001" }] }), /the thread t-001 has no title/],
    [md({ type: "bible", threads: [{ id: "t-001", title: "One" }, { id: "t-001", title: "Twice" }] }), /the thread t-001 appears twice/],
    [md({ type: "bible", threads: [{ id: "t-001", title: "One", points: "nope" }] }), /the points of the thread t-001 are not a list/],
    // What the multi-point format would refuse after the conversion is refused before it: a kind it does not know.
    [md({ type: "bible", threads: [{ id: "t-001", title: "One", kind: "omen", setup: { chapter: 1 } }] }), /kind must be one of/],
  ];
  for (const [content, reason] of cases) {
    const { content: written, report } = migrateLegacyThreadsFile(content);
    assert.equal(written, undefined, String(reason));
    assert.equal(report.outcome, "refused", String(reason));
    assert.match(report.problems.join(" | "), reason);
    assert.match(report.message, /cannot be converted/);
  }
  // A missing file has nothing to convert.
  assert.equal(migrateLegacyThreadsFile(null).report.outcome, "unchanged");
});

test("a thread that already has points keeps them, and its setup and payoff stay as they are, never read twice", () => {
  const file = md({ type: "bible", threads: [{ id: "t-001", title: "Half done", setup: { chapter: 1 }, points: [{ id: "p-aaaaaa01", role: "clue", target: "chapter:2" }] }] });
  const { content, report } = migrateLegacyThreadsFile(file);
  assert.equal(report.outcome, "migrated");
  const [thread] = requireNarrativeThreads(content).threads;
  assert.deepEqual(thread.points.map((point) => point.id), ["p-aaaaaa01"]);
  assert.deepEqual(thread.extra, { setup: { chapter: 1 } });
  assert.match(report.kept.join(" | "), /the thread t-001 already has points/);
  assert.deepEqual(report.converted, []);
});

test("a host that knows the book names the chapters by their stable ids, and a chapter it does not know is kept as the file wrote it", async () => {
  const outline = (n) => md({ type: "outline-chapter", id: `outline-chapter:00${n}`, number: n, title: `Chapter ${n}`, origin: "author", uid: `ch-c00000${n}` }, `Event ${n}.`);
  const sources = await loadGraphSources(new MemoryBookStore({ ...seedBookFiles({ chapters: 0 }), "outline/chapters/003.md": outline(3), "bible/threads.md": V1 }));
  const { content, report } = migrateLegacyThreadsFile(V1, { sources });
  assert.equal(report.outcome, "migrated");
  const targets = Object.fromEntries(requireNarrativeThreads(content).threads.flatMap((thread) => thread.points).map((point) => [point.id, point.target]));
  assert.equal(targets["p-t001setup"], "chapter:ch-c000003");
  assert.equal(targets["p-t001payoff"], "chapter:9");
  assert.equal(parseMarkdown(content).frontmatter.threads[0].points[0].target, "chapter:ch-c000003");
});
