import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const toasts = vi.hoisted(() => [] as Array<{ title?: string; description?: string; variant?: string }>);
const chats = vi.hoisted(() => ({ metas: [] as Array<Record<string, unknown>>, saved: new Map<string, unknown>(), removed: [] as string[] }));
vi.mock("@octokit/rest", () => ({ Octokit: class { rest = { git: {} }; } }));
vi.mock("@/components/ui/use-toast", () => {
  const toast = (entry: (typeof toasts)[number]) => { toasts.push(entry); };
  return { useToast: () => ({ toast }), toast };
});
vi.mock("@/assistant/chatCloud", async (original) => ({ ...await original<typeof import("@/assistant/chatCloud")>(), listAssistantSessions: vi.fn(async () => []), saveAssistantSession: vi.fn(async () => ({ fileId: "f", revision: "r" })), loadAssistantSession: vi.fn(), deleteAssistantSession: vi.fn() }));
vi.mock("@/assistant/chatLocal", () => ({
  listLocalChatSessions: vi.fn(async () => chats.metas),
  saveLocalChatSession: vi.fn(async (session: { id: string }) => { chats.saved.set(session.id, session); }),
  loadLocalChatSession: vi.fn(async (id: string) => { const chat = chats.saved.get(id); if (!chat) throw new Error(`Local chat ${id} is unavailable.`); return chat; }),
  deleteLocalChatSession: vi.fn(async (id: string) => { chats.removed.push(id); }),
}));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false }) }));
vi.mock("@/assistant/mutationRefresh", async (original) => ({ ...await original<typeof import("@/assistant/mutationRefresh")>(), refreshBookAfterMutation: vi.fn(async () => undefined) }));
vi.mock("@/assistant/selectionMenu", () => ({ registerCopilotSelectionMenu: () => () => undefined }));

import i18n from "@/i18n";
import { BROWSER_ROUTING_ID as BROWSER_ID } from "@/assistant/router";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
import { createEmptyAssistantSession, useAssistantStore } from "@/assistant/store";
import { parseAppRoute } from "@/assistant/context";
import { scopeForRoute } from "@/assistant/scopes";
import { resetAssistantSessionIndex } from "@/assistant/sessionIndex";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import { createLinkedBookClone, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The voice dialogue through the real panel, the real service and the real AI router, on a book whose working copy is on this device, with a fake OpenAI-compatible
// provider behind: the author sends, the chat thinks, answers; stops; is told of an error; starts from the empty state; opens, starts and deletes chats. Nothing here depends
// on a timer: every wait is for what the screen shows.

type Turn = { spoken?: string; reply: string; calls?: Array<{ tool: string; args?: unknown }>; /** Streams `chunks` of the turn's JSON and then waits (until the request aborts) instead of finishing. */ stall?: string[] };
const provider = {
  turns: [] as Turn[],
  requests: [] as Array<{ tool?: string; system: string; user: string; signal?: AbortSignal; stream: boolean }>,
  gate: null as null | Promise<void>,
};
const encoder = new TextEncoder();
const sse = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { stream?: boolean; messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> };
    const text = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "");
    const tool = body.tools?.[0]?.function.name;
    provider.requests.push({ tool, stream: Boolean(body.stream), signal: init.signal ?? undefined, system: text(body.messages.find((message) => message.role === "system")?.content), user: text([...body.messages].reverse().find((message) => message.role === "user")?.content) });
    const gate = provider.gate;
    if (gate) {
      provider.gate = null;
      await new Promise<void>((resolve, reject) => {
        const signal = init.signal;
        if (signal?.aborted) reject(new DOMException("Aborted", "AbortError"));
        signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        void gate.then(resolve);
      });
    }
    const turn = provider.turns.shift() ?? { reply: "", calls: [] };
    if (turn.stall && body.stream) {
      const chunks = turn.stall;
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          chunks.forEach((chunk, index) => controller.enqueue(sse({ choices: [{ delta: { tool_calls: [{ index: 0, ...(index === 0 ? { id: "call_1", type: "function", function: { name: tool, arguments: chunk } } : { function: { arguments: chunk } }) }] } }] })));
          init.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
        },
      }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    const args = JSON.stringify({ ...(turn.spoken ? { spoken: turn.spoken } : {}), reply: turn.reply, calls: turn.calls ?? [] });
    if (body.stream) {
      const half = Math.floor(args.length / 2);
      const pieces = tool ? [args.slice(0, half), args.slice(half)] : [turn.reply];
      const frames = pieces.map((piece, index) => sse({ choices: [{ delta: tool ? { tool_calls: [{ index: 0, ...(index === 0 ? { id: "call_1", type: "function", function: { name: tool, arguments: piece } } : { function: { arguments: piece } }) }] } : { content: piece } }] }));
      frames.push(sse({ choices: [{ delta: {}, finish_reason: tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }), encoder.encode("data: [DONE]\n\n"));
      return new Response(new ReadableStream<Uint8Array>({ start(controller) { for (const frame of frames) controller.enqueue(frame); controller.close(); } }), { status: 200, headers: { "content-type": "text/event-stream" } });
    }
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool, arguments: args } }] }
      : { role: "assistant", content: turn.reply };
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", model: "fake-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

