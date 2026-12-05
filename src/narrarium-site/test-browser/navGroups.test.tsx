import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { MobileSidebar, Sidebar } from "@/components/layout/Sidebar";
import { OUTLINE_PAGE_READY, bookMenuGroupOf, bookMenuGroups } from "@/components/layout/bookMenu";
import { useNavGroupsStore } from "@/store/navGroupsStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

type Menu = "desktop" | "mobile";
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ROOT = "/app/books/book-1";
const t = (key: string) => i18n.t(key) as string;

/**
 * The groups the owner chose, in his order, with the address of every entry (the Outline after the Dashboard, the notes of the book after the reader); the three
 * environments of the book (mandate 2 §2: Design, Scripting, Writing) come right after the book itself.
 */
const GROUPS: Array<[string, string[]]> = [
  ["nav.groupBook", [ROOT, `${ROOT}/dashboard`]],
  ["nav.groupDesign", [`${ROOT}/planning`, `${ROOT}/planning/bible`, `${ROOT}/planning/studio`, `${ROOT}/planning/presets`, `${ROOT}/planning/network`]],
  ["nav.groupScripting", [`${ROOT}/scripting`]],
  ["nav.groupWriting", [`${ROOT}/writing`]],
  ["nav.groupMemory", [`${ROOT}/memory`, `${ROOT}/planning/memory`]],
  ["autopilot.title", [`${ROOT}/autopilot`, `${ROOT}/autopilot/settings`]],
  ["nav.groupProfiles", [`${ROOT}/director`, `${ROOT}/brainstormer`, `${ROOT}/ghostwriters`, `${ROOT}/provocateurs`, `${ROOT}/guardians`, `${ROOT}/researchers`]],
  ["nav.groupEvaluation", [`${ROOT}/auditors`, `${ROOT}/evaluation-style`, `${ROOT}/simulated-readers`]],
  ["nav.groupTools", [`${ROOT}/reader`, `${ROOT}/annotations`, `${ROOT}/export`, `${ROOT}/audit`, `${ROOT}/research`, `${ROOT}/assets`]],
];
const CANON = ["characters", "locations", "factions", "items", "timelines", "secrets"].map((section) => `${ROOT}#${section}`);

function open(menu: Menu, path: string, language: "en" | "it" = "en") {
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK], ui: { ...DEFAULT_SETTINGS.ui, language } } });
  const Component = menu === "desktop" ? Sidebar : MobileSidebar;
  return render(<MemoryRouter initialEntries={[path]}><Component /></MemoryRouter>);
}

const group = (key: string) => screen.getByRole("region", { name: t(key) });
const toggleOf = (key: string) => within(group(key)).getByRole("button", { name: t(key) });
const hrefs = (root: HTMLElement) => within(root).queryAllByRole("link").map((link) => link.getAttribute("href"));
const allHrefs = () => screen.getAllByRole("link").map((link) => link.getAttribute("href"));

