/**
 * The Copilot's tools of the three environments (Design, Scripting, Writing; mandate 2 §2, §10): their ids, and the shape of the change one of them
 * proposes (`confirm-environment-action`), which the author confirms before anything is written or any AI is called for it. Pure: the session schema,
 * the policy and the validation of the actions read it without the rest of the Copilot.
 */

/** The tools that only read: they answer at once. */
export const ENVIRONMENT_READ_TOOL_IDS = ["unit-status", "compare-versions", "query-network", "query-memory"] as const;

/** The tools that change the book or spend AI credits: each proposes, and runs only once the author confirms it. */
export const ENVIRONMENT_WRITE_TOOL_IDS = [
  "consolidate-units",
  "reopen-units",
  "set-instruction",
  "decide-proposal",
  "start-editorial-run",
  "generate-script-proposal",
  "generate-prose-proposal",
  "regenerate-with-prompt",
  "merge-versions",
  "ask-readers",
  "ask-director",
  "control-run",
  "restore-design-version",
  "propose-memory-change",
] as const;

export type EnvironmentReadToolId = (typeof ENVIRONMENT_READ_TOOL_IDS)[number];
export type EnvironmentWriteToolId = (typeof ENVIRONMENT_WRITE_TOOL_IDS)[number];
export type EnvironmentToolId = EnvironmentReadToolId | EnvironmentWriteToolId;

export const ENVIRONMENT_TOOL_IDS: readonly EnvironmentToolId[] = [...ENVIRONMENT_READ_TOOL_IDS, ...ENVIRONMENT_WRITE_TOOL_IDS];

export function isEnvironmentToolId(value: unknown): value is EnvironmentToolId {
  return typeof value === "string" && (ENVIRONMENT_TOOL_IDS as readonly string[]).includes(value);
}

export function isEnvironmentWriteToolId(value: unknown): value is EnvironmentWriteToolId {
  return typeof value === "string" && (ENVIRONMENT_WRITE_TOOL_IDS as readonly string[]).includes(value);
}


/** What the card of a proposed change shows, in the author's language, as the tool wrote it when it proposed the change. */
export interface EnvironmentActionPreview {
  /** One line: what will be done. */
  title: string;
  /** One line per unit or per effect («Chapter 3 — The wreck: consolidated»). */
  lines: string[];
  /** The persistent instructions of the units that the work reads (B32): shown so that the author knows what binds it. */
  instructions?: string[];
  /** What the author should know before confirming (a lock, a unit left out, the AI calls it will make). */
  warnings?: string[];
  /** What changes, each as it is now and as it will be (a run's status, a file of a version, a record of the memory): shown as two lines, never by colour alone. */
  changes?: EnvironmentActionChange[];
  /** The label of the button that confirms it. */
  confirm: string;
}

/** One thing that changes: what it is, how it is now and how it will be. */
export interface EnvironmentActionChange {
  label: string;
  before: string;
  after: string;
}

/** What became of a confirmed change: done (with what it did), refused by the engine (with why), or failed. */
export interface EnvironmentActionOutcome {
  status: "done" | "refused" | "failed";
  text: string;
  at: string;
}

const MAX_LINES = 200;
const MAX_TEXT = 4_000;

function shortText(value: unknown, max = MAX_TEXT): boolean {
  return typeof value === "string" && value.length <= max;
}

function lines(value: unknown): boolean {
  return Array.isArray(value) && value.length <= MAX_LINES && value.every((line) => shortText(line));
}

/** Whether a value is a preview a card can show (short texts only). */
export function isEnvironmentActionPreview(value: unknown): value is EnvironmentActionPreview {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const preview = value as Record<string, unknown>;
  return shortText(preview.title, 1_000) && (preview.title as string).trim().length > 0
    && lines(preview.lines)
    && (preview.instructions === undefined || lines(preview.instructions))
    && (preview.warnings === undefined || lines(preview.warnings))
    && (preview.changes === undefined || changes(preview.changes))
    && shortText(preview.confirm, 200) && (preview.confirm as string).trim().length > 0;
}

function changes(value: unknown): boolean {
  return Array.isArray(value) && value.length <= MAX_LINES && value.every((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return false;
    const change = item as Record<string, unknown>;
    return shortText(change.label, 500) && (change.label as string).trim().length > 0 && shortText(change.before, 1_000) && shortText(change.after, 1_000);
  });
}

export function isEnvironmentActionOutcome(value: unknown): value is EnvironmentActionOutcome {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const outcome = value as Record<string, unknown>;
  return (outcome.status === "done" || outcome.status === "refused" || outcome.status === "failed") && shortText(outcome.text, 20_000) && typeof outcome.at === "string" && Number.isFinite(Date.parse(outcome.at));
}

/** The arguments a proposed change keeps (what the tool checked): a plain JSON object of modest size. */
export function isEnvironmentActionArgs(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  try {
    return JSON.stringify(value).length <= 64_000;
  } catch {
    return false;
  }
}

/** The shape of a `confirm-environment-action` (its provenance is checked with every other action's). */
export function isEnvironmentActionShape(action: { kind?: unknown; bookId?: unknown; tool?: unknown; args?: unknown; preview?: unknown; outcome?: unknown }): boolean {
  return action.kind === "confirm-environment-action"
    && typeof action.bookId === "string" && action.bookId.length > 0
    && isEnvironmentWriteToolId(action.tool)
    && isEnvironmentActionArgs(action.args)
    && isEnvironmentActionPreview(action.preview)
    && (action.outcome === undefined || isEnvironmentActionOutcome(action.outcome));
}
