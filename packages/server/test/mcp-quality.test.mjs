import test from "node:test";
import assert from "node:assert/strict";
import { createQualityFinding, parseAuditReportFile, serializeAuditReportFile, transitionFinding, upsertLoopFindings } from "narrarium-engine";
import { withServer } from "./helpers.mjs";
import { commitCount, issueToken, lastCommit, mcpClient, mcpFixture } from "./mcp-helpers.mjs";
import { done, invalid, onDisk, refused, sha } from "./mcp-outline-helpers.mjs";

// The Editorial Quality Engine through a book's MCP endpoint: list_auditors (the book's auditors, built-in and its own, with where each comes from and
// where it runs), read_findings (the findings of the Audit's reports, filtered) and decide_finding (a change of status of one finding, through the
// engine's lifecycle: a fix the client declares waits for a verification, a decision needs a reason).

const NOW = "2026-11-25T08:00:00.000Z";
const REPORT_ONE = "audit/chapters/001-arrival/chapter.md";
const REPORT_TWO = "audit/chapters/002-the-storm/chapter.md";

const finding = (input) => createQualityFinding({ target: { bookId: "glass", chapterId: "001-arrival", paragraphId: "001-the-quay", sourcePath: "chapters/001-arrival/001-the-quay.md" }, ...input }, NOW);

function reports() {
  const comma = finding({ category: "grammar", severity: "high", certainty: "confirmed", kind: "deterministic", description: "A comma splice joins two sentences.", evidence: "Mira stepped onto the quay. The lantern light shook on the water.", auditor: { id: "auditor:grammar-syntax", version: 1 } });
  const lantern = finding({ category: "narrative-continuity", severity: "medium", description: "The lantern is green in chapter 1 and red later.", evidence: "The lantern light shook on the water.", auditor: { id: "auditor:continuity-keeper", version: 1 } });
  const gull = finding({ category: "show-dont-tell", severity: "low", description: "The gull is told, not shown.", evidence: "A gull screamed twice.", auditor: { id: "auditor:show-dont-tell", version: 1 } });
  const one = upsertLoopFindings(null, { scope: "chapter", bookId: "glass", chapterId: "001-arrival", title: "Arrival", language: "en" }, [comma, lantern, gull], { kind: "audit" }, NOW);
  const wave = createQualityFinding({ category: "plot", severity: "critical", description: "The wave comes before the bell, against the timeline.", evidence: "The wave came before the bell.", target: { bookId: "glass", chapterId: "002-the-storm", sourcePath: "chapters/002-the-storm/001-the-wave.md" }, auditor: { id: "auditor:timeline-causality-keeper", version: 1 } }, NOW);
  const two = upsertLoopFindings(null, { scope: "chapter", bookId: "glass", chapterId: "002-the-storm", title: "The Storm", language: "en" }, [wave], { kind: "audit" }, NOW);
  return { files: [{ path: REPORT_ONE, content: serializeAuditReportFile(one) }, { path: REPORT_TWO, content: serializeAuditReportFile(two) }], ids: { comma: comma.id, lantern: lantern.id, gull: gull.id, wave: wave.id } };
}

const AUDITORS = [
  { path: "auditors/harbor-voice.md", content: "---\ntype: auditor\nid: auditor:custom:harbor-voice\nname: Harbor voice\ndescription: Checks the voice of the harbor scenes.\nscopes: [chapter]\ncontent_types: [prose]\n---\n\nRead the scenes of the harbor and say where its voice slips.\n" },
  { path: "auditors/grammar-syntax.md", content: "---\ntype: auditor\nid: auditor:grammar-syntax\nenabled: false\n---\n" },
];

async function qualityBook(server, client, options = {}) {
  const fixture = await mcpFixture(server, client, options);
  const { files, ids } = reports();
  await client.commitFiles(fixture.bookId, [...files, ...AUDITORS], "the audit");
  return { ...fixture, ids, hashes: { one: sha(files[0].content), two: sha(files[1].content) } };
}

test("list_auditors gives the book's auditors: the built-in ones, the book's own and the ones it changes, with where each runs and what it reads", async () => {
  await withServer(async (server, client) => {
    const { rpc } = await qualityBook(server, client);
    const all = done(await rpc.call("list_auditors"));
    assert.equal(all.total, 22, "twenty-one built-in auditors and the book's own");
    const grammar = all.auditors.find((auditor) => auditor.id === "auditor:grammar-syntax");
    assert.equal(grammar.enabled, false, "the book turned it off");
    assert.equal(grammar.source, "book");
    assert.equal(grammar.builtin, true);
    const harbor = all.auditors.find((auditor) => auditor.id === "auditor:custom:harbor-voice");
    assert.deepEqual([harbor.builtin, harbor.source, harbor.scopes, harbor.contentTypes], [false, "book", ["chapter"], ["prose"]]);
    assert.deepEqual(harbor.activation, { standalone: true, loop: true });
    assert.equal(harbor.mandate, undefined, "the list does not carry the mandates");
    assert.ok(all.auditors.every((auditor) => Array.isArray(auditor.warnings)));

    const saga = done(await rpc.call("list_auditors", { scope: "saga" }));
    assert.ok(saga.auditors.length > 0 && saga.auditors.every((auditor) => auditor.scopes.includes("saga")));
    assert.ok(!done(await rpc.call("list_auditors", { enabledOnly: true })).auditors.some((auditor) => auditor.id === "auditor:grammar-syntax"));
    const one = done(await rpc.call("list_auditors", { auditor: "harbor-voice" }));
    assert.equal(one.auditors.length, 1);
    assert.match(one.auditors[0].mandate, /voice slips/);
    refused(await rpc.call("list_auditors", { auditor: "no-such-auditor" }), "not_found");
    const page = done(await rpc.call("list_auditors", { limit: 2 }));
    assert.deepEqual([page.auditors.length, page.nextOffset], [2, 2]);
  });
});

