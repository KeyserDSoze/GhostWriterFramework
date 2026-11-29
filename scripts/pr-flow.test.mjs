import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parse } from "yaml";
import { LANDING_WORKFLOWS, isTransientGhFailure, MIN_BUDGET_ROOM, REQUIRED_CHECKS, budgetRooms, checkoutShaOf, checksVerdict, describeTight, landBlockers, landingStatus, pushPlan, tightBudgets, touchesSiteBuild } from "./pr-flow.mjs";

const read = async (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// A bundle-report.json as assert-production-bundle.mjs writes it, reduced to what the room is made of.
const report = (over = {}) => ({
  current: {
    entry: { rawBytes: 408_961, gzipBytes: 132_995 },
    initialGraph: { rawBytes: 647_502, gzipBytes: 211_214 },
    entryPreload: { rawBytes: 7_791 },
    routes: { home: { rawBytes: 719_000, gzipBytes: 238_000 }, login: { rawBytes: 930_000, gzipBytes: 289_000 } },
    documents: { largest: { rawBytes: 260_971, gzipBytes: 85_337 } },
    ...over,
  },
  budgets: {
    entry: { rawBytes: 411_000, gzipBytes: 135_000 },
    initialGraph: { rawBytes: 650_000, gzipBytes: 213_000 },
    entryPreload: { rawBytes: 8_000 },
    routes: { home: { rawBytes: 721_000, gzipBytes: 239_500 }, login: { rawBytes: 940_000, gzipBytes: 292_500 } },
    document: { rawBytes: 261_000, gzipBytes: 85_500 },
  },
});

test("the room of every budget is its limit less what the build measures, for the entry, the graph, the preload map, each route and the largest document", () => {
  const rooms = Object.fromEntries(budgetRooms(report()).map((row) => [`${row.name} ${row.kind}`, row.room]));
  assert.deepEqual(rooms, {
    "entry raw": 2_039, "entry gzip": 2_005, "initial graph raw": 2_498, "initial graph gzip": 1_786, "entry preload map raw": 209,
    "route home raw": 2_000, "route home gzip": 1_500, "route login raw": 10_000, "route login gzip": 3_500,
    "largest document raw": 29, "largest document gzip": 163,
  });
  assert.deepEqual(budgetRooms({}), [], "a report without budgets says nothing");
});

test("a budget with less than 1,500 bytes of room is told, the preload map has its own, smaller, minimum, the text of a document only has to stay under its limit, and an exact 1,500 passes", () => {
  assert.deepEqual(tightBudgets(report()), [], "the largest document's 29 bytes are the point of its limit: it is not asked for room");
  assert.equal(MIN_BUDGET_ROOM, 1_500);
  const base = report({ routes: { home: { rawBytes: 720_000, gzipBytes: 239_000 }, login: { rawBytes: 930_000, gzipBytes: 289_000 } }, entryPreload: { rawBytes: 7_900 }, documents: { largest: { rawBytes: 261_100, gzipBytes: 80_000 } } });
  assert.deepEqual(tightBudgets(base).map((row) => `${row.name} ${row.kind}: ${row.room}`), ["entry preload map raw: 100", "route home raw: 1000", "route home gzip: 500", "largest document raw: -100"]);
  assert.deepEqual(tightBudgets(report({ routes: { home: { rawBytes: 719_500, gzipBytes: 238_000 }, login: { rawBytes: 930_000, gzipBytes: 289_000 } } })), [], "1,500 exactly is enough");
  assert.match(describeTight("at /GhostWriterFramework/", tightBudgets(base))[1], /^at \/GhostWriterFramework\/: route home raw 720000\/721000, 1000 bytes of room, 1500 needed$/);
});

test("a build of the site is worth running when the change touches what the site is made of", () => {
  for (const file of ["src/narrarium-site/src/App.tsx", "packages/engine/src/autopilot/runner.ts", "packages/core/src/index.ts", "packages/astro-reader/src/x.ts", "package-lock.json", "package.json"]) assert.equal(touchesSiteBuild([file]), true, file);
  for (const file of ["docs/guide.md", "scripts/land.mjs", ".github/workflows/ci.yml", "packages/server/src/server.ts", "e2e/local-first.spec.ts", "AGENTS.md"]) assert.equal(touchesSiteBuild([file]), false, file);
  assert.equal(touchesSiteBuild(null), false);
});

const check = (name, conclusion, status = "COMPLETED", workflowName = "CI") => ({ __typename: "CheckRun", name, status, conclusion, workflowName });
const green = REQUIRED_CHECKS.map((name) => check(name, "SUCCESS"));

test("the required checks are the jobs of checks.yml as ci.yml names them: a job added, renamed or removed there fails here until the list says so", async () => {
  const checks = parse(await read(".github/workflows/checks.yml"));
  const ci = parse(await read(".github/workflows/ci.yml"));
  const names = Object.values(checks.jobs).flatMap((job) => {
    const shards = job.strategy?.matrix?.shard;
    return shards ? shards.map((shard) => job.name.replace("${{ matrix.shard }}", String(shard))) : [job.name];
  });
  assert.deepEqual([...REQUIRED_CHECKS].sort(), names.map((name) => `${ci.jobs.checks.name} / ${name}`).sort());
  // The aggregate waits for every job but itself, and the shards of the component tests that the coverage job waits for.
  assert.deepEqual([...checks.jobs.passed.needs].sort(), Object.keys(checks.jobs).filter((key) => key !== "passed" && key !== "site-browser").sort());
});

test("the checks of a pull request are green only when every required one succeeded; an unknown failure is never ignored; only Vercel is excluded, by name, and reported", () => {
  assert.deepEqual(checksVerdict(green), { verdict: "success", names: [], excluded: [] });
  assert.deepEqual(checksVerdict([...green, check("Checks / E2E (2/3)", "FAILURE")]), { verdict: "failure", names: ["Checks / E2E (2/3)"], excluded: [] });
  assert.equal(checksVerdict([...green, check("Checks / Packages", "", "IN_PROGRESS")]).verdict, "pending");
  assert.equal(checksVerdict([]).verdict, "pending", "nothing reported yet");
  assert.equal(checksVerdict(undefined).verdict, "pending");
  // The aggregate alone is not enough: every required job must be there and have succeeded.
  assert.equal(checksVerdict([check("Checks / All checks passed", "SUCCESS")]).verdict, "pending");
  const partial = green.filter((entry) => entry.name !== "Checks / E2E (3/3)");
  assert.deepEqual(checksVerdict(partial), { verdict: "pending", names: ["Checks / E2E (3/3) (not reported yet)"], excluded: [] });
  // A required check that was skipped is not green, whatever the aggregate says.
  const skipped = green.map((entry) => (entry.name === "Checks / Personal server (build, tests)" ? { ...entry, conclusion: "SKIPPED" } : entry));
  assert.deepEqual(checksVerdict(skipped), { verdict: "failure", names: ["Checks / Personal server (build, tests)"], excluded: [] });
  assert.equal(checksVerdict(green.map((entry) => (entry.name.endsWith("All checks passed") ? { ...entry, conclusion: "CANCELLED" } : entry))).verdict, "failure");
  // A required name from another workflow does not count.
  assert.equal(checksVerdict(green.map((entry) => ({ ...entry, workflowName: "Other" }))).verdict, "pending");
  // The Vercel deployment fails on main too: left out BY NAME, and always reported.
  const vercel = [{ __typename: "StatusContext", context: "Vercel", state: "FAILURE" }, { __typename: "CheckRun", name: "Vercel Preview Comments", status: "COMPLETED", conclusion: "FAILURE", workflowName: "" }];
  assert.deepEqual(checksVerdict([...vercel, ...green]), { verdict: "success", names: [], excluded: ["Vercel: failure", "Vercel Preview Comments: failure"] });
  assert.equal(checksVerdict(vercel).verdict, "pending");
  // Any other failing check, whatever it is called and wherever it comes from, is a failure.
  for (const other of [{ __typename: "StatusContext", context: "codecov/patch", state: "FAILURE" }, { __typename: "CheckRun", name: "Some Bot", status: "COMPLETED", conclusion: "FAILURE", workflowName: "" }, check("Publish npm packages", "FAILURE", "COMPLETED", "Publish npm packages")]) {
    assert.equal(checksVerdict([...vercel, ...green, other]).verdict, "failure", JSON.stringify(other));
  }
  assert.equal(checksVerdict([...green, { __typename: "StatusContext", context: "some/integration", state: "PENDING" }]).verdict, "pending", "an unknown check that still runs is waited for");
});

test("landing is refused unless the head is the commit, the checks are green on a tree that is its tree, and it is a fast-forward of the current main", () => {
  const sha = "a".repeat(40);
  const ok = { view: { state: "OPEN", baseRefName: "main", isCrossRepository: false, headRefOid: sha, statusCheckRollup: green }, ancestor: true, sha, checkedOut: sha, treeEquivalent: false };
  assert.deepEqual(landBlockers(ok), []);
  const without = (change) => landBlockers({ ...ok, ...change, view: { ...ok.view, ...(change.view ?? {}) } });
  assert.match(without({ view: { state: "MERGED" } })[0], /merged, not open/);
  assert.match(without({ view: { baseRefName: "integration/next" } })[0], /base is integration\/next/);
  assert.match(without({ view: { isCrossRepository: true } })[0], /from a fork/);
  assert.match(without({ view: { headRefOid: "b".repeat(40) } })[0], /checks were not run on this commit/);
  assert.match(without({ view: { statusCheckRollup: green.map((entry) => (entry.name.includes("E2E (1/3)") ? { ...entry, conclusion: "FAILURE" } : entry)) } })[0], /checks are failure/);
  assert.match(without({ view: { statusCheckRollup: [] } })[0], /checks are pending/);
  assert.match(without({ ancestor: false })[0], /main moved/);
  // The checks ran on the merge commit with main: fine only when its tree is the tree of the head; otherwise they cannot vouch for it.
  assert.deepEqual(without({ checkedOut: "c".repeat(40), treeEquivalent: true }), []);
  assert.match(without({ checkedOut: "c".repeat(40), treeEquivalent: false })[0], /ran on cccccccc.*tree is not the tree of this commit/);
  assert.match(without({ checkedOut: undefined })[0], /could not be read/);
  assert.equal(landBlockers({ view: undefined, ancestor: true, sha }).length, 1);
  assert.equal(without({ view: { state: "CLOSED", baseRefName: "x" }, ancestor: false, checkedOut: "d".repeat(40) }).length, 4);
});

test("the checkout of a job is read from its log", () => {
  const sha = "b6b10213fac2ad830382bd3f2e7e281f528562b4";
  assert.equal(checkoutShaOf(`##[group]Checking out the ref\n[command]/usr/bin/git checkout --progress --force ${sha}\nHEAD is now at b6b10213 x`), sha);
  assert.equal(checkoutShaOf("[command]/usr/bin/git checkout --progress --force -B main refs/remotes/origin/main"), undefined);
  assert.equal(checkoutShaOf(undefined), undefined);
});

test("a delivery pushes one branch of its own, never main or a tag, and replaces a rebased branch only under a lease on what it saw", () => {
  const head = "HEAD:refs/heads/fix/x";
  assert.deepEqual(pushPlan({ branch: "fix/x", remoteSha: "", remoteIsAncestor: false }), { args: ["push", "--no-follow-tags", "--set-upstream", "origin", head], replaces: false });
  assert.deepEqual(pushPlan({ branch: "fix/x", remoteSha: "a".repeat(40), remoteIsAncestor: true }).replaces, false, "a branch that only grew is a plain push");
  const rebased = pushPlan({ branch: "fix/x", remoteSha: "a".repeat(40), remoteIsAncestor: false });
  assert.deepEqual(rebased.args, ["push", "--no-follow-tags", `--force-with-lease=refs/heads/fix/x:${"a".repeat(40)}`, "--set-upstream", "origin", head]);
  for (const branch of ["main", "master", "integration/next", "release/1.0", "gh-pages", "production", ""]) assert.ok(pushPlan({ branch, remoteSha: "", remoteIsAncestor: false }).refuse, branch);
});

test("the scripts cannot force main, push a tag or another branch, or touch the work of the author: what they run is written down and checked", async () => {
  const land = await read("scripts/land.mjs");
  const ready = await read("scripts/pr-ready.mjs");
  const code = (source) => source.split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
  // land: one push, of the commit to main, without force or tags.
  assert.deepEqual(code(land).match(/git\("push"[^)]*\)/g), ['git("push", "--no-follow-tags", "origin", `${sha}:refs/heads/main`)']);
  for (const word of ["--force", "--tags", "--delete", "--mirror", "--all", "reset", "clean", "checkout", "stash", "rebase", "branch -D"]) assert.ok(!code(land).includes(`"${word}"`) && !code(land).includes(`${word} `), `land does not use ${word}`);
  // pr-ready: its push is the plan of pushPlan, and nothing rewrites, resets or deletes the work of the author.
  assert.deepEqual(code(ready).match(/git\(\.\.\.plan\.args\)/g), ["git(...plan.args)"]);
  assert.equal(code(ready).includes('"push"'), false, "no push of its own");
  for (const word of ["--tags", "--delete", "--mirror", "--all", "reset", "clean", "checkout", "stash", "rebase", "refs/heads/main"]) assert.ok(!code(ready).includes(`"${word}"`), `pr-ready does not use ${word}`);
  // Arguments that are not options of land are refused before anything is asked of GitHub.
  for (const bad of ["--force", "--branch=x", "--tags"]) {
    const result = spawnSync(process.execPath, ["scripts/land.mjs", "1", bad], { cwd: new URL("..", import.meta.url), encoding: "utf8" });
    assert.equal(result.status, 1, bad);
    assert.match(result.stderr, /unknown argument/, bad);
  }
});

