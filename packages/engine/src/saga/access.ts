import { isUid, readRef } from "../refs/refs.js";
import { sagaBooksInOrder, sagaBookUid, type SagaBookEntry, type SagaManifest } from "./manifest.js";

/**
 * Who sees what of a saga. The host decides which books a viewer may open (its catalog and the caller's permissions: `allowedBooks`); the saga adds two
 * rules of its own. A reference into a book that the manifest does not list, or into another saga, is refused whatever the permissions say (a
 * reference can be made up). And a reader is told nothing of a volume later in the READING order than where they are, even when its story comes first
 * in the saga's time: a prequel listed second keeps its secrets from whoever reads the first volume.
 */

/** Who is looking: the author, an agent working for them, a reader of the saga, anyone. */
export type SagaViewerKind = "author" | "agent" | "reader" | "public";

/** Where a reader is: the volume (its uid, or `book:<uid>`) and, when known, the chapter (a reference). */
export interface SagaReadingPosition {
  book: string;
  chapter?: string;
}

/** A viewer of the saga, as the host authorized it. */
export interface SagaViewer {
  kind: SagaViewerKind;
  /** The uids of the books the host lets this viewer open. */
  allowedBooks: ReadonlySet<string>;
  /** A reader's place in the saga: what lies after it in reading order is not told. */
  position?: SagaReadingPosition;
}

/** Why a reference is refused. */
export type SagaRefDenialReason = "not_member" | "not_authorized" | "later_in_reading_order" | "invalid" | "other_saga";

/** The references a viewer may follow, and the others with why. */
export interface SagaRefFilter {
  /** As given, in their order. */
  allowed: string[];
  denied: Array<{ ref: string; reason: SagaRefDenialReason }>;
}

/** The volumes around a reader's position, in reading order. */
export interface SagaReadingProjection {
  /** Before the position in reading order: read, everything of them may be known. */
  readBooks: SagaBookEntry[];
  /** The volume being read (its uid), the chapter when known, and its entry when the saga lists it; `null` without a position. */
  current: { book: string; chapter?: string; entry?: SagaBookEntry } | null;
  /** After the position in reading order (every volume, without a position or with one outside the saga): nothing of them may be known. */
  unreadBooks: SagaBookEntry[];
}

/** Whether a viewer is held to a reading position: readers and the public are, the author and the agents are not. */
export function isSagaReader(viewer: Pick<SagaViewer, "kind">): boolean {
  return viewer.kind === "reader" || viewer.kind === "public";
}

function allows(viewer: Pick<SagaViewer, "allowedBooks">, uid: string): boolean {
  return viewer.allowedBooks.has(uid) || viewer.allowedBooks.has(`book:${uid}`);
}

/** The volumes of the saga the host lets the viewer open, in reading order (a book the saga does not list is never one of them). */
export function authorizedBooks(manifest: Pick<SagaManifest, "books">, viewer: Pick<SagaViewer, "allowedBooks">): SagaBookEntry[] {
  return sagaBooksInOrder(manifest, "reading").filter((book) => {
    const uid = sagaBookUid(book.ref);
    return uid !== undefined && allows(viewer, uid);
  });
}

/**
 * The volumes before, at and after a position, in READING order (not in the order of the story's time, nor of publication). Without a position nothing
 * is read yet; a position in a book the saga does not list leaves every volume unread.
 */
export function readingProjection(manifest: Pick<SagaManifest, "books"> | null | undefined, position: SagaReadingPosition | null | undefined): SagaReadingProjection {
  const uid = position ? sagaBookUid(position.book) ?? position.book : undefined;
  const chapter = position?.chapter ? { chapter: position.chapter } : {};
  if (!manifest) return { readBooks: [], current: position && uid ? { book: uid, ...chapter } : null, unreadBooks: [] };
  const books = sagaBooksInOrder(manifest, "reading");
  if (!position || !uid) return { readBooks: [], current: null, unreadBooks: books };
  const index = books.findIndex((book) => book.ref === `book:${uid}`);
  if (index < 0) return { readBooks: [], current: { book: uid, ...chapter }, unreadBooks: books };
  return { readBooks: books.slice(0, index), current: { book: uid, ...chapter, entry: books[index] }, unreadBooks: books.slice(index + 1) };
}

/**
 * The volumes whose content may be told to the viewer, in reading order: for the author and the agents those the host authorizes; for a reader or
 * the public only those read and the one being read (`position`, else nothing), among the authorized ones.
 */
export function visibleSagaBooks(manifest: Pick<SagaManifest, "books">, viewer: SagaViewer): SagaBookEntry[] {
  const authorized = authorizedBooks(manifest, viewer);
  if (!isSagaReader(viewer)) return authorized;
  const projection = readingProjection(manifest, viewer.position);
  const readable = new Set([...projection.readBooks, ...(projection.current?.entry ? [projection.current.entry] : [])].map((book) => book.ref));
  return authorized.filter((book) => readable.has(book.ref));
}

/**
 * The references the viewer may follow. A reference inside the repository it was read from (no `book:`/`saga:` scope) is not a cross-book one and
 * passes; one into this saga passes; one into another saga (`other_saga`), into a book the saga does not list (`not_member`: also a removed one),
 * into a book the host does not authorize (`not_authorized`) or, for a reader, into a volume after the position in reading order
 * (`later_in_reading_order`; a reader without a position has read nothing yet) is refused, and so is anything that is not a reference (`invalid`). A
 * legacy book (no saga) follows no cross-book reference.
 */
export function filterCrossBookRefs(refs: readonly string[], manifest: Pick<SagaManifest, "uid" | "books"> | null | undefined, viewer: SagaViewer): SagaRefFilter {
  const allowed: string[] = [];
  const denied: SagaRefFilter["denied"] = [];
  const members = new Set((manifest?.books ?? []).map((book) => sagaBookUid(book.ref)).filter((uid): uid is string => uid !== undefined));
  const readable = manifest && isSagaReader(viewer) ? new Set(visibleSagaBooks(manifest, viewer).map((book) => sagaBookUid(book.ref))) : null;
  for (const ref of refs) {
    const parsed = readRef(ref).ref;
    if (!parsed) {
      denied.push({ ref, reason: "invalid" });
      continue;
    }
    const scope = parsed.scope;
    if (!scope) {
      allowed.push(ref);
      continue;
    }
    if (!isUid(scope.id, scope.kind === "saga" ? "saga" : "book")) {
      denied.push({ ref, reason: "invalid" });
      continue;
    }
    if (scope.kind === "saga") {
      if (manifest && scope.id === manifest.uid) allowed.push(ref);
      else denied.push({ ref, reason: "other_saga" });
      continue;
    }
    if (!members.has(scope.id)) denied.push({ ref, reason: "not_member" });
    else if (!allows(viewer, scope.id)) denied.push({ ref, reason: "not_authorized" });
    else if (readable && !readable.has(scope.id)) denied.push({ ref, reason: "later_in_reading_order" });
    else allowed.push(ref);
  }
  return { allowed, denied };
}
