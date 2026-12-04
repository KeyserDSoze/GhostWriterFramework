import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFetchAi, pickAiRuntimeConfig } from "narrarium-engine";
import { classifyConfirmationRouted, completeTextRouted, completeToolRouted } from "@/assistant/router";
import { assertProvidersClean, failReply, hang, textReply, toolReply } from "./helpers/fakeProvider";
import { chatModel, compatible, SCHEMA } from "./helpers/aiFixtures";
import { MESSAGES, after, drip, entries, failAfter, goesSilent, hostsOf, provide, resetStores, routeOf as routeWithRetries, DEFAULT_SETTINGS } from "./helpers/copilotHarness";

/**
 * The route of these tests asks each candidate once: the deadlines of one request are the subject here; how a candidate is asked again after a timeout (the retry policy of the
 * AI settings) is copilotRetryPolicy.test.ts's.
 */
const routeOf: typeof routeWithRetries = (capability, fixtures, extra = {}) => routeWithRetries(capability, fixtures, { aiRetryPolicy: { retries: 0 }, ...extra });

/** What a reply of `pieces` pieces of text says, as the fake sends it. */
const spoken = (pieces: number) => Array.from({ length: pieces }, (_, index) => `piece ${index + 1}. `).join("");

/** Follows a promise without awaiting it: a rejection that comes while the clock is being moved is not an unhandled one. */
const outcome = <T>(promise: Promise<T>) => promise.then((value) => ({ value, error: undefined as any }), (error: unknown) => ({ value: undefined as T | undefined, error: error as any }));

beforeEach(() => {
  resetStores();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  assertProvidersClean();
});

describe("the owner's case: a slow 30B model behind a tunnel, with a provider timeout of 6 s", () => {
  const llm = () => compatible("llm", [chatModel("muse-glimmer-30b")], { name: "LlmProxy", startMs: 6_000 });

  it("answers in prose that streams for 90 s: the provider timeout is how long the provider has to begin answering, not how long the reply may take", async () => {
    const fixture = llm();
    const fake = provide([fixture], (call) => drip({ signal: call.signal, pieces: 30, everyMs: 3_000 }));
    const seen: string[] = [];
    const run = outcome(completeTextRouted(routeOf("copilot", [fixture]), MESSAGES, "copilot", { accountScope: null, onText: (text) => seen.push(text) }));

    await vi.advanceTimersByTimeAsync(91_000);
    const { value, error } = await run;

    expect(error).toBeUndefined();
    expect(value).toBe(spoken(30));
    expect(seen[seen.length - 1]).toBe(spoken(30));
    expect(seen.length, "the text came as it was written").toBeGreaterThan(20);
    expect(fake.calls).toHaveLength(1);
    expect(entries()[0]).toMatchObject({ status: "done", timeouts: { startMs: 30_000, idleMs: 600_000, capMs: 14_400_000 } });
  });

  it("streams the reply of a request that has no listener of its text, so that no silence is left for a tunnel to cut", async () => {
    const fixture = llm();
    const fake = provide([fixture], (call) => (call.body.stream ? drip({ signal: call.signal, pieces: 30, everyMs: 3_000 }) : after(90_000, () => textReply(spoken(30)), call.signal)));
    const run = outcome(completeTextRouted(routeOf("copilot", [fixture]), MESSAGES, "copilot", { accountScope: null }));

    await vi.advanceTimersByTimeAsync(91_000);
    const { value, error } = await run;

    expect(error).toBeUndefined();
    expect(value).toBe(spoken(30));
    expect(fake.calls[0].body).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });

  it("answers in a forced function call that streams its arguments for 90 s", async () => {
    const fixture = llm();
    const fake = provide([fixture], (call) => (call.body.stream
      ? drip({ signal: call.signal, pieces: 30, everyMs: 3_000, as: "call", args: "{\"ok\":true}" })
      : after(90_000, () => toolReply({ ok: true }), call.signal)));
    const run = outcome(completeToolRouted<{ ok: boolean }>(routeOf("copilot", [fixture]), MESSAGES, "copilot", SCHEMA, { accountScope: null }));

    await vi.advanceTimersByTimeAsync(91_000);
    const { value, error } = await run;

    expect(error).toBeUndefined();
    expect(value?.output).toEqual({ ok: true });
    expect(fake.calls[0].body).toMatchObject({ stream: true, tool_choice: "required" });
    expect(entries()[0]).toMatchObject({ status: "done", structured: true, tools: true, stream: true, streamed: true, toolCalled: true });
  });

  it("classifies a confirmation from a model that takes 90 s to say yes", async () => {
    const fixture = llm();
    provide([fixture], (call) => (call.body.stream
      ? drip({ signal: call.signal, pieces: 30, everyMs: 3_000, as: "call", name: "confirm", args: "{\"decision\":\"yes\"}" })
      : after(90_000, () => toolReply({ decision: "yes" }), call.signal)));
    const run = outcome(classifyConfirmationRouted(routeOf("simple-tasks", [fixture]), "yes, go on", undefined, null));

    await vi.advanceTimersByTimeAsync(91_000);
    expect((await run).value).toBe("yes");
  });

  it("is still a provider that has not begun to answer after 6 s: nothing stops the call then, the 30 s minimum does, and the message says so", async () => {
    const fixture = llm();
    provide([fixture], (call) => after(1_000_000, () => textReply("late"), call.signal));
    const run = outcome(completeTextRouted(routeOf("copilot", [fixture]), MESSAGES, "copilot", { accountScope: null }));
    let settled = false;
    void run.then(() => { settled = true; });

    await vi.advanceTimersByTimeAsync(6_000);
    expect(settled, "6 s is not the deadline").toBe(false);
    await vi.advanceTimersByTimeAsync(24_000);
    const { error } = await run;

    expect(error.message).toContain("did not start answering within 30 s (the start timeout of the AI Router");
    expect(entries()[0]).toMatchObject({ status: "error", failureKind: "timeout", timeoutPhase: "start", timeoutMs: 30_000 });
  });
});

