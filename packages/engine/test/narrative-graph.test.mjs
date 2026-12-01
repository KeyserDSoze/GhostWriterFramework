import test from "node:test";
import assert from "node:assert/strict";
import * as graph from "../dist/graph/index.js";
import { isUid } from "../dist/refs/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { loadBookSnapshot } from "../dist/book/snapshot.js";
import { parseMarkdown, renderMarkdown } from "../dist/markdown/frontmatter.js";
import { readBibleThreads, serializeBibleThreads } from "../dist/book/bible.js";

// The Narrative Graph: the threads v2 (and their migration from v1), the graph built from the canonical files of a book, its queries, its
// deterministic checks, what a reader may see of it, and the impact of a change.

const md = (frontmatter, body = "") => renderMarkdown(frontmatter, body);
const pad = (n) => String(n).padStart(3, "0");
const BOOK = "bk-book1aaaaaaa";
const BOOK4 = "bk-book4aaaaaaa";
const SAGA = "sg-saga1aaaaaaa";
const ch = (n) => `ch-c${String(n).padStart(6, "0")}`;
const sc = (n, s = 1) => `sc-s${pad(n)}${pad(s)}`;
const chapterAt = (n) => `chapter:${ch(n)}`;
const sceneAt = (n, s = 1) => `${chapterAt(n)}/scene:${sc(n, s)}`;
const isFrontmatterError = (error) => error?.name === "FrontmatterError";

// ─── Threads v2 and the migration from v1 ───────────────────────────────────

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
    title: The letter
    setup: { chapter: "chapter:004-the-letter", note: A letter nobody opens. }
    status: open
---

