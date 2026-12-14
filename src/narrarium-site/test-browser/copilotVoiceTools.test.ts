import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAssistantPrompt } from "@/assistant/service";
import { DECISION_MARKER } from "@/assistant/spokenTurn";
import type { LiveReadingState } from "@/assistant/liveStrofe";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantMessage } from "@/assistant/store";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry, type ChatModel } from "@/types/settings";

// The voice commands as tools of the Copilot's catalogue (WP-V6): «read chapter 3», «repeat the last two stanzas», «rewrite that» are chosen by the model (with the typed
// arguments it gives) and by the keyword rules for a model that cannot call tools; and the next voice request after a decision is read as the choice. A stubbed provider
// scripts the model; nothing here needs a browser voice.

type Turn = { spoken?: string; reply?: string; calls?: Array<{ tool: string; args?: unknown }> };
const provider = { turns: [] as Turn[], requests: [] as Array<{ system: string; user: string }> };

const text = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "");

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> };
    const tool = body.tools?.[0]?.function;
    provider.requests.push({ system: text(body.messages.find((message) => message.role === "system")?.content), user: text([...body.messages].reverse().find((message) => message.role === "user")?.content) });
    const turn = provider.turns.shift() ?? { reply: "", calls: [] };
    const args = JSON.stringify({ ...(turn.spoken === undefined ? {} : { spoken: turn.spoken }), reply: turn.reply ?? "", calls: turn.calls ?? [] });
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool.name, arguments: args } }] }
      : { role: "assistant", content: turn.reply ?? "" };
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", model: "fake-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

function settingsWith(model: Partial<ChatModel> = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
    aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot"], supportsToolCalls: true, ...model }] }],
    taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] }, default: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] } },
  } as AppSettings;
}
const plain = () => settingsWith({ supportsToolCalls: false });

const book = { id: "book-1", name: "The Glass Harbor", owner: "local", repo: "book-1", tokenIndex: null, addedAt: "now" } as BookEntry;
const chapters = [1, 2, 3].map((number) => ({ slug: `00${number}-chapter`, path: `chapters/00${number}-chapter`, title: `Chapter ${number}`, paragraphs: [{ number: "001", title: "Quay", path: `chapters/00${number}-chapter/001-quay.md` }], hasResume: false, hasEvaluation: false }));
const structure = { title: "The Glass Harbor", language: "en", defaultBranch: "main", loadedBranch: "main", chapters, characters: [], locations: [], factions: [], items: [], secrets: [], timelines: [], readerPersonas: [], researchFiles: [], readerEvaluationFiles: [] };
const context = {
  route: { kind: "chapter", bookId: "book-1", chapterId: "001-chapter" }, book, branchReady: true, branch: "main", structure,
  chapter: chapters[0], paragraph: null, title: "Chapter 1", summary: "Chapter one.", relevantFiles: [], availableFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md",
} as unknown as LoadedWriterContext;

function ask(prompt: string, extra: { liveReading?: LiveReadingState; voice?: boolean; history?: AssistantMessage[] } = {}, settings = settingsWith()) {
  const { history, ...rest } = extra;
  return runAssistantPrompt({ prompt, context, settings, book, branch: "main", token: "", history: history ?? [], compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null, ...rest });
}

beforeEach(() => {
  provider.turns = [];
  provider.requests = [];
  stubProvider();
});
afterEach(() => vi.unstubAllGlobals());

const reading = (extra: Partial<LiveReadingState> = {}): LiveReadingState => ({ strofe: 4, pendingRewrite: false, ...extra });

describe("read aloud, chosen by the model", () => {
  it("reads the chapter the model names, with no word of the request that says «read»", async () => {
    provider.turns = [{ reply: "Reading it.", calls: [{ tool: "read-aloud", args: { chapter: 3 } }] }];
    const message = await ask("play chapter 3 for me", { voice: true });
    expect(message.action).toMatchObject({ kind: "read-aloud", title: "Chapter 3", paths: ["chapters/003-chapter/chapter.md", "chapters/003-chapter/001-quay.md"] });
  });

  it("reads the open chapter when the model names none", async () => {
    provider.turns = [{ reply: "Reading it.", calls: [{ tool: "read-aloud", args: {} }] }];
    const message = await ask("let me hear it", { voice: true });
    expect(message.action).toMatchObject({ kind: "read-aloud", title: "Chapter 1" });
  });

  it("is the keyword rules' answer for a model that cannot call tools: «read chapter 3» still reads it", async () => {
    const message = await ask("read chapter 3", { voice: true }, plain());
    expect(message.action).toMatchObject({ kind: "read-aloud", title: "Chapter 3" });
    expect(provider.requests).toHaveLength(0);
  });
});

