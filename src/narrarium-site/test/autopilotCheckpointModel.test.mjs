import assert from "node:assert/strict";
import test from "node:test";
import { checkpointTime, checkpointView, possibleDuplicates } from "../src/autopilot/checkpointModel.ts";

// What the band says of what the run saved last (D13, B62): «saved on this device» and «synced to GitHub» are separate states, never confused.

/** @typedef {import("narrarium-engine").AutopilotCheckpointInfo} AutopilotCheckpointInfo */

/** @type {AutopilotCheckpointInfo} */
const reply = { kind: "reply", at: "2026-12-01T10:00:00.000Z", label: "editorial:provocateur:poet", requestId: "req_0123456789abcdef", revision: "local-commit-7", replies: 3, reused: 1 };
/** @type {AutopilotCheckpointInfo} */
const unrevised = { kind: "reply", at: reply.at, label: reply.label, requestId: reply.requestId, replies: 3, reused: 1 };
/** @type {AutopilotCheckpointInfo} */
const step = { kind: "step", at: "2026-12-01T10:00:00.000Z", label: "Writing scene 1", revision: "a1b2c3" };

test("a reply saved in this browser is on this device until a sync takes its local commit to GitHub (B62)", () => {
  const offline = checkpointView({ checkpoint: reply, host: "browser", storage: "github", unpushed: new Set(["local-commit-6", "local-commit-7"]) });
  assert.equal(offline.sync, "device", "saved locally, not on GitHub yet");
  assert.equal(offline.replies, 3);
  assert.equal(offline.reused, 1);
  const unknown = checkpointView({ checkpoint: reply, host: "browser", storage: "github", unpushed: null });
  assert.equal(unknown.sync, "device", "never «on GitHub» before the page knows it");
  const synced = checkpointView({ checkpoint: reply, host: "browser", storage: "github", unpushed: new Set(["local-commit-9"]) });
  assert.equal(synced.sync, "github", "the commit is no longer waiting: the sync took it");
  assert.equal(checkpointView({ checkpoint: unrevised, host: "browser", storage: "github", unpushed: new Set() }).sync, "device", "no revision: nothing proves it is on GitHub");
  assert.equal(checkpointView({ checkpoint: reply, host: "browser", storage: "local", unpushed: null }).sync, "device-only", "a book kept on this device has nowhere else to be");
});

test("a reply the storage did not take is said as not saved, before anything else", () => {
  const view = checkpointView({ checkpoint: { ...reply, unsaved: 2 }, host: "browser", storage: "github", unpushed: new Set() });
  assert.equal(view.sync, "unsaved");
  assert.equal(view.unsaved, 2);
});

test("on the personal server: saved on the server, synced only when the server's last sync came after it, and a failed sync is said with its reason", () => {
  assert.equal(checkpointView({ checkpoint: step, host: "server", storage: "github", unpushed: null, serverSync: null }).sync, "server");
  assert.equal(checkpointView({ checkpoint: step, host: "server", storage: "github", unpushed: null, serverSync: { at: "2026-12-01T09:59:00.000Z", ok: true, message: "" } }).sync, "server", "an older sync does not hold it");
  assert.equal(checkpointView({ checkpoint: step, host: "server", storage: "github", unpushed: null, serverSync: { at: "2026-12-01T10:01:00.000Z", ok: true, message: "" } }).sync, "server-github");
  const failed = checkpointView({ checkpoint: step, host: "server", storage: "github", unpushed: null, serverSync: { at: "2026-12-01T10:01:00.000Z", ok: false, message: "GitHub refused the push" } });
  assert.equal(failed.sync, "sync-failed");
  assert.equal(failed.syncError, "GitHub refused the push");
  assert.equal(checkpointView({ checkpoint: step, host: "server", storage: "local", unpushed: null }).sync, "server-only");
});

test("nothing saved is nothing said; the requests that may have been billed twice are counted, never made up", () => {
  assert.equal(checkpointView({ checkpoint: null, host: "browser", storage: "github", unpushed: null }), null);
  assert.equal(possibleDuplicates({ possibleDuplicateCalls: 2 }), 2);
  for (const odd of [undefined, null, {}, { possibleDuplicateCalls: 0 }, { possibleDuplicateCalls: -1 }, { possibleDuplicateCalls: Number.NaN }]) assert.equal(possibleDuplicates(odd), 0);
});

test("a checkpoint of today says its time alone, an earlier one its day too, so that yesterday's save never reads as one of a minute ago", () => {
  const saved = new Date(2026, 11, 1, 10, 5);
  const time = saved.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" });
  assert.equal(checkpointTime(saved.toISOString(), new Date(2026, 11, 1, 18, 0), "en"), time);
  const earlier = checkpointTime(saved.toISOString(), new Date(2026, 11, 2, 9, 0), "en");
  assert.notEqual(earlier, time);
  assert.ok(earlier.includes("2026") && earlier.includes("Dec"), earlier);
  assert.ok(checkpointTime(saved.toISOString(), new Date(2026, 11, 2, 9, 0), "it").includes("dic"), "in the language of the page");
  assert.equal(checkpointTime("not a time", new Date(), "en"), "");
});
