import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OUTLINE_BOOK_FILE,
  createAutopilotState,
  designSnapshotChange,
  outlineChapterPath,
  outlineChoicePath,
  readDesignSnapshot,
  readOutlineChoice,
  serializeOutlineBook,
  serializeOutlineChapter,
  serializeOutlineChoice,
  type AutopilotState,
} from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// #131 in the Studio: the Synopsis as it was when the last run of the design began, next to the Synopsis now, every chapter that changed with the choice between the
// two (saved in the book), and keep everything new, throw it all away, apply the choices, each only once confirmed and with the files as they were kept first.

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
import "@/i18n/synopsisReview";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { OutlinePage } from "@/pages/OutlinePage";
import { RUN_VERSION_SERVER_VERSION } from "@/components/outline/studio/SynopsisReview";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const RUN_AT = "2026-11-27T09:00:00.000Z";
const RUN = "history/design/2026-11-27T09-00-00-000Z-run.json";

function Page() {
  return (
    <MemoryRouter initialEntries={["/app/books/book-1/outline?tab=studio"]}>
      <Routes><Route path="/app/books/:bookId/outline" element={<OutlinePage />} /></Routes>
    </MemoryRouter>
  );
}

async function open(files: Record<string, string> | MemoryBookStore) {
  mocks.store = files instanceof MemoryBookStore ? files : new MemoryBookStore(files);
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(<Page />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(screen.queryByText(t("outline.loading"))).not.toBeInTheDocument());
}

function endedDesign(): AutopilotState {
  const state = createAutopilotState(new Date(RUN_AT), { idea: IDEA });
  state.design = { startedAt: RUN_AT, chapters: 4, endedAt: RUN_AT, outcome: "target", rounds: [] };
  state.status = "paused";
  return state;
}

const chapter = (number: number, title: string, body: string, extra: Record<string, unknown> = {}) => serializeOutlineChapter({ number, title, body, origin: "author", ...extra });
const BEFORE: Record<string, string> = {
  [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }),
  [outlineChapterPath(1)]: chapter(1, "Arrival", "Mira arrives at the glass harbor."),
  [outlineChapterPath(2)]: chapter(2, "The key", "Mira finds the key.", { origin: "autopilot", design: { goal: "Find the key.", pov: ["Mira Vale"] } }),
  [outlineChapterPath(3)]: chapter(3, "The vault", "Mira opens the vault."),
};
const AFTER: Record<string, string> = {
  [OUTLINE_BOOK_FILE]: BEFORE[OUTLINE_BOOK_FILE],
  [outlineChapterPath(1)]: BEFORE[outlineChapterPath(1)],
  [outlineChapterPath(2)]: chapter(2, "The key", "Mira finds the key of the old vault, under the sea wall.", { origin: "autopilot", design: { goal: "Find the key before Orrin.", pov: ["Mira Vale", "Orrin Hale"] } }),
  [outlineChapterPath(4)]: chapter(4, "The flood", "The harbor floods and the lie surfaces."),
  "bible/world.md": "---\ntype: bible\nid: bible:world\nrules:\n  - Glass remembers every crack.\n---\n",
};

/** A book whose last run of the design began from `BEFORE` and left `AFTER`. */
function book(extra: Record<string, string> = {}): Record<string, string> {
  const version = designSnapshotChange(Object.entries(BEFORE).map(([path, content]) => ({ path, content })), { at: RUN_AT, reason: "run", run: RUN_AT })!;
  return { ...AFTER, [version.path]: version.content!, "autopilot/state.json": JSON.stringify(endedDesign()), ...extra };
}

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.book = { ...BOOK };
  mocks.runtime.start = vi.fn(async () => undefined);
  mocks.runtime.pause = vi.fn(async () => undefined);
  mocks.runtime.refresh = vi.fn(async () => null);
  useAutopilotStore.setState((state) => ({ views: {}, summaries: {}, server: { ...state.server, info: null } }));
});

afterEach(() => cleanup());

