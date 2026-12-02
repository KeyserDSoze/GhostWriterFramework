import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQualityFinding, parseAuditReportFile, parseAuditor, quoteAnchor, qualityTextHash, serializeAuditReportFile, serializeAuditor, transitionFinding, type QualityAuditReport, type QualityFinding } from "narrarium-engine";

const runs = vi.hoisted(() => ({ startEditorialRun: vi.fn() }));
vi.mock("@/editorial/runs", async (importOriginal) => ({ ...await importOriginal<typeof import("@/editorial/runs")>(), startEditorialRun: runs.startEditorialRun }));

const mocks = vi.hoisted(() => ({
  local: null as null | { book: unknown; structure: unknown; branch: string },
  reload: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@/hooks/useBookStructure", () => ({
  useBookStructure: () => ({ book: mocks.local?.book ?? null, structure: mocks.local?.structure ?? null, loading: false, error: undefined, reload: mocks.reload }),
}));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: mocks.local?.branch ?? "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));
vi.mock("@/store/pageActionsStore", () => ({ useRegisterPageActions: () => undefined }));

import i18n from "@/i18n";
import { AuditPage } from "@/pages/AuditPage";
import { parseAuditReport, serializeAuditReport } from "@/narrarium/audit";
import { sceneTextOf } from "@/auditors/targetText";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { accessibilityProblems } from "./helpers/a11y";
import { ROUTED, useRoutedProvider, type RoutedCall, type RoutedProvider } from "./helpers/routedProvider";

// The standalone Audit with the auditors (§16.3, §16.4): the author chooses the auditors of a run, each one is a call of its own, their findings go into the
// same report (`audit/**.md`) with who found them, and their lifecycle lives there: a decision needs a reason and survives a rerun, «Resolve» starts a
// finding-resolution run, a declared fix is verified only by a check of the changed text, a finding whose passage is gone is stale. The AI is faked only at
// `fetch` (`useRoutedProvider`): each auditor's call goes through the app's router to the integration and the model of the Audit's route (B51).

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const CHAPTER = "001-the-gate";
const SCENE = `chapters/${CHAPTER}/001-arrival.md`;
const REPORT = `audit/chapters/${CHAPTER}/paragraphs/001-arrival.md`;
const PROSE = "The gate was open. She slammed the door. She was furious.\n\nThe night was cold and the harbor slept.";
const scene = (body: string) => `---\ntype: paragraph\nid: paragraph:${CHAPTER}:001-arrival\ntitle: Arrival\n---\n\n${body}\n`;
const GRAMMAR = { category: "grammar", severity: "medium", certainty: "confirmed", kind: "deterministic", quote: "The gate was open.", description: "Tense mismatch at the gate.", why: "The scene is in another tense.", evidence: "«The gate was open.»", suggestion: "Keep one tense.", criteria: ["syntax"] };
const TELL = { category: "show-dont-tell", severity: "low", certainty: "probable", kind: "style", quote: "She was furious.", description: "The anger is told after the slam shows it.", why: "The gesture already says it.", evidence: "«She slammed the door. She was furious.»", suggestion: "Cut the sentence.", criteria: ["redundant-tell"] };

const replies = new Map<string, unknown>();
let local: LocalFirstBook;
let ai: RoutedProvider;

/** The auditor's reply, by the auditor its system prompt names (`(auditor:…, version N)`): the findings set for it, else none. */
const auditorReply = ({ system }: RoutedCall) => [...replies].find(([id]) => system.includes(`(${id}, version`))?.[1] ?? { findings: [] };

/** The requests of the auditors so far: each through the Audit's route, to its integration and its model, forcing the auditor's function. */
function auditorCalls(): RoutedCall[] {
  for (const call of ai.calls) expect([call.integration, call.model, call.tool]).toEqual([ROUTED.integration, ROUTED.model, expect.any(String)]);
  return ai.calls;
}

const store = () => createBrowserBookStore(local.book, local.branch);
const readReport = async () => parseAuditReportFile(REPORT, (await store().read(REPORT))?.content).value!;
const card = (description: string) => screen.getByRole("article", { name: description });

