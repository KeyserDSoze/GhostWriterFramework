import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OUTLINE_BOOK_FILE,
  createAutopilotState,
  designSnapshotChange,
  outlineChapterPath,
  outlineReviewVersionPath,
  parseOutline,
  parseOutlineJournal,
  readOutlineReviewVersion,
  serializeOutlineBook,
  serializeOutlineChapter,
  serializeOutlineReviewVersion,
  type AutopilotState,
  type DesignReviewRequest,
} from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// #131, Phase 3 in the Studio: a review on request to a target and rounds that writes again what falls short («Review the design» and «One more pass» in «Before and
// after»), asked again as it was, and the versions it made of the author's chapters, which it never rewrites, used or let go.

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
import "@/i18n/reviewRewrite";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { OutlinePage } from "@/pages/OutlinePage";
import { REVIEW_REWRITE_SERVER_VERSION } from "@/outline/reviewRewriteModel";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const RUN_AT = "2026-11-27T09:00:00.000Z";
const RUN = "history/design/2026-11-27T09-00-00-000Z-run.json";

function Page() {
  return (
    <MemoryRouter initialEntries={["/app/books/book-1/planning?tab=studio"]}>
      <Routes><Route path="/app/books/:bookId/planning" element={<OutlinePage />} /></Routes>
    </MemoryRouter>
  );
}

async function open(files: Record<string, string>) {
  mocks.store = new MemoryBookStore(files);
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(<Page />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(screen.queryByText(t("outline.loading"))).not.toBeInTheDocument());
}

function endedDesign(extra: Partial<NonNullable<AutopilotState["design"]>> = {}): AutopilotState {
  const state = createAutopilotState(new Date(RUN_AT), { idea: IDEA });
  state.design = { startedAt: RUN_AT, chapters: 3, endedAt: RUN_AT, outcome: "target", rounds: [], ...extra };
  state.status = "paused";
  return state;
}

const chapter = (number: number, title: string, body: string, extra: Record<string, unknown> = {}) => serializeOutlineChapter({ number, title, body, origin: "author", ...extra });
const BEFORE: Record<string, string> = {
  [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }),
  [outlineChapterPath(1)]: chapter(1, "Arrival", "Mira arrives at the glass harbor."),
  [outlineChapterPath(2)]: chapter(2, "The key", "Mira finds the key.", { origin: "autopilot", design: { goal: "Find the key." } }),
  [outlineChapterPath(3)]: chapter(3, "The vault", "Mira opens the vault."),
};
const AFTER: Record<string, string> = {
  ...BEFORE,
  [outlineChapterPath(2)]: chapter(2, "The key under the wall", "Mira finds the key under the sea wall.", { origin: "autopilot", design: { goal: "Find the key before Orrin." } }),
};

function book(extra: Record<string, string> = {}, state: AutopilotState = endedDesign()): Record<string, string> {
  const version = designSnapshotChange(Object.entries(BEFORE).map(([path, content]) => ({ path, content })), { at: RUN_AT, reason: "run", run: RUN_AT })!;
  return { ...AFTER, [version.path]: version.content!, "autopilot/state.json": JSON.stringify(state), ...extra };
}

/** The version a review made of chapter 1, the author's, kept against the version of the run: made from the chapter as it is, or (`stale`) from another. */
async function reviewVersion(stale = false) {
  const entry = (await parseOutline([{ path: outlineChapterPath(1), content: AFTER[outlineChapterPath(1)] }])).chapters[0];
  return {
    [outlineReviewVersionPath(RUN, 1)]: serializeOutlineReviewVersion({
      version: RUN,
      chapter: 1,
      at: "2026-11-28T09:00:00.000Z",
      title: "Arrival at the wall",
      body: "Mira arrives at the glass harbor as the sea wall cracks.",
      design: { goal: "Reach the harbor before the tide." },
      note: "The crack of the new version, the arrival of the old one.",
      overall: 6,
      target: 8,
      from: { before: entry.contentDigest, after: stale ? "0123456789abcdef" : entry.contentDigest },
    }),
  };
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

const comparison = () => waitFor(() => {
  const section = document.querySelector<HTMLElement>("[data-synopsis-review]");
  if (!section?.querySelector("[data-review-counts], [data-review-same]")) throw new Error("no comparison yet");
  return section;
});
const request = () => waitFor(() => {
  const card = document.querySelector<HTMLElement>("[data-design-review-request]");
  if (!card) throw new Error("no review card yet");
  return card;
});
/** The element the selector finds, once it is there. */
const found = (selector: string, root: ParentNode = document) => waitFor(() => {
  const element = root.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`${selector} is not there yet`);
  return element;
});
const started = (reviewOnly: DesignReviewRequest) => waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1", { design: { reviewOnly } }));

