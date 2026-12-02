import type { BibleDecisions } from "../../book/bible.js";
import { isItalian, truncate } from "../../util/text.js";
import type { IdeasJournal, IdeasJournalEntry, IdeasJournalIdea } from "../../wildcards/journal.js";
import type { IdeasArchive, IdeasArchiveRecord } from "./archive.js";
import { canonicalIdeaRole, ideaFingerprint, readIdeaMemory, type IdeaStatus } from "./record.js";
import { similarIdeas } from "./similarity.js";

/**
 * What an agent is told of the editorial memory: one view of the ideas of the journal, of the records of the archive and of the decisions of the
 * Bible (`memoryRecords`), the ones that matter for what it works on, ranked (`memoryForTarget`: the same target first, then the same chapter,
 * then the whole book; an accepted idea not yet in the text, a rejection with its reason and a locked decision before the rest), and a compact
 * block of them for a prompt (`memoryBlock`): the state of each and its rationale, never the whole history.
 */

/** Records a selection holds unless asked otherwise, and the most it may hold. */
export const MEMORY_RECORDS_DEFAULT_LIMIT = 30;
export const MEMORY_RECORDS_MAX_LIMIT = 200;
/** Characters the lines of a memory block may take unless asked otherwise. */
export const MEMORY_BLOCK_MAX_CHARS = 4000;
const SUMMARY_CHARS = 220;
const REASON_CHARS = 220;

/** One thing the memory remembers: an idea of the journal, a record of the archive, or a decision of the Bible. */
export interface MemoryRecord {
  source: "journal" | "archive" | "decision";
  id: string;
  /** The consultation it came from (journal and archive). */
  entry?: string;
  fingerprint: string;
  title: string;
  summary: string;
  status: IdeaStatus;
  /** Why it stands where it stands: the reason of its latest decision, or why it was proposed. */
  reason: string;
  /** Who made its latest decision (or who proposed it), and when. */
  by: string;
  at: string;
  /** The role it is filed under: its agent's, or the group of its wildcard voice. Absent for a decision of the Bible. */
  role?: string;
  voice?: string;
  kind: "idea" | "finding" | "objection" | "preservation" | "connection" | "decision";
  target_refs: string[];
  chapters: number[];
  cluster?: string;
  adaptation?: string;
  /** Proposed again after a decision. */
  reopened: boolean;
  /** A locked decision of the Bible. */
  locked?: boolean;
}

/** Where the memory is read from: the journal, the archive and, when given, the decisions of the Bible. */
export interface MemorySources {
  journal: IdeasJournal;
  archive?: IdeasArchive | null;
  decisions?: Pick<BibleDecisions, "decisions"> | null;
}

function recordOfIdea(entry: IdeasJournalEntry, idea: IdeasJournalIdea): MemoryRecord {
  const memo = readIdeaMemory(idea).value;
  const events = [
    ...memo.history.map((change) => ({ by: change.by, at: change.at, reason: change.reason })),
    ...memo.reopened.map((reopening) => ({ by: reopening.by, at: reopening.at, reason: reopening.reason })),
    ...(idea.decision ? [{ by: idea.decision.by, at: idea.decision.at, reason: idea.decision.reason }] : []),
  ];
  const last = events.length ? events.reduce((latest, event) => (event.at > latest.at ? event : latest)) : null;
  const chapters = idea.changes.chapters.length ? idea.changes.chapters : entry.target.chapter ? [entry.target.chapter] : [];
  return {
    source: "journal",
    id: idea.id,
    entry: entry.id,
    fingerprint: memo.fingerprint,
    title: idea.title,
    summary: idea.idea,
    status: memo.status,
    reason: last?.reason || idea.why,
    by: last?.by || idea.persona.name || idea.persona.slug,
    at: last?.at ?? entry.at,
    role: canonicalIdeaRole(memo.role) ?? idea.persona.group,
    voice: idea.persona.slug,
    kind: idea.kind,
    target_refs: memo.target_refs,
    chapters,
    ...(memo.cluster ? { cluster: memo.cluster } : {}),
    ...(idea.decision?.adaptation && memo.status === "adapted" ? { adaptation: idea.decision.adaptation } : {}),
    reopened: memo.reopened.length > 0 && !memo.history.some((change) => change.at > memo.reopened.at(-1)!.at && change.to !== "proposed" && change.to !== "in_review"),
  };
}

