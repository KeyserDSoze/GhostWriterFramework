import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import { MobileSidebar, Sidebar } from "@/components/layout/Sidebar";
import { useNavGroupsStore } from "@/store/navGroupsStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUiStore } from "@/store/uiStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

type Menu = "desktop" | "mobile";
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ROOT = "/app/books/book-1";
const t = (key: string) => i18n.t(key) as string;

/**
 * The groups with a title above their rows (the ones of more than one page), in the order an author works, with the address of every row; Scripting, Writing and Team are one row each, drawn
 * without a title. The three environments come right after the book itself.
 */
const GROUPS: Array<[string, string[]]> = [
  ["nav.groupBook", [ROOT, `${ROOT}/dashboard`, `${ROOT}/memory`, `${ROOT}/settings`]],
  ["nav.groupDesign", [`${ROOT}/planning`, `${ROOT}/planning/bible`, `${ROOT}/planning/studio`, `${ROOT}/planning/network`, `${ROOT}/planning/memory`]],
  ["autopilot.title", [`${ROOT}/autopilot`, `${ROOT}/autopilot/settings`]],
];
/** The groups that start closed: their rows are there once the author opens them. */
const CLOSED: Array<[string, string[]]> = [
  ["nav.groupCheck", [`${ROOT}/reader`, `${ROOT}/audit`, `${ROOT}/export`]],
  ["nav.groupMaterials", [`${ROOT}/research`, `${ROOT}/annotations`, `${ROOT}/assets`]],
];
const SINGLE = [`${ROOT}/scripting`, `${ROOT}/writing`, `${ROOT}/team`];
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
  useNavGroupsStore.setState({ choices: {} });
  await i18n.changeLanguage("en");
});

