import type { BookEntry } from "@/types/settings";
import { entriesOfProject, isProjectMember, projectKeyOf } from "@/project/projectCatalog";

/**
 * The entries of the library that change when a project that lives on this device is published to GitHub: every entry of the project (they share one working
 * copy, which is now the repository), or the entry alone when it is not in a project. An entry keeps everything else it had (its credential, its folder).
 */
export function attachedProjectEntries(books: readonly BookEntry[], book: BookEntry, remote: { owner: string; repo: string; branch: string }): BookEntry[] {
  const members = isProjectMember(book) ? entriesOfProject(books, projectKeyOf(book)) : [];
  const entries = members.some((entry) => entry.id === book.id) ? members : [book];
  return entries.map((entry) => ({ ...entry, storageMode: "github", owner: remote.owner, repo: remote.repo, activeBranch: remote.branch }));
}
