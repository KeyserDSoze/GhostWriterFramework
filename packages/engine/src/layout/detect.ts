import { BOOK_FILE } from "../book/paths.js";
import type { BookStore } from "../book/store.js";
import { PROJECT_FILE, isNewerProjectSchema, projectRootOf, readProjectManifest, type ProjectManifest } from "../project/manifest.js";

/**
 * The layout of a repository: a project (`project.md` read whole) or `unsupported`, with the reason:
 * - `unreadable` / `newer_schema`: a `project.md` that cannot be used (broken; written by a newer Narrarium): never rewritten;
 * - `legacy_layout`: no `project.md` but a `book.md` or `saga.md` at the root. A book at the root of the repository was never part of a release: it is not read;
 * - `not_a_project`: files, but no `project.md`;
 * - `empty`: no file at all.
 */
export type UnsupportedLayoutReason = "unreadable" | "newer_schema" | "legacy_layout" | "not_a_project" | "empty";

export type RepositoryLayout =
  | { schema: 2; manifest: ProjectManifest; problems: string[] }
  | { schema: "unsupported"; reason: UnsupportedLayoutReason; problems: string[]; schemaVersion?: number };

/** The message every consumer shows for a repository without a project (`unsupported`), in English; empty for a project. */
export function layoutRefusal(layout: RepositoryLayout): string {
  if (layout.schema === 2) return "";
  switch (layout.reason) {
    case "legacy_layout":
      return "This repository has a book at its root: it was never migrated to a project (a project has a project.md at the root and its books in books/book_001/…).";
    case "newer_schema":
      return `This repository was written by a newer Narrarium (project schema ${layout.schemaVersion ?? "?"}): update the app.`;
    case "unreadable":
      return `The project.md of this repository cannot be read${layout.problems.length ? `: ${layout.problems.join("; ")}` : ""}.`;
    case "empty":
      return "This repository is empty: it has no project.md.";
    default:
      return "This repository is not a Narrarium project: it has no project.md.";
  }
}

/** Where an entity lives, as a prefix of the repository. */
export interface EntityRoot {
  kind: "book" | "saga";
  uid?: string;
  /** `books/book_001` | `sagas/saga_001`. */
  root: string;
  /** `book_001`… */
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
  if (!paths.size) return { schema: "unsupported", reason: "empty", problems: [] };
  if (paths.has(BOOK_FILE) || paths.has("saga.md")) return { schema: "unsupported", reason: "legacy_layout", problems: [] };
  return { schema: "unsupported", reason: "not_a_project", problems: [] };
}

/** Layout of a store: reads `project.md` at most. */
export async function detectStoreLayout(store: BookStore): Promise<RepositoryLayout> {
  const entries = await store.list();
  const paths = new Set(entries.map((entry) => entry.path));
  const contents = new Map<string, string | null>();
  for (const path of [PROJECT_FILE]) if (paths.has(path)) contents.set(path, (await store.read(path))?.content ?? null);
  return detectLayout((path) => contents.get(path) ?? null, paths);
}

/** The entities of a layout, saga folders first, then books, each in manifest order; none for an unsupported layout. */
export function entityRoots(layout: RepositoryLayout): EntityRoot[] {
  if (layout.schema !== 2) return [];
  return [
    ...layout.manifest.sagas.map((item): EntityRoot => ({ kind: "saga", uid: item.uid, root: projectRootOf("saga", item.folder), folder: item.folder, title: item.title })),
    ...layout.manifest.books.map((item): EntityRoot => ({ kind: "book", uid: item.uid, root: projectRootOf("book", item.folder), folder: item.folder, title: item.title })),
  ];
}
