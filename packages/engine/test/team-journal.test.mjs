import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// What the voices of the editorial team give, as records of the journal of the ideas: every one advisory, never a score, filed in the family of its voice
// (`provocateur` or `guardian`; the old `sentinel` read as a Guardian); and the journal (`bible/ideas.yml`) keeps every consultation and the latest decision of
// each idea, mergeable between devices — never dropping an idea for its group (R1) — with what a later version adds. Moved here from wildcards-ideas.

const {
  EDITORIAL_GUARDIAN_TOOL, EDITORIAL_IDEAS_TOOL, IDEAS_JOURNAL_FILE, IDEAS_JOURNAL_KEEP_DAYS, appendIdeasJournal, builtinTeamProfiles, isAcceptedDecision,
  mergeIdeasJournals, parseIdeasJournal, pruneIdeasJournal, readTeamVoiceReply, rejectedIdeas, serializeIdeasJournal, teamJournalIdeas, wildcardStableId,
} = engine;

const NOW = new Date("2026-11-28T08:00:00.000Z");
const persona = (slug) => builtinTeamProfiles("en").find((profile) => profile.slug === slug);
const target = { kind: "chapter", label: "Chapter 3: The harbour", chapter: 3 };

test("the contributions of a voice are records: advisory, without a score, in the family of the voice, with the chapters they name and stable ids", () => {
  const reply = { ideas: [
    { title: "Tell it from the lighthouse", idea: "The lighthouse narrates the night.", why: "Nobody expects it.", impact: "Chapter 3 becomes a monologue.", refs: ["chapter 3", "Chapter 7", "the debt"], risk: "Too odd for some." },
    { title: "No idea here" },
    { title: "The keeper's plan", idea: "The keeper acts first.", why: "Tension.", impact: "One beat more." },
  ] };
  const ideas = readTeamVoiceReply(reply, { profile: persona("subversive"), stepKey: "c1:subversive" });
  assert.equal(ideas.length, 2, "an item without an idea is left out");
  const records = teamJournalIdeas(ideas, persona("subversive"), { consultation: "c1" });
  const [first] = records;
  assert.equal(first.kind, "idea");
  assert.equal(first.advisory, true);
  assert.equal(first.persona.group, "provocateur");
  assert.equal(first.audacity, persona("subversive").audacity);
  assert.deepEqual(first.changes, { chapters: [3, 7], secrets: [], summary: "Chapter 3 becomes a monologue." });
  assert.equal("score" in first, false);
  // The same reply read again gives the same ids; another consultation other ids.
  assert.deepEqual(teamJournalIdeas(ideas, persona("subversive"), { consultation: "c1" }).map((entry) => entry.id), records.map((entry) => entry.id));
  assert.notDeepEqual(teamJournalIdeas(ideas, persona("subversive"), { consultation: "c2" }).map((entry) => entry.id), records.map((entry) => entry.id));
});

test("a Guardian defends, contests and improves — never a finding; no tool of a voice carries a score", () => {
  const reply = { preserve: [{ title: "The letter's silence", why: "It keeps the secret.", evidence: "«the letter from Marta»" }], contest: [{ title: "Not yet", target: "version", argument: "The letter is named before its time.", evidence: "chapter 3" }], improvements: [{ title: "A hint instead", idea: "Show the envelope, not the name.", why: "The reveal stays in chapter 9." }] };
  const ideas = readTeamVoiceReply(reply, { profile: persona("secrets-guardian"), stepKey: "c3:secrets-guardian" });
  const records = teamJournalIdeas(ideas, persona("secrets-guardian"), { consultation: "c3" });
  assert.deepEqual(records.map((entry) => entry.kind), ["preservation", "objection", "idea"]);
  assert.ok(records.every((entry) => entry.persona.group === "guardian"));
  assert.equal(records[0].evidence, "«the letter from Marta»");
  for (const tool of [EDITORIAL_IDEAS_TOOL, EDITORIAL_GUARDIAN_TOOL]) assert.equal(JSON.stringify(tool.parameters).match(/score|vote|grade|severity_of_finding/i), null, tool.name);
  assert.match(wildcardStableId("same"), /^[0-9a-f]{16}$/);
  assert.equal(wildcardStableId("same"), wildcardStableId("same"));
});

