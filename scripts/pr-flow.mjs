// The delivery flow of a change (AGENTS.md, "Release lanes"): the pull request is the verification, and what it verified is what is landed.
// This module holds what `scripts/pr-ready.mjs` (the author) and `scripts/land.mjs` (the coordinator) decide, as pure functions that scripts/pr-flow.test.mjs checks;
// the two scripts only run git, npm and gh around them.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

/** The room (bytes) a budget must leave under BOTH builds of the site (at `/` and at the publish base `/GhostWriterFramework/`): the publication fails on the larger build. */
export const MIN_BUDGET_ROOM = 1_500;
/** The preload map of the entry has a small limit of its own (assert-production-bundle.mjs): its room is kept above this, not above MIN_BUDGET_ROOM. */
export const MIN_PRELOAD_ROOM = 150;
/**
 * The text of a document is a chunk fetched when it is opened, the same at both bases (the engine's README is kept within a few dozen bytes of its limit on purpose): the build
 * asserts it stays under its limit, and no more room is asked for it.
 */
export const MIN_DOCUMENT_ROOM = 0;

/** The paths whose change makes a build of the site, with its budgets, worth running before a pull request. */
export function touchesSiteBuild(files) {
  return (files ?? []).some((file) => /^(src\/narrarium-site\/|packages\/(engine|core|astro-reader|create-narrarium-book)\/|package\.json$|package-lock\.json$|tsconfig\.base\.json$)/.test(file));
}

/** Every budget of a `dist/bundle-report.json` with what it measures and the room it leaves, as [{ name, kind, used, limit, room }]. */
export function budgetRooms(report) {
  const rows = [];
  const add = (name, kind, used, limit) => {
    if (typeof used === "number" && typeof limit === "number") rows.push({ name, kind, used, limit, room: limit - used });
  };
  const pair = (name, current, budget) => {
    add(name, "raw", current?.rawBytes, budget?.rawBytes);
    add(name, "gzip", current?.gzipBytes, budget?.gzipBytes);
  };
  const { current = {}, budgets = {} } = report ?? {};
  pair("entry", current.entry, budgets.entry);
  pair("initial graph", current.initialGraph, budgets.initialGraph);
  pair("entry preload map", current.entryPreload, budgets.entryPreload);
  for (const [route, budget] of Object.entries(budgets.routes ?? {})) pair(`route ${route}`, current.routes?.[route], budget);
  pair("largest document", current.documents?.largest, budgets.document);
  return rows;
}

/** The budgets that leave less room than they must, for one build: [{ name, kind, used, limit, room, needed }]. */
export function tightBudgets(report, { minRoom = MIN_BUDGET_ROOM, minPreloadRoom = MIN_PRELOAD_ROOM, minDocumentRoom = MIN_DOCUMENT_ROOM } = {}) {
  const needed = (name) => (name === "entry preload map" ? minPreloadRoom : name === "largest document" ? minDocumentRoom : minRoom);
  return budgetRooms(report)
    .map((row) => ({ ...row, needed: needed(row.name) }))
    .filter((row) => row.room < row.needed);
}

/** The words that say a tight budget, for the output of pr-ready. */
export function describeTight(base, rows) {
  return rows.map((row) => `${base}: ${row.name} ${row.kind} ${row.used}/${row.limit}, ${row.room} bytes of room, ${row.needed} needed`);
}

/**
 * The checks a pull request must have, by the name they carry in `statusCheckRollup` (the job of ci.yml, "Checks", calling checks.yml). scripts/pr-flow.test.mjs derives this list from
 * those two workflows, so a job added, renamed or removed there fails the tests until this list says so: the aggregate job alone is not trusted, each of these must be there and have succeeded.
 */
export const REQUIRED_CHECKS = [
  "Checks / Dependency policy",
  "Checks / Packages (build, types, tests)",
  "Checks / Personal server (build, tests)",
  "Checks / Bundle budgets at the publish base",
  "Checks / Site (typecheck, unit tests)",
  ...[1, 2, 3, 4].map((shard) => `Checks / Site component tests (${shard}/4)`),
  "Checks / Site component tests (all shards, coverage gate)",
  ...[1, 2, 3].map((shard) => `Checks / E2E (${shard}/3)`),
  ...[1, 2].map((shard) => `Checks / E2E layout 2 (${shard}/2)`),
  "Checks / E2E (GitHub Pages basename)",
  "Checks / All checks passed",
];
/**
 * What is known to fail on every commit of main and is not ours: the Vercel deployment of the repository (it fails on main as well). Only these two names are left out, by name, and they are
 * always reported; every other failing or unknown check, from a workflow or from any integration, counts.
 */
