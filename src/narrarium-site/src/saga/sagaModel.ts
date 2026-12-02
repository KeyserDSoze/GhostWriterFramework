import {
  BIBLE_DECISIONS_FILE,
  BOOK_FILE,
  SAGA_FILE,
  defaultGhostwriter,
  emptyBibleDecisions,
  parseMarkdown,
  renderMarkdown,
  reorderSagaBooks,
  sagaBooksInOrder,
  serializeBibleDecisions,
  serializeSagaManifest,
  updateSagaBook,
  type SagaManifest,
  type SagaOperationResult,
} from "narrarium-engine";

/**
 * What the site composes of the engine's saga functions, without reading or writing anything: the files of a new saga's repository, and the moves of a
 * volume in the reading order and in the publication order. The rules of the manifest (what is valid, how the orders are numbered) are the engine's.
 */

/**
 * `book.md` of a saga's repository: a project like a book (`type: book`), which says it is a saga (`kind: saga`), so that every page that reads a
 * project's title and language reads the saga's. The description is its body, as for a book; no uid (the saga's identity is in `saga.md`), no credential.
 */
export function sagaBookFile(input: { title: string; language: string; description?: string }): string {
  return renderMarkdown(
    { type: "book", id: "book", kind: "saga", title: input.title.trim(), language: input.language.trim() || "en", canon: "draft", ghostwriter: defaultGhostwriter(input.language).slug },
    (input.description ?? "").trim(),
  );
}

/** The files a new saga's repository has beyond the scaffold of a local book: its `book.md` of kind saga, `saga.md`, the Bible and a README that says what it is. */
export function sagaRepositoryFiles(manifest: SagaManifest): Array<{ path: string; content: string }> {
  return [
    {
      path: "README.md",
      content: `# ${manifest.title}\n\nNarrarium saga repository: saga.md lists its volumes (books, each in a repository of its own), and the canon they share lives here, in characters/, locations/, factions/, items/, secrets/, timelines/ and bible/.\n`,
    },
    { path: BOOK_FILE, content: sagaBookFile({ title: manifest.title, language: manifest.language, description: manifest.description }) },
    { path: SAGA_FILE, content: serializeSagaManifest(manifest) },
    { path: BIBLE_DECISIONS_FILE, content: serializeBibleDecisions(emptyBibleDecisions()) },
  ];
}

/** The title a `book.md` gives its book, when it can be read. */
export function bookTitleOf(content: string | null | undefined): string | undefined {
  const document = parseMarkdown(content ?? "");
  const title = document.error ? undefined : document.frontmatter.title;
  return typeof title === "string" && title.trim() ? title.trim() : undefined;
}

/** The saga with a volume one place earlier (`-1`) or later (`1`) in the reading order; the other orders do not move. At either end nothing changes. */
export function moveInReadingOrder(manifest: SagaManifest, ref: string, direction: -1 | 1): SagaOperationResult {
  const refs = sagaBooksInOrder(manifest, "reading").map((book) => book.ref);
  const index = refs.indexOf(ref);
  if (index < 0) return { manifest, problems: [`${ref} is not a volume of the saga`] };
  const target = index + direction;
  if (target < 0 || target >= refs.length) return { manifest, problems: [] };
  [refs[index], refs[target]] = [refs[target], refs[index]];
  return reorderSagaBooks(manifest, refs, "reading_order");
}

/**
 * The saga with a volume at `place` among the volumes that are out (1 is the first out; the others move to make room, and the publication order is
 * numbered 1..k again), or no longer out (`null`). The reading order and the story time do not move.
 */
export function setPublicationPlace(manifest: SagaManifest, ref: string, place: number | null): SagaOperationResult {
  const entry = manifest.books.find((book) => book.ref === ref);
  if (!entry) return { manifest, problems: [`${ref} is not a volume of the saga`] };
  if (place === null) return updateSagaBook(manifest, ref, { publicationOrder: null });
  if (!Number.isSafeInteger(place) || place < 1) return { manifest, problems: [`the publication order of ${ref} must be a whole number from 1`] };
  const published = sagaBooksInOrder(manifest, "publication").filter((book) => book.publicationOrder !== undefined && book.ref !== ref).map((book) => book.ref);
  published.splice(Math.min(place, published.length + 1) - 1, 0, ref);
  return reorderSagaBooks(manifest, published, "publication_order");
}