function entry(id, at, ideas, extra = {}) {
  return { id, at, by: "author", target, preset: "creative-room", voices: ["subversive"], ideas, ...extra };
}
function idea(id, decision) {
  return { id, kind: "idea", persona: { id: "provocateur:subversive", slug: "subversive", name: "The Subversive", group: "provocateur" }, title: `Idea ${id}`, idea: `Text of ${id}`, why: "w", changes: { chapters: [3], secrets: [], summary: "s" }, risk: "r", audacity: 7, advisory: true, ...(decision ? { decision } : {}) };
}

test("the journal of the ideas: written, read again the same, with a header that says nothing is applied by itself", () => {
  const text = appendIdeasJournal(null, entry("c1", "2026-11-27T10:00:00.000Z", [idea("i1", { verdict: "adopted", reason: "It lifts the chapter.", by: "director", at: "2026-11-27T10:05:00.000Z" })]), NOW);
  assert.equal(IDEAS_JOURNAL_FILE, "bible/ideas.yml");
  assert.match(text, /^# The journal of the ideas/);
  assert.doesNotMatch(text, /Fuori dal coro|wildcard/i);
  assert.match(text, /Nothing here is applied by itself/);
  assert.match(text, /^version: 1$/m);
  const read = parseIdeasJournal(text);
  assert.equal(read.entries.length, 1);
  assert.equal(read.entries[0].ideas[0].decision.verdict, "adopted");
  assert.equal(serializeIdeasJournal(read), text);
  assert.ok(isAcceptedDecision(read.entries[0].ideas[0].decision));
  assert.equal(isAcceptedDecision({ verdict: "rejected", reason: "", by: "author", at: NOW.toISOString() }), false);
});

test("two copies merge: every consultation once, and an idea decided on two devices keeps the latest decision", () => {
  const first = appendIdeasJournal(null, entry("c1", "2026-11-27T10:00:00.000Z", [idea("i1"), idea("i2")]), NOW);
  const here = appendIdeasJournal(first, entry("c1", "2026-11-27T10:00:00.000Z", [idea("i1", { verdict: "rejected", reason: "Too far.", by: "author", at: "2026-11-27T11:00:00.000Z" })]), NOW);
  const there = appendIdeasJournal(first, { ...entry("c1", "2026-11-27T10:00:00.000Z", [idea("i1", { verdict: "adapted", reason: "Kept the image only.", by: "author", at: "2026-11-27T12:00:00.000Z", adaptation: "Only the image." })]) }, NOW);
  const other = appendIdeasJournal(there, entry("c2", "2026-11-28T07:00:00.000Z", [idea("i9")]), NOW);
  const merged = mergeIdeasJournals(here, other);
  assert.deepEqual(merged.entries.map((value) => value.id), ["c1", "c2"]);
  const decided = merged.entries[0].ideas.find((value) => value.id === "i1").decision;
  assert.equal(decided.verdict, "adapted");
  assert.equal(decided.adaptation, "Only the image.");
  assert.equal(merged.entries[0].ideas.length, 2);
  assert.deepEqual(mergeIdeasJournals(other, here), merged);
});

test("what a later version adds is kept: unknown keys of a consultation and of an idea survive a read and a write", () => {
  const text = [
    "version: 7",
    "future: top-level is not kept, but nothing breaks",
    "entries:",
    "  - id: c1",
    "    at: 2026-11-27T10:00:00.000Z",
    "    by: author",
    "    target: { kind: chapter, label: Chapter 3, chapter: 3 }",
    "    voices: [subversive]",
    "    mood: tense",
    "    ideas:",
    "      - id: i1",
    "        kind: idea",
    "        persona: { id: wildcard:subversive, slug: subversive, name: The Subversive, group: provocateur }",
    "        title: T",
    "        idea: The idea",
    "        why: w",
    "        changes: { chapters: [3], secrets: [], summary: s }",
    "        risk: r",
    "        audacity: 7",
    "        weight: 0.5",
    "  - id: broken",
    "    at: not a date",
    "    by: author",
  ].join("\n");
  const read = parseIdeasJournal(text);
  assert.equal(read.entries.length, 1);
  assert.deepEqual(read.entries[0].extra, { mood: "tense" });
  assert.deepEqual(read.entries[0].ideas[0].extra, { weight: 0.5 });
  const written = serializeIdeasJournal(read);
  assert.match(written, /mood: tense/);
  assert.match(written, /weight: 0.5/);
  assert.deepEqual(parseIdeasJournal("::: not yaml :::"), { entries: [] });
  assert.deepEqual(parseIdeasJournal(""), { entries: [] });
});

test("pruned to the last year, keeping an older consultation while it holds a decision not archived yet, and the rejected ideas are given back newest first so the room does not propose them again", () => {
  const old = new Date(NOW.getTime() - (IDEAS_JOURNAL_KEEP_DAYS + 1) * 86_400_000).toISOString();
  const journal = mergeIdeasJournals(
    { entries: [entry("old", old, [idea("o1", { verdict: "rejected", reason: "old", by: "author", at: old })]), entry("undecided", old, [idea("u1")])] },
    { entries: [entry("c1", "2026-11-27T10:00:00.000Z", [idea("a", { verdict: "rejected", reason: "no", by: "director", at: "2026-11-27T10:00:00.000Z" }), idea("b", { verdict: "rejected", reason: "no", by: "author", at: "2026-11-27T11:00:00.000Z" }), idea("c", { verdict: "adopted", reason: "yes", by: "author", at: "2026-11-27T12:00:00.000Z" })])] },
  );
  assert.deepEqual(pruneIdeasJournal(journal, NOW).entries.map((value) => value.id), ["old", "c1"]);
  assert.deepEqual(rejectedIdeas(journal, 2), ["Idea b", "Idea a"]);
});

test("the families of the journal: a Guardian's idea, an old sentinel's and one of a group this version does not know are all read, and a sync merge drops none (R1, B35)", () => {
  const text = [
    "version: 1",
    "entries:",
    "  - id: c1",
    "    at: 2026-11-27T10:00:00.000Z",
    "    by: author",
    "    target: { kind: chapter, label: Chapter 3, chapter: 3 }",
    "    voices: [continuity-keeper]",
    "    ideas:",
    "      - id: old-sentinel",
    "        kind: finding",
    "        persona: { id: wildcard:continuity-keeper, slug: continuity-keeper, name: The Continuity Keeper, group: sentinel }",
    "        title: A date",
    "        idea: The storm lasts two days here.",
    "        why: w",
    "        changes: { chapters: [3], secrets: [], summary: s }",
    "        risk: r",
    "        audacity: 1",
    "      - id: new-guardian",
    "        kind: preservation",
    "        persona: { id: guardian:authors-advocate, slug: authors-advocate, name: The Author's Advocate, group: guardian }",
    "        title: The opening",
    "        idea: Keep the opening image.",
    "        why: w",
    "        changes: { chapters: [3], secrets: [], summary: s }",
    "        risk: r",
    "        audacity: 4",
    "      - id: future-group",
    "        kind: idea",
    "        persona: { id: researcher:x, slug: x, name: X, group: researcher }",
    "        title: Later",
    "        idea: A group of a later version.",
    "        why: w",
    "        changes: { chapters: [], secrets: [], summary: s }",
    "        risk: r",
    "        audacity: 5",
  ].join("\n");
  const read = parseIdeasJournal(text);
  const ideas = read.entries[0].ideas;
  assert.deepEqual(ideas.map((entry) => entry.id), ["old-sentinel", "new-guardian", "future-group"], "no idea is dropped for its group");
  assert.deepEqual(ideas.map((entry) => entry.persona.group), ["guardian", "guardian", "provocateur"]);
  const written = serializeIdeasJournal(read);
  assert.match(written, /group: guardian/);
  assert.match(written, /group: researcher/, "a group of a later version is written back as it was");
  // Two devices, one with the new writer's journal and one with the old file: the merge keeps every idea.
  const merged = mergeIdeasJournals(written, text);
  assert.equal(merged.entries[0].ideas.length, 3);
  assert.equal(parseIdeasJournal(serializeIdeasJournal(merged)).entries[0].ideas.length, 3);
});
