import type { BookEntry } from "@/types/settings";

/**
 * The sagas in the library (`settings.books`), without reading any repository: an entry of kind `saga` is a saga, any other entry is a book as it always
 * was, and `sagaId` is the library's cache of the saga a book belongs to (the saga's `saga.md` and the book's `book.md` are the truth). Light on purpose:
 * the library page imports it, and nothing of the engine or of the working copies comes with it.
 */

/** Whether an entry of the library is a saga. Without `kind` it is a book, as every entry was before sagas. */
export function isSagaEntry(entry: Pick<BookEntry, "kind"> | null | undefined): boolean {
  return entry?.kind === "saga";
}

/** The sagas of the library, in its order. */
export function sagaEntries(books: readonly BookEntry[]): BookEntry[] {
  return books.filter((entry) => isSagaEntry(entry));
}

/** The books of the library (every entry that is not a saga), in its order. */
export function bookEntries(books: readonly BookEntry[]): BookEntry[] {
  return books.filter((entry) => !isSagaEntry(entry));
}

/** The saga a book belongs to by the library's cache, when the library has that saga. */
export function sagaOfBook(books: readonly BookEntry[], book: Pick<BookEntry, "sagaId"> | null | undefined): BookEntry | undefined {
  if (!book?.sagaId) return undefined;
  const saga = books.find((entry) => entry.id === book.sagaId);
  return isSagaEntry(saga) ? saga : undefined;
}

/** The books the library says belong to a saga (its cache: the saga's manifest is the truth). */
export function cachedVolumes(books: readonly BookEntry[], sagaId: string): BookEntry[] {
  return books.filter((entry) => !isSagaEntry(entry) && entry.sagaId === sagaId);
}

/** The page of a saga. */
export function sagaPageHref(sagaId: string): string {
  return `/app/books/${sagaId}/saga`;
}

/** The page that creates a saga. */
export const NEW_SAGA_HREF = "/app/books/add?kind=saga";

/** The page that creates a book and adds it to a saga once it is created. */
export function newBookInSagaHref(sagaId: string): string {
  return `/app/books/add?saga=${encodeURIComponent(sagaId)}`;
}
