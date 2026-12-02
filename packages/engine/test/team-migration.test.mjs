import test from "node:test";
import assert from "node:assert/strict";
import * as engine from "../dist/index.js";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "../dist/testing/index.js";

// The explicit, idempotent migrations of the old voices («Fuori dal coro», D10) to the Provocateurs and the Guardians (B35): a book's `wildcards/*.md`, the
// account's `settings.wildcards` entries and the runs of the schema 1 — ids kept as `legacy_id`, customisations and history kept, nothing deleted without being
// written elsewhere in the same commit, a file that cannot be read never moved, and a second run that changes nothing.

const { accountTeamProfiles, builtinTeamProfiles, loadTeamProfiles, migrateAccountTeam, migrateTeamProfiles, parseTeamProfile, planTeamMigration, readEditorialRun } = engine;

const NOW = new Date("2026-12-02T10:00:00.000Z");
const OLD_CONTINUITY_EN = engine.builtinWildcards("en").find((profile) => profile.slug === "continuity-keeper");

const LEGACY = {
  // A change of a built-in voice in two fields, by hand.
  "wildcards/poet.md": "---\nenabled: false\naudacity: 9\n---\n",
  // A built-in sentinel the app wrote whole when the author only turned it off: only `enabled` is the author's.
  "wildcards/continuity-keeper.md": engine.serializeWildcard({ ...OLD_CONTINUITY_EN, enabled: false }),
  // One of the author's own, with a uuid id, a key this version does not know and a body.
  "wildcards/hacker.md": "---\ntype: wildcard\nid: wildcard:custom:7f3c2a10-1b2c-4d5e-8f90-aabbccddeeff\nname: The Hacker\ngroup: provocateur\nmandate: Finds the exploit in every plot.\naudacity: 8\nmood: nocturnal\n---\n\nThink like an attacker.\n",
  // One of the author's own checks: a Guardian now, its old format kept.
  "wildcards/lawyer.md": "---\ntype: wildcard\nid: wildcard:custom:lawyer\nname: The Lawyer\ngroup: sentinel\noutput_format: findings\nsecrets: author\ndomain: criminal law\n---\n\nCheck every trial.\n",
  // A built-in voice moved to the other group.
  "wildcards/twist-engineer.md": "---\ngroup: sentinel\nname: My Twist Engineer\n---\n",
  // A file that cannot be read.
  "wildcards/broken.md": "---\nname: [unclosed\ngroup: provocateur\n---\nBody",
};

function book(extra = {}) {
  return new MemoryBookStore({ ...seedBookFiles({ chapters: 1 }), ...LEGACY, ...extra });
}

const summary = (team) => team.map((profile) => `${profile.id}|${profile.enabled}|${profile.name}|${profile.audacity}|${profile.outputFormat}|${profile.body.slice(0, 20)}`).sort();

