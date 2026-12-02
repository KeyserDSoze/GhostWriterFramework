import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSandbox, readChangeSetArchive, recordContributionIdeas, sandboxBookStore, type BookFileChange, type BookStore } from "narrarium-engine";
import { outlineEntryFiles } from "narrarium-engine/testing";

// The working copy as it is, with every commit it receives recorded: what one act wrote, in how many commits (the working copy itself folds the commits
// not yet published into one, so they are counted here).
const mocks = vi.hoisted(() => ({ commits: [] as Array<{ message: string; paths: string[] }> }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/autopilot/browserStore")>();
  return {
    ...actual,
    createBrowserBookStore: (...args: Parameters<typeof actual.createBrowserBookStore>): BookStore => {
      const store = actual.createBrowserBookStore(...args);
      return {
        ...store,
        commit: async (changes, message) => {
          const result = await store.commit(changes, message);
          mocks.commits.push({ message, paths: changes.map((change) => change.path) });
          return result;
        },
      };
    },
  };
});

import i18n from "@/i18n";
import "@/i18n/sandbox";
import AlternativesSection from "@/components/sandbox/AlternativesSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// Inside an alternative: its files next to the book's, file by file (side by side, and as a diff), a simple editor that writes only into the
// alternative, and the promotion of the files the author chooses into the book — all or nothing, in one commit, with the book's versions archived.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NOW = new Date("2026-12-02T10:00:00.000Z");
const ONE = "001-one";
const SCENE_A = `chapters/${ONE}/001-a.md`;
const SCENE_B = `chapters/${ONE}/002-b.md`;
const ENTRY_TWO = "outline/chapters/002.md";
const scene = (slug: string, number: number, text: string) => `---\ntype: paragraph\nid: paragraph:${ONE}:${slug}\nchapter: chapter:${ONE}\nnumber: ${number}\ntitle: Scene ${number}\nsummary: kept summary\n---\n\n${text}\n`;
const LOCKED = "---\ntype: bible\nid: bible:decisions\ndecisions:\n  - id: d-001\n    decision: Chapter 2 stays as the author wrote it.\n    by: author\n    status: locked\n    chapters: [2]\n---\n";
const FILES = [
  { path: `chapters/${ONE}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${ONE}\nnumber: 1\ntitle: The Gate\n---\n\n# The Gate\n` },
  { path: SCENE_A, content: scene("001-a", 1, "The author's first scene.") },
  { path: SCENE_B, content: scene("002-b", 2, "The author's second scene.") },
];

const base = (book: LocalFirstBook) => createBrowserBookStore(book.book, book.branch);

async function alternative(book: LocalFirstBook, title: string, edits: Record<string, string> = {}) {
  const manifest = await createSandbox(base(book), { title, now: NOW, createdBy: "author" });
  if (Object.keys(edits).length) {
    const sandbox = sandboxBookStore(base(book), manifest.id, { now: () => NOW });
    const changes: BookFileChange[] = [];
    for (const [path, content] of Object.entries(edits)) changes.push({ path, content, expectedHash: (await sandbox.read(path))?.hash ?? null });
    await sandbox.commit(changes, "Test: the alternative's own text");
  }
  return manifest;
}

async function bookText(book: LocalFirstBook, path: string): Promise<string | undefined> {
  return (await base(book).read(path))?.content;
}