export const EXCLUDED_EXTERNAL = ["Vercel", "Vercel Preview Comments"];

/**
 * The checks of a commit, as `gh pr view --json statusCheckRollup` gives them, in one word: "success", "failure" or "pending". Green means: every required check (REQUIRED_CHECKS, of the workflow
 * `CI`) is there and succeeded, the aggregate "All checks passed" included, and no other check failed. A check outside the list that failed is a failure, never ignored; one that is still running
 * keeps the verdict pending. `excluded` lists the two known outside checks with their state, so that the report says it.
 */
export function checksVerdict(rollup, { required = REQUIRED_CHECKS } = {}) {
  const all = Array.isArray(rollup) ? rollup : [];
  const name = (entry) => String(entry.name ?? entry.context ?? "");
  const state = (entry) => String(entry.conclusion || entry.state || entry.status || "").toUpperCase();
  const excluded = all.filter((entry) => EXCLUDED_EXTERNAL.includes(name(entry))).map((entry) => `${name(entry)}: ${state(entry).toLowerCase() || "unknown"}`);
  const counted = all.filter((entry) => !EXCLUDED_EXTERNAL.includes(name(entry)));
  const PENDING = ["", "QUEUED", "IN_PROGRESS", "PENDING", "WAITING", "REQUESTED", "EXPECTED"];
  const FAILED = ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"];
  const failed = counted.filter((entry) => FAILED.includes(state(entry)));
  if (failed.length) return { verdict: "failure", names: failed.map(name), excluded };
  const pending = counted.filter((entry) => PENDING.includes(state(entry)));
  const byName = new Map(counted.filter((entry) => entry.workflowName === "CI").map((entry) => [name(entry), entry]));
  const missing = required.filter((wanted) => !byName.has(wanted));
  if (pending.length || missing.length) return { verdict: "pending", names: [...pending.map(name), ...missing.map((wanted) => `${wanted} (not reported yet)`)], excluded };
  // Skipped, neutral or anything else that is not a success on a required check is not green.
  const notSuccess = required.filter((wanted) => state(byName.get(wanted)) !== "SUCCESS");
  if (notSuccess.length) return { verdict: "failure", names: notSuccess, excluded };
  return { verdict: "success", names: [], excluded };
}

/** The commit a job of checks.yml checked out, from its log: `git checkout --progress --force <sha>`. Undefined when the log does not say. */
export function checkoutShaOf(log) {
  return /git checkout --progress --force ([0-9a-f]{40})/.exec(String(log ?? ""))?.[1];
}

/**
 * Whether a pull request may be landed. The commit pushed to main is `sha`, the head of the pull request, and the claim is exactly this: the checks ran on the TREE of that commit, and the
 * commit is a fast-forward of the CURRENT origin/main, so the tree that lands is the tree that was checked, on the base it was made for. The first part is shown, not assumed, in one of two
 * ways: a job of the checks checked out `sha` itself (`checkedOut`), or it checked out another commit (the merge commit GitHub makes of the head with main) whose tree is the very tree of
 * `sha` (`treeEquivalent`, compared by the caller). Refused unless: the pull request is open, against main, from this repository; its head is `sha`; the checks are green on it
 * (checksVerdict); one of those two holds; and `ancestor` (origin/main is an ancestor of `sha`).
 */
export function landBlockers({ view, ancestor, sha, checkedOut, treeEquivalent }) {
  const blockers = [];
  if (!view) return ["the pull request cannot be read"];
  if (view.state !== "OPEN") blockers.push(`the pull request is ${String(view.state).toLowerCase()}, not open`);
  if (view.baseRefName !== "main") blockers.push(`its base is ${view.baseRefName}, not main`);
  if (view.isCrossRepository) blockers.push("it comes from a fork: its checks do not run with this repository's workflows and secrets");
  if (sha && view.headRefOid !== sha) blockers.push(`the head of the pull request is ${view.headRefOid}, not ${sha}: the checks were not run on this commit`);
  const checks = checksVerdict(view.statusCheckRollup);
  if (checks.verdict !== "success") blockers.push(`the checks are ${checks.verdict}${checks.names.length ? ` (${checks.names.join(", ")})` : ""}`);
  if (sha && checkedOut !== sha && !treeEquivalent) {
    blockers.push(checkedOut
      ? `the checks ran on ${checkedOut}, not on this commit, and its tree is not the tree of this commit: they cannot vouch for it`
      : "the commit the checks ran on could not be read from their log: they cannot vouch for this commit");
  }
  if (!ancestor) blockers.push("main moved: the commit is not a fast-forward of origin/main (rebase it, bump again, and let the checks run again)");
  return blockers;
}

