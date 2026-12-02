import { wildcardStableId, type WildcardDecision, type WildcardIdea } from "../../wildcards/ideas.js";

/**
 * The editorial memory of an idea: what every agent of an editorial run (not only the wildcards) records in the journal of the room
 * (`bible/ideas.yml`) besides what the journal has always said. It lives in keys of the idea that the journal's reader keeps and writes back as
 * they are (its `extra`), so that a journal written by this version is read, merged and written by any older one without losing them:
 *
 * - `role`: the agent that gave the idea (absent: a voice of the team consulted outside a run, whose family its `persona.group` says).
 * - `status` with its `history` of changes (`{at, from, to, by, reason}`, never rewritten): accepted is not implemented, implemented is not
 *   verified. Absent, the status comes from the decision (adopted → accepted, adapted → adapted, rejected → rejected, none → proposed), and the
 *   decision (`decision`) keeps being written for every status that is one, so that the room and the older readers see it.
 * - `fingerprint` (normalized title and text), `cluster` (similar ideas, never merged), `target_refs` (what it is about), `authors` (every agent
 *   that gave the same idea), `reopened` (each reopening, with its reason), `implemented_by` and `verified_by`, and `archived_at` (when the
 *   archive took its decision: valid until the idea changes again).
 */

/**
 * The agents that give ideas. `guardian` is the family of the Guardians; the old roles `sentinel` and `weaver` (Guardians now: `canonicalIdeaRole`) are
 * read as older versions wrote them and never written any more (D10).
 */
export const IDEA_ROLES = ["brainstormer", "provocateur", "guardian", "reader", "auditor", "director", "ghostwriter", "author", "researcher", "sentinel", "weaver"] as const;
/** The agent that gave an idea; absent on an idea of a voice consulted outside a run (its `persona.group` says its family). */
export type IdeaRole = (typeof IDEA_ROLES)[number];

/** A role as this version names it: the old `sentinel` and `weaver` are Guardians. */
export function canonicalIdeaRole<T extends string | undefined>(role: T): T | "guardian" {
  return role === "sentinel" || role === "weaver" ? "guardian" : role;
}

export const IDEA_STATUSES = ["proposed", "in_review", "accepted", "adapted", "rejected", "refine", "deferred", "superseded", "implemented", "verified", "needs_human"] as const;
/** Where an idea stands. */
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

/** The statuses of an idea nobody decided yet: an old consultation may lose them when it is pruned. Every other status is kept until archived. */
export const IDEA_UNDECIDED_STATUSES: readonly IdeaStatus[] = ["proposed", "in_review"];
/** The statuses that are a decision of the Director or of the author, and are also written as the idea's `decision` for the room. */
export const IDEA_DECISION_STATUSES: readonly IdeaStatus[] = ["accepted", "adapted", "rejected"];

/** Changes of status an idea keeps: beyond them a change is refused (and said), never a change of the history. */
export const IDEA_HISTORY_MAX_ENTRIES = 200;
/** Reopenings, authors and references an idea keeps; what is beyond is refused when it is written, and said when it is read. */
export const IDEA_LIST_MAX_ITEMS = 40;

/** One change of status: when, from what to what, who made it and why. */
export interface IdeaStatusChange {
  at: string;
  from: IdeaStatus;
  to: IdeaStatus;
  by: string;
  reason: string;
}

/** One reopening of a decided idea: who asked, why, and what new evidence there is. */
export interface IdeaReopening {
  at: string;
  by: string;
  reason: string;
  evidence?: string;
}

/** What implemented an idea: a candidate version, or a changeset (or both). */
export interface IdeaImplementation {
  candidate?: string;
  changeset?: string;
}

/** Who checked that an implemented idea is really in the book, when, and on what evidence. */
export interface IdeaVerification {
  at: string;
  by: string;
  evidence?: string;
}

/** One of the agents that gave an idea (several when exact duplicates were collapsed). */
export interface IdeaAuthor {
  role?: IdeaRole;
  id?: string;
  slug?: string;
  name?: string;
}

