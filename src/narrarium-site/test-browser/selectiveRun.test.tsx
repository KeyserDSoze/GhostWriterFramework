import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readEditorialRun, serializeOutlineChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// B04/B34 in the autopilot's configuration: «Work on chosen units» — the author picks the phases (or the whole cycle), the chapters, her prompt, the room,
// the readers, the quality target, the rounds, the final decision, the gating and the budget; the plan says what each unit gets and why a unit is held;
// starting commits the runs in one commit and starts the autopilot with them and the selection, the same path as every editorial campaign.

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  start: vi.fn(async () => undefined),
}));
vi.mock("@/autopilot/browserStore", () => ({ createBrowserBookStore: () => mocks.store }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => ({ start: mocks.start }) }));

import i18n from "@/i18n";
import "@/i18n/selectiveRun";
import SelectiveRun from "@/components/autopilot/config/SelectiveRun";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const SLUGS = ["001-gate", "002-pier", "003-storm", "004-light"];
const STRUCTURE = { language: "en", chapters: SLUGS.map((slug, index) => ({ slug, path: `chapters/${slug}`, title: `Chapter ${index + 1}`, paragraphs: [{ number: "001", title: "Scene", path: `chapters/${slug}/001-scene.md` }], hasResume: false, hasEvaluation: false })), readerPersonas: [] } as unknown as BookStructure;

function book() {
  const files: Record<string, string> = { "book.md": "---\ntype: book\ntitle: The Glass Harbor\nlanguage: en\nghostwriter: default\n---\n", "ghostwriters/default.md": "---\ntype: ghostwriter\nname: Default\n---\n\nPlain.\n" };
  SLUGS.forEach((slug, index) => {
    const number = index + 1;
    files[`outline/chapters/00${number}.md`] = serializeOutlineChapter({ number, title: `Chapter ${number}`, body: `What happens in chapter ${number}.` });
    files[`chapters/${slug}/chapter.md`] = `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n\n# Chapter ${number}\n`;
    files[`chapters/${slug}/001-scene.md`] = `---\ntype: paragraph\nid: paragraph:${slug}:001-scene\nchapter: chapter:${slug}\nnumber: 1\ntitle: Scene\n---\n\nThe prose of chapter ${number}.\n`;
  });
  return new MemoryBookStore(files);
}

beforeAll(() => polyfillRadix());
afterEach(() => {
  cleanup();
  mocks.start.mockClear();
});

function draw(path = "/app/books/book-1/autopilot/settings") {
  return render(<MemoryRouter initialEntries={[path]}><SelectiveRun book={BOOK} branch="main" structure={STRUCTURE} lastChapter={4} policy={{ synopsis: "draft", prose: "draft" }} language="en" disabled={false} /></MemoryRouter>);
}

