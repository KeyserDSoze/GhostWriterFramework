import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAuditors, parseAuditReportFile, qualityTextHash, readAuditorReply, type QualityFinding } from "narrarium-engine";

import { auditTextPart, buildAuditTargetText, placeFinding } from "@/auditors/targetText";
import { findingResolutionRequest, readStatusFilter, statusMatches } from "@/auditors/lifecycle";
import { auditorCallCount, chosenAuditors, defaultAuditSelection, isEditorialAuditor } from "@/auditors/selection";
import { formOf, profileOf, validateForm } from "@/auditors/form";
import { runAudit, updateAuditFinding } from "@/narrarium/audit";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { ROUTED, noCallExpected, useRoutedProvider } from "./helpers/routedProvider";

// What the Audit page and the Auditors page rest on, without the pages: the text the auditors read and where their findings go, the auditors a run calls,
// the request of a finding-resolution run, the form of an auditor, and the statuses the Copilot still sets in the site's words. The AI is faked only at
// `fetch` (`useRoutedProvider`): the auditor's call is seen going through the Audit's route (B51).

const CHAPTER = "001-the-gate";
const sceneFile = (slug: string, title: string, body: string) => ({ path: `chapters/${CHAPTER}/${slug}.md`, content: `---\ntype: paragraph\ntitle: ${title}\n---\n\n${body}\n` });
const ONE = sceneFile("001-arrival", "Arrival", "The gate was open. She slammed the door.");
const TWO = sceneFile("002-night", "Night", "The night was cold. The harbor slept under the fog.");
const grammar = builtinAuditors("en").find((profile) => profile.slug === "grammar-syntax")!;
const now = "2026-12-01T10:00:00.000Z";

function chapterText(maxCharacters?: number) {
  const parts = [ONE, TWO].map((file, index) => auditTextPart({ path: file.path, chapterId: CHAPTER, paragraphId: file.path.split("/").pop()!.replace(/\.md$/, ""), title: index ? "Night" : "Arrival", content: file.content }));
  return buildAuditTargetText({ bookId: "book-1", scope: "chapter", chapterId: CHAPTER, title: "The Gate", parts, ...(maxCharacters ? { maxCharacters } : {}) });
}

function read(text: ReturnType<typeof chapterText>, reply: unknown, chunk = text.chunks[0]): QualityFinding[] {
  return readAuditorReply(reply, { profile: grammar, text: chunk.text, target: text.whole.target, now }).findings.map((finding) => placeFinding(finding, chunk, text));
}

beforeEach(async () => {
  await resetLocalWorkspace();
});

afterEach(() => {
  vi.unstubAllGlobals();
  assertProvidersClean();
});

describe("the text the auditors of a chapter read", () => {
  it("places a quoted finding on the scene that holds the quote, anchored to that scene, and a general one on the chapter", () => {
    const text = chapterText();
    expect(text.chunks).toHaveLength(1);
    expect(text.whole.key).toBe(`chapter:${CHAPTER}`);
    const [quoted, general, crossing] = read(text, { findings: [
      { category: "grammar", severity: "low", certainty: "confirmed", kind: "deterministic", quote: "The harbor slept under the fog.", description: "A sentence of the night.", why: "", evidence: "", criteria: [] },
      { category: "grammar", severity: "low", certainty: "probable", kind: "semantic", general: true, description: "The chapter shifts tense.", why: "", evidence: "", criteria: [] },
      { category: "grammar", severity: "low", certainty: "confirmed", kind: "semantic", quote: "She slammed the door.\n\n[[Night", description: "Across two scenes.", why: "", evidence: "", criteria: [] },
    ] });
    const night = text.parts[1];
    expect(quoted.position).toMatchObject({ sourcePath: TWO.path, chapterId: CHAPTER, paragraphId: "002-night" });
    expect(quoted.anchor).toMatchObject({ quote: "The harbor slept under the fog.", offset: night.text.indexOf("The harbor slept") });
    expect(quoted.targetHash).toBe(night.hash);
    expect(quoted.targetHash).toBe(qualityTextHash(night.text));
    expect(general.anchor).toBeUndefined();
    expect(general.position).toMatchObject({ chapterId: CHAPTER });
    expect(general.position.sourcePath).toBeUndefined();
    expect(general.targetHash).toBe(text.whole.hash);
    expect(text.texts.get(`chapter:${CHAPTER}`)?.hash).toBe(text.whole.hash);
    // A quote that is in no single scene is never anchored to a wrong sentence: the finding is general, and less certain.
    expect(crossing.anchor).toBeUndefined();
    expect(crossing.certainty).toBe("possible");
  });

  it("cuts a long text into calls, and anchors what a later call quotes to the whole scene", () => {
    const long = sceneFile("003-long", "Long", Array.from({ length: 40 }, (_, index) => `Paragraph ${index + 1} of a long scene, with words enough to fill a page of it.`).join("\n\n"));
    const part = auditTextPart({ path: long.path, chapterId: CHAPTER, paragraphId: "003-long", title: "Long", content: long.content });
    const text = buildAuditTargetText({ bookId: "book-1", scope: "paragraph", chapterId: CHAPTER, title: "Long", parts: [part], maxCharacters: 2_000 });
    expect(text.chunks.length).toBeGreaterThan(1);
    for (const chunk of text.chunks) expect(chunk.text.length).toBeLessThanOrEqual(2_000);
    const last = text.chunks[text.chunks.length - 1];
    const [finding] = readAuditorReply({ findings: [{ category: "grammar", severity: "low", certainty: "confirmed", kind: "deterministic", quote: "Paragraph 40 of a long scene", description: "The last one.", why: "", evidence: "", criteria: [] }] }, { profile: grammar, text: last.text, target: text.whole.target, now }).findings.map((entry) => placeFinding(entry, last, text));
    expect(finding.anchor?.offset).toBe(part.text.indexOf("Paragraph 40 of a long scene"));
    expect(finding.position.sourcePath).toBe(long.path);
    expect(auditorCallCount([grammar], text.chunks.length)).toBe(text.chunks.length);
  });
});