Notes the author keeps.
`;

test("a v1 file migrates to v2 keeping ids, notes, unknown keys and the body; a paid thread is only to verify; twice is the same", () => {
  const { content, report } = graph.migrateThreadsFile(V1);
  const document = parseMarkdown(content);
  const fm = document.frontmatter;
  assert.equal(fm.schema_version, 2);
  assert.equal(fm.custom_file_key, "keep me");
  assert.equal(document.body, "Notes the author keeps.");
  const [first, second] = fm.threads;
  assert.equal(first.id, "t-001");
  assert.equal(first.color, "blue");
  assert.equal(first.status, "resolved");
  assert.deepEqual(first.points.map((point) => [point.id, point.role, point.target, point.design_status, point.prose_status, point.instruction]), [
    ["p-t001setup", "setup", "chapter:3", "approved", "to_verify", "The watch stops at midnight."],
    ["p-t001payoff", "payoff", "chapter:9", "approved", "to_verify", "The watch is found on the wreck."],
  ]);
  assert.ok(first.points.every((point) => point.evidence === undefined), "no evidence is ever invented");
  // The v1 keys stay as the mirrors older versions read, with their unknown keys.
  assert.deepEqual(first.setup, { chapter: 3, note: "The watch stops at midnight.", mood: "dark" });
  assert.equal(second.status, "open");
  assert.deepEqual(second.points.map((point) => [point.role, point.target, point.prose_status]), [["setup", "chapter:004-the-letter", "not_written"]]);
  assert.equal(report.threads, 2);
  assert.equal(report.points, 3);
  assert.equal(report.changed, true);
  assert.deepEqual(report.converted, ["t-001", "t-002"]);

  const again = graph.migrateThreadsFile(content);
  assert.equal(again.content, content);
  assert.equal(again.report.changed, false);
  assert.equal(again.report.points, 0);

  // The typed reader gives the same points (the same deterministic ids) before and after the migration.
  const before = graph.readNarrativeThreads(V1);
  const after = graph.readNarrativeThreads(content);
  assert.deepEqual(before.problems, []);
  assert.deepEqual(after.problems, []);
  assert.deepEqual(before.value.threads.map((thread) => thread.points.map((point) => point.id)), after.value.threads.map((thread) => thread.points.map((point) => point.id)));
  assert.equal(before.value.schemaVersion, 1);
  assert.equal(after.value.schemaVersion, 2);
  assert.equal(before.value.threads[0].status, "resolved");
  assert.equal(before.value.threads[0].points[0].proseStatus, "to_verify");
  assert.equal(before.value.threads[0].points[0].designStatus, "approved");
  assert.deepEqual(after.value.threads[0].extra, { color: "blue" });
  // A key of a v1 setup the engine does not know goes with the point it describes: a later write regenerates the mirrors and keeps it.
  assert.deepEqual(after.value.threads[0].points[0].extra, { mood: "dark" });
  const rewritten = parseMarkdown(graph.serializeNarrativeThreads(after.value, content)).frontmatter.threads[0];
  assert.equal(rewritten.points[0].mood, "dark");
  assert.deepEqual(Object.keys(rewritten).slice(-2), ["color", "points"], "the keys of a thread come before its points");

  // The legacy ids are stable and valid point uids, whatever the id of the thread.
  assert.equal(graph.legacyPointId("t-001", "setup"), graph.legacyPointId("t-001", "setup"));
  for (const id of ["t-001", "T 12", "la-città-sommersa", "the very long thread id about the lighthouse keeper's daughter", "日本"]) {
    for (const which of ["setup", "payoff"]) assert.ok(isUid(graph.legacyPointId(id, which), "point"), `${id} ${which}`);
  }
  assert.notEqual(graph.legacyPointId("t-001", "setup"), graph.legacyPointId("t-001", "payoff"));

  // An older version still reads the essentials of the migrated file.
  const old = readBibleThreads(content);
  assert.equal(old.value.threads[0].setup.chapter, 3);
  assert.equal(old.value.threads[0].payoff.chapter, 9);

  assert.throws(() => graph.migrateThreadsFile("---\nthreads: [\n---\n"), isFrontmatterError);
  assert.throws(() => graph.migrateThreadsFile("---\nthreads: nope\n---\n"), isFrontmatterError);
});

const V2 = md({
  type: "bible",
  id: "bible:threads",
  title: "Threads",
  schema_version: 2,
  file_extra: { a: 1 },
  threads: [
    {
      id: "t-001",
      title: "The father's fate",
      kind: "mystery",
      priority: "essential",
      status: "active",
      secret_ref: "secret:father-alive",
      character_refs: ["character:elena"],
      expected_resolution: { chapter: "chapter:22", resolution_extra: "x" },
      thread_extra: "kept",
      points: [
        { id: "p-aaaaaa01", role: "setup", target: "chapter:3", design_status: "approved", prose_status: "implemented", instruction: "Plant the watch.", point_extra: [1, 2], evidence: { quote: "The watch stopped.", ref: "chapter:3", text_hash: "abc", evidence_extra: true } },
        { id: "p-aaaaaa02", role: "clue", target: chapterAt(8), instruction: "A letter dated after the funeral." },
        { id: "p-aaaaaa03", role: "payoff", target: "chapter:21", instruction: "He walks in." },
        { id: "p-aaaaaa04", role: "payoff", target: "chapter:22", instruction: "The family reunites.", intentional: { reason: "two endings", reason_extra: 1 } },
      ],
    },
  ],
}, "Body notes.");

test("a v2 file round-trips keeping unknown keys at every level, and writes the v1 mirrors older versions read", () => {
  const reading = graph.readNarrativeThreads(V2);
  assert.deepEqual(reading.problems, []);
  const thread = reading.value.threads[0];
  assert.equal(thread.kind, "mystery");
  assert.equal(thread.priority, "essential");
  assert.equal(thread.status, "active");
  assert.equal(thread.secretRef, "secret:father-alive");
  assert.deepEqual(thread.characterRefs, ["character:elena"]);
  assert.deepEqual(thread.extra, { thread_extra: "kept" });
  assert.deepEqual(thread.expectedResolution.extra, { resolution_extra: "x" });
  assert.deepEqual(thread.points[0].extra, { point_extra: [1, 2] });
  assert.deepEqual(thread.points[0].evidence.extra, { evidence_extra: true });
  assert.equal(thread.points[0].evidence.textHash, "abc");
  assert.equal(thread.points[1].designStatus, "approved");
  assert.equal(thread.points[1].proseStatus, "not_written");
  assert.deepEqual(thread.points[3].intentional.extra, { reason_extra: 1 });

  const written = graph.serializeNarrativeThreads(reading.value, V2);
  const document = parseMarkdown(written);
  const fm = document.frontmatter;
  assert.equal(fm.schema_version, 2);
  assert.deepEqual(fm.file_extra, { a: 1 });
  assert.equal(document.body, "Body notes.");
  const out = fm.threads[0];
  assert.equal(out.thread_extra, "kept");
  assert.equal(out.expected_resolution.resolution_extra, "x");
  assert.deepEqual(out.points[0].point_extra, [1, 2]);
  assert.equal(out.points[0].evidence.evidence_extra, true);
  assert.equal(out.points[3].intentional.reason_extra, 1);
  assert.equal(out.points[1].design_status, "approved");
  // The mirrors: the first setup-like point and the last payoff-like point that name a chapter by number.
  assert.deepEqual(out.setup, { chapter: 3, note: "Plant the watch." });
  assert.deepEqual(out.payoff, { chapter: 22, note: "The family reunites." });
  // A caller that knows the numbers of the chapters named by uid gives them to the mirrors.
  const resolved = parseMarkdown(graph.serializeNarrativeThreads(reading.value, V2, { chapterNumber: (ref) => (ref === chapterAt(8) ? 1 : undefined) })).frontmatter;
  assert.deepEqual(resolved.threads[0].setup, { chapter: 1, note: "A letter dated after the funeral." });
  // Serializing what was read again changes nothing.
  assert.equal(graph.serializeNarrativeThreads(graph.readNarrativeThreads(written).value, written), written);
  // An older version reads the essentials.
  const old = readBibleThreads(written).value.threads[0];
  assert.equal(old.setup.chapter, 3);
  assert.equal(old.payoff.chapter, 22);
  // A file the reader cannot trust is never rewritten.
  assert.throws(() => graph.serializeNarrativeThreads(reading.value, "---\nthreads: [\n---\n"), isFrontmatterError);
  assert.throws(() => graph.requireNarrativeThreads(md({ schema_version: 2, threads: [{ id: "t-001", title: "x", kind: "omen", points: [] }] })), isFrontmatterError);
});

test("a v2 file rewritten by an older version is detected: the points are rebuilt from the mirrors and the problem is said", () => {
  // The same file with statuses an older version accepts: it rewrites the file, keeps the keys of the file and drops the points.
  const openFile = V2.replace("status: active", "status: open");
  const written = graph.serializeNarrativeThreads(graph.readNarrativeThreads(openFile).value, openFile);
  const rewritten = serializeBibleThreads(readBibleThreads(written).value, written);
  assert.equal(parseMarkdown(rewritten).frontmatter.threads[0].points, undefined);
  assert.equal(parseMarkdown(rewritten).frontmatter.schema_version, 2);

  const reading = graph.readNarrativeThreads(rewritten);
  assert.deepEqual(reading.downgraded, ["t-001"]);
  assert.match(reading.problems.join(" | "), /rewritten by an older version: intermediate points may be lost \(restore them from the history\)/);
  assert.deepEqual(reading.value.threads[0].points.map((point) => [point.id, point.role, point.target]), [
    [graph.legacyPointId("t-001", "setup"), "setup", "chapter:3"],
    [graph.legacyPointId("t-001", "payoff"), "payoff", "chapter:22"],
  ]);
  assert.throws(() => graph.requireNarrativeThreads(rewritten), isFrontmatterError);

  // A thread whose points name chapters only by uid has no mirror: the count the file keeps tells the loss all the same.
  const uidOnly = md({ type: "bible", schema_version: 2, threads: [{ id: "t-001", title: "Only uids", status: "open", points: [{ id: "p-bbbbbb01", role: "setup", target: chapterAt(2) }] }] });
  const uidWritten = graph.serializeNarrativeThreads(graph.readNarrativeThreads(uidOnly).value, uidOnly);
  const uidRewritten = serializeBibleThreads(readBibleThreads(uidWritten).value, uidWritten);
  assert.deepEqual(graph.readNarrativeThreads(uidRewritten).downgraded, ["t-001"]);

  // The author accepts the loss: the migration rebuilds the points and says so.
  const repaired = graph.migrateThreadsFile(rewritten);
  assert.deepEqual(repaired.report.downgraded, ["t-001"]);
  assert.deepEqual(graph.readNarrativeThreads(repaired.content).problems, []);
  assert.equal(graph.migrateThreadsFile(repaired.content).report.changed, false);
});

test("new threads and points get the next id and stable uids, with the defaults of the format", () => {
  const { value } = graph.readNarrativeThreads(V2);
  // The v1 view of v2 threads, for the code that still reads `BibleThread`: paid when resolved, setup and payoff from the mirrors.
  assert.deepEqual(graph.bibleThreadsFromNarrative(value), [{ id: "t-001", title: "The father's fate", setup: { chapter: 3, note: "Plant the watch." }, payoff: { chapter: 22, note: "The family reunites." }, status: "open" }]);
  assert.equal(graph.bibleThreadsFromNarrative({ ...value, threads: [{ ...value.threads[0], status: "resolved" }] })[0].status, "paid");
  assert.equal(graph.bibleThreadsFromNarrative({ ...value, threads: [{ ...value.threads[0], status: "dropped" }] })[0].status, "dropped");
  assert.equal(graph.nextNarrativeThreadId(value.threads), "t-002");
  assert.equal(graph.nextNarrativeThreadId([]), "t-001");
  const point = graph.newThreadPoint({ role: "clue", target: chapterAt(4), instruction: "A second clue." });
  assert.ok(isUid(point.id, "point"));
  assert.equal(point.designStatus, "approved");
  assert.equal(point.proseStatus, "not_written");
  assert.deepEqual(point.threads, []);
  const thread = graph.newNarrativeThread({ title: "A new promise", kind: "promise" }, value.threads);
  assert.equal(thread.id, "t-002");
  assert.equal(thread.priority, "important");
  assert.equal(thread.status, "open");
});

// ─── A book with its graph ──────────────────────────────────────────────────

const PAYOFF_TEXT = "Elena's father walks into the harbor, alive.";
const RED_HERRING_TEXT = "Marco suspects that Elena killed him.";
const CLUE_QUOTE = "The letter was dated the ninth of March.";

function threadsFile() {
  return md({
    type: "bible",
    id: "bible:threads",
    title: "Threads",
    schema_version: 2,
    threads: [
      {
        id: "t-001", title: "The father's fate", kind: "mystery", priority: "essential", status: "active", secret_ref: "secret:father-alive", character_refs: ["character:elena"],
        points: [
          { id: "p-setup00001", role: "setup", target: chapterAt(1), instruction: "The funeral of Elena's father." },
          { id: "p-setup00003", role: "setup", target: chapterAt(3), instruction: "His watch is not in the coffin." },
          { id: "p-clue000008", role: "clue", target: sceneAt(8), threads: ["t-002"], instruction: "A letter in his hand, dated after the funeral.", prose_status: "verified", evidence: { quote: CLUE_QUOTE, ref: sceneAt(8) } },
          { id: "p-redh000010", role: "red_herring", target: chapterAt(10), instruction: RED_HERRING_TEXT },
          { id: "p-part000018", role: "partial_payoff", target: chapterAt(18), instruction: "Someone has been tending his grave." },
          { id: "p-payo000021", role: "payoff", target: chapterAt(21), instruction: PAYOFF_TEXT },
          { id: "p-payo000022", role: "payoff", target: chapterAt(22), instruction: "Why he hid: the debt to the harbor." },
        ],
      },
      {
        id: "t-002", title: "Elena and Marco", kind: "relationship", status: "active", character_refs: ["character:elena", "character:marco"],
        points: [
          { id: "p-rel0000002", role: "setup", target: chapterAt(2), instruction: "They meet at the funeral." },
          { id: "p-rel0000020", role: "payoff", target: chapterAt(20), instruction: "Marco asks Elena to forgive him." },
        ],
      },
      {
        id: "t-003", title: "The lighthouse promise", kind: "promise", status: "open", expected_resolution: { book: `book:${BOOK4}` },
        points: [
          { id: "p-prom000005", role: "promise", target: chapterAt(5), instruction: "Elena swears to light the lamp again." },
          { id: "p-prom0b4003", role: "payoff", target: `book:${BOOK4}/chapter:ch-b4000003`, instruction: "The lamp is lit again." },
        ],
      },
      { id: "t-004", title: "The missing key", status: "open", points: [{ id: "p-key0000004", role: "setup", target: chapterAt(4), instruction: "A key nobody can place." }] },
      { id: "t-005", title: "The flashback", status: "open", points: [{ id: "p-fb00000002", role: "payoff", target: chapterAt(2) }, { id: "p-fb00000006", role: "setup", target: chapterAt(6) }] },
      { id: "t-006", title: "Told backwards", status: "open", non_linear: true, points: [{ id: "p-nl00000002", role: "payoff", target: chapterAt(2) }, { id: "p-nl00000006", role: "setup", target: chapterAt(6) }] },
      { id: "t-007", title: "On purpose", status: "open", points: [{ id: "p-op00000002", role: "payoff", target: chapterAt(2), intentional: { reason: "A cold open." } }, { id: "p-op00000006", role: "setup", target: chapterAt(6) }] },
      { id: "t-008", title: "Broken references", status: "open", points: [{ id: "p-br00000001", role: "setup", target: "chapter:ch-zzzzzzzz" }, { id: "p-br00000002", role: "clue", target: "scene:nohash" }, { id: "p-br00000003", role: "payoff", target: "chapter:7" }] },
      { id: "t-009", title: "The question of the sea", kind: "question", status: "open", intentional_open: { reason: "The book ends on it.", by: "author", at: "2026-11-30" }, points: [{ id: "p-sea0000009", role: "setup", target: chapterAt(9) }] },
      { id: "t-010", title: "Paid too soon", status: "resolved", points: [{ id: "p-ps00000003", role: "setup", target: chapterAt(3) }] },
    ],
  }, "The threads of the book.");
}

const CONTRACT_8 = {
  objective: "Elena finds the letter",
  preconditions: ["Elena is alone in the house"],
  must: [
    { id: "must-1", text: "Elena reads the date on the letter", refs: ["character:elena"], locked: true },
    { id: "must-2", text: "Marco is not told", refs: ["character:marco"] },
  ],
  must_not: [{ id: "not-1", text: "Do not say that the father lives", refs: ["secret:father-alive"] }],
  may: [{ id: "may-1", text: "It rains" }],
  results: ["Elena hides the letter"],
  freedom: "The weather and the hour",
  refs: ["thread:t-001"],
  evidence: [{ requirement: "must-1", quote: CLUE_QUOTE, target: sceneAt(8), status: "implemented", checked_at: "2026-11-30", text_hash: "x" }],
};

const SCENE_PLAN_8 = [
  {
    id: sc(8), title: "The drawer", pov: "character:elena", goal: "Find the letter", beats: ["She opens the drawer"],
    dialogue_intents: [{ speakers: ["character:elena", "character:marco"], aim: "Elena deflects", hides: "the letter", subtext: "fear", exact_line: { text: "It's nothing.", binding: true } }],
    tension: 6,
    contract: { objective: "She keeps the letter", must: [{ id: "must-1", text: "She pockets the letter", refs: [] }] },
  },
];

function outlineFiles(count) {
  const files = {};
  for (let n = 1; n <= count; n += 1) {
    const design = n === 8 ? { goal: "The letter", contract: CONTRACT_8, scene_plan: SCENE_PLAN_8, curve: { tension: 6, curiosity: 8, custom: { dread: 7 } } } : n === 9 ? { curve: { tension: 4 } } : undefined;
    files[`outline/chapters/${pad(n)}.md`] = md({ type: "outline-chapter", id: `outline-chapter:${pad(n)}`, number: n, title: `Chapter ${n}`, origin: "author", uid: ch(n), ...(design ? { design } : {}) }, `Event ${n}.`);
  }
  return files;
}

function writtenChapter(n, slug, scenes) {
  const folder = `${pad(n)}-${slug}`;
  const files = { [`chapters/${folder}/chapter.md`]: md({ type: "chapter", id: `chapter:${folder}`, number: n, title: `Chapter ${n}`, uid: ch(n) }, `# Chapter ${n}`) };
  scenes.forEach((text, index) => {
    files[`chapters/${folder}/${pad(index + 1)}-scene.md`] = md({ type: "paragraph", id: `paragraph:${folder}:${pad(index + 1)}-scene`, chapter: `chapter:${folder}`, number: index + 1, title: `Scene ${index + 1}`, uid: sc(n, index + 1) }, text);
  });
  return files;
}

