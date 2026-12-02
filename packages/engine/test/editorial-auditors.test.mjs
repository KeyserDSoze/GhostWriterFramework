import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The auditors of the quality engine in an editorial loop: each selected one is a call of its own with its mandate; a Guardian is never skipped
// because an auditor shares its theme (Guardians are not auditors, B37); an auditor that is missing or disabled is skipped with its reason; a
// finding quotes the text or is general — never an invented quote; the Devil's Advocate is a Provocateur; every evaluation style is an auditor (A52).

const NOW = new Date("2026-12-01T10:00:00.000Z");

function book(extra = {}) {
  return new MemoryBookStore({
    ...seedBookFiles({ chapters: 2 }),
    "chapters/001-one/chapter.md": "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n",
    "chapters/001-one/001-a.md": "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nMira was very sad. The tide came in.\n",
    ...extra,
  });
}

async function run(store, participants, ai) {
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "chapter-writing", mode: "review", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: [], ...participants } }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  return engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
}

test("each selected auditor is its own call; a Guardian that shares an auditor's theme is called too; a missing auditor is skipped with its reason; the Devil's Advocate is a Provocateur (A35, A42, A53, B37)", async () => {
  const store = book();
  const ai = createFakeAutopilotAi();
  const state = await run(store, { provocateurs: ["devils-advocate"], guardians: ["continuity-keeper"], auditors: ["auditor:show-dont-tell", "auditor:continuity-keeper", "auditor:custom:nobody"] }, ai);
  const labels = ai.calls.map((request) => request.label);
  assert.equal(labels.filter((label) => label === "editorial:auditor:auditor:show-dont-tell").length, 1);
  assert.equal(labels.filter((label) => label === "editorial:auditor:auditor:continuity-keeper").length, 1);
  assert.ok(labels.includes("editorial:provocateur:devils-advocate"), "the Devil's Advocate is called as a Provocateur");
  assert.equal(labels.filter((label) => label === "editorial:guardian:continuity-keeper").length, 1, "the Guardian is called although the Continuity keeper auditor is selected");
  assert.doesNotMatch(JSON.stringify(state), /Its job is done by the auditor/);
  assert.match(JSON.stringify(state), /There is no auditor «auditor:custom:nobody»/);
  const guardian = ai.calls.find((request) => request.label === "editorial:guardian:continuity-keeper");
  assert.equal(guardian.json.name, "editorial_guardian", "a Guardian gives a defence, never audit findings");
  assert.equal(guardian.capability, "guardians");
  assert.ok(!state.rounds.flatMap((round) => round.findings).some((finding) => finding.by.role === "guardian"), "a Guardian gives no findings");
  const showDontTell = ai.calls.find((request) => request.label === "editorial:auditor:auditor:show-dont-tell");
  assert.equal(showDontTell.json.name, "submit_audit_findings");
  assert.match(showDontTell.system, /Show, don't tell|show-dont-tell/i);
});

test("an auditor's finding quotes the text under review or is general: a quote that is not there is never kept as evidence", async () => {
  const store = book();
  // The auditor quotes the first sentence of the version it is given (the run's own candidate), and invents another.
  let quoted = "";
  const ai = createFakeAutopilotAi({
    editorialVersion: (request) => {
      const key = /=== SCENE (\d+) \[([^\]]+)\]/.exec(request.user)?.[2] ?? "new-1";
      return { unchanged: false, rationale: "A sharper scene.", version: { scenes: [{ key, number: 1, title: "A", mode: "rewrite", text: "Mira was very sad. The tide came in over the stones. Orrin waited by the boats." }] } };
    },
    auditFindings: (request) => {
    const text = request.user.slice(request.user.indexOf("THE TEXT UNDER AUDIT"));
    quoted = /(Mira was very sad\.)/.exec(text)?.[1] ?? "";
    return { findings: [
      { description: "The sadness is told, not shown.", quote: quoted, kind: "style", severity: "medium", certainty: "probable", category: "telling" },
      { description: "An invented passage.", quote: "The moon screamed at the harbour.", kind: "semantic", severity: "high", certainty: "confirmed", category: "telling" },
    ] };
  } });
  const state = await run(store, { auditors: ["auditor:show-dont-tell"] }, ai);
  const findings = state.rounds.flatMap((round) => round.findings).filter((finding) => finding.by.role === "auditor");
  assert.equal(findings.length, 2);
  assert.ok(quoted.length > 10, quoted);
  const anchored = findings.find((finding) => /told, not shown/.test(finding.idea));
  assert.equal(anchored.evidence, quoted);
  const invented = findings.find((finding) => /invented passage/.test(finding.idea));
  assert.ok(!invented.evidence || !/moon screamed/.test(invented.evidence), "the invented quote is not evidence");
});

