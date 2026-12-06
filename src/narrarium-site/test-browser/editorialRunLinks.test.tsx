import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runStatePath } from "narrarium-engine";

const mocks = vi.hoisted(() => ({
  runtime: null as unknown as { start: ReturnType<typeof vi.fn>; assertEditorialStartReady: ReturnType<typeof vi.fn>; describeError: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> },
}));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import EditorialRunsSection from "@/components/editorial/EditorialRunsSection";
import { EDITORIAL_LINK_OBJECTIVE_MAX, editorialRunHref, readEditorialLink } from "@/editorial/links";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useAutopilotStore } from "@/autopilot/store";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// Other pages start an editorial run on what they show (a chapter, an issue of the network, an idea of the memory, findings of the Audit) with a
// link to the Studio: the launcher opens with the preset, the chapter, the objective and the mode the link names, and the link is used once.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BASE = "https://narrarium.test";
const CHAPTERS = [{ number: 1, title: "The Gate", slug: "001-the-gate", scenes: [{ slug: "001-arrival", title: "Arrival" }] }];

function Where() {
  const location = useLocation();
  return <span data-testid="where">{`${location.pathname}${location.search}${location.hash}`}</span>;
}

function showAt(book: LocalFirstBook, url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/app/books/:bookId/planning/studio" element={<><EditorialRunsSection book={book.book} branch={book.branch} entries={[]} chapters={CHAPTERS} language="en" /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

// While the launcher is open (a modal dialog), the rest of the page is hidden from assistive technologies: the section is found among the hidden too.
const section = () => screen.getByRole("region", { name: t("editorialRuns.section.title"), hidden: true });
const launcher = () => screen.findByRole("dialog", { name: t("editorialRuns.dialog.title") });
const where = () => screen.getByTestId("where").textContent;
const studio = (book: LocalFirstBook) => `/app/books/${book.book.id}/planning/studio`;

beforeEach(async () => {
  await resetLocalWorkspace();
  await i18n.changeLanguage("en");
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  mocks.runtime = {
    start: vi.fn(async () => undefined),
    assertEditorialStartReady: vi.fn(async () => undefined),
    describeError: vi.fn((error: unknown) => (error instanceof Error ? error.message : String(error))),
    refresh: vi.fn(async () => null),
  };
});

afterEach(async () => {
  cleanup();
  useAutopilotStore.setState({ views: {} });
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the link that starts an editorial run", () => {
  it("names the preset, the chapter, the objective and the mode, encoded, and reads back the same", () => {
    const objective = "Make it darker & shorter: «why?» #1 +more / 50% = ok\nSecond line.";
    const href = editorialRunHref("book 1/x", { preset: "chapter-design", chapter: 3, objective, mode: "refine" });
    expect(href).toBe(`/app/books/book%201%2Fx/planning/studio?editorial=chapter-design&chapter=3&objective=${encodeURIComponent(objective)}&mode=refine#studio-editorial`);
    const url = new URL(href, BASE);
    expect(url.pathname).toBe("/app/books/book%201%2Fx/planning/studio");
    expect(url.hash).toBe("#studio-editorial");
    expect(readEditorialLink(url.search)).toEqual({ preset: "chapter-design", chapter: 3, objective, mode: "refine" });
    expect(readEditorialLink(url.searchParams)).toEqual({ preset: "chapter-design", chapter: 3, objective, mode: "refine" });
  });

  it("caps the objective at 600 characters, never splitting one, and leaves out what is not given", () => {
    const long = `${"a".repeat(EDITORIAL_LINK_OBJECTIVE_MAX - 1)}😀${"b".repeat(50)}`;
    const capped = readEditorialLink(new URL(editorialRunHref("b", { preset: "synopsis", objective: long }), BASE).search);
    expect(EDITORIAL_LINK_OBJECTIVE_MAX).toBe(600);
    expect(Array.from(capped?.objective ?? "")).toHaveLength(600);
    expect(capped?.objective?.endsWith("😀")).toBe(true);
    // A longer objective written by hand in the address is capped when it is read, too.
    expect(Array.from(readEditorialLink(`?editorial=synopsis&objective=${"c".repeat(900)}`)?.objective ?? "")).toHaveLength(600);
    expect(editorialRunHref("b", { preset: "synopsis" })).toBe("/app/books/b/planning/studio?editorial=synopsis#studio-editorial");
    expect(editorialRunHref("b", { preset: "synopsis", objective: "   ", chapter: 0 })).toBe("/app/books/b/planning/studio?editorial=synopsis#studio-editorial");
    expect(editorialRunHref("b", { preset: "synopsis", chapter: 2.5 })).toBe("/app/books/b/planning/studio?editorial=synopsis#studio-editorial");
  });

  it("reads nothing from an address without a preset, and drops a chapter that is not a chapter number", () => {
    expect(readEditorialLink("")).toBeNull();
    expect(readEditorialLink("?tab=bible")).toBeNull();
    expect(readEditorialLink("?editorial=")).toBeNull();
    expect(readEditorialLink("?editorial=synopsis&chapter=abc&mode=")).toEqual({ preset: "synopsis" });
    expect(readEditorialLink("?editorial=synopsis&chapter=-2")).toEqual({ preset: "synopsis" });
    expect(readEditorialLink("?editorial=synopsis&chapter=007")).toEqual({ preset: "synopsis", chapter: 7 });
  });
});

describe.each(["en", "it"] as const)("the Studio opened from a link (%s)", (language) => {
  beforeEach(async () => {
    await act(async () => { await i18n.changeLanguage(language); });
  });

  it("opens the launcher with the preset, the chapter, the objective and the mode of the link, then clears the link and keeps the rest of the address", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    const href = editorialRunHref(book.book.id, { preset: "chapter-writing", chapter: 1, objective: "Tighten the bell scene.", mode: "refine" });
    showAt(book, href.replace("?", "?keep=yes&"));
    const dialog = await launcher();
    expect(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.chapter-writing.label") })).toBeChecked();
    expect(within(dialog).getByLabelText(t("editorialRuns.dialog.mode.label"))).toHaveValue("refine");
    expect(within(dialog).getByLabelText(t("editorialRuns.dialog.scope.chapter"))).toHaveValue("1");
    expect(within(dialog).getByLabelText(t("editorialRuns.dialog.objective.label"))).toHaveValue("Tighten the bell scene.");
    // Used once: a reload does not open the launcher again; what else the address says stays.
    await waitFor(() => expect(where()).toBe(`${studio(book)}?keep=yes#studio-editorial`));
    expect(section()).toHaveAttribute("id", "studio-editorial");
    expect(section()).toHaveAttribute("data-editorial-link", "opened");

    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.start") }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledTimes(1));
    const runId = (mocks.runtime.start.mock.calls[0][1] as { editorial: { runs: string[] } }).editorial.runs[0];
    const file = await createBrowserBookStore(book.book, book.branch).read(runStatePath(runId));
    expect(JSON.parse(file!.content)).toMatchObject({ config: { preset: "chapter-writing", mode: "refine", objective: "Tighten the bell scene.", scope: { kind: "chapter", ref: "chapter:1", chapter: 1 } } });
  });

  it("opens the launcher by hand with its defaults afterwards, not with the link", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    showAt(book, editorialRunHref(book.book.id, { preset: "book-review", objective: "Find what drags." }));
    const dialog = await launcher();
    fireEvent.click(within(dialog).getByRole("button", { name: t("editorialRuns.dialog.cancel") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: t("editorialRuns.section.new") }));
    const again = await launcher();
    expect(within(again).getByRole("radio", { name: t("editorialRuns.preset.chapter-design.label") })).toBeChecked();
    expect(within(again).getByLabelText(t("editorialRuns.dialog.objective.label"))).toHaveValue("");
  });

  it("ignores what it cannot use of a link it can: a chapter the preset does not work on or the book does not have, a mode the preset does not have", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    showAt(book, `${studio(book)}?editorial=book-review&chapter=1&mode=create`);
    const dialog = await launcher();
    expect(within(dialog).getByRole("radio", { name: t("editorialRuns.preset.book-review.label") })).toBeChecked();
    expect(within(dialog).getByLabelText(t("editorialRuns.dialog.mode.label"))).toHaveValue("evaluate");
    expect(within(dialog).queryByLabelText(t("editorialRuns.dialog.scope.chapter"))).toBeNull();
    await waitFor(() => expect(where()).toBe(studio(book)));
    cleanup();

    showAt(book, `${studio(book)}?editorial=chapter-design&chapter=99`);
    const other = await launcher();
    expect(within(other).getByRole("radio", { name: t("editorialRuns.preset.chapter-design.label") })).toBeChecked();
    expect(within(other).getByLabelText(t("editorialRuns.dialog.scope.chapter"))).toHaveValue("");
  });

  it("opens nothing for a link it cannot use, and leaves the address as it is", async () => {
    const book = await createLocalOnlyBook("The Glass Harbor");
    for (const search of ["?editorial=not-a-preset&chapter=1", "?editorial=saga-review&objective=The%20saga"]) {
      showAt(book, `${studio(book)}${search}`);
      await screen.findByText(t("editorialRuns.section.empty"));
      await waitFor(() => expect(section()).toHaveAttribute("data-editorial-link", "ignored"));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(where()).toBe(`${studio(book)}${search}`);
      cleanup();
    }
    // No link at all: nothing is said of one.
    showAt(book, studio(book));
    await screen.findByText(t("editorialRuns.section.empty"));
    expect(section()).not.toHaveAttribute("data-editorial-link");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
