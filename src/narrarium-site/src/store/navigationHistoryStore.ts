import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface NavigationHistoryEntry {
  pathname: string;
  label: string;
  kind: string;
  bookId: string;
  updatedAt: number;
}

/** How many of the last chapters, scenes and entries the quick jump remembers. */
export const RECENT_LIMIT = 8;

interface NavigationHistoryState {
  current: NavigationHistoryEntry | null;
  previous: NavigationHistoryEntry | null;
  /** The last places the author worked at, newest first, kept on this device so that «continue where I left» works after a reload. */
  recent: NavigationHistoryEntry[];
  record: (entry: NavigationHistoryEntry) => void;
}

export const useNavigationHistoryStore = create<NavigationHistoryState>()(
  persist(
    (set, get) => ({
      current: null,
      previous: null,
      recent: [],
      record: (entry) => {
        const { current, previous, recent } = get();
        const remembered = [{ ...entry, updatedAt: Date.now() }, ...recent.filter((item) => item.pathname !== entry.pathname)].slice(0, RECENT_LIMIT);
        if (current?.pathname === entry.pathname) {
          set({ current: { ...current, ...entry, updatedAt: Date.now() }, recent: remembered });
          return;
        }
        set({ current: entry, previous: current ?? previous, recent: remembered });
      },
    }),
    {
      name: "narrarium-recent-places",
      partialize: (state) => ({ recent: state.recent }),
      // What a hand left in the storage is read as far as it is a list of places.
      merge: (persisted, current) => {
        const stored = (persisted as { recent?: unknown } | undefined)?.recent;
        const recent = Array.isArray(stored)
          ? stored.filter((item): item is NavigationHistoryEntry => Boolean(item) && typeof item.pathname === "string" && typeof item.label === "string" && typeof item.bookId === "string" && typeof item.kind === "string").slice(0, RECENT_LIMIT)
          : [];
        return { ...current, recent };
      },
    },
  ),
);