function show(book: LocalFirstBook) {
  const onChanged = vi.fn();
  render(<MemoryRouter><AlternativesSection book={book.book} branch={book.branch} language="en" refreshKey="" onChanged={onChanged} /></MemoryRouter>);
  return { onChanged };
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Opens an alternative from the list: its view, labelled by its title. */
async function open(id: string, title: string): Promise<HTMLElement> {
  await waitFor(() => expect(document.querySelector(`[data-sandbox-alternative="${id}"]`)).not.toBeNull());
  const item = document.querySelector<HTMLElement>(`[data-sandbox-alternative="${id}"]`)!;
  fireEvent.click(within(item).getByRole("button", { name: new RegExp(`^${escape(t("sandbox.item.open"))}`) }));
  return screen.findByRole("region", { name: title });
}

const fileOf = (view: HTMLElement, path: string) => waitFor(() => {
  const found = view.querySelector<HTMLElement>(`[data-sandbox-file="${path}"]`);
  if (!found) throw new Error(`${path} is not listed yet`);
  return found;
});

/** Chooses files, asks to promote them, reads the summary and confirms it. */
async function promote(view: HTMLElement, paths: string[]): Promise<void> {
  for (const path of paths) fireEvent.click(within(await fileOf(view, path)).getByRole("checkbox", { name: path }));
  fireEvent.click(within(view).getByRole("button", { name: t("sandbox.promote.choose", { count: paths.length }) }));
  const summary = within(view).getByRole("group", { name: t("sandbox.promote.summary", { count: paths.length }) });
  for (const path of paths) expect(summary).toHaveTextContent(path);
  fireEvent.click(within(summary).getByRole("button", { name: t("sandbox.promote.confirm") }));
}

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.commits = [];
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the files of an alternative (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("a change made in the alternative stays there: the book keeps its file, and the alternative shows it side by side and as a diff", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "A tragic ending");
    show(book);
    const view = await open(one.id, "A tragic ending");
    expect(await within(view).findByText(t("sandbox.files.empty"))).toBeInTheDocument();

    const editor = within(view).getByRole("region", { name: t("sandbox.editor.title") });
    await within(editor).findByRole("option", { name: SCENE_A });
    fireEvent.change(within(editor).getByLabelText(t("sandbox.editor.file")), { target: { value: SCENE_A } });
    fireEvent.click(within(editor).getByRole("button", { name: t("sandbox.editor.open") }));
    const text = await within(editor).findByLabelText(t("sandbox.editor.content", { path: SCENE_A }));
    fireEvent.change(text, { target: { value: scene("001-a", 1, "Mira drowns in the flood.") } });
    fireEvent.click(within(editor).getByRole("button", { name: t("sandbox.editor.save") }));
    expect(await within(editor).findByText(t("sandbox.editor.saved", { path: SCENE_A }))).toBeInTheDocument();

    expect(await bookText(book, SCENE_A)).toContain("The author's first scene.");
    expect((await sandboxBookStore(base(book), one.id).read(SCENE_A))!.content).toContain("Mira drowns in the flood.");

    const file = await fileOf(view, SCENE_A);
    expect(file).toHaveTextContent(t("sandbox.files.kind.changed"));
    expect(file).not.toHaveTextContent(t("sandbox.files.conflict"));
    fireEvent.click(within(file).getByRole("button", { name: new RegExp(`^${escape(t("sandbox.files.show"))}`) }));
    const bookSide = await within(file).findByRole("group", { name: t("sandbox.files.bookSide") });
    const alternativeSide = within(file).getByRole("group", { name: t("sandbox.files.alternativeSide") });
    expect(bookSide).toHaveTextContent("The author's first scene.");
    expect(alternativeSide).toHaveTextContent("Mira drowns in the flood.");
    expect(alternativeSide).not.toHaveTextContent("The author's first scene.");
    fireEvent.click(within(file).getByRole("button", { name: t("sandbox.files.diff") }));
    const diff = within(file).getByRole("group", { name: t("sandbox.files.diffLabel") });
    expect(diff).toHaveTextContent("The author's first scene.");
    expect(diff).toHaveTextContent("Mira drowns in the flood.");
  });

  it("refuses a file the book changed after the alternative took it, and promotes it once the author keeps the alternative's version", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "A tragic ending", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    const current = await base(book).read(SCENE_A);
    await base(book).commit([{ path: SCENE_A, content: scene("001-a", 1, "The author changed it meanwhile."), expectedHash: current!.hash }], "The author's own edit");
    const { onChanged } = show(book);
    const view = await open(one.id, "A tragic ending");
    const file = await fileOf(view, SCENE_A);
    expect(file).toHaveTextContent(t("sandbox.files.conflict"));

    await promote(view, [SCENE_A]);
    const refusal = await within(view).findByRole("alert");
    expect(refusal).toHaveTextContent(t("sandbox.promote.refused"));
    const refused = refusal.querySelector<HTMLElement>(`[data-refused-path="${SCENE_A}"]`)!;
    expect(refused).toHaveTextContent(language === "it" ? /cambiato nel libro/ : /changed in the book/);
    expect(await bookText(book, SCENE_A)).toContain("The author changed it meanwhile.");
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.click(within(refused).getByRole("button", { name: t("sandbox.files.keepAlternative") }));
    expect(await within(view).findByText(t("sandbox.promote.done", { count: 1 }))).toBeInTheDocument();
    expect(await bookText(book, SCENE_A)).toContain("Mira drowns in the flood.");
    const archive = mocks.commits[mocks.commits.length - 1].paths.find((path) => path.startsWith("history/changesets/"))!;
    // The author's own edit is archived, never lost.
    expect(readChangeSetArchive(await bookText(book, archive))!.items[0].before).toContain("The author changed it meanwhile.");
    expect(onChanged).toHaveBeenCalled();
  });

  it("never promotes the alternative's own work, and says why; a locked decision refuses a promotion with its reason", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", [...FILES, ...Object.entries(outlineEntryFiles(2)).map(([path, content]) => ({ path, content })), { path: "bible/decisions.md", content: LOCKED }]);
    const entry = await bookText(book, ENTRY_TWO);
    const journal = recordContributionIdeas(null, { id: "sb-consultation", by: "editorial", target: { kind: "book", label: "The book" }, ideas: [{ id: "idea-flood-0001", title: "The flood", idea: "The harbour floods at the end." }] }, NOW);
    const one = await alternative(book, "Another chapter 2", { [ENTRY_TWO]: entry!.replace("Event 2 happens and the story turns.", "Mira drowns in the flood."), "bible/ideas.yml": journal });
    show(book);
    const view = await open(one.id, "Another chapter 2");

    const memory = await fileOf(view, "bible/ideas.yml");
    expect(memory).toHaveTextContent(t("sandbox.files.reserved.memory"));
    expect(within(memory).getByRole("checkbox", { name: "bible/ideas.yml" })).toBeDisabled();

    await promote(view, [ENTRY_TWO]);
    const refusal = await within(view).findByRole("alert");
    const refused = refusal.querySelector<HTMLElement>(`[data-refused-path="${ENTRY_TWO}"]`)!;
    expect(refused).toHaveTextContent(/d-001/);
    expect(within(refused).queryByRole("button", { name: t("sandbox.files.keepAlternative") })).toBeNull();
    expect(await bookText(book, ENTRY_TWO)).toBe(entry);
  });
});

