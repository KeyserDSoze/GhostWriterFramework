import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles, TestingAutopilotSession } from "../dist/testing/index.js";

// The state says why a run paused by itself on a failure (`state.lastError.code`: `aiExhausted`, `persistenceFailed`), not only the `run-ended` event: a page opened after the run, or
// another device, reads it. The code is optional, read tolerantly, and a code that is not on the closed list is dropped.

// New exports are read from the namespace so that, before they exist, each test fails on its own.
const { AiProviderError, AutopilotSession, LAST_ERROR_CODES, normalizeAutopilotState, parseAutopilotState, summarizeAutopilotState } = engine;

const STATE = "autopilot/state.json";
const FAST = { readers: false, readersOnPlan: false, specialists: false };
const BRIEF = { idea: "x", targetChapters: 1, scenesPerChapter: 1, wordsPerScene: 300 };

function scripted(script, options = {}) {
  const base = createFakeAutopilotAi(options);
  return {
    calls: base.calls,
    async complete(request) {
      const seen = base.calls.filter((call) => call.label === request.label).length;
      const custom = script(request, seen);
      if (custom === undefined) return base.complete(request);
      base.calls.push(request);
      if (custom instanceof Error) throw custom;
      return custom;
    },
  };
}

const down = (message = "openai m: HTTP 503 — overloaded") => new AiProviderError(message, 503, true, { transient: true });
/** A failure that says the same words every time and does not depend on the moment. */
const crashed = () => new AiProviderError("openai m: HTTP 500 — the node crashed", 500, true);
const conceptFails = (times, error = () => down()) => scripted((request, seen) => (request.label === "autopilot:concept" && seen < times ? error(seen) : undefined));

function newSession(store, ai, extra = {}) {
  const events = [];
  const session = new TestingAutopilotSession({ bookId: "book", store, ai, host: "server", hostLabel: "test", retryDelayMs: 0, random: () => 0.5, ...extra });
  session.subscribe((event) => events.push(event));
  return { session, events };
}

const runEnded = (events) => events.filter((event) => event.type === "run-ended");
const insights = (events, code) => events.filter((event) => event.type === "insight" && event.code === code);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(condition, what, timeoutMs = 8_000) {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) assert.fail(`Timed out waiting for ${what}.`);
    await sleep(4);
  }
}

// ─── The state says why the run paused ───────────────────────────────────────

test("a failure the run did not pause on has no code, and a run that goes on clears the error with its code", async () => {
  // The run ends with the failure as it always did.
  const store = new MemoryBookStore(seedBookFiles({ chapters: 1 }));
  const { session } = newSession(store, conceptFails(Number.POSITIVE_INFINITY, () => crashed()));
  await session.start({ brief: BRIEF, options: FAST });
  await session.waitForIdle();
  const failed = parseAutopilotState(store.files.get(STATE));
  assert.equal(failed.status, "error");
  assert.match(failed.lastError.message, /node crashed/);
  assert.equal("code" in failed.lastError, false, "no code: nothing waited for the retries");
  assert.equal("code" in (await session.snapshot()).summary.lastError, false);
});

// ─── Read tolerantly ────────────────────────────────────────────────────────

test("the code of the last error is read tolerantly: the codes that end or pause a run are kept, anything else is dropped, never made up", () => {
  assert.deepEqual([...LAST_ERROR_CODES], ["aiExhausted", "persistenceFailed"]);
  const read = (code) => normalizeAutopilotState({ lastError: { message: "boom", at: "2026-01-01T00:00:00.000Z", code } }).lastError;
  assert.equal(read("longRetryOff").code, undefined, "the codes of the deleted «Retry later» are no codes any more");
  assert.equal(read("aiExhausted").code, "aiExhausted");
  assert.equal(read("persistenceFailed").code, "persistenceFailed");
  assert.equal(read(" aiExhausted ").code, undefined, "exactly as written: a code is not a word the author typed");
  for (const odd of ["takenOver", "someNewCode", "", 7, null, true, ["aiExhausted"], { code: "aiExhausted" }]) {
    assert.equal("code" in read(odd), false, `not a code: ${JSON.stringify(odd)}`);
    assert.equal(read(odd).message, "boom", "and the rest of the error is read as always");
  }
  // A file from before the code: an error with no code, as it always was.
  assert.deepEqual(normalizeAutopilotState({ lastError: { message: "boom", at: "2026-01-01T00:00:00.000Z", task: "concept" } }).lastError, { message: "boom", at: "2026-01-01T00:00:00.000Z", task: "concept" });
  // The code says nothing without an error: no message, no last error.
  assert.equal(normalizeAutopilotState({ lastError: { code: "aiExhausted" } }).lastError, null);
  // It keeps company with the kind and the detail the error already had, and the summary says all of them.
  const full = normalizeAutopilotState({ lastError: { message: "m", at: "2026-01-01T00:00:00.000Z", errorKind: "rate_limit", errorDetail: { status: 429 }, code: "aiExhausted", activityId: "act_1" } });
  assert.deepEqual([full.lastError.errorKind, full.lastError.code, full.lastError.activityId], ["rate_limit", "aiExhausted", "act_1"]);
  const summary = summarizeAutopilotState(full).lastError;
  assert.deepEqual([summary.kind, summary.detail, summary.code], ["rate_limit", { status: 429 }, "aiExhausted"]);
});

// ─── The type of the option ─────────────────────────────────────────────────

const declarations = fileURLToPath(new URL("../dist/index.d.ts", import.meta.url));

/** The problems TypeScript finds in `code`, written as a module that imports from the engine as a package does. */
function problemsOf(code) {
  const file = path.join(path.dirname(declarations), "..", "test", "type-check-input.ts");
  const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, strict: true, skipLibCheck: true, noEmit: true, types: [] };
  const host = ts.createCompilerHost(options);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (name) => name === file || fileExists.call(host, name);
  host.readFile = (name) => (name === file ? code : readFile.call(host, name));
  host.getSourceFile = (name, languageVersion, ...rest) => (name === file ? ts.createSourceFile(name, code, languageVersion, true, ts.ScriptKind.TS) : getSourceFile.call(host, name, languageVersion, ...rest));
  const program = ts.createProgram([file], { ...options, paths: { "narrarium-engine": [declarations] }, baseUrl: "/" }, host);
  return ts.getPreEmitDiagnostics(program).filter((diagnostic) => diagnostic.file?.fileName === file).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
}