function recordOfArchive(record: IdeasArchiveRecord): MemoryRecord {
  return {
    source: "archive",
    id: record.id,
    ...(record.entry ? { entry: record.entry } : {}),
    fingerprint: record.fingerprint,
    title: record.title,
    summary: record.summary,
    status: record.status,
    reason: record.reason,
    by: record.by,
    at: record.at,
    ...(record.role ? { role: canonicalIdeaRole(record.role) } : record.kind === "finding" ? { role: "guardian" } : {}),
    ...(record.voice ? { voice: record.voice } : {}),
    kind: record.kind ?? "idea",
    target_refs: record.target_refs,
    chapters: record.chapters,
    ...(record.adaptation ? { adaptation: record.adaptation } : {}),
    reopened: false,
  };
}

/**
 * Every record of the memory: each idea of the journal (its live state), each idea of the archive the journal no longer has (its latest record),
 * and each decision of the Bible (a locked one is binding). In order of the journal, then of the archive, then of the Bible.
 */
export function memoryRecords(sources: MemorySources): MemoryRecord[] {
  const records: MemoryRecord[] = [];
  const live = new Set<string>();
  for (const entry of sources.journal.entries) {
    for (const idea of entry.ideas) {
      live.add(idea.id);
      records.push(recordOfIdea(entry, idea));
    }
  }
  const archived = new Map<string, IdeasArchiveRecord>();
  for (const record of sources.archive?.records ?? []) {
    if (live.has(record.id)) continue;
    const known = archived.get(record.id);
    if (!known || record.at > known.at) archived.set(record.id, record);
  }
  for (const record of archived.values()) records.push(recordOfArchive(record));
  for (const decision of sources.decisions?.decisions ?? []) {
    records.push({
      source: "decision",
      id: decision.id,
      fingerprint: ideaFingerprint({ title: "", idea: decision.decision }),
      title: decision.id,
      summary: decision.decision,
      status: decision.status === "locked" ? "accepted" : "in_review",
      reason: decision.reason,
      by: decision.by,
      at: decision.date,
      kind: "decision",
      target_refs: [...decision.secrets.map((secret) => `secret:${secret}`)],
      chapters: decision.chapters,
      reopened: false,
      ...(decision.status === "locked" ? { locked: true } : {}),
    });
  }
  return records;
}

/** Whether a candidate idea was rejected before, with the record and its reason; and the rejected ideas it only resembles (similar, not the same). */
export interface RejectionCheck {
  rejected: boolean;
  record?: MemoryRecord;
  reason?: string;
  similar: MemoryRecord[];
}

/**
 * Whether an idea was rejected before and is not to be proposed again: the latest decision on the same idea (the same fingerprint, in the journal
 * or in the archive) is a rejection, and no reopening came after it. A merely proposed copy does not count. The rejected ideas that are only
 * similar are listed apart (`similar`): similarity is not identity, and never blocks.
 */
