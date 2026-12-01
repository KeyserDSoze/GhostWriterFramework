import { newUid, readRef } from "../../refs/refs.js";
import type { BookFileChange } from "../../book/store.js";

/**
 * A ChangeSet: what an editorial run (or the author, or the Director within its mandate) proposes to change in the book, as one unit that is
 * validated, approved and applied whole. Each item names a file of a repository, the hash of the content it was made on (`before_hash`; `null`:
 * the file must not exist) and the content it writes (`after`; `null`: it deletes the file), so that nothing is ever applied over a file that
 * changed since. A ChangeSet is a JSON file of its own (`editorial/changes/<id>.json`), read tolerantly (a key this version does not know is
 * kept and written back), applied in one commit with the archive of what it replaced (`history/changesets/<id>.json`), and undone only while
 * nothing changed after it.
 */

export const CHANGESET_SCHEMA_VERSION = 1;
export const CHANGESETS_DIRECTORY = "editorial/changes";
export const CHANGESET_ARCHIVE_DIRECTORY = "history/changesets";
/** Items one ChangeSet may hold: one commit carries them all with the archive and the record, well within what a host accepts in a commit. */
export const CHANGESET_MAX_ITEMS = 4000;

export const CHANGESET_ITEM_KINDS = ["prose", "outline", "bible", "canon", "graph", "draft", "other"] as const;
export type ChangeSetItemKind = (typeof CHANGESET_ITEM_KINDS)[number];

export const CHANGESET_STATUSES = ["proposed", "validated", "approved", "applying", "applied", "partially_applied", "failed", "undone", "superseded"] as const;
export type ChangeSetStatus = (typeof CHANGESET_STATUSES)[number];

/** `locked-never` is recorded when the author is told a lock holds: no approval of a ChangeSet overrides a locked decision. */
export const CHANGESET_APPROVAL_SCOPES = ["apply", "delete", "frozen", "locked-never"] as const;
export type ChangeSetApprovalScope = (typeof CHANGESET_APPROVAL_SCOPES)[number];

export const CHANGESET_VALIDATION_SEVERITIES = ["blocking", "warning", "info"] as const;
export type ChangeSetValidationSeverity = (typeof CHANGESET_VALIDATION_SEVERITIES)[number];

/** The repository of the book that holds the ChangeSet. */
export const CHANGESET_SELF = "self";

/** One file a ChangeSet changes. */
export interface ChangeSetItem {
  /** `self`, or the repository of another book or of the saga (`book:<uid>`, `saga:<uid>`). */
  repo: string;
  path: string;
  /** The hash of the content the item was made on; `null`: the file must not exist. */
  before_hash: string | null;
  /** The content it writes; `null`: it deletes the file. */
  after: string | null;
  kind: ChangeSetItemKind;
  /** What it is about (stable references). */
  refs: string[];
  /** Keys a later version added, kept. */
  extra?: Record<string, unknown>;
}

/** What a validation found: blocking (it is not applied), a warning, or a note. */
export interface ChangeSetValidation {
  code: string;
  severity: ChangeSetValidationSeverity;
  /** In the language of the interface. */
  message: string;
  path?: string;
  /** The repository of the item, when it is not `self`. */
  repo?: string;
}

/** An approval of the author or of the Director: to apply, to delete, to touch the text of a frozen chapter. */
export interface ChangeSetApproval {
  by: "author" | "director";
  at: string;
  scope: ChangeSetApprovalScope;
}

/** A file the change depends on without changing it, with the hash it had: a change of it since is said (`stale_dependency`). */
export interface ChangeSetDependency {
  repo?: string;
  path: string;
  hash: string | null;
}

/** A ChangeSet as its file says it (see the module); the keys are the file's. */
export interface EditorialChangeSet {
  id: string;
  schema_version: typeof CHANGESET_SCHEMA_VERSION;
  title: string;
  reason: string;
  scope: { repositories: string[] };
  /** The run, round and candidate it came from. */
  source?: { runId?: string; round?: number; candidate?: string };
  /** The decisions it carries out (references). */
  decisions: string[];
  items: ChangeSetItem[];
  /** The change of the narrative network that goes with it (opaque here). */
  graph_delta?: unknown;
  /** The drafts it promotes (references). */
  draft_refs: string[];
  dependencies: ChangeSetDependency[];
  /** What it changes downstream (opaque here). */
  impact?: unknown;
  validations: ChangeSetValidation[];
  approvals: ChangeSetApproval[];
  /** `manual`: the author applies it; `delegated`: the Director may, within its mandate. */
  mode: "manual" | "delegated";
  status: ChangeSetStatus;
  applied?: { at: string; revision?: string; archive: string };
  undone?: { at: string; revision?: string };
  /** The ChangeSet it was selected from, and the one that replaced it. */
  supersedes?: string;
  superseded_by?: string;
  /** Keys a later version added, kept. */
  extra?: Record<string, unknown>;
}

