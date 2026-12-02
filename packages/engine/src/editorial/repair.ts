import type { AiRequest, AiResponse } from "../ai/types.js";
import { AiReplyRejectedError } from "../ai/types.js";
import { currentRequest } from "../prompt/trust.js";
import { isAbortError, throwIfAborted } from "../util/abort.js";
import { addUsage, emptyUsage, type EditorialUsage } from "./types.js";

/** The AI a step calls: the host's client (its router, costs and deadlines), without the signal, which the ports carry. */
export type EditorialCallAi = (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;

/**
 * One call of a step, with the repair of a reply that cannot be used: a reply the step cannot read, or one the client already rejected, is asked
 * again with the reason, within `attempts`. Anything else that stops the call is not an attempt of the run and is thrown as it is: a stop of the
 * host (a pause, a cancellation, a server that stops, an interrupting intervention) and a failure of the provider or of the transport, which the
 * driver or the autopilot handles (its retries, «Retry later», a pause that keeps what the run has done). The usage counts the calls that answered.
 * Every role of a run calls through it, and the voices of the team also when the author consults them outside a run (`team/voice.ts`).
 */
export async function callWithRepair(ports: { ai: EditorialCallAi; signal?: AbortSignal }, request: Omit<AiRequest, "signal">, attempts: number, read: (response: AiResponse) => void): Promise<{ usage: EditorialUsage; attempts: number; error?: string }> {
  let usage = emptyUsage();
  let lastError = "";
  let note = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    throwIfAborted(ports.signal);
    const started = Date.now();
    let response: AiResponse;
    try {
      response = await ports.ai(note ? { ...request, user: `${request.user}\n\n${currentRequest(`Your previous reply was rejected: ${note} Answer again, fixing exactly that.`)}` } : request);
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
      return { usage, attempts: attempt };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (!(error instanceof AiReplyRejectedError)) return { usage, attempts: attempt, error: lastError };
      note = lastError;
    }
  }
  return { usage, attempts, error: lastError };
}
