import { parseDocument } from "yaml";
import type { BookFileChange } from "../../book/store.js";
import { teamFamilyOf, type TeamFamily } from "../../team/families.js";
import { wildcardStableId, type WildcardDecision, type WildcardSeverity, type WildcardTarget } from "../../wildcards/ideas.js";
import {
  IDEAS_JOURNAL_FILE,
  IDEAS_JOURNAL_MAX_IDEAS,
  appendIdeasJournal,
  parseIdeasJournal,
  pruneIdeasJournal,
  retainedIdeasEntries,
  serializeIdeasJournal,
  type IdeasJournal,
  type IdeasJournalAuthor,
  type IdeasJournalEntry,
  type IdeasJournalIdea,
} from "../../wildcards/journal.js";
import { IDEAS_ARCHIVE_FILE, IDEAS_ARCHIVE_SUMMARY_MAX_CHARS, mergeIdeasArchives, readIdeasArchive, requireIdeasArchive, serializeIdeasArchive, type IdeasArchive, type IdeasArchiveRecord } from "./archive.js";
import {
  IDEA_DECISION_STATUSES,
  IDEA_HISTORY_MAX_ENTRIES,
  IDEA_LIST_MAX_ITEMS,
  IDEA_ROLES,
  canonicalIdeaRole,
  IDEA_STATUSES,
  IdeasMemoryError,
  ideaAwaitsArchive,
  ideaFingerprint,
  isDecidedIdeaStatus,
  memoryLine,
  memoryMoment,
  readIdeaMemory,
  statusOfDecision,
  withIdeaMemory,
  type IdeaAuthor,
  type IdeaImplementation,
  type IdeaRole,
  type IdeaStatus,
  type IdeaStatusChange,
  type IdeaVerification,
} from "./record.js";
import { clusterIdOf, contentWordsSimilarity, ideaContentWords, IDEA_SIMILARITY_THRESHOLD } from "./similarity.js";

/**
 * What the agents of the book do to the editorial memory: record the ideas a contribution gave (append-only, like the room's consultations),
 * change the status of an idea (with its history), reopen a decided one, compact the journal into the archive so that no decision is ever
 * pruned away, and forget, which only the author does. Every function is pure: it returns the new text (or the changes) for the caller to commit.
 */

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const TITLE_MAX_CHARS = 140;
const TEXT_MAX_CHARS = 2000;

/** Why the journal text cannot be read (`null`: it can, or it is empty): a writer of the memory never writes over it. */
function journalProblem(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const document = parseDocument(raw, { uniqueKeys: false, prettyErrors: false });
    if (document.errors.length) return `${IDEAS_JOURNAL_FILE} is not valid YAML (${document.errors[0].message.split("\n")[0]})`;
    const data: unknown = document.toJS({ maxAliasCount: 0 });
    if (data === null || data === undefined) return null;
    if (typeof data !== "object" || Array.isArray(data)) return `${IDEAS_JOURNAL_FILE} is not a mapping of keys`;
    const entries = (data as Record<string, unknown>).entries;
    if (entries !== undefined && entries !== null && !Array.isArray(entries)) return `entries of ${IDEAS_JOURNAL_FILE} is not a list`;
    return null;
  } catch (error) {
    return `${IDEAS_JOURNAL_FILE} cannot be read (${error instanceof Error ? error.message : String(error)})`;
  }
}

function requireJournal(raw: string | null | undefined): IdeasJournal {
  const problem = journalProblem(raw);
  if (problem) throw new IdeasMemoryError("unreadable", `${problem}: correct it first, nothing was written.`);
  return parseIdeasJournal(raw);
}

// ─── Recording contributions ────────────────────────────────────────────────

