import {
  NARRATIVE_THREADS_FILE,
  applyGraphDelta,
  isBookConflictError,
  migrateThreadsFile,
  readNarrativeThreads,
  readRef,
  resolveGraphRef,
  serializeNarrativeThreads,
  threadPointProblems,
  type BookStore,
  type EditorialMode,
  type EditorialPresetId,
  type GraphCheckFinding,
  type GraphDelta,
  type GraphSources,
  type NarrativeThreadPoint,
  type NarrativeThreads,
  type ThreadsMigrationReport,
} from "narrarium-engine";
import { chapterPlace, placeOf, type NetworkData, type NetworkFile, type Translate } from "@/network/networkModel";

/**
 * What the Network writes, always through the engine and always expecting the file as it was read: the upgrade of `bible/threads.md` to the multi-point
 * format (`migrateThreadsFile`), the points of a thread (`serializeNarrativeThreads`), an intentional exception (`applyGraphDelta`). A file changed since
 * it was read is a conflict: nothing is written, and the author reads the book again.
 */

export type NetworkWriteOutcome =
  | { kind: "done" }
  | { kind: "unchanged" }
  | { kind: "conflict" }
  | { kind: "refused"; problems: string[] }
  | { kind: "failed"; message: string };

function outcomeOf(error: unknown): NetworkWriteOutcome {
  if (isBookConflictError(error)) return { kind: "conflict" };
  if (error instanceof Error && error.name === "GraphDeltaError") {
    const problems = (error as Error & { problems?: unknown }).problems;
    return { kind: "refused", problems: Array.isArray(problems) ? problems.map(String) : [error.message] };
  }
  if (error instanceof Error && (error.name === "FrontmatterError" || error instanceof RangeError)) return { kind: "refused", problems: [error.message] };
  return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
}

/** Whether the threads file is in the old format (or was rewritten by an older version): the upgrade is offered. */
export function threadsNeedUpgrade(data: Pick<NetworkData, "sources" | "threadsFile">): boolean {
  const threads = data.sources.threads;
  return Boolean(data.threadsFile) && threads.value.threads.length > 0 && (threads.value.schemaVersion < 2 || threads.downgraded.length > 0);
}

// ─── The upgrade ────────────────────────────────────────────────────────────

export type ThreadsUpgradePreview = { kind: "ready"; content: string; report: ThreadsMigrationReport } | { kind: "refused"; problem: string };

/** What the upgrade would write, and its report: nothing is written yet. */
export function previewThreadsUpgrade(file: NetworkFile): ThreadsUpgradePreview {
  try {
    const { content, report } = migrateThreadsFile(file.content);
    return { kind: "ready", content, report };
  } catch (error) {
    return { kind: "refused", problem: error instanceof Error ? error.message : String(error) };
  }
}

/** Writes the upgraded file, expecting the file the preview was made from. */
export async function commitThreadsUpgrade(store: BookStore, file: NetworkFile, preview: Extract<ThreadsUpgradePreview, { kind: "ready" }>): Promise<NetworkWriteOutcome> {
  if (!preview.report.changed) return { kind: "unchanged" };
  try {
    await store.commit([{ path: NARRATIVE_THREADS_FILE, content: preview.content, expectedHash: file.hash }], "Network: upgrade the threads to the multi-point format");
    return { kind: "done" };
  } catch (error) {
    return outcomeOf(error);
  }
}

// ─── The points of a thread ─────────────────────────────────────────────────

export type EditableThreads = { kind: "ok"; value: NarrativeThreads } | { kind: "old-format" } | { kind: "problems"; problems: string[] };

/** The threads as the editor may change them: a file of version 2 that the engine reads without a problem. */
export function editableThreads(file: NetworkFile | null): EditableThreads {
  const reading = readNarrativeThreads(file?.content ?? null);
  if (reading.value.schemaVersion < 2) return { kind: "old-format" };
  if (reading.problems.length) return { kind: "problems", problems: reading.problems };
  return { kind: "ok", value: reading.value };
}

/** The number of the chapter a target names, for the mirrors older versions read. */
function chapterNumberOf(sources: GraphSources): (target: string) => number | undefined {
  return (target) => {
    const resolution = resolveGraphRef(sources, target);
    return (resolution.status === "resolved" || resolution.status === "legacy") && resolution.chapter ? resolution.chapter.number : undefined;
  };
}

/** What the engine would say of these points as they would be written (an empty list: they are valid). */
export function threadPointsProblems(threadId: string, points: readonly NarrativeThreadPoint[]): string[] {
  return points.flatMap((point) => threadPointProblems(point, threadId));
}

/** Writes the points of one thread, keeping everything else of the file, expecting the file as it was read. */
export async function saveThreadPoints(store: BookStore, file: NetworkFile, sources: GraphSources, threadId: string, points: readonly NarrativeThreadPoint[]): Promise<NetworkWriteOutcome> {
  const editable = editableThreads(file);
  if (editable.kind === "old-format") return { kind: "refused", problems: ["bible/threads.md is in the old format"] };
  if (editable.kind === "problems") return { kind: "refused", problems: editable.problems };
  if (!editable.value.threads.some((thread) => thread.id === threadId)) return { kind: "refused", problems: [`the thread ${threadId} is not in bible/threads.md`] };
  const problems = threadPointsProblems(threadId, points);
  if (problems.length) return { kind: "refused", problems };
  try {
    const threads = editable.value.threads.map((thread) => (thread.id === threadId ? { ...thread, points: [...points] } : thread));
    const content = serializeNarrativeThreads({ threads, notes: editable.value.notes }, file.content, { chapterNumber: chapterNumberOf(sources) });
    if (content === file.content) return { kind: "unchanged" };
    await store.commit([{ path: NARRATIVE_THREADS_FILE, content, expectedHash: file.hash }], `Network: the points of the thread ${threadId}`);
    return { kind: "done" };
  } catch (error) {
    return outcomeOf(error);
  }
}

