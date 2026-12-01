import test from "node:test";
import assert from "node:assert/strict";
import * as memory from "../dist/editorial/memory/index.js";
import * as journal from "../dist/wildcards/journal.js";
import { mergeBookFileVersions } from "../dist/sync/files.js";
import { readBibleDecisions } from "../dist/book/bible.js";

// The editorial memory: the journal of the room (`bible/ideas.yml`) generalized to every agent (roles, statuses with their history, reopenings,
// fingerprints and clusters), an archive that keeps the decisions pruning would lose (`editorial/memory/archive.yml`), and what an agent is told of it.

const NOW = new Date("2026-11-28T08:00:00.000Z");
const DAY = 86_400_000;
const target = { kind: "chapter", label: "Chapter 3: The harbour", chapter: 3 };
const book = { kind: "book", label: "The book" };
const voice = { id: "wildcard:subversive", slug: "subversive", name: "The Subversive", group: "provocateur" };

function legacyIdea(id, title, text, decision) {
  return { id, kind: "idea", persona: voice, title, idea: text, why: "w", changes: { chapters: [3], secrets: [], summary: "s" }, risk: "r", audacity: 7, advisory: true, ...(decision ? { decision } : {}) };
}
function legacyEntry(id, at, ideas) {
  return { id, at, by: "author", target, preset: "creative-room", voices: ["subversive"], ideas };
}
const ideaOf = (text, id) => journal.parseIdeasJournal(text).entries.flatMap((entry) => entry.ideas).find((idea) => idea.id === id);

test("a journal written before the memory is read as it is: the statuses come from its decisions, and a write leaves it byte for byte", () => {
  const text = journal.appendIdeasJournal(null, legacyEntry("c1", "2026-11-27T10:00:00.000Z", [
    legacyIdea("i1", "Tide", "Let the tide narrate.", { verdict: "adopted", reason: "Lifts it.", by: "director", at: "2026-11-27T10:05:00.000Z" }),
    legacyIdea("i2", "Plan", "Orrin has a plan.", { verdict: "adapted", reason: "Core right.", by: "author", at: "2026-11-27T10:06:00.000Z", adaptation: "One paragraph only." }),
    legacyIdea("i3", "Backwards", "Tell it backwards.", { verdict: "rejected", reason: "Not this book.", by: "author", at: "2026-11-27T10:07:00.000Z" }),
    legacyIdea("i4", "Lamp", "The lamp speaks."),
  ]), NOW);
  const read = journal.parseIdeasJournal(text);
  assert.equal(journal.serializeIdeasJournal(read), text);
  assert.deepEqual(read.entries[0].ideas.map((idea) => memory.ideaStatusOf(idea)), ["accepted", "adapted", "rejected", "proposed"]);
  const { value, problems } = memory.readIdeaMemory(read.entries[0].ideas[0]);
  assert.deepEqual(problems, []);
  assert.equal(value.role, undefined, "a wildcard voice has no role");
  assert.equal(value.status, "accepted");
  assert.equal(value.fingerprint, memory.ideaFingerprint({ title: "Tide", idea: "Let the tide narrate." }));
  assert.deepEqual(value.history, []);
  assert.deepEqual(value.authors, []);
});

