import {
  BIBLE_DECISIONS_FILE,
  IDEAS_ARCHIVE_FILE,
  IDEAS_JOURNAL_FILE,
  ideasAwaitingArchive,
  ideasMemoryCompactionChanges,
  isBookConflictError,
  isEditorialRunId,
  parseIdeasJournal,
  readBibleDecisions,
  readEditorialRun,
  readIdeasArchive,
  runStatePath,
  type BibleDecisions,
  type BookFileChange,
  type BookFileContent,
  type BookStore,
  type IdeasArchive,
  type IdeasJournal,
} from "narrarium-engine";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * The editorial memory of a book as the web app reaches it: the engine owns the memory (the journal of the ideas `bible/ideas.yml`, the archive
 * `editorial/memory/archive.yml`, how each is read, decided, reopened, compacted and forgotten); this module only reads the files from the local
 * working copy, says what cannot be read (never written over), and commits what the engine returns, expecting every file as it was read.
 */

/** A file of the memory as it was read: what a write expects to find. */
export interface MemoryFile {
  content: string;
  hash: string;
}

/** An editorial run a record came from, as far as its file says. */
export interface MemoryRunInfo {
  runId: string;
  /** What the run worked on (its scope), when its file can be read. */
  label?: string;
  createdAt?: string;
}

export interface EditorialMemorySnapshot {
  journalFile: MemoryFile | null;
  /** Why the journal cannot be read (the engine's words): nothing of it is shown, nothing is written to it. */
  journalProblem: string | null;
  /** The journal as it can be read: empty when it cannot. */
  journal: IdeasJournal;
  archiveFile: MemoryFile | null;
  /** What of the archive cannot be read: it is never written while there is any. */
  archiveProblems: string[];
  archive: IdeasArchive;
  /** The decisions of the Bible (for what the agents are told), or `null` when they cannot be read. */
  decisions: BibleDecisions | null;
  decisionsProblems: string[];
  runs: Record<string, MemoryRunInfo>;
  /** The decided ideas of consultations past retention that wait for the archive, when it was read. */
  awaitingArchive: number;
}

/** What went wrong with a write, for the interface to say in words. */
export type MemoryWriteError = { kind: "conflict" } | { kind: "working-copy" } | { kind: "failed"; detail: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The engine's refusal without the advice of a writer («nothing was written»): the view says that in its own words. */
function readingProblem(message: string): string {
  return message.replace(/:\s*correct it first, nothing was written\.?$/i, "").trim();
}

/**
 * Why the journal cannot be read, in the engine's words, or `null`. The engine reads the journal tolerantly (a file that is not YAML reads as an
 * empty journal), and refuses it only where it would write: the compaction is asked, on this text alone, whether it would refuse it.
 */
export function journalProblemOf(content: string | null | undefined): string | null {
  if (!content?.trim()) return null;
  try {
    ideasMemoryCompactionChanges({ journal: { content, hash: "" }, archive: null }, new Date());
    return null;
  } catch (error) {
    return readingProblem(messageOf(error));
  }
}

async function readFiles(store: BookStore, paths: string[]): Promise<Map<string, BookFileContent>> {
  if (!paths.length) return new Map();
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is BookFileContent => Boolean(file));
  return new Map(files.map((file) => [file.path, file]));
}

function fileOf(file: BookFileContent | undefined): MemoryFile | null {
  return file ? { content: file.content, hash: file.hash } : null;
}

/** The memory of the book as it is in the working copy now. Throws when the working copy cannot be read at all. */
export async function loadEditorialMemory(book: BookEntry, branch: string, now: Date = new Date()): Promise<EditorialMemorySnapshot> {
  const store = createBrowserBookStore(book, branch);
  const files = await readFiles(store, [IDEAS_JOURNAL_FILE, IDEAS_ARCHIVE_FILE, BIBLE_DECISIONS_FILE]);
  const journalFile = fileOf(files.get(IDEAS_JOURNAL_FILE));
  const archiveFile = fileOf(files.get(IDEAS_ARCHIVE_FILE));
  const journalProblem = journalProblemOf(journalFile?.content);
  const journal: IdeasJournal = journalProblem ? { entries: [] } : parseIdeasJournal(journalFile?.content);
  const archiveReading = readIdeasArchive(archiveFile?.content);
  const decisionsFile = files.get(BIBLE_DECISIONS_FILE);
  const decisionsReading = decisionsFile ? readBibleDecisions(decisionsFile.content) : null;
  const runIds = [...new Set(journal.entries.map((entry) => entry.run).filter((run): run is string => isEditorialRunId(run)))];
  const runFiles = await readFiles(store, runIds.map(runStatePath));
  const runs: Record<string, MemoryRunInfo> = {};
  for (const runId of runIds) {
    const path = runStatePath(runId);
    const file = runFiles.get(path);
    runs[runId] = { runId };
    if (!file) continue;
    try {
      const state = readEditorialRun(file.content, path);
      const scope = state.config?.scope;
      const label = (typeof scope?.label === "string" && scope.label.trim()) || (typeof scope?.ref === "string" ? scope.ref : "");
      runs[runId] = { runId, ...(label ? { label } : {}), ...(typeof state.config?.createdAt === "string" ? { createdAt: state.config.createdAt } : {}) };
    } catch {
      // A run whose file cannot be read is named by its id: the records it gave are still the memory's.
    }
  }
  return {
    journalFile,
    journalProblem,
    journal,
    archiveFile,
    archiveProblems: archiveReading.problems,
    archive: archiveReading.value,
    decisions: decisionsReading && !decisionsReading.problems.length ? decisionsReading.value : null,
    decisionsProblems: decisionsReading?.problems ?? [],
    runs,
    awaitingArchive: journalProblem ? 0 : ideasAwaitingArchive(journal, now),
  };
}

/** The kind of an error of the working copy or of the engine. */
export function memoryErrorOf(error: unknown): MemoryWriteError {
  if (isBookConflictError(error)) return { kind: "conflict" };
  if (error instanceof LocalWorkingCopyMissingError) return { kind: "working-copy" };
  return { kind: "failed", detail: messageOf(error) };
}

/** Commits what the engine returned, in one commit of the working copy: every change expects the file as it was read (a conflict writes nothing). */
export async function commitMemoryChanges(book: BookEntry, branch: string, changes: BookFileChange[], message: string): Promise<{ error?: MemoryWriteError }> {
  if (!changes.length) return {};
  try {
    await createBrowserBookStore(book, branch).commit(changes, message);
    return {};
  } catch (error) {
    return { error: memoryErrorOf(error) };
  }
}
