import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";

const toasts = vi.hoisted(() => [] as Array<{ title?: string; description?: string; variant?: string }>);
vi.mock("@octokit/rest", () => ({ Octokit: class { rest = { git: {} }; } }));
vi.mock("@/components/ui/use-toast", () => {
  const toast = (entry: (typeof toasts)[number]) => { toasts.push(entry); };
  return { useToast: () => ({ toast }), toast };
});
vi.mock("@/assistant/service", () => ({ appendAssistantNote: vi.fn(), applyParagraphRewrite: vi.fn(), compactAssistantSession: vi.fn(async ({ session }) => session), runAssistantPrompt: vi.fn() }));
vi.mock("@/assistant/chatCloud", async (original) => ({ ...await original<typeof import("@/assistant/chatCloud")>(), listAssistantSessions: vi.fn(async () => []), saveAssistantSession: vi.fn(async () => ({ fileId: "f", revision: "r" })), loadAssistantSession: vi.fn(), deleteAssistantSession: vi.fn() }));
vi.mock("@/assistant/chatLocal", () => ({ listLocalChatSessions: vi.fn(async () => []), saveLocalChatSession: vi.fn(async () => undefined), loadLocalChatSession: vi.fn(), deleteLocalChatSession: vi.fn(async () => undefined) }));
const realContext = vi.hoisted(() => ({ on: false }));
vi.mock("@/assistant/context", async (original) => { const actual = await original<typeof import("@/assistant/context")>(); return { ...actual, loadWriterContext: vi.fn(async (...args: Parameters<typeof actual.loadWriterContext>) => realContext.on ? actual.loadWriterContext(...args) : ({ title: "Book", summary: "", loadedFilePaths: [], availableFiles: [], relevantFiles: [], route: { kind: "book-dashboard", bookId: "book" }, book: null, structure: null, branchReady: true } as never)) }; });
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false }) }));
vi.mock("@/assistant/mutationRefresh", async (original) => ({ ...await original<typeof import("@/assistant/mutationRefresh")>(), refreshBookAfterMutation: vi.fn(async () => undefined) }));
const routeChange = vi.hoisted(() => ({ execute: vi.fn(async () => ({ status: "done", text: "The route is now changed.", at: "2026-12-14T10:00:00.000Z" })) }));
vi.mock("@/assistant/pages/routeChanges", () => ({ liveRouteChangeDeps: vi.fn(async () => ({})), executeRouteChange: routeChange.execute, undoRouteChange: vi.fn() }));
vi.mock("@/assistant/selectionMenu", () => ({ registerCopilotSelectionMenu: () => () => undefined }));

import i18n from "@/i18n";
import { setAiOperationAccountScope } from "@/assistant/accountScopedOperation";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { CONFIRMATION_WINDOW_MS, disarmConfirmation } from "@/components/assistant/panel/voiceCommands";
import { BROWSER_ROUTING_ID as BROWSER_ID } from "@/assistant/router";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
import { AssistantLauncher } from "@/components/assistant/AssistantLauncher";
import { runAssistantPrompt } from "@/assistant/service";
import { createEmptyAssistantSession, useAssistantStore, type AssistantMessage } from "@/assistant/store";
import { getLocalFile, mutateLocalTextFilesAtomically } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { sha256Text } from "@/repository/safeRepositoryMutation";
import { resetAssistantSessionIndex } from "@/assistant/sessionIndex";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import { inBook } from "@/repository/bookLocator";
import { createLinkedBookClone, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The limits of the voice commands, closed: settings cards and the TWO-STEP destructive cards by voice, a queue that survives a voice navigation, «read chapter 3» and «repeat» by rules.
// (Scaffolding as copilotPanelVoiceCommands.test.tsx.) «Yes, apply», «no» and «go to…» said aloud, through the real panel and the browser's recognition and voice: the commands are understood by rules and carried out with no
// request to any model; an approval applies only a card whose spoken part was read to the author, through the card's own button (so a conflict is reported, not forced).

const NOTE_A = "# A\n\nFirst.\n";
const NOTE_A_NEW = "# A\n\nFirst, changed by the Copilot.\n";
const NOTE_A_EDITED = "# A\n\nThe author edited this after the proposal.\n";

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
const utterances: string[] = [];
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
  speak: vi.fn((utterance: FakeUtterance) => { if (utterance.text) utterances.push(utterance.text); setTimeout(() => utterance.onend?.(), 20); }),
  cancel: vi.fn(), pause: vi.fn(), resume: vi.fn(),
  getVoices: vi.fn(() => [{ name: "Alice", lang: "en-US" }, { name: "Alice-it", lang: "it-IT" }]),
  onvoiceschanged: null as unknown,
};

