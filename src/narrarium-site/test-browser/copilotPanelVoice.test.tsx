import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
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
const stt = vi.hoisted(() => ({ transcribe: vi.fn(async (..._args: unknown[]) => "") }));
vi.mock("@/assistant/speech", async (original) => ({ ...await original<typeof import("@/assistant/speech")>(), transcribeAudio: (...args: unknown[]) => stt.transcribe(...args) }));
vi.mock("@/assistant/voice/voiceInput", async (original) => {
  const real = await original<typeof import("@/assistant/voice/voiceInput")>();
  const { micClock } = await import("./helpers/fakeVoiceInput");
  return { ...real, browserVoiceInputPorts: () => ({ ...real.browserVoiceInputPorts(), clock: micClock }) };
});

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
import { installFakeMic, mic } from "./helpers/fakeVoiceInput";

// The voice dialogue through the real panel, the real service and the real AI router, on a book whose working copy is on this device, with a fake OpenAI-compatible
// provider behind: the author sends, the chat thinks, answers; stops; is told of an error; starts from the empty state; opens, starts and deletes chats. Nothing here depends
// on a timer: every wait is for what the screen shows.

type Turn = { spoken?: string; reply: string; calls?: Array<{ tool: string; args?: unknown }>; /** Streams `chunks` of the turn's JSON and then waits (until the request aborts) instead of finishing; with `release`, it goes on with `rest` and finishes when `release` resolves (unless the request was aborted by then). */ stall?: string[]; release?: Promise<void>; rest?: string[]; /** The request fails with this status instead (after `release`, if any). */ fail?: number };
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
    if (turn.fail) return new Response(JSON.stringify({ error: { message: "provider down" } }), { status: turn.fail, headers: { "content-type": "application/json" } });
    if (turn.stall && body.stream) {
      const chunks = turn.stall;
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          chunks.forEach((chunk, index) => controller.enqueue(sse({ choices: [{ delta: { tool_calls: [{ index: 0, ...(index === 0 ? { id: "call_1", type: "function", function: { name: tool, arguments: chunk } } : { function: { arguments: chunk } }) }] } }] })));
          init.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
          if (turn.release) {
            void turn.release.then(() => {
              if (init.signal?.aborted) return;
              (turn.rest ?? []).forEach((chunk) => controller.enqueue(sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: chunk } }] } }] })));
              controller.enqueue(sse({ choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            });
          }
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

const stopOnly = () => screen.getByRole("button", { name: i18n.t("voice.action.stop") });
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
  // Push to talk is the default: the author taps to send what was heard.
  fireEvent.click(screen.getByRole("button", { name: i18n.t("voice.action.send") }));
}