const section = () => waitFor(() => {
  const found = document.querySelector<HTMLElement>("[data-synopsis-review]");
  if (!found) throw new Error("no comparison yet");
  return found;
});
const rows = async () => {
  const found = await section();
  await waitFor(() => expect(found.querySelector("[data-review-chapter]")).not.toBeNull());
  return found;
};
const row = (number: number) => document.querySelector<HTMLElement>(`[data-review-chapter='${number}']`)!;
const choiceIn = (store: MemoryBookStore, number: number) => readOutlineChoice(store.files.get(outlineChoicePath(RUN, number)));

describe("the Synopsis before and after a run of the design", () => {
  it("compares the version kept when the run began with the Synopsis now: every chapter that changed, came or went, field by field", async () => {
    await open(book());
    const found = await rows();
    expect(within(found).getByLabelText(t("synopsisReview.versionLabel"))).toHaveValue(RUN);
    expect(found.querySelector("[data-review-counts]")).toHaveTextContent("1 chapter changed · 1 new · 1 gone · 1 other file — 0 of 3 decided");
    expect([...found.querySelectorAll("[data-review-chapter]")].map((item) => [item.getAttribute("data-review-chapter"), item.getAttribute("data-review-kind"), item.getAttribute("data-review-state")]))
      .toEqual([["2", "changed", "undecided"], ["3", "removed", "undecided"], ["4", "added", "undecided"]]);
    fireEvent.click(within(row(2)).getByText(t("synopsisReview.fields.show", { count: 3 })));
    const body = row(2).querySelector<HTMLElement>("[data-review-field='body']")!;
    expect(within(body).getByText(t("outline.entry.bodyLabel"))).toBeInTheDocument();
    expect(body.querySelector("[data-side='before']")).toHaveTextContent("BeforeMira finds the key.");
    expect(body.querySelector("[data-side='now']")).toHaveTextContent("NowMira finds the key of the old vault, under the sea wall.");
    const pov = row(2).querySelector<HTMLElement>("[data-review-field='pov']")!;
    expect(pov.querySelector("[data-side='now']")).toHaveTextContent(`Orrin Hale${t("synopsisReview.fields.onlyNow")}`);
    expect(row(3)).toHaveTextContent(t("synopsisReview.kindHint.removed"));
    expect(found.querySelector("[data-review-file='added']")).toHaveTextContent("bible/world.md");
  });

  it("saves a choice at once in a file of its own, outside the Synopsis, and reads it back after a reload", async () => {
    await open(book());
    await rows();
    fireEvent.click(within(row(2)).getByLabelText(t("synopsisReview.choice.old")));
    await waitFor(() => expect(row(2)).toHaveAttribute("data-review-state", "old"));
    expect(within(row(2)).getByLabelText(t("synopsisReview.choice.old"))).toBeChecked();
    const saved = choiceIn(mocks.store, 2)!;
    expect(saved).toMatchObject({ version: RUN, chapter: 2, choice: "old" });
    expect(mocks.store.files.get(outlineChapterPath(2)), "nothing of the Synopsis is written by a choice").toBe(AFTER[outlineChapterPath(2)]);
    const store = mocks.store;
    cleanup();
    await open(store);
    await rows();
    expect(within(row(2)).getByLabelText(t("synopsisReview.choice.old"))).toBeChecked();
    expect(row(2).querySelector("[data-review-badge]")).toHaveTextContent(t("synopsisReview.state.old"));
  });

  it("applies the choices once confirmed: only the chapters to keep as they were are written back, the files as they were are kept first, and the journal says it", async () => {
    await open(book());
    const found = await rows();
    fireEvent.click(within(row(2)).getByLabelText(t("synopsisReview.choice.old")));
    await waitFor(() => expect(row(2)).toHaveAttribute("data-review-state", "old"));
    fireEvent.click(within(row(4)).getByLabelText(t("synopsisReview.choice.new")));
    await waitFor(() => expect(row(4)).toHaveAttribute("data-review-state", "new"));
    const apply = within(found).getByRole("button", { name: t("synopsisReview.actions.apply", { count: 1 }) });
    fireEvent.click(apply);
    const question = await within(found).findByText(t("synopsisReview.confirm.apply", { count: 1, list: "2" }));
    await waitFor(() => expect(question).toHaveFocus());
    expect(mocks.store.files.get(outlineChapterPath(2)), "nothing is written before the confirmation").toBe(AFTER[outlineChapterPath(2)]);
    fireEvent.click(within(found.querySelector<HTMLElement>("[data-review-confirm]")!).getByRole("button", { name: t("synopsisReview.confirm.applyButton") }));
    await waitFor(() => expect(found.querySelector("[data-review-outcome='applied']")).toHaveTextContent(t("synopsisReview.outcome.applied", { count: 1, list: "2" })));
    expect(found.querySelector("[data-review-outcome='applied']")).toHaveFocus();
    expect(mocks.store.files.get(outlineChapterPath(2))).toBe(BEFORE[outlineChapterPath(2)]);
    expect(mocks.store.files.get(outlineChapterPath(4)), "the new one the author kept stays").toBe(AFTER[outlineChapterPath(4)]);
    expect(choiceIn(mocks.store, 2)!.applied).toBeTruthy();
    const kept = [...mocks.store.files.keys()].filter((path) => path.endsWith("-restore.json")).map((path) => readDesignSnapshot(mocks.store.files.get(path))!);
    expect(kept).toHaveLength(1);
    expect(kept[0].files[outlineChapterPath(2)], "the files as they were before the choices, kept as a version").toBe(AFTER[outlineChapterPath(2)]);
    expect(mocks.store.files.get("outline/changes.yml")).toMatch(/by: author/);
    await waitFor(() => expect(found.querySelector("[data-review-restored]")).toHaveTextContent(t("synopsisReview.restored", { count: 1, list: "2" })));
    expect(row(2), "a chapter back as it was no longer differs").toBeNull();
  });

  it("keeps everything new once confirmed: every chapter not decided keeps the version of the run, and nothing in the Synopsis changes", async () => {
    await open(book());
    const found = await rows();
    const before = new Map([...mocks.store.files].filter(([path]) => path.startsWith("outline/")));
    fireEvent.click(within(found).getByRole("button", { name: t("synopsisReview.actions.keepAll") }));
    await within(found).findByText(t("synopsisReview.confirm.keepAll", { count: 3 }));
    fireEvent.click(within(found.querySelector<HTMLElement>("[data-review-confirm]")!).getByRole("button", { name: t("synopsisReview.confirm.keepAllButton") }));
    await waitFor(() => expect(found.querySelector("[data-review-outcome='kept']")).toHaveTextContent(t("synopsisReview.outcome.kept", { count: 3 })));
    expect([2, 3, 4].map((number) => choiceIn(mocks.store, number)?.choice)).toEqual(["new", "new", "new"]);
    expect(new Map([...mocks.store.files].filter(([path]) => path.startsWith("outline/")))).toEqual(before);
    await waitFor(() => expect(found.querySelector("[data-review-counts]")).toHaveTextContent("3 of 3 decided"));
    expect(within(found).getByRole("button", { name: t("synopsisReview.actions.keepAll") })).toBeDisabled();
  });

  it("throws it all away once confirmed: the entries, the description and the Bible go back to the version, after the files as they are are kept", async () => {
    await open(book());
    const found = await rows();
    fireEvent.click(within(found).getByRole("button", { name: t("synopsisReview.actions.throwAll") }));
    await within(found).findByText(t("synopsisReview.confirm.throwAll", { count: 4 }));
    expect([...found.querySelectorAll("[data-review-throw-list] code")].map((item) => item.textContent)).toEqual(["bible/world.md", "outline/chapters/002.md", "outline/chapters/003.md", "outline/chapters/004.md"]);
    expect(found).toHaveTextContent(t("synopsisReview.confirm.throwAllCanon"));
    // Cancelled, the focus goes back to the button that asked.
    fireEvent.click(within(found.querySelector<HTMLElement>("[data-review-confirm]")!).getByRole("button", { name: t("synopsisReview.confirm.cancel") }));
    await waitFor(() => expect(within(found).getByRole("button", { name: t("synopsisReview.actions.throwAll") })).toHaveFocus());
    fireEvent.click(within(found).getByRole("button", { name: t("synopsisReview.actions.throwAll") }));
    fireEvent.click(within(await waitFor(() => found.querySelector<HTMLElement>("[data-review-confirm]")!)).getByRole("button", { name: t("synopsisReview.confirm.throwAllButton") }));
    await waitFor(() => expect(found.querySelector("[data-review-outcome='thrown']")).toHaveTextContent(t("synopsisReview.outcome.thrown", { count: 4 })));
    for (const path of Object.keys(BEFORE)) expect(mocks.store.files.get(path), path).toBe(BEFORE[path]);
    expect(mocks.store.files.has(outlineChapterPath(4))).toBe(false);
    expect(mocks.store.files.has("bible/world.md")).toBe(false);
    const kept = [...mocks.store.files.keys()].filter((path) => path.endsWith("-restore.json")).map((path) => readDesignSnapshot(mocks.store.files.get(path))!);
    expect(kept[0].files[outlineChapterPath(4)], "what the run made can be taken back from its version").toBe(AFTER[outlineChapterPath(4)]);
    await waitFor(() => expect(found.querySelector("[data-review-same]")).toHaveTextContent(t("synopsisReview.same")));
    // The versions of the Studio list the one kept before throwing everything away.
    await waitFor(() => expect([...document.querySelectorAll("[data-design-history] [data-history-version]")].map((item) => item.getAttribute("data-history-version"))).toEqual(["restore", "run"]));
  });

  it("is read again when a version is restored from the list of the versions", async () => {
    await open(book());
    const found = await rows();
    const history = document.querySelector<HTMLElement>("[data-design-history]")!;
    const run = await waitFor(() => history.querySelector<HTMLElement>("[data-history-version='run']")!);
    expect(run).toHaveTextContent(t("design.history.reason.run"));
    fireEvent.click(within(run).getByRole("button", { name: t("design.history.compare") }));
    fireEvent.click(await within(run).findByRole("button", { name: t("design.history.restore") }));
    fireEvent.click(within(run).getByRole("button", { name: t("design.history.confirm") }));
    await waitFor(() => expect(found.querySelector("[data-review-same]")).toHaveTextContent(t("synopsisReview.same")));
  });

  it("tells a choice made on an entry that changed since, and never applies it", async () => {
    const stale = serializeOutlineChoice({ version: RUN, chapter: 2, choice: "old", prompt: "", before: "aaaa", after: "not-the-entry-now", at: "2026-11-27T10:00:00.000Z" });
    await open(book({ [outlineChoicePath(RUN, 2)]: stale }));
    const found = await rows();
    expect(row(2)).toHaveAttribute("data-review-state", "stale");
    expect(row(2).querySelector("[data-review-badge]")).toHaveTextContent(t("synopsisReview.state.stale"));
    expect(within(row(2)).getByLabelText(t("synopsisReview.choice.old"))).not.toBeChecked();
    expect(within(found).getByRole("button", { name: t("synopsisReview.actions.applyNone") })).toBeDisabled();
  });

  it("without a version kept when the run began, says why and compares with the version the author picks", async () => {
    const approved = designSnapshotChange(Object.entries(BEFORE).map(([path, content]) => ({ path, content })), { at: "2026-11-26T18:00:00.000Z", reason: "approved", run: RUN_AT })!;
    await open({ ...AFTER, [approved.path]: approved.content!, "autopilot/state.json": JSON.stringify(endedDesign()) });
    const found = await section();
    await waitFor(() => expect(found.querySelector("[data-review-no-run]")).toHaveTextContent(t("synopsisReview.noRun", { version: RUN_VERSION_SERVER_VERSION })));
    expect(found.querySelector("[data-review-chapter]")).toBeNull();
    fireEvent.change(within(found).getByLabelText(t("synopsisReview.versionLabel")), { target: { value: approved.path } });
    await waitFor(() => expect(found.querySelectorAll("[data-review-chapter]")).toHaveLength(3));
    expect(found.querySelector("[data-review-no-run]")).toBeNull();
  });

  it("is not shown for a book that keeps no version", async () => {
    await open({ ...AFTER });
    await waitFor(() => expect(document.querySelector("[data-design-status]")).not.toBeNull());
    expect(document.querySelector("[data-synopsis-review]")).toBeNull();
  });
});
