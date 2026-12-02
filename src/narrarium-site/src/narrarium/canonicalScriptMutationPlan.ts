import type { ScriptLedgerCheck, ScriptLedgerSourceFile } from "narrarium/script-ledger";

/**
 * The web app's side of the one save path of the scripts (B20, F-S3): every change of a script (the editor, the structural operations, the Copilot)
 * is planned by the engine's `planScriptMutation` — the files that change, each expecting what was read, and the regenerated ledger in the same
 * commit; a change is refused only for the errors it brings into the scripts it writes. The engine is loaded when a script is first saved, so the
 * pages that never touch a script do not carry the parser.
 */

export const SCRIPT_LEDGER_PATH = "state/script-ledger.md";
export const SCRIPT_PATH_PATTERN = /^scripts\/.*\.md$/;

export type CanonicalScriptMutation = {
  path: string;
  content: string | null;
  expectedCurrentHash?: string | null;
  ifAbsent?: boolean;
};

export type CanonicalScriptMutationResult = {
  changed: boolean;
  changedPaths: string[];
  checks: ScriptLedgerCheck[];
  errorCount: number;
  warningCount: number;
  /** Errors the change brings into scripts it does not write (an assertion it breaks further on): said, never blocking. */
  newErrorsElsewhere?: ScriptLedgerCheck[];
  revisions: Record<string, { content: string | null; hash: string | null; previousContent: string | null; previousHash: string | null }>;
  commitSha?: string;
  mode?: "local" | "remote";
};

export class CanonicalScriptConflictError extends Error {
  readonly code = "REPOSITORY_CONFLICT";
  constructor(message: string, readonly path?: string) {
    super(message);
    this.name = "RepositoryConflictError";
  }
}

/** A change of scripts refused because it brings new errors into them (`checks`, with their files and lines). */
export class ScriptLedgerValidationError extends Error {
  readonly code = "SCRIPT_LEDGER_VALIDATION";
  constructor(readonly checks: ScriptLedgerCheck[]) {
    super(`Script ledger validation failed: ${checks.map(formatScriptLedgerCheck).join("; ")}`);
    this.name = "ScriptLedgerValidationError";
  }
}

export function formatScriptLedgerCheck(check: ScriptLedgerCheck): string {
  return `${check.path}${check.line ? `:${check.line}` : ""} [${check.code}] ${check.message}`;
}

export async function hashCanonicalText(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Whether the ledger is built from a file: the scripts, the `chapter.md` of the chapters and the secrets — never the prose. */
export function isScriptLedgerSourcePath(path: string): boolean {
  return path === SCRIPT_LEDGER_PATH || SCRIPT_PATH_PATTERN.test(path) || /^chapters\/[^/]+\/chapter\.md$/.test(path) || /^secrets\/[^/]+\.md$/.test(path);
}

export async function planCanonicalScriptMutation(
  files: ScriptLedgerSourceFile[],
  mutations: CanonicalScriptMutation[],
  options: { ledgerGeneratedAt?: string } = {},
): Promise<{ result: CanonicalScriptMutationResult; mutations: CanonicalScriptMutation[] }> {
  if (!mutations.length) throw new Error("At least one script mutation is required.");
  const sourceMutations = mutations.filter((mutation) => mutation.path !== SCRIPT_LEDGER_PATH);
  if (!sourceMutations.some((mutation) => SCRIPT_PATH_PATTERN.test(mutation.path))) throw new Error("A canonical script mutation must change at least one scripts/**/*.md path.");
  const { planScriptMutation, isScriptLedgerValidationError } = await import("narrarium-engine/script");
  let plan: Awaited<ReturnType<typeof planScriptMutation>>;
  try {
    plan = await planScriptMutation(
      files,
      mutations.map((mutation) => ({ path: mutation.path, content: mutation.content, ...(mutation.expectedCurrentHash !== undefined ? { expectedHash: mutation.expectedCurrentHash } : {}), ...(mutation.ifAbsent ? { ifAbsent: true } : {}) })),
      options.ledgerGeneratedAt ? { generatedAt: options.ledgerGeneratedAt } : {},
    );
  } catch (error) {
    if (isScriptLedgerValidationError(error)) throw new ScriptLedgerValidationError(error.checks);
    if (error instanceof Error && error.name === "BookConflictError") throw new CanonicalScriptConflictError(error.message, (error as Error & { path?: string }).path);
    throw error;
  }
  return {
    result: {
      changed: plan.changed,
      changedPaths: plan.changedPaths,
      checks: plan.checks,
      errorCount: plan.errorCount,
      warningCount: plan.warningCount,
      ...(plan.newErrorsElsewhere.length ? { newErrorsElsewhere: plan.newErrorsElsewhere } : {}),
      revisions: plan.revisions,
    },
    mutations: plan.changes.map((change) => ({ path: change.path, content: change.content, expectedCurrentHash: change.expectedHash })),
  };
}
