import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  complete: vi.fn(),
  commits: [] as Array<{ message: string; paths: string[] }>,
  turns: [] as Array<{ reply?: string; calls?: Array<{ tool: string; args?: unknown }> }>,
  /** What the book's working copy holds after the writes of the turn: `null` until a chapter is written. */
  workingCopy: vi.fn(),
}));

vi.mock("@/assistant/router", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/assistant/router")>()), completeTextRouted: mocks.complete }));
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
    commitAndPushTextFileMutation: vi.fn(async (input: { message: string; mutations: Array<{ path: string; content: string | null }> }) => {
      for (const mutation of input.mutations) {
        if (mutation.content === null) mocks.files.delete(mutation.path);
        else mocks.files.set(mutation.path, mutation.content);
      }
      mocks.commits.push({ message: input.message, paths: input.mutations.map((mutation) => mutation.path) });
      return { commitSha: `commit-${mocks.commits.length}` };
    }),
  };
});
vi.mock("@/repository/repositoryService", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/repository/repositoryService")>()), getExistingLocalBookStructure: mocks.workingCopy }));
vi.mock("@/narrarium/scriptLedger", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/narrarium/scriptLedger")>()), scriptLedgerRefreshMutation: vi.fn(async () => null) }));
vi.mock("@octokit/rest", () => ({ Octokit: class { constructor() { throw new Error("no GitHub in this test"); } } }));

import { runAssistantPrompt } from "@/assistant/service";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantMessage } from "@/assistant/store";

// «Create a chapter and write its resume» in one turn: the second call works on the book as the first one left it, not as the turn began with it. The model that
// calls tools is the fake endpoint of `copilotLoopCalls.test.ts`: one forced `copilot_turn` per round.

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { tools?: Array<{ function: { name: string } }> };
    const turn = mocks.turns.shift() ?? { reply: "", calls: [] };
    const tool = body.tools?.[0]?.function;
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool.name, arguments: JSON.stringify({ reply: turn.reply ?? "", calls: turn.calls ?? [] }) } }] }
      : { role: "assistant", content: turn.reply ?? "" };
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", model: "fake-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

const settings = {
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
  aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot"], supportsToolCalls: true }] }],
  taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] } },
} as AppSettings;
const book = { id: "book", name: "Book", owner: "owner", repo: "repo", tokenIndex: null, addedAt: "now" } satisfies BookEntry;
const chapterOf = (slug: string, title: string) => ({ slug, title, path: `chapters/${slug}`, paragraphs: [{ number: "001", title: "Scene", path: `chapters/${slug}/001-scene.md` }], hasResume: false, hasEvaluation: false });
const structureWith = (slugs: Array<[string, string]>) => ({ title: "The Glass Harbor", language: "en", defaultBranch: "main", loadedBranch: "main", chapters: slugs.map(([slug, title]) => chapterOf(slug, title)), characters: [], locations: [], factions: [], items: [], secrets: [], timelines: [], researchFiles: [], readerEvaluationFiles: [], readerPersonas: [] });
const chapterJson = JSON.stringify({ title: "The storm", summary: "A storm comes.", body: "Dark clouds." });

