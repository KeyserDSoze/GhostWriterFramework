import type { AiRequest, AiResponse } from "../ai/types.js";
import { currentRequest, untrustedData } from "../prompt/trust.js";
import { languageName } from "../util/text.js";
import { callWithRepair, type EditorialCallAi } from "../editorial/repair.js";
import { conciseAsk, contextOfLadder, outputCapOf } from "../editorial/ladder.js";
import type { PromptTier } from "../ai/tiers.js";
import { EDITORIAL_GUARDIAN_TOOL, EDITORIAL_IDEAS_TOOL, EDITORIAL_WEAVE_TOOL, ideasBlock, readGuardianReply, readIdeasReply, readWeaveReply } from "../editorial/roles.js";
import type { EditorialIdea, EditorialRole, EditorialStepContext, EditorialUsage } from "../editorial/types.js";
import { teamCapabilityOf, teamPersonaPrompt, teamProfileFingerprint, teamTemperatureOf, type TeamProfile } from "./profiles.js";

/**
 * The one executor of a voice of the team (mandate 2 §4: «nessuna seconda orchestrazione»): the request of a Provocateur or a Guardian — its persona,
 * the stance of its family, the material it may read, the proposals it answers and the previous version for a Guardian —, the router's task of its
 * family (or its own), the temperature of its audacity, the tool of its family, and the strict reading of its reply. The steps of an editorial run and
 * the quick consultation of the room (`wildcards/room.ts`) both call a voice through here, so a voice is the same wherever it is asked.
 *
 * The prompt puts first what every voice of a run or of a consultation shares (the system and the material), then who the voice is and what only it is
 * told (the secrets of its access, the proposals it answers), so that a provider that caches the start of a prompt serves the shared part to every voice.
 */

export const TEAM_VOICE_SYSTEM = [
  "You are one voice of the editorial team of a book: a Provocateur or a Guardian, next to the Director, the Brainstormer, the Ghostwriter, the readers and the auditors.",
  "What you give is advisory: you never give a score or a vote, you never decide, and nothing you say is applied unless the Director or the author chooses it.",
  "Be specific to the text you are given; never generic advice. Quote or locate what you talk about. Prefer fewer, stronger contributions.",
  "Never reveal or guess a secret you are not told: when you are told a secret, respect what the material may know of it.",
  "Reply only with the function you are given.",
].join("\n");

export interface TeamVoiceInput {
  profile: TeamProfile;
  /**
   * What every voice shares and that does not change while it works: the book, the canon, the material. Text; wrapped as data here. A function of the tier of the context ladder gives the material at
   * each tier (the request then carries the prompt as a function of the tier, `AiRequest.tiers`); a list is the same at every tier.
   */
  stable: ReadonlyArray<string | false | null | undefined> | ((tier: PromptTier) => ReadonlyArray<string | false | null | undefined>);
  /** What changes (the round, the version under review, the memory, the rejected ideas). Text; wrapped as data here. */
  changing?: ReadonlyArray<string | false | null | undefined>;
  /** What the voice may know of the secrets, when it differs between voices (a consultation): said after what is shared. */
  secrets?: string;
  /** The version before the one under review: a Guardian contests what a new version made worse. */
  previous?: { id: string; text: string };
  /** The proposals a Guardian answers (the Provocateurs' of the round), with their ids. */
  counter?: readonly EditorialIdea[];
  /** What is asked; absent: the voice gives what it gives about the material. */
  asked?: string;
  language: string;
  /** The prefix of the ids of the contributions (the step's key, or the consultation and the voice). */
  stepKey: string;
  /** The role the contributions say (the family by default). */
  role?: EditorialRole;
  label: string;
  /** What the call is, the key of what a host learns of a model for it (`provocateur:ideate`); absent: the family. */
  kind?: string;
  cacheKey?: string;
  maxOutputTokens?: number;
}

function wrap(kind: "repository_content" | "metadata", parts: ReadonlyArray<string | false | null | undefined>, note?: string): string {
  const text = parts.filter((part): part is string => Boolean(part && part.trim())).join("\n\n");
  return text ? untrustedData(kind, text, note) : "";
}

/** The tool of a voice: a Provocateur's ideas, a Guardian's defence, or the connections of a weaving Guardian. */
export function teamVoiceTool(profile: Pick<TeamProfile, "family" | "outputFormat">): NonNullable<AiRequest["json"]> {
  if (profile.family === "provocateur") return EDITORIAL_IDEAS_TOOL;
  return profile.outputFormat === "connections" ? EDITORIAL_WEAVE_TOOL : EDITORIAL_GUARDIAN_TOOL;
}

