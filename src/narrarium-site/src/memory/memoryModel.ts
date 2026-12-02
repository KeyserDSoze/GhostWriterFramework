import {
  MEMORY_RECORDS_DEFAULT_LIMIT,
  canonicalIdeaRole,
  clusterIdeas,
  isDecidedIdeaStatus,
  memoryBlock,
  memoryForTarget,
  memoryRecords,
  readIdeaMemory,
  type BibleDecisions,
  type IdeaAuthor,
  type IdeaImplementation,
  type IdeaReopening,
  type IdeaStatus,
  type IdeaStatusChange,
  type IdeaVerification,
  type IdeasArchive,
  type IdeasArchiveRecord,
  type IdeasJournal,
  type IdeasJournalAuthor,
  type MemoryRecord,
  type WildcardDecision,
  type WildcardRecordKind,
  type WildcardTarget,
} from "narrarium-engine";

/**
 * What the view of the editorial memory shows of the engine's memory: one record for each idea of the journal and for each idea the archive keeps
 * and the journal no longer has (the engine's `memoryRecords` decides which, and what each says of its latest decision), with everything that
 * tells where it came from; how the records are filtered, grouped (the engine's similarity, never a merge) and paged; and what the author may do
 * with each. Nothing here decides: the engine refuses what is not allowed when it is asked.
 */

export const MEMORY_PAGE_SIZE = 50;
/** Records compared pair by pair for the groups of similar ideas the journal did not group itself. */
export const MEMORY_CLUSTER_LIMIT = 400;

export interface MemoryItem {
  /** Unique in the view: the source, the consultation and the idea. */
  key: string;
  source: "journal" | "archive";
  id: string;
  /** The consultation (journal entry) it came from. */
  entry?: string;
  run?: string;
  round?: number;
  /** Who asked the consultation. */
  askedBy?: IdeasJournalAuthor;
  /** When it was recorded (the consultation), or decided (an archived record). */
  recordedAt: string;
  target?: WildcardTarget;
  /** An idea or an objection (a Provocateur), what a Guardian defends or connects, a finding (an auditor, or an old record). */
  kind: WildcardRecordKind;
  /** The agent's role, or the family of its voice (the old sentinel and weaver read as guardian). */
  role?: string;
  /** The profile that gave it (a name may be missing for an archived record: its slug says it). */
  persona?: { name: string; slug: string };
  /** Every agent that gave the same idea. */
  authors: IdeaAuthor[];
  title: string;
  text: string;
  why: string;
  risk: string;
  evidence: string;
  severity?: string;
  changes: string;
  chapters: number[];
  targetRefs: string[];
  status: IdeaStatus;
  /** Proposed again after a decision, and not decided since. */
  reopened: boolean;
  /** The reason, the author and the moment of its latest decision (empty when nobody decided anything of it). */
  reason: string;
  decidedBy: string;
  decidedAt: string;
  adaptation?: string;
  decision?: WildcardDecision;
  history: IdeaStatusChange[];
  reopenings: IdeaReopening[];
  implementedBy?: IdeaImplementation;
  verifiedBy?: IdeaVerification;
  archivedAt?: string;
  cluster?: string;
  fingerprint: string;
  /** The archive's records of this idea: every one for an idea of the journal, the earlier ones for an archived idea. */
  archived: IdeasArchiveRecord[];
  problems: string[];
  /** The latest thing that happened to it. */
  lastAt: string;
}

export type MemoryWhere = "all" | "journal" | "archive";

export interface MemoryFilters {
  where: MemoryWhere;
  status: string;
  kind: string;
  role: string;
  profile: string;
  /** `""`: any; `"none"`: not from a run; else a run id. */
  run: string;
  round: string;
  /** `""`, `"book"`, `"chapter:<n>"`, `"scene:<chapter>.<scene>"` or `"ref:<reference>"`. */
  target: string;
  query: string;
  /** Only the records of one group of similar ideas. */
  cluster: string;
}

