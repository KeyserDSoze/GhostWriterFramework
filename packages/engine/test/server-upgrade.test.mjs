import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import * as protocol from "../dist/server/protocol.js";

// A personal server older than this release of Narrarium is not asked feature by feature what it can do: it is asked to update, once, before a run
// starts on it. The oldest version that works is one constant, and the comparison is SemVer's; a version that cannot be read is one to update.

const { MIN_SERVER_VERSION, serverUpdateRequired } = engine;

test("the oldest personal server this release works with is the server of this release, and the protocol module (the server's import) says the same", () => {
  // 0.2.0: the pilot's `options.pilot`, `PATCH …/autopilot/pilot` and `resolve` with `level`; an older server would refuse or ignore the new `options` shape.
  assert.equal(MIN_SERVER_VERSION, "0.2.0");
  assert.equal(protocol.MIN_SERVER_VERSION, MIN_SERVER_VERSION);
  assert.equal(protocol.serverUpdateRequired, serverUpdateRequired);
});

test("a server of that version or later needs no update; an older one, a pre-release of it, or a version that cannot be read does", () => {
  for (const current of ["0.2.0", "0.2.1", "0.10.0", "1.0.0", "0.2.0+build.7", "0.2.1-beta.1"]) assert.equal(serverUpdateRequired(current), false, current);
  for (const older of ["0.1.61", "0.1.60", "0.1.100", "0.0.99", "0.2.0-rc.1", "0.2.0-beta"]) assert.equal(serverUpdateRequired(older), true, older);
  for (const unreadable of [null, undefined, "", "  ", "abc", "0.2", "0.2.0.2", "v0.2.0", "0.02.0", "1.x.0"]) assert.equal(serverUpdateRequired(unreadable), true, String(unreadable));
  // Numbers past the safe integers are compared as digits, not rounded.
  assert.equal(serverUpdateRequired("0.2.90071992547409930"), false);
  assert.equal(serverUpdateRequired(" 0.2.0 "), false, "the spaces around a version are not part of it");
});
