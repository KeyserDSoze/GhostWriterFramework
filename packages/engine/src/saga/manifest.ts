import { FrontmatterError, parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import type { BookFileChange, BookFileContent } from "../book/store.js";
import { isUid, newUid, readRef } from "../refs/refs.js";

/**
 * The manifest of a saga: `saga.md` at the root of the saga's own repository (a saga is a project stored like a book, with the same working copy and sync,
 * and the canon its volumes share in the usual folders). Its frontmatter names the saga (`type: saga`, `id: saga:<uid>`, `uid: sg-…`, `schema_version`,
 * `title`, `language`) and lists its volumes in `books`, each by its stable reference `book:<uid>` (never an address or a credential: the host resolves a
 * reference through the account's catalog and the caller's permissions), with three orders that are never the same thing:
 *
 * - `reading_order` (1..n, unique): the order a reader is meant to meet the volumes;
 * - `publication_order` (unique when present): the order they came out;
 * - `chronology` (`position`, `label`, `relation`): where the volume's story stands in the time of the saga (a prequel can be read second and happen first).
 *
 * `removed` keeps the history of the volumes taken out of the saga (a removed book keeps its repository: nothing else is deleted). The body is the
 * description of the saga. Read softly: what cannot be read is said (in English) and left out, a key the engine does not know is kept and written back,
 * and a file that cannot be read whole is never rewritten.
 */

/** The manifest of a saga, at the root of the saga's repository. */
export const SAGA_FILE = "saga.md";
/** The version of the manifest's format this engine reads and writes: a newer one is never rewritten by it. */
export const SAGA_SCHEMA_VERSION = 1;
/** Volumes a saga lists: what is beyond is said, never dropped in silence. */
export const SAGA_BOOKS_MAX = 200;
/** Removed volumes the history keeps: what is beyond is said, never dropped in silence. */
export const SAGA_REMOVED_MAX = 500;
/** Characters of a title, a role, a chronology label or a reason of removal. */
export const SAGA_TEXT_MAX_CHARS = 1200;

/** The statuses of a volume, from the idea to the shelf. */
export const SAGA_BOOK_STATUSES = Object.freeze(["planned", "writing", "written", "published"] as const);
/** Where a volume stands in its own making. */
export type SagaBookStatus = (typeof SAGA_BOOK_STATUSES)[number];

/** How the story of a volume can stand to the main line of the saga. */
export const SAGA_CHRONOLOGY_RELATIONS = Object.freeze(["prequel", "sequel", "interquel", "parallel", "standalone", "main"] as const);
/** How the story of a volume stands to the main line of the saga. */
export type SagaChronologyRelation = (typeof SAGA_CHRONOLOGY_RELATIONS)[number];

/** Where the story of a volume stands in the time of the saga (the diegetic order, not the reading order). */
export interface SagaChronology {
  /** How the author names that time (`Year 12`, `Before the flood`). */
  label?: string;
  /** Its place in the time of the saga: any number, so that a volume can be put between two others (1.5). */
  position?: number;
  relation?: SagaChronologyRelation;
  /** Keys this version does not know, kept. */
  extra?: Record<string, unknown>;
}

/** A volume of the saga, as the manifest lists it. */
export interface SagaBookEntry {
  /** `book:<uid>`: how the saga names the book; the host resolves it through its catalog. */
  ref: string;
  title: string;
  /** 1..n, unique: the order the reader meets the volumes. */
  readingOrder: number;
  /** Unique when present: the order the volumes came out. */
  publicationOrder?: number;
  chronology?: SagaChronology;
  status: SagaBookStatus;
  /** What the volume does in the saga (`The opening`, `The turn`). */
  role?: string;
  /** When it joined the saga (ISO), `""` when the file does not say. */
  addedAt: string;
  /** Keys this version does not know, kept. */
  extra?: Record<string, unknown>;
}

/** A volume taken out of the saga: the record stays, the book keeps its repository. */
export interface SagaRemovedBook {
  ref: string;
  title: string;
  removedAt: string;
  reason?: string;
  extra?: Record<string, unknown>;
}

/** What `saga.md` says. */
export interface SagaManifest {
  /** `saga:<uid>`. */
  id: string;
  /** `sg-…`. */
  uid: string;
  schemaVersion: number;
  title: string;
  language: string;
  /** In reading order. */
  books: SagaBookEntry[];
  removed: SagaRemovedBook[];
  /** The body of the file: the description of the saga. */
  description: string;
  /** Keys of the frontmatter this version does not know, kept. */
  extra?: Record<string, unknown>;
}

/** A manifest that cannot be written as it is (a value a caller built wrong): the problems say why, in English. */
export class SagaManifestError extends Error {
  constructor(readonly problems: string[]) {
    super(`The saga manifest cannot be written: ${problems.join("; ")}.`);
    this.name = "SagaManifestError";
  }
}

const FILE_KEYS = new Set(["type", "id", "uid", "schema_version", "title", "language", "books", "removed"]);
const BOOK_KEYS = new Set(["ref", "title", "reading_order", "publication_order", "chronology", "status", "role", "added_at"]);
const CHRONOLOGY_KEYS = new Set(["label", "position", "relation"]);
const REMOVED_KEYS = new Set(["ref", "title", "removed_at", "reason"]);

function isMapping(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function textOf(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value).replace(/\r\n?/g, "\n").trim() : "";
}

function isText(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string" || typeof value === "number";
}

function extraOf(source: Record<string, unknown>, known: ReadonlySet<string>): Record<string, unknown> | undefined {
  const extra = Object.fromEntries(Object.entries(source).filter(([key]) => !known.has(key)));
  return Object.keys(extra).length ? extra : undefined;
}

function wholeOf(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isSafeInteger(value) ? value : undefined;
  if (typeof value === "string" && /^\d{1,9}$/.test(value.trim())) return Number(value.trim());
  return undefined;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value.trim());
  return undefined;
}