function settingsFor(book: LocalFirstBook, language: "en" | "it"): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language },
    books: [book.book],
    aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "auto", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot"], supportsToolCalls: true }] }],
    taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] }, stt: { primary: { integrationId: BROWSER_ID, model: "" }, fallbacks: [] }, tts: { primary: { integrationId: BROWSER_ID, model: "" }, fallbacks: [] } },
  } as unknown as AppSettings;
}

let linked: LocalFirstBook;

async function setup(language: "en" | "it") {
  resetAssistantSessionIndex(null);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  linked = await createLinkedBookClone({ token: "ghp_real_token", files: [
    { path: "book.md", content: "---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: en\n---\n\nA harbor town built on glass.\n" },
    { path: "plot.md", content: "---\ntype: plot\nid: plot:main\ntitle: Plot\n---\n\nThe harbor floods.\n" },
  ] });
  setAiOperationAccountScope(localWorkspaceScope());
  useSettingsStore.setState({ settings: settingsFor(linked, language) });
  useBooksStore.setState({ structures: { [linked.book.id]: linked.structure } });
  useAssistantStore.setState({ open: true, busy: false, sessions: [], sessionAccountIdentity: null, sessionsLoading: false, currentSession: createEmptyAssistantSession("Book"), brainstorming: null, copilotSession: null, pageLauncher: null });
  await i18n.changeLanguage(language);
}

beforeEach(async () => {
  toasts.length = 0;
  chats.metas = [];
  chats.saved.clear();
  chats.removed.length = 0;
  provider.turns = [];
  provider.requests = [];
  provider.gate = null;
  await resetLocalWorkspace();
  stubProvider();
});
afterEach(async () => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); useAssistantStore.setState({ currentSession: null }); await i18n.changeLanguage("en"); });

const mount = (path = `/app/books/${linked.book.id}`) => render(<MemoryRouter initialEntries={[path]}><AssistantPanel /></MemoryRouter>);
const composer = () => screen.findByRole("textbox");
async function send(text: string) {
  fireEvent.change(await composer(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.send") }));
}
const messages = () => useAssistantStore.getState().currentSession?.messages ?? [];
const shown = async (text: string | RegExp) => { await waitFor(() => expect(within(log()).queryAllByText(text).length).toBeGreaterThan(0)); };
const thinking = () => within(log()).queryAllByText(i18n.t("assistant.thinking"));
const log = () => screen.getByRole("log", { name: i18n.t("assistant.chatLog") });


// The browser's recognition and synthesiser, as much of them as the panel uses: the recognition answers when the test says so, an utterance «plays» for 20 ms.
class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((event: unknown) => void) | null = null;
  onerror: (() => void) | null = null;
  onend: (() => void) | null = null;
  start() { FakeRecognition.last = this; }
  stop() { queueMicrotask(() => this.onend?.()); }
  abort() { /* nothing */ }
  hear(text: string) { this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] }); }
}

const utterances: Array<{ text: string; lang: string }> = [];
class FakeUtterance {
  text: string;
  lang = "";
  rate = 1;
  voice: unknown = null;
  volume = 1;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(text: string) { this.text = text; }
}
const synthesis = {
  speak: vi.fn((utterance: FakeUtterance) => { if (utterance.text) utterances.push({ text: utterance.text, lang: utterance.lang }); setTimeout(() => utterance.onend?.(), 20); }),
  cancel: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  getVoices: vi.fn(() => [{ name: "Alice", lang: "en-US" }, { name: "Alice-it", lang: "it-IT" }]),
  onvoiceschanged: null as unknown,
};

function stubBrowserVoice(): void {
  utterances.length = 0;
  FakeRecognition.last = null;
  synthesis.speak.mockClear();
  vi.stubGlobal("SpeechRecognition", FakeRecognition);
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FakeRecognition });
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synthesis });
}

const talk = () => screen.getByRole("button", { name: i18n.t("assistant.talk") });
const interrupt = () => screen.getByRole("button", { name: i18n.t("assistant.interrupt") });
const liveStatus = () => document.querySelector<HTMLElement>('[role="status"][aria-live="polite"][aria-atomic="true"].max-w-lg')!;

