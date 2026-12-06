import {
  EDITORIAL_FINAL_STATUSES,
  builtinAuditors,
  cancelEditorialRun,
  createEditorialRun,
  editorialRunIds,
  isBookConflictError,
  loadBookAuditors,
  loadTeamProfiles,
  mergeReaderPersonas,
  mergeTeamProfiles,
  parseReaderPersona,
  readBookSagaLink,
  readCandidateFile,
  readEditorialRun,
  resolveEditorialConfig,
  resumeEditorialRun,
  runStatePath,
  type AuditorProfile,
  type BookFileContent,
  type BookStore,
  type CandidateFile,
  type EditorialRunRequest,
  type EditorialRunState,
  type ReaderPersonaProfile,
  type TeamProfile,
} from "narrarium-engine";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { useSettingsStore } from "@/store/settingsStore";
import { accountTeamOf } from "@/team/teamFiles";
import type { BookEntry } from "@/types/settings";

/**
 * The editorial runs of a book as the web app reaches them: the engine owns the runs (their configuration, their state, their steps), the files are the
 * book's (`editorial/runs/<runId>/run.json` and one file per version), and the autopilot carries them out (`StartOptions.editorial`). This module only
 * adapts: it reads and writes through the local working copy and asks the runtime to start, and it says what went wrong as a kind the interface words.
 */

/** A run of the book as the list shows it: its state, or why its file cannot be read (a run is never hidden for that). */
export interface EditorialRunEntry {
  runId: string;
  path: string;
  state?: EditorialRunState;
  /** The hash of `run.json` as it was read. */
  hash?: string;
  problem?: { kind: "missing" } | { kind: "unreadable"; detail: string };
}

/** What went wrong with an action on a run, for the interface to say in words. */
export type EditorialActionError =
  | { kind: "conflict" }
  | { kind: "working-copy" }
  /** The operation was stopped by the author before a start answer arrived. Runs saved before that are still in the book. */
  | { kind: "cancelled" }
  /** The operation deadline elapsed; the server start answer is unknown, so the saved runs must be checked rather than started again blindly. */
  | { kind: "timeout" }
  /** The runtime refused to start (the autopilot is busy, another tab holds the book…): `detail` is the runtime's own description, in words. */
  | { kind: "refused"; detail: string }
  | { kind: "failed"; detail: string };

export interface StartedEditorialRun {
  /** The run, once it is written in the book (a refused start leaves it there, to be continued later). */
  runId?: string;
  state?: EditorialRunState;
  /** What the engine refused in the request: nothing was written. */
  problems: string[];
  error?: EditorialActionError;
}

/** The room a run may call on: the wildcards, the simulated readers and the auditors of the book (built-in ones under the book's files), and its saga. */
export interface EditorialRoom {
  /** The Provocateurs and the Guardians, as a run of the book reads them: built-in, the author's account, the book's (its old voices until they are moved). */
  team: TeamProfile[];
  readers: ReaderPersonaProfile[];
  /** Built-in (the Custodians among them), the book's `auditors/<slug>.md`, and its evaluation style as the editorial evaluation. */
  auditors: AuditorProfile[];
  /** `saga:<uid>` from `book.md`, when the book belongs to a saga. */
  saga?: string;
  /** What could not be read (the room is then the built-in one): technical details. */
  problems: string[];
}

/** A version of a run, read from its file, or why it cannot be. */
export interface EditorialVersionFile {
  file?: CandidateFile;
  problem?: string;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const EDITORIAL_START_DEADLINE_MS = 45_000;

function editorialStartDeadline(signal?: AbortSignal, timeoutMs = EDITORIAL_START_DEADLINE_MS): { signal: AbortSignal; timedOut: () => boolean; dispose: () => void } {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort(signal?.reason);
  const timer = setTimeout(() => { timedOut = true; controller.abort(new DOMException("The editorial start did not answer in time.", "TimeoutError")); }, timeoutMs);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  return { signal: controller.signal, timedOut: () => timedOut, dispose: () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); } };
}