/** A moment as the file says it: the text it is (an ISO moment the engine wrote), or the ISO form of a date the YAML parser made of one. */
function momentOf(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value.trim() : undefined;
}

function newerSchemaProblem(version: number): string {
  return `the manifest was written by a newer version of Narrarium (schema ${version}): update Narrarium before changing it`;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  const text = textOf(value).toLowerCase();
  return (allowed as readonly string[]).includes(text) ? (text as T) : undefined;
}

/** `book:<uid>` from a reference, or why it is not one. */
function bookRefOf(value: unknown): { ref?: string; problem?: string } {
  const shown = typeof value === "string" ? value.trim() : String(value);
  const reading = readRef(value);
  const ref = reading.ref;
  if (!ref || ref.scope?.kind !== "book" || ref.segments.length || !isUid(ref.scope.id, "book")) {
    return { problem: `«${shown}» is not a book reference (book:<uid>)${reading.problem ? `: ${reading.problem}` : ""}` };
  }
  return { ref: `book:${ref.scope.id}` };
}

/** The uid of a book from its reference (`book:bk-…`) or from the uid itself; `undefined` for anything else. */
export function sagaBookUid(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (isUid(text, "book")) return text;
  const ref = bookRefOf(text).ref;
  return ref ? ref.slice("book:".length) : undefined;
}

/** The volume a reference (`book:<uid>`) or a uid names, when the saga lists it. */
export function findSagaBook(manifest: Pick<SagaManifest, "books">, refOrUid: string): SagaBookEntry | undefined {
  const uid = sagaBookUid(refOrUid);
  return uid ? manifest.books.find((book) => book.ref === `book:${uid}`) : undefined;
}

// ─── Reading ────────────────────────────────────────────────────────────────

interface ManifestReading {
  value: SagaManifest;
  problems: string[];
  /** The problems because of which a file rewritten from `value` would lose what the file says. */
  lost: string[];
}

function readChronology(raw: unknown, where: string, lost: string[]): SagaChronology | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isMapping(raw)) {
    lost.push(`${where} has a chronology that is not a mapping of fields: it is not read`);
    return undefined;
  }
  const label = textOf(raw.label);
  if (!isText(raw.label)) lost.push(`${where} has a chronology label that is not text: it is not read`);
  const position = numberOf(raw.position);
  if (raw.position !== undefined && raw.position !== null && position === undefined) lost.push(`${where} has a chronology position that is not a number: it is not read`);
  const relation = oneOf(raw.relation, SAGA_CHRONOLOGY_RELATIONS);
  if (raw.relation !== undefined && raw.relation !== null && raw.relation !== "" && !relation) lost.push(`${where} has a chronology relation that is not one of ${SAGA_CHRONOLOGY_RELATIONS.join(", ")}: it is not read`);
  const extra = extraOf(raw, CHRONOLOGY_KEYS);
  const chronology: SagaChronology = { ...(label ? { label } : {}), ...(position !== undefined ? { position } : {}), ...(relation ? { relation } : {}), ...(extra ? { extra } : {}) };
  return Object.keys(chronology).length ? chronology : undefined;
}

