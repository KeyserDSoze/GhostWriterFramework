import { beforeEach, describe, expect, it, vi } from "vitest";
import { chapterFreezeRecord, renderMarkdown } from "narrarium-engine";

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  complete: vi.fn(),
  commits: [] as Array<{ message: string; paths: string[] }>,
}));

vi.mock("@/assistant/router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/assistant/router")>()),
  completeTextRouted: mocks.complete,
  resolveTaskCandidates: vi.fn(() => [{ integration: { id: "ai", name: "AI", provider: "openai", apiKey: "key", chatModels: [] }, model: "model" }]),
}));
// No request leaves the test: the repository is a map of files, and every way to GitHub is closed.
vi.mock("@/github/githubClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/github/githubClient")>()),
  readFileWithSha: vi.fn(async (_token: string, _owner: string, _repo: string, _branch: string, path: string) => {
    const content = mocks.files.get(path);
    if (content === undefined) throw new (await import("@/repository/repositoryError")).RepositoryError(`${path} was not found.`, "not-found", "read", 404);
    return { content, sha: `sha-${content.length}` };
  }),
  loadFileContent: vi.fn(async (_token: string, _owner: string, _repo: string, path: string) => {
    const content = mocks.files.get(path);
    if (content === undefined) throw new (await import("@/repository/repositoryError")).RepositoryError(`${path} was not found.`, "not-found", "read", 404);
    return content;
  }),
  listBranchCommits: vi.fn(async () => [{ sha: "head" }]),
}));
vi.mock("@/repository/safeRepositoryMutation", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/repository/safeRepositoryMutation")>();
  return {
    ...original,
    resolveRepositoryHeadForMutation: vi.fn(async () => "head"),
    commitAndPushTextFileMutation: vi.fn(async (input: { message: string; mutations: Array<{ path: string; content: string | null; expectedCurrentHash?: string | null }> }) => {
      for (const mutation of input.mutations) {
        const current = mocks.files.get(mutation.path);
        const hash = current === undefined ? null : await original.sha256Text(current);
        if (mutation.expectedCurrentHash !== undefined && mutation.expectedCurrentHash !== hash) throw new original.RepositoryConflictError(`${mutation.path} changed.`, mutation.path);
      }
      for (const mutation of input.mutations) {
        if (mutation.content === null) mocks.files.delete(mutation.path);
        else mocks.files.set(mutation.path, mutation.content);
      }
      mocks.commits.push({ message: input.message, paths: input.mutations.map((mutation) => mutation.path) });
      return { commitSha: `commit-${mocks.commits.length}` };
    }),
  };
});
vi.mock("@/narrarium/scriptLedger", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/narrarium/scriptLedger")>()), scriptLedgerRefreshMutation: vi.fn(async () => null) }));
vi.mock("@octokit/rest", () => ({ Octokit: class { constructor() { throw new Error("no GitHub in this test"); } } }));

import { runAssistantPrompt } from "@/assistant/service";
import { BUILTIN_TOOLS } from "@/assistant/tools/builtinTools";
import { ENVIRONMENT_WRITE_TOOL_IDS } from "@/assistant/environment/ids";
import { COPILOT_HANDLER_IDS } from "@/assistant/handlerCatalog";
import { IMMEDIATE_WRITER_IDS, REVIEWED_WRITER_IDS } from "@/assistant/writers/guards";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { sha256Text } from "@/repository/safeRepositoryMutation";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantFileUpdate, AssistantMessage } from "@/assistant/store";

// Nothing is written from the chat without a way back: a writer of the catalogue that commits at once gives an Undo, a frozen chapter turns the write into a
// proposal, and a secret or a timeline event is not created here at all.

