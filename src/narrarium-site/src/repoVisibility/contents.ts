import type { BookEntry } from "@/types/settings";
import { getLocalRepository, listLocalFiles } from "@/repository/localRepository";
import { captureRepositoryOperationScope, currentRepositoryScopeIdentity } from "@/repository/repositoryOperationScope";
import { summarizeKept, type KeptItem } from "@/repoVisibility/model";

/** What Narrarium keeps in the repository of a book that this device's working copy has; `null` when there is no working copy to look in. */
export async function readKeptItems(book: BookEntry, branch: string): Promise<KeptItem[] | null> {
  if (!currentRepositoryScopeIdentity()) return null;
  const scope = captureRepositoryOperationScope();
  const meta = await getLocalRepository(book.owner, book.repo, branch, scope).catch(() => null);
  if (!meta || meta.cloneComplete !== true) return null;
  const files = await listLocalFiles(meta.id);
  return summarizeKept(files.map((file) => file.path));
}