test("every agent records its ideas: records the legacy reader keeps, exact duplicates collapsed with every author, append-only", () => {
  const first = memory.recordContributionIdeas(null, {
    run: "run-abc123def456",
    round: 1,
    by: "editorial",
    target,
    ideas: [
      { role: "director", persona: { id: "director:main", slug: "director", name: "The Director" }, title: "Cut the prologue", idea: "Open on the storm, cut the prologue.", why: "Pace.", target_refs: ["chapter:ch-aaaaaaaa"] },
      { role: "weaver", title: "Cut the prologue!", idea: "open on the storm — cut the prologue", why: "The same." },
      { role: "reader", persona: { slug: "marta", name: "Marta" }, kind: "finding", title: "Lost", idea: "I lost track of who speaks in scene 2.", severity: "major" },
    ],
  }, NOW);
  const read = journal.parseIdeasJournal(first);
  assert.equal(read.entries.length, 1);
  const [entry] = read.entries;
  assert.equal(entry.by, "editorial");
  assert.equal(entry.run, "run-abc123def456");
  assert.equal(entry.round, 1);
  assert.equal(entry.ideas.length, 2, "the duplicate is one idea");
  const [director, reader] = entry.ideas;
  const memo = memory.readIdeaMemory(director).value;
  assert.equal(memo.role, "director");
  assert.equal(memo.status, "proposed");
  assert.deepEqual(memo.authors.map((author) => author.role), ["director", "weaver"]);
  assert.deepEqual(memo.target_refs, ["chapter:ch-aaaaaaaa"]);
  assert.equal(reader.kind, "finding");
  assert.equal(memory.readIdeaMemory(reader).value.role, "reader");
  assert.equal(journal.serializeIdeasJournal(journal.parseIdeasJournal(first)), first, "the legacy writer keeps them as they are");
  const second = memory.recordContributionIdeas(first, { run: "run-abc123def456", round: 2, by: "editorial", target, ideas: [{ role: "brainstormer", title: "A storm", idea: "A storm at sea." }] }, NOW);
  assert.deepEqual(journal.parseIdeasJournal(second).entries.map((value) => value.round), [1, 2]);
  assert.deepEqual(journal.parseIdeasJournal(second).entries[0], entry, "the first round is untouched");
  assert.throws(() => memory.recordContributionIdeas("entries: [unclosed", { by: "editorial", target, ideas: [{ idea: "x" }] }, NOW), { name: "IdeasMemoryError" });
});

test("statuses keep a history: accepted is not implemented, implemented is not verified, and an adaptation keeps the original", () => {
  let text = memory.recordContributionIdeas(null, { id: "contrib-1", by: "editorial", target, ideas: [{ role: "provocateur", title: "Tide", idea: "Let the tide narrate." }, { role: "brainstormer", title: "Plan", idea: "Orrin has a plan." }] }, NOW);
  const [tide, plan] = journal.parseIdeasJournal(text).entries[0].ideas;
  assert.match(memory.setIdeaStatus(text, tide.id, "accepted", { by: "weaver", reason: "x", at: "2026-11-28T09:00:00.000Z" }).problem, /director or the author/);
  assert.match(memory.setIdeaStatus(text, tide.id, "verified", { by: "auditor", reason: "x", at: "2026-11-28T09:00:00.000Z" }).problem, /implemented/);
  assert.match(memory.setIdeaStatus(text, "idea-nothing", "accepted", { by: "author", reason: "x", at: "2026-11-28T09:00:00.000Z" }).problem, /no idea/);
  text = memory.setIdeaStatus(text, tide.id, "accepted", { by: "director", reason: "It lifts the chapter.", at: "2026-11-28T09:00:00.000Z" }).content;
  let idea = ideaOf(text, tide.id);
  assert.equal(idea.decision.verdict, "adopted", "the decision the room has always read follows");
  assert.equal(memory.ideaStatusOf(idea), "accepted");
  assert.match(memory.setIdeaStatus(text, tide.id, "implemented", { by: "editorial", reason: "done", at: "2026-11-28T10:00:00.000Z" }).problem, /candidate or a changeset/);
  text = memory.setIdeaStatus(text, tide.id, "implemented", { by: "editorial", reason: "In the draft.", at: "2026-11-28T10:00:00.000Z", implemented_by: { changeset: "cs-abcdef123456" } }).content;
  text = memory.setIdeaStatus(text, tide.id, "verified", { by: "auditor", reason: "Read in chapter 3.", at: "2026-11-28T11:00:00.000Z", verified_by: { at: "2026-11-28T11:00:00.000Z", by: "auditor", evidence: "the tide speaks" } }).content;
  idea = ideaOf(text, tide.id);
  const memo = memory.readIdeaMemory(idea).value;
  assert.equal(memo.status, "verified");
  assert.deepEqual(memo.history.map((change) => [change.from, change.to, change.by]), [["proposed", "accepted", "director"], ["accepted", "implemented", "editorial"], ["implemented", "verified", "auditor"]]);
  assert.deepEqual(memo.implemented_by, { changeset: "cs-abcdef123456" });
  assert.equal(memo.verified_by.evidence, "the tide speaks");
  assert.equal(idea.decision.verdict, "adopted", "verified keeps the decision");
  assert.match(memory.setIdeaStatus(text, plan.id, "adapted", { by: "author", reason: "r", at: "2026-11-28T12:00:00.000Z" }).problem, /adaptation/);
  text = memory.setIdeaStatus(text, plan.id, "adapted", { by: "author", reason: "The core is right.", at: "2026-11-28T12:00:00.000Z", adaptation: "Orrin hints at a plan." }).content;
  const adapted = ideaOf(text, plan.id);
  assert.equal(adapted.idea, "Orrin has a plan.", "the original is kept");
  assert.equal(adapted.decision.adaptation, "Orrin hints at a plan.");
  assert.equal(memory.ideaStatusOf(adapted), "adapted");
  assert.deepEqual(memory.readIdeaMemory(adapted).value.history.map((change) => change.to), ["adapted"]);
  // A decided idea goes back to the table only through a reopening.
  assert.match(memory.setIdeaStatus(text, plan.id, "proposed", { by: "author", reason: "r", at: "2026-11-28T13:00:00.000Z" }).problem, /reopen/);
});

