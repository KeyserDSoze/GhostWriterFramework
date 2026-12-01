import test from "node:test";
import assert from "node:assert/strict";
import * as quality from "../dist/quality/index.js";

// One finding model for the standalone Audit and the editorial loops: a lifecycle in which an agent can only claim a fix and only a check of the text as it
// is now verifies it, decisions that need a reason, a history that is only appended to, fingerprints that survive rewording, duplicates merged with every
// provenance kept, reruns that never reopen what the author dismissed, and staleness with a re-anchoring that never attaches a finding to a wrong sentence.

const {
  QUALITY_FINDING_STATUSES,
  aggregateFindings,
  createQualityFinding,
  findingFingerprint,
  legacyAuditStatus,
  mergeRerun,
  qualityTargetKey,
  qualityTextHash,
  quoteAnchor,
  readFindingStatus,
  refreshFindingStates,
  transitionFinding,
} = quality;

const NOW = "2026-12-01T10:00:00.000Z";
const LATER = "2026-12-01T11:00:00.000Z";
const LATEST = "2026-12-01T12:00:00.000Z";
const TEXT = "Mara opened the door. She was angry. The harbour smelled of tar and salt.";
const TARGET = { bookId: "book-1", chapterId: "001-the-gate", paragraphId: "001-arrival", sourcePath: "chapters/001-the-gate/001-arrival.md", hash: "h0" };
const SHOW = { id: "auditor:show-dont-tell", version: 1 };

function finding(overrides = {}) {
  return createQualityFinding({
    category: "show-dont-tell",
    severity: "medium",
    certainty: "probable",
    description: "The anger is told right after the door.",
    evidence: "«She was angry.» follows the door.",
    target: TARGET,
    auditor: SHOW,
    criteria: ["redundant-tell"],
    origin: { kind: "loop", runId: "run-1", round: 1 },
    ...overrides,
  }, NOW);
}

const anchorOf = (text, quote) => {
  const found = quoteAnchor(text, quote);
  assert.ok(found.anchor, found.problem);
  return found.anchor;
};

test("a new finding has the fields of the site's audit findings and of the quality engine, a stable id and the hash of its text", () => {
  const anchor = anchorOf(TEXT, "She was angry.");
  const made = finding({ anchor, suggestion: "Cut the sentence.", why: "The door already shows it." });
  assert.equal(made.status, "open");
  assert.equal(made.kind, "semantic");
  assert.deepEqual(made.position, { bookId: "book-1", chapterId: "001-the-gate", paragraphId: "001-arrival", textOffset: TEXT.indexOf("She was angry."), excerpt: "She was angry.", sourcePath: TARGET.sourcePath });
  assert.equal(made.structuredSourceRef.path, TARGET.sourcePath);
  assert.equal(made.correctionSuggestion, "Cut the sentence.");
  assert.equal(made.conflictExplanation, "The door already shows it.");
  assert.equal(made.authorNote, "");
  assert.equal(made.targetHash, "h0");
  assert.deepEqual(made.auditor, SHOW);
  assert.deepEqual(made.origin, { kind: "loop", runId: "run-1", round: 1 });
  assert.deepEqual(made.history, []);
  assert.equal(made.createdAt, NOW);
  assert.equal(made.id, finding({ anchor, suggestion: "Cut the sentence.", why: "The door already shows it." }).id, "the same finding, the same id");
  assert.notEqual(made.id, finding({ anchor, auditor: { id: "auditor:voices-keeper", version: 1 } }).id, "another auditor, another id");
  assert.equal(qualityTargetKey(made), TARGET.sourcePath);
  assert.equal(qualityTargetKey(TARGET), TARGET.sourcePath);
  assert.equal(qualityTextHash(TEXT), qualityTextHash(`${TEXT}`));
  assert.notEqual(qualityTextHash(TEXT), qualityTextHash(`${TEXT} `));
  assert.match(qualityTextHash(TEXT), /^[0-9a-f]{20,}$/);
});

