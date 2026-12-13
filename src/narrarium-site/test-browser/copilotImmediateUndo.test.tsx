import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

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

import i18n from "@/i18n";
import { AssistantPanel } from "@/components/assistant/AssistantPanel";
import { createEmptyAssistantSession, useAssistantStore, type AssistantMessage } from "@/assistant/store";
import { captureImmediateMutation, commitImmediateMutation, immediateUndoAction, immediateUndoUpdates, recordImmediateWrites } from "@/assistant/immediateMutation";
import { getLocalFile, mutateLocalTextFilesAtomically } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { resetAssistantSessionIndex } from "@/assistant/sessionIndex";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLinkedBookClone, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The Undo button of a write the chat made at once, through the real panel and a real working copy: it takes the write back, and it never takes back over an edit the author made after.

const PLOT = "---\ntype: plot\nid: plot:main\ntitle: Plot\n---\n\nThe old plot.\n";
const PLOT_NEW = "---\ntype: plot\nid: plot:main\ntitle: Plot\n---\n\nThe new plot, written by the Copilot.\n";
const PLOT_EDITED = "---\ntype: plot\nid: plot:main\ntitle: Plot\n---\n\nThe author's own edit.\n";
const NEW_FILE = "---\ntype: character\nname: Mira\n---\n\nMira dives.\n";

let linked: LocalFirstBook;
const scope = () => captureRepositoryOperationScope();

/** The message the chat gives after «update the plot» and «create a character»: written through the same functions the writers use, then handed to the Undo. */
async function writtenAtOnce(): Promise<AssistantMessage> {
  const base = { token: linked.token, book: linked.book, branch: "main" };
  const { priors } = await recordImmediateWrites(async () => {
    await commitImmediateMutation({ ...base, snapshot: await captureImmediateMutation({ ...base, path: "plot.md" }), content: PLOT_NEW, message: "Update plot.md" });
    await commitImmediateMutation({ ...base, snapshot: await captureImmediateMutation({ ...base, path: "characters/mira.md" }), content: NEW_FILE, message: "Add character Mira" });
  });
  const updates = await immediateUndoUpdates({ ...base, priors });
  const action = immediateUndoAction({ book: linked.book, branch: "main", toolId: "update-plot", updates })!;
  return { id: "written", role: "assistant", text: "I updated `plot.md` and created Mira.", mutation: { changedPaths: ["characters/mira.md", "plot.md"], refresh: "book-structure-and-context" }, action };
}

async function setup(): Promise<AssistantMessage> {
  resetAssistantSessionIndex(null);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  linked = await createLinkedBookClone({ token: "ghp_real_token", files: [{ path: "book.md", content: "---\ntype: book\nid: book\ntitle: Jesus\n---\n" }, { path: "plot.md", content: PLOT }] });
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [linked.book] } });
  const message = await writtenAtOnce();
  const session = createEmptyAssistantSession("Book");
  session.messages = [{ id: "ask", role: "user", text: "update the plot and create Mira" }, message];
  useAssistantStore.setState({ open: true, busy: false, sessions: [], sessionAccountIdentity: null, sessionsLoading: false, currentSession: session });
  return message;
}

beforeEach(async () => { toasts.length = 0; await resetLocalWorkspace(); await i18n.changeLanguage("en"); });
afterEach(async () => { cleanup(); vi.clearAllMocks(); await i18n.changeLanguage("en"); });

const mount = () => render(<MemoryRouter initialEntries={[`/app/books/${linked.book.id}`]}><AssistantPanel /></MemoryRouter>);
const text = async (path: string) => (await getLocalFile(linked.meta.id, path, scope()))?.text ?? null;
const undoButton = () => screen.findByRole("button", { name: i18n.t("assistant.undoChangesFor", { files: "characters/mira.md, plot.md" }) });

describe.each([["en"], ["it"]] as const)("the Undo of a write the chat made at once, in %s", (language) => {
  beforeEach(async () => { await i18n.changeLanguage(language); });

  it("holds what the writers changed, and takes it back: the old text where there was one, no file where there was none", async () => {
    const message = await setup();
    const updates = (message.action as { updates: Array<{ path: string; previousContent: string | null }> }).updates;
    expect(updates.map((update) => [update.path, update.previousContent])).toEqual([["characters/mira.md", null], ["plot.md", PLOT]]);
    expect(await text("plot.md")).toBe(PLOT_NEW);
    mount();

    const button = await undoButton();
    expect(button.className, "44 px to touch").toMatch(/min-h-11/);
    fireEvent.click(button);

    await waitFor(async () => expect(await text("plot.md")).toBe(PLOT));
    expect(await text("characters/mira.md")).toBeNull();
    expect(toasts.every((toast) => toast.variant !== "destructive")).toBe(true);
    await waitFor(() => expect(useAssistantStore.getState().currentSession?.messages.find((entry) => entry.id === "written")?.text).toContain(i18n.t("assistant.undoApplied")));
  }, 60_000);

  it("does not take back over an edit made after the write: it stops, says which file changed, and writes nothing", async () => {
    await setup();
    await mutateLocalTextFilesAtomically(linked.meta.id, scope(), [{ path: "plot.md", content: PLOT_EDITED }]);
    mount();

    fireEvent.click(await undoButton());

    await waitFor(() => expect(toasts.some((toast) => toast.variant === "destructive")).toBe(true));
    expect(toasts.map((toast) => toast.description)).toContain(i18n.t("copilotApply.failed.undoChanged", { file: "plot.md" }));
    expect(await text("plot.md"), "the author's edit is kept").toBe(PLOT_EDITED);
    expect(await text("characters/mira.md"), "nothing of the Undo was written").toBe(NEW_FILE);
  }, 60_000);
});
