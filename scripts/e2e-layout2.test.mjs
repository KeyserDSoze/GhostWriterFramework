import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { PATH_TOUCHING_PATTERN, layout2Specs, readLayout2Config } from "./e2e-layout2.mjs";
import { suiteSpecs } from "./e2e-shards.mjs";

const specFiles = readdirSync(new URL("../e2e/", import.meta.url)).filter((name) => name.endsWith(".spec.ts")).map((name) => `e2e/${name}`);
const config = readLayout2Config();

// Deliberate change: the layout-2 run is enabled (the site reads layout 2 and every listed spec passes with LAYOUT=2); it used to be asserted disabled.
test("the layout-2 run is wired and enabled, and its job is in the checks", () => {
  assert.equal(config.enabled, true, "e2e/layout2.json: the layout-2 run is a required check, it is not switched off");
  const checks = readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8");
  assert.match(checks, /e2e-layout2:/, "the checks workflow has the job of the layout-2 run");
  assert.match(checks, /node scripts\/e2e-layout2\.mjs run \$\{\{ matrix\.shard \}\} 2/);
  assert.match(checks, /needs: \[[^\]]*e2e-layout2/, "the layout-2 run is part of what \"All checks passed\" waits for");
  assert.ok(config.specs.length >= 15, "about fifteen path-touching specs run for layout 2");
});

test("every spec of the layout-2 run exists, is in the required suite, is listed as path-touching and appears once", () => {
  assert.equal(new Set(config.specs).size, config.specs.length);
  for (const file of config.specs) {
    assert.ok(specFiles.includes(file), `${file} is not a spec of e2e/`);
    assert.ok(suiteSpecs().includes(file), `${file} is not in the suite of package.json: the layout-2 run lists specs of the suite`);
    assert.ok(config.pathTouching.includes(file), `${file} runs for layout 2 but is not in pathTouching`);
  }
  assert.deepEqual(layout2Specs(config).sort(), [...config.specs].sort());
});

test("a spec with a literal book path or a seeding helper is listed in pathTouching, so that a new one is looked at", () => {
  const touching = specFiles.filter((file) => PATH_TOUCHING_PATTERN.test(readFileSync(new URL(`../${file}`, import.meta.url), "utf8")));
  const missing = touching.filter((file) => !config.pathTouching.includes(file));
  assert.deepEqual(missing, [], "add these specs to pathTouching in e2e/layout2.json (and to specs when they can run for layout 2)");
  const stale = config.pathTouching.filter((file) => !specFiles.includes(file));
  assert.deepEqual(stale, [], "these specs of pathTouching are gone");
});

test("the layout-2 specs are a run of their own: the required list is the suite as it is", () => {
  assert.equal(new Set(suiteSpecs()).size, suiteSpecs().length);
  assert.ok(suiteSpecs().every((file) => file.startsWith("e2e/")));
});
