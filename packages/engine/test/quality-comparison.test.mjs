import test from "node:test";
import assert from "node:assert/strict";
import * as quality from "../dist/quality/index.js";

// Comparing versions: deltas per criterion with unknown scores kept unknown, regressions tracked, findings new and resolved, blockers that no average can
// compensate, the best valid version (an earlier round's, or the base, when the latest is not valid), and blind pairs without provenance, reproducible from
// their seed.

const { blindPair, builtinAuditors, compareVersions, createQualityFinding, transitionFinding, unblind } = quality;

const NOW = "2026-12-01T10:00:00.000Z";
const TARGET = { bookId: "book-1", chapterId: "003-the-fire", sourcePath: "chapters/003-the-fire/001-smoke.md" };
const finding = (overrides) => createQualityFinding({ category: "narrative-continuity", severity: "medium", description: "A problem.", evidence: "The passage.", target: TARGET, auditor: { id: "auditor:continuity-keeper", version: 1 }, ...overrides }, NOW);

test("deltas per criterion, regressions tracked with their evidence, and an unknown score stays unknown, never 0", () => {
  const comparison = compareVersions({
    base: { id: "base", scores: { clarity: { score: 7 }, tension: { score: 6 }, voice: { score: null } }, findings: [] },
    candidates: [{ id: "round-1", scores: { clarity: { score: 8 }, tension: { score: 5, evidence: "The chase is summarised." }, voice: { score: 7 } }, findings: [] }],
  });
  assert.deepEqual(comparison.criteria, [
    { criterion: "clarity", base: 7, candidates: [{ id: "round-1", score: 8, delta: 1 }] },
    { criterion: "tension", base: 6, candidates: [{ id: "round-1", score: 5, delta: -1 }] },
    { criterion: "voice", base: null, candidates: [{ id: "round-1", score: 7, delta: null }] },
  ]);
  assert.deepEqual(comparison.regressions, [{ criterion: "tension", from: 6, to: 5, base: "base", candidate: "round-1", evidence: "The chase is summarised." }]);
  const unknown = compareVersions({ base: { id: "base", scores: { clarity: 7 }, findings: [] }, candidates: [{ id: "next", scores: { clarity: null }, findings: [] }] });
  assert.deepEqual(unknown.criteria[0].candidates[0], { id: "next", score: null, delta: null });
  assert.deepEqual(unknown.regressions, [], "an unknown score is not a fall to zero");
  assert.equal(unknown.ranking.find((entry) => entry.id === "next").average, null);
  assert.equal(compareVersions({ base: { id: "base", scores: { clarity: 7 }, findings: [] }, candidates: [{ id: "next", scores: { clarity: 6.8 }, findings: [] }], tolerance: 0.5 }).regressions.length, 0, "a tolerance can ignore noise");
});

test("the best valid version may be an earlier round's or the base, and a lock violation or a blocking finding is not compensated by a higher score", () => {
  const blocker = finding({ severity: "critical", description: "The fire starts before the match is struck." });
  const versions = {
    base: { id: "base", scores: { clarity: 6, tension: 6 }, findings: [] },
    candidates: [
      { id: "round-1", scores: { clarity: 7, tension: 8 }, findings: [] },
      { id: "round-2", scores: { clarity: 9, tension: 10 }, findings: [] },
      { id: "round-3", scores: { clarity: 9.5, tension: 9.5 }, findings: [blocker] },
    ],
    locks: [{ candidate: "round-2", violation: "The locked decision d-001 (Elio is the keeper's son) is contradicted." }],
  };
  const plain = compareVersions(versions);
  assert.equal(plain.bestValid, "round-3", "without a policy no finding blocks");
  assert.deepEqual(plain.blocking, [{ version: "round-2", kind: "lock", violation: "The locked decision d-001 (Elio is the keeper's son) is contradicted." }]);
  const strict = compareVersions({ ...versions, blocking: (entry) => entry.severity === "critical" });
  assert.equal(strict.bestValid, "round-1", "the best version without blockers is an earlier round's");
  assert.deepEqual(strict.blocking.map((entry) => [entry.version, entry.kind]), [["round-2", "lock"], ["round-3", "finding"]]);
  assert.equal(strict.blocking[1].finding, blocker.id);
  assert.deepEqual(strict.ranking.map((entry) => [entry.id, entry.blocked]), [["round-2", true], ["round-3", true], ["round-1", false], ["base", false]], "by average, then fewer open findings");
  const policy = builtinAuditors("en").map((profile) => (profile.slug === "continuity-keeper" ? { ...profile, blocking: true, severity: { default: "medium", blockingFrom: "high" } } : profile));
  assert.equal(compareVersions({ ...versions, auditors: policy }).bestValid, "round-1", "an auditor a policy makes blocking blocks from its threshold");
  const closed = transitionFinding(blocker, "dismissed", { by: "author", at: NOW, reason: "The match was struck off the page." }).finding;
  assert.equal(compareVersions({ ...versions, candidates: [versions.candidates[0], { ...versions.candidates[2], findings: [closed] }], auditors: policy, locks: [] }).bestValid, "round-3", "a dismissed finding blocks nothing");
  const allBlocked = compareVersions({ base: versions.base, candidates: [versions.candidates[1]], locks: versions.locks });
  assert.equal(allBlocked.bestValid, "base", "when every candidate is blocked the base stays");
});

