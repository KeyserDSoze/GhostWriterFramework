import { isBookConflictError, type BookFileChange, type BookStore } from "../../book/store.js";
import { sha256Hex } from "../../util/hash.js";
import { isItalian } from "../../util/text.js";
import {
  CHANGESET_SELF,
  changeSetArchivePath,
  changeSetChange,
  changeSetPath,
  createChangeSet,
  hasBlockingValidation,
  readChangeSet,
  serializeChangeSet,
  type ChangeSetApproval,
  type ChangeSetItem,
  type ChangeSetValidation,
  type EditorialChangeSet,
} from "./changeset.js";
import { validateChangeSet } from "./validate.js";

/**
 * Applying and undoing a ChangeSet in one repository. Applying is ONE commit of the store: every item expecting the content it was made on, the
 * archive of what it replaces (`history/changesets/<id>.json`: each path with its content before, the hash before and the hash after) and the
 * ChangeSet's own record, applied. The store applies a commit whole or not at all: when anything changed in between (`BookConflictError`) or the
 * commit fails, nothing is written, and the result says so. Undoing restores what the archive kept, one commit, only while every file is still
 * what the ChangeSet wrote: a file changed after it is a conflict, and then nothing is written (never a destructive restore).
 */

/** One file of the archive of a ChangeSet: the content it had before, its hash then, and the hash of what the ChangeSet wrote (`null`: absent). */
export interface ChangeSetArchiveItem {
  repo: string;
  path: string;
  before: string | null;
  before_hash: string | null;
  after_hash: string | null;
}

/** What a repository keeps of what a ChangeSet replaced in it (`history/changesets/<id>.json`): enough to undo it. */
export interface ChangeSetArchive {
  changeset: string;
  at: string;
  by: string;
  items: ChangeSetArchiveItem[];
}

/** How applying a ChangeSet ended: applied (one commit), refused by a validation, a conflict, or a failure of the store; only `applied` wrote anything. */
export type ApplyChangeSetResult =
  | { status: "applied"; changeset: EditorialChangeSet; revision?: string; archive: string; validations: ChangeSetValidation[] }
  | { status: "refused"; changeset: EditorialChangeSet; validations: ChangeSetValidation[] }
  | { status: "conflict"; changeset: EditorialChangeSet; path?: string; message: string }
  | { status: "failed"; changeset: EditorialChangeSet; message: string };

/** How undoing a ChangeSet ended: undone (one commit), the files changed since (`conflicts`), refused, or a failure; only `undone` wrote anything. */
export type UndoChangeSetResult =
  | { status: "undone"; changeset: EditorialChangeSet; revision?: string }
  | { status: "conflict"; changeset: EditorialChangeSet; conflicts: Array<{ path: string; expected: string | null; actual: string | null }> }
  | { status: "refused"; changeset: EditorialChangeSet; message: string }
  | { status: "failed"; changeset: EditorialChangeSet; message: string };

