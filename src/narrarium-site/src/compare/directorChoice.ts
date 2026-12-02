import { AiReplyRejectedError, directorChoicePrompt, directorChoiceTool, readDirectorChoice, type DirectorVersionChoice } from "narrarium-engine";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { completeToolRouted } from "@/assistant/router";
import type { AppSettings } from "@/types/settings";

/**
 * «Let the Director choose», in the app: one real call of the Director through the app's router (capability `director`), with the engine's prompt — blind,
 * the two exact versions under neutral labels, the book's Constitution and constraints — and the engine's strict reading of the reply. Nothing is applied
 * here: the interface shows the recommendation, and the author applies it with one more click. A reply that cannot be used, a deadline that ran out or a
 * route that failed is said as such, and applies nothing.
 */

export type DirectorAsk =
  | { status: "ready"; choice: DirectorVersionChoice }
  | { status: "unusable"; message: string }
  | { status: "failed"; message: string; timeout: boolean };

export interface DirectorAskInput {
  settings: AppSettings;
  /** The version the book has now and the draft, as texts. */
  current: string;
  draft: string;
  /** The language of the book: the Director writes its rationale in it. */
  language: string;
  /** What decides the order of the two versions: the same seed, the same order. */
  seed: string;
  constitution?: string;
  constraints?: string;
  /**
   * The author's persistent instructions of the unit the versions are about (`instructionsBlock`, B32; `unitInstructionsText` reads them): what neither
   * version may break, said with the constraints of the book.
   */
  instructions?: string;
  signal?: AbortSignal;
  label?: string;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether a failure is a deadline that ran out (the engine's client says `timedOut`; a candidate's own deadline says its name). */
export function isTimeout(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if ((error as { timedOut?: unknown }).timedOut === true) return true;
  const name = (error as { name?: unknown }).name;
  if (name === "TimeoutError" || name === "CandidateTimeoutError") return true;
  return /\btimed out\b|\btimeout\b/i.test(messageOf(error));
}

export async function askDirectorVersionChoice(input: DirectorAskInput): Promise<DirectorAsk> {
  const constraints = [input.constraints, input.instructions].map((part) => part?.trim() ?? "").filter(Boolean).join("\n\n");
  const prompt = directorChoicePrompt({
    current: input.current,
    draft: input.draft,
    language: input.language,
    blind: true,
    seed: input.seed,
    ...(input.constitution ? { constitution: input.constitution } : {}),
    ...(constraints ? { constraints } : {}),
  });
  let output: unknown;
  try {
    const result = await completeToolRouted<unknown>(input.settings, [
      { role: "system", content: prompt.system },
      { role: "user", content: prompt.user },
    ], "director", directorChoiceTool, { accountScope: localWorkspaceScope(), label: input.label ?? "compare:director-choice", ...(input.signal ? { signal: input.signal } : {}) });
    output = result.output;
  } catch (error) {
    if (error instanceof AiReplyRejectedError) return { status: "unusable", message: messageOf(error) };
    return { status: "failed", message: messageOf(error), timeout: isTimeout(error) };
  }
  try {
    return { status: "ready", choice: readDirectorChoice(output, prompt.pairing) };
  } catch (error) {
    return { status: "unusable", message: messageOf(error) };
  }
}
