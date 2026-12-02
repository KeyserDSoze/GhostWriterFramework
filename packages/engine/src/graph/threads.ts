import { chapterNumberFromSlug } from "../book/paths.js";
import { FrontmatterError, parseMarkdown } from "../markdown/frontmatter.js";
import { chapterKey, newUid, readRef, sceneKey, type RefKind } from "../refs/refs.js";
import {
  NARRATIVE_DESIGN_STATUSES,
  NARRATIVE_ITEMS_MAX,
  NARRATIVE_POINTS_MAX,
  NARRATIVE_PROSE_STATUSES,
  type NarrativeDesignStatus,
  type NarrativeEvidence,
  type NarrativeProseStatus,
  type NarrativeTexts,
} from "./model.js";
import {
  FieldReader,
  describe,
  evidenceMapping,
  isMapping,
  isRefId,
  nextSequentialId,
  quoteInText,
  readEvidence,
  readListFile,
  readReason,
  renderBibleFile,
  scalarText,
  textFor,
  withExtra,
  type RawMapping,
} from "./shared.js";

/**
 * The threads of a book (`bible/threads.md`, in the multi-point format, `schema_version: 2`): mysteries, promises, subplots, setups, motifs, relationships,
 * questions and dangers, each with any number of points (setups, clues, red herrings, callbacks, partial payoffs, payoffs, consequences…) on chapters and
 * scenes of this book or of another book of the saga. One point is one record: a point that serves several threads names the others (`threads`), it is
 * never copied.
 *
 * The design of a point (proposed, approved, abandoned, obsolete) and its prose (not written, implemented, to verify, verified, stale) are two separate
 * statuses; `verified` needs evidence, and evidence is only ever a quote taken from the text.
 *
 * ```yaml
 * schema_version: 2
 * threads:
 *   - id: t-001
 *     title: The father's fate
 *     kind: mystery
 *     priority: essential
 *     status: active
 *     secret_ref: secret:father-alive
 *     points:
 *       - { id: p-…, role: setup, target: chapter:ch-…, design_status: approved, prose_status: not_written, instruction: … }
 * ```
 *
 * It is the only format read. A missing file is a file without threads; a file that does not say `schema_version: 2` is refused with a problem that says
 * so: none of its threads is read, and it is never written over. A file of the old format (one `setup` and one `payoff` for each thread, no
 * `schema_version`) is converted only when the author asks for it (`migrateLegacyThreadsFile` of `./threads-migration.ts`), and the problem says how.
 */

export const NARRATIVE_THREADS_FILE = "bible/threads.md";
export const NARRATIVE_THREADS_SCHEMA_VERSION = 2;

/** What a thread is: a mystery, a promise, a subplot, a setup, a motif, a relationship, a question, a danger. */
export type NarrativeThreadKind = "mystery" | "promise" | "subplot" | "setup" | "motif" | "relationship" | "question" | "danger" | "other";
/** How much a thread matters to the book. */
export type NarrativeThreadPriority = "essential" | "important" | "minor";
/** Where a thread stands: open, under way, resolved, given up, or deferred (to a later book, with a reason). */
export type NarrativeThreadStatus = "open" | "active" | "resolved" | "dropped" | "deferred";
/** How a thread ended (or is meant to): paid as promised, turned upside down, moved on, left open on purpose, given up. */
export type NarrativeThreadOutcome = "satisfied" | "subverted" | "deferred" | "open_intentional" | "abandoned";
/** What a point does for its thread. */
export type ThreadPointRole =
  | "setup"
  | "foreshadowing"
  | "clue"
  | "red_herring"
  | "callback"
  | "reminder"
  | "partial_payoff"
  | "payoff"
  | "reveal"
  | "consequence"
  | "cause"
  | "motivation"
  | "dependency"
  | "contrast"
  | "parallel"
  | "theme"
  | "emotional_beat"
  | "promise"
  | "relationship";