test("findings new and resolved between the base and each candidate, matched by fingerprint", () => {
  const kept = finding({ description: "The smoke rises twice." });
  const fixed = finding({ description: "The door is both open and closed." });
  const appeared = finding({ description: "Elio is in two places." });
  const comparison = compareVersions({
    base: { id: "base", scores: {}, findings: [kept, fixed] },
    candidates: [
      { id: "round-1", scores: {}, findings: [{ ...kept, id: "another-id" }, appeared] },
      { id: "round-2", scores: {}, findings: [{ ...kept, id: "yet-another-id" }] },
    ],
  });
  assert.deepEqual(comparison.newFindings.map((entry) => [entry.candidate, entry.finding.description]), [["round-1", "Elio is in two places."]]);
  assert.deepEqual(comparison.resolvedFindings.map((entry) => [entry.candidate, entry.finding.description]), [["round-1", "The door is both open and closed."], ["round-2", "The door is both open and closed."]]);
  assert.equal(comparison.bestValid, "round-2", "fewer open findings win when no score says otherwise");
});

test("a blind pair hides who wrote what, labels the versions neutrally and is reproducible from its seed", () => {
  const author = { id: "draft-author", text: "---\nauthor: Anna\norigin: author\n---\n\nThe smoke rose over the harbour.\n", author: "Anna", model: null };
  const ai = { id: "candidate-ai", text: "---\norigin: autopilot\nmodel: gpt-x\n---\n\nSmoke climbed above the harbour.\n", origin: "ai", model: "gpt-x" };
  const pair = blindPair(author, ai, "seed-42");
  assert.deepEqual(blindPair(author, ai, "seed-42"), pair, "the same seed, the same order");
  assert.deepEqual(blindPair(ai, author, "seed-42").shown, pair.shown, "the order does not depend on how the two are passed");
  assert.deepEqual(pair.shown.map((version) => version.label), ["Version 1", "Version 2"]);
  for (const version of pair.shown) assert.deepEqual(Object.keys(version), ["label", "text"]);
  const shown = JSON.stringify(pair.shown);
  for (const leak of ["Anna", "author", "autopilot", "gpt-x", "draft-author", "candidate-ai", "origin"]) assert.ok(!shown.includes(leak), `${leak} is not shown`);
  assert.deepEqual(pair.shown.map((version) => version.text).sort(), ["Smoke climbed above the harbour.", "The smoke rose over the harbour."]);
  assert.equal(pair.pairing.seed, "seed-42");
  assert.deepEqual([pair.pairing.first, pair.pairing.second].sort(), ["candidate-ai", "draft-author"]);
  assert.equal(pair.shown[0].text, pair.pairing.first === "draft-author" ? "The smoke rose over the harbour." : "Smoke climbed above the harbour.");
  assert.deepEqual(unblind(1, pair.pairing), { winner: pair.pairing.first, loser: pair.pairing.second, tie: false });
  assert.deepEqual(unblind("Version 2", pair.pairing), { winner: pair.pairing.second, loser: pair.pairing.first, tie: false });
  assert.deepEqual(unblind("tie", pair.pairing), { winner: null, loser: null, tie: true });
  const firsts = new Set(Array.from({ length: 24 }, (_, index) => blindPair(author, ai, `seed-${index}`).pairing.first));
  assert.equal(firsts.size, 2, "the seed decides which one comes first");
  assert.deepEqual(blindPair(author, ai, "seed-1", { language: "it" }).shown.map((version) => version.label), ["Versione 1", "Versione 2"]);
});