beforeEach(async () => {
  localStorage.clear();
  useNavGroupsStore.setState({ collapsed: [] });
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  useUiStore.setState({ sidebarCollapsed: false });
  useNavGroupsStore.setState({ collapsed: [] });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe.each<Menu>(["desktop", "mobile"])("the menu of a book (%s)", (menu) => {
  it("is made of titled groups, in the order the owner chose: Book, Autopilot, Profiles, Tools", async () => {
    open(menu, ROOT);
    // A title is a heading (a screen reader lists it, and jumps from one to the next), not only grey text.
    const titles = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent?.trim());
    expect(titles).toEqual(GROUPS.map(([key]) => t(key)));
    for (const [key, entries] of GROUPS) expect(hrefs(group(key)), key).toEqual(entries);
  });

  it("keeps the canon as it was, after the groups, and puts the settings of the book at the bottom of the menu of the book, apart", () => {
    open(menu, ROOT);
    const links = allHrefs();
    const lastGroupEntry = links.indexOf(`${ROOT}/assets`);
    const settings = links.indexOf(`${ROOT}/settings`);
    const canon = CANON.map((href) => links.indexOf(href));
    expect(canon.every((index) => index > settings), "the canon after the menu of the book").toBe(true);
    expect(canon).toEqual([...canon].sort((a, b) => a - b));
    expect(canon[canon.length - 1] - canon[0]).toBe(CANON.length - 1);
    expect(settings).toBeGreaterThan(lastGroupEntry);
    // Apart: not in a group of its own, nor in one of the others.
    for (const [key] of GROUPS) expect(hrefs(group(key))).not.toContain(`${ROOT}/settings`);
    expect(screen.getByRole("link", { name: t("bookPage.bookSettings") })).toHaveAttribute("href", `${ROOT}/settings`);
    expect(screen.getAllByRole("link", { name: t("bookPage.characters") })).toHaveLength(1);
  });

  it("calls the two pages of the autopilot Live and Configuration, each with its address", () => {
    open(menu, ROOT);
    const autopilot = group("autopilot.title");
    expect(within(autopilot).getByRole("link", { name: t("nav.autopilotLive") })).toHaveAttribute("href", `${ROOT}/autopilot`);
    expect(within(autopilot).getByRole("link", { name: t("nav.autopilotSettings") })).toHaveAttribute("href", `${ROOT}/autopilot/settings`);
    expect(t("nav.autopilotLive")).toBe("Live");
    expect(t("nav.autopilotSettings")).toBe("Configuration");
  });

  it("puts the Synopsis, Bible and Studio directly in Design navigation", () => {
    open(menu, `${ROOT}/planning/bible`);
    const planning = group("nav.groupDesign");
    expect(within(planning).getByRole("link", { name: t("nav.outline") })).toHaveAttribute("href", `${ROOT}/planning`);
    expect(within(planning).getByRole("link", { name: t("nav.bible") })).toHaveAttribute("href", `${ROOT}/planning/bible`);
    expect(within(planning).getByRole("link", { name: t("nav.studio") })).toHaveAttribute("href", `${ROOT}/planning/studio`);
    expect(within(planning).getByRole("link", { name: t("nav.bible") })).toHaveAttribute("aria-current", "page");
  });

  it.each([
    [`${ROOT}/planning`, "nav.outline"],
    [`${ROOT}/planning/bible`, "nav.bible"],
    [`${ROOT}/planning/studio`, "nav.studio"],
    [`${ROOT}/planning/presets`, "nav.runPresets"],
    [`${ROOT}/autopilot`, "nav.autopilotLive"],
    [`${ROOT}/autopilot/settings`, "nav.autopilotSettings"],
    [`${ROOT}/director`, "director.title"],
    [ROOT, "nav.bookOverview"],
  ])("marks the page that is open (%s) with aria-current, and only that one", (path, key) => {
    open(menu, path);
    const menuOfBook = screen.getByRole("navigation", { name: BOOK.name });
    const current = within(menuOfBook).getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page");
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(t(key));
    expect(current[0]).toHaveAttribute("href", path);
    // The highlight says the same thing: the entry that is current is the one that looks it.
    expect(within(menuOfBook).getAllByRole("link").filter((link) => link.classList.contains("bg-primary"))).toEqual(current);
  });

  it("collapses a group with the button of its title, says so with aria-expanded, and remembers it on this device", () => {
    const view = open(menu, ROOT);
    const button = toggleOf("nav.groupTools");
    expect(button).toHaveAttribute("aria-expanded", "true");
    const list = document.getElementById(button.getAttribute("aria-controls") ?? "") as HTMLElement;
    expect(list, "the button names what it opens and closes").not.toBeNull();
    expect(within(list).getByRole("link", { name: t("audit.title") })).toBeVisible();

    fireEvent.click(button);
    expect(toggleOf("nav.groupTools")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: t("audit.title") })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("narrarium-nav-groups") ?? "{}").state?.collapsed).toEqual(["tools"]);

    // The next visit on this device finds it as it was left.
    view.unmount();
    open(menu, ROOT);
    expect(toggleOf("nav.groupTools")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggleOf("nav.groupTools"));
    expect(toggleOf("nav.groupTools")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: t("audit.title") })).toBeInTheDocument();
  });

  it("always opens the group of the page that is open, even when it was collapsed", () => {
    act(() => useNavGroupsStore.setState({ collapsed: ["autopilot", "profiles"] }));
    open(menu, `${ROOT}/autopilot/settings`);
    expect(toggleOf("autopilot.title")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: t("nav.autopilotSettings") })).toHaveAttribute("aria-current", "page");
    // The other groups stay as the author left them.
    expect(toggleOf("nav.groupProfiles")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: t("director.title") })).not.toBeInTheDocument();
  });

  it("opens the Tools on the page of one research, which is one of its pages", () => {
    act(() => useNavGroupsStore.setState({ collapsed: ["tools"] }));
    open(menu, `${ROOT}/research/rome`);
    expect(toggleOf("nav.groupTools")).toHaveAttribute("aria-expanded", "true");
  });

  it("has buttons that show where the focus is, and are reached with the keyboard as any button", () => {
    open(menu, ROOT);
    for (const [key] of GROUPS) {
      const button = toggleOf(key);
      expect(button.tagName).toBe("BUTTON");
      expect(button).toHaveAttribute("type", "button");
      expect(button.className).toMatch(/focus-visible:ring-2/);
      expect(button.closest("h2"), "the button is the title").not.toBeNull();
    }
  });

  it("says it in Italian with the names the owner confirmed", async () => {
    await i18n.changeLanguage("it");
    open(menu, ROOT, "it");
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent?.trim())).toEqual(["Libro", "Progettazione", "Scripting", "Scrittura", "Memoria", "Autopilot", "Profili", "Valutazione", "Strumenti"]);
    const names = (key: string) => within(group(key)).getAllByRole("link").map((link) => link.textContent?.trim());
    expect(names("nav.groupBook")).toEqual(["Panoramica", "Dashboard"]);
    expect(names("nav.groupDesign")).toEqual(["Sinossi", "Bibbia", "Studio", "Giri preimpostati", "Rete narrativa"]);
    expect(names("nav.groupScripting")).toEqual(["Script per capitolo"]);
    expect(names("nav.groupWriting")).toEqual(["Manoscritto"]);
    expect(names("nav.groupMemory")).toEqual(["Memoria del libro", "Registro delle decisioni"]);
    expect(names("autopilot.title")).toEqual(["In diretta", "Configurazione"]);
    expect(names("nav.groupProfiles")).toEqual(["Direttore", "Brainstormer", "Ghostwriter", "Provocatori", "Guardiani", "Ricercatori"]);
    expect(names("nav.groupEvaluation")).toEqual(["Auditor", "Stile di valutazione", "Lettori simulati"]);
    expect(names("nav.groupTools")).toEqual(["Reader", "Appunti", "Esporta", "Audit", "Ricerche", "Asset"]);
    expect(screen.getByRole("link", { name: "Impostazioni libro" })).toHaveAttribute("href", `${ROOT}/settings`);
  });
});

