import { RepositoryError } from "@/repository/repositoryError";

/**
 * The `fetch` that a recovery of the repository uses for every request to GitHub (the Octokit client and the blob downloads): each request has its own
 * deadline, a bounded number of tries with a growing pause, and an honest wait when GitHub asks to slow down (it reads `Retry-After` and
 * `X-RateLimit-Reset`). It never waits for ever and it tells what it does through the observer, so the person can read what the operation waits for.
 */

export const REQUEST_TIMEOUT_MS = 30_000;
export const MAX_ATTEMPTS = 4;
/** A pause GitHub asks for that is longer than this is not waited for: the operation stops and says when GitHub allows it again. */
export const MAX_RATE_LIMIT_WAIT_MS = 120_000;
const BASE_DELAY_MS = 1_000;
const RETRYABLE_STATUS = new Set([408, 500, 502, 503, 504]);

export type TransportOutcome = "ok" | "http-error" | "timeout" | "network" | "aborted" | "rate-limit";

export interface TransportRequestRecord {
  at: number;
  method: string;
  path: string;
  attempt: number;
  outcome: TransportOutcome;
  status?: number;
  ms: number;
  /** For a limit: when GitHub allows requests again. */
  resetAt?: number;
}

export interface TransportWait {
  kind: "retry" | "rate-limit";
  until: number;
  attempt: number;
  maxAttempts: number;
  status?: number;
  path: string;
}

export interface TransportObserver {
  /** A request ended (well or not); every try is a record. */
  request(record: TransportRequestRecord): void;
  /** The transport pauses before trying again (`wait`), or no longer pauses (`null`). */
  waiting(wait: TransportWait | null): void;
  /** Something came from GitHub: the operation is alive. */
  alive(): void;
}

export interface ResilientFetchOptions {
  /** The operation's own signal: aborting it stops the request and any pause. */
  signal?: AbortSignal;
  observer?: TransportObserver;
  perRequestMs?: number;
  maxAttempts?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Where the clock of the pauses lives; tests give theirs. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const onAbort = () => { clearTimeout(timer); reject(signal!.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function pathOf(input: RequestInfo | URL): string {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try { return new URL(raw).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, ""); } catch { return raw.slice(0, 120); }
}

/** How long GitHub asks to wait, from the answer (`Retry-After` seconds, or `X-RateLimit-Reset` as a time), or `null` when it is not a limit. */
export async function rateLimitWait(response: Response, now: number): Promise<{ waitMs: number; reset?: number } | null> {
  const retryAfter = response.headers.get("retry-after");
  const remaining = response.headers.get("x-ratelimit-remaining");
  const resetHeader = response.headers.get("x-ratelimit-reset");
  let limited = response.status === 429 || (response.status === 403 && remaining === "0");
  if (!limited && response.status === 403) {
    const text = await response.clone().text().catch(() => "");
    limited = /secondary rate limit|abuse detection|rate limit/i.test(text.slice(0, 500));
  }
  if (!limited) return null;
  const seconds = retryAfter && /^\d{1,9}$/.test(retryAfter) ? Number(retryAfter) : null;
  const reset = resetHeader && /^\d{1,12}$/.test(resetHeader) ? Number(resetHeader) * 1000 : undefined;
  if (seconds !== null) return { waitMs: seconds * 1000, reset: now + seconds * 1000 };
  if (reset !== undefined) return { waitMs: Math.max(1_000, reset - now + 1_000), reset };
  return { waitMs: 60_000 };
}

/** Watches the body of an answer: when no byte arrives for `idleMs` the request is aborted with a timeout. */
function guardBody(response: Response, idle: () => void, clear: () => void, translate: (error: unknown) => unknown): Response {
  if (!response.body) { clear(); return response; }
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) { clear(); controller.close(); return; }
        idle();
        controller.enqueue(value);
      } catch (error) {
        clear();
        controller.error(translate(error));
      }
    },
    cancel(reason) { clear(); return reader.cancel(reason); },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

