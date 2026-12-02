import { Document, parseDocument } from "yaml";
import { IDEA_ROLES, IDEA_STATUSES, IdeasMemoryError, memoryLine, memoryMoment, type IdeaRole, type IdeaStatus } from "./record.js";

/**
 * The archive of the editorial memory (`editorial/memory/archive.yml`): the decisions that the journal of the room (`bible/ideas.yml`) would lose
 * when it prunes its old consultations. Compaction (`compactIdeasMemory`) moves every decided idea of a consultation past retention here, as a
 * compact record (id, fingerprint, title, a summary of at most `IDEAS_ARCHIVE_SUMMARY_MAX_CHARS` characters, status, reason, who and when, what
 * it was about, the role or the voice that gave it), and marks it `archived_at` in the journal; only then may the consultation leave it.
 *
 * - Append-only and mergeable: two copies are one by putting their records together; a record is never rewritten (an idea decided again after
 *   it was archived is archived again, and the latest record is its state).
 * - Deleted only by the author (`forgetIdeas`), with a tombstone (`forgotten`) so that an older copy merged later does not bring a record back.
 * - Read tolerantly: a record that cannot be read is kept as it is and written back (and said); a file that cannot be read is never written
 *   over nor merged (`requireIdeasArchive`).
 */

export const IDEAS_ARCHIVE_FILE = "editorial/memory/archive.yml";
export const IDEAS_ARCHIVE_VERSION = 1;
/** The longest summary of an archived idea. */
export const IDEAS_ARCHIVE_SUMMARY_MAX_CHARS = 300;

const TITLE_MAX_CHARS = 200;
const REASON_MAX_CHARS = 1200;
const RECORD_KEYS = new Set(["id", "entry", "kind", "role", "voice", "title", "summary", "status", "reason", "by", "at", "archived_at", "fingerprint", "target_refs", "chapters", "adaptation"]);
const TOP_KEYS = new Set(["version", "records", "forgotten"]);

/** One archived decision. */
export interface IdeasArchiveRecord {
  /** The id the idea has in the journal. */
  id: string;
  /** The consultation (journal entry) it came from. */
  entry?: string;
  kind?: "idea" | "finding" | "objection" | "preservation" | "connection";
  role?: IdeaRole;
  /** The slug of the voice (or of the profile) that gave it. */
  voice?: string;
  title: string;
  summary: string;
  status: IdeaStatus;
  reason: string;
  /** Who decided (or reopened) it, and when. */
  by: string;
  at: string;
  archived_at: string;
  fingerprint: string;
  target_refs: string[];
  chapters: number[];
  /** For an adapted idea: the version that was kept (cut like the summary). */
  adaptation?: string;
  /** Keys a later version added, kept. */
  extra?: Record<string, unknown>;
}

/** The mark that the author forgot an idea: a merged copy that still has its record does not bring it back. */
export interface IdeasArchiveTombstone {
  id: string;
  at: string;
  by: "author";
}

/** The archive as a value: its records, the tombstones of what the author forgot, what could not be read, and the keys a later version added. */
export interface IdeasArchive {
  records: IdeasArchiveRecord[];
  forgotten: IdeasArchiveTombstone[];
  /** Records that could not be read: kept as they are, and written back. */
  unread: unknown[];
  /** Top-level keys a later version added, kept. */
  extra?: Record<string, unknown>;
}