/** One idea a contribution gives, from any agent. */
export interface ContributionIdea {
  /** Its id in the journal; absent: made from the contribution, the agent, its place and its title (the same on every machine). */
  id?: string;
  /** The agent that gave it; absent with a family in `persona`: a voice of the team consulted outside a run; absent with neither: the author's own idea. */
  role?: IdeaRole;
  /** The profile of the agent (a reader's name, an auditor's id…) and, for a voice of the team, its family (the old `sentinel` read as `guardian`). */
  persona?: { id?: string; slug?: string; name?: string; group?: TeamFamily | "sentinel" };
  kind?: "idea" | "finding" | "objection" | "preservation" | "connection";
  title?: string;
  idea: string;
  why?: string;
  /** What adopting it changes, in words, or with the chapters and secrets it touches. */
  changes?: string | { chapters?: number[]; secrets?: string[]; summary?: string };
  /** The chapters it is about (besides those of `changes`). */
  chapters?: number[];
  risk?: string;
  audacity?: number;
  evidence?: string;
  severity?: WildcardSeverity;
  /** What it is about, as stable references (`scene:sc-…`, `thread:t-001`). */
  target_refs?: string[];
  /** Where it starts: proposed (the default), or already in review. */
  status?: "proposed" | "in_review";
}

/** A contribution: the ideas one round of one run (or one consultation) gave. */
export interface ContributionInput {
  /** The id of the journal entry; absent: `<run>:r<round>` for a run, else made from the time and the target. */
  id?: string;
  run?: string;
  round?: number;
  /** Who asked: `editorial` for an editorial run. */
  by: IdeasJournalAuthor;
  target: WildcardTarget;
  preset?: string;
  ideas: ContributionIdea[];
}

const ROLE_NAMES: Record<IdeaRole, string> = {
  brainstormer: "Brainstormer",
  provocateur: "Provocateur",
  guardian: "Guardian",
  sentinel: "Guardian",
  weaver: "Plot weaver",
  reader: "Reader",
  auditor: "Auditor",
  director: "Director",
  ghostwriter: "Ghostwriter",
  author: "Author",
  researcher: "Researcher",
};

function chaptersOf(...lists: Array<readonly unknown[] | undefined>): number[] {
  const numbers = lists.flatMap((list) => list ?? []).filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0);
  return [...new Set(numbers)].sort((left, right) => left - right).slice(0, 40);
}

interface BuiltIdea {
  idea: IdeasJournalIdea;
  fingerprint: string;
  author: IdeaAuthor;
}

function buildIdea(item: ContributionIdea, entry: string, index: number, at: string): BuiltIdea {
  const text = memoryLine(item.idea, TEXT_MAX_CHARS);
  if (!text) throw new IdeasMemoryError("invalid", `The idea ${index + 1} of the contribution has no text: nothing was written.`);
  const group = teamFamilyOf(item.persona?.group);
  // The old roles are written as this version names them (a sentinel, the weaver: a Guardian).
  const role: IdeaRole | undefined = item.role && IDEA_ROLES.includes(item.role) ? canonicalIdeaRole(item.role) : group ? undefined : "author";
  const kind = item.kind === "finding" || item.kind === "objection" || item.kind === "preservation" || item.kind === "connection" ? item.kind : "idea";
  const slug = memoryLine(item.persona?.slug, 120) || role || "voice";
  const name = memoryLine(item.persona?.name, 200) || (role ? ROLE_NAMES[role] : slug);
  const personaId = memoryLine(item.persona?.id, 200) || (role ? `role:${role}` : `voice:${slug}`);
  const title = memoryLine(item.title, TITLE_MAX_CHARS) || memoryLine(text, 60);
  const id = item.id && ID.test(item.id) ? item.id : `idea-${wildcardStableId(`${entry}\n${role ?? personaId}\n${slug}\n${index}\n${title}`)}`;
  const changes = typeof item.changes === "object" && item.changes ? item.changes : {};
  const fingerprint = ideaFingerprint({ title, idea: text });
  const author: IdeaAuthor = { ...(role ? { role } : {}), id: personaId, slug, name };
  const refs = [...new Set((item.target_refs ?? []).map((ref) => memoryLine(ref, 600)).filter(Boolean))];
  if (refs.length > IDEA_LIST_MAX_ITEMS) throw new IdeasMemoryError("too_many", `The idea «${title}» names ${refs.length} references: at most ${IDEA_LIST_MAX_ITEMS}. Nothing was written.`);
  const evidence = memoryLine(item.evidence, TEXT_MAX_CHARS);
  const severity = kind === "finding" && item.severity && ["minor", "major", "critical"].includes(item.severity) ? item.severity : undefined;
  const audacity = typeof item.audacity === "number" && Number.isFinite(item.audacity) ? Math.min(10, Math.max(1, Math.round(item.audacity))) : 5;
  const base: IdeasJournalIdea = {
    id,
    kind,
    persona: { id: personaId, slug, name, group: group ?? teamFamilyOf(role) ?? (kind === "idea" ? "provocateur" : "guardian") },
    title,
    idea: text,
    why: memoryLine(item.why, TEXT_MAX_CHARS),
    changes: {
      chapters: chaptersOf(item.chapters, changes.chapters),
      secrets: [...new Set((changes.secrets ?? []).map((secret) => memoryLine(secret, 120)).filter(Boolean))].slice(0, 20),
      summary: memoryLine(typeof item.changes === "string" ? item.changes : changes.summary, TEXT_MAX_CHARS),
    },
    risk: memoryLine(item.risk, TEXT_MAX_CHARS),
    audacity,
    ...(evidence ? { evidence } : {}),
    ...(severity ? { severity } : {}),
    advisory: true,
  };
  const status: IdeaStatus = item.status === "in_review" ? "in_review" : "proposed";
  const history: IdeaStatusChange[] = status === "in_review" ? [{ at, from: "proposed", to: "in_review", by: role ?? slug, reason: "" }] : [];
  return { idea: withIdeaMemory(base, { role, status, history, fingerprint, target_refs: refs, authors: [author] }), fingerprint, author };
}