test("every evaluation style is an auditor: the selected one judges a run that names it, another one is listed and refused with its reason (A52)", async () => {
  const styles = {
    "evaluation-styles/noir.md": "---\ntype: evaluation-style\ntitle: Noir\ncriteria:\n  - name: atmosphere\n    description: The fog is felt.\n---\n\nJudge it as a noir.\n",
    "evaluation-styles/cozy.md": "---\ntype: evaluation-style\ntitle: Cozy\ncriteria:\n  - name: warmth\n    description: The kitchen is warm.\n---\n\nJudge it as a cozy mystery.\n",
  };
  const store = book(styles);
  store.files.set("book.md", store.files.get("book.md").replace(/^---\n/, "---\nevaluation_style: evaluation-style:custom:cozy\n"));
  const auditors = await engine.loadBookAuditors(store, "en");
  const noir = auditors.find((profile) => profile.id === "auditor:evaluation-style:noir");
  const cozy = auditors.find((profile) => profile.id === "auditor:evaluation-style:cozy");
  assert.ok(noir && cozy, "both styles are auditors");
  assert.deepEqual(noir.criteria.map((criterion) => criterion.id), ["atmosphere", "critical_evaluation"].filter((id) => noir.criteria.some((criterion) => criterion.id === id)));
  assert.match(noir.methodology, /Judge it as a noir/);
  assert.equal(cozy.enabled, true, "the selected style is on");
  assert.equal(noir.enabled, false, "another style is listed, off");
  const ai = createFakeAutopilotAi();
  const state = await run(store, { auditors: ["auditor:evaluation-style:cozy", "auditor:evaluation-style:noir"] }, ai);
  const labels = ai.calls.map((request) => request.label);
  assert.equal(labels.filter((label) => label === "editorial:auditor:auditor:evaluation-style:cozy").length, 1, "the selected style judges");
  assert.ok(!labels.includes("editorial:auditor:auditor:evaluation-style:noir"), "the other style is not called");
  const skip = state.steps.find((step) => step.participant === "auditor:evaluation-style:noir");
  assert.equal(skip?.status, "skipped");
  assert.match(skip.reason, /not the book's selected style/);
});

test("the findings of a run that judges the text as it is go to the same audit report as the standalone Audit, with their provenance (§16.4)", async () => {
  const store = book();
  const ai = createFakeAutopilotAi({ auditFindings: () => ({ findings: [
    { description: "The sadness is told, not shown.", quote: "Mira was very sad.", kind: "style", severity: "medium", certainty: "probable", category: "telling" },
  ] }) });
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "chapter-writing", mode: "evaluate", scope: { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], guardians: [], readers: [], auditors: ["auditor:show-dont-tell"] } }, { createdBy: "author" });
  assert.deepEqual(created.problems, []);
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, created.state.config.runId);
  assert.ok(!state.candidates.some((candidate) => candidate.origin !== "base"), "a judge-only run made no version");
  const report = engine.parseAuditReportFile("audit/chapters/001-one/chapter.md", store.files.get("audit/chapters/001-one/chapter.md")).value;
  assert.ok(report, "the chapter's audit report exists");
  const finding = report.findings.find((entry) => /told, not shown/.test(entry.description));
  assert.ok(finding, JSON.stringify(report.findings.map((entry) => entry.description)));
  assert.equal(finding.auditor?.id, "auditor:show-dont-tell");
  assert.equal(finding.origin.kind, "loop");
  assert.equal(finding.origin.runId, state.config.runId);
  assert.equal(finding.anchor?.quote, "Mira was very sad.");
});
