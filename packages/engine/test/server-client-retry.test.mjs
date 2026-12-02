import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// New exports are read from the namespace so that, before they exist, each test fails on its own.
const { NarrariumServerClient } = engine;

// ─── «Retry later» and «Retry now» through the client of the personal server ───────────────────────────────────────────────

const BASE = "http://127.0.0.1:24242";

/** A personal server that announces no feature, answers every other request with `answer(request)`, and remembers each one. */
function fakeServer(answer = () => Response.json(snapshot())) {
  const log = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const request = { method: init.method ?? "GET", path: url.pathname, body: init.body === undefined ? undefined : JSON.parse(init.body), contentType: init.headers?.["content-type"] };
    log.push(request);
    if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.9", engineVersion: "0.1.9", serverId: "s", label: "Test", git: true, features: [], publicKey: "k", fingerprint: "f", supervised: false });
    return answer(request);
  };
  return { fetch, log };
}

const client = (server) => new NarrariumServerClient({ baseUrl: BASE, token: "nrs_me", fetch: server.fetch });
const snapshot = (extra = {}) => ({ bookId: "my-book", state: { status: "running" }, summary: { status: "running" }, activities: [], live: null, running: true, host: "server", ...extra });
const POLICY = { everyMinutes: 15, cycles: 3 };

test("retryNow posts to …/autopilot/retry-now with no body and answers the snapshot with `skipped`", async () => {
  const server = fakeServer(() => Response.json({ ...snapshot(), skipped: true }));
  const answer = await client(server).retryNow("my book");
  assert.equal(answer.skipped, true);
  assert.equal(answer.bookId, "my-book");
  assert.deepEqual(server.log.map((request) => [request.method, request.path, request.body]), [["POST", "/api/v1/books/my%20book/autopilot/retry-now", undefined]]);
});

test("longRetry goes to the server as it was given, null included, and nothing is asked before it", async () => {
  const calls = [
    [(api) => api.updateAutopilotOptions("b", { longRetry: POLICY }), "PUT", "/api/v1/books/b/autopilot/options", { longRetry: POLICY }],
    [(api) => api.updateOptions("b", { longRetry: null }), "PUT", "/api/v1/books/b/autopilot/options", { longRetry: null }],
    [(api) => api.configureAutopilot("b", { options: { longRetry: POLICY } }), "POST", "/api/v1/books/b/autopilot/configure", { options: { longRetry: POLICY } }],
    [(api) => api.startAutopilot("b", { options: { pauseAfterEachChapter: false, longRetry: { everyMinutes: 60, cycles: "unlimited" } } }), "POST", "/api/v1/books/b/autopilot/start", { options: { pauseAfterEachChapter: false, longRetry: { everyMinutes: 60, cycles: "unlimited" } } }],
  ];
  for (const [call, method, path, body] of calls) {
    const server = fakeServer();
    await call(client(server));
    assert.deepEqual(server.log.map((request) => [request.method, request.path, request.body, request.contentType]), [[method, path, body, "application/json"]]);
  }
});