function sameAuthor(left: IdeaAuthor, right: IdeaAuthor): boolean {
  return (left.role ?? "") === (right.role ?? "") && (left.id ?? "") === (right.id ?? "") && (left.slug ?? "") === (right.slug ?? "");
}

interface Comparable {
  idea: IdeasJournalIdea;
  fingerprint: string;
  cluster?: string;
  words: Set<string>;
}

function comparable(idea: IdeasJournalIdea): Comparable {
  const memo = readIdeaMemory(idea).value;
  return { idea, fingerprint: memo.fingerprint, ...(memo.cluster ? { cluster: memo.cluster } : {}), words: ideaContentWords(`${idea.title} ${idea.idea}`) };
}

/**
 * Puts each new idea without a cluster in the cluster of the first idea it resembles: one of the journal first (its cluster, or the one it
 * starts), else another of the contribution (the earlier of the two starts it). The ideas of the journal are never rewritten. Updates `ideas`.
 */
function assignClusters(journal: IdeasJournal, ideas: IdeasJournalIdea[]): void {
  const ids = new Set(ideas.map((idea) => idea.id));
  const older = journal.entries.flatMap((entry) => entry.ideas).filter((idea) => !ids.has(idea.id)).map(comparable);
  const mine = ideas.map(comparable);
  const alike = (left: Comparable, right: Comparable) => left.fingerprint !== right.fingerprint && contentWordsSimilarity(left.words, right.words) >= IDEA_SIMILARITY_THRESHOLD;
  const startedBy = (entry: Comparable) => clusterIdOf({ ...entry.idea, fingerprint: entry.fingerprint });
  mine.forEach((entry, index) => {
    if (entry.cluster) return;
    const old = older.find((other) => alike(entry, other));
    const peer = old ? undefined : mine.find((other, position) => position !== index && alike(entry, other));
    const cluster = old ? old.cluster ?? startedBy(old) : peer ? peer.cluster ?? startedBy(mine.indexOf(peer) < index ? peer : entry) : undefined;
    if (!cluster) return;
    for (const member of peer && !peer.cluster ? [entry, peer] : [entry]) {
      member.cluster = cluster;
      const position = mine.indexOf(member);
      ideas[position] = withIdeaMemory(ideas[position], { cluster });
    }
  });
}