test("a quote is found again whatever its spacing and its typographic quotes, and a quote that is not there, or is there twice, is not an anchor", () => {
  const text = "«Go», she said. The gulls  screamed over the boats.\nNobody came. Nobody came.";
  const spaced = quoteAnchor(text, "The gulls screamed\nover the boats.");
  assert.equal(spaced.anchor.quote, "The gulls  screamed over the boats.");
  assert.equal(spaced.anchor.offset, text.indexOf("The gulls"));
  assert.equal(quoteAnchor(text, "\"Go\", she said.").anchor.quote, "«Go», she said.");
  assert.match(quoteAnchor(text, "The crows screamed").problem, /not in the text/);
  assert.match(quoteAnchor(text, "Nobody came.").problem, /2 times/);
  assert.match(quoteAnchor(text, "   ").problem, /empty/);
});

test("the statuses of the site are read and mapped: ignored is dismissed, false-positive false_positive, needs-review open and flagged, resolved stays the author's", () => {
  assert.deepEqual(readFindingStatus("open"), { status: "open" });
  assert.deepEqual(readFindingStatus("ignored"), { status: "dismissed" });
  assert.deepEqual(readFindingStatus("false-positive"), { status: "false_positive" });
  assert.deepEqual(readFindingStatus("needs-review"), { status: "open", needsReview: true });
  assert.deepEqual(readFindingStatus("resolved"), { status: "resolved" });
  assert.deepEqual(readFindingStatus("Fixed pending verification"), { status: "fixed_pending_verification" });
  assert.deepEqual(readFindingStatus("archived"), { status: "open", unknown: "archived" });
  assert.deepEqual(QUALITY_FINDING_STATUSES, ["open", "accepted", "dismissed", "false_positive", "intentional", "deferred", "in_resolution", "proposed_fix", "fixed_pending_verification", "verified", "stale", "reopened", "resolved"]);
  const site = new Set(["open", "resolved", "ignored", "false-positive", "needs-review"]);
  for (const status of QUALITY_FINDING_STATUSES) assert.ok(site.has(legacyAuditStatus(status)), `${status} is written as a status the site knows`);
  assert.equal(legacyAuditStatus("fixed_pending_verification"), "needs-review");
  assert.equal(legacyAuditStatus("verified"), "resolved");
  assert.equal(legacyAuditStatus("intentional"), "ignored");
  assert.equal(legacyAuditStatus("open", true), "needs-review");
});

test("an agent that says it fixed a finding only reaches fixed_pending_verification", () => {
  const open = finding();
  const claimed = transitionFinding(open, "verified", { by: "agent", at: LATER, reason: "Rewrote the line." });
  assert.equal(claimed.ok, true);
  assert.equal(claimed.downgraded, true);
  assert.equal(claimed.finding.status, "fixed_pending_verification");
  assert.deepEqual(claimed.finding.history, [{ at: LATER, from: "open", to: "fixed_pending_verification", by: "agent", reason: "Rewrote the line." }]);
  assert.equal(claimed.finding.updatedAt, LATER);
  assert.equal(claimed.finding.verification, undefined);
  assert.equal(open.status, "open", "the finding given is never changed");
  assert.deepEqual(open.history, []);
  const direct = transitionFinding(open, "fixed_pending_verification", { by: "agent", at: LATER });
  assert.equal(direct.finding.status, "fixed_pending_verification");
  assert.equal(direct.downgraded, undefined);
  assert.equal(transitionFinding(open, "resolved", { by: "agent", at: LATER }).finding.status, "fixed_pending_verification");
  const again = transitionFinding(claimed.finding, "fixed_pending_verification", { by: "agent", at: LATEST });
  assert.equal(again.ok, true);
  assert.equal(again.unchanged, true);
  assert.equal(again.finding.history.length, 1, "the same status twice adds nothing");
});

