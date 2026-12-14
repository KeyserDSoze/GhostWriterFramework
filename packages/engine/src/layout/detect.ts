import { BOOK_FILE } from "../book/paths.js";
import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { PROJECT_FILE, isNewerProjectSchema, projectRootOf, readProjectManifest, type ProjectManifest } from "../project/manifest.js";

/**
 * The layout of a repository.
 * - schema 1: no `project.md`; the root is the book (or the saga). `empty`: no file at all; `unknown`: files, but no `book.md` and no `saga.md`.
 * - schema 2: `project.md` read whole.
 * - `unsupported`: a `project.md` that cannot be used (`unreadable`: broken; `newer_schema`: written by a newer Narrarium): never treated as schema 1, never rewritten.
 */
export type RepositoryLayout =
  | { schema: 1; kind: "book" | "saga" | "empty" | "unknown" }
  | { schema: 2; manifest: ProjectManifest; problems: string[] }
  | { schema: "unsupported"; reason: "unreadable" | "newer_schema"; problems: string[]; schemaVersion?: number };

/** Where an entity lives, as a prefix of the repository: `""` for a schema-1 book or saga. */
export interface EntityRoot {
  kind: "book" | "saga";
  uid?: string;
  /** `books/book_001` | `sagas/saga_001` | `""`. */
  root: string;
  /** `book_001`…, absent in schema 1. */
  folder?: string;
  title?: string;
}

/** Layout from a reader of files and the set of paths of the repository (pure). */
export function detectLayout(read: (path: string) => string | null, paths: ReadonlySet<string>): RepositoryLayout {
  if (paths.has(PROJECT_FILE)) {
    const raw = read(PROJECT_FILE);
    const { manifest, problems } = readProjectManifest(raw);
    if (manifest) return { schema: 2, manifest, problems };
    const newer = isNewerProjectSchema(raw);
    return newer !== null ? { schema: "unsupported", reason: "newer_schema", problems, schemaVersion: newer } : { schema: "unsupported", reason: "unreadable", problems };
  }
  if (!paths.size) return { schema: 1, kind: "empty" };
  if (paths.has(BOOK_FILE)) {
    const raw = read(BOOK_FILE);
    const kind = raw === null ? undefined : parseMarkdown(raw).frontmatter.kind;
    return { schema: 1, kind: typeof kind === "string" && kind.trim().toLowerCase() === "saga" ? "saga" : "book" };
  }
  return { schema: 1, kind: paths.has("saga.md") ? "saga" : "unknown" };
}

/** Layout of a store: reads `project.md` and `book.md` at most. */
export async function detectStoreLayout(store: BookStore): Promise<RepositoryLayout> {
  const entries = await store.list();
  const paths = new Set(entries.map((entry) => entry.path));
  const contents = new Map<string, string | null>();
  for (const path of [PROJECT_FILE, BOOK_FILE]) if (paths.has(path)) contents.set(path, (await store.read(path))?.content ?? null);
  return detectLayout((path) => contents.get(path) ?? null, paths);
}

/** The entities of a layout, saga folders first, then books, each in manifest order; schema 1 is the degenerate project: one entity at root `""`. */
export function entityRoots(layout: RepositoryLayout): EntityRoot[] {
  if (layout.schema === 1) return layout.kind === "book" || layout.kind === "saga" ? [{ kind: layout.kind, root: "" }] : [];
  if (layout.schema !== 2) return [];
  return [
    ...layout.manifest.sagas.map((item): EntityRoot => ({ kind: "saga", uid: item.uid, root: projectRootOf("saga", item.folder), folder: item.folder, title: item.title })),
    ...layout.manifest.books.map((item): EntityRoot => ({ kind: "book", uid: item.uid, root: projectRootOf("book", item.folder), folder: item.folder, title: item.title })),
  ];
}
