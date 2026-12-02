import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyConfirmationRouted, completeTextRouted, completeToolRouted } from "@/assistant/router";
import { listenToRetries, type RetryNotice } from "@/assistant/retryNotice";
import { assertProvidersClean, data, eventStream, failReply, hang, textReply, type ProviderCall } from "./helpers/fakeProvider";
import { chatModel, compatible, SCHEMA, settingsOf } from "./helpers/aiFixtures";
import { cutsAfter, cutsOff, DEFAULT_SETTINGS, entries, hostsOf, ledger, MESSAGES, provide, resetStores, routeOf, speak, speakCall, target } from "./helpers/copilotHarness";

// The Copilot asks again through the engine's client, with the one retry policy of the AI settings (mandate §16, D12): a failure of the moment is asked again of the SAME candidate,
// up to 3 times, 5 s apart, before the next candidate is; a refusal goes to the next candidate at once; a Stop ends a wait at once. The Copilot repeats nothing itself, so one call
// makes exactly the requests the policy says (B52, B53, B55, B56 through the Copilot). Requests are counted at the fake provider; the clock is the test's.

const WAIT = 5_000;
const outcome = <T>(promise: Promise<T>) => promise.then((value) => ({ value, error: undefined as any }), (error: unknown) => ({ value: undefined as T | undefined, error: error as any }));
const flaky = (failures: number, fail: () => Response | Promise<Response>, then: (call: ProviderCall) => Response | Promise<Response>) => {
  let count = 0;
  return (call: ProviderCall) => (++count <= failures ? fail() : then(call));
};
const overloaded = () => failReply(503, "The engine is overloaded");
const isA = (call: ProviderCall) => call.url.includes("a.example.test");

beforeEach(() => {
  resetStores();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  assertProvidersClean();
});

describe("B52: a failure of the moment is asked again of the same candidate, five seconds later, and the fallback is not asked when the retry answers", () => {
  it("asks a text again after five seconds when the provider answered 503, and gives the reply of the second attempt: the fallback is never asked", async () => {
    const a = compatible("a");
    const b = compatible("b");
    const fromA = flaky(1, overloaded, speak("A whole line."));
    const fake = provide([a, b], (call) => (isA(call) ? fromA(call) : speak("From b.")(call)));
    const attempts: number[] = [];

    const run = outcome(completeTextRouted(routeOf("copilot", [a, b]), MESSAGES, "copilot", { accountScope: null, onAttempt: (index) => attempts.push(index) }));
    await vi.advanceTimersByTimeAsync(WAIT - 1);
    expect(fake.calls, "not a moment sooner than five seconds").toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    const { value, error } = await run;

    expect(error).toBeUndefined();
    expect(value).toBe("A whole line.");
    expect(hostsOf(fake)).toEqual(["a", "a"]);
    expect(attempts, "it is one candidate that was asked twice").toEqual([0]);
  });

  it("asks a forced call again, and a confirmation too", async () => {
    const a = compatible("a");
    const settings = settingsOf([a], { taskRouting: { copilot: { primary: target(a), fallbacks: [] }, "simple-tasks": { primary: target(a), fallbacks: [] } } });
    const tool = provide([a], flaky(1, overloaded, speakCall({ ok: true })));
    const first = outcome(completeToolRouted<{ ok: boolean }>(settings, MESSAGES, "copilot", SCHEMA, { accountScope: null }));
    await vi.advanceTimersByTimeAsync(WAIT);
    expect((await first).value?.output).toEqual({ ok: true });
    expect(hostsOf(tool)).toEqual(["a", "a"]);

    const confirm = provide([a], flaky(1, overloaded, speakCall({ decision: "yes" }, undefined, "confirm")));
    const second = outcome(classifyConfirmationRouted(settings, "yes", undefined, null));
    await vi.advanceTimersByTimeAsync(WAIT);
    expect((await second).value).toBe("yes");
    expect(hostsOf(confirm)).toEqual(["a", "a"]);
  });
});

