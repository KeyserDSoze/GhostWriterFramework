import test from "node:test";
import assert from "node:assert/strict";
import * as script from "../dist/script/index.js";
import { MemoryBookStore, seedBookFiles } from "../dist/testing/index.js";
import { sha256Hex } from "../dist/util/hash.js";

// F-S3 and B20: one save path for scripts. A change of a script is refused only for the errors it brings into the scripts it writes (a problem
// anywhere else, or one the script already had, never blocks it, nor a rename or a reorder); the ledger is regenerated in the same commit;
// every file carries the hash it was read with.

const LEDGER = "state/script-ledger.md";
const chapter = (slug, number) => [`chapters/${slug}/chapter.md`, `---\ntype: chapter\nid: chapter:${slug}\nnumber: ${number}\ntitle: Chapter ${number}\n---\n`];
const scriptFile = (chapterSlug, slug, number, body) => [`scripts/${chapterSlug}/${slug}.md`, `---\ntype: script\nid: script:${chapterSlug}:${slug}\nchapter: chapter:${chapterSlug}\nparagraph: paragraph:${chapterSlug}:${slug}\nnumber: ${number}\ntitle: Scene ${number}\n---\n\n${body}\n`];
const GOOD = "@scene_goal{Open the door}\n@pov{character:mira}\n[action] Mira opens the door.";
const BROKEN_ELSEWHERE = "@scene_goal{Wait}\n@pov{character:mira}\n@assert{door.state=open}";

function book(extra = {}) {
  return new MemoryBookStore(Object.fromEntries([
    ...Object.entries(seedBookFiles()),
    chapter("001-one", 1),
    chapter("002-two", 2),
    scriptFile("001-one", "001-door", 1, GOOD),
    ...Object.entries(extra),
  ]));
}

test("a script is saved with the ledger in the same commit, each file expecting the hash it was read with", async () => {
  const store = book();
  const path = "scripts/001-one/001-door.md";
  const current = await store.read(path);
  const next = current.content.replace("opens the door", "opens the door slowly");
  const result = await script.commitScriptMutation(store, [{ path, content: next, expectedHash: current.hash }], "Update the script");
  assert.deepEqual(result.plan.changedPaths, [path, LEDGER]);
  assert.equal(store.commits.length, 1);
  assert.deepEqual(store.commits[0].paths, [path, LEDGER]);
  assert.equal(store.files.get(path), next);
  const ledger = script.parseScriptLedgerData(store.files.get(LEDGER));
  assert.equal(ledger.schema_version, 2);
  assert.deepEqual(ledger.scripts.map((entry) => entry.path), [path]);

  await assert.rejects(script.commitScriptMutation(store, [{ path, content: "x", expectedHash: current.hash }], "stale"), (error) => error.name === "BookConflictError" && error.path === path);
  const created = "scripts/002-two/001-new.md";
  await assert.rejects(script.planScriptMutation([...store.files].map(([p, content]) => ({ path: p, content })), [{ path: path, content: "x", expectedHash: null }]), /does not exist|changed/);
  const plan = await script.planScriptMutation([...store.files].map(([p, content]) => ({ path: p, content })), [{ path: created, content: scriptFile("002-two", "001-new", 1, GOOD)[1], expectedHash: null }]);
  assert.deepEqual(plan.changes.map((change) => [change.path, change.expectedHash]), [[created, null], [LEDGER, await sha256Hex(store.files.get(LEDGER))]]);
});

test("F-S3: an error elsewhere in the book never blocks saving another script", async () => {
  const [brokenPath, brokenContent] = scriptFile("002-two", "001-wait", 1, BROKEN_ELSEWHERE);
  const store = book({ [brokenPath]: brokenContent });
  const files = [...store.files].map(([path, content]) => ({ path, content }));
  const path = "scripts/001-one/001-door.md";
  const plan = await script.planScriptMutation(files, [{ path, content: store.files.get(path).replace("Mira opens", "Mira kicks") }]);
  assert.equal(plan.newErrors.length, 0);
  assert.deepEqual(plan.existingErrors.map((check) => [check.code, check.path]), [["assertion-failed", brokenPath]]);
  assert.ok(plan.changedPaths.includes(path));
});

test("F-S3: a script that brings a new error is refused with its diagnostics and lines; the problems it already had do not block it; a fix passes", async () => {
  const store = book();
  const files = [...store.files].map(([path, content]) => ({ path, content }));
  const path = "scripts/001-one/001-door.md";
  const broken = store.files.get(path).replace("[action] Mira opens the door.", "@pov character:mira\n[action] Mira opens the door.");
  await assert.rejects(script.planScriptMutation(files, [{ path, content: broken }]), (error) => {
    assert.equal(error.name, "ScriptLedgerValidationError");
    assert.equal(error.code, "SCRIPT_LEDGER_VALIDATION");
    assert.deepEqual(error.checks.map((check) => [check.code, check.path, check.line]), [["invalid-command-syntax", path, 12]], "the line of the file");
    return true;
  });

  const withProblem = [...files.filter((file) => file.path !== path), { path, content: broken }];
  const keeping = await script.planScriptMutation(withProblem, [{ path, content: broken.replace("Mira opens", "Mira pushes") }]);
  assert.equal(keeping.newErrors.length, 0, "the error it already had does not block an edit of another block");
  assert.equal(keeping.existingErrors.length, 1);
  const fixed = await script.planScriptMutation(withProblem, [{ path, content: store.files.get(path) }]);
  assert.equal(fixed.errorCount, 0);
});

