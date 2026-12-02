import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";

// The book-level round of a review (#113) and the personal server: the round goes in the policy of a run and in a review of the book, and the author's decision about the corrections has its route.

test("the book-level round goes to a personal server as it was given, and the decision about the corrections goes to its route", async () => {
  const log = [];
  const client = new engine.NarrariumServerClient({
    baseUrl: "http://127.0.0.1:24242",
    token: "nrs_me",
    fetch: async (input, init = {}) => {
      const url = new URL(input);
      log.push({ method: init.method ?? "GET", path: url.pathname, body: init.body ? JSON.parse(init.body) : undefined });
      if (url.pathname === "/api/v1/info") return Response.json({ name: "narrarium-server", apiVersion: 1, serverId: "s", label: "Home", git: false, features: [] });
      return Response.json(url.pathname.endsWith("/review") || url.pathname.endsWith("/corrections") ? { campaign: null, frozen: { mode: "ask", changes: [], pending: [], warnings: [] } } : { state: null });
    },
  });
  await client.startAutopilot("my book", { options: { review: { targetScore: 8, bookRound: "ask" } } });
  await client.configureAutopilot("my book", { options: { review: { bookRound: "off" } } });
  await client.reviewBook("my book", { targetScore: 8, bookRound: "apply" });
  await client.decideBookCorrections("my book", { round: 2, action: "apply", chosen: [1, 3] });
  await client.decideBookCorrections("my book", { round: 1, action: "decline" });
  assert.deepEqual(log, [
    { method: "POST", path: "/api/v1/books/my%20book/autopilot/start", body: { options: { review: { targetScore: 8, bookRound: "ask" } } } },
    { method: "POST", path: "/api/v1/books/my%20book/autopilot/configure", body: { options: { review: { bookRound: "off" } } } },
    { method: "POST", path: "/api/v1/books/my%20book/autopilot/review", body: { targetScore: 8, bookRound: "apply" } },
    { method: "POST", path: "/api/v1/books/my%20book/autopilot/review/corrections", body: { round: 2, action: "apply", chosen: [1, 3] } },
    { method: "POST", path: "/api/v1/books/my%20book/autopilot/review/corrections", body: { round: 1, action: "decline" } },
  ], "every request as it was given, and nothing asked before it");
});

test("a refusal about the corrections of the book has a code the client knows", () => {
  assert.equal(engine.isRevisionCampaignErrorCode("no_proposal"), true);
  assert.equal(engine.isRevisionCampaignErrorCode("proposal"), false);
});
