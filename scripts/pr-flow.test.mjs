import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { LANDING_WORKFLOWS, MIN_BUDGET_ROOM, budgetRooms, checksVerdict, describeTight, landBlockers, landingStatus, tightBudgets, touchesSiteBuild } from "./pr-flow.mjs";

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

const check = (name, conclusion, status = "COMPLETED") => ({ __typename: "CheckRun", name, status, conclusion, workflowName: "CI" });

test("the checks of a pull request are green only when every one ended well and the gate job of the full checks is among them", () => {
  const green = [check("Checks / Dependency policy", "SUCCESS"), check("Checks / E2E (1/3)", "SUCCESS"), check("Checks / All checks passed", "SUCCESS"), check("Checks / Site component tests (1/4)", "SKIPPED")];
  assert.deepEqual(checksVerdict(green), { verdict: "success", names: [], ignored: [] });
  assert.deepEqual(checksVerdict([...green, check("Checks / E2E (2/3)", "FAILURE")]), { verdict: "failure", names: ["Checks / E2E (2/3)"], ignored: [] });
  assert.equal(checksVerdict([...green, check("Checks / Packages", "", "IN_PROGRESS")]).verdict, "pending");
  assert.equal(checksVerdict([check("Checks / Dependency policy", "SUCCESS")]).verdict, "pending", "the gate job has not reported: not green");
  assert.equal(checksVerdict([]).verdict, "pending", "nothing reported yet");
  assert.equal(checksVerdict(undefined).verdict, "pending");
  assert.equal(checksVerdict([check("Checks / All checks passed", "CANCELLED")]).verdict, "failure");
  // The Vercel deployment is an outside integration that fails on main as well: it is told, and decides nothing.
  const vercel = [{ __typename: "StatusContext", context: "Vercel", state: "FAILURE" }, { __typename: "CheckRun", name: "Vercel Preview Comments", status: "COMPLETED", conclusion: "FAILURE", workflowName: "" }];
  assert.deepEqual(checksVerdict([...vercel, ...green]), { verdict: "success", names: [], ignored: ["Vercel", "Vercel Preview Comments"] });
  assert.equal(checksVerdict(vercel).verdict, "pending", "only outside statuses: nothing of the workflows yet");
});

test("landing is refused unless the pull request is open on main, its head is the commit, the checks are green on it, and it is a fast-forward of main", () => {
  const sha = "a".repeat(40);
  const view = { state: "OPEN", baseRefName: "main", headRefOid: sha, statusCheckRollup: [check("Checks / All checks passed", "SUCCESS")] };
  assert.deepEqual(landBlockers({ view, ancestor: true, sha }), []);
  assert.match(landBlockers({ view: { ...view, state: "MERGED" }, ancestor: true, sha })[0], /merged, not open/);
  assert.match(landBlockers({ view: { ...view, baseRefName: "integration/next" }, ancestor: true, sha })[0], /base is integration\/next/);
  assert.match(landBlockers({ view: { ...view, headRefOid: "b".repeat(40) }, ancestor: true, sha })[0], /checks were not run on this commit/);
  assert.match(landBlockers({ view: { ...view, statusCheckRollup: [check("Checks / All checks passed", "FAILURE")] }, ancestor: true, sha })[0], /checks are failure/);
  assert.match(landBlockers({ view: { ...view, statusCheckRollup: [] }, ancestor: true, sha })[0], /checks are pending/);
  assert.match(landBlockers({ view, ancestor: false, sha })[0], /main moved/);
  assert.equal(landBlockers({ view: undefined, ancestor: true, sha }).length, 1);
  assert.equal(landBlockers({ view: { ...view, state: "CLOSED", baseRefName: "x" }, ancestor: false, sha }).length, 3);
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
  for (const text of ["pr:ready", "pr:land", "git push origin <sha>:main", "the PR is the verification", "publish base"]) assert.ok(agents.includes(text), text);
  const { scripts } = JSON.parse(await read("package.json"));
  assert.equal(scripts["pr:ready"], "node scripts/pr-ready.mjs");
  assert.equal(scripts["pr:land"], "node scripts/land.mjs");
  assert.match(scripts["dependency:check"], /scripts\/pr-flow\.test\.mjs/, "these tests run with the dependency check, as the lane tests do");
});
