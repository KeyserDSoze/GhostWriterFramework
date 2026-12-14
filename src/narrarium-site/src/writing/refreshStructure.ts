import { currentRepositoryScopeIdentity } from "@/repository/repositoryOperationScope";
import { workingCopyOwnerId } from "@/repository/bookLocator";
import { getExistingLocalBookStructure } from "@/repository/repositoryService";
import { useBooksStore } from "@/store/booksStore";
import type { BookEntry } from "@/types/settings";

/**
 * The book's structure read again from its working copy and put in place of the one on the screen, after a panel of the page wrote there (a proposal used,
 * kept, made again). The page stays: a reload drops the structure first, so the page leaves for its spinner and comes back as new, and every panel of it
 * with it — what the author was just told (A73, A74) included. False when it cannot be read here (the screen shows the structure of another branch, or none;
 * there is no working copy; the reading failed): the caller reloads it the usual way. A reload or another branch that came meanwhile is not overwritten.
 */
export async function refreshStructureInPlace(book: Pick<BookEntry, "id" | "owner" | "repo" | "projectId" | "root" | "bookUid" | "kind">, branch: string): Promise<boolean> {
  const books = useBooksStore.getState();
  if (books.structures[book.id]?.loadedBranch !== branch) return false;
  const generation = books.structureGenerations[book.id] ?? 0;
  const local = await getExistingLocalBookStructure(workingCopyOwnerId(book), book.owner, book.repo, branch, currentRepositoryScopeIdentity(), { entry: book }).catch(() => null);
  if (!local || local.structure.loadedBranch !== branch) return false;
  const current = useBooksStore.getState();
  if (current.structures[book.id]?.loadedBranch === branch) current.setStructure(book.id, local.structure, generation);
  return true;
}

/** `refreshStructureInPlace`, and the usual reload when it cannot be done. */
export function refreshStructureAfterWrite(book: Pick<BookEntry, "id" | "owner" | "repo" | "projectId" | "root" | "bookUid" | "kind">, branch: string, reload: () => void): void {
  void refreshStructureInPlace(book, branch).then((refreshed) => {
    if (!refreshed) reload();
  });
}
