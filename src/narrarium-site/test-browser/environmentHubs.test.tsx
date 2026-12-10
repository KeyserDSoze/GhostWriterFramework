import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { consolidateUnits, designUnits, parseMarkdown, parseOutline, readConsolidationLedger, readInstructions, serializeOutlineChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// B01 (mandate 2 §2): the three environments — Design, Scripting, Writing — are reachable from the book's navigation and show the book's real data, with no
// autopilot: the hubs of Scripting and Writing list every chapter with its state in each environment; the switcher keeps the chapter from one to the other;
// the old address of a chapter's Scripts opens them in Scripting. The persistent instructions of a chapter are kept where its unit is worked by hand (B32).

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  book: null as unknown,
  structure: null as unknown,
  reload: vi.fn(),
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: mocks.reload }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});

import i18n from "@/i18n";
import "@/i18n/environments";
import "@/i18n/environmentSwitcher";
import { ScriptingHubPage } from "@/pages/EnvironmentHubPage";
import { EnvironmentSwitcher } from "@/components/environment/EnvironmentSwitcher";
import { ChapterScriptsRedirect } from "@/routes/ChapterScriptsRedirect";
import { useBooksStore } from "@/store/booksStore";
import { useOutlineFocusStore } from "@/store/outlineFocusStore";
import type { BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const ROOT = "/app/books/book-1";
const UID = "ch-111111111111";
const CHAPTERS = [{
  slug: "001-arrival",
  path: "chapters/001-arrival",
  title: "Arrival",
  paragraphs: [
    { number: "001", title: "Quay", path: "chapters/001-arrival/001-quay.md", scriptPath: "scripts/001-arrival/001-quay.md", draftPath: "drafts/001-arrival/001-quay.md" },
    { number: "002", title: "Lantern", path: "chapters/001-arrival/002-lantern.md" },
  ],
  hasResume: false,
  hasEvaluation: false,
}];

async function book(options: { consolidated?: boolean } = {}) {
  const store = new MemoryBookStore({
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbour.", frontmatter: { uid: UID } }),
    "outline/chapters/002.md": serializeOutlineChapter({ number: 2, title: "The Storm", body: "The sea wall breaks." }),
    "outline/chapters/003.md": serializeOutlineChapter({ number: 3, origin: "autopilot" }),
    "editorial/instructions.md": "---\ntype: instructions\ninstructions:\n  - id: in-001\n    scope: book\n    text: No flashbacks in this book.\n    status: active\n    by: author\n    created: 2026-12-01T10:00:00.000Z\n    updated: 2026-12-01T10:00:00.000Z\n    rev: 1\n---\n",
  });
  if (options.consolidated === false) return store;
  // The author consolidated chapter 1 in Design, by hand: the hubs read it from the ledger, with no autopilot.
  const outline = await parseOutline(await store.readMany([...store.files.keys()].filter((path) => path.startsWith("outline/"))));
  await consolidateUnits(store, { level: "design", units: designUnits(outline).filter((unit) => unit.chapter === 1), now: new Date("2026-12-02T10:00:00.000Z") });
  return store;
}

function Hub({ path, page }: { path: string; page: "scripting" | "writing" }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/:bookId/scripting" element={<><EnvironmentSwitcher /><ScriptingHubPage /></>} />
      </Routes>
      <span hidden>{page}</span>
    </MemoryRouter>
  );
}

async function open(path: string, page: "scripting" | "writing", options: { consolidated?: boolean } = {}) {
  mocks.store = await book(options);
  const view = render(<Hub path={path} page={page} />);
  await screen.findByRole("heading", { level: 1, name: t(page === "scripting" ? "environments.hub.scriptingTitle" : "environments.hub.writingTitle") });
  await waitFor(() => expect(document.getElementById("environment-chapter-3")).not.toBeNull());
  return view;
}

const row = (number: number) => document.getElementById(`environment-chapter-${number}`) as HTMLElement;
const states = (number: number) => within(row(number)).getByRole("list", { name: t("environments.hub.stateLabel", { number }) }).textContent ?? "";

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});

beforeEach(() => {
  mocks.book = { ...BOOK };
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: CHAPTERS, readerPersonas: [], loadedBranch: "main" };
  useBooksStore.setState({ structures: { "book-1": mocks.structure as never } });
  useOutlineFocusStore.setState({ bookId: null, number: null });
});

afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe("the hub of Scripting", () => {
  it("lists every chapter of the book — Synopsis entries and written chapters — with its state in Design, Scripting and Writing, read from the files", async () => {
    await open(`${ROOT}/scripting`, "scripting");
    const titles = within(screen.getByRole("list", { name: t("environments.hub.listLabel") })).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    // Chapter 2 has content and is not approved yet: the card that approves the entries is above the chapters.
    expect(await screen.findByRole("heading", { level: 2, name: t("environments.approval.title") })).toBeInTheDocument();
    expect(titles).toEqual([`${t("environments.hub.chapter", { number: 1 })} — Arrival`, `${t("environments.hub.chapter", { number: 2 })} — The Storm`, `${t("environments.hub.chapter", { number: 3 })} — ${t("environments.hub.untitled")}`]);
    expect(states(1)).toContain(t("environments.phase.design.consolidated"));
    expect(states(1)).toContain(t("environments.scripting.scenes", { count: 2, scripted: 1 }));
    expect(states(2)).toContain(t("environments.phase.design.working"));
    expect(states(2)).toContain(t("environments.scripting.none"));
    expect(states(3)).toContain(t("environments.phase.design.todo"));
    expect(within(row(2)).getByText(t("environments.hub.planned"))).toBeInTheDocument();
    expect(within(row(2)).getByText(t("environments.hub.noFolder", { number: 2 }))).toBeInTheDocument();
    expect(within(row(1)).getByRole("link", { name: t("environments.hub.open.scripting", { number: 1 }) })).toHaveAttribute("href", `${ROOT}/scripting/001-arrival`);
    expect(within(row(1)).getByRole("link", { name: t("environments.hub.open.writing", { number: 1 }) })).toHaveAttribute("href", `${ROOT}/writing/001-arrival`);
    expect(within(row(2)).getByRole("link", { name: t("environments.hub.open.design", { number: 2 }) })).toHaveAttribute("href", `${ROOT}/planning#outline-chapter-2`);
    expect(mocks.store.files.has("autopilot/state.json"), "no autopilot is needed, and none is started").toBe(false);
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("with no Synopsis entry approved yet, says why it cannot generate Scripts and approves the ready entries from its card, after confirming them; then it can", async () => {
    await open(`${ROOT}/scripting`, "scripting", { consolidated: false });
    const generate = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>("[data-scripting-generate-consolidated]");
      expect(found).not.toBeNull();
      return found!;
    });
    expect(generate).toBeDisabled();
    expect(generate).toHaveAccessibleDescription(t("scripting.hub.none"));
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-design-approval='scripting']");
      expect(found?.querySelector("[data-design-approval-count]")).toBeTruthy();
      return found!;
    });
    expect(card).toHaveTextContent(t("environments.approval.explain"));
    expect(card.querySelector("[data-design-approval-count]")).toHaveTextContent(t("environments.approval.count", { consolidated: 0, total: 3 }));
    expect(card.querySelector("[data-design-approval-reason='ready']")).toHaveTextContent(t("environments.approval.ready", { count: 2 }));
    expect(card.querySelector("[data-design-approval-reason='empty']")).toHaveTextContent(t("environments.approval.empty", { count: 1 }));
    expect(within(card).getByRole("link", { name: t("environments.approval.openSynopsis") })).toHaveAttribute("href", `${ROOT}/planning?state=toApprove`);
    expect(accessibilityProblems()).toEqual([]);

    fireEvent.click(within(card).getByRole("button", { name: t("environments.approval.approve", { count: 2 }) }));
    const dialog = await screen.findByRole("dialog", { name: t("environments.approval.confirm.title", { count: 2 }) });
    expect([...dialog.querySelectorAll("[data-batch-entry]")].map((entry) => entry.textContent)).toEqual([`${t("environments.hub.chapter", { number: 1 })} — Arrival`, `${t("environments.hub.chapter", { number: 2 })} — The Storm`]);
    expect(mocks.store.files.has("editorial/consolidation/design.yml"), "nothing is written before the author confirms").toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.approve", { count: 2 }) }));
    await waitFor(() => expect(readConsolidationLedger(mocks.store.files.get("editorial/consolidation/design.yml"), "design").value.records.map((record) => [record.ref, record.status])).toEqual([[`chapter:${UID}`, "consolidated"], ["chapter:2", "consolidated"]]));
    // The hub reads it at once: the rows say it, the card says what happened, and the Scripts can be generated for the two chapters.
    await waitFor(() => expect(states(2)).toContain(t("environments.phase.design.consolidated")));
    const outcomes = card.querySelector<HTMLElement>("[data-consolidation-results]")!;
    expect(within(outcomes).getAllByRole("listitem").map((item) => item.getAttribute("data-consolidation-outcome"))).toEqual(["consolidated", "consolidated"]);
    await waitFor(() => expect(document.activeElement).toBe(outcomes));
    await waitFor(() => expect(generate).toBeEnabled());
    expect(generate).toHaveAccessibleDescription(t("scripting.hub.generateHint", { count: 2, total: 3 }));
    expect(card.querySelector("[data-design-approval-reason='done']"), "the card stays, and says that every entry with content is approved").toHaveTextContent(t("environments.approval.allDone"));
  });

  it("brings the chapter another environment asked for into view, and says it in Italian", async () => {
    await act(async () => { await i18n.changeLanguage("it"); });
    await open(`${ROOT}/scripting?chapter=2`, "scripting");
    expect(row(2)).toHaveAttribute("aria-current", "true");
    expect(row(1)).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Scripting");
    expect(states(1)).toContain("Progettazione: Consolidato");
    expect(states(2)).toContain("In progettazione");
  });
});

