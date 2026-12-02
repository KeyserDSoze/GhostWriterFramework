import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as engine from "../dist/index.js";

// New exports are read from the namespace so that, before they exist, each test fails on its own.
const { NarrariumServerClient, SERVER_API_VERSION, ServerRequestError, pairWithServer, pairWithServerDetailed, randomNonce, serverIdentityMessage, verifyServerIdentity } = engine;

const base64 = (bytes) => Buffer.from(bytes).toString("base64");

let keys;
async function identity() {
  keys ??= await globalThis.crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const spki = new Uint8Array(await globalThis.crypto.subtle.exportKey("spki", keys.publicKey));
  return { publicKey: base64(spki), fingerprint: createHash("sha256").update(spki).digest("hex") };
}

/** What `GET /api/v1/info?nonce=…` of a server answers: signed, with the API version it speaks. */
async function signedInfo(nonce, extra = {}) {
  const { publicKey, fingerprint } = await identity();
  const serverId = "server-1";
  const signature = base64(new Uint8Array(await globalThis.crypto.subtle.sign({ name: "Ed25519" }, keys.privateKey, new TextEncoder().encode(serverIdentityMessage(nonce, serverId, publicKey)))));
  return { name: "narrarium-server", apiVersion: SERVER_API_VERSION, serverVersion: "0.1.2", engineVersion: "0.1.2", serverId, label: "test server", git: true, features: [], publicKey, fingerprint, nonce, signature, ...extra };
}

// ─── The identity ───────────────────────────────────────────────────────────────────────────────────────────────────────

test("verifyServerIdentity checks the key and the signature of this nonce, and says nothing else", async () => {
  assert.equal(SERVER_API_VERSION, 1);
  const nonce = randomNonce();
  const check = await verifyServerIdentity(await signedInfo(nonce), nonce);
  assert.equal(check.verified, true);
  assert.deepEqual(Object.keys(check).sort(), ["fingerprint", "verified"], "no verdict about versions: the server is the current one");
  assert.equal(check.fingerprint, (await identity()).fingerprint);
  const wrong = await signedInfo("0".repeat(64));
  await assert.rejects(() => verifyServerIdentity(wrong, nonce), /prove its identity/);
  const forged = { ...await signedInfo(nonce), fingerprint: "0".repeat(64) };
  await assert.rejects(() => verifyServerIdentity(forged, nonce), /does not match/);
});

// ─── A fake personal server ─────────────────────────────────────────────────────────────────────────────────────────────

/** `GET /info`, the pairing and `DELETE /session` of a server; `options` say what this server answers. */
function fakeServer(options = {}) {
  const log = [];
  let polls = 0;
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    log.push({ method, path: url.pathname, authorization: init.headers?.authorization, body });
    const key = `${method} ${url.pathname}`;
    if (key === "GET /api/v1/info") return Response.json(await signedInfo(url.searchParams.get("nonce") ?? ""));
    if (key === "POST /api/v1/pairings") return Response.json(options.requestAnswer ?? { id: "pair-1", verification: "1234" });
    if (key === "POST /api/v1/pairings/pair-1/result") {
      polls += 1;
      return Response.json(polls <= (options.pendingPolls ?? 1) ? { pending: true } : options.resultAnswer ?? { token: "nrs_token", verification: "5678" });
    }
    if (key === "DELETE /api/v1/session") return options.sessionAnswer ? options.sessionAnswer() : Response.json({ revoked: true });
    return Response.json({ code: "not_found", message: "unknown" }, { status: 404 });
  };
  return { fetch, log };
}

const PAIR = { baseUrl: "http://127.0.0.1:24242", code: "123 456 789", label: "My browser", pollMs: 0 };

// ─── Pairing ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("pairing hands back the token, with the four digits of the request and of the token", async () => {
  const server = fakeServer();
  const waiting = [];
  const token = await pairWithServer({ ...PAIR, fetch: server.fetch, onWaitingApproval: (request) => waiting.push(request) });
  assert.equal(token, "nrs_token", "pairWithServer answers the token itself");
  assert.deepEqual(waiting, [{ verification: "1234" }], "the four digits the owner sees next to the request are handed over while waiting, and nothing else");
  const paired = [];
  assert.equal(await pairWithServer({ ...PAIR, fetch: fakeServer().fetch, onPaired: (pairing) => paired.push(pairing) }), "nrs_token");
  assert.deepEqual(paired, [{ token: "nrs_token", verification: "5678", requestVerification: "1234" }], "and onPaired hands over the rest");

  const detailed = await pairWithServerDetailed({ ...PAIR, fetch: fakeServer().fetch });
  assert.deepEqual(detailed, { token: "nrs_token", verification: "5678", requestVerification: "1234" });
  const sent = server.log.find((entry) => entry.path === "/api/v1/pairings");
  assert.equal(sent.body.code, "123456789");
  assert.equal(sent.body.label, "My browser");
  assert.deepEqual(server.log.map((entry) => entry.path), ["/api/v1/pairings", "/api/v1/pairings/pair-1/result", "/api/v1/pairings/pair-1/result"], "the pairing asks nothing of the server's info");
});