/**
 * The journal text with a contribution recorded in it: one entry for the contribution (the run, the round, who asked, the target), one idea for
 * each idea given by any agent, each with its role, its status (proposed), its fingerprint and its author. Exact duplicates (the same
 * fingerprint, in the contribution or in the entry it adds to) are one idea that keeps every author; similar ones are put in one cluster (with
 * the ideas of the journal they resemble) and stay apart. Append-only: an entry already there is joined, never rewritten. The journal is pruned
 * like every write (never a decision). Throws `IdeasMemoryError` for a journal that cannot be read (never written over), an idea without text,
 * or more ideas than an entry keeps (`IDEAS_JOURNAL_MAX_IDEAS`).
 */
export function recordContributionIdeas(raw: string | null | undefined, input: ContributionInput, now: Date): string {
  const journal = requireJournal(raw);
  const at = now.toISOString();
  const round = typeof input.round === "number" && Number.isSafeInteger(input.round) && input.round > 0 ? input.round : undefined;
  const run = input.run && ID.test(input.run) ? input.run : undefined;
  const entryId = input.id && ID.test(input.id) ? input.id : run ? `${run}:r${round ?? 0}` : `contribution-${wildcardStableId(`${at}\n${input.by}\n${input.target.kind}\n${input.target.chapter ?? ""}\n${input.target.label}`)}`;
  const existing = journal.entries.find((entry) => entry.id === entryId);
  const ideas: IdeasJournalIdea[] = [];
  const fingerprints: string[] = [];
  const known = (existing?.ideas ?? []).map((idea) => ({ idea, fingerprint: readIdeaMemory(idea).value.fingerprint }));
  input.ideas.forEach((item, index) => {
    const built = buildIdea(item, entryId, index, at);
    const twin = fingerprints.indexOf(built.fingerprint);
    if (twin >= 0) {
      const authors = readIdeaMemory(ideas[twin]).value.authors;
      if (!authors.some((author) => sameAuthor(author, built.author))) ideas[twin] = withIdeaMemory(ideas[twin], { authors: [...authors, built.author] });
      return;
    }
    const recorded = known.find((entry) => entry.fingerprint === built.fingerprint);
    if (recorded) {
      const authors = readIdeaMemory(recorded.idea).value.authors;
      ideas.push(withIdeaMemory(recorded.idea, { authors: authors.some((author) => sameAuthor(author, built.author)) ? authors : [...authors, built.author] }));
      fingerprints.push(built.fingerprint);
      return;
    }
    ideas.push(built.idea);
    fingerprints.push(built.fingerprint);
  });
  const total = new Set([...(existing?.ideas ?? []).map((idea) => idea.id), ...ideas.map((idea) => idea.id)]).size;
  if (total > IDEAS_JOURNAL_MAX_IDEAS) throw new IdeasMemoryError("too_many", `The contribution ${entryId} would hold ${total} ideas: an entry keeps at most ${IDEAS_JOURNAL_MAX_IDEAS}. Record it in parts: nothing was written.`);
  assignClusters(journal, ideas);
  const voices = [...new Set(ideas.map((idea) => idea.persona.slug).filter(Boolean))].slice(0, 20);
  const entry: IdeasJournalEntry = {
    id: entryId,
    at: existing?.at ?? at,
    by: input.by,
    target: input.target,
    ...(input.preset ? { preset: memoryLine(input.preset, 60) } : {}),
    ...(run ? { run } : {}),
    ...(round ? { round } : {}),
    voices,
    ideas,
  };
  return appendIdeasJournal(raw, entry, now);
}

// ─── Statuses ───────────────────────────────────────────────────────────────

/** Who changes the status of an idea, why, and when; what implemented it, who verified it, and the version kept of an adapted idea. */
export interface IdeaStatusInput {
  by: string;
  reason: string;
  at: string;
  implemented_by?: IdeaImplementation;
  verified_by?: IdeaVerification;
  /** For `adapted`: the version of the idea that is kept (the original stays as it was). */
  adaptation?: string;
}