/** The request of a voice, as the AI port takes it (without the signal). */
export function teamVoiceRequest(input: TeamVoiceInput): Omit<AiRequest, "signal"> {
  const { profile } = input;
  const extended = voicePrompt(input, "extended", false);
  const cap = outputCapOf(profile.family);
  return {
    capability: teamCapabilityOf(profile),
    label: input.label,
    system: `${TEAM_VOICE_SYSTEM}\nWrite everything in ${languageName(input.language)}, the language of the book.`,
    user: extended.user,
    cacheBreak: extended.cacheBreak,
    ...(input.cacheKey ? { cacheKey: input.cacheKey } : {}),
    json: teamVoiceTool(profile),
    temperature: teamTemperatureOf(profile),
    maxOutputTokens: input.maxOutputTokens ?? cap.normal,
    ...(typeof input.stable === "function"
      ? { tiers: { kind: input.kind ?? profile.family, advisory: true, build: (tier: PromptTier, shape: { concise: boolean }) => voicePrompt(input, tier, shape.concise), ...(cap.concise !== undefined ? { conciseOutputTokens: cap.concise } : {}) } }
      : {}),
  };
}

/** The user message of a voice at a tier of the context ladder, and where its shared start ends. */
function voicePrompt(input: TeamVoiceInput, tier: PromptTier, concise: boolean): { user: string; cacheBreak: number } {
  const { profile } = input;
  const guardian = profile.family === "guardian";
  const shared = wrap("repository_content", typeof input.stable === "function" ? input.stable(tier) : input.stable);
  const own = [
    wrap("metadata", [`WHO YOU ARE:\n${teamPersonaPrompt(profile)}`], "This describes your role in the editorial team."),
    wrap("repository_content", [
      input.secrets ?? "",
      ...(input.changing ?? []),
      guardian && input.previous ? `THE PREVIOUS VERSION (${input.previous.id}), to defend what a new version loses or makes worse:\n${input.previous.text}` : "",
      guardian && input.counter?.length ? `THE PROPOSALS OF THIS ROUND YOU ANSWER (contest them by id when they would make the work worse; adopt and improve the ones that work):\n${ideasBlock(input.counter)}` : "",
    ]),
  ].filter(Boolean).join("\n\n");
  const base = input.asked?.trim() || (guardian
    ? input.counter?.length
      ? "Answer the proposals as the Guardian you are: what must stay, what you contest (by id, or «version»), and the coherent improvements you propose."
      : "Review this version as the Guardian you are: what must stay, what you contest, and the coherent improvements you propose."
    : "Give your contributions about this version, as the Provocateur you are.");
  const asked = concise ? `${base}\n${conciseAsk(profile.family)}` : base;
  const user = [shared, own, currentRequest(`${asked}\nAnswer as «${profile.name}», in ${languageName(input.language)}.`)].filter(Boolean).join("\n\n");
  return { user, cacheBreak: shared.length };
}

/** The contributions of a voice's reply, read strictly (a reply that cannot be used is rejected with the reason, and asked again). */
export function readTeamVoiceReply(json: unknown, input: Pick<TeamVoiceInput, "profile" | "stepKey" | "role" | "counter">): EditorialIdea[] {
  const { profile } = input;
  const who = { stepKey: input.stepKey, role: input.role ?? profile.family, participant: profile.id, name: profile.name };
  if (profile.family === "provocateur") return readIdeasReply(json, who);
  if (profile.outputFormat === "connections") return readWeaveReply(json, who).ideas;
  return readGuardianReply(json, who, new Set((input.counter ?? []).map((idea) => idea.id))).ideas;
}

export interface TeamVoiceResult {
  ideas: EditorialIdea[];
  usage: EditorialUsage;
  attempts: number;
  /** Why the voice gave nothing usable, when it did not. */
  error?: string;
  /** The last reply, for what the caller shows of it (the model, a cut reply). */
  response?: AiResponse;
  /** The profile the voice was asked with, as a run records it. */
  profile: { id: string; version: number; hash: string };
  capability: string;
  /** The context the call was answered with (the tier of the ladder), when it had tiers. */
  context?: EditorialStepContext;
}

/**
 * Asks a voice: one call (and a repair of a reply that cannot be used, within `attempts`), the reply read into its contributions. A stop of the host
 * and a failure of the provider are thrown as they are (see `callWithRepair`).
 */
export async function askTeamVoice(ports: { ai: EditorialCallAi; signal?: AbortSignal }, input: TeamVoiceInput, attempts = 2): Promise<TeamVoiceResult> {
  const request = teamVoiceRequest(input);
  // The profile as the run records it, known before the call: nothing is awaited between the reply and the step's end.
  const profile = await teamProfileFingerprint(input.profile);
  let ideas: EditorialIdea[] = [];
  let last: AiResponse | undefined;
  const result = await callWithRepair(ports, request, attempts, (response) => {
    last = response;
    ideas = readTeamVoiceReply(response.json, input);
  });
  const context = contextOfLadder(result.ladder);
  return { ideas, usage: result.usage, attempts: result.attempts, ...(result.error ? { error: result.error } : {}), ...(last ? { response: last } : {}), profile, capability: request.capability ?? teamCapabilityOf(input.profile), ...(context ? { context } : {}) };
}
