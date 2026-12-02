import { Document, parseDocument } from "yaml";
import { WILDCARD_RECORD_KINDS, WILDCARD_SEVERITIES, WILDCARD_TARGET_KINDS, WILDCARD_VERDICTS, type WildcardDecider, type WildcardDecision, type WildcardIdea, type WildcardRecordKind, type WildcardTarget } from "./ideas.js";
import { teamFamilyOf, type TeamFamily } from "../team/families.js";
import { forgottenIdeaIds, ideaAwaitsArchive, mergeJournalEntryExtra, mergeJournalIdeas } from "../editorial/memory/record.js";

/**
 * The journal of the ideas (`bible/ideas.yml`, in the Story Bible): every consultation of the voices of the editorial team (the Provocateurs and the
 * Guardians) and every contribution of an editorial run, with what each voice gave and what was decided of it (adopted, adapted or rejected, why, and by
 * whom: the Director in the autopilot, the author in the table of the ideas). It is the readable history and a memory: the voices are told the ideas
 * already rejected, so that they do not give them again; nothing decides from it, and a book without it loses only its history.
 *
 * The family of a voice (`persona.group`) is `provocateur` or `guardian`; what older versions wrote (`sentinel`, the old checking group) is read as a
 * Guardian, and an idea whose group this version does not know is read in the family its role or its kind says, never left out: a sync merge of two
 * copies never loses an idea for its group (D10).
 *
 * - One entry a consultation: `id`, `at`, `by` (who asked: the author, the Copilot, Brainstorming, the autopilot), the target, the voices, the ideas.
 * - Mergeable: two copies are one by putting their consultations together (by `id`), and an idea that two copies decided keeps the latest decision.
 * - Versioned and kind to what comes later: the file says `version`; a key this version does not know, in a consultation or in an idea, is kept and
 *   written back as it was.
 * - Small: the consultations of the last `IDEAS_JOURNAL_KEEP_DAYS` days, at most the newest `IDEAS_JOURNAL_MAX_ENTRIES`, each with at most
 *   `IDEAS_JOURNAL_MAX_IDEAS` ideas. A consultation past them that still holds a decision the archive of the editorial memory has not taken
 *   (`editorial/memory/`) is kept by every prune: pruning never loses a decision.
 * - Shared by every agent: an editorial run records its contributions here too (`by: editorial`, its `run` and `round`), and the editorial memory
 *   of an idea (its role, status, history, reopenings…, see `editorial/memory/record.ts`) lives in keys this reader keeps as they are.
 */

export const IDEAS_JOURNAL_FILE = "bible/ideas.yml";
export const IDEAS_JOURNAL_VERSION = 1;
export const IDEAS_JOURNAL_KEEP_DAYS = 365;
export const IDEAS_JOURNAL_MAX_ENTRIES = 300;
export const IDEAS_JOURNAL_MAX_IDEAS = 40;

/** Who asked: the author, the Copilot, Brainstorming, the autopilot, or an editorial run (whose agents' contributions the entry records). */
export type IdeasJournalAuthor = "author" | "copilot" | "brainstorming" | "autopilot" | "editorial";
export const IDEAS_JOURNAL_AUTHORS: readonly IdeasJournalAuthor[] = ["author", "copilot", "brainstorming", "autopilot", "editorial"];

/** An idea of the journal, with the keys a later version added (where the editorial memory lives), kept and written back as they were. */
export type IdeasJournalIdea = WildcardIdea & { extra?: Record<string, unknown> };

export interface IdeasJournalEntry {
  id: string;
  at: string;
  by: IdeasJournalAuthor;
  target: WildcardTarget;
  /** The preset the voices came from, when they did. */
  preset?: string;
  /** The editorial run the contribution belongs to, and its round, when an editorial run recorded it. */
  run?: string;
  round?: number;
  /** The slugs of the voices asked. */
  voices: string[];
  ideas: IdeasJournalIdea[];
  /** Keys this version does not know, kept. */
  extra?: Record<string, unknown>;
}

export interface IdeasJournal {
  entries: IdeasJournalEntry[];
}