function readBook(raw: unknown, index: number, seen: Set<string>, lost: string[]): (SagaBookEntry & { declaredOrder: boolean }) | null {
  const where = `the volume ${index + 1} of books`;
  if (!isMapping(raw)) {
    lost.push(`${where} is not a mapping of fields: it is not read`);
    return null;
  }
  const reading = bookRefOf(raw.ref);
  if (!reading.ref) {
    lost.push(`${where} is not read: ${reading.problem}`);
    return null;
  }
  const ref = reading.ref;
  if (seen.has(ref)) {
    lost.push(`${ref} appears twice in books: the second is not read`);
    return null;
  }
  seen.add(ref);
  const label = `the volume ${ref}`;
  if (!isText(raw.title)) lost.push(`${label} has a title that is not text: it is not read`);
  const order = wholeOf(raw.reading_order);
  const declaredOrder = order !== undefined && order >= 1;
  if (raw.reading_order !== undefined && raw.reading_order !== null && !declaredOrder) lost.push(`${label} has a reading order that is not a whole number from 1: it is not read`);
  const publication = wholeOf(raw.publication_order);
  if (raw.publication_order !== undefined && raw.publication_order !== null && !(publication !== undefined && publication >= 1)) lost.push(`${label} has a publication order that is not a whole number from 1: it is not read`);
  const status = oneOf(raw.status, SAGA_BOOK_STATUSES);
  if (raw.status !== undefined && raw.status !== null && raw.status !== "" && !status) lost.push(`${label} has a status that is not one of ${SAGA_BOOK_STATUSES.join(", ")}: it is not read`);
  if (!isText(raw.role)) lost.push(`${label} has a role that is not text: it is not read`);
  const addedAt = momentOf(raw.added_at);
  if (addedAt === undefined) lost.push(`${label} has an added_at that is not a moment: it is not read`);
  const chronology = readChronology(raw.chronology, label, lost);
  const role = textOf(raw.role);
  const extra = extraOf(raw, BOOK_KEYS);
  return {
    ref,
    title: textOf(raw.title),
    readingOrder: order !== undefined && order >= 1 ? order : 0,
    ...(publication !== undefined && publication >= 1 ? { publicationOrder: publication } : {}),
    ...(chronology ? { chronology } : {}),
    status: status ?? "planned",
    ...(role ? { role } : {}),
    addedAt: addedAt ?? "",
    ...(extra ? { extra } : {}),
    declaredOrder,
  };
}

function readRemoved(raw: unknown, index: number, lost: string[]): SagaRemovedBook | null {
  const where = `the entry ${index + 1} of removed`;
  if (!isMapping(raw)) {
    lost.push(`${where} is not a mapping of fields: it is not read`);
    return null;
  }
  const reading = bookRefOf(raw.ref);
  if (!reading.ref) {
    lost.push(`${where} is not read: ${reading.problem}`);
    return null;
  }
  if (!isText(raw.title) || !isText(raw.reason)) lost.push(`${where} has a title or a reason that is not text: it is not read`);
  const removedAt = momentOf(raw.removed_at);
  if (removedAt === undefined) lost.push(`${where} has a removed_at that is not a moment: it is not read`);
  const reason = textOf(raw.reason);
  const extra = extraOf(raw, REMOVED_KEYS);
  return { ref: reading.ref, title: textOf(raw.title), removedAt: removedAt ?? "", ...(reason ? { reason } : {}), ...(extra ? { extra } : {}) };
}

function readManifest(content: string | null | undefined): ManifestReading {
  const lost: string[] = [];
  const said: string[] = [];
  const text = content ?? "";
  const document = parseMarkdown(text);
  if (!text.trim()) lost.push("the manifest is empty");
  else if (!document.hasFrontmatter) lost.push("the manifest has no frontmatter");
  if (document.error) lost.push(`the frontmatter cannot be read: ${document.error}`);
  const frontmatter = document.frontmatter;
  if (text.trim() && document.hasFrontmatter && !document.error) {
    // Without a type the file says it is a saga by nothing else; with another type it is another file, never rewritten as a saga.
    const type = textOf(frontmatter.type);
    if (!type) said.push("type must be saga: the manifest does not say it");
    else if (type !== "saga") lost.push(`type must be saga, not «${type}»`);
  }
  const rawId = textOf(frontmatter.id);
  let uid = textOf(frontmatter.uid);
  if (!uid && rawId.startsWith("saga:")) uid = rawId.slice("saga:".length);
  if (!isText(frontmatter.uid) || !isText(frontmatter.id)) lost.push("uid and id must be text");
  const id = rawId || (uid ? `saga:${uid}` : "");
  let schemaVersion = SAGA_SCHEMA_VERSION;
  if (frontmatter.schema_version !== undefined && frontmatter.schema_version !== null) {
    const version = wholeOf(frontmatter.schema_version);
    if (version === undefined || version < 1) lost.push("schema_version must be a whole number from 1");
    else schemaVersion = version;
    // A newer format may say what this version cannot: it is never rewritten by it.
    if (version !== undefined && version > SAGA_SCHEMA_VERSION) lost.push(newerSchemaProblem(version));
  }
  if (!isText(frontmatter.title) || !isText(frontmatter.language)) lost.push("title and language must be text");

  const books: Array<SagaBookEntry & { declaredOrder: boolean }> = [];
  const rawBooks = frontmatter.books;
  if (rawBooks !== undefined && rawBooks !== null && !Array.isArray(rawBooks)) lost.push("books must be a list: it is not read");
  if (Array.isArray(rawBooks)) {
    if (rawBooks.length > SAGA_BOOKS_MAX) lost.push(`books lists more than ${SAGA_BOOKS_MAX} volumes: those after the ${SAGA_BOOKS_MAX}th are not read`);
    const seen = new Set<string>();
    rawBooks.slice(0, SAGA_BOOKS_MAX).forEach((raw, index) => {
      const book = readBook(raw, index, seen, lost);
      if (book) books.push(book);
    });
  }
  const removed: SagaRemovedBook[] = [];
  const rawRemoved = frontmatter.removed;
  if (rawRemoved !== undefined && rawRemoved !== null && !Array.isArray(rawRemoved)) lost.push("removed must be a list: it is not read");
  if (Array.isArray(rawRemoved)) {
    if (rawRemoved.length > SAGA_REMOVED_MAX) lost.push(`removed has more than ${SAGA_REMOVED_MAX} entries: those after the ${SAGA_REMOVED_MAX}th are not read`);
    rawRemoved.slice(0, SAGA_REMOVED_MAX).forEach((raw, index) => {
      const entry = readRemoved(raw, index, lost);
      if (entry) removed.push(entry);
    });
  }

  // The volumes in reading order: those that say their place by it (the file's order between equals), then those that do not, in the file's order.
  const declared = books.filter((book) => book.declaredOrder).sort((left, right) => left.readingOrder - right.readingOrder);
  const undeclared = books.filter((book) => !book.declaredOrder);
  let next = declared.reduce((most, book) => Math.max(most, book.readingOrder), 0);
  const ordered: SagaBookEntry[] = [...declared, ...undeclared].map(({ declaredOrder, ...book }) => (declaredOrder ? book : { ...book, readingOrder: ++next }));

  const extra = extraOf(frontmatter, FILE_KEYS);
  const value: SagaManifest = {
    id,
    uid,
    schemaVersion,
    title: textOf(frontmatter.title),
    language: textOf(frontmatter.language) || "en",
    books: ordered,
    removed,
    description: document.body,
    ...(extra ? { extra } : {}),
  };
  const problems = [...new Set([...lost, ...said, ...sagaManifestProblems(value)])];
  return { value, problems, lost };
}

