import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinSquads, loadSquads } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

const mocks = vi.hoisted(() => ({
  local: null as null | { book: unknown; structure: unknown; branch: string },
  reload: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({
  useBookStructure: () => ({ book: mocks.local?.book ?? null, structure: mocks.local?.structure ?? null, loading: false, error: undefined, reload: mocks.reload }),
}));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: mocks.local?.branch ?? "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { SquadsPage } from "@/pages/SquadsPage";
import { accessibilityProblems } from "./helpers/a11y";

// «Squads»: the built-in ones (read and duplicated), the author's own (created, edited, duplicated, deleted — several for each family), the default of each family, kept in the book's own files
// (`editorial/squads/`), with the round in words beside the editor and every problem said next to its field. No profile is edited here.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
let local: LocalFirstBook;

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

async function openPage(language: "en" | "it" = "en", search = "") {
  await act(async () => { await i18n.changeLanguage(language); });
  local = await createLocalOnlyBook("The Glass Harbor", [{ path: "book.md", content: `---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: ${language}\ncanon: draft\n---\n\n# Book\n` }]);
  mocks.local = { book: local.book, structure: local.structure, branch: local.branch };
  render(
    <MemoryRouter initialEntries={[`/app/books/${local.book.id}/team/squads${search}`]}>
      <Routes>
        <Route path="/app/books/:bookId/team/squads" element={<SquadsPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(item("builtin-writing-complete")).toBeTruthy(), { timeout: 20_000 });
}

const item = (id: string) => document.querySelector<HTMLButtonElement>(`[data-squad-item="${id}"]`)!;
const ownItems = () => [...document.querySelectorAll<HTMLButtonElement>("[data-squad-item^='sq-']")];
const nameField = () => screen.getByLabelText(t("squads.editor.name")) as HTMLInputElement;
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const filesOf = async () => (await createBrowserBookStore(local.book, local.branch).list()).map((entry) => entry.path).filter((path) => path.startsWith("editorial/squads/"));
const loaded = () => loadSquads(createBrowserBookStore(local.book, local.branch), { language: "en" });

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.reload.mockReset();
  mocks.toast.mockReset();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the squads page (%s)", (language) => {
  it("lists the nine built-in squads by family, in the language, read-only, with the round in words and the problems of an accessible page", async () => {
    await openPage(language);
    for (const squad of builtinSquads(language)) expect(item(squad.id).textContent).toContain(squad.name);
    expect(document.querySelectorAll("[data-squad-family]")).toHaveLength(3);
    expect(screen.getAllByRole("heading", { level: 2 }).slice(0, 3).map((heading) => heading.textContent)).toEqual(["design", "scripting", "writing"].map((family) => t(`squads.family.${family}`)));
    // The default of each family is Complete.
    expect(item("builtin-design-complete").querySelector("[data-squad-default-badge]")).not.toBeNull();
    expect(item("builtin-design-light").querySelector("[data-squad-default-badge]")).toBeNull();
    // The first one is shown, read-only, whole.
    expect(document.querySelector("[data-squad-builtin-badge]")).toHaveTextContent(t("squads.page.builtinBadge"));
    expect(nameField()).toBeDisabled();
    expect(screen.queryByRole("button", { name: t("squads.page.save") })).toBeNull();
    expect(screen.queryByRole("button", { name: t("squads.page.delete") })).toBeNull();
    expect(screen.getByText(t("squads.page.readOnly"))).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector("[data-round-explainer]")).not.toBeNull());
    expect(await screen.findByRole("region", { name: new RegExp(t("squads.stage.design-create")) })).toBeInTheDocument();
    expect(accessibilityProblems()).toEqual([]);
  });
});

