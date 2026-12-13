import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { parseAuditReportFile, serializeAuditReportFile, type QualityAuditReport, type QualityFinding } from "narrarium-engine";

// The pages that the Copilot reads and changes with a reviewed proposal: the annotations, the book's settings (book.md), the research files and the findings of the
// audit. What it sees of each (never a token or a key), and the proposal each makes (the files as they should be written, a row for every thing it touches).

const files = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/github/githubClient", async (importOriginal) => {
  const { RepositoryError } = await import("@/repository/repositoryError");
  return {
    ...(await importOriginal<typeof import("@/github/githubClient")>()),
    readFileWithSha: vi.fn(async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
      const file = await files.store.read(path);
      if (!file) throw new RepositoryError(`${path} was not found.`, "not-found", "read", 404);
      return { content: file.content, sha: file.hash };
    }),
  };
});

import { parseAppRoute, type LoadedWriterContext } from "@/assistant/context";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { loadPage, pageIdForPrompt, pageIdForRoute } from "@/assistant/pages/registry";
import { annotationsPage, annotationsStateText, annotationsOfStructure, planAnnotationStatus, annotationStatusSchema } from "@/assistant/pages/annotations";
import { bookSettingsPage, bookSettingsSchema, planBookSettings } from "@/assistant/pages/bookSettings";
import { researchPage, researchChangesSchema, planResearchChanges } from "@/assistant/pages/research";
import { auditPage, auditStatusSchema } from "@/assistant/pages/audit";
import { parseChapterAnnotations, liveAnnotations } from "@/annotations/format";
import { BELL, BOOK_FILES, GATE, IDS } from "./helpers/annotationsBook";
import type { AssistantAction } from "@/assistant/store";
import type { PageEnv } from "@/assistant/pages/types";
import type { BookStructure } from "@/types/book";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";

const SECRET = "ZZ-SECRET-MARKER";
const BOOK = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: 2, bookToken: `ghp_${SECRET}`, bookTokenLabel: `label ${SECRET}`, addedAt: "now" } as BookEntry;
const SETTINGS = { ...DEFAULT_SETTINGS, defaultGitHubToken: `ghp_${SECRET}`, ui: { ...DEFAULT_SETTINGS.ui, language: "en" } } as AppSettings;
const AUDIT_PATH = `audit/chapters/${GATE}/chapter.md`;

function structure(): BookStructure {
  return {
    title: "The Glass Harbor",
    language: "en",
    chapters: [
      { slug: GATE, title: "The Gate", path: `chapters/${GATE}`, paragraphs: [], auditPath: AUDIT_PATH },
      { slug: BELL, title: "The Bell", path: `chapters/${BELL}`, paragraphs: [] },
    ],
    annotationFiles: BOOK_FILES.filter((file) => file.path.startsWith("annotations/chapters/")).map((file) => ({ path: file.path, sha: "x", size: 1, content: file.content })),
    researchFiles: [
      { path: "research/harbor-pilots.md", sha: "a", slug: "harbor-pilots", title: "Harbor pilots" },
      { path: "research/harbor-guild.md", sha: "b", slug: "harbor-guild", title: "Harbor guild" },
      { path: "research/wikipedia/pilotage.md", sha: "c", slug: "pilotage", title: "Pilotage" },
    ],
    characters: [], locations: [], factions: [], items: [], secrets: [], timelines: [], readerPersonas: [], readerEvaluationFiles: [],
  } as unknown as BookStructure;
}

function context(pathname: string): LoadedWriterContext {
  return { route: parseAppRoute(pathname), book: BOOK, structure: structure(), chapter: null, paragraph: null, title: "Page", summary: "", availableFiles: [], relevantFiles: [], loadedFilePaths: [], noteTargetPath: null, branch: "main", branchReady: true } as unknown as LoadedWriterContext;
}

function env(pathname: string, patch: Partial<PageEnv> = {}): PageEnv {
  const loaded = context(pathname);
  return { settings: SETTINGS, book: BOOK, branch: "main", token: `ghp_${SECRET}`, structure: loaded.structure!, context: loaded, prompt: "x", italian: false, view: null, accountScope: null, ...patch };
}