test("verified needs a verification made on the text as it is now, of a text that really changed", () => {
  const pending = transitionFinding(finding(), "fixed_pending_verification", { by: "agent", at: LATER }).finding;
  const refused = (result, pattern) => {
    assert.equal(result.ok, false);
    assert.match(result.problem, pattern);
    assert.equal(result.finding, pending);
  };
  const check = (textHash, result = "verified") => ({ at: LATEST, by: "auditor", result, textHash });
  refused(transitionFinding(pending, "verified", { by: "auditor", at: LATEST }), /verification/);
  refused(transitionFinding(pending, "verified", { by: "auditor", at: LATEST, verification: check("h1") }), /current text/);
  refused(transitionFinding(pending, "verified", { by: "auditor", at: LATEST, currentTextHash: "h2", verification: check("h1") }), /current text/);
  refused(transitionFinding(pending, "verified", { by: "auditor", at: LATEST, currentTextHash: "h0", verification: check("h0") }), /did not change/);
  refused(transitionFinding(pending, "verified", { by: "auditor", at: LATEST, currentTextHash: "h1", verification: check("h1", "failed") }), /failed/);
  const verified = transitionFinding(pending, "verified", { by: "auditor", at: LATEST, currentTextHash: "h1", verification: { ...check("h1"), note: "The anger is shown now." } });
  assert.equal(verified.ok, true);
  assert.equal(verified.finding.status, "verified");
  assert.deepEqual(verified.finding.verification, { at: LATEST, by: "auditor", result: "verified", textHash: "h1", note: "The anger is shown now." });
  assert.deepEqual(verified.finding.history.map((entry) => [entry.from, entry.to, entry.by]), [["open", "fixed_pending_verification", "agent"], ["fixed_pending_verification", "verified", "auditor"]]);
  const failed = transitionFinding(pending, "reopened", { by: "auditor", at: LATEST, verification: check("h1", "failed") });
  assert.equal(failed.ok, true);
  assert.equal(failed.finding.status, "reopened");
  assert.equal(failed.finding.verification.result, "failed");
});

test("decisions need a reason, a closed finding opens again only with one, and every actor does only what it may", () => {
  const open = finding();
  for (const status of ["dismissed", "false_positive", "intentional"]) {
    const result = transitionFinding(open, status, { by: "author", at: LATER });
    assert.equal(result.ok, false, status);
    assert.match(result.problem, /reason/, status);
    assert.equal(transitionFinding(open, status, { by: "author", at: LATER, reason: "   " }).ok, false, `${status}: an empty reason is none`);
  }
  const dismissed = transitionFinding(open, "dismissed", { by: "author", at: LATER, reason: "The anger is the point." }).finding;
  assert.equal(dismissed.status, "dismissed");
  assert.equal(transitionFinding(dismissed, "verified", { by: "auditor", at: LATEST, currentTextHash: "h1", verification: { at: LATEST, by: "auditor", result: "verified", textHash: "h1" } }).ok, false, "a closed finding can only be reopened");
  assert.equal(transitionFinding(dismissed, "accepted", { by: "author", at: LATEST }).ok, false);
  assert.match(transitionFinding(dismissed, "reopened", { by: "director", at: LATEST }).problem, /reason/);
  const reopened = transitionFinding(dismissed, "reopened", { by: "director", at: LATEST, reason: "The new draft makes it redundant again." });
  assert.equal(reopened.ok, true);
  assert.deepEqual(reopened.finding.history[0], dismissed.history[0], "history is appended to, never rewritten");
  assert.equal(reopened.finding.history.length, 2);
  assert.equal(transitionFinding(open, "dismissed", { by: "agent", at: LATER, reason: "x" }).ok, false, "a writing agent does not decide");
  assert.equal(transitionFinding(open, "intentional", { by: "auditor", at: LATER, reason: "x" }).ok, false);
  assert.equal(transitionFinding(open, "false_positive", { by: "auditor", at: LATER, reason: "I misread the line." }).ok, true);
  assert.equal(transitionFinding(open, "resolved", { by: "director", at: LATER }).ok, false, "resolved is the author's declaration");
  assert.equal(transitionFinding(open, "resolved", { by: "author", at: LATER }).finding.status, "resolved");
  assert.equal(transitionFinding(open, "accepted", { by: "director", at: LATER }).finding.status, "accepted");
  assert.equal(transitionFinding(open, "nonsense", { by: "author", at: LATER }).ok, false);
  assert.equal(transitionFinding(open, "accepted", { by: "stranger", at: LATER }).ok, false);
  const legacy = { ...open, needsReview: true };
  assert.equal(transitionFinding(legacy, "accepted", { by: "author", at: LATER }).finding.needsReview, undefined, "a decision answers the old «needs review»");
});

