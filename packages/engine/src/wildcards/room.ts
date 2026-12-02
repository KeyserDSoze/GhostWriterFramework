import { DEFAULT_MAX_INPUT_TOKENS, likelyTextTokens, resolveModelTokenBudgets } from "../ai/budget.js";
import type { AiPort, AiUsage } from "../ai/types.js";
import { unescapePromptDataDeep } from "../prompt/trust.js";
import { TEAM_MAX_VOICES, teamPersonaPrompt, type TeamProfile } from "../team/profiles.js";
import { TEAM_VOICE_SYSTEM, askTeamVoice, teamVoiceTool } from "../team/voice.js";
import { clipMiddle, languageName } from "../util/text.js";
import { WILDCARD_MAX_IDEAS_PER_VOICE, teamJournalIdeas, type WildcardIdea, type WildcardTarget } from "./ideas.js";

/**
 * The quick consultation of the voices of the editorial team (the room): several Provocateurs and Guardians asked about the same material, each in a call
 * of its own, in parallel up to a cap. It is one phase of independent voices, not a second orchestration: every voice is asked through the one executor of
 * the voices (`team/voice.ts`, the same request, router task, temperature, tool and reading as in an editorial run), and its contributions become the
 * records of the journal. Nothing is cut in silence: material shortened to fit the model's window says so (in the prompt and in the result), voices beyond
 * the cap are counted, a reply the output limit cut is marked. What the room gives is advisory: it never carries a score and never gates a step.
 *
 * Every voice's prompt starts the same way (the instructions of the team, then the book and the material), and only then says who the voice is and what it
 * may know of the secrets, so that a provider that caches the start of a prompt serves the shared part to every voice after the first.
 */

/** Voices asked at once, at most. */
export const WILDCARD_MAX_PARALLEL = 4;
/** The reply of a voice, in tokens. */
export const WILDCARD_OUTPUT_TOKENS = 2_400;
/**
 * What the request of a voice keeps free for its answer when the material is sized: the structured floor and the margin of a model that reasons
 * (`requestOutputLimit`), so that a material sized here is never refused by the router for the window.
 */
const OUTPUT_RESERVE_TOKENS = 4_096 + 12_000;

export interface WildcardRoomContext {
  /** The book's title and language, and what every voice may read of it: its synopsis, the canon without the secrets, the story so far. */
  title: string;
  language: string;
  synopsis?: string;
  canon?: string;
  storySoFar?: string;
}

export interface WildcardRoomSecrets {
  /** The secrets the material may know (their `reveal_in`, else `known_from`, reached): what every voice is told. Empty: none. */
  threshold: string;
  /** Every secret with its rule, as the author knows them: told only to a Guardian whose access is `author` (the Secrets Guardian, the Plot weaver). */
  author: string;
}

export interface WildcardRoomInput {
  ai: AiPort;
  voices: readonly TeamProfile[];
  target: WildcardTarget;
  /** What the room reads: the selection, the scene, the chapter, the plan, the conversation. */
  material: string;
  context: WildcardRoomContext;
  secrets?: WildcardRoomSecrets;
  /** What the author asks the room, when they ask something (Brainstorming, the Copilot); else the room gives what each voice gives. */
  question?: string;
  /** Who asks the question: the author (default) or the director (the autopilot). */
  asker?: "author" | "director";
  /** Ideas rejected before (`rejectedIdeas` of the journal): the room is told not to give them again. */
  rejected?: readonly string[];
  /** Contributions a voice may give (at most `WILDCARD_MAX_IDEAS_PER_VOICE`). */
  maxIdeas?: number;
  /** Voices asked at once (at most `WILDCARD_MAX_PARALLEL`). */
  parallel?: number;
  /** Money the room may spend (above 0): a voice is not started once the voices that answered cost this much. 0 or absent: no cap. */
  moneyCap?: number;
  /** The context window of the model the room is routed to (`modelWindow`): the material is sized for it. */
  windowTokens?: number;
  outputTokens?: number;
  /** The scope of the prompt cache (`<book>/team`). */
  cacheKey?: string;
  /** The id of the consultation (a new one when absent). */
  consultation?: string;
  signal?: AbortSignal;
  /** A voice started or ended. */
  onVoice?: (event: WildcardVoiceEvent) => void;
}

export type WildcardVoiceStatus = "ok" | "failed" | "skipped";

export interface WildcardVoiceResult {
  persona: { id: string; slug: string; name: string; group: TeamProfile["family"] };
  status: WildcardVoiceStatus;
  ideas: WildcardIdea[];
  /** Items of its reply that were not records. */
  invalid: number;
  /** Records beyond the cap: counted, never dropped in silence. */
  omitted: number;
  /** The output limit cut its reply. */
  truncated: boolean;
  /** Its first reply could not be read and it was asked again. */
  repaired: boolean;
  /** Why it failed, or `cap` when it was not asked because the money cap was reached. */
  reason?: string;
  note?: string;
  usage?: AiUsage;
  cost?: number;
  costKnown?: boolean;
  currency?: string;
  model?: string;
  provider?: string;
  /** The router's task it was asked through, and the profile it was asked with (id, version, hash). */
  capability?: string;
  profile?: { id: string; version: number; hash: string };
}

