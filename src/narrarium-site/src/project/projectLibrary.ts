import type { ProjectItem, ProjectManifest } from "narrarium-engine";
import { projectRootOf } from "narrarium-engine";
import type { PlannedEntity } from "@/project/projectModel";
import type { BookEntry } from "@/types/settings";

/**
 * The library is a cache of `project.md`: this says where they disagree (pure; the host reads the manifest and the entries of the project and writes the result).
 * An entry is matched to a book or a saga of the manifest by its `bookUid`, or by its `root` when it has no uid; the manifest is the truth, the entry's `root` and `projectTitle` a cache.
 */

export interface LibraryProjectItem {
  kind: "book" | "saga";
  item: ProjectItem;
  /** `books/book_001` / `sagas/saga_001`. */
  root: string;
}

/** A field of an entry that the manifest says otherwise. */
export interface LibraryFix {
  id: string;
  set: { root?: string; bookUid?: string; projectTitle?: string };
}

export interface LibraryReconciliation {
  /** Books and sagas the project lists and the library has no entry for («2 books of this project are not in your library»). */
  missing: LibraryProjectItem[];
  /** Entries whose cache is stale: a renamed folder (matched by uid), a missing uid (matched by root), the title of the project. */
  fixes: LibraryFix[];
  /** Entries of this project that the manifest lists neither by uid nor by folder: reported, never removed. */
  orphans: BookEntry[];
}

/** Every book and saga of a manifest, sagas first (the order of the engine's `entityRoots`). */
export function projectItems(manifest: Pick<ProjectManifest, "books" | "sagas">): LibraryProjectItem[] {
  return [
    ...manifest.sagas.map((item): LibraryProjectItem => ({ kind: "saga", item, root: projectRootOf("saga", item.folder) })),
    ...manifest.books.map((item): LibraryProjectItem => ({ kind: "book", item, root: projectRootOf("book", item.folder) })),
  ];
}

/** `entries` are the library's entries of ONE project (`entriesOfProject`). */
export function reconcileLibrary(manifest: ProjectManifest, entries: readonly BookEntry[]): LibraryReconciliation {
  const items = projectItems(manifest);
  const matched = new Set<string>();
  const missing: LibraryProjectItem[] = [];
  const fixes: LibraryFix[] = [];
  const claimed = new Set<string>();

  // The uid names the book when the entry has one (a folder that holds another book is not this book, and one uid is one entry); the folder names it only for an
  // entry without a uid.
  const find = (entry: BookEntry): LibraryProjectItem | undefined => {
    const kind = entry.kind === "saga" ? "saga" : "book";
    const candidate = entry.bookUid
      ? items.find((item) => item.kind === kind && item.item.uid === entry.bookUid)
      : entry.root ? items.find((item) => item.kind === kind && item.root === entry.root) : undefined;
    return candidate && !claimed.has(candidate.item.uid) ? candidate : undefined;
  };

  const orphans: BookEntry[] = [];
  for (const entry of entries) {
    const found = find(entry);
    if (!found) {
      orphans.push(entry);
      continue;
    }
    claimed.add(found.item.uid);
    matched.add(found.item.uid);
    const set: LibraryFix["set"] = {};
    if (entry.root !== found.root) set.root = found.root;
    if (entry.bookUid !== found.item.uid) set.bookUid = found.item.uid;
    if (entry.projectTitle !== manifest.title) set.projectTitle = manifest.title;
    if (Object.keys(set).length) fixes.push({ id: entry.id, set });
  }
  for (const candidate of items) if (!matched.has(candidate.item.uid)) missing.push(candidate);
  return { missing, fixes, orphans };
}

/** The books and sagas of a manifest as the entities a library entry is made of (a repository connected to the library, or entries the library lacks). */
export function entitiesOfManifest(manifest: Pick<ProjectManifest, "books" | "sagas">): PlannedEntity[] {
  return projectItems(manifest).map((entry): PlannedEntity => ({ kind: entry.kind, uid: entry.item.uid, folder: entry.item.folder, root: entry.root, title: entry.item.title }));
}
