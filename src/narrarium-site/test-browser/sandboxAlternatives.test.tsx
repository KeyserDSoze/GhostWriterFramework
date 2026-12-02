import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSandbox, listSandboxes, readSandbox, sandboxBookStore, type BookFileChange } from "narrarium-engine";

import i18n from "@/i18n";
import "@/i18n/sandbox";
import AlternativesSection, { type AlternativesSectionProps } from "@/components/sandbox/AlternativesSection";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { formatDate } from "@/autopilot/format";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";
import { accessibilityProblems } from "./helpers/a11y";

// The alternatives of a book in the Studio (the Narrative Sandbox, §19): each one an overlay inside the book's own repository, listed with what it is,
// what it changes and what its editorial runs cost; made, copied, set aside, recovered and deleted for good from here, never touching the book itself.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const NOW = new Date("2026-12-02T10:00:00.000Z");
const LATER = new Date("2026-12-02T11:00:00.000Z");
const ONE = "001-one";
const SCENE_A = `chapters/${ONE}/001-a.md`;
const scene = (slug: string, number: number, text: string) => `---\ntype: paragraph\nid: paragraph:${ONE}:${slug}\nchapter: chapter:${ONE}\nnumber: ${number}\ntitle: Scene ${number}\nsummary: kept summary\n---\n\n${text}\n`;
const FILES = [
  { path: `chapters/${ONE}/chapter.md`, content: `---\ntype: chapter\nid: chapter:${ONE}\nnumber: 1\ntitle: The Gate\n---\n\n# The Gate\n` },
  { path: SCENE_A, content: scene("001-a", 1, "The author's first scene.") },
  { path: `chapters/${ONE}/002-b.md`, content: scene("002-b", 2, "The author's second scene.") },
];

const base = (book: LocalFirstBook) => createBrowserBookStore(book.book, book.branch);

/** An alternative made by the engine, with its own text for some files of the book. */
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

/** Every file of the book outside the sandboxes, with its text. */
async function bookFiles(book: LocalFirstBook): Promise<Record<string, string>> {
  const store = base(book);
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => !path.startsWith("editorial/sandboxes/"));
  return Object.fromEntries((await store.readMany!(paths)).map((file) => [file.path, file.content]));
}

/** The state of an editorial run as the sandbox's usage reads it. */
const fakeRun = (runId: string, usage: Record<string, unknown>) => `${JSON.stringify({ type: "editorial-run", config: { schemaVersion: 1, runId, preset: "synopsis", createdAt: LATER.toISOString() }, status: "completed_proposed", round: 1, steps: [], candidates: [], rounds: [], research: [], usage, open: [], version: 1, updatedAt: LATER.toISOString() }, null, 2)}\n`;

function show(book: LocalFirstBook, props: Partial<AlternativesSectionProps> = {}) {
  const onChanged = vi.fn();
  render(<MemoryRouter><AlternativesSection book={book.book} branch={book.branch} language="en" refreshKey="" onChanged={onChanged} {...props} /></MemoryRouter>);
  return { onChanged };
}

const items = () => [...document.querySelectorAll<HTMLElement>("[data-sandbox-alternative]")];
const itemOf = (id: string) => document.querySelector<HTMLElement>(`[data-sandbox-alternative="${id}"]`);
const titled = (title: string) => items().find((element) => element.querySelector("[data-sandbox-title]")?.textContent === title) ?? null;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const action = (scope: HTMLElement, label: string) => within(scope).getByRole("button", { name: new RegExp(`^${escape(label)}`) });

