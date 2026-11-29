// `npm run pr:land -- <pr number>`: the coordinator's step. It pushes the head of a pull request to main as a fast-forward, and refuses unless it can say why the tree it publishes is the tree
// that was checked: the pull request is open on main, from this repository; its head is the commit; every required check (and the aggregate) succeeded on it; the job's own log says what it
// checked out (GitHub runs a pull request's workflow on a merge commit with main unless the workflow checks out the head): the head itself, or a merge commit whose TREE is the tree of the
// head; and the commit is a fast-forward of the CURRENT origin/main, read again just before the push. The push is `<sha>:refs/heads/main` and nothing else: no force, no tag, no
// other branch, and the working tree is not touched. The deploy that follows runs the full checks again before it publishes (the gate is not replaced). Then it watches the workflows of the push.
// Options: --dry-run (decide, push nothing), --no-watch, --interval <seconds>, --timeout <minutes>. Anything else is refused.
import { checkoutShaOf, gh, git, landBlockers, landingStatus, sleep, tryRun, checksVerdict } from "./pr-flow.mjs";

const args = process.argv.slice(2);
const VALUE_OPTIONS = ["interval", "timeout"];
const FLAGS = ["dry-run", "no-watch"];
const fail = (message) => {
  console.error(`land: ${message}`);
  process.exit(1);
};
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (/^\d+$/.test(arg)) continue;
  if (arg.startsWith("--") && FLAGS.includes(arg.slice(2))) continue;
  if (arg.startsWith("--") && VALUE_OPTIONS.includes(arg.slice(2)) && /^\d+$/.test(args[index + 1] ?? "")) {
    index += 1;
    continue;
  }
  fail(`unknown argument "${arg}". usage: node scripts/land.mjs <pr number> [--dry-run] [--no-watch] [--interval s] [--timeout min] (there is no force, and no other branch)`);
}
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const number = args.find((arg) => /^\d+$/.test(arg) && args[args.indexOf(arg) - 1] !== "--interval" && args[args.indexOf(arg) - 1] !== "--timeout");
if (!number) fail("usage: node scripts/land.mjs <pr number> [--dry-run] [--no-watch]");

const repo = gh("repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner");
const view = JSON.parse(gh("pr", "view", number, "--json", "number,title,state,baseRefName,headRefName,headRefOid,isCrossRepository,statusCheckRollup,url"));
const sha = view.headRefOid;
git("fetch", "origin", "--quiet");
// The commit is fetched through the pull request's own ref (it only sets FETCH_HEAD), so it is known here whatever branch it came from.
if (!tryRun("git", ["cat-file", "-e", `${sha}^{commit}`]).ok) git("fetch", "origin", `refs/pull/${number}/head`, "--quiet");
const isFastForward = () => tryRun("git", ["merge-base", "--is-ancestor", "origin/main", sha]).ok;

// What the checks checked out: a job of the newest pull request run of CI for this commit, read from its log.
let checkedOut;
try {
  const runs = JSON.parse(gh("run", "list", "--commit", sha, "--workflow", "ci.yml", "--event", "pull_request", "--limit", "5", "--json", "databaseId,status,conclusion"));
  const done = runs.find((entry) => entry.status === "completed");
  if (done) {
    const jobs = JSON.parse(gh("api", `repos/${repo}/actions/runs/${done.databaseId}/jobs`, "--paginate", "--jq", "[.jobs[]|{id,name}]"));
    const job = jobs.find((entry) => /Dependency policy$/.test(entry.name)) ?? jobs[0];
    if (job) checkedOut = checkoutShaOf(gh("api", "--allow-escape-sequences", `repos/${repo}/actions/jobs/${job.id}/logs`));
  }
} catch (error) {
  console.error(`land: the log of the checks could not be read (${String(error.message).split("\n")[0]}).`);
}

// A pull request's workflow runs on a merge commit of the head with main unless it checks out the head. Then the tree of that commit is compared with the tree of the head: equal trees mean
// the checks ran on exactly what lands (always the case when the head already contains main).
let treeEquivalent = false;
if (checkedOut && checkedOut !== sha) {
  if (!tryRun("git", ["cat-file", "-e", `${checkedOut}^{commit}`]).ok) tryRun("git", ["fetch", "origin", checkedOut, "--quiet"]);
  const tested = tryRun("git", ["rev-parse", `${checkedOut}^{tree}`]);
  treeEquivalent = tested.ok && tested.out === tryRun("git", ["rev-parse", `${sha}^{tree}`]).out;
}
const blockers = landBlockers({ view, ancestor: isFastForward(), sha, checkedOut, treeEquivalent });
const verdict = checksVerdict(view.statusCheckRollup);
console.log(`PR #${view.number} ${view.title}\n${view.url}\nhead ${sha} (${view.headRefName})`);
if (verdict.excluded.length) console.log(`Excluded by name, not ours, and reported: ${verdict.excluded.join(", ")}`);
if (blockers.length) fail(`not landed:\n  - ${blockers.join("\n  - ")}`);
console.log(`Every required check succeeded on this commit; ${checkedOut === sha ? "they checked it out" : `they ran on ${checkedOut.slice(0, 8)}, the merge commit with main, whose tree is exactly the tree of this commit`}; and it is a fast-forward of origin/main ${git("rev-parse", "--short", "origin/main")}.`);
if (flag("dry-run")) {
  console.log("Dry run: nothing pushed.");
  process.exit(0);
}

// Main is read again just before the push: if it moved, git would refuse a non-fast-forward anyway, and so do we, first.
git("fetch", "origin", "main", "--quiet");
if (!isFastForward()) fail("main moved while this ran: the commit is no longer a fast-forward of it. Nothing was pushed.");
git("push", "--no-follow-tags", "origin", `${sha}:refs/heads/main`);
console.log(`Pushed ${sha} to main (a fast-forward; no force, no tag).`);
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
