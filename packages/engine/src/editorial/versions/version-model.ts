import { AiReplyRejectedError, type AiJsonSchema, type AiRequest, type AiResponse } from "../../ai/types.js";
import type { BibleDecisions } from "../../book/bible.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { textFingerprint } from "../../book/freeze.js";
import { currentRequest } from "../../prompt/trust.js";
import { isAbortError, throwIfAborted } from "../../util/abort.js";
import { randomId, sha256Hex } from "../../util/hash.js";

/**
 * The model of the universal comparison (mandate 2 §8): ONE infrastructure for the versions of the three environments and of Brainstorming — a unit of
 * work (an entry of the Synopsis or the description of the book, the Script of a scene, the prose of a chapter or of some of its scenes, the alternatives of
 * a Brainstorming run), the versions of it (the current one, a proposal, a version of a run) and what each level knows of them (`VersionLevelAdapter`: how
 * a version is read, what the agents are told it is, how a new one is written as a proposal of its level, what a lock of the author forbids). The merge
 * (`merge.ts`), «Regenerate with a prompt» (`version-regenerate.ts`) and «Ask the readers» (`version-readers.ts`) are built on it, the same for every level.
 */

/** The environments (and Brainstorming) whose versions are compared, merged, regenerated and judged. */
export const VERSION_LEVELS = ["design", "scripting", "writing", "brainstorming"] as const;
export type VersionLevel = (typeof VERSION_LEVELS)[number];

/** A version of a unit: the current one (what the book has now), a proposal of its level (a candidate), or a version an editorial run made. */
export type VersionRef = { kind: "current" } | { kind: "candidate"; id: string } | { kind: "run"; run: string; candidate: string };

/** The unit whose versions are compared: an entry of the Synopsis (or the description of the book), the Script of a scene, a chapter's prose, a run's alternatives. */
export type VersionUnit =
  | { level: "design"; target: "book" }
  | { level: "design"; target: "entry"; number: number }
  | { level: "scripting"; chapter: string; scenes?: readonly string[] }
  | { level: "writing"; chapter: string; scenes?: readonly string[]; target?: "final" | "draft" }
  | { level: "brainstorming"; run: string };

/** Why an operation on versions is refused before any AI call, or stopped: what it names is missing, not readable, not of the unit, or locked. */
export class VersionOperationError extends Error {
  constructor(readonly code: "not_found" | "invalid" | "unsupported" | "locked" | "busy", message: string) {
    super(message);
    this.name = "VersionOperationError";
  }
}

/** One part of a version: the whole of it (`whole`), or a scene of a chapter (its slot). */
export interface VersionPart {
  key: string;
  title: string;
  number?: number;
  uid?: string;
  /** The part's text as the agents read it. */
  text: string;
  /** The part's own content (a scene's summary, a Script's body…), for the level. */
  data?: Record<string, unknown>;
}

/** A version as the agents read it and as the operations fingerprint it. */
export interface LoadedVersion {
  ref: VersionRef;
  /** What the version is, in words the agents may read when the comparison is not blind («the current version», «a proposal»). */
  label: string;
  /** Its parts, in order (one, `whole`, for every level but the prose). */
  parts: VersionPart[];
  /** The whole version as one text. */
  text: string;
  /** The fingerprint of what it says (never of its file's bookkeeping): a parent that says something else since is a changed input. */
  fingerprint: string;
  /** Where it was read and the hash of that file then. */
  path?: string;
  hash?: string;
  /** Where it comes from (its origin), for the interface: never told to a judge of a blind comparison. */
  origin?: string;
  /** The parts of it the author locked (a Script's `locked=true` blocks): a merged version keeps each exactly, and a version without them is blocked. */
  locked: string[];
  /** What the level needs to write a version from it (the candidate as read, the active entry…). */
  source?: unknown;
}

/** The active version a new proposal is made on: the files it replaces with their hashes when the operation starts (`null`: the file is not there). */
export interface VersionBase {
  hashes: Record<string, string | null>;
  current: LoadedVersion | null;
}

/** A rubric criterion of a level: its key and what it asks the judge. */
export interface VersionCriterion {
  key: string;
  label: string;
  question: string;
}

