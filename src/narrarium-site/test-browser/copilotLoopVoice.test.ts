import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixtures from "./fixtures/copilotSpoken.json";
import { copilotTurnTool, instructionFor, runCopilotLoop, turnReplySoFar } from "@/assistant/copilotLoop";
import { runAssistantPrompt } from "@/assistant/service";
import { languageInstruction, systemContextBundle, buildSystemMessage } from "@/assistant/writers/prompt";
import { DECISION_MARKER, INTERRUPTED_QUOTE_CHARS, SPOKEN_MAX_CHARS, VOICE_LOOP_INSTRUCTION, VOICE_TAG_INSTRUCTION, createPlainSpokenStream, interruptedBlockFor, interruptedMarker, interruptedMarkerFor, looksLikeDecision, spokenProblems, withVoice } from "@/assistant/spokenTurn";
import { createFieldDeltaReader, resolveSpoken } from "@/assistant/voice/spokenStream";
import { likelyTextTokens } from "@/assistant/promptBudget";
import { parseAssistantSession, serializeAssistantSession } from "@/assistant/sessionSchema";
import type { PromptInput } from "@/assistant/writers/promptInput";
import type { LoadedWriterContext } from "@/assistant/context";
import type { AssistantMessage } from "@/assistant/store";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry, type ChatModel } from "@/types/settings";
import { chapterTargetInstruction } from "@/assistant/outlineTarget";
import { DONE, data, eventStream } from "./helpers/fakeProvider";

// The spoken part of a voice turn (WP-V3): the function carries `spoken` first only in a voice turn, a text turn is asked exactly as before, `spoken` streams before the
// written reply is done, a model without tool calls gives it in a `<spoken>` block (or the rule fallback does), and the prompt grows by a measured, small amount.

type Turn = { spoken?: string; reply?: string; calls?: Array<{ tool: string; args?: unknown }> };
const provider = { turns: [] as Turn[], requests: [] as Array<{ tool?: unknown; system: string }>, stream: false };

const text = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "");

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> };
    const tool = body.tools?.[0]?.function;
    provider.requests.push({ tool: body.tools?.[0], system: text(body.messages.find((message) => message.role === "system")?.content) });
    const turn = provider.turns.shift() ?? { reply: "", calls: [] };
    if (provider.stream && tool) {
      const json = JSON.stringify({ ...(turn.spoken === undefined ? {} : { spoken: turn.spoken }), reply: turn.reply ?? "", calls: turn.calls ?? [] });
      const cut = json.indexOf('"reply"') + 9;
      const piece = (args: string, first = false) => data({ choices: [{ delta: { tool_calls: [{ index: 0, ...(first ? { id: "call_1", type: "function" } : {}), function: { ...(first ? { name: tool.name } : {}), arguments: args } }] } }] });
      return eventStream([piece(json.slice(0, 12), true), piece(json.slice(12, cut)), piece(json.slice(cut)), data({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }), data({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }), DONE]);
    }
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool.name, arguments: JSON.stringify({ ...(turn.spoken === undefined ? {} : { spoken: turn.spoken }), reply: turn.reply ?? "", calls: turn.calls ?? [] }) } }] }
      : { role: "assistant", content: turn.reply ?? "" };
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", model: "fake-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

function settingsWith(model: Partial<ChatModel> = {}, streamMode: "auto" | "off" = "off"): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
    aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode, chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot"], supportsToolCalls: true, ...model }] }],
    taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] } },
  } as AppSettings;
}

const book = { id: "book-1", name: "The Glass Harbor", owner: "local", repo: "book-1", tokenIndex: null, addedAt: "now" } as BookEntry;
const context = {
  route: { kind: "book", bookId: "book-1" }, book, branchReady: true, branch: "main",
  structure: { title: "The Glass Harbor", language: "en", chapters: [], characters: [], locations: [], factions: [], items: [], secrets: [], timelines: [], readerPersonas: [], researchFiles: [], readerEvaluationFiles: [] },
  chapter: null, paragraph: null, title: "The Glass Harbor", summary: "Book context for The Glass Harbor.", relevantFiles: [], availableFiles: [], loadedFilePaths: [], noteTargetPath: "notes.md",
} as unknown as LoadedWriterContext;

