import { describe, expect, it } from "vitest";
import { OUTLINE_BOOK_FILE, outlineChapterPath, readOutlineChapter, serializeOutlineBook, serializeOutlineChapter, writeSynopsisCandidate, type ResolveProposalsStatus } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import { keepChanges, loadSynopsisDrafts, type SynopsisDraftsView } from "@/compare/synopsisCompareModel";
import { useDraftCommit } from "@/compare/synopsisActions";
import { storeOutlineSource } from "@/outline/outlineSource";
import { studioNavigationItems, studioProgress } from "@/outline/studioChapterNavigation";

// Where each chapter of the Studio stands — the dots of the navigator, the overview and the view «To decide» say it from this one model. The drafts' own state wins: a chapter whose
// drafts no longer wait is decided, whatever an earlier resolution of the Director said of it, and an older draft that went out of date when a newer one was used waits for nobody. While
// a resolution runs (it writes its choices when it ends), its rows say where the Director is, what it will get to, and what it already decided.

const T0 = new Date("2026-12-01T09:00:00.000Z");
const T1 = new Date("2026-12-02T09:00:00.000Z");
const T2 = new Date("2026-12-03T09:00:00.000Z");

function files(chapters = 5): Record<string, string> {
  return {
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ title: "Glass", body: "A harbour town built on glass hides a lie.", origin: "author" }),
    ...Object.fromEntries(Array.from({ length: chapters }, (_, index) => [outlineChapterPath(index + 1), serializeOutlineChapter({ number: index + 1, title: `Chapter ${index + 1}`, body: `Mira, step ${index + 1}.`, origin: "author" })])),
  };
}

async function addDraft(store: MemoryBookStore, id: string, number: number, at = T0): Promise<void> {
  const path = outlineChapterPath(number);
  const file = (await store.read(path))!;
  const { entry } = await readOutlineChapter(path, number, file.content, file.hash);
  const change = writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "update", active: { hash: entry.hash!, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-7", round: 1, now: at, title: `Chapter ${number}, again`, body: `The draft ${id} of chapter ${number}.`, note: "Sharper." });
  store.write(change.path, change.content!);
}

const load = (store: MemoryBookStore) => loadSynopsisDrafts(storeOutlineSource(store), "en");
const itemOf = (view: SynopsisDraftsView, id: string) => view.items.find((item) => item.candidate.id === id)!;
const states = (view: SynopsisDraftsView, job?: ResolveProposalsStatus) => Object.fromEntries(studioNavigationItems(view, job).map((item) => [item.key, item.state]));

async function use(store: MemoryBookStore, id: string) {
  const view = await load(store);
  expect((await useDraftCommit(storeOutlineSource(store), view, itemOf(view, id), { language: "en", now: T2 })).kind).toBe("used");
}

async function keep(store: MemoryBookStore, id: string) {
  const view = await load(store);
  await storeOutlineSource(store).commit(keepChanges(itemOf(view, id), "author", T2), "keep");
}

const row = (id: string, target: string, state: "waiting" | "running" | "done" | "error", outcome?: "used" | "kept" | "merged" | "left" | "failed") => ({ id, target, state, ...(outcome ? { outcome } : {}) });

describe("where a chapter of the Studio stands", () => {
  it("says the drafts that wait, the chapters decided and the ones that never had a draft, and counts them once", async () => {
    const store = new MemoryBookStore(files(4));
    await addDraft(store, "cand-1a", 1);
    await addDraft(store, "cand-1b", 1, T1);
    await addDraft(store, "cand-2", 2);
    await addDraft(store, "cand-3", 3);
    await keep(store, "cand-3");
    const view = await load(store);
    const items = studioNavigationItems(view);
    expect(items.map((item) => [item.key, item.state, item.drafts, item.unresolved])).toEqual([
      ["1", "pending", 2, true],
      ["2", "pending", 1, true],
      ["3", "decided", 0, false],
      ["4", "untouched", 0, false],
    ]);
    expect(studioProgress(items)).toEqual({ toDecide: 2, drafts: 3, decided: 1, total: 3, working: 0 });
  });

  it("counts a chapter decided once its newer draft is used, though the older one went out of date with it (the two drafts of a chapter)", async () => {
    const store = new MemoryBookStore(files(2));
    await addDraft(store, "cand-1a", 1);
    await addDraft(store, "cand-1b", 1, T1);
    await use(store, "cand-1b");
    const view = await load(store);
    expect(itemOf(view, "cand-1a").state).toBe("stale");
    expect(states(view)).toMatchObject({ 1: "decided", 2: "untouched" });
    expect(studioProgress(studioNavigationItems(view))).toMatchObject({ toDecide: 0, decided: 1, total: 1 });
  });

  it("lets the drafts win over a resolution that ended: what the author decided afterwards is decided, and only a draft the Director left that still waits waits for the author", async () => {
    const store = new MemoryBookStore(files(3));
    await addDraft(store, "cand-1", 1);
    await addDraft(store, "cand-2", 2);
    await addDraft(store, "cand-3", 3);
    const done: ResolveProposalsStatus = {
      state: "done",
      result: { drafts: [{ id: "cand-1", target: "chapter 1", outcome: "left", detail: "The Director asks you to choose." }, { id: "cand-2", target: "chapter 2", outcome: "left", detail: "The Director asks you to choose." }, { id: "cand-3", target: "chapter 3", outcome: "left", detail: "Not resolved: the provider failed." }], superseded: [], problems: [], usage: { calls: 3 } },
    };
    expect(states(await load(store), done)).toEqual({ 1: "waiting", 2: "waiting", 3: "waiting" });
    // The author decides chapter 1 after the resolution: the row that said «left» no longer counts.
    await keep(store, "cand-1");
    await use(store, "cand-2");
    expect(states(await load(store), done)).toEqual({ 1: "decided", 2: "decided", 3: "waiting" });
    // A new draft of chapter 3 is not the one the Director left: it is to decide, like any other.
    await keep(store, "cand-3");
    await addDraft(store, "cand-3b", 3, T2);
    expect(states(await load(store), done)).toMatchObject({ 3: "pending" });
  });

  it("follows a running resolution: the chapter it works on, the ones it will get to, and the choices it made before they reach the book", async () => {
    const store = new MemoryBookStore(files(5));
    for (const number of [1, 2, 3, 4]) await addDraft(store, `cand-${number}`, number);
    const view = await load(store);
    const running: ResolveProposalsStatus = {
      state: "running",
      rows: [row("cand-1", "chapter 1", "done", "used"), row("cand-2", "chapter 2", "done", "left"), row("cand-3", "chapter 3", "running"), row("cand-4", "chapter 4", "waiting")],
    };
    const items = studioNavigationItems(view, running);
    expect(Object.fromEntries(items.map((item) => [item.key, item.state]))).toEqual({ 1: "decided", 2: "waiting", 3: "active", 4: "queued", 5: "untouched" });
    expect(studioProgress(items)).toEqual({ toDecide: 3, drafts: 3, decided: 1, total: 4, working: 2 });
    // The same rows in a resolution that was stopped: nothing runs and nothing waits for the Director; what it did not write is still to decide.
    expect(states(view, { ...running, state: "cancelled" })).toEqual({ 1: "pending", 2: "waiting", 3: "pending", 4: "pending", 5: "untouched" });
  });
});
