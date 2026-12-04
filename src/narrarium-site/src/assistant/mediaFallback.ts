import { runWithCandidateTimeout } from "./executionLimits.ts";

export interface MediaFallbackCandidate {
  browser?: boolean;
  integration?: unknown;
  model?: string;
}

export class BrowserSpeechFallbackRequired extends Error {
  readonly nextCandidateIndex: number;

  constructor(nextCandidateIndex: number) {
    super("Browser speech recognition is the next configured fallback.");
    this.name = "BrowserSpeechFallbackRequired";
    this.nextCandidateIndex = nextCandidateIndex;
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  signal?.throwIfAborted();
}

export async function executeMediaFallback<T, C extends MediaFallbackCandidate = MediaFallbackCandidate>(input: {
  candidates: C[];
  signal?: AbortSignal;
  runAi: (candidate: C, signal: AbortSignal | undefined, candidateIndex: number) => Promise<T>;
  runBrowser?: (candidateIndex: number) => Promise<T>;
  /** TTS manages a timeout per synthesized chunk after returning its playback controller. */
  timeoutAi?: boolean;
  /** How long a request to one candidate may take: the AI Router's start timeout (`mediaTimeoutMs`), the same for every integration. */
  timeoutMs?: number;
  beforeCandidate?: (candidate: C, candidateIndex: number) => void;
  /**
   * How a candidate is asked again after a failure of the moment, before the next one is (the engine's retry policy: `mediaRetry`): `ask` makes one request to it, with its deadline.
   * Absent: each candidate is asked once. The SDK of the provider never retries by itself (its clients are made with `maxRetries: 0`), so these are the only retries.
   */
  retry?: (ask: () => Promise<T>, candidate: C, candidateIndex: number) => Promise<T>;
}): Promise<T> {
  throwIfAborted(input.signal);
  let lastError: unknown = null;
  for (let index = 0; index < input.candidates.length; index += 1) {
    const candidate = input.candidates[index];
    throwIfAborted(input.signal);
    input.beforeCandidate?.(candidate, index);
    try {
      if (candidate.browser) {
        if (!input.runBrowser) continue;
        return await input.runBrowser(index);
      }
      if (!candidate.integration || !candidate.model) continue;
      const ask = () => (input.timeoutAi === false
        ? input.runAi(candidate, input.signal, index)
        : runWithCandidateTimeout((signal) => input.runAi(candidate, signal, index), input.signal, input.timeoutMs));
      return await (input.retry ? input.retry(ask, candidate, index) : ask());
    } catch (error) {
      if (error instanceof BrowserSpeechFallbackRequired) throw error;
      throwIfAborted(input.signal);
      lastError = error;
    }
  }
  throw lastError ?? new Error("All configured media candidates failed.");
}