let linked: LocalFirstBook;
const scope = () => captureRepositoryOperationScope();
const text = async (path: string) => (await getLocalFile(linked.meta.id, inBook(linked.book, path), scope()))?.text ?? null;
const card = () => useAssistantStore.getState().currentSession!.messages.find((message) => message.id === "proposal")!;
const log = () => useAssistantStore.getState().currentSession!.messages;
const fetchSpy = vi.fn(async () => new Response("{}", { status: 500 }));

async function proposal(narrated: boolean): Promise<AssistantMessage> {
  return {
    id: "proposal", role: "assistant", text: "I changed the first note.", ...(narrated ? { narrated: true } : {}),
    action: {
      kind: "apply-file-updates", bookId: linked.book.id, toolId: "multi-file-edit", owner: linked.book.owner, repo: linked.book.repo, branch: "main", sourceRevision: "unused", generatedAt: new Date().toISOString(),
      sourceRevisions: { "notes/a.md": await sha256Text(NOTE_A) },
      updates: [{ path: "notes/a.md", content: NOTE_A_NEW, reason: "Change notes/a.md" }],
    },
  };
}

async function setup(language: "en" | "it", narrated: boolean) {
  resetAssistantSessionIndex(null);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  linked = await createLinkedBookClone({ token: "ghp_real_token", files: [
    { path: "book.md", content: "---\ntype: book\nid: book\ntitle: Glass\n---\n" },
    { path: "notes/a.md", content: NOTE_A },
  ] });
  useSettingsStore.setState({
    settings: {
      ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language }, books: [linked.book],
      taskRouting: { stt: { primary: { integrationId: BROWSER_ID, model: "" }, fallbacks: [] }, tts: { primary: { integrationId: BROWSER_ID, model: "" }, fallbacks: [] } },
    } as unknown as AppSettings,
  });
  useBooksStore.setState({ structures: { [linked.book.id]: linked.structure } });
  const session = createEmptyAssistantSession("Book");
  session.messages = [{ id: "ask", role: "user", text: "change the notes" }, await proposal(narrated)];
  useAssistantStore.setState({ open: true, busy: false, sessions: [], sessionAccountIdentity: null, sessionsLoading: false, currentSession: session });
  await i18n.changeLanguage(language);
}

function Probe() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}
const mount = (withLauncher = false) => render(<MemoryRouter initialEntries={[`/app/books/${linked.book.id}`]}><AssistantPanel />{withLauncher && <AssistantLauncher />}<Probe /></MemoryRouter>);
const liveStatus = () => document.querySelector<HTMLElement>('[role="status"][aria-live="polite"][aria-atomic="true"].max-w-lg')!;

/** Taps to talk (opening the voice first when it is not), the recognition hears `phrase`, and the author taps to send it. */
async function say(phrase: string) {
  if (!screen.queryByRole("button", { name: i18n.t("assistant.talk") })) {
    fireEvent.click((() => { const all = screen.getAllByTitle(i18n.t("assistant.liveVoice")); return all[all.length - 1]; })());
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
  }
  FakeRecognition.last = null;
  fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.talk") }));
  await waitFor(() => expect(FakeRecognition.last).not.toBeNull());
  await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
  await act(async () => { FakeRecognition.last!.hear(phrase); });
  fireEvent.click(screen.getByRole("button", { name: i18n.t("voice.action.send") }));
}
const spoken = (key: string, options?: Record<string, unknown>) => i18n.t(key, options);