test("F-S3: a rename or a reorder that moves a script with a problem it already had is not blocked", async () => {
  const malformed = "---\ntype: script\ntitle: Missing required identity\n---\n\n@scene_goal{Open}";
  const store = book({ "scripts/001-one/002-bad.md": malformed });
  const files = [...store.files].map(([path, content]) => ({ path, content }));
  const plan = await script.planScriptMutation(files, [
    { path: "scripts/001-one/002-bad.md", content: null },
    { path: "scripts/001-one/003-bad.md", content: malformed },
  ]);
  assert.deepEqual(plan.newErrors, []);
  assert.ok(plan.existingErrors.some((check) => check.code === "invalid-script-frontmatter" && check.path === "scripts/001-one/003-bad.md"));
  assert.deepEqual(plan.changedPaths, ["scripts/001-one/002-bad.md", "scripts/001-one/003-bad.md", LEDGER]);
});

test("a change that breaks an assertion of another script is said, not blocked, and a no-op changes nothing (the ledger keeps its date)", async () => {
  const [laterPath, later] = scriptFile("002-two", "001-check", 1, "@scene_goal{Check}\n@pov{character:mira}\n@assert{door.state=open}");
  const [firstPath, first] = scriptFile("001-one", "001-door", 1, `${GOOD}\n@var{door.state=open}`);
  const store = book({ [firstPath]: first, [laterPath]: later });
  const files = [...store.files].map(([path, content]) => ({ path, content }));
  const repaired = await script.planScriptMutation(files, [{ path: firstPath, content: first }]);
  const withLedger = [...files, { path: LEDGER, content: repaired.ledger.content }];
  const noOp = await script.planScriptMutation(withLedger, [{ path: firstPath, content: first }]);
  assert.deepEqual([noOp.changed, noOp.changedPaths], [false, []]);

  const plan = await script.planScriptMutation(withLedger, [{ path: firstPath, content: first.replace("@var{door.state=open}", "@var{door.state=closed}") }]);
  assert.deepEqual(plan.newErrors, []);
  assert.deepEqual(plan.newErrorsElsewhere.map((check) => [check.code, check.path]), [["assertion-failed", laterPath]]);
});

test("a ledger written by someone else is replaced by the canonical one, and ifAbsent repairs the ledger without touching the script", async () => {
  const store = book({ [LEDGER]: "stale" });
  const files = [...store.files].map(([path, content]) => ({ path, content }));
  const path = "scripts/001-one/001-door.md";
  const plan = await script.planScriptMutation(files, [{ path: LEDGER, content: "model supplied" }, { path, content: "ignored", ifAbsent: true }]);
  assert.deepEqual(plan.changedPaths, [LEDGER]);
  assert.notEqual(plan.changes[0].content, "model supplied");
  assert.equal(plan.changes[0].expectedHash, await sha256Hex("stale"));
  await assert.rejects(script.planScriptMutation(files, [{ path, content: "a" }, { path, content: "b" }]), /Duplicate/);
});

test("B20: a write that changes what the ledger reads (a secret, a chapter's number) carries the regenerated ledger; a book without scripts gets none", async () => {
  const store = book({ "secrets/door.md": "---\ntype: secret\nid: secret:door\ntitle: The Door\nreveal_in: chapter:002-two\n---\n\nThe door is a machine.\n" });
  const [path, content] = scriptFile("001-one", "001-door", 1, `${GOOD}\n@secret{secret:door mode=reveal}\n@writer_truth{The door is a machine.}\n@reader_surface{The door opens.}\n@reveal{It is a machine.}\n@end_secret{}`);
  store.write(path, content);
  const first = await script.scriptLedgerRefreshChanges(store, []);
  await store.commit(first, "ledger");
  assert.ok(script.parseScriptLedgerData(store.files.get(LEDGER)).checks.some((check) => check.code === "reveal-before-reveal-in"));
  assert.equal((await script.readScriptLedgerStatus(store)).state, "fresh");

  const secret = await store.read("secrets/door.md");
  const changes = await script.scriptLedgerRefreshChanges(store, [{ path: "secrets/door.md", content: secret.content.replace("chapter:002-two", "chapter:001-one"), expectedHash: secret.hash }]);
  assert.deepEqual(changes.map((change) => change.path), ["secrets/door.md", LEDGER]);
  await store.commit(changes, "secret");
  assert.ok(!script.parseScriptLedgerData(store.files.get(LEDGER)).checks.some((check) => check.code === "reveal-before-reveal-in"));
  assert.equal((await script.readScriptLedgerStatus(store)).state, "fresh");

  store.write("secrets/door.md", secret.content);
  assert.equal((await script.readScriptLedgerStatus(store)).state, "stale", "a change made without the ledger is seen");
  const plain = new MemoryBookStore(seedBookFiles());
  assert.deepEqual(await script.scriptLedgerRefreshChanges(plain, [{ path: "secrets/x.md", content: "---\ntype: secret\n---\n" }]), [{ path: "secrets/x.md", content: "---\ntype: secret\n---\n" }]);
  assert.equal((await script.readScriptLedgerStatus(plain)).state, "none");
});