/** The saga of `saga.md` and what cannot be read of it, in English. An empty or unreadable file is never an empty saga: its problems say so. */
export function readSagaManifest(content: string | null | undefined): { value: SagaManifest; problems: string[] } {
  const { value, problems } = readManifest(content);
  return { value, problems };
}

/** The manifest as a constraint a tool may trust: any problem is a refusal (`FrontmatterError`), never a saga read in part. */
export function requireSagaManifest(content: string | null | undefined, language?: string): SagaManifest {
  const reading = readManifest(content);
  if (reading.problems.length) throw new FrontmatterError(SAGA_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

/** What keeps a manifest from being written as it is (in English): an identity that is not a saga's, a volume that is not a book, orders that collide. */
export function sagaManifestProblems(value: SagaManifest): string[] {
  const problems: string[] = [];
  if (!isUid(value.uid, "saga")) problems.push(`the uid of the saga must be a saga uid (sg-…), not «${value.uid}»`);
  else if (value.id !== `saga:${value.uid}`) problems.push(`the id of the saga must be saga:${value.uid}, not «${value.id}»`);
  if (value.schemaVersion > SAGA_SCHEMA_VERSION) problems.push(newerSchemaProblem(value.schemaVersion));
  else if (value.schemaVersion !== SAGA_SCHEMA_VERSION) problems.push(`schema_version must be ${SAGA_SCHEMA_VERSION}`);
  if (!value.title.trim()) problems.push("the saga has no title");
  else if (value.title.length > SAGA_TEXT_MAX_CHARS) problems.push(`the title of the saga is longer than ${SAGA_TEXT_MAX_CHARS} characters`);
  if (value.books.length > SAGA_BOOKS_MAX) problems.push(`the saga lists more than ${SAGA_BOOKS_MAX} volumes`);
  if (value.removed.length > SAGA_REMOVED_MAX) problems.push(`the history of the removed volumes has more than ${SAGA_REMOVED_MAX} entries`);
  const refs = new Set<string>();
  const readingOrders = new Map<number, string[]>();
  const publicationOrders = new Map<number, string[]>();
  for (const book of value.books) {
    const reading = bookRefOf(book.ref);
    if (!reading.ref || reading.ref !== book.ref) problems.push(reading.problem ?? `«${book.ref}» is not a book reference (book:<uid>)`);
    if (refs.has(book.ref)) problems.push(`${book.ref} is listed twice`);
    refs.add(book.ref);
    if (!book.title.trim()) problems.push(`the volume ${book.ref} has no title`);
    for (const [field, text] of [["title", book.title], ["role", book.role ?? ""], ["chronology label", book.chronology?.label ?? ""]] as const) {
      if (text.length > SAGA_TEXT_MAX_CHARS) problems.push(`the ${field} of ${book.ref} is longer than ${SAGA_TEXT_MAX_CHARS} characters`);
    }
    if (!(SAGA_BOOK_STATUSES as readonly string[]).includes(book.status)) problems.push(`the status of ${book.ref} must be one of ${SAGA_BOOK_STATUSES.join(", ")}`);
    if (!Number.isSafeInteger(book.readingOrder) || book.readingOrder < 1) problems.push(`the reading order of ${book.ref} must be a whole number from 1`);
    readingOrders.set(book.readingOrder, [...(readingOrders.get(book.readingOrder) ?? []), book.ref]);
    if (book.publicationOrder !== undefined) {
      if (!Number.isSafeInteger(book.publicationOrder) || book.publicationOrder < 1) problems.push(`the publication order of ${book.ref} must be a whole number from 1`);
      publicationOrders.set(book.publicationOrder, [...(publicationOrders.get(book.publicationOrder) ?? []), book.ref]);
    }
    if (book.chronology?.position !== undefined && !Number.isFinite(book.chronology.position)) problems.push(`the chronology position of ${book.ref} must be a number`);
    if (book.chronology?.relation !== undefined && !(SAGA_CHRONOLOGY_RELATIONS as readonly string[]).includes(book.chronology.relation)) problems.push(`the chronology relation of ${book.ref} must be one of ${SAGA_CHRONOLOGY_RELATIONS.join(", ")}`);
  }
  for (const [order, holders] of readingOrders) if (holders.length > 1) problems.push(`${holders.join(" and ")} are in the same place of the reading order (${order}): set the reading order again`);
  const places = [...readingOrders.keys()].sort((left, right) => left - right);
  if (places.some((order, index) => order !== index + 1) && places.length === value.books.length) problems.push(`the reading order must run from 1 to ${value.books.length} without gaps: set it again`);
  for (const [order, holders] of publicationOrders) if (holders.length > 1) problems.push(`${holders.join(" and ")} have the same publication order (${order})`);
  for (const entry of value.removed) {
    const reading = bookRefOf(entry.ref);
    if (!reading.ref) problems.push(`an entry of the history of the removed volumes is not a book's: ${reading.problem}`);
  }
  return problems;
}

// ─── Writing ────────────────────────────────────────────────────────────────

function chronologyMapping(chronology: SagaChronology): Record<string, unknown> {
  return {
    ...(chronology.label ? { label: chronology.label } : {}),
    ...(chronology.position !== undefined ? { position: chronology.position } : {}),
    ...(chronology.relation ? { relation: chronology.relation } : {}),
    ...Object.fromEntries(Object.entries(chronology.extra ?? {}).filter(([key]) => !CHRONOLOGY_KEYS.has(key))),
  };
}

function bookMapping(book: SagaBookEntry): Record<string, unknown> {
  const chronology = book.chronology ? chronologyMapping(book.chronology) : {};
  return {
    ref: book.ref,
    title: book.title,
    reading_order: book.readingOrder,
    ...(book.publicationOrder !== undefined ? { publication_order: book.publicationOrder } : {}),
    ...(Object.keys(chronology).length ? { chronology } : {}),
    status: book.status,
    ...(book.role ? { role: book.role } : {}),
    ...(book.addedAt ? { added_at: book.addedAt } : {}),
    ...Object.fromEntries(Object.entries(book.extra ?? {}).filter(([key]) => !BOOK_KEYS.has(key))),
  };
}

function removedMapping(entry: SagaRemovedBook): Record<string, unknown> {
  return {
    ref: entry.ref,
    title: entry.title,
    ...(entry.removedAt ? { removed_at: entry.removedAt } : {}),
    ...(entry.reason ? { reason: entry.reason } : {}),
    ...Object.fromEntries(Object.entries(entry.extra ?? {}).filter(([key]) => !REMOVED_KEYS.has(key))),
  };
}

/**
 * `saga.md` with this manifest: the volumes in reading order, the history of the removed ones, the description as the body, and the keys the engine
 * does not know (of `existing` and of the value) kept. An `existing` file that cannot be read whole is refused (`FrontmatterError`), and so is a value
 * that is not fit to be a manifest (`SagaManifestError`): nothing is written from a guess.
 */
export function serializeSagaManifest(value: SagaManifest, existing?: string | null): string {
  let base: Record<string, unknown> = {};
  if (typeof existing === "string" && existing.trim()) {
    const reading = readManifest(existing);
    if (reading.lost.length) throw new FrontmatterError(SAGA_FILE, reading.lost.join("; "));
    if (isUid(reading.value.uid, "saga") && reading.value.uid !== value.uid) {
      throw new SagaManifestError([`${SAGA_FILE} is the manifest of saga:${reading.value.uid}, not of saga:${value.uid}: one saga is never written over another`]);
    }
    base = parseMarkdown(existing).frontmatter;
  }
  const problems = sagaManifestProblems(value);
  if (problems.length) throw new SagaManifestError(problems);
  const books = [...value.books].sort((left, right) => left.readingOrder - right.readingOrder);
  const extra = Object.fromEntries(Object.entries(value.extra ?? {}).filter(([key]) => !FILE_KEYS.has(key)));
  // The identity first in a new file; in an existing one every key keeps its place.
  const skeleton: Record<string, unknown> = { type: undefined, id: undefined, uid: undefined, schema_version: undefined, title: undefined, language: undefined };
  const managed: Record<string, unknown> = {
    type: "saga",
    id: value.id,
    uid: value.uid,
    schema_version: value.schemaVersion,
    title: value.title,
    language: value.language,
    books: books.length ? books.map(bookMapping) : undefined,
    removed: value.removed.length ? value.removed.map(removedMapping) : undefined,
  };
  return renderMarkdown({ ...skeleton, ...base, ...extra, ...managed }, value.description.trim());
}

/** The change that writes the manifest, expecting `saga.md` as it was read (`null`: a new saga); none when the file already says it. */
export function sagaManifestChanges(file: Pick<BookFileContent, "content" | "hash"> | null, value: SagaManifest): BookFileChange[] {
  const content = serializeSagaManifest(value, file?.content ?? null);
  if (file && file.content === content) return [];
  return [{ path: SAGA_FILE, content, expectedHash: file ? file.hash : null }];
}

/** A new saga, with no volumes yet: a fresh saga uid unless one is given (refused when it is not a saga uid, like an empty title). */
export function newSagaManifest(input: { title: string; language: string; description?: string; uid?: string }): SagaManifest {
  const uid = input.uid?.trim() || newUid("saga");
  const title = (input.title ?? "").trim();
  const problems: string[] = [];
  if (!isUid(uid, "saga")) problems.push(`«${uid}» is not a saga uid (sg-…)`);
  if (!title) problems.push("the saga needs a title");
  else if (title.length > SAGA_TEXT_MAX_CHARS) problems.push(`the title is longer than ${SAGA_TEXT_MAX_CHARS} characters`);
  if (problems.length) throw new SagaManifestError(problems);
  return { id: `saga:${uid}`, uid, schemaVersion: SAGA_SCHEMA_VERSION, title, language: (input.language ?? "").trim() || "en", books: [], removed: [], description: (input.description ?? "").trim() };
}

// ─── The orders ─────────────────────────────────────────────────────────────

/** Which of the three orders: the reader's, the order of release, the time of the story. */
export type SagaBookOrder = "reading" | "publication" | "chronology";

/**
 * The volumes in one of the three orders. A volume without a publication order (not out yet) or without a chronology position comes after those that
 * have one, in reading order.
 */
export function sagaBooksInOrder(manifest: Pick<SagaManifest, "books">, order: SagaBookOrder): SagaBookEntry[] {
  const reading = [...manifest.books].sort((left, right) => left.readingOrder - right.readingOrder);
  if (order === "reading") return reading;
  const key = (book: SagaBookEntry) => (order === "publication" ? book.publicationOrder : book.chronology?.position);
  const placed = reading.filter((book) => key(book) !== undefined).sort((left, right) => (key(left) as number) - (key(right) as number));
  return [...placed, ...reading.filter((book) => key(book) === undefined)];
}

// ─── Membership ─────────────────────────────────────────────────────────────

/** What an operation on the membership returns: the new manifest, or the one it was given (the same object) and why nothing changed. */
export interface SagaOperationResult {
  manifest: SagaManifest;
  /** In English; empty when the operation was applied. */
  problems: string[];
}

/** A volume to add to the saga. */
export interface SagaBookInput {
  ref: string;
  title: string;
  /** Its place in the reading order (1..n+1); the volumes from there move one place on. Default: the last. */
  readingOrder?: number;
  publicationOrder?: number;
  chronology?: SagaChronology;
  role?: string;
  status?: SagaBookStatus;
}

/** What changes of a volume; `null` takes a field away. The reference never changes: it is the volume's identity. */
export interface SagaBookPatch {
  title?: string;
  readingOrder?: number;
  publicationOrder?: number | null;
  chronology?: SagaChronology | null;
  role?: string | null;
  status?: SagaBookStatus;
}

/** Which order `reorderSagaBooks` sets. */
export type SagaOrderField = "reading_order" | "publication_order";

function refuse(manifest: SagaManifest, problems: string[]): SagaOperationResult {
  return { manifest, problems };
}

function titleProblem(title: unknown, what: string): string | null {
  const text = typeof title === "string" ? title.trim() : "";
  if (!text) return `${what} needs a title`;
  return text.length > SAGA_TEXT_MAX_CHARS ? `the title of ${what} is longer than ${SAGA_TEXT_MAX_CHARS} characters` : null;
}

function optionalTextProblem(value: unknown, field: string, what: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return `the ${field} of ${what} must be text`;
  return value.trim().length > SAGA_TEXT_MAX_CHARS ? `the ${field} of ${what} is longer than ${SAGA_TEXT_MAX_CHARS} characters` : null;
}

function chronologyOf(value: unknown, what: string, problems: string[]): SagaChronology | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isMapping(value)) {
    problems.push(`the chronology of ${what} must be { label?, position?, relation? }`);
    return undefined;
  }
  const labelProblem = optionalTextProblem(value.label, "chronology label", what);
  if (labelProblem) problems.push(labelProblem);
  if (value.position !== undefined && value.position !== null && !(typeof value.position === "number" && Number.isFinite(value.position))) problems.push(`the chronology position of ${what} must be a number`);
  if (value.relation !== undefined && value.relation !== null && !(SAGA_CHRONOLOGY_RELATIONS as readonly unknown[]).includes(value.relation)) problems.push(`the chronology relation of ${what} must be one of ${SAGA_CHRONOLOGY_RELATIONS.join(", ")}`);
  const label = typeof value.label === "string" ? value.label.trim() : "";
  const extra = isMapping(value.extra) && Object.keys(value.extra).length ? { ...value.extra } : undefined;
  const chronology: SagaChronology = {
    ...(label ? { label } : {}),
    ...(typeof value.position === "number" && Number.isFinite(value.position) ? { position: value.position } : {}),
    ...(typeof value.relation === "string" && (SAGA_CHRONOLOGY_RELATIONS as readonly string[]).includes(value.relation) ? { relation: value.relation as SagaChronologyRelation } : {}),
    ...(extra ? { extra } : {}),
  };
  return Object.keys(chronology).length ? chronology : undefined;
}