function ask(prompt: string, extra: Record<string, unknown> = {}, settings = settingsWith(), history: AssistantMessage[] = []) {
  return runAssistantPrompt({ prompt, context, settings, book, branch: "main", token: "local", history, compactSummary: "", compactedMessageCount: 0, attachments: [], accountScope: null, ...extra });
}

beforeEach(() => {
  provider.turns = [];
  provider.requests = [];
  provider.stream = false;
  stubProvider();
});
afterEach(() => vi.unstubAllGlobals());

const OLD_TOOL = {
  name: "copilot_turn",
  description: "Your turn as Narrarium's Copilot: what you tell the author, and the tools you call, in order (none when you only answer).",
  parameters: {
    type: "object",
    properties: {
      reply: { type: "string", description: "What you tell the author, in Markdown and in the author's language. When you call a tool, one sentence on what you are doing." },
      calls: {
        type: "array",
        description: "The tools you call, in order; empty when you only answer.",
        items: {
          type: "object",
          properties: {
            tool: { type: "string", description: "The id of a tool listed in YOUR TOOLS, or tools_of." },
            args: { type: "object", description: "The arguments of the tool, as its description says." },
          },
          required: ["tool"],
        },
      },
    },
    required: ["reply", "calls"],
  },
};

describe("a text turn is asked exactly as before", () => {
  it("has the same function, key by key and in order", () => {
    expect(JSON.stringify(copilotTurnTool())).toBe(JSON.stringify(OLD_TOOL));
    expect(JSON.stringify(copilotTurnTool({ voice: false }))).toBe(JSON.stringify(OLD_TOOL));
  });

  it("has the same instructions and the same system message", () => {
    const listed = { page: [], environment: [], catalogue: [] };
    expect(instructionFor(null, listed, null, undefined, false)).toBe(instructionFor(null, listed));
    expect(instructionFor(null, listed, null, undefined, true)).toBe(`${instructionFor(null, listed)}\n${VOICE_LOOP_INSTRUCTION}`);
    const input = { prompt: "hi", context, settings: settingsWith(), history: [], compactSummary: "", compactedMessageCount: 0, attachments: [], branch: "main", accountScope: null } as PromptInput;
    const expected = `Be brief.\n\n${chapterTargetInstruction(context.route!)}${languageInstruction(input, undefined)}\n\n${systemContextBundle(input)}`;
    expect(buildSystemMessage(input, "Be brief.").content).toBe(expected);
    expect(buildSystemMessage(input, "Be brief.", undefined, "tool").content).toBe(expected);
    expect(buildSystemMessage(input, "Be brief.", undefined, "tag").content).toBe(expected);
  });

  it("sends no spoken field and no voice block on the wire", async () => {
    provider.turns = [{ reply: "Plain." }];
    const message = await ask("What is this book about?");
    expect(message.text).toBe("Plain.");
    expect(message).not.toHaveProperty("spoken");
    expect(message).not.toHaveProperty("via");
    const sent = provider.requests[0];
    expect(JSON.stringify(sent.tool)).not.toContain("spoken");
    expect(sent.system).not.toContain("VOICE MODE");
  });
});