// ─── Intentional exceptions ─────────────────────────────────────────────────

function pointIdOf(ref: string | undefined): string | undefined {
  const segments = ref ? readRef(ref).ref?.segments : undefined;
  return segments?.[0]?.kind === "thread" && segments[1]?.kind === "point" ? segments[1].id : undefined;
}

function threadIdOf(ref: string | undefined): string | undefined {
  const segments = ref ? readRef(ref).ref?.segments : undefined;
  return segments?.length === 1 && segments[0].kind === "thread" ? segments[0].id : undefined;
}

/**
 * The change that records a finding as the author's intention, with its reason: a payoff before its setup, or a payoff before the secret's reveal, is
 * an intentional point; a thread with no payoff in this book is left open on purpose. The other findings have no exception to record (`null`).
 */
export function intentionalDelta(finding: Pick<GraphCheckFinding, "code" | "refs" | "intentional">, reason: string): GraphDelta | null {
  const text = reason.trim();
  if (!text || finding.intentional) return null;
  switch (finding.code) {
    case "payoff_before_setup":
    case "reveal_before_threshold": {
      const point = pointIdOf(finding.refs[1]);
      return point ? { updatePoints: [{ id: point, patch: { intentional: { reason: text } } }] } : null;
    }
    case "missing_payoff": {
      const thread = threadIdOf(finding.refs[0]);
      return thread ? { updateThreads: [{ id: thread, patch: { intentionalOpen: { reason: text } } }] } : null;
    }
    default:
      return null;
  }
}

/** Whether a finding can be recorded as intentional. */
export function canMarkIntentional(finding: Pick<GraphCheckFinding, "code" | "refs" | "intentional">): boolean {
  return intentionalDelta(finding, "intentional") !== null;
}

/** Records a finding as intentional, expecting the threads file as it was read. */
export async function markIntentional(store: BookStore, file: NetworkFile, finding: GraphCheckFinding, reason: string, now: Date = new Date()): Promise<NetworkWriteOutcome> {
  const delta = intentionalDelta(finding, reason);
  if (!delta) return { kind: "refused", problems: ["this finding has no exception to record"] };
  try {
    const changes = applyGraphDelta({ threads: file }, delta, now);
    if (!changes.length) return { kind: "unchanged" };
    await store.commit(changes, `Network: ${finding.code} is intentional`);
    return { kind: "done" };
  } catch (error) {
    return outcomeOf(error);
  }
}

// ─── A loop on an issue ─────────────────────────────────────────────────────

/** What the editorial runs are asked to work on, from an issue of the network. */
export interface NetworkLoopTarget {
  /** `loop`: work on the issue; `solution`: propose a solution to it. */
  intent: "loop" | "solution";
  /** The preset and the mode the run is suggested with. */
  preset: EditorialPresetId;
  mode: EditorialMode;
  /** What the run works on: the chapter, when the issue is in one chapter only, else the book. */
  scope: { kind: "book" | "chapter"; ref: string; chapter?: number; label: string };
  /** The objective to start from, in the language given: what the issue says and what is asked. */
  objective: string;
  /** The issue as the engine's checks gave it. */
  finding: GraphCheckFinding;
  /** The chapters the issue is in, in reading order. */
  chapters: number[];
}

/** The chapters an issue is in: its points and places, never the threads or the canon it names. */
export function findingChapters(data: NetworkData, finding: Pick<GraphCheckFinding, "refs">): number[] {
  const chapters = new Set<number>();
  for (const ref of finding.refs) {
    const edge = data.graph.edges.find((entry) => entry.id === ref && entry.role);
    const target = edge ? edge.target : ref;
    const place = placeOf(data, target);
    if (place) {
      chapters.add(place.chapter.number);
      continue;
    }
    const resolution = resolveGraphRef(data.sources, target);
    if ((resolution.status === "resolved" || resolution.status === "legacy") && resolution.chapter && readRef(target).ref?.segments[0]?.kind === "chapter") chapters.add(resolution.chapter.number);
  }
  return [...chapters].sort((left, right) => left - right);
}

/** The request of a loop (or of a solution) on an issue, in the language `t` is bound to. */
export function loopTarget(data: NetworkData, finding: GraphCheckFinding, intent: "loop" | "solution", message: string, t: Translate): NetworkLoopTarget {
  const chapters = findingChapters(data, finding);
  const row = chapters.length === 1 ? data.chapterByNumber.get(chapters[0]) : undefined;
  const scope = row ? { kind: "chapter" as const, ref: row.ref, chapter: row.number, label: chapterPlace(t, row) } : { kind: "book" as const, ref: "book:self", label: t("network.issues.bookScope") };
  return {
    intent,
    preset: intent === "solution" ? "finding-resolution" : row ? "chapter-design" : "book-review",
    mode: intent === "solution" ? "resolve" : "review",
    scope,
    objective: t(intent === "solution" ? "network.issues.objectiveSolution" : "network.issues.objectiveLoop", { message }),
    finding,
    chapters,
  };
}