function locate(journal: IdeasJournal, id: string): { entry: number; idea: number } | null {
  for (let entry = 0; entry < journal.entries.length; entry += 1) {
    const idea = journal.entries[entry].ideas.findIndex((value) => value.id === id);
    if (idea >= 0) return { entry, idea };
  }
  return null;
}

function replaced(journal: IdeasJournal, at: { entry: number; idea: number }, idea: IdeasJournalIdea): IdeasJournal {
  return { entries: journal.entries.map((entry, index) => (index === at.entry ? { ...entry, ideas: entry.ideas.map((value, position) => (position === at.idea ? idea : value)) } : entry)) };
}

function verdictOf(status: IdeaStatus): WildcardDecision["verdict"] {
  return status === "accepted" ? "adopted" : status === "adapted" ? "adapted" : "rejected";
}

/** Why a change of status cannot be made (`null`: it can). */
function statusProblem(id: string, from: IdeaStatus, to: IdeaStatus, input: IdeaStatusInput, historyLength: number): string | null {
  if (!IDEA_STATUSES.includes(to)) return `${to} is not a status of an idea`;
  if (!memoryLine(input.by, 120)) return "a change of status says who made it";
  if (!memoryMoment(input.at)) return "a change of status says when it was made (an ISO moment)";
  if (IDEA_DECISION_STATUSES.includes(to) && input.by !== "director" && input.by !== "author") return `only the director or the author decides an idea: ${input.by} cannot make it ${to}`;
  if (to === "adapted" && !memoryLine(input.adaptation)) return "an adapted idea needs the version that is kept (adaptation)";
  if (to === "implemented") {
    if (!["accepted", "adapted", "implemented"].includes(from)) return `only an accepted or adapted idea is implemented: the idea ${id} is ${from}`;
    if (!memoryLine(input.implemented_by?.candidate) && !memoryLine(input.implemented_by?.changeset)) return "an implemented idea says what implemented it: a candidate or a changeset";
  }
  if (to === "verified" && from !== "implemented") return `an idea is verified only once it is implemented: the idea ${id} is ${from}`;
  if (!isDecidedIdeaStatus(to) && isDecidedIdeaStatus(from)) return `the idea ${id} is ${from}: a decided idea goes back to the table only when it is reopened (reopenIdea)`;
  if (historyLength >= IDEA_HISTORY_MAX_ENTRIES) return `the idea ${id} has ${historyLength} changes of status, the most it keeps: its history is never rewritten`;
  return null;
}

/**
 * The journal text with the status of an idea changed: the change goes into its history (never rewritten), a decision of the Director or of the
 * author (accepted, adapted, rejected) is also written as the decision the room has always read, an adaptation keeps the original idea and adds
 * the version kept, and implemented or verified say by what and by whom. Accepted is not implemented, implemented is not verified: each is a
 * change of its own. The same status again is no change. `{ problem }` (in English) when it cannot be made; nothing is written then.
 */
export function setIdeaStatus(raw: string | null | undefined, id: string, status: IdeaStatus, input: IdeaStatusInput): { content: string; idea: IdeasJournalIdea } | { problem: string } {
  const unreadable = journalProblem(raw);
  if (unreadable) return { problem: unreadable };
  const journal = parseIdeasJournal(raw);
  const where = locate(journal, id);
  if (!where) return { problem: `there is no idea ${id} in the journal` };
  const idea = journal.entries[where.entry].ideas[where.idea];
  const memo = readIdeaMemory(idea).value;
  if (memo.status === status) return { content: raw ?? "", idea };
  const problem = statusProblem(id, memo.status, status, input, memo.history.length);
  if (problem) return { problem };
  const at = memoryMoment(input.at)!;
  const by = memoryLine(input.by, 120);
  const reason = memoryLine(input.reason);
  const history = [...memo.history, { at, from: memo.status, to: status, by, reason }];
  const adaptation = memoryLine(input.adaptation);
  const decided = IDEA_DECISION_STATUSES.includes(status)
    ? { decision: { verdict: verdictOf(status), reason, by: by as WildcardDecision["by"], at, ...(status === "adapted" ? { adaptation } : {}) } }
    : {};
  const implemented = status === "implemented" ? { candidate: memoryLine(input.implemented_by?.candidate, 120) || undefined, changeset: memoryLine(input.implemented_by?.changeset, 120) || undefined } : undefined;
  const verification = status === "verified"
    ? { at: memoryMoment(input.verified_by?.at) ?? at, by: memoryLine(input.verified_by?.by, 120) || by, ...(memoryLine(input.verified_by?.evidence) ? { evidence: memoryLine(input.verified_by?.evidence) } : {}) }
    : undefined;
  const next = withIdeaMemory({ ...idea, ...decided }, {
    status,
    history,
    archived_at: undefined,
    ...(implemented ? { implemented_by: Object.fromEntries(Object.entries(implemented).filter(([, value]) => value)) as IdeaImplementation } : {}),
    ...(verification ? { verified_by: verification } : {}),
  });
  return { content: serializeIdeasJournal(replaced(journal, where, next)), idea: next };
}