/** The kind of an error of the working copy or of the engine: a conflict, a working copy that is not ready, or anything else with its message. */
export function editorialErrorOf(error: unknown): EditorialActionError {
  if (isBookConflictError(error)) return { kind: "conflict" };
  if (error instanceof LocalWorkingCopyMissingError) return { kind: "working-copy" };
  return { kind: "failed", detail: messageOf(error) };
}

async function readFiles(store: BookStore, paths: string[]): Promise<BookFileContent[]> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany(paths);
  const files = await Promise.all(paths.map((path) => store.read(path)));
  return files.filter((file): file is BookFileContent => Boolean(file));
}

export function isEditorialRunEnded(state: Pick<EditorialRunState, "status">): boolean {
  return EDITORIAL_FINAL_STATUSES.includes(state.status);
}

/**
 * The runs of the book, newest first (by the time they were created); a file that cannot be read is listed after them with its problem. Throws when the
 * working copy cannot be read at all.
 */
export async function loadEditorialRuns(book: BookEntry, branch: string): Promise<EditorialRunEntry[]> {
  const store = createBrowserBookStore(book, branch);
  const ids = editorialRunIds((await store.list()).map((entry) => entry.path));
  const files = new Map((await readFiles(store, ids.map(runStatePath))).map((file) => [file.path, file]));
  const entries = ids.map((runId): EditorialRunEntry => {
    const path = runStatePath(runId);
    const file = files.get(path);
    if (!file) return { runId, path, problem: { kind: "missing" } };
    try {
      return { runId, path, state: readEditorialRun(file.content, path), hash: file.hash };
    } catch (error) {
      return { runId, path, problem: { kind: "unreadable", detail: messageOf(error) } };
    }
  });
  const created = (entry: EditorialRunEntry) => (typeof entry.state?.config?.createdAt === "string" ? entry.state.config.createdAt : "");
  return entries.sort((left, right) => {
    if (Boolean(left.state) !== Boolean(right.state)) return left.state ? -1 : 1;
    return created(right).localeCompare(created(left)) || right.runId.localeCompare(left.runId);
  });
}

/** Asks the autopilot to carry out a run that is in the book (one phase per step, until the run is over). */
export async function continueEditorialRun(book: BookEntry, runId: string, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ error?: EditorialActionError }> {
  return continueEditorialRuns(book, [runId], options);
}

/** Asks the autopilot to carry out several runs that are in the book, one after the other in this order (each phase a step, each run until it is over). */
export async function continueEditorialRuns(book: BookEntry, runIds: readonly string[], options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ error?: EditorialActionError }> {
  let runtime: Awaited<ReturnType<typeof loadAutopilotRuntime>>;
  try {
    runtime = await loadAutopilotRuntime();
  } catch (error) {
    return { error: editorialErrorOf(error) };
  }
  const deadline = editorialStartDeadline(options.signal, options.timeoutMs);
  try {
    await runtime.assertEditorialStartReady(book.id, deadline.signal);
    await runtime.start(book.id, { editorial: { runs: [...runIds] } }, { signal: deadline.signal });
    return {};
  } catch (error) {
    if (deadline.timedOut()) return { error: { kind: "timeout" } };
    if (deadline.signal.aborted || options.signal?.aborted) return { error: { kind: "cancelled" } };
    return { error: { kind: "refused", detail: runtime.describeError(error) } };
  } finally {
    deadline.dispose();
  }
}

export interface StartedEditorialRuns {
  /** The runs, once they are written in the book, in the order they will be carried out (a refused start leaves them there, to be continued later). */
  runIds: string[];
  /** What the engine refused in a request: nothing was written. */
  problems: string[];
  error?: EditorialActionError;
}

/**
 * Creates one run for each request (all checked by the engine before the first is written) and asks the autopilot, once, to carry them out one after the other: «Redo the loop» of
 * several chapters. A start the autopilot refuses leaves the runs in the book, and the error says why.
 */