describe("a voice turn", () => {
  it("has `spoken` as the first property of the function, and required", () => {
    const tool = copilotTurnTool({ voice: true });
    const parameters = tool.parameters as { properties: Record<string, unknown>; required: string[] };
    expect(Object.keys(parameters.properties)).toEqual(["spoken", "reply", "calls"]);
    expect(parameters.required).toEqual(["spoken", "reply", "calls"]);
  });

  it("grows the prompt by at most 150 input tokens per round (the voice block and the field of the function)", () => {
    const listed = { page: [], environment: [], catalogue: [] };
    const textTurn = `${instructionFor(null, listed)}${JSON.stringify(copilotTurnTool())}`;
    const voiceTurn = `${instructionFor(null, listed, null, undefined, true)}${JSON.stringify(copilotTurnTool({ voice: true }))}`;
    const delta = likelyTextTokens(voiceTurn) - likelyTextTokens(textTurn);
    console.info(`voice prompt delta: ${delta} tokens (about four characters each); decision marker ${likelyTextTokens(DECISION_MARKER)}; tag block ${likelyTextTokens(VOICE_TAG_INSTRUCTION)}`);
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThanOrEqual(150);
    expect(likelyTextTokens(DECISION_MARKER)).toBeLessThanOrEqual(80);
    expect(likelyTextTokens(VOICE_TAG_INSTRUCTION)).toBeLessThanOrEqual(150);
  });

  it("streams `spoken` before the written reply is done, and closes the segment", async () => {
    provider.stream = true;
    provider.turns = [{ spoken: "I found two options for you.", reply: "Here are the **two** options in full." }];
    const events: string[] = [];
    const message = await ask("Give me options", {
      voice: true,
      onText: (value: string) => events.push(`text:${value}`),
      onSpoken: (delta: string, done: boolean) => events.push(`spoken:${delta}|${done}`),
    }, settingsWith({}, "auto"));
    const joined = events.filter((event) => event.startsWith("spoken:")).map((event) => event.slice(7).split("|")[0]).join("");
    expect(joined).toBe("I found two options for you.");
    const closed = events.findIndex((event) => event.endsWith("|true"));
    const replyDone = events.findIndex((event) => event === "text:Here are the **two** options in full.");
    expect(closed).toBeGreaterThanOrEqual(0);
    expect(replyDone).toBeGreaterThan(closed);
    expect(events.filter((event) => event.endsWith("|true"))).toHaveLength(1);
    expect(message.text).toBe("Here are the **two** options in full.");
    expect(message.spoken).toBe("I found two options for you.");
    expect(message.via).toBe("voice");
    expect(provider.requests[0].system).toContain(VOICE_LOOP_INSTRUCTION);
  });

  it("says the whole `spoken` at the end when the call did not stream", async () => {
    provider.turns = [{ spoken: "Done, it is on screen.", reply: "Full answer." }];
    const said: Array<[string, boolean]> = [];
    await ask("Anything", { voice: true, onSpoken: (delta: string, done: boolean) => said.push([delta, done]) });
    expect(said).toEqual([["Done, it is on screen.", true]]);
  });

  it("narrates the round that calls a tool, tells the voice the tool runs, and says the tool's answer by the rule when the tool answered the author itself", async () => {
    provider.turns = [{ spoken: "I'm looking at the book.", reply: "Looking.", calls: [{ tool: "get-book" }] }];
    const segments: string[][] = [[]];
    const tools: Array<[string, boolean]> = [];
    const message = await ask("Tell me about the book", {
      voice: true,
      onSpoken: (delta: string, done: boolean) => { segments[segments.length - 1].push(delta); if (done) segments.push([]); },
      onToolCall: (tool: string, narrated: boolean) => tools.push([tool, narrated]),
    });
    expect(segments[0].join("")).toBe("I'm looking at the book.");
    expect(tools).toEqual([["get-book", true]]);
    expect(segments[1].join("")).toBe(message.spoken);
    expect(message.spoken).toContain("The Glass Harbor");
    expect(message.text).toContain("**The Glass Harbor**");
  });

  it("marks a message that asks the author to choose, and tells the next turn", async () => {
    provider.turns = [{ spoken: "Two ways: first, rename the harbor; second, keep it. Which one?", reply: "1. Rename\n2. Keep" }];
    const first = await ask("What should I do with the name?", { voice: true });
    expect(first.awaiting).toBe("choice");
    provider.turns = [{ spoken: "I'll rename it. Shall I go ahead?", reply: "Rename it." }];
    await ask("the first", { voice: true }, settingsWith(), [{ id: "u1", role: "user", text: "What should I do with the name?" }, first]);
    expect(provider.requests[provider.requests.length - 1].system).toContain(DECISION_MARKER);
    provider.turns = [{ spoken: "Fine.", reply: "Fine." }];
    await ask("thanks", { voice: true }, settingsWith(), [{ id: "u1", role: "user", text: "x" }, { id: "a1", role: "assistant", text: "y", spoken: "Ok." }]);
    expect(provider.requests[provider.requests.length - 1].system).not.toContain(DECISION_MARKER);
  });

  it("is a voice turn when the panel still asks for `spokenMode`", async () => {
    provider.turns = [{ spoken: "Hello there.", reply: "Hello there, in writing." }];
    const message = await ask("Hello", { spokenMode: true });
    expect(message.via).toBe("voice");
    expect(message.spoken).toBe("Hello there.");
  });
});

