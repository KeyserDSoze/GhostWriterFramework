import { useCallback, useEffect, useRef, useState } from "react";
import {
  CONSOLIDATION_LEVELS,
  INSTRUCTIONS_FILE,
  consolidateUnits,
  consolidationLedgerPath,
  emptyConsolidationLedger,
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
} from "narrarium-engine";
import type { OutlineSource } from "@/outline/outlineSource";

/**
 * What the three environments read of a book beyond its structure: the entries of the Synopsis (for the hubs), the consolidation records of each
 * environment (`editorial/consolidation/<level>.yml`) and the author's persistent instructions (`editorial/instructions.md`), through the same source the
 * Synopsis reads and saves with (the book's local working copy: one local commit for each change, never over a file that changed meanwhile). Every
 * rule is the engine's: consolidating, reopening and saving an instruction are its functions, called here.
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

export interface BookUnitsData {
  /** The entries of the Synopsis (only when asked for). */
  entries: OutlineChapterEntry[];
  ledgers: Record<ConsolidationLevel, ConsolidationLedger>;
  /** The ledgers that cannot be read (never written over): what is wrong with each, in English. */
  unreadableLedgers: Partial<Record<ConsolidationLevel, string>>;
  instructions: InstructionSet;
  /** Why the instructions cannot be read, when they cannot (never written over). */
  instructionsProblem: string | null;
  loading: boolean;
  loaded: boolean;
  failed: boolean;
}

const EMPTY_LEDGERS = (): Record<ConsolidationLevel, ConsolidationLedger> => ({ design: emptyConsolidationLedger("design"), scripting: emptyConsolidationLedger("scripting"), writing: emptyConsolidationLedger("writing") });
const EMPTY: BookUnitsData = { entries: [], ledgers: EMPTY_LEDGERS(), unreadableLedgers: {}, instructions: { instructions: [], notes: "" }, instructionsProblem: null, loading: true, loaded: false, failed: false };

/** Reads the units' files of a book (again when `refreshKey` changes, and with `reload`). */
export function useBookUnits(source: OutlineSource | null, options: { outline?: boolean; refreshKey?: unknown } = {}) {
  const [data, setData] = useState<BookUnitsData>(EMPTY);
  const wantsOutline = options.outline === true;
  const generation = useRef(0);

  const reload = useCallback(async () => {
    if (!source) return;
    const current = ++generation.current;
    setData((previous) => ({ ...previous, loading: true }));
    try {
      const [files, outlineFiles] = await Promise.all([
        source.readFiles([...CONSOLIDATION_LEVELS.map(consolidationLedgerPath), INSTRUCTIONS_FILE]),
        wantsOutline ? source.files() : Promise.resolve([]),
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
      if (current !== generation.current) return;
      setData({ entries, ledgers, unreadableLedgers, instructions: instructions.value, instructionsProblem: instructions.unreadable ? instructions.problems.join("; ") : null, loading: false, loaded: true, failed: false });
    } catch {
      if (current !== generation.current) return;
      setData((previous) => ({ ...previous, loading: false, failed: true }));
    }
  }, [source, wantsOutline]);

  useEffect(() => {
    void reload();
  }, [reload, options.refreshKey]);

  // A reading that ends after the page is gone changes nothing (it would only set the state of a page that is not there).
  useEffect(() => () => { generation.current += 1; }, []);

  /** Consolidates units of an environment (one commit), then reads the files again. */
  const consolidate = useCallback(async (level: ConsolidationLevel, units: readonly ConsolidationUnit[], held?: ReadonlyMap<string, string>): Promise<ConsolidationOutcome[]> => {
    if (!source) return [];
    const result = await consolidateUnits(sourceStore(source), { level, units, now: new Date(), ...(held ? { held } : {}) });
    await reload();
    return result.outcomes;
  }, [source, reload]);

  /** Reopens units of an environment (one commit of its ledger alone), then reads the files again. */
  const reopen = useCallback(async (level: ConsolidationLevel, refs: readonly string[], note?: string): Promise<ConsolidationOutcome[]> => {
    if (!source) return [];
    const result = await reopenUnits(sourceStore(source), { level, refs, now: new Date(), ...(note ? { note } : {}) });
    await reload();
    return result.outcomes;
  }, [source, reload]);

  const saveUnitInstruction = useCallback(async (input: Omit<SaveInstructionInput, "now" | "by" | "source">): Promise<SaveInstructionResult | null> => {
    if (!source) return null;
    const result = await saveInstruction(sourceStore(source), { ...input, by: "author", source: "ui", now: new Date() });
    if (result.status === "saved") await reload();
    return result;
  }, [source, reload]);

  const setUnitInstructionStatus = useCallback(async (id: string, status: InstructionStatus) => {
    if (!source) return;
    await setInstructionStatus(sourceStore(source), { id, status, now: new Date() });
    await reload();
  }, [source, reload]);

  return { ...data, reload, consolidate, reopen, saveInstruction: saveUnitInstruction, setInstructionStatus: setUnitInstructionStatus };
}

export type BookUnits = ReturnType<typeof useBookUnits>;