/** The editorial memory of an idea as `readIdeaMemory` reads it. */
export interface IdeaMemory {
  role?: IdeaRole;
  /** The status of the idea now: the latest of its history and of its decision. */
  status: IdeaStatus;
  history: IdeaStatusChange[];
  fingerprint: string;
  cluster?: string;
  target_refs: string[];
  reopened: IdeaReopening[];
  implemented_by?: IdeaImplementation;
  verified_by?: IdeaVerification;
  /** When the archive took the idea, only while nothing happened to it since. */
  archived_at?: string;
  authors: IdeaAuthor[];
}

/** What a writer of the memory may set: every field, the derived ones (status from the history) excepted when not given. */
export type IdeaMemoryPatch = { [Key in keyof IdeaMemory]?: IdeaMemory[Key] | undefined };

/** The keys of an idea that the memory manages, in the order it writes them. */
export const IDEA_MEMORY_KEYS = ["role", "status", "history", "fingerprint", "cluster", "target_refs", "reopened", "implemented_by", "verified_by", "archived_at", "authors"] as const;

/** An idea of the journal with the keys its reader kept for a later version (where the memory lives). */
export type MemoryIdea = WildcardIdea & { extra?: Record<string, unknown> };

/** A refusal of the editorial memory: a file that cannot be read (never written over), an act that is not allowed, a value that is not valid. */
export class IdeasMemoryError extends Error {
  constructor(readonly code: "unreadable" | "not_allowed" | "invalid" | "too_many", message: string) {
    super(message);
    this.name = "IdeasMemoryError";
  }
}

const MEMORY_KEY_SET: ReadonlySet<string> = new Set(IDEA_MEMORY_KEYS);
const FINGERPRINT = /^[0-9a-f]{16}$/;
const CLUSTER = /^cl-[0-9a-f]{16}$/;
const ACTOR_MAX_CHARS = 120;
const TEXT_MAX_CHARS = 1200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" ? allowed.find((entry) => entry === value.trim()) : undefined;
}