describe("one more pass, from the version and the Synopsis now", () => {
  it("asks a review of the whole design that rewrites, from the version compared, with its target, its rounds and what it costs, once confirmed", async () => {
    await open(book());
    const section = await comparison();
    fireEvent.click(within(section).getByRole("button", { name: t("synopsisReview.pass.button") }));
    const ask = await found("[data-review-confirm='pass']", section);
    await waitFor(() => expect(document.activeElement).toBe(ask.querySelector("p")));
    expect(ask.textContent).toContain("calls");
    expect(within(ask).queryByLabelText(t("reviewRewrite.toggle")), "the pass always rewrites").toBeNull();
    fireEvent.change(within(ask).getByLabelText(t("reviewRewrite.target")), { target: { value: "8.5" } });
    fireEvent.change(within(ask).getByLabelText(t("reviewRewrite.rounds")), { target: { value: "3" } });
    fireEvent.click(within(ask).getByRole("button", { name: t("synopsisReview.pass.confirmButton") }));
    await started({ rewrite: true, review: { targetScore: 8.5, maxRounds: 3 }, from: RUN });
    await waitFor(() => expect(section.querySelector("[data-review-outcome='passStarted']")).toHaveTextContent(t("synopsisReview.outcome.passStarted")));
  });

  it("asks the director's score and two rounds unless the author chooses, and waits for a design run that goes on", async () => {
    await open(book());
    const section = await comparison();
    fireEvent.click(within(section).getByRole("button", { name: t("synopsisReview.pass.button") }));
    const ask = await found("[data-review-confirm='pass']", section);
    fireEvent.click(within(ask).getByRole("button", { name: t("synopsisReview.pass.confirmButton") }));
    await started({ rewrite: true, review: { maxRounds: 2 }, from: RUN });
    cleanup();
    await open(book({}, endedDesign({ endedAt: undefined })));
    const going = await comparison();
    expect(within(going).getByRole("button", { name: t("synopsisReview.pass.button") })).toBeDisabled();
    expect(going.querySelector("[data-review-pass-blocked]")).toHaveAttribute("data-review-pass-blocked", "designing");
  });
});

