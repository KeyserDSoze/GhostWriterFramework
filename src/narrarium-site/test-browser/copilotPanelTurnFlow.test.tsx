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

// The turn of the Copilot through the real panel, the real service and the real AI router, on a book whose working copy is on this device, with a fake OpenAI-compatible
// provider behind: the author sends, the chat thinks, answers; stops; is told of an error; starts from the empty state; opens, starts and deletes chats. Nothing here depends
// on a timer: every wait is for what the screen shows.

type Turn = { reply: string; calls?: Array<{ tool: string; args?: unknown }> } | { status: number };
const provider = {
  turns: [] as Turn[],
  requests: [] as Array<{ tool?: string; system: string; user: string }>,
  /** When set, the next request waits here until the test lets it go (or the signal of the request aborts it). */
  gate: null as null | Promise<void>,
};

function stubProvider(): void {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> };
    const text = (content: unknown) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "");
    const tool = body.tools?.[0]?.function.name;
    provider.requests.push({ tool, system: text(body.messages.find((message) => message.role === "system")?.content), user: text([...body.messages].reverse().find((message) => message.role === "user")?.content) });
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
    if ("status" in turn) return new Response(JSON.stringify({ error: { message: "Bad request from the provider", type: "invalid_request_error" } }), { status: turn.status, headers: { "content-type": "application/json" } });
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: tool, arguments: JSON.stringify({ reply: turn.reply, calls: turn.calls ?? [] }) } }] }
      : { role: "assistant", content: turn.reply };
    return new Response(JSON.stringify({ id: "x", object: "chat.completion", model: "fake-model", usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }, choices: [{ index: 0, finish_reason: tool ? "tool_calls" : "stop", message }] }), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

function settingsFor(book: LocalFirstBook, language: "en" | "it"): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language },
    books: [book.book],
    aiIntegrations: [{ id: "fake", name: "Fake", provider: "openai", endpoint: "https://fake.test/v1", apiKey: "sk-fake-0123456789abcdef", streamMode: "off", chatModels: [{ id: "fake-model", name: "fake-model", capabilities: ["default", "copilot"], supportsToolCalls: true }] }],
    taskRouting: { copilot: { primary: { integrationId: "fake", model: "fake-model" }, fallbacks: [] } },
  } as AppSettings;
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

