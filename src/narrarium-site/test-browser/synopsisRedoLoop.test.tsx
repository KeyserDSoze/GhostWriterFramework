import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  OUTLINE_BOOK_FILE,
  createEditorialRun,
  outlineChapterPath,
  readOutlineChapter,
  serializeOutlineBook,
  serializeOutlineChapter,
  writeSynopsisCandidate,
  type EditorialRunRequest,
} from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";

// «Redo the loop» on the drafts of the Synopsis: a button on a draft, and a choice for the selected ones (after a summary that leaves out what cannot be redone and says why);
// either opens the dialog of the launcher (here a stand-in that says what it was opened with) for the chapters, with the settings of the loop that made the newest of the drafts.
// Nothing is asked of the AI and nothing is written until the dialog starts the runs; once it has, the panel says what is being redone.

const mocks = vi.hoisted(() => ({ host: [] as Array<Record<string, unknown>> }));
vi.mock("@/components/compare/RedoLoopHost", () => ({
  default: (props: { open: boolean; targets: unknown[]; last: { runId: string } | null; onOpenChange: (open: boolean) => void; onStarted: (info: { runIds: string[]; targets: unknown[] }) => void }) => {
    mocks.host.push(props as never);
    return props.open ? (
      <div data-redo-host="" data-targets={JSON.stringify(props.targets)} data-last={props.last?.runId ?? ""}>
        <button type="button" data-redo-start="" onClick={() => { props.onStarted({ runIds: ["run-new-1", "run-new-2"], targets: props.targets }); props.onOpenChange(false); }}>start</button>
        <button type="button" data-redo-close="" onClick={() => props.onOpenChange(false)}>close</button>
      </div>
    ) : null;
  },
}));

import i18n from "@/i18n";
import "@/i18n/compare";
import "@/i18n/versionActions";
import SynopsisDraftsCompare from "@/components/compare/SynopsisDraftsCompare";
import { storeOutlineSource } from "@/outline/outlineSource";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const EARLY = new Date("2026-12-01T09:00:00.000Z");
const LATE = new Date("2026-12-02T09:00:00.000Z");

function files(): Record<string, string> {
  return {
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }),
    ...Object.fromEntries([1, 2, 3, 4].map((number) => [outlineChapterPath(number), serializeOutlineChapter({ number, title: `Title ${number}`, body: `Chapter ${number} as the author wrote it.`, origin: "author" })])),
    [BIBLE_DECISIONS_FILE]: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n",
  };
}

async function loop(store: MemoryBookStore, rounds: number, at: Date): Promise<string> {
  const request: EditorialRunRequest = {
    preset: "chapter-design",
    scope: { kind: "chapter", ref: "chapter:1", label: "Chapter 1" },
    rounds: { count: rounds, mode: "up-to" },
    participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], researcher: false, readerIdeaReview: false },
  };
  const created = await createEditorialRun({ store, now: () => at }, request, { createdBy: "author" });
  expect(created.problems).toEqual([]);
  return created.state!.config.runId;
}

async function draft(store: MemoryBookStore, id: string, number: number, at: Date, extra: { run?: string; op?: "update" | "delete"; newEntry?: boolean } = {}): Promise<void> {
  const path = outlineChapterPath(number);
  const file = await store.read(path);
  const active = file && !extra.newEntry ? (await readOutlineChapter(path, number, file.content, file.hash)).entry : null;
  const change = writeSynopsisCandidate({
    id,
    target: active ? { kind: "entry", number } : { kind: "new-entry", number },
    op: extra.op ?? (active ? "update" : "create"),
    active: active ? { hash: active.hash!, contentDigest: active.contentDigest } : null,
    origin: extra.run ? "editorial" : "author",
    ...(extra.run ? { run: extra.run, round: 1 } : {}),
    now: at,
    title: `Draft ${id}`,
    body: extra.op === "delete" ? "" : `Chapter ${number}, again.`,
    note: "A proposal.",
  });
  store.write(change.path, change.content!);
}

