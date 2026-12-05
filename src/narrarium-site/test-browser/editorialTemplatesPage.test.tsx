import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinEditorialTemplates } from "narrarium-engine";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { liveAccountTemplates } from "@/editorial/accountTemplates";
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
import { EditorialTemplatesPage } from "@/pages/EditorialTemplatesPage";
import { accessibilityProblems } from "./helpers/a11y";

// «Run presets»: the built-in recipes (read and duplicated), the author's own (created, edited, duplicated, deleted, kept in the account's settings), the estimate of a run
// started from one, the problems the engine finds said next to their field, and «Start with this preset», which opens the launcher of the Studio filled with it.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
let local: LocalFirstBook;

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

async function openPage(language: "en" | "it" = "en") {
  await act(async () => { await i18n.changeLanguage(language); });
  local = await createLocalOnlyBook("The Glass Harbor", [{ path: "book.md", content: `---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: ${language}\ncanon: draft\n---\n\n# Book\n` }]);
  mocks.local = { book: local.book, structure: local.structure, branch: local.branch };
  render(
    <MemoryRouter initialEntries={[`/app/books/${local.book.id}/planning/presets`]}>
      <Routes>
        <Route path="/app/books/:bookId/planning/presets" element={<EditorialTemplatesPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(item("builtin-full")).toBeTruthy(), { timeout: 20_000 });
}

const item = (id: string) => document.querySelector<HTMLButtonElement>(`[data-template-item="${id}"]`)!;
const nameField = () => screen.getByLabelText(t("editorialTemplates.editor.name")) as HTMLInputElement;
const own = () => liveAccountTemplates(useSettingsStore.getState().settings.editorialTemplates);
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.reload.mockReset();
  mocks.toast.mockReset();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the run presets page (%s)", (language) => {
  it("lists the built-in presets in the language, read-only, with an estimate, and no problems of an accessible page", async () => {
    await openPage(language);
    const builtin = builtinEditorialTemplates(language);
    for (const template of builtin) await waitFor(() => expect(item(template.id)).toBeTruthy());
    expect(item(builtin[0].id).textContent).toContain(builtin[0].name);
    // The first one is shown: Complete, read-only, whole.
    await screen.findByText(t("editorialTemplates.readonly"));
    expect(document.querySelector("[data-template-builtin-badge]")).toHaveTextContent(t("editorialTemplates.builtinBadge"));
    expect(screen.getByLabelText(t("editorialTemplates.editor.name"))).toBeDisabled();
    expect(screen.queryByRole("button", { name: t("editorialTemplates.actions.save") })).toBeNull();
    expect(screen.queryByRole("button", { name: t("editorialTemplates.actions.delete") })).toBeNull();
    expect(document.querySelector("[data-template-estimate-calls]")).not.toBeNull();
    expect(accessibilityProblems()).toEqual([]);
  });

  it("shows the Light preset as the engine defines it: two readers and the Director, no Provocateurs, and a smaller estimate than Complete", async () => {
    await openPage(language);
    await waitFor(() => expect(item("builtin-full")).toBeTruthy());
    const calls = () => /\d+/.exec(document.querySelector("[data-template-estimate-calls]")!.textContent ?? "") ;
    const maxOf = () => { const numbers = [...(document.querySelector("[data-template-estimate-calls]")!.textContent ?? "").matchAll(/\d+/g)].map((match) => Number(match[0])); return numbers[numbers.length - 1]; };
    const full = maxOf();
    expect(calls()).not.toBeNull();
    fireEvent.click(item("builtin-light"));
    await waitFor(() => expect(maxOf()).toBeLessThan(full));
    const readers = screen.getByRole("group", { name: t("editorialRuns.dialog.participants.readers") });
    expect(within(readers).getAllByRole("checkbox").filter((box) => (box as HTMLInputElement).checked)).toHaveLength(2);
    const provocateurs = screen.getByRole("group", { name: t("editorialRuns.dialog.participants.provocateurs") });
    expect(within(provocateurs).queryAllByRole("checkbox").filter((box) => (box as HTMLInputElement).checked)).toHaveLength(0);
  });
});

