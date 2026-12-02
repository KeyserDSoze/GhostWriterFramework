import { useSyncExternalStore } from "react";
import {
  EditorialRunBusyError,
  createEditorialRun,
  driveEditorialRun,
  editorialRunIds,
  readEditorialRun,
  resumeEditorialRun,
  runStatePath,
  type EditorialEvent,
  type EditorialRunRequest,
  type EditorialRunState,
  type EditorialStep,
  type OutlineChapterEntry,
} from "narrarium-engine";
import { localDeviceId } from "@/account/deviceIdentity";
import { createBrowserAi } from "@/autopilot/browserAi";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import { loadEditorialRoom, type EditorialRoom, type EditorialRunEntry } from "@/editorial/runs";
import { chaptersOf } from "@/sandbox/alternatives";
import { alternativeStore, readByPath, sandboxActionError, type SandboxActionError } from "@/sandbox/store";
import { useSettingsStore } from "@/store/settingsStore";
import { accountTeamOf } from "@/team/teamFiles";
import type { BookEntry } from "@/types/settings";

/**
 * The editorial runs of an alternative. The autopilot drives runs only on the book's own store, so a run of an alternative is created in the
 * alternative's store (the engine's `createEditorialRun`) and driven here, in the page, with the engine's driver (`driveEditorialRun`) on that store:
 * everything it writes — its state, its versions, its memory, what it applies — goes into the alternative's overlay. Its calls go through the app's
 * client of the engine (`createBrowserAi`), counted on the book. A run is stopped with an `AbortController`: the engine then cancels it and keeps
 * nothing of the replies on their way. No Deep Research is lent to it: its reports would be written into the book.
 *
 * The drive outlives the view that started it (the author may leave the Studio and come back): it is kept here, by book, branch and alternative,
 * and a view follows it with `useAlternativeDrive`.
 */

/** What an editorial run of an alternative may be configured with: the room of the book, and the chapters and versions as the alternative has them. */
export interface AlternativeRoom {
  room: EditorialRoom;
  entries: OutlineChapterEntry[];
  chapters: EditorialWrittenChapter[];
  /** The runs of the alternative (their versions are what a comparison may take). */
  runs: EditorialRunEntry[];
}

export async function loadAlternativeRoom(book: BookEntry, branch: string, id: string, language?: string): Promise<AlternativeRoom> {
  const store = alternativeStore(book, branch, id, language);
  const [room, chapters, list] = await Promise.all([loadEditorialRoom(book, branch, language), chaptersOf(store), store.list()]);
  const ids = editorialRunIds(list.map((entry) => entry.path));
  const files = await readByPath(store, ids.map(runStatePath));
  const runs = ids.map((runId): EditorialRunEntry => {
    const path = runStatePath(runId);
    const file = files.get(path);
    if (!file) return { runId, path, problem: { kind: "missing" } };
    try {
      return { runId, path, state: readEditorialRun(file.content, path), hash: file.hash };
    } catch (error) {
      return { runId, path, problem: { kind: "unreadable", detail: error instanceof Error ? error.message : String(error) } };
    }
  });
  return { room, entries: chapters.entries, chapters: chapters.chapters, runs };
}

/** Creates a run in the alternative (one commit of its overlay); a request the engine refuses writes nothing and comes back with its problems. */
export async function createAlternativeRun(book: BookEntry, branch: string, id: string, request: EditorialRunRequest, language?: string): Promise<{ runId?: string; problems: string[]; error?: SandboxActionError }> {
  try {
    const created = await createEditorialRun({ store: alternativeStore(book, branch, id, language), now: () => new Date() }, request, { createdBy: "author", teamAccount: accountTeamOf(useSettingsStore.getState().settings) });
    if (!created.state) return { problems: created.problems };
    return { runId: created.state.config.runId, problems: [] };
  } catch (error) {
    return { problems: [], error: sandboxActionError(error) };
  }
}

/** One step of a run as its progress shows it. */
export interface DriveLine {
  step: EditorialStep;
  state: "working" | "done" | "failed" | "skipped";
  /** Why it failed or was skipped (the engine's words). */
  detail?: string;
}

/** A run driven in this page: where it is, its steps, and how it ended. */
export interface AlternativeDrive {
  key: string;
  sandboxId: string;
  runId: string;
  phase: "running" | "stopping" | "ended" | "failed";
  lines: DriveLine[];
  /** The state of the run as last committed. */
  state?: EditorialRunState;
  error?: SandboxActionError;
}

/** The steps a progress keeps (the latest). */
const LINES_KEPT = 80;
/** The Web Lock a tab holds while it drives a run of an alternative, followed by the book and the run. */
const RUN_LOCK_PREFIX = "narrarium:sandbox-run:";
const drives = new Map<string, AlternativeDrive>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();

function publish(key: string, drive: AlternativeDrive | null): void {
  if (drive) drives.set(key, drive);
  else drives.delete(key);
  for (const listener of [...listeners]) listener();
}