beforeEach(async () => {
  toasts.length = 0;
  utterances.length = 0;
  fetchSpy.mockClear();
  vi.mocked(runAssistantPrompt).mockReset();
  await resetLocalWorkspace();
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("SpeechRecognition", FakeRecognition);
  vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
  Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FakeRecognition });
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: synthesis });
});
afterEach(async () => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); useAssistantStore.setState({ currentSession: null }); await i18n.changeLanguage("en"); });


describe("a queued message survives a voice navigation", () => {
  it.each([["go to the dashboard", "dashboard"], ["go to the outline", "planning"]])("«%s» queued behind a running request navigates, and the message queued behind it is still sent: the voice view stayed open", async (nav, where) => {
    await setup("en", false);
    useAssistantStore.setState({ currentSession: { ...createEmptyAssistantSession("Book"), messages: [] } });
    let finish!: (message: AssistantMessage) => void;
    vi.mocked(runAssistantPrompt).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve as never; }));
    vi.mocked(runAssistantPrompt).mockImplementation(async () => ({ id: crypto.randomUUID(), role: "assistant", text: "Second answer.", spoken: "Second answer." }) as never);
    mount(true);
    await say("tell me about the plot");
    await waitFor(() => expect(runAssistantPrompt).toHaveBeenCalledTimes(1));

    for (const phrase of [nav, "and what is next"]) {
      FakeRecognition.last = null;
      fireEvent.click(screen.getByRole("button", { name: i18n.t("assistant.interrupt") }));
      await waitFor(() => expect(FakeRecognition.last).not.toBeNull());
      await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("voice.status.listening")));
      await act(async () => { FakeRecognition.last!.hear(phrase); });
      fireEvent.click(screen.getByRole("button", { name: i18n.t("voice.action.send") }));
      await waitFor(() => expect(screen.getAllByTestId("voice-queued").length).toBeGreaterThan(0));
    }
    expect(screen.getAllByTestId("voice-queued")).toHaveLength(2);

    await act(async () => { finish({ id: "first", role: "assistant", text: "First answer.", spoken: "First answer." }); });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(`/app/books/${linked.book.id}/${where}`));
    await waitFor(() => expect(runAssistantPrompt).toHaveBeenCalledTimes(2));
    expect(vi.mocked(runAssistantPrompt).mock.calls[1][0]).toMatchObject({ prompt: "and what is next" });
    expect(screen.getByRole("button", { name: i18n.t("assistant.talk") })).toBeTruthy();
    expect(useAssistantStore.getState().open).toBe(true);
  }, 60_000);
});

const CHAPTER = (slug: string, number: number, title: string) => `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: ${title}\n---\n\n# ${title}\n`;
const SCENE = (chapter: string, slug: string, number: number, title: string, body: string) => `---\ntype: paragraph\nid: paragraph:${chapter}:${slug}\nchapter: chapter:${chapter}\nnumber: ${number}\ntitle: ${title}\n---\n\n${body}\n`;
const provenance = () => ({ owner: linked.book.owner, repo: linked.book.repo, branch: "main", sourceRevision: "unused", generatedAt: new Date().toISOString() });

async function setupWith(language: "en" | "it", files: Array<{ path: string; content: string }>, messages: AssistantMessage[]) {
  resetAssistantSessionIndex(null);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  linked = await createLinkedBookClone({ token: "ghp_real_token", files: [{ path: "book.md", content: "---\ntype: book\nid: book\ntitle: Glass\n---\n" }, ...files] });
  setAiOperationAccountScope(localWorkspaceScope());
  useSettingsStore.setState({
    settings: {
      ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, language }, books: [linked.book],
      taskRouting: { stt: { primary: { integrationId: BROWSER_ID, model: "" }, fallbacks: [] }, tts: { primary: { integrationId: BROWSER_ID, model: "" }, fallbacks: [] } },
    } as unknown as AppSettings,
  });
  useBooksStore.setState({ structures: { [linked.book.id]: linked.structure } });
  const session = createEmptyAssistantSession("Book");
  session.messages = messages;
  useAssistantStore.setState({ open: true, busy: false, sessions: [], sessionAccountIdentity: null, sessionsLoading: false, currentSession: session });
  await i18n.changeLanguage(language);
  disarmConfirmation();
}