test("the landing is told by the workflows the push starts: done when every run completed, failed when one did not end well", () => {
  const run = (workflowName, status, conclusion = "") => ({ workflowName, status, conclusion, url: `https://example.invalid/${workflowName}` });
  assert.deepEqual(landingStatus([]), { done: false, failed: [], rows: [] });
  assert.equal(landingStatus([run("Deploy Narrarium Site", "in_progress"), run("CI", "completed", "success")]).done, false);
  assert.equal(landingStatus([run("Deploy Narrarium Site", "completed", "success"), run("Personal server", "completed", "skipped")]).done, true);
  const failed = landingStatus([run("Deploy Narrarium Site", "completed", "success"), run("Publish npm packages", "completed", "failure")]);
  assert.deepEqual(failed.failed.map((row) => row.name), ["Publish npm packages"]);
  assert.ok(LANDING_WORKFLOWS.includes("Publish npm packages") && LANDING_WORKFLOWS.includes("Deploy Narrarium Site"));
});

test("the flow is written where the sessions read it: AGENTS.md names the scripts and the rules, and the package scripts exist", async () => {
  const agents = await read("AGENTS.md");
  for (const text of ["pr:ready", "pr:land", "git push origin <sha>:refs/heads/main", "the PR is the verification", "publish base", "merge commit", "REQUIRED_CHECKS", "no force, no tag", "Vercel deployment is the only check left out"]) assert.ok(agents.includes(text), text);
  assert.ok(!/same sha the checks ran on|tested commit is the published one/.test(agents), "no claim that the pull request run is the same sha, without its conditions");
  const { scripts } = JSON.parse(await read("package.json"));
  assert.equal(scripts["pr:ready"], "node scripts/pr-ready.mjs");
  assert.equal(scripts["pr:land"], "node scripts/land.mjs");
  assert.match(scripts["dependency:check"], /scripts\/pr-flow\.test\.mjs/, "these tests run with the dependency check, as the lane tests do");
});

test("a failure of GitHub's own service is tried again, a refusal of the request is not", () => {
  for (const text of ["GraphQL: Something went wrong while executing your query on 2026-11-29T19:30:42Z.", "HTTP 502: Bad Gateway", "Post \"https://api.github.com/graphql\": net/http: TLS handshake timeout", "read: connection reset by peer"]) assert.equal(isTransientGhFailure(text), true, text);
  for (const text of ["GraphQL: Could not resolve to a PullRequest with the number of 99999.", "HTTP 422: Validation Failed", "a pull request for branch already exists", "gh: not logged in"]) assert.equal(isTransientGhFailure(text), false, text);
});