async function setup(language: "en" | "it" = "en") {
  await act(async () => { await i18n.changeLanguage(language); });
  local = await createLocalOnlyBook("The Glass Harbor", [
    { path: `chapters/${CHAPTER}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${CHAPTER}\ntitle: The Gate\n---\n\n# The Gate\n` },
    { path: SCENE, content: scene(PROSE) },
  ]);
  mocks.local = { book: local.book, structure: local.structure, branch: local.branch };
  ai = useRoutedProvider("audit", auditorReply, { ui: { ...DEFAULT_SETTINGS.ui, language } });
}

function renderAudit() {
  render(
    <MemoryRouter initialEntries={[`/app/books/${local.book.id}/chapters/${CHAPTER}/paragraphs/001/audit`]}>
      <Routes><Route path="/app/books/:bookId/chapters/:chapterId/paragraphs/:paragraphNum/audit" element={<AuditPage />} /></Routes>
    </MemoryRouter>,
  );
}

async function selector() {
  const region = await screen.findByRole("region", { name: t("auditors.audit.selector.title") }, { timeout: 20_000 });
  await within(region).findAllByRole("checkbox", undefined, { timeout: 20_000 });
  return region;
}

/** Choose exactly these auditors, then run the audit (the run asks first). */
async function runWith(names: string[]) {
  const region = await selector();
  fireEvent.click(within(region).getByRole("button", { name: t("auditors.audit.selector.none") }));
  for (const name of names) fireEvent.click(within(region).getByRole("checkbox", { name }));
  const calls = ai.calls.length;
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const run = screen.queryAllByRole("button", { name: t("audit.actions.run") })[0] ?? screen.getByRole("button", { name: t("audit.actions.rerun") });
  fireEvent.click(run);
  await waitFor(() => expect(auditorCalls().length).toBe(calls + names.length));
  await waitFor(() => expect(screen.getByText(t("audit.progress.completed"))).toBeInTheDocument());
}

async function reason(text: string) {
  const dialog = await screen.findByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: t("auditors.audit.reason.confirm") });
  expect(confirm).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText(t("auditors.audit.reason.label")), { target: { value: text } });
  fireEvent.click(confirm);
}