/** A version a level is asked to write: its parts as the agents made them. */
export interface MaterializedVersion {
  parts: Array<{ key: string; title: string; number?: number; uid?: string; value: Record<string, unknown> }>;
  /** Why it is as it is (the materializer's rationale). */
  note: string;
}

/** What a new proposal says of where it comes from: written with it (a merge's record, a regeneration's prompt). */
export interface VersionProvenance {
  origin: "merge" | "regenerate";
  /** The merge or the regeneration that made it. */
  operation: string;
  prompt?: string;
  parents: Array<{ ref: VersionRef; fingerprint: string }>;
  /** The candidates it replaces (a regeneration supersedes the one it redoes). */
  replaces?: string;
  by: string;
  at: string;
  /** Free fields of the operation kept with the proposal (the Director's instructions, its validation, the digests of the inputs). */
  details?: Record<string, unknown>;
}

/** A new proposal of a level, ready to commit. */
export interface VersionWrite {
  /** The id of the new candidate and the file that says it. */
  id: string;
  path: string;
  changes: BookFileChange[];
}

/** What a level knows of its versions (see the module). Methods: a level written for one kind of payload is an adapter of every level. */
export interface VersionLevelAdapter {
  level: VersionLevel;
  /** The unit in words, for the prompts («the entry of chapter 3 of the Synopsis»). */
  describe(unit: VersionUnit): string;
  /** What a version of this level is and how it is written: the rules every agent of the level is told. */
  rules(unit: VersionUnit): string;
  /** The criteria the readers judge a version of this level on (their keys are what an interface translates). */
  rubric(): VersionCriterion[];
  /** Reads a version; throws `VersionOperationError` when it is not there or not of the unit. */
  load(store: BookStore, unit: VersionUnit, ref: VersionRef): Promise<LoadedVersion>;
  /** The active version a new proposal of the unit is made on. */
  base(store: BookStore, unit: VersionUnit): Promise<VersionBase>;
  /** The parts a merged version is materialized in: one call each (the union of the two versions' parts, in order). */
  mergeParts(a: LoadedVersion, b: LoadedVersion): Array<{ key: string; title: string; number?: number; uid?: string; a?: VersionPart; b?: VersionPart }>;
  /** The JSON schema of one part as the materializer returns it (inside `version` of the tool). */
  partSchema(unit: VersionUnit): Record<string, unknown>;
  /** One part of a reply read strictly: throws `AiReplyRejectedError` with the reasons when it cannot be used. */
  readPart(value: unknown, part: { key: string; title: string }, unit: VersionUnit): Record<string, unknown>;
  /** A materialized version as one text, for the Director's validation and for the readers. */
  render(version: MaterializedVersion, unit: VersionUnit): string;
  /** The problems a deterministic check finds in a materialized version: a lock of the author it breaks, a syntax it fails. Never AI. */
  check(store: BookStore, unit: VersionUnit, version: MaterializedVersion, context: VersionCheckContext & { a: LoadedVersion; b: LoadedVersion }): Promise<string[]>;
  /** The problems a deterministic check finds in a version as it is (for «Ask the readers»: a version that breaks a lock is blocked whatever its scores). */
  locks(store: BookStore, unit: VersionUnit, version: LoadedVersion, context: VersionCheckContext): Promise<string[]>;
  /** The changes that write a new proposal of the level, made on `base` (its hashes when the operation started): it is never applied here. */
  write(store: BookStore, unit: VersionUnit, version: MaterializedVersion, input: { base: VersionBase; provenance: VersionProvenance; now: Date; language: string; a?: LoadedVersion; b?: LoadedVersion }): Promise<VersionWrite>;
  /** The changes that mark a proposal of the level replaced by another one (a regeneration): only its own file changes. */
  supersede?(store: BookStore, unit: VersionUnit, candidateId: string, next: string, now: Date): Promise<BookFileChange[]>;
  /** What a simulated reader of a blind comparison reads of a version (absent: its text): a Script without what the scene may not know. */
  readerText?(version: LoadedVersion, unit: VersionUnit, context: { chapterNumber?: number }): string;
}

