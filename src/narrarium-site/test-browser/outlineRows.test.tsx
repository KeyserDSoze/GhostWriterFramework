import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { outlineChapterPath, serializeOutlineBook, serializeOutlineChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { openMenu, polyfillRadix } from "./helpers/radix";
import { entryRow, expandEntry } from "./helpers/outlineRows";

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  structure: null as unknown,
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: BOOK, structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});

import i18n from "@/i18n";
import "@/i18n/outline";
import { OutlinePage } from "@/pages/OutlinePage";
import { useSaveStore } from "@/store/saveStore";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const LONG = "Mira follows the lie of the sea wall through the glassworks and the cellar. ".repeat(8);

async function open(count = 5) {
  const files: Record<string, string> = { "outline/book.md": serializeOutlineBook({ body: "A harbor of glass." }) };
  for (let number = 1; number <= count; number += 1) files[outlineChapterPath(number)] = serializeOutlineChapter({ number, title: `Title ${number}`, body: number === 2 ? LONG : `Body ${number}.`, origin: "author" });
  mocks.store = new MemoryBookStore(files);
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [{ slug: "night-owl", path: "ghostwriters/night-owl.md", name: "Night Owl" }], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(<MemoryRouter initialEntries={["/app/books/book-1/planning"]}><Routes><Route path="/app/books/:bookId/planning/*" element={<OutlinePage />} /></Routes></MemoryRouter>);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(entryRow(1)).not.toBeNull());
}
const toggle = (number: number) => entryRow(number).querySelector<HTMLButtonElement>("[data-outline-toggle]")!;
const openRows = () => [...document.querySelectorAll("[data-outline-open]")].map((row) => row.getAttribute("data-outline-entry"));

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});
afterEach(async () => {
  cleanup();
  useSaveStore.setState({ current: null });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("a chapter of the Synopsis is a row that opens into its editor", () => {
  it("draws a closed row with its number, its title and the first lines of what happens, and no field at all", async () => {
    await open();
    expect(document.querySelectorAll("[data-outline-entry]")).toHaveLength(5);
    expect(document.querySelectorAll("[data-outline-field]"), "a closed row draws no editor").toHaveLength(0);
    expect(toggle(1)).toHaveTextContent(`${t("outline.entry.heading", { number: 1 })} — Title 1`);
    expect(entryRow(1).querySelector("[data-outline-excerpt]")).toHaveTextContent("Body 1.");
    // The excerpt of a long entry is cut at a word.
    const excerpt = entryRow(2).querySelector("[data-outline-excerpt]")!.textContent!;
    expect(excerpt.endsWith("…")).toBe(true);
    expect(excerpt.length).toBeLessThan(LONG.length);
    expect(entryRow(1).querySelector("[data-outline-chip]")).toHaveAttribute("data-outline-chip");
  });

  it("opens one chapter at a time, with aria-expanded and aria-controls on its title, and gives the focus back to the row when it closes", async () => {
    await open();
    expect(toggle(1)).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle(1));
    expect(toggle(1)).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(toggle(1).getAttribute("aria-controls")!)!;
    expect(panel).toContainElement(screen.getByLabelText(t("outline.entry.body", { number: 1 })));
    expect(entryRow(1).querySelector("[data-outline-excerpt]"), "opened, the row does not repeat the text").toBeNull();

    fireEvent.click(toggle(3));
    expect(openRows()).toEqual(["3"]);
    expect(toggle(1)).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(within(entryRow(3)).getByRole("button", { name: t("outline.entry.close") }));
    expect(openRows()).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(toggle(3)));
  });

  it("keeps what was typed in a chapter that is closed: the row says it is unsaved and offers its Save", async () => {
    await open();
    fireEvent.change(within(entryRow(1)).queryByLabelText(t("outline.entry.title", { number: 1 })) ?? (expandEntry(1), screen.getByLabelText(t("outline.entry.title", { number: 1 }))), { target: { value: "Changed" } });
    fireEvent.click(toggle(2));
    expect(openRows()).toEqual(["2"]);
    const row = entryRow(1);
    expect(row.querySelector("[data-outline-chip]")).toHaveAttribute("data-outline-chip", "unsaved");
    expect(within(row).getByRole("button", { name: t("outline.entry.save", { number: 1 }) })).toBeEnabled();
    expect(useSaveStore.getState().current?.dirty).toBe(true);
    fireEvent.click(toggle(1));
    expect(screen.getByLabelText(t("outline.entry.title", { number: 1 }))).toHaveValue("Changed");
  });

  it("goes to the neighbours with Previous and Next, and says why a button is off at the ends of the list", async () => {
    await open();
    expandEntry(1);
    const previous = within(entryRow(1)).getByRole("button", { name: t("outline.entry.noPrevious") });
    expect(previous).toBeDisabled();
    fireEvent.click(within(entryRow(1)).getByRole("button", { name: t("outline.entry.nextOf", { number: 2 }) }));
    await waitFor(() => expect(openRows()).toEqual(["2"]));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(t("outline.entry.title", { number: 2 }))));
    expandEntry(5);
    expect(within(entryRow(5)).getByRole("button", { name: t("outline.entry.noNext") })).toBeDisabled();
  });

  it("moves the opened chapter with Alt+ArrowDown and keeps it open where it lands", async () => {
    await open();
    expandEntry(2);
    fireEvent.keyDown(screen.getByLabelText(t("outline.entry.body", { number: 2 })), { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(mocks.store.files.get(outlineChapterPath(3))).toContain("Title 2"));
    await waitFor(() => expect(openRows()).toEqual(["3"]));
  });

  it("keeps the rare parts of an opened chapter behind a line that says what is inside, each a disclosure", async () => {
    await open();
    expandEntry(1);
    const ghostwriter = within(entryRow(1)).getByRole("button", { name: new RegExp(t("outline.entry.ghostwriterLabel")) });
    expect(ghostwriter).toHaveAttribute("aria-expanded", "false");
    expect(ghostwriter, "the line says the ghostwriter in use").toHaveTextContent(t("outline.entry.ghostwriterDefault"));
    expect(ghostwriter).toHaveAttribute("aria-controls");
    fireEvent.click(ghostwriter);
    expect(ghostwriter).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("combobox", { name: t("outline.entry.ghostwriter", { number: 1 }) })).toBeInTheDocument();
    const design = within(entryRow(1)).getByRole("button", { name: /Design of chapter 1/ });
    expect(design).toHaveAttribute("aria-expanded", "false");
    expect(design).toHaveTextContent(t("outline.design.empty"));
    expect(within(entryRow(1)).getByText(/Persistent instructions for/)).toBeInTheDocument();
  });

  it("shows the bulk bar only while something is selected", async () => {
    await open();
    const bar = () => screen.queryByRole("group", { name: t("environments.consolidation.barLabel") });
    expect(bar()).toBeNull();
    fireEvent.click(within(entryRow(1)).getByRole("checkbox", { name: t("environments.consolidation.select", { number: 1 }) }));
    expect(bar()).not.toBeNull();
    expect(within(bar()!).getByText(t("environments.consolidation.selection", { count: 1 }))).toBeInTheDocument();
    fireEvent.click(within(bar()!).getByRole("button", { name: t("environments.consolidation.clear") }));
    expect(bar()).toBeNull();
  });

  it("keeps the moves, inserts and deletion of a row in its menu, so nothing of the old card is out of reach", async () => {
    await open();
    const menu = openMenu(within(entryRow(3)).getByRole("button", { name: t("outline.entry.more", { number: 3 }) }));
    for (const name of [t("outline.entry.moveUp"), t("outline.entry.moveDown"), t("outline.entry.insertBefore"), t("outline.entry.insertAfter"), t("outline.entry.editorialRun"), t("outline.entry.remove")]) expect(within(menu).getByRole("menuitem", { name })).toBeInTheDocument();
  });
});