test("a book's old voices move to the two folders in one commit: ids mapped, legacy_id, customisations, unknown keys and bodies kept; a broken file stays (B35)", async () => {
  const store = book();
  const before = await loadTeamProfiles(store, { language: "en" });
  const plan = await planTeamMigration(store);
  assert.deepEqual(plan.skipped.map((entry) => entry.path), ["wildcards/broken.md"]);
  assert.match(plan.skipped[0].reason, /problems/);
  const result = await migrateTeamProfiles(store);
  assert.equal(result.committed, true);
  assert.equal(store.commits.length, 1, "one commit");
  const files = (path) => store.files.get(path);
  // Every moved file is gone, its content in the new one; the broken one is where it was.
  for (const path of ["wildcards/poet.md", "wildcards/continuity-keeper.md", "wildcards/hacker.md", "wildcards/lawyer.md", "wildcards/twist-engineer.md"]) assert.equal(files(path), undefined, path);
  assert.equal(files("wildcards/broken.md"), LEGACY["wildcards/broken.md"]);
  // The change of a built-in keeps only the fields the author set.
  const poet = parseTeamProfile("provocateur", "poet", files("provocateurs/poet.md"));
  assert.equal(poet.id, "provocateur:poet");
  assert.equal(poet.legacyId, "wildcard:poet");
  assert.deepEqual(poet.fields.filter((field) => field !== "id" && field !== "legacyId").sort(), ["audacity", "enabled"]);
  // The sentinel written whole by the app: only `enabled` is kept, so the new Guardian texts apply.
  const continuity = parseTeamProfile("guardian", "continuity-keeper", files("guardians/continuity-keeper.md"));
  assert.equal(continuity.legacyId, "wildcard:continuity-keeper");
  assert.deepEqual(continuity.fields.filter((field) => field !== "id" && field !== "legacyId"), ["enabled"]);
  // The author's own: the uuid kept in the new id, the unknown key and the body kept.
  const hacker = parseTeamProfile("provocateur", "hacker", files("provocateurs/hacker.md"));
  assert.equal(hacker.id, "provocateur:custom:7f3c2a10-1b2c-4d5e-8f90-aabbccddeeff");
  assert.equal(hacker.legacyId, "wildcard:custom:7f3c2a10-1b2c-4d5e-8f90-aabbccddeeff");
  assert.deepEqual(hacker.extra, { mood: "nocturnal" });
  assert.equal(hacker.body, "Think like an attacker.");
  assert.equal(hacker.audacity, 8);
  const lawyer = parseTeamProfile("guardian", "lawyer", files("guardians/lawyer.md"));
  assert.equal(lawyer.id, "guardian:custom:lawyer");
  assert.equal(lawyer.outputFormat, "defence", "a check is a Guardian's defence now");
  assert.equal(lawyer.extra.legacy_output_format, "findings", "the old format is kept");
  assert.equal(lawyer.secrets, "author");
  // The built-in voice moved to the other group: the author's copy among the Guardians, the built-in Provocateur turned off.
  const copy = parseTeamProfile("guardian", "twist-engineer", files("guardians/twist-engineer.md"));
  assert.equal(copy.id, "guardian:custom:twist-engineer");
  assert.equal(copy.name, "My Twist Engineer");
  assert.match(copy.mandate, /reversals/, "with the built-in voice's texts it had");
  assert.equal(parseTeamProfile("provocateur", "twist-engineer", files("provocateurs/twist-engineer.md")).enabled, false);
  // The team the book has is the same before and after (the broken file is never asked, before or after).
  const after = await loadTeamProfiles(store, { language: "en" });
  assert.deepEqual(summary(after.team), summary(before.team));
  assert.equal(after.team.find((profile) => profile.slug === "continuity-keeper").name, builtinTeamProfiles("en").find((profile) => profile.slug === "continuity-keeper").name);
});

test("the migration is idempotent and never overwrites: a second run changes nothing; an old file next to its copy is a leftover, never used; a clash is left as it is", async () => {
  const store = book();
  await migrateTeamProfiles(store);
  const commits = store.commits.length;
  const again = await migrateTeamProfiles(store);
  assert.equal(again.committed, false);
  assert.equal(store.commits.length, commits);
  // An older device writes the old file back: it is a leftover, and the copy is what is read.
  store.files.set("wildcards/poet.md", "---\nenabled: true\n---\n");
  const plan = await planTeamMigration(store);
  assert.deepEqual(plan.leftovers, ["wildcards/poet.md"]);
  const read = await loadTeamProfiles(store, { language: "en" });
  assert.deepEqual(read.leftovers, ["wildcards/poet.md"]);
  assert.equal(read.team.find((profile) => profile.slug === "poet").enabled, false, "the leftover is never used");
  // A new file of the same name that is not its copy: the old file stays, and the plan says why.
  const clash = new MemoryBookStore({ ...seedBookFiles({ chapters: 1 }), "wildcards/naive.md": "---\nenabled: false\n---\n", "provocateurs/naive.md": "---\naudacity: 2\n---\n" });
  const clashPlan = await planTeamMigration(clash);
  assert.equal(clashPlan.moved.length, 0);
  assert.match(clashPlan.skipped[0].reason, /already exists/);
});