/** What a deterministic check of a version knows: the base it is made on, the language of its messages, the locked decisions of the book. */
export interface VersionCheckContext {
  base: VersionBase;
  language: string;
  decisions: BibleDecisions;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** A provenance as a proposal keeps it (its frontmatter): plain data. */
export function provenanceRecord(provenance: VersionProvenance): Record<string, unknown> {
  return JSON.parse(JSON.stringify(provenance)) as Record<string, unknown>;
}

/** The provenance a proposal keeps (`version_op`), read softly: `null` when it has none or it cannot be read. */
export function readVersionProvenance(value: unknown): VersionProvenance | null {
  if (!isRecord(value)) return null;
  const origin = value.origin === "merge" || value.origin === "regenerate" ? value.origin : null;
  const operation = typeof value.operation === "string" ? value.operation : "";
  if (!origin || !operation) return null;
  const parents = (Array.isArray(value.parents) ? value.parents : []).flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.fingerprint !== "string" || !isRecord(entry.ref)) return [];
    const kind = entry.ref.kind;
    const ref: VersionRef | null = kind === "current" ? { kind: "current" } : kind === "candidate" && typeof entry.ref.id === "string" ? { kind: "candidate", id: entry.ref.id } : kind === "run" && typeof entry.ref.run === "string" && typeof entry.ref.candidate === "string" ? { kind: "run", run: entry.ref.run, candidate: entry.ref.candidate } : null;
    return ref ? [{ ref, fingerprint: entry.fingerprint }] : [];
  });
  return {
    origin,
    operation,
    ...(typeof value.prompt === "string" && value.prompt.trim() ? { prompt: value.prompt } : {}),
    parents,
    ...(typeof value.replaces === "string" ? { replaces: value.replaces } : {}),
    by: typeof value.by === "string" ? value.by : "author",
    at: typeof value.at === "string" ? value.at : "",
    ...(isRecord(value.details) ? { details: value.details } : {}),
  };
}

/** A unit as one short key (for ids, labels and comparisons): `design:entry:3`, `writing:003-the-key`… */
export function versionUnitKey(unit: VersionUnit): string {
  switch (unit.level) {
    case "design":
      return unit.target === "book" ? "design:book" : `design:entry:${unit.number}`;
    case "scripting":
      return `scripting:${unit.chapter}${unit.scenes?.length ? `#${[...unit.scenes].sort().join(",")}` : ""}`;
    case "writing":
      return `writing:${unit.chapter}${unit.scenes?.length ? `#${[...unit.scenes].sort().join(",")}` : ""}`;
    case "brainstorming":
      return `brainstorming:${unit.run}`;
  }
}

/** A version reference as one short key (`current`, `candidate:cand-…`, `run:run-…/c-2`). */
export function versionRefKey(ref: VersionRef): string {
  return ref.kind === "current" ? "current" : ref.kind === "candidate" ? `candidate:${ref.id}` : `run:${ref.run}/${ref.candidate}`;
}

