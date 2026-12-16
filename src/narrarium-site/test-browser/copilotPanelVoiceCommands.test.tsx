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
vi.mock("@/assistant/context", async (original) => ({ ...await original<typeof import("@/assistant/context")>(), loadWriterContext: vi.fn(async () => ({ title: "Book", summary: "", loadedFilePaths: [], availableFiles: [], relevantFiles: [], route: { kind: "book-dashboard", bookId: "book" }, book: null, structure: null, branchReady: true })) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false }) }));
vi.mock("@/assistant/mutationRefresh", async (original) => ({ ...await original<typeof import("@/assistant/mutationRefresh")>(), refreshBookAfterMutation: vi.fn(async () => undefined) }));
vi.mock("@/assistant/selectionMenu", () => ({ registerCopilotSelectionMenu: () => () => undefined }));

import i18n from "@/i18n";
import { BROWSER_ROUTING_ID as BROWSER_ID } from "@/assistant/router";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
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

// «Yes, apply», «no» and «go to…» said aloud, through the real panel and the browser's recognition and voice: the commands are understood by rules and carried out with no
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
const mount = () => render(<MemoryRouter initialEntries={[`/app/books/${linked.book.id}`]}><AssistantPanel /><Probe /></MemoryRouter>);
const liveStatus = () => document.querySelector<HTMLElement>('[role="status"][aria-live="polite"][aria-atomic="true"].max-w-lg')!;

/** Taps to talk (opening the voice first when it is not), the recognition hears `phrase`, and the author taps to send it. */
async function say(phrase: string) {
  if (!screen.queryByRole("button", { name: i18n.t("assistant.talk") })) {
    fireEvent.click(screen.getByTitle(i18n.t("assistant.liveVoice")));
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

describe.each([["en", "yes, apply it", "no thanks"], ["it", "sì applica", "no grazie"]] as const)("spoken commands through the real panel, in %s", (language, yes, no) => {
  it("«%s» applies the card that was read, through the card's own button, says so, and calls no model", async () => {
    await setup(language, true);
    mount();
    await say(yes);

    await waitFor(() => expect(card().action?.kind).toBe("undo-file-updates"));
    expect(await text("notes/a.md")).toBe(NOTE_A_NEW);
    expect(card().mutation).toEqual({ changedPaths: ["notes/a.md"], refresh: "book-structure-and-context" });
    await waitFor(() => expect(utterances).toContain(spoken("voice.command.applied")));
    expect(runAssistantPrompt).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    const [heard, answer] = log().slice(-2);
    expect(heard).toMatchObject({ role: "user", text: yes, via: "voice" });
    expect(answer).toMatchObject({ role: "assistant", text: spoken("voice.command.applied"), via: "voice" });
  }, 60_000);

  it("a card that was not read is read first and not applied; once read, the next yes applies it", async () => {
    await setup(language, false);
    mount();
    await say(yes);

    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.notRead")));
    expect(utterances.join(" ")).toContain("I changed the first note.");
    expect(card().action?.kind, "nothing was applied").toBe("apply-file-updates");
    expect(await text("notes/a.md")).toBe(NOTE_A);
    await waitFor(() => expect(card().narrated).toBe(true));
    expect(runAssistantPrompt).not.toHaveBeenCalled();

    utterances.length = 0;
    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    await say(yes);
    await waitFor(() => expect(card().action?.kind).toBe("undo-file-updates"));
    expect(await text("notes/a.md")).toBe(NOTE_A_NEW);
    expect(runAssistantPrompt).not.toHaveBeenCalled();
  }, 60_000);

  it("a file that changed after the proposal is reported by voice and on the card, never forced", async () => {
    await setup(language, true);
    await mutateLocalTextFilesAtomically(linked.meta.id, scope(), [{ path: inBook(linked.book, "notes/a.md"), content: NOTE_A_EDITED }]);
    mount();
    await say(yes);

    await waitFor(() => expect(utterances.join(" ")).toContain(spoken("voice.command.conflict")));
    expect(card().action?.kind).toBe("apply-file-updates");
    expect((card().action as { updates: Array<{ conflict?: unknown }> }).updates[0].conflict).toBeTruthy();
    expect(await text("notes/a.md")).toBe(NOTE_A_EDITED);
    expect(runAssistantPrompt).not.toHaveBeenCalled();
  }, 60_000);

  it("«%s» sets the proposal aside and writes nothing", async () => {
    await setup(language, true);
    mount();
    await say(no);

    await waitFor(() => expect(utterances).toContain(spoken("voice.command.rejected")));
    expect(card().action).toBeUndefined();
    expect(await text("notes/a.md")).toBe(NOTE_A);
    expect(runAssistantPrompt).not.toHaveBeenCalled();
  }, 60_000);

  it("a yes with a condition is an ordinary request: the model gets it and nothing is applied", async () => {
    await setup(language, true);
    mount();
    await say(language === "it" ? "sì ma cambia il titolo" : "yes but change the title");

    await waitFor(() => expect(runAssistantPrompt).toHaveBeenCalledTimes(1));
    expect(await text("notes/a.md")).toBe(NOTE_A);
    expect(card().action?.kind).toBe("apply-file-updates");
  }, 60_000);

  it("«go to the dashboard» opens it with no card and no model; an unknown page is said, not guessed", async () => {
    await setup(language, false);
    mount();
    await say(language === "it" ? "vai al cruscotto" : "go to the dashboard");

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent(`/app/books/${linked.book.id}/dashboard`));
    await waitFor(() => expect(utterances.join(" ")).toContain(language === "it" ? "Vado a" : "Going to"));
    expect(runAssistantPrompt).not.toHaveBeenCalled();

    await waitFor(() => expect(liveStatus()).toHaveTextContent(i18n.t("assistant.liveReady")));
    await say(language === "it" ? "vai al capitolo 9" : "go to chapter 9");
    await waitFor(() => expect(utterances).toContain(spoken("voice.command.unknownPage", { phrase: language === "it" ? "capitolo 9" : "chapter 9" })));
    expect(screen.getByTestId("where")).toHaveTextContent(`/app/books/${linked.book.id}/dashboard`);
    expect(runAssistantPrompt).not.toHaveBeenCalled();
  }, 60_000);
});