function update(key: string, change: (drive: AlternativeDrive) => AlternativeDrive): void {
  const drive = drives.get(key);
  if (drive) publish(key, change(drive));
}

function withEvent(lines: readonly DriveLine[], event: EditorialEvent): DriveLine[] {
  const set = (step: EditorialStep, line: DriveLine) => {
    const kept = lines.filter((entry) => entry.step.key !== step.key);
    return [...kept, line].slice(-LINES_KEPT);
  };
  switch (event.type) {
    case "step-started":
      return set(event.step, { step: event.step, state: "working" });
    case "step-finished": {
      const state = event.outcome.status === "done" ? "done" : event.outcome.status === "skipped" ? "skipped" : "failed";
      return set(event.step, { step: event.step, state, ...(state !== "done" && event.outcome.reason ? { detail: event.outcome.reason } : {}) });
    }
    case "step-skipped":
      return set(event.step, { step: event.step, state: "skipped", detail: event.reason });
    default:
      return [...lines];
  }
}

/**
 * Runs `drive` while this tab holds the Web Lock of the run, so that two tabs of this browser never drive one run (B63): a tab that finds the lock
 * held is refused at once (`EditorialRunBusyError`), not queued. The lock goes with the tab that holds it, so a reloaded page drives the run again
 * at once. A browser without Web Locks drives without it: the run's lease (another device) and the expected hashes still keep two drivers apart.
 */
async function whileDrivenHere<T>(bookId: string, runId: string, drive: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks || typeof locks.request !== "function") return drive();
  let granted = false;
  try {
    return await locks.request(`${RUN_LOCK_PREFIX}${bookId}:${runId}`, { ifAvailable: true }, async (lock) => {
      granted = true;
      if (!lock) throw new EditorialRunBusyError(runId, "another tab of this browser");
      return drive();
    });
  } catch (error) {
    // A lock manager that refused to lock (an opaque origin, say) is not a failure of the drive.
    if (granted) throw error;
    return drive();
  }
}

/** The key of the drive of an alternative: one run at a time in each. */
export function driveKey(book: Pick<BookEntry, "id">, branch: string, sandboxId: string): string {
  return `${book.id}\n${branch}\n${sandboxId}`;
}

/**
 * Drives a run of the alternative here until it stops (`resume`: a paused run is resumed first). A run already driven in this alternative is
 * returned as it is: one at a time.
 */
export function startAlternativeDrive(input: { book: BookEntry; branch: string; sandboxId: string; runId: string; language?: string; resume?: boolean }): AlternativeDrive {
  const key = driveKey(input.book, input.branch, input.sandboxId);
  const current = drives.get(key);
  if (current && (current.phase === "running" || current.phase === "stopping")) return current;
  const controller = new AbortController();
  controllers.set(key, controller);
  publish(key, { key, sandboxId: input.sandboxId, runId: input.runId, phase: "running", lines: [] });
  const ai = createBrowserAi({ usage: () => ({ bookId: input.book.id, bookName: input.book.name }) });
  const store = alternativeStore(input.book, input.branch, input.sandboxId, input.language);
  const now = () => new Date();
  void (async () => {
    try {
      const state = await whileDrivenHere(input.book.id, input.runId, async () => {
        if (input.resume) await resumeEditorialRun(store, input.runId, now());
        // The run's lease names this device, as the autopilot's runner does: a drive of another device is refused while it is fresh.
        return driveEditorialRun({
          store,
          ai: (request) => ai.complete({ ...request, signal: controller.signal }),
          now,
          signal: controller.signal,
          owner: localDeviceId(),
          onEvent: (event) => update(key, (drive) => ({ ...drive, lines: withEvent(drive.lines, event), ...(event.type === "run-stopped" || event.type === "run-created" ? { state: event.state } : {}) })),
        }, input.runId);
      });
      update(key, (drive) => ({ ...drive, phase: "ended", state }));
    } catch (error) {
      update(key, (drive) => ({ ...drive, phase: "failed", error: sandboxActionError(error) }));
    } finally {
      if (controllers.get(key) === controller) controllers.delete(key);
    }
  })();
  return drives.get(key)!;
}

/** Stops the run: its calls are aborted, and the engine cancels the run without keeping their replies. */
export function stopAlternativeDrive(key: string): void {
  const controller = controllers.get(key);
  if (!controller) return;
  update(key, (drive) => (drive.phase === "running" ? { ...drive, phase: "stopping" } : drive));
  controller.abort();
}

/** Forgets a drive that ended (its run stays in the alternative). */
export function dismissAlternativeDrive(key: string): void {
  const drive = drives.get(key);
  if (drive && (drive.phase === "ended" || drive.phase === "failed")) publish(key, null);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The run driven in this page for an alternative, followed as it goes (`null`: none). */
export function useAlternativeDrive(key: string): AlternativeDrive | null {
  return useSyncExternalStore(subscribe, () => drives.get(key) ?? null, () => null);
}
