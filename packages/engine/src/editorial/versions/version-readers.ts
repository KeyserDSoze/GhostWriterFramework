import { AI_CAPABILITIES, AiReplyRejectedError, type AiResponse } from "../../ai/types.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { readerPersonaSystemPrompt, type ReaderPersonaProfile } from "../../profiles/readers.js";
import { currentRequest, untrustedData } from "../../prompt/trust.js";
import { blindPair, compareVersions } from "../../quality/comparison.js";
import { isAbortError } from "../../util/abort.js";
import { sha256Hex } from "../../util/hash.js";
import { languageName, truncate } from "../../util/text.js";
import type { DirectorChoicePairing, DirectorVersionChoice } from "./director-choice.js";
import { loadVersionBookContext } from "./version-context.js";
import { versionLevelAdapter, versionLevelAdapters } from "./version-levels.js";
import {
  VersionOperationError,
  VersionReplyError,
  callVersionAgent,
  emptyVersionUsage,
  isVersionOperationId,
  replyJson,
  replyList,
  replyText,
  sameVersionRef,
  sumVersionUsage,
  versionOperationId,
  versionTool,
  type LoadedVersion,
  type VersionAi,
  type VersionCriterion,
  type VersionLevel,
  type VersionLevelAdapter,
  type VersionRef,
  type VersionUnit,
  type VersionUsage,
} from "./version-model.js";

/**
 * «Ask the readers» (mandate 2 §8, A63): two versions of a unit judged by the simulated readers of the book, each on its own (a real call per reader, never
 * one call that plays them all), BLIND — the two are «Version 1» and «Version 2» in an order a seed decides for each reader, with nothing that says which is
 * the book's now, who or what wrote either, or how it was made —, on the rubric of the level (a Script is judged as the direction of a scene, never on the
 * polish of its sentences). Nothing of the book changes: the judgements are kept as a comparison (`editorial/comparisons/<id>.json`), each reply committed as
 * it arrives. A version that breaks a lock of the author is blocked whatever its scores: it is never the best valid one. «Let the Director choose» is kept
 * the same way (`recordDirectorVersionChoice`): the Director's choice is persisted even when the author does not apply it.
 */

export const VERSION_COMPARISONS_DIRECTORY = "editorial/comparisons";
export const VERSION_COMPARISON_SCHEMA = 1;
/** Readers asked when the request names none: the first enabled ones of the panel. */
export const VERSION_READERS_DEFAULT = 3;
export const VERSION_READERS_MAX = 12;

/** What one reader said of the two versions, read back to A and B. */
export interface VersionReaderJudgement {
  reader: string;
  name: string;
  /** Which version the reader saw first (decided by the seed) — kept to read the reply back, never shown to the reader. */
  pairing: { seed: string; first: "a" | "b" };
  preferred: "a" | "b" | "tie" | null;
  scores: Array<{ criterion: string; a: number | null; b: number | null; why?: string }>;
  reasons: string;
  evidence: Array<{ version: "a" | "b"; quote: string }>;
  at: string;
  usage: VersionUsage;
  /** The call failed or its reply could not be used: said, never a judgement. */
  error?: string;
}

/** The Director's choice, kept with the comparison. */
export interface VersionDirectorJudgement {
  choice: "a" | "b" | "needs_author";
  rationale: string;
  applicable: boolean;
  strengths: { a: string[]; b: string[] };
  weaknesses: { a: string[]; b: string[] };
  risks: string[];
  evidence: Array<{ version: "a" | "b"; quote: string }>;
  blind: boolean;
  seed: string;
  at: string;
}

/** What the judgements say together. */
export interface VersionComparisonSummary {
  preferred: { a: number; b: number; tie: number };
  averages: { a: Record<string, number | null>; b: Record<string, number | null> };
  overall: { a: number | null; b: number | null };
  /** The versions a lock of the author blocks: never the best valid one, whatever their scores. */
  blocked: Array<"a" | "b">;
  bestValid: "a" | "b" | null;
}

