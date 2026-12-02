import { legacyDraftMoves, type LegacyDraftMove } from "narrarium-engine";
import { captureImmediateMutation, commitImmediateMutations, type ImmediateMutationSnapshot } from "@/assistant/immediateMutation";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";

/**
 * The drafts an older layout of the book kept inside the folders of its chapters (`chapters/<chapter>/drafts/<name>.md`, and the chapter's own draft
 * `chapters/<chapter>/draft.md`), which nothing reads any more. Where each goes is the engine's plan (`legacyDraftMoves`, the same on every host); this
 * module only finds them among the files the structure of the book lists, and moves them when the author asks, in ONE commit of the book (its working
 * copy on this device, or GitHub): every draft is written at its new place, which must still be free, and removed from the old one, which must still be
 * as it was read. Nothing is removed without its text written at the new place in the same commit, and a book that changed meanwhile is a conflict.
 */

/** The drafts of the old places among the files of the book, and where each goes. */
export function legacyDraftsOf(structure: Pick<BookStructure, "searchableFiles"> | null | undefined): LegacyDraftMove[] {
  return legacyDraftMoves((structure?.searchableFiles ?? []).map((file) => file.path));
}

/** The book changed since the drafts were listed: a draft is gone, or its new place is taken. Nothing was written. */
export class LegacyDraftsChangedError extends Error {
  constructor(readonly path: string) {
    super(`The book changed since its drafts were listed (${path}): nothing was moved.`);
    this.name = "LegacyDraftsChangedError";
  }
}

/** Moves the drafts of the plan to `drafts/<chapter>/` in one commit; what it moved (the ones put beside a taken name included). */
export async function moveLegacyDrafts(input: { token: string; book: BookEntry; branch: string; moves: readonly LegacyDraftMove[]; signal?: AbortSignal }): Promise<{ moved: LegacyDraftMove[] }> {
  const { token, book, branch, moves, signal } = input;
  if (!moves.length) return { moved: [] };
  let remoteHeadSha: string | undefined;
  const capture = async (path: string): Promise<ImmediateMutationSnapshot> => {
    const snapshot = await captureImmediateMutation({ token, book, branch, path, signal, ...(remoteHeadSha ? { remoteHeadSha } : {}) });
    remoteHeadSha ??= snapshot.remoteHeadSha;
    return snapshot;
  };
  const snapshots: Array<{ snapshot: ImmediateMutationSnapshot; content: string | null }> = [];
  for (const move of moves) {
    const from = await capture(move.from);
    if (from.content === null) throw new LegacyDraftsChangedError(move.from);
    const to = await capture(move.to);
    if (to.content !== null) throw new LegacyDraftsChangedError(move.to);
    // The new place is written expecting it free, the old one removed expecting it as it was read: both or neither.
    snapshots.push({ snapshot: to, content: from.content }, { snapshot: from, content: null });
  }
  await commitImmediateMutations({ token, book, branch, snapshots, message: `Move ${moves.length} ${moves.length === 1 ? "draft" : "drafts"} from the chapter folders to drafts/`, signal });
  return { moved: [...moves] };
}