function bookFiles() {
  return {
    ...seedBookFiles({ chapters: 0 }),
    "book.md": md({ type: "book", id: "book", title: "The Glass Harbor", language: "en", uid: BOOK, saga: `saga:${SAGA}` }, "# Book"),
    ...outlineFiles(24),
    ...writtenChapter(8, "the-letter", [`Elena opened the drawer. ${CLUE_QUOTE} She folded it twice.`]),
    ...writtenChapter(21, "the-return", ["The door opened on the harbor wind."]),
    "bible/threads.md": threadsFile(),
    "bible/arcs.md": md({
      type: "bible", id: "bible:arcs", title: "Arcs",
      arcs: [{
        id: "arc-elena00001", title: "Elena learns to trust", kind: "character", subject_refs: ["character:elena"], scope: "saga",
        initial_state: "She trusts no one", desire: "The truth", need: "Forgiveness", motivation: "Her father", inner_conflict: "Love and anger", outer_conflict: "The harbor",
        stages: [
          { id: "p-stage00001", target: chapterAt(8), kind: "test", state: "She hides the letter", change: "She chooses silence" },
          { id: "p-stage00002", target: chapterAt(21), kind: "transformation", state: "She trusts Marco", change: "She speaks" },
        ],
        final_state_planned: "She trusts again", shape: "positive", per_book: [{ book: `book:${BOOK4}`, state: "Her trust is tested" }], related_threads: ["t-002"],
      }],
    }),
    "bible/knowledge.md": md({
      type: "bible", id: "bible:knowledge", title: "Knowledge",
      propositions: [
        {
          id: "kn-father0001", statement: "Elena's father is alive", truth: true, secret_ref: "secret:father-alive", visibility: "private",
          holders: [
            { who: "character:elena", state: "knows", from: chapterAt(1) },
            { who: "character:marco", state: "believes_false", belief: "Elena killed her father", from: chapterAt(10) },
            { who: "reader", state: "suspects", from: chapterAt(18) },
            { who: "reader", state: "knows", from: chapterAt(21) },
          ],
        },
        { id: "kn-harbor0001", statement: "The harbor floods every spring", truth: true, visibility: "reader_safe", holders: [{ who: "reader", state: "knows", from: chapterAt(2) }] },
      ],
    }),
    "bible/causality.md": md({
      type: "bible", id: "bible:causality", title: "Causality",
      links: [
        { id: "cz-loop000001", cause: "timeline-event:the-wreck", effect: "timeline-event:the-storm", kind: "causes", necessary: true, world_rule: "The harbor relives the night of the wreck." },
        { id: "cz-cyc0000001", cause: "timeline-event:the-letter", effect: "timeline-event:the-funeral", kind: "causes" },
        { id: "cz-cyc0000002", cause: "timeline-event:the-funeral", effect: "timeline-event:the-letter", kind: "motivates" },
      ],
    }),
    "bible/glossary.md": md({ type: "bible", id: "bible:glossary", title: "Glossary", terms: [{ id: "g-001", term: "the Keeper", kind: "nickname", refers_to: "character:marco", translations: { it: "il Guardiano" }, scope: "saga" }] }),
    "characters/elena.md": md({ type: "character", id: "character:elena", name: "Elena Vale", voice: { register: "plain", sentence_length: "short", lexicon: ["tide", "glass"], evolution: [{ from: chapterAt(21), change: "Softer, longer sentences" }], approved_examples: ["I keep what I find."] } }, "Elena."),
    "characters/marco.md": md({ type: "character", id: "character:marco", name: "Marco Dorr" }, "Marco."),
    "secrets/father-alive.md": md({ type: "secret", id: "secret:father-alive", title: "The father is alive", reveal_in: chapterAt(21), holders: ["character:elena"] }, "He faked his death to escape the harbor's debt."),
    "timelines/events/the-storm.md": md({ type: "timeline-event", id: "timeline-event:the-storm", title: "The storm", date: "1899-03-01", causes: ["timeline-event:the-wreck"] }),
    "timelines/events/the-wreck.md": md({ type: "timeline-event", id: "timeline-event:the-wreck", title: "The wreck", date: "1899-03-02", enables: [chapterAt(8)] }),
    "timelines/events/the-letter.md": md({ type: "timeline-event", id: "timeline-event:the-letter", title: "The letter" }),
    "timelines/events/the-funeral.md": md({ type: "timeline-event", id: "timeline-event:the-funeral", title: "The funeral" }),
  };
}