describe("a model without tool calls", () => {
  const plain = () => settingsWith({ supportsToolCalls: false });

  it("gives `spoken` in a leading block, which the chat never shows", async () => {
    provider.turns = [{ reply: "<spoken>It's about a harbor town.</spoken>\n\nThe Glass Harbor is a harbor town **built on glass**." }];
    const seen: string[] = [];
    const said: Array<[string, boolean]> = [];
    const message = await ask("What is this book about?", { voice: true, onText: (value: string) => seen.push(value), onSpoken: (delta: string, done: boolean) => said.push([delta, done]) }, plain());
    expect(message.text).toBe("The Glass Harbor is a harbor town **built on glass**.");
    expect(message.spoken).toBe("It's about a harbor town.");
    expect(message.via).toBe("voice");
    expect(said.map(([delta]) => delta).join("")).toBe("It's about a harbor town.");
    expect(said[said.length - 1][1]).toBe(true);
    expect(provider.requests[0].system).toContain("<spoken>");
    for (const value of seen) expect(value).not.toContain("<spoken>");
  });

  it("falls back to the first sentences of the written answer when the model ignored the block", async () => {
    provider.turns = [{ reply: "The Glass Harbor is a harbor town built on glass. It is told by Mara. Chapter three is the storm. More details follow." }];
    const said: Array<[string, boolean]> = [];
    const message = await ask("What is this book about?", { voice: true, onSpoken: (delta: string, done: boolean) => said.push([delta, done]) }, plain());
    expect(message.text).toContain("Chapter three is the storm.");
    expect(message.spoken).toBe("The Glass Harbor is a harbor town built on glass. It is told by Mara.");
    expect(said).toEqual([[message.spoken, true]]);
    expect(message).not.toHaveProperty("awaiting");
  });

  it("is asked in text exactly as ever in a text turn", async () => {
    provider.turns = [{ reply: "Plain answer." }];
    const message = await ask("What is this book about?", {}, plain());
    expect(message.text).toBe("Plain answer.");
    expect(provider.requests[0].system).not.toContain("<spoken>");
    expect(message).not.toHaveProperty("via");
  });
});

describe("the plain-route reader at every cut of the stream", () => {
  const full = "<spoken>Ecco il riassunto: due personaggi.</spoken>\n\nIl **riassunto** completo.";
  it.each(Array.from({ length: full.length - 1 }, (_, index) => index + 1))("gives the same parts when the text arrives cut at %i", (cut) => {
    const said: string[] = [];
    const seen: string[] = [];
    const stream = createPlainSpokenStream({ language: "it", onText: (value) => seen.push(value), onSpoken: (delta) => said.push(delta) });
    stream.onText(full.slice(0, cut));
    stream.onText(full);
    const message = stream.finish({ id: "m", role: "assistant", text: full });
    expect(said.join("")).toBe("Ecco il riassunto: due personaggi.");
    expect(seen[seen.length - 1]).toBe("Il **riassunto** completo.");
    for (const value of seen) expect(value).not.toContain("<");
    expect(message.text).toBe("Il **riassunto** completo.");
    expect(message.spoken).toBe("Ecco il riassunto: due personaggi.");
  });

  it("starts over when the router clears the text of a failed attempt", () => {
    const said: string[] = [];
    const stream = createPlainSpokenStream({ language: "en", onSpoken: (delta) => said.push(delta) });
    stream.onText("<spoken>Half a sen");
    stream.onText("");
    stream.onText("<spoken>Whole one.</spoken>\nBody");
    expect(said.join("")).toBe("Half a senWhole one.");
  });
});

describe("what makes a turn a decision", () => {
  it.each([
    ["I see three options: first Glass Harbor, second Salt Quay. Which one?", true],
    ["Ho due strade: prima rinominare, seconda tenere. Quale preferisci?", true],
    ["Shall I continue?", false],
    ["First rename, second keep.", false],
    ["", false],
  ])("%s → %s", (spoken, expected) => {
    expect(looksLikeDecision(spoken)).toBe(expected);
  });

  it("leaves nothing on a message without words", () => {
    expect(withVoice({ id: "m", role: "assistant", text: "x" }, "  ")).toEqual({ id: "m", role: "assistant", text: "x", via: "voice" });
  });
});

