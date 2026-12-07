import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CONSOLIDATION_LEVELS,
  INSTRUCTIONS_FILE,
  SYNOPSIS_CANDIDATES_DIRECTORY,
  consolidateUnits,
  consolidationLedgerPath,
  emptyConsolidationLedger,
  listSynopsisCandidates,
  parseOutline,
  readConsolidationLedger,
  readInstructions,
  reopenUnits,
  saveInstruction,
  setInstructionStatus,
  type BookStore,
  type ConsolidationLedger,
  type ConsolidationLevel,
  type ConsolidationOutcome,
  type ConsolidationUnit,
  type InstructionSet,
  type InstructionStatus,
  type OutlineChapterEntry,
  type SaveInstructionInput,
  type SaveInstructionResult,
  type SynopsisCandidate,
} from "narrarium-engine";
import type { OutlineSource } from "@/outline/outlineSource";

/**
 * What the three environments read of a book beyond its structure: the entries of the Synopsis (for the hubs), the consolidation records of each
 * environment (`editorial/consolidation/<level>.yml`), the drafts of the Synopsis (`editorial/candidates/synopsis/`, for what waits for the author's choice)
 * and the author's persistent instructions (`editorial/instructions.md`), through the same source the Synopsis reads and saves with (the book's local
 * working copy: one local commit for each change, never over a file that changed meanwhile). Every rule is the engine's: consolidating, reopening and
 * saving an instruction are its functions, called here.
 */

/** The source as the engine's functions take a store: read one file, commit changes. */
export function sourceStore(source: OutlineSource): Pick<BookStore, "read" | "commit"> {
  return {
    read: async (path) => (await source.readFiles([path]))[0] ?? null,
    commit: async (changes, message) => {
      await source.commit(changes, message);
      return {};
    },
  };
}

// What one reader of a source changed (a consolidation, a reopening, an instruction) is read again by every other reader of the same source: the card
// that approves the entries of the Synopsis and the page that hosts it, the hub of Scripting and its rows, always say the same.
const revisions = new WeakMap<OutlineSource, number>();
const listeners = new Set<() => void>();

function changed(source: OutlineSource): number {
  const revision = (revisions.get(source) ?? 0) + 1;
  revisions.set(source, revision);
  for (const listener of [...listeners]) listener();
  return revision;
}

/**
 * Tells every reader of a source that the book's files changed under them (a job ended, a draft was decided in the Studio, a sync pulled, a clean-up wrote): they all read again,
 * so no page keeps saying what the files said before.
 */