function statusProblem(status: unknown, what: string): string | null {
  return (SAGA_BOOK_STATUSES as readonly unknown[]).includes(status) ? null : `the status of ${what} must be one of ${SAGA_BOOK_STATUSES.join(", ")}`;
}

function publicationProblem(manifest: SagaManifest, order: unknown, ref: string): string | null {
  if (!(typeof order === "number" && Number.isSafeInteger(order) && order >= 1)) return `the publication order of ${ref} must be a whole number from 1`;
  const holder = manifest.books.find((book) => book.ref !== ref && book.publicationOrder === order);
  return holder ? `publication order ${order} is the one of ${holder.ref} («${holder.title}»): set the publication order again to change it` : null;
}

/** The volumes in the order given, numbered 1..n in it. */
function numbered(books: readonly SagaBookEntry[]): SagaBookEntry[] {
  return books.map((book, index) => (book.readingOrder === index + 1 ? book : { ...book, readingOrder: index + 1 }));
}

function inReadingOrder(manifest: Pick<SagaManifest, "books">): SagaBookEntry[] {
  return [...manifest.books].sort((left, right) => left.readingOrder - right.readingOrder);
}

/**
 * The saga with a volume added: at its place in the reading order (the last by default; the volumes from there move one place on), with the status
 * `planned` unless another is given, and the moment it joined. A reference that is not a book's, a book the saga lists already, a title missing and an
 * order that collides are refused. A book removed earlier can come back: its record in the history stays.
 */
