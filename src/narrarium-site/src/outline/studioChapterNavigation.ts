import { create } from "zustand";
import type { ResolveProposalsStatus } from "narrarium-engine";
import { draftWaits } from "@/environment/designReadiness";
import type { SynopsisDraftGroup, SynopsisDraftsView } from "@/compare/synopsisCompareModel";

/**
 * Where a chapter of the Studio stands, said the same way by the navigator, the overview and the view «To decide»:
 * - `active`: the Director works on one of its drafts now (a running resolution);
 * - `queued`: a running resolution will get to it;
 * - `waiting`: the Director looked at it and left the choice to the author (or could not decide), and its draft still waits;
 * - `pending`: a draft waits for the author's choice;
 * - `decided`: it had drafts and none waits any more (a draft that went out of date because another one was used, or the entry was rewritten, waits for nobody);
 * - `untouched`: no draft was ever proposed for it.
 */
export type StudioChapterState = "active" | "queued" | "waiting" | "pending" | "decided" | "untouched";
export type StudioChapterView = "all" | "one";

export const STUDIO_CHAPTER_STATES: readonly StudioChapterState[] = ["active", "queued", "waiting", "pending", "decided", "untouched"];

export interface StudioChapterNavigationItem {
  key: string;
  number?: number;
  title: string;
  state: StudioChapterState;
  unresolved: boolean;
  /** How many of its drafts wait for the author's choice. */
  drafts: number;
}

export interface StudioChapterNavigationModel {
  chapters: StudioChapterNavigationItem[];
  /** The drafts were read and their chapters published: until then nothing is known of them. */
  published: boolean;
  view: StudioChapterView;
  selectedKey: string | null;
  followLive: boolean;
  /** Changes for a deliberate navigation request, including one to the already selected chapter. */
  revision: number;
}

interface StudioChapterNavigationStore {
  books: Record<string, StudioChapterNavigationModel>;
}

const EMPTY: StudioChapterNavigationModel = { chapters: [], published: false, view: "all", selectedKey: null, followLive: false, revision: 0 };

export const useStudioChapterNavigationStore = create<StudioChapterNavigationStore>(() => ({ books: {} }));

function mutate(bookId: string, change: (model: StudioChapterNavigationModel) => StudioChapterNavigationModel): void {
  useStudioChapterNavigationStore.setState((store) => ({
    books: { ...store.books, [bookId]: change(store.books[bookId] ?? EMPTY) },
  }));
}

/** Publish the values owned by SynopsisDraftsCompare without replacing the author's current view or Follow live preference. */
export function publishStudioChapterNavigation(bookId: string, chapters: readonly StudioChapterNavigationItem[]): void {
  mutate(bookId, (model) => {
    const selectedKey = model.selectedKey && chapters.some((chapter) => chapter.key === model.selectedKey) ? model.selectedKey : null;
    return { ...model, chapters: [...chapters], published: true, selectedKey, view: model.view === "one" && !selectedKey ? "all" : model.view };
  });
}

export function clearStudioChapterNavigation(bookId: string): void {
  useStudioChapterNavigationStore.setState((store) => {
    if (!(bookId in store.books)) return store;
    const books = { ...store.books };
    delete books[bookId];
    return { books };
  });
}

function navigateTo(bookId: string, key: string): void {
  mutate(bookId, (model) => ({ ...model, view: "one", selectedKey: key, revision: model.revision + 1 }));
}

export function selectStudioChapter(bookId: string, key: string): void {
  const chapters = useStudioChapterNavigationStore.getState().books[bookId]?.chapters ?? [];
  if (chapters.some((chapter) => chapter.key === key)) navigateTo(bookId, key);
}

export function selectStudioChapterNumber(bookId: string, number: number): boolean {
  const chapter = useStudioChapterNavigationStore.getState().books[bookId]?.chapters.find((item) => item.number === number);
  if (!chapter) return false;
  navigateTo(bookId, chapter.key);
  return true;
}

