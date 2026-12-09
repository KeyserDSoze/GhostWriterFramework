import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { QuickJumpDialog } from "@/components/layout/QuickJumpDialog";
import { chapterNumberQuery, searchQuickJump, type QuickJumpItem } from "@/components/layout/quickJumpModel";
import { useBooksStore } from "@/store/booksStore";
import { useNavigationHistoryStore } from "@/store/navigationHistoryStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ROOT = "/app/books/book-1";
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

const structure = {
  chapters: [
    { slug: "001-the-wall", title: "The Wall at Dusk", paragraphs: [{ number: "001", title: "Lanterns" }] },
    { slug: "007-the-wreck", title: "The Wreck", paragraphs: [{ number: "001", title: "Low tide" }] },
    { slug: "017-salt", title: "Salt in the Lungs", paragraphs: [] },
  ],
  characters: [{ path: "characters/mira-vale.md", name: "Mira Vale" }],
  locations: [{ path: "locations/old-glassworks.md", name: "The Old Glassworks" }],
  factions: [], items: [], timelines: [], secrets: [],
  researchFiles: [{ path: "research/tides.md", sha: "x", slug: "tides", title: "How tides fail walls" }],
};

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function open(path = `${ROOT}/planning`) {
  useUiStore.setState({ quickJumpOpen: true });
  return render(<MemoryRouter initialEntries={[path]}><QuickJumpDialog /><Where /></MemoryRouter>);
}

const input = () => screen.getByRole("combobox", { name: t("quickJump.title") });
const options = () => within(screen.getByRole("listbox")).getAllByRole("option").map((option) => option.textContent ?? "");

beforeEach(async () => {
  localStorage.clear();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK] } });
  useBooksStore.setState({ structures: { "book-1": structure as never } });
  useNavigationHistoryStore.setState({ current: null, previous: null, recent: [] });
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  useUiStore.setState({ quickJumpOpen: false });
  useBooksStore.setState({ structures: {} });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe("the search of the quick jump", () => {
  const items: QuickJumpItem[] = [
    { id: "a", label: "Synopsis", subtitle: "Design", path: "/a", kind: "page" },
    { id: "b", label: "7 · The Wreck", subtitle: "Chapter overview", path: "/b", kind: "chapter", chapter: 7 },
    { id: "c", label: "Chapter 7 · Design", subtitle: "The Wreck", path: "/c", kind: "chapterEnvironment", chapter: 7 },
    { id: "d", label: "17 · Salt in the Lungs", subtitle: "Chapter overview", path: "/d", kind: "chapter", chapter: 17 },
    { id: "e", label: "Seven Winds", subtitle: "Canon", path: "/e", kind: "canon" },
    { id: "f", label: "Décor", subtitle: "Canon", path: "/f", kind: "canon" },
  ];

  it.each([["7", 7], ["chapter 7", 7], ["Capitolo 12", 12], ["cap. 3", 3], ["ch12", 12], ["seven", null], ["7 winds", null], ["", null]])("reads %s as the chapter %s", (query, number) => {
    expect(chapterNumberQuery(query)).toBe(number);
  });

  it("puts a typed chapter number first, with its environments, and not every title that holds the digit", () => {
    expect(searchQuickJump(items, "7").map((item) => item.id)).toEqual(["b", "c"]);
  });

  it("finds by name without case or accents, with the start of the label first", () => {
    expect(searchQuickJump(items, "DECOR").map((item) => item.id)).toEqual(["f"]);
    expect(searchQuickJump(items, "wreck").map((item) => item.id)).toEqual(["b", "c"]);
    expect(searchQuickJump(items, "design").map((item) => item.id)).toEqual(["c", "a"]);
    expect(searchQuickJump(items, "zzz")).toEqual([]);
    expect(searchQuickJump(items, "")).toHaveLength(items.length);
  });
});