describe("«Work on chosen units» (B04, B34)", () => {
  it("plans the design of chapters 2 and 3 only, says what each gets, and starts the autopilot with the runs and the selection", async () => {
    mocks.store = book();
    draw();
    fireEvent.click(screen.getByLabelText(t("selectiveRun.chapterTitled", { number: 2, title: "Chapter 2" })));
    fireEvent.click(screen.getByLabelText(t("selectiveRun.chapterTitled", { number: 3, title: "Chapter 3" })));
    fireEvent.change(screen.getByLabelText(t("selectiveRun.prompt")), { target: { value: "Make the storm the turning point." } });
    fireEvent.change(screen.getByLabelText(t("selectiveRun.target")), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: t("selectiveRun.prepare") }));
    const plan = await screen.findByRole("region", { name: t("selectiveRun.plan") });
    const items = within(plan).getAllByRole("listitem").map((item) => item.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toContain("2");
    expect(plan.querySelector("[data-selective-estimate]")?.textContent).toMatch(/^2 runs now, \d+–\d+ calls\.$/);
    const before = new Set(mocks.store.files.keys());
    fireEvent.click(screen.getByRole("button", { name: t("selectiveRun.start", { count: 2 }) }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(1));
    const [bookId, options] = mocks.start.mock.calls[0] as unknown as [string, { editorial: { runs: string[]; purpose: string; selection: { input: { chapters: number[]; phases: string[]; prompt: string; request: { targets: { score: number } } } } } }];
    expect(bookId).toBe("book-1");
    expect(options.editorial.purpose).toBe("campaign");
    expect(options.editorial.selection.input).toMatchObject({ chapters: [2, 3], phases: ["design"], prompt: "Make the storm the turning point.", request: { targets: { score: 8 } } });
    const runFiles = [...mocks.store.files.keys()].filter((path) => !before.has(path) && /^editorial\/runs\/[^/]+\/run\.json$/.test(path));
    expect(runFiles).toHaveLength(2);
    expect(runFiles.map((path) => readEditorialRun(mocks.store.files.get(path)!).config.scope.chapter).sort()).toEqual([2, 3]);
    expect(options.editorial.runs.sort()).toEqual(runFiles.map((path) => path.split("/")[2]).sort());
    expect(await screen.findByText(t("selectiveRun.started", { count: 2 }))).toBeTruthy();
  });

  it("in Writing, a chapter not written yet gets the Ghostwriter's proposal from its drafts, and the autopilot starts with no run to make it", async () => {
    mocks.store = book();
    await mocks.store.commit([
      { path: "outline/chapters/005.md", content: serializeOutlineChapter({ number: 5, title: "The Tide", body: "The tide takes the quay." }), expectedHash: null },
      { path: "drafts/005-tide/001-quay.md", content: "---\ntype: paragraph-draft\nid: draft:paragraph:005-tide:001-quay\nchapter: chapter:005-tide\nnumber: 1\ntitle: Quay\n---\n\nthe tide takes the quay\n", expectedHash: null },
    ], "chapter 5, drafted by hand");
    draw("/app/books/book-1/autopilot/settings?units=5&phases=writing");
    fireEvent.click(screen.getByRole("radio", { name: t("selectiveRun.gatingSkip") }));
    fireEvent.click(screen.getByRole("button", { name: t("selectiveRun.prepare") }));
    const plan = await screen.findByRole("region", { name: t("selectiveRun.plan") });
    expect(plan.querySelector("[data-selective-item='run']")?.textContent).toMatch(/^The prose of chapter 5(?:: [^:]+)?: the Ghostwriter's proposal \(from its working drafts\), you choose$/);
    expect(plan.querySelector("[data-selective-proposals]")?.textContent).toBe(t("selectiveRun.proposals", { count: 1 }));
    fireEvent.click(screen.getByRole("button", { name: t("selectiveRun.startWork", { runs: 0, proposals: 1 }) }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(1));
    const [, options] = mocks.start.mock.calls[0] as unknown as [string, { editorial: { runs: string[]; selection: { proposals: Array<{ chapter: number; slug: string; source: string; status: string }> } } }];
    expect(options.editorial.runs).toEqual([]);
    expect(options.editorial.selection.proposals.map((job) => [job.chapter, job.slug, job.source, job.status])).toEqual([[5, "005-tide", "draft", "pending"]]);
    expect(await screen.findByText(t("selectiveRun.startedWork", { runs: 0, proposals: 1 }))).toBeTruthy();
  });

  it("the whole cycle and a selection from the address: the later phases wait for the one before, and a held unit says why", async () => {
    mocks.store = book();
    draw("/app/books/book-1/autopilot/settings?units=4&phases=writing");
    expect((screen.getByLabelText(t("selectiveRun.chapterTitled", { number: 4, title: "Chapter 4" })) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(t("selectiveRun.phase.writing")) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: t("selectiveRun.prepare") }));
    // Chapter 4's design is not consolidated, and by default the writing waits for it.
    const plan = await screen.findByRole("region", { name: t("selectiveRun.plan") });
    expect(within(plan).getByText(t("selectiveRun.item.hold", { label: "The prose of chapter 4: Chapter 4", reason: t("selectiveRun.reason.upstream-open") }))).toBeTruthy();
    expect(within(plan).getByText(t("selectiveRun.nothing"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: /start/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t("selectiveRun.wholeCycle") }));
    expect((screen.getByLabelText(t("selectiveRun.phase.design")) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: t("selectiveRun.prepare") }));
    const cycle = await screen.findByRole("region", { name: t("selectiveRun.plan") });
    await waitFor(() => expect(within(cycle).getByText(t("selectiveRun.later", { phases: [t("selectiveRun.phase.scripting"), t("selectiveRun.phase.writing")].join(", ") }), { exact: false })).toBeTruthy());
  });
});