test("the fingerprint survives rewording, case and spacing, and keeps style preferences apart from errors", () => {
  const anchor = anchorOf(TEXT, "She was angry.");
  const fingerprint = findingFingerprint;
  const a = finding({ anchor, description: "The anger is told." });
  const b = finding({ anchor, description: "Redundant: the door already shows it!", auditor: { id: "auditor:ghostwriter-style", version: 2 } });
  assert.equal(fingerprint(a), fingerprint(b), "the same passage, the same kind of problem");
  assert.equal(fingerprint(finding({ description: "The  Anger is TOLD,", evidence: "Door." })), fingerprint(finding({ description: "the anger is told", evidence: "door" })));
  assert.notEqual(fingerprint(finding({ anchor, kind: "style" })), fingerprint(a), "a style preference is not the error");
  assert.notEqual(fingerprint(finding({ anchor, kind: "creative_suggestion" })), fingerprint(a));
  assert.equal(fingerprint(finding({ anchor, kind: "deterministic" })), fingerprint(a), "errors are errors, however they were found");
  assert.notEqual(fingerprint(finding({ anchor, category: "grammar" })), fingerprint(a));
  assert.notEqual(fingerprint(finding({ anchor, target: { ...TARGET, paragraphId: "002-night", sourcePath: "chapters/001-the-gate/002-night.md" } })), fingerprint(a));
});

test("duplicates of different auditors on the same passage become one finding that keeps every provenance", () => {
  const anchor = anchorOf(TEXT, "She was angry.");
  const a = finding({ anchor, severity: "low", certainty: "possible", criteria: ["redundant-tell"] });
  const b = finding({ anchor, severity: "high", certainty: "confirmed", criteria: ["superfluous-explanation"], auditor: { id: "auditor:ghostwriter-style", version: 1 }, description: "Another wording.", sources: ["character:mara"] });
  const style = finding({ anchor, kind: "style", description: "I would cut it." });
  const merged = aggregateFindings([a, b, style]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, a.id);
  assert.equal(merged[0].severity, "high");
  assert.equal(merged[0].certainty, "confirmed");
  assert.deepEqual(merged[0].criteria, ["redundant-tell", "superfluous-explanation"]);
  assert.deepEqual(merged[0].sources, ["character:mara"]);
  assert.deepEqual(merged[0].cluster, [{ id: a.id, auditor: "auditor:show-dont-tell" }, { id: b.id, auditor: "auditor:ghostwriter-style" }]);
  assert.equal(merged[1].kind, "style");
  assert.equal(merged[1].cluster, undefined);
  assert.deepEqual(aggregateFindings([merged[0], b]).map((entry) => entry.cluster), [merged[0].cluster], "aggregating again adds nobody twice");
  assert.equal(aggregateFindings([a, { ...a }])[0].cluster, undefined, "the same finding twice is one finding, not a cluster");
});

