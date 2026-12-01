import test from "node:test";
import assert from "node:assert/strict";
import * as quality from "../dist/quality/index.js";
import { builtinWildcards } from "../dist/profiles/wildcards.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";

// The Editorial Quality Engine end to end, without a model: the auditors of a loop are chosen (the Custodi doing the sentinels' jobs), each one is asked
// with its prompt and its tool, its reply becomes findings anchored to the text, the findings join the Audit report of their target, the text is edited, the
// findings follow it, an agent claims a fix and only a check of the new text verifies it — and the report stays a file the site reads.

const {
  auditorPrompt,
  auditorTool,
  builtinAuditors,
  mergeAuditors,
  parseAuditReportFile,
  qualityTargetKey,
  qualityTextHash,
  readAuditorReply,
  refreshFindingStates,
  selectAuditors,
  serializeAuditReportFile,
  transitionFinding,
  upsertLoopFindings,
} = quality;

const SCENE_PATH = "chapters/001-chapter-1/001-scene-1.md";
const TEXT_V1 = "Mara slammed the door. She was furious. The harbour smelled of tar and salt.";
const TEXT_V2 = "At dawn, Mara slammed the door so hard the glass rang. The harbour smelled of tar and salt.";

test("from the choice of the auditors to a verified finding: one model, one report, a real verification", async () => {
  const store = new MemoryBookStore({ ...seedBookFiles({ chapters: 1 }), "auditors/grammar-syntax.md": "---\nenabled: false\n---\n" });
  const before = new Map(store.files);
  const panel = mergeAuditors({ builtins: builtinAuditors("en"), book: [quality.parseAuditor((await store.read("auditors/grammar-syntax.md")).content, { path: "auditors/grammar-syntax.md" })] });

  // The sentinels the room already asked are not asked twice: here the auditors take their jobs.
  const sentinels = builtinWildcards("en").filter((profile) => profile.group === "sentinel").map((profile) => profile.slug);
  const selection = selectAuditors(panel, { scope: "scene", contentType: "prose", mode: "loop", maxCalls: 4, coveredWildcards: sentinels, preferAuditors: true });
  assert.equal(selection.selected.length, 4);
  assert.ok(!selection.selected.some((profile) => profile.slug === "grammar-syntax"));
  assert.ok(selection.droppedWildcards.every((entry) => selection.selected.some((profile) => profile.id === entry.by)));

  const show = panel.find((profile) => profile.slug === "show-dont-tell");
  const prompt = auditorPrompt({ profile: show, target: "Chapter 1, scene 1", language: "en" });
  assert.match(prompt.instructions, /Chapter 1, scene 1/);
  assert.equal(auditorTool(show).name, "submit_audit_findings");

  const target = { bookId: "book", chapterId: "001-chapter-1", paragraphId: "001-scene-1", sourcePath: SCENE_PATH };
  const reply = {
    findings: [
      { category: "show-dont-tell", severity: "medium", certainty: "confirmed", kind: "semantic", quote: "She was furious.", description: "The fury is told after the slammed door.", why: "The door shows it.", evidence: "Door, then the sentence.", suggestion: "Cut it.", criteria: ["redundant-tell"] },
      { category: "show-dont-tell", severity: "low", certainty: "possible", kind: "style", quote: "smelled of tar and salt", description: "A plainer image could do.", why: "Taste.", evidence: "The image.", criteria: [] },
    ],
  };
  const reading = readAuditorReply(reply, { profile: show, text: TEXT_V1, target, now: "2026-12-01T10:00:00.000Z", origin: { kind: "loop", runId: "run-1", round: 1 } });
  assert.deepEqual(reading.problems, []);
  assert.equal(reading.findings.length, 2);

  const report = upsertLoopFindings(null, { scope: "paragraph", bookId: "book", chapterId: "001-chapter-1", paragraphId: "001-scene-1", title: "Scene 1", sourcePath: SCENE_PATH, language: "en" }, reading.findings, { kind: "loop", runId: "run-1", round: 1 }, "2026-12-01T10:00:00.000Z");
  const file = serializeAuditReportFile(report);
  assert.match(file, /^---\nschemaVersion: 1\ntype: audit\n/);
  assert.match(file, /\n {4}status: open\n/, "the site reads its own status");
  const told = parseAuditReportFile(report.reportPath, file).value.findings[0];
  assert.equal(told.anchor.quote, "She was furious.");

  // The scene is rewritten: the told emotion is gone, the image has moved.
  const key = qualityTargetKey(told);
  const texts = new Map([[key, { text: TEXT_V2, hash: qualityTextHash(TEXT_V2) }]]);
  const [afterEdit, image] = refreshFindingStates(parseAuditReportFile(report.reportPath, file).value.findings, { texts, now: "2026-12-01T11:00:00.000Z" });
  assert.equal(afterEdit.status, "stale", "its passage is gone: it must be checked again");
  assert.equal(afterEdit.staleReason, "passage_removed");
  assert.equal(image.status, "open");
  assert.equal(image.anchor.offset, TEXT_V2.indexOf("smelled of tar and salt"));

  // The agent says it fixed it: only a claim. The auditor checks the new text: verified.
  const claim = transitionFinding(afterEdit, "verified", { by: "agent", at: "2026-12-01T11:05:00.000Z", reason: "The anger is in the door now." });
  assert.equal(claim.finding.status, "fixed_pending_verification");
  const check = { at: "2026-12-01T11:10:00.000Z", by: "auditor", result: "verified", textHash: qualityTextHash(TEXT_V2), note: "No told emotion left." };
  const verified = transitionFinding(claim.finding, "verified", { by: "auditor", at: check.at, verification: check, currentTextHash: qualityTextHash(TEXT_V2) });
  assert.equal(verified.ok, true);
  assert.deepEqual(verified.finding.history.map((entry) => entry.to), ["stale", "fixed_pending_verification", "verified"]);

  const finalReport = { ...report, findings: [verified.finding, image] };
  const finalFile = serializeAuditReportFile(finalReport);
  assert.match(finalFile, /\n {4}status: resolved\n {4}/, "the site sees it resolved");
  assert.match(finalFile, /\n {4}qualityStatus: verified\n/);
  assert.equal(parseAuditReportFile(report.reportPath, finalFile).value.findings[0].status, "verified");

  // Nothing of the book was written by any of this.
  assert.deepEqual(new Map(store.files), before);
});
