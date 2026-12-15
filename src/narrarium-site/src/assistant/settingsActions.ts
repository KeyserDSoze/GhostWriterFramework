/**
 * The changes of the author's own configuration the Copilot may propose, and the author confirms: the route of ONE task of the AI router (`confirm-route-change`), a change of the
 * autopilot's pilot plan (`confirm-pilot-edit`) and a new saga of the library (`confirm-create-saga`, which runs the creation the «New saga» form runs). Pure: the session schema, the action validation and the card read the shapes without the rest of the Copilot.
 *
 * What neither can carry: a key, a token, an account, a new integration, a limit raised, a tool of the Copilot turned on, or the author's consent that the Director's approvals stand
 * for theirs (`directorMayApprove`): there is no field for any of them, and a persisted action that has one is refused.
 */

/** The fields of a pilot edit the Copilot may propose: the stages (on, squad), where it stops, how it validates, whether it asks before each stage, and the chapters. No consent, no budget. */
export const PILOT_EDIT_KEYS = ["stages", "stopAfter", "validate", "confirmEach", "chapters"] as const;

export const PILOT_STAGE_IDS = ["design-create", "design-validate", "scripting-create", "scripting-validate", "writing-create", "writing-validate"] as const;
export type PilotStageName = (typeof PILOT_STAGE_IDS)[number];

/** A pilot edit as the Copilot proposes it (the engine's `PilotEdit` without the consent and the budget). */
export interface ProposedPilotEdit {
  stages?: Partial<Record<PilotStageName, { on?: boolean; squad?: string }>>;
  stopAfter?: PilotStageName | null;
  validate?: "end" | "each";
  confirmEach?: boolean;
  chapters?: "all" | number[];
}

/** What a card of these changes shows, in the author's language, as the tool wrote it when it proposed the change. */
export interface SettingsActionPreview {
  title: string;
  /** One line per effect. */
  lines: string[];
  /** What the author should know before confirming (a price that rises, a consent the engine will not give, a stage that is running). */
  warnings?: string[];
  /** What the author can do after: «Put it back» where the page offers it, or where to change it again when it does not. */
  undo: string;
  /** The label of the button that confirms it. */
  confirm: string;
}

/** What became of a confirmed change: done, refused by the engine (with its own reason), failed, or put back. */
export interface SettingsActionOutcome {
  status: "done" | "refused" | "failed" | "restored";
  text: string;
  at: string;
}

/** A route as it is stored: a target is an integration and a model, nothing else. */
export interface RouteTargetShape {
  integrationId: string;
  model: string;
  thinking?: string;
}

export interface RouteShape {
  primary?: RouteTargetShape;
  fallbacks: RouteTargetShape[];
}

const MAX_TEXT = 4_000;
const MAX_LINES = 60;

const shortText = (value: unknown, max = MAX_TEXT): value is string => typeof value === "string" && value.length <= max;
const lines = (value: unknown): boolean => Array.isArray(value) && value.length <= MAX_LINES && value.every((line) => shortText(line));

export function isSettingsActionPreview(value: unknown): value is SettingsActionPreview {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const preview = value as Record<string, unknown>;
  return shortText(preview.title, 1_000) && preview.title.trim().length > 0
    && lines(preview.lines)
    && (preview.warnings === undefined || lines(preview.warnings))
    && shortText(preview.undo, 1_000)
    && shortText(preview.confirm, 200) && preview.confirm.trim().length > 0;
}

export function isSettingsActionOutcome(value: unknown): value is SettingsActionOutcome {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const outcome = value as Record<string, unknown>;
  return (outcome.status === "done" || outcome.status === "refused" || outcome.status === "failed" || outcome.status === "restored") && shortText(outcome.text, 20_000) && typeof outcome.at === "string" && Number.isFinite(Date.parse(outcome.at));
}

function isTarget(value: unknown): value is RouteTargetShape {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const target = value as Record<string, unknown>;
  // Exactly an integration and a model (and the thinking level): any other field, a key above all, is refused.
  return Object.keys(target).every((key) => key === "integrationId" || key === "model" || key === "thinking")
    && shortText(target.integrationId, 200) && target.integrationId.length > 0
    && shortText(target.model, 300) && target.model.length > 0
    && (target.thinking === undefined || shortText(target.thinking, 32));
}

export function isRouteShape(value: unknown): value is RouteShape {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const route = value as Record<string, unknown>;
  return Object.keys(route).every((key) => key === "primary" || key === "fallbacks")
    && (route.primary === undefined || isTarget(route.primary))
    && Array.isArray(route.fallbacks) && route.fallbacks.length <= 20 && route.fallbacks.every(isTarget);
}