describe("making and keeping several squads for a family", () => {
  it("duplicates a built-in squad into the book's own file, edits it, saves it, and a second squad of the family sits beside it", async () => {
    await openPage();
    fireEvent.click(item("builtin-writing-light"));
    await waitFor(() => expect(nameField()).toHaveValue("Light"));
    click(t("squads.page.duplicate"));
    await waitFor(() => expect(ownItems()).toHaveLength(1));
    const first = ownItems()[0].getAttribute("data-squad-item")!;
    expect(nameField()).toHaveValue(t("squads.page.copyName", { name: "Light" }));
    expect(nameField()).toBeEnabled();
    expect(await filesOf()).toEqual([`editorial/squads/${first}.yml`]);

    type(nameField(), "Writing — easy");
    click(t("squads.page.save"));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith({ title: t("squads.page.messages.saved") }));
    await waitFor(async () => expect((await loaded()).squads.find((squad) => squad.id === first)?.name).toBe("Writing — easy"));

    // A second squad of the same family, from another built-in.
    fireEvent.click(item("builtin-writing-complete"));
    await waitFor(() => expect(nameField()).toHaveValue("Complete"));
    click(t("squads.page.duplicate"));
    await waitFor(() => expect(ownItems()).toHaveLength(2));
    type(nameField(), "Writing — full");
    click(t("squads.page.save"));
    await waitFor(async () => expect((await loaded()).squads.filter((squad) => squad.family === "writing" && !squad.builtin).map((squad) => squad.name).sort()).toEqual(["Writing — easy", "Writing — full"]));
    const writing = within(document.querySelector("[data-squad-family='writing']") as HTMLElement);
    expect(writing.getAllByRole("button")).toHaveLength(5);
    expect((await filesOf())).toHaveLength(2);
  });

  it("creates a new squad from a built-in one with the family chosen, validates it, and saves it with its own id", async () => {
    await openPage();
    click(t("squads.page.new"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(t("squads.editor.family")), { target: { value: "scripting" } });
    fireEvent.change(within(dialog).getByLabelText(t("squads.page.fromBuiltin")), { target: { value: "builtin-scripting-minimal" } });
    fireEvent.click(within(dialog).getByRole("button", { name: t("squads.page.new") }));
    await waitFor(() => expect(nameField()).toHaveValue(t("squads.page.newName")));
    expect((screen.getByLabelText(t("squads.editor.family")) as HTMLSelectElement).value).toBe("scripting");
    // A name is needed: said next to the field, and Save is off.
    type(nameField(), "");
    expect(nameField()).toBeInvalid();
    expect(nameField()).toHaveAccessibleDescription(t("squads.editor.problems.name"));
    expect(screen.getByRole("button", { name: t("squads.page.save") })).toBeDisabled();
    type(nameField(), "Quick Scripts");
    click(t("squads.page.save"));
    await waitFor(async () => expect((await loaded()).squads.some((squad) => squad.name === "Quick Scripts" && squad.family === "scripting")).toBe(true));
    const saved = (await loaded()).squads.find((squad) => squad.name === "Quick Scripts")!;
    expect(saved.id).toMatch(/^sq-[0-9a-f]{8}$/);
    expect(saved.create.readers).toEqual({ mode: "auto", count: 0 });
    // Once the squad exists its family cannot change.
    await waitFor(() => expect(screen.getByLabelText(t("squads.editor.family"))).toBeDisabled());
  });

  it("sets the default of a family, which is kept in `_defaults.yml`, and shows it on the list", async () => {
    await openPage();
    fireEvent.click(item("builtin-design-light"));
    await waitFor(() => expect(nameField()).toHaveValue("Light"));
    click(t("squads.page.setDefault", { family: t("squads.family.design") }));
    await waitFor(async () => expect((await loaded()).defaults.design).toBe("builtin-design-light"));
    expect(await filesOf()).toContain("editorial/squads/_defaults.yml");
    await waitFor(() => expect(item("builtin-design-light").querySelector("[data-squad-default-badge]")).not.toBeNull());
    expect(item("builtin-design-complete").querySelector("[data-squad-default-badge]")).toBeNull();
    expect(screen.queryByRole("button", { name: t("squads.page.setDefault", { family: t("squads.family.design") }) })).toBeNull();
  });

  it("deletes the author's squad after a confirmation, and the default of its family goes back to Complete", async () => {
    await openPage();
    fireEvent.click(item("builtin-scripting-minimal"));
    await waitFor(() => expect(nameField()).toHaveValue("Minimal"));
    click(t("squads.page.duplicate"));
    await waitFor(() => expect(ownItems()).toHaveLength(1));
    click(t("squads.page.setDefault", { family: t("squads.family.scripting") }));
    await waitFor(async () => expect((await loaded()).defaults.scripting).toMatch(/^sq-/));
    click(t("squads.page.delete"));
    fireEvent.click(await screen.findByRole("button", { name: t("squads.page.deleteDialog.confirm") }));
    await waitFor(() => expect(ownItems()).toHaveLength(0));
    expect((await loaded()).defaults.scripting).toBe("builtin-scripting-complete");
    expect((await filesOf()).filter((path) => !path.endsWith("_defaults.yml"))).toEqual([]);
  });
});

