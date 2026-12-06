import { create } from "zustand";
import type { ResolveProposalsStatus } from "narrarium-engine";
import type { SynopsisDraftGroup, SynopsisDraftsView } from "@/compare/synopsisCompareModel";

export type StudioChapterState = "active" | "pending" | "waiting" | "decided" | "untouched";
export type StudioChapterView = "all" | "one";

export interface StudioChapterNavigationItem {
  key: string;
  number?: number;
  title: string;
  state: StudioChapterState;
  unresolved: boolean;
}

export interface StudioChapterNavigationModel {
  chapters: StudioChapterNavigationItem[];
  view: StudioChapterView;
  selectedKey: string | null;
  followLive: boolean;
  /** Changes for a deliberate navigation request, including one to the already selected chapter. */
  revision: number;
}

interface StudioChapterNavigationStore {
  books: Record<string, StudioChapterNavigationModel>;
}

const EMPTY: StudioChapterNavigationModel = { chapters: [], view: "all", selectedKey: null, followLive: false, revision: 0 };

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
    return { ...model, chapters: [...chapters], selectedKey, view: model.view === "one" && !selectedKey ? "all" : model.view };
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

function targetKey(target: string): string | null {
  if (target.trim() === "book") return "book";
  const chapter = /^chapter\s+(\d+)$/i.exec(target.trim());
  return chapter?.[1] ?? null;
}

function groupState(group: SynopsisDraftGroup | undefined, job: ResolveProposalsStatus | undefined): StudioChapterState {
  if (!group) return "untouched";
  const rows = job?.rows ?? job?.result?.drafts ?? [];
  const row = rows.find((entry) => targetKey(entry.target) === group.key);
  if (row && "state" in row && row.state === "running") return "active";
  if (row && "outcome" in row && (row.outcome === "left" || row.outcome === "failed")) return "waiting";
  if (row && "state" in row && row.state === "waiting") return "pending";
  if (row && "outcome" in row && (row.outcome === "used" || row.outcome === "kept" || row.outcome === "merged")) return "decided";
  const review = group.items.filter((item) => item.candidate.origin !== "previous" && item.candidate.status !== "superseded");
  if (review.some((item) => item.state === "pending" || item.state === "stale")) return "pending";
  if (review.length && review.every((item) => item.state !== "pending" && item.state !== "stale")) return "decided";
  return "untouched";
}

/** Values from the loaded Synopsis and the Director job, including chapters with no draft (old/untouched). */
export function studioNavigationItems(view: SynopsisDraftsView, job?: ResolveProposalsStatus): StudioChapterNavigationItem[] {
  const groups = new Map(view.groups.map((group) => [group.key, group]));
  const outlineGroups = view.outline.chapters.map((chapter) => {
    const key = String(chapter.number);
    const state = groupState(groups.get(key), job);
    return { key, number: chapter.number, title: chapter.title, state, unresolved: state === "active" || state === "pending" || state === "waiting" };
  });
  const bookGroup = groups.get("book");
  const result = bookGroup ? (() => {
    const state = groupState(bookGroup, job);
    return [{ key: "book", title: view.outline.book?.title ?? bookGroup.title, state, unresolved: state === "active" || state === "pending" || state === "waiting" }, ...outlineGroups];
  })() : outlineGroups;
  return result.concat(view.groups.filter((group) => group.kind === "chapter" && !result.some((item) => item.key === group.key)).map((group) => {
    const state = groupState(group, job);
    return { key: group.key, number: group.number, title: group.title, state, unresolved: state === "active" || state === "pending" || state === "waiting" };
  }));
}
