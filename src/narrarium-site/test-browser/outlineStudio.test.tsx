import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, createAutopilotState, outlineChapterPath, outlineEntryDigest, readOutlineChapter, serializeBibleWorld, serializeOutlineBook, serializeOutlineChapter, wholeDesignPatch, outlineDesignOf, type AutopilotState, type PlannedChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// The Planning pages: the call of the Synopsis to the next step of the plan, the design of an entry in the Synopsis, and the Bible (the book's files composed, the
// rules of the world edited, the findings of the checks).

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  book: null as unknown,
  structure: null as unknown,
  runtime: {
    start: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    pause: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    refresh: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  },
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/autopilot/useBookFiles", () => ({ useBookFiles: () => ({ files: new Map(), failed: false }) }));

import i18n from "@/i18n";
import "@/i18n/outline";
import "@/i18n/design";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { editorialRunHref } from "@/editorial/links";
import { OutlinePage } from "@/pages/OutlinePage";
import type { BookEntry } from "@/types/settings";
import { waitingPlanningOf } from "./helpers/autopilotFixtures";
import { expandEntry } from "./helpers/outlineRows";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const at = "2026-11-26T09:00:00.000Z";
let locationPath = "";
function Where() {
  const location = useLocation();
  locationPath = `${location.pathname}${location.search}`;
  return null;
}

function Page({ path = "/app/books/book-1/planning" }: { path?: string }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/books/:bookId/planning/*" element={<><OutlinePage /><Where /></>} />
        <Route path="/app/books/:bookId/planning/*" element={<><OutlinePage /><Where /></>} />
      </Routes>
    </MemoryRouter>
  );
}

async function open(files: Record<string, string>, path?: string) {
  mocks.store = new MemoryBookStore(files);
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(<Page path={path} />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(screen.queryByText(t("outline.loading"))).not.toBeInTheDocument());
}

async function designed(number: number, title: string) {
  const design = { goal: `Goal of chapter ${number}.`, pov: ["Mira Vale"], characters: ["Mira Vale"], setting: "Glass Harbor", events: [`Event ${number}`], ending: "A door closes.", reveals: number === 2 ? ["The Wall Is Failing"] : [] };
  const patch = wholeDesignPatch(design);
  const body = `Summary of chapter ${number}.`;
  const digest = await outlineEntryDigest({ title, body, design: outlineDesignOf({ design: patch }) });
  return serializeOutlineChapter({ number, title, body, design: patch, origin: "autopilot", digest });
}

/** A book the autopilot planned: the concept's secret has its reveal in the plan. */
function plannedState(): AutopilotState {
  const state = createAutopilotState(new Date(at), { idea: IDEA });
  state.concept = { done: true, generated: true, secrets: [{ slug: "the-wall", title: "The Wall Is Failing", revealChapter: 2 }] };
  state.plan = { chapters: [1, 2].map((number) => ({ number, title: `Chapter ${number}`, slug: `00${number}-chapter-${number}`, summary: "", goal: "", pov: [], keyEvents: [], reveals: [], status: "planned", scenes: [] }) as PlannedChapter), approved: true, rounds: 1, revisionNotes: [], readerReactions: [], readersDone: true };
  state.planning = waitingPlanningOf();
  state.status = "paused";
  return state;
}

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(() => {
  mocks.book = { ...BOOK };
  mocks.runtime.start = vi.fn(async () => undefined);
  mocks.runtime.pause = vi.fn(async () => undefined);
  mocks.runtime.refresh = vi.fn(async () => null);
  useAutopilotStore.setState((state) => ({ views: {}, summaries: {}, server: { ...state.server, info: null } }));
});

afterEach(() => {
  cleanup();
});

describe("the direct pages of Planning", () => {
  it("opens on the Synopsis without an in-page tab selector", async () => {
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }) });
    expect(document.querySelector("[data-outline-book-summary]")).toHaveTextContent(IDEA);
    expect(screen.queryByRole("tablist", { name: t("outline.tabs.label") })).not.toBeInTheDocument();
  });
});