test("read_findings gives the findings of the Audit's reports with the hash of each report, filtered by auditor, status, severity and chapter, in pages", async () => {
  await withServer(async (server, client) => {
    const { rpc, ids, hashes } = await qualityBook(server, client);
    const all = done(await rpc.call("read_findings"));
    assert.equal(all.total, 4);
    const comma = all.findings.find((item) => item.id === ids.comma);
    assert.deepEqual([comma.report, comma.reportHash, comma.status, comma.severity, comma.auditor.id], [REPORT_ONE, hashes.one, "open", "high", "auditor:grammar-syntax"]);
    assert.equal(all.findings[0].severity, "critical", "the gravest first");
    assert.deepEqual(all.reports.map((report) => report.path).sort(), [REPORT_ONE, REPORT_TWO]);

    assert.deepEqual(done(await rpc.call("read_findings", { severity: ["high"] })).findings.map((item) => item.id), [ids.comma]);
    assert.deepEqual(done(await rpc.call("read_findings", { auditor: "continuity-keeper" })).findings.map((item) => item.id), [ids.lantern]);
    assert.deepEqual(done(await rpc.call("read_findings", { chapter: 2 })).findings.map((item) => item.id), [ids.wave]);
    assert.equal(done(await rpc.call("read_findings", { status: ["dismissed"] })).total, 0);
    const page = done(await rpc.call("read_findings", { limit: 1 }));
    assert.deepEqual([page.findings.length, page.nextOffset, page.total], [1, 1, 4]);
    invalid(await rpc.call("read_findings", { status: ["closed"] }));
  });
});

test("decide_finding: a fix the client declares waits for a verification (never verified by saying so), a decision needs a reason, and a closed finding only reopens", async () => {
  await withServer(async (server, client) => {
    const { rpc, ids, hashes, slug } = await qualityBook(server, client);
    const before = commitCount(server);
    const fixed = done(await rpc.call("decide_finding", { report: REPORT_ONE, finding: ids.comma, status: "verified", reason: "I split the sentence in two.", expectedHash: hashes.one }));
    assert.equal(fixed.status, "fixed_pending_verification");
    assert.equal(fixed.downgraded, true);
    assert.match(fixed.message, /verif/i);
    assert.equal(commitCount(server), before + 1);
    assert.match(lastCommit(server), /^MCP \(Claude Code\): decide finding/);
    let report = parseAuditReportFile(REPORT_ONE, await onDisk(server, REPORT_ONE)).value;
    const comma = report.findings.find((item) => item.id === ids.comma);
    assert.equal(comma.status, "fixed_pending_verification");
    assert.equal(comma.verification, undefined, "no verification was made");
    assert.deepEqual(comma.history.map((entry) => [entry.from, entry.to, entry.by, entry.reason]), [["open", "fixed_pending_verification", "agent", "I split the sentence in two."]]);
    assert.equal(report.findings.length, 3, "the other findings are kept");

    // A stale report is a conflict; a decision is the author's, relayed with its reason.
    refused(await rpc.call("decide_finding", { report: REPORT_ONE, finding: ids.lantern, status: "intentional", reason: "The lantern changes colour on purpose.", expectedHash: hashes.one }), "conflict", /audit\/chapters\/001-arrival\/chapter\.md/);
    const intentional = done(await rpc.call("decide_finding", { report: REPORT_ONE, finding: ids.lantern, status: "intentional", reason: "The lantern changes colour on purpose." }));
    assert.equal(intentional.status, "intentional");
    report = parseAuditReportFile(REPORT_ONE, await onDisk(server, REPORT_ONE)).value;
    assert.deepEqual(report.findings.find((item) => item.id === ids.lantern).history.at(-1), { at: report.findings.find((item) => item.id === ids.lantern).history.at(-1).at, from: "open", to: "intentional", by: "author", reason: "The lantern changes colour on purpose." });
    refused(await rpc.call("decide_finding", { report: REPORT_ONE, finding: ids.lantern, status: "accepted", reason: "On second thought." }), "not_allowed", /reopened/);
    const reopened = done(await rpc.call("decide_finding", { report: REPORT_ONE, finding: ids.lantern, status: "reopened", reason: "The author wants it fixed after all." }));
    assert.equal(reopened.status, "reopened");

    invalid(await rpc.call("decide_finding", { report: REPORT_ONE, finding: ids.gull, status: "dismissed" }), /reason/);
    invalid(await rpc.call("decide_finding", { report: REPORT_ONE, finding: ids.gull, status: "resolved", reason: "Done." }), /status/);
    refused(await rpc.call("decide_finding", { report: REPORT_ONE, finding: "qf-nothing", status: "dismissed", reason: "Not a problem." }), "not_found");
    refused(await rpc.call("decide_finding", { report: "notes.md", finding: ids.gull, status: "dismissed", reason: "Not a problem." }), "invalid_input", /report/);
    refused(await rpc.call("decide_finding", { report: "audit/chapters/009-nothing/chapter.md", finding: ids.gull, status: "dismissed", reason: "Not a problem." }), "not_found");

    const reader = mcpClient(server, slug, await issueToken(server, "Reader", ["read"]));
    refused(await reader.call("decide_finding", { report: REPORT_ONE, finding: ids.gull, status: "dismissed", reason: "Not a problem." }), "scope");
    assert.ok((await reader.list()).includes("read_findings"));
  });
});