export function addBookToSaga(manifest: SagaManifest, input: SagaBookInput, now: Date): SagaOperationResult {
  const reading = bookRefOf(input.ref);
  if (!reading.ref) return refuse(manifest, [reading.problem ?? "the reference is not a book's"]);
  const ref = reading.ref;
  if (manifest.books.some((book) => book.ref === ref)) return refuse(manifest, [`${ref} is already in the saga`]);
  if (manifest.books.length >= SAGA_BOOKS_MAX) return refuse(manifest, [`the saga lists ${SAGA_BOOKS_MAX} volumes already: no more can be added`]);
  const problems: string[] = [];
  const title = titleProblem(input.title, ref);
  if (title) problems.push(title);
  const status = input.status ?? "planned";
  const statusIssue = statusProblem(status, ref);
  if (statusIssue) problems.push(statusIssue);
  const last = manifest.books.length + 1;
  const place = input.readingOrder ?? last;
  if (!(Number.isSafeInteger(place) && place >= 1 && place <= last)) problems.push(`the reading order of ${ref} must be a whole number from 1 to ${last}`);
  if (input.publicationOrder !== undefined) {
    const issue = publicationProblem(manifest, input.publicationOrder, ref);
    if (issue) problems.push(issue);
  }
  const chronology = chronologyOf(input.chronology, ref, problems);
  const roleIssue = optionalTextProblem(input.role, "role", ref);
  if (roleIssue) problems.push(roleIssue);
  if (problems.length) return refuse(manifest, problems);
  const role = (input.role ?? "").trim();
  const entry: SagaBookEntry = {
    ref,
    title: input.title.trim(),
    readingOrder: place,
    ...(input.publicationOrder !== undefined ? { publicationOrder: input.publicationOrder } : {}),
    ...(chronology ? { chronology } : {}),
    status,
    ...(role ? { role } : {}),
    addedAt: now.toISOString(),
  };
  const books = inReadingOrder(manifest);
  books.splice(place - 1, 0, entry);
  return { manifest: { ...manifest, books: numbered(books) }, problems: [] };
}