test("a rejected idea is not proposed again unless it is reopened, and the reopening keeps the decision in the history", () => {
  const text = journal.appendIdeasJournal(null, legacyEntry("c1", "2026-11-27T10:00:00.000Z", [legacyIdea("i3", "Backwards", "Tell it backwards.", { verdict: "rejected", reason: "Not this book.", by: "author", at: "2026-11-27T10:07:00.000Z" })]), NOW);
  const read = journal.parseIdeasJournal(text);
  const archive = memory.emptyIdeasArchive();
  const again = memory.isRejectedBefore({ title: "backwards!", idea: "Tell it  backwards" }, read, archive);
  assert.equal(again.rejected, true);
  assert.equal(again.reason, "Not this book.");
  assert.equal(again.record.id, "i3");
  const near = memory.isRejectedBefore({ title: "Backwards", idea: "Tell it backwards, slowly." }, read, archive);
  assert.equal(near.rejected, false, "similarity is not identity");
  assert.deepEqual(near.similar.map((record) => record.id), ["i3"]);
  assert.equal(memory.isRejectedBefore({ title: "Other", idea: "Something else entirely." }, read, archive).rejected, false);
  assert.match(memory.reopenIdea(read, "nope", { by: "author", reason: "r", at: "2026-11-28T09:00:00.000Z" }).problem, /no idea/);
  const reopened = memory.reopenIdea(read, "i3", { by: "author", reason: "The flood changes everything.", evidence: "chapter 9", at: "2026-11-28T09:00:00.000Z" });
  const idea = reopened.journal.entries[0].ideas[0];
  assert.equal(idea.decision, undefined);
  const memo = memory.readIdeaMemory(idea).value;
  assert.equal(memo.status, "proposed");
  assert.deepEqual(memo.history.map((change) => [change.from, change.to, change.by, change.reason]), [["proposed", "rejected", "author", "Not this book."], ["rejected", "proposed", "author", "The flood changes everything."]]);
  assert.deepEqual(memo.reopened, [{ at: "2026-11-28T09:00:00.000Z", by: "author", reason: "The flood changes everything.", evidence: "chapter 9" }]);
  assert.equal(memory.isRejectedBefore({ title: "Backwards", idea: "Tell it backwards." }, reopened.journal, archive).rejected, false);
  assert.deepEqual(journal.rejectedIdeas(reopened.journal), [], "the room is no longer told it was rejected");
  assert.match(memory.reopenIdea(reopened.journal, "i3", { by: "author", reason: "again", at: "2026-11-28T10:00:00.000Z" }).problem, /not decided/);
  // Two devices: one reopened the idea, the other still has the decision. Joined, the reopening holds, in either order.
  for (const merged of [journal.mergeIdeasJournals(text, reopened.content), journal.mergeIdeasJournals(reopened.content, text)]) {
    assert.equal(memory.ideaStatusOf(merged.entries[0].ideas[0]), "proposed");
    assert.equal(merged.entries[0].ideas[0].decision, undefined);
    assert.equal(memory.readIdeaMemory(merged.entries[0].ideas[0]).value.history.length, 2);
  }
});

