import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { chapterFreezeRecord, renderMarkdown } from "narrarium-engine";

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
import { getLocalFile, listUnpushedLocalCommits, mutateLocalTextFilesAtomically } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { sha256Text } from "@/repository/safeRepositoryMutation";
import { resetAssistantSessionIndex } from "@/assistant/sessionIndex";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { inBook } from "@/repository/bookLocator";
import { createLinkedBookClone, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The proposal card of the Copilot for files (the general one of «Proposed changes», not a page's review), through the real panel on a working copy kept on this
// device: all of it applied, a file at a time (partial), a file the author edited after the proposal (the conflict, with the author's choice), a frozen chapter (said
// before, applied as asked), and the Undo of what was applied. The service is the one place that is not real: the proposals are given as the service makes them.

const NOTE_A = "# A\n\nFirst.\n";
const NOTE_A_NEW = "# A\n\nFirst, changed by the Copilot.\n";
const NOTE_B = "# B\n\nSecond.\n";
const NOTE_B_NEW = "# B\n\nSecond, changed by the Copilot.\n";
const NOTE_C_NEW = "# C\n\nA new note.\n";
const NOTE_A_EDITED = "# A\n\nThe author edited this after the proposal.\n";
const FROZEN_SLUG = "001-the-flood";
const frozenRecord = chapterFreezeRecord({ at: "2026-11-21T10:00:00.000Z", by: "autopilot", chapterBody: "# The flood\n\nThe harbor floods.", scenes: [{ name: "001-the-water.md", body: "The water rises." }] });
const FROZEN_CHAPTER = renderMarkdown({ type: "chapter", id: `chapter:${FROZEN_SLUG}`, number: 1, title: "The flood", summary: "The harbor floods.", frozen: frozenRecord }, "# The flood\n\nThe harbor floods.");
const FROZEN_SCENE = "---\ntype: paragraph\ntitle: Water\n---\n\nThe water rises.\n";
const FROZEN_SCENE_NEW = "---\ntype: paragraph\ntitle: Water\n---\n\nThe water recedes.\n";

let linked: LocalFirstBook;
const scope = () => captureRepositoryOperationScope();
const text = async (path: string) => (await getLocalFile(linked.meta.id, inBook(linked.book, path), scope()))?.text ?? null;

async function proposal(paths: Array<[string, string | null, string | null]>): Promise<AssistantMessage> {
  return {
    id: "proposal", role: "assistant", text: "I changed some notes.",
    action: {
      kind: "apply-file-updates", bookId: linked.book.id, toolId: "multi-file-edit", owner: linked.book.owner, repo: linked.book.repo, branch: "main", sourceRevision: "unused", generatedAt: new Date().toISOString(),
      sourceRevisions: Object.fromEntries(await Promise.all(paths.map(async ([path, , before]) => [path, before === null ? null : await sha256Text(before)]))),
      updates: paths.map(([path, content]) => ({ path, content, reason: `Change ${path}` })),
    },
  };
}

async function setup(message: () => Promise<AssistantMessage>) {
  resetAssistantSessionIndex(null);
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  linked = await createLinkedBookClone({ token: "ghp_real_token", files: [
    { path: "book.md", content: "---\ntype: book\nid: book\ntitle: Glass\n---\n" },
    { path: "notes/a.md", content: NOTE_A }, { path: "notes/b.md", content: NOTE_B },
    { path: `chapters/${FROZEN_SLUG}/chapter.md`, content: FROZEN_CHAPTER }, { path: `chapters/${FROZEN_SLUG}/001-the-water.md`, content: FROZEN_SCENE },
  ] });
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [linked.book] } });
  const session = createEmptyAssistantSession("Book");
  session.messages = [{ id: "ask", role: "user", text: "change the notes" }, await message()];
  useAssistantStore.setState({ open: true, busy: false, sessions: [], sessionAccountIdentity: null, sessionsLoading: false, currentSession: session });
}

beforeEach(async () => { toasts.length = 0; await resetLocalWorkspace(); await i18n.changeLanguage("en"); });
afterEach(async () => { cleanup(); vi.clearAllMocks(); await i18n.changeLanguage("en"); });

const mount = () => render(<MemoryRouter initialEntries={[`/app/books/${linked.book.id}`]}><AssistantPanel /></MemoryRouter>);
const stored = () => useAssistantStore.getState().currentSession!.messages.find((message) => message.id === "proposal")!;
const statuses = () => (stored().action as { updates: Array<{ path: string; status?: string }> }).updates.map((update) => [update.path, update.status ?? "pending"]);
const card = async () => (await screen.findByText(i18n.t("assistant.proposedChanges"))).parentElement as HTMLElement;