/** Whether two references name the same version. */
export function sameVersionRef(left: VersionRef, right: VersionRef): boolean {
  return versionRefKey(left) === versionRefKey(right);
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const RUN_ID = /^run-[0-9a-z]{6,32}$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const SLOT = /^\d{3}(?:-[^/]*)?$/;

/** A version reference read from what a caller sent (an MCP tool, a route): `null` when it is not one. */
export function readVersionRef(value: unknown): VersionRef | null {
  if (value === "current") return { kind: "current" };
  if (typeof value === "string") {
    const candidate = /^candidate:(.+)$/.exec(value)?.[1] ?? (/^cand-/.test(value) ? value : undefined);
    if (candidate && ID.test(candidate)) return { kind: "candidate", id: candidate };
    const run = /^run:(run-[0-9a-z]{6,32})\/([a-z0-9][a-z0-9-]{0,40})$/.exec(value);
    if (run) return { kind: "run", run: run[1], candidate: run[2] };
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.kind === "current") return { kind: "current" };
  if (record.kind === "candidate" && typeof record.id === "string" && ID.test(record.id)) return { kind: "candidate", id: record.id };
  if (record.kind === "run" && typeof record.run === "string" && RUN_ID.test(record.run) && typeof record.candidate === "string" && /^[a-z0-9][a-z0-9-]{0,40}$/.test(record.candidate)) return { kind: "run", run: record.run, candidate: record.candidate };
  return null;
}

/** A unit read from what a caller sent: `null` when it is not one (a chapter or a scene that is not a safe name, a run that is not a run's id). */
export function readVersionUnit(value: unknown): VersionUnit | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  switch (record.level) {
    case "design":
      if (record.target === "book") return { level: "design", target: "book" };
      return typeof record.number === "number" && Number.isSafeInteger(record.number) && record.number > 0 ? { level: "design", target: "entry", number: record.number } : null;
    case "scripting": {
      if (typeof record.chapter !== "string" || !SLUG.test(record.chapter)) return null;
      const scenes = Array.isArray(record.scenes) ? record.scenes.filter((entry): entry is string => typeof entry === "string" && SLOT.test(entry)) : typeof record.scene === "string" && SLOT.test(record.scene) ? [record.scene] : undefined;
      return { level: "scripting", chapter: record.chapter, ...(scenes?.length ? { scenes } : {}) };
    }
    case "writing": {
      if (typeof record.chapter !== "string" || !SLUG.test(record.chapter)) return null;
      const scenes = Array.isArray(record.scenes) ? record.scenes.filter((entry): entry is string => typeof entry === "string" && SLOT.test(entry)) : undefined;
      const target = record.target === "draft" ? "draft" : record.target === "final" ? "final" : undefined;
      return { level: "writing", chapter: record.chapter, ...(scenes?.length ? { scenes } : {}), ...(target ? { target } : {}) };
    }
    case "brainstorming":
      return typeof record.run === "string" && RUN_ID.test(record.run) ? { level: "brainstorming", run: record.run } : null;
    default:
      return null;
  }
}

/** A new id of an operation on versions (`merge-…`, `cmp-…`, `regen-…`): from the idempotency key when there is one (the same key, the same operation). */
export async function versionOperationId(prefix: "merge" | "cmp" | "regen", idempotencyKey?: string): Promise<string> {
  if (idempotencyKey?.trim()) return `${prefix}-${(await sha256Hex(`${prefix}:${idempotencyKey.trim()}`)).slice(0, 20)}`;
  return `${prefix}-${randomId().replace(/-/g, "").slice(0, 20).toLowerCase()}`;
}

/** Whether a text is the id of an operation on versions of that kind. */
export function isVersionOperationId(prefix: "merge" | "cmp" | "regen", value: unknown): value is string {
  return typeof value === "string" && new RegExp(`^${prefix}-[0-9a-z]{8,40}$`).test(value);
}

/** The fingerprint of a text, as the comparison keeps them (canonical line endings, trimmed). */
export function versionTextFingerprint(text: string): string {
  return textFingerprint(text.replace(/\r\n?/g, "\n").trim());
}

// ─── Calls ───────────────────────────────────────────────────────────────────

/** What the operations on versions spent, and how many calls they made: an unknown cost stays unknown (`cost` absent), never zero. */
export interface VersionUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cost?: number;
  currency?: string;
  /** A call answered without saying what it cost: the total is not known. */
  costUnknown?: boolean;
}

export function emptyVersionUsage(): VersionUsage {
  return { calls: 0, inputTokens: 0, outputTokens: 0 };
}

/** Adds the usage of one call to a total. */
export function addVersionUsage(total: VersionUsage, response: Pick<AiResponse, "usage" | "cost" | "costKnown" | "currency"> | undefined): VersionUsage {
  const next: VersionUsage = { ...total, calls: total.calls + 1, inputTokens: total.inputTokens + (response?.usage?.inputTokens ?? 0), outputTokens: total.outputTokens + (response?.usage?.outputTokens ?? 0) };
  if (typeof response?.cost === "number" && response.costKnown !== false && !total.costUnknown && (!total.currency || !response.currency || total.currency === response.currency)) {
    next.cost = (total.cost ?? 0) + response.cost;
    if (response.currency) next.currency = response.currency;
  } else {
    next.costUnknown = true;
    delete next.cost;
  }
  return next;
}

