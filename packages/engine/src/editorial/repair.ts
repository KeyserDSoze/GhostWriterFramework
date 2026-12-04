import type { AiRequest, AiResponse } from "../ai/types.js";
import { AiOutputTruncatedError, AiReplyRejectedError } from "../ai/types.js";
import type { FetchAiAttempt } from "../ai/fetch-client.js";
import type { PromptTier } from "../ai/tiers.js";
import { FIRST_RUNG, nextRung, type LadderState } from "./ladder.js";
import { currentRequest } from "../prompt/trust.js";
import { isAbortError, throwIfAborted } from "../util/abort.js";
import { addUsage, emptyUsage, type EditorialUsage } from "./types.js";

/** The AI a step calls: the host's client (its router, costs and deadlines), without the signal, which the ports carry. */
export type EditorialCallAi = (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;

/** What the context ladder did in a call (`AiRequest.tiers`): the tiers it asked at in order, with what changed, so that the run can say which tier answered and why. */
export interface LadderTrail {
  /** Each request the ladder made: the tier it was asked at, why, and whether the thinking was lowered and a shorter answer asked. */
  rungs: Array<{ tier: PromptTier; why: string; reduced: boolean; reasoning?: "low"; model: string; cut: boolean }>;
  /** The tokens of the prompt of the request that answered, as estimated. */
  tokens?: number;
}

/**
 * One request of a call with tiers: when the model's reply is cut (`AiOutputTruncatedError`) the call is asked again one tier down (and, for an advisory role, with the thinking lowered and a shorter
 * answer asked), until a tier is exhausted and the next model of the route is asked (`nextRung`). What it costs counts, and the models that cut their reply are told to the next request, so that the one
 * that answers is learned the tier it answered at.
 */
async function askWithLadder(ports: { ai: EditorialCallAi }, request: Omit<AiRequest, "signal">, spent: (error: AiOutputTruncatedError) => void, trail: LadderTrail): Promise<AiResponse> {
  const tiers = request.tiers;
  if (!tiers) return ports.ai(request);
  let state: LadderState = { ...FIRST_RUNG, startTier: request.startTier, concise: request.concise === true, reasoning: request.reasoning };
  const cutOn: Array<{ integrationId: string; model: string; exhausted?: boolean }> = (request.cutOn ?? []).map((cut) => ({ ...cut }));
  for (;;) {
    let last: FetchAiAttempt | undefined;
    const asked: Omit<AiRequest, "signal"> = {
      ...request,
      ...(state.startTier ? { startTier: state.startTier } : {}),
      ...(state.concise ? { concise: true } : {}),
      ...(state.reasoning ? { reasoning: state.reasoning } : {}),
      ...(cutOn.length ? { cutOn: cutOn.map((cut) => ({ ...cut })) } : {}),
      onTruncated: state.nextModel ? "next-model" : "fail",
      onAttempt: (attempt) => {
        last = attempt;
        trail.rungs.push({ tier: attempt.tier?.tier ?? "extended", why: attempt.tier?.why ?? "default", reduced: attempt.tier?.reduced ?? false, ...(attempt.tier?.reasoning ? { reasoning: attempt.tier.reasoning } : {}), model: attempt.model, cut: false });
        request.onAttempt?.(attempt);
      },
    };
    try {
      const response = await ports.ai(asked);
      if (last?.tier?.tokens !== undefined) trail.tokens = last.tier.tokens;
      return response;
    } catch (error) {
      if (!(error instanceof AiOutputTruncatedError) || !last?.tier) throw error;
      spent(error);
      const rung = trail.rungs[trail.rungs.length - 1];
      if (rung) rung.cut = true;
      if (error.target) cutOn.push({ integrationId: error.target.integrationId, model: error.target.model });
      const next = nextRung(state, last.tier.tier, { advisory: tiers.advisory === true, concise: tiers.conciseOutputTokens !== undefined });
      if (!next) throw error;
      state = next;
      if (state.nextModel) for (const cut of cutOn) cut.exhausted = true;
    }
  }
}

/**
 * One call of a step, with the repair of a reply that cannot be used: a reply the step cannot read, or one the client already rejected, is asked
 * again with the reason, within `attempts`. Anything else that stops the call is not an attempt of the run and is thrown as it is: a stop of the
 * host (a pause, a cancellation, a server that stops, an interrupting intervention) and a failure of the provider or of the transport, which the
 * driver or the autopilot handles (its retries, a pause that keeps what the run has done). The usage counts the calls that answered.
 * Every role of a run calls through it, and the voices of the team also when the author consults them outside a run (`team/voice.ts`).
 */
export async function callWithRepair(ports: { ai: EditorialCallAi; signal?: AbortSignal }, request: Omit<AiRequest, "signal">, attempts: number, read: (response: AiResponse) => void): Promise<{ usage: EditorialUsage; attempts: number; error?: string; ladder?: LadderTrail }> {
  let usage = emptyUsage();
  const trail: LadderTrail = { rungs: [] };
  const cutSpent = (error: AiOutputTruncatedError) => {
    if (error.usage || error.cost !== undefined) usage = addUsage(usage, { usage: error.usage, usageKnown: error.usageKnown, cost: error.cost, costKnown: error.costKnown, currency: error.currency }, 0);
  };
  let lastError = "";
  let note = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    throwIfAborted(ports.signal);
    const started = Date.now();
    let response: AiResponse;
    try {
      const rejected = note ? `\n\n${currentRequest(`Your previous reply was rejected: ${note} Answer again, fixing exactly that.`)}` : "";
      const asked = !rejected ? request : request.tiers
        ? { ...request, user: `${request.user}${rejected}`, tiers: { ...request.tiers, build: (tier: PromptTier, shape: { concise: boolean }) => { const variant = request.tiers!.build(tier, shape); return { ...variant, user: `${variant.user}${rejected}` }; } } }
        : { ...request, user: `${request.user}${rejected}` };
      response = await askWithLadder(ports, asked, cutSpent, trail);
    } catch (error) {
      // A reply the client rejected is a reply that cannot be used, repaired like one the step cannot read; whatever else stopped the call is the caller's.
      if (!(error instanceof AiReplyRejectedError) || isAbortError(error) || ports.signal?.aborted) throw error;
      // The provider answered, and what it says the reply cost is counted.
      if (error.usage || error.cost !== undefined) usage = addUsage(usage, { usage: error.usage, usageKnown: error.usageKnown, cost: error.cost, costKnown: error.costKnown, currency: error.currency }, Date.now() - started);
      lastError = error.message;
      note = lastError;
      continue;
    }
    throwIfAborted(ports.signal);
    usage = addUsage(usage, response, Date.now() - started);
    try {
      read(response);
      return { usage, attempts: attempt, ...(trail.rungs.length ? { ladder: trail } : {}) };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (!(error instanceof AiReplyRejectedError)) return { usage, attempts: attempt, error: lastError, ...(trail.rungs.length ? { ladder: trail } : {}) };
      note = lastError;
    }
  }
  return { usage, attempts, error: lastError, ...(trail.rungs.length ? { ladder: trail } : {}) };
}
