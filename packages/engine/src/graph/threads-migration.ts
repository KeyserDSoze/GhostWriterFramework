import { ledgerChapter } from "../book/design.js";
import { parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { formatRef, readRef } from "../refs/refs.js";
import type { GraphSources } from "./model.js";
import { canonicalGraphRef } from "./resolve.js";
import { describe, extraOf, isMapping, scalarText, type RawMapping } from "./shared.js";
import { NARRATIVE_THREADS_FILE, NARRATIVE_THREADS_SCHEMA_VERSION, readNarrativeThreads, serializeNarrativeThreads, threadsFileFormat } from "./threads.js";

/**
 * The conversion of `bible/threads.md` from the old format to the multi-point one (`./threads.ts`): once, when the author asks for it (the Network, the
 * threads of the Bible, `edit_network` with `migrate: true`), never while a file is read. Nothing else reads the old format: its reader is this module's
 * own, and private.
 *
 * The old format has, for each thread, an `id`, a `title`, one `setup` and one `payoff` (`{ chapter, note }`: the chapter by number or by its folder) and
 * a status among `open`, `paid` and `dropped`. The conversion keeps the id, the title and every key of each thread; a `paid` thread becomes `resolved`;
 * its setup and payoff become points (a list of setups written by hand gives one point each) with ids that are the same on every host and every
 * conversion (`p-t001setup`, `p-t001setup2`, `p-t001payoff`), approved, on the chapter they named (by its stable id when the caller gives the sources of
 * the book and the chapter has one), the note as what the point asks the prose to do, and the other keys of the setup kept on the point. A point of a
 * thread that was paid is only `to_verify`: no evidence exists, and none is made. A setup or a payoff that names no chapter is kept as it is, under its
 * thread, and said; so is the setup of a thread that already has points. The keys of the file and its notes stay.
 *
 * A file in the multi-point format comes back as it is (idempotent). A file that cannot be read whole is refused, with the reasons and no content: a
 * frontmatter that cannot be read, `threads` that is not a list, a version this one does not know, a thread without id or title or twice, and anything the
 * multi-point format would not read whole once converted. What is written is always a file `requireNarrativeThreads` reads.
 */

/** How `migrateLegacyThreadsFile` converts. */
export interface LegacyThreadsMigrationOptions {
  /**
   * The sources of the book's graph: a chapter the old file names by number or by folder is named by its stable id when it has one (`canonicalGraphRef`), so
   * that a renumbering does not break the point. Without them, or for a chapter the book does not know, the chapter is kept as the file named it.
   */
  sources?: GraphSources;
}

/** What `migrateLegacyThreadsFile` did, or why it did nothing. */
export interface ThreadsMigrationReport {
  /** `migrated`: the content is the file in the multi-point format; `unchanged`: there was nothing to convert; `refused`: the file cannot be converted. */
  outcome: "migrated" | "unchanged" | "refused";
  /** What happened, in English. */
  message: string;
  /** The threads of the file. */
  threads: number;
  /** The points made from the setups and payoffs. */
  points: number;
  /** The threads that got points from their setups and payoffs. */
  converted: string[];
  /** The threads that were `paid` and are `resolved`. */
  resolved: string[];
  /** What was kept as it is, and why, in English: a setup or a payoff that names no chapter, a thread that already had points. */
  kept: string[];
  /** Why the file cannot be converted, in English (`refused` only). */
  problems: string[];
}

/** The converted file (absent when the file is refused) and the report. */
export interface ThreadsMigration {
  content?: string;
  report: ThreadsMigrationReport;
}

/** The keys of an old `setup` or `payoff` the conversion reads: the others go with the point it becomes. */
const LEGACY_POINT_KEYS: ReadonlySet<string> = new Set(["chapter", "note"]);
const LEGACY_STATUSES: ReadonlyMap<string, string> = new Map([["open", "open"], ["paid", "resolved"], ["dropped", "dropped"]]);

/** A short fingerprint of a text, the same on every host. */
function stableHash(text: string): string {
  let first = 0x811c9dc5;
  let second = 0x9747b28c;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x5bd1e995) >>> 0;
    second = (second ^ (second >>> 15)) >>> 0;
  }
  return `${first.toString(36)}${second.toString(36)}`;
}

/**
 * The id of the point the `nth` setup (or payoff) of an old thread becomes: the same on every conversion and every host, a valid point uid (`p-t001setup`,
 * `p-t001setup2`). A thread id that does not make a short one, or one already taken, is made into a fingerprint.
 */