describe("the tools of the live reading", () => {
  it("are offered to the model only while something was read aloud", async () => {
    provider.turns = [{ reply: "Nothing to repeat.", calls: [] }, { reply: "Ok.", calls: [] }];
    await ask("repeat the last stanza", { voice: true });
    expect(provider.requests[0].system).not.toContain("repeat-strofe");
    expect(provider.requests[0].system).not.toContain("rewrite-strofe");
    await ask("repeat the last stanza", { voice: true, liveReading: reading() });
    expect(provider.requests[1].system).toContain("repeat-strofe");
    expect(provider.requests[1].system).toContain("rewrite-strofe");
  });

  it("repeat: «repeat the last two stanzas» is a command for the panel, carried by the message and never said aloud first", async () => {
    provider.turns = [{ spoken: "Reading them again.", reply: "Again.", calls: [{ tool: "repeat-strofe", args: { last: 2 } }] }];
    const message = await ask("repeat the last two stanzas", { voice: true, liveReading: reading() });
    expect(message.action).toEqual({ kind: "live-voice", op: "repeat", window: { kind: "last", count: 2 } });
    expect(message.spoken ?? "").toBe("");
  });

  it("repeat: the stanza defaults to the one being spoken, and «two back» is one stanza", async () => {
    provider.turns = [{ reply: "Again.", calls: [{ tool: "repeat-strofe", args: {} }] }, { reply: "Again.", calls: [{ tool: "repeat-strofe", args: { ago: 2 } }] }];
    expect((await ask("say that again", { liveReading: reading() })).action).toEqual({ kind: "live-voice", op: "repeat", window: { kind: "last", count: 1 } });
    expect((await ask("what was two stanzas ago?", { liveReading: reading() })).action).toEqual({ kind: "live-voice", op: "repeat", window: { kind: "ago", count: 2 } });
  });

  it("rewrite: «rewrite that» rewrites the stanza being spoken, with what the author asked for", async () => {
    provider.turns = [{ reply: "Rewriting.", calls: [{ tool: "rewrite-strofe", args: { instruction: "colder and shorter" } }] }];
    const message = await ask("rewrite that, colder and shorter", { voice: true, liveReading: reading() });
    expect(message.action).toEqual({ kind: "live-voice", op: "rewrite", window: { kind: "last", count: 1 }, instruction: "colder and shorter" });
  });

  it("rewrite: a synonym for a word", async () => {
    provider.turns = [{ reply: "Ok.", calls: [{ tool: "rewrite-strofe", args: { ago: 1, synonym: "harbor" } }] }];
    const message = await ask("give me a synonym for harbor in the last stanza", { liveReading: reading() });
    expect(message.action).toEqual({ kind: "live-voice", op: "rewrite", window: { kind: "ago", count: 1 }, synonym: "harbor" });
  });

  it("answering a proposal that waits is a command to read the author's words: it never says «apply» by itself", async () => {
    provider.turns = [{ reply: "Ok.", calls: [{ tool: "rewrite-strofe", args: { decision: "apply" } }] }];
    const message = await ask("yes, go ahead", { voice: true, liveReading: reading({ pendingRewrite: true }) });
    expect(message.action).toEqual({ kind: "live-voice", op: "answer" });
  });

  it("a decision with no proposal waiting is still only «answer»: nothing is rewritten by it", async () => {
    provider.turns = [{ reply: "Ok.", calls: [{ tool: "rewrite-strofe", args: { decision: "apply" } }] }];
    const message = await ask("yes", { liveReading: reading() });
    expect(message.action).toEqual({ kind: "live-voice", op: "answer" });
  });

  it("refuses arguments that are not valid, and runs nothing", async () => {
    provider.turns = [{ reply: "Ok.", calls: [{ tool: "repeat-strofe", args: { last: "many" } }] }, { reply: "Sorry.", calls: [] }];
    const message = await ask("repeat the last stanzas", { liveReading: reading() });
    expect(message.action).toBeUndefined();
  });

  describe("for a model that cannot call tools (the keyword rules)", () => {
    it.each([
      ["repeat the last two stanzas", { kind: "live-voice", op: "repeat", window: { kind: "last", count: 2 } }],
      ["ripeti le ultime due strofe", { kind: "live-voice", op: "repeat", window: { kind: "last", count: 2 } }],
      ["dimmi l'ultima strofa", { kind: "live-voice", op: "repeat", window: { kind: "last", count: 1 } }],
      ["rileggi due strofe fa", { kind: "live-voice", op: "repeat", window: { kind: "ago", count: 2 } }],
    ])("«%s» repeats", async (prompt, action) => {
      const message = await ask(prompt, { voice: true, liveReading: reading() }, plain());
      expect(message.action).toEqual(action);
      expect(provider.requests).toHaveLength(0);
    });

    it("«rewrite the last stanza» rewrites it, with the words of the request as the instruction (a model reads them, not the rules)", async () => {
      const message = await ask("rewrite the last stanza in a colder tone", { voice: true, liveReading: reading() }, plain());
      expect(message.action).toMatchObject({ kind: "live-voice", op: "rewrite", window: { kind: "last", count: 1 }, instruction: "rewrite the last stanza in a colder tone" });
    });

    it("a plain yes or no answers a proposal that waits; any other words go on as a request", async () => {
      for (const prompt of ["yes", "sì", "no", "ok va bene"]) {
        const message = await ask(prompt, { voice: true, liveReading: reading({ pendingRewrite: true }) }, plain());
        expect(message.action, prompt).toEqual({ kind: "live-voice", op: "answer" });
      }
      provider.turns = [{ reply: "It is about the storm." }];
      const other = await ask("what is this book about?", { liveReading: reading({ pendingRewrite: true }) }, plain());
      expect(other.action).toBeUndefined();
      expect(other.text).toContain("storm");
    });

    it("has no command to run when nothing was read aloud", async () => {
      provider.turns = [{ reply: "Some answer." }];
      const message = await ask("repeat the last two stanzas", {}, plain());
      expect(message.action).toBeUndefined();
    });
  });
});

