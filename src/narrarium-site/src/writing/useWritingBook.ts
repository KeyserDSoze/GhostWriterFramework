import { useCallback, useEffect, useRef, useState } from "react";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { loadWritingBook, type WritingBook } from "@/narrarium/writingProposals";
import type { BookEntry } from "@/types/settings";

/** The Writing of a book as a page shows it, with how its reading went. */
export interface WritingBookState {
  data: WritingBook | null;
  loading: boolean;
  /** Why it could not be read (the message of the error), `null` when it was. */
  error: string | null;
  /** The book has no local working copy yet on this device: it must be opened once. */
  missingCopy: boolean;
  reload: () => Promise<void>;
}

/**
 * The chapters and scenes of a book in the Writing environment (the engine's units, their consolidation and the refreshes left), read from the book's local
 * working copy, again when `refreshKey` changes and with `reload`. A late answer of an earlier reading never replaces a newer one.
 */
export function useWritingBook(book: BookEntry | null | undefined, branch: string, ready: boolean, refreshKey?: unknown): WritingBookState {
  const [data, setData] = useState<WritingBook | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [missingCopy, setMissingCopy] = useState(false);
  const generation = useRef(0);
  const bookRef = useRef(book);
  bookRef.current = book;
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}` : "";

  const reload = useCallback(async () => {
    const current = bookRef.current;
    if (!current || !ready) return;
    const reading = ++generation.current;
    setLoading(true);
    try {
      const next = await loadWritingBook({ book: current, branch });
      if (reading !== generation.current) return;
      setData(next);
      setError(null);
      setMissingCopy(false);
    } catch (failure) {
      if (reading !== generation.current) return;
      setMissingCopy(failure instanceof LocalWorkingCopyMissingError);
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (reading === generation.current) setLoading(false);
    }
  }, [branch, ready]);

  useEffect(() => {
    void reload();
  }, [reload, bookKey, refreshKey]);

  // A reading that ends after the page is gone changes nothing (it would only set the state of a page that is not there).
  useEffect(() => () => { generation.current += 1; }, []);

  return { data, loading, error, missingCopy, reload };
}
