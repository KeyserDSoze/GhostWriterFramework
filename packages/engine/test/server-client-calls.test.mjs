import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The routes of the AI call records, as the engine's client speaks them: what each method sends, straight to the route, and what it gives back as it came.

/** A personal server that answers each call with `answers[method + " " + path]` (a value, or a function of the request); every request is remembered. */
function fakeServer(answers = {}) {
  const log = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const request = { method: init.method ?? "GET", path: url.pathname, search: url.search, body: init.body === undefined ? undefined : JSON.parse(init.body), authorization: init.headers?.authorization };
    log.push(request);
    if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverVersion: "0.1.15", engineVersion: "0.1.13", serverId: "s", label: "Test", git: true, features: [] });
    const answer = answers[`${request.method} ${request.path}`];
    const value = typeof answer === "function" ? answer(request) : answer;
    if (value?.httpStatus) return Response.json(value.body ?? {}, { status: value.httpStatus });
    return Response.json(value ?? {});
  };
  return { fetch, log };
}

const clientOf = (server) => new engine.NarrariumServerClient({ baseUrl: "http://127.0.0.1:24242", token: "nrs_me", fetch: server.fetch });

const HEADER = { bookId: "b", activityId: "activity_1", title: "Write chapter 1", kind: "write", chapter: 1, scene: null, status: "done", startedAt: "2026-11-23T10:00:00.000Z", endedAt: "2026-11-23T10:01:00.000Z", calls: 2, bytes: 1234, pinned: false };

test("the limits of the routes are what the server enforces, and the three fields are the three texts of a call", () => {
  assert.deepEqual([engine.SERVER_CALLS_PAGE_LIMIT, engine.SERVER_CALLS_MAX_PAGE_LIMIT, engine.SERVER_CALL_TEXT_MAX_BYTES], [20, 100, 256 * 1024]);
  assert.deepEqual([...engine.SERVER_CALL_FIELDS], ["system", "user", "response"]);
});

test("every call goes straight to its route: the server is never asked for its features first", async () => {
  const calls = [
    [(api) => api.listCalls("b"), "GET /api/v1/books/b/autopilot/calls"],
    [(api) => api.readCallTask("b", "activity_1"), "GET /api/v1/books/b/autopilot/calls/tasks/activity_1"],
    [(api) => api.readCallText("b", "activity_1-0001", { field: "system" }), "GET /api/v1/books/b/autopilot/calls/activity_1-0001/text"],
    [(api) => api.keepCallTask("b", "activity_1", true), "PUT /api/v1/books/b/autopilot/calls/tasks/activity_1/keep"],
    [(api) => api.deleteCalls("b"), "DELETE /api/v1/books/b/autopilot/calls"],
  ];
  for (const [call, route] of calls) {
    const server = fakeServer();
    await call(clientOf(server));
    assert.deepEqual(server.log.map((request) => `${request.method} ${request.path}`), [route]);
  }
});

test("listCalls sends the page it was given and gives back the page as the server made it", async () => {
  const page = { tasks: [HEADER], next: "2026-11-23T10:00:00.000Z|activity_1" };
  const server = fakeServer({ "GET /api/v1/books/b/autopilot/calls": page });
  const api = clientOf(server);
  assert.deepEqual(await api.listCalls("b"), page);
  assert.deepEqual(await api.listCalls("b", { before: "2026-11-23T10:00:00.000Z|activity_1", limit: 5 }), page);
  assert.deepEqual(server.log.map((request) => [request.method, request.search]), [["GET", ""], ["GET", `?before=${encodeURIComponent("2026-11-23T10:00:00.000Z|activity_1")}&limit=5`]]);
  assert.ok(server.log.every((request) => request.authorization === "Bearer nrs_me"));
});

test("readCallTask names the task in the address, and a book or a task with odd characters is encoded", async () => {
  const task = { header: HEADER, calls: [] };
  const server = fakeServer({ "GET /api/v1/books/my%20book/autopilot/calls/tasks/activity_1": task });
  assert.deepEqual(await clientOf(server).readCallTask("my book", "activity_1"), task);
  const missing = fakeServer({ "GET /api/v1/books/b/autopilot/calls/tasks/activity_x": { httpStatus: 404, body: { code: "call_task_not_found", message: "No such task." } } });
  const error = await clientOf(missing).readCallTask("b", "activity_x").then(() => null, (failure) => failure);
  assert.deepEqual([error.status, error.code], [404, "call_task_not_found"], "a refusal keeps the code of the server");
});

test("readCallText asks for a field, from an offset, at most so many bytes, and gives the piece as it came", async () => {
  const piece = { text: "héllo", from: 0, next: 6, size: 6, attempt: 1, done: true };
  const server = fakeServer({ "GET /api/v1/books/b/autopilot/calls/activity_1-0001/text": piece });
  const api = clientOf(server);
  assert.deepEqual(await api.readCallText("b", "activity_1-0001", { field: "response" }), piece);
  assert.deepEqual(await api.readCallText("b", "activity_1-0001", { field: "response", attempt: 2, from: 10, limit: 100 }), piece);
  assert.deepEqual(await api.readCallText("b", "activity_1-0001", { field: "user", from: 0 }), piece);
  assert.deepEqual(server.log.map((request) => request.search), ["?field=response", "?field=response&attempt=2&from=10&limit=100", "?field=user&from=0"]);
});

test("keepCallTask sends only {pinned} to the task and gives back its header; deleteCalls sends nothing and says what it removed", async () => {
  const server = fakeServer({
    "PUT /api/v1/books/b/autopilot/calls/tasks/activity_1/keep": (request) => ({ ...HEADER, pinned: request.body.pinned }),
    "DELETE /api/v1/books/b/autopilot/calls": { deleted: true, tasks: 3, calls: 9, bytes: 4096 },
  });
  const api = clientOf(server);
  assert.equal((await api.keepCallTask("b", "activity_1", true)).pinned, true);
  assert.equal((await api.keepCallTask("b", "activity_1", false)).pinned, false);
  assert.deepEqual(await api.deleteCalls("b"), { deleted: true, tasks: 3, calls: 9, bytes: 4096 });
  assert.deepEqual(server.log.map((request) => [request.method, request.body]), [["PUT", { pinned: true }], ["PUT", { pinned: false }], ["DELETE", undefined]]);
});