test("the account's old voices become entries of each family; the old entries stay as tombstones, so a stale copy cannot bring them back; a second run changes nothing (B35)", () => {
  const legacy = {
    version: 1,
    entries: [
      { id: "wildcard:custom:hacker", slug: "hacker", text: "---\ntype: wildcard\nid: wildcard:custom:hacker\nname: The Hacker\ngroup: provocateur\n---\n\nThink like an attacker.\n", updatedAt: "2026-11-01T10:00:00.000Z" },
      { id: "wildcard:secrets-guardian", slug: "secrets-guardian", text: "---\nenabled: false\n---\n", updatedAt: "2026-11-02T10:00:00.000Z" },
      { id: "wildcard:custom:gone", slug: "gone", text: "", updatedAt: "2026-11-03T10:00:00.000Z", deletedAt: "2026-11-03T10:00:00.000Z" },
    ],
  };
  const before = accountTeamProfiles({ legacy });
  assert.deepEqual(before.map((profile) => profile.id).sort(), ["guardian:secrets-guardian", "provocateur:custom:hacker"], "read before the migration");
  const migrated = migrateAccountTeam({ legacy, now: NOW });
  assert.equal(migrated.changed, true);
  assert.equal(migrated.migrated, 2);
  const provocateurs = migrated.team.provocateurs.entries;
  const guardians = migrated.team.guardians.entries;
  const hacker = provocateurs.find((entry) => entry.id === "provocateur:custom:hacker");
  assert.equal(hacker.legacyId, "wildcard:custom:hacker");
  assert.equal(hacker.updatedAt, "2026-11-01T10:00:00.000Z", "its history: the time of its last change");
  assert.match(hacker.text, /type: provocateur/);
  assert.match(hacker.text, /Think like an attacker\./);
  assert.ok(guardians.some((entry) => entry.id === "guardian:secrets-guardian" && /enabled: false/.test(entry.text)));
  assert.ok(provocateurs.some((entry) => entry.id === "provocateur:custom:gone" && entry.deletedAt) && guardians.some((entry) => entry.id === "guardian:custom:gone" && entry.deletedAt), "a deletion stays a deletion in either family");
  assert.ok(migrated.legacy.entries.every((entry) => entry.deletedAt && !entry.text && entry.migratedTo === "team"));
  // The team read after is the team read before.
  assert.deepEqual(accountTeamProfiles({ team: migrated.team, legacy: migrated.legacy }).map((profile) => `${profile.id}|${profile.enabled}`).sort(), before.map((profile) => `${profile.id}|${profile.enabled}`).sort());
  // A second run changes nothing; a stale copy of the old entries (older than the tombstones) is not read again.
  assert.equal(migrateAccountTeam({ legacy: migrated.legacy, team: migrated.team, now: NOW }).changed, false);
  const stale = { ...migrated.legacy, entries: migrated.legacy.entries.map((entry) => (entry.id === "wildcard:custom:hacker" ? legacy.entries[0] : entry)) };
  const merged = engine.newerTeamAccountEntry(migrated.legacy.entries[0], legacy.entries[0]);
  assert.equal(merged.deletedAt !== undefined, true, "the tombstone is newer than the stale entry");
  void stale;
});

