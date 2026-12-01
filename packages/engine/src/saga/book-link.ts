import { isMap, parseDocument, stringify } from "yaml";
import { assertFrontmatterReadable, parseMarkdown } from "../markdown/frontmatter.js";
import { BOOK_FILE } from "../book/paths.js";
import type { BookFileChange, BookFileContent } from "../book/store.js";
import { isUid, newUid, readRef } from "../refs/refs.js";
import { isItalian, splitFrontmatter } from "../util/text.js";
import { sagaBookUid, type SagaManifest } from "./manifest.js";

/**
 * The side of the membership a book keeps: `uid: bk-…` (its identity, which the saga lists as `book:<uid>`) and `saga: saga:<uid>` in its `book.md`.
 * The two sides live in two repositories and are written by two commits, so they can disagree: `sagaMembershipProblems` says where. A book belongs
 * to one saga at a time; a book without `saga` is a book as it always was.
 */

/** What `book.md` says of the saga it belongs to. */
export interface BookSagaLink {
  /** `bk-…`, when the book has a uid. */
  uid?: string;
  /** `saga:<uid>`, when the book belongs to a saga. */
  saga?: string;
}

/** `saga:<uid>` from a reference, or `undefined` when it is not one. */
function sagaRefOf(value: unknown): string | undefined {
  const ref = readRef(value).ref;
  return ref && ref.scope?.kind === "saga" && !ref.segments.length && isUid(ref.scope.id, "saga") ? `saga:${ref.scope.id}` : undefined;
}

function shown(value: unknown): string {
  return typeof value === "string" ? value.trim() : JSON.stringify(value) ?? String(value);
}

function present(value: unknown): boolean {
  return value !== undefined && value !== null && !(typeof value === "string" && !value.trim());
}

/** The uid and the saga of `book.md`, and what cannot be read of them (in English). */
export function readBookSagaLink(content: string | null | undefined): { value: BookSagaLink; problems: string[] } {
  const document = parseMarkdown(content ?? "");
  const problems: string[] = [];
  if (document.error) problems.push(`the frontmatter of book.md cannot be read: ${document.error}`);
  const value: BookSagaLink = {};
  const uid = document.frontmatter.uid;
  if (present(uid)) {
    if (typeof uid === "string" && isUid(uid.trim(), "book")) value.uid = uid.trim();
    else problems.push(`book.md has the uid «${shown(uid)}», which is not a book uid (bk-…)`);
  }
  const saga = document.frontmatter.saga;
  if (present(saga)) {
    const ref = sagaRefOf(saga);
    if (ref) value.saga = ref;
    else problems.push(`book.md has the saga «${shown(saga)}», which is not a saga reference (saga:<uid>)`);
  }
  return { value, problems };
}

/**
 * `raw` with these keys of its frontmatter set and those removed, and nothing else touched: the other keys with their comments and their empty values,
 * and the body to the byte. The caller has checked that the frontmatter can be read.
 */
function withFrontmatterKeys(raw: string, set: Record<string, string>, remove: readonly string[] = []): string {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const eol = /^\uFEFF?---\r\n/.test(raw) ? "\r\n" : "\n";
  const split = splitFrontmatter(raw);
  if (!split) {
    const yaml = Object.keys(set).length ? stringify(set, { lineWidth: 0 }).trimEnd() : "";
    if (!yaml) return raw;
    const body = raw.slice(bom.length);
    return `${bom}---${eol}${yaml.replace(/\n/g, eol)}${eol}---${eol}${body.trim() ? `${eol}${body}` : ""}`;
  }
  const document = parseDocument(split.yaml);
  for (const [key, value] of Object.entries(set)) document.set(key, value);
  for (const key of remove) document.delete(key);
  const empty = document.contents === null || (isMap(document.contents) && !document.contents.items.length && !document.contents.commentBefore && !document.commentBefore && !document.comment);
  const yaml = empty ? "" : document.toString({ lineWidth: 0 }).trimEnd();
  return `${bom}---${eol}${yaml ? `${yaml.replace(/\n/g, eol)}${eol}` : ""}---${eol}${split.body}`;
}

/** What linking a book to its saga gives: the new `book.md`, the book's uid (the one it had, or the new one) and whether anything changed. */
export interface BookSagaLinkResult {
  content: string;
  bookUid: string;
  sagaRef: string;
  changed: boolean;
}

/**
 * `book.md` linked to a saga: `saga: saga:<uid>`, and a uid when the book has none (the one given, else a new one); every other key and the body as they
 * were. Refused (with the reason, in English) when the reference is not a saga's, when the book already belongs to another saga (one at a time: unlink
 * it first), when its uid is not a book uid, or when a uid is given and the book has another one (a book keeps its uid). A frontmatter that cannot be
 * read is never rewritten (`FrontmatterError`).
 */