export const NARRATIVE_THREAD_KINDS: readonly NarrativeThreadKind[] = Object.freeze(["mystery", "promise", "subplot", "setup", "motif", "relationship", "question", "danger", "other"]);
export const NARRATIVE_THREAD_PRIORITIES: readonly NarrativeThreadPriority[] = Object.freeze(["essential", "important", "minor"]);
export const NARRATIVE_THREAD_STATUSES: readonly NarrativeThreadStatus[] = Object.freeze(["open", "active", "resolved", "dropped", "deferred"]);
export const NARRATIVE_THREAD_OUTCOMES: readonly NarrativeThreadOutcome[] = Object.freeze(["satisfied", "subverted", "deferred", "open_intentional", "abandoned"]);
export const THREAD_POINT_ROLES: readonly ThreadPointRole[] = Object.freeze([
  "setup", "foreshadowing", "clue", "red_herring", "callback", "reminder", "partial_payoff", "payoff", "reveal", "consequence", "cause", "motivation", "dependency",
  "contrast", "parallel", "theme", "emotional_beat", "promise", "relationship",
]);
/** The roles that plant a thread: a payoff before all of them is a finding. */
export const SETUP_POINT_ROLES: readonly ThreadPointRole[] = Object.freeze(["setup", "promise", "foreshadowing", "clue"]);
/** The roles that pay a thread off (a partial payoff does not close it). */
export const PAYOFF_POINT_ROLES: readonly ThreadPointRole[] = Object.freeze(["payoff", "reveal"]);

/** An intentional exception to a check, and why. */
export interface NarrativeIntentional {
  reason: string;
  extra?: Record<string, unknown>;
}

/** A point of a thread: one record, on a chapter or a scene, for every thread it belongs to. */
export interface NarrativeThreadPoint {
  /** A stable id (`p-…`, `newUid("point")`). */
  id: string;
  role: ThreadPointRole;
  /** Where it happens: `chapter:<uid|number>`, `chapter:…/scene:…`, or `book:<uid>/chapter:…` in another book of the saga. */
  target: string;
  /** The other threads this same point belongs to, by id. */
  threads: string[];
  order?: number;
  designStatus: NarrativeDesignStatus;
  proseStatus: NarrativeProseStatus;
  /** What the point asks the prose to do. */
  instruction: string;
  evidence?: NarrativeEvidence;
  /** An intentional exception to a check (a payoff before its setup in a cold open). */
  intentional?: NarrativeIntentional;
  note?: string;
  extra?: Record<string, unknown>;
}

/** Where a thread is meant to close: possibly in a later book of the saga. */
export interface NarrativeExpectedResolution {
  book?: string;
  chapter?: string;
  extra?: Record<string, unknown>;
}

/** A thread left open on purpose: why, who decided, when. */
export interface NarrativeIntentionalOpen {
  reason: string;
  by: string;
  at: string;
  extra?: Record<string, unknown>;
}

/** A thread of `bible/threads.md`. */
export interface NarrativeThread {
  /** `t-001`, `t-002`… */
  id: string;
  title: string;
  kind: NarrativeThreadKind;
  priority: NarrativeThreadPriority;
  status: NarrativeThreadStatus;
  description?: string;
  /** The secret the thread is about (`secret:<slug>`): its reveal is the threshold of the thread's payoffs. */
  secretRef?: string;
  characterRefs: string[];
  relatedThreads: string[];
  decisionRefs: string[];
  expectedResolution?: NarrativeExpectedResolution;
  outcome?: NarrativeThreadOutcome;
  outcomeReason?: string;
  intentionalOpen?: NarrativeIntentionalOpen;
  /** The book tells this thread out of order: the order of its setups and payoffs is not checked. */
  nonLinear?: boolean;
  points: NarrativeThreadPoint[];
  /** Keys this version does not know, kept and written back. */
  extra?: Record<string, unknown>;
}

/** The threads of the file, and its free notes. */
export interface NarrativeThreads {
  threads: NarrativeThread[];
  /** The free notes of the file (its body). */
  notes: string;
}

/** What `readNarrativeThreads` gives. */
export interface NarrativeThreadsReading {
  value: NarrativeThreads;
  /** What could not be read, in English. */
  problems: string[];
}

const THREAD_KEYS: ReadonlySet<string> = new Set([
  "id", "title", "kind", "priority", "status", "description", "secret_ref", "character_refs", "related_threads", "decision_refs", "expected_resolution", "outcome",
  "outcome_reason", "intentional_open", "non_linear", "points",
]);
const POINT_KEYS: ReadonlySet<string> = new Set(["id", "role", "target", "threads", "order", "design_status", "prose_status", "instruction", "evidence", "intentional", "note"]);
const TARGET_KINDS: readonly RefKind[] = ["chapter", "scene", "book"];