const DAY_MS = 86_400_000;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const ENTRY_KEYS = new Set(["id", "at", "by", "target", "preset", "voices", "ideas"]);
const IDEA_KEYS = new Set(["id", "kind", "persona", "title", "idea", "why", "changes", "risk", "audacity", "evidence", "severity", "answers", "advisory", "decision"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown, max = 2000): string {
  if (typeof value !== "string") return typeof value === "number" ? String(value) : "";
  const clean = value.trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function moment(value: unknown): string | undefined {
  const raw = value instanceof Date ? value.toISOString() : typeof value === "string" ? value.trim() : "";
  const time = raw ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" ? allowed.find((entry) => entry === value) : undefined;
}

function extraOf(source: Record<string, unknown>, known: ReadonlySet<string>): Record<string, unknown> | undefined {
  const extra = Object.fromEntries(Object.entries(source).filter(([key]) => !known.has(key)));
  return Object.keys(extra).length ? extra : undefined;
}

function readDecision(value: unknown): WildcardDecision | undefined {
  if (!isRecord(value)) return undefined;
  const verdict = oneOf(value.verdict, WILDCARD_VERDICTS);
  const by = oneOf<WildcardDecider>(value.by, ["director", "author"]);
  const at = moment(value.at);
  if (!verdict || !by || !at) return undefined;
  const adaptation = text(value.adaptation);
  return { verdict, reason: text(value.reason), by, at, ...(adaptation ? { adaptation } : {}) };
}

function readTarget(value: unknown): WildcardTarget | undefined {
  if (!isRecord(value)) return undefined;
  const kind = oneOf(value.kind, WILDCARD_TARGET_KINDS);
  if (!kind) return undefined;
  const chapter = typeof value.chapter === "number" && Number.isSafeInteger(value.chapter) && value.chapter > 0 ? value.chapter : undefined;
  const paragraph = typeof value.paragraph === "number" && Number.isSafeInteger(value.paragraph) && value.paragraph > 0 ? value.paragraph : undefined;
  return { kind, label: text(value.label, 200), ...(chapter ? { chapter } : {}), ...(paragraph ? { paragraph } : {}) };
}

/** The kinds that a Guardian gives, or that older versions filed with the checking voices: an idea of no known family with such a kind is a Guardian's. */
const GUARDIAN_KINDS = new Set(["finding", "objection", "preservation", "connection"]);

/** The family an idea is filed in: its group (the old names as aliases), else the family of its role, else the one its kind falls in. */
function familyOfIdea(group: unknown, role: unknown, kind: string): TeamFamily {
  return teamFamilyOf(group) ?? teamFamilyOf(role) ?? (GUARDIAN_KINDS.has(kind) ? "guardian" : "provocateur");
}

function readIdea(value: unknown): (WildcardIdea & { extra?: Record<string, unknown> }) | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" && ID.test(value.id) ? value.id : undefined;
  const idea = text(value.idea);
  const persona = isRecord(value.persona) ? value.persona : {};
  if (!id || !idea) return null;
  const kind: WildcardRecordKind = oneOf(value.kind, WILDCARD_RECORD_KINDS) ?? "idea";
  const group = familyOfIdea(persona.group, value.role, kind);
  // A group of a later version this one does not know is kept as it was written (`group_as_written`), so that writing the idea back never changes it.
  const written = typeof persona.group === "string" && persona.group !== group && teamFamilyOf(persona.group) === undefined ? persona.group : undefined;
  const changes = isRecord(value.changes) ? value.changes : {};
  const severity = oneOf(value.severity, WILDCARD_SEVERITIES);
  const decision = readDecision(value.decision);
  const evidence = text(value.evidence);
  const audacity = typeof value.audacity === "number" && Number.isFinite(value.audacity) ? Math.min(10, Math.max(1, Math.round(value.audacity))) : 5;
  const extra = extraOf(value, IDEA_KEYS);
  const answers = typeof value.answers === "string" && ID.test(value.answers) ? value.answers : undefined;
  return {
    id,
    kind,
    persona: { id: text(persona.id, 200), slug: text(persona.slug, 120), name: text(persona.name, 200), group, ...(written ? { group_as_written: written } : {}) } as WildcardIdea["persona"],
    title: text(value.title, 200),
    idea,
    why: text(value.why),
    changes: {
      chapters: Array.isArray(changes.chapters) ? changes.chapters.filter((entry): entry is number => typeof entry === "number" && Number.isSafeInteger(entry) && entry > 0).slice(0, 40) : [],
      secrets: Array.isArray(changes.secrets) ? changes.secrets.map((entry) => text(entry, 120)).filter(Boolean).slice(0, 20) : [],
      summary: text(changes.summary),
    },
    risk: text(value.risk),
    audacity,
    ...(evidence ? { evidence } : {}),
    ...(severity ? { severity } : {}),
    ...(answers ? { answers } : {}),
    advisory: true,
    ...(decision ? { decision } : {}),
    ...(extra ? { extra } : {}),
  };
}

function readEntry(value: unknown): IdeasJournalEntry | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" && ID.test(value.id) ? value.id : undefined;
  const at = moment(value.at);
  const by = oneOf(value.by, IDEAS_JOURNAL_AUTHORS);
  const target = readTarget(value.target);
  if (!id || !at || !by || !target) return null;
  const ideas = Array.isArray(value.ideas) ? value.ideas.map(readIdea).filter((entry): entry is IdeasJournalIdea => entry !== null).slice(0, IDEAS_JOURNAL_MAX_IDEAS) : [];
  const voices = Array.isArray(value.voices) ? value.voices.map((entry) => text(entry, 120)).filter(Boolean).slice(0, 20) : [];
  const preset = text(value.preset, 60);
  // The run and the round of an editorial contribution; a value that is not one stays among the keys this version does not know, as it was.
  const run = typeof value.run === "string" && ID.test(value.run) ? value.run : undefined;
  const round = typeof value.round === "number" && Number.isSafeInteger(value.round) && value.round > 0 ? value.round : undefined;
  const known = new Set([...ENTRY_KEYS, ...(run ? ["run"] : []), ...(round ? ["round"] : [])]);
  const extra = extraOf(value, known);
  return { id, at, by, target, ...(preset ? { preset } : {}), ...(run ? { run } : {}), ...(round ? { round } : {}), voices, ideas, ...(extra ? { extra } : {}) };
}