afterEach(async () => {
  cleanup();
  useUiStore.setState({ sidebarCollapsed: false, quickJumpOpen: false });
  useNavGroupsStore.setState({ choices: {} });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe.each<Menu>(["desktop", "mobile"])("the menu of a book (%s)", (menu) => {
  it("is made of titled groups for the pages that go together, and of single rows for the three that stand alone", () => {
    open(menu, ROOT);
    // A title is a heading (a screen reader lists it, and jumps from one to the next), not only grey text.
    const titles = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent?.trim());
    expect(titles).toEqual([...GROUPS, ...CLOSED].map(([key]) => t(key)));
    for (const [key, entries] of GROUPS) expect(hrefs(group(key)), key).toEqual(entries);
    const menuOfBook = within(screen.getByRole("navigation", { name: BOOK.name }));
    for (const href of SINGLE) expect(menuOfBook.getAllByRole("link").map((link) => link.getAttribute("href"))).toContain(href);
    expect(menuOfBook.getByRole("link", { name: t("nav.groupScripting") })).toHaveAttribute("href", `${ROOT}/scripting`);
    expect(menuOfBook.getByRole("link", { name: t("nav.groupWriting") })).toHaveAttribute("href", `${ROOT}/writing`);
    expect(menuOfBook.getByRole("link", { name: t("nav.team") })).toHaveAttribute("href", `${ROOT}/team`);
  });

  const MEMBERS = ["team/squads", "director", "brainstormer", "ghostwriters", "researchers", "provocateurs", "guardians", "auditors", "evaluation-style", "simulated-readers"].map((member) => `${ROOT}/${member}`);

  it("keeps the Squads and the nine members under the Team row, closed until the author opens them", () => {
    open(menu, ROOT);
    for (const href of MEMBERS) expect(allHrefs()).not.toContain(href);
    const toggle = screen.getByRole("button", { name: /Team/, expanded: false });
    expect(toggle).toHaveAttribute("data-nav-branch", `${ROOT}/team`);
    expect(toggle.className).toMatch(/\[@media\(pointer:coarse\)\]:h-11/);
    fireEvent.click(toggle);
    const list = document.getElementById(toggle.getAttribute("aria-controls") ?? "") as HTMLElement;
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // The Squads come first, then the members as the Team page lists them; the row of the Team itself stays a link to the overview.
    expect(hrefs(list)).toEqual(MEMBERS);
    expect(within(list).getByRole("link", { name: t("nav.squads") })).toHaveAttribute("href", `${ROOT}/team/squads`);
    expect(screen.getByRole("link", { name: t("nav.team") })).toHaveAttribute("href", `${ROOT}/team`);
    fireEvent.click(screen.getByRole("button", { name: /Team/, expanded: true }));
    for (const href of MEMBERS) expect(allHrefs()).not.toContain(href);
  });

  it("remembers the Team branch for this book, and not for another", () => {
    const view = open(menu, ROOT);
    fireEvent.click(screen.getByRole("button", { name: /Team/, expanded: false }));
    expect(useNavGroupsStore.getState().choices[`${ROOT.split("/").pop()}:${ROOT}/team`]).toBe("open");
    view.unmount();
    open(menu, ROOT);
    expect(screen.getByRole("button", { name: /Team/ })).toHaveAttribute("aria-expanded", "true");
    expect(allHrefs()).toContain(`${ROOT}/team/squads`);
    cleanup();
    act(() => useNavGroupsStore.setState({ choices: { "book-2:/app/books/book-2/team": "open" } }));
    open(menu, ROOT);
    expect(screen.getByRole("button", { name: /Team/ })).toHaveAttribute("aria-expanded", "false");
  });

  it.each([
    [`${ROOT}/director`, `${ROOT}/director`],
    [`${ROOT}/team/squads`, `${ROOT}/team/squads`],
    [`${ROOT}/simulated-readers`, `${ROOT}/simulated-readers`],
  ])("opens the Team branch on a member (%s): the member is the page, the Team row the softer entry above it", (path, member) => {
    open(menu, path);
    const toggle = screen.getByRole("button", { name: /Team/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const menuOfBook = within(screen.getByRole("navigation", { name: BOOK.name }));
    const current = menuOfBook.getAllByRole("link").filter((link) => link.hasAttribute("aria-current"));
    expect(current.map((link) => [link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([[`${ROOT}/team`, "true"], [member, "page"]]);
    expect(current[1].classList.contains("bg-primary")).toBe(true);
    expect(current[0].classList.contains("bg-primary")).toBe(false);
  });

  it("opens the Team branch on the overview, and a branch closed by hand on its own page stays closed on that page", () => {
    open(menu, `${ROOT}/team`);
    const toggle = screen.getByRole("button", { name: /Team/ });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(allHrefs()).toContain(`${ROOT}/team/squads`);
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: /Team/ })).toHaveAttribute("aria-expanded", "false");
    expect(allHrefs()).not.toContain(`${ROOT}/team/squads`);
  });

  it("names the branch button after its entry, in the language of the app", () => {
    open(menu, ROOT, "it");
    expect(screen.getByRole("button", { name: i18n.t("nav.expandBranch", { name: i18n.t("nav.team") }) })).toBeInTheDocument();
  });

  it("keeps the canon after the groups, with the book's settings inside the Book group", () => {
    open(menu, ROOT);
    const links = allHrefs();
    const canon = CANON.map((href) => links.indexOf(href));
    expect(canon.every((index) => index > links.indexOf(`${ROOT}/team`)), "the canon after the menu of the book").toBe(true);
    expect(canon).toEqual([...canon].sort((a, b) => a - b));
    expect(canon[canon.length - 1] - canon[0]).toBe(CANON.length - 1);
    expect(hrefs(group("nav.groupBook"))).toContain(`${ROOT}/settings`);
    expect(screen.getAllByRole("link", { name: t("bookPage.characters") })).toHaveLength(1);
  });

  it("starts Check & publish and Materials closed, and opens them with the button of their title", () => {
    open(menu, ROOT);
    for (const [key, entries] of CLOSED) {
      expect(toggleOf(key)).toHaveAttribute("aria-expanded", "false");
      for (const href of entries) expect(allHrefs()).not.toContain(href);
    }
    fireEvent.click(toggleOf("nav.groupCheck"));
    expect(toggleOf("nav.groupCheck")).toHaveAttribute("aria-expanded", "true");
    expect(hrefs(group("nav.groupCheck"))).toEqual(CLOSED[0][1]);
  });

  it("calls the two pages of the autopilot Live and Configuration, each with its address, and the page of every book apart", () => {
    open(menu, ROOT);
    const autopilot = group("autopilot.title");
    expect(within(autopilot).getByRole("link", { name: t("nav.autopilotLive") })).toHaveAttribute("href", `${ROOT}/autopilot`);
    expect(within(autopilot).getByRole("link", { name: t("nav.autopilotSettings") })).toHaveAttribute("href", `${ROOT}/autopilot/settings`);
    expect(t("nav.autopilotLive")).toBe("Live");
    expect(t("nav.autopilotSettings")).toBe("Configuration");
    expect(screen.getByRole("link", { name: t("nav.autopilotAllBooks") })).toHaveAttribute("href", "/app/autopilot");
  });

  it.each([
    [`${ROOT}/planning`, "nav.outline"],
    [`${ROOT}/planning/bible`, "nav.bible"],
    [`${ROOT}/planning/studio`, "nav.studio"],
    [`${ROOT}/planning/network`, "nav.network"],
    [`${ROOT}/planning/memory`, "nav.memory"],
    [`${ROOT}/memory`, "nav.bookMemory"],
    [`${ROOT}/autopilot`, "nav.autopilotLive"],
    [`${ROOT}/autopilot/settings`, "nav.autopilotSettings"],
    [`${ROOT}/scripting`, "nav.groupScripting"],
    [`${ROOT}/writing`, "nav.groupWriting"],
    [`${ROOT}/team`, "nav.team"],
    [ROOT, "nav.bookOverview"],
  ])("marks the page that is open (%s) with aria-current=page, and only that one, looking it", (path, key) => {
    open(menu, path);
    const menuOfBook = screen.getByRole("navigation", { name: BOOK.name });
    const current = within(menuOfBook).getAllByRole("link").filter((link) => link.hasAttribute("aria-current"));
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(t(key));
    expect(current[0]).toHaveAttribute("aria-current", "page");
    expect(current[0]).toHaveAttribute("href", path);
    expect(current[0].classList.contains("bg-primary")).toBe(true);
  });

  it.each([
    [`${ROOT}/scripting/003-the-wreck`, "nav.groupScripting"],
    [`${ROOT}/chapters/003-the-wreck`, "nav.groupWriting"],
    [`${ROOT}/chapters/003-the-wreck/paragraphs/2/workspace/draft`, "nav.groupWriting"],
  ])("marks the entry above a page that is under it (%s) with aria-current=true, softer, and opens nothing else", (path, key) => {
    open(menu, path);
    const menuOfBook = screen.getByRole("navigation", { name: BOOK.name });
    const current = within(menuOfBook).getAllByRole("link").filter((link) => link.hasAttribute("aria-current"));
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveAccessibleName(t(key));
    expect(current[0]).toHaveAttribute("aria-current", "true");
    expect(current[0].classList.contains("bg-primary")).toBe(false);
  });

  it("opens the group of a page that is open even when the author closed it, and leaves the others as they were left", () => {
    act(() => useNavGroupsStore.setState({ choices: { autopilot: "closed", design: "closed", check: "open" } }));
    open(menu, `${ROOT}/autopilot/settings`);
    expect(toggleOf("autopilot.title")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: t("nav.autopilotSettings") })).toHaveAttribute("aria-current", "page");
    expect(toggleOf("nav.groupDesign")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: t("nav.bible") })).not.toBeInTheDocument();
    expect(toggleOf("nav.groupCheck")).toHaveAttribute("aria-expanded", "true");
  });

  it.each([
    [`${ROOT}/research/rome`, "nav.groupMaterials"],
    [`${ROOT}/audit`, "nav.groupCheck"],
    [`${ROOT}/reader`, "nav.groupCheck"],
  ])("opens the group that starts closed on one of its pages (%s)", (path, key) => {
    open(menu, path);
    expect(toggleOf(key)).toHaveAttribute("aria-expanded", "true");
  });

  it("collapses a group with the button of its title, says so with aria-expanded, and remembers it on this device", () => {
    const view = open(menu, ROOT);
    const button = toggleOf("nav.groupDesign");
    expect(button).toHaveAttribute("aria-expanded", "true");
    const list = document.getElementById(button.getAttribute("aria-controls") ?? "") as HTMLElement;
    expect(list, "the button names what it opens and closes").not.toBeNull();
    expect(within(list).getByRole("link", { name: t("nav.bible") })).toBeVisible();

    fireEvent.click(button);
    expect(toggleOf("nav.groupDesign")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: t("nav.bible") })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("narrarium-nav-groups") ?? "{}").state?.choices).toEqual({ design: "closed" });

    // The next visit on this device finds it as it was left.
    view.unmount();
    open(menu, ROOT);
    expect(toggleOf("nav.groupDesign")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggleOf("nav.groupDesign"));
    expect(toggleOf("nav.groupDesign")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: t("nav.bible") })).toBeInTheDocument();
  });

  it("remembers a group that starts closed as the author opened it, and a group left alone as it starts", () => {
    const view = open(menu, ROOT);
    fireEvent.click(toggleOf("nav.groupMaterials"));
    expect(JSON.parse(localStorage.getItem("narrarium-nav-groups") ?? "{}").state?.choices).toEqual({ materials: "open" });
    view.unmount();
    open(menu, ROOT);
    expect(toggleOf("nav.groupMaterials")).toHaveAttribute("aria-expanded", "true");
    expect(toggleOf("nav.groupCheck")).toHaveAttribute("aria-expanded", "false");
    expect(toggleOf("nav.groupDesign")).toHaveAttribute("aria-expanded", "true");
  });

  it("has buttons that show where the focus is, and are reached with the keyboard as any button", () => {
    open(menu, ROOT);
    for (const [key] of [...GROUPS, ...CLOSED]) {
      const button = toggleOf(key);
      expect(button.tagName).toBe("BUTTON");
      expect(button).toHaveAttribute("type", "button");
      expect(button.className).toMatch(/focus-visible:ring-2/);
      expect(button.closest("h2"), "the button is the title").not.toBeNull();
    }
  });

  it("offers Go to… at the top of the menu of the book, and it opens the quick jump", () => {
    open(menu, ROOT);
    const jump = screen.getByRole("button", { name: new RegExp(t("nav.quickJump").replace("…", "")) });
    expect(jump.className).toMatch(/min-h-11/);
    expect(useUiStore.getState().quickJumpOpen).toBe(false);
    fireEvent.click(jump);
    expect(useUiStore.getState().quickJumpOpen).toBe(true);
    // It comes before the first group.
    expect(jump.compareDocumentPosition(group("nav.groupBook")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says it in Italian with the names the owner confirmed", async () => {
    await i18n.changeLanguage("it");
    open(menu, ROOT, "it");
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent?.trim())).toEqual(["Libro", "Progettazione", "Autopilot", "Verifica e pubblicazione", "Materiali"]);
    const names = (key: string) => within(group(key)).queryAllByRole("link").map((link) => link.textContent?.trim());
    expect(names("nav.groupBook")).toEqual(["Panoramica", "Dashboard", "Memoria del libro", "Impostazioni libro"]);
    expect(names("nav.groupDesign")).toEqual(["Sinossi", "Bibbia", "Studio", "Rete narrativa", "Registro delle decisioni"]);
    expect(names("autopilot.title")).toEqual(["In diretta", "Configurazione"]);
    const menuOfBook = within(screen.getByRole("navigation", { name: BOOK.name }));
    for (const name of ["Scripting", "Scrittura", "Squadra"]) expect(menuOfBook.getByRole("link", { name })).toBeInTheDocument();
    fireEvent.click(toggleOf("nav.groupCheck"));
    fireEvent.click(toggleOf("nav.groupMaterials"));
    expect(names("nav.groupCheck")).toEqual(["Reader", "Audit", "Esporta"]);
    expect(names("nav.groupMaterials")).toEqual(["Ricerche", "Appunti", "Asset"]);
  });
});

describe("the other menus", () => {
  it("keep the entries of the settings as they were", () => {
    open("desktop", "/app/settings/ai-router");
    expect(screen.queryByRole("region", { name: t("nav.groupBook") })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: t("settingsSection.aiRouterTitle") })).toHaveAttribute("aria-current", "page");
  });

  it("show the groups of the book on the pages of its chapters too, with the Writing entry marked as the one that holds them", () => {
    open("desktop", `${ROOT}/chapters/001-start`);
    expect(group("nav.groupBook")).toBeInTheDocument();
    for (const [key] of [...GROUPS]) expect(within(group(key)).queryAllByRole("link").filter((link) => link.hasAttribute("aria-current"))).toEqual([]);
    expect(screen.getByRole("link", { name: t("nav.groupWriting") })).toHaveAttribute("aria-current", "true");
  });
});

vi.setConfig({ testTimeout: 60_000 });