const book = { id: "book", name: "Book", owner: "owner", repo: "repo", tokenIndex: null, addedAt: "now" } satisfies BookEntry;
const KEY = "001-the-key";
const FROZEN = "002-the-flood";
const frozenRecord = chapterFreezeRecord({ at: "2026-11-21T10:00:00.000Z", by: "autopilot", chapterBody: "# The flood\n\nThe harbor floods.", scenes: [{ name: "001-the-water.md", body: "The water rises." }] });
const chapterMd = (slug: string, number: number, title: string, frozen?: unknown) => renderMarkdown({ type: "chapter", id: `chapter:${slug}`, number, title, summary: `About ${title}.`, ...(frozen ? { frozen } : {}) }, `# ${title}\n\nBody.`);
const chapterOf = (slug: string, title: string) => ({ slug, title, path: `chapters/${slug}`, paragraphs: [{ number: "001", title: "Scene", path: `chapters/${slug}/001-scene.md` }], hasResume: false, hasEvaluation: false });
const structure = { title: "The Glass Harbor", language: "en", defaultBranch: "main", loadedBranch: "main", chapters: [chapterOf(KEY, "The key"), chapterOf(FROZEN, "The flood")], characters: [], locations: [], factions: [], items: [], timelines: [], researchFiles: [], readerEvaluationFiles: [] };
const integration = { id: "ai", name: "AI", provider: "openai", apiKey: "key", chatModels: [{ id: "model", name: "model", capabilities: ["default"] }] };
const settings = { ...DEFAULT_SETTINGS, aiIntegrations: [integration] } as unknown as AppSettings;

