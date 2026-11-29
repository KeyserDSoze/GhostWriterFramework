// `npm run check:changed` and `npm run test:related`: development feedback that runs what the change touches, in minutes, and says what it ran and what it left out and why.
// It NEVER replaces the full checks: they run on every pull request (`npm run pr:ready`), and a green check:changed is not a reason to skip them.
//   related  the tests of the changed code: the site's unit tests and the component tests related to the changed files (`vitest related`), and the tests of every package that changed
//            or depends on one that did (core → all of them, engine → the server and the site)
//   types    the typecheck of the site and its tests, and of the packages that changed
//   build    the site built at BOTH bases (`/` and the publish base) with its budgets, when what the site bundles changed
//   e2e      the E2E specs of the areas the changed paths can break (e2e/areas.json); a shared path is every area, and then only the smoke subset runs here (the PR runs the rest)
// The change is the range from --base (default: where HEAD left origin/main) to HEAD, plus what is not committed. Options: --parts <list>, --base <ref>, --e2e <areas|smoke|none>, --dry-run (print the plan).
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAreaMap, planChanged, workspacePackages } from "./changed.mjs";
import { buildBothBases, describeTight } from "./pr-flow.mjs";
import { knownCommit } from "./release-lane.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : fallback;
};
const PARTS = ["related", "types", "build", "e2e"];
const parts = option("parts", PARTS.join(",")).split(",").map((part) => part.trim()).filter(Boolean);
for (const part of parts) if (!PARTS.includes(part)) throw new Error(`Unknown part "${part}": use ${PARTS.join(", ")}.`);
const e2eMode = option("e2e", "areas");
if (!["areas", "smoke", "none"].includes(e2eMode)) throw new Error(`--e2e is areas, smoke or none, not ${e2eMode}.`);

const git = (...command) => execFileSync("git", command, { cwd: root, encoding: "utf8" }).trim();
const base = option("base", (() => {
  try {
    return git("merge-base", "HEAD", "origin/main");
  } catch {
    return "HEAD^";
  }
})());
if (!knownCommit(base)) throw new Error(`The base ${base} is not a commit here: pass --base <ref>.`);

// What is committed since the base, and what is not committed yet (modified, added, renamed, deleted, untracked).
const committed = git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean);
const pending = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean).map((line) => line.slice(3).split(" -> ").pop());
const files = [...new Set([...committed, ...pending])].sort();
if (!files.length) {
  console.log(`check:changed: nothing changed since ${base.slice(0, 12)}: nothing to check.`);
  process.exit(0);
}

const map = loadAreaMap();
const plan = planChanged(files, map, workspacePackages());
const sitePath = path.join(root, "src", "narrarium-site");
const relatedTargets = plan.related.filter((file) => existsSync(path.join(sitePath, file)));
// A shared path is every area: the whole suite is the pull request's job, and here the smoke subset stands for it.
const e2eSpecs = e2eMode === "none" ? [] : e2eMode === "smoke" || (plan.all && e2eMode === "areas") ? "smoke" : plan.specs;

console.log(`check:changed of ${base.slice(0, 12)}..HEAD${pending.length ? " + uncommitted" : ""}: ${files.length} files`);
const why = plan.via.filter((entry, index, list) => list.findIndex((other) => other.rule === entry.rule) === index).slice(0, 8);
console.log(`  the paths map to: ${why.map((entry) => `${entry.rule} → ${entry.areas === "all" ? "every area" : Array.isArray(entry.areas) ? entry.areas.join("+") || "no spec" : "no spec"}`).join("; ")}`);
console.log(`  packages tested: ${plan.tests.length ? plan.tests.map((entry) => `${entry.name} (${entry.because})`).join(", ") : "none"}`);
console.log(`  site: ${plan.site ? `typecheck, unit tests, ${relatedTargets.length ? `${relatedTargets.length} files for the related component tests` : "no source or test file of the site changed: no component test is related"}` : "not touched"}`);
console.log(`  build with budgets at both bases: ${plan.build ? "yes" : "no (nothing the site bundles changed)"}`);
console.log(`  E2E areas affected: ${plan.areas.length ? plan.areas.join(", ") : "none"}${plan.all ? " (a shared path: every area)" : ""}`);
console.log(`  E2E specs: ${e2eSpecs === "smoke" ? `the smoke subset (${plan.all ? "every area is affected: the full suite is the pull request's" : "asked for"})` : e2eSpecs.length ? e2eSpecs.join(", ") : "none"}`);
if (plan.skipped.length && !plan.all) console.log(`  areas skipped: ${plan.skipped.map((entry) => entry.area).join(", ")} (${plan.skipped[0].why})`);
if (plan.unmapped.length) console.log(`  no rule in e2e/areas.json for: ${plan.unmapped.join(", ")} (taken as every area)`);
if (plan.site && plan.tests.some((entry) => entry.name === "narrarium-engine") && !relatedTargets.length) console.log("  note: the site's component tests import the built engine, not its sources: they are not related to an engine change here; the pull request runs them all.");
if (flag("dry-run")) process.exit(0);