export async function startEditorialRuns(input: { book: BookEntry; branch: string; requests: readonly EditorialRunRequest[]; now?: () => Date; signal?: AbortSignal; timeoutMs?: number }): Promise<StartedEditorialRuns> {
  if (!input.requests.length) return { runIds: [], problems: [] };
  const now = input.now ?? (() => new Date());
  const problems = input.requests.flatMap((request) => resolveEditorialConfig({ request, runId: "run-preview0", now: now().toISOString(), createdBy: "author" }).problems);
  if (problems.length) return { runIds: [], problems: [...new Set(problems)] };
  const readiness = editorialStartDeadline(input.signal, input.timeoutMs);
  try {
    const runtime = await loadAutopilotRuntime();
    await runtime.assertEditorialStartReady(input.book.id, readiness.signal);
  } catch (error) {
    if (readiness.timedOut()) return { runIds: [], problems: [], error: { kind: "timeout" } };
    if (readiness.signal.aborted) return { runIds: [], problems: [], error: { kind: "cancelled" } };
    return { runIds: [], problems: [], error: editorialErrorOf(error) };
  } finally {
    readiness.dispose();
  }
  const store = createBrowserBookStore(input.book, input.branch);
  const runIds: string[] = [];
  for (const request of input.requests) {
    try {
      // The author's account profiles go with each run (recorded in it), so that what the launcher listed is what runs, here or on a personal server (B36).
      const created = await createEditorialRun({ store, now }, request, { createdBy: "author", teamAccount: accountTeamOf(useSettingsStore.getState().settings) });
      if (!created.state) return { runIds, problems: created.problems };
      runIds.push(created.state.config.runId);
    } catch (error) {
      return { runIds, problems: [], error: editorialErrorOf(error) };
    }
  }
  const started = await continueEditorialRuns(input.book, runIds, { signal: input.signal, timeoutMs: input.timeoutMs });
  return { runIds, problems: [], ...(started.error ? { error: started.error } : {}) };
}

/**
 * Creates the run in the book (one commit of the working copy, by the engine) and asks the autopilot to carry it out. A request the engine refuses writes
 * nothing and comes back with its problems; a start the autopilot refuses leaves the run in the book, and the error says why.
 */
export async function startEditorialRun(input: { book: BookEntry; branch: string; request: EditorialRunRequest; now?: () => Date; signal?: AbortSignal; timeoutMs?: number }): Promise<StartedEditorialRun> {
  const readiness = editorialStartDeadline(input.signal, input.timeoutMs);
  try {
    const runtime = await loadAutopilotRuntime();
    await runtime.assertEditorialStartReady(input.book.id, readiness.signal);
  } catch (error) {
    if (readiness.timedOut()) return { problems: [], error: { kind: "timeout" } };
    if (readiness.signal.aborted) return { problems: [], error: { kind: "cancelled" } };
    return { problems: [], error: editorialErrorOf(error) };
  } finally {
    readiness.dispose();
  }
  const store = createBrowserBookStore(input.book, input.branch);
  let created: Awaited<ReturnType<typeof createEditorialRun>>;
  try {
    // The author's account profiles go with the run (recorded in it), so that what the launcher listed is what runs, here or on a personal server (B36).
    created = await createEditorialRun({ store, now: input.now ?? (() => new Date()) }, input.request, { createdBy: "author", teamAccount: accountTeamOf(useSettingsStore.getState().settings) });
  } catch (error) {
    return { problems: [], error: editorialErrorOf(error) };
  }
  if (!created.state) return { problems: created.problems };
  const runId = created.state.config.runId;
  const started = await continueEditorialRuns(input.book, [runId], { signal: input.signal, timeoutMs: input.timeoutMs });
  return { runId, state: created.state, problems: [], ...(started.error ? { error: started.error } : {}) };
}

/**
 * Cancels a run that has not ended. Through the runtime: when this tab's autopilot carries the run out now its calls on their way are aborted at once and nothing of
 * them is saved (D13, B63); otherwise the engine writes the cancellation, expecting the state it read (a run that moved on meanwhile is a conflict).
 */
