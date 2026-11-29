// What a change touches, for the development feedback of `npm run check:changed` and `npm run test:related` (scripts/check-changed.mjs): the packages whose tests to run (and of the
// packages that depend on them), the files of the site the related component tests start from, and the E2E areas that can break (e2e/areas.json). It is feedback while developing and NEVER
// replaces the full checks, which stay mandatory on every pull request (AGENTS.md, "Delivery: the PR is the verification"). Pure functions: scripts/changed.test.mjs checks them and the map.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { touchesSiteBuild } from "./pr-flow.mjs";
import { siteTestTargets } from "./release-lane.mjs";

export const root = fileURLToPath(new URL("..", import.meta.url));

export function loadAreaMap(file = path.join(root, "e2e/areas.json")) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The areas of the map, from its specs and from what its paths name. */
export function areaNames(map) {
  return [...new Set([...Object.values(map.specs).flat(), ...map.paths.flatMap((rule) => (Array.isArray(rule.areas) ? rule.areas : []))])].sort();
}

/** The rule of a path: the longest matching prefix, or undefined (a path without a rule: the caller takes everything). */
export function ruleOf(file, map) {
  let best;
  for (const rule of map.paths) if (file.startsWith(rule.prefix) && (!best || rule.prefix.length > best.prefix.length)) best = rule;
  return best;
}

/**
 * The E2E areas a set of changed files can break: `{ areas: Set, all, none, via: [{ file, rule, areas }], unmapped: [] }`. A changed spec is its own areas; a path whose rule says "all" (or that has
 * no rule) makes every area affected; "none" touches no spec. `all` is true when the whole suite is affected.
 */
export function affectedAreas(files, map) {
  const areas = new Set();
  const via = [];
  const unmapped = [];
  let all = false;
  for (const file of files) {
    if (/^e2e\/[^/]+\.spec\.ts$/.test(file)) {
      const own = map.specs[file] ?? [];
      own.forEach((area) => areas.add(area));
      if (!map.specs[file]) {
        all = true;
        unmapped.push(file);
      }
      via.push({ file, rule: "the spec itself", areas: own });
      continue;
    }
    const rule = ruleOf(file, map);
    if (!rule) {
      all = true;
      unmapped.push(file);
      via.push({ file, rule: "no rule: everything", areas: "all" });
    } else {
      if (rule.areas === "all") all = true;
      else if (Array.isArray(rule.areas)) rule.areas.forEach((area) => areas.add(area));
      via.push({ file, rule: rule.why ?? rule.prefix, areas: rule.areas });
    }
  }
  if (all) areaNames(map).forEach((area) => areas.add(area));
  return { areas, all, via, unmapped };
}

/** The spec files that cover the areas: the specs whose areas meet them (plus every changed spec), in the order of the map. */
export function specsForAreas(areas, map, files = []) {
  const wanted = new Set(areas);
  const changed = new Set(files);
  return Object.entries(map.specs).filter(([spec, own]) => changed.has(spec) || own.some((area) => wanted.has(area))).map(([spec]) => spec);
}

/** What check:changed leaves out, and why: the areas no changed path maps to, and the specs of the files the map does not know. */
export function skippedAreas(affected, map) {
  return areaNames(map).filter((area) => !affected.areas.has(area)).map((area) => ({ area, why: "no changed path can break it" }));
}

/** The workspace packages from their package.json: [{ name, dir, dependsOn: [names] }]. */
export function workspacePackages(rootDir = root) {
  const dirs = readdirSync(path.join(rootDir, "packages"), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `packages/${entry.name}`);
  const all = [...dirs, "src/narrarium-site"].map((dir) => ({ dir, json: JSON.parse(readFileSync(path.join(rootDir, dir, "package.json"), "utf8")) }));
  const names = new Set(all.map((entry) => entry.json.name));
  return all.map(({ dir, json }) => ({ name: json.name, dir, dependsOn: Object.keys({ ...json.dependencies, ...json.devDependencies, ...json.peerDependencies }).filter((dependency) => names.has(dependency)) }));
}

/** The packages whose own tests run for the changed files, and the ones that depend on them: core → every package, engine → the server and the site. A README or a doc is no code. */
export function packagesToTest(files, packages) {
  const changed = new Set();
  for (const file of files) {
    if (/\.md$/i.test(file)) continue;
    const owner = packages.filter((entry) => file.startsWith(`${entry.dir}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
    if (owner) changed.add(owner.name);
  }
  const touched = new Set(changed);
  for (let grew = true; grew;) {
    grew = false;
    for (const entry of packages) if (!touched.has(entry.name) && entry.dependsOn.some((dependency) => touched.has(dependency))) (touched.add(entry.name), (grew = true));
  }
  return packages.filter((entry) => touched.has(entry.name)).map((entry) => ({ name: entry.name, dir: entry.dir, because: changed.has(entry.name) ? "changed" : `depends on ${entry.dependsOn.filter((dependency) => touched.has(dependency)).join(", ")}` }));
}

/**
 * The plan of a change: what to run and what is left out, each with its reason.
 * `site`: the site changed (typecheck, the unit tests, the related component tests); `build`: a build with budgets is worth running; `tests`: the packages to test; `specs`/`areas`/`skipped`/`all` for the E2E.
 */
export function planChanged(files, map, packages) {
  const affected = affectedAreas(files, map);
  const tests = packagesToTest(files, packages).filter((entry) => entry.name !== "narrarium-site");
  const site = files.some((file) => file.startsWith("src/narrarium-site/")) || packagesToTest(files, packages).some((entry) => entry.name === "narrarium-site");
  const related = siteTestTargets(files);
  const build = touchesSiteBuild(files);
  return {
    files,
    site,
    related,
    tests,
    build,
    areas: [...affected.areas].sort(),
    all: affected.all,
    via: affected.via,
    unmapped: affected.unmapped,
    specs: specsForAreas(affected.areas, map, files),
    skipped: skippedAreas(affected, map),
  };
}
