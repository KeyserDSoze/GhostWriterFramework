// The layout-2 run of the E2E suite: the specs that touch book paths, run again with `LAYOUT=2` (the seeding helpers of e2e/helpers lay the same book out as a
// project: project.md and books/book_001/…, the library entry carrying `root`). The list and the switch are in e2e/layout2.json; the run is the `e2e-layout2` job of
// .github/workflows/checks.yml, a required check. While `enabled` is false it is listed but `run` does nothing.
//   node scripts/e2e-layout2.mjs list [total]       the specs of the layout-2 run (in `total` shards of about the same time), as JSON
//   node scripts/e2e-layout2.mjs run <index> <total> run one shard (refused while `enabled` is false; `--force` runs it anyway)
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { shardSpecs, suiteSpecs } from "./e2e-shards.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

/** A spec touches book paths when it has a literal book path or uses a helper that seeds or reads a book's files. */
export const PATH_TOUCHING_PATTERN = /["'`](?:chapters|characters|outline|editorial|state|memory|autopilot|resumes|evaluations|guidelines|drafts|conversations|research|ghostwriters|bible|annotations|scripts|saga|context|plot|story-design)(?:\/|\.md)|["'`/](?:book|saga|context|plot)\.md|filesUnder|autopilotFacts|bookFiles|seedBookFiles|entriesFiles|mockNetwork|bareRemote/;

export function readLayout2Config() {
  return JSON.parse(readFileSync(new URL("../e2e/layout2.json", import.meta.url), "utf8"));
}

/** The specs of the layout-2 run, in the suite's order. */
export function layout2Specs(config = readLayout2Config()) {
  const wanted = new Set(config.specs);
  return suiteSpecs().filter((file) => wanted.has(file));
}

function main([command, ...rest]) {
  const config = readLayout2Config();
  if (command === "list") {
    const total = rest[0] ? Number(rest[0]) : 1;
    console.log(JSON.stringify({ enabled: config.enabled === true, shards: shardSpecs(layout2Specs(config), total) }, null, 2));
    return 0;
  }
  if (command === "run") {
    const force = rest.includes("--force");
    const [index, total] = rest.filter((part) => part !== "--force").map(Number);
    if (config.enabled !== true && !force) {
      console.log("The layout-2 run is not enabled (e2e/layout2.json: enabled is false): nothing is run. Use --force to run it anyway.");
      return 0;
    }
    const shard = shardSpecs(layout2Specs(config), total)[index - 1];
    if (!shard) throw new Error(`There is no layout-2 shard ${index} of ${total}.`);
    console.log(`E2E layout 2, shard ${index}/${total}: ${shard.files.length} files\n${shard.files.join("\n")}\n`);
    const result = spawnSync("npx", ["playwright", "test", "--config=playwright.config.ts", ...shard.files], { cwd: root, stdio: "inherit", env: { ...process.env, LAYOUT: "2" }, shell: process.platform === "win32" });
    return result.status ?? 1;
  }
  console.error("usage: node scripts/e2e-layout2.mjs list [total] | run <index> <total> [--force]");
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main(process.argv.slice(2)));
