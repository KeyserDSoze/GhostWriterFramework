import { readRef } from "../refs/refs.js";
import { languageCode, languageName, truncate } from "../util/text.js";
import { isSagaReader, visibleSagaBooks, type SagaViewer } from "./access.js";
import { sagaBooksInOrder, sagaBookUid, type SagaBookEntry, type SagaChronologyRelation, type SagaManifest } from "./manifest.js";
import { classifySagaPromises, sagaThreadAnchors, type SagaPromiseClassification, type SagaThreadInput } from "./promises.js";
import type { SagaCanonItem, SagaScopeResolution, SagaScopedDecision } from "./scope.js";

/**
 * What an agent (or a reader's companion) is told of the saga a volume belongs to, as one prompt block: the saga and the volume's place in it, the
 * locked decisions of the saga and the conflicts only the author settles, the volumes, the saga's vision, the shared canon with where each fact is
 * written, the threads across the volumes that concern this one, what happened in the earlier volumes, and the secrets the caller authorizes.
 *
 * Deterministic (the same input says the same block: a stable order, no timestamps) and within `maxChars`: the descriptive parts are shortened first,
 * then left out (the volumes first, then the vision, the earlier events, the canon, the threads, the secrets, the conflicts), and the block says what
 * it left out. The locked decisions of the saga and the conflicts between locked decisions are never cut, even beyond the budget. A reader or the public
 * is told nothing of a volume after their position in reading order, nor of one the host does not authorize; nor the decisions, the conflicts and
 * the vision, which are the author's. For them a canon entry of the saga is told only when its `known_from`/`reveal_in` allow it (a volume read, or the
 * volume being read as a whole; a threshold that cannot be read is not passed), and one without a threshold is the saga's common knowledge. A book
 * without a saga, or one the saga does not list, gets nothing.
 */

export const SAGA_CONTEXT_MAX_CHARS = 8000;
/** Characters of the vision, of an event and of the truth of a secret, as told and as shortened. */
const VISION_MAX_CHARS = 1500;
const VISION_SHORT_CHARS = 400;
const EVENT_MAX_CHARS = 500;
const EVENT_SHORT_CHARS = 160;
const SECRET_TRUTH_MAX_CHARS = 500;
const SECRET_TRUTH_SHORT_CHARS = 160;
/** Lines a section lists at most; the others are counted in what the block says it left out. */
const SECTION_LINES_MAX = 200;

/** Something that happened in a volume of the saga (its uid or `book:<uid>`), told in a sentence or two. */
export interface SagaPastEvent {
  book: string;
  text: string;
}

/** A secret the caller authorizes this context to know: its reference, its title, its truth, and the volume it belongs to when it does. */
export interface SagaAuthorizedSecret {
  ref: string;
  title: string;
  truth?: string;
  book?: string;
}

/** What the block is made of: the resolved scope of the volume, the manifest, and what the host loaded beside them. */
export interface SagaContextInput {
  scope: SagaScopeResolution;
  manifest: SagaManifest | null | undefined;
  /** The saga's vision, as the host summarizes it (the vision of `bible/vision.md` of the saga). */
  vision?: string;
  multiBookThreads?: readonly SagaThreadInput[];
  pastEvents?: readonly SagaPastEvent[];
  authorizedSecrets?: readonly SagaAuthorizedSecret[];
}

/** Who the block is for, how long it may be, and the language the volume is written in. */
export interface SagaContextOptions {
  viewer: SagaViewer;
  maxChars: number;
  /** The language the volume is written in. */
  language: string;
}

interface Line {
  full: string;
  short: string;
  /** Never left out. */
  keep: boolean;
  /** Within its section, the higher the sooner it is left out. */
  rank: number;
}

interface Section {
  title: string;
  lines: Line[];
  /** The lower, the sooner its lines are left out. */
  priority: number;
  noun: readonly [string, string];
  /** What the block calls the section when all of it is left out. */
  whole?: string;
  /** Lines beyond `SECTION_LINES_MAX`, not listed. */
  unlisted: number;
}

const RELATIONS: Readonly<Record<SagaChronologyRelation, string>> = {
  main: "the main story",
  prequel: "a prequel",
  sequel: "a sequel",
  interquel: "an interquel",
  parallel: "parallel to the main story",
  standalone: "a standalone story",
};

function line(full: string, options: { short?: string; keep?: boolean; rank?: number } = {}): Line {
  return { full, short: options.short ?? full, keep: options.keep ?? false, rank: options.rank ?? 0 };
}