describe("the Planning workspace", () => {
  it("has its own group with direct Synopsis, Bible and Studio destinations", () => {
    expect(OUTLINE_PAGE_READY).toBe(true);
    open("desktop", ROOT);
    const planning = bookMenuGroups("book-1").find((entry) => entry.id === "planning");
    expect(planning?.items.map((item) => item.href)).toEqual([`${ROOT}/planning`, `${ROOT}/planning/bible`, `${ROOT}/planning/studio`, `${ROOT}/planning/presets`, `${ROOT}/planning/network`]);
    expect(planning?.items.map((item) => item.labelKey)).toEqual(["nav.outline", "nav.bible", "nav.studio", "nav.runPresets", "nav.network"]);
    expect([i18n.getFixedT("en")("nav.runPresets"), i18n.getFixedT("it")("nav.runPresets")]).toEqual(["Run presets", "Giri preimpostati"]);
    expect([i18n.getFixedT("en")("nav.outline"), i18n.getFixedT("it")("nav.outline")]).toEqual(["Synopsis", "Sinossi"]);
    expect([i18n.getFixedT("en")("nav.bible"), i18n.getFixedT("it")("nav.bible")]).toEqual(["Bible", "Bibbia"]);
  });

  it("opens its group, and marks the Synopsis as current, on its page", () => {
    open("desktop", `${ROOT}/planning`);
    expect(within(group("nav.groupDesign")).getByRole("link", { name: t("nav.outline") })).toHaveAttribute("aria-current", "page");
  });

  it("leaves the groups as they were without it", () => {
    const groups = bookMenuGroups("book-1", { outlineReady: false });
    expect(groups.map((entry) => entry.id)).toEqual(["book", "scripting", "writing", "memory", "autopilot", "profiles", "evaluation", "tools"]);
    const planningHrefs = new Set([`${ROOT}/planning`, `${ROOT}/planning/bible`, `${ROOT}/planning/studio`, `${ROOT}/planning/presets`, `${ROOT}/planning/network`, `${ROOT}/planning/memory`]);
    expect(groups.flatMap((entry) => entry.items.map((item) => item.href))).toEqual(GROUPS.flatMap(([, entries]) => entries).filter((href) => !planningHrefs.has(href)));
  });
});