test("a rerun keeps statuses, notes and history; it never reopens a dismissed finding whose passage and text did not change", () => {
  const anchor = anchorOf(TEXT, "She was angry.");
  const dismissed = { ...transitionFinding(finding({ anchor }), "dismissed", { by: "author", at: LATER, reason: "On purpose." }).finding, authorNote: "Keep it." };
  const accepted = transitionFinding(finding({ category: "originality", description: "The harbour is generic.", evidence: "tar and salt" }), "accepted", { by: "director", at: LATER }).finding;
  const pending = transitionFinding(finding({ category: "pacing", description: "Nothing turns.", evidence: "The scene." }), "fixed_pending_verification", { by: "agent", at: LATER }).finding;
  const verified = transitionFinding(pending, "verified", { by: "auditor", at: LATER, currentTextHash: "h1", verification: { at: LATER, by: "auditor", result: "verified", textHash: "h1" } }).finding;
  const untouched = finding({ category: "grammar", description: "A comma is missing.", evidence: "door She" });
  const next = [
    finding({ anchor, description: "Told again, in other words.", severity: "high" }),
    finding({ category: "originality", description: "The harbour is generic.", evidence: "tar and salt", severity: "high" }),
    finding({ category: "pacing", description: "Nothing turns.", evidence: "The scene.", target: { ...TARGET, hash: "h1" } }),
    finding({ category: "dialogue", description: "Nobody speaks.", evidence: "The scene." }),
  ];
  const merged = mergeRerun([dismissed, accepted, verified, untouched], next, { now: LATEST });
  assert.equal(merged.length, 5);
  const [keptDismissed, keptAccepted, regression, keptUntouched, added] = merged;
  assert.deepEqual(keptDismissed, dismissed, "a decision on an unchanged passage stands as it was");
  assert.equal(keptAccepted.id, accepted.id);
  assert.equal(keptAccepted.status, "accepted");
  assert.equal(keptAccepted.severity, "high", "what the new run says of it is taken");
  assert.deepEqual(keptAccepted.history, accepted.history);
  assert.equal(keptAccepted.createdAt, accepted.createdAt);
  assert.equal(regression.status, "reopened", "a verified finding found again is a regression");
  assert.deepEqual(regression.history.at(-1), { at: LATEST, from: "verified", to: "reopened", by: "auditor", reason: "found again after it was verified" });
  assert.equal(regression.targetHash, "h1");
  assert.deepEqual(keptUntouched, untouched, "what the rerun did not find again is kept as it was");
  assert.equal(added.status, "open");
  assert.equal(added.description, "Nobody speaks.");
  // The text of a general finding changed under a decision: it stands, flagged.
  const generalDecision = transitionFinding(finding({ description: "The scene tells its emotions." }), "intentional", { by: "author", at: LATER, reason: "A cold narrator." }).finding;
  const [flagged] = mergeRerun([generalDecision], [finding({ description: "The scene tells its emotions.", target: { ...TARGET, hash: "h9" } })], { now: LATEST });
  assert.equal(flagged.status, "intentional");
  assert.equal(flagged.staleReason, "text_changed");
});