const tool = (page: { tools: readonly { id: string; run: (args: never, env: PageEnv) => Promise<unknown> }[] }, id: string) => page.tools.find((entry) => entry.id === id)!;
type Outcome = { kind: string; text: string; message?: { text: string; action: Extract<AssistantAction, { kind: "apply-file-updates" }> } };

const FINDING = (id: string, severity: string, category: string, status = "open", history: QualityFinding["history"] = []): QualityFinding => ({
  id, stableKey: id, category, severity: severity as QualityFinding["severity"], certainty: "probable", status: status as QualityFinding["status"],
  position: { bookId: "book-1", chapterId: GATE, paragraphId: "001-opening", textOffset: 4, excerpt: "gate", sourcePath: "chapters/x.md" },
  description: `Finding ${id}`, evidence: "«gate»", conflictExplanation: "why", correctionSuggestion: "fix", authorNote: "", createdAt: "2026-11-30T10:00:00.000Z", updatedAt: "2026-11-30T10:00:00.000Z",
  criteria: [], kind: "style", origin: { kind: "audit" }, sources: [], graphRefs: [], history,
} as unknown as QualityFinding);

function reportFile(findings: QualityFinding[]): string {
  return serializeAuditReportFile({
    schemaVersion: 1, type: "audit", id: `audit:chapter:${GATE}`, scope: "chapter", bookId: "book-1", chapterId: GATE, targetId: `chapter:${GATE}`, targetTitle: "The Gate", reportPath: AUDIT_PATH, sourcePath: `chapters/${GATE}/chapter.md`,
    href: "", sourceHref: "", language: "en", depth: "standard", status: "completed", createdAt: "2026-11-30T10:00:00.000Z", updatedAt: "2026-11-30T10:00:00.000Z", sourceManifest: [], sourceHash: "", timelineVersion: "", secretsVersion: "", entityContextHash: "",
    contextSettings: { severityThreshold: "low" }, strategy: "hierarchical-complete-coverage", passCount: 1, chunkCount: 1, maxChunkCharacters: 45_000, generationRuns: [], requestIds: [], providers: [], integrationIds: [], models: [],
    inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, findings, executiveSummary: "Findings.", recommendedFixOrder: [], finalAssessment: "Review.", auditResult: "needs-review", missingContext: [], body: "", stale: false,
  } as unknown as QualityAuditReport);
}

beforeEach(() => {
  files.store = new MemoryBookStore({
    ...Object.fromEntries(BOOK_FILES.map((file) => [file.path, file.content])),
    "book.md": "---\n# the book\ntype: book\ntitle: The Glass Harbor\nlanguage: en\nghostwriter: noir\nsubtitle: A pilot's tale\n---\n\nA pilot who knows every rock.\n",
    "research/harbor-pilots.md": "---\ntype: research\ntitle: Harbor pilots\nsource: notes\n---\n\nPilots boarded at dawn.\n",
    "research/harbor-guild.md": "---\ntype: research\ntitle: Harbor guild\n---\n\nThe guild met on Thursdays.\n",
    "research/wikipedia/pilotage.md": "---\ntype: research\ntitle: Pilotage\nsource: wikipedia\n---\n\nPilotage is the practice of guiding ships.\n",
    [AUDIT_PATH]: reportFile([FINDING("audit-aaaaaaaaaaaaaaaaaaaa", "low", "style"), FINDING("audit-bbbbbbbbbbbbbbbbbbbb", "low", "style"), FINDING("audit-cccccccccccccccccccc", "high", "timeline"), FINDING("audit-dddddddddddddddddddd", "low", "voice")]),
  });
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the new packs are found", () => {
  it("by the pages' addresses and by the words of a request about them", () => {
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/annotations"))).toBe("annotations");
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/settings"))).toBe("book-settings");
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/audit"))).toBe("audit");
    expect(pageIdForRoute(parseAppRoute("/app/books/book-1/research"))).toBe("research");
    expect(pageIdForPrompt("mark all the open annotations of chapter 3 as resolved")).toBe("annotations");
    expect(pageIdForPrompt("segna come risolte le annotazioni del capitolo 3")).toBe("annotations");
    expect(pageIdForPrompt("change the title of the book to Harbor")).toBe("book-settings");
    expect(pageIdForPrompt("delete the research files about pilots")).toBe("research");
  });

  it("load with their tools", async () => {
    const page = await loadPage({ context: context("/app/books/book-1/annotations"), settings: SETTINGS, book: BOOK, branch: "main", token: "local", prompt: "x", accountScope: null });
    expect(page?.id).toBe("annotations");
    expect(page!.state).toContain("Annotations of the book: 5");
    expect(annotationsPage.tools.map((entry) => entry.id)).toEqual(["read_annotations", "propose_annotation_status"]);
    expect(bookSettingsPage.tools.map((entry) => entry.id)).toEqual(["read_book_settings", "propose_book_settings"]);
    expect(researchPage.tools.map((entry) => entry.id)).toEqual(["read_research", "propose_research_changes"]);
    expect(auditPage.tools.map((entry) => entry.id)).toEqual(["read_audit_findings", "propose_audit_finding_status"]);
    for (const page of [annotationsPage, bookSettingsPage, researchPage, auditPage]) for (const entry of page.tools) expect(Boolean(entry.writes)).toBe(entry.id.startsWith("propose_"));
  });
});