async function loadBook(files = bookFiles()) {
  const store = new MemoryBookStore(files);
  const sources = await graph.loadGraphSources(store, await loadBookSnapshot(store));
  const built = graph.buildNarrativeGraph(sources, sources.uidIndex);
  const order = graph.graphReadingOrder(sources, { books: [BOOK, "bk-book2aaaaaaa", "bk-book3aaaaaaa", BOOK4] });
  return { store, sources, built, order };
}

const edge = (built, id) => built.edges.find((entry) => entry.id === id);
const node = (built, id) => built.nodes.find((entry) => entry.id === id);

test("the graph holds several setups, an intermediate clue, two payoffs, a point shared by two threads and a point in another book", async () => {
  const { sources, built } = await loadBook();
  assert.deepEqual(sources.threads.problems, []);
  assert.equal(sources.book.uid, BOOK);
  // Deterministic: the same sources give the same graph.
  assert.deepEqual(graph.buildNarrativeGraph(sources, sources.uidIndex), built);

  assert.equal(node(built, "thread:t-001").kind, "thread");
  assert.equal(node(built, "thread:t-001").attributes.threadKind, "mystery");
  const fatherEdges = built.edges.filter((entry) => entry.via === "thread:t-001" && entry.role);
  assert.deepEqual(fatherEdges.map((entry) => entry.kind), ["setup", "setup", "clue", "red_herring", "payoff", "payoff", "payoff"]);
  assert.deepEqual(fatherEdges.filter((entry) => entry.role === "payoff").map((entry) => entry.target), [chapterAt(21), chapterAt(22)]);
  assert.equal(edge(built, "thread:t-001/point:p-part000018").role, "partial_payoff");

  // One record, two threads: the same point, the same target, from both.
  const shared = edge(built, "thread:t-002/point:p-clue000008");
  assert.ok(shared);
  assert.equal(shared.target, `scene:${sc(8)}`);
  assert.equal(shared.target, edge(built, "thread:t-001/point:p-clue000008").target);
  assert.equal(shared.provenance.path, "bible/threads.md");
  assert.equal(edge(built, "thread:t-001/point:p-clue000008").designStatus, "approved");
  assert.equal(edge(built, "thread:t-001/point:p-clue000008").proseStatus, "verified");

  // The promise meant to close in book 4.
  const crossBook = edge(built, "thread:t-003/point:p-prom0b4003");
  assert.equal(crossBook.target, `book:${BOOK4}/chapter:ch-b4000003`);
  assert.equal(crossBook.attributes.crossBook, true);
  assert.ok(built.edges.some((entry) => entry.kind === "cross_book" && entry.source === "thread:t-003" && entry.target === `book:${BOOK4}`));
  assert.equal(node(built, `book:${BOOK4}`).scope, "saga");
  assert.equal(node(built, chapterAt(8)).kind, "chapter");
  assert.equal(node(built, `scene:${sc(8)}`).kind, "scene");
});