function section(title: string, lines: Line[], priority: number, noun: readonly [string, string], whole?: string): Section {
  return { title, lines: lines.slice(0, SECTION_LINES_MAX), priority, noun, ...(whole ? { whole } : {}), unlisted: Math.max(0, lines.length - SECTION_LINES_MAX) };
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function chronologyText(book: SagaBookEntry): string {
  const chronology = book.chronology;
  if (!chronology) return "";
  const details = [chronology.position !== undefined ? `position ${chronology.position}` : "", chronology.label ? `«${chronology.label}»` : ""].filter(Boolean).join(", ");
  const relation = chronology.relation ? RELATIONS[chronology.relation] : "";
  return relation ? `${relation}${details ? ` (${details})` : ""}` : details;
}

function decisionText(decision: SagaScopedDecision): string {
  const scope = [
    decision.chapters.length ? `chapters ${decision.chapters.join(", ")}` : "",
    decision.secrets.length ? `secrets ${decision.secrets.join(", ")}` : "",
    decision.files.length ? `files ${decision.files.join(", ")}` : "",
  ].filter(Boolean).join("; ");
  const avoid = decision.avoid.length ? ` Never write: ${decision.avoid.map((phrase) => `«${phrase}»`).join(", ")}.` : "";
  return `${decision.decision}${decision.reason ? ` (why: ${decision.reason})` : ""}${scope ? ` [${scope}]` : ""}${avoid}`;
}

/** Whether a reader at `current`, who has read `read`, may know a canon entry whose threshold is `threshold`: an unknown threshold is not passed. */
function thresholdPassed(threshold: string | undefined, read: ReadonlySet<string>, current: string | undefined, sagaUid: string): boolean {
  if (!threshold) return true;
  const ref = readRef(threshold).ref;
  if (!ref?.scope) return false;
  if (ref.scope.kind === "saga") return ref.scope.id === sagaUid && !ref.segments.length;
  if (read.has(ref.scope.id)) return true;
  // A chapter of the volume being read: its own spoiler rules decide, the saga does not tell it.
  return ref.scope.id === current && !ref.segments.length;
}

function promiseText(item: SagaPromiseClassification, named: string): string {
  switch (item.reason) {
    case "intentional":
      return "left open on purpose: do not close it.";
    case "expected_later":
    case "payoff_later":
      return `its resolution belongs to a later volume${named}: do not resolve it here; it may stay open at the end of this volume.`;
    case "expected_earlier":
    case "payoff_earlier":
      return `it was due in an earlier volume${named} and is still open: it must close in this volume.`;
    case "last_volume":
      return "this is the last volume of the saga: it must close here.";
    case "no_payoff":
      return "open, with no payoff and no volume expected to give one: do not let it drop; the author says where it closes.";
    default:
      return "it must close in this volume.";
  }
}

const PROMISE_RANK: Readonly<Record<SagaPromiseClassification["class"], number>> = { intentional_open: 4, forgotten: 3, deferred_to_later_book: 2, must_close_here: 1 };

function measure(sections: readonly Section[], counts: readonly number[], sums: readonly number[]): number {
  let total = 0;
  let parts = 0;
  sections.forEach((entry, index) => {
    if (!counts[index]) return;
    total += (entry.title ? entry.title.length + 1 : 0) + sums[index] + counts[index] - 1;
    parts += 1;
  });
  return total + Math.max(0, parts - 1) * 2;
}

function omissionNote(sections: readonly Section[], counts: readonly number[], shortened: boolean, maxChars: number): string {
  const left: string[] = [];
  sections.forEach((entry, index) => {
    const total = entry.lines.length + entry.unlisted;
    const gone = entry.lines.length - counts[index] + entry.unlisted;
    if (!gone) return;
    if (gone < total) left.push(`${gone} of ${total} ${entry.noun[1]}`);
    else left.push(entry.whole ?? (total === 1 ? `the ${entry.noun[0]}` : `all ${total} ${entry.noun[1]}`));
  });
  if (!left.length && !shortened) return "";
  const parts = left.length ? [`Left out to stay within ${maxChars} characters: ${left.join("; ")}.`] : [];
  if (shortened) parts.push(left.length ? "The descriptions were shortened." : `The descriptions were shortened to stay within ${maxChars} characters.`);
  return `(${parts.join(" ")})`;
}

function render(sections: readonly Section[], shortened: boolean, dropped: ReadonlySet<Line>, note: string): string {
  const blocks = sections.map((entry) => {
    const lines = entry.lines.filter((item) => !dropped.has(item)).map((item) => (shortened ? item.short : item.full));
    if (!lines.length) return "";
    return entry.title ? `${entry.title}\n${lines.join("\n")}` : lines.join("\n");
  }).filter(Boolean);
  return [...blocks, ...(note ? [note] : [])].join("\n\n");
}

/** The block within `maxChars`: whole if it fits, else with the descriptions shortened, else without what matters least; never without a kept line. */
function fit(sections: readonly Section[], maxChars: number): string {
  const counts = sections.map((entry) => entry.lines.length);
  const note = (shortened: boolean) => omissionNote(sections, counts, shortened, maxChars);
  const length = (sums: readonly number[], shortened: boolean) => {
    const text = note(shortened);
    return measure(sections, counts, sums) + (text ? text.length + 2 : 0);
  };
  const sizes = (shortened: boolean) => sections.map((entry) => entry.lines.reduce((sum, item) => sum + (shortened ? item.short : item.full).length, 0));
  if (length(sizes(false), false) <= maxChars) return render(sections, false, new Set(), note(false));
  const sums = sizes(true);
  // The lines still shown in a shorter form: the note says the descriptions were shortened only while one is.
  let shortenedShown = sections.reduce((sum, entry) => sum + entry.lines.filter((item) => item.short !== item.full).length, 0);
  if (length(sums, shortenedShown > 0) <= maxChars) return render(sections, true, new Set(), note(shortenedShown > 0));
  const order = sections
    .flatMap((entry, index) => entry.lines.map((item, position) => ({ item, index, position, priority: entry.priority })))
    .filter((candidate) => !candidate.item.keep)
    .sort((left, right) => left.priority - right.priority || right.item.rank - left.item.rank || right.position - left.position);
  const dropped = new Set<Line>();
  for (const candidate of order) {
    dropped.add(candidate.item);
    counts[candidate.index] -= 1;
    sums[candidate.index] -= candidate.item.short.length;
    if (candidate.item.short !== candidate.item.full) shortenedShown -= 1;
    if (length(sums, shortenedShown > 0) <= maxChars) break;
  }
  return render(sections, true, dropped, note(shortenedShown > 0));
}

/**
 * The saga's prompt block for a volume (see the comment of this module), or `""` when there is nothing to tell: a book without a saga, a book the saga
 * does not list, or a volume the viewer may not be told of (not authorized; for a reader, after their position).
 */
export function sagaContextBlock(input: SagaContextInput, options: SagaContextOptions): string {
  const { scope, manifest } = input;
  if (scope.legacy || !scope.member || !manifest || !scope.saga || !scope.book || scope.saga !== manifest.id) return "";
  const viewer = options.viewer;
  const reader = isSagaReader(viewer);
  const maxChars = Number.isFinite(options.maxChars) && options.maxChars > 0 ? Math.floor(options.maxChars) : SAGA_CONTEXT_MAX_CHARS;
  const ordered = sagaBooksInOrder(manifest, "reading");
  const here = ordered.find((book) => book.ref === scope.book);
  const hereUid = sagaBookUid(scope.book);
  if (!here || !hereUid) return "";
  const position = reader ? viewer.position ?? { book: hereUid } : viewer.position;
  const visible = new Set(visibleSagaBooks(manifest, { ...viewer, ...(position ? { position } : {}) }).map((book) => sagaBookUid(book.ref) as string));
  if (!visible.has(hereUid)) return "";
  const hereIndex = ordered.indexOf(here);
  const indexOf = (uid: string | undefined) => (uid ? ordered.findIndex((book) => book.ref === `book:${uid}`) : -1);
  const titleOf = (uid: string | undefined) => (uid && visible.has(uid) ? ordered[indexOf(uid)]?.title : undefined);
  const currentUid = reader ? sagaBookUid(position?.book) : undefined;
  const read = new Set([...visible].filter((uid) => uid !== currentUid));
  const sections: Section[] = [];

  // The saga and the volume's place in it: always told.
  const header: Line[] = [];
  header.push(line(reader
    ? `THE SAGA «${manifest.title}»: this book is one of its volumes.`
    : `THE SAGA «${manifest.title}» (${manifest.id}): this book is one of its volumes; it shares the saga's canon and is bound by its locked decisions.`, { keep: true }));
  const chronology = chronologyText(here);
  header.push(line(`THIS VOLUME: «${here.title}» (${scope.book}): volume ${here.readingOrder}${reader ? "" : ` of ${ordered.length}`} in reading order${chronology ? `; in the saga's time: ${chronology}` : ""}${here.publicationOrder !== undefined ? `; publication ${here.publicationOrder}` : ""}${reader ? "" : `; status: ${here.status}`}${!reader && here.role ? `; role in the saga: ${here.role}` : ""}.`, { keep: true }));
  if (languageCode(options.language) !== languageCode(manifest.language)) {
    header.push(line(`The saga's files are in ${languageName(manifest.language)}; this volume is written in ${languageName(options.language)}.`, { keep: true }));
  }
  sections.push(section("", header, Number.POSITIVE_INFINITY, ["line", "lines"]));

  if (!reader) {
    // The locked decisions of the saga bind the volume (its own are told with the book's decisions), with the exceptions allowed to this volume only.
    const bookDecisions = new Map(scope.decisions.book.map((decision) => [decision.ref, decision]));
    const locked = scope.decisions.saga.filter((decision) => decision.status === "locked").map((decision) => {
      const exceptions = (decision.exceptions ?? []).map((ref) => bookDecisions.get(ref)).filter((entry): entry is SagaScopedDecision => Boolean(entry));
      const allowed = exceptions.map((entry) => `\n  Allowed in this volume only, as an open exception (${entry.ref}): ${oneLine(entry.decision)}`).join("");
      return line(`- ${decision.id} (${decision.ref}): ${decisionText(decision)}${allowed}`, { keep: true });
    });
    if (locked.length) sections.push(section("LOCKED DECISIONS OF THE SAGA (the author's; they bind this volume as much as its own: never contradict, change or work around them; when a task would, leave that part as it is and say so):", locked, Number.POSITIVE_INFINITY, ["decision", "decisions"]));
    const conflicts = scope.conflicts.map((conflict, index) => line(`- [${conflict.kind}] ${oneLine(conflict.message)}`, { keep: conflict.kind === "lock_conflict", rank: index }));
    if (conflicts.length) sections.push(section("CONFLICTS ONLY THE AUTHOR SETTLES (do not settle them yourself, and write nothing that depends on how they will be settled):", conflicts, 7, ["conflict", "conflicts"]));
  }

  const volumes = ordered.filter((book) => visible.has(sagaBookUid(book.ref) as string)).map((book) => {
    const chronologyLine = chronologyText(book);
    const index = ordered.indexOf(book);
    return line(`${book.readingOrder}. «${book.title}»${book === here ? " (this volume)" : ""}${chronologyLine ? ` — ${chronologyLine}` : ""}${book.publicationOrder !== undefined ? `; publication ${book.publicationOrder}` : ""}${reader ? "" : `; ${book.status}`}`, { rank: Math.abs(index - hereIndex) });
  });
  sections.push(section("THE VOLUMES IN READING ORDER (the order the reader meets them; the time of the story and the order of publication are other orders):", volumes, 1, ["volume", "volumes"], "the list of the volumes"));

  const vision = (input.vision ?? "").trim();
  if (!reader && vision) {
    sections.push(section("THE SAGA'S VISION (the author's intent for the whole saga):", [line(truncate(vision, VISION_MAX_CHARS), { short: truncate(vision, VISION_SHORT_CHARS) })], 2, ["vision", "visions"], "the vision of the saga"));
  }

  const specializations = scope.canon.filter((item) => item.scope === "book" && item.specializes);
  const canon = scope.canon
    .filter((item) => item.scope === "saga" && item.kind !== "secret")
    .filter((item) => !reader || (thresholdPassed(item.knownFrom, read, currentUid, manifest.uid) && thresholdPassed(item.revealIn, read, currentUid, manifest.uid)))
    .map((item: SagaCanonItem, index) => {
      const special = specializations.filter((entry) => entry.specializes === item.ref).map((entry) => `${entry.provenance.path} (${entry.ref})`);
      const head = `- ${item.kind} «${item.name}» — ${item.ref} (${item.provenance.repository} ${item.provenance.path})`;
      const tail = special.length ? ` This volume specializes it: ${special.join(", ")}.` : "";
      return line(`${head}${item.summary ? `: ${oneLine(item.summary)}` : ""}${tail}`, { short: `${head}${tail}`, rank: index });
    });
  sections.push(section("THE SHARED CANON OF THE SAGA (each fact has one canonical file, in the saga; a file of this volume that specializes one adds to it and never replaces it):", canon, 4, ["canon entry", "canon entries"]));

  // The threads across the volumes that concern this one: planted or due here or before, or of the whole saga.
  const threads = input.multiBookThreads ?? [];
  const classified = classifySagaPromises(threads, { bookUid: hereUid, manifest });
  const byId = new Map(threads.filter((thread) => typeof thread?.id === "string").map((thread) => [thread.id.trim(), thread]));
  const threadLines: Line[] = [];
  for (const item of classified.items) {
    const thread = byId.get(item.id);
    if (!thread) continue;
    const anchors = sagaThreadAnchors(thread, hereUid);
    const anchored = [...anchors.points.map((point) => point.book), anchors.expected].filter((uid): uid is string => uid !== undefined && indexOf(uid) >= 0);
    const seen = anchored.filter((uid) => visible.has(uid));
    const concerns = seen.some((uid) => indexOf(uid) <= hereIndex);
    if (reader ? !concerns : anchored.length > 0 && !concerns) continue;
    const points = anchors.points.filter((point) => point.book !== undefined && visible.has(point.book) && indexOf(point.book) >= 0);
    const where = points.map((point) => `${point.role || "point"} in «${titleOf(point.book)}»`).join(", ");
    if (reader) {
      threadLines.push(line(`- ${item.id} «${item.title}»${where ? `: ${where}` : ""}.`, { rank: PROMISE_RANK[item.class] }));
      continue;
    }
    const named = titleOf(item.book) ? ` («${titleOf(item.book)}»)` : "";
    const head = `- ${item.id} «${item.title}»${item.kind ? ` (${item.kind})` : ""}: ${promiseText(item, named)}`;
    threadLines.push(line(`${head}${where ? ` [${where}]` : ""}`, { short: head, rank: PROMISE_RANK[item.class] }));
  }
  sections.push(section("THREADS ACROSS THE VOLUMES (those that concern this volume):", threadLines, 5, ["thread", "threads"]));

  // What happened in the volumes before this one in reading order (and that the viewer may be told).
  const events = (input.pastEvents ?? [])
    .map((event, position) => ({ event, position, uid: sagaBookUid(event?.book), text: typeof event?.text === "string" ? oneLine(event.text) : "" }))
    .filter((entry) => entry.uid !== undefined && entry.text && visible.has(entry.uid) && indexOf(entry.uid) >= 0 && indexOf(entry.uid) < hereIndex)
    .sort((left, right) => indexOf(left.uid) - indexOf(right.uid) || left.position - right.position);
  sections.push(section("EVENTS OF THE EARLIER VOLUMES (in reading order; this volume builds on them):", events.map((entry, index) => {
    const title = titleOf(entry.uid);
    return line(`- «${title}»: ${truncate(entry.text, EVENT_MAX_CHARS)}`, { short: `- «${title}»: ${truncate(entry.text, EVENT_SHORT_CHARS)}`, rank: events.length - index });
  }), 3, ["event of the earlier volumes", "events of the earlier volumes"]));

  // The secrets: only those the caller authorizes, and of them only those of volumes the viewer may be told of.
  const secrets = (input.authorizedSecrets ?? []).filter((secret) => {
    if (typeof secret?.ref !== "string" || typeof secret.title !== "string" || !secret.title.trim()) return false;
    const ref = readRef(secret.ref).ref;
    if (!ref) return false;
    if (ref.scope?.kind === "saga" && ref.scope.id !== manifest.uid) return false;
    if (ref.scope?.kind === "book" && !visible.has(ref.scope.id)) return false;
    if (secret.book !== undefined) {
      const uid = sagaBookUid(secret.book);
      if (!uid || !visible.has(uid)) return false;
    }
    return true;
  });
  sections.push(section("SECRETS YOU MAY KNOW (authorized for this context; the reader learns each only at its time):", secrets.map((secret, index) => {
    const truth = typeof secret.truth === "string" ? oneLine(secret.truth) : "";
    const head = `- «${oneLine(secret.title)}» (${secret.ref.trim()})`;
    return line(`${head}${truth ? `: ${truncate(truth, SECRET_TRUTH_MAX_CHARS)}` : ""}`, { short: `${head}${truth ? `: ${truncate(truth, SECRET_TRUTH_SHORT_CHARS)}` : ""}`, rank: index });
  }), 6, ["secret", "secrets"]));

  return fit(sections, maxChars);
}
