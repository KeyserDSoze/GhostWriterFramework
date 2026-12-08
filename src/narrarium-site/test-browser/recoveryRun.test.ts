import { afterEach, expect, test, vi } from "vitest";
import { RECOVERY_STALL_MS, RecoveryCancelledError, RecoveryRun, RecoveryStepError, type RecoverySnapshot } from "@/repository/recoveryRun";
import { RepositoryError } from "@/repository/repositoryError";
import { isStalled } from "@/components/repository/recoveryText";

// The one state of a recovery: its steps with their numbers, the point of no return, the stop before it, the retry, the deadline, and how a failure is described.

afterEach(() => vi.useRealTimers());

function makeRun(kind: "github" | "local" | "combine" = "github", options: { deadlineMs?: number } = {}) {
  const published: RecoverySnapshot[] = [];
  const run = new RecoveryRun({ kind, publish: (snapshot) => published.push(snapshot), progressThrottleMs: 0, ...options });
  return { run, published };
}

const neverEnds = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

test("the steps go from pending to current to done, in the order of the kind, with their numbers", async () => {
  const { run } = makeRun();
  await run.execute(async (context) => {
    context.step("prepare");
    context.facts({ localFiles: 12, localBytes: 3000 });
    context.step("list", { remoteFiles: 412, remoteBytes: 36_000_000 });
    context.step("transfer");
    context.progress({ done: 123, total: 412, bytes: 18_000_000, totalBytes: 36_000_000, path: "chapters/001/a.md" });
    expect(run.snapshot().view.steps.map((step) => step.status)).toEqual(["done", "done", "current", "pending", "pending"]);
    expect(run.snapshot().view.steps[2]).toMatchObject({ done: 123, total: 412, bytes: 18_000_000 });
    context.step("replace");
    context.pointOfNoReturn();
    context.replaced();
    context.step("verify");
  });
  const { view } = run.snapshot();
  expect(view.state).toBe("succeeded");
  expect(view.steps.every((step) => step.status === "done")).toBe(true);
  expect(view.facts).toMatchObject({ localFiles: 12, remoteFiles: 412 });
  expect(view.pastPointOfNoReturn).toBe(true);
  expect(view.replaced).toBe(true);
});

test("a stop before the point of no return ends as cancelled and says nothing changed", async () => {
  const { run } = makeRun();
  const pending = run.execute(async (context) => { context.step("transfer"); await neverEnds(context.signal); }).catch((error: unknown) => error);
  await Promise.resolve();
  expect(run.cancellable).toBe(true);
  expect(run.cancel()).toBe(true);
  expect(await pending).toBeInstanceOf(RecoveryCancelledError);
  expect(run.snapshot().view).toMatchObject({ state: "cancelled", replaced: false });
  expect(run.snapshot().view.failure).toBeUndefined();
});

test("after the point of no return a stop is refused and the operation runs to its end", async () => {
  const { run } = makeRun();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const pending = run.execute(async (context) => { context.step("replace"); context.pointOfNoReturn(); await gate; });
  await Promise.resolve();
  expect(run.cancellable).toBe(false);
  expect(run.cancel()).toBe(false);
  expect(run.retryStep()).toBe(false);
  release();
  await pending;
  expect(run.snapshot().view.state).toBe("succeeded");
});