describe("a reply that keeps arriving is never cut, and a silence is", () => {
  it("does not stop a reply that lasts 150 s, longer than the 60 s the Copilot used to give a whole request, because bytes go on arriving", async () => {
    const fixture = compatible("a", [chatModel("model-a")]);
    provide([fixture], (call) => drip({ signal: call.signal, pieces: 15, everyMs: 10_000 }));
    const run = outcome(completeTextRouted(routeOf("copilot", [fixture]), MESSAGES, "copilot", { accountScope: null }));

    await vi.advanceTimersByTimeAsync(151_000);

    expect((await run).value).toBe(spoken(15));
  });

  it("does not stop a structured reply that lasts 150 s either", async () => {
    const fixture = compatible("a", [chatModel("model-a")]);
    provide([fixture], (call) => drip({ signal: call.signal, pieces: 15, everyMs: 10_000, as: "call", args: "{\"ok\":true}" }));
    const run = outcome(completeToolRouted<{ ok: boolean }>(routeOf("copilot", [fixture]), MESSAGES, "copilot", SCHEMA, { accountScope: null }));

    await vi.advanceTimersByTimeAsync(151_000);

    expect((await run).value?.output).toEqual({ ok: true });
  });

  it("stops a model that goes silent while it answers after the idle timeout of its integration, and says which deadline ran out and where it is changed", async () => {
    const fixture = compatible("llm", [chatModel("muse-glimmer-30b")], { name: "LlmProxy", idleMs: 30_000 });
    const fake = provide([fixture], (call) => goesSilent(call.signal));
    const run = outcome(completeTextRouted(routeOf("copilot", [fixture]), MESSAGES, "copilot", { accountScope: null }));

    await vi.advanceTimersByTimeAsync(29_000);
    expect(fake.calls[0].signal?.aborted, "29 s of silence is not enough").toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    const { error } = await run;

    expect(error.message).toContain("sent nothing for 30 s while answering (the idle timeout of the AI Router");
    expect(fake.calls[0].signal?.aborted, "and the request in flight was let go").toBe(true);
    expect(entries()[0]).toMatchObject({ status: "error", failureKind: "timeout", timeoutPhase: "idle", timeoutMs: 30_000 });
  });

  it("gives the same silence to a structured reply, and the next candidate is then tried", async () => {
    const a = compatible("a", [chatModel("model-a")], { idleMs: 30_000 });
    const b = compatible("b", [chatModel("model-b")]);
    const fake = provide([a, b], (call) => (call.url.includes("a.example.test") ? goesSilent(call.signal, "{\"ok\":") : toolReply({ ok: true })));
    const run = outcome(completeToolRouted<{ ok: boolean }>(routeOf("copilot", [a, b]), MESSAGES, "copilot", SCHEMA, { accountScope: null }));

    await vi.advanceTimersByTimeAsync(30_000);
    const { value } = await run;

    expect(value?.output).toEqual({ ok: true });
    expect(hostsOf(fake)).toEqual(["a", "b"]);
    expect(entries().map((entry) => [entry.routeCandidateIndex, entry.status, entry.timeoutPhase])).toEqual([[1, "done", undefined], [0, "error", "idle"]]);
  });

  it("uses the provider timeout of the integration as the time the provider has to begin answering, and the default (10 minutes) when it has none", async () => {
    const own = compatible("a", [chatModel("model-a")], { name: "Own", startMs: 45_000 });
    provide([own], (call) => hang(call.signal));
    const first = outcome(completeTextRouted(routeOf("copilot", [own]), MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(45_000);
    expect((await first).error.message).toContain("did not start answering within 45 s (the start timeout of the AI Router");

    const plain = compatible("b", [chatModel("model-b")], { name: "Plain" });
    provide([plain], (call) => hang(call.signal));
    const second = outcome(completeTextRouted(routeOf("copilot", [plain]), MESSAGES, "copilot", { accountScope: null }));
    await vi.advanceTimersByTimeAsync(599_000);
    expect(entries()[0].status, "nothing stopped it at 60 s, or at 599 s").toBe("pending");
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await second).error.message).toContain("did not start answering within 600 s (the start timeout of the AI Router, at its default");
  });
});