export function showAllStudioChapters(bookId: string): void {
  mutate(bookId, (model) => ({ ...model, view: "all", revision: model.revision + 1 }));
}

function adjacent(bookId: string, direction: -1 | 1): void {
  const model = useStudioChapterNavigationStore.getState().books[bookId];
  if (!model?.chapters.length) return;
  const current = Math.max(0, model.chapters.findIndex((chapter) => chapter.key === model.selectedKey));
  const index = model.selectedKey ? (current + direction + model.chapters.length) % model.chapters.length : direction === 1 ? 0 : model.chapters.length - 1;
  navigateTo(bookId, model.chapters[index].key);
}

export function previousStudioChapter(bookId: string): void { adjacent(bookId, -1); }
export function nextStudioChapter(bookId: string): void { adjacent(bookId, 1); }

/** Active Director work wins; otherwise move to the next unresolved chapter after the current one. */
export function goToNextStudioChoice(bookId: string): boolean {
  const model = useStudioChapterNavigationStore.getState().books[bookId];
  if (!model) return false;
  const active = model.chapters.find((chapter) => chapter.state === "active");
  if (active) { navigateTo(bookId, active.key); return true; }
  const unresolved = model.chapters.filter((chapter) => chapter.unresolved);
  if (!unresolved.length) return false;
  const current = model.chapters.findIndex((chapter) => chapter.key === model.selectedKey);
  const next = current < 0 ? unresolved[0] : model.chapters.slice(current + 1).find((chapter) => chapter.unresolved) ?? unresolved[0];
  navigateTo(bookId, next.key);
  return true;
}

export function setStudioFollowLive(bookId: string, follow: boolean): void {
  mutate(bookId, (model) => ({ ...model, followLive: follow }));
}

export function advanceStudioChoiceAfterDecision(bookId: string): void {
  if (useStudioChapterNavigationStore.getState().books[bookId]?.followLive) goToNextStudioChoice(bookId);
}

export function useStudioChapterNavigation(bookId: string | undefined) {
  const model = useStudioChapterNavigationStore((store) => (bookId ? store.books[bookId] : undefined) ?? EMPTY);
  return {
    ...model,
    selectChapter: (key: string) => { if (bookId) selectStudioChapter(bookId, key); },
    selectChapterNumber: (number: number) => (bookId ? selectStudioChapterNumber(bookId, number) : false),
    previous: () => { if (bookId) previousStudioChapter(bookId); },
    next: () => { if (bookId) nextStudioChapter(bookId); },
    showAll: () => { if (bookId) showAllStudioChapters(bookId); },
    nextChoice: () => (bookId ? goToNextStudioChoice(bookId) : false),
    setFollowLive: (follow: boolean) => { if (bookId) setStudioFollowLive(bookId, follow); },
  };
}

/** A chapter that waits for someone: the Director working on it or about to, or the author. */
export function isUnresolved(state: StudioChapterState): boolean {
  return state === "active" || state === "queued" || state === "waiting" || state === "pending";
}

export interface StudioProgress {
  /** Chapters that wait (for the Director or for the author), and how many of their drafts wait. */
  toDecide: number;
  drafts: number;
  /** Chapters whose drafts are all decided, of those that ever had one. */
  decided: number;
  total: number;
  /** Chapters the Director works on now or will get to. */
  working: number;
}

/** The one count of the Studio: the overview, the view «To decide» and the navigator say these numbers, never their own. */
export function studioProgress(chapters: readonly StudioChapterNavigationItem[]): StudioProgress {
  let toDecide = 0;
  let drafts = 0;
  let decided = 0;
  let working = 0;
  for (const chapter of chapters) {
    if (chapter.unresolved) {
      toDecide += 1;
      drafts += chapter.drafts;
    }
    if (chapter.state === "decided") decided += 1;
    if (chapter.state === "active" || chapter.state === "queued") working += 1;
  }
  return { toDecide, drafts, decided, total: toDecide + decided, working };
}