export function noteBookUnitsChanged(source: OutlineSource | null): void {
  if (source) changed(source);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export interface BookUnitsData {
  /** The entries of the Synopsis (only when asked for). */
  entries: OutlineChapterEntry[];
  ledgers: Record<ConsolidationLevel, ConsolidationLedger>;
  /** The ledgers that cannot be read (never written over): what is wrong with each, in English. */
  unreadableLedgers: Partial<Record<ConsolidationLevel, string>>;
  instructions: InstructionSet;
  /** Why the instructions cannot be read, when they cannot (never written over). */
  instructionsProblem: string | null;
  /** The drafts of the Synopsis (only when asked for): `waitingSynopsisDrafts` says which of them wait for the author's choice. */
  synopsisCandidates: SynopsisCandidate[];
  loading: boolean;
  loaded: boolean;
  failed: boolean;
}

const EMPTY_LEDGERS = (): Record<ConsolidationLevel, ConsolidationLedger> => ({ design: emptyConsolidationLedger("design"), scripting: emptyConsolidationLedger("scripting"), writing: emptyConsolidationLedger("writing") });
const EMPTY: BookUnitsData = { entries: [], ledgers: EMPTY_LEDGERS(), unreadableLedgers: {}, instructions: { instructions: [], notes: "" }, instructionsProblem: null, synopsisCandidates: [], loading: true, loaded: false, failed: false };

/** Reads the units' files of a book (again when `refreshKey` changes, when another reader of the same source changed them, and with `reload`). */
export function useBookUnits(source: OutlineSource | null, options: { outline?: boolean; drafts?: boolean; refreshKey?: unknown } = {}) {
  const [data, setData] = useState<BookUnitsData>(EMPTY);
  const wantsOutline = options.outline === true;
  const wantsDrafts = options.drafts === true;
  const generation = useRef(0);

  const reload = useCallback(async () => {
    if (!source) return;
    const current = ++generation.current;
    setData((previous) => ({ ...previous, loading: true }));
    try {
      const [files, outlineFiles, candidateFiles] = await Promise.all([
        source.readFiles([...CONSOLIDATION_LEVELS.map(consolidationLedgerPath), INSTRUCTIONS_FILE]),
        wantsOutline ? source.files() : Promise.resolve([]),
        wantsDrafts && source.readFolder ? source.readFolder(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) : Promise.resolve([]),
      ]);
      const byPath = new Map(files.map((file) => [file.path, file.content]));
      const ledgers = EMPTY_LEDGERS();
      const unreadableLedgers: BookUnitsData["unreadableLedgers"] = {};
      for (const level of CONSOLIDATION_LEVELS) {
        const reading = readConsolidationLedger(byPath.get(consolidationLedgerPath(level)), level);
        ledgers[level] = reading.value;
        if (reading.unreadable) unreadableLedgers[level] = reading.problems.join("; ");
      }
      const instructions = readInstructions(byPath.get(INSTRUCTIONS_FILE));
      const entries = wantsOutline ? (await parseOutline(outlineFiles)).chapters : [];
      const synopsisCandidates = wantsDrafts ? listSynopsisCandidates(candidateFiles).candidates : [];
      if (current !== generation.current) return;
      setData({ entries, ledgers, unreadableLedgers, instructions: instructions.value, instructionsProblem: instructions.unreadable ? instructions.problems.join("; ") : null, synopsisCandidates, loading: false, loaded: true, failed: false });
    } catch {
      if (current !== generation.current) return;
      setData((previous) => ({ ...previous, loading: false, failed: true }));
    }
  }, [source, wantsOutline, wantsDrafts]);

  useEffect(() => {
    void reload();
  }, [reload, options.refreshKey]);

  // Another reader of the source wrote: read again (the reader that wrote has read already, and knows its revision).
  const revision = useSyncExternalStore(subscribe, () => (source ? revisions.get(source) ?? 0 : 0), () => 0);
  const seen = useRef(revision);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    if (revision === seen.current) return;
    seen.current = revision;
    void reloadRef.current();
  }, [revision]);

  // The author comes back to the page (the window or the tab): what another tab, a sync or a job wrote meanwhile is read again.
  useEffect(() => {
    if (!source) return undefined;
    const again = () => { if (document.visibilityState !== "hidden") void reloadRef.current(); };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [source]);

  // A reading that ends after the page is gone changes nothing (it would only set the state of a page that is not there).
  useEffect(() => () => { generation.current += 1; }, []);

  /** After a write: read again here, then tell the other readers of the source. */
  const written = useCallback(async () => {
    if (!source) return;
    await reload();
    seen.current = changed(source);
  }, [source, reload]);

  /** Consolidates units of an environment (one commit), then reads the files again. */
  const consolidate = useCallback(async (level: ConsolidationLevel, units: readonly ConsolidationUnit[], held?: ReadonlyMap<string, string>): Promise<ConsolidationOutcome[]> => {
    if (!source) return [];
    const result = await consolidateUnits(sourceStore(source), { level, units, now: new Date(), ...(held ? { held } : {}) });
    await written();
    return result.outcomes;
  }, [source, written]);

  /** Reopens units of an environment (one commit of its ledger alone), then reads the files again. */
  const reopen = useCallback(async (level: ConsolidationLevel, refs: readonly string[], note?: string): Promise<ConsolidationOutcome[]> => {
    if (!source) return [];
    const result = await reopenUnits(sourceStore(source), { level, refs, now: new Date(), ...(note ? { note } : {}) });
    await written();
    return result.outcomes;
  }, [source, written]);

  const saveUnitInstruction = useCallback(async (input: Omit<SaveInstructionInput, "now" | "by" | "source">): Promise<SaveInstructionResult | null> => {
    if (!source) return null;
    const result = await saveInstruction(sourceStore(source), { ...input, by: "author", source: "ui", now: new Date() });
    if (result.status === "saved") await written();
    return result;
  }, [source, written]);

  const setUnitInstructionStatus = useCallback(async (id: string, status: InstructionStatus) => {
    if (!source) return;
    await setInstructionStatus(sourceStore(source), { id, status, now: new Date() });
    await written();
  }, [source, written]);

  return { ...data, reload, consolidate, reopen, saveInstruction: saveUnitInstruction, setInstructionStatus: setUnitInstructionStatus };
}

export type BookUnits = ReturnType<typeof useBookUnits>;