describe("the Annotations page", () => {
  it("lets the Copilot see the counts by chapter and status, and the notes of a chapter by status", async () => {
    const state = annotationsStateText(annotationsOfStructure(structure().annotationFiles), { chapter: GATE, status: "pending" });
    expect(state).toContain("Annotations of the book: 5 (3 open, 1 later, 1 handled, 0 dismissed)");
    expect(state).toContain(`- ${GATE}: 4 (`);
    expect(state).toContain("On the page now: chapter: 001-the-gate; status: pending.");
    const read = await tool(annotationsPage, "read_annotations").run({ chapter: 1, status: "open" } as never, env("/app/books/book-1/annotations")) as Outcome;
    expect(read.text).toContain("2 annotations in 001-the-gate");
    expect(read.text).toContain(IDS.steel);
    expect(read.text).not.toContain(IDS.rope);
  });

  it("proposes «all the open annotations of chapter 1 resolved» as one review of the notes, written as the annotations' own functions write them", async () => {
    const outcome = await tool(annotationsPage, "propose_annotation_status").run({ to: "resolved", chapter: 1, from: "open" } as never, env("/app/books/book-1/annotations")) as Outcome;
    expect(outcome.kind).toBe("proposal");
    const action = outcome.message!.action;
    expect(action.review?.page).toBe("annotations");
    expect(action.review?.rows.map((row) => [row.id, row.change, row.from, row.to])).toEqual([[IDS.steel, "edited", "open", "handled"], [IDS.gone, "edited", "open", "handled"]]);
    expect(action.updates.map((update) => update.path)).toEqual([`annotations/chapters/${GATE}.yml`]);
    expect(action.sourceRevisions?.[`annotations/chapters/${GATE}.yml`]).toBe((await files.store.read(`annotations/chapters/${GATE}.yml`))!.hash);
    expect(isValidAssistantActionShape(action)).toBe(true);
    const written = parseChapterAnnotations(action.updates[0].content!, GATE);
    expect(written.ok).toBe(true);
    const notes = liveAnnotations(written.file!);
    expect(notes.map((note) => [note.id, note.status])).toEqual([[IDS.steel, "handled"], [IDS.lanterns, "handled"], [IDS.oranges, "later"], [IDS.gone, "handled"]]);
    expect(notes.find((note) => note.id === IDS.steel)?.resolution?.by).toBe("author");
    expect(notes.find((note) => note.id === IDS.lanterns)?.resolution?.by).toBe("ai");
    expect(notes.find((note) => note.id === IDS.steel)?.quote).toBe("the color of old steel");
    expect(((await files.store.read(`annotations/chapters/${GATE}.yml`))!.content)).toContain('status: "open"');
  });

  it("takes the chapter of the page by default on a chapter's page, and the selected notes of the page", async () => {
    const onChapter = await tool(annotationsPage, "propose_annotation_status").run({ to: "dismissed", from: "pending" } as never, env("/app/books/book-1/chapters/002-the-bell/annotations")) as Outcome;
    expect(onChapter.message!.action.review!.rows.map((row) => row.id)).toEqual([IDS.rope]);
    document.body.innerHTML = `<div data-copilot-page="annotations" data-copilot-view='${JSON.stringify({ status: "pending", selected: [IDS.oranges], selectedCount: 1 })}'></div>`;
    const selected = await tool(annotationsPage, "propose_annotation_status").run({ to: "open", selected: true } as never, env("/app/books/book-1/annotations")) as Outcome;
    expect(selected.message!.action.review!.rows.map((row) => [row.id, row.from, row.to])).toEqual([[IDS.oranges, "later", "open"]]);
    document.body.innerHTML = "";
    const none = await tool(annotationsPage, "propose_annotation_status").run({ to: "open", selected: true } as never, env("/app/books/book-1/annotations")) as Outcome;
    expect(none.kind).toBe("refused");
  });

  it("refuses what changes nothing, an unknown chapter or id, and a file it cannot read whole; never deletes", async () => {
    const run = (args: object, pathname = "/app/books/book-1/annotations") => tool(annotationsPage, "propose_annotation_status").run(args as never, env(pathname)) as Promise<Outcome>;
    expect((await run({ to: "handled", chapter: 1, from: "handled" })).text).toContain("already have that status");
    expect((await run({ to: "handled", chapter: "99" })).text).toContain("There is no chapter «99»");
    expect((await run({ to: "handled", ids: ["a-nope"] })).text).toContain("No annotation has the id a-nope");
    expect(annotationStatusSchema.safeParse({ to: "deleted" }).success).toBe(false);
    expect(annotationStatusSchema.safeParse({ to: "handled", extra: 1 }).success).toBe(false);
    await files.store.commit([{ path: `annotations/chapters/${BELL}.yml`, content: "version: 1\nannotations: [\n" }], "broken");
    const plan = planAnnotationStatus({ files: new Map([[`annotations/chapters/${BELL}.yml`, "version: 1\nannotations: [\n"]]), args: { to: "handled" }, chapterSlug: null, selected: new Set(), at: "2026-12-01T00:00:00.000Z", italian: false });
    expect(plan.updates).toEqual([]);
    expect(plan.problems[0]).toContain("cannot be read");
    const newer = planAnnotationStatus({ files: new Map([[`annotations/chapters/${BELL}.yml`, "version: 9\nannotations: []\n"]]), args: { to: "handled" }, chapterSlug: null, selected: new Set(), at: "2026-12-01T00:00:00.000Z", italian: true });
    expect(newer.problems[0]).toContain("versione più nuova");
  });

  it("refuses a review of more chapters than one proposal holds", async () => {
    const many = Array.from({ length: 9 }, (_, index) => `annotations/chapters/00${index + 1}-x.yml`);
    const source = BOOK_FILES.find((file) => file.path === `annotations/chapters/${BELL}.yml`)!.content;
    await files.store.commit(many.map((path) => ({ path, content: source })), "many");
    const wide = env("/app/books/book-1/annotations");
    wide.structure = { ...wide.structure, annotationFiles: many.map((path) => ({ path, sha: "x", size: 1 })) } as BookStructure;
    const outcome = await tool(annotationsPage, "propose_annotation_status").run({ to: "dismissed" } as never, wide) as Outcome;
    expect(outcome.kind).toBe("refused");
    expect(outcome.text).toContain("one review holds at most 8");
  });
});