test("chapterThreads tells what leads to a chapter, what it plants or pays off, and what depends on it later", async () => {
  const { built, order } = await loadBook();
  const result = graph.chapterThreads(built, chapterAt(8), order);
  assert.deepEqual(result.here.items.map((entry) => entry.id), ["thread:t-001/point:p-clue000008", "thread:t-002/point:p-clue000008"]);
  assert.deepEqual(result.incoming.items.map((entry) => entry.id), ["thread:t-001/point:p-setup00001", "thread:t-002/point:p-rel0000002", "thread:t-001/point:p-setup00003"]);
  assert.deepEqual(result.outgoing.items.map((entry) => entry.id), [
    "thread:t-001/point:p-redh000010",
    "thread:t-001/point:p-part000018",
    "thread:t-002/point:p-rel0000020",
    "thread:t-001/point:p-payo000021",
    "thread:t-001/point:p-payo000022",
  ]);
  const page = graph.chapterThreads(built, chapterAt(8), order, { offset: 1, limit: 2 });
  assert.deepEqual(page.outgoing.items.map((entry) => entry.id), ["thread:t-001/point:p-part000018", "thread:t-002/point:p-rel0000020"]);
  assert.equal(page.outgoing.total, 5);
  assert.equal(page.outgoing.more, true);
  // The limit of a page is capped.
  assert.equal(graph.chapterThreads(built, chapterAt(8), order, { limit: 1_000_000 }).outgoing.limit, graph.GRAPH_PAGE_MAX);
});

test("the deterministic checks say what does not hold, and leave alone what is deferred or intentional", async () => {
  const { sources, built, order } = await loadBook();
  const { findings } = graph.checkNarrativeGraph(sources, built, { order });
  const of = (code, ref) => findings.filter((finding) => finding.code === code && (!ref || finding.refs.includes(ref)));

  assert.equal(of("missing_payoff", "thread:t-004").length, 1);
  assert.equal(of("missing_payoff", "thread:t-004")[0].severity, "warning");
  assert.equal(of("missing_payoff", "thread:t-003").length, 0, "a promise deferred to book 4 is no missing payoff");
  assert.equal(of("missing_payoff", "thread:t-009").length, 0, "an intentional open thread is no missing payoff");

  assert.equal(of("payoff_before_setup", "thread:t-005").length, 1);
  assert.equal(of("payoff_before_setup", "thread:t-005")[0].severity, "warning");
  for (const thread of ["thread:t-006", "thread:t-007"]) {
    const [finding] = of("payoff_before_setup", thread);
    assert.equal(finding.severity, "info", thread);
    assert.equal(finding.intentional, true, thread);
  }
  assert.equal(of("payoff_before_setup", "thread:t-001").length, 0);

  assert.equal(of("missing_ref", "thread:t-008/point:p-br00000001").length, 1);
  assert.equal(of("missing_ref", "thread:t-008/point:p-br00000002").length, 1);
  assert.equal(of("missing_ref", "thread:t-008/point:p-br00000001")[0].severity, "error");
  assert.equal(of("legacy_ref", "thread:t-008/point:p-br00000003").length, 1);
  assert.equal(of("legacy_ref", "thread:t-008/point:p-br00000003")[0].severity, "warning");

  assert.equal(of("inconsistent_status", "thread:t-010").length, 1, "resolved without a payoff");
  // A requirement of a contract is named `<contract>#<requirement>`.
  assert.equal(of("contract_unimplemented", `${chapterAt(8)}/contract:chapter#must-2`).length, 1);
  assert.equal(of("contract_unimplemented", `${chapterAt(8)}/contract:chapter#must-1`).length, 0, "must-1 has its evidence");
  assert.equal(of("contract_unimplemented", `${chapterAt(8)}/scene:${sc(8)}/contract:scene#must-1`).length, 1, "the written scene's own contract has none");
  assert.equal(of("reveal_before_threshold").length, 0);

  // The cycle the world allows is said as intentional; the other one is an error.
  const cycles = of("causal_cycle");
  assert.equal(cycles.length, 2);
  const allowed = cycles.find((finding) => finding.refs.includes("causal:cz-loop000001"));
  assert.equal(allowed.severity, "info");
  assert.equal(allowed.intentional, true);
  const forbidden = cycles.find((finding) => finding.refs.includes("causal:cz-cyc0000001"));
  assert.equal(forbidden.severity, "error");

  // Refs into a book the caller may not open are said, only when the caller says which books it may open.
  assert.equal(of("cross_book_unauthorized").length, 0);
  const restricted = graph.checkNarrativeGraph(sources, built, { order, allowedBooks: [SAGA] }).findings.filter((finding) => finding.code === "cross_book_unauthorized");
  assert.ok(restricted.some((finding) => finding.refs.includes("thread:t-003/point:p-prom0b4003")));
  assert.equal(graph.checkNarrativeGraph(sources, built, { order, allowedBooks: [SAGA, BOOK4] }).findings.filter((finding) => finding.code === "cross_book_unauthorized").length, 0);

  // Every finding has an English message and an Italian one.
  for (const finding of findings) {
    assert.ok(finding.message.length > 10, finding.code);
    assert.equal(graph.graphCheckText(finding, "en"), finding.message);
    assert.notEqual(graph.graphCheckText(finding, "it"), finding.message, finding.code);
  }
  // Errors first, then warnings, then the rest: a capped list never drops an error for a warning.
  const ranks = findings.map((finding) => ({ error: 0, warning: 1, info: 2 })[finding.severity]);
  assert.deepEqual(ranks, [...ranks].sort((left, right) => left - right));
});

test("the other checks: a point recorded twice, prose verified without evidence, knowledge used before it is acquired", async () => {
  const files = bookFiles();
  files["bible/threads.md"] = md({ type: "bible", schema_version: 2, threads: [
    { id: "t-001", title: "First", status: "active", points: [
      { id: "p-dup0000001", role: "setup", target: chapterAt(1) },
      { id: "p-same000001", role: "clue", target: chapterAt(2), instruction: "The same clue." },
      { id: "p-same000002", role: "clue", target: chapterAt(2), instruction: "The  same clue." },
      { id: "p-ver0000001", role: "payoff", target: chapterAt(3), prose_status: "verified" },
    ] },
    { id: "t-002", title: "Second", status: "active", points: [{ id: "p-dup0000001", role: "setup", target: chapterAt(4) }, { id: "p-pay0000002", role: "payoff", target: chapterAt(5) }] },
  ] });
  files["bible/knowledge.md"] = md({ type: "bible", propositions: [{ id: "kn-debt000001", statement: "Marco owes the harbor", holders: [
    { who: "character:marco", state: "lies_about", from: chapterAt(3) },
    { who: "character:marco", state: "knows", from: chapterAt(6) },
    { who: "character:elena", state: "knows", from: chapterAt(9), until: chapterAt(4) },
  ] }] });
  files["outline/chapters/002.md"] = md({ type: "outline-chapter", number: 2, title: "Chapter 2", origin: "author", uid: ch(2), design: { contract: { objective: "The debt", must: [{ id: "must-1", text: "Marco pays what he owes", refs: ["character:marco", "knowledge:kn-debt000001"] }] } } }, "Event 2.");
  const { sources, built, order } = await loadBook(files);
  const findings = graph.checkNarrativeGraph(sources, built, { order }).findings;
  const of = (code) => findings.filter((finding) => finding.code === code);
  const duplicates = of("duplicate_point");
  assert.ok(duplicates.some((finding) => finding.severity === "error" && finding.refs.includes("thread:t-001/point:p-dup0000001") && finding.refs.includes("thread:t-002/point:p-dup0000001")));
  assert.ok(duplicates.some((finding) => finding.severity === "warning" && finding.refs.includes("thread:t-001/point:p-same000002")));
  assert.ok(of("inconsistent_status").some((finding) => finding.refs.includes("thread:t-001/point:p-ver0000001")));
  const knowledge = of("knowledge_before_acquisition");
  assert.ok(knowledge.some((finding) => finding.data.variant === "lie_before_knowing" && finding.refs.includes("character:marco")));
  assert.ok(knowledge.some((finding) => finding.data.variant === "until_before_from" && finding.refs.includes("character:elena")));
  assert.ok(knowledge.some((finding) => finding.data.variant === "contract" && finding.refs.includes(`${chapterAt(2)}/contract:chapter#must-1`)));
  for (const finding of [...duplicates, ...knowledge]) assert.notEqual(graph.graphCheckText(finding, "it"), finding.message);
});

