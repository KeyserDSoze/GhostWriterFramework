import { BIBLE_TEXT_MAX_CHARS, type BibleThread } from "../book/bible.js";
import { ledgerChapter } from "../book/design.js";
import { chapterNumberFromSlug } from "../book/paths.js";
import { FrontmatterError, parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { chapterKey, formatRef, newUid, readRef, type RefKind } from "../refs/refs.js";
import { clipText } from "../util/text.js";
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
  extraOf,
  isMapping,
  isRefId,
  nextSequentialId,
  quoteInText,
  readEvidence,
  readListFile,
  readReason,
  renderBibleFile,
  scalarText,
  stableHash,
  textFor,
  withExtra,
  type RawMapping,
} from "./shared.js";

/**
 * The threads of a book, version 2 (`bible/threads.md`, the same file as version 1): mysteries, promises, subplots, setups, motifs, relationships, questions and
 * dangers, each with any number of points (setups, clues, red herrings, callbacks, partial payoffs, payoffs, consequences…) on chapters and scenes of this
 * book or of another book of the saga. One point is one record: a point that serves several threads names the others (`threads`), it is never copied.
 *
 * The design of a point (proposed, approved, abandoned, obsolete) and its prose (not written, implemented, to verify, verified, stale) are two separate
 * statuses; `verified` needs evidence, and evidence is only ever a quote taken from the text.
 *
 * ```yaml
 * schema_version: 2
 * thread_points: { t-001: 3 }        # written by the engine: tells a rewrite by an older version that lost points
 * threads:
 *   - id: t-001
 *     title: The father's fate
 *     kind: mystery
 *     priority: essential
 *     status: active
 *     setup: { chapter: 1, note: … }  # the mirrors older versions read (first setup, last payoff named by number)
 *     payoff: { chapter: 21, note: … }
 *     secret_ref: secret:father-alive
 *     points:
 *       - { id: p-…, role: setup, target: chapter:ch-…, design_status: approved, prose_status: not_written, instruction: … }
 * ```
 *
 * A version 1 file (no `schema_version`) is read as it is: its `setup` and `payoff` become points with stable ids (`legacyPointId`); `migrateThreadsFile`
 * writes it as version 2 without losing a key. A version 2 file whose thread has lost its points (an older version rewrote it, keeping the mirrors and the
 * keys of the file) is said, and the points are rebuilt from what is left.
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
/** The roles that plant a thread: the v1 `setup` mirror is the first of them, and a payoff before all of them is a finding. */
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
  /** A stable id (`p-…`, `newUid("point")`; the points of a v1 file get `legacyPointId`). */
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

/** The threads of the file, with its version and its free notes. */
export interface NarrativeThreads {
  /** The version the file was written in (1: no `schema_version`). */
  schemaVersion: number;
  threads: NarrativeThread[];
  /** The free notes of the file (its body). */
  notes: string;
}

/** What `readNarrativeThreads` gives. */
export interface NarrativeThreadsReading {
  value: NarrativeThreads;
  /** What could not be read, in English. */
  problems: string[];
  /** The threads of a version 2 file that an older version rewrote: their points are rebuilt from the mirrors, and some may be lost. */
  downgraded: string[];
}

const THREAD_KEYS: ReadonlySet<string> = new Set([
  "id", "title", "kind", "priority", "status", "description", "secret_ref", "character_refs", "related_threads", "decision_refs", "expected_resolution", "outcome",
  "outcome_reason", "intentional_open", "non_linear", "points", "setup", "payoff",
]);
const POINT_KEYS: ReadonlySet<string> = new Set(["id", "role", "target", "threads", "order", "design_status", "prose_status", "instruction", "evidence", "intentional", "note"]);
/** The keys of a v1 `setup` or `payoff` the format reads (the others go with the point it becomes). */
const LEGACY_POINT_KEYS: ReadonlySet<string> = new Set(["chapter", "note", ...POINT_KEYS]);
const TARGET_KINDS: readonly RefKind[] = ["chapter", "scene", "book"];

/** Whether a point counts in the design: proposed or approved, not abandoned nor obsolete. */
export function isActiveNarrativePoint(point: Pick<NarrativeThreadPoint, "designStatus">): boolean {
  return point.designStatus === "approved" || point.designStatus === "proposed";
}

// ─── Version 1 ──────────────────────────────────────────────────────────────