// ─── Reopening ──────────────────────────────────────────────────────────────

/** Who reopens a decided idea, why, on what new evidence, and when. */
export interface IdeaReopenInput {
  by: string;
  reason: string;
  evidence?: string;
  at: string;
}

function archivedEntry(record: IdeasArchiveRecord, input: IdeaReopenInput, at: string): IdeasJournalEntry {
  const chapter = record.chapters[0];
  const role = record.role;
  const slug = record.voice || role || "voice";
  const kind = record.kind ?? "idea";
  const restored: IdeasJournalIdea = {
    id: record.id,
    kind,
    persona: { id: role ? `role:${role}` : `voice:${slug}`, slug, name: role ? ROLE_NAMES[role] : slug, group: teamFamilyOf(role) ?? (kind === "idea" ? "provocateur" : "guardian") },
    title: record.title,
    idea: record.summary || record.title,
    why: "",
    changes: { chapters: record.chapters, secrets: [], summary: "" },
    risk: "",
    audacity: 5,
    advisory: true,
  };
  const history: IdeaStatusChange[] = [{ at: record.at, from: "proposed", to: record.status, by: record.by || "author", reason: record.reason }];
  return {
    id: `reopen-${record.id}`.slice(0, 100),
    at,
    by: input.by === "author" ? "author" : "editorial",
    target: chapter ? { kind: "chapter", label: record.title, chapter } : { kind: "book", label: record.title },
    voices: [slug],
    ideas: [withIdeaMemory(restored, { role, status: record.status, history, fingerprint: record.fingerprint, target_refs: record.target_refs })],
  };
}

/**
 * A decided idea back on the table: its status proposed again, the decision it had kept in its history (a decision older than the history is
 * written there first), the reopening kept with its reason and evidence, and the decision no longer said to the room. An idea the journal no
 * longer has but the archive does (`archive`) comes back to the journal as a consultation of its own. `{ problem }` for an idea that is not
 * there or not decided.
 */
