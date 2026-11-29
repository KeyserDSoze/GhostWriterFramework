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
 * The GitHub Actions checks of a commit, as `gh pr view --json statusCheckRollup` gives them, in one word: "success", "failure" or "pending", with the names that explain it.
 * Only what a workflow of this repository reports counts (a check run with a `workflowName`): an outside integration (the Vercel deployment, which fails on main too) is listed
 * in `ignored`, and decides nothing.
 */
export function checksVerdict(rollup, { required = "All checks passed" } = {}) {
  const all = Array.isArray(rollup) ? rollup : [];
  const counted = all.filter((entry) => entry.workflowName);
  const ignored = all.filter((entry) => !entry.workflowName).map((entry) => String(entry.name ?? entry.context ?? ""));
  const name = (entry) => String(entry.name ?? entry.context ?? "");
  const state = (entry) => String(entry.conclusion || entry.state || entry.status || "").toUpperCase();
  const pending = counted.filter((entry) => ["", "QUEUED", "IN_PROGRESS", "PENDING", "WAITING", "REQUESTED"].includes(state(entry)));
  const failed = counted.filter((entry) => ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"].includes(state(entry)));
  const gate = counted.find((entry) => name(entry).endsWith(required));
  if (failed.length) return { verdict: "failure", names: failed.map(name), ignored };
  if (pending.length || !counted.length) return { verdict: "pending", names: pending.map(name), ignored };
  if (!gate) return { verdict: "pending", names: [`${required} (not reported yet)`], ignored };
  if (state(gate) !== "SUCCESS") return { verdict: "failure", names: [name(gate)], ignored };
  return { verdict: "success", names: [], ignored };
}

/**
 * Whether a pull request may be landed: open, against main, its checks green on exactly the commit that will be pushed, and that commit a fast-forward of main
 * (`ancestor`: origin/main is an ancestor of it). `view` is `gh pr view --json state,baseRefName,headRefOid,statusCheckRollup`. Returns the reasons it may not.
 */
export function landBlockers({ view, ancestor, sha }) {
  const blockers = [];
  if (!view) return ["the pull request cannot be read"];
  if (view.state !== "OPEN") blockers.push(`the pull request is ${String(view.state).toLowerCase()}, not open`);
  if (view.baseRefName !== "main") blockers.push(`its base is ${view.baseRefName}, not main`);
  if (sha && view.headRefOid !== sha) blockers.push(`the head of the pull request is ${view.headRefOid}, not ${sha}: the checks were not run on this commit`);
  const checks = checksVerdict(view.statusCheckRollup);
  if (checks.verdict !== "success") blockers.push(`the checks are ${checks.verdict}${checks.names.length ? ` (${checks.names.join(", ")})` : ""}`);
  if (!ancestor) blockers.push("main moved: the commit is not a fast-forward of origin/main (rebase it, bump again, and let the checks run again)");
  return blockers;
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
export const gh = (...args) => run("gh", args);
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