/** Another utterance in the open voice view (the recognition hears `text`, the author taps to send). */
async function speakAgain(text: string) {
  FakeRecognition.last = null;
  fireEvent.click(talk());
  await waitFor(() => expect(FakeRecognition.last).not.toBeNull());
  await act(async () => { FakeRecognition.last!.hear(text); });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("voice.action.send") }));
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

  // CHANGED BY THE AUTHOR (the old rule was «a stop aborts the model call and keeps the partial»): the sound and the request are stopped by different controls. «Stop speaking»
  // (and a tap on the microphone) stops the SOUND only; the request runs to its end and its written answer arrives in full. «Stop the request» is what aborts it.
  it("the Stop speaking button while the model works stops the sound only: the request keeps running and its written answer arrives in full, silent, marked «voice stopped»", async () => {
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ spoken: "Here you go, that is the answer.", reply: "A long written answer.", calls: [] }];
    mount();
    await speakToIt("What is this book about?");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.waiting")));
    fireEvent.click(stopOnly());
    expect(provider.requests[0].signal?.aborted).toBe(false);
    expect(screen.queryByRole("button", { name: i18n.t("voice.action.stop") })).toBeNull();

    release();
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("A long written answer."));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    expect(utterances).toHaveLength(0);
    const answer = messages().slice(-1)[0]!;
    expect(answer).toMatchObject({ via: "voice", audioStopped: true });
    expect(answer.interrupted).toBeUndefined();
    expect(await screen.findByTestId("audio-stopped-chip")).toHaveAccessibleName(i18n.t("voice.audioStoppedLabel"));
  });

  it("the Stop speaking button while the answer streams silences it, but the written text goes on to the end", async () => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'Then I will tell you more.","reply":"Checking the harbor chapter, the first pa'], release: released, rest: ['ragraph is long.","calls":[]}'] }];
    mount();
    await speakToIt("What is in the harbor chapter?");
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("I am checking the harbor chapter now."));
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("Checking the harbor chapter"));
    fireEvent.click(stopOnly());
    expect(synthesis.cancel).toHaveBeenCalled();
    expect(provider.requests[0].signal?.aborted).toBe(false);

    release();
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("the first paragraph is long."));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    expect(messages().slice(-1)[0]!.interrupted).toBeUndefined();
    expect(utterances.map((entry) => entry.text)).not.toContain("Then I will tell you more.");
  });

  it("Stop the request before any text arrived aborts the call and leaves an empty assistant message marked interrupted by the author; the next request is told it was cut «before you said anything»", async () => {
    provider.gate = new Promise<void>(() => undefined);
    mount();
    await speakToIt("What is this book about?");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.waiting")));
    const stop = screen.getByTestId("stop-request");
    expect(stop).toHaveAccessibleName(i18n.t("voice.action.stopRequest"));
    expect(stop.className).toContain("min-h-11");
    expect(stop.className).toContain("min-w-11");
    fireEvent.click(stop);

    await waitFor(() => expect(provider.requests[0].signal?.aborted).toBe(true));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.interrupted")));
    const placeholder = messages().slice(-1)[0]!;
    expect(placeholder).toMatchObject({ role: "assistant", text: "", interrupted: true, interruptedBy: "author", via: "voice" });
    expect(within(screen.getByTestId("voice-answer")).getByTestId("interrupted-chip")).toHaveAccessibleName(i18n.t("voice.interruptedEmptyLabel"));
    expect(screen.queryByTestId("stop-request")).toBeNull();

    provider.turns = [{ spoken: "A glass harbor.", reply: "A glass harbor.", calls: [] }];
    await speakAgain("Never mind, what is the title?");
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("A glass harbor."));
    expect(provider.requests[provider.requests.length - 1].system).toContain("The author deliberately interrupted your previous answer; it was cut at: «before you said anything»");
  });

  it("Stop the request while the answer streams keeps the written text that arrived, marked interrupted by the author, with what was heard; the next request carries where it was cut", async () => {
    provider.turns = [{ reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'Then I will tell you more.","reply":"Checking the harbor chapter, the first pa'] }];
    mount();
    await speakToIt("What is in the harbor chapter?");
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("I am checking the harbor chapter now."));
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("Checking the harbor chapter"));

    fireEvent.click(screen.getByTestId("stop-request"));

    await waitFor(() => expect(provider.requests[0].signal?.aborted).toBe(true));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.interrupted")));
    const partial = messages().slice(-1)[0]!;
    expect(partial.role).toBe("assistant");
    expect(partial.text).toContain("Checking the harbor chapter");
    expect(partial).toMatchObject({ interrupted: true, interruptedBy: "author", via: "voice" });
    expect(partial.spoken).toContain("I am checking the harbor chapter now.");
    fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.backToChat") }));
    expect(await screen.findByTestId("interrupted-chip")).toHaveTextContent(i18n.t("voice.interruptedChip"));
    expect(screen.getByTestId("interrupted-chip")).toHaveAccessibleName(i18n.t("voice.interruptedLabel"));

    // A typed request after it carries the marker too (the marker is not a voice thing).
    provider.turns = [{ reply: "The Glass Harbor.", calls: [] }];
    await send("What is the title?");
    await waitFor(() => expect(provider.requests).toHaveLength(2));
    expect(provider.requests[1].system).toContain("The author deliberately interrupted your previous answer; it was cut at: «Checking the harbor chapter, the first pa»");
  });

  it("a typed request has the small Stop the request button too: it aborts the call and keeps the empty message marked interrupted", async () => {
    provider.gate = new Promise<void>(() => undefined);
    mount();
    await send("What is this book about?");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    fireEvent.click(await screen.findByTestId("stop-request"));
    await waitFor(() => expect(provider.requests[0].signal?.aborted).toBe(true));
    await waitFor(() => expect(messages().slice(-1)[0]).toMatchObject({ role: "assistant", text: "", interrupted: true, interruptedBy: "author" }));
    expect(screen.queryByTestId("stop-request")).toBeNull();
    expect(within(log()).getByTestId("interrupted-chip")).toHaveAccessibleName(i18n.t("voice.interruptedEmptyLabel"));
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

// The microphone: push to talk is the default; a tap while the assistant works or speaks interrupts it and listens; hands-free listens by itself and is interrupted by the
// author's voice. The browser's devices are fakes (`helpers/fakeVoiceInput.ts`), the clock of the silence detector is run by hand, the transcription is a stub.

function useAiStt(mode?: "push" | "autoSend" | "handsFree", extra: Partial<AppSettings["speech"]> = {}) {
  const current = useSettingsStore.getState().settings;
  useSettingsStore.setState({
    settings: {
      ...current,
      aiIntegrations: current.aiIntegrations!.map((integration) => ({ ...integration, modelSpeechToText: "whisper-1" })),
      taskRouting: { ...current.taskRouting, stt: { primary: { integrationId: "fake", model: "whisper-1" }, fallbacks: [] } },
      speech: { ...current.speech, ...(mode ? { voice: { ...current.speech.voice, mode } } : {}), ...extra },
    } as unknown as AppSettings,
  });
}

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const advance = async (ms: number) => { await act(async () => { mic.advance(ms); await Promise.resolve(); await Promise.resolve(); }); };
const openVoice = async () => {
  fireEvent.click(screen.getByTitle(i18n.t("assistant.liveVoice")));
  await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
};
const sendButton = () => screen.getByRole("button", { name: i18n.t("voice.action.send") });

describe("the microphone of the voice dialogue through the real panel", () => {
  beforeEach(async () => {
    await setup("en");
    stubBrowserVoice();
    mic.reset();
    installFakeMic();
    stt.transcribe.mockReset();
  });

  it("push to talk is the default: tap to talk, tap to send; the recording is negotiated, echo-cancelled, transcribed by the router's route and sent as the turn", async () => {
    useAiStt();
    stt.transcribe.mockResolvedValue("What is this book about?");
    provider.turns = [{ spoken: "It is about a glass harbor town.", reply: "A long written answer.", calls: [] }];
    mount();
    await openVoice();
    expect(screen.getByTestId("voice-mode-chip")).toHaveTextContent(i18n.t("voice.settings.modeOptions.push"));

    fireEvent.click(talk());
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
    expect(mic.constraints).toEqual([{ audio: expect.objectContaining({ echoCancellation: true, noiseSuppression: true, autoGainControl: true }) }]);
    expect(mic.recorders[0].options?.mimeType).toBe("audio/webm;codecs=opus");
    expect(screen.getByText(i18n.t("voice.hint.send"))).toBeInTheDocument();
    await advance(3000);
    expect(stt.transcribe).not.toHaveBeenCalled();

    fireEvent.click(sendButton());
    await waitFor(() => expect(stt.transcribe).toHaveBeenCalledTimes(1));
    const [blob, , , candidate, , options] = stt.transcribe.mock.calls[0] as [Blob, unknown, unknown, number, unknown, { durationMs: number }];
    expect(blob.type).toBe("audio/webm;codecs=opus");
    expect(candidate).toBe(0);
    expect(options.durationMs).toBe(3000);
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("It is about a glass harbor town."));
    expect(provider.requests[0].user).toContain("What is this book about?");
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    expect(mic.streams).toHaveLength(1);
    expect(mic.streams[0].stopped).toBe(false);
  });

  it("the stream stays open between turns and is given back when the voice closes", async () => {
    useAiStt();
    stt.transcribe.mockResolvedValue("Hello there");
    provider.turns = [{ spoken: "Hi.", reply: "Hi.", calls: [] }, { spoken: "Again.", reply: "Again.", calls: [] }];
    mount();
    await openVoice();
    for (let round = 0; round < 2; round += 1) {
      fireEvent.click(talk());
      await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
      fireEvent.click(sendButton());
      await waitFor(() => expect(stt.transcribe).toHaveBeenCalledTimes(round + 1));
      await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    }
    expect(mic.constraints).toHaveLength(1);
    expect(mic.streams[0].stopped).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.backToChat") }));
    await waitFor(() => expect(mic.streams[0].stopped).toBe(true));
  });

  // CHANGED BY THE AUTHOR: a tap while the assistant works used to abort the model call and keep the partial text marked interrupted. Now it stops the SOUND and listens at once;
  // the request runs to completion, and what the author says is queued in the chat and sent when the request is complete.
  const talkOver = async (text: string) => {
    stt.transcribe.mockResolvedValueOnce(text);
    fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.interrupt") }));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
  };
  const sayFirst = async (text: string) => {
    stt.transcribe.mockResolvedValueOnce(text);
    fireEvent.click(talk());
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
    fireEvent.click(sendButton());
  };
  const queuedTexts = () => screen.queryAllByTestId("voice-queued").map((row) => row.querySelector("p")?.textContent);

  it("a tap while the model works stops the sound and listens in one gesture: the request keeps running, the new utterance is queued in the chat and sent when the answer is complete, with no interruption marker", async () => {
    useAiStt();
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ spoken: "It is about glass.", reply: "First written answer.", calls: [] }, { spoken: "The plot is a flood.", reply: "The harbor floods.", calls: [] }];
    mount();
    await openVoice();
    await sayFirst("What is in the harbor chapter?");
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.waiting")));
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    const recorders = mic.recorders.length;

    await talkOver("Never mind, summarise the plot.");
    expect(provider.requests[0].signal?.aborted).toBe(false);
    expect(mic.recorders.length).toBe(recorders + 1);
    expect(mic.constraints).toHaveLength(1);

    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Never mind, summarise the plot."]));
    const row = screen.getByTestId("voice-queued");
    expect(row).toHaveTextContent(i18n.t("voice.queue.waiting"));
    expect(screen.getByTestId("voice-queued-list")).toHaveAttribute("aria-live", "polite");
    expect(screen.getByTestId("voice-queued-cancel")).toHaveAccessibleName(i18n.t("voice.queue.cancelLabel", { text: "Never mind, summarise the plot." }));
    expect(provider.requests).toHaveLength(1);

    release();
    await waitFor(() => expect(provider.requests).toHaveLength(2));
    expect(provider.requests[1].user).toContain("Never mind, summarise the plot.");
    expect(provider.requests[1].system).not.toContain("deliberately interrupted");
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("The plot is a flood."));
    expect(utterances.map((entry) => entry.text)).not.toContain("It is about glass.");
    expect(messages().map((message) => `${message.role}:${message.text}`)).toEqual(["user:What is in the harbor chapter?", "assistant:First written answer.", "user:Never mind, summarise the plot.", "assistant:The harbor floods."]);
    expect(messages()[1]).toMatchObject({ audioStopped: true });
    expect(messages()[1]!.interrupted).toBeUndefined();
    expect(screen.queryByTestId("voice-queued")).toBeNull();
  });

  it("under StrictMode the queue still works once: one request after the other, never twice", async () => {
    useAiStt();
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ spoken: "One.", reply: "Answer one.", calls: [] }, { spoken: "Two.", reply: "Answer two.", calls: [] }];
    render(<StrictMode><MemoryRouter initialEntries={[`/app/books/${linked.book.id}`]}><AssistantPanel /></MemoryRouter></StrictMode>);
    await openVoice();
    await sayFirst("First question.");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await talkOver("Second question.");
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Second question."]));
    release();
    await waitFor(() => expect(messages().filter((message) => message.role === "assistant")).toHaveLength(2));
    await flush();
    expect(provider.requests).toHaveLength(2);
    expect(messages().filter((message) => message.role === "user").map((message) => message.text)).toEqual(["First question.", "Second question."]);
  });

  it("closing the panel with a message queued drops it: nothing is sent after the unmount", async () => {
    useAiStt();
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ spoken: "One.", reply: "Answer one.", calls: [] }, { spoken: "Two.", reply: "Answer two.", calls: [] }];
    const view = mount();
    await openVoice();
    await sayFirst("First question.");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await talkOver("Second question.");
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Second question."]));
    view.unmount();
    release();
    await flush();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(provider.requests).toHaveLength(1);
  });

  it("a tap while the answer streams: the written answer completes in full, the new request is sent after it", async () => {
    useAiStt();
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [
      { reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'Then I will tell you more.","reply":"Checking the harbor chapter, the first pa'], release: released, rest: ['ragraph is long.","calls":[]}'] },
      { spoken: "The Glass Harbor.", reply: "The Glass Harbor.", calls: [] },
    ];
    mount();
    await openVoice();
    await sayFirst("What is in the harbor chapter?");
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("I am checking the harbor chapter now."));
    await waitFor(() => expect(within(screen.getByTestId("voice-answer")).queryByText(/Checking the harbor chapter/)).not.toBeNull());

    await talkOver("Stop, tell me the title.");
    expect(provider.requests[0].signal?.aborted).toBe(false);
    expect(synthesis.cancel).toHaveBeenCalled();
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Stop, tell me the title."]));
    expect(provider.requests).toHaveLength(1);

    release();
    await waitFor(() => expect(provider.requests).toHaveLength(2));
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("The Glass Harbor."));
    expect(messages()[1]!.text).toContain("the first paragraph is long.");
    expect(messages()[1]!.interrupted).toBeUndefined();
    expect(provider.requests[1].user).toContain("Stop, tell me the title.");
    expect(provider.requests[1].system).not.toContain("deliberately interrupted");
  });

  it("the Stop speaking button only stops the sound: silence, the request goes on, no recording started", async () => {
    useAiStt();
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'More.","reply":"Checking the harbor chapter, the first pa'], release: released, rest: ['ragraph is long.","calls":[]}'] }];
    mount();
    await openVoice();
    await sayFirst("What is in the harbor chapter?");
    await waitFor(() => expect(utterances.length).toBeGreaterThan(0));
    const recorders = mic.recorders.length;

    fireEvent.click(stopOnly());
    expect(provider.requests[0].signal?.aborted).toBe(false);
    expect(mic.recorders.length).toBe(recorders);
    release();
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("the first paragraph is long."));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    expect(screen.queryByTestId("voice-interrupted")).toBeNull();
  });

  it("the queued message is sent after a request that FAILED (every attempt of the router refused), and the failure stays in the chat", async () => {
    useAiStt();
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    // The first request is tried with the tool call and then in plain text (two attempts, both refused); the queued one is answered at once.
    provider.turns = [{ reply: "", fail: 401 }, { reply: "", fail: 401 }, { spoken: "The Glass Harbor.", reply: "The Glass Harbor.", calls: [] }];
    mount();
    await openVoice();
    await sayFirst("What is in the harbor chapter?");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await talkOver("The title, please.");
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["The title, please."]));

    release();
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("The Glass Harbor."));
    expect(provider.requests[provider.requests.length - 1].user).toContain("The title, please.");
    const answers = messages().filter((message) => message.role === "assistant").map((message) => message.text);
    expect(answers).toHaveLength(2);
    expect(answers[0]).not.toBe("The Glass Harbor.");
    expect(answers[1]).toBe("The Glass Harbor.");
  });

  it("Stop the request with a message queued: the partial text is marked interrupted and the queued message is sent next, carrying the marker", async () => {
    useAiStt();
    provider.turns = [
      { reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'More.","reply":"Checking the harbor chapter, the first pa'] },
      { spoken: "The Glass Harbor.", reply: "The Glass Harbor.", calls: [] },
    ];
    mount();
    await openVoice();
    await sayFirst("What is in the harbor chapter?");
    await waitFor(() => expect(utterances.length).toBeGreaterThan(0));
    await talkOver("Stop, tell me the title.");
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Stop, tell me the title."]));

    fireEvent.click(screen.getByTestId("stop-request"));
    await waitFor(() => expect(provider.requests[0].signal?.aborted).toBe(true));
    await waitFor(() => expect(provider.requests).toHaveLength(2));
    expect(messages()[1]).toMatchObject({ interrupted: true, interruptedBy: "author" });
    expect(provider.requests[1].user).toContain("Stop, tell me the title.");
    expect(provider.requests[1].system).toContain("The author deliberately interrupted your previous answer; it was cut at: «Checking the harbor chapter, the first pa»");
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("The Glass Harbor."));
    expect(screen.queryByTestId("voice-queued")).toBeNull();
  });

  it("a queued message can be cancelled with its small control: it is never sent, and the cancel is announced", async () => {
    useAiStt();
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ spoken: "It is about glass.", reply: "First written answer.", calls: [] }];
    mount();
    await openVoice();
    await sayFirst("What is in the harbor chapter?");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await talkOver("Never mind.");
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Never mind."]));
    expect(screen.getByTestId("voice-queued-cancel").className).toContain("min-h-11");

    fireEvent.click(screen.getByTestId("voice-queued-cancel"));
    expect(screen.queryByTestId("voice-queued")).toBeNull();
    expect(document.querySelector('[role="status"][aria-live="polite"].sr-only')).toHaveTextContent(i18n.t("voice.queue.cancelled"));
    release();
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("First written answer."));
    await flush();
    expect(provider.requests).toHaveLength(1);
  });

  it("the queue keeps order and holds two: a third utterance is not taken, the author is told to wait, and nothing is transcribed for it", async () => {
    useAiStt();
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ spoken: "One.", reply: "Answer one.", calls: [] }, { spoken: "Two.", reply: "Answer two.", calls: [] }, { spoken: "Three.", reply: "Answer three.", calls: [] }];
    mount();
    await openVoice();
    await sayFirst("First question.");
    await waitFor(() => expect(provider.requests).toHaveLength(1));
    await talkOver("Second question.");
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Second question."]));
    await talkOver("Third question.");
    fireEvent.click(sendButton());
    await waitFor(() => expect(queuedTexts()).toEqual(["Second question.", "Third question."]));

    stt.transcribe.mockResolvedValueOnce("Fourth question.");
    fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.interrupt") }));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
    fireEvent.click(sendButton());
    await waitFor(() => expect(toasts.map((toast) => toast.title)).toContain(i18n.t("voice.queue.fullTitle")));
    expect(stt.transcribe).toHaveBeenCalledTimes(3);
    expect(queuedTexts()).toEqual(["Second question.", "Third question."]);

    release();
    await waitFor(() => expect(provider.requests).toHaveLength(3));
    await waitFor(() => expect(messages().filter((message) => message.role === "assistant")).toHaveLength(3));
    expect(messages().filter((message) => message.role === "user").map((message) => message.text)).toEqual(["First question.", "Second question.", "Third question."]);
    expect(provider.requests[1].user).toContain("Second question.");
    expect(provider.requests[2].user).toContain("Third question.");
  });

  it("auto-send: tap to talk, the silence after the speech sends it", async () => {
    useAiStt("autoSend");
    stt.transcribe.mockResolvedValue("What is this book about?");
    provider.turns = [{ spoken: "A glass harbor.", reply: "A glass harbor.", calls: [] }];
    mount();
    await openVoice();
    fireEvent.click(talk());
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
    mic.level = 0.002;
    await advance(300);
    mic.level = 0.2;
    await advance(600);
    expect(stt.transcribe).not.toHaveBeenCalled();
    mic.level = 0.002;
    await advance(1000);
    await waitFor(() => expect(stt.transcribe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("A glass harbor."));
  });

  // CHANGED BY THE AUTHOR: the author's voice over the answer used to abort the model call. Now it stops the sound; the utterance is recorded to its end, transcribed, queued and
  // sent when the request is complete.
  it("hands-free: the author's voice over the answer stops the sound, not the request; the utterance is queued and sent when the written answer is complete", async () => {
    useAiStt("handsFree");
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    stt.transcribe.mockResolvedValueOnce("What is in the harbor chapter?").mockResolvedValueOnce("Wait, the title only.");
    provider.turns = [
      { reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'More.","reply":"Checking the harbor chapter, the first pa'], release: released, rest: ['ragraph is long.","calls":[]}'] },
      { spoken: "The Glass Harbor.", reply: "The Glass Harbor.", calls: [] },
    ];
    mount();
    await openVoice();
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
    expect(screen.getByTestId("voice-mode-chip")).toHaveTextContent(i18n.t("voice.settings.modeOptions.handsFree"));
    expect(screen.getByTestId("voice-headphones")).toBeInTheDocument();
    expect(mic.constraints).toHaveLength(1);

    await advance(600);
    mic.level = 0.2;
    await advance(500);
    mic.level = 0.002;
    await advance(1200);
    await waitFor(() => expect(stt.transcribe).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("I am checking the harbor chapter now."));
    await waitFor(() => expect(within(screen.getByTestId("voice-answer")).queryByText(/Checking the harbor chapter/)).not.toBeNull());

    // The author speaks over the answer: first a suspected onset (the voice is ducked), then confirmed: the sound stops.
    await advance(600);
    mic.level = 0.5;
    await advance(1000);
    await waitFor(() => expect(synthesis.cancel).toHaveBeenCalled());
    expect(provider.requests[0].signal?.aborted).toBe(false);
    expect(messages().some((message) => message.interrupted)).toBe(false);
    // The utterance goes on to its end (the speech end), then it is transcribed and queued: the request is still running.
    mic.level = 0.002;
    await advance(1200);
    await waitFor(() => expect(stt.transcribe).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(queuedTexts()).toEqual(["Wait, the title only."]));
    expect(provider.requests).toHaveLength(1);

    release();
    await waitFor(() => expect(provider.requests).toHaveLength(2));
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("The Glass Harbor."));
    expect(messages()[1]!.text).toContain("the first paragraph is long.");
    expect(provider.requests[1].user).toContain("Wait, the title only.");
    expect(provider.requests[1].system).not.toContain("deliberately interrupted");
    expect(mic.constraints).toHaveLength(1);
  });

  it("hands-free: when the request completes while the author is still talking, the message waits for the end of the utterance, then goes out", async () => {
    useAiStt("handsFree");
    let release!: () => void;
    const released = new Promise<void>((resolve) => { release = resolve; });
    stt.transcribe.mockResolvedValueOnce("What is in the harbor chapter?").mockResolvedValueOnce("Wait, the title only.");
    provider.turns = [
      { reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'More.","reply":"Checking the harbor chapter, the first pa'], release: released, rest: ['ragraph is long.","calls":[]}'] },
      { spoken: "The Glass Harbor.", reply: "The Glass Harbor.", calls: [] },
    ];
    mount();
    await openVoice();
    await advance(600);
    mic.level = 0.2;
    await advance(500);
    mic.level = 0.002;
    await advance(1200);
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("I am checking the harbor chapter now."));
    await advance(600);
    mic.level = 0.5;
    await advance(1000);
    await waitFor(() => expect(synthesis.cancel).toHaveBeenCalled());

    // Still talking when the answer completes: nothing is sent yet.
    release();
    await waitFor(() => expect(messages().slice(-1)[0]?.text ?? "").toContain("the first paragraph is long."));
    await advance(300);
    expect(provider.requests).toHaveLength(1);
    expect(stt.transcribe).toHaveBeenCalledTimes(1);

    mic.level = 0.002;
    await advance(1200);
    await waitFor(() => expect(provider.requests).toHaveLength(2));
    expect(provider.requests[1].user).toContain("Wait, the title only.");
  });

  it("a noise too short to be speech does not interrupt the answer in hands-free", async () => {
    useAiStt("handsFree");
    stt.transcribe.mockResolvedValueOnce("What is in the harbor chapter?");
    provider.turns = [{ reply: "", stall: ['{"spoken":"I am checking the harbor chapter now. ', 'More.","reply":"Checking the harbor chapter, the first pa'] }];
    mount();
    await openVoice();
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
    await advance(600);
    mic.level = 0.2;
    await advance(500);
    mic.level = 0.002;
    await advance(1200);
    await waitFor(() => expect(utterances.map((entry) => entry.text)).toContain("I am checking the harbor chapter now."));

    await advance(600);
    mic.level = 0.6;
    await advance(150);
    mic.level = 0.002;
    await advance(800);
    expect(provider.requests[0].signal?.aborted).toBe(false);
    expect(messages().some((message) => message.interrupted)).toBe(false);
  });

  it("hands-free is not offered with the browser's recognition: the mode falls back to auto-send and the panel says why", async () => {
    useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, speech: { ...useSettingsStore.getState().settings.speech, voice: { mode: "handsFree" } } } as AppSettings });
    mount();
    await openVoice();
    expect(screen.getByTestId("voice-mode-chip")).toHaveTextContent(i18n.t("voice.settings.modeOptions.autoSend"));
    expect(screen.getByTestId("voice-needs-ai-stt")).toHaveTextContent(i18n.t("voice.headphones.needsAiStt"));
    expect(mic.constraints).toHaveLength(0);
  });

  it("a blocked microphone is explained inline, with how to allow it, not with a toast of the error", async () => {
    useAiStt();
    mic.deny = "NotAllowedError";
    mount();
    await openVoice();
    fireEvent.click(talk());
    const issue = await screen.findByTestId("voice-mic-issue");
    expect(issue).toHaveAttribute("role", "alert");
    expect(issue).toHaveTextContent(i18n.t("voice.mic.denied"));
    expect(issue).toHaveTextContent(i18n.t("voice.mic.deniedHelp"));
    expect(toasts).toHaveLength(0);
    expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady"));
    mic.deny = null;
    fireEvent.click(talk());
    await waitFor(() => expect(screen.queryByTestId("voice-mic-issue")).toBeNull());
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
  });

  it("no microphone at all is said in its own words", async () => {
    useAiStt();
    mic.deny = "NotFoundError";
    mount();
    await openVoice();
    fireEvent.click(talk());
    const issue = await screen.findByTestId("voice-mic-issue");
    expect(issue).toHaveTextContent(i18n.t("voice.mic.unavailable"));
    expect(issue).toHaveTextContent(i18n.t("voice.mic.unavailableHelp"));
  });

  it("where the voice goes is told once, with the providers of the routes named, and not again after «Understood»", async () => {
    useAiStt();
    mount();
    await openVoice();
    const note = screen.getByTestId("voice-privacy");
    expect(note).toHaveTextContent("Fake");
    fireEvent.click(within(note).getByRole("button", { name: i18n.t("voice.privacy.accept") }));
    await waitFor(() => expect(screen.queryByTestId("voice-privacy")).toBeNull());
    expect(useSettingsStore.getState().settings.speech.voice?.privacyAccepted).toBe(true);
  });

  it("the buttons are named and big enough, the animations stop with reduced motion, and the written answer is on screen", async () => {
    useAiStt();
    provider.turns = [{ spoken: "A glass harbor.", reply: "The written answer is **here**.", calls: [] }];
    stt.transcribe.mockResolvedValue("What is this book about?");
    mount();
    await openVoice();
    for (const button of screen.getAllByRole("button")) expect(button).toHaveAccessibleName();
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelectorAll(".animate-ping:not(.motion-reduce\\:animate-none), .animate-pulse:not(.motion-reduce\\:animate-none)")).toHaveLength(0);
    for (const control of [talk(), screen.getByRole("button", { name: i18n.t("assistant.backToChat") }), screen.getByRole("button", { name: i18n.t("assistant.close") })]) {
      expect(control.className).toMatch(/\b(min-h-11|h-24)\b/);
    }
    fireEvent.click(talk());
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
    fireEvent.click(sendButton());
    await waitFor(() => expect(within(screen.getByTestId("voice-answer")).queryByText("here")).not.toBeNull());
    expect(screen.getByTestId("voice-answer")).toHaveAccessibleName(i18n.t("voice.answerLabel"));
  });
});