describe.each([["en"], ["it"]] as const)("the turn of the Copilot through the real panel and service, in %s", (language) => {
  beforeEach(async () => { await setup(language); });

  it("shows the thinking line while the model has not answered, then the answer, and gives the composer back empty", async () => {
    let release!: () => void;
    provider.gate = new Promise<void>((resolve) => { release = resolve; });
    provider.turns = [{ reply: "It is about a harbor town built on glass.", calls: [] }];
    mount();

    await send("What is this book about?");

    await waitFor(() => expect(thinking()).toHaveLength(1));
    expect(thinking()[0].closest('[role="status"]')).not.toBeNull();
    expect(log()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: i18n.t("assistant.send") }), "no second request while one runs").toBeDisabled();
    await waitFor(async () => expect(await composer()).toHaveValue(""));
    expect(messages().map((message) => [message.role, message.text])).toEqual([["user", "What is this book about?"]]);

    release();

    await shown("It is about a harbor town built on glass.");
    await waitFor(() => expect(thinking()).toEqual([]));
    expect(log()).toHaveAttribute("aria-busy", "false");
    expect(messages().map((message) => [message.role, message.text])).toEqual([["user", "What is this book about?"], ["assistant", "It is about a harbor town built on glass."]]);
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0].tool).toBe("copilot_turn");
    expect(provider.requests[0].user).toContain("A harbor town built on glass.");
    expect(toasts).toEqual([]);
  }, 60_000);

  it("sends the earlier turns of the chat with the next request", async () => {
    provider.turns = [{ reply: "First answer.", calls: [] }, { reply: "Second answer.", calls: [] }];
    mount();
    await send("First question");
    await shown("First answer.");
    await send("Second question");
    await shown("Second answer.");
    expect(messages().map((message) => message.text)).toEqual(["First question", "First answer.", "Second question", "Second answer."]);
    expect(provider.requests[1].user).toContain("First question");
    expect(provider.requests[1].user).toContain("First answer.");
  }, 60_000);

  it("a tool of the catalogue the model calls runs, and its action shows as a button of the answer", async () => {
    provider.turns = [{ reply: "Opening the reader.", calls: [{ tool: "open-reader" }] }];
    mount();
    await send("Show me the book as a reader sees it");
    await waitFor(() => expect(messages()[messages().length - 1]?.action).toMatchObject({ kind: "navigate", to: `/app/books/${linked.book.id}/reader` }));
  }, 60_000);

  it("stops with New chat while the model is still answering: the thinking line goes, a late answer never reaches the chat, and no error is shown", async () => {
    provider.gate = new Promise<void>(() => undefined);
    provider.turns = [{ reply: "A late answer.", calls: [] }];
    mount();
    await send("What is this book about?");
    await waitFor(() => expect(thinking()).toHaveLength(1));
    const sessionBefore = useAssistantStore.getState().currentSession!.id;

    fireEvent.click(screen.getAllByRole("button", { name: i18n.t("assistant.newChat") })[0]);

    await waitFor(() => expect(useAssistantStore.getState().currentSession?.id).not.toBe(sessionBefore));
    await waitFor(() => expect(thinking()).toEqual([]));
    expect(messages()).toEqual([]);
    expect(screen.queryByText("A late answer.")).toBeNull();
    expect(toasts.filter((toast) => toast.variant === "destructive")).toEqual([]);
    fireEvent.change(await composer(), { target: { value: "Again" } });
    expect(screen.getByRole("button", { name: i18n.t("assistant.send") })).toBeEnabled();
  }, 60_000);

  it("says a failure of the provider in the chat itself, as an assistant message, and the author can ask again", async () => {
    provider.turns = [{ status: 400 }, { status: 400 }, { status: 400 }];
    mount();

    await send("What is this book about?");

    await waitFor(() => expect(messages()).toHaveLength(2));
    const failure = messages()[1];
    expect(failure.role).toBe("assistant");
    expect(failure.text).toMatch(/Bad request from the provider/);
    await shown(/Bad request from the provider/);
    await waitFor(() => expect(screen.getByRole("button", { name: i18n.t("assistant.send") })).toBeDisabled());
    expect(log()).toHaveAttribute("aria-busy", "false");

    provider.turns = [{ reply: "Now it works.", calls: [] }];
    await send("What is this book about?");
    await shown("Now it works.");
    expect(messages().map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant"]);
  }, 60_000);

  it("falls to the keyword rules when the model gives nothing at all: a request it can read is still run", async () => {
    provider.turns = [{ reply: "", calls: [] }];
    mount();
    await send("open reader");
    await waitFor(() => expect(messages()[messages().length - 1]?.action).toMatchObject({ kind: "navigate", to: `/app/books/${linked.book.id}/reader` }));
  }, 60_000);
});