describe("the Book settings page", () => {
  it("shows book.md and this device's safe options, and no token or key of the book or of the app", async () => {
    for (const text of [await bookSettingsPage.state(env("/app/books/book-1/settings")), (await tool(bookSettingsPage, "read_book_settings").run({} as never, env("/app/books/book-1/settings")) as Outcome).text]) {
      expect(text).toContain("title: The Glass Harbor; language: en; ghostwriter: noir");
      expect(text).toContain("Description (the body of book.md): A pilot who knows every rock.");
      expect(text).toContain("Audit:");
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("ghp_");
      expect(text).not.toMatch(/token/i);
    }
  });

  it("changes the title, the language and the description of book.md, keeping its other keys and comments, reviewed", async () => {
    const outcome = await tool(bookSettingsPage, "propose_book_settings").run({ set: { title: "The Glass Harbour", language: "it" } } as never, env("/app/books/book-1/settings", { italian: true })) as Outcome;
    expect(outcome.kind).toBe("proposal");
    const action = outcome.message!.action;
    expect(outcome.message!.text).toBe("Modifiche proposte alle impostazioni del libro: 2 modificati. Nulla cambia finché non applichi la proposta.");
    expect(action.review?.page).toBe("book-settings");
    expect(action.review?.rows.filter((row) => row.change !== "unchanged").map((row) => [row.id, row.from, row.to])).toEqual([["title", "The Glass Harbor", "The Glass Harbour"], ["language", "en", "it"]]);
    expect(action.updates).toHaveLength(1);
    expect(action.updates[0].path).toBe("book.md");
    const written = action.updates[0].content!;
    expect(written).toContain("# the book");
    expect(written).toContain("subtitle: A pilot's tale");
    expect(written).toContain("ghostwriter: noir");
    expect(written).toContain("title: The Glass Harbour");
    expect(written).toContain("A pilot who knows every rock.");
    expect(isValidAssistantActionShape(action)).toBe(true);
  });

  it("creates book.md when the book has none, and refuses one it cannot read, a no-op and any other field", async () => {
    const created = planBookSettings({ raw: null, set: { title: "T", language: "en", description: "About." }, fallbackTitle: "B", fallbackLanguage: "en", italian: false });
    expect(created.content).toBe("---\ntype: book\ntitle: T\nlanguage: en\n---\n\nAbout.\n");
    expect(planBookSettings({ raw: "---\ntitle: [\n---\n", set: { title: "T" }, fallbackTitle: "B", fallbackLanguage: "en", italian: false }).unreadable).toBe(true);
    const same = await tool(bookSettingsPage, "propose_book_settings").run({ set: { title: "The Glass Harbor" } } as never, env("/app/books/book-1/settings")) as Outcome;
    expect(same.kind).toBe("refused");
    for (const set of [{ token: "x" }, { ghostwriter: "lyric" }, { bookToken: "x" }, { autopilot: {} }, {}, { language: "not a code!" }, { title: "two\nlines" }]) expect(bookSettingsSchema.safeParse({ set }).success).toBe(false);
  });
});

