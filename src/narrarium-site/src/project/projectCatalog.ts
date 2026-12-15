import type { BookEntry } from "@/types/settings";

/**
 * The projects of the library (`settings.books`), without reading any repository: the entries of one repository share `projectId` (the id of the entry that
 * owns its working copy) and each has its `root`. An entry with neither is a repository of its own, as every entry was before projects. Light on purpose:
 * the library page imports it, and nothing of the engine or of the working copies comes with it.
 */

/** Whether an entry is a member of a project (its folder is inside a repository that has a `project.md`). */
export function isProjectMember(entry: Pick<BookEntry, "root" | "projectId">): boolean {
  return Boolean(entry.root) || Boolean(entry.projectId);
}

/** The key of the repository an entry is in: the entry that owns its working copy. */
export function projectKeyOf(entry: Pick<BookEntry, "id" | "projectId">): string {
  return entry.projectId ?? entry.id;
}

/** The entries of one project, in the order of the library. */
export function entriesOfProject(books: readonly BookEntry[], projectId: string): BookEntry[] {
  return books.filter((entry) => isProjectMember(entry) && projectKeyOf(entry) === projectId);
}

/** The entry that carries the repository of a project (the one the working copy is recorded under), or the first entry when that one was removed from the library. */
export function projectOwnerEntry(entries: readonly BookEntry[], projectId: string): BookEntry | undefined {
  return entries.find((entry) => entry.id === projectId) ?? entries[0];
}

export interface LibraryProject {
  /** The id of the entry that owns the working copy: the id of the project in the routes. */
  projectId: string;
  title: string;
  owner: BookEntry;
  sagas: BookEntry[];
  books: BookEntry[];
}

/** The title of a project as the library shows it: the cached one, else its saga's name, else the name of its first book. */
export function projectTitleOf(entries: readonly BookEntry[]): string {
  return entries.find((entry) => entry.projectTitle)?.projectTitle ?? entries.find((entry) => entry.kind === "saga")?.name ?? entries[0]?.name ?? "";
}

/** One thing the library lists: a book (alone, or the only book of its project: no project level is visible), a project with several books or a saga, a repository of its own that is a saga (schema 1). */
export type LibraryItem =
  | { kind: "book"; entry: BookEntry }
  | { kind: "project"; project: LibraryProject }
  | { kind: "saga"; entry: BookEntry };

/**
 * What the library page lists, in the order of the library. A project with one book and no saga is that book, as before; a project with several books or a saga
 * is one item that lists them. An entry that is not in a project is what it always was.
 */
export function libraryItems(books: readonly BookEntry[]): LibraryItem[] {
  const items: LibraryItem[] = [];
  const seen = new Set<string>();
  for (const entry of books) {
    if (!isProjectMember(entry)) {
      items.push(entry.kind === "saga" ? { kind: "saga", entry } : { kind: "book", entry });
      continue;
    }
    const key = projectKeyOf(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    const members = entriesOfProject(books, key);
    const sagas = members.filter((member) => member.kind === "saga");
    const projectBooks = members.filter((member) => member.kind !== "saga");
    if (!sagas.length && projectBooks.length === 1) items.push({ kind: "book", entry: projectBooks[0] });
    else items.push({ kind: "project", project: { projectId: key, title: projectTitleOf(members), owner: projectOwnerEntry(members, key) as BookEntry, sagas, books: projectBooks } });
  }
  return items;
}

/** The page of a project. */
export function projectPageHref(projectId: string): string {
  return `/app/projects/${encodeURIComponent(projectId)}`;
}

/** The page that adds a book to a project. */
export function addBookToProjectHref(projectId: string, saga?: string): string {
  return `/app/books/add?project=${encodeURIComponent(projectId)}${saga ? `&saga=${encodeURIComponent(saga)}` : ""}`;
}

/** The page that adds a saga to a project. */
export function addSagaToProjectHref(projectId: string): string {
  return `/app/books/add?kind=saga&project=${encodeURIComponent(projectId)}`;
}

/**
 * The entries that share the working copy of this entry, itself included, when there is more than one (a project with several books or a saga): what a removal
 * of the working copy, or of the project from the library, applies to. None for an entry that is alone in its repository.
 */
export function sharedProjectEntries(books: readonly BookEntry[], entry: Pick<BookEntry, "id" | "projectId" | "root">): BookEntry[] {
  if (!isProjectMember(entry)) return [];
  const members = entriesOfProject(books, projectKeyOf(entry));
  return members.length > 1 ? members : [];
}

/** Whether two entries are in one project: the same repository, so the same working copy (a saga and a book that can be joined in one commit). */
export function sameProject(left: Pick<BookEntry, "id" | "projectId" | "root">, right: Pick<BookEntry, "id" | "projectId" | "root">): boolean {
  return Boolean(left.root) && Boolean(right.root) && projectKeyOf(left) === projectKeyOf(right);
}

/** Every project of the library, also one of a single book (the page that adds a book to a project lists them all). */
export function libraryProjects(books: readonly BookEntry[]): LibraryProject[] {
  const projects: LibraryProject[] = [];
  const seen = new Set<string>();
  for (const entry of books) {
    if (!isProjectMember(entry) || seen.has(projectKeyOf(entry))) continue;
    const key = projectKeyOf(entry);
    seen.add(key);
    const members = entriesOfProject(books, key);
    projects.push({ projectId: key, title: projectTitleOf(members), owner: projectOwnerEntry(members, key) as BookEntry, sagas: members.filter((member) => member.kind === "saga"), books: members.filter((member) => member.kind !== "saga") });
  }
  return projects;
}
