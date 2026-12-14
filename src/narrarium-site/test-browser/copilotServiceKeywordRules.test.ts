import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  complete: vi.fn(),
  commits: [] as Array<{ message: string; paths: string[] }>,
}));

vi.mock("@/assistant/router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/assistant/router")>()),
  completeTextRouted: mocks.complete,
  resolveTaskCandidates: vi.fn(() => [{ integration: { id: "ai", name: "AI", provider: "openai", apiKey: "key", chatModels: [] }, model: "model", supportsToolCalls: false }]),
}));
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
import { routeCallsTools } from "@/assistant/copilotLoop";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantMessage } from "@/assistant/store";

const book = { id: "book", name: "Book", owner: "owner", repo: "repo", tokenIndex: null, addedAt: "now" } satisfies BookEntry;
const KEY = "001-the-key";
const chapterOf = (slug: string, title: string) => ({ slug, title, path: `chapters/${slug}`, paragraphs: [{ number: "001", title: "Scene", path: `chapters/${slug}/001-scene.md` }], hasResume: false, hasEvaluation: false });
const structure = { title: "The Glass Harbor", language: "en", defaultBranch: "main", loadedBranch: "main", chapters: [chapterOf(KEY, "The key")], characters: [], locations: [], factions: [], items: [], secrets: [], timelines: [], researchFiles: [], readerEvaluationFiles: [], readerPersonas: [] };
const settingsFor = (language: "en" | "it"): AppSettings => ({
  ...DEFAULT_SETTINGS,
  ui: { ...DEFAULT_SETTINGS.ui, language },
  aiIntegrations: [{ id: "ai", name: "AI", provider: "openai", apiKey: "key", chatModels: [{ id: "model", name: "model", capabilities: ["default"], supportsToolCalls: false }] }],
}) as unknown as AppSettings;

