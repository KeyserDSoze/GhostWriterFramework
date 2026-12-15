import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { serializeOutlineChapter } from "narrarium-engine";
import { createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";
import { until, withServer } from "./helpers.mjs";
import { attempt } from "./api-helpers.mjs";
import { enableMcp, issueToken, mcpClient } from "./mcp-helpers.mjs";
import { done } from "./mcp-outline-helpers.mjs";
import { inBook, inProject } from "./project-remote.mjs";

// What becomes of the Director's choices on a book that the server hosts when GitHub moved meanwhile (the report of a book of 37 chapters: «25 used» and nothing in the Studio). The
// book is a working copy of a bare repository on this machine, which stands in for GitHub. The facts this file keeps: the choices are committed in the SERVER's copy whatever happens
// to the publication; the job's result says whether they were published (`publication`); a conflicting GitHub leaves them on the server only, and nothing was lost.

const GITHUB = { kind: "github", owner: "me", repo: "remote", branch: "main" };
const TOKEN = "ghp_divergedTestToken0123456789abcdef";
const IDENTITY = ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.hooksPath=/dev/null"];
const ENV = { ...process.env };
const git = (cwd, ...args) => execFileSync("git", [...IDENTITY, "-C", cwd, ...args], { encoding: "utf8", env: ENV, stdio: ["pipe", "pipe", "pipe"] }).trim();
const ENTRY = "outline/chapters/002.md";
const ENTRY_PATH = inBook(ENTRY);
const original = serializeOutlineChapter({ number: 2, title: "The storm", body: "The harbor takes a wave." });

function ai() {
  return createFakeAutopilotAi({
    answer: (request) => {
      if (request.json?.name === "synopsis_entry") return { title: "The wave, again", text: "RESOLVE-DRAFT The wave comes before the bell.", rationale: "As asked." };
      if (request.json?.name === "director_version_choice") {
        const draft = /VERSION A:[\s\S]*?RESOLVE-DRAFT[\s\S]*?VERSION B:/.test(request.user) ? "A" : "B";
        return { choice: draft, rationale: "The Director picked the draft.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
      }
      return undefined;
    },
  });
}

async function scenario(run) {
  const origin = await mkdtemp(path.join(os.tmpdir(), "narrarium-origin-"));
  const seed = await mkdtemp(path.join(os.tmpdir(), "narrarium-seed-"));
  execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", origin], { env: ENV });
  execFileSync("git", ["init", "--quiet", "-b", "main", seed], { env: ENV });
  const files = { ...seedBookFiles(), "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbor." }), [ENTRY]: original };
  for (const [file, content] of Object.entries(inProject(files))) {
    await mkdir(path.dirname(path.join(seed, file)), { recursive: true });
    await writeFile(path.join(seed, file), content);
  }
  git(seed, "add", "-A");
  git(seed, "commit", "--quiet", "-m", "seed");
  git(seed, "push", "--quiet", origin, "main");
  try {
    await withServer(async (server, client) => {
      await client.registerBook("gh", { title: "Remote", storage: GITHUB, githubToken: TOKEN });
      const status = await enableMcp(server, "gh");
      const rpc = mcpClient(server, status.slug, await issueToken(server));
      await run({ server, client, rpc, origin, seed, folder: server.data.bookDirectory("gh") });
    }, { githubRemoteUrl: () => origin, ai: ai() });
  } finally {
    await rm(origin, { recursive: true, force: true });
    await rm(seed, { recursive: true, force: true });
  }
}

const finishedJob = async (client) => {
  await until(async () => (await client.resolveProposalsStatus("gh")).state !== "running", 30_000);
  return client.resolveProposalsStatus("gh");
};

test("the choices are published when GitHub did not move: the result says so, and GitHub has them", async () => {
  await scenario(async ({ client, rpc, origin, folder }) => {
    done(await rpc.call("synopsis_request", { chapter: 2, prompt: "Make it sharper." }));
    await client.resolveProposals("gh", { by: "director", adoptMode: "preapproved" });
    const status = await finishedJob(client);
    assert.equal(status.state, "done", JSON.stringify(status));
    assert.deepEqual(status.result.drafts.map((entry) => entry.outcome), ["used"]);
    assert.deepEqual(status.result.publication, { published: true });
    assert.equal(git(origin, "show", `main:${ENTRY_PATH}`).includes("RESOLVE-DRAFT"), true, "GitHub holds the Director's choice");
    assert.equal(git(folder, "rev-parse", "HEAD"), git(origin, "rev-parse", "main"));
  });
});

test("GitHub moved on the same entry: «used» is committed in the server's copy only, the result says it was not published, and a sync says why; nothing is lost", async () => {
  await scenario(async ({ client, rpc, origin, seed, folder }) => {
    done(await rpc.call("synopsis_request", { chapter: 2, prompt: "Make it sharper." }));
    // The author's own edit of the same entry reaches GitHub (from the browser) before the job ends.
    git(seed, "fetch", "--quiet", origin, "main");
    git(seed, "merge", "--quiet", "--ff-only", "FETCH_HEAD");
    await writeFile(path.join(seed, ENTRY_PATH), serializeOutlineChapter({ number: 2, title: "The storm", body: "The author's own storm." }));
    git(seed, "add", "-A");
    git(seed, "commit", "--quiet", "-m", "author: an edit of the entry");
    git(seed, "push", "--quiet", origin, "main");
    const githubHead = git(origin, "rev-parse", "main");

    await client.resolveProposals("gh", { by: "director", adoptMode: "preapproved" });
    const status = await finishedJob(client);
    assert.equal(status.state, "done", JSON.stringify(status));
    assert.deepEqual(status.result.drafts.map((entry) => entry.outcome), ["used"], "the job counts what it decided");
    assert.equal(status.result.publication?.published, false, "and says it was not published");
    assert.match(status.result.publication?.error ?? "", /changed on GitHub|conflict/i);

    assert.match(git(folder, "show", `HEAD:${ENTRY_PATH}`), /RESOLVE-DRAFT/, "the choice is committed in the server's copy");
    assert.equal(git(origin, "rev-parse", "main"), githubHead, "GitHub has nothing of it: the browser would pull nothing");
    assert.doesNotMatch(git(origin, "show", `main:${ENTRY_PATH}`), /RESOLVE-DRAFT/);

    const synced = await attempt(() => client.syncGitHub("gh"));
    assert.deepEqual([synced.status, synced.code], [409, "github_conflict"]);
    const summary = (await client.listBooks()).find((book) => book.bookId === "gh");
    assert.equal(summary.lastSync.ok, false);
    assert.equal(summary.lastSync.conflicts, 1);
    const listed = await client.listGithubConflicts("gh");
    assert.deepEqual(listed.conflicts.map((entry) => entry.path), [ENTRY_PATH]);
  });
});