export function reopenIdea(source: IdeasJournal | string | null | undefined, id: string, input: IdeaReopenInput, archive?: IdeasArchive): { journal: IdeasJournal; content: string; idea: IdeasJournalIdea } | { problem: string } {
  if (typeof source === "string" || source === null || source === undefined) {
    const unreadable = journalProblem(source);
    if (unreadable) return { problem: unreadable };
  }
  let journal = typeof source === "object" && source !== null ? source : parseIdeasJournal(source);
  const at = memoryMoment(input.at);
  const by = memoryLine(input.by, 120);
  if (!at || !by) return { problem: "a reopening says who asked for it and when (an ISO moment)" };
  let where = locate(journal, id);
  if (!where) {
    const record = archive?.records.filter((entry) => entry.id === id).sort((left, right) => (left.at < right.at ? -1 : 1)).at(-1);
    if (!record) return { problem: `there is no idea ${id} in the journal or in the archive` };
    journal = { entries: [...journal.entries, archivedEntry(record, input, at)].sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : left.id.localeCompare(right.id))) };
    where = locate(journal, id)!;
  }
  const idea = journal.entries[where.entry].ideas[where.idea];
  const memo = readIdeaMemory(idea).value;
  if (!isDecidedIdeaStatus(memo.status)) return { problem: `the idea ${id} is not decided (${memo.status}): there is nothing to reopen` };
  const history = [...memo.history];
  const decision = idea.decision;
  if (decision && !history.some((change) => change.at === decision.at && change.to === statusOfDecision(decision))) {
    history.push({ at: decision.at, from: "proposed", to: statusOfDecision(decision), by: decision.by, reason: decision.reason });
    history.sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0));
  }
  if (history.length >= IDEA_HISTORY_MAX_ENTRIES) return { problem: `the idea ${id} has ${history.length} changes of status, the most it keeps` };
  history.push({ at, from: memo.status, to: "proposed", by, reason: memoryLine(input.reason) });
  const evidence = memoryLine(input.evidence);
  const reopened = [...memo.reopened, { at, by, reason: memoryLine(input.reason), ...(evidence ? { evidence } : {}) }];
  if (reopened.length > IDEA_LIST_MAX_ITEMS) return { problem: `the idea ${id} was reopened ${reopened.length - 1} times, the most it keeps` };
  const { decision: _decision, ...rest } = idea;
  const next = withIdeaMemory(rest as IdeasJournalIdea, { status: "proposed", history, reopened, archived_at: undefined });
  const result = replaced(journal, where, next);
  return { journal: result, content: serializeIdeasJournal(result), idea: next };
}

// ─── Compaction ─────────────────────────────────────────────────────────────

function lastEvent(idea: IdeasJournalIdea): { by: string; at: string; reason: string } | null {
  const memo = readIdeaMemory(idea).value;
  const events = [
    ...memo.history.map((change) => ({ by: change.by, at: change.at, reason: change.reason })),
    ...memo.reopened.map((entry) => ({ by: entry.by, at: entry.at, reason: entry.reason })),
    ...(idea.decision ? [{ by: idea.decision.by, at: idea.decision.at, reason: idea.decision.reason }] : []),
  ];
  return events.length ? events.reduce((latest, event) => (event.at > latest.at ? event : latest)) : null;
}

function archiveRecordOf(entry: IdeasJournalEntry, idea: IdeasJournalIdea, now: string): IdeasArchiveRecord {
  const memo = readIdeaMemory(idea).value;
  const event = lastEvent(idea);
  const raw = {
    id: idea.id,
    entry: entry.id,
    kind: idea.kind,
    ...(memo.role ? { role: memo.role } : {}),
    voice: idea.persona.slug,
    title: idea.title,
    summary: memoryLine(idea.idea, IDEAS_ARCHIVE_SUMMARY_MAX_CHARS),
    status: memo.status,
    reason: event?.reason ?? "",
    by: event?.by ?? "",
    at: event?.at ?? entry.at,
    archived_at: now,
    fingerprint: memo.fingerprint,
    target_refs: memo.target_refs,
    chapters: idea.changes.chapters.length ? idea.changes.chapters : entry.target.chapter ? [entry.target.chapter] : [],
    ...(idea.decision?.adaptation && memo.status === "adapted" ? { adaptation: memoryLine(idea.decision.adaptation, IDEAS_ARCHIVE_SUMMARY_MAX_CHARS) } : {}),
  };
  // Read back as the archive reads it, so that a record compacted and a record read from the file are the same value.
  return readIdeasArchive(serializeIdeasArchive({ records: [], forgotten: [], unread: [raw] })).value.records[0];
}

/** How many ideas of consultations past retention hold a decision (or a reopening) the archive has not taken yet: compaction is due when any does. */
export function ideasAwaitingArchive(journal: IdeasJournal, now: Date): number {
  const retained = retainedIdeasEntries(journal, now);
  return journal.entries.filter((entry) => !retained.has(entry.id)).reduce((count, entry) => count + entry.ideas.filter(ideaAwaitsArchive).length, 0);
}

