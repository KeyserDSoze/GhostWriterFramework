import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createFakeAutopilotAi } from "narrarium-engine/testing";
// The engine's copy inside the server, the one its `instanceof` checks see.
import { AiProviderError } from "../dist/testing.mjs";
import { until, withServer } from "./helpers.mjs";
import { finished, seededBook } from "./fake-provider.mjs";
import { FAST, brief } from "./hold.mjs";
import { attempt, autopilotEvents, bookEvents, followStream, rawApi, stateEvents } from "./api-helpers.mjs";
import { issueToken, mcpClient, mcpFixture } from "./mcp-helpers.mjs";

// «Retry now» (`POST …/autopilot/retry-now`) on the server. The engine does
// the work; these tests are about what the routes accept, answer and pass on. They are light: two short runs, and the rest without any run.

const optionsRoute = (bookId = "b") => `/api/v1/books/${bookId}/autopilot/options`;
const retryRoute = (bookId = "b") => `/api/v1/books/${bookId}/autopilot/retry-now`;
const stateFile = (server, bookId = "b") => path.join(server.data.bookDirectory(bookId), "autopilot", "state.json");
const readState = (server, bookId = "b") => readFile(stateFile(server, bookId), "utf8").catch(() => null);

/** The fake AI, whose concept fails its first `times` calls like a crashed node (the same words every time). */
function failingAi(times) {
  const base = createFakeAutopilotAi({ chapters: 1, scenes: 1, reviewVerdict: () => "approve" });
  let failed = 0;
  return {
    calls: base.calls,
    async complete(request) {
      if (request.label === "autopilot:concept" && failed < times) {
        failed += 1;
        base.calls.push(request);
        throw new AiProviderError("openai m: HTTP 500 — the node crashed", 500, true);
      }
      return base.complete(request);
    },
  };
}

test("A2: POST …/autopilot/retry-now is for the clients that may run the autopilot; an update about to start is a 503 and an unknown book a 404; the body is empty", async () => {
  const lines = [];
  await withServer(async (server, client) => {
    await seededBook(client, "b");
    const anonymous = await fetch(`${server.url}${retryRoute()}`, { method: "POST" });
    assert.equal(anonymous.status, 401);
    for (const scopes of [["read"], ["write"], ["read", "write"]]) {
      const refused = await (await rawApi(server, scopes))("POST", retryRoute());
      assert.deepEqual([refused.status, refused.json.code], [403, "scope"], scopes.join(","));
    }
    const runner = await rawApi(server, ["run"]);
    const answer = await runner("POST", retryRoute());
    assert.equal(answer.status, 200, answer.text);
    assert.equal(answer.json.skipped, false, "nothing waits");
    assert.equal(answer.json.bookId, "b", "the answer is the snapshot");
    assert.equal((await runner("POST", retryRoute(), {})).status, 200, "an empty object is an empty body");

    const api = await rawApi(server);
    assert.deepEqual([(await api("POST", retryRoute("nope"))).status, (await api("POST", retryRoute("nope"))).json.code], [404, "book_not_found"]);
    assert.equal((await api("GET", retryRoute())).status, 404, "POST is the route");
    const typed = await attempt(() => client.retryNow("nope"));
    assert.deepEqual([typed.status, typed.code], [404, "book_not_found"]);
    // (`null` is read as no body at all, as on every route of the server.)
    assert.equal((await runner("POST", retryRoute(), "null")).status, 200);
    for (const body of [{ now: true }, { skipped: true }, "[]", "5", "true", "{", "\u0000", '{"__proto__":{}}', `{"x":"${"y".repeat(100_000)}"}`, "nul"]) {
      const response = await api("POST", retryRoute(), body);
      assert.ok(response.status >= 400 && response.status < 500, `${JSON.stringify(String(body).slice(0, 40))}: ${response.status} ${response.text.slice(0, 200)}`);
      assert.notEqual(response.json?.code, "internal");
    }
    assert.equal((await api("POST", retryRoute(), { now: true })).json.code, "invalid_request");

    await server.books.requestUpdate(async () => undefined);
    for (const route of [retryRoute(), retryRoute("nope")]) {
      const response = await api("POST", route);
      assert.deepEqual([response.status, response.json.code], [503, "maintenance"], route);
    }
  }, { log: (line) => lines.push(line) });
  assert.deepEqual(lines.filter((line) => /^Error /.test(line)), [], "no internal error was logged");
});

test("A2: the MCP tool autopilot_retry_now is a tool of the run permission, and answers the status with skipped; autopilot_status has no «Retry later»", async () => {
  await withServer(async (server, client) => {
    const { rpc, slug, bookId } = await mcpFixture(server, client);
    const answer = await rpc.call("autopilot_retry_now", {});
    assert.equal(answer.isError, false, answer.text);
    assert.equal(answer.data.skipped, false);
    assert.equal(typeof answer.data.status, "string", "the autopilot's status");
    await client.updateAutopilotOptions(bookId, { pauseAfterEachChapter: true });
    assert.equal("longRetry" in (await rpc.call("autopilot_status", {})).data, false, "autopilot_status has no «Retry later»: it is gone");
    const reader = mcpClient(server, slug, await issueToken(server, "reader", ["read"]));
    const refused = await reader.call("autopilot_retry_now", {});
    assert.equal(refused.isError, true);
    assert.ok(refused.text.startsWith("[scope]"), refused.text);
  });
});

test("A1: «Retry later» is gone: the options route refuses longRetry like any setting it does not take, and writes nothing", async () => {
  await withServer(async (server, client) => {
    await seededBook(client, "b");
    const api = await rawApi(server);
    const before = await readState(server);
    const answer = await api("PUT", optionsRoute(), { longRetry: { everyMinutes: 15, cycles: 3 } });
    assert.deepEqual([answer.status, answer.json.code], [400, "invalid_request"]);
    assert.match(answer.json.message, /longRetry cannot be changed here/);
    assert.doesNotMatch(answer.json.message, /longRetry \(/, "it is not offered among the settings that can change");
    assert.equal(await readState(server), before);
    await client.configureAutopilot("b", { options: { longRetry: { everyMinutes: 30, cycles: 2 } } });
    assert.equal("longRetry" in JSON.parse(await readState(server)).options, false, "the engine does not keep it");
  });
});