test("a finding goes stale when its text, its auditor or its contract changed; a decision keeps its status and is only flagged; the status comes back when the cause is gone", () => {
  const general = finding({ category: "pacing", description: "The scene has no turn.", evidence: "The scene." });
  const key = qualityTargetKey(general);
  const decided = transitionFinding(finding({ category: "pacing", description: "Slow on purpose.", evidence: "The scene." }), "intentional", { by: "author", at: LATER, reason: "A breath." }).finding;
  const changed = new Map([[key, { text: `${TEXT} A new line.`, hash: "h1" }]]);
  const [stale, flagged] = refreshFindingStates([general, decided], { texts: changed, now: LATER });
  assert.equal(stale.status, "stale");
  assert.equal(stale.staleReason, "text_changed");
  assert.deepEqual(stale.history.at(-1), { at: LATER, from: "open", to: "stale", by: "system", reason: "text_changed" });
  assert.equal(flagged.status, "intentional");
  assert.equal(flagged.staleReason, "text_changed");
  assert.equal(flagged.history.length, decided.history.length);

  const [byProfile] = refreshFindingStates([general], { profileVersions: new Map([["auditor:show-dont-tell", 2]]), now: LATER });
  assert.equal(byProfile.status, "stale");
  assert.equal(byProfile.staleReason, "auditor_changed");
  const contract = finding({ category: "contract", description: "A must is missing.", contractHashes: { "contract:ct-k3v9q2a7": "c1" } });
  const [byContract] = refreshFindingStates([contract], { contractHashes: new Map([["contract:ct-k3v9q2a7", "c2"]]), now: LATER });
  assert.equal(byContract.staleReason, "contract_changed");
  assert.equal(refreshFindingStates([contract], { contractHashes: new Map([["contract:ct-k3v9q2a7", "c1"]]), now: LATER })[0].status, "open");

  const same = refreshFindingStates([general, decided], { texts: new Map([[key, { text: TEXT, hash: "h0" }]]), profileVersions: new Map([["auditor:show-dont-tell", 1]]), now: LATER });
  assert.deepEqual(same, [general, decided], "nothing changed, nothing to do");

  const [restored] = refreshFindingStates([stale], { texts: new Map([[key, { text: TEXT, hash: "h0" }]]), now: LATEST });
  assert.equal(restored.status, "open");
  assert.equal(restored.staleReason, undefined);
  assert.deepEqual(restored.history.at(-1), { at: LATEST, from: "stale", to: "open", by: "system", reason: "the cause of staleness is gone" });
  const [stillStale] = refreshFindingStates([byProfile], { texts: new Map([[key, { text: TEXT, hash: "h0" }]]), now: LATEST });
  assert.equal(stillStale.status, "stale", "a cause that was not checked again is still there");
  assert.equal(stillStale.staleReason, "auditor_changed");
});

test("re-anchoring: a moved passage gets its new offset, an edited one is kept and flagged, an orphaned one goes stale and is never attached to another sentence", () => {
  const anchored = finding({ anchor: anchorOf(TEXT, "She was angry.") });
  const key = qualityTargetKey(anchored);
  const refresh = (text) => refreshFindingStates([anchored], { texts: new Map([[key, { text, hash: qualityTextHash(text) }]]), now: LATER })[0];

  const movedText = TEXT.replace("Mara opened", "At dawn, Mara finally opened");
  const moved = refresh(movedText);
  assert.equal(moved.status, "open");
  assert.equal(moved.staleReason, undefined);
  assert.equal(moved.anchor.quote, "She was angry.");
  assert.equal(moved.anchor.offset, movedText.indexOf("She was angry."));
  assert.equal(moved.position.textOffset, movedText.indexOf("She was angry."));
  assert.equal(moved.targetHash, anchored.targetHash, "the hash stays the one of the text the finding was made on");

  const edited = refresh(TEXT.replace("She was angry.", "She was so angry."));
  assert.equal(edited.status, "open");
  assert.equal(edited.staleReason, "passage_edited");
  assert.deepEqual(edited.anchor, anchored.anchor, "the anchor is kept as it was");

  const orphan = refresh("Mara opened the door and smiled at the sea. The harbour smelled of tar and salt.");
  assert.equal(orphan.status, "stale");
  assert.equal(orphan.staleReason, "passage_removed");
  assert.deepEqual(orphan.anchor, anchored.anchor, "never attached to another sentence");
  assert.equal(orphan.position.textOffset, anchored.position.textOffset);

  const decided = transitionFinding(anchored, "intentional", { by: "author", at: LATER, reason: "The voice." }).finding;
  const [decidedMoved] = refreshFindingStates([decided], { texts: new Map([[key, { text: movedText, hash: "h5" }]]), now: LATEST });
  assert.equal(decidedMoved.status, "intentional");
  assert.equal(decidedMoved.staleReason, undefined, "a decision on a passage that is still there stands");
});