describe("«Go to…»", () => {
  it("is a dialog named for what it does, with a combobox and a list of options, and the focus in the field", () => {
    open();
    expect(screen.getByRole("dialog", { name: t("quickJump.title") })).toBeInTheDocument();
    expect(input()).toHaveFocus();
    expect(input()).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    expect(input()).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0].id);
    for (const option of screen.getAllByRole("option")) expect(option.className).toMatch(/min-h-11/);
  });

  it("shows, with nothing typed, the places worked at last, then the pages of the book (the Team among them, the members under it not)", () => {
    act(() => useNavigationHistoryStore.setState({ recent: [
      { pathname: `${ROOT}/chapters/007-the-wreck`, label: "The Wreck", kind: "chapter", bookId: "book-1", updatedAt: 2 },
      { pathname: "/app/books/other/chapters/001-x", label: "Another book", kind: "chapter", bookId: "other", updatedAt: 1 },
    ] }));
    open();
    const shown = options();
    expect(shown[0]).toContain("The Wreck");
    expect(shown[0]).toContain(t("quickJump.kind.recent"));
    expect(shown.some((text) => text.includes("Another book"))).toBe(false);
    expect(shown.some((text) => text.startsWith(t("nav.team")))).toBe(true);
    expect(shown.some((text) => text.startsWith(t("nav.outline")))).toBe(true);
  });

  it("opens a chapter by its number, and offers its Design, Scripting and Writing", () => {
    open();
    fireEvent.change(input(), { target: { value: "7" } });
    const shown = options();
    expect(shown).toHaveLength(4);
    expect(shown[0]).toContain("7 · The Wreck");
    expect(shown.slice(1).map((text) => text.split(t("bookPage.chapters"))[0])).toEqual([
      `${t("quickJump.chapterIn", { number: 7, environment: t("environmentSwitcher.design") })}The Wreck`,
      `${t("quickJump.chapterIn", { number: 7, environment: t("environmentSwitcher.scripting") })}The Wreck`,
      `${t("quickJump.chapterIn", { number: 7, environment: t("environmentSwitcher.writing") })}The Wreck`,
    ]);
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(screen.getByTestId("where")).toHaveTextContent(`${ROOT}/planning`);
  });

  it("goes where the arrows and Enter say, and closes", () => {
    open();
    fireEvent.change(input(), { target: { value: "wreck" } });
    expect(options()[0]).toContain("7 · The Wreck");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(screen.getByTestId("where")).toHaveTextContent(`${ROOT}/chapters/007-the-wreck`);
    expect(useUiStore.getState().quickJumpOpen).toBe(false);
  });

  it.each([
    ["mira", `${ROOT}/canon/characters/mira-vale`],
    ["glassworks", `${ROOT}/canon/locations/old-glassworks`],
    ["tides", `${ROOT}/research/tides`],
    ["director", `${ROOT}/director`],
    ["squads", `${ROOT}/team/squads`],
    ["decision", `${ROOT}/planning/memory`],
    ["lanterns", `${ROOT}/chapters/001-the-wall/paragraphs/001`],
  ])("finds %s and opens %s", (query, path) => {
    open();
    fireEvent.change(input(), { target: { value: query } });
    fireEvent.click(screen.getAllByRole("option")[0]);
    expect(screen.getByTestId("where")).toHaveTextContent(path);
  });

  it("says when nothing matches, and when the chapter asked for does not exist", () => {
    open();
    fireEvent.change(input(), { target: { value: "qqqq" } });
    expect(screen.getByRole("status")).toHaveTextContent(t("quickJump.empty"));
    fireEvent.change(input(), { target: { value: "99" } });
    expect(screen.getByRole("status")).toHaveTextContent(t("quickJump.noChapter", { number: 99 }));
  });

  it("closes with Escape", () => {
    open();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(useUiStore.getState().quickJumpOpen).toBe(false);
  });

  it("is named in Italian", async () => {
    await i18n.changeLanguage("it");
    open();
    expect(screen.getByRole("dialog", { name: "Vai a…" })).toBeInTheDocument();
    fireEvent.change(input(), { target: { value: "7" } });
    expect(options()[1]).toContain("Capitolo 7 · Progettazione");
  });

  it("opens nothing outside a book", () => {
    open("/app/books");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("the places the author worked at", () => {
  it("keep the last eight, newest first, each once, and are kept on this device", () => {
    const record = useNavigationHistoryStore.getState().record;
    for (let index = 1; index <= 10; index += 1) record({ pathname: `${ROOT}/chapters/${index}`, label: `Chapter ${index}`, kind: "chapter", bookId: "book-1", updatedAt: index });
    record({ pathname: `${ROOT}/chapters/5`, label: "Chapter 5", kind: "chapter", bookId: "book-1", updatedAt: 11 });
    const recent = useNavigationHistoryStore.getState().recent.map((entry) => entry.label);
    expect(recent).toEqual(["Chapter 5", "Chapter 10", "Chapter 9", "Chapter 8", "Chapter 7", "Chapter 6", "Chapter 4", "Chapter 3"]);
    expect(JSON.parse(localStorage.getItem("narrarium-recent-places") ?? "{}").state.recent).toHaveLength(8);
  });
});