export function linkBookToSaga(bookMd: string | null | undefined, input: { sagaRef: string; bookUid?: string }): BookSagaLinkResult | { problem: string } {
  if (typeof bookMd !== "string") return { problem: "the book has no book.md" };
  assertFrontmatterReadable(BOOK_FILE, parseMarkdown(bookMd));
  const sagaRef = sagaRefOf(input.sagaRef);
  if (!sagaRef) return { problem: `«${shown(input.sagaRef)}» is not a saga reference (saga:<uid>)` };
  const reading = readBookSagaLink(bookMd);
  if (reading.problems.length) return { problem: `${reading.problems.join("; ")}: correct book.md before linking the book to a saga` };
  const current = reading.value;
  if (current.saga && current.saga !== sagaRef) return { problem: `the book already belongs to ${current.saga}: unlink it first, a book belongs to one saga at a time` };
  if (input.bookUid !== undefined) {
    if (!isUid(input.bookUid, "book")) return { problem: `«${shown(input.bookUid)}» is not a book uid (bk-…)` };
    if (current.uid && current.uid !== input.bookUid) return { problem: `book.md already has the uid ${current.uid}: a book keeps its uid` };
  }
  const bookUid = current.uid ?? input.bookUid ?? newUid("book");
  if (current.uid === bookUid && current.saga === sagaRef) return { content: bookMd, bookUid, sagaRef, changed: false };
  return { content: withFrontmatterKeys(bookMd, { uid: bookUid, saga: sagaRef }), bookUid, sagaRef, changed: true };
}

/**
 * `book.md` without its saga: the `saga` key goes, the uid stays (the book keeps its identity, and the saga's history names it by it), everything else
 * as it was. A frontmatter that cannot be read is never rewritten (`FrontmatterError`).
 */
export function unlinkBookFromSaga(bookMd: string): { content: string; changed: boolean; sagaRef?: string } {
  const document = parseMarkdown(bookMd);
  assertFrontmatterReadable(BOOK_FILE, document);
  if (!("saga" in document.frontmatter)) return { content: bookMd, changed: false };
  const sagaRef = sagaRefOf(document.frontmatter.saga);
  return { content: withFrontmatterKeys(bookMd, {}, ["saga"]), changed: true, ...(sagaRef ? { sagaRef } : {}) };
}

/**
 * The change of `book.md` that links the book to a saga (`link`) or unlinks it (`null`), expecting the file as it was read; none when the file already
 * says it. The saga's side (`saga.md`) is another repository: the host commits it there (`sagaManifestChanges`).
 */
export function bookSagaLinkChanges(file: Pick<BookFileContent, "content" | "hash"> | null, link: { sagaRef: string; bookUid?: string } | null): { changes: BookFileChange[]; bookUid?: string } | { problem: string } {
  if (!file) return { problem: "the book has no book.md" };
  if (link === null) {
    const result = unlinkBookFromSaga(file.content);
    const uid = readBookSagaLink(file.content).value.uid;
    return { changes: result.changed ? [{ path: BOOK_FILE, content: result.content, expectedHash: file.hash }] : [], ...(uid ? { bookUid: uid } : {}) };
  }
  const result = linkBookToSaga(file.content, link);
  if ("problem" in result) return result;
  return { changes: result.changed ? [{ path: BOOK_FILE, content: result.content, expectedHash: file.hash }] : [], bookUid: result.bookUid };
}

// ─── The two sides of the membership ────────────────────────────────────────

/**
 * - `points_elsewhere`: the saga lists the book, and its `book.md` names another saga.
 * - `not_linked`: the saga lists the book, and its `book.md` names no saga.
 * - `not_listed`: the book's `book.md` names the saga, and the saga does not list it (it may have removed it).
 * - `two_sagas`: two sagas list the book (a book belongs to one saga at a time).
 * - `invalid_link`: the book's `saga` is not a saga reference.
 * - `duplicate_uid`: two books have the same uid (a copied repository keeps the uid of its original).
 */
export type SagaMembershipProblemKind = "points_elsewhere" | "not_linked" | "not_listed" | "two_sagas" | "invalid_link" | "duplicate_uid";

/** A book as the host read it: its uid and the saga its `book.md` names. */
export interface SagaMembershipBook {
  uid: string;
  sagaRef?: string;
}

/** Where the two sides of a membership disagree. */
export interface SagaMembershipProblem {
  kind: SagaMembershipProblemKind;
  /** The uid of the book. */
  book: string;
  /** The saga concerned (`saga:<uid>`). */
  saga?: string;
  /** `two_sagas`: the sagas that list the book. */
  sagas?: string[];
  /** The saga the book's `book.md` names. */
  pointsTo?: string;
  /** `not_listed`: when the saga removed the book, when it did. */
  removedAt?: string;
  /** In English. */
  message: string;
}

/**
 * Where the manifests and the books disagree about who belongs to whom. Only what the caller read is checked: a book listed by a saga and not among
 * `books` (one the caller may not open) is not a problem, and neither is a book that names a saga not among `manifests`.
 */