export function isRejectedBefore(candidate: { id?: string; title?: string; idea: string } | string, journal: IdeasJournal, archive?: IdeasArchive | null): RejectionCheck {
  const fingerprint = typeof candidate === "string" ? candidate : ideaFingerprint(candidate);
  const own = typeof candidate === "string" ? undefined : candidate.id;
  const records = memoryRecords({ journal, archive }).filter((record) => record.id !== own);
  const same = records.filter((record) => record.fingerprint === fingerprint && (record.status !== "proposed" && record.status !== "in_review" ? true : record.reopened));
  const latest = same.reduce<MemoryRecord | undefined>((best, record) => (!best || record.at > best.at ? record : best), undefined);
  const similar = typeof candidate === "string"
    ? []
    : records.filter((record) => record.status === "rejected" && record.fingerprint !== fingerprint && similarIdeas(candidate, { title: record.title, idea: record.summary }));
  if (latest && latest.status === "rejected") return { rejected: true, record: latest, reason: latest.reason, similar };
  return { rejected: false, ...(latest ? { record: latest } : {}), similar };
}

/** What a selection is about and how much of it is wanted. */
export interface MemoryQuery {
  /** The references of what is worked on (`scene:sc-…`, `chapter:ch-…`): the records about the same come first. */
  targetRefs?: readonly string[];
  /** Its chapters: the records about the same chapters come next. */
  chapters?: readonly number[];
  /** Only the records of these roles (an agent's role, or `provocateur`/`guardian` for the voices of the team; the old `sentinel` and `weaver` are `guardian`). */
  roles?: readonly string[];
  /** Only the records in these statuses. */
  statuses?: readonly IdeaStatus[];
  limit?: number;
  /** Characters the lines of the block may take (`MEMORY_BLOCK_MAX_CHARS`). */
  maxChars?: number;
  /** The language the lines are measured in (the block's). */
  language?: string;
}

/** The records a selection keeps, ranked, and how many more were relevant and left out (never in silence). */
export interface MemorySelection {
  records: MemoryRecord[];
  omitted: number;
}

function importance(record: MemoryRecord): number {
  if (record.source === "decision") return record.locked ? 3 : 2;
  switch (record.status) {
    case "accepted":
    case "adapted":
    case "needs_human":
      return 3;
    case "rejected":
      return record.reason ? 3 : 2;
    case "refine":
    case "deferred":
    case "in_review":
      return 2;
    case "proposed":
      return record.reopened ? 2 : 1;
    case "implemented":
      return 1;
    default:
      return 0;
  }
}

/** The records of the memory that matter for a target, ranked: the same target, the same chapter, then the book; within each, what matters most first, then the latest. */
export function memoryForTarget(sources: MemorySources, query: MemoryQuery = {}): MemorySelection {
  const refs = new Set((query.targetRefs ?? []).map((ref) => ref.trim()).filter(Boolean));
  const chapters = new Set(query.chapters ?? []);
  const scoped = refs.size > 0 || chapters.size > 0;
  const relevance = (record: MemoryRecord): number => {
    if (record.target_refs.some((ref) => refs.has(ref))) return 3;
    if (record.chapters.some((chapter) => chapters.has(chapter))) return 2;
    if (!record.target_refs.length && !record.chapters.length) return 1;
    return scoped ? 0 : 1;
  };
  const ranked = memoryRecords(sources)
    .filter((record) => !query.roles || (record.role !== undefined && query.roles.map((role) => canonicalIdeaRole(role)).includes(canonicalIdeaRole(record.role))))
    .filter((record) => !query.statuses || query.statuses.includes(record.status))
    .map((record) => ({ record, relevance: relevance(record), importance: importance(record) }))
    .filter((entry) => entry.relevance > 0)
    .sort((left, right) => right.relevance - left.relevance || right.importance - left.importance || (left.record.at < right.record.at ? 1 : left.record.at > right.record.at ? -1 : 0) || left.record.id.localeCompare(right.record.id))
    .map((entry) => entry.record);
  const limit = Math.min(MEMORY_RECORDS_MAX_LIMIT, Math.max(1, Math.floor(query.limit ?? MEMORY_RECORDS_DEFAULT_LIMIT)));
  const budget = Math.max(1, Math.floor(query.maxChars ?? MEMORY_BLOCK_MAX_CHARS));
  const records: MemoryRecord[] = [];
  let used = 0;
  for (const record of ranked) {
    if (records.length >= limit) break;
    const size = memoryRecordLine(record, query.language ?? "en").length + 1;
    if (records.length && used + size > budget) break;
    records.push(record);
    used += size;
  }
  return { records, omitted: ranked.length - records.length };
}