function legacyPointId(threadId: string, which: "setup" | "payoff", nth: number, used: ReadonlySet<string>): string {
  const tail = `${which}${nth > 1 ? nth : ""}`;
  const compact = threadId.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^0-9a-z]/g, "");
  const room = 32 - tail.length;
  const plain = /^[A-Za-z0-9 _-]+$/.test(threadId) && compact.length > 0 && compact.length <= room;
  const hash = stableHash(threadId);
  const hashed = `p-${`${compact.slice(0, Math.max(0, room - hash.length))}${hash}`.slice(0, room)}${tail}`;
  const id = plain ? `p-${compact}${tail}` : hashed;
  return used.has(id) ? hashed : id;
}

/** The target of an old point: its chapter as the file names it (a number, or the folder), as a reference; by its stable id when the sources know one. */
function legacyTarget(chapter: unknown, sources: GraphSources | undefined): string | undefined {
  let target: string | undefined;
  if (typeof chapter === "number") target = Number.isSafeInteger(chapter) && chapter >= 0 ? `chapter:${chapter}` : undefined;
  else {
    const text = scalarText(chapter);
    if (/^\d+$/.test(text)) target = `chapter:${Number(text)}`;
    else if (text && ledgerChapter(text) !== undefined) {
      const reading = readRef(text.startsWith("chapter:") ? text : `chapter:${text}`);
      target = reading.ref ? formatRef(reading.ref) : undefined;
    }
  }
  return target && sources ? canonicalGraphRef(sources, target) || target : target;
}

interface ConversionContext {
  sources?: GraphSources;
  used: Set<string>;
  report: ThreadsMigrationReport;
}

/** The point an old setup or payoff is (as the file writes it), or `undefined` when it names no chapter. */
function legacyPoint(threadId: string, which: "setup" | "payoff", value: unknown, nth: number, paid: boolean, context: ConversionContext): RawMapping | undefined {
  if (!isMapping(value)) return undefined;
  const target = legacyTarget(value.chapter, context.sources);
  if (!target) return undefined;
  const note = scalarText(value.note);
  const rest = extraOf(value, LEGACY_POINT_KEYS) ?? {};
  const id = legacyPointId(threadId, which, nth, context.used);
  const point: RawMapping = {
    id,
    design_status: "approved",
    prose_status: paid ? "to_verify" : "not_written",
    ...rest,
    role: which,
    target,
    // The note said what the point is: what it asks the prose to do. A setup that said that too keeps its note as a note.
    ...(note ? (rest.instruction === undefined ? { instruction: note } : { note }) : {}),
  };
  context.used.add(scalarText(point.id));
  return point;
}

/** An old thread as the multi-point format writes it: every key kept, the status of the format, its setups and payoffs as points. */
function convertThread(item: RawMapping, context: ConversionContext): RawMapping {
  const { report } = context;
  const id = scalarText(item.id);
  const next: RawMapping = { ...item };
  const statusWord = scalarText(item.status).toLowerCase();
  const status = LEGACY_STATUSES.get(statusWord);
  if (status) next.status = status;
  if (statusWord === "paid") report.resolved.push(id);
  if (Array.isArray(item.points)) {
    const left = (["setup", "payoff"] as const).filter((which) => item[which] !== undefined && item[which] !== null);
    if (left.length) report.kept.push(`the thread ${id} already has points: its ${left.join(" and ")} ${left.length > 1 ? "are" : "is"} kept as ${left.length > 1 ? "they are" : "it is"}, under the thread, and not converted`);
    return next;
  }
  const paid = statusWord === "paid" || statusWord === "resolved";
  const points: RawMapping[] = [];
  for (const which of ["setup", "payoff"] as const) {
    const value = item[which];
    delete next[which];
    if (value === undefined || value === null) continue;
    const entries = Array.isArray(value) ? value : [value];
    const left: unknown[] = [];
    for (const entry of entries) {
      const point = legacyPoint(id, which, entry, points.filter((made) => made.role === which).length + 1, paid, context);
      if (point) points.push(point);
      else left.push(entry);
    }
    if (!left.length) continue;
    next[which] = Array.isArray(value) ? left : value;
    for (const entry of left) {
      const chapter = isMapping(entry) ? entry.chapter : entry;
      report.kept.push(`the ${which} of the thread ${id} names no chapter this format can place (${chapter === undefined ? "no chapter" : describe(chapter)}): it is kept as it is, under the thread`);
    }
  }
  next.points = points;
  if (points.length) report.converted.push(id);
  report.points += points.length;
  return next;
}