describe("making and keeping the author's presets", () => {
  it("creates a preset, validates it, saves it in the account's settings, edits it, duplicates it and deletes it", async () => {
    await openPage();
    await waitFor(() => expect(item("builtin-full")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: t("editorialTemplates.actions.new") }));

    // A new preset has no name: it says so and cannot be saved.
    const save = () => screen.getByRole("button", { name: t("editorialTemplates.actions.save") }) as HTMLButtonElement;
    await waitFor(() => expect(nameField()).toBeEnabled());
    expect(save()).toBeDisabled();
    expect(document.querySelector("[data-template-problems]")).toHaveTextContent(t("editorialTemplates.problems.nameMissing"));
    expect(nameField()).toHaveAccessibleDescription(expect.stringContaining(t("editorialTemplates.problems.nameMissing")));

    type(nameField(), "Quick look");
    // The engine's problems are said next to their field: too many rounds.
    const rounds = screen.getByLabelText(t("editorialRuns.dialog.rounds.count")) as HTMLSelectElement;
    type(rounds, "3");
    expect(save()).toBeEnabled();
    // No kind of work: a problem of its own.
    const firstKind = screen.getByRole("checkbox", { name: t("editorialRuns.preset.chapter-design.label") });
    fireEvent.click(firstKind);
    expect(document.querySelector("[data-template-problems]")).toHaveTextContent(t("editorialTemplates.problems.kindsMissing"));
    expect(save()).toBeDisabled();
    fireEvent.click(firstKind);
    fireEvent.click(screen.getByRole("checkbox", { name: t("editorialRuns.preset.chapter-writing.label") }));
    const objective = screen.getByLabelText(t("editorialRuns.dialog.objective.label"));
    type(objective, "x".repeat(4001));
    expect(objective).toHaveAccessibleDescription(expect.stringContaining(t("editorialRuns.problems.objective", { max: 4000 })));
    expect(save()).toBeDisabled();
    type(objective, "Keep it tight.");
    fireEvent.click(save());

    await waitFor(() => expect(own()).toHaveLength(1));
    const [saved] = own();
    expect(saved.template).toMatchObject({ name: "Quick look", kinds: ["chapter-design", "chapter-writing"], request: { objective: "Keep it tight.", rounds: { count: 3 } } });
    expect(saved.template && "scope" in saved.template.request).toBe(false);
    expect(useSettingsStore.getState().settings.editorialTemplates?.version).toBe(1);
    expect(item(saved.id)).toBeTruthy();

    // Edited: only the changed preset is replaced.
    type(nameField(), "Quick look 2");
    fireEvent.click(save());
    await waitFor(() => expect(own()[0].template?.name).toBe("Quick look 2"));
    expect(own()).toHaveLength(1);

    // Duplicated: a second one of her own, named as a copy.
    fireEvent.click(screen.getByRole("button", { name: t("editorialTemplates.actions.duplicate") }));
    await waitFor(() => expect(own()).toHaveLength(2));
    expect(own()[1].template?.name).toBe(t("editorialTemplates.copyName", { name: "Quick look 2" }));
    expect(own()[1].id).not.toBe(own()[0].id);

    // Deleted after a confirmation: a tombstone in the settings, and the preset is gone from the list.
    const copyId = own()[1].id;
    fireEvent.click(screen.getByRole("button", { name: t("editorialTemplates.actions.delete") }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialTemplates.deleteDialog.confirm") }));
    await waitFor(() => expect(own()).toHaveLength(1));
    expect(useSettingsStore.getState().settings.editorialTemplates?.entries?.find((entry) => entry.id === copyId)?.deletedAt).toBeTruthy();
    expect(item(copyId)).toBeNull();
  });

  it("duplicates a built-in preset as what it shows for the kind of work, ready to edit", async () => {
    await openPage();
    await waitFor(() => expect(item("builtin-light")).toBeTruthy());
    fireEvent.click(item("builtin-light"));
    await screen.findByText(t("editorialTemplates.readonly"));
    fireEvent.click(screen.getByRole("button", { name: t("editorialTemplates.actions.duplicate") }));
    await waitFor(() => expect(own()).toHaveLength(1));
    const copy = own()[0].template!;
    expect(copy.name).toBe(t("editorialTemplates.copyName", { name: "Light" }));
    expect(copy.request.rounds).toMatchObject({ count: 2, mode: "up-to" });
    expect(copy.request.participants).toMatchObject({ provocateurs: [], guardians: [] })
    expect(copy.request.participants?.auditors ?? []).toEqual([]);
    expect(copy.request.participants?.readers).toEqual(["standard-general", "standard-plot"]);
    expect(copy.kinds).not.toContain("book-review");
    // The copy can be changed.
    await waitFor(() => expect(nameField()).toBeEnabled());
  });

  it("starts the launcher of the Studio filled with the preset, for the kind of work chosen", async () => {
    await openPage();
    await waitFor(() => expect(item("builtin-light")).toBeTruthy());
    fireEvent.click(item("builtin-light"));
    await screen.findByText(t("editorialTemplates.readonly"));
    type(screen.getByLabelText(t("editorialTemplates.actions.startFor")), "chapter-writing");
    fireEvent.click(screen.getByRole("button", { name: t("editorialTemplates.actions.start") }));
    expect((await screen.findByTestId("where")).textContent).toBe(`/app/books/${local.book.id}/planning/studio?editorial=chapter-writing&template=builtin-light`);
  });
});