test("a payoff of a secret's thread planned before the secret's reveal is said", async () => {
  const files = bookFiles();
  files["secrets/father-alive.md"] = files["secrets/father-alive.md"].replace(`reveal_in: ${chapterAt(21)}`, `reveal_in: ${chapterAt(22)}`);
  const { sources, built, order } = await loadBook(files);
  const findings = graph.checkNarrativeGraph(sources, built, { order }).findings.filter((finding) => finding.code === "reveal_before_threshold");
  assert.deepEqual(findings.map((finding) => finding.refs[1]), ["thread:t-001/point:p-payo000021"]);
});

test("unresolvedThreads separates what is open from what is deferred to a later book and what is left open on purpose", async () => {
  const { sources, order } = await loadBook();
  const result = graph.unresolvedThreads(sources, { bookUid: BOOK, order });
  assert.deepEqual(result.unresolved.items.map((entry) => entry.id), ["t-004"]);
  assert.deepEqual(result.deferred.items.map((entry) => entry.id), ["t-003"]);
  assert.deepEqual(result.intentional.items.map((entry) => entry.id), ["t-009"]);
  assert.match(result.deferred.items[0].reason, /book/);
});

test("design and prose status are separate: when the text changes, the evidence stays and the prose becomes stale", async () => {
  const { store, sources, built, order } = await loadBook();
  const texts = await graph.loadEvidenceTexts(store, sources, [sceneAt(8)]);
  const before = graph.threadEvidenceStatus(sources.threads.value, texts);
  assert.deepEqual(before.changed, []);

  // The author rewrites the scene: the quote is gone.
  const scenePath = "chapters/008-the-letter/001-scene.md";
  store.write(scenePath, store.files.get(scenePath).replace(CLUE_QUOTE, "The letter had no date at all."));
  const changedTexts = await graph.loadEvidenceTexts(store, sources, [sceneAt(8)]);
  const after = graph.threadEvidenceStatus(sources.threads.value, changedTexts);
  assert.deepEqual(after.changed, [{ thread: "t-001", point: "p-clue000008", from: "verified", to: "stale" }]);
  const clue = after.value.threads[0].points[2];
  assert.equal(clue.proseStatus, "stale");
  assert.equal(clue.designStatus, "approved");
  assert.equal(clue.evidence.quote, CLUE_QUOTE);

  const written = parseMarkdown(graph.serializeNarrativeThreads(after.value, threadsFile())).frontmatter.threads[0].points[2];
  assert.equal(written.prose_status, "stale");
  assert.equal(written.design_status, "approved");
  assert.equal(written.evidence.quote, CLUE_QUOTE);

  const stale = graph.checkNarrativeGraph(sources, built, { order, texts: changedTexts }).findings.filter((finding) => finding.code === "stale_evidence");
  assert.ok(stale.some((finding) => finding.refs.includes("thread:t-001/point:p-clue000008")));
  assert.ok(stale.some((finding) => finding.refs.includes(`${chapterAt(8)}/contract:chapter#must-1`)));

  // The contract of the chapter: the evidence of must-1 is stale, must-2 has none, nothing is deleted.
  const contract = sources.outline.find((entry) => entry.number === 8).contract;
  const status = graph.contractEvidenceStatus(contract, changedTexts);
  assert.deepEqual(status.requirements.map((entry) => [entry.id, entry.status]), [["must-1", "stale"], ["must-2", "missing"]]);
  assert.equal(status.evidence.length, 1);
  assert.equal(status.evidence[0].quote, CLUE_QUOTE);
  assert.deepEqual(graph.contractEvidenceStatus(contract, texts).requirements.map((entry) => entry.status), ["implemented", "missing"]);
});

test("who knows what, and when: the reader at chapter 12 does not know the truth, Marco believes the false version", async () => {
  const { sources, order } = await loadBook();
  const reader12 = graph.knowledgeAt(sources, "reader", chapterAt(12), order);
  assert.deepEqual(reader12.items.map((entry) => entry.proposition), ["kn-harbor0001"]);
  assert.ok(!JSON.stringify(reader12).includes("alive"));
  assert.equal(reader12.items[0].truth, true);

  const marco12 = graph.knowledgeAt(sources, "character:marco", chapterAt(12), order);
  const marco = marco12.items.find((entry) => entry.proposition === "kn-father0001");
  assert.equal(marco.state, "believes_false");
  assert.equal(marco.belief, "Elena killed her father");
  assert.equal(marco.truth, undefined);
  assert.equal(graph.knowledgeAt(sources, "character:marco", chapterAt(9), order).items.some((entry) => entry.proposition === "kn-father0001"), false);

  const elena = graph.knowledgeAt(sources, "character:elena", chapterAt(1), order).items.find((entry) => entry.proposition === "kn-father0001");
  assert.equal(elena.state, "knows");
  assert.equal(elena.truth, true);

  const reader19 = graph.knowledgeAt(sources, "reader", chapterAt(19), order).items.find((entry) => entry.proposition === "kn-father0001");
  assert.equal(reader19.state, "suspects");
  assert.equal(reader19.truth, undefined);
  const reader21 = graph.knowledgeAt(sources, "reader", chapterAt(21), order).items;
  assert.equal(reader21.find((entry) => entry.proposition === "kn-father0001").state, "knows");
  assert.equal(reader21.find((entry) => entry.proposition === "kn-father0001").truth, true);
  // The secret's own ledger is a source too (derived, never written): the reader knows its truth from the reveal.
  assert.ok(reader21.some((entry) => entry.proposition === "secret.father-alive" && entry.derived === true));

  const state = graph.characterStateAt(sources, "character:elena", chapterAt(9), order);
  assert.equal(state.arcs.items[0].stage.id, "p-stage00001");
  assert.equal(state.arcs.items[0].next.id, "p-stage00002");
  assert.ok(state.knowledge.items.some((entry) => entry.proposition === "kn-father0001" && entry.state === "knows"));
  assert.deepEqual(graph.characterStateAt(sources, "character:elena", chapterAt(9)).arcs, state.arcs, "the reading order of the book when none is given");
  assert.deepEqual(graph.characterStateAt(sources, "character:elena", chapterAt(21), order).voice.map((step) => step.change), ["Softer, longer sentences"]);
});