export function sagaMembershipProblems(manifests: SagaManifest | readonly SagaManifest[], books: readonly SagaMembershipBook[]): SagaMembershipProblem[] {
  const given: readonly SagaManifest[] = Array.isArray(manifests) ? manifests : [manifests as SagaManifest];
  // The same saga given twice is one saga.
  const sagas = given.filter((manifest, index) => given.findIndex((other) => other.uid === manifest.uid) === index);
  const problems: SagaMembershipProblem[] = [];
  const byUid = new Map<string, SagaMembershipBook>();
  const counts = new Map<string, number>();
  for (const book of books) {
    counts.set(book.uid, (counts.get(book.uid) ?? 0) + 1);
    if (!byUid.has(book.uid)) byUid.set(book.uid, book);
  }
  for (const [uid, count] of counts) {
    if (count > 1) problems.push({ kind: "duplicate_uid", book: uid, message: `${count} books have the uid ${uid}: a copied repository keeps the uid of its original; give the copy a new uid` });
  }
  const pointing = new Map<string, string | undefined>();
  for (const book of byUid.values()) {
    if (!present(book.sagaRef)) continue;
    const ref = sagaRefOf(book.sagaRef);
    if (ref) pointing.set(book.uid, ref);
    else problems.push({ kind: "invalid_link", book: book.uid, message: `the book ${book.uid} names «${shown(book.sagaRef)}» as its saga, which is not a saga reference (saga:<uid>)` });
  }
  const listedIn = new Map<string, string[]>();
  for (const manifest of sagas) {
    const saga = `saga:${manifest.uid}`;
    const listed = new Set<string>();
    for (const entry of manifest.books) {
      const uid = sagaBookUid(entry.ref);
      if (!uid) continue;
      listed.add(uid);
      listedIn.set(uid, [...(listedIn.get(uid) ?? []), saga]);
      const book = byUid.get(uid);
      if (!book || (present(book.sagaRef) && !pointing.has(uid))) continue;
      const pointsTo = pointing.get(uid);
      if (!pointsTo) problems.push({ kind: "not_linked", book: uid, saga, message: `${saga} lists the book ${uid}, whose book.md names no saga: link the book to the saga, or remove it from the saga` });
      else if (pointsTo !== saga) problems.push({ kind: "points_elsewhere", book: uid, saga, pointsTo, message: `${saga} lists the book ${uid}, whose book.md names ${pointsTo}: a book belongs to one saga, remove it from one of them` });
    }
    for (const [uid, pointsTo] of pointing) {
      if (pointsTo !== saga || listed.has(uid)) continue;
      const removal = [...manifest.removed].reverse().find((entry) => entry.ref === `book:${uid}`);
      problems.push({
        kind: "not_listed",
        book: uid,
        saga,
        pointsTo,
        ...(removal?.removedAt ? { removedAt: removal.removedAt } : {}),
        message: removal
          ? `the book ${uid} names ${saga}, which removed it${removal.removedAt ? ` (${removal.removedAt.slice(0, 10)})` : ""}: unlink the book, or add it back to the saga`
          : `the book ${uid} names ${saga}, which does not list it: add it to the saga, or unlink the book`,
      });
    }
  }
  for (const [uid, listing] of listedIn) {
    const distinct = [...new Set(listing)];
    if (distinct.length > 1) problems.push({ kind: "two_sagas", book: uid, sagas: distinct, message: `the book ${uid} is listed by ${distinct.length} sagas (${distinct.join(", ")}): a book belongs to one saga at a time` });
  }
  return problems;
}

/** A membership problem in words, in English or in Italian (the language of the interface). */
export function sagaMembershipProblemText(problem: SagaMembershipProblem, language: string): string {
  if (!isItalian(language)) return `${problem.message.charAt(0).toUpperCase()}${problem.message.slice(1)}.`;
  const book = problem.book;
  switch (problem.kind) {
    case "duplicate_uid":
      return `Più libri hanno l'uid ${book}: un repository copiato tiene l'uid dell'originale; dai alla copia un uid nuovo.`;
    case "invalid_link":
      return `Il libro ${book} indica come saga un valore che non è un riferimento a una saga (saga:<uid>).`;
    case "not_linked":
      return `${problem.saga} elenca il libro ${book}, ma il suo book.md non indica nessuna saga: collega il libro alla saga, o toglilo dalla saga.`;
    case "points_elsewhere":
      return `${problem.saga} elenca il libro ${book}, ma il suo book.md indica ${problem.pointsTo}: un libro appartiene a una sola saga, toglilo da una delle due.`;
    case "not_listed":
      return problem.removedAt
        ? `Il libro ${book} indica ${problem.saga}, che l'ha tolto (${problem.removedAt.slice(0, 10)}): scollega il libro, o rimettilo nella saga.`
        : `Il libro ${book} indica ${problem.saga}, che non lo elenca: aggiungilo alla saga, o scollega il libro.`;
    case "two_sagas":
      return `Il libro ${book} è elencato da ${problem.sagas?.length ?? 2} saghe (${(problem.sagas ?? []).join(", ")}): un libro appartiene a una saga alla volta.`;
  }
}