/** The journal as the file says it, read tolerantly: a file that is not YAML is an empty journal, an entry or an idea that is not one is left out. Never throws. */
export function parseIdeasJournal(raw: string | null | undefined): IdeasJournal {
  if (!raw?.trim()) return { entries: [] };
  let data: unknown;
  try {
    const document = parseDocument(raw, { uniqueKeys: false, prettyErrors: false });
    if (document.errors.length) return { entries: [] };
    data = document.toJS({ maxAliasCount: 0 });
  } catch {
    return { entries: [] };
  }
  const entries = isRecord(data) && Array.isArray(data.entries) ? data.entries.map(readEntry).filter((entry): entry is IdeasJournalEntry => entry !== null) : [];
  return { entries: ordered(entries) };
}

/**
 * The entries by `id` in order of time; two copies of one entry are one, their ideas put together, each keeping its latest decision and the
 * editorial memory of both (`mergeJournalIdeas`); an idea the author forgot in either copy (`forgotten`) does not come back.
 */
function ordered(entries: IdeasJournalEntry[]): IdeasJournalEntry[] {
  const byId = new Map<string, IdeasJournalEntry>();
  for (const entry of entries) {
    const known = byId.get(entry.id);
    if (!known) {
      const forgotten = forgottenIdeaIds(entry.extra);
      byId.set(entry.id, { ...entry, ideas: forgotten.size ? entry.ideas.filter((idea) => !forgotten.has(idea.id)) : [...entry.ideas] });
      continue;
    }
    const extra = mergeJournalEntryExtra(known.extra, entry.extra);
    const forgotten = forgottenIdeaIds(extra);
    const ideas = new Map(known.ideas.map((idea) => [idea.id, idea]));
    for (const idea of entry.ideas) {
      const before = ideas.get(idea.id);
      ideas.set(idea.id, before ? mergeJournalIdeas(before, idea) : idea);
    }
    const kept = forgotten.size ? [...ideas.values()].filter((idea) => !forgotten.has(idea.id)) : [...ideas.values()];
    byId.set(entry.id, { ...known, ...(extra ? { extra } : {}), ideas: kept.slice(0, IDEAS_JOURNAL_MAX_IDEAS) });
  }
  return [...byId.values()].sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : left.id.localeCompare(right.id)));
}

/** Two copies of the journal (or more) as one: every consultation once, every idea with its latest decision. */
export function mergeIdeasJournals(...journals: ReadonlyArray<IdeasJournal | string | null | undefined>): IdeasJournal {
  const read = journals.map((journal) => (typeof journal === "object" && journal !== null ? journal : parseIdeasJournal(journal)));
  return { entries: ordered(read.flatMap((journal) => journal.entries)) };
}

/** The ids of the entries (in order of time already) within retention at `now`. */
function retainedIds(entries: readonly IdeasJournalEntry[], now: Date): Set<string> {
  const oldest = now.getTime() - IDEAS_JOURNAL_KEEP_DAYS * DAY_MS;
  return new Set(entries.filter((entry) => Date.parse(entry.at) >= oldest).slice(-IDEAS_JOURNAL_MAX_ENTRIES).map((entry) => entry.id));
}

