import {
  estimateModelOf,
  isBookConflictError,
  loadBookMemory,
  loadMemorySources,
  memoryBudgetReport,
  memoryStaleness,
  pickAiRuntimeConfig,
  renderBookMemoryBlock,
  type BookMemory,
  type BookMemoryPorts,
  type MemoryBudgetReport,
  type MemoryLog,
  type MemoryStaleness,
} from "narrarium-engine";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { createBrowserAi } from "@/autopilot/browserAi";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";

/**
 * The book memory as the web app reaches it: the engine owns it (`memory/book.md` and its log: how they are read, patched, limited and rebuilt); this module reads the working
 * copy, builds the engine's ports (the local store, the shared AI client that records the costs, the estimate priced with the models of these settings) and says what went wrong.
 */

export interface BookMemorySnapshot {
  memory: BookMemory;
  log: MemoryLog;
  /** Why the memory cannot be read (never written over), or `null`. */
  problem: string | null;
  stale: MemoryStaleness;
  report: MemoryBudgetReport;
  /** The size of the two renderings, in tokens. */
  tokens: { compact: number; extended: number };
}

/** The memory of the book as it is in the working copy now. Throws when the working copy cannot be read at all. */
export async function loadBookMemorySnapshot(book: BookEntry, branch: string, now: Date = new Date()): Promise<BookMemorySnapshot> {
  const store = createBrowserBookStore(book, branch);
  const loaded = await loadBookMemory(store);
  const sources = await loadMemorySources(store);
  return {
    memory: loaded.memory,
    log: loaded.log,
    problem: loaded.unreadable ?? null,
    stale: memoryStaleness(loaded.memory.sources, sources),
    report: memoryBudgetReport(loaded.memory, loaded.log, now),
    tokens: {
      compact: renderBookMemoryBlock(loaded.memory, { view: "author", size: "compact" }).tokens,
      extended: renderBookMemoryBlock(loaded.memory, { view: "author", size: "extended" }).tokens,
    },
  };
}

/** What a request of the memory would cost with the models of these settings: the tokens of the prompt and of its longest answer at the price of the model; `null` when it has none. */
export function estimateMemoryRequest(settings: Parameters<typeof pickAiRuntimeConfig>[0]): NonNullable<BookMemoryPorts["estimate"]> {
  return async (request) => {
    try {
      const model = estimateModelOf(pickAiRuntimeConfig(settings), request.capability);
      const pricing = model?.pricing;
      if (!pricing || typeof pricing.inputPerMTok !== "number" || typeof pricing.outputPerMTok !== "number") return null;
      const input = Math.ceil((request.system.length + request.user.length) / 4) + 400;
      const output = request.maxOutputTokens ?? 4000;
      const currency = ((settings as { costCurrency?: string }).costCurrency || "USD").trim().toUpperCase();
      return { cost: (input * pricing.inputPerMTok + output * pricing.outputPerMTok) / 1_000_000, currency };
    } catch {
      return null;
    }
  };
}

/** The engine's ports for the book: its local store, the shared AI client (every call recorded in the costs) and the estimate. */
export function bookMemoryPorts(book: BookEntry, branch: string, options: { language?: string; signal?: AbortSignal } = {}): BookMemoryPorts {
  const settings = useSettingsStore.getState().settings;
  return {
    store: createBrowserBookStore(book, branch),
    ai: createBrowserAi({ usage: () => ({ bookId: book.id, bookName: book.name }) }),
    now: () => new Date(),
    ...(options.language ? { language: options.language } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    estimate: estimateMemoryRequest(settings),
  };
}

/** What went wrong with a write, for the interface to say in words. */
export type BookMemoryWriteError = { kind: "conflict" } | { kind: "working-copy" } | { kind: "failed"; detail: string };

export function bookMemoryErrorOf(error: unknown): BookMemoryWriteError {
  if (isBookConflictError(error)) return { kind: "conflict" };
  if (error instanceof LocalWorkingCopyMissingError) return { kind: "working-copy" };
  return { kind: "failed", detail: error instanceof Error ? error.message : String(error) };
}

/** The currency the limits are written in: the display currency of the settings. */
export function memoryCurrency(): string {
  return (useSettingsStore.getState().settings.costCurrency || "USD").trim().toUpperCase();
}