function targetKey(target: string): string | null {
  if (target.trim() === "book") return "book";
  const chapter = /^chapter\s+(\d+)$/i.exec(target.trim());
  return chapter?.[1] ?? null;
}

interface JobRow {
  id: string;
  target: string;
  state: "waiting" | "running" | "done" | "error";
  outcome?: string;
}

/** What the Director did of each draft: the live rows while it works, its result once it is done. */
function jobRows(job: ResolveProposalsStatus | undefined): JobRow[] {
  if (!job) return [];
  if (job.rows) return job.rows;
  return (job.result?.drafts ?? []).map((draft) => ({ id: draft.id, target: draft.target, state: "done" as const, outcome: draft.outcome }));
}

const DIRECTOR_DECIDED: ReadonlySet<string> = new Set(["used", "kept", "merged"]);

/**
 * The drafts' own state wins: a chapter with no draft waiting is decided whatever an earlier resolution said of it. While a resolution runs, its rows say more: the draft it works on
 * now, the ones it will get to, and the choices it already made (they reach the book when it ends, so the drafts do not show them yet). A draft the Director left to the author
 * (or could not decide) is said to wait for the author for as long as that very draft waits.
 */
function chapterState(group: SynopsisDraftGroup | undefined, rows: readonly JobRow[], running: boolean): { state: StudioChapterState; drafts: number } {
  const review = (group?.items ?? []).filter((item) => item.candidate.origin !== "previous" && item.candidate.status !== "superseded");
  const pending = review.filter((item) => draftWaits(item.candidate, item.state));
  const drafts = pending.length;
  if (running) {
    if (rows.some((row) => row.state === "running")) return { state: "active", drafts };
    if (drafts && rows.some((row) => row.state === "waiting")) return { state: "queued", drafts };
    if (drafts && rows.length && rows.every((row) => row.state === "done" && DIRECTOR_DECIDED.has(row.outcome ?? ""))) return { state: "decided", drafts: 0 };
  }
  if (!review.length) return { state: "untouched", drafts };
  if (!drafts) return { state: "decided", drafts };
  const waiting = new Set(pending.map((item) => item.candidate.id));
  if (rows.some((row) => waiting.has(row.id) && (row.state === "error" || row.outcome === "left" || row.outcome === "failed"))) return { state: "waiting", drafts };
  return { state: "pending", drafts };
}

/** Values from the loaded Synopsis and the Director job, including chapters with no draft (old/untouched). */
export function studioNavigationItems(view: SynopsisDraftsView, job?: ResolveProposalsStatus): StudioChapterNavigationItem[] {
  const groups = new Map(view.groups.map((group) => [group.key, group]));
  const groupOf = new Map(view.items.map((item) => [item.candidate.id, item.group]));
  const rowsOf = new Map<string, JobRow[]>();
  for (const row of jobRows(job)) {
    const key = groupOf.get(row.id) ?? targetKey(row.target);
    if (key) rowsOf.set(key, [...(rowsOf.get(key) ?? []), row]);
  }
  const running = job?.state === "running";
  const item = (key: string, title: string, number?: number): StudioChapterNavigationItem => {
    const { state, drafts } = chapterState(groups.get(key), rowsOf.get(key) ?? [], running);
    return { key, ...(number !== undefined ? { number } : {}), title, state, unresolved: isUnresolved(state), drafts };
  };
  const chapters = view.outline.chapters.map((chapter) => item(String(chapter.number), chapter.title, chapter.number));
  const bookGroup = groups.get("book");
  const result = bookGroup ? [item("book", view.outline.book?.title ?? bookGroup.title), ...chapters] : chapters;
  return result.concat(view.groups.filter((group) => group.kind === "chapter" && !result.some((entry) => entry.key === group.key)).map((group) => item(group.key, group.title, group.number)));
}