async function book(): Promise<{ store: MemoryBookStore; early: string; late: string }> {
  const store = new MemoryBookStore(files());
  const early = await loop(store, 3, EARLY);
  const late = await loop(store, 2, LATE);
  await draft(store, "cand-one", 1, EARLY, { run: early });
  await draft(store, "cand-two", 2, LATE, { run: late });
  await draft(store, "cand-two-b", 2, EARLY, { run: early });
  await draft(store, "cand-three", 3, LATE);
  await draft(store, "cand-gone", 4, LATE, { run: late, op: "delete" });
  await draft(store, "cand-new", 9, LATE, { run: late, newEntry: true });
  return { store, early, late };
}

function open(store: MemoryBookStore) {
  const onChanged = vi.fn();
  const element = (key: string) => <MemoryRouter><SynopsisDraftsCompare book={BOOK} branch="main" source={storeOutlineSource(store)} refreshKey={key} language="en" onChanged={onChanged} /></MemoryRouter>;
  const rendered = render(element("1"));
  return { onChanged, again: (key: string) => rendered.rerender(element(key)) };
}

const present = <T extends Element>(find: () => T | null | undefined, timeout = 15_000) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
}, { timeout });
const shownCard = (id: string) => document.querySelector<HTMLElement>(`li[data-draft-candidate='${id}']`);
const revealDraftCard = (id: string) => {
  const shown = shownCard(id);
  if (shown) return shown;
  const toggle = document.querySelector<HTMLInputElement>("[data-show-drafts]");
  if (!toggle) return null;
  if (!toggle.checked) fireEvent.click(toggle);
  const marker = document.querySelector<HTMLElement>(`[data-drafts-group] [data-draft-candidate='${id}']`);
  const menu = marker?.closest<HTMLElement>("[data-drafts-group]")?.querySelector<HTMLSelectElement>("[data-draft-select]");
  if (menu && menu.value !== id) fireEvent.change(menu, { target: { value: id } });
  return shownCard(id);
};
const card = (id: string) => revealDraftCard(id);
const showDraftCard = async (id: string) => present(() => revealDraftCard(id));
const bulk = () => document.querySelector<HTMLElement>("[data-drafts-bulk]")!;
const hostNow = () => document.querySelector<HTMLElement>("[data-redo-host]");
const targetsOf = (host: HTMLElement) => JSON.parse(host.getAttribute("data-targets")!) as Array<{ kind: string; number?: number }>;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.host.length = 0;
});
afterEach(cleanup);

describe("«Redo the loop» on one draft", () => {
  it("is a button of the draft; it opens the launcher for its chapter with the settings of the loop that made it, and asks and writes nothing by itself", async () => {
    const { store } = await book();
    const before = store.toObject();
    open(store);
    await present(() => card("cand-one"));
    fireEvent.click(within(card("cand-one")!).getByRole("button", { name: t("versionActions.actions.redo") }));
    const host = await present(hostNow);
    expect(targetsOf(host)).toEqual([{ kind: "entry", number: 1 }]);
    expect(host.getAttribute("data-last")).toMatch(/^run-/);
    expect(store.toObject()).toEqual(before);
  });

  it("opens the launcher with no last loop for a draft nobody's loop made", async () => {
    const { store } = await book();
    open(store);
    await present(() => card("cand-three"));
    fireEvent.click(within(card("cand-three")!).getByRole("button", { name: t("versionActions.actions.redo") }));
    const host = await present(hostNow);
    expect(host.getAttribute("data-last")).toBe("");
    expect(targetsOf(host)).toEqual([{ kind: "entry", number: 3 }]);
  });

  it("is off, with the reason, for a draft that deletes an entry and for one with no entry to redo", async () => {
    const { store } = await book();
    open(store);
    await present(() => card("cand-gone"));
    const gone = within(card("cand-gone")!).getByRole("button", { name: t("versionActions.actions.redo") });
    expect(gone).toBeDisabled();
    expect(card("cand-gone")).toHaveTextContent(t("versionActions.disabled.noText"));
    const fresh = within(card("cand-new")!).getByRole("button", { name: t("versionActions.actions.redo") });
    expect(fresh).toBeDisabled();
    expect(card("cand-new")).toHaveTextContent(t("versionActions.disabled.redoNoEntry"));
  });

  it("says what is being redone once the runs are started, tells the page to read the book again, and goes away when dismissed", async () => {
    const { store } = await book();
    const { onChanged } = open(store);
    await present(() => card("cand-one"));
    fireEvent.click(within(card("cand-one")!).getByRole("button", { name: t("versionActions.actions.redo") }));
    fireEvent.click((await present(hostNow)).querySelector<HTMLButtonElement>("[data-redo-start]")!);
    const banner = await present(() => document.querySelector<HTMLElement>("[data-redo-banner]"));
    expect(banner).toHaveTextContent(t("compare.redo.banner.title", { chapters: t("compare.redo.chapterList", { count: 1, numbers: "1" }) }));
    expect(onChanged).toHaveBeenCalled();
    fireEvent.click(within(banner).getByRole("button", { name: t("compare.redo.banner.dismiss") }));
    await waitFor(() => expect(document.querySelector("[data-redo-banner]")).toBeNull());
    expect(hostNow()).toBeNull();
  });
});