const run = (title, command, commandArgs, { cwd = root, env = {} } = {}) => {
  const started = Date.now();
  console.log(`\n### ${title}\n$ ${[command, ...commandArgs].join(" ")}`);
  const result = spawnSync(command, commandArgs, { cwd, stdio: "inherit", env: { ...process.env, ...env }, shell: process.platform === "win32" });
  const seconds = ((Date.now() - started) / 1000).toFixed(0);
  if (result.status !== 0) {
    console.error(`\ncheck:changed FAILED at "${title}" after ${seconds} s.`);
    process.exit(result.status ?? 1);
  }
  console.log(`### ${title}: ok (${seconds} s)`);
};

const started = Date.now();
// buildBothBases builds them first when the site is built at both bases.
const needsBuilt = (plan.site || plan.tests.length || (parts.includes("e2e") && e2eSpecs.length)) && !(parts.includes("build") && plan.build);
if (needsBuilt) run("Build core, engine, reader CLI and book scaffolder", "npm", ["run", "build:prerequisites"]);
if (parts.includes("types")) {
  if (plan.site) run("Typecheck of the site and its tests", "npm", ["run", "test:typecheck", "-w", "narrarium-site"]);
  for (const entry of plan.tests) run(`Validate ${entry.name}`, "npm", ["run", "validate", "-w", entry.name, "--if-present"]);
}
if (parts.includes("related")) {
  for (const entry of plan.tests) run(`Tests of ${entry.name} (${entry.because})`, "npm", ["run", "test", "-w", entry.name]);
  if (plan.site) {
    run("Unit tests of the site", "npm", ["run", "test:unit", "-w", "narrarium-site"]);
    if (relatedTargets.length) run(`Component tests related to ${relatedTargets.length} changed files`, "npx", ["vitest", "related", "--run", "--passWithNoTests", ...relatedTargets], { cwd: sitePath });
  }
}
if (parts.includes("build") && plan.build) {
  let built;
  try {
    built = buildBothBases(root, (title) => console.log(`\n### ${title}`));
  } catch (error) {
    console.error(`\ncheck:changed FAILED: ${error.message}.`);
    process.exit(1);
  }
  const tight = built.flatMap(({ base: at, rows }) => describeTight(`at ${at}`, rows));
  if (tight.length) {
    console.error(`\ncheck:changed FAILED: a budget leaves too little room:\n  ${tight.join("\n  ")}`);
    process.exit(1);
  }
  console.log("\n### Every budget holds at both bases with room to spare.");
}
if (parts.includes("e2e") && e2eSpecs.length) {
  run("E2E build", "npm", ["run", "test:e2e:build"], { env: { SITE_BASE: "/" } });
  if (e2eSpecs === "smoke") run("Smoke E2E", "npm", ["run", "test:e2e:smoke"], { env: { SITE_BASE: "/" } });
  else run(`E2E of the areas ${plan.areas.join(", ")} (${e2eSpecs.length} specs)`, "npx", ["playwright", "test", "--config=playwright.config.ts", ...e2eSpecs], { env: { SITE_BASE: "/" } });
}
console.log(`\ncheck:changed passed (${parts.join(", ")}) in ${((Date.now() - started) / 60000).toFixed(1)} min. It does not replace the full checks: npm run pr:ready runs them on the pull request.`);