function statusLabel(record: MemoryRecord, it: boolean): string {
  if (record.source === "decision") return record.locked ? (it ? "decisione bloccata" : "locked decision") : it ? "decisione aperta" : "open decision";
  if (record.status === "proposed" && record.reopened) return it ? "riaperta" : "reopened";
  const labels: Record<IdeaStatus, [string, string]> = {
    proposed: ["proposed", "proposta"],
    in_review: ["in review", "in esame"],
    accepted: ["accepted, not yet implemented", "accettata, non ancora realizzata"],
    adapted: ["adapted, not yet implemented", "adattata, non ancora realizzata"],
    rejected: ["rejected", "scartata"],
    refine: ["to refine", "da rifinire"],
    deferred: ["deferred", "rimandata"],
    superseded: ["superseded", "superata"],
    implemented: ["implemented, not yet verified", "realizzata, non ancora verificata"],
    verified: ["verified", "verificata"],
    needs_human: ["needs the author", "serve l'autore"],
  };
  return labels[record.status][it ? 1 : 0];
}

/** One record as a line of the block: its state, title and text, the version kept, why, who and when, and what it is about. */
export function memoryRecordLine(record: MemoryRecord, language: string): string {
  const it = isItalian(language);
  const scope = [
    record.chapters.length ? (it ? `${record.chapters.length > 1 ? "capitoli" : "capitolo"} ${record.chapters.join(", ")}` : `${record.chapters.length > 1 ? "chapters" : "chapter"} ${record.chapters.join(", ")}`) : "",
    ...record.target_refs,
  ].filter(Boolean).join("; ");
  const kept = record.adaptation ? ` — ${it ? "tenuta così" : "kept as"}: ${truncate(record.adaptation, SUMMARY_CHARS)}` : "";
  const why = record.reason ? ` — ${it ? "perché" : "why"}: ${truncate(record.reason, REASON_CHARS)}` : "";
  const who = [record.by, record.at.slice(0, 10)].filter(Boolean).join(", ");
  return `- [${statusLabel(record, it)}] «${record.title}»: ${truncate(record.summary, SUMMARY_CHARS)}${kept}${why}${who ? ` (${who})` : ""}${scope ? ` [${scope}]` : ""}`;
}

/**
 * The memory as a block of a prompt, in the language given: a heading that says how to use it, then one line for each record (`memoryRecordLine`),
 * and how many more were left out. Deterministic; `""` when there is nothing to say.
 */
export function memoryBlock(selection: MemorySelection | readonly MemoryRecord[], language: string): string {
  const records = Array.isArray(selection) ? (selection as readonly MemoryRecord[]) : (selection as MemorySelection).records;
  const omitted = Array.isArray(selection) ? 0 : (selection as MemorySelection).omitted;
  if (!records.length) return "";
  const it = isItalian(language);
  const heading = it
    ? "MEMORIA EDITORIALE (ciò che è già stato proposto e deciso qui, il più rilevante per primo: non riproporre ciò che è stato scartato senza prove nuove; ciò che è stato accettato e non è ancora nel testo resta da fare; una decisione bloccata non si contraddice mai):"
    : "EDITORIAL MEMORY (what was already proposed and decided here, the most relevant first: do not propose again what was rejected unless you bring new evidence; what was accepted and is not yet in the text is still to do; a locked decision is never contradicted):";
  const more = omitted > 0 ? [it ? `(… e altre ${omitted} non mostrate.)` : `(… and ${omitted} more not shown.)`] : [];
  return [heading, ...records.map((record) => memoryRecordLine(record, language)), ...more].join("\n");
}
