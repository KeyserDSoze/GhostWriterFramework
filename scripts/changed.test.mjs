import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { affectedAreas, areaNames, loadAreaMap, packagesToTest, planChanged, root, ruleOf, skippedAreas, specsForAreas, workspacePackages } from "./changed.mjs";
import { specsOf } from "./e2e-shards.mjs";

const map = loadAreaMap();
const packages = workspacePackages();
const tracked = () => execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean);

// ---------------------------------------------------------------------------------------------
// The map cannot rot: a spec without an area, or a path without a rule, fails here
// ---------------------------------------------------------------------------------------------

test("every spec of e2e/ has its areas in e2e/areas.json, and the map names no spec that is gone", () => {
  const specs = readdirSync(new URL("../e2e/", import.meta.url)).filter((name) => name.endsWith(".spec.ts")).map((name) => `e2e/${name}`).sort();
  assert.deepEqual(Object.keys(map.specs).sort(), specs, "add the new spec to `specs` of e2e/areas.json, with the areas it is about");
  for (const [spec, areas] of Object.entries(map.specs)) assert.ok(Array.isArray(areas) && areas.length > 0 && areas.every((area) => /^[a-z]+$/.test(area)), spec);
  const suite = specsOf(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).scripts["test:e2e"]);
  assert.deepEqual([...suite].sort(), specs, "the specs of `test:e2e` and the files of e2e/ are the same");
});

test("every tracked file of the site, the packages, e2e, docs and the root has a rule: a new directory needs one, the map is never silently incomplete", () => {
  const uncovered = tracked().filter((file) => !/^e2e\/[^/]+\.spec\.ts$/.test(file) && !ruleOf(file, map));
  assert.deepEqual(uncovered.slice(0, 20), [], `${uncovered.length} tracked files have no rule in e2e/areas.json: add a prefix for them (areas, "all" for a shared path, or "none")`);
  for (const rule of map.paths) {
    assert.ok(rule.areas === "all" || rule.areas === "none" || (Array.isArray(rule.areas) && rule.areas.length > 0), rule.prefix);
    assert.ok(typeof rule.why === "string" && rule.why, `${rule.prefix} says why`);
    assert.ok(tracked().some((file) => file.startsWith(rule.prefix)), `${rule.prefix} matches a tracked file: a rule for a path that is gone is removed`);
  }
  assert.equal(new Set(map.paths.map((rule) => rule.prefix)).size, map.paths.length, "a prefix is ruled once");
  const known = new Set(Object.values(map.specs).flat());
  for (const rule of map.paths) if (Array.isArray(rule.areas)) for (const area of rule.areas) assert.ok(known.has(area), `${rule.prefix} names the area ${area}, which no spec is about`);
});

test("the shared paths are every area: the i18n, the stores, the router, the engine, the core, the build configuration and the manifests", () => {
  const all = areaNames(map);
  for (const file of ["src/narrarium-site/src/i18n/locales/en.ts", "src/narrarium-site/src/store/autopilotStore.ts", "src/narrarium-site/src/router/index.tsx", "src/narrarium-site/src/lib/x.ts", "src/narrarium-site/src/routes/appPages.ts", "src/narrarium-site/src/App.tsx",
    "packages/engine/src/autopilot/runner.ts", "packages/core/src/index.ts", "src/narrarium-site/vite.config.ts", "package.json", "package-lock.json", "playwright.config.ts", "e2e/helpers/site.ts", "e2e/areas.json", ".github/workflows/checks.yml"]) {
    const affected = affectedAreas([file], map);
    assert.equal(affected.all, true, file);
    assert.deepEqual([...affected.areas].sort(), all, file);
  }
});

test("a path with no rule is every area (when in doubt, everything), and a changed spec is its own areas", () => {
  const unknown = affectedAreas(["src/narrarium-site/src/brand-new-dir/x.ts"], map);
  assert.deepEqual([unknown.all, unknown.unmapped], [true, ["src/narrarium-site/src/brand-new-dir/x.ts"]]);
  const spec = affectedAreas(["e2e/costs-ledger.spec.ts"], map);
  assert.deepEqual([[...spec.areas], spec.all], [["costs"], false]);
  assert.deepEqual(affectedAreas(["e2e/not-in-the-map.spec.ts"], map).unmapped, ["e2e/not-in-the-map.spec.ts"], "a spec the map does not know is everything");
  const none = affectedAreas(["scripts/land.mjs", "src/auth-proxy/x.ts", "packages/sdk-typescript/src/index.ts", "src/narrarium-site/test-browser/x.test.tsx"], map);
  assert.deepEqual([none.areas.size, none.all], [0, false], "no spec depends on them");
});

test("the longest prefix wins: the public pages are the shell, the other pages are every area", () => {
  assert.equal(ruleOf("src/narrarium-site/src/pages/public/PublicBasics.tsx", map).areas.join(), "shell");
  assert.equal(ruleOf("src/narrarium-site/src/pages/CostsPage.tsx", map).areas, "all");
  assert.equal(ruleOf("src/narrarium-site/src/pwaManager.ts", map).areas.join(), "pwa,shell");
  assert.equal(ruleOf("src/narrarium-site/public/sw.js", map).areas.join(), "pwa,shell");
  assert.equal(ruleOf("src/narrarium-site/public/favicon.ico", map).areas.join(), "shell");
});