/** An archive with nothing in it (a book that never compacted its journal). */
export function emptyIdeasArchive(): IdeasArchive {
  return { records: [], forgotten: [], unread: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readRecord(value: unknown): IdeasArchiveRecord | null {
  if (!isRecord(value)) return null;
  const id = memoryLine(value.id, 120);
  const status = typeof value.status === "string" ? IDEA_STATUSES.find((entry) => entry === value.status) : undefined;
  const at = memoryMoment(value.at);
  const archived = memoryMoment(value.archived_at);
  const fingerprint = typeof value.fingerprint === "string" && /^[0-9a-f]{16}$/.test(value.fingerprint) ? value.fingerprint : "";
  if (!id || !status || !at || !archived || !fingerprint) return null;
  const role = typeof value.role === "string" ? IDEA_ROLES.find((entry) => entry === value.role) : undefined;
  const kind = value.kind === "finding" || value.kind === "idea" || value.kind === "objection" || value.kind === "preservation" || value.kind === "connection" ? value.kind : undefined;
  const entry = memoryLine(value.entry, 120);
  const voice = memoryLine(value.voice, 120);
  const adaptation = memoryLine(value.adaptation, IDEAS_ARCHIVE_SUMMARY_MAX_CHARS);
  const extra = Object.fromEntries(Object.entries(value).filter(([key]) => !RECORD_KEYS.has(key)));
  return {
    id,
    ...(entry ? { entry } : {}),
    ...(kind ? { kind } : {}),
    ...(role ? { role } : {}),
    ...(voice ? { voice } : {}),
    title: memoryLine(value.title, TITLE_MAX_CHARS),
    summary: memoryLine(value.summary, IDEAS_ARCHIVE_SUMMARY_MAX_CHARS),
    status,
    reason: memoryLine(value.reason, REASON_MAX_CHARS),
    by: memoryLine(value.by, 120),
    at,
    archived_at: archived,
    fingerprint,
    target_refs: Array.isArray(value.target_refs) ? value.target_refs.filter((ref): ref is string => typeof ref === "string" && Boolean(ref.trim())).map((ref) => ref.trim()) : [],
    chapters: Array.isArray(value.chapters) ? [...new Set(value.chapters.filter((chapter): chapter is number => typeof chapter === "number" && Number.isSafeInteger(chapter) && chapter > 0))].sort((left, right) => left - right) : [],
    ...(adaptation ? { adaptation } : {}),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

function readTombstone(value: unknown): IdeasArchiveTombstone | null {
  if (!isRecord(value)) return null;
  const id = memoryLine(value.id, 120);
  const at = memoryMoment(value.at);
  return id && at && value.by === "author" ? { id, at, by: "author" } : null;
}

const recordKey = (record: IdeasArchiveRecord) => `${record.id}@${record.at}`;

/** The archive as one: every record once (by idea and moment), the tombstones applied, in order of archiving. */
function normalized(archive: IdeasArchive): IdeasArchive {
  const forgotten = new Map<string, IdeasArchiveTombstone>();
  for (const tombstone of archive.forgotten) {
    const known = forgotten.get(tombstone.id);
    if (!known || tombstone.at < known.at) forgotten.set(tombstone.id, tombstone);
  }
  const seen = new Set<string>();
  const records: IdeasArchiveRecord[] = [];
  for (const record of archive.records) {
    if (forgotten.has(record.id) || seen.has(recordKey(record))) continue;
    seen.add(recordKey(record));
    records.push(record);
  }
  records.sort((left, right) => (left.archived_at !== right.archived_at ? (left.archived_at < right.archived_at ? -1 : 1) : left.at !== right.at ? (left.at < right.at ? -1 : 1) : left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const unreadSeen = new Set<string>();
  const unread = archive.unread.filter((item) => {
    const key = JSON.stringify(item);
    if (unreadSeen.has(key)) return false;
    unreadSeen.add(key);
    return true;
  });
  return {
    records,
    forgotten: [...forgotten.values()].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
    unread,
    ...(archive.extra && Object.keys(archive.extra).length ? { extra: archive.extra } : {}),
  };
}

/** The archive as its file says it, and what could not be read of it (in English). A file that cannot be read is an empty archive with a problem: never write it. */
export function readIdeasArchive(raw: string | null | undefined): { value: IdeasArchive; problems: string[] } {
  if (!raw?.trim()) return { value: emptyIdeasArchive(), problems: [] };
  let data: unknown;
  try {
    const document = parseDocument(raw, { uniqueKeys: false, prettyErrors: false });
    if (document.errors.length) return { value: emptyIdeasArchive(), problems: [`${IDEAS_ARCHIVE_FILE} is not valid YAML (${document.errors[0].message.split("\n")[0]}): nothing of it is read`] };
    data = document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    return { value: emptyIdeasArchive(), problems: [`${IDEAS_ARCHIVE_FILE} cannot be read (${error instanceof Error ? error.message : String(error)})`] };
  }
  if (data === null || data === undefined) return { value: emptyIdeasArchive(), problems: [] };
  if (!isRecord(data)) return { value: emptyIdeasArchive(), problems: [`${IDEAS_ARCHIVE_FILE} is not a mapping of keys: nothing of it is read`] };
  const problems: string[] = [];
  if (data.records !== undefined && data.records !== null && !Array.isArray(data.records)) return { value: emptyIdeasArchive(), problems: [`records of ${IDEAS_ARCHIVE_FILE} must be a list: nothing of it is read`] };
  const records: IdeasArchiveRecord[] = [];
  const unread: unknown[] = [];
  for (const item of Array.isArray(data.records) ? data.records : []) {
    const record = readRecord(item);
    if (record) records.push(record);
    else {
      unread.push(item);
      problems.push(`a record of ${IDEAS_ARCHIVE_FILE} has no id, status, moments or fingerprint it can read: it is kept as it is`);
    }
  }
  const forgotten: IdeasArchiveTombstone[] = [];
  for (const item of Array.isArray(data.forgotten) ? data.forgotten : []) {
    const tombstone = readTombstone(item);
    if (tombstone) forgotten.push(tombstone);
    else problems.push(`a mark of a forgotten idea of ${IDEAS_ARCHIVE_FILE} cannot be read: it is left out`);
  }
  const extra = Object.fromEntries(Object.entries(data).filter(([key]) => !TOP_KEYS.has(key)));
  return { value: normalized({ records, forgotten, unread, ...(Object.keys(extra).length ? { extra } : {}) }), problems };
}

/** The archive as a constraint a writer may trust: any problem is a refusal (`IdeasMemoryError`), never an archive written over. */
export function requireIdeasArchive(raw: string | null | undefined): IdeasArchive {
  const reading = readIdeasArchive(raw);
  if (reading.problems.length) throw new IdeasMemoryError("unreadable", `The archive of the editorial memory cannot be trusted: ${reading.problems.join("; ")}. Correct ${IDEAS_ARCHIVE_FILE} first: nothing was written.`);
  return reading.value;
}

/** Two archives (or more) as one: every record of each, once, and every tombstone applied. */
export function mergeIdeasArchives(...archives: ReadonlyArray<IdeasArchive | string | null | undefined>): IdeasArchive {
  const read = archives.map((archive) => (typeof archive === "object" && archive !== null ? archive : readIdeasArchive(archive).value));
  const extra = read.map((archive) => archive.extra).find((value) => value && Object.keys(value).length);
  return normalized({
    records: read.flatMap((archive) => archive.records),
    forgotten: read.flatMap((archive) => archive.forgotten),
    unread: read.flatMap((archive) => archive.unread),
    ...(extra ? { extra } : {}),
  });
}

/** The text two copies of the archive are joined into by a sync, or `null` when either cannot be read (a conflict to settle, never a loss). */
export function mergeIdeasArchiveTexts(local: string, remote: string): string | null {
  const one = readIdeasArchive(local);
  const two = readIdeasArchive(remote);
  if (one.problems.length || two.problems.length) return null;
  return serializeIdeasArchive(mergeIdeasArchives(one.value, two.value));
}

const HEADER = [
  " The archive of the editorial memory: the decisions on the ideas of every agent that the journal of the room (bible/ideas.yml) no longer keeps.",
  " Narrarium adds to it and never rewrites a record; only the author deletes one, and the mark of it stays (forgotten).",
].join("\n");

function writeRecord(record: IdeasArchiveRecord): Record<string, unknown> {
  return {
    id: record.id,
    ...(record.entry ? { entry: record.entry } : {}),
    ...(record.kind ? { kind: record.kind } : {}),
    ...(record.role ? { role: record.role } : {}),
    ...(record.voice ? { voice: record.voice } : {}),
    title: record.title,
    summary: record.summary,
    status: record.status,
    reason: record.reason,
    by: record.by,
    at: record.at,
    archived_at: record.archived_at,
    fingerprint: record.fingerprint,
    ...(record.target_refs.length ? { target_refs: record.target_refs } : {}),
    ...(record.chapters.length ? { chapters: record.chapters } : {}),
    ...(record.adaptation ? { adaptation: record.adaptation } : {}),
    ...(record.extra ?? {}),
  };
}

/** The text of the archive: a short header, then the records in order of archiving, the records that could not be read, and the tombstones. */
export function serializeIdeasArchive(archive: IdeasArchive): string {
  const value = normalized(archive);
  const data = {
    version: IDEAS_ARCHIVE_VERSION,
    records: [...value.records.map(writeRecord), ...value.unread],
    ...(value.forgotten.length ? { forgotten: value.forgotten.map((tombstone) => ({ id: tombstone.id, at: tombstone.at, by: tombstone.by })) } : {}),
    ...(value.extra ?? {}),
  };
  const document = new Document(data, { aliasDuplicateObjects: false });
  document.commentBefore = HEADER;
  return document.toString({ lineWidth: 0 });
}
