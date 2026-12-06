import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import * as protocol from "../dist/server/protocol.js";

// A personal server older than this release of Narrarium is not asked feature by feature what it can do: it is asked to update, once, before a run
// starts on it. The oldest version that works is one constant, and the comparison is SemVer's; a version that cannot be read is one to update.

const { MIN_SERVER_VERSION, serverUpdateRequired } = engine;

test("the oldest personal server this release works with is the server of this release, and the protocol module (the server's import) says the same", () => {
  assert.equal(MIN_SERVER_VERSION, "0.1.59");
  assert.equal(protocol.MIN_SERVER_VERSION, MIN_SERVER_VERSION);
  assert.equal(protocol.serverUpdateRequired, serverUpdateRequired);
});

test("a server of that version or later needs no update; an older one, a pre-release of it, or a version that cannot be read does", () => {
  for (const current of ["0.1.59", "0.1.60", "0.1.100", "0.2.0", "1.0.0", "0.1.59+build.7", "0.1.60-beta.1"]) assert.equal(serverUpdateRequired(current), false, current);
  for (const older of ["0.1.58", "0.1.58", "0.0.99", "0.1.59-rc.1", "0.1.59-beta"]) assert.equal(serverUpdateRequired(older), true, older);
  for (const unreadable of [null, undefined, "", "  ", "abc", "0.1", "0.1.59.2", "v0.1.59", "0.01.59", "1.x.0"]) assert.equal(serverUpdateRequired(unreadable), true, String(unreadable));
  // Numbers past the safe integers are compared as digits, not rounded.
  assert.equal(serverUpdateRequired("0.1.90071992547409930"), false);
  assert.equal(serverUpdateRequired(" 0.1.59 "), false, "the spaces around a version are not part of it");
});