export async function cancelRun(book: BookEntry, branch: string, runId: string, now: Date = new Date()): Promise<{ state?: EditorialRunState | null; error?: EditorialActionError }> {
  try {
    // Only an autopilot of this tab can stop its calls at once: any other run reads the cancellation in the book at its next step.
    const runtime = await loadAutopilotRuntime().catch(() => null);
    if (runtime?.isRunningHere?.(book.id)) return { state: await runtime.cancelEditorialRun(book.id, runId) };
    return { state: await cancelEditorialRun(createBrowserBookStore(book, branch), runId, now) };
  } catch (error) {
    return { error: editorialErrorOf(error) };
  }
}

/** Resumes a paused run, or one that waits for an agent that could not be reached, then asks the autopilot to go on with it. A refused start leaves it resumed, to be continued later. */
export async function resumeRun(book: BookEntry, branch: string, runId: string, now: Date = new Date(), control: { signal?: AbortSignal } = {}): Promise<{ state?: EditorialRunState | null; error?: EditorialActionError }> {
  let state: EditorialRunState | null;
  try {
    state = await resumeEditorialRun(createBrowserBookStore(book, branch), runId, now);
  } catch (error) {
    return { error: editorialErrorOf(error) };
  }
  const started = await continueEditorialRun(book, runId, control);
  return { state, ...(started.error ? { error: started.error } : {}) };
}

/** The versions of a run (the base included), by candidate id; a file that is missing or cannot be read comes with its problem. */
export async function loadRunVersions(book: BookEntry, branch: string, state: EditorialRunState): Promise<Record<string, EditorialVersionFile>> {
  const candidates = Array.isArray(state.candidates) ? state.candidates : [];
  const files = new Map((await readFiles(createBrowserBookStore(book, branch), candidates.map((candidate) => candidate.path))).map((file) => [file.path, file]));
  const versions: Record<string, EditorialVersionFile> = {};
  for (const candidate of candidates) {
    const file = files.get(candidate.path);
    if (!file) {
      versions[candidate.id] = { problem: `${candidate.path} is missing` };
      continue;
    }
    try {
      versions[candidate.id] = { file: readCandidateFile(file.content, file.path) };
    } catch (error) {
      versions[candidate.id] = { problem: messageOf(error) };
    }
  }
  return versions;
}

/**
 * The room of the book, as the engine merges it for a run: the Provocateurs and the Guardians (built-in, the account's, the book's `provocateurs/` and
 * `guardians/`, its old `wildcards/` until they are moved), the built-in readers under its
 * `personas/*.md`, the auditors (`loadBookAuditors`), and the saga of `book.md`. It never throws: what cannot be read leaves the built-in room, and says why.
 */
export async function loadEditorialRoom(book: BookEntry, branch: string, language?: string): Promise<EditorialRoom> {
  try {
    const store = createBrowserBookStore(book, branch);
    const paths = (await store.list()).map((entry) => entry.path);
    const personaPaths = paths.filter((path) => /^personas\/[^/]+\.md$/.test(path)).sort();
    const files = await readFiles(store, [...personaPaths, "book.md"]);
    const byPath = new Map(files.map((file) => [file.path, file.content]));
    const { team } = await loadTeamProfiles(store, { ...(language ? { language } : {}), account: accountTeamOf(useSettingsStore.getState().settings), paths });
    const readers = mergeReaderPersonas(language, personaPaths.filter((path) => byPath.has(path)).map((path) => parseReaderPersona(path.slice("personas/".length, -3), byPath.get(path) ?? "")));
    const saga = readBookSagaLink(byPath.get("book.md")).value.saga;
    const auditors = await loadBookAuditors(store, language ?? "en");
    return { team, readers, auditors, ...(saga ? { saga } : {}), problems: [] };
  } catch (error) {
    return { team: mergeTeamProfiles(language), readers: mergeReaderPersonas(language, []), auditors: builtinAuditors(language), problems: [messageOf(error)] };
  }
}