function contextOf(structure: ReturnType<typeof structureWith>): LoadedWriterContext {
  // On a chapter's page: Write Resume works only from inside a chapter, and names the new one with its argument.
  return { route: { kind: "chapter", bookId: "book", chapterId: "001-the-key" }, book, branchReady: true, branch: "main", structure, chapter: structure.chapters[0], paragraph: null, title: "Page", summary: "Context.", relevantFiles: [], availableFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md" } as unknown as LoadedWriterContext;
}
function ask(prompt: string, context: LoadedWriterContext): Promise<AssistantMessage> {
  return runAssistantPrompt({ prompt, context, settings, book, branch: "main", token: "token", history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null });
}

beforeEach(() => {
  mocks.files = new Map([
    ["chapters/001-the-key/chapter.md", "---\ntype: chapter\nid: chapter:001-the-key\nnumber: 1\ntitle: The key\n---\n\n# The key\n"],
    ["chapters/001-the-key/001-scene.md", "---\ntype: paragraph\ntitle: Scene\n---\n\nMira finds the key.\n"],
  ]);
  mocks.commits.length = 0;
  mocks.turns = [];
  mocks.complete.mockReset();
  mocks.workingCopy.mockReset();
  // The working copy follows the files: a chapter that was written is in the structure that is read back.
  mocks.workingCopy.mockImplementation(async () => {
    const slugs = [...mocks.files.keys()].filter((path) => /^chapters\/[^/]+\/chapter\.md$/.test(path)).map((path) => path.split("/")[1]).sort();
    const structure = structureWith(slugs.map((slug) => [slug, slug]));
    for (const chapter of structure.chapters) chapter.paragraphs = [...mocks.files.keys()].filter((path) => path.startsWith(`${chapter.path}/`) && !path.endsWith("/chapter.md")).map((path) => ({ number: "001", title: "Scene", path }));
    return { structure };
  });
  stubProvider();
});
afterEach(() => vi.unstubAllGlobals());

describe("two calls of one turn", () => {
  it("create-chapter then write-resume: the second finds the chapter the first made", async () => {
    mocks.complete.mockImplementation(async (_settings: unknown, _messages: unknown, _capability: unknown, options?: { label?: string }) => options?.label === "copilot:write-resume" ? "The storm reaches the harbor." : chapterJson);
    mocks.turns = [{ reply: "Creating it and writing its resume.", calls: [{ tool: "create-chapter" }, { tool: "write-resume", args: { chapter: 2 } }] }];
    const message = await ask("Create a new chapter about the storm and write its resume", contextOf(structureWith([["001-the-key", "The key"]])));
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([
      expect.arrayContaining([expect.stringMatching(/^chapters\/002-.*\/chapter\.md$/)]),
      [expect.stringMatching(/^resumes\/chapters\/002-.*\.md$/)],
    ]);
    expect(mocks.files.get("resumes/chapters/002-the-storm.md")).toContain("The storm reaches the harbor.");
    expect(message.text).not.toMatch(/could not find the requested chapter/);
    expect(mocks.workingCopy).toHaveBeenCalled();
  });

  it("names the chapter it is about to create: the request is not refused for a chapter the book does not have yet", async () => {
    mocks.complete.mockImplementation(async (_settings: unknown, _messages: unknown, _capability: unknown, options?: { label?: string }) => options?.label === "copilot:write-resume" ? "The storm reaches the harbor." : chapterJson);
    mocks.turns = [{ reply: "", calls: [{ tool: "create-chapter" }, { tool: "write-resume", args: { chapter: 2 } }] }];
    await ask("Create chapter 2 and write its resume", contextOf(structureWith([["001-the-key", "The key"]])));
    expect(mocks.files.get("resumes/chapters/002-the-storm.md")).toContain("The storm reaches the harbor.");
  });

  it("a write that adds nothing to the structure reloads nothing", async () => {
    mocks.complete.mockResolvedValue("A plot.");
    mocks.turns = [{ reply: "", calls: [{ tool: "update-plot" }] }];
    await ask("Update the plot", contextOf(structureWith([["001-the-key", "The key"]])));
    expect(mocks.workingCopy).not.toHaveBeenCalled();
  });

  it("without a working copy the second call still runs, on what the turn began with, and says it found nothing", async () => {
    mocks.workingCopy.mockResolvedValue(null);
    mocks.complete.mockImplementation(async () => chapterJson);
    mocks.turns = [{ reply: "", calls: [{ tool: "create-chapter" }, { tool: "write-resume", args: { chapter: 2 } }] }];
    const message = await ask("Create a new chapter about the storm and write its resume", contextOf(structureWith([["001-the-key", "The key"]])));
    expect(message.text).toMatch(/could not find the requested chapter/);
    expect(mocks.commits).toHaveLength(1);
  });
});
