import assert from "node:assert/strict";
import test from "node:test";
import { executeMediaFallback } from "../src/assistant/mediaFallback.ts";

const ai = (model) => ({ integration: { id: model }, model });
const browser = { browser: true };

test("runs AI fallbacks in configured order", async () => {
  const calls = [];
  const result = await executeMediaFallback({ candidates: [ai("one"), ai("two")], runAi: async (candidate) => { calls.push(candidate.model); if (candidate.model === "one") throw new Error("failed"); return "ok"; } });
  assert.equal(result, "ok");
  assert.deepEqual(calls, ["one", "two"]);
});

test("uses browser only where explicitly configured, including as primary", async () => {
  let browserCalls = 0;
  const fallback = await executeMediaFallback({ candidates: [ai("one"), browser], runAi: async () => { throw new Error("failed"); }, runBrowser: async () => { browserCalls += 1; return "browser"; } });
  const primary = await executeMediaFallback({ candidates: [browser, ai("one")], runAi: async () => "ai", runBrowser: async () => { browserCalls += 1; return "browser"; } });
  assert.equal(fallback, "browser");
  assert.equal(primary, "browser");
  assert.equal(browserCalls, 2);
  const afterBrowserFailure = await executeMediaFallback({ candidates: [browser, ai("two")], runAi: async () => "ai", runBrowser: async () => { throw new Error("browser failed"); } });
  assert.equal(afterBrowserFailure, "ai");
});

test("reports exhaustion without injecting browser", async () => {
  let browserCalls = 0;
  await assert.rejects(executeMediaFallback({ candidates: [ai("one")], runAi: async () => { throw new Error("exhausted"); }, runBrowser: async () => { browserCalls += 1; return "browser"; } }), /exhausted/);
  assert.equal(browserCalls, 0);
});

test("abort stops fallback", async () => {
  const controller = new AbortController();
  const calls = [];
  await assert.rejects(executeMediaFallback({ candidates: [ai("one"), ai("two"), browser], signal: controller.signal, runAi: async (candidate) => { calls.push(candidate.model); controller.abort(); throw new Error("failed"); }, runBrowser: async () => "browser" }), (error) => error instanceof Error && error.name === "AbortError");
  assert.deepEqual(calls, ["one"]);
  await assert.rejects(executeMediaFallback({ candidates: [ai("one"), ai("two")], runAi: async () => { throw new DOMException("stopped", "AbortError"); } }), (error) => error instanceof Error && error.name === "AbortError");
});

test("provider AbortError advances media fallback when the operation remains active", async () => {
  const calls = [];
  const result = await executeMediaFallback({ candidates: [ai("one"), ai("two")], runAi: async (candidate) => {
    calls.push(candidate.model);
    if (candidate.model === "one") throw new DOMException("provider aborted", "AbortError");
    return "ok";
  } });
  assert.equal(result, "ok");
  assert.deepEqual(calls, ["one", "two"]);
});

test("provider timeout aborts one media attempt and advances fallback", async () => {
  const candidates = [
    { integration: { id: "one", requestTimeoutMs: 5 }, model: "one" },
    { integration: { id: "two", requestTimeoutMs: 5 }, model: "two" },
  ];
  const calls = [];
  const result = await executeMediaFallback({ candidates, runAi: async (candidate, signal) => {
    calls.push(candidate.model);
    if (candidate.model === "two") return "ok";
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
  } });
  assert.equal(result, "ok");
  assert.deepEqual(calls, ["one", "two"]);
});

test("asks a candidate again through the retry it is given (the engine's policy), and the next candidate only when that gives up; a browser candidate is never retried", async () => {
  const calls = [];
  const retried = [];
  let failures = 1;
  const retry = async (ask, candidate) => {
    retried.push(candidate.model ?? "browser");
    try {
      return await ask();
    } catch {
      return ask();
    }
  };
  const value = await executeMediaFallback({
    candidates: [ai("one")],
    retry,
    runAi: async (candidate) => {
      calls.push(candidate.model);
      if (failures-- > 0) throw Object.assign(new Error("busy"), { status: 503 });
      return "second";
    },
  });
  assert.equal(value, "second");
  assert.deepEqual(calls, ["one", "one"]);
  assert.deepEqual(retried, ["one"]);

  const order = [];
  const fallback = await executeMediaFallback({
    candidates: [ai("one"), browser, ai("two")],
    retry: async (ask, candidate) => {
      order.push(`retry:${candidate.model}`);
      return ask();
    },
    runAi: async (candidate) => {
      order.push(candidate.model);
      if (candidate.model === "one") throw new Error("down");
      return "two";
    },
    runBrowser: async () => {
      order.push("browser");
      if (order.length > 0) throw new Error("no voice");
      return "browser";
    },
  });
  assert.equal(fallback, "two");
  assert.deepEqual(order, ["retry:one", "one", "browser", "retry:two", "two"]);
});