function contextOn(route: object, extra: Record<string, unknown> = {}): LoadedWriterContext {
  return { route, book, branchReady: true, branch: "main", structure, chapter: null, paragraph: null, title: "Page", summary: "Context of The Glass Harbor.", relevantFiles: [], availableFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md", ...extra } as unknown as LoadedWriterContext;
}
const onBook = contextOn({ kind: "book-dashboard", bookId: "book" });
const onChapter = contextOn({ kind: "chapter", bookId: "book", chapterId: KEY }, { chapter: chapterOf(KEY, "The key") });
const onParagraph = contextOn({ kind: "paragraph", bookId: "book", chapterId: KEY, paragraphId: "001-scene" }, { chapter: chapterOf(KEY, "The key"), paragraph: chapterOf(KEY, "The key").paragraphs[0] });

function ask(prompt: string, context: LoadedWriterContext = onBook, language: "en" | "it" = "en"): Promise<AssistantMessage> {
  return runAssistantPrompt({ prompt, context, settings: settingsFor(language), book, branch: "main", token: "token", history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null });
}

beforeEach(() => {
  mocks.files = new Map([
    [`chapters/${KEY}/chapter.md`, "---\ntype: chapter\nid: chapter:001-the-key\nnumber: 1\ntitle: The key\n---\n\n# The key\n"],
    [`chapters/${KEY}/001-scene.md`, "---\ntype: paragraph\ntitle: Scene\n---\n\nMira finds the key.\n"],
    ["plot.md", "---\ntype: plot\nid: plot:main\ntitle: Plot\n---\n\nThe old plot.\n"],
  ]);
  mocks.commits.length = 0;
  mocks.complete.mockReset();
});

const undoOf = (message: AssistantMessage) => message.action as Extract<NonNullable<AssistantMessage["action"]>, { kind: "undo-file-updates" }>;
const JSON_ANSWER = JSON.stringify({ title: "The storm", summary: "A storm comes.", body: "Dark clouds.", label: "Mira" });
const chapterJson = JSON.stringify({ title: "The storm", summary: "A storm comes.", body: "Dark clouds." });

// A model that cannot call tools never gets the loop: the keyword rules choose the tool, the author-intent gate decides whether it may change anything.
describe("a model without tool calls: the keyword rules", () => {
  it("is not given the loop: the route has no model that calls tools", () => {
    expect(routeCallsTools(settingsFor("en"))).toBe(false);
  });

  it.each([
    ["create a chapter about the storm", "en"],
    ["crea un capitolo sulla tempesta", "it"],
  ] as const)("%s: writes a new chapter at once, with an Undo, after one model call", async (prompt, language) => {
    mocks.complete.mockResolvedValue(chapterJson);
    const message = await ask(prompt, onBook, language);
    expect(mocks.complete).toHaveBeenCalledTimes(1);
    expect(message.mutation?.changedPaths).toContainEqual(expect.stringMatching(/^chapters\/002-.*\/chapter\.md$/));
    expect(undoOf(message)).toMatchObject({ kind: "undo-file-updates", toolId: "create-chapter" });
    expect([...mocks.files.keys()].some((path) => /^chapters\/002-.*\/chapter\.md$/.test(path))).toBe(true);
  });

  it.each([
    ["create a chapter about the storm", "it", /^I created chapter 002-/],
    ["crea un capitolo sulla tempesta", "en", /^Ho creato il capitolo 002-/],
  ] as const)("%s (app in %s): the success is said in the language of the request", async (prompt, uiLanguage, text) => {
    mocks.complete.mockResolvedValue(chapterJson);
    expect((await ask(prompt, onBook, uiLanguage)).text).toMatch(text);
  });

  it.each([
    ["write the resume of this chapter", "en", /^I wrote the chapter resume to /],
    ["scrivi il riassunto di questo capitolo", "it", /^Ho scritto il riassunto del capitolo in /],
    ["aggiorna la trama", "en", /^Ho aggiornato `plot\.md`\./],
    ["update the plot", "it", /^I updated `plot\.md`\./],
  ] as const)("%s (app in %s): the other writers speak the request's language too", async (prompt, uiLanguage, text) => {
    mocks.complete.mockResolvedValue("Done.");
    expect((await ask(prompt, onChapter, uiLanguage)).text).toMatch(text);
  });

  it.each([
    ["write the resume of this chapter", "en"],
    ["scrivi il riassunto di questo capitolo", "it"],
  ] as const)("%s: writes the resume of the open chapter", async (prompt, language) => {
    mocks.complete.mockResolvedValue("The key is found.");
    const message = await ask(prompt, onChapter, language);
    expect(message.mutation?.changedPaths).toEqual([`resumes/chapters/${KEY}.md`]);
    expect(mocks.files.get(`resumes/chapters/${KEY}.md`)).toContain("The key is found.");
    expect(mocks.commits.map((commit) => commit.paths)).toEqual([[`resumes/chapters/${KEY}.md`]]);
  });

  it("write the resume with no chapter open: says where it works and writes nothing", async () => {
    const message = await ask("write the resume", onBook);
    expect(message.text).toMatch(/^Write Resume cannot run right now\./);
    expect(mocks.commits).toEqual([]);
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it.each([
    ["rewrite this paragraph", "en"],
    ["riscrivi questo paragrafo", "it"],
  ] as const)("%s: proposes a revised paragraph to review, and writes nothing", async (prompt, language) => {
    mocks.complete.mockResolvedValue("Mira finds the old key.");
    const before = new Map(mocks.files);
    const message = await ask(prompt, onParagraph, language);
    expect(message.action).toMatchObject({ kind: "apply-paragraph-rewrite", toolId: "rewrite-current-paragraph", chapterSlug: KEY, paragraphPath: `chapters/${KEY}/001-scene.md`, proposedBody: "Mira finds the old key." });
    expect(message.text).toContain("Mira finds the old key.");
    expect(message.mutation).toBeUndefined();
    expect(mocks.commits).toEqual([]);
    expect(mocks.files).toEqual(before);
  });

  it.each([
    ["what is this book about?", "en"],
    ["di cosa parla questo libro?", "it"],
    ["what does the plot say?", "en"],
  ] as const)("%s: a question is answered by the model from the context, and nothing changes", async (prompt, language) => {
    mocks.complete.mockResolvedValue("A harbor town.");
    const message = await ask(prompt, onBook, language);
    expect(message.text).toBe("A harbor town.");
    expect(message.action).toBeUndefined();
    expect(message.mutation).toBeUndefined();
    expect(mocks.commits).toEqual([]);
    expect(mocks.complete).toHaveBeenCalledTimes(1);
  });

  it("gives the model the context of the page with the question, as data", async () => {
    mocks.complete.mockResolvedValue("ok");
    await ask("what is this book about?", onBook);
    const messages = mocks.complete.mock.calls[0][1] as Array<{ role: string; content: string }>;
    expect(messages.map((message) => message.role)).toEqual(["system", "user"]);
    const user = JSON.stringify(messages[1].content);
    expect(user).toContain("what is this book about?");
  });

  it("a request that no rule knows is answered from the context, not guessed into a tool", async () => {
    mocks.complete.mockResolvedValue("Hello.");
    const message = await ask("good morning", onBook);
    expect(message.text).toBe("Hello.");
    expect(mocks.commits).toEqual([]);
  });
});

describe("the author-intent gate in front of a writer", () => {
  it.each([
    ["could the resume be written", "en", /This request may modify the repository through the tool \(write-resume\)\. Do you want to make that change\?/],
    ["do not create a chapter", "en", /I did not run the tool \(create-chapter\) and did not generate changes or an applyable proposal\./],
    ["don't update the plot", "en", /I did not run the tool \(update-plot\)/],
  ] as const)("%s: refuses without writing, and without asking the model", async (prompt, language, text) => {
    const message = await ask(prompt, onChapter, language);
    expect(message.text).toMatch(text);
    expect(message.mutation).toBeUndefined();
    expect(message.action).toBeUndefined();
    expect(mocks.commits).toEqual([]);
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  // The words are in the language of the request (the app's language is the fallback when the request shows none): this encoded the app's language alone, so an
  // Italian author with the app in English was refused in English.
  it("answers in the language of the request, and in the app's when the request shows none", async () => {
    expect((await ask("dovrei scrivere il riassunto?", onChapter, "en")).text).toMatch(/Il tool \(write-resume\) può generare una modifica/);
    expect((await ask("non creare un capitolo", onBook, "en")).text).toMatch(/Non ho eseguito il tool \(create-chapter\)/);
    expect((await ask("do not create a chapter", onBook, "it")).text).toMatch(/I did not run the tool \(create-chapter\)/);
    expect((await ask("could the resume be written", onChapter, "en")).text).toMatch(/This request may modify the repository/);
    expect((await ask("crea", onBook, "it")).text).not.toMatch(/I did not|This request may/);
    expect(mocks.commits).toEqual([]);
  });

  it("a question about changing is a question: nothing is written, and the model is asked instead", async () => {
    mocks.complete.mockResolvedValue("You could.");
    const message = await ask("should I create a chapter about the storm?", onBook);
    expect(message.mutation).toBeUndefined();
    expect(mocks.commits).toEqual([]);
  });
});

// Italian is not a second-class language for a refusal: the same request in English and in Italian ends the same way (nothing written, and a refusal or the
// model's answer), whatever the page. [English, Italian, what happens]
describe("the author-intent gate: English and Italian end the same way", () => {
  const REFUSED = /I did not run the tool|Non ho eseguito il tool/;
  const rows = [
    ["don't update the plot", "non aggiornare la trama", "refused"],
    ["I don't want to update the plot", "non voglio aggiornare la trama", "refused"],
    ["without updating the plot", "senza aggiornare la trama", "refused"],
    ["avoid updating the plot", "evita di aggiornare la trama", "refused"],
    ["stop updating the plot", "ferma l'aggiornamento della trama", "refused"],
    ["do not create a chapter", "non creare un capitolo", "refused"],
    ["let's not create a chapter", "non creiamo un capitolo", "refused"],
    ["don't write the resume", "non scrivere il riassunto", "refused"],
    ["do not add a paragraph", "non aggiungere un paragrafo", "refused"],
    ["don't save a note", "non salvare un appunto", "refused"],
    ["how do I update the plot?", "come si aggiorna la trama?", "answered"],
    ["should I create a chapter about the storm?", "dovrei creare un capitolo sulla tempesta?", "answered"],
    ["can I update the plot?", "posso aggiornare la trama?", "answered"],
    ["what happens if I update the plot?", "cosa succede se aggiorno la trama?", "answered"],
  ] as const;
  it.each(rows.flatMap(([en, it, outcome]) => [[en, outcome], [it, outcome]] as const))("«%s»: %s, nothing written", async (prompt, outcome) => {
    mocks.complete.mockResolvedValue("A model answer.");
    const message = await ask(prompt, onChapter, "en");
    expect(mocks.commits).toEqual([]);
    expect(message.mutation).toBeUndefined();
    // A question of how to do it is answered from the guides, with a button that opens the guide (or the page that does it): never an action that writes.
    expect(message.action === undefined || (message.action.kind === "navigate" && message.action.to.startsWith("/app/"))).toBe(true);
    if (outcome === "refused") {
      expect(message.text).toMatch(REFUSED);
      expect(mocks.complete).not.toHaveBeenCalled();
    } else {
      expect(message.text).not.toMatch(REFUSED);
    }
  });

  it("a request in another language never writes", async () => {
    mocks.complete.mockResolvedValue("A model answer.");
    for (const prompt of ["mets à jour l'intrigue", "crée un chapitre sur la tempête", "no crees un capítulo", "aktualisiere die Handlung"]) {
      await ask(prompt, onChapter, "en");
    }
    expect(mocks.commits).toEqual([]);
  });
});

describe("a secret or a timeline event", () => {
  it.each([
    ["create a secret about the key", "en", /Nothing was written/, "/app/books/book#secrets"],
    ["crea un evento della timeline per l'alluvione", "it", /Non ho scritto nulla/, "/app/books/book#timelines"],
  ] as const)("%s: is not created from the chat, wherever the author is", async (prompt, language, text, to) => {
    mocks.complete.mockResolvedValue(JSON_ANSWER);
    const message = await ask(prompt, onChapter, language);
    expect(message.text).toMatch(text);
    expect(message.action).toMatchObject({ kind: "navigate", to });
    expect(mocks.commits).toEqual([]);
    expect(mocks.complete).not.toHaveBeenCalled();
  });
});