test("similar ideas are clustered, never merged; exact duplicates collapse keeping every author", () => {
  const a = { id: "a", title: "Tide narrates", idea: "Let the tide narrate the night of the flood." };
  const b = { id: "b", title: "The tide speaks", idea: "The tide narrates the flood night." };
  const c = { id: "c", title: "Orrin", idea: "Give Orrin a plan of his own." };
  assert.equal(memory.similarIdeas(a, b), true);
  assert.equal(memory.similarIdeas(a, c), false);
  assert.ok(memory.ideaSimilarity(a, b) >= memory.IDEA_SIMILARITY_THRESHOLD);
  assert.notEqual(memory.ideaFingerprint(a), memory.ideaFingerprint(b));
  assert.equal(memory.ideaFingerprint({ title: "Tide  narrates!", idea: "let the TIDE narrate the night of the flood" }), memory.ideaFingerprint(a));
  const clusters = memory.clusterIdeas([a, b, c]);
  assert.deepEqual(clusters.map((cluster) => cluster.members), [["a", "b"]]);
  assert.match(clusters[0].id, /^cl-[0-9a-f]{16}$/);
  // Recorded, the similar ones share a cluster and stay two ideas, each with its own author.
  const text = memory.recordContributionIdeas(null, { id: "contrib-2", by: "editorial", target, ideas: [{ role: "provocateur", ...a }, { role: "reader", ...b }, { role: "director", ...c }] }, NOW);
  const ideas = journal.parseIdeasJournal(text).entries[0].ideas;
  assert.equal(ideas.length, 3);
  const [first, second, third] = ideas.map((idea) => memory.readIdeaMemory(idea).value);
  assert.ok(first.cluster && first.cluster === second.cluster);
  assert.equal(third.cluster, undefined);
  assert.deepEqual([first.authors.map((author) => author.role), second.authors.map((author) => author.role)], [["provocateur"], ["reader"]]);
});

