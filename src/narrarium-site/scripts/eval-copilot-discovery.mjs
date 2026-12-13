#!/usr/bin/env node
// The Copilot's discovery eval against a real model, on demand (never in the checks): for each request of test-browser/fixtures/copilotDiscovery.json it sends the prompt the
// Copilot would send and counts how often the model's first call is the tool the request needs (or a `tools_of` call that would show it). It goes through the app's own AI
// client, not a second path. The offline half (the same fixtures, no model) is test-browser/copilotDiscovery.test.ts, which the checks run.
//
//   COPILOT_EVAL_ENDPOINT=https://api.openai.com/v1 COPILOT_EVAL_MODEL=gpt-4.1 COPILOT_EVAL_API_KEY=sk-… node scripts/eval-copilot-discovery.mjs
//   (COPILOT_EVAL_PROVIDER defaults to "openai", the OpenAI-compatible chat API)
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
for (const name of ["COPILOT_EVAL_ENDPOINT", "COPILOT_EVAL_MODEL"]) {
  if (!process.env[name]) {
    console.error(`Set ${name} (see the header of this file).`);
    process.exit(2);
  }
}
const run = spawnSync("npx", ["vitest", "run", "test-browser/copilotDiscoveryLive.test.ts"], { cwd: root, stdio: "inherit", env: process.env });
process.exit(run.status ?? 1);