beforeEach(async () => {
  await resetLocalWorkspace();
  replies.clear();
  replies.set("auditor:grammar-syntax", { findings: [GRAMMAR] });
  replies.set("auditor:show-dont-tell", { findings: [TELL] });
  runs.startEditorialRun.mockReset();
  mocks.reload.mockReset();
  mocks.toast.mockReset();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  assertProvidersClean();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the auditors of a standalone audit", () => {
  it("calls each chosen auditor once and keeps their findings in the report with who found them, after a reload too (A55)", async () => {
    await setup();
    renderAudit();
    const region = await selector();
    // By default: the auditors that run in the Audit and apply to a scene, every one of them.
    expect(within(region).getByRole("checkbox", { name: "Grammar and syntax" })).toBeChecked();
    fireEvent.click(within(region).getByRole("button", { name: t("auditors.audit.selector.none") }));
    fireEvent.click(within(region).getByRole("checkbox", { name: "Grammar and syntax" }));
    fireEvent.click(within(region).getByRole("checkbox", { name: "Show, don't tell" }));
    expect(within(region).getByText(t("auditors.audit.selector.calls", { count: 2 }))).toBeInTheDocument();

    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getAllByRole("button", { name: t("audit.actions.run") })[0]);
    // One request for each auditor, each with the auditor's own prompt, through the Audit's route (B51).
    await waitFor(() => expect(auditorCalls()).toHaveLength(2));
    expect(ai.calls.map((call) => /\((auditor:[\w:-]+), version/.exec(call.system)?.[1]).sort()).toEqual(["auditor:grammar-syntax", "auditor:show-dont-tell"]);
    expect(await screen.findByRole("article", { name: GRAMMAR.description })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: TELL.description })).toBeInTheDocument();

    // The report on the screen: every action and field named, the severity said in words and not only by its colour, nothing dangling (A75).
    expect(accessibilityProblems()).toEqual([]);
    expect(screen.getByRole("combobox", { name: t("audit.depth.label") })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: GRAMMAR.description })).toHaveTextContent(t("audit.severities.medium"));

    const report = await readReport();
    expect(report.findings.map((finding) => finding.auditor?.id).sort()).toEqual(["auditor:grammar-syntax", "auditor:show-dont-tell"]);
    const grammar = report.findings.find((finding) => finding.auditor?.id === "auditor:grammar-syntax")!;
    expect(grammar).toMatchObject({ category: "grammar", kind: "deterministic", status: "open", anchor: { quote: "The gate was open." }, position: { sourcePath: SCENE, chapterId: CHAPTER, paragraphId: "001-arrival" } });
    expect(grammar.targetHash).toBe(qualityTextHash(sceneTextOf(scene(PROSE))));

    cleanup();
    renderAudit();
    const reloaded = await screen.findByRole("article", { name: GRAMMAR.description });
    expect(within(reloaded).getByRole("figure", { name: t("auditors.audit.finding.passage") })).toHaveTextContent("The gate was open.");
    expect(within(reloaded).getByText(t("auditors.audit.finding.auditor", { name: "Grammar and syntax", version: 1 }))).toBeInTheDocument();
    expect(screen.getByRole("article", { name: TELL.description })).toBeInTheDocument();
  });

  it("offers the author's own auditors of the book among those of the audit, and runs them like the built-in ones", async () => {
    await setup();
    const own = { ...parseAuditor("", { id: "auditor:custom:weather-checker" }), name: "Weather checker", mandate: "Check that the weather stays coherent within a day.", warnings: [] };
    await store().commit([{ path: "auditors/weather-checker.md", content: serializeAuditor(own, null, { below: null }), expectedHash: null }], "Add an auditor");
    replies.set("auditor:custom:weather-checker", { findings: [{ category: "continuity", severity: "low", certainty: "possible", kind: "semantic", quote: "The night was cold and the harbor slept.", description: "A cold night after a warm noon.", why: "", evidence: "", criteria: [] }] });
    renderAudit();
    expect(within(await selector()).getByRole("checkbox", { name: "Weather checker" })).toBeChecked();
    await runWith(["Weather checker"]);
    expect(await screen.findByRole("article", { name: "A cold night after a warm noon." })).toBeInTheDocument();
    expect((await readReport()).findings.map((finding) => finding.auditor?.id)).toEqual(["auditor:custom:weather-checker"]);
  });

  it("asks a reason to dismiss a finding, and a rerun of the same text does not reopen it", async () => {
    await setup();
    renderAudit();
    await runWith(["Grammar and syntax"]);
    fireEvent.click(within(await screen.findByRole("article", { name: GRAMMAR.description })).getByRole("button", { name: t("auditors.audit.actions.dismiss") }));
    await reason("The narrator's voice wants this tense.");
    await waitFor(() => expect(within(card(GRAMMAR.description)).getByText(t("auditors.audit.status.dismissed"))).toBeInTheDocument());
    let finding = (await readReport()).findings[0];
    expect(finding.status).toBe("dismissed");
    expect(finding.history[finding.history.length - 1]).toMatchObject({ from: "open", to: "dismissed", by: "author", reason: "The narrator's voice wants this tense." });

    await runWith(["Grammar and syntax"]);
    await waitFor(() => expect(within(card(GRAMMAR.description)).getByText(t("auditors.audit.status.dismissed"))).toBeInTheDocument());
    const report = await readReport();
    expect(report.findings).toHaveLength(1);
    finding = report.findings[0];
    expect(finding.status).toBe("dismissed");
  });

  it("starts a finding-resolution run on the selected findings and marks them in resolution (A56)", async () => {
    await setup();
    runs.startEditorialRun.mockResolvedValue({ runId: "run-fix0001", state: {}, problems: [] });
    renderAudit();
    await runWith(["Grammar and syntax", "Show, don't tell"]);
    fireEvent.click(screen.getByRole("checkbox", { name: t("auditors.audit.finding.select", { description: GRAMMAR.description }) }));
    fireEvent.click(screen.getByRole("checkbox", { name: t("auditors.audit.finding.select", { description: TELL.description }) }));
    fireEvent.click(screen.getByRole("button", { name: t("auditors.audit.actions.resolve") }));

    await waitFor(() => expect(runs.startEditorialRun).toHaveBeenCalledTimes(1));
    const ids = (await readReport()).findings.map((finding) => finding.id);
    const { request, book, branch } = runs.startEditorialRun.mock.calls[0][0];
    expect(book).toMatchObject({ id: local.book.id });
    expect(branch).toBe(local.branch);
    expect(request).toMatchObject({ preset: "finding-resolution", mode: "resolve", scope: { kind: "scene", ref: `scene:${CHAPTER}#001-arrival`, chapter: 1 } });
    expect([...request.scope.findings].sort()).toEqual([...ids].sort());
    expect(request.participants.auditors.sort()).toEqual(["auditor:grammar-syntax", "auditor:show-dont-tell"]);
    expect(request.inputs.feedback).toEqual(expect.arrayContaining([expect.objectContaining({ source: "author", quote: "The gate was open.", text: expect.stringContaining(GRAMMAR.description) })]));

    await waitFor(() => expect(within(card(GRAMMAR.description)).getByText(t("auditors.audit.status.in_resolution"))).toBeInTheDocument());
    expect(within(card(TELL.description)).getByText(t("auditors.audit.status.in_resolution"))).toBeInTheDocument();
    for (const finding of (await readReport()).findings) {
      expect(finding.status).toBe("in_resolution");
      expect(finding.history[finding.history.length - 1]?.reason).toContain("run-fix0001");
    }
  });

  it("does not take a declared fix for a verified one: Verify checks the current text, and only a changed text that passes is verified (A56)", async () => {
    await setup();
    renderAudit();
    await runWith(["Grammar and syntax"]);
    fireEvent.click(within(await screen.findByRole("article", { name: GRAMMAR.description })).getByRole("button", { name: t("auditors.audit.actions.markFixed") }));
    await waitFor(() => expect(within(card(GRAMMAR.description)).getByText(t("auditors.audit.status.fixed_pending_verification"))).toBeInTheDocument());

    // The auditor does not find it again, but the text did not change: nothing in it was fixed.
    replies.set("auditor:grammar-syntax", { findings: [] });
    const before = ai.calls.length;
    fireEvent.click(within(card(GRAMMAR.description)).getByRole("button", { name: t("auditors.audit.actions.verify") }));
    await waitFor(() => expect(auditorCalls().length).toBe(before + 1));
    expect(await screen.findByText(t("auditors.audit.messages.unchanged", { count: 1 }), { exact: false })).toBeInTheDocument();
    expect(within(card(GRAMMAR.description)).getByText(t("auditors.audit.status.fixed_pending_verification"))).toBeInTheDocument();
    expect((await readReport()).findings[0].status).toBe("fixed_pending_verification");

    // The author rewrites the sentence; the check on the new text passes.
    await store().commit([{ path: SCENE, content: scene(PROSE.replace("The gate was open.", "The gate stood open.")) }], "Fix the tense");
    fireEvent.click(within(card(GRAMMAR.description)).getByRole("button", { name: t("auditors.audit.actions.verify") }));
    await waitFor(() => expect(auditorCalls().length).toBe(before + 2));
    await waitFor(() => expect(within(card(GRAMMAR.description)).getByText(t("auditors.audit.status.verified"))).toBeInTheDocument());
    const verified = (await readReport()).findings[0];
    expect(verified.status).toBe("verified");
    expect(verified.verification).toMatchObject({ result: "verified", by: "auditor", textHash: qualityTextHash(sceneTextOf(scene(PROSE.replace("The gate was open.", "The gate stood open.")))) });
  });

  it("reads the site's reports and writes them back without losing what the engine added to them", async () => {
    await setup();
    const now = "2026-11-30T10:00:00.000Z";
    const text = sceneTextOf(scene(PROSE));
    const found = quoteAnchor(text, "She was furious.");
    if (!("anchor" in found)) throw new Error("the quote is in the text");
    const engineFinding: QualityFinding = {
      ...createQualityFinding({ category: "show-dont-tell", kind: "style", severity: "low", certainty: "probable", description: "Told after shown.", evidence: "«She was furious.»", target: { bookId: local.book.id, chapterId: CHAPTER, paragraphId: "001-arrival", sourcePath: SCENE, hash: qualityTextHash(text) }, anchor: found.anchor, auditor: { id: "auditor:show-dont-tell", version: 1 }, criteria: ["redundant-tell"] }, now),
      cluster: [{ id: "qf-a", auditor: "auditor:show-dont-tell" }, { id: "qf-b", auditor: "auditor:voices-keeper" }],
      extra: { reviewer: "anna" },
    };
    const accepted = transitionFinding(engineFinding, "accepted", { by: "author", at: now });
    if (accepted.ok === false) throw new Error(accepted.problem);
    const legacyFinding: QualityFinding = {
      id: "audit-0123456789abcdef0123", stableKey: "third-night", category: "timeline", severity: "high", certainty: "probable", status: "open",
      position: { bookId: local.book.id, chapterId: CHAPTER, paragraphId: "001-arrival", textOffset: 4, excerpt: "gate", sourcePath: SCENE },
      description: "The third night contradicts the timeline.", evidence: "«the third night»", structuredSourceRef: { path: SCENE, chapterId: CHAPTER, paragraphId: "001-arrival", textOffset: 4 },
      conflictExplanation: "The departure is on the second night.", correctionSuggestion: "Write «the second night».", authorNote: "", createdAt: now, updatedAt: now,
      criteria: [], kind: "semantic", origin: { kind: "audit" }, sources: [], graphRefs: [], history: [],
    };
    const report = {
      schemaVersion: 1, type: "audit", id: `audit:paragraph:${CHAPTER}:001-arrival`, scope: "paragraph", bookId: local.book.id, chapterId: CHAPTER, paragraphId: "001-arrival", paragraphNum: "001",
      targetId: `paragraph:${CHAPTER}:001-arrival`, targetTitle: "Arrival", reportPath: REPORT, sourcePath: SCENE, href: "", sourceHref: "", language: "en", depth: "standard", status: "completed",
      createdAt: now, updatedAt: now, sourceManifest: [], sourceHash: "", timelineVersion: "", secretsVersion: "", entityContextHash: "", contextSettings: { severityThreshold: "low" },
      strategy: "hierarchical-complete-coverage", passCount: 1, chunkCount: 1, maxChunkCharacters: 45_000, generationRuns: [], requestIds: [], providers: [], integrationIds: [], models: [],
      inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, findings: [legacyFinding, accepted.finding], executiveSummary: "Two findings.", recommendedFixOrder: [], finalAssessment: "Review.",
      auditResult: "needs-review", missingContext: [], body: "", stale: false, extra: { customKey: "keep-me" },
    } as QualityAuditReport;
    const raw = serializeAuditReportFile(report);
    // Read and written as it was, byte for byte.
    expect(serializeAuditReport(parseAuditReport(REPORT, raw)!)).toBe(raw);
    await store().commit([{ path: REPORT, content: raw, expectedHash: null }], "An audit made elsewhere");
    const before = parseAuditReportFile(REPORT, raw).value!;

    renderAudit();
    const legacy = await screen.findByRole("article", { name: legacyFinding.description });
    expect(within(card("Told after shown.")).getByText(t("auditors.audit.status.accepted"))).toBeInTheDocument();
    fireEvent.change(within(legacy).getByLabelText(t("audit.findings.authorNote")), { target: { value: "Checked with the author." } });
    fireEvent.click(within(legacy).getByRole("button", { name: t("audit.actions.saveNote") }));
    await waitFor(async () => expect((await store().read(REPORT))!.content).toContain("Checked with the author."));

    const after = await readReport();
    expect(after.extra).toEqual({ customKey: "keep-me" });
    expect(after.findings.find((finding) => finding.id === accepted.finding.id)).toEqual(before.findings.find((finding) => finding.id === accepted.finding.id));
    expect(after.findings.find((finding) => finding.id === legacyFinding.id)).toMatchObject({ authorNote: "Checked with the author.", status: "open" });
  });
});

describe.each(["en", "it"] as const)("a finding whose passage is gone (%s)", (language) => {
  it("is shown stale, with the reason, when the page opens (A57)", async () => {
    await setup(language);
    renderAudit();
    await runWith(["Grammar and syntax"]);
    await store().commit([{ path: SCENE, content: scene("She stood at the gate. The night was cold and the harbor slept.") }], "Rewrite the scene");
    cleanup();
    renderAudit();
    const stale = await screen.findByRole("article", { name: GRAMMAR.description });
    await waitFor(() => expect(within(stale).getByText(t("auditors.audit.status.stale"))).toBeInTheDocument());
    expect(within(stale).getByText(t("auditors.audit.finding.stale", { reason: t("auditors.audit.staleReasons.passage_removed") }))).toBeInTheDocument();
  });
});