/**
 * The saga without a volume: its entry moves to the history of the removed volumes (with when and why), the volumes after it close the gap in the
 * reading order. Nothing else is deleted: the book keeps its repository, the other volumes keep their publication order and chronology.
 */
export function removeBookFromSaga(manifest: SagaManifest, ref: string, now: Date, reason?: string): SagaOperationResult {
  const reading = bookRefOf(ref);
  if (!reading.ref) return refuse(manifest, [reading.problem ?? "the reference is not a book's"]);
  const entry = manifest.books.find((book) => book.ref === reading.ref);
  if (!entry) return refuse(manifest, [`${reading.ref} is not a volume of the saga`]);
  if (manifest.removed.length >= SAGA_REMOVED_MAX) return refuse(manifest, [`the history of the removed volumes has ${SAGA_REMOVED_MAX} entries already`]);
  const reasonIssue = optionalTextProblem(reason, "reason of the removal", reading.ref);
  if (reasonIssue) return refuse(manifest, [reasonIssue]);
  const why = (reason ?? "").trim();
  const record: SagaRemovedBook = { ref: entry.ref, title: entry.title, removedAt: now.toISOString(), ...(why ? { reason: why } : {}), ...(entry.extra ? { extra: entry.extra } : {}) };
  return { manifest: { ...manifest, books: numbered(inReadingOrder(manifest).filter((book) => book !== entry)), removed: [...manifest.removed, record] }, problems: [] };
}