/** When, by whom and with which approvals a ChangeSet is applied. */
export interface ApplyChangeSetOptions {
  now: Date;
  /** Who applies it: the author, or the Director when the ChangeSet was delegated to it. */
  by: "author" | "director";
  language?: string;
  /** Approvals given now (to delete, to touch a frozen chapter), besides those the ChangeSet holds. */
  approvals?: readonly ChangeSetApproval[];
  /** The message of the commit. */
  message?: string;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The JSON text of an archive of a ChangeSet. */
export function serializeChangeSetArchive(archive: ChangeSetArchive): string {
  return `${JSON.stringify({ type: "changeset-archive", version: 1, changeset: archive.changeset, at: archive.at, by: archive.by, items: archive.items }, null, 1)}\n`;
}

/** An archive of a ChangeSet as its file says it, or `null` when the file is not one. */
export function readChangeSetArchive(content: string | null | undefined): ChangeSetArchive | null {
  let data: unknown;
  try {
    data = JSON.parse(content ?? "");
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "changeset-archive" || typeof record.changeset !== "string" || !Array.isArray(record.items)) return null;
  const items: ChangeSetArchiveItem[] = [];
  for (const value of record.items) {
    if (!value || typeof value !== "object") return null;
    const item = value as Record<string, unknown>;
    const nullable = (key: string) => item[key] === null || typeof item[key] === "string";
    if (typeof item.path !== "string" || !nullable("before") || !nullable("before_hash") || !nullable("after_hash")) return null;
    items.push({ repo: typeof item.repo === "string" ? item.repo : CHANGESET_SELF, path: item.path, before: item.before as string | null, before_hash: item.before_hash as string | null, after_hash: item.after_hash as string | null });
  }
  return { changeset: record.changeset, at: typeof record.at === "string" ? record.at : "", by: typeof record.by === "string" ? record.by : "", items };
}

/** The status a ChangeSet has in the repository (its record), else the one it says; and the record as it was read. */
export async function storedChangeSet(store: Pick<BookStore, "read">, cs: EditorialChangeSet): Promise<{ record: { content: string; hash: string } | null; stored: EditorialChangeSet | null; problems: string[] }> {
  const record = await store.read(changeSetPath(cs.id));
  if (!record) return { record: null, stored: null, problems: [] };
  const reading = readChangeSet(record.content);
  return { record: { content: record.content, hash: record.hash }, stored: reading.value, problems: reading.problems };
}

/**
 * The changes that apply the items of one repository with the archive of what they replace, read from the store now: each item expecting the
 * content it was made on, the archive expecting no file. Shared by the single and the multi-repository application.
 */
export async function changeSetItemChanges(store: Pick<BookStore, "read">, cs: EditorialChangeSet, items: readonly ChangeSetItem[], now: Date, by: string): Promise<{ changes: BookFileChange[]; archive: string }> {
  const archived: ChangeSetArchiveItem[] = [];
  for (const item of items) {
    const file = await store.read(item.path);
    archived.push({ repo: item.repo, path: item.path, before: file?.content ?? null, before_hash: item.before_hash, after_hash: item.after === null ? null : await sha256Hex(item.after) });
  }
  const archive = changeSetArchivePath(cs.id);
  return {
    changes: [
      ...items.map((item) => ({ path: item.path, content: item.after, expectedHash: item.before_hash })),
      { path: archive, content: serializeChangeSetArchive({ changeset: cs.id, at: now.toISOString(), by, items: archived }), expectedHash: null },
    ],
    archive,
  };
}

function withApproval(cs: EditorialChangeSet, approvals: readonly ChangeSetApproval[], by: "author" | "director", at: string): ChangeSetApproval[] {
  const all = [...cs.approvals];
  for (const approval of approvals) if (!all.some((entry) => entry.scope === approval.scope && entry.by === approval.by)) all.push(approval);
  if (!all.some((entry) => entry.scope === "apply" && entry.by === by)) all.push({ by, at, scope: "apply" });
  return all;
}

/**
 * Applies a ChangeSet of this repository in one commit (see the module), after validating it against the store as it is now: refused when a
 * validation blocks (nothing is written), when an item belongs to another repository (`applyMultiRepoChangeSet`), or when the Director applies a
 * ChangeSet that was not delegated to it.
 */
export async function applyChangeSet(store: BookStore, cs: EditorialChangeSet, options: ApplyChangeSetOptions): Promise<ApplyChangeSetResult> {
  const it = isItalian(options.language);
  const { record, stored, problems } = await storedChangeSet(store, cs);
  const refusals: ChangeSetValidation[] = [];
  if (record && (!stored || problems.length)) refusals.push({ code: "record_unreadable", severity: "blocking", message: it ? `Il registro ${changeSetPath(cs.id)} non si legge: correggilo prima.` : `The record ${changeSetPath(cs.id)} cannot be read: correct it first.`, path: changeSetPath(cs.id) });
  if (cs.items.some((item) => item.repo !== CHANGESET_SELF)) refusals.push({ code: "multi_repository", severity: "blocking", message: it ? "Questo ChangeSet cambia altri repository: si applica un repository alla volta, con il suo diario." : "This ChangeSet changes other repositories: it is applied one repository at a time, with its journal." });
  if (options.by === "director" && cs.mode !== "delegated") refusals.push({ code: "not_delegated", severity: "blocking", message: it ? "Il Director applica solo un ChangeSet che gli è stato delegato." : "The Director applies only a ChangeSet that was delegated to it." });
  const subject = { ...cs, status: stored?.status ?? cs.status };
  const validations = [...refusals, ...(await validateChangeSet(store, subject, { approvals: options.approvals, language: options.language }))];
  if (hasBlockingValidation(validations)) return { status: "refused", changeset: cs, validations };
  const at = options.now.toISOString();
  const { changes, archive } = await changeSetItemChanges(store, cs, cs.items, options.now, options.by);
  const applied: EditorialChangeSet = {
    ...cs,
    approvals: withApproval(cs, options.approvals ?? [], options.by, at),
    validations,
    status: "applied",
    applied: { at, archive },
  };
  const commit = [...changes, { path: changeSetPath(cs.id), content: serializeChangeSet(applied), expectedHash: record?.hash ?? null }];
  try {
    const result = await store.commit(commit, options.message ?? `Apply changeset ${cs.id}: ${cs.title}`);
    return { status: "applied", changeset: applied, ...(result.revision ? { revision: result.revision } : {}), archive, validations };
  } catch (error) {
    if (isBookConflictError(error)) return { status: "conflict", changeset: cs, ...(error.path ? { path: error.path } : {}), message: errorText(error) };
    return { status: "failed", changeset: cs, message: errorText(error) };
  }
}

/**
 * What undoing the items of an archive would restore, and the files that changed after the ChangeSet wrote them (`conflicts`): each file must
 * still have the hash of what it wrote (`null`: still absent).
 */
export async function changeSetUndoChanges(store: Pick<BookStore, "read">, archive: ChangeSetArchive): Promise<{ changes: BookFileChange[]; conflicts: Array<{ path: string; expected: string | null; actual: string | null }> }> {
  const changes: BookFileChange[] = [];
  const conflicts: Array<{ path: string; expected: string | null; actual: string | null }> = [];
  for (const item of archive.items) {
    const file = await store.read(item.path);
    const actual = file?.hash ?? null;
    if (actual !== item.after_hash) {
      conflicts.push({ path: item.path, expected: item.after_hash, actual });
      continue;
    }
    if (item.before === null && item.after_hash === null) continue;
    changes.push({ path: item.path, content: item.before, expectedHash: item.after_hash });
  }
  return { changes, conflicts };
}

/**
 * Undoes an applied ChangeSet of this repository (see the module): every file back to what the archive kept, in one commit with the record
 * marked undone, only while every file is still what the ChangeSet wrote. A conflict writes nothing.
 */
export async function undoChangeSet(store: BookStore, cs: EditorialChangeSet, options: { now: Date; by: "author" | "director"; language?: string; message?: string }): Promise<UndoChangeSetResult> {
  const it = isItalian(options.language);
  const { record, stored } = await storedChangeSet(store, cs);
  if (!record || !stored || stored.status !== "applied") {
    return { status: "refused", changeset: stored ?? cs, message: it ? `Il ChangeSet ${cs.id} non è applicato: non c'è niente da annullare.` : `The ChangeSet ${cs.id} is not applied: there is nothing to undo.` };
  }
  const archive = readChangeSetArchive((await store.read(changeSetArchivePath(cs.id)))?.content);
  if (!archive) return { status: "refused", changeset: stored, message: it ? `L'archivio ${changeSetArchivePath(cs.id)} manca o non si legge: niente viene ripristinato.` : `The archive ${changeSetArchivePath(cs.id)} is missing or cannot be read: nothing is restored.` };
  const { changes, conflicts } = await changeSetUndoChanges(store, archive);
  if (conflicts.length) return { status: "conflict", changeset: stored, conflicts };
  const undone: EditorialChangeSet = { ...stored, status: "undone", undone: { at: options.now.toISOString() } };
  try {
    const result = await store.commit([...changes, { path: changeSetPath(cs.id), content: serializeChangeSet(undone), expectedHash: record.hash }], options.message ?? `Undo changeset ${cs.id}: ${cs.title}`);
    return { status: "undone", changeset: undone, ...(result.revision ? { revision: result.revision } : {}) };
  } catch (error) {
    if (isBookConflictError(error)) return { status: "conflict", changeset: stored, conflicts: [{ path: error.path ?? "", expected: null, actual: null }] };
    return { status: "failed", changeset: stored, message: errorText(error) };
  }
}

/** Paths that are the work of the engine, never the book's active content: they are not items of a ChangeSet. */
const NOT_ACTIVE = /^(?:editorial\/|history\/|drafts\/|autopilot\/)/;

/**
 * The changes of an application with their ChangeSet (§20.2): the changes as they are, in their order, then the archive of what they replace
 * and the record of the ChangeSet, applied — so that a choice made outside `applyChangeSet` (the end of an editorial run, a draft used from the
 * comparison) is listed with the others and undone while nobody changed it since. Only the book's active files are items (never the engine's
 * own: runs, candidates, drafts, history); with none, the changes come back alone.
 */
export async function recordAppliedChangeSet(store: Pick<BookStore, "read">, changes: readonly BookFileChange[], input: { title: string; reason: string; by: "author" | "director"; now: Date; source?: EditorialChangeSet["source"]; draftRefs?: readonly string[] }): Promise<BookFileChange[]> {
  const active = changes.filter((change) => !NOT_ACTIVE.test(change.path));
  if (!active.length) return [...changes];
  const items = await Promise.all(active.map(async (change) => ({ path: change.path, before_hash: change.expectedHash !== undefined ? change.expectedHash : (await store.read(change.path))?.hash ?? null, after: change.content })));
  const at = input.now.toISOString();
  const cs = createChangeSet({ title: input.title, reason: input.reason, items, ...(input.source ? { source: input.source } : {}), ...(input.draftRefs?.length ? { draft_refs: [...input.draftRefs] } : {}), mode: input.by === "director" ? "delegated" : "manual" });
  const { changes: itemChanges, archive } = await changeSetItemChanges(store, cs, cs.items, input.now, input.by);
  const archiveChange = itemChanges.find((change) => change.path === archive);
  const applied: EditorialChangeSet = { ...cs, approvals: [{ by: input.by, at, scope: "apply" }], status: "applied", applied: { at, archive } };
  return [...changes, ...(archiveChange ? [archiveChange] : []), changeSetChange(applied, null)];
}