describe("the fields of a voice turn on a saved chat", () => {
  const saved = (extra: Record<string, unknown>) => {
    const base = JSON.parse(serializeAssistantSession(parseAssistantSession({ id: "s1", title: "t", contextTitle: "c", updatedAt: "2026-01-01T00:00:00.000Z", messages: [{ id: "m1", role: "assistant", text: "x" }] }))) as { messages: Array<Record<string, unknown>> };
    base.messages[0] = { ...base.messages[0], ...extra };
    return parseAssistantSession(JSON.parse(serializeAssistantSession(parseAssistantSession(base)))).messages[0];
  };
  it("are kept when valid, and an old chat opens as before", () => {
    expect(saved({ spoken: "Hi.", via: "voice", interrupted: true, awaiting: "choice" })).toMatchObject({ spoken: "Hi.", via: "voice", interrupted: true, awaiting: "choice" });
    expect(Object.keys(saved({})).sort()).toEqual(["id", "role", "text"]);
    expect(Object.keys(saved({ spoken: 3, via: "radio", interrupted: "yes", awaiting: "all" })).sort()).toEqual(["id", "role", "text"]);
  });
  it("keep who interrupted an answer and that its sound was stopped (additive: a chat without them opens as before; a wrong value is left out)", () => {
    expect(saved({ interrupted: true, interruptedBy: "author", audioStopped: true })).toMatchObject({ interrupted: true, interruptedBy: "author", audioStopped: true });
    expect(saved({ interrupted: true })).not.toHaveProperty("interruptedBy");
    expect(Object.keys(saved({ interruptedBy: "model", audioStopped: "yes" })).sort()).toEqual(["id", "role", "text"]);
    expect(saved({ interrupted: true, interruptedBy: "author", text: "" })).toMatchObject({ text: "", interrupted: true, interruptedBy: "author" });
  });
});

// The author's deliberate stop («Stop the request»): the next request carries where the written answer was cut, a stop of the sound alone carries nothing.
describe("the marker of an answer the author deliberately interrupted", () => {
  const history = (assistant: Partial<AssistantMessage>): AssistantMessage[] => [{ id: "u1", role: "user", text: "Question" }, { id: "a1", role: "assistant", text: "", ...assistant }];

  it("says where the written text was cut, or that it was cut before anything", () => {
    expect(interruptedMarkerFor(history({ text: "The harbor is built on glass and", interrupted: true, interruptedBy: "author" }))).toBe("The author deliberately interrupted your previous answer; it was cut at: «The harbor is built on glass and». Answer their new request; do not simply repeat what is already above.");
    expect(interruptedMarkerFor(history({ text: "", interrupted: true, interruptedBy: "author" }))).toContain("it was cut at: «before you said anything»");
    expect(interruptedMarkerFor(history({ text: "   \n ", interrupted: true }))).toContain("«before you said anything»");
  });

  it("quotes the END of a long partial, trimmed to a sane length, on one line", () => {
    const long = `${"x".repeat(500)}\n\nlast words before the cut`;
    const marker = interruptedMarker(long);
    expect(marker).toContain("«…");
    expect(marker).toContain("last words before the cut»");
    expect(marker).not.toContain("\n");
    const quoted = marker.slice(marker.indexOf("«") + 1, marker.indexOf("»"));
    expect(quoted.length).toBeLessThanOrEqual(INTERRUPTED_QUOTE_CHARS + 1);
  });

  it("is told only when the LAST answer was interrupted; a stop of the sound alone (audioStopped, complete text) adds nothing", () => {
    expect(interruptedMarkerFor(history({ text: "Complete answer.", audioStopped: true }))).toBe("");
    expect(interruptedMarkerFor([...history({ text: "Cut", interrupted: true, interruptedBy: "author" }), { id: "u2", role: "user", text: "Q2" }, { id: "a2", role: "assistant", text: "Fine." }])).toBe("");
    expect(interruptedMarkerFor([])).toBe("");
  });

  it("goes to the model with a typed request and with a voice request that writes a file, not only with a spoken one", () => {
    const cut = history({ text: "Cut here", interrupted: true, interruptedBy: "author" });
    expect(interruptedBlockFor(cut)).toContain("«Cut here»");
    expect(interruptedBlockFor(history({ text: "Fine." }))).toBe("");
    const base = { prompt: "next", history: cut, context: { title: "t", summary: "s", availableFiles: [], files: [], route: null, branch: "main", book: null, structure: null }, settings: DEFAULT_SETTINGS, attachments: [] } as unknown as PromptInput;
    expect(buildSystemMessage(base, "INSTRUCTION", "user").content).toContain("it was cut at: «Cut here»");
    expect(buildSystemMessage({ ...base, voice: true } as PromptInput, "INSTRUCTION", "user", "none").content).toContain("it was cut at: «Cut here»");
    expect(buildSystemMessage({ ...base, history: history({ text: "Fine." }) } as PromptInput, "INSTRUCTION", "user").content).not.toContain("deliberately interrupted");
  });
});