/** The ids of the consultations within retention at `now`: those of the last `IDEAS_JOURNAL_KEEP_DAYS` days, at most the newest `IDEAS_JOURNAL_MAX_ENTRIES`. */
export function retainedIdeasEntries(journal: IdeasJournal, now: Date = new Date()): Set<string> {
  return retainedIds(ordered(journal.entries), now);
}

/**
 * The consultations the journal keeps at `now`: those within retention (`retainedIdeasEntries`), and those past it while one of their ideas holds a
 * decision (or a reopening) that the archive of the editorial memory has not taken yet (`archived_at`), so that pruning never loses a decision. Their
 * undecided ideas go with them, once the archive has taken the rest.
 */
export function pruneIdeasJournal(journal: IdeasJournal, now: Date = new Date()): IdeasJournal {
  const entries = ordered(journal.entries);
  const retained = retainedIds(entries, now);
  return { entries: entries.filter((entry) => retained.has(entry.id) || entry.ideas.some(ideaAwaitsArchive)) };
}

const HEADER = [
  " The journal of the ideas: every consultation of the Provocateurs and the Guardians, and the contributions of the editorial runs, with what was decided of each.",
  ` Narrarium writes it with every consultation and keeps the last ${IDEAS_JOURNAL_KEEP_DAYS} days (at most ${IDEAS_JOURNAL_MAX_ENTRIES} consultations).`,
  " Nothing here is applied by itself, and nothing decides from it: deleting it loses only the history.",
].join("\n");

function writeIdea(idea: WildcardIdea & { extra?: Record<string, unknown> }): Record<string, unknown> {
  // A group of a later version is written back as it was read (`group_as_written`): this version never changes what it does not know.
  const { group_as_written: written, ...persona } = idea.persona as WildcardIdea["persona"] & { group_as_written?: string };
  return {
    id: idea.id,
    kind: idea.kind,
    persona: written ? { ...persona, group: written } : persona,
    title: idea.title,
    idea: idea.idea,
    why: idea.why,
    changes: idea.changes,
    risk: idea.risk,
    audacity: idea.audacity,
    ...(idea.evidence ? { evidence: idea.evidence } : {}),
    ...(idea.severity ? { severity: idea.severity } : {}),
    ...(idea.answers ? { answers: idea.answers } : {}),
    advisory: true,
    ...(idea.decision ? { decision: { ...idea.decision } } : {}),
    ...(idea.extra ?? {}),
  };
}

export function serializeIdeasJournal(journal: IdeasJournal): string {
  const data = {
    version: IDEAS_JOURNAL_VERSION,
    entries: journal.entries.map((entry) => ({
      id: entry.id,
      at: entry.at,
      by: entry.by,
      target: entry.target,
      ...(entry.preset ? { preset: entry.preset } : {}),
      ...(entry.run ? { run: entry.run } : {}),
      ...(entry.round ? { round: entry.round } : {}),
      voices: entry.voices,
      ideas: entry.ideas.map(writeIdea),
      ...(entry.extra ?? {}),
    })),
  };
  // Never anchors and aliases for objects shared between ideas (a persona, a target): the reader refuses aliases, and would read nothing.
  const document = new Document(data, { aliasDuplicateObjects: false });
  document.commentBefore = HEADER;
  return document.toString({ lineWidth: 0 });
}

/**
 * The journal text with `entry` in it (a new consultation, or decisions on one already there), pruned at `now`. The prune never drops a
 * consultation that holds a decision the archive of the editorial memory has not taken.
 */
export function appendIdeasJournal(raw: string | null | undefined, entry: IdeasJournalEntry, now: Date = new Date()): string {
  return serializeIdeasJournal(pruneIdeasJournal(mergeIdeasJournals(raw, { entries: [entry] }), now));
}

/** The ideas the voices gave and somebody rejected, newest first, for the voices to be told not to give them again. */
export function rejectedIdeas(journal: IdeasJournal, max = 20): string[] {
  const rejected = journal.entries.flatMap((entry) => entry.ideas.filter((idea) => idea.decision?.verdict === "rejected").map((idea) => ({ at: idea.decision!.at, title: idea.title || idea.idea })));
  return rejected.sort((left, right) => (left.at < right.at ? 1 : -1)).slice(0, max).map((entry) => entry.title);
}