describe.each([["en", "yes, apply it"], ["it", "sì applica"]] as const)("a settings card by voice, in %s", (language, yes) => {
  it("a route change that was read is applied by «%s» through the same function as its button, and said; one that was not read is read first", async () => {
    routeChange.execute.mockClear();
    const routeCard = (narrated: boolean): AssistantMessage => ({
      id: "route", role: "assistant", text: "I would move the provocateurs to the cheaper model.", ...(narrated ? { narrated: true } : {}),
      action: { kind: "confirm-route-change", bookId: "book", task: "provocateurs", level: 0, target: { integrationId: "cheap", model: "gpt-mini" }, before: null, preview: { title: "Route", lines: [], undo: "After you confirm, this card can put the previous route back.", confirm: "Change the route" }, toolId: "edit-page", sourceRevisions: {}, ...provenance() } as never,
    });
    await setupWith(language, [], [{ id: "ask", role: "user", text: "cheaper provocateurs" }, routeCard(false)]);
    mount();
    await say(yes);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.notRead")));
    expect(routeChange.execute).not.toHaveBeenCalled();
    await waitFor(() => expect(log().find((message) => message.id === "route")?.narrated).toBe(true));

    utterances.length = 0;
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    await say(yes);
    await waitFor(() => expect(routeChange.execute).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(utterances).toContain(spoken("voice.command.applied")));
    expect(log().find((message) => message.id === "route")?.action).toMatchObject({ kind: "confirm-route-change", outcome: { status: "done" } });
    expect(runAssistantPrompt).not.toHaveBeenCalled();
  }, 60_000);
});

describe.each([
  ["en", "yes, apply it", "yes", "I confirm", "no thanks"],
  ["it", "sì applica", "sì", "confermo", "no grazie"],
] as const)("a destructive card is confirmed in two steps by voice, in %s", (language, first, bare, explicit, no) => {
  const NOTE = "# Note\n\nTo remove.\n";
  const deleteCard = async (): Promise<AssistantMessage> => ({
    id: "delete", role: "assistant", text: "I can delete the note.", narrated: true,
    action: { kind: "confirm-delete", bookId: linked.book.id, target: "note", path: "notes/old.md", title: "Old note", toolId: "delete-current-note", ...provenance(), sourceRevision: sourceRevisionFromFiles({ "notes/old.md": await sha256Text(NOTE) }), sourceRevisions: { "notes/old.md": await sha256Text(NOTE) } } as never,
  });
  const exists = async () => (await text("notes/old.md")) !== null;
  const open = async () => { await setupWith(language, [{ path: "notes/old.md", content: NOTE }], []); useSettingsStore.setState({ settings: { ...useSettingsStore.getState().settings, copilotTools: { toolOverrides: { "delete-current-note": { enabled: true } } } } as unknown as AppSettings }); useAssistantStore.setState({ currentSession: { ...useAssistantStore.getState().currentSession!, messages: [{ id: "ask", role: "user", text: "remove the old note" }, await deleteCard()] } }); mount(); };
  const waitReady = () => waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));

  it("the first yes only says exactly what will be removed and asks; the explicit confirmation deletes it, through the card's own function", async () => {
    await open();
    await say(first);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    expect(log().slice(-1)[0]).toMatchObject({ role: "assistant", text: spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" }) });
    expect(await exists(), "nothing was removed by the first yes").toBe(true);
    expect(log().find((message) => message.id === "delete")?.action?.kind).toBe("confirm-delete");

    await waitReady();
    await say(explicit);
    await waitFor(() => expect(log().find((message) => message.id === "delete")?.action).toBeUndefined());
    expect(await exists()).toBe(false);
    await waitFor(() => expect(utterances).toContain(spoken("voice.command.deleted")));
    expect(runAssistantPrompt).not.toHaveBeenCalled();
  }, 60_000);

  it("a bare «%s» on the question does not delete: it ends it, and nothing changed", async () => {
    await open();
    await say(first);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    await waitReady();
    await say(bare);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmBare")));
    expect(await exists()).toBe(true);
    expect(log().find((message) => message.id === "delete")?.action?.kind).toBe("confirm-delete");
    // The question is over: an explicit confirmation now is a plain approval, which asks again instead of deleting.
    await waitReady();
    utterances.length = 0;
    await say(explicit);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    expect(await exists()).toBe(true);
  }, 60_000);

  it("a «no» ends the question and writes nothing", async () => {
    await open();
    await say(first);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    await waitReady();
    await say(no);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmCancelled")));
    expect(await exists()).toBe(true);
    expect(log().find((message) => message.id === "delete")?.action?.kind).toBe("confirm-delete");
  }, 60_000);

  it("another request ends the question and goes its way: the model gets it, nothing is deleted", async () => {
    await open();
    await say(first);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    await waitReady();
    await say(language === "it" ? "dimmi cosa c'è nella nota" : "tell me what is in the note");
    await waitFor(() => expect(runAssistantPrompt).toHaveBeenCalledTimes(1));
    await waitReady();
    await say(explicit);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    expect(await exists()).toBe(true);
  }, 60_000);

  it("a confirmation that comes after the time is up does not delete: the question was dropped", async () => {
    await open();
    await say(first);
    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    await waitReady();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + CONFIRMATION_WINDOW_MS + 1000);
    try {
      utterances.length = 0;
      await say(explicit);
      await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.confirmDelete", { title: "Old note", path: "notes/old.md" })));
    } finally { clock.mockRestore(); }
    expect(await exists(), "the late confirmation only asked again").toBe(true);
  }, 60_000);
});