export interface WildcardVoiceEvent {
  slug: string;
  name: string;
  status: "running" | WildcardVoiceStatus;
}

export interface WildcardRoomResult {
  consultation: string;
  target: WildcardTarget;
  voices: WildcardVoiceResult[];
  /** Every voice's records, in the order of the voices. */
  ideas: WildcardIdea[];
  /** Voices given beyond `TEAM_MAX_VOICES`: not asked, and said. */
  voicesOmitted: number;
  /** The material was shortened in the middle to fit the model's window: its characters before and after. */
  clipped?: { from: number; to: number };
  /** The known cost of the voices that answered. */
  cost: number;
  /** A voice was not started because the money cap was reached. */
  capped: boolean;
}

function voiceOf(profile: TeamProfile): WildcardVoiceResult["persona"] {
  return { id: profile.id, slug: profile.slug, name: profile.name, group: profile.family };
}

/** The material sized for the window: what the prompt leaves for it once the shared context, the persona, the secrets and the reply are counted. */
function sizedMaterial(input: WildcardRoomInput, fixedTokens: number): { text: string; clipped?: { from: number; to: number } } {
  const window = input.windowTokens && input.windowTokens > 0 ? input.windowTokens : DEFAULT_MAX_INPUT_TOKENS;
  const reserve = Math.max(input.outputTokens ?? WILDCARD_OUTPUT_TOKENS, OUTPUT_RESERVE_TOKENS);
  const budget = resolveModelTokenBudgets(window, reserve).inputTokens - fixedTokens;
  const maxChars = Math.max(2_000, budget * 4);
  const text = input.material ?? "";
  if (text.length <= maxChars) return { text };
  const clipped = clipMiddle(text, maxChars);
  return { text: clipped, clipped: { from: text.length, to: clipped.length } };
}

/** The part of every prompt that the voices share: the book, then the material (`clipNote` when it was shortened). */
function sharedData(input: WildcardRoomInput, material: string, clipNote: string): string[] {
  const { context, target } = input;
  return [
    `BOOK: ${context.title || "(untitled)"} — written in ${languageName(context.language)}`,
    context.synopsis ? `SYNOPSIS:\n${context.synopsis}` : "",
    context.canon ? `CANON (characters, places, things; no secrets):\n${context.canon}` : "",
    context.storySoFar ? `STORY SO FAR:\n${context.storySoFar}` : "",
    `WHAT THE ROOM READS: ${target.kind} — ${target.label}${clipNote}`,
    material,
  ];
}

/** What a voice is told of the secrets: the author's ledger for a Guardian with that access, else only what the material may know. */
export function wildcardSecretsBlock(profile: Pick<TeamProfile, "family" | "secrets">, secrets: WildcardRoomSecrets | undefined): string {
  if (!secrets) return "";
  if (profile.family === "guardian" && profile.secrets === "author") {
    return secrets.author ? `SECRETS OF THE BOOK (as the author knows them; defend their design, and never repeat a truth beyond what is needed):\n${secrets.author}` : "";
  }
  return secrets.threshold ? `SECRETS THE MATERIAL MAY KNOW (already reachable at this point of the story):\n${secrets.threshold}` : "";
}

function askedText(input: WildcardRoomInput, profile: TeamProfile, max: number): string {
  const question = input.question?.trim() ? `${input.asker === "director" ? "The director" : "The author"} asks: ${input.question.trim()}` : "Give what you give about what the room reads.";
  return `${question}\nAt most ${max} contributions, the best first. No score.${profile.family === "guardian" ? " As a Guardian: what must stay, what you contest, and the coherent improvements you propose." : ""}`;
}

async function askVoice(input: WildcardRoomInput, profile: TeamProfile, shared: string[], consultation: string, max: number): Promise<WildcardVoiceResult> {
  const ai = (request: Parameters<AiPort["complete"]>[0]) => input.ai.complete({ ...request, ...(input.signal ? { signal: input.signal } : {}) });
  const voice = await askTeamVoice({ ai, ...(input.signal ? { signal: input.signal } : {}) }, {
    profile,
    stable: shared,
    secrets: wildcardSecretsBlock(profile, input.secrets),
    changing: [input.rejected?.length ? `ALREADY REJECTED BY THE AUTHOR OR THE DIRECTOR (do not propose these again):\n${input.rejected.map((title) => `- ${title}`).join("\n")}` : ""],
    asked: askedText(input, profile, max),
    language: input.context.language,
    stepKey: `${consultation}:${profile.slug}`,
    label: `team:${profile.family}:${profile.slug}`,
    ...(input.cacheKey ? { cacheKey: input.cacheKey } : {}),
    maxOutputTokens: input.outputTokens ?? WILDCARD_OUTPUT_TOKENS,
  }, 2);
  const done = voice.response;
  const all = voice.error ? [] : teamJournalIdeas(voice.ideas.map((idea) => unescapePromptDataDeep(idea)), profile, { consultation });
  const ideas = all.slice(0, max);
  return {
    persona: voiceOf(profile),
    status: ideas.length || (!voice.error && profile.family === "guardian") ? "ok" : "failed",
    ideas,
    invalid: 0,
    omitted: Math.max(0, all.length - ideas.length),
    truncated: done?.truncated === true,
    repaired: voice.attempts > 1,
    ...(ideas.length || (!voice.error && profile.family === "guardian") ? {} : { reason: done?.truncated ? "The output limit cut the reply before any contribution was complete." : voice.error ?? "The reply had no contribution that could be read, also when asked again." }),
    ...(done?.usage ? { usage: done.usage } : {}),
    cost: voice.usage.cost ?? 0,
    ...(done?.costKnown !== undefined ? { costKnown: done.costKnown } : voice.usage.cost === null ? { costKnown: false } : {}),
    ...(done?.currency ? { currency: done.currency } : {}),
    ...(done?.model ? { model: done.model } : {}),
    ...(done?.provider ? { provider: done.provider } : {}),
    capability: voice.capability,
    profile: voice.profile,
  };
}

