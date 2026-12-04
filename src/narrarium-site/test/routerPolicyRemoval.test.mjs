import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// The AI Router has ONE policy (timeouts, retries, loop, limits): what the old design had per integration, per route and per autopilot is deleted, not kept. Nothing in the source, the
// docs, the guides, the specs of the browser or the end-to-end specs may still name it.

const ROOT = join(import.meta.dirname, "..", "..", "..");
const REMOVED = [
  /requestTimeoutMs/,
  /idleTimeoutMs/,
  /maxTotalDurationMs/,
  /\blongRetry\b/,
  /LongRetry\b/,
  /LONG_RETRY/,
  /longRetry(Wait|Exhausted|Off)/,
  /Retry later/,
  /Riprova più tardi/,
  /Total routing time|Tempo totale di routing/,
  /Retries before the fallback|Tentativi prima del fallback/,
  /A retry policy of its own|Una politica dei tentativi propria/,
  /\bout-of-time\b/,
  /retry-after-beyond-deadline/,
];

/** The specs that assert the removed names are gone (they have to name them). */
const NEGATIVE_ASSERTIONS = ["routerPolicyRemoval.test.mjs", "copilotEngineSource.test.mjs", "autopilotAiTransportParity.test.ts", "routerPolicySettings.test.tsx"];

function walk(directory, files = []) {
  for (const name of readdirSync(directory)) {
    if (["node_modules", "dist", "dist-e2e", ".git", "coverage", "fixtures", "patch-notes.json"].includes(name)) continue;
    const path = join(directory, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else if (/\.(ts|tsx|mjs|md|json)$/.test(name)) files.push(path);
  }
  return files;
}

test("the old per-integration, per-route and per-autopilot waiting settings are named nowhere", () => {
  const places = ["src/narrarium-site/src", "src/narrarium-site/test", "src/narrarium-site/test-browser", "packages/engine/src", "packages/engine/README.md", "packages/server/src", "packages/server/README.md", "docs", "e2e"];
  const found = [];
  for (const place of places) {
    const full = join(ROOT, place);
    const files = statSync(full).isDirectory() ? walk(full) : [full];
    for (const file of files) {
      if (NEGATIVE_ASSERTIONS.some((name) => file.endsWith(name))) continue;
      const text = readFileSync(file, "utf8");
      for (const pattern of REMOVED) if (pattern.test(text)) found.push(`${relative(ROOT, file)}: ${pattern}`);
    }
  }
  assert.deepEqual(found, []);
});
