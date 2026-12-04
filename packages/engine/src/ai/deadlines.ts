import { abortError } from "../util/abort.js";
import { DEFAULT_IDLE_TIMEOUT_MS, DEFAULT_REQUEST_TIMEOUT_MS, MAX_IDLE_TIMEOUT_MS, MAX_REQUEST_TIMEOUT_MS, MIN_REQUEST_TIMEOUT_MS, type AiTimeouts } from "./config.js";
import type { AiTimeoutPhase } from "./types.js";

/** The most one attempt may take, whatever the provider keeps sending: four hours. It is not configurable. */
export const TOTAL_REQUEST_CAP_MS = 4 * 60 * 60 * 1000;

/** The deadlines one attempt runs under. */
export interface AttemptDeadlines {
  /** How long the provider has to begin answering: the connection and the headers. */
  startMs: number;
  /** The longest silence between two pieces of a streamed reply. */
  idleMs: number;
  /** The most the attempt may take, whatever the provider keeps sending. */
  capMs: number;
}

/** The deadlines of an attempt and what is needed to explain them in an error. */
export interface ResolvedDeadlines extends AttemptDeadlines {
  /** The shortest start or idle deadline an attempt is given. */
  minimumMs: number;
  /** Whether the start and the idle deadline are the ones the settings say, or the defaults. */
  startOwn: boolean;
  idleOwn: boolean;
}