/** Whether a point counts in the design: proposed or approved, not abandoned nor obsolete. */
export function isActiveNarrativePoint(point: Pick<NarrativeThreadPoint, "designStatus">): boolean {
  return point.designStatus === "approved" || point.designStatus === "proposed";
}

// ─── Reading ────────────────────────────────────────────────────────────────

/**
 * What a `bible/threads.md` is: missing (or empty), in the multi-point format, in the old format (no `schema_version`, or 1: `migrateLegacyThreadsFile`
 * converts it when the author asks), in a format this version does not know, or a file whose frontmatter cannot be read.
 */
export type ThreadsFileFormat = "missing" | "multi-point" | "legacy" | "unknown" | "unreadable";

function formatOfVersion(value: unknown): Exclude<ThreadsFileFormat, "missing" | "unreadable"> {
  if (value === undefined || value === null || value === "") return "legacy";
  const version = typeof value === "number" ? value : Number(scalarText(value) || Number.NaN);
  if (version === NARRATIVE_THREADS_SCHEMA_VERSION) return "multi-point";
  return version === 1 ? "legacy" : "unknown";
}

/** The format of a `bible/threads.md` as it is (`ThreadsFileFormat`), without reading its threads. */
export function threadsFileFormat(content: string | null | undefined): ThreadsFileFormat {
  if (!content?.trim()) return "missing";
  const document = parseMarkdown(content);
  return document.error ? "unreadable" : formatOfVersion(document.frontmatter.schema_version);
}

/** Why a file is in no format this version reads, from its `schema_version`, and whether it can be converted; `undefined` when it says the multi-point format. */
function formatProblem(value: unknown): string | undefined {
  const format = formatOfVersion(value);
  if (format === "multi-point") return undefined;
  const says = value === undefined || value === null || value === "" ? "it says no schema_version" : `its schema_version is ${describe(value)}`;
  const refused = `${NARRATIVE_THREADS_FILE} is not in the multi-point format (schema_version ${NARRATIVE_THREADS_SCHEMA_VERSION}): ${says}, so none of its threads is read.`;
  if (format === "unknown") return `${refused} This version of Narrarium does not know that format (a newer one may have written it), so it cannot be converted`;
  return `${refused} It is in the old format (one setup and one payoff for each thread) and can be converted, keeping every id, title, note, status and key: «Convert to the multi-point format» in the Network or in the threads of the Bible, or edit_network with migrate: true`;
}

function readPoint(raw: unknown, threadId: string, index: number, problems: string[]): NarrativeThreadPoint | null {
  const place = `the point ${index + 1} of the thread ${threadId}`;
  if (!isMapping(raw)) {
    problems.push(`${place} is not a mapping of fields: it is not read`);
    return null;
  }
  const id = scalarText(raw.id);
  if (!id) {
    problems.push(`${place} has no id: it is not read`);
    return null;
  }
  const reader = new FieldReader(raw, `the point ${id} of the thread ${threadId}`, problems);
  if (!isRefId(id)) reader.say("its id cannot be part of a reference (letters, digits, «.», «_», «-», «#» only)");
  const role = reader.choice("role", THREAD_POINT_ROLES, "setup", true);
  const target = reader.ref("target", { required: true, kinds: TARGET_KINDS, allowNumber: true });
  const threads = reader.threadIds("threads").filter((other) => other !== threadId);
  const order = reader.number("order", -1_000_000_000, 1_000_000_000);
  const designStatus = reader.choice("design_status", NARRATIVE_DESIGN_STATUSES, "approved");
  const proseStatus = reader.choice("prose_status", NARRATIVE_PROSE_STATUSES, "not_written");
  const instruction = reader.text("instruction");
  const evidence = readEvidence(raw.evidence, reader.where, problems);
  const intentional = readReason(raw.intentional, reader.where, "intentional", problems);
  const note = reader.optionalText("note");
  const extra = reader.extra(POINT_KEYS);
  if (!target) return null;
  return {
    id,
    role,
    target,
    threads,
    ...(order !== undefined ? { order } : {}),
    designStatus,
    proseStatus,
    instruction,
    ...(evidence ? { evidence } : {}),
    ...(intentional ? { intentional } : {}),
    ...(note ? { note } : {}),
    ...(extra ? { extra } : {}),
  };
}

