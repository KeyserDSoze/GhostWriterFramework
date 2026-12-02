import type { ResearcherProfile } from "narrarium-engine";
import type { PromptInputLike } from "@/assistant/promptTypes";
import { researcherInPrompt, resolveDeepResearchRequest } from "@/assistant/deepResearchRequest";
import { runDeepResearch, type RunDeepResearchInput, type RunDeepResearchResult } from "@/research/engine";
import { researchersForBook } from "@/research/researchers";
import type { BookEntry } from "@/types/settings";

/**
 * A research the Copilot asks for the author: the same research as the page — the researcher the author names («with the researcher Historian», its id),
 * else the General researcher; the mode the author says (AI-only «without the web», internal «only in the book»), else the researcher's default — saved
 * in the archive with `origin: copilot` under a name of its own. A researcher that is turned off, or that does not work in the mode asked, is refused
 * before anything runs; a research that found nothing, failed or could not run is an error with its true reason, never a report that says «saved».
 */
export async function executeDeepResearchFromCopilot(
  input: PromptInputLike & { book: BookEntry; branch: string; token: string },
  runner: (input: RunDeepResearchInput) => Promise<RunDeepResearchResult> = runDeepResearch,
  researchers: (book: BookEntry, branch: string, language: string) => Promise<ResearcherProfile[]> = async (book, branch, language) => (await researchersForBook(book, branch, language, { settings: input.settings })).researchers,
): Promise<RunDeepResearchResult | null> {
  const language = input.structureLanguage ?? input.settings.ui.language;
  // Only a prompt that speaks of a researcher reads the book's researchers.
  const named = /\b(researcher|ricercat(?:ore|rice))\b/i.test(input.prompt) ? researcherInPrompt(input.prompt, await researchers(input.book, input.branch, language)) : null;
  const request = resolveDeepResearchRequest(named?.prompt ?? input.prompt);
  if (!request) return null;
  const profile = named?.researcher ?? null;
  if (profile && !profile.enabled) throw new Error(`The researcher «${profile.name}» is turned off: turn it on in Researchers, or ask another one.`);
  if (profile && request.mode && !profile.modes.includes(request.mode)) throw new Error(`The researcher «${profile.name}» does not work in the mode ${request.mode} (its modes: ${profile.modes.join(", ")}).`);
  const result = await runner({ settings: input.settings, book: input.book, branch: input.branch, token: input.token, query: request.query, depth: request.depth, intents: request.intents, ...(request.mode ? { mode: request.mode } : {}), ...(profile ? { researcherId: profile.id } : {}), language, accountScope: input.accountScope, signal: input.signal, onProgress: input.onText, expectedRemoteHeadSha: input.expectedRemoteHeadSha, origin: { kind: "copilot" } });
  if (result.status !== "done") throw new Error(`The research ${result.status === "insufficient" ? "found nothing" : result.status === "failed" ? "failed" : "could not run"}: ${result.problem ?? result.status}${result.path ? ` (recorded in ${result.path})` : ""}`);
  return result;
}