/**
 * The stable id of the point a version 1 thread's `setup` or `payoff` becomes: the same on every read and every host, and a valid point uid
 * (`p-t001setup`). A thread id that does not make a short one is made into a fingerprint.
 */
export function legacyPointId(threadId: string, which: "setup" | "payoff"): string {
  const compact = threadId.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^0-9a-z]/g, "");
  const room = 32 - which.length;
  const plain = /^[A-Za-z0-9 _-]+$/.test(threadId) && compact.length > 0 && compact.length <= room;
  const hash = stableHash(threadId);
  const body = plain ? compact : `${compact.slice(0, Math.max(0, room - hash.length))}${hash}`.slice(0, room);
  return `p-${body}${which}`;
}

/** The target of a v1 point: its chapter as the file names it (a number, or the folder's slug), as a reference. */
function legacyTarget(chapter: unknown): string | undefined {
  if (typeof chapter === "number") return Number.isSafeInteger(chapter) && chapter >= 0 ? `chapter:${chapter}` : undefined;
  const text = scalarText(chapter);
  if (!text) return undefined;
  if (/^\d+$/.test(text)) return `chapter:${Number(text)}`;
  if (ledgerChapter(text) === undefined) return undefined;
  const reading = readRef(text.startsWith("chapter:") ? text : `chapter:${text}`);
  return reading.ref ? formatRef(reading.ref) : undefined;
}

/**
 * The point (as the file writes it) that the `setup` or `payoff` of a v1 thread is; a thread that was paid is only to verify: no evidence exists. The keys
 * of the v1 mapping the format does not know go with the point, so that the mirror, which every write regenerates, never carries them alone.
 */
function legacyPointMapping(threadId: string, which: "setup" | "payoff", value: unknown, paid: boolean): RawMapping | undefined {
  if (!isMapping(value)) return undefined;
  const target = legacyTarget(value.chapter);
  if (!target) return undefined;
  const note = scalarText(value.note);
  const point: RawMapping = { id: legacyPointId(threadId, which), role: which, target, design_status: "approved", prose_status: paid ? "to_verify" : "not_written", ...(note ? { instruction: note } : {}) };
  return withExtra(point, extraOf(value, LEGACY_POINT_KEYS));
}

function schemaVersionOf(value: unknown, problems: string[]): number {
  if (value === undefined || value === null || value === "") return 1;
  const number = typeof value === "number" ? value : Number(scalarText(value));
  if (number === 1 || number === 2) return number;
  problems.push(`schema_version ${describe(value)} is not one this version reads (1 or 2)`);
  return 2;
}

function pointCountsOf(value: unknown): Record<string, number> {
  if (!isMapping(value)) return {};
  const counts: Record<string, number> = {};
  for (const [id, count] of Object.entries(value)) if (typeof count === "number" && Number.isSafeInteger(count) && count > 0) counts[id] = count;
  return counts;
}

// ─── Reading ────────────────────────────────────────────────────────────────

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

interface ThreadContext {
  version: number;
  counts: Record<string, number>;
}

function readThreadPoints(reader: FieldReader, id: string, statusWord: string, context: ThreadContext, downgraded: string[]): NarrativeThreadPoint[] {
  const raw = reader.raw;
  const problems = reader.problems;
  if (raw.points === undefined || raw.points === null) {
    const paid = statusWord === "paid" || statusWord === "resolved";
    const legacy: RawMapping[] = [];
    for (const which of ["setup", "payoff"] as const) {
      const value = raw[which];
      if (value === undefined || value === null) continue;
      const point = legacyPointMapping(id, which, value, paid);
      if (point) legacy.push(point);
      else reader.say(`${which} must contain a valid chapter: it is not read`);
    }
    if (context.version >= 2 && (legacy.length > 0 || (context.counts[id] ?? 0) > 0)) {
      downgraded.push(id);
      problems.push(`the thread ${id} was rewritten by an older version: intermediate points may be lost (restore them from the history)`);
    }
    return legacy.map((point, index) => readPoint(point, id, index, problems)).filter((point): point is NarrativeThreadPoint => point !== null);
  }
  const points = reader.list("points", NARRATIVE_POINTS_MAX);
  return points.map((point, index) => readPoint(point, id, index, problems)).filter((point): point is NarrativeThreadPoint => point !== null);
}

