import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAssistantPrompt } from "@/assistant/service";
import { joinAnswers, runToolLoop, type ToolTurn } from "@/assistant/toolLoop";
import { readCatalogueArgs } from "@/assistant/catalogueArgs";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantAction, AssistantMessage } from "@/assistant/store";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";

// A turn with more than one call runs every call and says so; a call beyond the limit is told; the typed arguments of a catalogue tool only say which chapter, and never
// decide whether a tool may run. The provider is the fake endpoint of `copilotToolLoop.test.ts`: one forced `copilot_turn` per round.

type Turn = { reply?: string; calls?: Array<{ tool: string; args?: unknown }> };
const provider = { turns: [] as Turn[], requests: [] as Array<{ system: string; user: string }> };

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> };
    const text = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "");
    provider.requests.push({ system: text(body.messages.find((message) => message.role === "system")?.content), user: text([...body.messages].reverse().find((message) => message.role === "user")?.content) });
    const turn = provider.turns.shift() ?? { reply: "", calls: [] };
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

const book = { id: "book-1", name: "The Glass Harbor", owner: "local", repo: "book-1", tokenIndex: null, addedAt: "now" } as BookEntry;
const chapters = [
  { slug: "001-arrival", title: "Arrival", path: "chapters/001-arrival", paragraphs: [], hasResume: false },
  { slug: "002-storm", title: "Storm", path: "chapters/002-storm", paragraphs: [], hasResume: true },
];
const context = {
  route: { kind: "book", bookId: "book-1" }, book, branchReady: true, branch: "main",
  structure: { title: "The Glass Harbor", language: "en", chapters, characters: [], locations: [], factions: [], items: [], secrets: [], timelines: [], readerPersonas: [], researchFiles: [], readerEvaluationFiles: [] },
  chapter: null, paragraph: null, title: "The Glass Harbor", summary: "Book context for The Glass Harbor.", relevantFiles: [{ path: "book.md", content: "A harbor town built on glass." }], availableFiles: [], loadedFilePaths: ["book.md"], noteTargetPath: "notes.md",
} as unknown as LoadedWriterContext;

function ask(prompt: string, onText?: (text: string) => void) {
  return runAssistantPrompt({ prompt, context, settings, book, branch: "main", token: "local", history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null, ...(onText ? { onText } : {}) });
}

beforeEach(() => {
  provider.turns = [];
  provider.requests = [];
  stubProvider();
});

afterEach(() => vi.unstubAllGlobals());

describe("a turn of several calls", () => {
  it("runs every call after the first tool that answers, and says what each answered", async () => {
    provider.turns = [{ reply: "Reading the book and chapter 1.", calls: [{ tool: "get-book" }, { tool: "get-chapter", args: { chapter: 1 } }] }];
    const seen: string[] = [];
    const message = await ask("Tell me about the book and about the opening one", (text) => seen.push(text));
    expect(message.text).toContain("**The Glass Harbor**");
    expect(message.text).toContain("**Arrival** (001-arrival)");
    // Two steps: the model's own words about them come first.
    expect(message.text.startsWith("Reading the book and chapter 1.")).toBe(true);
    expect(seen.some((text) => text.includes("_Running get-book…_"))).toBe(true);
    expect(seen.some((text) => text.includes("_Running get-chapter…_"))).toBe(true);
    expect(provider.requests).toHaveLength(1);
  });

  it("answers with the tool alone when the model's reply only says that it is doing it", async () => {
    provider.turns = [{ reply: "Looking.", calls: [{ tool: "get-book" }] }];
    const message = await ask("Info about the book");
    expect(message.text).not.toContain("Looking.");
    expect(message.text).toContain("**The Glass Harbor**");
  });

  it("tells the author which calls were not run when a round has more than the limit", async () => {
    provider.turns = [{ reply: "", calls: Array.from({ length: 7 }, () => ({ tool: "get-book" })) }];
    const message = await ask("Info about the book, seven times");
    expect(message.text).toContain("I did not run «get-book»");
  });

  it("reads a chapter from the typed argument, and refuses an argument that is not valid before anything runs", async () => {
    provider.turns = [{ reply: "", calls: [{ tool: "get-chapter", args: { chapter: "last" } }] }];
    expect((await ask("What is in the last one?")).text).toContain("**Storm** (002-storm)");
    provider.turns = [{ reply: "", calls: [{ tool: "get-chapter", args: { chapter: { n: 2 } } }] }, { reply: "I could not read it.", calls: [] }];
    const refused = await ask("What is in that one?");
    expect(refused.text).toBe("I could not read it.");
    expect(provider.requests[provider.requests.length - 1].user).toContain("the arguments are not valid");
  });

  it("never lets a typed argument decide that a tool may write: the author's own words do", async () => {
    provider.turns = [{ reply: "Creating it.", calls: [{ tool: "create-chapter", args: { title: "The Flood", about: "the harbor floods" } }] }];
    const message = await ask("What is this book about?");
    expect(message.mutation).toBeUndefined();
    expect(message.text).not.toMatch(/I created chapter/);
  });
});

