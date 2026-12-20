// The E2E suite (`npm run test:e2e`) split into parallel jobs of about the same length. Playwright's own `--shard` balances by the number of
// tests, and this suite runs its files one at a time (`fullyParallel: false`), so one shard took most of the time: here whole files are
// given to the shards by how long they take (longest first, each to the shortest shard). Every file of the list is in exactly one shard;
// a file that has no measured time counts as DEFAULT_SECONDS. A stale time only makes the shards less even, never drops a file.
//   node scripts/e2e-shards.mjs list <total>        the files of every shard, as JSON
//   node scripts/e2e-shards.mjs run <index> <total> run the files of one shard (1-based) with the suite's configuration
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Seconds per file, from the list reporter of CI run 46082478410 (2026-11-27). */
export const E2E_SECONDS = {
  "e2e/paragraph-sync.spec.ts": 96,
  "e2e/follow-along.spec.ts": 180,
  "e2e/research.spec.ts": 45,
  "e2e/live-resume.spec.ts": 70,
  "e2e/ai-routing.spec.ts": 56,
  "e2e/local-first.spec.ts": 32,
  // Estimated before its first run: a book in a project is opened, edited and reordered on this device.
  "e2e/layout-schema2.spec.ts": 12,
  // Estimated before their first run: a saga with two books created offline, and a book added to the project of another.
  "e2e/project-saga-books.spec.ts": 25,
  "e2e/project-add-book.spec.ts": 20,
  // Estimated before their first run: a copy re-cloned from a mocked GitHub (the first), a volume taken out of a saga and put back (the second).
  "e2e/project-heal-reclone.spec.ts": 15,
  "e2e/project-saga-volumes.spec.ts": 20,
  "e2e/autopilot-resume.spec.ts": 29,
  // Estimated before its first run: the pilot (auto-design) started from the dialog, one set of questions answered, one more round.
  "e2e/author-choices.spec.ts": 15,
  "e2e/autopilot-navigation.spec.ts": 28,
  "e2e/responses-api.spec.ts": 22,
  "e2e/costs-budgets.spec.ts": 21,
  "e2e/repository-conflicts.spec.ts": 17,
  "e2e/long-paste.spec.ts": 16,
  "e2e/reader-run.spec.ts": 13,
  "e2e/review-reading.spec.ts": 11,
  "e2e/review-targets.spec.ts": 9,
  "e2e/annotations.spec.ts": 9,
  "e2e/indexeddb-upgrades.spec.ts": 8,
  "e2e/ai-calls.spec.ts": 7,
  "e2e/synopsis-apply.spec.ts": 7,
  "e2e/costs-dashboard.spec.ts": 5,
  "e2e/page-copilot.spec.ts": 5,
  "e2e/copilot-scope.spec.ts": 4,
  "e2e/copilot-director.spec.ts": 6,
  // Estimated before its first run: two requests across pages, two and one rounds of the stub.
  "e2e/copilot-panel-flows.spec.ts": 5,
  "e2e/copilot-squads.spec.ts": 12,
  // Estimated before its first run: a saga with its first volume in one card, a volume added and taken out, offline.
  "e2e/copilot-projects.spec.ts": 20,
  "e2e/copilot-book.spec.ts": 5,
  "e2e/copilot-environments.spec.ts": 8,
  "e2e/costs-ledger.spec.ts": 5,
  "e2e/route-splitting.spec.ts": 5,
  "e2e/review-campaigns.spec.ts": 4,
  "e2e/prompt-caching.spec.ts": 3,
  "e2e/brainstorming.spec.ts": 3,
  "e2e/app-entry.spec.ts": 1,
  "e2e/google-scopes.spec.ts": 1,
  "e2e/reader-visibility.spec.ts": 6,
  // Estimated before their first run: three editorial runs and a saga for the first, one run and the Director for the second.
  "e2e/editorial-path.spec.ts": 90,
  "e2e/editorial-written-book.spec.ts": 45,
  // One merge of the Synopsis and one of a Brainstorming run's alternatives (three calls of the stub each), a use and an adoption: about 6 s.
  "e2e/compare-merge.spec.ts": 7,
  // Estimated before its first run: one Ghostwriter request and three choices, no editorial run.
  "e2e/writing-from-draft.spec.ts": 20,
  "e2e/scripting.spec.ts": 45,
  // Their first run, rounded up: the three environments read with no AI call; the Synopsis written by hand; a batch consolidated and one reopened;
  // the selective autopilot on two chapters of four (two chapter-writing runs on the stub).
  "e2e/environments.spec.ts": 4,
  // Estimated before its first run: eleven short walks over a book of eight entries, on a computer and on a phone, no AI call.
  "e2e/navigation.spec.ts": 60,
  // Estimated before its first run: the Team group walked row by row, a squad made and set as the default, two walks on a phone, no AI call.
  "e2e/scripting-squad.spec.ts": 90,
  "e2e/squads.spec.ts": 40,
  "e2e/synopsis-by-hand.spec.ts": 5,
  "e2e/synopsis-rows.spec.ts": 8,
  "e2e/consolidation.spec.ts": 4,
  "e2e/pilot.spec.ts": 8,
  "e2e/pilot-run.spec.ts": 240,
  "e2e/pilot-full-book.spec.ts": 90,
  "e2e/pilot-server.spec.ts": 40,
  // Estimated before their first run (B69, B70): one book from its Synopsis to a review (two editorial runs on the stub, a merge, the Ghostwriter and ten
  // pages); a saga's written volume reopened, researched and changed by one proposal (no run).
  "e2e/full-book.spec.ts": 60,
  "e2e/saga-written-volume.spec.ts": 30,
  "e2e/resolve-proposals.spec.ts": 50,
  "e2e/synopsis-drafts-approval.spec.ts": 30,
  "e2e/director-host.spec.ts": 40,
  "e2e/repository-recovery.spec.ts": 40,
  "e2e/repository-recovery-run.spec.ts": 60,
  "e2e/boot-splash.spec.ts": 40,
  "e2e/appearance-first-paint.spec.ts": 30,
  "e2e/appearance-settings.spec.ts": 30,
};
export const DEFAULT_SECONDS = 15;