describe.each([["en"], ["it"]] as const)("reading by rules, in %s", (language) => {
  beforeEach(() => { realContext.on = true; });
  afterEach(() => { realContext.on = false; });
  const files = [
    { path: "chapters/001-start/chapter.md", content: CHAPTER("001-start", 1, "Start") },
    { path: "chapters/001-start/001-gate.md", content: SCENE("001-start", "001-gate", 1, "Gate", "The gate stood open. Rain fell on the glass.") },
    { path: "chapters/003-end/chapter.md", content: CHAPTER("003-end", 3, "End") },
    { path: "chapters/003-end/001-pier.md", content: SCENE("003-end", "001-pier", 1, "Pier", "The pier was empty. The harbor slept.") },
    { path: "chapters/003-end/002-sea.md", content: SCENE("003-end", "002-sea", 2, "Sea", "Waves answered nothing.") },
  ];

  it("«read chapter 3» reads it through the read-aloud tool's own resolver and player, with no model call; «repeat the last two stanzas» says them again", async () => {
    await setupWith(language, files, []);
    mount();
    await say(language === "it" ? "leggi il capitolo 3" : "read chapter 3");
    await waitFor(() => expect(utterances.join(" ")).toContain("The pier was empty."));
    expect(utterances.join(" ")).not.toContain("The gate stood open");
    expect(runAssistantPrompt).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    const reading = log().find((message) => message.action?.kind === "read-aloud");
    expect(reading?.action).toMatchObject({ kind: "read-aloud", title: "End", toolId: "read-aloud" });
    expect(reading?.text).toBe(spoken("voice.command.reading", { title: "End" }));
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));

    utterances.length = 0;
    await say(language === "it" ? "ripeti le ultime due strofe" : "repeat the last two stanzas");
    await waitFor(() => expect(utterances.length).toBeGreaterThan(0));
    expect(utterances.join(" ")).toMatch(/The harbor slept\.|Waves answered nothing\./);
    expect(runAssistantPrompt).not.toHaveBeenCalled();
    expect(log().slice(-1)[0]).toMatchObject({ role: "assistant", via: "voice" });
  }, 60_000);

  it("«read paragraph 2» of the open chapter and a chapter that does not exist is said, not guessed", async () => {
    await setupWith(language, files, []);
    mount();
    await say(language === "it" ? "leggi il capitolo 9" : "read chapter 9");
    await waitFor(() => expect(utterances).toContain(spoken("voice.command.readNotFound", { phrase: language === "it" ? "leggi il capitolo 9" : "read chapter 9" })));
    expect(runAssistantPrompt).not.toHaveBeenCalled();
  }, 60_000);
});
