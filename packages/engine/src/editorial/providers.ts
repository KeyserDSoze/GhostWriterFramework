import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { readSagaManifest, SAGA_FILE } from "../saga/manifest.js";
import { loadSagaScopeFiles, resolveSagaScope } from "../saga/scope.js";
import { sagaContextBlock } from "../saga/context.js";
import { BIBLE_VISION_FILE, composeAuthorVision, visionBlock } from "../vision/constitution.js";
import type { EditorialContextProviders } from "./material.js";
import type { EditorialRole } from "./types.js";

/**
 * The context a book's editorial run receives from its saga: the saga's Constitution and shared canon with provenance, the volume's place in
 * the saga, and what the role may know of the other volumes. The host lends the saga's store (it knows where the saga is and whether the caller
 * may open it); a book without a saga, or whose saga the host cannot open, gets nothing — never a guess. Readers of a first reading never get
 * the saga's plan: they read the text.
 */

export const EDITORIAL_SAGA_CONTEXT_MAX_CHARS = 8000;

/** The roles that may know the saga's plan (the agents of the design and the review); the readers of a first reading do not. */
export function roleKnowsSaga(role: EditorialRole): boolean {
  return role !== "reader" && role !== "reader-ideas";
}

export function sagaContextProvider(input: {
  /** The saga's store for a book (`saga:<uid>` of its book.md), or null when the host cannot open it. */
  sagaStore: (sagaRef: string) => Promise<BookStore | null>;
  /** The books the caller may open, by uid (the host's permissions). */
  allowedBooks: () => ReadonlySet<string>;
  bookStore: BookStore;
}): NonNullable<EditorialContextProviders["saga"]> {
  return async ({ snapshot, role }) => {
    if (!roleKnowsSaga(role) || !snapshot.book.saga) return "";
    const store = await input.sagaStore(snapshot.book.saga);
    if (!store) return "";
    const files = await loadSagaScopeFiles(store);
    const manifestText = files.get(SAGA_FILE);
    if (!manifestText) return "";
    const manifest = readSagaManifest(manifestText).value;
    const bookFiles = await loadSagaScopeFiles(input.bookStore);
    const scope = resolveSagaScope({ saga: { manifest, files }, book: { uid: snapshot.book.uid ?? null, files: bookFiles } });
    if (scope.legacy) return "";
    // The saga's Constitution binds every volume: its locked items are told as locked.
    const vision = (await store.read(BIBLE_VISION_FILE))?.content;
    const visionText = vision ? visionBlock(composeAuthorVision({ sagaVision: vision }), { language: snapshot.book.language }) : "";
    return sagaContextBlock(
      { scope, manifest, ...(visionText ? { vision: visionText } : {}) },
      { viewer: { kind: "agent", allowedBooks: input.allowedBooks(), ...(snapshot.book.uid ? { position: { book: snapshot.book.uid } } : {}) }, maxChars: EDITORIAL_SAGA_CONTEXT_MAX_CHARS, language: snapshot.book.language },
    );
  };
}

/** The saga a book belongs to, as its book.md says it (`saga: saga:<uid>`), or null. */
export function bookSagaRef(bookMd: string | null | undefined): string | null {
  const value = parseMarkdown(bookMd ?? "").frontmatter.saga;
  return typeof value === "string" && /^saga:sg-[0-9a-z]{6,32}$/.test(value.trim()) ? value.trim() : null;
}