/** A ChangeSet that cannot be used as asked: unreadable, not in a state that allows it, or asked something that is not in it. */
export class ChangeSetError extends Error {
  constructor(readonly code: "unreadable" | "invalid" | "not_applicable", message: string) {
    super(message);
    this.name = "ChangeSetError";
  }
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const TOP_KEYS = new Set(["id", "schema_version", "title", "reason", "scope", "source", "decisions", "items", "graph_delta", "draft_refs", "dependencies", "impact", "validations", "approvals", "mode", "status", "applied", "undone", "supersedes", "superseded_by"]);
const ITEM_KEYS = new Set(["repo", "path", "before_hash", "after", "kind", "refs"]);

/** Where a ChangeSet is kept. */
export function changeSetPath(id: string): string {
  return `${CHANGESETS_DIRECTORY}/${id}.json`;
}

/** Where a ChangeSet applied across repositories keeps the state of each repository. */
export function changeSetJournalPath(id: string): string {
  return `${CHANGESETS_DIRECTORY}/${id}.journal.json`;
}

/** Where a repository keeps what a ChangeSet replaced in it. */
export function changeSetArchivePath(id: string): string {
  return `${CHANGESET_ARCHIVE_DIRECTORY}/${id}.json`;
}

/** Whether a value names a repository a ChangeSet may hold items of: `self`, `book:<uid>` or `saga:<uid>`. */
export function isChangeSetRepo(value: unknown): value is string {
  if (value === CHANGESET_SELF) return true;
  const ref = readRef(value).ref;
  return Boolean(ref?.scope && !ref.segments.length);
}

/** The kind of an item from its path: prose, the Synopsis, the Bible, canon, drafts, or other. */
export function changeSetItemKind(path: string): ChangeSetItemKind {
  if (path.startsWith("chapters/")) return "prose";
  if (path.startsWith("outline/")) return "outline";
  if (path.startsWith("bible/")) return "bible";
  if (path.startsWith("drafts/")) return "draft";
  if (/^(characters|locations|factions|items|secrets|timelines)\//.test(path)) return "canon";
  return "other";
}

/** What a ChangeSet is made of: the items (each with the hash it was made on) and what it is for. */
export interface ChangeSetInput {
  id?: string;
  title: string;
  reason: string;
  items: ReadonlyArray<Omit<ChangeSetItem, "repo" | "kind" | "refs"> & { repo?: string; kind?: ChangeSetItemKind; refs?: string[] }>;
  scope?: { repositories: string[] };
  source?: EditorialChangeSet["source"];
  decisions?: string[];
  graph_delta?: unknown;
  draft_refs?: string[];
  dependencies?: ChangeSetDependency[];
  impact?: unknown;
  mode?: "manual" | "delegated";
}

/** A new ChangeSet, proposed (it is validated and approved before it is applied). The scope is every repository of its items unless given. */
export function createChangeSet(input: ChangeSetInput): EditorialChangeSet {
  const items: ChangeSetItem[] = input.items.map((item) => ({
    repo: item.repo ?? CHANGESET_SELF,
    path: item.path,
    before_hash: item.before_hash,
    after: item.after,
    kind: item.kind ?? changeSetItemKind(item.path),
    refs: [...(item.refs ?? [])],
    ...(item.extra && Object.keys(item.extra).length ? { extra: { ...item.extra } } : {}),
  }));
  const repositories = input.scope?.repositories ?? [...new Set(items.map((item) => item.repo))];
  return {
    id: input.id ?? newUid("changeset"),
    schema_version: CHANGESET_SCHEMA_VERSION,
    title: input.title,
    reason: input.reason,
    scope: { repositories: repositories.length ? [...repositories] : [CHANGESET_SELF] },
    ...(input.source ? { source: { ...input.source } } : {}),
    decisions: [...(input.decisions ?? [])],
    items,
    ...(input.graph_delta !== undefined ? { graph_delta: input.graph_delta } : {}),
    draft_refs: [...(input.draft_refs ?? [])],
    dependencies: (input.dependencies ?? []).map((dependency) => ({ ...dependency })),
    ...(input.impact !== undefined ? { impact: input.impact } : {}),
    validations: [],
    approvals: [],
    mode: input.mode ?? "manual",
    status: "proposed",
  };
}

/**
 * The items of a ChangeSet from the changes an engine function returns (`BookFileChange`, as a commit would take them): the hash each expects
 * is the hash the item was made on. A change that expects nothing cannot be an item: a ChangeSet never writes blind.
 */
export function changeSetItemsFromChanges(changes: readonly BookFileChange[], repo = CHANGESET_SELF): ChangeSetItem[] {
  return changes.map((change) => {
    if (change.expectedHash === undefined) throw new ChangeSetError("invalid", `The change of ${change.path} has no expected hash: a ChangeSet only writes over the content it was made on.`);
    return { repo, path: change.path, before_hash: change.expectedHash, after: change.content, kind: changeSetItemKind(change.path), refs: [] };
  });
}

function writeItem(item: ChangeSetItem): Record<string, unknown> {
  return { repo: item.repo, path: item.path, before_hash: item.before_hash, after: item.after, kind: item.kind, refs: item.refs, ...(item.extra ?? {}) };
}

/** The JSON text of a ChangeSet: its keys in order, then the keys a later version added. */
export function serializeChangeSet(cs: EditorialChangeSet): string {
  const data: Record<string, unknown> = {
    id: cs.id,
    schema_version: cs.schema_version,
    title: cs.title,
    reason: cs.reason,
    scope: cs.scope,
    ...(cs.source ? { source: cs.source } : {}),
    decisions: cs.decisions,
    items: cs.items.map(writeItem),
    ...(cs.graph_delta !== undefined ? { graph_delta: cs.graph_delta } : {}),
    draft_refs: cs.draft_refs,
    dependencies: cs.dependencies,
    ...(cs.impact !== undefined ? { impact: cs.impact } : {}),
    validations: cs.validations,
    approvals: cs.approvals,
    mode: cs.mode,
    status: cs.status,
    ...(cs.applied ? { applied: cs.applied } : {}),
    ...(cs.undone ? { undone: cs.undone } : {}),
    ...(cs.supersedes ? { supersedes: cs.supersedes } : {}),
    ...(cs.superseded_by ? { superseded_by: cs.superseded_by } : {}),
    ...(cs.extra ?? {}),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

/** The change that writes a ChangeSet in its file (`existing`: the file as it was read; absent: there is none yet). */
export function changeSetChange(cs: EditorialChangeSet, existing?: { hash: string } | null): BookFileChange {
  return { path: changeSetPath(cs.id), content: serializeChangeSet(cs), expectedHash: existing?.hash ?? null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function strings(value: unknown, key: string, problems: string[]): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    problems.push(`${key} must be a list of texts`);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  }
  return [...value];
}

function readItem(value: unknown, index: number, problems: string[]): ChangeSetItem | null {
  if (!isRecord(value)) {
    problems.push(`item ${index + 1} is not a mapping: it is not read`);
    return null;
  }
  const path = typeof value.path === "string" ? value.path : "";
  const repo = value.repo === undefined ? CHANGESET_SELF : value.repo;
  const where = `item ${index + 1}${path ? ` (${path})` : ""}`;
  if (!path) problems.push(`${where} has no path`);
  if (!isChangeSetRepo(repo)) problems.push(`${where}: repo must be self, book:<uid> or saga:<uid>`);
  if (!("before_hash" in value) || (value.before_hash !== null && typeof value.before_hash !== "string")) problems.push(`${where}: before_hash must be a hash, or null for a file that must not exist`);
  if (!("after" in value) || (value.after !== null && typeof value.after !== "string")) problems.push(`${where}: after must be the new content, or null to delete the file`);
  const kind = typeof value.kind === "string" ? CHANGESET_ITEM_KINDS.find((entry) => entry === value.kind) : undefined;
  if (value.kind !== undefined && !kind) problems.push(`${where}: kind must be one of ${CHANGESET_ITEM_KINDS.join(", ")}`);
  if (!path || !isChangeSetRepo(repo) || !("before_hash" in value) || !("after" in value)) return null;
  const extra = Object.fromEntries(Object.entries(value).filter(([key]) => !ITEM_KEYS.has(key)));
  return {
    repo: repo as string,
    path,
    before_hash: typeof value.before_hash === "string" ? value.before_hash : null,
    after: typeof value.after === "string" ? value.after : null,
    kind: kind ?? changeSetItemKind(path),
    refs: strings(value.refs, `${where}: refs`, problems),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

function readValidation(value: unknown): ChangeSetValidation | null {
  if (!isRecord(value) || typeof value.code !== "string" || typeof value.message !== "string") return null;
  const severity = CHANGESET_VALIDATION_SEVERITIES.find((entry) => entry === value.severity);
  if (!severity) return null;
  return { code: value.code, severity, message: value.message, ...(typeof value.path === "string" ? { path: value.path } : {}), ...(typeof value.repo === "string" ? { repo: value.repo } : {}) };
}

function readApproval(value: unknown): ChangeSetApproval | null {
  if (!isRecord(value) || (value.by !== "author" && value.by !== "director") || typeof value.at !== "string") return null;
  const scope = CHANGESET_APPROVAL_SCOPES.find((entry) => entry === value.scope);
  return scope ? { by: value.by, at: value.at, scope } : null;
}

/**
 * A ChangeSet as its file says it, read tolerantly: what cannot be read is said in `problems` (in English) and left out, a key this version
 * does not know is kept. `value` is `null` only for a text that is not a ChangeSet at all (not JSON, no id).
 */
export function readChangeSet(content: string | null | undefined): { value: EditorialChangeSet | null; problems: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(content ?? "");
  } catch {
    return { value: null, problems: ["the ChangeSet is not JSON"] };
  }
  if (!isRecord(data)) return { value: null, problems: ["the ChangeSet is not a JSON object"] };
  if (typeof data.id !== "string" || !ID.test(data.id)) return { value: null, problems: ["the ChangeSet has no id it can be kept under"] };
  const problems: string[] = [];
  if (data.schema_version !== CHANGESET_SCHEMA_VERSION) problems.push(`schema_version is ${String(data.schema_version)}: this version reads ${CHANGESET_SCHEMA_VERSION}`);
  if (typeof data.title !== "string") problems.push("title must be a text");
  if (typeof data.reason !== "string") problems.push("reason must be a text");
  if (!Array.isArray(data.items)) problems.push("items must be a list");
  const items = (Array.isArray(data.items) ? data.items : []).map((item, index) => readItem(item, index, problems)).filter((item): item is ChangeSetItem => item !== null);
  if (items.length > CHANGESET_MAX_ITEMS) problems.push(`the ChangeSet has ${items.length} items: at most ${CHANGESET_MAX_ITEMS}`);
  const scope = isRecord(data.scope) && Array.isArray(data.scope.repositories) ? data.scope.repositories.filter(isChangeSetRepo) : [];
  if (!isRecord(data.scope) || !Array.isArray(data.scope.repositories) || scope.length !== data.scope.repositories.length) problems.push("scope.repositories must list self, book:<uid> or saga:<uid>");
  const validations = Array.isArray(data.validations) ? data.validations.map(readValidation) : [];
  if (validations.some((entry) => entry === null)) problems.push("a validation cannot be read: it is left out");
  const approvals = Array.isArray(data.approvals) ? data.approvals.map(readApproval) : [];
  if (approvals.some((entry) => entry === null)) problems.push("an approval cannot be read: it is left out");
  const mode = data.mode === "delegated" ? "delegated" : "manual";
  if (data.mode !== undefined && data.mode !== "manual" && data.mode !== "delegated") problems.push("mode must be manual or delegated");
  const status = CHANGESET_STATUSES.find((entry) => entry === data.status);
  if (!status) problems.push(`status must be one of ${CHANGESET_STATUSES.join(", ")}`);
  const dependencies = (Array.isArray(data.dependencies) ? data.dependencies : []).flatMap((value): ChangeSetDependency[] => {
    if (isRecord(value) && typeof value.path === "string" && (value.hash === null || typeof value.hash === "string")) return [{ ...(typeof value.repo === "string" ? { repo: value.repo } : {}), path: value.path, hash: value.hash as string | null }];
    problems.push("a dependency cannot be read: it is left out");
    return [];
  });
  const source = isRecord(data.source) ? data.source : undefined;
  const applied = isRecord(data.applied) && typeof data.applied.at === "string" && typeof data.applied.archive === "string"
    ? { at: data.applied.at, archive: data.applied.archive, ...(typeof data.applied.revision === "string" ? { revision: data.applied.revision } : {}) }
    : undefined;
  const undone = isRecord(data.undone) && typeof data.undone.at === "string" ? { at: data.undone.at, ...(typeof data.undone.revision === "string" ? { revision: data.undone.revision } : {}) } : undefined;
  const extra = Object.fromEntries(Object.entries(data).filter(([key]) => !TOP_KEYS.has(key)));
  return {
    value: {
      id: data.id,
      schema_version: CHANGESET_SCHEMA_VERSION,
      title: typeof data.title === "string" ? data.title : "",
      reason: typeof data.reason === "string" ? data.reason : "",
      scope: { repositories: scope.length ? scope : [CHANGESET_SELF] },
      ...(source ? {
        source: {
          ...(typeof source.runId === "string" ? { runId: source.runId } : {}),
          ...(typeof source.round === "number" ? { round: source.round } : {}),
          ...(typeof source.candidate === "string" ? { candidate: source.candidate } : {}),
        },
      } : {}),
      decisions: strings(data.decisions, "decisions", problems),
      items,
      ...(data.graph_delta !== undefined ? { graph_delta: data.graph_delta } : {}),
      draft_refs: strings(data.draft_refs, "draft_refs", problems),
      dependencies,
      ...(data.impact !== undefined ? { impact: data.impact } : {}),
      validations: validations.filter((entry): entry is ChangeSetValidation => entry !== null),
      approvals: approvals.filter((entry): entry is ChangeSetApproval => entry !== null),
      mode,
      status: status ?? "proposed",
      ...(applied ? { applied } : {}),
      ...(undone ? { undone } : {}),
      ...(typeof data.supersedes === "string" ? { supersedes: data.supersedes } : {}),
      ...(typeof data.superseded_by === "string" ? { superseded_by: data.superseded_by } : {}),
      ...(Object.keys(extra).length ? { extra } : {}),
    },
    problems,
  };
}

/** A ChangeSet that can be trusted to be applied or undone: any problem is a refusal (`ChangeSetError`), never a guess. */
export function requireChangeSet(content: string | null | undefined): EditorialChangeSet {
  const reading = readChangeSet(content);
  if (!reading.value || reading.problems.length) throw new ChangeSetError("unreadable", `The ChangeSet cannot be trusted: ${reading.problems.join("; ")}.`);
  return reading.value;
}

/** Whether a validation holds the ChangeSet back. */
export function hasBlockingValidation(validations: readonly ChangeSetValidation[]): boolean {
  return validations.some((validation) => validation.severity === "blocking");
}

/**
 * A part of a ChangeSet as a new one (`paths`: the paths of its items, or `{ repo, path }`): proposed again, with no validation nor approval
 * (it is validated and approved again), and the old one superseded by it. The graph delta and the impact of the whole are not carried over: they
 * are computed again for the part. Throws `ChangeSetError` for a ChangeSet already applied, or a selection that names none of its items.
 */
export function selectChangeSetItems(cs: EditorialChangeSet, paths: ReadonlyArray<string | { repo?: string; path: string }>): { changeset: EditorialChangeSet; superseded: EditorialChangeSet } {
  if (["applying", "applied", "partially_applied", "undone", "superseded"].includes(cs.status)) throw new ChangeSetError("not_applicable", `The ChangeSet ${cs.id} is ${cs.status}: a part of it cannot be selected.`);
  const wanted = paths.map((entry) => (typeof entry === "string" ? { path: entry } : entry));
  const items = cs.items.filter((item) => wanted.some((entry) => entry.path === item.path && (entry.repo === undefined || entry.repo === item.repo)));
  if (!items.length) throw new ChangeSetError("invalid", `The selection names no item of the ChangeSet ${cs.id}.`);
  const whole = items.length === cs.items.length;
  const { id: _id, validations: _validations, approvals: _approvals, status: _status, applied: _applied, undone: _undone, supersedes: _supersedes, superseded_by: _supersededBy, impact, graph_delta, ...rest } = cs;
  const changeset: EditorialChangeSet = {
    ...rest,
    id: newUid("changeset"),
    items: items.map((item) => ({ ...item, refs: [...item.refs] })),
    ...(whole && graph_delta !== undefined ? { graph_delta } : {}),
    ...(whole && impact !== undefined ? { impact } : {}),
    validations: [],
    approvals: [],
    status: "proposed",
    supersedes: cs.id,
  };
  return { changeset, superseded: { ...cs, status: "superseded", superseded_by: changeset.id } };
}