describe("promoting an alternative into the book", () => {
  it("writes only the chosen file, in one commit, and archives the book's previous version (A64)", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "A tragic ending", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood."), [SCENE_B]: scene("002-b", 2, "The bell rings for her.") });
    const { onChanged } = show(book);
    const view = await open(one.id, "A tragic ending");
    await fileOf(view, SCENE_B);
    const before = mocks.commits.length;

    await promote(view, [SCENE_A]);
    expect(await within(view).findByText(t("sandbox.promote.done", { count: 1 }))).toBeInTheDocument();

    expect(mocks.commits).toHaveLength(before + 1);
    const paths = mocks.commits[mocks.commits.length - 1].paths;
    expect(paths).toContain(SCENE_A);
    expect(paths).toContain(`editorial/sandboxes/${one.id}/sandbox.json`);
    expect(paths).not.toContain(SCENE_B);
    expect(await bookText(book, SCENE_A)).toBe((await sandboxBookStore(base(book), one.id).read(SCENE_A))!.content);
    expect(await bookText(book, SCENE_B)).toContain("The author's second scene.");
    const archive = paths.find((path) => path.startsWith("history/changesets/"))!;
    expect(readChangeSetArchive(await bookText(book, archive))!.items[0].before).toContain("The author's first scene.");

    // The promoted file is no longer a difference; the other one still is.
    await waitFor(() => expect(view.querySelector(`[data-sandbox-file="${SCENE_A}"]`)).toBeNull());
    expect(view.querySelector(`[data-sandbox-file="${SCENE_B}"]`)).not.toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it("promotes a deletion only once the author approves it", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await createSandbox(base(book), { title: "Shorter", now: NOW, createdBy: "author" });
    const sandbox = sandboxBookStore(base(book), one.id, { now: () => NOW });
    const read = await sandbox.read(SCENE_B);
    await sandbox.commit([{ path: SCENE_B, content: null, expectedHash: read!.hash }], "The alternative drops the second scene");
    const { onChanged } = show(book);
    const view = await open(one.id, "Shorter");
    const file = await fileOf(view, SCENE_B);
    expect(file).toHaveTextContent(t("sandbox.files.kind.deleted"));
    expect(within(file).queryByRole("button", { name: new RegExp(`^${escape(t("sandbox.files.edit"))}`) })).toBeNull();

    await promote(view, [SCENE_B]);
    const refusal = await within(view).findByRole("alert");
    expect(refusal.querySelector(`[data-refused-path="${SCENE_B}"]`)).toHaveTextContent(/deleted/);
    expect(await bookText(book, SCENE_B)).toContain("The author's second scene.");
    expect(onChanged).not.toHaveBeenCalled();

    fireEvent.click(within(refusal).getByRole("button", { name: t("sandbox.promote.approveDelete") }));
    expect(await within(view).findByText(t("sandbox.promote.done", { count: 1 }))).toBeInTheDocument();
    expect(await bookText(book, SCENE_B)).toBeUndefined();
    expect(onChanged).toHaveBeenCalled();
  });

  it("asks before promoting, and «Not now» writes nothing", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "A tragic ending", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    show(book);
    const view = await open(one.id, "A tragic ending");
    const file = await fileOf(view, SCENE_A);
    expect(within(view).getByRole("button", { name: t("sandbox.promote.choose", { count: 0 }) })).toBeDisabled();
    fireEvent.click(within(file).getByRole("checkbox", { name: SCENE_A }));
    const before = mocks.commits.length;
    fireEvent.click(within(view).getByRole("button", { name: t("sandbox.promote.choose", { count: 1 }) }));
    const summary = within(view).getByRole("group", { name: t("sandbox.promote.summary", { count: 1 }) });
    fireEvent.click(within(summary).getByRole("button", { name: t("sandbox.promote.cancel") }));
    expect(within(view).queryByRole("group", { name: t("sandbox.promote.summary", { count: 1 }) })).toBeNull();
    expect(mocks.commits).toHaveLength(before);
    expect(await bookText(book, SCENE_A)).toContain("The author's first scene.");
  });

  it("never writes over a file of the alternative that changed since the editor read it: it says so and offers to reload it", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "A tragic ending", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    show(book);
    const view = await open(one.id, "A tragic ending");
    const file = await fileOf(view, SCENE_A);
    fireEvent.click(within(file).getByRole("button", { name: new RegExp(`^${escape(t("sandbox.files.edit"))}`) }));
    const editor = within(view).getByRole("region", { name: t("sandbox.editor.title") });
    const text = await within(editor).findByLabelText(t("sandbox.editor.content", { path: SCENE_A }));
    expect((text as HTMLTextAreaElement).value).toContain("Mira drowns in the flood.");

    // Meanwhile the alternative's file changes elsewhere (another tab, an editorial run).
    const sandbox = sandboxBookStore(base(book), one.id, { now: () => NOW });
    const read = await sandbox.read(SCENE_A);
    await sandbox.commit([{ path: SCENE_A, content: scene("001-a", 1, "Changed elsewhere."), expectedHash: read!.hash }], "Elsewhere");

    fireEvent.change(text, { target: { value: scene("001-a", 1, "My own words.") } });
    fireEvent.click(within(editor).getByRole("button", { name: t("sandbox.editor.save") }));
    const alert = await within(editor).findByRole("alert");
    expect(alert).toHaveTextContent(t("sandbox.editor.conflict", { path: SCENE_A }));
    expect((await sandbox.read(SCENE_A))!.content).toContain("Changed elsewhere.");
    expect((within(editor).getByLabelText(t("sandbox.editor.content", { path: SCENE_A })) as HTMLTextAreaElement).value).toContain("My own words.");

    fireEvent.click(within(alert).getByRole("button", { name: t("sandbox.editor.reload") }));
    await waitFor(() => expect((within(editor).getByLabelText(t("sandbox.editor.content", { path: SCENE_A })) as HTMLTextAreaElement).value).toContain("Changed elsewhere."));
    expect(within(editor).queryByRole("alert")).toBeNull();
  });
});