// The call of the Synopsis is the next step of the plan: the editorial run the book needs first (its description, then its Synopsis), opened in the Studio's
// launcher by its link, or the Studio once both are there.
describe.each(["en", "it"] as const)("the call of the Synopsis to plan the book (%s)", (language) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  const call = async (kind: string) => {
    const notice = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-outline-overview] [data-outline-next='${kind}']`);
      if (!found) throw new Error("no call yet");
      return found;
    });
    expect(document.querySelector("[data-outline-workflow]"), "the Synopsis has no second notice: the overview calls").toBeNull();
    return { link: within(notice).queryByRole("link"), notice };
  };

  it("asks a book without a description for one: the call opens the launcher of an editorial run on the description of the book", async () => {
    await open({});
    const { link, notice } = await call("describe");
    expect(link).toHaveTextContent(t("outline.workflow.describe"));
    expect(link).toHaveAttribute("href", editorialRunHref("book-1", { preset: "book-overview" }));
    expect(link).toHaveAttribute("data-planning-call", "describe");
    expect(notice).toHaveTextContent(t("outline.overview.next.describe"));
  });

  it("asks a book with a description and no Synopsis for a first draft of it: the call opens the launcher on the Synopsis, to create it", async () => {
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }) });
    const { link, notice } = await call("draft");
    expect(link).toHaveTextContent(t("outline.workflow.draft"));
    expect(link).toHaveAttribute("href", editorialRunHref("book-1", { preset: "synopsis", mode: "create" }));
    expect(link).toHaveAttribute("data-planning-call", "draft");
    expect(notice).toHaveTextContent(t("outline.overview.next.draft"));
  });

  it("asks a book with a description and a Synopsis to approve its entries: the one next step is a button, never a second link to the Studio", async () => {
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Dawn", body: "Mira wakes.", origin: "author" }) });
    const { link, notice } = await call("approve");
    expect(link).toBeNull();
    expect(notice).toHaveTextContent(t("outline.overview.next.approve", { count: 1 }));
    expect(within(notice).getByRole("button", { name: t("environments.approval.approve", { count: 1 }) })).toBeEnabled();
  });
});

describe("the design of an entry in its card", () => {
  it("is closed with how much of it there is, opens with its fields named with the chapter, and is saved with the entry as the author's", async () => {
    await open({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }), [outlineChapterPath(1)]: await designed(1, "Dawn"), [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "Storm", body: "The storm breaks.", origin: "author" }) });
    expandEntry(1);
    const toggle1 = screen.getByRole("button", { name: /Design of chapter 1/ });
    expect(toggle1).toHaveAttribute("aria-expanded", "false");
    expect(toggle1).toHaveTextContent("6 of 17 fields");
    expandEntry(2);
    const toggle2 = screen.getByRole("button", { name: /Design of chapter 2/ });
    expect(toggle2).toHaveTextContent(t("outline.design.empty"));
    fireEvent.click(toggle2);
    expect(toggle2).toHaveAttribute("aria-expanded", "true");
    fireEvent.change(screen.getByLabelText("Narrative goal of chapter 2"), { target: { value: "The storm breaks the wall." } });
    fireEvent.change(screen.getByLabelText("Main events of chapter 2"), { target: { value: "The storm\nThe wall cracks" } });
    fireEvent.click(screen.getByLabelText("Ends on a cliffhanger of chapter 2"));
    fireEvent.click(screen.getByRole("button", { name: t("outline.entry.save", { number: 2 }) }));
    await waitFor(async () => {
      const { entry } = await readOutlineChapter(outlineChapterPath(2), 2, mocks.store.files.get(outlineChapterPath(2))!);
      expect(entry.design).toEqual({ goal: "The storm breaks the wall.", events: ["The storm", "The wall cracks"], cliffhanger: true });
      expect(entry.body).toBe("The storm breaks.");
      expect(entry.origin).toBe("author");
    });
  });
});

describe("the Bible", () => {
  it("composes the cast, the world and the secrets with their ledger, edits the rules of the world in bible/, and points the findings to their chapter", async () => {
    await open({
      [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }),
      [outlineChapterPath(1)]: await designed(1, "Dawn"),
      [outlineChapterPath(2)]: await designed(2, "Storm"),
      "autopilot/state.json": JSON.stringify(plannedState()),
      "characters/mira-vale.md": "---\ntype: character\nname: Mira Vale\narc: From silence to voice\n---\n\n# Mira Vale\n\nA stubborn young glassmaker.",
      "locations/glass-harbor.md": "---\ntype: location\nname: Glass Harbor\natmosphere: Cold light\n---\n",
      "secrets/the-wall.md": "---\ntype: secret\ntitle: The Wall Is Failing\nclues:\n  - chapter: 1\n    note: Salt in the cellar\nlearned_by:\n  - character: character:mira-vale\n    chapter: 3\n---\n\n# The Wall Is Failing\n\nThe sea wall cracked years ago.",
      "bible/world.md": serializeBibleWorld({ rules: ["Glass remembers"] }),
      "story-design.md": "---\ntype: note\ntitle: Story Design\n---\n\n> A harbor that lies.\n\n# Story Design\n\nThree movements.",
    }, "/app/books/book-1/planning/bible");
    const bible = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-bible]");
      if (!found) throw new Error("not read yet");
      return found;
    });
    // Every part is closed until it is opened: the canon, the secrets, the themes and the world, and the checks.
    for (const part of ["canon", "secrets", "shape", "checks"]) {
      const toggle = bible.querySelector<HTMLElement>(`[id="bible-${part}-toggle"]`)!;
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(toggle);
    }
    fireEvent.click(within(bible).getByRole("button", { name: new RegExp(t("design.bible.sections.premise")) }));
    expect(within(bible).getByRole("link", { name: t("design.bible.open", { name: "Mira Vale" }) })).toHaveAttribute("href", "/app/books/book-1/canon/characters/mira-vale");
    const secret = bible.querySelector<HTMLElement>("[data-bible-secret='the-wall']")!;
    // The state of the autopilot is read after the Synopsis: the reveal the plan gives the secret comes with it.
    await waitFor(() => expect(secret.querySelector("[data-secret-reveal]")).toHaveTextContent(t("design.bible.secret.planned", { number: 2 })));
    expect(secret).toHaveTextContent("Chapter 1: Salt in the cellar");
    expect(secret).toHaveTextContent("Mira Vale, chapter 3");
    expect(secret).toHaveTextContent("In chapter 2 the point of view of Mira Vale reveals the secret «The Wall Is Failing», which Mira Vale only learns in chapter 3.");
    // The story design is read as text: its logline and its body, without its title or the marks of the markdown.
    expect(within(bible).getByRole("heading", { name: t("design.bible.premise.storyDesign") }).nextElementSibling?.textContent).toBe("A harbor that lies.\n\nThree movements.");
    const rules = within(bible).getByLabelText(t("design.bible.world.rules"));
    expect(rules).toHaveValue("Glass remembers");
    fireEvent.change(rules, { target: { value: "Glass remembers\nThe tide never lies" } });
    fireEvent.click(within(bible).getByRole("button", { name: t("design.bible.world.save") }));
    await waitFor(() => expect(mocks.store.files.get("bible/world.md")).toContain("- The tide never lies"));
    const checks = bible.querySelector<HTMLElement>("[data-bible-checks]")!;
    fireEvent.click(within(checks).getAllByRole("button", { name: t("design.bible.checks.show", { number: 2 }) })[0]);
    await waitFor(() => expect(locationPath).toBe("/app/books/book-1/planning"));
  });
});