describe("editing the lineups", () => {
  async function ownCopy(from = "builtin-writing-complete") {
    await openPage();
    fireEvent.click(item(from));
    await waitFor(() => expect(document.querySelector("[data-squad-builtin-badge]")).not.toBeNull());
    click(t("squads.page.duplicate"));
    await waitFor(() => expect(ownItems()).toHaveLength(1));
    await waitFor(() => expect(nameField()).toBeEnabled());
  }

  it("says the problem of a score next to its field and keeps the squad from being saved", async () => {
    await ownCopy();
    const director = screen.getAllByLabelText(t("squads.editor.passesAt.director"))[0] as HTMLInputElement;
    type(director, "11");
    expect(director).toBeInvalid();
    expect(director).toHaveAccessibleDescription(t("squads.editor.problems.score_range"));
    expect(screen.getByRole("button", { name: t("squads.page.save") })).toBeDisabled();
    expect(document.querySelector("[data-squad-problems]")).toHaveTextContent(t("squads.editor.problems.score_range"));
    type(director, "9.5");
    expect(director).not.toBeInvalid();
    expect(screen.getByRole("button", { name: t("squads.page.save") })).toBeEnabled();
  });

  it("allows zero readers and zero auditors, and the explainer says it in words", async () => {
    await ownCopy("builtin-design-light");
    const readers = screen.getByRole("radio", { name: t("squads.editor.readers.byNumber") });
    fireEvent.click(readers);
    const count = await screen.findByLabelText(t("squads.editor.readers.count"));
    type(count, "0");
    // The readers' target stays: a warning, never an error.
    await waitFor(() => expect(document.querySelector("[data-squad-problem='warning']")).not.toBeNull());
    expect(screen.getByRole("button", { name: t("squads.page.save") })).toBeEnabled();
    await waitFor(() => expect(document.querySelector("[data-round-explainer]")?.textContent ?? "").toMatch(/No readers vote/));
    expect(document.querySelector("[data-round-explainer]")?.textContent ?? "").toMatch(/No auditors/);
  });

  it("refuses a validation decided by the author when no reader votes, in words, next to the choice", async () => {
    await ownCopy("builtin-scripting-minimal");
    fireEvent.click(screen.getByRole("tab", { name: new RegExp(t("squads.kind.validate")) }));
    fireEvent.click(await screen.findByRole("radio", { name: t("squads.editor.decides.author") }));
    await waitFor(() => expect(screen.getByRole("button", { name: t("squads.page.save") })).toBeDisabled());
    expect(document.querySelector("[data-squad-problems]")).toHaveTextContent(t("squads.editor.problems.director-only"));
    fireEvent.click(screen.getByRole("radio", { name: t("squads.editor.decides.director") }));
    await waitFor(() => expect(document.querySelector("[data-squad-problems]")).toBeNull());
  });

  it("edits only the lineup it shows: the Create and the Validate tabs keep their own fields", async () => {
    await ownCopy("builtin-design-complete");
    const rounds = () => screen.getByLabelText(t("squads.editor.rounds.count")) as HTMLSelectElement;
    type(rounds(), "5");
    fireEvent.click(screen.getByRole("tab", { name: new RegExp(t("squads.kind.validate")) }));
    await waitFor(() => expect(screen.getByRole("radio", { name: t("squads.editor.decides.director") })).toBeInTheDocument());
    expect(rounds().value).toBe("2");
    type(rounds(), "3");
    fireEvent.click(screen.getByRole("tab", { name: new RegExp(t("squads.kind.create")) }));
    await waitFor(() => expect(rounds().value).toBe("5"));
    click(t("squads.page.save"));
    await waitFor(async () => {
      const squad = (await loaded()).squads.find((entry) => !entry.builtin)!;
      expect([squad.create.round.count, squad.validate.round.count]).toEqual([5, 3]);
    });
  });

  it("chooses the Provocateurs by room, and links each chosen member to its own page without editing it", async () => {
    await ownCopy();
    const group = document.querySelector("[data-squad-lineup='create'] [data-squad-members$='/provocateurs']") as HTMLElement;
    fireEvent.click(within(group).getByRole("button", { name: t("squads.editor.room.apply", { name: t("squads.editor.room.creative-room") }) }));
    const chips = group.querySelector("[data-squad-chips]")!;
    expect(chips.querySelectorAll("a").length).toBeGreaterThan(0);
    for (const link of chips.querySelectorAll("a")) {
      expect(link.getAttribute("href")).toMatch(/\/provocateurs$/);
      expect(link.getAttribute("aria-label")).toMatch(/^Edit .+'s profile$/);
    }
    // No profile field anywhere in the editor.
    expect(screen.queryByLabelText(/persona|mandate|temperament/i)).toBeNull();
  });

  it("opens the squad the address asks for", async () => {
    await openPage("en", "?squad=builtin-scripting-light");
    await waitFor(() => expect(nameField()).toHaveValue("Light"));
    expect(item("builtin-scripting-light")).toHaveAttribute("aria-current", "true");
  });

  it("has a tab list that moves with the arrow keys", async () => {
    await openPage();
    const create = screen.getByRole("tab", { name: new RegExp(t("squads.kind.create")) });
    expect(create).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(create, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: new RegExp(t("squads.kind.validate")) })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", screen.getByRole("tab", { name: new RegExp(t("squads.kind.validate")) }).id);
  });
});

