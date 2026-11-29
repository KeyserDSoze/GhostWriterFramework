// `npm run pr:ready`: the author's last step of a delivery. The pull request is the verification (AGENTS.md, "Release lanes"): this checks what CI does not check the way the
// publication does, pushes the branch, opens (or updates) the pull request, waits for its checks on that exact commit and says the result.
//   1. a branch (never main), a clean tree, and HEAD a fast-forward of origin/main
//   2. the release gate for the tip: the site's version and patch note, against the parent commit (src/narrarium-site/scripts/check-patch-notes.mjs)
//   3. for a change that touches the site or what it bundles: the site built at BOTH bases (`/` and the publish base `/GhostWriterFramework/`), every budget with room to spare
//   4. push, pull request, wait for the checks on exactly this commit, print the sha and the result
// Options: --issue <n> (Refs #n in the body), --title <text>, --body <text>, --skip-build, --no-watch, --dry-run (stop after the gates), --interval <seconds>, --timeout <minutes>.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checksVerdict, describeTight, gh, git, pushPlan, sleep, tightBudgets, touchesSiteBuild, tryRun } from "./pr-flow.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : fallback;
};
const fail = (message) => {
  console.error(`pr-ready: ${message}`);
  process.exit(1);
};
const step = (title) => console.log(`\n### ${title}`);

const branch = git("branch", "--show-current");
if (!branch) fail("HEAD is not on a branch.");
if (["main", "master", "integration/next"].includes(branch)) fail(`${branch} is not a branch of a delivery: never push there. Make a branch (git switch -c fix/what-it-does).`);

step("The tree and the base");
const dirty = git("status", "--porcelain", "--untracked-files=all");
if (dirty) fail(`the tree is not clean:\n${dirty}`);
git("fetch", "origin", "--quiet");
if (!tryRun("git", ["merge-base", "--is-ancestor", "origin/main", "HEAD"]).ok) fail("HEAD is not a fast-forward of origin/main: git rebase origin/main (and bump again if another release took your number).");
const ahead = Number(git("rev-list", "--count", "origin/main..HEAD"));
if (!ahead) fail("there is nothing to deliver: HEAD is origin/main.");
const sha = git("rev-parse", "HEAD");
const files = git("diff", "--name-only", "--no-renames", "origin/main", "HEAD").split("\n").filter(Boolean);
console.log(`${branch}: ${ahead} commit(s) on origin/main ${git("rev-parse", "--short", "origin/main")}, ${files.length} files, head ${sha}`);

step("The release gate for the tip");
const gate = spawnSync(process.execPath, ["src/narrarium-site/scripts/check-patch-notes.mjs"], { cwd: root, encoding: "utf8", env: { ...process.env, NARRARIUM_RELEASE_BASE: "HEAD^" } });
process.stdout.write(gate.stdout ?? "");
if (gate.status !== 0) {
  process.stderr.write(gate.stderr ?? "");
  fail("the release gate refuses the tip: a commit that changes the site must bump its version above its parent's, with a bilingual patch note; the release commit is the LAST one (fold a budget or a test of the site into it).");
}

