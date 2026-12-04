import test from "node:test";
import assert from "node:assert/strict";
import { adminLogin, withServer } from "./helpers.mjs";
import { aiConfigFor, approve, fakeProvider, seededBook } from "./fake-provider.mjs";

// The retry policy of the AI client on the personal server (mandate §16, B53): the server keeps the global policy and an integration's own as the browser sent them
// (PUT /api/v1/ai), reads them back, says the policy each integration is asked with (GET /api/v1/ai), and its calls ask a provider again as that policy says.

/** A server whose AI is a fake provider on 127.0.0.1 (approved by the owner), with a seeded book. */
async function withProvider(run, providerOptions) {
  const provider = await fakeProvider(providerOptions);
  try {
    await withServer(async (server, client) => {
      await approve(await adminLogin(server), provider.origin);
      await run({ server, client, provider, bookId: await seededBook(client) });
    }, { ai: undefined });
  } finally {
    await provider.close();
  }
}

test("the one global policy is kept by PUT /ai, survives the copy the server reads back, and an integration has none of its own", async () => {
  await withProvider(async ({ client, provider }) => {
    const config = aiConfigFor(provider, { extra: { aiRetryPolicy: { retries: 1, waitMs: 2500, bogus: true } } });
    config.aiIntegrations[0].retryPolicy = { strategy: "exponential", maxWaitMs: 9000 };
    config.aiTimeouts = { startMs: 90_000 };
    config.aiLoop = { enabled: true, maxRounds: 4 };
    await client.putAiConfig(config);
    const status = await client.aiStatus();
    assert.deepEqual(status.retryPolicy, { retries: 1, waitMs: 2500 }, "only the valid values are kept");
    const [integration] = status.integrations;
    assert.deepEqual([status.timeouts, status.loop.enabled, status.loop.maxRounds], [{ startMs: 90_000 }, true, 4]);
    for (const gone of ["retryPolicy", "retry", "idleTimeoutMs"]) assert.equal(gone in integration, false, `${gone}: an integration has no policy of its own`);
    assert.equal(JSON.stringify(status).includes("sk-test-key"), false, "never a key");

    await client.putAiConfig(aiConfigFor(provider));
    const plain = await client.aiStatus();
    assert.equal(plain.retryPolicy, undefined, "a configuration without a policy has the defaults");
    assert.deepEqual([plain.timeouts, plain.loop], [undefined, undefined]);
  });
});

test("a call of the server asks the provider again as the policy says: a failure of the moment is asked again, and the answer of the retry is the answer", async () => {
  await withProvider(async ({ client, provider, bookId }) => {
    await client.putAiConfig(aiConfigFor(provider, { extra: { aiRetryPolicy: { retries: 2, waitMs: 0 } } }));
    const asked = await client.askDirector(bookId, { target: { kind: "book" } });
    assert.ok(asked.opinion, "the third request answered");
    assert.equal(provider.requests.length, 3, "two failures of the moment, then the answer: exactly the requests of the policy");
  }, { respond: (number) => (number <= 2 ? { status: 503, body: { error: { message: "overloaded" } } } : undefined) });
});

test("with no retries the first failure is the answer, and a refusal is never asked again", async () => {
  await withProvider(async ({ client, provider, bookId }) => {
    await client.putAiConfig(aiConfigFor(provider, { extra: { aiRetryPolicy: { retries: 0 } } }));
    const refused = await client.askDirector(bookId, { target: { kind: "book" } }).then(() => null, (error) => error);
    assert.ok(refused);
    assert.equal(provider.requests.length, 1);
  }, { respond: () => ({ status: 503, body: { error: { message: "overloaded" } } }) });
  await withProvider(async ({ client, provider, bookId }) => {
    await client.putAiConfig(aiConfigFor(provider, { extra: { aiRetryPolicy: { retries: 3, waitMs: 0 } } }));
    const refused = await client.askDirector(bookId, { target: { kind: "book" } }).then(() => null, (error) => error);
    assert.ok(refused);
    assert.equal(provider.requests.length, 1, "a wrong key is not a failure of the moment");
  }, { respond: () => ({ status: 401, body: { error: { message: "Incorrect API key provided" } } }) });
});