/** The shape of a pilot edit the Copilot may propose: only its own fields, and never the consent. */
export function isProposedPilotEdit(value: unknown): value is ProposedPilotEdit {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const edit = value as Record<string, unknown>;
  if (!Object.keys(edit).every((key) => (PILOT_EDIT_KEYS as readonly string[]).includes(key))) return false;
  if (Object.keys(edit).length === 0) return false;
  if (edit.stages !== undefined) {
    if (!edit.stages || typeof edit.stages !== "object" || Array.isArray(edit.stages)) return false;
    for (const [stage, change] of Object.entries(edit.stages)) {
      if (!(PILOT_STAGE_IDS as readonly string[]).includes(stage) || !change || typeof change !== "object" || Array.isArray(change)) return false;
      const entry = change as Record<string, unknown>;
      if (!Object.keys(entry).every((key) => key === "on" || key === "squad")) return false;
      if ((entry.on !== undefined && typeof entry.on !== "boolean") || (entry.squad !== undefined && (!shortText(entry.squad, 80) || entry.squad.length === 0))) return false;
    }
  }
  if (edit.stopAfter !== undefined && edit.stopAfter !== null && !(PILOT_STAGE_IDS as readonly string[]).includes(edit.stopAfter as string)) return false;
  if (edit.validate !== undefined && edit.validate !== "end" && edit.validate !== "each") return false;
  if (edit.confirmEach !== undefined && typeof edit.confirmEach !== "boolean") return false;
  if (edit.chapters !== undefined && edit.chapters !== "all" && !(Array.isArray(edit.chapters) && edit.chapters.length <= 1000 && edit.chapters.every((chapter) => Number.isSafeInteger(chapter) && chapter >= 1))) return false;
  return true;
}

/** A short, stable fingerprint of what a proposal was made on (a route, a plan): what the confirmation checks again, so a change made meanwhile is not overwritten. */
export function fingerprint(value: unknown): string {
  const text = JSON.stringify(value ?? null);
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
  return `fp-${hash.toString(16)}-${text.length}`;
}

/** The shape of a `confirm-route-change` (its provenance is checked with every other action's). */
export function isRouteChangeShape(action: { kind?: unknown; bookId?: unknown; task?: unknown; level?: unknown; target?: unknown; before?: unknown; preview?: unknown; outcome?: unknown }): boolean {
  return action.kind === "confirm-route-change"
    && typeof action.bookId === "string" && action.bookId.length > 0
    && shortText(action.task, 64) && /^[a-z][a-z0-9-]*$/.test(action.task)
    && Number.isSafeInteger(action.level) && (action.level as number) >= 0 && (action.level as number) <= 20
    && isTarget(action.target)
    && (action.before === null || isRouteShape(action.before))
    && isSettingsActionPreview(action.preview)
    && (action.outcome === undefined || isSettingsActionOutcome(action.outcome));
}

/** The shape of a `confirm-pilot-edit`. */
export function isPilotEditShape(action: { kind?: unknown; bookId?: unknown; edit?: unknown; preview?: unknown; outcome?: unknown }): boolean {
  return action.kind === "confirm-pilot-edit"
    && typeof action.bookId === "string" && action.bookId.length > 0
    && isProposedPilotEdit(action.edit)
    && isSettingsActionPreview(action.preview)
    && (action.outcome === undefined || isSettingsActionOutcome(action.outcome));
}

// ─── A new saga ─────────────────────────────────────────────────────────────

/** What became of a confirmed saga: it is made (`sagaId`, and the places the author goes next), or why it was not. */
export interface SagaCreationOutcome extends SettingsActionOutcome {
  sagaId?: string;
  /** Where to go next, in the author's language: the saga's page, and the form that creates its first volume. */
  links?: Array<{ label: string; to: string }>;
}

/** The fields of a `confirm-create-saga`: exactly what the «New saga» form asks (title, language, description), and the card the author reads. */
export interface CreateSagaFields {
  title: string;
  language: "it" | "en";
  description: string;
  preview: SettingsActionPreview;
  outcome?: SagaCreationOutcome;
}

const isLinks = (value: unknown): boolean => Array.isArray(value) && value.length <= 4 && value.every((link) => link && typeof link === "object" && shortText((link as { label?: unknown }).label, 200) && shortText((link as { to?: unknown }).to, 2_048) && ((link as { to: string }).to.startsWith("/app/")) && !(link as { to: string }).to.includes("\\"));

/** The shape of a `confirm-create-saga`: only the three things the form asks, never a repository, a token or a path. */
export function isCreateSagaShape(action: { kind?: unknown; title?: unknown; language?: unknown; description?: unknown; preview?: unknown; outcome?: unknown }): boolean {
  const outcome = action.outcome as { sagaId?: unknown; links?: unknown } | undefined;
  return action.kind === "confirm-create-saga"
    && shortText(action.title, 200) && action.title.trim().length > 0
    && (action.language === "it" || action.language === "en")
    && shortText(action.description, 8_000)
    && isSettingsActionPreview(action.preview)
    && (action.outcome === undefined || (isSettingsActionOutcome(action.outcome) && (outcome?.sagaId === undefined || shortText(outcome.sagaId, 200)) && (outcome?.links === undefined || isLinks(outcome.links))));
}