/** Sums two totals. */
export function sumVersionUsage(left: VersionUsage, right: VersionUsage): VersionUsage {
  const unknown = Boolean(left.costUnknown || right.costUnknown) || (left.calls > 0 && left.cost === undefined) || (right.calls > 0 && right.cost === undefined);
  return {
    calls: left.calls + right.calls,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    ...(!unknown && (left.cost !== undefined || right.cost !== undefined) ? { cost: (left.cost ?? 0) + (right.cost ?? 0) } : {}),
    ...(left.currency ?? right.currency ? { currency: left.currency ?? right.currency } : {}),
    ...(unknown ? { costUnknown: true } : {}),
  };
}

/** The AI port of the operations on versions: the host's shared client (`AiPort.complete`), with the router's capability of each agent. */
export type VersionAi = (request: AiRequest) => Promise<AiResponse>;

/** A reply that could not be used in any of the attempts of a call: what they cost is said (`spent`). */
export class VersionReplyError extends AiReplyRejectedError {
  constructor(message: string, readonly spent: VersionUsage) {
    super(message);
    this.name = "VersionReplyError";
  }
}

/**
 * One call of an agent with the repair of a reply that cannot be used: a reply the client rejected, or one `read` rejects, is asked again with the reason,
 * within `attempts`. A stop of the host, a failure of the provider or of the transport is thrown as it is (the operation records it and can be resumed);
 * a reply that is never usable is a `VersionReplyError` with what the calls cost. Returns what `read` made of the reply and the usage of every call that
 * answered.
 */
export async function callVersionAgent<T>(
  ai: VersionAi,
  request: AiRequest,
  attempts: number,
  read: (response: AiResponse) => T,
  signal?: AbortSignal,
): Promise<{ value: T; usage: VersionUsage; response: AiResponse }> {
  let usage = emptyVersionUsage();
  let note = "";
  let last = "";
  for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
    throwIfAborted(signal);
    let response: AiResponse;
    try {
      response = await ai(note ? { ...request, user: `${request.user}\n\n${currentRequest(`Your previous reply was rejected: ${note} Answer again, fixing exactly that.`)}` } : request);
    } catch (error) {
      if (!(error instanceof AiReplyRejectedError) || isAbortError(error) || signal?.aborted) throw error;
      usage = addVersionUsage(usage, error);
      last = error.message;
      note = last;
      continue;
    }
    throwIfAborted(signal);
    usage = addVersionUsage(usage, response);
    try {
      return { value: read(response), usage, response };
    } catch (error) {
      if (!(error instanceof AiReplyRejectedError)) throw error;
      last = error.message;
      note = last;
    }
  }
  throw new VersionReplyError(last || "The reply could not be used.", usage);
}

/** The JSON a reply carries: its structured value, or its text parsed. Throws `AiReplyRejectedError` when there is none. */
export function replyJson(response: AiResponse): Record<string, unknown> {
  let value: unknown = response.json;
  if (value === undefined && response.text) {
    try {
      value = JSON.parse(response.text);
    } catch {
      throw new AiReplyRejectedError("The reply is not JSON.");
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new AiReplyRejectedError("The reply is not an object.");
  return value as Record<string, unknown>;
}

/** A list of short texts read from a reply (blank and non-text items left out, each trimmed and cut). */
export function replyList(value: unknown, max = 30, chars = 1500): string[] {
  return (Array.isArray(value) ? value : []).filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => (item.trim().length > chars ? `${item.trim().slice(0, chars - 1)}…` : item.trim())).slice(0, max);
}

/** A text read from a reply, trimmed and cut. */
export function replyText(value: unknown, chars = 4000): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > chars ? `${text.slice(0, chars - 1)}…` : text;
}

/** A tool of the operations: its name, what it is for, and its parameters. */
export function versionTool(name: string, description: string, properties: Record<string, unknown>, required: string[]): AiJsonSchema {
  return { name, description, parameters: { type: "object", properties, required } };
}
