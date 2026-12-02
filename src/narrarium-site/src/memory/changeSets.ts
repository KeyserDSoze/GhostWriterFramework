import {
  CHANGESET_SELF,
  CHANGESETS_DIRECTORY,
  changeSetArchivePath,
  changeSetUndoChanges,
  readChangeSet,
  readChangeSetArchive,
  undoChangeSet,
  type ChangeSetStatus,
  type EditorialChangeSet,
} from "narrarium-engine";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { memoryErrorOf, type MemoryWriteError } from "@/memory/memoryData";
import type { BookEntry } from "@/types/settings";

/**
 * The ChangeSets applied to a book as the web app reaches them: the engine owns them (`editorial/changes/<id>.json`, applied in one commit with the
 * archive of what each replaced in `history/changesets/<id>.json`, undone only while nothing it wrote changed since); this module only lists their
 * records from the working copy and asks the engine to undo one.
 */

/** The statuses of a ChangeSet that was applied, or was being applied: the history the Studio lists. */
const APPLIED: readonly ChangeSetStatus[] = ["applying", "applied", "partially_applied", "undone"];

/** A record of the history: the ChangeSet as it is read, or why it cannot be (a record is never hidden for that). */
export interface ChangeSetEntry {
  id: string;
  path: string;
  changeset?: EditorialChangeSet;
  /** What of it cannot be read (it is shown with the rest). */
  problems: string[];
}

const RECORD = new RegExp(`^${CHANGESETS_DIRECTORY}/([^/]+)\\.json$`);

function when(entry: ChangeSetEntry): string {
  const cs = entry.changeset;
  return cs?.undone?.at ?? cs?.applied?.at ?? "";
}

/** The ChangeSets applied to the book, newest first; a record that cannot be read is listed after them with its problem. Throws when the working copy cannot be read. */
export async function loadChangeSetHistory(book: BookEntry, branch: string): Promise<ChangeSetEntry[]> {
  const store = createBrowserBookStore(book, branch);
  const paths = (await store.list()).map((file) => file.path).filter((path) => RECORD.test(path) && !path.endsWith(".journal.json")).sort();
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const entries: ChangeSetEntry[] = [];
  for (const file of files) {
    const id = RECORD.exec(file.path)?.[1] ?? file.path;
    const reading = readChangeSet(file.content);
    if (!reading.value) {
      entries.push({ id, path: file.path, problems: reading.problems });
      continue;
    }
    const cs = reading.value;
    if (!APPLIED.includes(cs.status) && !cs.applied) continue;
    entries.push({ id: cs.id, path: file.path, changeset: cs, problems: reading.problems });
  }
  return entries.sort((left, right) => {
    if (Boolean(left.changeset) !== Boolean(right.changeset)) return left.changeset ? -1 : 1;
    return when(right).localeCompare(when(left)) || right.id.localeCompare(left.id);
  });
}

/** Whether every item of a ChangeSet belongs to this book: one that changes other books of the saga is undone from the saga. */
export function changesOnlyThisBook(cs: EditorialChangeSet): boolean {
  return cs.items.every((item) => item.repo === CHANGESET_SELF);
}

/** What the engine says of undoing a ChangeSet now, before the author confirms: it can, or the files changed since, or what it replaced is not kept. */
export type UndoCheck = { kind: "ready" } | { kind: "conflict"; paths: string[] } | { kind: "archive-missing" } | { kind: "error"; error: MemoryWriteError };

/** Reads, without writing anything, whether every file of the ChangeSet is still what it wrote (`changeSetUndoChanges`). */
export async function checkChangeSetUndo(book: BookEntry, branch: string, cs: EditorialChangeSet): Promise<UndoCheck> {
  try {
    const store = createBrowserBookStore(book, branch);
    const archive = readChangeSetArchive((await store.read(changeSetArchivePath(cs.id)))?.content);
    if (!archive) return { kind: "archive-missing" };
    const { conflicts } = await changeSetUndoChanges(store, archive);
    return conflicts.length ? { kind: "conflict", paths: conflicts.map((conflict) => conflict.path).filter(Boolean) } : { kind: "ready" };
  } catch (error) {
    return { kind: "error", error: memoryErrorOf(error) };
  }
}

/** How an undo ended: only `undone` wrote anything. */
export type UndoOutcome =
  | { kind: "undone" }
  | { kind: "conflict"; paths: string[] }
  | { kind: "refused"; detail: string }
  | { kind: "failed"; detail: string }
  | { kind: "error"; error: MemoryWriteError };

/** Asks the engine to undo the ChangeSet, by the author (`undoChangeSet`): one commit, only while nothing it wrote changed since. */
export async function undoBookChangeSet(book: BookEntry, branch: string, cs: EditorialChangeSet, language: string, now: Date = new Date()): Promise<UndoOutcome> {
  try {
    const result = await undoChangeSet(createBrowserBookStore(book, branch), cs, { now, by: "author", language });
    switch (result.status) {
      case "undone":
        return { kind: "undone" };
      case "conflict":
        return { kind: "conflict", paths: result.conflicts.map((conflict) => conflict.path).filter(Boolean) };
      case "refused":
        return { kind: "refused", detail: result.message };
      case "failed":
        return { kind: "failed", detail: result.message };
    }
  } catch (error) {
    return { kind: "error", error: memoryErrorOf(error) };
  }
}