describe("the auditors of a run and the request of a resolution", () => {
  it("chooses by default every auditor of the Audit for the part of the book, and runs the «Editorial evaluation» as the complete-coverage audit only", () => {
    const auditors = builtinAuditors("en");
    expect(defaultAuditSelection(auditors, "paragraph").selected).toHaveLength(21);
    expect(defaultAuditSelection(auditors, "book").selected.map((profile) => profile.slug)).not.toContain("grammar-syntax");
    const chosen = chosenAuditors(auditors, "paragraph", ["auditor:editorial-evaluation", "auditor:grammar-syntax"]).selected;
    expect(chosen.map((profile) => profile.id)).toEqual(["auditor:grammar-syntax", "auditor:editorial-evaluation"]);
    expect(chosen.filter(isEditorialAuditor).map((profile) => profile.id)).toEqual(["auditor:editorial-evaluation"]);
    expect(auditorCallCount(chosen, 1)).toBe(1);
  });

  it("keeps the complete-coverage audit available when the book's evaluation style has problems (it does not read the style), unless the author turned it off", () => {
    const auditors = builtinAuditors("en").map((profile) => (profile.slug === "editorial-evaluation" ? { ...profile, evaluationStyle: { id: "evaluation-style:main", path: "evaluation-guidelines.md", selected: true }, warnings: ["evaluation-guidelines.md: the frontmatter is not valid YAML"] } : profile));
    expect(defaultAuditSelection(auditors, "chapter").selected.map((profile) => profile.slug)).toContain("editorial-evaluation");
    expect(chosenAuditors(auditors, "chapter", ["auditor:editorial-evaluation"]).selected.map((profile) => profile.slug)).toEqual(["editorial-evaluation"]);
    const off = auditors.map((profile) => (profile.slug === "editorial-evaluation" ? { ...profile, enabled: false } : profile));
    expect(defaultAuditSelection(off, "chapter").selected.map((profile) => profile.slug)).not.toContain("editorial-evaluation");
    expect(chosenAuditors(off, "chapter", ["auditor:editorial-evaluation"]).selected).toEqual([]);
  });

  it("resolves the findings of one chapter at a time, and the findings of several scenes of it in the chapter", () => {
    const text = chapterText();
    const findings = read(text, { findings: [
      { category: "grammar", severity: "low", certainty: "confirmed", kind: "deterministic", quote: "The gate was open.", description: "One.", why: "", evidence: "", criteria: [] },
      { category: "grammar", severity: "low", certainty: "confirmed", kind: "deterministic", quote: "The night was cold.", description: "Two.", why: "", evidence: "", criteria: [] },
    ] });
    const built = findingResolutionRequest({ findings, target: { scope: "chapter", chapterId: CHAPTER, title: "The Gate" }, language: "en" });
    if (!("request" in built)) throw new Error(built.problem);
    expect(built.request.scope).toMatchObject({ kind: "chapter", ref: "chapter:1", chapter: 1, findings: findings.map((finding) => finding.id) });
    expect(built.request.participants?.auditors).toEqual(["auditor:grammar-syntax"]);
    const elsewhere = { ...findings[1], position: { ...findings[1].position, chapterId: "002-the-sea" } };
    expect(findingResolutionRequest({ findings: [findings[0], elsewhere], target: { scope: "book", title: "Book" } })).toEqual({ problem: "oneChapter" });
    expect(findingResolutionRequest({ findings: Array.from({ length: 41 }, () => findings[0]), target: { scope: "chapter", chapterId: CHAPTER, title: "The Gate" } })).toEqual({ problem: "tooMany" });
  });

  it("reads the site's statuses in an address as the engine reads them", () => {
    expect(readStatusFilter("ignored")).toBe("dismissed");
    expect(readStatusFilter("false-positive")).toBe("false_positive");
    expect(readStatusFilter("needs-review")).toBe("needs-review");
    expect(readStatusFilter("fixed_pending_verification")).toBe("fixed_pending_verification");
    expect(readStatusFilter("nonsense")).toBe("all");
    expect(statusMatches({ status: "fixed_pending_verification" }, "needs-review")).toBe(true);
    expect(statusMatches({ status: "open" }, "needs-review")).toBe(false);
  });

  it("turns the form of an auditor back into the same profile when nothing changed, and says what cannot be saved", () => {
    expect(profileOf(formOf(grammar), grammar)).toEqual(grammar);
    expect(validateForm({ ...formOf(grammar), maxFindings: "0", scopes: [], weight: "-1" })).toEqual({ maxFindings: "maxFindings", scopes: "scopesRequired", weight: "weight" });
  });
});