export const EMPTY_MEMORY_FILTERS: MemoryFilters = { where: "all", status: "", kind: "", role: "", profile: "", run: "", round: "", target: "", query: "", cluster: "" };

/** What the author may do with a record. */
export type MemoryAction = "accepted" | "adapted" | "rejected" | "deferred" | "reopen" | "implemented" | "verified";
/** The decisions an open record may receive. */
export const MEMORY_DECISIONS = ["accepted", "adapted", "rejected", "deferred"] as const;

const latest = (moments: Array<string | undefined>): string => moments.filter((moment): moment is string => Boolean(moment)).reduce((best, moment) => (moment > best ? moment : best), "");

function sortedByTime<T extends { at: string }>(items: readonly T[]): T[] {
  return [...items].sort((left, right) => (left.at < right.at ? -1 : left.at > right.at ? 1 : 0));
}

/**
 * Every record of the memory, newest first: the ideas of the journal (their live state) and the ideas the archive keeps that the journal no longer
 * has (their latest record, the earlier ones with it).
 */
export function buildMemoryItems(journal: IdeasJournal, archive: IdeasArchive): MemoryItem[] {
  const records = memoryRecords({ journal, archive });
  const live = new Map<string, MemoryRecord>();
  for (const record of records) if (record.source === "journal") live.set(`${record.entry ?? ""}\n${record.id}`, record);
  const archivedById = new Map<string, IdeasArchiveRecord[]>();
  for (const record of archive.records) archivedById.set(record.id, [...(archivedById.get(record.id) ?? []), record]);
  const items: MemoryItem[] = [];

  for (const entry of journal.entries) {
    for (const idea of entry.ideas) {
      const { value: memo, problems } = readIdeaMemory(idea);
      const record = live.get(`${entry.id}\n${idea.id}`);
      const decided = memo.history.length > 0 || memo.reopened.length > 0 || Boolean(idea.decision);
      const chapters = record?.chapters ?? (idea.changes.chapters.length ? idea.changes.chapters : entry.target.chapter ? [entry.target.chapter] : []);
      items.push({
        key: `journal:${entry.id}:${idea.id}`,
        source: "journal",
        id: idea.id,
        entry: entry.id,
        ...(entry.run ? { run: entry.run } : {}),
        ...(entry.round ? { round: entry.round } : {}),
        askedBy: entry.by,
        recordedAt: entry.at,
        target: entry.target,
        kind: idea.kind,
        role: canonicalIdeaRole(memo.role ?? idea.persona.group),
        persona: { name: idea.persona.name || idea.persona.slug, slug: idea.persona.slug },
        authors: memo.authors,
        title: idea.title || idea.idea,
        text: idea.idea,
        why: idea.why,
        risk: idea.risk,
        evidence: idea.evidence ?? "",
        ...(idea.severity ? { severity: idea.severity } : {}),
        changes: idea.changes.summary,
        chapters,
        targetRefs: memo.target_refs,
        status: memo.status,
        reopened: record?.reopened ?? false,
        reason: decided ? record?.reason ?? "" : "",
        decidedBy: decided ? record?.by ?? "" : "",
        decidedAt: decided ? record?.at ?? "" : "",
        ...(record?.adaptation ? { adaptation: record.adaptation } : {}),
        ...(idea.decision ? { decision: idea.decision } : {}),
        history: memo.history,
        reopenings: memo.reopened,
        ...(memo.implemented_by ? { implementedBy: memo.implemented_by } : {}),
        ...(memo.verified_by ? { verifiedBy: memo.verified_by } : {}),
        ...(memo.archived_at ? { archivedAt: memo.archived_at } : {}),
        ...(memo.cluster ? { cluster: memo.cluster } : {}),
        fingerprint: memo.fingerprint,
        archived: sortedByTime(archivedById.get(idea.id) ?? []),
        problems,
        lastAt: latest([entry.at, record?.at, ...memo.history.map((change) => change.at), ...memo.reopened.map((reopening) => reopening.at)]),
      });
    }
  }

  for (const record of records) {
    if (record.source !== "archive") continue;
    const all = sortedByTime(archivedById.get(record.id) ?? []);
    const full = all.filter((value) => value.at === record.at).pop();
    if (!full) continue;
    items.push({
      key: `archive:${record.id}`,
      source: "archive",
      id: record.id,
      ...(full.entry ? { entry: full.entry } : {}),
      recordedAt: full.at,
      kind: full.kind ?? "idea",
      role: canonicalIdeaRole(record.role ?? (full.kind === "idea" || full.kind === "objection" ? "provocateur" : "guardian")),
      ...(full.voice ? { persona: { name: full.voice, slug: full.voice } } : {}),
      authors: [],
      title: full.title || full.summary,
      text: full.summary,
      why: "",
      risk: "",
      evidence: "",
      changes: "",
      chapters: full.chapters,
      targetRefs: full.target_refs,
      status: full.status,
      reopened: false,
      reason: full.reason,
      decidedBy: full.by,
      decidedAt: full.at,
      ...(full.adaptation ? { adaptation: full.adaptation } : {}),
      history: [],
      reopenings: [],
      archivedAt: full.archived_at,
      fingerprint: full.fingerprint,
      archived: all.filter((value) => value !== full),
      problems: [],
      lastAt: latest([full.at, full.archived_at]),
    });
  }

  return items.sort((left, right) => (left.lastAt < right.lastAt ? 1 : left.lastAt > right.lastAt ? -1 : left.title.localeCompare(right.title) || left.key.localeCompare(right.key)));
}