beforeEach(async () => {
  await resetLocalWorkspace();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the alternatives of the Studio (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("explains what an alternative is when the book has none, and makes one with its title, description and scope", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const before = await bookFiles(book);
    show(book);
    expect(await screen.findByText(t("sandbox.section.empty"))).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: t("sandbox.section.title") })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: t("sandbox.section.new") }));
    const form = await screen.findByRole("form", { name: t("sandbox.create.title") });
    // A title is needed: nothing is written without one.
    fireEvent.click(within(form).getByRole("button", { name: t("sandbox.create.submit") }));
    expect(await within(form).findByText(t("sandbox.create.titleRequired"))).toBeInTheDocument();
    expect(await listSandboxes(base(book))).toEqual([]);

    fireEvent.change(within(form).getByLabelText(t("sandbox.create.titleLabel")), { target: { value: "A tragic ending" } });
    fireEvent.change(within(form).getByLabelText(t("sandbox.create.description")), { target: { value: "What if Mira drowns?" } });
    fireEvent.change(within(form).getByLabelText(t("sandbox.create.scopeLabel")), { target: { value: "The ending" } });
    await within(form).findByRole("option", { name: t("sandbox.create.chapterOption", { number: 1, title: "The Gate" }) });
    fireEvent.change(within(form).getByLabelText(t("sandbox.create.chapter")), { target: { value: "1" } });
    fireEvent.click(within(form).getByRole("button", { name: t("sandbox.create.submit") }));

    expect(await screen.findByText(t("sandbox.outcome.created", { title: "A tragic ending" }))).toBeInTheDocument();
    await waitFor(() => expect(titled("A tragic ending")).not.toBeNull());
    const [listing] = await listSandboxes(base(book));
    expect(listing.manifest).toMatchObject({ title: "A tragic ending", description: "What if Mira drowns?", status: "active", createdBy: "author", scope: { refs: ["chapter:1"], label: "The ending" } });
    const entry = titled("A tragic ending")!;
    expect(entry).toHaveAttribute("data-sandbox-alternative", listing.id);
    expect(entry).toHaveTextContent(t("sandbox.status.active"));
    expect(entry).toHaveTextContent("The ending");
    expect(entry).toHaveTextContent(t("sandbox.create.chapterUntitled", { number: 1 }));
    expect(entry).toHaveTextContent("What if Mira drowns?");
    expect(entry).toHaveTextContent(t("sandbox.item.created", { date: formatDate(listing.manifest!.createdAt) }));
    expect(entry).toHaveTextContent(t("sandbox.item.unchanged"));
    expect(entry).toHaveTextContent(t("sandbox.item.noRuns"));
    // The book itself is untouched: only the alternative's manifest was written.
    expect(await bookFiles(book)).toEqual(before);
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("keeps a discarded alternative listed with its files, among those set aside, and brings it back", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "One", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    show(book);
    await waitFor(() => expect(itemOf(one.id)).not.toBeNull());
    expect(itemOf(one.id)).toHaveTextContent(t("sandbox.item.changed", { count: 1 }));

    fireEvent.click(action(itemOf(one.id)!, t("sandbox.item.discard")));
    expect(await screen.findByText(t("sandbox.outcome.discarded", { title: "One" }))).toBeInTheDocument();
    await waitFor(() => expect(itemOf(one.id)).toHaveAttribute("data-status", "discarded"));
    expect(itemOf(one.id)).toHaveTextContent(t("sandbox.status.discarded"));
    expect(itemOf(one.id)).toHaveTextContent(t("sandbox.item.changed", { count: 1 }));
    expect((await sandboxBookStore(base(book), one.id).read(SCENE_A))!.content).toContain("Mira drowns in the flood.");

    // Only the active ones: it is not there; set aside: it is.
    fireEvent.click(screen.getByRole("radio", { name: t("sandbox.filter.active", { number: 0 }) }));
    await waitFor(() => expect(itemOf(one.id)).toBeNull());
    expect(screen.getByText(t("sandbox.section.emptyFilter"))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: t("sandbox.filter.aside", { number: 1 }) }));
    await waitFor(() => expect(itemOf(one.id)).not.toBeNull());

    fireEvent.click(action(itemOf(one.id)!, t("sandbox.item.restore")));
    expect(await screen.findByText(t("sandbox.outcome.restored", { title: "One" }))).toBeInTheDocument();
    expect((await readSandbox(base(book), one.id))!.manifest.status).toBe("active");
  });

  it("deletes an alternative for good only once its title is typed, and nothing else", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "One", { [SCENE_A]: scene("001-a", 1, "Mira drowns in the flood.") });
    const before = await bookFiles(book);
    show(book);
    await waitFor(() => expect(itemOf(one.id)).not.toBeNull());

    fireEvent.click(action(itemOf(one.id)!, t("sandbox.item.delete")));
    const ask = within(itemOf(one.id)!).getByRole("group", { name: t("sandbox.delete.ask", { title: "One" }) });
    const confirm = within(ask).getByRole("button", { name: t("sandbox.delete.confirm") });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(ask).getByLabelText(t("sandbox.delete.typeTitle", { title: "One" })), { target: { value: "Uno" } });
    expect(confirm).toBeDisabled();
    fireEvent.click(within(ask).getByRole("button", { name: t("sandbox.delete.keep") }));
    expect(within(itemOf(one.id)!).queryByRole("group", { name: t("sandbox.delete.ask", { title: "One" }) })).toBeNull();
    expect(await readSandbox(base(book), one.id)).not.toBeNull();

    fireEvent.click(action(itemOf(one.id)!, t("sandbox.item.delete")));
    const again = within(itemOf(one.id)!).getByRole("group", { name: t("sandbox.delete.ask", { title: "One" }) });
    fireEvent.change(within(again).getByLabelText(t("sandbox.delete.typeTitle", { title: "One" })), { target: { value: "One" } });
    fireEvent.click(within(again).getByRole("button", { name: t("sandbox.delete.confirm") }));
    expect(await screen.findByText(t("sandbox.outcome.deleted", { title: "One" }))).toBeInTheDocument();
    await waitFor(() => expect(itemOf(one.id)).toBeNull());
    expect((await base(book).list()).some((entry) => entry.path.startsWith(`editorial/sandboxes/${one.id}/`))).toBe(false);
    expect(await bookFiles(book)).toEqual(before);
  });

  it("says what the editorial runs of an alternative cost, and an unknown figure stays unknown, never zero", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const known = await alternative(book, "Two currencies");
    await sandboxBookStore(base(book), known.id, { now: () => LATER }).commit([
      { path: "editorial/runs/run-aaaaaaaaaaaa/run.json", content: fakeRun("run-aaaaaaaaaaaa", { calls: 2, inputTokens: 10, cachedInputTokens: 0, outputTokens: 5, cost: 0.5, currency: "USD", ms: 100 }), expectedHash: null },
      { path: "editorial/runs/run-bbbbbbbbbbbb/run.json", content: fakeRun("run-bbbbbbbbbbbb", { calls: 1, inputTokens: null, cachedInputTokens: 0, outputTokens: 3, cost: 0.2, currency: "EUR", ms: 50 }), expectedHash: null },
    ], "Two editorial runs");
    const broken = await alternative(book, "Broken run");
    await sandboxBookStore(base(book), broken.id, { now: () => LATER }).commit([{ path: "editorial/runs/run-cccccccccccc/run.json", content: "{ broken", expectedHash: null }], "A broken run");
    show(book);
    await waitFor(() => expect(items()).toHaveLength(2));

    const first = itemOf(known.id)!;
    expect(first).toHaveTextContent(t("sandbox.item.runs", { count: 2 }));
    expect(first).toHaveTextContent(t("sandbox.item.calls", { number: "3" }));
    // Dollars and euros are never summed.
    expect(first).toHaveTextContent(t("sandbox.item.costUnknown"));
    expect(first).toHaveTextContent(t("sandbox.item.unchanged"));

    const second = itemOf(broken.id)!;
    expect(second).toHaveTextContent(t("sandbox.item.runs", { count: 1 }));
    expect(second).toHaveTextContent(t("sandbox.item.callsUnknown"));
    expect(second).toHaveTextContent(t("sandbox.item.costUnknown"));
    expect(second).not.toHaveTextContent(t("sandbox.item.calls", { number: "0" }));
  });
});