export function createResilientFetch(options: ResilientFetchOptions = {}): typeof fetch {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? abortableSleep;
  const random = options.random ?? Math.random;
  const timeoutMs = options.perRequestMs ?? REQUEST_TIMEOUT_MS;
  const maxAttempts = options.maxAttempts ?? MAX_ATTEMPTS;
  const observer = options.observer;

  return async (input, init) => {
    const path = pathOf(input);
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    for (let attempt = 1; ; attempt += 1) {
      const outer = [options.signal, init?.signal ?? undefined].filter((signal): signal is AbortSignal => Boolean(signal));
      outer.forEach((signal) => signal.throwIfAborted());
      const controller = new AbortController();
      const forward = () => controller.abort(outer.find((signal) => signal.aborted)?.reason);
      outer.forEach((signal) => signal.addEventListener("abort", forward, { once: true }));
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { timedOut = true; controller.abort(new DOMException("The request timed out.", "TimeoutError")); }, timeoutMs);
      };
      const clear = () => { clearTimeout(timer); outer.forEach((signal) => signal.removeEventListener("abort", forward)); };
      const startedAt = now();
      const record = (outcome: TransportOutcome, status?: number, resetAt?: number) => observer?.request({ at: startedAt, method, path, attempt, outcome, status, ms: Math.max(0, now() - startedAt), ...(resetAt !== undefined ? { resetAt } : {}) });
      let response: Response | undefined;
      let failure: "timeout" | "network" | undefined;
      arm();
      try {
        response = await fetchImpl(input, { ...init, signal: controller.signal });
      } catch (error) {
        clear();
        if (outer.some((signal) => signal.aborted)) { record("aborted"); throw outer.find((signal) => signal.aborted)!.reason; }
        failure = timedOut ? "timeout" : "network";
        record(failure);
        if (attempt >= maxAttempts) {
          throw new RepositoryError(failure === "timeout" ? "REPOSITORY_TIMEOUT" : "REPOSITORY_NETWORK", failure === "timeout" ? "timeout" : "network", method === "GET" ? "read" : "update", undefined, { cause: error });
        }
      }
      if (response) {
        observer?.alive();
        const limit = await rateLimitWait(response, now());
        if (limit) {
          clear();
          record("rate-limit", response.status, limit.reset ?? now() + limit.waitMs);
          if (limit.waitMs > MAX_RATE_LIMIT_WAIT_MS || attempt >= maxAttempts) return response;
          const until = now() + limit.waitMs;
          observer?.waiting({ kind: "rate-limit", until, attempt, maxAttempts, status: response.status, path });
          try { await sleep(limit.waitMs, options.signal); } finally { observer?.waiting(null); }
          continue;
        }
        if (RETRYABLE_STATUS.has(response.status) && attempt < maxAttempts) {
          clear();
          record("http-error", response.status);
          const delay = Math.round(BASE_DELAY_MS * 2 ** (attempt - 1) * (0.75 + random() * 0.5));
          observer?.waiting({ kind: "retry", until: now() + delay, attempt, maxAttempts, status: response.status, path });
          try { await sleep(delay, options.signal); } finally { observer?.waiting(null); }
          continue;
        }
        record(response.ok ? "ok" : "http-error", response.status);
        arm();
        return guardBody(response, () => { arm(); observer?.alive(); }, clear, (error) => {
          if (outer.some((signal) => signal.aborted)) return outer.find((signal) => signal.aborted)!.reason;
          if (timedOut) return new RepositoryError("REPOSITORY_TIMEOUT", "timeout", "read", undefined, { cause: error });
          return new RepositoryError("REPOSITORY_NETWORK", "network", "read", undefined, { cause: error });
        });
      }
      const delay = Math.round(BASE_DELAY_MS * 2 ** (attempt - 1) * (0.75 + random() * 0.5));
      observer?.waiting({ kind: "retry", until: now() + delay, attempt, maxAttempts, path });
      try { await sleep(delay, options.signal); } finally { observer?.waiting(null); }
    }
  };
}