describe("the Research pages", () => {
  const entries = structure().researchFiles;

  it("edit the title or the text of a file and remove another as a row of the review, in one proposal", async () => {
    const outcome = await tool(researchPage, "propose_research_changes").run({ edit: [{ file: "Harbor guild", set: { title: "The harbor guild", append: "They also met on Fridays." } }], remove: ["harbor-pilots"] } as never, env("/app/books/book-1/research")) as Outcome;
    expect(outcome.kind).toBe("proposal");
    const action = outcome.message!.action;
    expect(action.review?.rows.map((row) => [row.id, row.change, row.kind])).toEqual([["research/harbor-guild.md", "edited", "research"], ["research/harbor-pilots.md", "removed", "research"]]);
    expect(action.updates.map((update) => [update.path, update.content === null])).toEqual([["research/harbor-guild.md", false], ["research/harbor-pilots.md", true]]);
    expect(action.updates[0].content).toContain("title: The harbor guild");
    expect(action.updates[0].content).toContain("The guild met on Thursdays.\n\nThey also met on Fridays.");
    expect(isValidAssistantActionShape(action)).toBe(true);
    expect((await files.store.read("research/harbor-pilots.md"))).not.toBeNull();
  });

  it("never edits a snapshot of Wikipedia (it can be removed), nor guesses a file, nor writes over a frontmatter it cannot read", () => {
    const current = new Map<string, string | null>([["research/wikipedia/pilotage.md", "---\ntitle: Pilotage\n---\n\nx\n"], ["research/harbor-guild.md", "---\ntitle: [\n---\n\nx\n"]]);
    const plan = planResearchChanges({ files: entries, current, args: { edit: [{ file: "pilotage", set: { body: "y" } }, { file: "guild", set: { body: "y" } }, { file: "nothing here", set: { body: "y" } }], remove: ["pilotage"] }, italian: false });
    expect(plan.problems).toEqual(["research/wikipedia/pilotage.md is a snapshot of a source: it can be removed, not edited.", "research/harbor-guild.md has a frontmatter that cannot be read: it is left alone.", "No single research file is called «nothing here»."]);
    expect(plan.rows.map((row) => [row.id, row.change, row.kind])).toEqual([["research/wikipedia/pilotage.md", "removed", "snapshot"]]);
    expect(researchChangesSchema.safeParse({ edit: [{ file: "a", set: { body: "x", append: "y" } }] }).success).toBe(false);
    expect(researchChangesSchema.safeParse({ edit: [{ file: "a", set: {} }] }).success).toBe(false);
    expect(researchChangesSchema.safeParse({ remove: ["a"], delete: ["b"] }).success).toBe(false);
  });

  it("is accepted by the validation of a proposal only for the research files", () => {
    const base = { kind: "apply-file-updates", bookId: "book-1", toolId: "edit-page", owner: "o", repo: "r", branch: "main", generatedAt: "now" };
    const make = (path: string) => ({ ...base, sourceRevision: "x", sourceRevisions: { [path]: "sha" }, updates: [{ path, content: null, reason: "r" }] }) as unknown as AssistantAction;
    expect(isValidAssistantActionShape(make("research/harbor-pilots.md"))).toBe(true);
    expect(isValidAssistantActionShape(make("research/wikipedia/pilotage.md"))).toBe(true);
    expect(isValidAssistantActionShape(make("chapters/001-the-gate/chapter.md"))).toBe(false);
    expect(isValidAssistantActionShape(make("research/../book.md"))).toBe(false);
  });
});

