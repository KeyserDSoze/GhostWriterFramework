import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSquads } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

const mocks = vi.hoisted(() => ({ local: null as null | { book: unknown; structure: unknown; branch: string }, toast: vi.fn() }));

vi.mock("@/hooks/useBookStructure", () => ({
  useBookStructure: () => ({ book: mocks.local?.book ?? null, structure: mocks.local?.structure ?? null, loading: false, error: undefined, reload: vi.fn() }),
}));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: mocks.local?.branch ?? "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast }), toast: mocks.toast }));

import i18n from "@/i18n";
import { TeamHubPage } from "@/pages/TeamHubPage";
import { accessibilityProblems } from "./helpers/a11y";

// The Team page of a book that is read: the six stage cards of the squads (three families, create and validate) and, on each member, who is active on this book.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
let local: LocalFirstBook;

async function openHub(language: "en" | "it" = "en") {
  await act(async () => { await i18n.changeLanguage(language); });
  local = await createLocalOnlyBook("The Glass Harbor", [{ path: "book.md", content: `---\ntype: book\nid: book\ntitle: The Glass Harbor\nlanguage: ${language}\ncanon: draft\n---\n\n# Book\n` }]);
  mocks.local = { book: local.book, structure: local.structure, branch: local.branch };
  render(
    <MemoryRouter initialEntries={[`/app/books/${local.book.id}/team`]}>
      <Routes><Route path="/app/books/:bookId/team" element={<TeamHubPage />} /></Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(document.querySelectorAll("[data-stage-card]")).toHaveLength(6), { timeout: 20_000 });
}

const card = (stage: string) => document.querySelector<HTMLElement>(`[data-stage-card="${stage}"]`)!;

beforeEach(async () => {
  await resetLocalWorkspace();
  mocks.toast.mockReset();
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS } });
});
afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("the Team page with its squads (%s)", (language) => {
  it("shows the six stage cards with the default squad of each family, its round in a few words, and the way to change, edit and use it", async () => {
    await openHub(language);
    const stages = [...document.querySelectorAll("[data-stage-card]")].map((element) => element.getAttribute("data-stage-card"));
    expect(stages).toEqual(["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"]);
    for (const stage of stages) {
      const element = card(stage!);
      expect(within(element).getByRole("heading", { level: 3 })).toHaveTextContent(t(`squads.stage.${stage}`));
      expect(element.querySelector("[data-round-squad]")?.textContent).toBe(language === "it" ? "Completa" : "Complete");
      expect(element.querySelector("[data-round-text]")).not.toBeNull();
      expect(within(element).getByRole("button", { name: t("squads.card.change") })).toBeEnabled();
      expect(within(element).getByRole("link", { name: t("squads.card.edit") })).toHaveAttribute("href", expect.stringMatching(/\/team\/squads\?squad=builtin-.+-complete$/));
      expect(within(element).getByRole("button", { name: t("squads.card.inUse") })).toBeDisabled();
      for (const control of within(element).getAllByRole("button")) expect(control.className).toMatch(/h-11/);
    }
    expect(accessibilityProblems()).toEqual([]);
  });

  it("says, on each member, who is active on this book", async () => {
    await openHub(language);
    await waitFor(() => expect(document.querySelectorAll("[data-team-active]")).toHaveLength(9));
    const line = (id: string) => document.querySelector(`[data-team-active="${id}"]`)!.textContent ?? "";
    expect(line("director")).toContain(t("teamHub.activeLabel"));
    expect(line("provocateurs")).toMatch(/\d+/);
    expect(line("evaluation-style")).toContain(t("teamHub.active.evaluationStyle"));
    expect(line("simulated-readers")).toMatch(/:/);
  });
});

describe("changing the squad of a family", () => {
  it("looks at another squad of the family on both its cards, and uses it as the default, kept in the book", async () => {
    await openHub();
    fireEvent.click(within(card("scripting-create")).getByRole("button", { name: t("squads.card.change") }));
    const select = within(card("scripting-create")).getByLabelText(t("squads.card.squad", { family: t("squads.family.scripting") })) as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual(["builtin-scripting-complete", "builtin-scripting-light", "builtin-scripting-minimal"]);
    fireEvent.change(select, { target: { value: "builtin-scripting-light" } });
    // Both stages of the family show it; nothing is saved yet.
    await waitFor(() => expect(card("scripting-validate").querySelector("[data-round-squad]")?.textContent).toBe("Light"));
    expect(card("scripting-create").querySelector("[data-stage-previewing]")).not.toBeNull();
    expect((await loadSquads(createBrowserBookStore(local.book, local.branch), { language: "en" })).defaults.scripting).toBe("builtin-scripting-complete");
    fireEvent.click(within(card("scripting-create")).getByRole("button", { name: t("squads.card.use") }));
    await waitFor(async () => expect((await loadSquads(createBrowserBookStore(local.book, local.branch), { language: "en" })).defaults.scripting).toBe("builtin-scripting-light"));
    await waitFor(() => expect(within(card("scripting-validate")).getByRole("button", { name: t("squads.card.inUse") })).toBeDisabled());
    expect(card("scripting-create").querySelector("[data-stage-previewing]")).toBeNull();
  });
});