/** The targets of a record, as the filter «About» names them: its chapters, the scene it was asked about, its references; the book when none. */
export function memoryTargets(item: MemoryItem): string[] {
  const keys = item.chapters.map((chapter) => `chapter:${chapter}`);
  const target = item.target;
  if (target && (target.kind === "paragraph" || target.kind === "selection") && target.chapter && target.paragraph) keys.push(`scene:${target.chapter}.${target.paragraph}`);
  for (const ref of item.targetRefs) keys.push(`ref:${ref}`);
  return keys.length ? keys : ["book"];
}

/** The targets the filter offers, in the order of the book: the book, the chapters, the scenes, then the references. */
export function memoryTargetOptions(items: readonly MemoryItem[]): string[] {
  const all = new Set(items.flatMap(memoryTargets));
  const rank = (key: string) => (key === "book" ? 0 : key.startsWith("chapter:") ? 1 : key.startsWith("scene:") ? 2 : 3);
  const number = (key: string) => Number(key.replace(/^(chapter|scene):/, "").split(".")[0]) || 0;
  const scene = (key: string) => Number(key.split(".")[1]) || 0;
  return [...all].sort((left, right) => rank(left) - rank(right) || number(left) - number(right) || scene(left) - scene(right) || left.localeCompare(right));
}

const fold = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function haystack(item: MemoryItem): string {
  return fold([
    item.title, item.text, item.why, item.risk, item.evidence, item.changes, item.reason, item.adaptation ?? "", item.persona?.name ?? "", item.persona?.slug ?? "",
    item.target?.label ?? "", item.id, ...item.targetRefs, ...item.history.map((change) => change.reason), ...item.reopenings.flatMap((reopening) => [reopening.reason, reopening.evidence ?? ""]),
    ...item.archived.map((record) => record.reason),
  ].join("\n"));
}

/** The profile a record is filed under: the slug of the profile that gave it. */
export function memoryProfile(item: MemoryItem): string {
  return item.persona?.slug ?? "";
}

/** The records that pass the filters, in the order given. */
export function filterMemoryItems(items: readonly MemoryItem[], filters: MemoryFilters, clusters?: ReadonlyMap<string, MemoryCluster>): MemoryItem[] {
  const words = fold(filters.query).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (filters.where !== "all" && item.source !== filters.where) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (filters.kind && item.kind !== filters.kind) return false;
    if (filters.role && item.role !== filters.role) return false;
    if (filters.profile && memoryProfile(item) !== filters.profile) return false;
    if (filters.run === "none" ? Boolean(item.run) : filters.run && item.run !== filters.run) return false;
    if (filters.round && String(item.round ?? "") !== filters.round) return false;
    if (filters.target && !memoryTargets(item).includes(filters.target)) return false;
    if (filters.cluster && clusters?.get(item.key)?.id !== filters.cluster) return false;
    if (words.length) {
      const text = haystack(item);
      if (!words.every((word) => text.includes(word))) return false;
    }
    return true;
  });
}

