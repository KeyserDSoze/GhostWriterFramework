import { buildScriptLedgerDocument, isScriptLedgerSource, SCENE_SCRIPT_PATH, SCRIPT_LEDGER_PATH, type ScriptLedger, type ScriptLedgerCheck, type ScriptLedgerSourceFile } from "narrarium/script-ledger";
import { BookConflictError, type BookFileChange, type BookStore } from "../book/store.js";
import { sha256Hex } from "../util/hash.js";

/**
 * The one save path of the scripts (B20, F-S3). Every host — the web app's editor and its structural operations, the Copilot, the personal server's
 * MCP, the engine's own services — plans a change of scripts here: the files it writes, each expecting the content it was read with, and the
 * regenerated ledger in the SAME set of changes, so the book never holds a ledger that disagrees with its scripts.
 *
 * The gate is relative: a change is refused only for the errors it brings into the scripts it writes (compared by what they say, not by their line,
 * which moves). A problem a script already had, a problem anywhere else in the book, or one in a script that is only moved (a rename, a reorder) never
 * blocks it; an error the change causes in another script (an assertion it breaks further on) is said, never blocking. A change that removes errors
 * always passes.
 */

export interface ScriptFileMutation {
  path: string;
  /** The new text, or `null` to delete the file. */
  content: string | null;
  /** `undefined`: no check; `null`: the file must not exist; a hash: the file must hold exactly that. */
  expectedHash?: string | null;
  /** Write only when the file does not exist (the ledger is repaired all the same). */
  ifAbsent?: boolean;
}

export interface ScriptFileRevision {
  content: string | null;
  hash: string | null;
  previousContent: string | null;
  previousHash: string | null;
}

export interface ScriptMutationPlan {
  /** The changes to commit as one: the files that change, each expecting what was read, then the ledger when it changes. */
  changes: Array<{ path: string; content: string | null; expectedHash: string | null }>;
  changed: boolean;
  changedPaths: string[];
  /** The ledger after the change (as it will be written, or as it already is). */
  ledger: { path: string; content: string; ledger: ScriptLedger };
  /** Every check of the ledger after the change. */
  checks: ScriptLedgerCheck[];
  errorCount: number;
  warningCount: number;
  /** Errors the change brings into the scripts it writes: a plan is only returned without them (`ScriptLedgerValidationError` otherwise). */
  newErrors: ScriptLedgerCheck[];
  /** Errors the change brings into scripts it does not write: said, never blocking. */
  newErrorsElsewhere: ScriptLedgerCheck[];
  /** Errors that were there before the change: never blocking. */
  existingErrors: ScriptLedgerCheck[];
  /** Before and after of every path asked for and of every path changed. */
  revisions: Record<string, ScriptFileRevision>;
}

/** A change of scripts refused because it brings new errors into them; `checks` are those errors, with their files and lines. */
export class ScriptLedgerValidationError extends Error {
  readonly code = "SCRIPT_LEDGER_VALIDATION";
  constructor(readonly checks: ScriptLedgerCheck[]) {
    super(`Script ledger validation failed: ${checks.map(formatScriptCheck).join("; ")}`);
    this.name = "ScriptLedgerValidationError";
  }
}

export function isScriptLedgerValidationError(error: unknown): error is ScriptLedgerValidationError {
  return error instanceof ScriptLedgerValidationError || (typeof error === "object" && error !== null && (error as { name?: unknown }).name === "ScriptLedgerValidationError" && Array.isArray((error as { checks?: unknown }).checks));
}

/** A check as one line: `path:line [code] message`. */
export function formatScriptCheck(check: ScriptLedgerCheck): string {
  return `${check.path}${check.line ? `:${check.line}` : ""} [${check.code}] ${check.message}`;
}

/** What a check says, without where: the same problem on another line, or in a file that moved, is the same problem. */
export function scriptCheckFingerprint(check: ScriptLedgerCheck): string {
  return `${check.severity}\u0000${check.code}\u0000${check.message}`;
}

/** Whether a path is a script of a scene or a Markdown file of `scripts/` that may be one. */
export const isScriptPath = (path: string): boolean => /^scripts\/.+\.md$/.test(path);

const EPOCH = "1970-01-01T00:00:00.000Z";

/** The errors of `after` that `before` did not have (as many times as they are new). */
function newChecks(before: readonly ScriptLedgerCheck[], after: readonly ScriptLedgerCheck[]): ScriptLedgerCheck[] {
  const counts = new Map<string, number>();
  for (const check of before) counts.set(scriptCheckFingerprint(check), (counts.get(scriptCheckFingerprint(check)) ?? 0) + 1);
  const added: ScriptLedgerCheck[] = [];
  for (const check of after) {
    const key = scriptCheckFingerprint(check);
    const left = counts.get(key) ?? 0;
    if (left > 0) counts.set(key, left - 1);
    else added.push(check);
  }
  return added;
}

/**
 * Plans a change of scripts over `files` (the book's ledger sources, the ledger itself and the files the change names): checks the expected hashes,
 * leaves out what would change nothing, regenerates the ledger (keeping its date when it says the same) and applies the relative gate. Throws
 * `BookConflictError` for a file that is not what was expected and `ScriptLedgerValidationError` for a change that brings new errors.
 */
