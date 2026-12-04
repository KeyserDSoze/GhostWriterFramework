import { parse, stringify } from "yaml";
import type { MemoryBehind, MemoryLimits } from "./model.js";

/**
 * The log of the updates of the book memory (`memory/book-log.yml`): one entry for each update, with the event that asked for it, what it changed and what it cost, and
 * the totals of the cost for each month, which outlive the entries the log forgets. The monthly limit reads these totals: it is the ledger of what the memory spent in this book.
 * (Every call is also in the costs of the account, like any other call of the AI: this one is the book's, and it travels with it.)
 */

export const BOOK_MEMORY_LOG_VERSION = 1;
export const BOOK_MEMORY_LOG_MAX_ENTRIES = 300;

export const MEMORY_EVENT_KINDS = ["chapter-approved", "summary-refreshed", "synopsis-draft-used", "decision-locked", "design-changed", "editorial-run-ended", "catch-up", "author-request", "rebuild", "author-edit", "limits"] as const;
export type MemoryEventKind = (typeof MEMORY_EVENT_KINDS)[number];

export interface MemoryEvent {
  kind: MemoryEventKind;
  /** What it was about: a chapter number, a decision id, a run id. */
  ref?: string;
}

export type MemoryLogMode = "patch" | "rebuild" | "author" | "decisions" | "skipped" | "failed" | "current";

export interface MemoryLogEntry {
  id: string;
  at: string;
  event: MemoryEvent;
  mode: MemoryLogMode;
  summary: string;
  added: string[];
  modified: string[];
  removed: string[];
  rejected: number;
  /** A description proposed as a draft of the Synopsis (`cand-…`). */
  proposal?: string;
  cost?: number;
  currency?: string;
  /** `false`: the model has no price, the cost is not known. */
  costKnown?: boolean;
  /** The update cost more than the limit of one update, which was not known before the call. */
  overCap?: boolean;
  model?: string;
  /** For `skipped` and `failed`: why. */
  reason?: MemoryBehind["reason"] | string;
}

export interface MemorySpend {
  /** `YYYY-MM`. */
  month: string;
  currency: string;
  amount: number;
  updates: number;
}

export interface MemoryLog {
  version: number;
  entries: MemoryLogEntry[];
  spend: MemorySpend[];
}

export function emptyMemoryLog(): MemoryLog {
  return { version: BOOK_MEMORY_LOG_VERSION, entries: [], spend: [] };
}

/** The month a moment is in, on the calendar of the machine (`2026-12`): the month the limit counts. */
export function memoryMonth(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

function readEntry(value: unknown): MemoryLogEntry | null {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.at !== "string" || !isRecord(value.event)) return null;
  const kind = MEMORY_EVENT_KINDS.find((entry) => entry === (value.event as Record<string, unknown>).kind);
  const mode = (["patch", "rebuild", "author", "decisions", "skipped", "failed", "current"] as const).find((entry) => entry === value.mode);
  if (!kind || !mode) return null;
  const ref = (value.event as Record<string, unknown>).ref;
  return {
    id: value.id,
    at: value.at,
    event: { kind, ...(typeof ref === "string" || typeof ref === "number" ? { ref: String(ref) } : {}) },
    mode,
    summary: typeof value.summary === "string" ? value.summary : "",
    added: strings(value.added),
    modified: strings(value.modified),
    removed: strings(value.removed),
    rejected: typeof value.rejected === "number" ? value.rejected : 0,
    ...(typeof value.proposal === "string" ? { proposal: value.proposal } : {}),
    ...(typeof value.cost === "number" && Number.isFinite(value.cost) ? { cost: value.cost } : {}),
    ...(typeof value.currency === "string" ? { currency: value.currency } : {}),
    ...(typeof value.costKnown === "boolean" ? { costKnown: value.costKnown } : {}),
    ...(value.overCap === true ? { overCap: true } : {}),
    ...(typeof value.model === "string" ? { model: value.model } : {}),
    ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
  };
}

export function readMemoryLog(content: string | null | undefined): { log: MemoryLog; problems: string[]; unreadable?: string } {
  if (!content || !content.trim()) return { log: emptyMemoryLog(), problems: [] };
  let data: unknown;
  try {
    data = parse(content);
  } catch (error) {
    const reason = error instanceof Error ? error.message.split("\n")[0] : "the YAML cannot be read";
    return { log: emptyMemoryLog(), problems: [`the log cannot be read: ${reason}`], unreadable: reason };
  }
  if (!isRecord(data)) return { log: emptyMemoryLog(), problems: ["the log is not a mapping"], unreadable: "the log is not a mapping" };
  const problems: string[] = [];
  const entries = (Array.isArray(data.entries) ? data.entries : []).map((item) => {
    const entry = readEntry(item);
    if (!entry) problems.push("a log entry cannot be read");
    return entry;
  }).filter((entry): entry is MemoryLogEntry => entry !== null);
  const spend = (Array.isArray(data.spend) ? data.spend : []).flatMap((item): MemorySpend[] =>
    isRecord(item) && typeof item.month === "string" && /^\d{4}-\d{2}$/.test(item.month) && typeof item.currency === "string" && typeof item.amount === "number" && Number.isFinite(item.amount)
      ? [{ month: item.month, currency: item.currency, amount: item.amount, updates: typeof item.updates === "number" ? item.updates : 0 }]
      : [],
  );
  return { log: { version: BOOK_MEMORY_LOG_VERSION, entries, spend }, problems };
}