// The hub of Writing is the Writing environment's own page now (pages/WritingHubPage.tsx): its tests are in writingHub.test.tsx.

describe("the switcher of the environments", () => {
  function Switch({ path }: { path: string }) {
    return <MemoryRouter initialEntries={[path]}><EnvironmentSwitcher /></MemoryRouter>;
  }

  it("keeps the chapter of the page from one environment to the other", () => {
    render(<Switch path={`${ROOT}/scripting/001-arrival`} />);
    const nav = screen.getByRole("navigation", { name: t("environmentSwitcher.label") });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
      [t("environmentSwitcher.design"), `${ROOT}/planning#outline-chapter-1`, null],
      [t("environmentSwitcher.scripting"), `${ROOT}/scripting/001-arrival`, "true"],
      [t("environmentSwitcher.writing"), `${ROOT}/writing/001-arrival`, null],
    ]);
    expect(within(nav).getByText(t("environmentSwitcher.chapter", { number: 1 }))).toBeInTheDocument();
  });

  it("follows the entry of the Synopsis that has the focus, and a chapter not written yet goes to the hubs", () => {
    useOutlineFocusStore.setState({ bookId: "book-1", number: 2 });
    render(<Switch path={`${ROOT}/planning/studio`} />);
    const nav = screen.getByRole("navigation", { name: t("environmentSwitcher.label") });
    expect(within(nav).getByRole("link", { name: t("environmentSwitcher.design") })).toHaveAttribute("aria-current", "true");
    expect(within(nav).getByRole("link", { name: t("environmentSwitcher.scripting") })).toHaveAttribute("href", `${ROOT}/scripting?chapter=2`);
    expect(within(nav).getByRole("link", { name: t("environmentSwitcher.writing") })).toHaveAttribute("href", `${ROOT}/writing?chapter=2`);
  });

  it("is on the pages of a chapter (Writing) and nowhere outside the environments", () => {
    const { unmount } = render(<Switch path={`${ROOT}/chapters/001-arrival/paragraphs/1`} />);
    expect(within(screen.getByRole("navigation", { name: t("environmentSwitcher.label") })).getByRole("link", { name: t("environmentSwitcher.writing") })).toHaveAttribute("aria-current", "true");
    unmount();
    render(<Switch path={`${ROOT}/autopilot`} />);
    expect(screen.queryByRole("navigation", { name: t("environmentSwitcher.label") })).toBeNull();
  });
});

describe("the old address of a chapter's Scripts", () => {
  it("opens them in Scripting", async () => {
    function Where() {
      const location = useLocation();
      return <p data-testid="where">{`${location.pathname}${location.search}${location.hash}`}</p>;
    }
    render(
      <MemoryRouter initialEntries={[`${ROOT}/chapters/001-arrival/scripts?scene=2#s`]}>
        <Routes>
          <Route path="/app/books/:bookId/chapters/:chapterId/scripts" element={<ChapterScriptsRedirect />} />
          <Route path="/app/books/:bookId/scripting/:chapterId" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect((await screen.findByTestId("where")).textContent).toBe(`${ROOT}/scripting/001-arrival?scene=2#s`);
  });
});

vi.setConfig({ testTimeout: 60_000 });
