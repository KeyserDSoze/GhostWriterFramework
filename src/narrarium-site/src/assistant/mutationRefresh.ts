import { getExistingLocalBookStructure } from "@/repository/repositoryService";
import { useBooksStore } from "@/store/booksStore";
import type { BookEntry } from "@/types/settings";
import type { BookStructure } from "@/types/book";
import type { AssistantMessage } from "@/assistant/store";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { workingCopyOwnerId } from "@/repository/bookLocator";

export async function runPromptWithMutationRefresh<T extends Pick<AssistantMessage, "mutation">>(
  operation: () => Promise<T>,
  refresh: () => Promise<void>,
): Promise<T> {
  let result: T;
  try {
    result = await operation();
  } catch (error) {
    // A handler may have completed one or more repository writes before a later
    // write or model call failed. Refreshing is safe even when no write occurred.
    await refresh();
    throw error;
  }
  if (result.mutation) await refresh();
  return result;
}

export async function refreshBookAfterMutation(input: {
  book: BookEntry;
  token: string;
  branch: string;
}): Promise<void> {
  const generation = useBooksStore.getState().invalidateStructure(input.book.id);
  const identity = localWorkspaceScope();
  const local = await getExistingLocalBookStructure(workingCopyOwnerId(input.book), input.book.owner, input.book.repo, input.branch, identity, { entry: input.book });
  // Without a working copy of that branch the structure stays invalidated: the book's pages load it again from their own working copy.
  if (local?.structure.loadedBranch === input.branch) useBooksStore.getState().setStructure(input.book.id, local.structure, generation);
}

/**
 * The book's structure as the turn's own writes left it, for the calls that follow in the same turn («create chapter 5, then write its resume»): the same reload as
 * `refreshBookAfterMutation`, which gives it back. `null` when the book has no working copy of the branch to read it from (the next calls then see what the turn began with).
 */
export async function reloadStructureAfterWrite(input: { book: BookEntry; token: string; branch: string }): Promise<BookStructure | null> {
  const generation = useBooksStore.getState().invalidateStructure(input.book.id);
  const local = await getExistingLocalBookStructure(workingCopyOwnerId(input.book), input.book.owner, input.book.repo, input.branch, localWorkspaceScope(), { entry: input.book });
  if (local?.structure.loadedBranch !== input.branch) return null;
  useBooksStore.getState().setStructure(input.book.id, local.structure, generation);
  return local.structure;
}