test("an answer of the pairing without its four digits is not the server's: the pairing is refused as an invalid reply", async () => {
  const invalid = (error) => error instanceof ServerRequestError && error.code === "invalid_reply" && /verification/.test(error.message);
  for (const wrong of [undefined, "12", "12345", "abcd", 1234, null, "12 34"]) {
    const request = wrong === undefined ? { id: "pair-1" } : { id: "pair-1", verification: wrong };
    const result = wrong === undefined ? { token: "nrs_t" } : { token: "nrs_t", verification: wrong };
    const early = fakeServer({ requestAnswer: request });
    const waiting = [];
    await assert.rejects(() => pairWithServerDetailed({ ...PAIR, fetch: early.fetch, onWaitingApproval: (entry) => waiting.push(entry) }), invalid, `the request: ${String(wrong)}`);
    assert.deepEqual(waiting, [], "the owner is never shown digits that are not the server's");
    assert.equal(early.log.some((entry) => entry.path.endsWith("/result")), false, "and the result is not waited for");
    await assert.rejects(() => pairWithServerDetailed({ ...PAIR, fetch: fakeServer({ resultAnswer: result }).fetch }), invalid, `the token: ${String(wrong)}`);
  }
});

test("the client's own calls carry the verification", async () => {
  const server = fakeServer();
  const client = new NarrariumServerClient({ baseUrl: PAIR.baseUrl, token: "nrs_me", fetch: server.fetch });
  assert.deepEqual(await client.requestPairing({ code: "123456789", nonce: "a".repeat(64), label: "x" }), { id: "pair-1", verification: "1234" });
  assert.deepEqual(await client.pairingResult("pair-1", "a".repeat(64)), { pending: true });
  assert.deepEqual(await client.pairingResult("pair-1", "a".repeat(64)), { token: "nrs_token", verification: "5678" });
  const { info, identity: check } = await client.verifiedInfo();
  assert.equal(info.apiVersion, SERVER_API_VERSION);
  assert.deepEqual([check.verified, "compatibility" in check], [true, false]);
});

// ─── Signing out ────────────────────────────────────────────────────────────────────────────────────────────────────────

test("signOut revokes the token the client holds, and only that", async () => {
  const server = fakeServer();
  const client = new NarrariumServerClient({ baseUrl: PAIR.baseUrl, token: "nrs_me", fetch: server.fetch });
  assert.equal(typeof client.signOut, "function");
  assert.deepEqual(await client.signOut(), { revoked: true });
  assert.deepEqual(server.log.map((entry) => [entry.method, entry.path, entry.authorization]), [["DELETE", "/api/v1/session", "Bearer nrs_me"]]);
  assert.deepEqual(await client.forgetSession(), { revoked: true }, "forgetSession is the plain call");
});

test("signing out with a token that was already revoked is not an error, and a server that is away is", async () => {
  const revoked = fakeServer({ sessionAnswer: () => Response.json({ code: "unauthorized", message: "This client token is not valid or was revoked." }, { status: 401 }) });
  const client = new NarrariumServerClient({ baseUrl: PAIR.baseUrl, token: "nrs_gone", fetch: revoked.fetch });
  assert.deepEqual(await client.signOut(), { revoked: false }, "the device is disconnected either way");
  await assert.rejects(() => client.forgetSession(), (error) => error instanceof ServerRequestError && error.status === 401, "the plain call reports it");
  const away = new NarrariumServerClient({ baseUrl: PAIR.baseUrl, token: "nrs_me", fetch: async () => { throw new TypeError("fetch failed"); } });
  await assert.rejects(() => away.signOut(), (error) => error instanceof ServerRequestError && error.code === "unreachable");
  const broken = fakeServer({ sessionAnswer: () => Response.json({ code: "internal", message: "boom" }, { status: 500 }) });
  await assert.rejects(() => new NarrariumServerClient({ baseUrl: PAIR.baseUrl, token: "nrs_me", fetch: broken.fetch }).signOut(), (error) => error instanceof ServerRequestError && error.status === 500);
});
