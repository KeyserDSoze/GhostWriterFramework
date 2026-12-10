import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { loadSquads, squadChanges, squadDefaultsChanges, squadDeleteChanges, type LoadedSquads, type Squad, type SquadFamily } from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";

/**
 * The squads of a book as the web app reads and writes them: the book's files (`editorial/squads/<id>.yml` and `_defaults.yml`) through its own store, the built-ins from the engine.
 * Every write is one commit with the hash it read, so a change made elsewhere meanwhile is refused (a conflict) instead of overwritten.
 */
export interface SquadsState {
  loaded: LoadedSquads | null;
  error: string | null;
  /** Reads again (after a write, or when the book changed elsewhere). */
  reload: () => Promise<void>;
  save: (squad: Squad) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Sets the default squad of a family. */
  setDefault: (family: SquadFamily, id: string) => Promise<void>;
}

export function useSquads(bookId: string | undefined, enabled = true): SquadsState {
  const { book, structure } = useBookStructure(bookId);
  const { branch } = useWorkingBranch(bookId);
  const { i18n } = useTranslation();
  // The built-ins are texts of the app, said in the language of the interface (not the book's: a book in English is read by an Italian interface in Italian).
  const language = i18n.resolvedLanguage || i18n.language || "en";
  const [loaded, setLoaded] = useState<LoadedSquads | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const current = useRef<LoadedSquads | null>(null);
  current.current = loaded;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const reload = useCallback(async () => {
    if (!book || !enabled) return;
    try {
      const next = await loadSquads(createBrowserBookStore(book, branch), { language });
      if (!alive.current) return;
      setLoaded(next);
      setError(null);
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [book?.id, branch, language, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void reload(); }, [reload, structure?.loadedBranch]);

  const commit = useCallback(async (changes: ReturnType<typeof squadChanges>, message: string) => {
    if (!book) throw new Error("no book");
    await createBrowserBookStore(book, branch).commit(changes, message);
    await reload();
  }, [book?.id, branch, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    loaded,
    error,
    reload,
    save: (squad) => commit(squadChanges(squad, { now: new Date(), expectedHash: current.current?.hashes[squad.id] ?? null }), `Editorial squads: ${squad.name || squad.id}`),
    remove: (id) => commit(squadDeleteChanges(id, { expectedHash: current.current?.hashes[id] ?? null }), `Editorial squads: delete ${id}`),
    setDefault: (family, id) => {
      const live = current.current;
      const defaults = { ...(live?.defaults ?? {}), [family]: id };
      return commit(squadDefaultsChanges(defaults, { expectedHash: live?.defaultsHash ?? null }), `Editorial squads: default of ${family}`);
    },
  };
}