describe("«Redo the loop» for the selected drafts", () => {
  it("says first how many chapters it redoes, which drafts it leaves out and why, and asks nothing before the author goes on", async () => {
    const { store } = await book();
    const before = store.toObject();
    open(store);
    await present(() => card("cand-one"));
    for (const id of ["cand-one", "cand-two", "cand-two-b", "cand-gone", "cand-new"]) {
      const visible = await showDraftCard(id);
      fireEvent.click(within(visible).getByRole("checkbox"));
    }
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='redo']")!);
    const summary = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='redo']"));
    expect(summary).toHaveTextContent(t("compare.bulk.summary.redo", { count: 2 }));
    expect(summary.querySelector("[data-bulk-skip='cand-gone']")).toHaveTextContent(t("compare.bulk.skip.noText"));
    expect(summary.querySelector("[data-bulk-skip='cand-new']")).toHaveTextContent(t("compare.bulk.skip.noEntry"));
    expect(summary.querySelector("[data-bulk-skip='cand-two-b']")).toHaveTextContent(t("compare.bulk.skip.sameChapter"));
    expect(hostNow()).toBeNull();
    expect(store.toObject()).toEqual(before);
  });

  it("opens the launcher for the chapters of the drafts that are redone, with the settings of the loop that made the newest of them", async () => {
    const { store, late } = await book();
    open(store);
    await present(() => card("cand-one"));
    for (const id of ["cand-one", "cand-two"]) fireEvent.click(within(card(id)!).getByRole("checkbox"));
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='redo']")!);
    const summary = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='redo']"));
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirmRedo") }));
    const host = await present(hostNow);
    expect(targetsOf(host)).toEqual([{ kind: "entry", number: 1 }, { kind: "entry", number: 2 }]);
    expect(host.getAttribute("data-last")).toBe(late);
    expect(bulk().querySelector("[data-bulk-summary]")).toBeNull();
  });

  it("is offered with the other choices, in Italian too", async () => {
    await i18n.changeLanguage("it");
    const { store } = await book();
    open(store);
    await present(() => card("cand-one"));
    expect(bulk().querySelector("[data-bulk-action='redo']")).toHaveTextContent(t("compare.bulk.actions.redo"));
    expect(t("compare.bulk.actions.redo")).toMatch(/giro/i);
    expect(within(card("cand-one")!).getByRole("button", { name: t("versionActions.actions.redo") })).toBeInTheDocument();
    expect(t("versionActions.actions.redo")).toMatch(/giro/i);
  });
});

