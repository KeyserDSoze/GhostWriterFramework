import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** What each release wrote, recorded by running `accountRepositoryFixture.gen.test.ts` in a checkout of it (see fixtures/account-sync/README.md). */
export const ACCOUNT_FIXTURES = resolve(process.cwd(), "test-browser/fixtures/account-sync");

/** The files under a directory, by their path below it (`/`-separated), in the order GitHub lists a tree. */
export function filesUnder(directory: string, prefix = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(join(directory, prefix), { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) for (const [inner, content] of filesUnder(directory, path)) files.set(inner, content);
    else files.set(path, readFileSync(join(directory, path), "utf8"));
  }
  return files;
}

export const repositoryWrittenBy = (writer: string) => filesUnder(join(ACCOUNT_FIXTURES, writer, "github"));
export const driveSnapshotWrittenBy = (writer: string) => readFileSync(join(ACCOUNT_FIXTURES, writer, "drive", "account-data.json"), "utf8");

/** The writer's canonical JSON, written again here: keys sorted, `undefined` left out. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, canonical(entry)]));
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The account data exactly as the files of a repository hold it, put back together the way the writer split it, and its hash. */
export async function storedContentHash(files: ReadonlyMap<string, string>): Promise<string> {
  const json = (path: string) => JSON.parse(files.get(path)!);
  const chats = [...files].filter(([path]) => /^chats\/[^/]+\.json$/.test(path)).map(([path, content]) => {
    const id = path.slice("chats/".length, -".json".length);
    const segments = [...files].filter(([segment]) => segment.startsWith(`chat-segments/${id}/`)).sort(([left], [right]) => (left < right ? -1 : 1)).map(([, segment]) => JSON.parse(segment));
    return { ...JSON.parse(content), losslessSegments: segments };
  }).sort((left, right) => left.id.localeCompare(right.id));
  const data = { schemaVersion: 1, settings: { ...json("settings.json"), books: json("books.json") }, costs: json("costs.json"), clipboard: json("clipboard.json"), chats };
  return sha256(JSON.stringify(canonical(data)));
}

/**
 * narrarium.settings as GitHub keeps it: commits, trees and blobs in memory, the branch moved only by a fast-forward. It answers the calls of Octokit that
 * the account backend makes (`rest`), so that what the account sync reads and writes goes through the real backend.
 */
export function createFakeAccountGitHub() {
  const state = { head: null as string | null, commits: new Map<string, { tree: string; parents: string[] }>(), trees: new Map<string, Map<string, string>>(), blobs: new Map<string, string>(), writes: 0, reads: 0, sequence: 0 };
  const next = (kind: string) => `${kind}-${++state.sequence}`;
  const toBase64 = (text: string) => { let binary = ""; for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte); return btoa(binary); };
  const fromBase64 = (base64: string) => new TextDecoder().decode(Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)));
  const treeOf = (sha: string) => state.trees.get(state.commits.get(sha)?.tree ?? sha);
  function load(files: ReadonlyMap<string, string>): void {
    const tree = new Map<string, string>();
    for (const [path, content] of files) { const sha = next("blob"); state.blobs.set(sha, toBase64(content)); tree.set(path, sha); }
    const treeSha = next("tree");
    state.trees.set(treeSha, tree);
    const commit = next("commit");
    state.commits.set(commit, { tree: treeSha, parents: state.head ? [state.head] : [] });
    state.head = commit;
  }
  function files(): Map<string, string> {
    const tree = state.head ? treeOf(state.head) : undefined;
    return new Map([...(tree ?? [])].map(([path, sha]) => [path, fromBase64(state.blobs.get(sha)!)]));
  }
  function reset(): void {
    state.head = null; state.commits.clear(); state.trees.clear(); state.blobs.clear(); state.writes = 0; state.reads = 0;
  }
  const rest = {
    repos: { get: async () => ({ data: { private: true, default_branch: "main" } }) },
    users: { getAuthenticated: async () => ({ data: { login: "writer" } }) },
    git: {
      getRef: async () => { state.reads += 1; if (!state.head) throw Object.assign(new Error("Not Found"), { status: 404 }); return { data: { object: { sha: state.head } } }; },
      getCommit: async ({ commit_sha }: { commit_sha: string }) => ({ data: { tree: { sha: state.commits.get(commit_sha)!.tree } } }),
      getTree: async ({ tree_sha }: { tree_sha: string }) => ({ data: { truncated: false, tree: [...(treeOf(tree_sha) ?? [])].map(([path, sha]) => ({ type: "blob", path, sha })) } }),
      getBlob: async ({ file_sha }: { file_sha: string }) => ({ data: { content: state.blobs.get(file_sha) } }),
      createBlob: async ({ content }: { content: string }) => { const sha = next("blob"); state.blobs.set(sha, content); return { data: { sha } }; },
      createTree: async ({ base_tree, tree }: { base_tree?: string; tree: Array<{ path: string; sha: string | null }> }) => {
        const created = new Map(base_tree ? state.trees.get(base_tree) : []);
        for (const entry of tree) { if (entry.sha === null) created.delete(entry.path); else created.set(entry.path, entry.sha); }
        const sha = next("tree");
        state.trees.set(sha, created);
        return { data: { sha } };
      },
      createCommit: async ({ tree, parents }: { tree: string; parents: string[] }) => { const sha = next("commit"); state.commits.set(sha, { tree, parents }); return { data: { sha } }; },
      updateRef: async ({ sha }: { sha: string }) => {
        if (state.commits.get(sha)?.parents[0] !== state.head) throw Object.assign(new Error("Update is not a fast forward"), { status: 422 });
        state.head = sha;
        state.writes += 1;
        return { data: {} };
      },
    },
  };
  return { state, rest, load, files, reset };
}