if (touchesSiteBuild(files) && !flag("skip-build")) {
  const build = (title, env) => {
    step(title);
    const result = spawnSync("npm", ["run", "build", "-w", "narrarium-site"], { cwd: root, stdio: "inherit", env, shell: process.platform === "win32" });
    if (result.status !== 0) fail(`the build failed at "${title}": its output is above (a budget over its limit is told there).`);
    return JSON.parse(readFileSync(path.join(root, "src/narrarium-site/dist/bundle-report.json"), "utf8"));
  };
  step("Prerequisites (core, engine, reader CLI, book scaffolder)");
  const prepared = spawnSync("npm", ["run", "build:prerequisites"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (prepared.status !== 0) fail("the prerequisites did not build.");
  const { SITE_BASE: _site, DOCS_BASE: _docs, ...clean } = process.env;
  const tight = [
    ...describeTight("at /", tightBudgets(build("Site build at /, with its budgets", { ...clean, SITE_BASE: "/" }))),
    // What `npm run release:check` does in the job Publish npm packages: no SITE_BASE, the base vite.config.ts takes from GitHub Actions and the repository.
    ...describeTight("at /GhostWriterFramework/", tightBudgets(build("Site build at the publish base /GhostWriterFramework/, with its budgets", { ...clean, CI: "true", GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "KeyserDSoze/GhostWriterFramework" }))),
  ];
  if (tight.length) fail(`a budget leaves too little room; the publication builds at the larger of the two bases, and fails there:\n  ${tight.join("\n  ")}\nLook at what grew; if it is wanted, raise the limit in the release commit with a reason next to it (assert-production-bundle.mjs).`);
  console.log("\nEvery budget holds at both bases with room to spare.");
} else console.log(`\nNo site build: ${flag("skip-build") ? "skipped (--skip-build)" : "nothing the site bundles changed"}.`);

if (flag("dry-run")) {
  console.log(`\nDry run: the gates pass. Not pushed. ${branch} @ ${sha}`);
  process.exit(0);
}

step("Push and pull request");
// One branch of its own, by an explicit refspec: never main, never a tag, never everything. A branch rebased after it was pushed is replaced only while it still is what was last seen on the remote.
const remoteSha = tryRun("git", ["ls-remote", "origin", `refs/heads/${branch}`]).out.split(/\s+/)[0] || "";
const plan = pushPlan({ branch, remoteSha, remoteIsAncestor: remoteSha ? tryRun("git", ["merge-base", "--is-ancestor", remoteSha, "HEAD"]).ok : false });
if (plan.refuse) fail(plan.refuse);
if (plan.replaces) console.log(`The remote branch ${branch} (${remoteSha.slice(0, 8)}) is replaced by the rebased one, with a lease on that commit.`);
git(...plan.args);
const subject = git("log", "-1", "--format=%s");
const found = JSON.parse(gh("pr", "list", "--head", branch, "--state", "open", "--json", "number,url"));
const issue = option("issue");
const body = option("body", `${git("log", "-1", "--format=%b").trim()}${issue ? `\n\nRefs #${issue}` : ""}`.trim());
let number;
let url;
if (found.length) {
  ({ number, url } = found[0]);
  if (option("title") || option("body")) gh("pr", "edit", String(number), "--title", option("title", subject), "--body", body);
  console.log(`Pull request #${number} updated: ${url}`);
} else {
  url = gh("pr", "create", "--base", "main", "--head", branch, "--title", option("title", subject), "--body", body || "See the commits.");
  number = Number(url.split("/").pop());
  console.log(`Pull request #${number} opened: ${url}`);
}

if (flag("no-watch")) {
  console.log(`\nNot watching (--no-watch). PR #${number}, head ${sha}`);
  process.exit(0);
}

step(`The checks of #${number} on ${sha}`);
const interval = Number(option("interval", "30")) * 1000;
const deadline = Date.now() + Number(option("timeout", "75")) * 60_000;
let last = "";
for (;;) {
  const view = JSON.parse(gh("pr", "view", String(number), "--json", "headRefOid,statusCheckRollup"));
  // The checks of an older push of this branch are not this commit's.
  const verdict = view.headRefOid === sha ? checksVerdict(view.statusCheckRollup) : { verdict: "pending", names: ["the pull request does not show this commit yet"] };
  const line = `${verdict.verdict}${verdict.names.length ? `: ${verdict.names.slice(0, 6).join(", ")}` : ""}`;
  if (line !== last) console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);
  last = line;
  if (verdict.verdict !== "pending") {
    console.log(`\nPR #${number} ${url}\nhead ${sha}\nchecks: ${verdict.verdict}${verdict.excluded?.length ? `\nexcluded by name, not ours: ${verdict.excluded.join(", ")}` : ""}`);
    if (verdict.verdict === "failure") console.log(`Read the failed log: gh run list --branch ${branch} --limit 3; gh run view <id> --log-failed. Fix the cause; a known flaky test may be rerun once (gh run rerun <id> --failed) and must be said in the report.`);
    process.exit(verdict.verdict === "success" ? 0 : 1);
  }
  if (Date.now() > deadline) fail(`the checks did not end in ${option("timeout", "75")} minutes (${line}).`);
  await sleep(interval);
}
