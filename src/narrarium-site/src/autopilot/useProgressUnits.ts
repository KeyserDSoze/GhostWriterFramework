import { useEffect, useRef, useState } from "react";
import type { BookEntry } from "@/types/settings";
import type { DotsUnits } from "@/autopilot/progressDots";

export type ProgressUnits = DotsUnits & { chapters: Array<{ number: number; title: string }> };

/** The least time between two readings of the book while the autopilot works: the state changes at every step, and the ledgers are read from the whole working copy. */
export const PROGRESS_REREAD_MS = 8000;

/**
 * The rows of the ledgers of a book for the dots, read from its local working copy when the dots are shown and again when `refreshKey` changes (not more often than
 * `PROGRESS_REREAD_MS`; a change that comes sooner is read at the end of the wait). A device without the working copy has none (`null`: the dots follow the autopilot's state alone). A late
 * answer of an earlier reading never replaces a newer one.
 */
export function useProgressUnits(book: BookEntry | null | undefined, branch: string, enabled: boolean, refreshKey: unknown): { units: ProgressUnits | null; reading: boolean } {
  const [units, setUnits] = useState<ProgressUnits | null>(null);
  const [reading, setReading] = useState(false);
  const bookRef = useRef(book);
  bookRef.current = book;
  const generation = useRef(0);
  const lastRead = useRef(0);
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}|${branch}` : "";

  useEffect(() => {
    const current = bookRef.current;
    if (!enabled || !current) return;
    const wait = Math.max(0, lastRead.current + PROGRESS_REREAD_MS - Date.now());
    const run = async () => {
      const mine = ++generation.current;
      lastRead.current = Date.now();
      setReading(true);
      try {
        const [{ createBrowserBookStore }, { loadProgressUnits }] = await Promise.all([import("@/autopilot/browserStore"), import("@/autopilot/progressUnits")]);
        const next = await loadProgressUnits(createBrowserBookStore(current, branch));
        if (mine === generation.current) setUnits(next);
      } catch {
        if (mine === generation.current) setUnits(null);
      } finally {
        if (mine === generation.current) setReading(false);
      }
    };
    const timer = setTimeout(() => void run(), wait);
    return () => clearTimeout(timer);
  }, [enabled, bookKey, branch, refreshKey]);

  useEffect(() => () => { generation.current += 1; }, []);

  return { units: enabled ? units : null, reading };
}
