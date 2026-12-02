import { useCallback, useEffect, useRef, useState } from "react";
import type { BookStore } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { loadNetworkData, type NetworkData } from "@/network/networkModel";
import type { BookEntry } from "@/types/settings";

export type NetworkLoadState = "loading" | "ready" | "failed" | "missing";

export interface NarrativeNetwork {
  /** `ready` as soon as a network is on the screen, even when the last reading failed (`error` says so). */
  state: NetworkLoadState;
  /** The network last read (kept on the screen while the book is read again). */
  data: NetworkData | null;
  /** The store of the working copy the network was read from: every write of the views goes through it. */
  store: BookStore | null;
  /** Why the last reading failed: the working copy is missing on this device, or the book could not be read. */
  error: "failed" | "missing" | null;
  /** The book is being read again with a network already on the screen. */
  refreshing: boolean;
  reload: () => void;
}

/**
 * The network of a book, read from its working copy on this device, again when `refreshKey` changes and when `reload` is called (after a write of the
 * views). What was read stays on the screen while the book is read again.
 */
export function useNarrativeNetwork(book: BookEntry | null | undefined, branch: string, refreshKey: string, volumes: ReadonlyArray<{ uid: string; title: string }> = []): NarrativeNetwork {
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<{ key: string; data: NetworkData | null; store: BookStore | null; error: "failed" | "missing" | null } | null>(null);
  const bookRef = useRef(book);
  bookRef.current = book;
  const volumesKey = volumes.map((volume) => `${volume.uid}\u0001${volume.title}`).join("\u0002");
  const volumesRef = useRef(volumes);
  volumesRef.current = volumes;
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}|${book.storageMode ?? ""}|${book.localRepositoryId ?? ""}` : "";
  const key = bookKey ? `${bookKey}|${branch}|${refreshKey}|${nonce}|${volumesKey}` : "";

  useEffect(() => {
    const target = bookRef.current;
    if (!key || !target) return undefined;
    let current = true;
    let store: BookStore | null = null;
    try {
      store = createBrowserBookStore(target, branch);
    } catch {
      setResult((previous) => ({ key, data: previous?.data ?? null, store: null, error: "failed" }));
      return undefined;
    }
    const opened = store;
    loadNetworkData(opened, { volumes: volumesRef.current })
      .then((data) => {
        if (current) setResult({ key, data, store: opened, error: null });
      })
      .catch((error: unknown) => {
        if (!current) return;
        const missing = error instanceof Error && error.name === "LocalWorkingCopyMissingError";
        setResult((previous) => ({ key, data: previous?.data ?? null, store: previous?.store ?? null, error: missing ? "missing" : "failed" }));
      });
    return () => {
      current = false;
    };
  }, [key, branch]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);
  const settled = result?.key === key;
  const data = result?.data ?? null;
  const error = settled ? result?.error ?? null : null;
  const state: NetworkLoadState = data ? "ready" : error ?? "loading";
  return { state, data, store: result?.store ?? null, error, refreshing: !settled && data !== null, reload };
}