/** A group of similar records: never merged, only shown together. */
export interface MemoryCluster {
  id: string;
  /** The keys of its records. */
  members: string[];
}

/**
 * The group of similar ideas of each record (by its key): the groups the journal recorded (the engine puts a new idea in the group of the first it
 * resembles), and, among the records it did not group, the groups the engine finds comparing them pair by pair (only up to `limit` of them).
 */
export function memoryClusters(items: readonly MemoryItem[], limit = MEMORY_CLUSTER_LIMIT): Map<string, MemoryCluster> {
  const byKey = new Map<string, MemoryCluster>();
  const stored = new Map<string, string[]>();
  for (const item of items) if (item.cluster) stored.set(item.cluster, [...(stored.get(item.cluster) ?? []), item.key]);
  for (const [id, members] of stored) if (members.length > 1) for (const key of members) byKey.set(key, { id, members });
  const loose = items.filter((item) => !byKey.has(item.key));
  if (loose.length > 1 && loose.length <= limit) {
    for (const cluster of clusterIdeas(loose.map((item) => ({ id: item.key, title: item.title, idea: item.text, fingerprint: item.fingerprint })))) {
      const id = stored.has(cluster.id) ? `${cluster.id}:view` : cluster.id;
      for (const key of cluster.members) byKey.set(key, { id, members: cluster.members });
    }
  }
  return byKey;
}

/** The page `page` (from 0) of the records, and where it is. */
export function memoryPage<T>(items: readonly T[], page: number, size = MEMORY_PAGE_SIZE): { items: T[]; page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const at = Math.min(Math.max(0, page), pages - 1);
  const slice = items.slice(at * size, at * size + size);
  return { items: slice, page: at, pages, from: slice.length ? at * size + 1 : 0, to: at * size + slice.length };
}

/** What the author may do with a record: decide an open one, reopen a decided one, say what implemented an accepted one and verify an implemented one. */
export function memoryActions(item: MemoryItem): MemoryAction[] {
  if (item.source === "archive") return ["reopen"];
  const actions: MemoryAction[] = [];
  const open = ["proposed", "in_review", "refine", "deferred", "needs_human"].includes(item.status);
  if (open) actions.push(...MEMORY_DECISIONS.filter((status) => status !== item.status));
  if (item.status === "accepted" || item.status === "adapted") actions.push("implemented");
  if (item.status === "implemented") actions.push("verified");
  if (isDecidedIdeaStatus(item.status)) actions.push("reopen");
  return actions;
}

/** The objective of a new editorial run made from a record: the version kept of an adapted idea, else its title and its text. */
export function memoryObjective(item: MemoryItem): string {
  const text = item.adaptation || item.text;
  return item.title && item.title !== text && !text.startsWith(item.title) ? `${item.title}: ${text}` : text;
}

/** What the agents are told about what the filter «About» selects (the whole book when it selects nothing), in the language of the book. */
export function memoryAgentsBlock(input: { journal: IdeasJournal; archive: IdeasArchive; decisions: BibleDecisions | null }, target: string, language: string): string {
  const chapter = /^chapter:(\d+)$/.exec(target)?.[1] ?? /^scene:(\d+)\./.exec(target)?.[1];
  const ref = target.startsWith("ref:") ? target.slice(4) : "";
  const selection = memoryForTarget(
    { journal: input.journal, archive: input.archive, decisions: input.decisions },
    { ...(chapter ? { chapters: [Number(chapter)] } : {}), ...(ref ? { targetRefs: [ref] } : {}), limit: MEMORY_RECORDS_DEFAULT_LIMIT, language },
  );
  return memoryBlock(selection, language);
}