describe("what the author does with the alternatives", () => {
  it("a second alternative never shows the files of the first (A77)", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "One", { [SCENE_A]: scene("001-a", 1, "SB1-ONLY: Mira drowns.") });
    const two = await alternative(book, "Two");
    show(book);
    await waitFor(() => expect(items()).toHaveLength(2));
    expect(itemOf(one.id)).toHaveTextContent(t("sandbox.item.changed", { count: 1 }));
    expect(itemOf(two.id)).toHaveTextContent(t("sandbox.item.unchanged"));

    fireEvent.click(action(itemOf(two.id)!, t("sandbox.item.open")));
    const view = await screen.findByRole("region", { name: "Two" });
    expect(await within(view).findByText(t("sandbox.files.empty"))).toBeInTheDocument();
    // Its editor reads the book's text, never the first alternative's.
    const editor = within(view).getByRole("region", { name: t("sandbox.editor.title") });
    await within(editor).findByRole("option", { name: SCENE_A });
    fireEvent.change(within(editor).getByLabelText(t("sandbox.editor.file")), { target: { value: SCENE_A } });
    fireEvent.click(within(editor).getByRole("button", { name: t("sandbox.editor.open") }));
    const text = await within(editor).findByLabelText(t("sandbox.editor.content", { path: SCENE_A }));
    expect((text as HTMLTextAreaElement).value).toContain("The author's first scene.");
    expect(view).not.toHaveTextContent("SB1-ONLY");

    fireEvent.click(within(view).getByRole("button", { name: t("sandbox.view.back") }));
    await waitFor(() => expect(items()).toHaveLength(2));
  });

  it("a copy keeps the files of the original and says where it comes from", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "One", { [SCENE_A]: scene("001-a", 1, "SB1: Mira drowns.") });
    show(book);
    await waitFor(() => expect(itemOf(one.id)).not.toBeNull());

    fireEvent.click(action(itemOf(one.id)!, t("sandbox.item.duplicate")));
    expect(await screen.findByText(t("sandbox.outcome.duplicated", { title: "One (copy)" }))).toBeInTheDocument();
    await waitFor(() => expect(titled("One (copy)")).not.toBeNull());
    const copy = titled("One (copy)")!;
    expect(copy).toHaveTextContent(t("sandbox.item.copyOf", { title: "One" }));
    expect(copy).toHaveTextContent(t("sandbox.item.changed", { count: 1 }));
    const listing = (await listSandboxes(base(book))).find((entry) => entry.manifest?.title === "One (copy)")!;
    expect(listing.manifest!.parent).toBe(one.id);
    expect((await sandboxBookStore(base(book), listing.id).read(SCENE_A))!.content).toContain("SB1: Mira drowns.");
    // The original is untouched, and still listed.
    expect((await sandboxBookStore(base(book), one.id).read(SCENE_A))!.content).toContain("SB1: Mira drowns.");
    expect(items()).toHaveLength(2);
  });

  it("archives an alternative: listed as archived, set aside, and read-only until restored", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor", FILES);
    const one = await alternative(book, "One");
    show(book);
    await waitFor(() => expect(itemOf(one.id)).not.toBeNull());
    fireEvent.click(action(itemOf(one.id)!, t("sandbox.item.archive")));
    expect(await screen.findByText(t("sandbox.outcome.archived", { title: "One" }))).toBeInTheDocument();
    await waitFor(() => expect(itemOf(one.id)).toHaveAttribute("data-status", "archived"));
    expect(itemOf(one.id)).toHaveTextContent(t("sandbox.status.archived"));

    fireEvent.click(action(itemOf(one.id)!, t("sandbox.item.open")));
    const view = await screen.findByRole("region", { name: "One" });
    expect(await within(view).findByText(t("sandbox.view.setAside", { status: t("sandbox.status.archived").toLocaleLowerCase() }))).toBeInTheDocument();
    expect(within(view).getByRole("button", { name: t("sandbox.runs.start") })).toBeDisabled();
  });
});