describe("the Memory group", () => {
  it("holds the book memory and, beside it, the decision register that was a view of Design, each with its address and its name in both languages", () => {
    const memory = bookMenuGroups("book-1").find((entry) => entry.id === "memory");
    expect(memory?.titleKey).toBe("nav.groupMemory");
    expect(memory?.items.map((item) => [item.labelKey, item.href])).toEqual([["nav.bookMemory", `${ROOT}/memory`], ["nav.memory", `${ROOT}/planning/memory`]]);
    expect([i18n.getFixedT("en")("nav.groupMemory"), i18n.getFixedT("it")("nav.groupMemory")]).toEqual(["Memory", "Memoria"]);
    expect([i18n.getFixedT("en")("nav.bookMemory"), i18n.getFixedT("it")("nav.bookMemory")]).toEqual(["Book memory", "Memoria del libro"]);
    expect([i18n.getFixedT("en")("nav.memory"), i18n.getFixedT("it")("nav.memory")]).toEqual(["Decision register", "Registro delle decisioni"]);
    expect(bookMenuGroups("book-1").find((entry) => entry.id === "planning")?.items.map((item) => item.href)).not.toContain(`${ROOT}/planning/memory`);
  });

  it.each([`${ROOT}/memory`, `${ROOT}/planning/memory`])("opens its group on %s, even when it was collapsed, and marks that page as current", (path) => {
    useNavGroupsStore.setState({ collapsed: ["memory"] });
    open("desktop", path);
    const current = within(group("nav.groupMemory")).getByRole("link", { current: "page" });
    expect(current).toHaveAttribute("href", path);
    expect(bookMenuGroupOf(bookMenuGroups("book-1"), path)).toBe("memory");
  });
});