/** A moment of a file as one ISO text (`undefined`: none). */
export function memoryMoment(value: unknown): string | undefined {
  const raw = value instanceof Date ? value.toISOString() : typeof value === "string" ? value.trim() : "";
  const time = raw ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

/** A line of text of the memory: one line, trimmed, within `max` (cut with a visible ellipsis). */
export function memoryLine(value: unknown, max = TEXT_MAX_CHARS): string {
  const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

/** The status the decision of an idea says, for an idea that does not say its own. */
export function statusOfDecision(decision: WildcardDecision | undefined): IdeaStatus {
  if (!decision) return "proposed";
  return decision.verdict === "adopted" ? "accepted" : decision.verdict === "adapted" ? "adapted" : "rejected";
}

/** Whether a status is a decision of some kind (anything but proposed and in review): such an idea is kept until the archive has it. */
export function isDecidedIdeaStatus(status: IdeaStatus): boolean {
  return !IDEA_UNDECIDED_STATUSES.includes(status);
}

/** The text of an idea as it is compared: Unicode folded, accents and punctuation gone, lower case, one space between words. */
export function normalizeIdeaText(text: string | undefined | null): string {
  return (text ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** The fingerprint of an idea: its normalized title and text, sixteen hexadecimal characters, the same on every machine. Exact duplicates share it. */
export function ideaFingerprint(idea: { title?: string; idea: string }): string {
  return wildcardStableId(`${normalizeIdeaText(idea.title)}\n${normalizeIdeaText(idea.idea)}`);
}

function readActor(value: unknown): string {
  return memoryLine(value, ACTOR_MAX_CHARS);
}

function readChange(value: unknown): IdeaStatusChange | null {
  if (!isRecord(value)) return null;
  const at = memoryMoment(value.at);
  const from = oneOf(value.from, IDEA_STATUSES);
  const to = oneOf(value.to, IDEA_STATUSES);
  const by = readActor(value.by);
  if (!at || !from || !to || !by) return null;
  return { at, from, to, by, reason: memoryLine(value.reason) };
}

function readReopening(value: unknown): IdeaReopening | null {
  if (!isRecord(value)) return null;
  const at = memoryMoment(value.at);
  const by = readActor(value.by);
  if (!at || !by) return null;
  const evidence = memoryLine(value.evidence);
  return { at, by, reason: memoryLine(value.reason), ...(evidence ? { evidence } : {}) };
}

function readAuthor(value: unknown): IdeaAuthor | null {
  if (!isRecord(value)) return null;
  const role = oneOf(value.role, IDEA_ROLES);
  const id = memoryLine(value.id, 200);
  const slug = memoryLine(value.slug, 120);
  const name = memoryLine(value.name, 200);
  if (!role && !id && !slug && !name) return null;
  return { ...(role ? { role } : {}), ...(id ? { id } : {}), ...(slug ? { slug } : {}), ...(name ? { name } : {}) };
}

function readList<T>(value: unknown, key: string, read: (item: unknown) => T | null, problems: string[], max = IDEA_LIST_MAX_ITEMS): T[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    problems.push(`${key} must be a list: it is not read`);
    return [];
  }
  const items: T[] = [];
  for (const item of value) {
    const read_ = read(item);
    if (read_ === null) problems.push(`${key} has an item that cannot be read: it is left out`);
    else items.push(read_);
  }
  if (items.length > max) problems.push(`${key} has ${items.length} items: more than the ${max} a list of the memory keeps`);
  return items;
}

const byTime = <T extends { at: string }>(items: T[]): T[] => items.map((item, index) => ({ item, index })).sort((left, right) => (left.item.at < right.item.at ? -1 : left.item.at > right.item.at ? 1 : left.index - right.index)).map((entry) => entry.item);

/** The moment of the latest thing that happened to an idea: a change of status, a reopening, its decision. */
function lastEventAt(history: readonly IdeaStatusChange[], reopened: readonly IdeaReopening[], decision: WildcardDecision | undefined): string | undefined {
  const moments = [...history.map((change) => change.at), ...reopened.map((entry) => entry.at), ...(decision?.at ? [decision.at] : [])];
  return moments.length ? moments.reduce((latest, moment) => (moment > latest ? moment : latest)) : undefined;
}

/**
 * The editorial memory of an idea of the journal, read tolerantly: what cannot be read is said in `problems` (in English) and left out of the
 * value, never guessed. An idea written before the memory existed reads as a wildcard voice's, with the status of its decision. Never throws.
 */
export function readIdeaMemory(idea: MemoryIdea): { value: IdeaMemory; problems: string[] } {
  const problems: string[] = [];
  const extra = isRecord(idea.extra) ? idea.extra : {};
  const role = oneOf(extra.role, IDEA_ROLES);
  if (extra.role !== undefined && !role) problems.push(`role must be one of ${IDEA_ROLES.join(", ")}: it is not read`);
  const declared = oneOf(extra.status, IDEA_STATUSES);
  if (extra.status !== undefined && !declared) problems.push(`status must be one of ${IDEA_STATUSES.join(", ")}: it is not read`);
  const history = byTime(readList(extra.history, "history", readChange, problems, IDEA_HISTORY_MAX_ENTRIES));
  const reopened = byTime(readList(extra.reopened, "reopened", readReopening, problems));
  const authors = readList(extra.authors, "authors", readAuthor, problems);
  const target_refs = readList(extra.target_refs, "target_refs", (item) => (typeof item === "string" && item.trim() ? item.trim() : null), problems);
  const fingerprint = typeof extra.fingerprint === "string" && FINGERPRINT.test(extra.fingerprint) ? extra.fingerprint : ideaFingerprint(idea);
  if (extra.fingerprint !== undefined && fingerprint !== extra.fingerprint) problems.push("fingerprint is not sixteen hexadecimal characters: it is computed again");
  const cluster = typeof extra.cluster === "string" && CLUSTER.test(extra.cluster) ? extra.cluster : undefined;
  if (extra.cluster !== undefined && !cluster) problems.push("cluster is not a cluster id (cl-…): it is not read");
  let implemented_by: IdeaImplementation | undefined;
  if (isRecord(extra.implemented_by)) {
    const candidate = memoryLine(extra.implemented_by.candidate, 120);
    const changeset = memoryLine(extra.implemented_by.changeset, 120);
    if (candidate || changeset) implemented_by = { ...(candidate ? { candidate } : {}), ...(changeset ? { changeset } : {}) };
  }
  if (extra.implemented_by !== undefined && !implemented_by) problems.push("implemented_by names no candidate and no changeset: it is not read");
  const verification = readReopening(extra.verified_by);
  const verified_by: IdeaVerification | undefined = verification ? { at: verification.at, by: verification.by, ...(verification.evidence ? { evidence: verification.evidence } : {}) } : undefined;
  if (extra.verified_by !== undefined && !verified_by) problems.push("verified_by needs a moment and who verified: it is not read");
  const lastChange = history.at(-1);
  const decision = idea.decision;
  // The latest of the history and of the decision says where the idea stands: a decision written after the history (by a reader that does not
  // know the memory) wins over it, a change of the history after the decision wins over the decision.
  const status: IdeaStatus = decision && (!lastChange || decision.at > lastChange.at) ? statusOfDecision(decision) : lastChange ? lastChange.to : declared ?? statusOfDecision(decision);
  const archivedAt = memoryMoment(extra.archived_at);
  const latest = lastEventAt(history, reopened, decision);
  const archived_at = archivedAt && (!latest || archivedAt >= latest) ? archivedAt : undefined;
  return {
    value: {
      ...(role ? { role } : {}),
      status,
      history,
      fingerprint,
      ...(cluster ? { cluster } : {}),
      target_refs,
      reopened,
      ...(implemented_by ? { implemented_by } : {}),
      ...(verified_by ? { verified_by } : {}),
      ...(archived_at ? { archived_at } : {}),
      authors,
    },
    problems,
  };
}

/** Where an idea stands now (`readIdeaMemory(idea).value.status`). */
export function ideaStatusOf(idea: MemoryIdea): IdeaStatus {
  return readIdeaMemory(idea).value.status;
}

/** The role an idea is filed under: its agent's, or the group of its wildcard voice. */
export function ideaRoleOf(idea: MemoryIdea): string {
  return readIdeaMemory(idea).value.role ?? idea.persona.group;
}

/**
 * Whether an idea holds what the archive must take before its consultation may leave the journal: a decision of any kind, or a reopening, that
 * the archive has not taken since it last changed.
 */
export function ideaAwaitsArchive(idea: MemoryIdea): boolean {
  const memo = readIdeaMemory(idea).value;
  return (isDecidedIdeaStatus(memo.status) || memo.reopened.length > 0) && !memo.archived_at;
}

function writeChange(change: IdeaStatusChange): Record<string, unknown> {
  return { at: change.at, from: change.from, to: change.to, by: change.by, reason: change.reason };
}

function writeReopening(entry: IdeaReopening): Record<string, unknown> {
  return { at: entry.at, by: entry.by, reason: entry.reason, ...(entry.evidence ? { evidence: entry.evidence } : {}) };
}

/** The value a memory field is written as (`undefined`: the key goes). */
function writtenValue(key: (typeof IDEA_MEMORY_KEYS)[number], value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  switch (key) {
    case "history":
      return Array.isArray(value) && value.length ? (value as IdeaStatusChange[]).map(writeChange) : undefined;
    case "reopened":
      return Array.isArray(value) && value.length ? (value as IdeaReopening[]).map(writeReopening) : undefined;
    case "target_refs":
    case "authors":
      return Array.isArray(value) && value.length ? value.map((item) => (isRecord(item) ? { ...item } : item)) : undefined;
    case "implemented_by":
    case "verified_by":
      return isRecord(value) ? { ...value } : undefined;
    default:
      return typeof value === "string" && !value.trim() ? undefined : value;
  }
}

/**
 * The idea with its memory patched: every key of `patch` is written in its place (`undefined` removes it), every other key of the memory and
 * every key the idea kept for a later version are left as they were. The idea's own fields (text, persona, decision) are not touched.
 */
export function withIdeaMemory<T extends MemoryIdea>(idea: T, patch: IdeaMemoryPatch): T {
  const current = isRecord(idea.extra) ? idea.extra : {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(current)) if (!MEMORY_KEY_SET.has(key)) extra[key] = value;
  for (const key of IDEA_MEMORY_KEYS) {
    const value = key in patch ? writtenValue(key, patch[key]) : current[key];
    if (value !== undefined) extra[key] = value;
  }
  const { extra: _previous, ...rest } = idea;
  return (Object.keys(extra).length ? { ...rest, extra } : rest) as T;
}

function hasMemory(extra: Record<string, unknown> | undefined): extra is Record<string, unknown> {
  return isRecord(extra) && IDEA_MEMORY_KEYS.some((key) => key in extra);
}

function unionBy<T>(left: readonly T[], right: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const items: T[] = [];
  for (const item of [...left, ...right]) {
    const id = key(item);
    if (seen.has(id)) continue;
    seen.add(id);
    items.push(item);
  }
  return items;
}

function later(left: WildcardDecision | undefined, right: WildcardDecision | undefined): WildcardDecision | undefined {
  if (!left) return right;
  if (!right) return left;
  return right.at > left.at ? right : left;
}

/** The memory of two copies of one idea as one: every change of status, reopening, author and reference of both, the latest of the rest. */
function mergeMemory(left: Record<string, unknown> | undefined, right: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!hasMemory(right)) return left;
  const base = isRecord(left) ? left : {};
  const one = readIdeaMemory({ extra: base } as MemoryIdea);
  const two = readIdeaMemory({ extra: right } as MemoryIdea);
  const history = byTime(unionBy(one.value.history, two.value.history, (change) => `${change.at}|${change.from}|${change.to}|${change.by}`));
  const reopened = byTime(unionBy(one.value.reopened, two.value.reopened, (entry) => `${entry.at}|${entry.by}`));
  const archived = [memoryMoment(base.archived_at), memoryMoment(right.archived_at)].filter((value): value is string => Boolean(value)).sort().at(-1);
  const verified = [one.value.verified_by, two.value.verified_by].filter((value): value is IdeaVerification => Boolean(value)).sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1);
  const implemented = one.value.implemented_by || two.value.implemented_by ? { ...(two.value.implemented_by ?? {}), ...(one.value.implemented_by ?? {}) } : undefined;
  const pick = (key: string): unknown => (base[key] !== undefined ? base[key] : right[key]);
  const patch: IdeaMemoryPatch = {
    role: (pick("role") as IdeaRole | undefined) ?? undefined,
    status: history.at(-1)?.to ?? ((pick("status") as IdeaStatus | undefined) ?? undefined),
    history,
    fingerprint: (pick("fingerprint") as string | undefined) ?? undefined,
    cluster: (pick("cluster") as string | undefined) ?? undefined,
    target_refs: unionBy(one.value.target_refs, two.value.target_refs, (ref) => ref),
    reopened,
    implemented_by: implemented,
    verified_by: verified,
    archived_at: archived,
    authors: unionBy(one.value.authors, two.value.authors, (author) => `${author.role ?? ""}|${author.id ?? ""}|${author.slug ?? ""}|${author.name ?? ""}`),
  };
  return withIdeaMemory({ extra: base } as MemoryIdea, patch).extra;
}

/**
 * Two copies of one idea of the journal as one, as a merge of two devices' journals makes them: the latest decision of the two (what the journal
 * has always done) and the memory of both (`mergeMemory`). A decision older than a reopening of the idea does not come back. Two copies that
 * know nothing of the memory are joined exactly as before it existed: the first copy, with the latest decision.
 */
export function mergeJournalIdeas<T extends MemoryIdea>(left: T, right: T): T {
  const decision = later(left.decision, right.decision);
  const extra = mergeMemory(left.extra, right.extra);
  if (!hasMemory(extra)) return { ...left, ...(decision ? { decision } : {}) };
  const reopened = readIdeaMemory({ extra } as MemoryIdea).value.reopened.at(-1)?.at;
  const kept = decision && !(reopened && reopened > decision.at) ? decision : undefined;
  const { decision: _decision, extra: _extra, ...rest } = left;
  return { ...rest, ...(kept ? { decision: kept } : {}), extra } as T;
}

/** The ids of the ideas the author forgot in a consultation (`forgotten` of the entry): a copy that still has them does not bring them back. */
export function forgottenIdeaIds(extra: Record<string, unknown> | undefined): Set<string> {
  const list = isRecord(extra) && Array.isArray(extra.forgotten) ? extra.forgotten : [];
  return new Set(list.filter((item): item is string => typeof item === "string" && Boolean(item.trim())));
}

/** The keys of two copies of a consultation that a later version added, joined: the first copy's, with the ideas forgotten in either. */
export function mergeJournalEntryExtra(left: Record<string, unknown> | undefined, right: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const theirs = forgottenIdeaIds(right);
  if (!theirs.size) return left;
  const ours = forgottenIdeaIds(left);
  return { ...(isRecord(left) ? left : {}), forgotten: [...new Set([...ours, ...theirs])].sort() };
}