describe("the author's Stop wins over everything", () => {
  it("cancels a reply that is streaming, lets the request go, does not try the fallback, and is a cancel and not a timeout", async () => {
    const a = compatible("a", [chatModel("model-a")]);
    const b = compatible("b", [chatModel("model-b")]);
    const fake = provide([a, b], (call) => drip({ signal: call.signal, pieces: 30, everyMs: 3_000 }));
    const controller = new AbortController();
    const run = outcome(completeTextRouted(routeOf("copilot", [a, b]), MESSAGES, "copilot", { accountScope: null, signal: controller.signal }));

    await vi.advanceTimersByTimeAsync(10_000);
    controller.abort(new DOMException("Stopped by the author.", "AbortError"));
    const { error } = await run;
    // The call is over the moment the author stops it; the panel closes the entry of the attempt a few steps later.
    await vi.advanceTimersByTimeAsync(0);

    expect(error.name).toBe("AbortError");
    expect(hostsOf(fake)).toEqual(["a"]);
    expect(fake.calls[0].signal?.aborted).toBe(true);
    expect(entries()[0]).toMatchObject({ status: "error", failureKind: "cancelled" });
    expect(entries()[0].timeoutPhase).toBeUndefined();
  });

  it("is a cancel even when a deadline runs out at the very same moment", async () => {
    const fixture = compatible("a", [chatModel("model-a")], { idleMs: 30_000 });
    provide([fixture], (call) => goesSilent(call.signal));
    const controller = new AbortController();
    const run = outcome(completeToolRouted(routeOf("copilot", [fixture]), MESSAGES, "copilot", SCHEMA, { accountScope: null, signal: controller.signal }));

    await vi.advanceTimersByTimeAsync(29_999);
    controller.abort(new DOMException("Stopped by the author.", "AbortError"));
    await vi.advanceTimersByTimeAsync(1);

    expect((await run).error.name).toBe("AbortError");
    expect(entries()[0]).toMatchObject({ failureKind: "cancelled" });
  });

  it("settles at once when the author stops a call whose provider ignores the abort of its request: nothing holds the author", async () => {
    const a = compatible("a", [chatModel("model-a")]);
    const fake = provide([a], () => new Promise<Response>(() => undefined));
    const controller = new AbortController();
    const run = outcome(completeToolRouted(routeOf("copilot", [a]), MESSAGES, "copilot", SCHEMA, { accountScope: null, signal: controller.signal }));

    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort(new DOMException("Stopped by the author.", "AbortError"));
    const { error } = await run;

    expect(error.name).toBe("AbortError");
    expect(fake.calls).toHaveLength(1);
  });


  it("stops a structured call and a confirmation that wait for a provider, without a fallback", async () => {
    const a = compatible("a", [chatModel("model-a")]);
    const b = compatible("b", [chatModel("model-b")]);
    const fake = provide([a, b], (call) => hang(call.signal));
    const settings = routeOf("copilot", [a, b], { taskRouting: { copilot: { primary: { integrationId: "a", model: "model-a" }, fallbacks: [{ integrationId: "b", model: "model-b" }] }, "simple-tasks": { primary: { integrationId: "a", model: "model-a" }, fallbacks: [{ integrationId: "b", model: "model-b" }] } } });
    const tool = new AbortController();
    const first = outcome(completeToolRouted(settings, MESSAGES, "copilot", SCHEMA, { accountScope: null, signal: tool.signal }));
    await vi.advanceTimersByTimeAsync(5_000);
    tool.abort(new DOMException("Stopped.", "AbortError"));
    expect((await first).error.name).toBe("AbortError");

    const confirm = new AbortController();
    const second = outcome(classifyConfirmationRouted(settings, "yes", confirm.signal, null));
    await vi.advanceTimersByTimeAsync(5_000);
    confirm.abort(new DOMException("Stopped.", "AbortError"));
    expect((await second).error.name, "a confirmation that is stopped is not turned into «unclear»").toBe("AbortError");
    expect(hostsOf(fake)).toEqual(["a", "a"]);
  });
});