test("a retry of a stuck step starts the operation again and keeps what was downloaded", async () => {
  const { run } = makeRun();
  let attempts = 0;
  const seen: Array<Uint8Array | undefined> = [];
  const pending = run.execute(async (context) => {
    attempts += 1;
    seen.push(context.cacheGet("sha-1"));
    context.step("transfer");
    if (attempts === 1) {
      context.cachePut("sha-1", new Uint8Array([1, 2, 3]));
      await neverEnds(context.signal);
    }
    return "done";
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(run.retryStep()).toBe(true);
  expect(await pending).toBe("done");
  expect(attempts).toBe(2);
  expect(seen[0]).toBeUndefined();
  expect(seen[1]).toEqual(new Uint8Array([1, 2, 3]));
  expect(run.snapshot().view.retries).toBe(1);
});

test("a failure says which step, what request, the status, and that this device was not changed", async () => {
  const { run } = makeRun();
  const failure = new RepositoryError("REPOSITORY_SERVICE_UNAVAILABLE", "service-unavailable", "read", 500);
  await expect(run.execute(async (context) => {
    context.step("transfer");
    context.observer.request({ at: 1, method: "GET", path: "/git/blobs/sha60", attempt: 4, outcome: "http-error", status: 500, ms: 80 });
    throw failure;
  })).rejects.toBe(failure);
  const { view } = run.snapshot();
  expect(view.state).toBe("failed");
  expect(view.failure).toMatchObject({ code: "service-unavailable", stepId: "transfer", status: 500, path: "/git/blobs/sha60", safe: "unchanged" });
  expect(view.steps.find((step) => step.id === "transfer")?.status).toBe("failed");
  expect(view.failures).toBe(1);
  expect(run.technicalDetails("o/r#main")).toContain("GET /git/blobs/sha60");
});

test("a failure after the replacement says the previous version is in a safety copy", async () => {
  const { run } = makeRun();
  await expect(run.execute(async (context) => { context.step("replace"); context.pointOfNoReturn(); context.replaced(); context.step("verify"); throw new RecoveryStepError("verify", "mismatch"); })).rejects.toBeInstanceOf(RecoveryStepError);
  expect(run.snapshot().view.failure).toMatchObject({ code: "verify", stepId: "verify", safe: "safety-copy" });
});

test("a failure inside the replacement (the transaction is abandoned) still says this device was not changed", async () => {
  const { run } = makeRun();
  await expect(run.execute(async (context) => { context.step("replace"); context.pointOfNoReturn(); throw new Error("transaction aborted"); })).rejects.toThrow();
  expect(run.snapshot().view.failure?.safe).toBe("unchanged");
});

test("the deadline turns a wait with no end into an explicit failure", async () => {
  vi.useFakeTimers();
  const { run } = makeRun("github", { deadlineMs: 60_000 });
  const pending = run.execute(async (context) => { context.step("transfer"); await neverEnds(context.signal); }).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(60_001);
  expect(await pending).toBeInstanceOf(RecoveryStepError);
  expect(run.snapshot().view.failure).toMatchObject({ code: "deadline", stepId: "transfer", safe: "unchanged" });
});

test("an answer that is not a failure (a conflict found) ends the run as stopped, with the error going on", async () => {
  const { run } = makeRun("combine");
  const answer = new Error("conflict");
  await expect(run.execute(async (context) => { context.step("list"); throw answer; }, (error) => error === answer)).rejects.toBe(answer);
  expect(run.snapshot().view).toMatchObject({ state: "cancelled" });
  expect(run.snapshot().view.failure).toBeUndefined();
});

test("a pause that GitHub asked for is shown with its end and is not a stall; no progress for a long time is", async () => {
  const { run } = makeRun();
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  const pending = run.execute(async (context) => {
    context.step("transfer");
    context.observer.waiting({ kind: "rate-limit", until: Date.now() + 3 * RECOVERY_STALL_MS, attempt: 1, maxAttempts: 4, status: 429, path: "/git/blobs/x" });
    await gate;
  });
  await Promise.resolve();
  const { view } = run.snapshot();
  expect(view.wait).toMatchObject({ kind: "rate-limit", status: 429 });
  const later = view.lastProgressAt + RECOVERY_STALL_MS + 5_000;
  expect(isStalled(view, later)).toBe(false);
  expect(isStalled({ ...view, wait: null }, later)).toBe(true);
  expect(isStalled({ ...view, wait: null, pastPointOfNoReturn: true }, later)).toBe(false);
  resume();
  await pending;
});

test("the cache of downloaded files is bounded and never replaces a file", async () => {
  const { run } = makeRun();
  await run.execute(async (context) => {
    context.cachePut("a", new Uint8Array([1]));
    context.cachePut("a", new Uint8Array([9]));
    context.cachePut("huge", { byteLength: 500 * 1024 * 1024 } as Uint8Array);
    expect(context.cacheGet("a")).toEqual(new Uint8Array([1]));
    expect(context.cacheGet("huge")).toBeUndefined();
  });
});