function readExpectedResolution(reader: FieldReader): NarrativeExpectedResolution | undefined {
  const raw = reader.mapping("expected_resolution");
  if (!raw) return undefined;
  const inner = new FieldReader(raw, `${reader.where}, expected_resolution`, reader.problems);
  const book = inner.ref("book", { kinds: ["book"] });
  const chapter = inner.ref("chapter", { kinds: ["chapter", "scene"], allowNumber: true });
  const extra = inner.extra(new Set(["book", "chapter"]));
  if (!book && !chapter && !extra) return undefined;
  return { ...(book ? { book } : {}), ...(chapter ? { chapter } : {}), ...(extra ? { extra } : {}) };
}

function readIntentionalOpen(reader: FieldReader): NarrativeIntentionalOpen | undefined {
  const value = reader.raw.intentional_open;
  if (value === undefined || value === null || value === false) return undefined;
  if (typeof value === "string" && value.trim()) return { reason: value.trim(), by: "author", at: "" };
  const raw = reader.mapping("intentional_open");
  if (!raw) return undefined;
  const inner = new FieldReader(raw, `${reader.where}, intentional_open`, reader.problems);
  const reason = inner.text("reason", true);
  const by = inner.text("by") || "author";
  const at = inner.text("at");
  const extra = inner.extra(new Set(["reason", "by", "at"]));
  return reason ? { reason, by, at, ...(extra ? { extra } : {}) } : undefined;
}

function readThread(raw: unknown, problems: string[]): NarrativeThread | null {
  if (!isMapping(raw)) {
    problems.push("a thread is not a mapping of fields: it is not read");
    return null;
  }
  const id = scalarText(raw.id);
  const title = scalarText(raw.title);
  if (!id || !title) {
    problems.push(id ? `the thread ${id} has no title: it is not read` : "a thread has no id: it is not read");
    return null;
  }
  const reader = new FieldReader(raw, `the thread ${id}`, problems);
  if (!isRefId(id)) reader.say("its id cannot be part of a reference (letters, digits, «.», «_», «-», «#» only)");
  reader.text("title", true);
  const kind = reader.choice("kind", NARRATIVE_THREAD_KINDS, "setup");
  const priority = reader.choice("priority", NARRATIVE_THREAD_PRIORITIES, "important");
  const status = reader.choice("status", NARRATIVE_THREAD_STATUSES, "open");
  const description = reader.optionalText("description");
  const secretRef = reader.ref("secret_ref", { kinds: ["secret"] });
  const characterRefs = reader.refs("character_refs", { kinds: ["character"] });
  const relatedThreads = reader.threadIds("related_threads").filter((other) => other !== id);
  const decisionRefs = reader.refs("decision_refs", { kinds: ["decision"] });
  const expectedResolution = readExpectedResolution(reader);
  const outcome = reader.optionalChoice("outcome", NARRATIVE_THREAD_OUTCOMES);
  const outcomeReason = reader.optionalText("outcome_reason");
  const intentionalOpen = readIntentionalOpen(reader);
  const nonLinear = reader.flag("non_linear");
  const points = reader.list("points", NARRATIVE_POINTS_MAX).map((point, index) => readPoint(point, id, index, problems)).filter((point): point is NarrativeThreadPoint => point !== null);
  const extra = reader.extra(THREAD_KEYS);
  return {
    id,
    title,
    kind,
    priority,
    status,
    ...(description ? { description } : {}),
    ...(secretRef ? { secretRef } : {}),
    characterRefs,
    relatedThreads,
    decisionRefs,
    ...(expectedResolution ? { expectedResolution } : {}),
    ...(outcome ? { outcome } : {}),
    ...(outcomeReason ? { outcomeReason } : {}),
    ...(intentionalOpen ? { intentionalOpen } : {}),
    ...(nonLinear !== undefined ? { nonLinear } : {}),
    points,
    ...(extra ? { extra } : {}),
  };
}

/**
 * The threads of `bible/threads.md` and what could not be read of it (in English). A missing or empty file has no thread; a file that is not in the
 * multi-point format gives none either, and the problem that says so.
 */