/** Opens voice mode, taps to talk, and the recognition hears `text`. */
async function speakToIt(text: string) {
  fireEvent.click(screen.getByTitle(i18n.t("assistant.liveVoice")));
  await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
  fireEvent.click(talk());
  await waitFor(() => expect(FakeRecognition.last).not.toBeNull());
  await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
  await act(async () => { FakeRecognition.last!.hear(text); });
}

describe.each([["en"], ["it"]] as const)("the voice dialogue through the real panel and service, in %s", (language) => {
  beforeEach(async () => {
    await setup(language);
    stubBrowserVoice();
  });

  it("says the short spoken line and not the written reply, keeps the written reply in the chat, and the message records how it was said", async () => {
    provider.turns = [{ spoken: language === "it" ? "Parla di una città di vetro." : "It is about a glass harbor town.", reply: "A long written answer about a harbor town built on glass, with every detail.", calls: [] }];
    mount();

    await speakToIt(language === "it" ? "Di cosa parla il libro?" : "What is this book about?");

    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain(language === "it" ? "Parla di una città di vetro." : "It is about a glass harbor town."));
    expect(utterances.some((entry) => entry.text.includes("A long written answer"))).toBe(false);
    expect(utterances.find((entry) => entry.text.includes("vetro") || entry.text.includes("glass harbor town"))?.lang).toBe(language === "it" ? "it-IT" : "en-US");
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    const answer = messages().slice(-1)[0]!;
    expect(answer.role).toBe("assistant");
    expect(answer.text).toContain("A long written answer");
    expect(answer).toMatchObject({ via: "voice", spoken: language === "it" ? "Parla di una città di vetro." : "It is about a glass harbor town." });
    expect(answer.interrupted).toBeUndefined();
    expect(provider.requests[0].system).toContain("VOICE MODE");
  });

  it("a waiting phrase after 700 ms while the model is slow, in the language of the request, and none once the answer is speaking", async () => {
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ spoken: "Here you go, that is the answer.", reply: "Written.", calls: [] }];
    mount();

    await speakToIt(language === "it" ? "Di cosa parla il libro?" : "What is this book about?");
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.waiting")));
    await waitFor(() => expect(utterances.length).toBe(1), { timeout: 2500 });
    const waiting = (await import("@/i18n/voice")).voicePhrases(language, "wait").map((phrase) => phrase.text);
    expect(waiting).toContain(utterances[0].text);
    release();
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("Here you go, that is the answer."));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    expect(utterances.filter((entry) => waiting.includes(entry.text))).toHaveLength(1);
  });

  it("a tap while the model works aborts the request, says nothing and goes back to idle", async () => {
    provider.gate = new Promise<void>(() => undefined);
    mount();
    await speakToIt("What is this book about?");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.waiting")));
    fireEvent.click(interrupt());

    await waitFor(() => expect(provider.requests[0].signal?.aborted).toBe(true));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    expect(synthesis.cancel).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: i18n.t("assistant.talk") })).toBeInTheDocument();
  });

  it("a tap while the answer streams keeps the written text that arrived, marked interrupted, with what was heard", async () => {
    provider.turns = [{ reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'Then I will tell you more.","reply":"Checking the harbor chapter, the first pa'] }];
    mount();
    await speakToIt("What is in the harbor chapter?");
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("I am checking the harbor chapter now."));
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("Checking the harbor chapter"));

    fireEvent.click(interrupt());

    await waitFor(() => expect(provider.requests[0].signal?.aborted).toBe(true));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    const partial = messages().slice(-1)[0]!;
    expect(partial.role).toBe("assistant");
    expect(partial.text).toContain("Checking the harbor chapter");
    expect(partial).toMatchObject({ interrupted: true, via: "voice" });
    expect(partial.spoken).toContain("I am checking the harbor chapter now.");
    fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.backToChat") }));
    expect(await screen.findByTestId("interrupted-chip")).toHaveTextContent(i18n.t("voice.interruptedChip"));
    expect(screen.getByTestId("interrupted-chip")).toHaveAccessibleName(i18n.t("voice.interruptedLabel"));
  });

  it("a text turn is untouched: nothing is spoken, no voice fields on the message, no VOICE block in the prompt", async () => {
    provider.turns = [{ reply: "It is about a harbor town built on glass.", calls: [] }];
    mount();
    await send("What is this book about?");
    await shown("It is about a harbor town built on glass.");
    expect(utterances).toHaveLength(0);
    const answer = messages().slice(-1)[0]!;
    expect(answer.via).toBeUndefined();
    expect(answer.spoken).toBeUndefined();
    expect(provider.requests[0].system).not.toContain("VOICE MODE");
  });
});
