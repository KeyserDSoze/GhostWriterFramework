import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";

// Deliberate change (cleanup C2): the E2E suite seeds projects only. The layout-1 option, the `{ layout }` parametrization of the specs, the layout-2 list (`e2e/layout2.json`),
// its runner and its job of the checks are gone: the normal run is the project layout.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the seeding helpers lay every book into a project and offer no other layout", () => {
  const seedHelper = read("e2e/helpers/layout-seed.ts");
  assert.doesNotMatch(seedHelper, /SeedLayout|resolveLayout|defaultLayout|LAYOUT=/);
  assert.match(seedHelper, /export const BOOK_ROOT = "books\/book_001"/);
  for (const helper of ["autopilot.ts", "personal-server.ts", "repository-copy.ts"]) assert.doesNotMatch(read(`e2e/helpers/${helper}`), /SeedLayout|resolveLayout|layout\?:/, helper);
});

test("no spec asks for a layout, and the layout-2 run is gone", () => {
  for (const name of readdirSync(new URL("../e2e/", import.meta.url)).filter((entry) => entry.endsWith(".spec.ts"))) assert.doesNotMatch(read(`e2e/${name}`), /\blayout: [12]\b|defaultLayout/, name);
  assert.equal(existsSync(new URL("../e2e/layout2.json", import.meta.url)), false);
  assert.equal(existsSync(new URL("./e2e-layout2.mjs", import.meta.url)), false);
  assert.doesNotMatch(read(".github/workflows/checks.yml"), /e2e-layout2|LAYOUT=2/);
  assert.doesNotMatch(read("playwright.config.ts"), /LAYOUT|layout2/);
});
