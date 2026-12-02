import {
  NARRATIVE_THREADS_FILE,
  applyGraphDelta,
  isBookConflictError,
  migrateLegacyThreadsFile,
  narrativeThreadProblems,
  needsThreadsMigration,
  newNarrativeThread,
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
  type NarrativeThread,
  type NarrativeThreadKind,
  type NarrativeThreadPoint,
  type NarrativeThreadPriority,
  type NarrativeThreadStatus,
  type NarrativeThreads,
  type ThreadsMigrationReport,
} from "narrarium-engine";
import { chapterPlace, placeOf, type NetworkData, type NetworkFile, type Translate } from "@/network/networkModel";

/**
 * What the Network writes, always through the engine and always expecting the file as it was read: a new thread (`applyGraphDelta`), a thread with its
 * points (`serializeNarrativeThreads`), an intentional exception (`applyGraphDelta`), and the conversion of a threads file of the old format
 * (`migrateLegacyThreadsFile`, only when the author confirms it). `bible/threads.md` is written only in the multi-point format, and a file the engine
 * cannot read whole (one in another format included) is never written over. A file changed since it was read is a conflict: nothing is written, and the
 * author reads the book again.
 */

export type NetworkWriteOutcome =
  | { kind: "done" }
  | { kind: "unchanged" }
  | { kind: "conflict" }
  | { kind: "refused"; problems: string[] }
  | { kind: "failed"; message: string };

/** A write that did not happen, and why. */
export type NetworkWriteFailure = Extract<NetworkWriteOutcome, { kind: "conflict" | "refused" | "failed" }>;

function outcomeOf(error: unknown): NetworkWriteFailure {
  if (isBookConflictError(error)) return { kind: "conflict" };
  if (error instanceof Error && error.name === "GraphDeltaError") {
    const problems = (error as Error & { problems?: unknown }).problems;
    return { kind: "refused", problems: Array.isArray(problems) ? problems.map(String) : [error.message] };
  }
  if (error instanceof Error && (error.name === "FrontmatterError" || error instanceof RangeError)) return { kind: "refused", problems: [error.message] };
  return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
}

// ─── The conversion of the old format ───────────────────────────────────────

/** Whether the threads file is in the old format (one setup and one payoff for each thread): its conversion is offered. */
export function threadsNeedUpgrade(data: Pick<NetworkData, "threadsFile">): boolean {
  return needsThreadsMigration(data.threadsFile?.content);
}

export type ThreadsUpgradePreview = { kind: "ready"; content: string; report: ThreadsMigrationReport } | { kind: "refused"; report: ThreadsMigrationReport };

/** What the conversion would write, and its report, naming the chapters by their stable ids where the book has them: nothing is written yet. */
export function previewThreadsUpgrade(file: NetworkFile, sources?: GraphSources): ThreadsUpgradePreview {
  const { content, report } = migrateLegacyThreadsFile(file.content, sources ? { sources } : {});
  return content !== undefined && report.outcome === "migrated" ? { kind: "ready", content, report } : { kind: "refused", report };
}

/** Writes the converted file in one commit, expecting the file the preview was made from. */
export async function commitThreadsUpgrade(store: BookStore, file: NetworkFile, preview: Extract<ThreadsUpgradePreview, { kind: "ready" }>): Promise<NetworkWriteOutcome> {
  if (preview.content === file.content) return { kind: "unchanged" };
  try {
    await store.commit([{ path: NARRATIVE_THREADS_FILE, content: preview.content, expectedHash: file.hash }], "Network: convert the threads to the multi-point format");
    return { kind: "done" };
  } catch (error) {
    return outcomeOf(error);
  }
}

// ─── The threads ────────────────────────────────────────────────────────────

export type EditableThreads = { kind: "ok"; value: NarrativeThreads } | { kind: "problems"; problems: string[] };

/** The threads as the Bible and the editor may change them: a file the engine reads whole (or no file yet), else what it says of the file. */
export function editableThreads(file: NetworkFile | null): EditableThreads {
  const reading = readNarrativeThreads(file?.content ?? null);
  return reading.problems.length ? { kind: "problems", problems: reading.problems } : { kind: "ok", value: reading.value };
}

/** What the author sets of a thread itself, apart from its points. */
export interface ThreadFields {
  title: string;
  kind: NarrativeThreadKind;
  priority: NarrativeThreadPriority;
  status: NarrativeThreadStatus;
  /** What the thread is about; empty: it says nothing. */
  description: string;
}

/** A new thread written, with the id the engine gave it, or why it was not. */
export type ThreadAddOutcome = { kind: "added"; id: string } | NetworkWriteFailure;

/** Adds an open thread with no point yet (the next free id), expecting the threads file as it was read (`null`: the book has none, and it is made). */
export async function addThread(store: BookStore, file: NetworkFile | null, fields: Pick<ThreadFields, "title" | "kind" | "priority">, now: Date = new Date()): Promise<ThreadAddOutcome> {
  const editable = editableThreads(file);
  if (editable.kind === "problems") return { kind: "refused", problems: editable.problems };
  const thread = newNarrativeThread({ title: fields.title, kind: fields.kind, priority: fields.priority }, editable.value.threads);
  try {
    await store.commit(applyGraphDelta({ threads: file }, { addThreads: [thread] }, now), `Network: the thread ${thread.id}`);
    return { kind: "added", id: thread.id };
  } catch (error) {
    return outcomeOf(error);
  }
}

/** What the engine would say of these points as they would be written (an empty list: they are valid). */
export function threadPointsProblems(threadId: string, points: readonly NarrativeThreadPoint[]): string[] {
  return points.flatMap((point) => threadPointProblems(point, threadId));
}

/** Writes a thread's own fields and its points, keeping everything else of the file (and of the thread), expecting the file as it was read. */
export async function saveThread(store: BookStore, file: NetworkFile, threadId: string, fields: ThreadFields, points: readonly NarrativeThreadPoint[]): Promise<NetworkWriteOutcome> {
  const editable = editableThreads(file);
  if (editable.kind === "problems") return { kind: "refused", problems: editable.problems };
  const current = editable.value.threads.find((thread) => thread.id === threadId);
  if (!current) return { kind: "refused", problems: [`the thread ${threadId} is not in ${NARRATIVE_THREADS_FILE}`] };
  const thread: NarrativeThread = { ...current, title: fields.title.trim(), kind: fields.kind, priority: fields.priority, status: fields.status, points: [...points] };
  const description = fields.description.trim();
  if (description) thread.description = description;
  else delete thread.description;
  const problems = [...narrativeThreadProblems({ ...thread, points: [] }), ...threadPointsProblems(threadId, points)];
  if (problems.length) return { kind: "refused", problems };
  try {
    const threads = editable.value.threads.map((entry) => (entry.id === threadId ? thread : entry));
    const content = serializeNarrativeThreads({ threads, notes: editable.value.notes }, file.content);
    if (content === file.content) return { kind: "unchanged" };
    await store.commit([{ path: NARRATIVE_THREADS_FILE, content, expectedHash: file.hash }], `Network: the thread ${threadId}`);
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
