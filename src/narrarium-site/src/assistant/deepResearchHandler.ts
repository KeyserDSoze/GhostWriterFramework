import type { PromptInputLike } from "@/assistant/promptTypes";
import { resolveDeepResearchRequest } from "@/assistant/deepResearchRequest";
import { runDeepResearch, type RunDeepResearchInput, type RunDeepResearchResult } from "@/research/engine";
import type { BookEntry } from "@/types/settings";

/**
 * A research the Copilot asks for the author: the same research as the page (the General researcher, its default mode, or AI-only when the author
 * says «without the web»), saved in the archive with `origin: copilot` under a name of its own. A research that found nothing, failed or could not run
 * is an error with its true reason, never a report that says «saved».
 */
export async function executeDeepResearchFromCopilot(
  input: PromptInputLike & { book: BookEntry; branch: string; token: string },
  runner: (input: RunDeepResearchInput) => Promise<RunDeepResearchResult> = runDeepResearch,
): Promise<RunDeepResearchResult | null> {
  const request = resolveDeepResearchRequest(input.prompt);
  if (!request) return null;
  const result = await runner({ settings: input.settings, book: input.book, branch: input.branch, token: input.token, query: request.query, depth: request.depth, intents: request.intents, ...(request.mode ? { mode: request.mode } : {}), language: input.structureLanguage ?? input.settings.ui.language, accountScope: input.accountScope, signal: input.signal, onProgress: input.onText, expectedRemoteHeadSha: input.expectedRemoteHeadSha, origin: { kind: "copilot" } });
  if (result.status !== "done") throw new Error(`The research ${result.status === "insufficient" ? "found nothing" : result.status === "failed" ? "failed" : "could not run"}: ${result.problem ?? result.status}${result.path ? ` (recorded in ${result.path})` : ""}`);
  return result;
}