describe("the Audit page", () => {
  it("sees the findings by report and status, and a chapter's by severity", async () => {
    const state = await auditPage.state(env("/app/books/book-1/audit"));
    expect(state).toContain("Audit reports: 1; findings 4 (4 open).");
    const read = await tool(auditPage, "read_audit_findings").run({ chapter: 1, severity: "low", category: "style" } as never, env("/app/books/book-1/audit")) as Outcome;
    expect(read.text).toContain("2 findings:");
    expect(read.text).toContain("audit-aaaaaaaaaaaaaaaaaaaa");
    expect(read.text).not.toContain("audit-cccccccccccccccccccc");
  });

  it("proposes «ignore the low-severity style findings of chapter 1» as one review, with the author's reason and the engine's history", async () => {
    const outcome = await tool(auditPage, "propose_audit_finding_status").run({ to: "ignored", chapter: 1, severity: "low", category: "style", reason: "Deliberate: the narrator is dry." } as never, env("/app/books/book-1/audit")) as Outcome;
    expect(outcome.kind).toBe("proposal");
    const action = outcome.message!.action;
    expect(action.review?.page).toBe("audit");
    expect(action.review?.rows.map((row) => [row.id, row.kind, row.from, row.to])).toEqual([["audit-aaaaaaaaaaaaaaaaaaaa", "low", "open", "ignored"], ["audit-bbbbbbbbbbbbbbbbbbbb", "low", "open", "ignored"]]);
    expect(action.updates.map((update) => update.path)).toEqual([AUDIT_PATH]);
    expect(isValidAssistantActionShape(action)).toBe(true);
    const written = parseAuditReportFile(AUDIT_PATH, action.updates[0].content).value!;
    const byId = new Map(written.findings.map((finding) => [finding.id, finding]));
    expect(byId.get("audit-aaaaaaaaaaaaaaaaaaaa")).toMatchObject({ status: "dismissed" });
    expect(byId.get("audit-aaaaaaaaaaaaaaaaaaaa")!.history.slice(-1)[0]).toMatchObject({ to: "dismissed", by: "author", reason: "Deliberate: the narrator is dry." });
    expect(byId.get("audit-cccccccccccccccccccc")!.status).toBe("open");
    expect(byId.get("audit-dddddddddddddddddddd")!.status).toBe("open");
  });

  it("applies the engine's rules: a closed finding is reopened only with a reason, and a finding it already has the status of is left", async () => {
    await files.store.commit([{ path: AUDIT_PATH, content: reportFile([FINDING("audit-aaaaaaaaaaaaaaaaaaaa", "low", "style", "dismissed", [{ at: "x", from: "open", to: "dismissed", by: "author", reason: "r" }]), FINDING("audit-bbbbbbbbbbbbbbbbbbbb", "low", "style")]) }], "closed");
    const reopen = await tool(auditPage, "propose_audit_finding_status").run({ to: "open", from: "any", chapter: 1 } as never, env("/app/books/book-1/audit")) as Outcome;
    expect(reopen.kind).toBe("proposal");
    expect(reopen.message!.action.review!.rows.map((row) => [row.id, row.from, row.to])).toEqual([["audit-aaaaaaaaaaaaaaaaaaaa", "ignored", "open"]]);
    expect(parseAuditReportFile(AUDIT_PATH, reopen.message!.action.updates[0].content).value!.findings[0].status).toBe("reopened");
    const resolved = await tool(auditPage, "propose_audit_finding_status").run({ to: "resolved", ids: ["audit-nope"] } as never, env("/app/books/book-1/audit")) as Outcome;
    expect(resolved.kind).toBe("refused");
    expect(resolved.text).toContain("No finding has the id audit-nope");
    expect(auditStatusSchema.safeParse({ to: "verified" }).success).toBe(false);
  });
});

