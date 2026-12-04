import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The limits on how many agents of one kind a run may have are sanity bounds for a request that comes from anywhere (the app, the MCP, a saga's settings). They must never be tighter than
// what the engine ships: a run that asks for every built-in Provocateur, Guardian, reader or auditor is valid, and one that asks for more than the limit says which kind it is and how many.

const NOW = "2026-12-05T09:00:00.000Z";
const request = (participants) => ({ preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:3", label: "Chapter 3" }, rounds: { count: 1, mode: "exact" }, participants });
const resolve = (participants, language = "en") => engine.resolveEditorialConfig({ request: request(participants), runId: "run-limits01", now: NOW, createdBy: "author", defaultLanguage: language });

for (const language of ["en", "it"]) {
  test(`a run may name every built-in Provocateur, Guardian, reader persona and auditor the engine ships (${language})`, () => {
    const provocateurs = engine.builtinTeamProfiles(language, "provocateur").map((profile) => profile.slug);
    const guardians = engine.builtinTeamProfiles(language, "guardian").map((profile) => profile.slug);
    const readers = engine.builtinReaderPersonas(language).map((persona) => persona.slug);
    const auditors = engine.builtinAuditors(language).map((auditor) => auditor.id);
    const { problems, config } = resolve({ provocateurs, guardians, readers, auditors, readerIdeaReview: false, researcher: false }, language);
    assert.deepEqual(problems, []);
    assert.deepEqual([config.participants.provocateurs.length, config.participants.guardians.length, config.participants.readers.length, config.participants.auditors.length], [provocateurs.length, guardians.length, readers.length, auditors.length]);
  });
}

test("the limits leave room for the voices a book adds to the built-in ones", () => {
  assert.ok(engine.EDITORIAL_MAX_PROVOCATEURS >= engine.builtinTeamProfiles("en", "provocateur").length + 4);
  assert.ok(engine.EDITORIAL_MAX_GUARDIANS >= engine.builtinTeamProfiles("en", "guardian").length + 4);
  assert.ok(engine.EDITORIAL_MAX_READERS >= engine.builtinReaderPersonas("en").length);
  assert.ok(engine.EDITORIAL_MAX_AUDITORS >= engine.builtinAuditors("en").length + 4);
});

test("more agents of one kind than the limit is a problem that says the kind, how many were asked and the limit, and nothing is cut in silence", () => {
  const many = Array.from({ length: engine.EDITORIAL_MAX_PROVOCATEURS + 1 }, (_, index) => `voice-${index}`);
  const { problems } = resolve({ provocateurs: many });
  assert.ok(problems.some((problem) => problem.startsWith("participants.provocateurs lists") && problem.includes(`${many.length} participants: at most ${engine.EDITORIAL_MAX_PROVOCATEURS}`)), problems.join(" | "));
});
