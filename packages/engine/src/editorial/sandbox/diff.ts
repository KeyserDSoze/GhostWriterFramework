import type { BookStore } from "../../book/store.js";
import { IDEAS_JOURNAL_FILE } from "../../wildcards/journal.js";
import { readEditorialRun } from "../run-store.js";
import type { EditorialRunStatus, EditorialUsage } from "../types.js";
import { compareText, isSandboxPath, sandboxFilesPrefix, sandboxOverlayPath } from "./manifest.js";
import { readFiles, requireSandbox } from "./shared.js";

/**
 * What a sandbox changed compared with the book as it is now (`sandboxDiff`), and what its runs cost (`sandboxUsage`). Both read the list of the
 * book once (the hashes are the list's) and the manifest strictly; neither writes.
 */

const RUN_STATE = /^editorial\/runs\/(run-[0-9a-z]{6,32})\/run\.json$/;

/** Why a file of a sandbox never goes into the book: the sandbox's own runs and machinery, its memory, its archive of versions, its autopilot. */
export type SandboxReservedReason = "editorial" | "memory" | "history" | "machinery";

/**
 * Why a path is never promoted from a sandbox, or `null` when it may be: `editorial/**` is the sandbox's own work (runs, candidates, changes),
 * its memory is `bible/ideas.yml` and `editorial/memory/**` (its ideas are imported one by one, `importSandboxIdeas`), `history/**` its archive of
 * its own versions, `autopilot/**` the state of an autopilot that ran in it.
 */
export function sandboxReservedReason(path: string): SandboxReservedReason | null {
  if (path === IDEAS_JOURNAL_FILE || path.startsWith("editorial/memory/")) return "memory";
  if (path === "editorial" || path.startsWith("editorial/")) return "editorial";
  if (path.startsWith("history/")) return "history";
  if (path.startsWith("autopilot/")) return "machinery";
  return null;
}

/** What promoting a file would do to the book: create it, change it, or delete it. */
export type SandboxDiffKind = "added" | "changed" | "deleted";

/** One file the sandbox holds differently from the book now. */
export interface SandboxDiffEntry {
  path: string;
  /** What promoting it would do to the book as it is now. */
  kind: SandboxDiffKind;
  /** The hash of the book's file when the sandbox first wrote it (`null`: it did not exist); absent when the manifest does not know it. */
  forkHash?: string | null;
  /** The hash of the book's file now (`null`: absent). */
  activeHash: string | null;
  /** The hash of the sandbox's version (`null`: the sandbox deletes it). */
  sandboxHash: string | null;
  /** The book's file changed since the fork (or the fork is unknown): it is promoted only once the author rebases it. */
  conflict: boolean;
  /** Whether the file may go into the book at all (see `sandboxReservedReason`). */
  promotable: boolean;
  reserved?: SandboxReservedReason;
}

/**
 * The files a sandbox holds differently from the book now, by path (in code-unit order): added, changed or deleted, where each forked, and
 * `conflict` when the book's file changed since. A file the sandbox holds exactly as the book has it now is no difference and is left out.
 */
export async function sandboxDiff(store: BookStore, id: string, options: { language?: string } = {}): Promise<SandboxDiffEntry[]> {
  const [{ manifest }, entries] = await Promise.all([requireSandbox(store, id, options.language), store.list()]);
  const prefix = sandboxFilesPrefix(id);
  const active = new Map<string, string>();
  const own = new Map<string, string>();
  for (const entry of entries) {
    if (entry.path.startsWith(prefix)) own.set(entry.path.slice(prefix.length), entry.hash);
    else if (!isSandboxPath(entry.path)) active.set(entry.path, entry.hash);
  }
  const deleted = new Set(manifest.deleted);
  const paths = [...new Set([...manifest.base.keys(), ...own.keys(), ...deleted])].sort(compareText);
  const diff: SandboxDiffEntry[] = [];
  for (const path of paths) {
    const activeHash = active.get(path) ?? null;
    const sandboxHash = deleted.has(path) ? null : own.get(path) ?? activeHash;
    if (sandboxHash === activeHash) continue;
    const forkHash = manifest.base.get(path);
    const reserved = sandboxReservedReason(path);
    diff.push({
      path,
      kind: sandboxHash === null ? "deleted" : activeHash === null ? "added" : "changed",
      ...(forkHash !== undefined ? { forkHash } : {}),
      activeHash,
      sandboxHash,
      conflict: forkHash === undefined || forkHash !== activeHash,
      promotable: reserved === null,
      ...(reserved ? { reserved } : {}),
    });
  }
  return diff;
}

/** One editorial run a sandbox holds, with its usage (`null`: its state cannot be read, and then `problem` says why). */
export interface SandboxRunUsage {
  runId: string;
  status?: EditorialRunStatus;
  createdAt?: string;
  /** Started before the sandbox was made (copied from its parent, or continued from the book): listed, not counted again. */
  inherited: boolean;
  usage: EditorialUsage | null;
  problem?: string;
}