function readThread(raw: unknown, context: ThreadContext, problems: string[], downgraded: string[]): NarrativeThread | null {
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
  const statusWord = scalarText(raw.status).toLowerCase();
  const status: NarrativeThreadStatus = statusWord === "paid" ? "resolved" : reader.choice("status", NARRATIVE_THREAD_STATUSES, "open");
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
  const points = readThreadPoints(reader, id, statusWord, context, downgraded);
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

/** The threads of `bible/threads.md`, version 1 or 2 (empty when the file has none), and what could not be read of it (in English). */
export function readNarrativeThreads(content: string | null | undefined): NarrativeThreadsReading {
  const { document, items, problems } = readListFile(content, "threads");
  const version = schemaVersionOf(document.frontmatter.schema_version, problems);
  const context: ThreadContext = { version, counts: pointCountsOf(document.frontmatter.thread_points) };
  const threads: NarrativeThread[] = [];
  const downgraded: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const thread = readThread(item, context, problems, downgraded);
    if (!thread) continue;
    if (seen.has(thread.id)) {
      problems.push(`the thread ${thread.id} appears twice: the second is not read`);
      continue;
    }
    seen.add(thread.id);
    threads.push(thread);
  }
  return { value: { schemaVersion: version, threads, notes: document.body }, problems, downgraded };
}