/**
 * The journal compacted into the archive at `now`: every idea of a consultation past retention that holds a decision (or a reopening) not yet
 * archived becomes a compact record of the archive and is marked `archived_at`; then the journal is pruned (a consultation goes once none of its
 * decisions waits for the archive; its undecided ideas go with it). Commit the two together (`ideasMemoryCompactionChanges`). Pure.
 */
export function compactIdeasMemory(journal: IdeasJournal, archive: IdeasArchive, now: Date): { journal: IdeasJournal; archive: IdeasArchive; archived: string[] } {
  const retained = retainedIdeasEntries(journal, now);
  const moment = now.toISOString();
  const records: IdeasArchiveRecord[] = [];
  const entries = journal.entries.map((entry) => {
    if (retained.has(entry.id) || !entry.ideas.some(ideaAwaitsArchive)) return entry;
    return {
      ...entry,
      ideas: entry.ideas.map((idea) => {
        if (!ideaAwaitsArchive(idea)) return idea;
        records.push(archiveRecordOf(entry, idea, moment));
        return withIdeaMemory(idea, { archived_at: moment });
      }),
    };
  });
  const pruned = pruneIdeasJournal({ entries }, now);
  if (!records.length) return { journal: pruned, archive, archived: [] };
  return { journal: pruned, archive: mergeIdeasArchives(archive, { records, forgotten: [], unread: [] }), archived: records.map((record) => record.id) };
}

/**
 * The commit of a compaction: the journal and the archive, each expecting the file as it was read (`null`: none yet), or nothing when no
 * decision waits for the archive. Throws `IdeasMemoryError` when either file cannot be read: neither is ever written over.
 */
export function ideasMemoryCompactionChanges(files: { journal: { content: string; hash: string } | null; archive: { content: string; hash: string } | null }, now: Date): BookFileChange[] {
  const journal = requireJournal(files.journal?.content);
  const archive = requireIdeasArchive(files.archive?.content);
  const result = compactIdeasMemory(journal, archive, now);
  if (!result.archived.length) return [];
  return [
    { path: IDEAS_JOURNAL_FILE, content: serializeIdeasJournal(result.journal), expectedHash: files.journal?.hash ?? null },
    { path: IDEAS_ARCHIVE_FILE, content: serializeIdeasArchive(result.archive), expectedHash: files.archive?.hash ?? null },
  ];
}

// ─── Forgetting ─────────────────────────────────────────────────────────────

/**
 * Ideas deleted from the memory, by the author only (anyone else: `IdeasMemoryError`): out of the journal (their consultation says it forgot
 * them, so that another device's copy does not bring them back) and out of the archive (with a tombstone, for the same reason). The ids found.
 */
export function forgetIdeas(memory: { journal: IdeasJournal; archive: IdeasArchive }, ids: readonly string[], by: string, now: Date): { journal: IdeasJournal; archive: IdeasArchive; forgotten: string[] } {
  if (by !== "author") throw new IdeasMemoryError("not_allowed", `Only the author forgets an idea of the editorial memory: ${by} cannot.`);
  const wanted = new Set(ids);
  const found = new Set<string>();
  const entries = memory.journal.entries.map((entry) => {
    const gone = entry.ideas.filter((idea) => wanted.has(idea.id)).map((idea) => idea.id);
    if (!gone.length) return entry;
    gone.forEach((id) => found.add(id));
    const previous = Array.isArray(entry.extra?.forgotten) ? (entry.extra!.forgotten as unknown[]).filter((value): value is string => typeof value === "string") : [];
    return { ...entry, ideas: entry.ideas.filter((idea) => !wanted.has(idea.id)), extra: { ...(entry.extra ?? {}), forgotten: [...new Set([...previous, ...gone])].sort() } };
  });
  for (const record of memory.archive.records) if (wanted.has(record.id)) found.add(record.id);
  const at = now.toISOString();
  const forgotten = ids.filter((id, index) => found.has(id) && ids.indexOf(id) === index);
  const archive = mergeIdeasArchives(memory.archive, { records: [], forgotten: forgotten.map((id) => ({ id, at, by: "author" as const })), unread: [] });
  return { journal: { entries }, archive, forgotten };
}
