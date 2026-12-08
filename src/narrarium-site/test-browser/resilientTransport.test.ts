import { expect, test, vi } from "vitest";
import { createResilientFetch, type TransportRequestRecord, type TransportWait } from "@/repository/resilientTransport";
import { RepositoryError } from "@/repository/repositoryError";

// The fetch of a recovery: a deadline per request, bounded tries with a growing pause, and an honest wait for GitHub's limits, all told to the observer.

const URL_BLOB = "https://api.github.com/repos/o/r/git/blobs/abc";
const ok = () => new Response("hello", { status: 200 });

function setup(responses: Array<() => Response | Promise<Response>>, options: { now?: () => number; perRequestMs?: number; signal?: AbortSignal } = {}) {
  const records: TransportRequestRecord[] = [];
  const waits: Array<TransportWait | null> = [];
  const sleeps: number[] = [];
  const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error("no more answers");
    const answer = next();
    if (init?.signal) {
      return new Promise<Response>((resolve, reject) => {
        init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
        Promise.resolve(answer).then(resolve, reject);
      });
    }
    return answer;
  });
  const fetcher = createResilientFetch({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    observer: { request: (record) => records.push(record), waiting: (wait) => waits.push(wait), alive: () => undefined },
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
    ...options,
  });
  return { fetcher, fetchImpl, records, waits, sleeps };
}

test("a request that works is made once and recorded", async () => {
  const { fetcher, fetchImpl, records } = setup([ok]);
  const response = await fetcher(URL_BLOB);
  expect(await response.text()).toBe("hello");
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(records).toMatchObject([{ method: "GET", path: "/git/blobs/abc", outcome: "ok", status: 200, attempt: 1 }]);
});

test("a 500 is tried again after a growing pause, and the pauses are told", async () => {
  const { fetcher, fetchImpl, waits, sleeps, records } = setup([() => new Response("", { status: 500 }), () => new Response("", { status: 502 }), ok]);
  const response = await fetcher(URL_BLOB);
  expect(response.status).toBe(200);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
  expect(sleeps).toEqual([1000, 2000]);
  expect(waits.filter(Boolean)).toMatchObject([{ kind: "retry", attempt: 1, status: 500 }, { kind: "retry", attempt: 2, status: 502 }]);
  expect(waits[waits.length - 1]).toBeNull();
  expect(records.map((record) => record.outcome)).toEqual(["http-error", "http-error", "ok"]);
});

test("a 500 that never goes away stops after the bounded tries and gives the last answer", async () => {
  const { fetcher, fetchImpl } = setup([500, 500, 500, 500].map((status) => () => new Response("", { status })));
  const response = await fetcher(URL_BLOB);
  expect(response.status).toBe(500);
  expect(fetchImpl).toHaveBeenCalledTimes(4);
});

test("a rate limit with Retry-After waits as long as GitHub asks and says it will resume", async () => {
  const now = 1_000_000;
  const { fetcher, waits, sleeps, records } = setup([() => new Response("{}", { status: 429, headers: { "retry-after": "30" } }), ok], { now: () => now });
  await fetcher(URL_BLOB);
  expect(sleeps).toEqual([30_000]);
  expect(waits[0]).toMatchObject({ kind: "rate-limit", until: now + 30_000, status: 429 });
  expect(records[0]).toMatchObject({ outcome: "rate-limit", resetAt: now + 30_000 });
});

test("a 403 with no requests left reads X-RateLimit-Reset", async () => {
  const now = 1_000_000;
  const reset = Math.floor((now + 20_000) / 1000);
  const { fetcher, sleeps } = setup([() => new Response("{}", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } }), ok], { now: () => now });
  await fetcher(URL_BLOB);
  expect(sleeps[0]).toBeGreaterThanOrEqual(1_000);
  expect(sleeps[0]).toBeLessThanOrEqual(22_000);
});

test("a secondary limit named in the body is a limit, not a refusal", async () => {
  const { fetcher, sleeps } = setup([() => new Response(JSON.stringify({ message: "You have exceeded a secondary rate limit." }), { status: 403, headers: { "retry-after": "5" } }), ok]);
  await fetcher(URL_BLOB);
  expect(sleeps).toEqual([5000]);
});

test("a limit that asks for longer than the bound is not waited for: the answer goes back with the time it resets", async () => {
  const now = 1_000_000;
  const { fetcher, sleeps, records } = setup([() => new Response("{}", { status: 429, headers: { "retry-after": "900" } })], { now: () => now });
  const response = await fetcher(URL_BLOB);
  expect(response.status).toBe(429);
  expect(sleeps).toEqual([]);
  expect(records[0].resetAt).toBe(now + 900_000);
});

test("a plain 403 (no limit) is not retried", async () => {
  const { fetcher, fetchImpl } = setup([() => new Response(JSON.stringify({ message: "Resource not accessible" }), { status: 403 })]);
  expect((await fetcher(URL_BLOB)).status).toBe(403);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test("a request that never answers times out, is tried again, and ends as a timeout error", async () => {
  vi.useFakeTimers();
  try {
    const hang = () => new Promise<Response>(() => undefined);
    const { fetcher, fetchImpl, records } = setup([hang, hang, hang, hang], { perRequestMs: 5_000 });
    const pending = fetcher(URL_BLOB).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5_000 * 4 + 100);
    const error = await pending;
    expect(error).toBeInstanceOf(RepositoryError);
    expect((error as RepositoryError).kind).toBe("timeout");
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(records.every((record) => record.outcome === "timeout")).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("a network error is tried again and then becomes a network error", async () => {
  const boom = () => { throw new TypeError("Failed to fetch"); };
  const { fetcher, fetchImpl } = setup([boom, boom, boom, boom]);
  await expect(fetcher(URL_BLOB)).rejects.toMatchObject({ kind: "network" });
  expect(fetchImpl).toHaveBeenCalledTimes(4);
});

test("the operation's signal stops a request and a pause at once", async () => {
  const controller = new AbortController();
  const hang = () => new Promise<Response>(() => undefined);
  const { fetcher } = setup([hang], { signal: controller.signal });
  const pending = fetcher(URL_BLOB).catch((error: unknown) => error);
  controller.abort(new DOMException("stopped", "AbortError"));
  expect(await pending).toMatchObject({ name: "AbortError" });
});