/** The threads as a constraint an agent may trust: a file with a problem (a downgrade included) is a refusal, never a shorter list. */
export function requireNarrativeThreads(content: string | null | undefined, language?: string): NarrativeThreads {
  const reading = readNarrativeThreads(content);
  if (reading.problems.length) throw new FrontmatterError(NARRATIVE_THREADS_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

// ─── Writing ────────────────────────────────────────────────────────────────

/** A chapter a point names, as a number for the v1 mirrors: a number or a folder slug in the reference, else what the caller resolves (a uid). */
function mirrorChapter(target: string, chapterNumber?: (target: string) => number | undefined): number | undefined {
  const reading = readRef(target);
  if (!reading.ref || reading.ref.scope) return undefined;
  const resolved = chapterNumber?.(target);
  if (resolved !== undefined) return resolved;
  const segment = reading.ref.segments.find((entry) => entry.kind === "chapter");
  if (!segment) return undefined;
  const key = chapterKey(segment.id);
  if ("number" in key) return key.number;
  if ("slug" in key) return chapterNumberFromSlug(key.slug);
  return undefined;
}

/**
 * The `setup` and `payoff` keys an older version reads, made from the points: the first setup-like point and the last payoff-like point whose chapter is a
 * number (by the reference, or by `chapterNumber` for a chapter named by uid). Derived: rewritten at every write, never read back from a version 2 file.
 */
export function threadV1Mirrors(thread: Pick<NarrativeThread, "points">, chapterNumber?: (target: string) => number | undefined): { setup?: { chapter: number; note?: string }; payoff?: { chapter: number; note?: string } } {
  const { setup, payoff } = threadV1MirrorPoints(thread, chapterNumber);
  const mirror = (entry: { chapter: number; point: NarrativeThreadPoint }) => {
    const note = clipText(entry.point.instruction, BIBLE_TEXT_MAX_CHARS).trim();
    return { chapter: entry.chapter, ...(note ? { note } : {}) };
  };
  return { ...(setup ? { setup: mirror(setup) } : {}), ...(payoff ? { payoff: mirror(payoff) } : {}) };
}

/** The points the v1 mirrors are made from (`threadV1Mirrors`), with their chapters: what an edit of the v1 view changes. */
export function threadV1MirrorPoints(thread: Pick<NarrativeThread, "points">, chapterNumber?: (target: string) => number | undefined): { setup?: { chapter: number; point: NarrativeThreadPoint }; payoff?: { chapter: number; point: NarrativeThreadPoint } } {
  let setup: { chapter: number; point: NarrativeThreadPoint } | undefined;
  let payoff: { chapter: number; point: NarrativeThreadPoint } | undefined;
  for (const point of thread.points) {
    if (!isActiveNarrativePoint(point)) continue;
    const chapter = mirrorChapter(point.target, chapterNumber);
    if (chapter === undefined) continue;
    if (SETUP_POINT_ROLES.includes(point.role) && (!setup || chapter < setup.chapter)) setup = { chapter, point };
    if (PAYOFF_POINT_ROLES.includes(point.role) && (!payoff || chapter >= payoff.chapter)) payoff = { chapter, point };
  }
  return { ...(setup ? { setup } : {}), ...(payoff ? { payoff } : {}) };
}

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

/** A thread as the file writes it, with its v1 mirrors; the keys the format does not manage come before its points. */
export function narrativeThreadMapping(thread: NarrativeThread, chapterNumber?: (target: string) => number | undefined): RawMapping {
  const mirrors = threadV1Mirrors(thread, chapterNumber);
  const managed: RawMapping = {
    id: thread.id,
    title: thread.title,
    kind: thread.kind,
    priority: thread.priority,
    status: thread.status,
    setup: mirrors.setup,
    payoff: mirrors.payoff,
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

/** How `serializeNarrativeThreads` writes the mirrors. */
export interface SerializeThreadsOptions {
  /** The number of the chapter a target names by uid, for the v1 mirrors (`threadV1Mirrors`). */
  chapterNumber?: (target: string) => number | undefined;
}

/**
 * `bible/threads.md` as version 2 with these threads: the keys of `existing` the format does not manage are kept, and so are the keys of every thread, point and
 * evidence the engine does not know (`extra`). A file that cannot be trusted (`requireNarrativeThreads`) is never rewritten.
 */
export function serializeNarrativeThreads(value: Pick<NarrativeThreads, "threads"> & Partial<Pick<NarrativeThreads, "notes">>, existing?: string | null, options: SerializeThreadsOptions = {}): string {
  requireNarrativeThreads(existing);
  const threads = value.threads ?? [];
  if (threads.length > NARRATIVE_ITEMS_MAX) throw new RangeError(`${NARRATIVE_THREADS_FILE} takes at most ${NARRATIVE_ITEMS_MAX} threads: ${threads.length} were given.`);
  const crowded = threads.find((thread) => thread.points.length > NARRATIVE_POINTS_MAX);
  if (crowded) throw new RangeError(`A thread takes at most ${NARRATIVE_POINTS_MAX} points: ${crowded.id} has ${crowded.points.length}.`);
  const counts: Record<string, number> = {};
  for (const thread of threads) if (thread.points.length) counts[thread.id] = thread.points.length;
  return renderBibleFile(NARRATIVE_THREADS_FILE, {
    id: "bible:threads",
    title: "Threads",
    head: { schema_version: NARRATIVE_THREADS_SCHEMA_VERSION },
    tail: {
      thread_points: Object.keys(counts).length ? counts : undefined,
      threads: threads.length ? threads.map((thread) => narrativeThreadMapping(thread, options.chapterNumber)) : undefined,
    },
    notes: value.notes,
  }, existing);
}

// ─── The migration ──────────────────────────────────────────────────────────

/** What `migrateThreadsFile` did. */
export interface ThreadsMigrationReport {
  /** Threads of the file. */
  threads: number;
  /** Points the migration made (from `setup` and `payoff`). */
  points: number;
  /** Whether the file changes. */
  changed: boolean;
  /** The threads that got their points. */
  converted: string[];
  /** The threads of a version 2 file that an older version had rewritten: their points are rebuilt from the mirrors. */
  downgraded: string[];
  /** What the migration left as it was, because it cannot be read. */
  problems: string[];
}

/**
 * `bible/threads.md` written as version 2: every thread without points gets them from its `setup` and `payoff` (the stable ids of `legacyPointId`; a paid
 * thread becomes `resolved` and its points only `to_verify`: no evidence exists, none is made), and the keys stay as they were (the v1 keys become the
 * mirrors). Ids, notes, unknown keys and the body are never lost; what cannot be read is kept as it is and said. Idempotent: a migrated file comes back
 * unchanged. A frontmatter that cannot be read is refused (`FrontmatterError`).
 */
export function migrateThreadsFile(content: string | null | undefined): { content: string; report: ThreadsMigrationReport } {
  const original = content ?? "";
  const document = parseMarkdown(original);
  if (document.error) throw new FrontmatterError(NARRATIVE_THREADS_FILE, document.error, document.errorLine);
  const frontmatter = document.frontmatter;
  const raw = frontmatter.threads;
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) throw new FrontmatterError(NARRATIVE_THREADS_FILE, "threads must be a list");
  const versionProblems: string[] = [];
  const version = schemaVersionOf(frontmatter.schema_version, versionProblems);
  if (versionProblems.length) throw new FrontmatterError(NARRATIVE_THREADS_FILE, versionProblems.join("; "));
  const counts = pointCountsOf(frontmatter.thread_points);
  const report: ThreadsMigrationReport = { threads: 0, points: 0, changed: false, converted: [], downgraded: [], problems: [] };
  let touched = version !== NARRATIVE_THREADS_SCHEMA_VERSION;
  const items = (Array.isArray(raw) ? raw : []).map((item, index) => {
    const id = isMapping(item) ? scalarText(item.id) : "";
    if (!isMapping(item) || !id) {
      report.problems.push(`the thread ${index + 1} cannot be read: it is kept as it is`);
      return item;
    }
    report.threads += 1;
    const next: RawMapping = { ...item };
    const status = scalarText(item.status).toLowerCase();
    if (status === "paid") {
      next.status = "resolved";
      touched = true;
    }
    if (item.points === undefined || item.points === null) {
      const paid = status === "paid" || status === "resolved";
      const points: RawMapping[] = [];
      for (const which of ["setup", "payoff"] as const) {
        if (item[which] === undefined || item[which] === null) continue;
        const point = legacyPointMapping(id, which, item[which], paid);
        if (point) points.push(point);
        else report.problems.push(`the ${which} of the thread ${id} names no valid chapter: it is kept as it is`);
      }
      next.points = points;
      report.points += points.length;
      report.converted.push(id);
      if (version === NARRATIVE_THREADS_SCHEMA_VERSION && (points.length > 0 || (counts[id] ?? 0) > 0)) report.downgraded.push(id);
      touched = true;
    } else if (!Array.isArray(item.points)) report.problems.push(`the points of the thread ${id} are not a list: they are kept as they are`);
    return next;
  });
  if (!touched) return { content: original, report };
  const recount: Record<string, number> = {};
  for (const item of items) if (isMapping(item) && Array.isArray(item.points) && item.points.length) recount[scalarText(item.id)] = item.points.length;
  const rest: RawMapping = { ...frontmatter };
  for (const key of ["type", "id", "title", "schema_version", "thread_points", "threads"]) delete rest[key];
  const title = typeof frontmatter.title === "string" && frontmatter.title.trim() ? frontmatter.title : "Threads";
  const migrated = renderMarkdown({
    type: "bible",
    id: "bible:threads",
    title,
    schema_version: NARRATIVE_THREADS_SCHEMA_VERSION,
    ...rest,
    thread_points: Object.keys(recount).length ? recount : undefined,
    threads: items.length ? items : undefined,
  }, document.body);
  report.changed = migrated !== original;
  return { content: migrated, report };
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

// ─── The v1 view ────────────────────────────────────────────────────────────

/**
 * The threads as version 1 sees them (`BibleThread` of `../book/bible.ts`), for the code that still reads that shape: `paid` when resolved, `dropped` when
 * dropped, `open` otherwise, with the setup and the payoff of the mirrors (`threadV1Mirrors`). Read-only: writing goes through `serializeNarrativeThreads`.
 */
export function bibleThreadsFromNarrative(value: Pick<NarrativeThreads, "threads">, chapterNumber?: (target: string) => number | undefined): BibleThread[] {
  return value.threads.map((thread) => {
    const mirrors = threadV1Mirrors(thread, chapterNumber);
    const point = (mirror: { chapter: number; note?: string } | undefined) => (mirror ? { chapter: mirror.chapter, note: mirror.note ?? "" } : undefined);
    const setup = point(mirrors.setup);
    const payoff = point(mirrors.payoff);
    return {
      id: thread.id,
      title: thread.title,
      ...(setup ? { setup } : {}),
      ...(payoff ? { payoff } : {}),
      status: thread.status === "resolved" ? "paid" : thread.status === "dropped" ? "dropped" : "open",
    };
  });
}

// ─── Checks of single items, for proposals ──────────────────────────────────

/** What a reader would say of this thread as it would be written (an empty list: it is valid). A thread that is not one at all is said too. */
export function narrativeThreadProblems(thread: NarrativeThread): string[] {
  const problems: string[] = [];
  try {
    readThread(narrativeThreadMapping(thread), { version: NARRATIVE_THREADS_SCHEMA_VERSION, counts: {} }, problems, []);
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