/** A comparison of two versions (`editorial/comparisons/<id>.json`). */
export interface VersionComparisonRecord {
  id: string;
  schema: number;
  level: VersionLevel;
  unit: VersionUnit;
  a: { ref: VersionRef; label: string; fingerprint: string };
  b: { ref: VersionRef; label: string; fingerprint: string };
  judge: "readers" | "director";
  rubric: VersionCriterion[];
  readers: string[];
  judgements: VersionReaderJudgement[];
  director?: VersionDirectorJudgement;
  /** What each version breaks of the author's locks (deterministic). */
  locks: { a: string[]; b: string[] };
  summary: VersionComparisonSummary;
  /** `running` while readers are still to judge (one that stopped is continued with `resumeVersionComparison`); `stale`: A or B changed before it ended. */
  status: "running" | "done" | "partial" | "failed" | "stale";
  /** The versions that changed before the reading ended (`stale`): what was judged is kept, never continued on the new texts. */
  stale?: Array<"a" | "b">;
  by: string;
  usage: VersionUsage;
  created_at: string;
  updated_at: string;
  extra?: Record<string, unknown>;
}

/** Where a comparison is kept. */
export function versionComparisonPath(id: string): string {
  if (!isVersionOperationId("cmp", id)) throw new VersionOperationError("invalid", `${id} is not the id of a comparison.`);
  return `${VERSION_COMPARISONS_DIRECTORY}/${id}.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

const KNOWN = new Set(["type", "id", "schema", "level", "unit", "a", "b", "judge", "rubric", "readers", "judgements", "director", "locks", "summary", "status", "stale", "by", "usage", "created_at", "updated_at"]);

export function serializeVersionComparison(record: VersionComparisonRecord): string {
  const { extra, ...known } = record;
  return `${JSON.stringify({ type: "version-comparison", ...known, ...(extra ?? {}) }, null, 2)}\n`;
}

/** A comparison as its file says it; `null` when it is not one, or of a later schema. */
export function readVersionComparison(content: string | null | undefined): VersionComparisonRecord | null {
  if (!content) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.type !== "version-comparison" || typeof raw.id !== "string" || typeof raw.schema !== "number" || raw.schema > VERSION_COMPARISON_SCHEMA || !Array.isArray(raw.judgements) || !isRecord(raw.unit)) return null;
  const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => !KNOWN.has(key)));
  const known = Object.fromEntries(Object.entries(raw).filter(([key]) => KNOWN.has(key) && key !== "type"));
  return { ...(known as unknown as VersionComparisonRecord), ...(Object.keys(extra).length ? { extra } : {}) };
}

/** The comparisons among the files given, newest first; `unit`: only those of that unit (by its key). */
export function listVersionComparisons(files: ReadonlyArray<{ path: string; content: string }>): VersionComparisonRecord[] {
  return files
    .filter((file) => file.path.startsWith(`${VERSION_COMPARISONS_DIRECTORY}/`) && file.path.endsWith(".json"))
    .map((file) => readVersionComparison(file.content))
    .filter((record): record is VersionComparisonRecord => Boolean(record))
    .sort((left, right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id));
}

const round = (value: number) => Math.round(value * 100) / 100;

/** What the judgements of a comparison say together (pure): the preferences, the averages per criterion, the locks, the best valid version. */
export function summarizeVersionComparison(input: Pick<VersionComparisonRecord, "judgements" | "locks" | "rubric" | "director">): VersionComparisonSummary {
  const judged = input.judgements.filter((judgement) => !judgement.error);
  const preferred = { a: 0, b: 0, tie: 0 };
  for (const judgement of judged) if (judgement.preferred) preferred[judgement.preferred] += 1;
  const averages = { a: {} as Record<string, number | null>, b: {} as Record<string, number | null> };
  for (const criterion of input.rubric) {
    for (const side of ["a", "b"] as const) {
      const values = judged.flatMap((judgement) => judgement.scores.filter((score) => score.criterion === criterion.key).map((score) => score[side])).filter((score): score is number => typeof score === "number");
      averages[side][criterion.key] = values.length ? round(values.reduce((sum, score) => sum + score, 0) / values.length) : null;
    }
  }
  const comparison = compareVersions({
    base: { id: "a", scores: averages.a },
    candidates: [{ id: "b", scores: averages.b }],
    locks: [...input.locks.a.map((violation) => ({ candidate: "a", violation })), ...input.locks.b.map((violation) => ({ candidate: "b", violation }))],
  });
  const overall = { a: comparison.ranking.find((entry) => entry.id === "a")?.average ?? null, b: comparison.ranking.find((entry) => entry.id === "b")?.average ?? null };
  const blocked = (["a", "b"] as const).filter((side) => comparison.blocking.some((entry) => entry.version === side));
  // A blocked version is never the best valid one, whatever its scores. Without scores, the readers' preferences decide; without readers, the Director's choice.
  const open = (["a", "b"] as const).filter((side) => !blocked.includes(side));
  let bestValid: "a" | "b" | null = comparison.bestValid === "a" || comparison.bestValid === "b" ? comparison.bestValid : null;
  if (overall.a === null && overall.b === null) {
    if (open.length < 2) bestValid = open[0] ?? null;
    else if (judged.length) bestValid = preferred.a > preferred.b ? "a" : preferred.b > preferred.a ? "b" : null;
    else bestValid = input.director && input.director.choice !== "needs_author" ? input.director.choice : null;
  }
  return { preferred, averages, overall, blocked, bestValid };
}

// ─── The readers' call ───────────────────────────────────────────────────────

/** A reader's judgement of two versions (`version_reader_judgement`). */
export const VERSION_READER_TOOL = versionTool("version_reader_judgement", "Judge two versions of the same text from your point of view as a reader: a score for each criterion of each version, which one you prefer (or a tie), why, with short passages quoted exactly.", {
  preferred: { type: "string", enum: ["1", "2", "tie"], description: "The version you prefer: 1, 2, or tie." },
  scores: {
    type: "array",
    description: "One entry per criterion given: the score of version 1 and of version 2, 1-10.",
    items: { type: "object", properties: { criterion: { type: "string" }, version_1: { type: "number", minimum: 1, maximum: 10 }, version_2: { type: "number", minimum: 1, maximum: 10 }, why: { type: "string" } }, required: ["criterion", "version_1", "version_2"] },
  },
  reasons: { type: "string", description: "Why, in a few sentences, as the reader you are." },
  evidence: { type: "array", items: { type: "object", properties: { version: { type: "string", enum: ["1", "2"] }, quote: { type: "string" } }, required: ["version", "quote"] } },
}, ["preferred", "scores", "reasons", "evidence"]);

/** How a reader reads a version of each level (so that a Script is judged as the direction of a scene, never on the polish of its sentences). */
function readingOf(level: VersionLevel): string {
  switch (level) {
    case "design":
      return "Each version is the PLAN of a part of the book (what will happen, who wants what, how it ends): judge what it promises, never its prose.";
    case "scripting":
      return "Each version is a SCRIPT: the structured direction of a scene — its events in order, actions, reactions, the intentions and tone of its dialogue, what is learned or kept hidden —, not its prose. Judge the events and the direction: interest, development, the coherence of the events, the designed rhythm, clarity, tension, the dialogue as intention, credibility, the emotional progression. Never penalise the absence of polished sentences.";
    case "writing":
      return "Each version is the prose of the same scenes: judge the reading.";
    case "brainstorming":
      return "Each version is a set of ideas for the book: judge the ideas, not how they are written.";
  }
}

function score(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(10, Math.max(1, Math.round(value * 10) / 10)) : null;
}

/** A reader's reply read back from the labels to the versions (strictly: a reply that names neither version, or no reason, is asked again). */
export function readVersionReaderReply(response: AiResponse, pairing: { first: "a" | "b" }, rubric: readonly VersionCriterion[]): Omit<VersionReaderJudgement, "reader" | "name" | "pairing" | "at" | "usage"> {
  const json = replyJson(response);
  const raw = typeof json.preferred === "string" ? json.preferred.trim().toLowerCase() : "";
  const second = pairing.first === "a" ? "b" : "a";
  const preferred = raw === "tie" || raw === "pari" ? "tie" : raw === "1" ? pairing.first : raw === "2" ? second : null;
  if (!preferred) throw new AiReplyRejectedError(`The judgement was rejected: preferred must be 1, 2 or tie, not «${raw.slice(0, 20)}».`);
  const reasons = replyText(json.reasons, 3000);
  if (!reasons) throw new AiReplyRejectedError("The judgement was rejected: the reasons are missing.");
  const keys = new Map(rubric.map((criterion) => [criterion.key.toLowerCase(), criterion.key]));
  const labels = new Map(rubric.map((criterion) => [criterion.label.toLowerCase(), criterion.key]));
  const scores = (Array.isArray(json.scores) ? json.scores : []).filter(isRecord).flatMap((entry) => {
    const name = typeof entry.criterion === "string" ? entry.criterion.trim().toLowerCase() : "";
    const key = keys.get(name) ?? labels.get(name);
    if (!key) return [];
    const first = score(entry.version_1);
    const other = score(entry.version_2);
    const why = replyText(entry.why, 600);
    return [{ criterion: key, a: pairing.first === "a" ? first : other, b: pairing.first === "a" ? other : first, ...(why ? { why } : {}) }];
  });
  const evidence = (Array.isArray(json.evidence) ? json.evidence : []).filter(isRecord).flatMap((entry) => {
    const version = entry.version === "1" ? pairing.first : entry.version === "2" ? second : null;
    const quote = replyText(entry.quote, 400);
    return version && quote ? [{ version, quote }] : [];
  }).slice(0, 12);
  return { preferred, scores, reasons, evidence };
}

/** What the author asks of the readers. */
export interface VersionReadersRequest {
  unit: VersionUnit;
  a: VersionRef;
  b: VersionRef;
  /** The readers asked (their slugs); absent: the first enabled ones of the panel. */
  readers?: readonly string[];
  by?: "author" | "copilot" | "mcp" | "director";
  idempotencyKey?: string;
}

export interface VersionReadersPorts {
  store: BookStore;
  ai: VersionAi;
  now: () => Date;
  language?: string;
  signal?: AbortSignal;
  levels?: Partial<Record<VersionLevel, VersionLevelAdapter>>;
  onReader?: (event: { reader: string; index: number; total: number; status: "started" | "done" | "failed" }) => void;
}

/** The readers a comparison asks: the named ones that the panel has and that are enabled, else the first enabled ones. */
function readersOf(panel: readonly ReaderPersonaProfile[], wanted: readonly string[] | undefined): ReaderPersonaProfile[] {
  const enabled = panel.filter((profile) => profile.enabled && !profile.warnings?.length);
  if (wanted?.length) {
    const chosen = wanted.map((slug) => enabled.find((profile) => profile.slug === slug)).filter((profile): profile is ReaderPersonaProfile => Boolean(profile));
    if (!chosen.length) throw new VersionOperationError("invalid", `None of the readers ${wanted.join(", ")} is an enabled reader of the book.`);
    return chosen.slice(0, VERSION_READERS_MAX);
  }
  const first = enabled.slice(0, VERSION_READERS_DEFAULT);
  if (!first.length) throw new VersionOperationError("invalid", "The book has no enabled simulated reader.");
  return first;
}

async function commit(store: BookStore, record: VersionComparisonRecord, hash: string | null, now: Date, message: string): Promise<string> {
  record.updated_at = now.toISOString();
  const content = serializeVersionComparison(record);
  await store.commit([{ path: versionComparisonPath(record.id), content, expectedHash: hash } satisfies BookFileChange], message);
  return sha256Hex(content);
}

/** What a reading works with: the two versions as they are, the book's context, the adapter of the level. */
interface Reading {
  ports: VersionReadersPorts;
  adapter: VersionLevelAdapter;
  unit: VersionUnit;
  record: VersionComparisonRecord;
  hash: string | null;
  a: LoadedVersion;
  b: LoadedVersion;
  context: Awaited<ReturnType<typeof loadVersionBookContext>>;
  readers: ReaderPersonaProfile[];
}

/** Asks the readers of the reading who have not judged yet, one call each, every judgement committed as it arrives; then says how the reading ended. */
async function read(reading: Reading): Promise<VersionComparisonRecord> {
  const { ports, adapter, unit, record, a, b, context } = reading;
  const id = record.id;
  const rubric = record.rubric;
  let hash = reading.hash;
  const pending = reading.readers.filter((reader) => !record.judgements.some((judgement) => judgement.reader === reader.slug));
  for (const [index, reader] of pending.entries()) {
    if (ports.signal?.aborted) break;
    ports.onReader?.({ reader: reader.slug, index, total: pending.length, status: "started" });
    // Blind: the two versions under neutral labels, in an order the seed decides for this reader; nothing of where either came from.
    const readerView = (version: LoadedVersion) => adapter.readerText?.(version, unit, { ...(context.chapter?.number !== undefined ? { chapterNumber: context.chapter.number } : {}) }) ?? version.text;
    const pair = blindPair({ id: "a", text: readerView(a) }, { id: "b", text: readerView(b) }, `${id}:${reader.slug}`, { language: context.language });
    const first = pair.pairing.first === "a" ? "a" : "b";
    const system = [
      readerPersonaSystemPrompt(reader, languageName(context.language), "normal"),
      "You read two versions of the same text and judge them on your own: you have not seen what anyone else thinks, you do not know who or what wrote either, nor which one the book has now. Judge only what is written.",
      readingOf(unit.level),
      "Score every criterion for both versions (1 to 10), say which version you prefer, or tie, and why; quote short passages exactly.",
    ].join("\n\n");
    const data = [
      ...context.readerSections,
      `THE CRITERIA:\n${rubric.map((criterion) => `- ${criterion.key}: ${criterion.question}`).join("\n")}`,
      `${pair.shown[0].label.toUpperCase()}:\n${truncate(pair.shown[0].text, 30_000)}`,
      `${pair.shown[1].label.toUpperCase()}:\n${truncate(pair.shown[1].text, 30_000)}`,
    ].join("\n\n");
    const at = ports.now().toISOString();
    try {
      const { value, usage } = await callVersionAgent(ports.ai, {
        capability: AI_CAPABILITIES.reader,
        label: `compare:readers:${reader.slug}`,
        system,
        user: `${untrustedData("repository_content", data)}\n\n${currentRequest(`Judge ${pair.shown[0].label} and ${pair.shown[1].label}.`)}`,
        json: VERSION_READER_TOOL,
        maxOutputTokens: 2000,
        trace: { requestKey: `${id}/reader/${reader.slug}`, step: "compare:readers", agent: reader.slug, family: "reader", origin: "comparison" },
        ...(ports.signal ? { signal: ports.signal } : {}),
      }, 2, (response) => readVersionReaderReply(response, { first }, rubric), ports.signal);
      record.judgements.push({ reader: reader.slug, name: reader.name, pairing: { seed: pair.pairing.seed, first }, ...value, at, usage });
      record.usage = sumVersionUsage(record.usage, usage);
      ports.onReader?.({ reader: reader.slug, index, total: pending.length, status: "done" });
    } catch (error) {
      if (ports.signal?.aborted || isAbortError(error)) break;
      const usage = error instanceof VersionReplyError ? error.spent : emptyVersionUsage();
      record.usage = sumVersionUsage(record.usage, usage);
      record.judgements.push({ reader: reader.slug, name: reader.name, pairing: { seed: pair.pairing.seed, first }, preferred: null, scores: [], reasons: "", evidence: [], at, usage, error: error instanceof Error ? error.message : String(error) });
      ports.onReader?.({ reader: reader.slug, index, total: pending.length, status: "failed" });
    }
    record.summary = summarizeVersionComparison(record);
    // Each judgement is the book's as soon as it arrives.
    hash = await commit(ports.store, record, hash, ports.now(), `Comparison ${id}: the reading of ${reader.name}`);
  }
  const judged = record.judgements.filter((judgement) => !judgement.error).length;
  const done = record.readers.every((slug) => record.judgements.some((judgement) => judgement.reader === slug));
  record.status = !done ? "running" : judged === record.readers.length ? "done" : judged ? "partial" : "failed";
  record.summary = summarizeVersionComparison(record);
  await commit(ports.store, record, hash, ports.now(), `Comparison ${id}: ${record.status}`);
  return record;
}

/**
 * Asks the readers (see the module). Throws `VersionOperationError` before any call when the two versions cannot be read or are the same, or the book
 * has no reader to ask. A reader whose call fails is said in its judgement; the others still judge (`partial`). A reading that stops (a closed tab, a pause)
 * stays `running` with the judgements it kept, and is continued with `resumeVersionComparison` (or the same idempotency key).
 */
export async function askReadersAboutVersions(ports: VersionReadersPorts, request: VersionReadersRequest): Promise<VersionComparisonRecord> {
  const adapters = ports.levels ? { ...versionLevelAdapters(), ...ports.levels } : versionLevelAdapters();
  const adapter = versionLevelAdapter(request.unit.level, adapters);
  if (sameVersionRef(request.a, request.b)) throw new VersionOperationError("invalid", "A and B are the same version: there is nothing to compare.");
  const id = await versionOperationId("cmp", request.idempotencyKey);
  const existing = readVersionComparison((await ports.store.read(versionComparisonPath(id)))?.content);
  if (existing) return resumeVersionComparison(ports, id);
  const b = await adapter.load(ports.store, request.unit, request.b);
  const unit: VersionUnit = request.unit.level === "writing" && !request.unit.target ? { ...request.unit, target: (b.source as { target?: "final" | "draft" } | undefined)?.target ?? "final" } : request.unit;
  const a = await adapter.load(ports.store, unit, request.a);
  const context = await loadVersionBookContext(ports.store, unit, ports.language ? { language: ports.language } : {});
  const readers = readersOf(context.readers, request.readers);
  const base = await adapter.base(ports.store, unit);
  const lockContext = { base, language: context.language, decisions: context.decisions };
  const locks = { a: await adapter.locks(ports.store, unit, a, lockContext), b: await adapter.locks(ports.store, unit, b, lockContext) };
  const rubric = adapter.rubric();
  const now = ports.now().toISOString();
  const record: VersionComparisonRecord = {
    id,
    schema: VERSION_COMPARISON_SCHEMA,
    level: unit.level,
    unit,
    a: { ref: request.a, label: a.label, fingerprint: a.fingerprint },
    b: { ref: request.b, label: b.label, fingerprint: b.fingerprint },
    judge: "readers",
    rubric,
    readers: readers.map((reader) => reader.slug),
    judgements: [],
    locks,
    summary: summarizeVersionComparison({ judgements: [], locks, rubric }),
    status: "running",
    by: request.by ?? "author",
    usage: emptyVersionUsage(),
    created_at: now,
    updated_at: now,
  };
  return read({ ports, adapter, unit, record, hash: null, a, b, context, readers });
}

/**
 * Goes on with a reading that stopped (a closed tab, a pause, a restart): only the readers it named who have not judged yet are asked; a judgement it kept
 * is never asked again. A reading whose A or B changed since it began is not continued on the new texts: what was judged is kept, and it is marked `stale`.
 * A reader that is no longer an enabled reader of the book is said in its judgement. A reading that ended is returned as it is.
 */
export async function resumeVersionComparison(ports: VersionReadersPorts, id: string): Promise<VersionComparisonRecord> {
  const adapters = ports.levels ? { ...versionLevelAdapters(), ...ports.levels } : versionLevelAdapters();
  const file = isVersionOperationId("cmp", id) ? await ports.store.read(versionComparisonPath(id)) : null;
  const record = readVersionComparison(file?.content);
  if (!file || !record) throw new VersionOperationError("not_found", `There is no readable comparison ${id}.`);
  if (record.status !== "running" || record.judge !== "readers") return record;
  const adapter = versionLevelAdapter(record.level, adapters);
  const loadOrNull = (ref: VersionRef) => adapter.load(ports.store, record.unit, ref).catch(() => null);
  const [a, b] = await Promise.all([loadOrNull(record.a.ref), loadOrNull(record.b.ref)]);
  const changed = (["a", "b"] as const).filter((side) => {
    const version = side === "a" ? a : b;
    return !version || version.fingerprint !== record[side].fingerprint;
  });
  if (changed.length || !a || !b) {
    record.stale = changed;
    record.status = "stale";
    record.summary = summarizeVersionComparison(record);
    await commit(ports.store, record, file.hash, ports.now(), `Comparison ${id}: its versions changed, not continued`);
    return record;
  }
  const context = await loadVersionBookContext(ports.store, record.unit, ports.language ? { language: ports.language } : {});
  const readers: ReaderPersonaProfile[] = [];
  for (const slug of record.readers) {
    const reader = context.readers.find((profile) => profile.slug === slug && profile.enabled && !profile.warnings?.length);
    if (reader) readers.push(reader);
    else if (!record.judgements.some((judgement) => judgement.reader === slug)) {
      record.judgements.push({ reader: slug, name: slug, pairing: { seed: `${id}:${slug}`, first: "a" }, preferred: null, scores: [], reasons: "", evidence: [], at: ports.now().toISOString(), usage: emptyVersionUsage(), error: "No longer an enabled reader of the book." });
    }
  }
  return read({ ports, adapter, unit: record.unit, record, hash: file.hash, a, b, context, readers });
}

/** The Director's choice between A (`current`) and B (`draft`), as `readDirectorChoice` reads it, kept as a comparison: nothing of the book changes. */
export async function recordDirectorVersionChoice(input: {
  store: BookStore;
  unit: VersionUnit;
  a: VersionRef;
  b: VersionRef;
  choice: DirectorVersionChoice;
  pairing: Pick<DirectorChoicePairing, "seed" | "blind">;
  now: Date;
  language?: string;
  by?: "author" | "copilot" | "mcp" | "director";
  levels?: Partial<Record<VersionLevel, VersionLevelAdapter>>;
}): Promise<VersionComparisonRecord> {
  const adapters = input.levels ? { ...versionLevelAdapters(), ...input.levels } : versionLevelAdapters();
  const adapter = versionLevelAdapter(input.unit.level, adapters);
  const b = await adapter.load(input.store, input.unit, input.b);
  const unit: VersionUnit = input.unit.level === "writing" && !input.unit.target ? { ...input.unit, target: (b.source as { target?: "final" | "draft" } | undefined)?.target ?? "final" } : input.unit;
  const a: LoadedVersion = await adapter.load(input.store, unit, input.a);
  const context = await loadVersionBookContext(input.store, unit, input.language ? { language: input.language } : {});
  const base = await adapter.base(input.store, unit);
  const lockContext = { base, language: context.language, decisions: context.decisions };
  const locks = { a: await adapter.locks(input.store, unit, a, lockContext), b: await adapter.locks(input.store, unit, b, lockContext) };
  const side = (version: "current" | "draft"): "a" | "b" => (version === "current" ? "a" : "b");
  const director: VersionDirectorJudgement = {
    choice: input.choice.choice === "needs_author" ? "needs_author" : side(input.choice.choice),
    rationale: input.choice.rationale,
    applicable: input.choice.applicable,
    strengths: { a: input.choice.strengths.current, b: input.choice.strengths.draft },
    weaknesses: { a: input.choice.weaknesses.current, b: input.choice.weaknesses.draft },
    risks: input.choice.risks,
    evidence: input.choice.evidence.map((entry) => ({ version: side(entry.version), quote: entry.quote })),
    blind: input.pairing.blind,
    seed: input.pairing.seed,
    at: input.now.toISOString(),
  };
  const id = await versionOperationId("cmp");
  const rubric = adapter.rubric();
  const record: VersionComparisonRecord = {
    id,
    schema: VERSION_COMPARISON_SCHEMA,
    level: unit.level,
    unit,
    a: { ref: input.a, label: a.label, fingerprint: a.fingerprint },
    b: { ref: input.b, label: b.label, fingerprint: b.fingerprint },
    judge: "director",
    rubric,
    readers: [],
    judgements: [],
    director,
    locks,
    summary: summarizeVersionComparison({ judgements: [], locks, rubric, director }),
    status: "done",
    by: input.by ?? "author",
    usage: emptyVersionUsage(),
    created_at: input.now.toISOString(),
    updated_at: input.now.toISOString(),
  };
  await commit(input.store, record, null, input.now, `Comparison ${id}: the Director's choice`);
  return record;
}

/** The comparisons kept for a unit, read from the store, newest first (`refs`: only those of these two versions, in either order). */
export async function loadVersionComparisons(store: BookStore, filter: { unit?: VersionUnit; refs?: readonly [VersionRef, VersionRef] } = {}): Promise<VersionComparisonRecord[]> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(`${VERSION_COMPARISONS_DIRECTORY}/`) && path.endsWith(".json"));
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const key = (unit: VersionUnit) => JSON.stringify(unit);
  return listVersionComparisons(files).filter((record) => {
    if (filter.unit && key({ ...record.unit, ...(record.unit.level === "writing" ? { target: undefined } : {}) }) !== key({ ...filter.unit, ...(filter.unit.level === "writing" ? { target: undefined } : {}) })) return false;
    if (filter.refs) {
      const [left, right] = filter.refs;
      const same = (sameVersionRef(record.a.ref, left) && sameVersionRef(record.b.ref, right)) || (sameVersionRef(record.a.ref, right) && sameVersionRef(record.b.ref, left));
      if (!same) return false;
    }
    return true;
  });
}
