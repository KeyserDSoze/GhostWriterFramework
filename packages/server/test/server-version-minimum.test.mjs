import test from "node:test";
import assert from "node:assert/strict";
import { MIN_SERVER_VERSION, serverUpdateRequired } from "narrarium-engine";
import { SERVER_VERSION } from "../dist/testing.mjs";

// The app of a release asks a personal server older than `MIN_SERVER_VERSION` (the engine's) to update before it starts anything on it. The server of the
// same release must never be one of those: when the minimum is raised, the server's version is bumped with it (package.json and src/version.ts).

test("the server of this release is one the app of this release runs on: its version is at least the engine's MIN_SERVER_VERSION", () => {
  assert.equal(serverUpdateRequired(SERVER_VERSION), false, `narrarium-server is ${SERVER_VERSION}, and the app of this release needs ${MIN_SERVER_VERSION} or later: bump packages/server/package.json and src/version.ts`);
});
