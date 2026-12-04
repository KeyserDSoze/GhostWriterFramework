import type { FetchAiAttempt } from "../ai/fetch-client.js";
import { isPromptTier } from "../ai/tiers.js";
import type { AutopilotAttemptInfo } from "./types.js";

/** The longest name a client keeps of an integration, a model or a thinking level: a configuration that a person wrote, never a place for text. */
const NAME_CHARACTERS = 160;

const whole = (value: unknown, least: number): number | undefined => (typeof value === "number" && Number.isInteger(value) && value >= least ? value : undefined);
const word = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.slice(0, NAME_CHARACTERS) : undefined);

/** The retry a request is, as `AutopilotAttemptInfo.retry` keeps it: its number from 1, and never more than its policy allows (`of` grows to it); `undefined` when it does not say its number. */
function retryOf(value: unknown): AutopilotAttemptInfo["retry"] {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  const number = whole(source.number, 1);
  return number === undefined ? undefined : { number, of: Math.max(number, whole(source.of, 1) ?? number) };
}

/** The tier of an attempt as `AutopilotAttemptInfo.tier` keeps it; `undefined` when it is not one this engine knows. */
function tierOf(value: unknown): AutopilotAttemptInfo["tier"] {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  return isPromptTier(source.tier) && (source.why === "default" || source.why === "window" || source.why === "learned" || source.why === "escalated") ? { tier: source.tier, why: source.why, reduced: source.reduced === true } : undefined;
}

/**
 * The attempt in flight as a client may keep it, from something read from elsewhere (an event, the snapshot of a host that is not this one): its fields as `AutopilotAttemptInfo` has them, or
 * `undefined` when it does not say which candidate it is. Names are cut at a sane length, `fallback` is always `candidateIndex` above 0, and a thinking level this engine does not know is kept as it
 * is (a newer host may have one): a client shows the word.
 */
export function normalizeAttempt(value: unknown): AutopilotAttemptInfo | undefined {
  if (!value || typeof value !== "object") return undefined;
  const source = value as Record<string, unknown>;
  const attempt = whole(source.attempt, 1);
  const candidateIndex = whole(source.candidateIndex, 0);
  const integrationId = word(source.integrationId);
  const integrationName = word(source.integrationName) ?? integrationId;
  const model = word(source.model);
  const thinking = word(source.thinking);
  if (attempt === undefined || candidateIndex === undefined || !integrationId || !integrationName || !model || !thinking) return undefined;
  const retry = retryOf(source.retry);
  return {
    attempt,
    attempts: Math.max(attempt, whole(source.attempts, 1) ?? attempt),
    ...(retry ? { retry } : {}),
    candidateIndex,
    candidateCount: Math.max(candidateIndex + 1, whole(source.candidateCount, 1) ?? candidateIndex + 1),
    fallback: candidateIndex > 0,
    integrationId,
    integrationName,
    provider: word(source.provider) ?? "",
    model,
    thinking: thinking as AutopilotAttemptInfo["thinking"],
    ...(source.thinkingWhy === "tools" ? { thinkingWhy: "tools" as const } : {}),
    streamMode: source.streamMode === "off" ? "off" : "auto",
    ...(tierOf(source.tier) ? { tier: tierOf(source.tier)! } : {}),
  };
}

/**
 * What the client says of the attempt it is about to send (the `call-attempt` event), without the prompt it carries, and nothing of the key: names and numbers. `asked` is how many
 * candidates the call has asked, this one included (the runner counts them as the reports come): «attempt N/M» counts candidates, and a retry of the same candidate is said as a
 * retry of its policy. Without it, the candidate is counted from the report alone (exact until a candidate before it was asked more than once). `undefined` when the report says too little.
 */
export function attemptInfoOf(report: FetchAiAttempt, asked?: number): AutopilotAttemptInfo | undefined {
  const again = typeof report.candidateAttempt === "number" && report.candidateAttempt > 1 ? report.candidateAttempt - 1 : 0;
  return normalizeAttempt({
    attempt: asked ?? report.attempt - again,
    attempts: report.attempts,
    ...(report.retry ? { retry: { number: report.retry.number, of: report.retry.of } } : {}),
    candidateIndex: report.index,
    candidateCount: report.candidates,
    integrationId: report.integrationId,
    integrationName: report.integrationName,
    provider: report.provider,
    model: report.model,
    thinking: report.thinkingMode,
    thinkingWhy: report.thinkingWhy,
    streamMode: report.streamMode,
    ...(report.tier ? { tier: { tier: report.tier.tier, why: report.tier.why, reduced: report.tier.reduced } } : {}),
  });
}
