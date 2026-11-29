// `npm run pr:land -- <pr number>`: the coordinator's step. The commit that is pushed to main is the one the pull request's checks ran on, as a fast-forward, so that what was
// verified is what is published (AGENTS.md, "Release lanes"). Then it watches what the push starts (the deploy with its full checks, CI, the npm publications) and says the result.
// Refuses, and says why, unless: the pull request is open against main, its head is the commit given or the one the branch has, its checks are green on exactly that commit, and
// that commit is a fast-forward of origin/main. Options: --dry-run (decide, push nothing), --no-watch, --interval <seconds>, --timeout <minutes>.
import { gh, git, landBlockers, landingStatus, sleep, tryRun } from "./pr-flow.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : fallback;
};
const fail = (message) => {
  console.error(`land: ${message}`);
  process.exit(1);
};
const number = args.find((arg) => /^\d+$/.test(arg));
if (!number) fail("usage: node scripts/land.mjs <pr number> [--dry-run] [--no-watch]");

const view = JSON.parse(gh("pr", "view", number, "--json", "number,title,state,baseRefName,headRefName,headRefOid,statusCheckRollup,url"));
const sha = view.headRefOid;
git("fetch", "origin", "--quiet");
// The commit is fetched through the pull request's own ref, so it is known here whatever branch it came from.
if (!tryRun("git", ["cat-file", "-e", `${sha}^{commit}`]).ok) git("fetch", "origin", `refs/pull/${number}/head`, "--quiet");
const ancestor = tryRun("git", ["merge-base", "--is-ancestor", "origin/main", sha]).ok;
const blockers = landBlockers({ view, ancestor, sha });
console.log(`PR #${view.number} ${view.title}\n${view.url}\nhead ${sha} (${view.headRefName})`);
if (blockers.length) fail(`not landed:\n  - ${blockers.join("\n  - ")}`);
console.log(`The checks are green on this commit and it is a fast-forward of origin/main ${git("rev-parse", "--short", "origin/main")}.`);
if (flag("dry-run")) {
  console.log("Dry run: nothing pushed.");
  process.exit(0);
}

// A push that is not a fast-forward is refused by git itself: no --force, ever.
git("push", "origin", `${sha}:refs/heads/main`);
console.log(`Pushed ${sha} to main.`);
if (flag("no-watch")) process.exit(0);

const interval = Number(option("interval", "30")) * 1000;
const deadline = Date.now() + Number(option("timeout", "90")) * 60_000;
let last = "";
for (;;) {
  const runs = JSON.parse(gh("run", "list", "--commit", sha, "--limit", "30", "--json", "workflowName,status,conclusion,url"));
  const status = landingStatus(runs);
  const line = status.rows.map((row) => `${row.name}: ${row.status === "completed" ? row.conclusion : row.status}`).sort().join(" | ") || "no run yet";
  if (line !== last) console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);
  last = line;
  if (status.done && status.rows.length) {
    for (const row of status.failed) console.log(`FAILED ${row.name} ${row.url}`);
    console.log(status.failed.length ? "\nThe landing has a failure: read it, fix forward or roll back (AGENTS.md, Release lanes)." : "\nEvery workflow of the push passed.");
    process.exit(status.failed.length ? 1 : 0);
  }
  if (Date.now() > deadline) fail(`the workflows of the push did not end in ${option("timeout", "90")} minutes (${line}).`);
  await sleep(interval);
}