export function readNarrativeThreads(content: string | null | undefined): NarrativeThreadsReading {
  if (!content?.trim()) return { value: { threads: [], notes: "" }, problems: [] };
  const { document, items, problems } = readListFile(content, "threads");
  if (document.error) return { value: { threads: [], notes: document.body }, problems };
  const refusal = formatProblem(document.frontmatter.schema_version);
  if (refusal) return { value: { threads: [], notes: document.body }, problems: [refusal] };
  const threads: NarrativeThread[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const thread = readThread(item, problems);
    if (!thread) continue;
    if (seen.has(thread.id)) {
      problems.push(`the thread ${thread.id} appears twice: the second is not read`);
      continue;
    }
    seen.add(thread.id);
    threads.push(thread);
  }
  return { value: { threads, notes: document.body }, problems };
}

/** The threads as a constraint an agent may trust: a file with a problem (one in another format included) is a refusal, never a shorter list. */
export function requireNarrativeThreads(content: string | null | undefined, language?: string): NarrativeThreads {
  const reading = readNarrativeThreads(content);
  if (reading.problems.length) throw new FrontmatterError(NARRATIVE_THREADS_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

// ─── Writing ────────────────────────────────────────────────────────────────

/** A point as the file writes it. */
export function threadPointMapping(point: NarrativeThreadPoint): RawMapping {
  return withExtra({
    id: point.id,
    role: point.role,
    target: point.target,
    threads: point.threads?.length ? [...point.threads] : undefined,
    order: point.order,
    design_status: point.designStatus,
    prose_status: point.proseStatus,
    instruction: point.instruction || undefined,
    evidence: point.evidence ? evidenceMapping(point.evidence) : undefined,
    intentional: point.intentional ? withExtra({ reason: point.intentional.reason }, point.intentional.extra) : undefined,
    note: point.note || undefined,
  }, point.extra);
}

/** A thread as the file writes it; the keys the format does not manage come before its points. */
export function narrativeThreadMapping(thread: NarrativeThread): RawMapping {
  const managed: RawMapping = {
    id: thread.id,
    title: thread.title,
    kind: thread.kind,
    priority: thread.priority,
    status: thread.status,
    description: thread.description || undefined,
    secret_ref: thread.secretRef,
    character_refs: thread.characterRefs?.length ? [...thread.characterRefs] : undefined,
    related_threads: thread.relatedThreads?.length ? [...thread.relatedThreads] : undefined,
    decision_refs: thread.decisionRefs?.length ? [...thread.decisionRefs] : undefined,
    expected_resolution: thread.expectedResolution ? withExtra({ book: thread.expectedResolution.book, chapter: thread.expectedResolution.chapter }, thread.expectedResolution.extra) : undefined,
    outcome: thread.outcome,
    outcome_reason: thread.outcomeReason || undefined,
    intentional_open: thread.intentionalOpen ? withExtra({ reason: thread.intentionalOpen.reason, by: thread.intentionalOpen.by || undefined, at: thread.intentionalOpen.at || undefined }, thread.intentionalOpen.extra) : undefined,
    non_linear: thread.nonLinear === true ? true : undefined,
    points: undefined,
  };
  return { ...withExtra(managed, thread.extra), points: (thread.points ?? []).map(threadPointMapping) };
}

/**
 * `bible/threads.md` in the multi-point format with these threads: the keys of `existing` the format does not manage are kept, and so are the keys of every
 * thread, point and evidence the engine does not know (`extra`). A file that cannot be trusted (`requireNarrativeThreads`), one in another format included,
 * is never rewritten.
 */
export function serializeNarrativeThreads(value: Pick<NarrativeThreads, "threads"> & Partial<Pick<NarrativeThreads, "notes">>, existing?: string | null): string {
  requireNarrativeThreads(existing);
  const threads = value.threads ?? [];
  if (threads.length > NARRATIVE_ITEMS_MAX) throw new RangeError(`${NARRATIVE_THREADS_FILE} takes at most ${NARRATIVE_ITEMS_MAX} threads: ${threads.length} were given.`);
  const crowded = threads.find((thread) => thread.points.length > NARRATIVE_POINTS_MAX);
  if (crowded) throw new RangeError(`A thread takes at most ${NARRATIVE_POINTS_MAX} points: ${crowded.id} has ${crowded.points.length}.`);
  return renderBibleFile(NARRATIVE_THREADS_FILE, {
    id: "bible:threads",
    title: "Threads",
    head: { schema_version: NARRATIVE_THREADS_SCHEMA_VERSION },
    tail: { threads: threads.length ? threads.map(narrativeThreadMapping) : undefined },
    notes: value.notes,
  }, existing);
}

// ─── New threads and points ─────────────────────────────────────────────────

/** The next free id of a thread (`t-001`, `t-002`…): never reused. */
export function nextNarrativeThreadId(threads: readonly Pick<NarrativeThread, "id">[]): string {
  return nextSequentialId("t", threads.map((thread) => thread.id));
}

/** What a new point needs (`newThreadPoint`): a role and a target. */
export interface ThreadPointInput {
  id?: string;
  role: ThreadPointRole;
  target: string;
  instruction?: string;
  threads?: readonly string[];
  order?: number;
  designStatus?: NarrativeDesignStatus;
  proseStatus?: NarrativeProseStatus;
  evidence?: NarrativeEvidence;
  intentional?: NarrativeIntentional;
  note?: string;
}

/** A new point with the defaults of the format (approved, not written) and a new stable uid. */
export function newThreadPoint(input: ThreadPointInput, makeId: () => string = () => newUid("point")): NarrativeThreadPoint {
  return {
    id: input.id ?? makeId(),
    role: input.role,
    target: input.target,
    threads: [...(input.threads ?? [])],
    ...(input.order !== undefined ? { order: input.order } : {}),
    designStatus: input.designStatus ?? "approved",
    proseStatus: input.proseStatus ?? "not_written",
    instruction: (input.instruction ?? "").trim(),
    ...(input.evidence ? { evidence: input.evidence } : {}),
    ...(input.intentional ? { intentional: input.intentional } : {}),
    ...(input.note ? { note: input.note } : {}),
  };
}

/** What a new thread needs (`newNarrativeThread`): a title. */
export interface NarrativeThreadInput {
  id?: string;
  title: string;
  kind?: NarrativeThreadKind;
  priority?: NarrativeThreadPriority;
  status?: NarrativeThreadStatus;
  description?: string;
  secretRef?: string;
  characterRefs?: readonly string[];
  relatedThreads?: readonly string[];
  decisionRefs?: readonly string[];
  expectedResolution?: NarrativeExpectedResolution;
  nonLinear?: boolean;
  points?: readonly NarrativeThreadPoint[];
}

/** A new thread with the defaults of the format (a setup, important, open) and the next free id among `existing`. */
export function newNarrativeThread(input: NarrativeThreadInput, existing: readonly Pick<NarrativeThread, "id">[] = []): NarrativeThread {
  return {
    id: input.id ?? nextNarrativeThreadId(existing),
    title: input.title.trim(),
    kind: input.kind ?? "setup",
    priority: input.priority ?? "important",
    status: input.status ?? "open",
    ...(input.description ? { description: input.description } : {}),
    ...(input.secretRef ? { secretRef: input.secretRef } : {}),
    characterRefs: [...(input.characterRefs ?? [])],
    relatedThreads: [...(input.relatedThreads ?? [])],
    decisionRefs: [...(input.decisionRefs ?? [])],
    ...(input.expectedResolution ? { expectedResolution: input.expectedResolution } : {}),
    ...(input.nonLinear ? { nonLinear: true } : {}),
    points: [...(input.points ?? [])],
  };
}

// ─── In a prompt ────────────────────────────────────────────────────────────

/**
 * The number of the chapter of this book a point's target is in: what `chapterNumber` says of it (a caller that knows the uids of the book), else the
 * number or the folder the reference names (`chapter:7`, `chapter:007-the-wreck/scene:…`); `undefined` for a chapter of another book, or one named by a
 * uid nobody resolves.
 */
export function threadPointChapter(target: string, chapterNumber?: (target: string) => number | undefined): number | undefined {
  const resolved = chapterNumber?.(target);
  if (resolved !== undefined) return resolved;
  const ref = readRef(target).ref;
  if (!ref || ref.scope) return undefined;
  const chapter = ref.segments.find((segment) => segment.kind === "chapter");
  if (chapter) {
    const key = chapterKey(chapter.id);
    if ("number" in key) return key.number;
    return "slug" in key ? chapterNumberFromSlug(key.slug) : undefined;
  }
  const scene = ref.segments.find((segment) => segment.kind === "scene");
  const key = scene ? sceneKey(scene.id) : undefined;
  return key && "chapter" in key ? chapterNumberFromSlug(key.chapter) : undefined;
}

/**
 * A thread in one line, as the agents that plan, write or judge the prose are told it: its title, kind, priority and status, then its active points
 * (proposed or approved) by role, in the order of their chapters (`threadPointChapter`; a target that names no chapter of this book is said as it is, at the
 * end). A thread still open without a payoff says whether it is left open on purpose, expected to close in another book, or still to be paid off.
 */
export function narrativeThreadLine(thread: NarrativeThread, chapterNumber?: (target: string) => number | undefined): string {
  const points = thread.points
    .filter(isActiveNarrativePoint)
    .map((point, index) => ({ point, index, chapter: threadPointChapter(point.target, chapterNumber) }))
    .sort((left, right) => (left.chapter ?? Number.POSITIVE_INFINITY) - (right.chapter ?? Number.POSITIVE_INFINITY) || (left.point.order ?? 0) - (right.point.order ?? 0) || left.index - right.index);
  const parts = points.map(({ point, chapter }) => `${point.role.replace(/_/g, " ")}${chapter !== undefined ? ` in chapter ${chapter}` : ` (${point.target})`}`);
  const open = thread.status === "open" || thread.status === "active";
  if (open && !points.some(({ point }) => PAYOFF_POINT_ROLES.includes(point.role))) {
    parts.push(thread.intentionalOpen ? "left open on purpose" : thread.expectedResolution?.book ? "expected to close in another book" : "payoff still open");
  }
  const traits = [thread.kind, thread.priority, thread.status, ...(thread.nonLinear ? ["told out of order"] : [])];
  return `«${thread.title}» (${traits.join(", ")})${parts.length ? `: ${parts.join("; ")}` : ""}`;
}

// ─── Checks of single items, for proposals ──────────────────────────────────

/** What a reader would say of this thread as it would be written (an empty list: it is valid). A thread that is not one at all is said too. */
export function narrativeThreadProblems(thread: NarrativeThread): string[] {
  const problems: string[] = [];
  try {
    readThread(narrativeThreadMapping(thread), problems);
  } catch {
    problems.push(`the thread ${String((thread as { id?: unknown })?.id ?? "")} is not a thread (its fields are missing or of the wrong kind)`);
  }
  return problems;
}

/** What a reader would say of this point as it would be written in the thread `threadId`. */
export function threadPointProblems(point: NarrativeThreadPoint, threadId: string): string[] {
  const problems: string[] = [];
  try {
    readPoint(threadPointMapping(point), threadId, 0, problems);
  } catch {
    problems.push(`the point ${String((point as { id?: unknown })?.id ?? "")} of the thread ${threadId} is not a point (its fields are missing or of the wrong kind)`);
  }
  return problems;
}

// ─── Evidence against the text ──────────────────────────────────────────────

/** A point whose prose status changed against the text (`threadEvidenceStatus`). */
export interface ThreadEvidenceChange {
  thread: string;
  point: string;
  from: NarrativeProseStatus;
  to: NarrativeProseStatus;
}

/**
 * The prose status of every point that has evidence, against the texts given (by the reference of the chapter or scene): a quote no longer found (spacing
 * aside) makes the point `stale`, a stale quote found again makes it `to_verify`; the design status is never touched and the evidence is never deleted. A
 * point whose text is not given stays as it is.
 */
export function threadEvidenceStatus(value: NarrativeThreads, texts: NarrativeTexts): { value: NarrativeThreads; changed: ThreadEvidenceChange[] } {
  const changed: ThreadEvidenceChange[] = [];
  const threads = value.threads.map((thread) => {
    let touched = false;
    const points = thread.points.map((point) => {
      if (!point.evidence) return point;
      const text = textFor(texts, point.evidence.ref);
      if (!text) return point;
      const found = quoteInText(text.text, point.evidence.quote);
      const next: NarrativeProseStatus = !found ? "stale" : point.proseStatus === "stale" ? "to_verify" : point.proseStatus;
      if (next === point.proseStatus) return point;
      changed.push({ thread: thread.id, point: point.id, from: point.proseStatus, to: next });
      touched = true;
      return { ...point, proseStatus: next };
    });
    return touched ? { ...thread, points } : thread;
  });
  return { value: { ...value, threads }, changed };
}