describe("the loop's joining of answers", () => {
  const answer = (tool: string, text: string) => ({ tool, kind: "answer" as const, message: { id: tool, role: "assistant" as const, text } });

  it("runs the calls after an answer and reports how many ran and which were dropped", async () => {
    const ran: string[] = [];
    const turns: ToolTurn[] = [{ reply: "Both.", calls: [{ tool: "a", args: {} }, { tool: "b", args: {} }, { tool: "c", args: {} }] }];
    const result = await runToolLoop({
      ask: async () => turns.shift() ?? { reply: "", calls: [] },
      run: async (call) => { ran.push(call.tool); return answer(call.tool, `${call.tool} done`); },
      maxCalls: 2,
    });
    expect(ran).toEqual(["a", "b"]);
    expect(result.ran).toBe(2);
    expect(result.answered).toBe(2);
    expect(result.dropped).toEqual(["c"]);
    expect(result.final?.text).toBe("a done\n\nb done");
  });

  it("joins the paths of the writes and one Undo that takes back all of them", () => {
    const undo = (path: string, applied: string): AssistantAction => ({ kind: "undo-file-updates", bookId: "book-1", updates: [{ path, content: null, appliedHash: applied }], sourceRevisions: { [path]: applied }, sourceRevision: path }) as never;
    const joined = joinAnswers([
      { id: "1", role: "assistant", text: "Chapter made.", mutation: { changedPaths: ["chapters/003/chapter.md"], refresh: "book-structure-and-context" }, action: undo("chapters/003/chapter.md", "h1") },
      { id: "2", role: "assistant", text: "Resume written.", mutation: { changedPaths: ["resumes/chapters/003.md"], refresh: "book-structure-and-context" }, action: undo("resumes/chapters/003.md", "h2") },
    ] as AssistantMessage[]);
    expect(joined.text).toBe("Chapter made.\n\nResume written.");
    expect(joined.mutation?.changedPaths).toEqual(["chapters/003/chapter.md", "resumes/chapters/003.md"]);
    expect(joined.action).toMatchObject({ kind: "undo-file-updates" });
    expect((joined.action as Extract<AssistantAction, { kind: "undo-file-updates" }>).updates.map((update) => update.path)).toEqual(["chapters/003/chapter.md", "resumes/chapters/003.md"]);
  });

  it("keeps a write's Undo over a plain navigation", () => {
    const joined = joinAnswers([
      { id: "1", role: "assistant", text: "Opening.", action: { kind: "navigate", to: "/app/books/book-1/reader", label: "Reader" } },
      { id: "2", role: "assistant", text: "Made.", action: { kind: "undo-file-updates", bookId: "b", updates: [] } },
    ] as AssistantMessage[]);
    expect(joined.action?.kind).toBe("undo-file-updates");
  });
});

describe("the typed arguments of the catalogue tools", () => {
  it("name a chapter or a paragraph as the target rules read it, and nothing when they name none", () => {
    expect(readCatalogueArgs("write-resume", { chapter: 5 })).toEqual({ ok: true, value: { chapter: "chapter 5", paragraph: "", focus: "" } });
    expect(readCatalogueArgs("get-paragraph", { chapter: "The Storm", paragraph: "last" })).toEqual({ ok: true, value: { chapter: 'chapter "The Storm"', paragraph: "last paragraph", focus: "" } });
    expect(readCatalogueArgs("rewrite-current-paragraph", { instruction: "Tighter" })).toMatchObject({ ok: true, value: { chapter: "", paragraph: "", focus: "How to rewrite it: Tighter." } });
    expect(readCatalogueArgs("get-chapter", { chapter: "current" })).toEqual({ ok: true, value: { chapter: "", paragraph: "", focus: "" } });
    expect(readCatalogueArgs("open-reader", { anything: 1 })).toEqual({ ok: true, value: { chapter: "", paragraph: "", focus: "" } });
    expect(readCatalogueArgs("get-chapter", { chapter: [] }).ok).toBe(false);
  });
});