function newReport(): ThreadsMigrationReport {
  return { outcome: "unchanged", message: "", threads: 0, points: 0, converted: [], resolved: [], kept: [], problems: [] };
}

function refusal(report: ThreadsMigrationReport, problems: string[]): ThreadsMigration {
  return {
    report: {
      ...report,
      outcome: "refused",
      problems,
      message: `${NARRATIVE_THREADS_FILE} cannot be converted to the multi-point format: ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? ` (and ${problems.length - 5} more)` : ""}. Nothing was written: correct the file, then convert it`,
    },
  };
}

/** Whether `bible/threads.md` is in the old format, which `migrateLegacyThreadsFile` converts (a missing file, or one in the multi-point format, is not). */
export function needsThreadsMigration(content: string | null | undefined): boolean {
  return threadsFileFormat(content) === "legacy";
}

/**
 * `bible/threads.md` converted from the old format to the multi-point one, with what was done (see the head of this module): `content` is the whole file
 * to write, expecting the file as it was read. A file already in the multi-point format, or a missing one, comes back as it is (`unchanged`); a file that
 * cannot be read whole is `refused`, with its problems and no content.
 */
export function migrateLegacyThreadsFile(content: string | null | undefined, options: LegacyThreadsMigrationOptions = {}): ThreadsMigration {
  const original = content ?? "";
  const report = newReport();
  const format = threadsFileFormat(original);
  if (format === "missing") return { content: original, report: { ...report, message: `${NARRATIVE_THREADS_FILE} has no thread to convert` } };
  if (format === "multi-point") return { content: original, report: { ...report, message: `${NARRATIVE_THREADS_FILE} is already in the multi-point format: nothing to convert` } };
  const document = parseMarkdown(original);
  if (document.error) return refusal(report, [`the frontmatter cannot be read: ${document.error}`]);
  if (format === "unknown") return refusal(report, [`its schema_version ${describe(document.frontmatter.schema_version)} is no format this version of Narrarium knows (a newer one may have written it)`]);

  const raw = document.frontmatter.threads;
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) return refusal(report, ["threads must be a list"]);
  const items: unknown[] = Array.isArray(raw) ? raw : [];
  const problems: string[] = [];
  const seen = new Set<string>();
  const used = new Set<string>();
  items.forEach((item, index) => {
    if (!isMapping(item)) return void problems.push(`the thread ${index + 1} is not a mapping of fields`);
    const id = scalarText(item.id);
    if (!id) return void problems.push(`the thread ${index + 1} has no id`);
    if (!scalarText(item.title)) problems.push(`the thread ${id} has no title`);
    if (seen.has(id)) problems.push(`the thread ${id} appears twice`);
    seen.add(id);
    if (item.points !== undefined && item.points !== null && !Array.isArray(item.points)) problems.push(`the points of the thread ${id} are not a list`);
    if (Array.isArray(item.points)) for (const point of item.points) if (isMapping(point) && scalarText(point.id)) used.add(scalarText(point.id));
  });
  if (problems.length) return refusal(report, problems);

  report.threads = items.length;
  const context: ConversionContext = { ...(options.sources ? { sources: options.sources } : {}), used, report };
  const threads = items.map((item) => convertThread(item as RawMapping, context));
  const frontmatter: RawMapping = { ...document.frontmatter, schema_version: NARRATIVE_THREADS_SCHEMA_VERSION };
  if (threads.length) frontmatter.threads = threads;
  else delete frontmatter.threads;
  // What the multi-point format would say of the converted file is checked before anything is given to write: a file it would not read whole is refused.
  const draft = renderMarkdown(frontmatter, document.body);
  const reading = readNarrativeThreads(draft);
  if (reading.problems.length) return refusal({ ...report, threads: 0, points: 0, converted: [], resolved: [], kept: [] }, reading.problems);
  const migrated = serializeNarrativeThreads(reading.value, draft);
  return {
    content: migrated,
    report: {
      ...report,
      outcome: "migrated",
      message: `${NARRATIVE_THREADS_FILE} converted to the multi-point format: ${report.threads} threads, ${report.points} points made from their setups and payoffs${report.resolved.length ? `, ${report.resolved.length} paid threads now resolved` : ""}${report.kept.length ? `; ${report.kept.length} things kept as they are` : ""}`,
    },
  };
}