/**
 * The saga with one order set again, from the references in their new order. The reading order names every volume once; the publication order names
 * every volume that has one (it may add volumes that had none), and numbers them 1..k. The other orders do not move.
 */
export function reorderSagaBooks(manifest: SagaManifest, orderedRefs: readonly string[], field: SagaOrderField): SagaOperationResult {
  if (field !== "reading_order" && field !== "publication_order") return refuse(manifest, ["the order to set must be reading_order or publication_order"]);
  const problems: string[] = [];
  const refs: string[] = [];
  for (const value of orderedRefs) {
    const reading = bookRefOf(value);
    if (!reading.ref) {
      problems.push(reading.problem ?? "a reference is not a book's");
      continue;
    }
    if (refs.includes(reading.ref)) problems.push(`${reading.ref} is named twice`);
    else if (!manifest.books.some((book) => book.ref === reading.ref)) problems.push(`${reading.ref} is not a volume of the saga`);
    refs.push(reading.ref);
  }
  const missing = manifest.books.filter((book) => !refs.includes(book.ref) && (field === "reading_order" || book.publicationOrder !== undefined));
  if (missing.length) problems.push(`${field === "reading_order" ? "the reading order must name every volume" : "the publication order must keep every volume that has one"}: ${missing.map((book) => book.ref).join(", ")} ${missing.length === 1 ? "is" : "are"} missing`);
  if (problems.length) return refuse(manifest, [...new Set(problems)]);
  if (field === "reading_order") {
    const byRef = new Map(manifest.books.map((book) => [book.ref, book]));
    return { manifest: { ...manifest, books: numbered(refs.map((ref) => byRef.get(ref) as SagaBookEntry)) }, problems: [] };
  }
  const places = new Map(refs.map((ref, index) => [ref, index + 1]));
  const books = inReadingOrder(manifest).map((book) => {
    const order = places.get(book.ref);
    return order === undefined || order === book.publicationOrder ? book : { ...book, publicationOrder: order };
  });
  return { manifest: { ...manifest, books }, problems: [] };
}

/** The saga with a volume's title changed. */
export function renameSagaBook(manifest: SagaManifest, ref: string, title: string): SagaOperationResult {
  return updateSagaBook(manifest, ref, { title });
}

/** The saga with the fields of a volume changed (`null` takes one away); a new reading order moves the volume there and the others make room. */
export function updateSagaBook(manifest: SagaManifest, ref: string, patch: SagaBookPatch): SagaOperationResult {
  const reading = bookRefOf(ref);
  if (!reading.ref) return refuse(manifest, [reading.problem ?? "the reference is not a book's"]);
  const entry = manifest.books.find((book) => book.ref === reading.ref);
  if (!entry) return refuse(manifest, [`${reading.ref} is not a volume of the saga`]);
  const problems: string[] = [];
  if (patch.title !== undefined) {
    const issue = titleProblem(patch.title, entry.ref);
    if (issue) problems.push(issue);
  }
  if (patch.status !== undefined) {
    const issue = statusProblem(patch.status, entry.ref);
    if (issue) problems.push(issue);
  }
  if (patch.role !== undefined && patch.role !== null) {
    const issue = optionalTextProblem(patch.role, "role", entry.ref);
    if (issue) problems.push(issue);
  }
  if (patch.publicationOrder !== undefined && patch.publicationOrder !== null) {
    const issue = publicationProblem(manifest, patch.publicationOrder, entry.ref);
    if (issue) problems.push(issue);
  }
  const chronology = patch.chronology === undefined || patch.chronology === null ? undefined : chronologyOf(patch.chronology, entry.ref, problems);
  if (patch.readingOrder !== undefined && !(Number.isSafeInteger(patch.readingOrder) && patch.readingOrder >= 1 && patch.readingOrder <= manifest.books.length)) {
    problems.push(`the reading order of ${entry.ref} must be a whole number from 1 to ${manifest.books.length}`);
  }
  if (problems.length) return refuse(manifest, problems);
  const { publicationOrder: _publication, chronology: _chronology, role: _role, ...rest } = entry;
  const role = patch.role === undefined ? entry.role : (patch.role ?? "").trim();
  const publicationOrder = patch.publicationOrder === undefined ? entry.publicationOrder : patch.publicationOrder ?? undefined;
  const nextChronology = patch.chronology === undefined ? entry.chronology : chronology;
  const updated: SagaBookEntry = {
    ...rest,
    ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
    ...(publicationOrder !== undefined ? { publicationOrder } : {}),
    ...(nextChronology ? { chronology: nextChronology } : {}),
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(role ? { role } : {}),
  };
  const ordered = inReadingOrder(manifest);
  const place = patch.readingOrder !== undefined ? patch.readingOrder - 1 : ordered.indexOf(entry);
  const books = ordered.filter((book) => book !== entry);
  books.splice(place, 0, updated);
  return { manifest: { ...manifest, books: numbered(books) }, problems: [] };
}
