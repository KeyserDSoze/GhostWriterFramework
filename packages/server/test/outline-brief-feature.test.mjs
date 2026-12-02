import test from "node:test";
import assert from "node:assert/strict";
import { withServer } from "./helpers.mjs";
import { seededBook } from "./fake-provider.mjs";

// A server takes the length of a book from its Scaletta: the engine's client configures and starts the autopilot of a book through it.

test("the engine's client configures and starts a book through the server", async () => {
  await withServer(async (_server, client) => {
    const bookId = await seededBook(client, "b");
    const configured = await client.configureAutopilot(bookId, { brief: { idea: "A harbor of glass." } });
    assert.equal(configured.state.brief.idea, "A harbor of glass.");
    const started = await client.startAutopilot(bookId, { options: { readers: false, readersOnPlan: false, specialists: false } });
    assert.ok(started.state, "the start is answered with the snapshot");
  });
});