describe.each([["en"], ["it"]] as const)("the card of «Proposed changes» for files, in %s", (language) => {
  beforeEach(async () => { await i18n.changeLanguage(language); });

  it("lists every file with its state, applies all of them in one local commit, and then offers the Undo of what it wrote", async () => {
    await setup(() => proposal([["notes/a.md", NOTE_A_NEW, NOTE_A], ["notes/b.md", NOTE_B_NEW, NOTE_B], ["notes/c.md", NOTE_C_NEW, null]]));
    mount();
    const proposed = await card();
    expect(within(proposed).getByText(/notes\/a\.md · pending/)).toBeInTheDocument();
    expect(within(proposed).getByText(/notes\/c\.md · pending/)).toBeInTheDocument();
    expect(within(proposed).queryByRole("button", { name: i18n.t("assistant.undoChanges") }), "nothing to take back yet").toBeNull();

    fireEvent.click(within(proposed).getByRole("button", { name: i18n.t("assistant.applyAllFiles") }));

    await waitFor(() => expect(stored().action?.kind).toBe("undo-file-updates"));
    expect(await text("notes/a.md")).toBe(NOTE_A_NEW);
    expect(await text("notes/b.md")).toBe(NOTE_B_NEW);
    expect(await text("notes/c.md")).toBe(NOTE_C_NEW);
    expect(statuses()).toEqual([["notes/a.md", "applied"], ["notes/b.md", "applied"], ["notes/c.md", "applied"]]);
    expect(stored().text).toContain(i18n.t("assistant.appliedFileChanges", { count: 3 }));
    expect(stored().mutation).toEqual({ changedPaths: ["notes/a.md", "notes/b.md", "notes/c.md"], refresh: "book-structure-and-context" });
    expect((await listUnpushedLocalCommits(linked.meta.id)).map((commit) => commit.message)).toEqual(["Apply 3 Copilot file updates"]);
    expect(toasts.every((toast) => toast.variant !== "destructive")).toBe(true);

    fireEvent.click(await screen.findByRole("button", { name: i18n.t("assistant.undoChangesFor", { files: "notes/a.md, notes/b.md, notes/c.md" }) }));
    await waitFor(async () => expect(await text("notes/a.md")).toBe(NOTE_A));
    expect(await text("notes/b.md")).toBe(NOTE_B);
    expect(await text("notes/c.md"), "a file the proposal created is removed by the Undo").toBeNull();
    await waitFor(() => expect(stored().text).toContain(i18n.t("assistant.undoApplied")));
  }, 60_000);

  it("applies one file at a time: the others wait, the card stays a proposal until the last one, and the applied file cannot be applied twice", async () => {
    await setup(() => proposal([["notes/a.md", NOTE_A_NEW, NOTE_A], ["notes/b.md", NOTE_B_NEW, NOTE_B]]));
    mount();
    const proposed = await card();
    const details = Array.from(proposed.querySelectorAll("details"));
    expect(details).toHaveLength(2);

    fireEvent.click(within(details[0]).getByRole("button", { name: i18n.t("assistant.applyThisFile") }));

    await waitFor(() => expect(statuses()).toEqual([["notes/a.md", "applied"], ["notes/b.md", "pending"]]));
    expect(stored().action?.kind, "still a proposal: one file is waiting").toBe("apply-file-updates");
    expect(await text("notes/a.md")).toBe(NOTE_A_NEW);
    expect(await text("notes/b.md")).toBe(NOTE_B);
    const again = await card();
    expect(within(Array.from(again.querySelectorAll("details"))[0]).getByRole("button", { name: i18n.t("assistant.applyThisFile") })).toBeDisabled();
    expect(within(again).getByRole("button", { name: i18n.t("assistant.applyAllFiles") })).toBeEnabled();
    expect(within(again).getByRole("button", { name: i18n.t("assistant.undoChanges") }), "what was applied can already be taken back").toBeInTheDocument();
    expect(stored().text).toContain(i18n.t("assistant.appliedFileChanges", { count: 1 }));

    fireEvent.click(within(again).getByRole("button", { name: i18n.t("assistant.applyAllFiles") }));

    await waitFor(() => expect(stored().action?.kind).toBe("undo-file-updates"));
    expect(await text("notes/b.md")).toBe(NOTE_B_NEW);
    expect(statuses()).toEqual([["notes/a.md", "applied"], ["notes/b.md", "applied"]]);
    expect((await listUnpushedLocalCommits(linked.meta.id)).map((commit) => commit.message)).toContain("Apply 1 Copilot file update");
  }, 60_000);

  it("stops at a file the author edited after the proposal, writes nothing, and the author keeps theirs", async () => {
    await setup(() => proposal([["notes/a.md", NOTE_A_NEW, NOTE_A], ["notes/b.md", NOTE_B_NEW, NOTE_B]]));
    await mutateLocalTextFilesAtomically(linked.meta.id, scope(), [{ path: inBook(linked.book, "notes/a.md"), content: NOTE_A_EDITED }]);
    mount();
    fireEvent.click(within(await card()).getByRole("button", { name: i18n.t("assistant.applyAllFiles") }));

    const choice = await screen.findByRole("group", { name: i18n.t("copilotApply.conflictChoice.title") });
    expect(within(choice).getByText(i18n.t("copilotApply.conflictChoice.local-edits", { file: "notes/a.md" }))).toBeInTheDocument();
    expect(await text("notes/a.md")).toBe(NOTE_A_EDITED);
    expect(await text("notes/b.md"), "nothing of the proposal was written").toBe(NOTE_B);
    expect(stored().action?.kind).toBe("apply-file-updates");

    fireEvent.click(within(choice).getByRole("button", { name: i18n.t("copilotApply.conflictChoice.keepMineFor", { file: "notes/a.md" }) }));
    expect(await screen.findAllByText(i18n.t("copilotApply.conflictChoice.keptOne", { file: "notes/a.md" }))).not.toHaveLength(0);
    expect(await text("notes/a.md")).toBe(NOTE_A_EDITED);

    expect(await text("notes/b.md"), "keeping the author's version writes nothing of the proposal").toBe(NOTE_B);
  }, 60_000);

  it("after «Keep mine» on the file in conflict, the other file of the proposal can still be applied, and is written", async () => {
    await setup(() => proposal([["notes/a.md", NOTE_A_NEW, NOTE_A], ["notes/b.md", NOTE_B_NEW, NOTE_B]]));
    await mutateLocalTextFilesAtomically(linked.meta.id, scope(), [{ path: inBook(linked.book, "notes/a.md"), content: NOTE_A_EDITED }]);
    mount();
    fireEvent.click(within(await card()).getByRole("button", { name: i18n.t("assistant.applyAllFiles") }));
    const choice = await screen.findByRole("group", { name: i18n.t("copilotApply.conflictChoice.title") });
    fireEvent.click(within(choice).getByRole("button", { name: i18n.t("copilotApply.conflictChoice.keepMineFor", { file: "notes/a.md" }) }));
    await waitFor(() => expect(statuses()).toEqual([["notes/b.md", "pending"]]));

    const left = await card();
    const details = Array.from(left.querySelectorAll("details"));
    expect(details).toHaveLength(1);
    fireEvent.click(within(details[0]).getByRole("button", { name: i18n.t("assistant.applyThisFile") }));

    await waitFor(async () => expect(await text("notes/b.md")).toBe(NOTE_B_NEW));
    expect(await text("notes/a.md"), "the author's version stays").toBe(NOTE_A_EDITED);
    await waitFor(() => expect(stored().action?.kind).toBe("undo-file-updates"));
  }, 60_000);

  it("says before applying that a scene of a frozen chapter is in the proposal, and applies it as asked", async () => {
    const path = `chapters/${FROZEN_SLUG}/001-the-water.md`;
    await setup(() => proposal([[path, FROZEN_SCENE_NEW, FROZEN_SCENE]]));
    mount();
    const notice = await screen.findByText(i18n.t("frozen.copilot.ask", { number: 1 }));
    expect(notice.closest("[data-frozen-proposal]")).not.toBeNull();

    fireEvent.click(within(await card()).getByRole("button", { name: i18n.t("assistant.applyAllFiles") }));

    await waitFor(async () => expect(await text(path)).toBe(FROZEN_SCENE_NEW));
    await waitFor(() => expect(stored().action?.kind).toBe("undo-file-updates"));
    expect(await text(`chapters/${FROZEN_SLUG}/chapter.md`), "the chapter file is left as it was").toBe(FROZEN_CHAPTER);
  }, 60_000);
});