describe("on a phone", () => {
  it("folds the lineup into accordions (Who, Rounds, Passes at), one column, with touch-sized controls", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: /max-width: 639px/.test(query), media: query, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false }));
    await openPage();
    const lineup = document.querySelector("[data-squad-lineup='create']") as HTMLElement;
    const toggles = within(lineup).getAllByRole("button", { expanded: true }).concat(within(lineup).getAllByRole("button", { expanded: false }));
    const names = toggles.map((button) => button.textContent ?? "");
    for (const key of ["squads.editor.who.title", "squads.editor.rounds.title", "squads.editor.passesAt.title"]) expect(names.some((name) => name.includes(t(key)))).toBe(true);
    const rounds = within(lineup).getByRole("button", { name: new RegExp(t("squads.editor.rounds.title")) });
    expect(rounds).toHaveAttribute("aria-expanded", "false");
    expect(rounds.className).toMatch(/min-h-11/);
    fireEvent.click(rounds);
    expect(rounds).toHaveAttribute("aria-expanded", "true");
    expect(within(lineup).getByLabelText(t("squads.editor.rounds.count"))).toBeInTheDocument();
    // The explainer is a collapsible bar at the bottom.
    const bar = screen.getByRole("button", { name: t("squads.editor.explainer") });
    expect(bar).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(bar);
    expect(bar).toHaveAttribute("aria-expanded", "true");
  });
});