function contextOn(route: object, chapter: ReturnType<typeof chapterOf> | null): LoadedWriterContext {
  return { route, book, branchReady: true, branch: "main", structure, chapter, paragraph: null, title: "Page", summary: "", relevantFiles: [], availableFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md" } as unknown as LoadedWriterContext;
}
const onBook = contextOn({ kind: "book-dashboard", bookId: "book" }, null);
const onChapter = (slug: string, title: string) => contextOn({ kind: "chapter", bookId: "book", chapterId: slug }, chapterOf(slug, title));

function ask(prompt: string, context: LoadedWriterContext = onBook): Promise<AssistantMessage> {
  return runAssistantPrompt({ prompt, context, settings, book, branch: "main", token: "token", history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null });
}

beforeEach(() => {
  mocks.files = new Map([
    [`chapters/${KEY}/chapter.md`, chapterMd(KEY, 1, "The key")],
    [`chapters/${KEY}/001-scene.md`, "---\ntype: paragraph\ntitle: Scene\n---\n\nMira finds the key.\n"],
    [`chapters/${FROZEN}/chapter.md`, chapterMd(FROZEN, 2, "The flood", frozenRecord)],
    [`chapters/${FROZEN}/001-scene.md`, "---\ntype: paragraph\ntitle: Scene\n---\n\nThe water rises.\n"],
    ["plot.md", "---\ntype: plot\nid: plot:main\ntitle: Plot\n---\n\nThe old plot.\n"],
  ]);
  mocks.commits.length = 0;
  mocks.complete.mockReset();
});

const undoOf = (message: AssistantMessage) => {
  expect(message.mutation, message.text).toBeDefined();
  expect(message.action, "an immediate write gives an Undo").toMatchObject({ kind: "undo-file-updates", bookId: "book", owner: "owner", repo: "repo", branch: "main" });
  const action = message.action as Extract<NonNullable<AssistantMessage["action"]>, { kind: "undo-file-updates" }>;
  expect(isValidAssistantActionShape(action), "the Undo is an action the panel accepts").toBe(true);
  return action;
};

/** What the Undo holds is exactly what the write changed: the text each file had (`previousContent`) and the hash of what was written. */
async function expectUndoToMatchRepository(action: { updates: AssistantFileUpdate[] }, previous: Record<string, string | null>) {
  expect(action.updates.map((update) => update.path).sort()).toEqual(Object.keys(previous).sort());
  for (const update of action.updates) {
    expect(update.previousContent, update.path).toBe(previous[update.path]);
    expect(update.content, update.path).toBe(mocks.files.get(update.path));
    expect(update.appliedHash, update.path).toBe(await sha256Text(mocks.files.get(update.path)!));
    expect(update.status).toBe("applied");
  }
}

describe("a write of the chat that commits at once gives an Undo", () => {
  it("create-chapter: a new chapter, numbered after the last one the book has, with the way back to nothing", async () => {
    mocks.complete.mockResolvedValue(JSON.stringify({ title: "The storm", summary: "A storm comes.", body: "Dark clouds." }));
    const message = await ask("create a chapter about the storm");
    const action = undoOf(message);
    expect(action.toolId).toBe("create-chapter");
    expect(action.updates.map((update) => update.path)).toContainEqual(expect.stringMatching(/^chapters\/003-[^/]+\/chapter\.md$/));
    await expectUndoToMatchRepository(action, Object.fromEntries(action.updates.map((update) => [update.path, null])));
  });

  it("create-entity: a character, with the way back to nothing", async () => {
    mocks.complete.mockResolvedValue(JSON.stringify({ label: "Mira", summary: "A diver.", body: "Mira dives.", extraFrontmatter: {} }));
    const action = undoOf(await ask("create a character called Mira"));
    expect(action.toolId).toBe("create-entity");
    expect(action.updates).toHaveLength(1);
    expect(action.updates[0].path).toMatch(/^characters\/.*mira.*\.md$/);
    await expectUndoToMatchRepository(action, { [action.updates[0].path]: null });
  });

  it("create-paragraph in a chapter that is not frozen: a new scene, with the way back to nothing", async () => {
    mocks.complete.mockResolvedValue(JSON.stringify({ title: "The pier", summary: "At the pier.", body: "Mira walks the pier." }));
    const action = undoOf(await ask("add a paragraph", onChapter(KEY, "The key")));
    expect(action.toolId).toBe("create-paragraph");
    expect(action.updates).toHaveLength(1);
    expect(action.updates[0].path).toMatch(new RegExp(`^chapters/${KEY}/002-.*\\.md$`));
    await expectUndoToMatchRepository(action, { [action.updates[0].path]: null });
  });

  it("update-plot: plot.md is generated, so it is written at once, and the Undo holds the plot it had", async () => {
    mocks.complete.mockResolvedValue("The new plot.");
    const before = mocks.files.get("plot.md")!;
    const action = undoOf(await ask("update the plot"));
    expect(action.toolId).toBe("update-plot");
    await expectUndoToMatchRepository(action, { "plot.md": before });
    expect(mocks.files.get("plot.md")).toContain("The new plot.");
  });

  it("write-resume over a resume that exists: generated too, and the Undo holds the text it had", async () => {
    const path = `resumes/chapters/${KEY}.md`;
    mocks.files.set(path, "---\ntype: resume\nid: resume:001\ntitle: Old\n---\n\nThe old resume.\n");
    const before = mocks.files.get(path)!;
    mocks.complete.mockResolvedValue("The new resume.");
    const action = undoOf(await ask("write the resume of this chapter", onChapter(KEY, "The key")));
    expect(action.toolId).toBe("write-resume");
    await expectUndoToMatchRepository(action, { [path]: before });
  });

  it("create-note: a note, with the way back", async () => {
    mocks.files.set("notes.md", "# Notes\n\nOne.\n");
    const before = mocks.files.get("notes.md")!;
    mocks.complete.mockResolvedValue("A note about the key.");
    const action = undoOf(await ask("save a note about the key"));
    expect(action.toolId).toBe("create-note");
    await expectUndoToMatchRepository(action, { "notes.md": before });
  });

  it("a request that does not clearly ask for the change writes nothing and gives no Undo", async () => {
    const message = await ask("what does the plot say?");
    expect(message.mutation).toBeUndefined();
    expect(mocks.commits).toHaveLength(0);
  });
});

describe("a secret or a timeline event is not created from the chat", () => {
  it.each([
    ["create a secret about the key", "en", "/app/books/book#secrets", /Nothing was written/],
    ["crea un segreto sulla chiave", "it", "/app/books/book#secrets", /Non ho scritto nulla/],
    ["crea un evento della timeline per l'alluvione", "it", "/app/books/book#timelines", /Non ho scritto nulla/],
  ])("%s", async (prompt, _language, to, text) => {
    mocks.complete.mockResolvedValue(JSON.stringify({ label: "The key", summary: "s", body: "b", extraFrontmatter: { known_from: "chapter:1" } }));
    const message = await ask(prompt);
    expect(message.text).toMatch(text);
    expect(message.action).toMatchObject({ kind: "navigate", to });
    expect(message.mutation).toBeUndefined();
    expect(mocks.commits, "no commit").toHaveLength(0);
    expect(mocks.complete, "the model is not even asked").not.toHaveBeenCalled();
    expect([...mocks.files.keys()].filter((path) => path.startsWith("secrets/") || path.startsWith("timelines/"))).toEqual([]);
  });
});

describe("a scene added to a frozen chapter is a proposal, not a write", () => {
  it.each([
    ["add a paragraph", /frozen/i],
    ["aggiungi un paragrafo", /congelato/i],
  ])("%s", async (prompt, notice) => {
    mocks.complete.mockResolvedValue(JSON.stringify({ title: "The ebb", summary: "The water recedes.", body: "The water recedes." }));
    const before = new Map(mocks.files);
    const message = await ask(prompt, onChapter(FROZEN, "The flood"));
    expect(message.text).toMatch(notice);
    expect(message.mutation, "nothing was written").toBeUndefined();
    expect(mocks.commits).toHaveLength(0);
    expect(mocks.files).toEqual(before);
    expect(message.action).toMatchObject({ kind: "apply-file-updates", toolId: "multi-file-edit", bookId: "book" });
    const action = message.action as { updates: AssistantFileUpdate[] };
    expect(action.updates).toHaveLength(1);
    expect(action.updates[0].path).toMatch(new RegExp(`^chapters/${FROZEN}/002-.*\\.md$`));
    expect(isValidAssistantActionShape(message.action!)).toBe(true);
  });
});

// The test that keeps the door closed: a tool that changes the repository is either written at once with an Undo (and its Undo is tested above or by the
// journal), or it proposes, confirms or sends the author to the page. A new tool of the catalogue fails here until it is put on one list.
describe("no immediate write without a proposal or an Undo", () => {
  const mutating = BUILTIN_TOOLS.filter((tool) => tool.mutatesData);
  const environmentWriters = new Set<string>(ENVIRONMENT_WRITE_TOOL_IDS);
  /** How each writer at once is proved to give its Undo: its own test above, or the journal every commit through `immediateMutation` is noted in. */
  const UNDO_PROOF: Record<(typeof IMMEDIATE_WRITER_IDS)[number], "its own test" | "the journal of immediateMutation"> = {
    "import-attachments": "the journal of immediateMutation", "create-chapter": "its own test", "create-paragraph": "its own test", "create-entity": "its own test",
    "create-script": "the journal of immediateMutation", "create-draft": "the journal of immediateMutation", "update-plot": "its own test", "write-resume": "its own test",
    "write-evaluation": "the journal of immediateMutation", "evaluate-chapter-paragraphs": "the journal of immediateMutation", "create-note": "its own test",
    "create-simulated-reader": "the journal of immediateMutation", "toggle-simulated-reader": "the journal of immediateMutation", "evaluate-with-readers": "the journal of immediateMutation",
    "summarize-reader-evaluations": "the journal of immediateMutation", "set-audit-finding-status": "the journal of immediateMutation", "deep-research": "the journal of immediateMutation",
  };

  it.each(mutating.map((tool) => [tool.id, tool] as const))("%s is written at once with an Undo, or it is reviewed", (id) => {
    const immediate = (IMMEDIATE_WRITER_IDS as readonly string[]).includes(id);
    const reviewed = (REVIEWED_WRITER_IDS as readonly string[]).includes(id) || environmentWriters.has(id);
    expect(immediate !== reviewed, `${id} must be on exactly one list: IMMEDIATE_WRITER_IDS (with an Undo) or REVIEWED_WRITER_IDS (proposal, confirmation or the page)`).toBe(true);
    if (immediate) expect(UNDO_PROOF[id as keyof typeof UNDO_PROOF], `${id} has no proof of its Undo`).toBeDefined();
  });

  it("every handler of the catalogue that writes is on a list, and every tool on a list is a tool of the catalogue", () => {
    const handlers = new Set<string>(COPILOT_HANDLER_IDS);
    for (const tool of mutating) expect(handlers.has(tool.handlerId!), `${tool.id} has a handler`).toBe(true);
    const ids = new Set(BUILTIN_TOOLS.map((tool) => tool.id));
    for (const id of [...IMMEDIATE_WRITER_IDS, ...REVIEWED_WRITER_IDS]) {
      expect(ids.has(id), `${id} is a tool of the catalogue`).toBe(true);
      expect(BUILTIN_TOOLS.find((tool) => tool.id === id)!.mutatesData, `${id} changes data`).toBe(true);
    }
  });
});