describe("a decision by voice", () => {
  const options = "Two ways: first, rename the harbor; second, keep the name; third, drop the town. Which one?";

  it("is read as the choice: «the second» is option 2 of the three that were listed, and the turn goes on with it", async () => {
    provider.turns = [{ spoken: options, reply: "1. Rename\n2. Keep\n3. Drop" }];
    const first = await ask("What should I do with the name?", { voice: true });
    expect(first.awaiting).toBe("choice");
    provider.turns = [{ spoken: "I will keep the name. Shall I go ahead?", reply: "Keep the name." }];
    const second = await ask("the second", { voice: true, history: [{ id: "u1", role: "user", text: "What should I do with the name?" }, first] });
    const system = provider.requests[provider.requests.length - 1].system;
    expect(system).toContain(DECISION_MARKER);
    expect(system).toContain("option 2 of 3: «keep the name");
    expect(second.spoken).toContain("keep the name");
  });

  it("is read the same in Italian: «la seconda»", async () => {
    provider.turns = [{ spoken: "Due strade: prima, rinominare il porto; seconda, tenere il nome; terza, togliere la città. Quale?", reply: "1. Rinomina\n2. Tieni\n3. Togli" }];
    const first = await ask("Cosa faccio con il nome?", { voice: true });
    expect(first.awaiting).toBe("choice");
    provider.turns = [{ spoken: "Tengo il nome. Procedo?", reply: "Tengo il nome." }];
    await ask("la seconda", { voice: true, history: [{ id: "u1", role: "user", text: "Cosa faccio con il nome?" }, first] });
    expect(provider.requests[provider.requests.length - 1].system).toContain("option 2 of 3: «tenere il nome");
  });

  it("does not read a long reply, or a text turn, as a choice; and never applies a change by itself", async () => {
    provider.turns = [{ spoken: options, reply: "x" }];
    const first = await ask("What should I do with the name?", { voice: true });
    provider.turns = [{ spoken: "Ok.", reply: "Ok." }];
    await ask("actually due to the length I would rather keep everything as it is", { voice: true, history: [first] });
    const system = provider.requests[provider.requests.length - 1].system;
    expect(system).toContain(DECISION_MARKER);
    expect(system).not.toContain("Their words name option");
    expect(system).toContain("Change nothing before you repeat what will change and the author says yes");
    provider.turns = [{ reply: "Ok." }];
    await ask("the second", { history: [first] });
    expect(provider.requests[provider.requests.length - 1].system).not.toContain(DECISION_MARKER);
  });
});