describe.each([["en"], ["it"]] as const)("the empty state of the chat, in %s", (language) => {
  beforeEach(async () => { await setup(language); });

  it("names the page and offers starters: a starter fills the composer and sends nothing", async () => {
    mount();
    const empty = await waitFor(() => { const element = document.querySelector<HTMLElement>("[data-scope-empty]"); expect(element).not.toBeNull(); return element!; });
    expect(within(empty).getByRole("heading")).toBeInTheDocument();
    const starters = Array.from(empty.querySelectorAll<HTMLButtonElement>("[data-scope-starter]"));
    expect(starters.length).toBeGreaterThan(0);
    const definition = scopeForRoute(parseAppRoute(`/app/books/${linked.book.id}`))!.starters.find((starter) => starter.id === starters[0].dataset.scopeStarter)!;
    const prompt = i18n.t(definition.prompt);

    fireEvent.click(starters[0]);

    expect(await composer()).toHaveValue(prompt);
    expect(provider.requests).toEqual([]);
    expect(messages()).toEqual([]);
    expect(document.activeElement).toBe(await composer());
  });

  it("«What can I do here?» is answered at once with no model, from the scope of the page, and the empty state goes away", async () => {
    mount();
    const ask = await waitFor(() => { const element = document.querySelector<HTMLButtonElement>("[data-scope-ask]"); expect(element).not.toBeNull(); return element!; });
    expect(ask).toHaveTextContent(i18n.t("copilotScopes.empty.ask"));

    fireEvent.click(ask);

    await waitFor(() => expect(messages().map((message) => message.role)).toEqual(["user", "assistant"]));
    expect(provider.requests, "answered without a model").toEqual([]);
    expect(document.querySelector("[data-scope-empty]")).toBeNull();
  }, 60_000);

  it("the ⓘ of the header opens what the Copilot can do here, an example fills the composer without sending, and Escape closes it", async () => {
    const scope = scopeForRoute(parseAppRoute(`/app/books/${linked.book.id}`))!;
    mount();
    const info = await screen.findByRole("button", { name: i18n.t("copilotScopes.info.label", { page: i18n.t(scope.title) }) });
    expect(info).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(info);
    const popover = await screen.findByRole("dialog", { name: i18n.t(scope.title) });
    expect(info).toHaveAttribute("aria-expanded", "true");
    expect(popover.querySelectorAll("[data-capability]").length).toBeGreaterThan(0);

    const example = popover.querySelector<HTMLButtonElement>("[data-scope-try]")!;
    const text = example.textContent!.replace(/^«|»$/g, "");
    fireEvent.click(example);
    expect(await composer()).toHaveValue(text);
    expect(provider.requests).toEqual([]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: i18n.t(scope.title) })).toBeNull());

    fireEvent.click(info);
    await screen.findByRole("dialog", { name: i18n.t(scope.title) });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: i18n.t(scope.title) })).toBeNull());
  });
});

/** Opens the History tab. The panel can be drawn again right after it mounts (the tab found first is then a detached node and the click goes nowhere), so each attempt reads the tab on screen now. */
async function openHistory(): Promise<void> {
  await waitFor(() => {
    const tab = screen.getByRole("tab", { name: i18n.t("assistant.tabHistory") });
    if (tab.getAttribute("data-state") !== "active") {
      fireEvent.mouseDown(tab, { button: 0 });
      fireEvent.click(tab);
    }
    expect(screen.getByRole("tab", { name: i18n.t("assistant.tabHistory") })).toHaveAttribute("data-state", "active");
  });
}

describe("the history of the chats", () => {
  beforeEach(async () => { await setup("en"); });

  it("lists the saved chats, opens one in the chat, and deletes one after the author confirms", async () => {
    const saved = { ...createEmptyAssistantSession("Saved chat"), id: "saved-session", fileId: "saved-file", revision: "r1" };
    saved.messages = [{ id: "m1", role: "user", text: "An earlier question" }, { id: "m2", role: "assistant", text: "An earlier answer" }];
    chats.metas = [{ id: saved.id, fileId: saved.id, revision: saved.revision, title: saved.title, contextTitle: saved.contextTitle, updatedAt: saved.updatedAt }];
    chats.saved.set(saved.id, saved);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mount();

    await openHistory();
    // The list is drawn again while the sessions load: click the row that is on screen now, until the chat opens.
    await waitFor(() => {
      if (useAssistantStore.getState().currentSession?.id !== "saved-session") fireEvent.click(screen.getByText("Saved chat"));
      expect(useAssistantStore.getState().currentSession?.id).toBe("saved-session");
    });

    await shown("An earlier answer");
    expect(useAssistantStore.getState().currentSession?.id).toBe("saved-session");

    await openHistory();
    const deletes = await screen.findAllByRole("button", { name: /^Delete / });
    fireEvent.click(deletes[0]);
    await waitFor(() => expect(chats.removed).toHaveLength(1));
    expect(window.confirm).toHaveBeenCalled();
  }, 60_000);

  it("says there is nothing yet when no chat is saved, and «New chat» starts an empty one", async () => {
    mount();
    await openHistory();
    // The list is drawn again while the sessions load (the first element found can be gone a moment later): wait for the loaded state, then read what is on screen.
    await waitFor(() => {
      expect(screen.queryByText(i18n.t("assistant.loadingChats"))).toBeNull();
      expect(screen.getByText(i18n.t("assistant.noSavedChats"))).toBeInTheDocument();
    });

    const before = useAssistantStore.getState().currentSession!.id;
    fireEvent.click(screen.getAllByRole("button", { name: i18n.t("assistant.newChat") })[0]);
    await waitFor(() => expect(useAssistantStore.getState().currentSession?.id).not.toBe(before));
    expect(await screen.findByRole("tab", { name: i18n.t("assistant.tabChat") })).toHaveAttribute("data-state", "active");
  });
});