// ─── A project: new, or grown ───────────────────────────────────────────────

/**
 * What the Copilot may do to the library's projects, and the author confirms: ONE operation per card, each the function the pages run. The ids are the library's
 * (`BookEntry.id`); a card never carries a repository, a token or a path, and no operation deletes a book or a file (a volume that leaves a saga stays a book).
 * The language of what is created inside a project is the project's: there is no field for it (a new project is the only place that chooses one).
 */
export type ProjectOp =
  /** A new project on this device with, optionally, a saga and its first books (each joins the saga in reading order): ONE creation. */
  | { type: "create-project"; title: string; language: "it" | "en"; description: string; saga: { title: string; description: string } | null; books: Array<{ title: string }> }
  /** A new book in the project of the entry `projectId` (an entry of it: the project's, a book's or a saga's); `sagaId` is the entry of a saga of that project it joins. */
  | { type: "add-book"; projectId: string; title: string; sagaId?: string }
  | { type: "add-saga"; projectId: string; title: string; description: string }
  /** A book of the saga's project, already there, becomes its last volume. */
  | { type: "add-volume"; sagaId: string; bookId: string }
  /** A volume leaves the saga (`ref` is `book:<uid>`): the book and its folder stay. */
  | { type: "remove-volume"; sagaId: string; ref: string; title: string }
  /** The title of a book or a saga, in its own file, in `project.md` and in the library. */
  | { type: "rename"; entryId: string; title: string };

export const PROJECT_OP_TYPES = ["create-project", "add-book", "add-saga", "add-volume", "remove-volume", "rename"] as const;

/** What became of a confirmed operation: the entries it made or touched, and where to go next. */
export interface ProjectActionOutcome extends SettingsActionOutcome {
  entryIds?: string[];
  links?: Array<{ label: string; to: string }>;
}

export interface ProjectActionFields {
  op: ProjectOp;
  /** The language the card was written in: what the outcome is told in. */
  language: "it" | "en";
  preview: SettingsActionPreview;
  outcome?: ProjectActionOutcome;
}

const title200 = (value: unknown): value is string => shortText(value, 200) && value.trim().length > 0;
const idText = (value: unknown): value is string => shortText(value, 200) && value.length > 0;

/** The shape of an operation: only its own fields (an extra one, a key above all, is refused). */
export function isProjectOp(value: unknown): value is ProjectOp {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const op = value as Record<string, unknown>;
  const only = (...keys: string[]) => Object.keys(op).every((key) => key === "type" || keys.includes(key));
  switch (op.type) {
    case "create-project": {
      const saga = op.saga as Record<string, unknown> | null | undefined;
      return only("title", "language", "description", "saga", "books")
        && title200(op.title) && (op.language === "it" || op.language === "en") && shortText(op.description, 8_000)
        && (saga === null || (typeof saga === "object" && !Array.isArray(saga) && Object.keys(saga).every((key) => key === "title" || key === "description") && title200(saga.title) && shortText(saga.description, 8_000)))
        && Array.isArray(op.books) && op.books.length <= 30 && op.books.every((book) => book && typeof book === "object" && Object.keys(book).every((key) => key === "title") && title200((book as { title?: unknown }).title))
        && (saga !== null || (op.books as unknown[]).length > 0);
    }
    case "add-book": return only("projectId", "title", "sagaId") && idText(op.projectId) && title200(op.title) && (op.sagaId === undefined || idText(op.sagaId));
    case "add-saga": return only("projectId", "title", "description") && idText(op.projectId) && title200(op.title) && shortText(op.description, 8_000);
    case "add-volume": return only("sagaId", "bookId") && idText(op.sagaId) && idText(op.bookId);
    case "remove-volume": return only("sagaId", "ref", "title") && idText(op.sagaId) && shortText(op.ref, 200) && /^book:[^\s]+$/.test(op.ref) && title200(op.title);
    case "rename": return only("entryId", "title") && idText(op.entryId) && title200(op.title);
    default: return false;
  }
}

/** The shape of a `confirm-project-action`. */
export function isProjectActionShape(action: { kind?: unknown; op?: unknown; language?: unknown; preview?: unknown; outcome?: unknown }): boolean {
  const outcome = action.outcome as { entryIds?: unknown; links?: unknown } | undefined;
  return action.kind === "confirm-project-action"
    && isProjectOp(action.op)
    && (action.language === "it" || action.language === "en")
    && isSettingsActionPreview(action.preview)
    && (action.outcome === undefined || (isSettingsActionOutcome(action.outcome)
      && (outcome?.entryIds === undefined || (Array.isArray(outcome.entryIds) && outcome.entryIds.length <= 100 && outcome.entryIds.every(idText)))
      && (outcome?.links === undefined || isLinks(outcome.links))));
}
