import type { BookEntry } from "@/types/settings";
import type { AssistantFileUpdate } from "@/assistant/store";

/**
 * A write of the chat that changes the text of a frozen chapter (a scene added to it, a chapter.md) is not made at once: it is the proposal the author
 * reviews, with the notice of what the freeze means (`withFrozenNotice`, as for every proposal of a page). `null` when the files touch no frozen text.
 * The pages' code is loaded here, with the first write that needs it: the shell does not carry it.
 */
export async function frozenWriteProposal(
  env: { token: string; book: BookEntry; branch: string; italian: boolean },
  updates: AssistantFileUpdate[],
): Promise<{ updates: AssistantFileUpdate[]; notice: string } | null> {
  const { withFrozenNotice } = await import("@/assistant/pages/proposal");
  const frozen = await withFrozenNotice(env, updates);
  return frozen.notices.length ? { updates: frozen.updates, notice: frozen.text } : null;
}