export function serializeMemoryLog(log: MemoryLog): string {
  const entries = log.entries.slice(-BOOK_MEMORY_LOG_MAX_ENTRIES).map((entry) => Object.fromEntries(Object.entries({
    id: entry.id,
    at: entry.at,
    event: entry.event,
    mode: entry.mode,
    summary: entry.summary,
    added: entry.added.length ? entry.added : undefined,
    modified: entry.modified.length ? entry.modified : undefined,
    removed: entry.removed.length ? entry.removed : undefined,
    rejected: entry.rejected || undefined,
    proposal: entry.proposal,
    cost: entry.cost,
    currency: entry.currency,
    costKnown: entry.costKnown,
    overCap: entry.overCap,
    model: entry.model,
    reason: entry.reason,
  }).filter(([, value]) => value !== undefined)));
  return stringify({ version: BOOK_MEMORY_LOG_VERSION, spend: log.spend, entries });
}

/** The log with an entry added, and its cost counted in the total of its month. */
export function appendMemoryLog(log: MemoryLog, entry: Omit<MemoryLogEntry, "id">): MemoryLog {
  const highest = log.entries.reduce((top, item) => Math.max(top, Number(/^u-(\d+)$/.exec(item.id)?.[1] ?? 0)), 0);
  const added: MemoryLogEntry = { ...entry, id: `u-${String(highest + 1).padStart(4, "0")}` };
  let spend = log.spend;
  if (entry.cost && entry.cost > 0 && entry.currency && (entry.mode === "patch" || entry.mode === "rebuild")) {
    const month = memoryMonth(new Date(entry.at));
    const found = spend.find((item) => item.month === month && item.currency === entry.currency);
    spend = found
      ? spend.map((item) => (item === found ? { ...item, amount: item.amount + entry.cost!, updates: item.updates + 1 } : item))
      : [...spend, { month, currency: entry.currency, amount: entry.cost, updates: 1 }];
  } else if (entry.mode === "patch" || entry.mode === "rebuild") {
    const month = memoryMonth(new Date(entry.at));
    const currency = entry.currency ?? "";
    if (currency) {
      const found = spend.find((item) => item.month === month && item.currency === currency);
      spend = found ? spend.map((item) => (item === found ? { ...item, updates: item.updates + 1 } : item)) : [...spend, { month, currency, amount: 0, updates: 1 }];
    }
  }
  return { ...log, entries: [...log.entries, added].slice(-BOOK_MEMORY_LOG_MAX_ENTRIES), spend };
}

/** What the memory spent in a month, in a currency (without a currency: every currency of the month added, which is only exact for a book that has one). */
export function memorySpent(log: MemoryLog, month: string, currency?: string): number {
  return log.spend.filter((item) => item.month === month && (!currency || item.currency === currency)).reduce((sum, item) => sum + item.amount, 0);
}

export type MemoryBudgetDecision =
  | { allowed: true; spent: number }
  | { allowed: false; reason: "monthly-cap" | "update-cap"; spent: number; cap: number };

/**
 * Whether an update may be made: not when what this month's updates cost (and the estimate of this one, when it is known) would pass the monthly limit, nor when the estimate of
 * this one passes the limit of one update. An estimate in another currency than the limit's is not compared. No limit is no check.
 */
export function memoryBudgetDecision(limits: MemoryLimits, log: MemoryLog, now: Date, estimate?: { cost: number; currency?: string } | null): MemoryBudgetDecision {
  const spent = memorySpent(log, memoryMonth(now), limits.currency);
  const comparable = estimate && (!limits.currency || !estimate.currency || estimate.currency.toUpperCase() === limits.currency) ? estimate.cost : 0;
  if (limits.perUpdate !== undefined && comparable > limits.perUpdate) return { allowed: false, reason: "update-cap", spent, cap: limits.perUpdate };
  if (limits.monthly !== undefined && (spent >= limits.monthly || spent + comparable > limits.monthly)) return { allowed: false, reason: "monthly-cap", spent, cap: limits.monthly };
  return { allowed: true, spent };
}
