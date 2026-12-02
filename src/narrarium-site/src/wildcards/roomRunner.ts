import {
  TEAM_FAMILY_CAPABILITIES, bookTeamLayer, consultTeam, estimateModelOf, estimateWildcardRoom, mergeTeamProfiles, parseIdeasJournal, parseTeamFiles, pickAiRuntimeConfig, readLegacyTeamFiles, rejectedIdeas,
  type AiPort, type TeamFamily, type TeamProfile, type WildcardConsultInput, type WildcardConsultResult, type WildcardRoomEstimate,
} from "narrarium-engine";
import { createBrowserAi } from "@/autopilot/browserAi";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { usageTaskOf } from "@/costs/usageTasks";
import type { AppSettings, BookEntry } from "@/types/settings";
import { accountTeamOf } from "@/team/teamFiles";

/**
 * A consultation of the Provocateurs and the Guardians in the browser: the engine's consultation (`consultTeam`, the same as the autopilot's and the editorial
 * runs' voice) over the book's working copy, with the engine's client as its door to the models (`createBrowserAi`; each voice is routed through its own task,
 * else its family's: `provocateurs`, `guardians`). Its calls are counted on the Costs page in the task of the turn that asked (a turn of the Copilot or of
 * Brainstorming) when there is one.
 */

/** The engine's client for the room's calls: the author's settings, the book they belong to, the task of the turn that asked. */
export function roomAi(input: { settings: AppSettings; book: Pick<BookEntry, "id" | "name">; accountScope?: string | null; signal?: AbortSignal }): AiPort {
  return createBrowserAi({
    settings: input.settings,
    ...(input.accountScope !== undefined ? { accountScope: input.accountScope } : {}),
    usage: () => {
      const task = usageTaskOf(input.signal)?.task;
      return { bookId: input.book.id, bookName: input.book.name, ...(task ? { task } : {}) };
    },
  });
}

/** The context window of the model a family is routed to (the Provocateurs' by default): what the material is sized for. */
export function roomWindow(settings: AppSettings, family: TeamFamily = "provocateur"): number | undefined {
  try {
    return estimateModelOf(pickAiRuntimeConfig(settings), TEAM_FAMILY_CAPABILITIES[family])?.maxInputTokens;
  } catch {
    return undefined;
  }
}

/** What a consultation will cost, before it runs: calls, tokens and money as an interval (`null` money when the model of the family has no price). */
export function roomEstimate(settings: AppSettings, input: { voices: number; materialChars: number; contextChars?: number; family?: TeamFamily }): WildcardRoomEstimate {
  let model: ReturnType<typeof estimateModelOf> = null;
  try {
    model = estimateModelOf(pickAiRuntimeConfig(settings), TEAM_FAMILY_CAPABILITIES[input.family ?? "provocateur"]);
  } catch {
    model = null;
  }
  return estimateWildcardRoom({ voices: input.voices, materialChars: input.materialChars, ...(input.contextChars !== undefined ? { contextChars: input.contextChars } : {}), model, ...(settings.costCurrency ? { currency: settings.costCurrency } : {}) });
}

/**
 * The team of a book read from files the caller has (its `provocateurs/`, `guardians/` and old `wildcards/` files), over the account's and the built-in
 * profiles; an old file whose copy is in the new folders is not used.
 */
export function roomPanelOf(settings: AppSettings, language: string | undefined, files: ReadonlyArray<{ path: string; content: string }>): TeamProfile[] {
  const legacy = readLegacyTeamFiles(files.filter((file) => /^wildcards\/[^/]+\.md$/.test(file.path))).profiles;
  return mergeTeamProfiles(language, { account: accountTeamOf(settings), book: bookTeamLayer({ files: parseTeamFiles(files), legacy }).profiles });
}

/** The titles of the ideas rejected before, from the journal's text: the room is told not to give them again. */
export function rejectedFromJournal(text: string | null | undefined): string[] {
  return rejectedIdeas(parseIdeasJournal(text));
}

/** Consult the voices about a part of a book on this device: the engine reads the book, the account adds the author's profiles. Nothing is written. */
export async function consultBookRoom(input: Omit<WildcardConsultInput, "store" | "ai" | "account" | "bookId" | "windowTokens"> & { settings: AppSettings; book: BookEntry; branch: string; accountScope?: string | null }): Promise<WildcardConsultResult> {
  const { settings, book, branch, accountScope, ...rest } = input;
  const window = roomWindow(settings, rest.family);
  return consultTeam({
    ...rest,
    store: createBrowserBookStore(book, branch),
    ai: roomAi({ settings, book, ...(accountScope !== undefined ? { accountScope } : {}), ...(rest.signal ? { signal: rest.signal } : {}) }),
    account: accountTeamOf(settings),
    bookId: book.id,
    ...(window ? { windowTokens: window } : {}),
  });
}