describe.each([["en"], ["it"]] as const)("the attachments chip, in %s", (language) => {
  beforeEach(async () => { await setup(language); });

  it("shows each attachment as a chip with its name and a Remove button that names the file, and Remove takes it out of the chat", async () => {
    const session = createEmptyAssistantSession("Book");
    session.attachments = [
      { id: "a1", name: "notes.md", mimeType: "text/markdown", kind: "text", textContent: "Notes", sizeBytes: 5 },
      { id: "a2", name: "map.txt", mimeType: "text/plain", kind: "text", textContent: "A map", sizeBytes: 5, truncated: true },
    ];
    useAssistantStore.setState({ currentSession: session });
    mount();

    expect(await screen.findByText("notes.md")).toBeInTheDocument();
    expect(screen.getByText(/map\.txt \(truncated\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.removeAttachment", { name: "notes.md" }) }));

    await waitFor(() => expect(useAssistantStore.getState().currentSession?.attachments.map((attachment) => attachment.id)).toEqual(["a2"]));
    expect(screen.queryByText("notes.md")).toBeNull();
    expect(screen.getByRole("button", { name: i18n.t("assistant.removeAttachment", { name: "map.txt" }) })).toBeInTheDocument();
  });

  it("marks a text set apart as material, which is not a file of the limits", async () => {
    const session = createEmptyAssistantSession("Book");
    session.attachments = [{ id: "m", name: "Pasted text", mimeType: "text/plain", kind: "text", textContent: "A long pasted text", sizeBytes: 18, material: true }];
    useAssistantStore.setState({ currentSession: session });
    mount();
    const chip = (await screen.findByText("Pasted text")).closest("[data-attachment-material]");
    expect(chip).not.toBeNull();
    expect(within(chip as HTMLElement).getByLabelText(i18n.t("pageCopilot.material.chip"))).toBeInTheDocument();
  });
});

describe("the mode toggle on a Planning page", () => {
  it("is shown on Planning with Brainstorm and Copilot as a radio group, and is not on a page that is not Planning", async () => {
    await setup("en");
    mount(`/app/books/${linked.book.id}/planning`);
    const group = await screen.findByRole("radiogroup", { name: i18n.t("copilotScopes.mode.toggle.label") });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("data-mode-option"))).toEqual(["brainstorm", "copilot"]);
    expect(radios.filter((radio) => radio.getAttribute("aria-checked") === "true")).toHaveLength(1);
    cleanup();
    mount(`/app/books/${linked.book.id}`);
    await screen.findByRole("textbox");
    expect(screen.queryByRole("radiogroup", { name: i18n.t("copilotScopes.mode.toggle.label") })).toBeNull();
  });

  it("the Copilot radio is the plain Copilot: the panel says its mode is the Copilot's", async () => {
    await setup("en");
    act(() => useAssistantStore.setState({ planningMode: "copilot", planningModes: { [linked.book.id]: "copilot" } }));
    mount(`/app/books/${linked.book.id}/planning`);
    const group = await screen.findByRole("radiogroup", { name: i18n.t("copilotScopes.mode.toggle.label") });
    expect(within(group).getByRole("radio", { name: i18n.t("copilotScopes.mode.toggle.copilot") })).toHaveAttribute("aria-checked", "true");
    expect(document.querySelector('[data-assistant-mode="copilot"]')).not.toBeNull();
  });
});