/** The branches a delivery never pushes to, and the refspec it pushes with: one branch of its own, never a tag, never everything. */
export const PROTECTED_BRANCHES = /^(main|master|integration\/.+|release\/.+|gh-pages|production)$/;
export function pushPlan({ branch, remoteSha, remoteIsAncestor }) {
  if (!branch || PROTECTED_BRANCHES.test(branch)) return { refuse: `${branch || "HEAD"} is not a branch of a delivery: never push there` };
  const refspec = `HEAD:refs/heads/${branch}`;
  const flags = ["--no-follow-tags"];
  // A branch that was rebased after it was pushed is replaced, but only if it still is what was last seen on the remote (the lease names that commit): somebody else's push is never overwritten.
  if (remoteSha && !remoteIsAncestor) flags.push(`--force-with-lease=refs/heads/${branch}:${remoteSha}`);
  return { args: ["push", ...flags, "--set-upstream", "origin", refspec], replaces: Boolean(remoteSha && !remoteIsAncestor) };
}

/** The workflows that follow a push to main, by name, and how a list of runs of one commit stands: [{ name, status, conclusion, url }] → { done, failed, rows }. */
export const LANDING_WORKFLOWS = ["Deploy Narrarium Site", "CI", "Personal server", "Publish npm packages", "Publish narrarium-server", "Deploy auth proxy"];
export function landingStatus(runs) {
  const rows = (runs ?? []).map((run) => ({ name: run.workflowName ?? run.name, status: run.status, conclusion: run.conclusion || "", url: run.url ?? "" }));
  const done = rows.length > 0 && rows.every((row) => row.status === "completed");
  const failed = rows.filter((row) => row.status === "completed" && !["success", "skipped", "neutral"].includes(row.conclusion));
  return { done, failed, rows };
}

// ---------------------------------------------------------------------------------------------
// git and gh, for the two scripts
// ---------------------------------------------------------------------------------------------

export const run = (command, args, options = {}) => execFileSync(command, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...options }).trim();
export const git = (...args) => run("git", args);
/** A failure of GitHub's own service, not of the request: tried again, since a delivery should not be lost to a 502 or a GraphQL hiccup. */
export const isTransientGhFailure = (text) => /Something went wrong while executing your query|HTTP 5\d\d|502 Bad Gateway|503 Service|504 Gateway|timeout|timed out|ECONNRESET|ETIMEDOUT|EAI_AGAIN|connection reset|unexpected EOF/i.test(String(text));
export const gh = (...args) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return run("gh", args, { stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      if (attempt >= 4 || !isTransientGhFailure(`${error.stderr ?? ""}${error.stdout ?? ""}${error.message}`)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000 * attempt);
    }
  }
};
export const tryRun = (command, args) => {
  try {
    return { ok: true, out: run(command, args, { stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (error) {
    return { ok: false, out: String(error.stdout ?? "") + String(error.stderr ?? error.message) };
  }
};
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Build the site at both bases, the way the checks do (at `/`) and the way the publication does (at `/GhostWriterFramework/`: no SITE_BASE, the base vite.config.ts takes from GitHub Actions
 * and the repository), each with its budgets asserted by the build, and answer the budgets that leave too little room: [{ base, rows }]. `say(title)` announces a build.
 * Throws an Error with the name of the build that failed (a budget over its limit is in the build's own output).
 */
export function buildBothBases(root, say = () => undefined) {
  const { SITE_BASE: _site, DOCS_BASE: _docs, ...clean } = process.env;
  const win = process.platform === "win32";
  const build = (title, env) => {
    say(title);
    const result = spawnSync("npm", ["run", "build", "-w", "narrarium-site"], { cwd: root, stdio: "inherit", env, shell: win });
    if (result.status !== 0) throw new Error(`the build failed at "${title}": its output is above (a budget over its limit is told there)`);
    return JSON.parse(readFileSync(path.join(root, "src/narrarium-site/dist/bundle-report.json"), "utf8"));
  };
  say("Prerequisites (core, engine, reader CLI, book scaffolder)");
  if (spawnSync("npm", ["run", "build:prerequisites"], { cwd: root, stdio: "inherit", shell: win }).status !== 0) throw new Error("the prerequisites did not build");
  return [
    { base: "/", rows: tightBudgets(build("Site build at /, with its budgets", { ...clean, SITE_BASE: "/" })) },
    { base: "/GhostWriterFramework/", rows: tightBudgets(build("Site build at the publish base /GhostWriterFramework/, with its budgets", { ...clean, CI: "true", GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "KeyserDSoze/GhostWriterFramework" })) },
  ];
}