/**
 * Ask the room. The voices are asked in parallel (at most `parallel`, never more than `WILDCARD_MAX_PARALLEL`), each at most once more when its reply
 * cannot be read; a voice that fails says why and the others go on; a voice is not started once the money cap is reached. The result lists every
 * voice asked, in the order given (at most `TEAM_MAX_VOICES`; the ones beyond are counted in `voicesOmitted`).
 */
export async function runWildcardRoom(input: WildcardRoomInput): Promise<WildcardRoomResult> {
  const consultation = input.consultation ?? `room-${crypto.randomUUID()}`;
  const voices = input.voices.slice(0, TEAM_MAX_VOICES);
  const max = Math.max(1, Math.min(WILDCARD_MAX_IDEAS_PER_VOICE, Math.round(input.maxIdeas ?? WILDCARD_MAX_IDEAS_PER_VOICE)));
  // The fixed part of the largest prompt: the instructions, the context, the longest persona with its secrets, and the request.
  const longestOwn = voices.map((voice) => `${teamPersonaPrompt(voice)}\n${wildcardSecretsBlock(voice, input.secrets)}`).reduce((longest, text) => (text.length > longest.length ? text : longest), "");
  const tools = voices.map((voice) => JSON.stringify(teamVoiceTool(voice))).reduce((longest, text) => (text.length > longest.length ? text : longest), "");
  const fixed = likelyTextTokens([
    TEAM_VOICE_SYSTEM, input.context.synopsis ?? "", input.context.canon ?? "", input.context.storySoFar ?? "", input.question ?? "", (input.rejected ?? []).join("\n"), longestOwn,
  ].join("\n")) + likelyTextTokens(tools) + 600;
  const material = sizedMaterial(input, fixed);
  const clipNote = material.clipped ? ` (shortened in the middle to fit the model: ${material.clipped.to} of its ${material.clipped.from} characters, the cut marked [\u2026])` : "";
  const shared = sharedData(input, material.text, clipNote);
  const results: WildcardVoiceResult[] = new Array(voices.length);
  const moneyCap = input.moneyCap !== undefined && Number.isFinite(input.moneyCap) && input.moneyCap > 0 ? input.moneyCap : undefined;
  let spent = 0;
  let capped = false;
  let next = 0;
  const parallel = Math.max(1, Math.min(WILDCARD_MAX_PARALLEL, Math.round(input.parallel ?? WILDCARD_MAX_PARALLEL)));
  const worker = async () => {
    while (next < voices.length) {
      const index = next;
      next += 1;
      const profile = voices[index];
      input.signal?.throwIfAborted();
      if (moneyCap !== undefined && spent >= moneyCap) {
        capped = true;
        results[index] = { persona: voiceOf(profile), status: "skipped", ideas: [], invalid: 0, omitted: 0, truncated: false, repaired: false, reason: "cap" };
        input.onVoice?.({ slug: profile.slug, name: profile.name, status: "skipped" });
        continue;
      }
      input.onVoice?.({ slug: profile.slug, name: profile.name, status: "running" });
      try {
        const result = await askVoice(input, profile, shared, consultation, max);
        spent += result.cost ?? 0;
        results[index] = result;
      } catch (error) {
        if (input.signal?.aborted) throw error;
        results[index] = { persona: voiceOf(profile), status: "failed", ideas: [], invalid: 0, omitted: 0, truncated: false, repaired: false, reason: error instanceof Error ? error.message : String(error) };
      }
      input.onVoice?.({ slug: profile.slug, name: profile.name, status: results[index].status });
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, voices.length) }, worker));
  return {
    consultation,
    target: input.target,
    voices: results,
    ideas: results.flatMap((result) => result.ideas),
    voicesOmitted: Math.max(0, input.voices.length - voices.length),
    ...(material.clipped ? { clipped: material.clipped } : {}),
    cost: spent,
    capped,
  };
}