test("a run of the schema 1 is read as the schema 2: sentinels and the weaver are Guardians, their step keys rewritten, and a resumed run never calls a finished step again (B35)", async () => {
  const store = new MemoryBookStore(seedBookFiles({ chapters: 2 }));
  const created = await engine.createEditorialRun({ store, now: () => NOW }, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: "The Synopsis" }, rounds: { count: 1, mode: "exact" }, participants: { provocateurs: ["devils-advocate"], guardians: ["continuity-keeper", "weaver"], readers: [], auditors: [] } }, { createdBy: "author" });
  const runId = created.state.config.runId;
  const path = `editorial/runs/${runId}/run.json`;
  // The same run as an older engine wrote it, paused after its review: version 1, sentinels and the weaver, their steps done.
  const v2 = JSON.parse(store.files.get(path));
  const done = (key, role, participant) => ({ key, round: 1, phase: key.split(":")[1], role, participant, status: "done", attempts: 1, at: NOW.toISOString() });
  const v1 = {
    ...v2,
    config: { ...v2.config, schemaVersion: 1, participants: { ...v2.config.participants, guardians: undefined, sentinels: ["continuity-keeper"], weaver: true } },
    status: "paused",
    round: 1,
    steps: [
      done("r1:materialize:brainstormer:brainstormer:main", "brainstormer", "brainstormer:main"),
      done("r1:review:provocateur:devils-advocate", "provocateur", "devils-advocate"),
      done("r1:review:sentinel:continuity-keeper", "sentinel", "continuity-keeper"),
      done("r1:review:weaver:weaver", "weaver", "weaver"),
    ],
    candidates: [...v2.candidates, { id: "cand-r1", round: 1, origin: "round", path: `editorial/runs/${runId}/cand-r1.json`, hash: "x" }],
    rounds: [{ round: 1, candidate: "cand-r1", judgements: [], findings: [{ id: "r1:review:sentinel:continuity-keeper#1", by: { role: "sentinel", participant: "continuity-keeper", name: "The Continuity Keeper" }, title: "A date", idea: "Two days or one.", why: "", impact: "", refs: [], kind: "finding", fingerprint: "f" }], ideas: [{ id: "r1:review:weaver:weaver#1", by: { role: "weaver", participant: "weaver", name: "Custode della Trama" }, title: "The bell", idea: "The bell rings again.", why: "", impact: "", refs: [], kind: "connection", fingerprint: "g" }] }],
  };
  delete v1.config.participants.guardians;
  store.files.set(path, JSON.stringify({ type: "editorial-run", ...v1 }, null, 2));
  store.files.set(`editorial/runs/${runId}/cand-r1.json`, JSON.stringify({ type: "editorial-candidate", id: "cand-r1", run: runId, round: 1, origin: "round", payload: { kind: "synopsis", chapters: [{ number: 1, title: "One", text: "One." }] } }));
  const read = readEditorialRun(store.files.get(path));
  assert.equal(read.config.schemaVersion, 2);
  assert.deepEqual(read.config.participants.guardians, ["continuity-keeper", "weaver"]);
  assert.equal("sentinels" in read.config.participants, false);
  assert.deepEqual(read.steps.map((step) => step.key), ["r1:materialize:brainstormer:brainstormer:main", "r1:review:provocateur:devils-advocate", "r1:review:guardian:continuity-keeper", "r1:review:guardian:weaver"]);
  assert.ok(read.steps.every((step) => step.role !== "sentinel" && step.role !== "weaver"));
  assert.equal(read.rounds[0].findings[0].by.role, "guardian", "the history says who it was, by its new name");
  // Resumed and driven: only the Director is asked; no finished step is called again.
  await engine.resumeEditorialRun(store, runId, NOW);
  const ai = createFakeAutopilotAi();
  const state = await engine.driveEditorialRun({ store, ai: (request) => ai.complete(request), now: () => NOW }, runId);
  assert.deepEqual(ai.calls.map((request) => request.label), ["editorial:director:decide"]);
  assert.equal(JSON.parse(store.files.get(path)).config.schemaVersion, 2, "written in the new schema at its next commit");
  assert.notEqual(state.status, "paused");
  // A file of a later schema is refused by this reader, never rewritten.
  assert.throws(() => readEditorialRun(JSON.stringify({ ...JSON.parse(store.files.get(path)), config: { ...JSON.parse(store.files.get(path)).config, schemaVersion: 3 } })), /newer version/);
});