describe("B56: one call of the Copilot makes exactly the requests of the policy, never more", () => {
  it("a candidate that keeps failing is asked four times, five seconds apart, and then the next candidate at once: a, a, a, a, b", async () => {
    const a = compatible("a");
    const b = compatible("b");
    const times: Array<[string, number]> = [];
    const fake = provide([a, b], (call) => {
      times.push([new URL(call.url).hostname.replace(".example.test", ""), Date.now()]);
      return isA(call) ? overloaded() : speak("From b.")(call);
    });

    const run = outcome(completeTextRouted(routeOf("copilot", [a, b]), MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(3 * WAIT);
    const { value } = await run;

    expect(value).toBe("From b.");
    expect(hostsOf(fake)).toEqual(["a", "a", "a", "a", "b"]);
    expect(times.slice(1, 4).map(([, at], index) => at - times[index][1])).toEqual([WAIT, WAIT, WAIT]);
    expect(times[4][1], "b is asked the moment a has used its retries").toBe(times[3][1]);
  });

  it("two candidates that keep failing make (1 + 3) × 2 requests, and the error is the provider's, as it is", async () => {
    const a = compatible("a");
    const b = compatible("b");
    const fake = provide([a, b], () => overloaded());

    const run = outcome(completeToolRouted(routeOf("copilot", [a, b]), MESSAGES, "copilot", SCHEMA, { accountScope: null }));
    await vi.advanceTimersByTimeAsync(6 * WAIT);
    const { error } = await run;
    await vi.advanceTimersByTimeAsync(120_000);

    expect(hostsOf(fake)).toEqual(["a", "a", "a", "a", "b", "b", "b", "b"]);
    expect(error.message).toContain("HTTP 503");
    expect(error.message).toContain("The engine is overloaded");
  });

  it("records each request as an entry of its own in the panel of AI requests, and in the costs only what the provider billed, once", async () => {
    const a = compatible("a");
    const fake = provide([a], flaky(2, overloaded, speak("A whole line.")));

    const run = outcome(completeTextRouted(routeOf("copilot", [a]), MESSAGES, "copilot", { accountScope: null, label: "copilot:chat" }));
    await vi.advanceTimersByTimeAsync(2 * WAIT);
    await run;

    expect(fake.calls).toHaveLength(3);
    expect(entries().map((entry) => [entry.status, entry.label, entry.routeCandidateIndex, entry.usedFallback])).toEqual([
      ["done", "copilot:chat", 0, false],
      ["error", "copilot:chat", 0, false],
      ["error", "copilot:chat", 0, false],
    ]);
    expect(ledger()).toMatchObject({ inputTokens: 120, cachedTokens: 20, outputTokens: 30 });
  });

  it("tells the caller how the attempt that served it ended, once, and tells the chat before each wait: the attempt that comes, of four", async () => {
    const a = compatible("a");
    provide([a], flaky(2, overloaded, speak("A whole line.")));
    const finishes: string[] = [];
    const controller = new AbortController();
    const notices: RetryNotice[] = [];
    listenToRetries(controller.signal, (notice) => notices.push(notice));

    const run = outcome(completeTextRouted(routeOf("copilot", [a]), MESSAGES, "copilot", { accountScope: null, signal: controller.signal, onFinish: (report) => finishes.push(report.finishReason) }));
    await vi.advanceTimersByTimeAsync(2 * WAIT);
    await run;

    expect(finishes).toEqual(["stop"]);
    expect(notices).toEqual([{ attempt: 2, of: 4, waitMs: WAIT }, { attempt: 3, of: 4, waitMs: WAIT }]);
  });
});

describe("B53: the policy of the AI settings and of each integration", () => {
  it("with no retries in the AI settings the next candidate is asked at once", async () => {
    const a = compatible("a");
    const b = compatible("b");
    const fake = provide([a, b], (call) => (isA(call) ? overloaded() : speak("From b.")(call)));

    const run = outcome(completeTextRouted(routeOf("copilot", [a, b], { aiRetryPolicy: { retries: 0 } }), MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(0);

    expect((await run).value).toBe("From b.");
    expect(hostsOf(fake)).toEqual(["a", "b"]);
  });

  it("the fallback is asked with its own policy: one retry two seconds later, while the primary inherits none", async () => {
    const a = compatible("a");
    const b = compatible("b", [chatModel("model-b")], { retryPolicy: { retries: 1, waitMs: 2_000 } });
    const fromB = flaky(1, () => failReply(502, "Bad gateway"), speak("From b."));
    const fake = provide([a, b], (call) => (isA(call) ? overloaded() : fromB(call)));

    const run = outcome(completeTextRouted(routeOf("copilot", [a, b], { aiRetryPolicy: { retries: 0 } }), MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(hostsOf(fake)).toEqual(["a", "b"]);
    await vi.advanceTimersByTimeAsync(1);

    expect((await run).value).toBe("From b.");
    expect(hostsOf(fake)).toEqual(["a", "b", "b"]);
  });
});

describe("B55: what is not of the moment is never asked again, and a Stop ends a wait at once", () => {
  it.each([400, 401, 403, 404, 422])("is never asked again when the provider answers %s: the next candidate is asked at once", async (status) => {
    const a = compatible("a");
    const b = compatible("b");
    const fake = provide([a, b], (call) => (isA(call) ? failReply(status, "Refused") : speak("From b.")(call)));

    const run = outcome(completeTextRouted(routeOf("copilot", [a, b]), MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(0);

    expect((await run).value).toBe("From b.");
    expect(hostsOf(fake)).toEqual(["a", "b"]);
  });

  it("is never asked again when the reply was refused: empty, filtered, or text where the function was expected", async () => {
    const a = compatible("a");
    const settings = routeOf("copilot", [a]);
    const empty = provide([a], () => textReply("", null));
    await outcome(completeTextRouted(settings, MESSAGES, "copilot", { accountScope: null }));
    expect(empty.calls).toHaveLength(1);

    const filtered = provide([a], () => eventStream([data({ choices: [{ delta: { content: "I cannot" } }] }), data({ choices: [{ delta: {}, finish_reason: "content_filter" }] }), "data: [DONE]\n\n"]));
    await outcome(completeTextRouted(settings, MESSAGES, "copilot", { accountScope: null }));
    expect(filtered.calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(empty.calls).toHaveLength(1);
  });

  it("a Stop during the wait ends it at once: nothing more is sent, to this candidate or to the next", async () => {
    const a = compatible("a");
    const b = compatible("b");
    const fake = provide([a, b], () => overloaded());
    const controller = new AbortController();

    const run = outcome(completeTextRouted(routeOf("copilot", [a, b]), MESSAGES, "copilot", { accountScope: null, signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.calls).toHaveLength(1);
    controller.abort();
    const { error } = await run;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(error.name).toBe("AbortError");
    expect(fake.calls, "the wait ended, and nothing else was asked").toHaveLength(1);
  });
});

describe("B54: what the provider says about when to come back, and the routing time", () => {
  it("is waited for when it is longer than the policy's wait and the routing time allows it", async () => {
    const a = compatible("a");
    const fake = provide([a], flaky(1, () => failReply(429, "Rate limit reached", { "retry-after": "8" }), speak("A whole line.")));

    const run = outcome(completeTextRouted(routeOf("copilot", [a]), MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(7_999);
    expect(fake.calls, "the provider said eight seconds").toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);

    expect((await run).value).toBe("A whole line.");
    expect(fake.calls).toHaveLength(2);
  });

  it("is not waited for when it would end after the routing time: the next candidate is asked at once", async () => {
    const a = compatible("a");
    const b = compatible("b");
    const settings = routeOf("copilot", [a, b], { routingExecution: { ...DEFAULT_SETTINGS.routingExecution, maxTotalDurationMs: 60_000 } });
    const fake = provide([a, b], (call) => (isA(call) ? failReply(503, "Busy", { "retry-after": "120" }) : speak("From b.")(call)));

    const run = outcome(completeTextRouted(settings, MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(0);

    expect((await run).value).toBe("From b.");
    expect(hostsOf(fake)).toEqual(["a", "b"]);
  });

  it("no retry starts after the routing time: a slow failure leaves no time to ask again", async () => {
    const a = compatible("a", [chatModel("model-a")], { requestTimeoutMs: 30_000 });
    const settings = routeOf("copilot", [a], { routingExecution: { ...DEFAULT_SETTINGS.routingExecution, maxTotalDurationMs: 40_000 } });
    const fake = provide([a], (call) => hang(call.signal));

    const run = outcome(completeTextRouted(settings, MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fake.calls, "the first request ran for its own deadline").toHaveLength(1);
    await vi.advanceTimersByTimeAsync(WAIT);
    expect(fake.calls, "a retry five seconds later still fits the forty seconds").toHaveLength(2);
    await vi.advanceTimersByTimeAsync(10_000);
    const { error } = await run;
    await vi.advanceTimersByTimeAsync(60_000);

    expect(error.message).toMatch(/routing time|did not start answering/);
    expect(fake.calls, "the retry ran for the time that was left, and no third started").toHaveLength(2);
  });
});

describe("a reply that was already streaming when the connection was lost", () => {
  it("starts again from the beginning on the same candidate: the text so far is replaced, never added to", async () => {
    const a = compatible("a");
    let count = 0;
    const fake = provide([a], (call) => (++count === 1 ? cutsOff("Half a li") : speak("A whole line.")(call)));
    const seen: string[] = [];

    const run = outcome(completeTextRouted(routeOf("copilot", [a]), MESSAGES, "copilot", { accountScope: null, onText: (text) => seen.push(text) }));
    await vi.advanceTimersByTimeAsync(WAIT);
    const { value } = await run;

    expect(value).toBe("A whole line.");
    expect(fake.calls).toHaveLength(2);
    const half = seen.indexOf("Half a li");
    expect(half, "the first attempt's text was shown").toBeGreaterThanOrEqual(0);
    expect(seen[half + 1], "and taken away when the connection was lost, before the wait").toBe("");
    expect(seen[seen.length - 1]).toBe("A whole line.");
    expect(seen.filter((text) => text.includes("Half a li") && text.includes("whole")), "never one text made of both").toEqual([]);
  });

  it("starts again from the beginning when the arguments of a forced call were cut in the middle", async () => {
    const a = compatible("a");
    let count = 0;
    const fake = provide([a], (call) => (++count === 1
      ? cutsAfter(data({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "result", arguments: "{\"ok\":" } }] } }] }))
      : speakCall({ ok: true })(call)));

    const run = outcome(completeToolRouted<{ ok: boolean }>(routeOf("copilot", [a]), MESSAGES, "copilot", SCHEMA, { accountScope: null }));
    await vi.advanceTimersByTimeAsync(WAIT);

    expect((await run).value?.output).toEqual({ ok: true });
    expect(fake.calls).toHaveLength(2);
  });
});