/** The spec files of a Playwright script of package.json, in their order. */
export function specsOf(script) {
  return String(script ?? "").split(/\s+/).filter((part) => /^e2e\/.+\.spec\.ts$/.test(part));
}

export function suiteSpecs() {
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  return specsOf(scripts["test:e2e"]);
}

/** `specs` in `total` shards of about the same time; each shard keeps the suite's order of its files. */
export function shardSpecs(specs, total, seconds = E2E_SECONDS) {
  if (!Number.isInteger(total) || total < 1) throw new Error(`A number of shards is a positive integer, not ${total}.`);
  const weight = (file) => seconds[file] ?? DEFAULT_SECONDS;
  const shards = Array.from({ length: total }, () => ({ files: [], seconds: 0 }));
  const order = [...specs].sort((a, b) => weight(b) - weight(a) || specs.indexOf(a) - specs.indexOf(b));
  for (const file of order) {
    const lightest = shards.reduce((best, shard) => (shard.seconds < best.seconds ? shard : best));
    lightest.files.push(file);
    lightest.seconds += weight(file);
  }
  return shards.map((shard) => ({ files: specs.filter((file) => shard.files.includes(file)), seconds: shard.seconds }));
}

function main([command, ...rest]) {
  if (command === "list") {
    console.log(JSON.stringify(shardSpecs(suiteSpecs(), Number(rest[0])), null, 2));
    return;
  }
  if (command === "run") {
    const [index, total] = rest.map(Number);
    const shards = shardSpecs(suiteSpecs(), total);
    const shard = shards[index - 1];
    if (!shard) throw new Error(`There is no shard ${index} of ${total}.`);
    console.log(`E2E shard ${index}/${total}: ${shard.files.length} files, about ${shard.seconds} s of tests\n${shard.files.join("\n")}\n`);
    const result = spawnSync("npx", ["playwright", "test", "--config=playwright.config.ts", ...shard.files], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
    process.exit(result.status ?? 1);
  }
  console.error("usage: node scripts/e2e-shards.mjs list <total> | run <index> <total>");
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
