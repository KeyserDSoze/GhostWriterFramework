import { useEffect, useState } from "react";
import { create } from "zustand";
import { useAutopilotStore } from "@/autopilot/store";
import { useBooksStore } from "@/store/booksStore";

/**
 * What the pages of a book know that its files do not say yet: the entries of the Synopsis the author is changing and has not saved (published by the
 * Synopsis, which holds them), and when the book may have changed elsewhere (a step of the autopilot, a sync, the book read again, the page back in view).
 * The card that approves the entries reads both wherever it is shown.
 */

interface UnsavedEntries {
  books: Record<string, readonly number[]>;
}

const NONE: readonly number[] = Object.freeze([]);
const useUnsavedEntriesStore = create<UnsavedEntries>(() => ({ books: {} }));

const same = (left: readonly number[], right: readonly number[]) => left.length === right.length && left.every((number, index) => number === right[index]);

/** The Synopsis says which of its entries have unsaved changes (an empty list, or `null` when it closes). */
export function publishUnsavedEntries(bookId: string, numbers: readonly number[] | null): void {
  useUnsavedEntriesStore.setState((state) => {
    const current = state.books[bookId] ?? NONE;
    const next = numbers ? [...numbers].sort((left, right) => left - right) : NONE;
    if (same(current, next)) return state;
    const books = { ...state.books };
    if (next.length) books[bookId] = next;
    else delete books[bookId];
    return { books };
  });
}

/** The chapters of a book whose entry has changes the author has not saved, in order. */
export function useUnsavedEntries(bookId: string): readonly number[] {
  return useUnsavedEntriesStore((state) => state.books[bookId] ?? NONE);
}

/** A key that changes when the book may have changed outside the component: a step of its autopilot, a sync, the book read again, the window back in focus. */
export function useBookRefreshKey(bookId: string): string {
  const finishedSteps = useAutopilotStore((state) => {
    let count = 0;
    for (const entry of state.feed) if (entry.event.bookId === bookId && entry.event.type === "task-finished") count += 1;
    return count;
  });
  const lastSync = useAutopilotStore((state) => state.views[bookId]?.sync?.at ?? "");
  const structureGeneration = useBooksStore((state) => state.structureGenerations[bookId] ?? 0);
  const [focusCount, setFocusCount] = useState(0);
  useEffect(() => {
    const onFocus = () => setFocusCount((count) => count + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  return `${finishedSteps}|${lastSync}|${structureGeneration}|${focusCount}`;
}