test("a reader's projection at chapter 12 holds neither the truth nor the labels of what is still hidden", async () => {
  const { sources, built, order } = await loadBook();
  const projected = graph.projectGraph(built, sources, { kind: "reader", position: chapterAt(12), order });
  const json = JSON.stringify(projected);
  for (const hidden of ["alive", "red_herring", PAYOFF_TEXT, RED_HERRING_TEXT, "The father's fate", "father-alive", "Elena killed her father", "She trusts Marco"]) {
    assert.ok(!json.includes(hidden), `the projection says «${hidden}»`);
  }
  // What the reader has read is there, without what would give the mystery away.
  const clue = projected.edges.find((entry) => entry.id === "thread:t-001/point:p-clue000008");
  assert.equal(clue.kind, "clue");
  assert.equal(clue.label, undefined);
  // The same point shared by a thread that is no mystery keeps the mystery's label hidden too.
  assert.equal(projected.edges.find((entry) => entry.id === "thread:t-002/point:p-clue000008").label, undefined);
  assert.ok(!json.includes("dated after the funeral"));
  assert.equal(projected.edges.find((entry) => entry.id === "thread:t-001/point:p-redh000010").kind, "clue");
  assert.equal(projected.nodes.find((entry) => entry.id === "thread:t-001").label, "Thread t-001");
  assert.ok(!projected.edges.some((entry) => entry.id === "thread:t-001/point:p-payo000021"));
  assert.ok(projected.nodes.some((entry) => entry.id === "knowledge:kn-harbor0001"));
  assert.ok(!projected.nodes.some((entry) => entry.id === "knowledge:kn-father0001"));
  // Threads that are not mysteries keep their titles and labels.
  assert.equal(projected.nodes.find((entry) => entry.id === "thread:t-002").label, "Elena and Marco");
  // How a thread or an arc ends is not said before the reader gets there.
  assert.equal(projected.nodes.find((entry) => entry.id === "thread:t-002").attributes.status, undefined);
  assert.equal(projected.nodes.find((entry) => entry.id === "arc:arc-elena00001").attributes.shape, undefined);
  assert.equal(graph.projectGraph(built, sources, { kind: "reader", position: chapterAt(22), order }).nodes.find((entry) => entry.id === "arc:arc-elena00001").attributes.shape, "positive");

  // The text for a prompt is built from the projection.
  const text = graph.projectGraphText(built, sources, { kind: "reader", position: chapterAt(12), order });
  assert.ok(text.length > 0);
  assert.ok(!text.includes("alive"));
  assert.ok(!text.includes(PAYOFF_TEXT));

  // After the reveal the truth is there.
  const late = JSON.stringify(graph.projectGraph(built, sources, { kind: "reader", position: chapterAt(22), order }));
  assert.ok(late.includes(PAYOFF_TEXT));
  assert.ok(late.includes("Elena's father is alive"));
  // The author sees everything; an agent at the threshold sees what the reader sees at that point.
  assert.deepEqual(graph.projectGraph(built, sources, { kind: "author" }), built);
  assert.ok(!JSON.stringify(graph.projectGraph(built, sources, { kind: "agent", secrets: "threshold", position: chapterAt(12), order })).includes(PAYOFF_TEXT));
  assert.ok(JSON.stringify(graph.projectGraph(built, sources, { kind: "agent", secrets: "author" })).includes(PAYOFF_TEXT));
  const pub = JSON.stringify(graph.projectGraph(built, sources, { kind: "public" }));
  assert.ok(!pub.includes("alive"));
  assert.ok(!pub.includes("Marco suspects"));
});

test("arcs, promises, causality, voices and the glossary are nodes and edges of the graph, and can be asked", async () => {
  const { sources, built, order } = await loadBook();
  assert.equal(node(built, "arc:arc-elena00001").scope, "saga");
  assert.equal(edge(built, "arc:arc-elena00001/point:p-stage00001").kind, "arc_stage");
  assert.equal(edge(built, "arc:arc-elena00001/point:p-stage00001").target, chapterAt(8));
  assert.equal(node(built, "thread:t-003").attributes.threadKind, "promise");
  assert.equal(edge(built, "causal:cz-loop000001").kind, "cause");
  assert.equal(edge(built, "causal:cz-cyc0000002").kind, "motivation");
  assert.ok(built.edges.some((entry) => entry.kind === "cause" && entry.source === "timeline-event:the-storm" && entry.target === "timeline-event:the-wreck" && entry.provenance.path === "timelines/events/the-storm.md"));
  assert.ok(built.edges.some((entry) => entry.kind === "enables" && entry.source === "timeline-event:the-wreck" && entry.target === chapterAt(8)));
  assert.equal(node(built, "voice:elena").kind, "voice");
  assert.ok(built.edges.some((entry) => entry.source === "voice:elena" && entry.target === chapterAt(21) && entry.kind === "arc_stage"));
  assert.equal(node(built, "glossary:g-001").label, "the Keeper");
  assert.ok(built.edges.some((entry) => entry.source === "glossary:g-001" && entry.target === "character:marco"));
  assert.equal(node(built, `${chapterAt(8)}/contract:chapter`).kind, "contract");
  assert.equal(node(built, `${chapterAt(8)}/scene:${sc(8)}/contract:scene`).kind, "contract");
  assert.equal(node(built, chapterAt(8)).attributes["curve.curiosity"], 8);
  assert.equal(node(built, chapterAt(8)).attributes["curve.dread"], 7);
  assert.ok(built.edges.some((entry) => entry.kind === "knowledge" && entry.source === "character:marco" && entry.target === "knowledge:kn-father0001" && entry.attributes.state === "believes_false"));

  const around = graph.incomingOutgoing(built, "character:marco");
  assert.ok(around.incoming.items.some((entry) => entry.source === "glossary:g-001"));
  assert.ok(around.outgoing.items.some((entry) => entry.kind === "knowledge"));
  const deep = graph.incomingOutgoing(built, "thread:t-002", { depth: 99 });
  assert.equal(deep.depth, graph.GRAPH_DEPTH_MAX);
  assert.ok(deep.outgoing.total >= graph.incomingOutgoing(built, "thread:t-002").outgoing.total);

  const obligations = graph.sceneObligations(sources, built, `scene:${sc(8)}`, order);
  assert.equal(obligations.contract.objective, "She keeps the letter");
  assert.deepEqual(obligations.chapterContract.must.map((item) => item.id), ["must-1", "must-2"]);
  assert.deepEqual(obligations.chapterContract.mustNot.map((item) => item.id), ["not-1"]);
  assert.deepEqual(obligations.chapterContract.may.map((item) => item.id), ["may-1"]);
  assert.deepEqual(obligations.points.items.map((entry) => entry.id), ["thread:t-001/point:p-clue000008", "thread:t-002/point:p-clue000008"]);
  assert.deepEqual(obligations.secrets.items.map((entry) => [entry.slug, entry.revealChapter]), [["father-alive", 21]]);
  assert.ok(obligations.limits.items.some((entry) => entry.who === "character:marco" && entry.proposition === "kn-father0001" && entry.until === chapterAt(10)));
  assert.equal(obligations.plan.title, "The drawer");
  assert.equal(graph.sceneObligations(sources, built, `scene:${sc(8)}`, order, { limit: 1 }).limits.items.length, 1);
  assert.ok(graph.sceneObligations(sources, built, `scene:${sc(8)}`, order, { limit: 1 }).limits.more);

  const series = graph.curveSeries({ planned: sources.outline.filter((entry) => entry.curve).map((entry) => ({ chapter: entry.ref, values: entry.curve })), perceived: [] });
  assert.deepEqual(series.chapters.map((entry) => entry.chapter), [chapterAt(8), chapterAt(9)]);
  assert.equal(series.indicative, true);
});