export interface DeadlineOptions {
  /** Replaces the minimum of the start and of the idle deadline (`MIN_REQUEST_TIMEOUT_MS`): for tests that count in milliseconds. */
  minimumTimeoutMs?: number;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * The deadlines of one attempt, the same for every attempt of every model, whatever its integration: the start deadline and the idle deadline of the AI Router settings
 * (`AiRuntimeConfig.timeouts`), else 600 s each; the start kept between the minimum (30 s) and an hour, the idle between the minimum and an hour. The cap is four hours, and it is the
 * only bound on the whole attempt: there is no routing time.
 */
export function resolveDeadlines(timeouts: Partial<AiTimeouts> | undefined, options: DeadlineOptions = {}): ResolvedDeadlines {
  const minimumMs = positiveNumber(options.minimumTimeoutMs) ?? MIN_REQUEST_TIMEOUT_MS;
  const start = positiveNumber(timeouts?.startMs);
  const idle = positiveNumber(timeouts?.idleMs);
  const startMs = Math.min(MAX_REQUEST_TIMEOUT_MS, Math.max(minimumMs, Math.round(start ?? DEFAULT_REQUEST_TIMEOUT_MS)));
  const idleMs = Math.min(MAX_IDLE_TIMEOUT_MS, Math.max(minimumMs, Math.round(idle ?? DEFAULT_IDLE_TIMEOUT_MS)));
  return { startMs, idleMs, capMs: TOTAL_REQUEST_CAP_MS, minimumMs, startOwn: start !== undefined, idleOwn: idle !== undefined };
}

/** The deadline that ran out: which one, and how long it was. */
export interface ExpiredDeadline {
  phase: AiTimeoutPhase;
  ms: number;
}

/** A duration as a person says it: `150 ms`, `30 s`, `1.5 s`, `4 h`. */
export function formatDuration(milliseconds: number): string {
  if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
  if (milliseconds >= 3_600_000 && milliseconds % 3_600_000 === 0) return `${milliseconds / 3_600_000} h`;
  const seconds = milliseconds / 1000;
  return `${Number.isInteger(seconds) ? seconds : Math.round(seconds * 10) / 10} s`;
}

/**
 * What a timeout says: which deadline ran out, how long it was and where it is changed, without a key or an address.
 * `label` is `provider model`, and `integration` the name the author gave the integration.
 */
export function timeoutMessage(label: string, expired: ExpiredDeadline, deadlines: ResolvedDeadlines, integration: string): string {
  const ms = formatDuration(expired.ms);
  const named = `"${integration}"`;
  if (expired.phase === "start") return `${label}: the provider ${named} did not start answering within ${ms} (the start timeout of the AI Router${deadlines.startOwn ? "" : ", at its default"}: Settings > AI Router > Timeouts, retries and fallback)`;
  if (expired.phase === "idle") return `${label}: the provider ${named} sent nothing for ${ms} while answering (the idle timeout of the AI Router${deadlines.idleOwn ? "" : ", at its default"}: Settings > AI Router > Timeouts, retries and fallback)`;
  return `${label}: the provider did not finish within ${ms} (the longest one request may take: it cannot be changed)`;
}

/** What watches one attempt: the author's signal and the three deadlines. */
export interface DeadlineClock {
  /** For `fetch`: it aborts when the author cancels or a deadline runs out. */
  readonly signal: AbortSignal;
  /**
   * Settles as `promise` does, unless the author cancels or a deadline runs out first: then it rejects at once, whatever `promise` does
   * (a `fetch` or a stream that ignores its signal cannot hold the call).
   */
  guard<T>(promise: Promise<T>): Promise<T>;
  /** The reply began as a stream: the start deadline is over, and from now on the silence between two pieces is what is watched. */
  streaming(): void;
  /** Bytes arrived: the silence begins again. */
  activity(): void;
  /** The deadline that ran out, when one did (and the author had not cancelled first). */
  expired(): ExpiredDeadline | undefined;
  /** The call was cancelled, or ran out of time, or is over: a reply that arrives now is to be dropped. */
  interrupted(): boolean;
  /** Clears every timer and lets the connection go. Always to be called. */
  dispose(): void;
}

type Timer = ReturnType<typeof setTimeout>;

/**
 * Starts watching an attempt. The cap and the start deadline run from now; the idle deadline from the moment `streaming()` is called,
 * and again from every `activity()`. The author's signal wins over every deadline: when both happen, the call is cancelled, never timed out.
 */
export function startClock(parent: AbortSignal | undefined, deadlines: AttemptDeadlines): DeadlineClock {
  const controller = new AbortController();
  let expired: ExpiredDeadline | undefined;
  let over = false;
  let watching = false;
  /** Why the attempt was interrupted, once it was: what the waits that are open, and the ones that begin later, are rejected with. */
  let interruption: { reason: unknown } | undefined;
  /**
   * The waits that are open (`guard`): each one is its own promise, and leaves this set when its own promise settles, so that a stream of a hundred thousand reads leaves nothing
   * behind (racing every read against one promise that lives as long as the call would keep a reaction on it for each read until the call is over).
   */
  const waits = new Set<(reason: unknown) => void>();
  let capTimer: Timer | undefined;
  let startTimer: Timer | undefined;
  let idleTimer: Timer | undefined;

  const interrupt = (reason: unknown): void => {
    if (over || controller.signal.aborted) return;
    controller.abort(reason);
    interruption = { reason };
    for (const rejectWait of [...waits]) rejectWait(reason);
    waits.clear();
  };
  const expire = (phase: AiTimeoutPhase, ms: number) => (): void => {
    if (over || controller.signal.aborted) return;
    expired = { phase, ms };
    interrupt(new DOMException(`The request ran out of time (${phase}, ${ms} ms).`, "TimeoutError"));
  };
  const armIdle = (): void => {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = setTimeout(expire("idle", deadlines.idleMs), deadlines.idleMs);
  };
  const onAbort = (): void => interrupt(parent?.reason instanceof Error ? parent.reason : abortError());

  if (parent?.aborted) onAbort();
  else parent?.addEventListener("abort", onAbort, { once: true });
  if (!controller.signal.aborted) {
    // The cap first: when it is all the three have, the call ends as the total it is.
    capTimer = setTimeout(expire("total", deadlines.capMs), deadlines.capMs);
    startTimer = setTimeout(expire("start", deadlines.startMs), deadlines.startMs);
  }

  return {
    signal: controller.signal,
    guard: <T>(promise: Promise<T>): Promise<T> => new Promise<T>((resolve, rejectWait) => {
      if (interruption) {
        rejectWait(interruption.reason);
        return;
      }
      waits.add(rejectWait);
      promise.then(
        (value) => {
          waits.delete(rejectWait);
          resolve(value);
        },
        (error: unknown) => {
          waits.delete(rejectWait);
          rejectWait(error);
        },
      );
    }),
    streaming(): void {
      if (over || controller.signal.aborted) return;
      if (startTimer !== undefined) clearTimeout(startTimer);
      startTimer = undefined;
      watching = true;
      armIdle();
    },
    activity(): void {
      if (watching && !over && !controller.signal.aborted) armIdle();
    },
    expired: () => expired,
    interrupted: () => over || controller.signal.aborted,
    dispose(): void {
      over = true;
      for (const timer of [capTimer, startTimer, idleTimer]) if (timer !== undefined) clearTimeout(timer);
      capTimer = startTimer = idleTimer = undefined;
      parent?.removeEventListener("abort", onAbort);
      if (!controller.signal.aborted) controller.abort(abortError("The request is over."));
    },
  };
}