/** The sum of the usage of a sandbox's own runs: a figure any of them does not know is `null` (never zero), a cost in two currencies is `null`. */
export interface SandboxUsageTotal {
  runs: number;
  calls: number | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  cost: number | null;
  currency?: string;
  ms: number | null;
}

/** The runs of a sandbox and the sum of what its own cost. */
export interface SandboxUsage {
  runs: SandboxRunUsage[];
  total: SandboxUsageTotal;
}

function figure(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** The usage a run's state says, or `null` when it is not one (a broken file is an unknown usage, never a zero). */
function usageOf(value: unknown): EditorialUsage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const usage = value as Record<string, unknown>;
  const calls = figure(usage.calls);
  const ms = figure(usage.ms);
  const inputTokens = figure(usage.inputTokens);
  const cachedInputTokens = figure(usage.cachedInputTokens);
  const outputTokens = figure(usage.outputTokens);
  const cost = figure(usage.cost);
  if (typeof calls !== "number" || typeof ms !== "number" || inputTokens === undefined || cachedInputTokens === undefined || outputTokens === undefined || cost === undefined) return null;
  if (usage.currency !== undefined && typeof usage.currency !== "string") return null;
  return { calls, inputTokens, cachedInputTokens, outputTokens, cost, ...(typeof usage.currency === "string" && usage.currency ? { currency: usage.currency } : {}), ms };
}

function totalOf(runs: readonly SandboxRunUsage[]): SandboxUsageTotal {
  const add = (left: number | null, right: number | null) => (left === null || right === null ? null : left + right);
  const total: Omit<SandboxUsageTotal, "currency" | "cost"> = { runs: runs.length, calls: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ms: 0 };
  let cost: number | null = 0;
  const currencies = new Set<string>();
  let unpricedCost = false;
  for (const run of runs) {
    const usage = run.usage;
    if (!usage) {
      total.calls = total.inputTokens = total.cachedInputTokens = total.outputTokens = total.ms = cost = null;
      continue;
    }
    total.calls = add(total.calls, usage.calls);
    total.inputTokens = add(total.inputTokens, usage.inputTokens);
    total.cachedInputTokens = add(total.cachedInputTokens, usage.cachedInputTokens);
    total.outputTokens = add(total.outputTokens, usage.outputTokens);
    total.ms = add(total.ms, usage.ms);
    cost = add(cost, usage.cost);
    if (usage.currency) currencies.add(usage.currency);
    else if (usage.cost) unpricedCost = true;
  }
  // Two currencies are never summed, and a cost that does not say its currency cannot join one that does.
  if (currencies.size > 1 || (currencies.size === 1 && unpricedCost)) cost = null;
  const currency = currencies.size === 1 ? [...currencies][0] : undefined;
  return { ...total, cost, ...(currency ? { currency } : {}) };
}

/**
 * The usage of the editorial runs a sandbox holds (their states in its overlay), each listed, and the sum of those started in it: the runs it
 * was copied with (started before it was made) are listed as inherited and not counted again. An unknown figure stays unknown (`null`), a run
 * whose state cannot be read makes the total unknown, and costs in two currencies are never summed.
 */
export async function sandboxUsage(store: BookStore, id: string, options: { language?: string } = {}): Promise<SandboxUsage> {
  const [{ manifest }, entries] = await Promise.all([requireSandbox(store, id, options.language), store.list()]);
  const prefix = sandboxFilesPrefix(id);
  const deleted = new Set(manifest.deleted);
  const paths = entries.filter((entry) => entry.path.startsWith(prefix)).map((entry) => entry.path.slice(prefix.length)).filter((path) => RUN_STATE.test(path) && !deleted.has(path)).sort(compareText);
  const files = await readFiles(store, paths.map((path) => sandboxOverlayPath(id, path)));
  const since = Date.parse(manifest.createdAt);
  const runs = paths.map((path): SandboxRunUsage => {
    const runId = RUN_STATE.exec(path)![1];
    const file = files.get(sandboxOverlayPath(id, path));
    if (!file) return { runId, inherited: false, usage: null, problem: "its state could not be read" };
    try {
      const state = readEditorialRun(file.content, path);
      const createdAt = typeof state.config.createdAt === "string" ? state.config.createdAt : undefined;
      const started = createdAt ? Date.parse(createdAt) : Number.NaN;
      const usage = usageOf(state.usage);
      return {
        runId,
        status: state.status,
        ...(createdAt ? { createdAt } : {}),
        inherited: Number.isFinite(started) && Number.isFinite(since) && started < since,
        usage,
        ...(usage ? {} : { problem: "its usage cannot be read" }),
      };
    } catch (error) {
      return { runId, inherited: false, usage: null, problem: error instanceof Error ? error.message : String(error) };
    }
  });
  return { runs, total: totalOf(runs.filter((run) => !run.inherited)) };
}