test("removing a character flags her thread points, her arc, the contracts that name her and what she knows, with the chapters to look at", async () => {
  const files = {
    ...seedBookFiles({ chapters: 0 }),
    "book.md": md({ type: "book", id: "book", title: "Small", language: "en", uid: BOOK }, "# Book"),
    ...outlineFiles(24),
    "bible/threads.md": md({ type: "bible", schema_version: 2, threads: [
      { id: "t-001", title: "Elena's letter", status: "active", character_refs: ["character:elena"], points: [
        { id: "p-elena00008", role: "clue", target: chapterAt(8), instruction: "Elena hides the letter." },
        { id: "p-elena00021", role: "payoff", target: chapterAt(21), instruction: "Elena shows the letter." },
      ] },
      { id: "t-002", title: "The storm", status: "active", points: [{ id: "p-storm00005", role: "setup", target: chapterAt(5) }, { id: "p-storm00006", role: "payoff", target: chapterAt(6) }] },
    ] }),
    "bible/arcs.md": md({ type: "bible", arcs: [{ id: "arc-elena00001", title: "Elena's trust", subject_refs: ["character:elena"], stages: [{ id: "p-stage00002", target: chapterAt(21), kind: "transformation", state: "She trusts" }] }] }),
    "bible/knowledge.md": md({ type: "bible", propositions: [{ id: "kn-letter0001", statement: "The letter is forged", truth: true, holders: [{ who: "character:elena", state: "knows" }] }] }),
    "characters/elena.md": md({ type: "character", id: "character:elena", name: "Elena Vale" }, "Elena."),
  };
  const { sources, built, order } = await loadBook(files);
  const impact = graph.analyzeNarrativeImpact(built, sources, { removeEntity: "character:elena" }, order);
  const refsOf = (kind) => impact.items.filter((item) => item.kind === kind).map((item) => item.ref);
  assert.deepEqual(refsOf("point"), ["thread:t-001/point:p-elena00008", "thread:t-001/point:p-elena00021"]);
  assert.deepEqual(refsOf("thread"), ["thread:t-001"]);
  assert.deepEqual(refsOf("arc"), ["arc:arc-elena00001"]);
  // The contract of chapter 8 names her; so does the plan of its scene (her point of view, her lines).
  assert.deepEqual(refsOf("contract"), [`${chapterAt(8)}/contract:chapter`, `${chapterAt(8)}/scene:${sc(8)}/contract:scene`]);
  assert.deepEqual(refsOf("knowledge"), ["knowledge:kn-letter0001"]);
  assert.equal(impact.items.find((item) => item.kind === "arc").severity, "blocking");
  assert.ok(impact.items.every((item) => item.reason.length > 0 && typeof item.deterministic === "boolean"));
  assert.deepEqual(impact.affectedChapters, [chapterAt(8), chapterAt(21)]);
  assert.equal(impact.total, impact.items.length, "nothing is left out below the limit");

  const removed = graph.analyzeNarrativeImpact(built, sources, { removedPoints: ["p-elena00021"] }, order);
  assert.ok(removed.items.some((item) => item.ref === "thread:t-001" && item.severity !== "info"));
  const chapter = graph.analyzeNarrativeImpact(built, sources, { removeChapter: chapterAt(21) }, order);
  assert.ok(chapter.items.some((item) => item.ref === "thread:t-001/point:p-elena00021" && item.severity === "blocking"));
  assert.ok(chapter.items.some((item) => item.ref === "arc:arc-elena00001/point:p-stage00002"));
});

test("a renumbering keeps every point named by uid resolved, while a point named by number is reported", async () => {
  const chapterFile = (number, folder) => md({ type: "chapter", id: `chapter:${folder}`, number, title: "The storm", uid: "ch-renum00003" }, "# The storm");
  const sceneFile = (folder) => md({ type: "paragraph", id: `paragraph:${folder}:001-arrival`, chapter: `chapter:${folder}`, number: 1, title: "Arrival", uid: "sc-renum00003" }, "They arrive.");
  const threads = md({ type: "bible", schema_version: 2, threads: [{ id: "t-001", title: "The storm", status: "active", points: [
    { id: "p-uid0000001", role: "setup", target: "chapter:ch-renum00003" },
    { id: "p-uid0000002", role: "clue", target: "chapter:ch-renum00003/scene:sc-renum00003" },
    { id: "p-num0000003", role: "payoff", target: "chapter:3" },
  ] }] });
  const before = await loadBook({ ...seedBookFiles({ chapters: 0 }), "chapters/003-the-storm/chapter.md": chapterFile(3, "003-the-storm"), "chapters/003-the-storm/001-arrival.md": sceneFile("003-the-storm"), "bible/threads.md": threads });
  const after = await loadBook({ ...seedBookFiles({ chapters: 0 }), "chapters/005-the-storm/chapter.md": chapterFile(5, "005-the-storm"), "chapters/005-the-storm/001-arrival.md": sceneFile("005-the-storm"), "bible/threads.md": threads });

  const findings = ({ sources, built, order }) => graph.checkNarrativeGraph(sources, built, { order }).findings;
  const beforeFindings = findings(before);
  assert.ok(beforeFindings.some((finding) => finding.code === "legacy_ref" && finding.refs.includes("thread:t-001/point:p-num0000003")));
  assert.ok(!beforeFindings.some((finding) => finding.code === "missing_ref"));

  const afterFindings = findings(after);
  assert.ok(afterFindings.some((finding) => finding.code === "missing_ref" && finding.refs.includes("thread:t-001/point:p-num0000003")));
  assert.ok(!afterFindings.some((finding) => (finding.code === "missing_ref" || finding.code === "legacy_ref") && finding.refs.some((ref) => ref.includes("p-uid"))));
  assert.equal(edge(after.built, "thread:t-001/point:p-uid0000001").target, "chapter:ch-renum00003");
  assert.equal(after.order.position("chapter:ch-renum00003").chapter, 5);
  assert.equal(edge(after.built, "thread:t-001/point:p-uid0000002").target, "scene:sc-renum00003");
  assert.equal(after.order.position("scene:sc-renum00003").chapter, 5);
  assert.equal(before.order.position("scene:sc-renum00003").chapter, 3);
});

test("every list of a query is a page and a page has a hard cap", () => {
  const items = Array.from({ length: 1200 }, (_, index) => index);
  assert.deepEqual(graph.graphPage(items, { offset: 10, limit: 3 }).items, [10, 11, 12]);
  assert.equal(graph.graphPage(items).limit, graph.GRAPH_PAGE_DEFAULT);
  assert.equal(graph.graphPage(items, { limit: 99_999 }).items.length, graph.GRAPH_PAGE_MAX);
  assert.equal(graph.graphPage(items, { offset: -5, limit: 0 }).offset, 0);
  assert.equal(graph.graphPage(items, { offset: 1199, limit: 10 }).more, false);
});