describe("the spoken eval fixtures (pure checks of the parser and the fallback)", () => {
  type Fixture = { prompt: string; language: "it" | "en"; reply: string; spoken: string };
  const all = fixtures as Fixture[];

  it("has ten prompts", () => expect(all).toHaveLength(10));

  it.each(all.map((fixture) => [fixture.prompt, fixture] as const))("%s: the spoken part streams, is short and plain, and is not the reply", (_prompt, fixture) => {
    expect(spokenProblems(fixture.spoken, fixture.reply)).toEqual([]);
    const json = JSON.stringify({ spoken: fixture.spoken, reply: fixture.reply, calls: [] });
    const reader = createFieldDeltaReader("spoken");
    let heard = "";
    let done = false;
    for (let at = 7; at <= json.length + 6; at += 7) {
      const part = reader.read(json.slice(0, at));
      heard += part.delta;
      if (part.complete && !done) {
        done = true;
        expect(turnReplySoFar(json.slice(0, at)).length).toBeLessThan(fixture.reply.length);
      }
    }
    expect(heard).toBe(fixture.spoken);
    expect(done).toBe(true);
  });

  it.each(all.map((fixture) => [fixture.prompt, fixture] as const))("%s: the tag route and the rule fallback give a short plain spoken part", (_prompt, fixture) => {
    const tagged = createPlainSpokenStream({ language: fixture.language }).finish({ id: "m", role: "assistant", text: `<spoken>${fixture.spoken}</spoken>\n\n${fixture.reply}` });
    expect(tagged.spoken).toBe(fixture.spoken);
    expect(tagged.text).toBe(fixture.reply.trim());
    const fallback = resolveSpoken(null, fixture.reply, { language: fixture.language });
    expect(fallback.source).toBe("fallback");
    expect(fallback.text.length).toBeGreaterThan(0);
    expect(fallback.text.length).toBeLessThanOrEqual(SPOKEN_MAX_CHARS);
    expect(spokenProblems(fallback.text, fixture.reply).filter((problem) => problem !== "same as reply")).toEqual([]);
    if (fallback.text === fixture.reply.trim()) expect(fixture.reply.length).toBeLessThanOrEqual(SPOKEN_MAX_CHARS);
  });

  it("flags what a model must not do", () => {
    expect(spokenProblems("", "r")).toEqual(["missing"]);
    expect(spokenProblems(undefined, "r")).toEqual(["missing"]);
    expect(spokenProblems("x".repeat(221), "r")).toEqual(["too long"]);
    expect(spokenProblems("See **this** one.", "r")).toEqual(["markdown"]);
    expect(spokenProblems("Read https://example.test now.", "r")).toEqual(["markdown"]);
    expect(spokenProblems("- one\n- two", "r")).toEqual(["markdown"]);
    expect(spokenProblems("Same words.", "same  words.")).toEqual(["same as reply"]);
  });
});

describe("a loop run directly", () => {
  it("asks the function with `spoken` first only in a voice turn", async () => {
    const run = async (voice: boolean) => {
      provider.turns = [{ spoken: "Hi.", reply: "Hello." }];
      const said: string[] = [];
      const message = await runCopilotLoop({
        settings: settingsWith(), accountScope: null, italian: false, page: null, env: null, catalogue: [], prompt: "hi", target: null,
        messages: (instruction, request) => [{ role: "system", content: instruction }, { role: "user", content: request }],
        runCatalogueTool: vi.fn(), ...(voice ? { voice: true, onSpoken: (delta: string) => said.push(delta) } : {}),
      });
      return { message, said };
    };
    const voice = await run(true);
    expect(Object.keys((provider.requests[0].tool as { function: { parameters: { properties: object } } }).function.parameters.properties)[0]).toBe("spoken");
    expect(voice.said.join("")).toBe("Hi.");
    expect(voice.message?.spoken).toBe("Hi.");
    const written = await run(false);
    expect(Object.keys((provider.requests[1].tool as { function: { parameters: { properties: object } } }).function.parameters.properties)).toEqual(["reply", "calls"]);
    expect(written.message).not.toHaveProperty("spoken");
    expect(written.said).toEqual([]);
  });
});