describe("a run of the auditors on a chapter, and the statuses the Copilot sets", () => {
  it("calls the chosen auditor once on the chapter, puts its finding on its scene, and maps the site's statuses with a reason", async () => {
    const local = await createLocalOnlyBook("The Glass Harbor", [
      { path: `chapters/${CHAPTER}/chapter.md`, content: `---\ntype: chapter\ntitle: The Gate\n---\n\n# The Gate\n` },
      ONE,
      TWO,
    ]);
    const ai = useRoutedProvider("audit", noCallExpected);
    ai.answer(() => ({ findings: [{ category: "grammar", severity: "medium", certainty: "confirmed", kind: "deterministic", quote: "The harbor slept under the fog.", description: "Fog without article.", why: "", evidence: "", criteria: [] }] }));
    const target = { scope: "chapter" as const, bookId: local.book.id, chapterId: CHAPTER };
    const report = await runAudit({ accountScope: localWorkspaceScope(), token: local.token, book: local.book, branch: local.branch, structure: local.structure, settings: ai.settings, target, auditors: [grammar] });
    // One request, on the whole chapter, through the Audit's route: its integration, its model (B51).
    expect(ai.calls.map((call) => [call.integration, call.model])).toEqual([[ROUTED.integration, ROUTED.model]]);
    expect(ai.calls[0].system).toContain("(auditor:grammar-syntax, version");
    for (const text of ["The gate was open.", "The harbor slept under the fog."]) expect(ai.calls[0].user).toContain(text);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ auditor: { id: "auditor:grammar-syntax", version: 1 }, position: { sourcePath: TWO.path, paragraphId: "002-night" } });

    const ignored = await updateAuditFinding({ token: local.token, book: local.book, branch: local.branch, structure: local.structure, target, findingId: report.findings[0].id, status: "ignored" });
    expect(ignored.findings[0].status).toBe("dismissed");
    expect(ignored.findings[0].history[ignored.findings[0].history.length - 1]).toMatchObject({ from: "open", to: "dismissed", by: "author" });
    expect(ignored.findings[0].history[ignored.findings[0].history.length - 1]?.reason).toBeTruthy();
    const reopened = await updateAuditFinding({ token: local.token, book: local.book, branch: local.branch, structure: local.structure, target, findingId: report.findings[0].id, status: "open" });
    expect(reopened.findings[0].status).toBe("reopened");
    const file = await createBrowserBookStore(local.book, local.branch).read(`audit/chapters/${CHAPTER}/chapter.md`);
    expect(parseAuditReportFile(`audit/chapters/${CHAPTER}/chapter.md`, file?.content).value?.findings[0].status).toBe("reopened");
  });
});