test("compaction moves the decisions of old consultations to the archive, and no prune that writes the book drops a decision that is not archived", () => {
  const old = new Date(NOW.getTime() - 400 * DAY).toISOString();
  const long = "A very long idea. ".repeat(40);
  const legacy = journal.mergeIdeasJournals({ entries: [
    legacyEntry("old", old, [
      legacyIdea("o1", "Backwards", "Tell it backwards.", { verdict: "rejected", reason: "Not this book.", by: "author", at: old }),
      legacyIdea("o2", "Lamp", "The lamp speaks."),
      legacyIdea("o3", "Long", long, { verdict: "adopted", reason: "Yes.", by: "director", at: old }),
    ]),
    legacyEntry("new", "2026-11-27T10:00:00.000Z", [legacyIdea("n1", "Tide", "Let the tide narrate.")]),
  ] });
  assert.deepEqual(journal.pruneIdeasJournal(legacy, NOW).entries.map((entry) => entry.id), ["new"], "the legacy prune is what it always was");
  assert.deepEqual(journal.pruneIdeasJournal(legacy, NOW, { keepDecisions: true }).entries.map((entry) => entry.id), ["old", "new"]);
  const text = journal.serializeIdeasJournal(legacy);
  assert.deepEqual(journal.parseIdeasJournal(journal.appendIdeasJournal(text, legacyEntry("newer", "2026-11-28T07:00:00.000Z", []), NOW)).entries.map((entry) => entry.id), ["old", "new", "newer"]);
  assert.deepEqual(journal.parseIdeasJournal(mergeBookFileVersions(journal.IDEAS_JOURNAL_FILE, text, text, NOW)).entries.map((entry) => entry.id), ["old", "new"]);
  assert.equal(memory.ideasAwaitingArchive(legacy, NOW), 2);

  const compacted = memory.compactIdeasMemory(legacy, memory.emptyIdeasArchive(), NOW);
  assert.deepEqual(compacted.archived, ["o1", "o3"]);
  assert.deepEqual(compacted.journal.entries.map((entry) => entry.id), ["new"], "the old consultation goes once its decisions are archived; its undecided idea goes with it");
  const records = compacted.archive.records;
  assert.deepEqual(records.map((record) => [record.id, record.status, record.reason, record.by, record.at, record.voice, record.entry]), [
    ["o1", "rejected", "Not this book.", "author", old, "subversive", "old"],
    ["o3", "accepted", "Yes.", "director", old, "subversive", "old"],
  ]);
  assert.equal(records[0].fingerprint, memory.ideaFingerprint({ title: "Backwards", idea: "Tell it backwards." }));
  assert.ok(records[1].summary.length <= memory.IDEAS_ARCHIVE_SUMMARY_MAX_CHARS);
  assert.equal(records[0].archived_at, NOW.toISOString());
  assert.equal(memory.ideasAwaitingArchive(compacted.journal, NOW), 0);
  // The decision is still known: a rejected idea is not proposed again.
  assert.equal(memory.isRejectedBefore({ title: "Backwards", idea: "Tell it backwards." }, compacted.journal, compacted.archive).rejected, true);
  // A compaction with nothing to do changes nothing.
  const twice = memory.compactIdeasMemory(compacted.journal, compacted.archive, NOW);
  assert.deepEqual(twice.archived, []);
  assert.deepEqual(twice.archive, compacted.archive);
  // The two files, as one commit, each expecting what it read; nothing when there is nothing to archive.
  const changes = memory.ideasMemoryCompactionChanges({ journal: { content: text, hash: "h1" }, archive: null }, NOW);
  assert.deepEqual(changes.map((change) => [change.path, change.expectedHash]), [[journal.IDEAS_JOURNAL_FILE, "h1"], [memory.IDEAS_ARCHIVE_FILE, null]]);
  assert.deepEqual(memory.ideasMemoryCompactionChanges({ journal: { content: journal.serializeIdeasJournal(compacted.journal), hash: "h2" }, archive: { content: memory.serializeIdeasArchive(compacted.archive), hash: "h3" } }, NOW), []);
  assert.throws(() => memory.ideasMemoryCompactionChanges({ journal: { content: text, hash: "h1" }, archive: { content: "records: [unclosed", hash: "h4" } }, NOW), { name: "IdeasMemoryError" });
});