describe("what the Copilot sees of these pages", () => {
  it("never holds a token, a key or a password of the book or of the app", async () => {
    const texts = [
      annotationsStateText(annotationsOfStructure(structure().annotationFiles), null),
      await annotationsPage.state(env("/app/books/book-1/annotations")),
      await bookSettingsPage.state(env("/app/books/book-1/settings")),
      await researchPage.state(env("/app/books/book-1/research")),
      await auditPage.state(env("/app/books/book-1/audit")),
      ...(await Promise.all([
        tool(annotationsPage, "read_annotations").run({ chapter: 1 } as never, env("/app/books/book-1/annotations")),
        tool(researchPage, "read_research").run({ file: "harbor guild" } as never, env("/app/books/book-1/research")),
        tool(auditPage, "read_audit_findings").run({ status: "any" } as never, env("/app/books/book-1/audit")),
      ])).map((outcome) => (outcome as Outcome).text),
    ];
    for (const text of texts) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("ghp_");
    }
    const proposals = await Promise.all([
      tool(annotationsPage, "propose_annotation_status").run({ to: "handled", chapter: 1 } as never, env("/app/books/book-1/annotations")),
      tool(bookSettingsPage, "propose_book_settings").run({ set: { title: "New" } } as never, env("/app/books/book-1/settings")),
      tool(researchPage, "propose_research_changes").run({ remove: ["harbor-guild"] } as never, env("/app/books/book-1/research")),
      tool(auditPage, "propose_audit_finding_status").run({ to: "resolved", chapter: 1 } as never, env("/app/books/book-1/audit")),
    ]) as Outcome[];
    for (const outcome of proposals) {
      expect(outcome.kind).toBe("proposal");
      expect(JSON.stringify(outcome)).not.toContain(SECRET);
    }
  });
});