describe("the versions a review made of the author's chapters", () => {
  it("are shown next to her chapter, which did not change, and used: the entry is hers with the review's text, the files as they were kept first, the journal says it", async () => {
    await open(book(await reviewVersion()));
    const section = await comparison();
    const list = await found("[data-review-versions]", section);
    const item = list.querySelector<HTMLElement>("[data-review-version-chapter='1']")!;
    expect(item).toHaveAttribute("data-review-version-state", "proposed");
    expect(item).toHaveTextContent(t("synopsisReview.versions.vote", { overall: 6, target: 8 }));
    expect(item).toHaveTextContent("The crack of the new version, the arrival of the old one.");
    fireEvent.click(within(item).getByRole("button", { name: t("synopsisReview.versions.use") }));
    await waitFor(() => expect(mocks.store.files.get(outlineChapterPath(1))).toContain("Mira arrives at the glass harbor as the sea wall cracks."));
    const written = mocks.store.files.get(outlineChapterPath(1))!;
    expect(written).toMatch(/origin: author/);
    expect(readOutlineReviewVersion(mocks.store.files.get(outlineReviewVersionPath(RUN, 1)))!.applied).toBeTruthy();
    expect([...mocks.store.files.keys()].some((path) => /^history\/design\/.+-restore\.json$/.test(path)), "the files as they were, kept first").toBe(true);
    const series = parseOutlineJournal(mocks.store.files.get("outline/changes.yml")).series;
    expect(series[series.length - 1]!.by).toBe("author");
    await waitFor(() => expect(section.querySelector("[data-review-outcome='reviewUsed']")).toHaveTextContent(t("synopsisReview.outcome.reviewUsed", { count: 1, list: "1" })));
  });

  it("are let go, kept as such, and a version made from a chapter that changed since is not offered", async () => {
    await open(book(await reviewVersion()));
    const section = await comparison();
    const item = await found("[data-review-version-chapter='1']", section);
    fireEvent.click(within(item).getByRole("button", { name: t("synopsisReview.versions.discard") }));
    await waitFor(() => expect(readOutlineReviewVersion(mocks.store.files.get(outlineReviewVersionPath(RUN, 1)))!.discarded).toBeTruthy());
    expect(mocks.store.files.get(outlineChapterPath(1))).toBe(AFTER[outlineChapterPath(1)]);
    await waitFor(() => expect(section.querySelector("[data-review-versions]")).toBeNull());
    cleanup();
    await open(book(await reviewVersion(true)));
    const stale = await found("[data-review-version-chapter='1']");
    expect(stale).toHaveAttribute("data-review-version-state", "stale");
    expect(stale).toHaveTextContent(t("synopsisReview.versions.stale", { number: 1 }));
    expect(within(stale).queryByRole("button", { name: t("synopsisReview.versions.use") })).toBeNull();
  });
});

describe("«Review the design» with a target and rounds", () => {
  it("writes again what falls short only when asked, with the target and the rounds chosen, says what it costs, and asks the last review again as it was", async () => {
    const last: DesignReviewRequest = { chapters: [2], rewrite: true, review: { targetScore: 7.5, maxRounds: 3 } };
    await open(book({}, endedDesign({ lastReview: last })));
    const card = await request();
    fireEvent.click(within(card).getByRole("button", { name: t("designReview.request.whole") }));
    await started({});
    mocks.runtime.start.mockClear();
    fireEvent.click(within(card).getByLabelText(t("reviewRewrite.toggle")));
    fireEvent.change(within(card).getByLabelText(t("reviewRewrite.target")), { target: { value: "8" } });
    fireEvent.change(within(card).getByLabelText(t("reviewRewrite.rounds")), { target: { value: "3" } });
    expect(card.querySelector("[data-review-estimate]")!.textContent).toMatch(/calls/);
    fireEvent.click(within(card).getByRole("button", { name: t("designReview.request.whole") }));
    await started({ rewrite: true, review: { targetScore: 8, maxRounds: 3 } });
    mocks.runtime.start.mockClear();
    expect(card.querySelector("[data-review-again-block]")).toHaveTextContent(`${t("designReview.request.againChapters", { count: 1, list: "2" })} · ${t("designReview.request.againRewrite", { target: t("reviewRewrite.targetOption", { score: "7.5" }), rounds: t("reviewRewrite.roundsOption", { count: 3 }) })}`);
    fireEvent.click(within(card).getByRole("button", { name: t("designReview.request.again") }));
    await started(last);
  });

  it("does not offer to rewrite on a personal server that cannot, and says from which release it can", async () => {
    mocks.book = { ...BOOK, autopilotHost: "server" };
    useAutopilotStore.setState((state) => ({ server: { ...state.server, info: { name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.32", engineVersion: "0.1.39", serverId: "s", label: "Test", git: true, features: ["autopilot", "autopilot-design", "autopilot-design-review", "synopsis-merge"], publicKey: "k", fingerprint: "f", supervised: false } } }));
    await open(book());
    const card = await request();
    expect(within(card).getByLabelText(t("reviewRewrite.toggle"))).toBeDisabled();
    expect(card.querySelector("[data-review-rewrite-blocked]")).toHaveTextContent(t("reviewRewrite.blocked", { version: REVIEW_REWRITE_SERVER_VERSION }));
    const section = await comparison();
    expect(within(section).getByRole("button", { name: t("synopsisReview.pass.button") })).toBeDisabled();
  });
});