export async function planScriptMutation(
  files: Iterable<ScriptLedgerSourceFile>,
  mutations: readonly ScriptFileMutation[],
  options: { generatedAt?: string } = {},
): Promise<ScriptMutationPlan> {
  const sourceMutations = mutations.filter((mutation) => mutation.path !== SCRIPT_LEDGER_PATH);
  const seen = new Set<string>();
  for (const mutation of sourceMutations) {
    if (seen.has(mutation.path)) throw new Error(`Duplicate script mutation path: ${mutation.path}`);
    seen.add(mutation.path);
  }
  const current = new Map<string, string>();
  for (const file of files) current.set(file.path, file.content);
  const original = new Map(current);
  const hashOf = async (content: string | null) => (content === null ? null : sha256Hex(content));

  const changed: ScriptMutationPlan["changes"] = [];
  for (const mutation of sourceMutations) {
    const previous = current.get(mutation.path) ?? null;
    if (mutation.expectedHash !== undefined) {
      const actual = await hashOf(previous);
      if (actual !== mutation.expectedHash) throw new BookConflictError(previous === null ? `File does not exist: ${mutation.path}` : `File changed since it was read: ${mutation.path}`, mutation.path);
    }
    if (mutation.ifAbsent && previous !== null) continue;
    if (mutation.content === previous) continue;
    changed.push({ path: mutation.path, content: mutation.content, expectedHash: await hashOf(previous) });
    if (mutation.content === null) current.delete(mutation.path);
    else current.set(mutation.path, mutation.content);
  }

  const sources = (map: Map<string, string>) => [...map].filter(([path]) => isScriptLedgerSource(path)).map(([path, content]) => ({ path, content }));
  const before = buildScriptLedgerDocument(sources(original), { generatedAt: EPOCH }).ledger.checks.filter((check) => check.severity === "error");
  const previousLedger = current.get(SCRIPT_LEDGER_PATH) ?? null;
  const ledger = buildScriptLedgerDocument(sources(current), { generatedAt: options.generatedAt, previousContent: previousLedger });
  const errors = ledger.ledger.checks.filter((check) => check.severity === "error");
  const added = newChecks(before, errors);
  const written = new Set(changed.filter((change) => change.content !== null && isScriptPath(change.path)).map((change) => change.path));
  const newErrors = added.filter((check) => written.has(check.path));
  if (newErrors.length) throw new ScriptLedgerValidationError(newErrors);
  const newErrorsElsewhere = added.filter((check) => !written.has(check.path));
  const addedSet = new Set(added);
  const existingErrors = errors.filter((check) => !addedSet.has(check));

  const planned = [...changed];
  // A change of a script always carries the ledger that matches it (also when it removes the last script); any other change only when the book has scripts.
  if (previousLedger !== ledger.content && (previousLedger !== null || hasScripts(current) || sourceMutations.some((mutation) => isScriptPath(mutation.path)))) {
    planned.push({ path: SCRIPT_LEDGER_PATH, content: ledger.content, expectedHash: await hashOf(previousLedger) });
  }
  const revisions: Record<string, ScriptFileRevision> = {};
  for (const path of new Set([...mutations.map((mutation) => mutation.path), ...planned.map((change) => change.path)])) {
    const previousContent = original.get(path) ?? null;
    const content = path === SCRIPT_LEDGER_PATH ? ledger.content : current.get(path) ?? null;
    revisions[path] = { content, hash: await hashOf(content), previousContent, previousHash: await hashOf(previousContent) };
  }
  return {
    changes: planned,
    changed: planned.length > 0,
    changedPaths: planned.map((change) => change.path),
    ledger,
    checks: ledger.ledger.checks,
    errorCount: errors.length,
    warningCount: ledger.ledger.checks.filter((check) => check.severity === "warning").length,
    newErrors,
    newErrorsElsewhere,
    existingErrors,
    revisions,
  };
}

/** Whether the book holds a script (a scene's script, or a file of `scripts/` that says it is one). */
function hasScripts(files: ReadonlyMap<string, string>): boolean {
  for (const [path, content] of files) if (SCENE_SCRIPT_PATH.test(path) || (isScriptPath(path) && /^type:\s*["']?script["']?\s*$/m.test(content.slice(0, 2000)))) return true;
  return false;
}

/** The files of a book the ledger is built from, the ledger itself and the `extra` paths, read from a store. */
export async function readScriptLedgerFiles(store: BookStore, extra: readonly string[] = []): Promise<ScriptLedgerSourceFile[]> {
  const wanted = new Set(extra);
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => isScriptLedgerSource(path) || path === SCRIPT_LEDGER_PATH || wanted.has(path));
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => file !== null);
  return files.map((file) => ({ path: file.path, content: file.content }));
}

/** `planScriptMutation` over the files of a store: the changes it returns are ready for `store.commit`. */
export async function scriptMutationChanges(store: BookStore, mutations: readonly ScriptFileMutation[], options: { generatedAt?: string } = {}): Promise<ScriptMutationPlan> {
  return planScriptMutation(await readScriptLedgerFiles(store, mutations.map((mutation) => mutation.path)), mutations, options);
}

/** Plans and commits a change of scripts as one commit (nothing is committed when nothing changes). */
export async function commitScriptMutation(store: BookStore, mutations: readonly ScriptFileMutation[], message: string, options: { generatedAt?: string } = {}): Promise<{ plan: ScriptMutationPlan; revision?: string }> {
  const plan = await scriptMutationChanges(store, mutations, options);
  if (!plan.changed) return { plan };
  const result = await store.commit(plan.changes as BookFileChange[], message);
  return { plan, ...(result.revision ? { revision: result.revision } : {}) };
}