describe("the three environments (B01)", () => {
  it("are three groups of the menu of every book, each with a page of its own, in English and in Italian", () => {
    const groups = bookMenuGroups("book-1");
    expect(groups.slice(1, 4).map((entry) => [entry.id, entry.titleKey])).toEqual([["planning", "nav.groupDesign"], ["scripting", "nav.groupScripting"], ["writing", "nav.groupWriting"]]);
    expect([i18n.getFixedT("en")("nav.groupDesign"), i18n.getFixedT("it")("nav.groupDesign")]).toEqual(["Design", "Progettazione"]);
    expect([i18n.getFixedT("en")("nav.groupScripting"), i18n.getFixedT("it")("nav.groupScripting")]).toEqual(["Scripting", "Scripting"]);
    expect([i18n.getFixedT("en")("nav.groupWriting"), i18n.getFixedT("it")("nav.groupWriting")]).toEqual(["Writing", "Scrittura"]);
    open("desktop", `${ROOT}/scripting`);
    expect(within(group("nav.groupScripting")).getByRole("link", { name: t("nav.scriptingHub") })).toHaveAttribute("aria-current", "page");
  });

  it("open Writing on every page of a chapter, and Scripting on the Scripts of a chapter, even when they were collapsed", () => {
    const groups = bookMenuGroups("book-1");
    expect(bookMenuGroupOf(groups, `${ROOT}/chapters/001-start`)).toBe("writing");
    expect(bookMenuGroupOf(groups, `${ROOT}/chapters/001-start/paragraphs/1/workspace/draft`)).toBe("writing");
    expect(bookMenuGroupOf(groups, `${ROOT}/writing`)).toBe("writing");
    expect(bookMenuGroupOf(groups, `${ROOT}/scripting/001-start`)).toBe("scripting");
    expect(bookMenuGroupOf(groups, `${ROOT}/planning/studio`)).toBe("planning");
    act(() => useNavGroupsStore.setState({ collapsed: ["writing", "scripting"] }));
    open("desktop", `${ROOT}/chapters/001-start`);
    expect(toggleOf("nav.groupWriting")).toHaveAttribute("aria-expanded", "true");
    expect(toggleOf("nav.groupScripting")).toHaveAttribute("aria-expanded", "false");
  });

  it("lead from the menu of a chapter to its Scripts in Scripting, not to a tab of the prose", () => {
    open("desktop", `${ROOT}/chapters/001-start`);
    expect(screen.getByRole("link", { name: t("nav.scriptsIndex") })).toHaveAttribute("href", `${ROOT}/scripting/001-start`);
  });
});

describe("the Brainstormer", () => {
  it("is in the Profiles group, after the director, and the menu of the book stays around its page with its entry marked as the current one", () => {
    expect(bookMenuGroups("book-1").find((entry) => entry.id === "profiles")?.items.map((item) => item.labelKey)).toEqual(["director.title", "nav.brainstormer", "ghostwriters.title", "routing.task.provocateurs", "routing.task.guardians", "nav.researchers"]);
    open("desktop", `${ROOT}/brainstormer`);
    expect(within(group("nav.groupProfiles")).getByRole("link", { name: t("nav.brainstormer") })).toHaveAttribute("aria-current", "page");
    for (const [key] of GROUPS) expect(group(key)).toBeInTheDocument();
    expect([i18n.getFixedT("en")("nav.brainstormer"), i18n.getFixedT("it")("nav.brainstormer")]).toEqual(["Brainstormer", "Brainstormer"]);
  });
});

describe("the other menus", () => {
  it("keep the entries of the settings as they were", () => {
    open("desktop", "/app/settings/ai-router");
    expect(screen.queryByRole("region", { name: t("nav.groupBook") })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("settingsSection.aiRouterTitle") })).toHaveAttribute("aria-current", "page");
  });

  it("show the groups of the book on the pages of its chapters too, with nothing marked as open in them", () => {
    open("desktop", `${ROOT}/chapters/001-start`);
    expect(group("nav.groupBook")).toBeInTheDocument();
    for (const [key] of GROUPS) expect(within(group(key)).queryAllByRole("link").filter((link) => link.hasAttribute("aria-current"))).toEqual([]);
  });
});

vi.setConfig({ testTimeout: 60_000 });
