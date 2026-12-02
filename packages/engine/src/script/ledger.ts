import { buildScriptLedgerDocument, isScriptLedgerSource, parseScriptLedgerData, SCRIPT_LEDGER_PATH, type ScriptLedgerSourceFile } from "narrarium/script-ledger";
import type { BookFileChange, BookStore } from "../book/store.js";
import { sha256Hex } from "../util/hash.js";
import { readScriptLedgerFiles } from "./mutation.js";

/**
 * Whether the ledger of a book says what its scripts say, and the ledger that goes with a write of what it is built from (a secret, a chapter's
 * number, a script). A state is computed, never stored: `none` (no script), `missing`, `fresh` or `stale` (a change was made without it).
 */

export type ScriptLedgerState = "none" | "missing" | "fresh" | "stale";

const isScript = (path: string, content: string) => /^scripts\/[^/]+\/\d{3}(?:-[^/]+)?\.md$/.test(path) || (/^scripts\/.+\.md$/.test(path) && /^type:\s*["']?script["']?\s*$/m.test(content.slice(0, 2000)));

/** The state of the ledger of `files` (the ledger sources and the ledger itself). */
export function scriptLedgerStatus(files: Iterable<ScriptLedgerSourceFile>): { state: ScriptLedgerState; expected?: string } {
  const list = [...files];
  const ledger = list.find((file) => file.path === SCRIPT_LEDGER_PATH)?.content ?? null;
  const sources = list.filter((file) => isScriptLedgerSource(file.path));
  if (!sources.some((file) => isScript(file.path, file.content))) return { state: "none" };
  const expected = buildScriptLedgerDocument(sources, { previousContent: ledger }).content;
  if (ledger === null) return { state: "missing", expected };
  return { state: expected === ledger ? "fresh" : "stale", expected };
}

/** The state of the ledger of a book in a store. */
export async function readScriptLedgerStatus(store: BookStore): Promise<{ state: ScriptLedgerState; expected?: string }> {
  return scriptLedgerStatus(await readScriptLedgerFiles(store));
}

/**
 * The ledger change that goes with `changes` over `files` (the book's ledger sources and its ledger), or `null` when the ledger stays as it is or the
 * book has no scripts. Pure: a host that reads its files its own way (the web app) calls it with them.
 */
export async function scriptLedgerRefreshPlan(files: Iterable<ScriptLedgerSourceFile>, changes: readonly BookFileChange[]): Promise<BookFileChange | null> {
  const map = new Map([...files].map((file) => [file.path, file.content]));
  for (const change of changes) {
    if (change.path === SCRIPT_LEDGER_PATH) continue;
    if (change.content === null) map.delete(change.path);
    else map.set(change.path, change.content);
  }
  const previous = map.get(SCRIPT_LEDGER_PATH) ?? null;
  const sources = [...map].filter(([path]) => isScriptLedgerSource(path)).map(([path, content]) => ({ path, content }));
  // A book without scripts gets no ledger (a placeholder stays as it is); one whose last script goes keeps a ledger that says so.
  if (!sources.some((file) => isScript(file.path, file.content)) && !(previous && parseScriptLedgerData(previous)?.scripts.length)) return null;
  const ledger = buildScriptLedgerDocument(sources, { previousContent: previous });
  if (ledger.content === previous) return null;
  return { path: SCRIPT_LEDGER_PATH, content: ledger.content, expectedHash: previous === null ? null : await sha256Hex(previous) };
}

/**
 * `changes` with the regenerated ledger after them, when they change what the ledger reads and the book has scripts (a book without scripts gets no
 * ledger). For the writes that are not scripts — a secret, a chapter — the change is never refused: the ledger says what it finds. A change of the
 * ledger itself in `changes` is replaced by the canonical one.
 */
export async function scriptLedgerRefreshChanges(store: BookStore, changes: readonly BookFileChange[]): Promise<BookFileChange[]> {
  const own = changes.filter((change) => change.path !== SCRIPT_LEDGER_PATH);
  const ledger = await scriptLedgerRefreshPlan(await readScriptLedgerFiles(store, own.map((change) => change.path)), own);
  return ledger ? [...own, ledger] : own;
}

/** Whether a write of `path` changes what the ledger reads. */
export const touchesScriptLedger = (path: string): boolean => isScriptLedgerSource(path) || path === SCRIPT_LEDGER_PATH;