// ---------------------------------------------------------------------------------------------
// What runs for a change
// ---------------------------------------------------------------------------------------------

test("the specs of the areas a change can break, and what is skipped and why", () => {
  const plan = planChanged(["src/narrarium-site/src/costs/budgets.ts", "src/narrarium-site/test-browser/budgets.test.tsx"], map, packages);
  assert.deepEqual(plan.areas, ["costs"]);
  assert.deepEqual(plan.specs, ["e2e/costs-budgets.spec.ts", "e2e/costs-dashboard.spec.ts", "e2e/costs-ledger.spec.ts", "e2e/costs-leftovers.spec.ts"]);
  assert.equal(plan.all, false);
  assert.ok(plan.skipped.length >= 10 && plan.skipped.every((entry) => entry.why === "no changed path can break it" && entry.area !== "costs"));
  assert.deepEqual(plan.related, ["src/costs/budgets.ts", "test-browser/budgets.test.tsx"]);
  assert.equal(plan.site, true);
  assert.equal(plan.build, true);
  assert.deepEqual(plan.tests, [], "no package changed");
  // A changed spec runs itself, and the specs of its area.
  assert.deepEqual(specsForAreas(["pwa"], map, ["e2e/synopsis-apply.spec.ts"]), ["e2e/app-entry.spec.ts", "e2e/pwa-stale-loop.spec.ts", "e2e/pwa-update.spec.ts", "e2e/synopsis-apply.spec.ts"]);
  assert.equal(skippedAreas(affectedAreas(["src/narrarium-site/src/costs/x.ts"], map), map).some((entry) => entry.area === "costs"), false);
});

test("a change that touches only documents or scripts builds nothing, tests no package and needs no spec", () => {
  const plan = planChanged(["scripts/land.mjs", "src/auth-proxy/worker.ts"], map, packages);
  assert.deepEqual([plan.site, plan.build, plan.tests, plan.specs, plan.areas], [false, false, [], [], []]);
  const docs = planChanged(["docs/guide-1-how-it-works.en.md", "packages/engine/README.md"], map, packages);
  assert.deepEqual(docs.tests, [], "a README is no code");
  assert.deepEqual([docs.areas, docs.all], [["shell"], false], "documents only reach the pages that show them");
});

test("the packages to test are the ones that changed and the ones that depend on them: core → all of them, engine → the server and the site", () => {
  const names = (files) => packagesToTest(files, packages).map((entry) => `${entry.name}:${entry.because.split(" ")[0]}`);
  assert.deepEqual(names(["packages/engine/src/autopilot/runner.ts"]), ["narrarium-engine:changed", "narrarium-server:depends", "narrarium-site:depends"]);
  const core = names(["packages/core/src/index.ts"]);
  assert.deepEqual(core.map((entry) => entry.split(":")[0]).sort(), ["create-narrarium-book", "narrarium", "narrarium-astro-reader", "narrarium-engine", "narrarium-mcp-server", "narrarium-sdk", "narrarium-server", "narrarium-site"]);
  assert.deepEqual(names(["packages/server/src/server.ts"]), ["narrarium-server:changed"], "nothing depends on the server");
  assert.deepEqual(names(["packages/sdk-typescript/test/x.test.mjs"]), ["narrarium-sdk:changed"]);
  assert.deepEqual(names(["src/narrarium-site/src/App.tsx"]), ["narrarium-site:changed"]);
  assert.deepEqual(names(["packages/core/README.md", "docs/x.md", "scripts/x.mjs"]), []);
  const plan = planChanged(["packages/engine/src/autopilot/runner.ts"], map, packages);
  assert.deepEqual(plan.tests.map((entry) => entry.name), ["narrarium-engine", "narrarium-server"], "the site's own tests are the site's part of the plan");
  assert.equal(plan.site, true, "the site depends on the engine: its typecheck and unit tests run");
  assert.deepEqual(plan.related, [], "no component test imports the engine's sources");
  assert.equal(plan.all, true);
});

test("check:changed says what it ran and what it left out, and the scripts are in package.json and AGENTS.md", () => {
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts["check:changed"], "node scripts/check-changed.mjs");
  assert.equal(scripts["test:related"], "node scripts/check-changed.mjs --parts related");
  assert.match(scripts["dependency:check"], /scripts\/changed\.test\.mjs/);
  const output = execFileSync(process.execPath, ["scripts/check-changed.mjs", "--dry-run", "--base", "HEAD"], { cwd: root, encoding: "utf8" });
  assert.match(output, /^(check:changed of |check:changed: nothing changed)/);
  const agents = readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8");
  for (const text of ["check:changed", "test:related", "e2e/areas.json"]) assert.ok(agents.includes(text), text);
});