test("the archive is append-only and merges; only the author forgets, and a forgotten idea does not come back with an old copy", () => {
  const old = new Date(NOW.getTime() - 400 * DAY).toISOString();
  const older = new Date(NOW.getTime() - 500 * DAY).toISOString();
  const here = memory.compactIdeasMemory({ entries: [legacyEntry("old", old, [legacyIdea("o1", "Backwards", "Tell it backwards.", { verdict: "rejected", reason: "Not this book.", by: "author", at: old })])] }, memory.emptyIdeasArchive(), NOW);
  const there = memory.compactIdeasMemory({ entries: [legacyEntry("older", older, [legacyIdea("x1", "Lamp", "The lamp speaks.", { verdict: "rejected", reason: "Too whimsical.", by: "director", at: older })])] }, memory.emptyIdeasArchive(), new Date(NOW.getTime() + 1000));
  const merged = memory.mergeIdeasArchives(here.archive, there.archive);
  assert.deepEqual(merged.records.map((record) => record.id), ["o1", "x1"]);
  assert.deepEqual(memory.mergeIdeasArchives(there.archive, here.archive), merged);
  const text = memory.serializeIdeasArchive(merged);
  assert.match(text, /^# /);
  assert.deepEqual(memory.readIdeasArchive(text), { value: merged, problems: [] });
  assert.equal(memory.serializeIdeasArchive(memory.readIdeasArchive(text).value), text);
  const joined = memory.readIdeasArchive(mergeBookFileVersions(memory.IDEAS_ARCHIVE_FILE, memory.serializeIdeasArchive(here.archive), memory.serializeIdeasArchive(there.archive), NOW)).value;
  assert.deepEqual(joined.records.map((record) => record.id), ["o1", "x1"]);
  // What a later version adds to a record is kept.
  const extended = text.replace("    status: rejected\n", "    status: rejected\n    weight: 3\n");
  assert.match(memory.serializeIdeasArchive(memory.readIdeasArchive(extended).value), /weight: 3/);
  // Only the author forgets.
  assert.throws(() => memory.forgetIdeas({ journal: here.journal, archive: merged }, ["o1"], "director", NOW), { name: "IdeasMemoryError" });
  const forgotten = memory.forgetIdeas({ journal: here.journal, archive: merged }, ["o1"], "author", NOW);
  assert.deepEqual(forgotten.forgotten, ["o1"]);
  assert.deepEqual(forgotten.archive.records.map((record) => record.id), ["x1"]);
  assert.deepEqual(memory.mergeIdeasArchives(forgotten.archive, here.archive).records.map((record) => record.id), ["x1"], "the old copy does not bring it back");
  assert.equal(memory.isRejectedBefore({ title: "Backwards", idea: "Tell it backwards." }, forgotten.journal, forgotten.archive).rejected, false);
  // An archive that cannot be read is never written over, nor joined.
  assert.ok(memory.readIdeasArchive("records: [unclosed").problems.length > 0);
  assert.equal(mergeBookFileVersions(memory.IDEAS_ARCHIVE_FILE, "records: [unclosed", text, NOW), null);
});

test("retrieval: the same target first, then the same chapter, then the book; what matters most first; a compact and deterministic block", () => {
  let text = memory.recordContributionIdeas(null, { id: "c-ch3", by: "editorial", target, ideas: [
    { role: "director", title: "Quiet arrival", idea: "Make the arrival quieter.", target_refs: ["scene:sc-aaaaaaaa"] },
    { role: "brainstormer", title: "Storm", idea: "A storm breaks in chapter three." },
    { role: "weaver", title: "Ledger", idea: "Mira finds the ledger under the floor." },
    { role: "reader", title: "Drags", idea: "Chapter nine drags.", chapters: [9] },
    { role: "provocateur", title: "Backwards", idea: "Tell chapter three backwards." },
    { role: "auditor", title: "Checked", idea: "The dates of chapter three agree." },
  ] }, NOW);
  text = memory.recordContributionIdeas(text, { id: "c-book", by: "editorial", target: book, ideas: [{ role: "weaver", title: "Water", idea: "Every chapter ends on water." }] }, NOW);
  const ids = Object.fromEntries(journal.parseIdeasJournal(text).entries.flatMap((entry) => entry.ideas).map((idea) => [idea.title, idea.id]));
  text = memory.setIdeaStatus(text, ids.Ledger, "accepted", { by: "director", reason: "It pays off the cellar.", at: "2026-11-28T09:00:00.000Z" }).content;
  text = memory.setIdeaStatus(text, ids.Backwards, "rejected", { by: "author", reason: "It breaks the tone.", at: "2026-11-28T09:30:00.000Z" }).content;
  text = memory.setIdeaStatus(text, ids.Checked, "accepted", { by: "director", reason: "Fine.", at: "2026-11-28T09:40:00.000Z" }).content;
  text = memory.setIdeaStatus(text, ids.Checked, "implemented", { by: "editorial", reason: "Done.", at: "2026-11-28T09:50:00.000Z", implemented_by: { candidate: "cand-aaaaaaaaaaaa" } }).content;
  text = memory.setIdeaStatus(text, ids.Checked, "verified", { by: "auditor", reason: "Read.", at: "2026-11-28T09:55:00.000Z" }).content;
  const decisions = readBibleDecisions("---\ndecisions:\n  - id: d-001\n    decision: Mira never leaves the harbour.\n    reason: The ending depends on it.\n    by: author\n    status: locked\n    chapters: [3]\n  - id: d-002\n    decision: The council is corrupt.\n    by: author\n    status: locked\n    chapters: [7]\n---\n").value;
  const sources = { journal: journal.parseIdeasJournal(text), archive: memory.emptyIdeasArchive(), decisions };
  const query = { targetRefs: ["scene:sc-aaaaaaaa"], chapters: [3], limit: 20, maxChars: 4000 };
  const selection = memory.memoryForTarget(sources, query);
  assert.deepEqual(selection.records.map((record) => record.title), ["Quiet arrival", "Backwards", "Ledger", "d-001", "Storm", "Checked", "Water"]);
  assert.equal(selection.omitted, 0);
  assert.ok(!selection.records.some((record) => record.title === "Drags" || record.title === "d-002"), "what is about another chapter is left out");
  const block = memory.memoryBlock(selection, "en");
  assert.match(block, /^EDITORIAL MEMORY/);
  assert.match(block, /\[rejected\] «Backwards»[^\n]*why: It breaks the tone\./);
  assert.match(block, /\[accepted, not yet implemented\] «Ledger»[^\n]*why: It pays off the cellar\./);
  assert.match(block, /\[locked decision\] «d-001»: Mira never leaves the harbour\./);
  assert.equal(block, memory.memoryBlock(memory.memoryForTarget(sources, query), "en"), "deterministic");
  assert.doesNotMatch(block, /history/i);
  assert.match(memory.memoryBlock(selection, "it"), /^MEMORIA EDITORIALE/);
  assert.equal(memory.memoryBlock([], "en"), "");
  // Within a budget: what does not fit is counted and said.
  const small = memory.memoryForTarget(sources, { ...query, maxChars: 260 });
  assert.ok(small.records.length >= 1 && small.records.length < selection.records.length);
  assert.equal(small.omitted, selection.records.length - small.records.length);
  assert.match(memory.memoryBlock(small, "en"), /more not shown/);
  // Filters by role and status.
  assert.deepEqual(memory.memoryForTarget(sources, { ...query, statuses: ["rejected"] }).records.map((record) => record.title), ["Backwards"]);
  assert.deepEqual(memory.memoryForTarget(sources, { ...query, roles: ["weaver"] }).records.map((record) => record.title), ["Ledger", "Water"]);
  // The archive is part of the memory.
  const old = new Date(NOW.getTime() - 400 * DAY).toISOString();
  const archived = memory.compactIdeasMemory({ entries: [legacyEntry("old", old, [legacyIdea("o1", "Old tide", "An old tide idea.", { verdict: "rejected", reason: "Tried before.", by: "author", at: old })])] }, memory.emptyIdeasArchive(), NOW).archive;
  assert.ok(memory.memoryForTarget({ ...sources, archive: archived }, query).records.some((record) => record.id === "o1" && record.source === "archive"));
});