describe("what the banner says of a redo, read from the drafts the book has", () => {
  const rows = () => [...document.querySelectorAll<HTMLElement>("[data-redo-chapter]")].map((row) => [row.getAttribute("data-redo-chapter"), row.getAttribute("data-redo-state")]);

  async function started(store: MemoryBookStore) {
    const harness = open(store);
    await present(() => card("cand-one"));
    for (const id of ["cand-one", "cand-two"]) fireEvent.click(within(card(id)!).getByRole("checkbox"));
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='redo']")!);
    const summary = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='redo']"));
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirmRedo") }));
    fireEvent.click((await present(hostNow)).querySelector<HTMLButtonElement>("[data-redo-start]")!);
    await present(() => document.querySelector("[data-redo-banner]"));
    return harness;
  }

  it("lists each chapter of the job as still being made until a draft of its own run is there, and then as ready to compare; a draft of another run, or of another chapter, does not count", async () => {
    const { store } = await book();
    const { again } = await started(store);
    expect(rows()).toEqual([["1", "waiting"], ["2", "waiting"]]);
    expect(document.querySelector("[data-redo-chapter='1']")).toHaveTextContent(t("compare.redo.banner.waiting"));
    expect(document.querySelector("[data-redo-compare]")).toBeNull();
    // A draft that another loop made, and a draft of the run made for another chapter: neither is the new draft of this one.
    await draft(store, "cand-other-run", 1, LATE, { run: "run-someone-else" });
    await draft(store, "cand-wrong-chapter", 3, LATE, { run: "run-new-1" });
    again("2");
    await present(() => card("cand-other-run"));
    expect(rows()).toEqual([["1", "waiting"], ["2", "waiting"]]);
    // Its loop ends: the run writes its draft beside the earlier ones.
    await draft(store, "cand-one-again", 1, LATE, { run: "run-new-1" });
    again("3");
    await waitFor(() => expect(rows()).toEqual([["1", "ready"], ["2", "waiting"]]));
    expect(document.querySelector("[data-redo-chapter='1']")).toHaveTextContent(t("compare.redo.banner.ready"));
    expect(document.querySelector("[data-redo-chapter='2']")).toHaveTextContent(t("compare.redo.banner.waiting"));
    expect(document.querySelector("[data-redo-compare='2']")).toBeNull();
    // One chapter ready: its button, not «compare all».
    expect(document.querySelector("[data-redo-compare-all]")).toBeNull();
    expect(within(document.querySelector<HTMLElement>("[data-redo-chapter='1']")!).getByRole("button", { name: t("compare.redo.banner.compareLabel", { what: `${t("compare.synopsis.chapter", { number: 1 })} · Title 1` }) })).toBeEnabled();
  });

  it("opens the comparison of the chapter: A the draft the loop was redone from, B the draft it made; and nothing is written by opening it", async () => {
    const { store } = await book();
    const { again } = await started(store);
    await draft(store, "cand-one-again", 1, LATE, { run: "run-new-1" });
    again("2");
    fireEvent.click(await present(() => document.querySelector<HTMLButtonElement>("[data-redo-compare='1']")));
    const dialog = await present(() => document.querySelector<HTMLElement>("[data-pair-dialog]"));
    const before = store.toObject();
    expect(dialog.querySelector("[data-pair-pane='a']")).toHaveAttribute("data-pair-ref", "candidate:cand-one");
    expect(dialog.querySelector("[data-pair-pane='b']")).toHaveAttribute("data-pair-ref", "candidate:cand-one-again");
    expect(dialog.querySelector("[data-pair-steps]")).toBeNull();
    expect(store.toObject()).toEqual(before);
  });

  it("keeps the pair the loop started from: once the author kept one, the chapter is decided in the banner, and the older draft stays the older one", async () => {
    const { store } = await book();
    const { again } = await started(store);
    await draft(store, "cand-one-again", 1, LATE, { run: "run-new-1" });
    again("2");
    fireEvent.click(await present(() => document.querySelector<HTMLButtonElement>("[data-redo-compare='1']")));
    const dialog = await present(() => document.querySelector<HTMLElement>("[data-pair-dialog]"));
    fireEvent.click(within(dialog.querySelector<HTMLElement>("[data-pair-pane='a']")!).getByRole("button", { name: t("compare.pair.decide.keep") }));
    await present(() => dialog.querySelector("[data-pair-outcome='keptOne']"));
    fireEvent.click(dialog.querySelector<HTMLButtonElement>("[data-pair-close]")!);
    await waitFor(() => expect(document.querySelector("[data-pair-dialog]")).toBeNull());
    await waitFor(() => expect(rows()).toEqual([["1", "decided"], ["2", "waiting"]]));
    expect(document.querySelector("[data-redo-chapter='1']")).toHaveTextContent(t("compare.redo.banner.decided", { status: t("compare.pair.status.keptA") }));
    expect(document.querySelector("[data-redo-compare='1']")).toBeNull();
  });

  it("offers the comparison on the chapter's own header, for a chapter with two drafts, redone or not", async () => {
    const { store } = await book();
    open(store);
    await present(() => card("cand-one"));
    expect(document.querySelector("[data-pair-open='2']")).toHaveTextContent(t("compare.pair.open"));
    expect(document.querySelector("[data-pair-open='1']")).toBeNull();
    expect(document.querySelector("[data-pair-open='3']")).toBeNull();
    expect(document.querySelector("[data-pair-open='4']")).toBeNull();
  });
});
