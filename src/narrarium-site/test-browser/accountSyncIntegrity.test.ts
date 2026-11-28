import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// narrarium.settings as GitHub keeps it: commits, trees and blobs in memory, the branch moved only by a fast-forward. What the account sync reads and writes
// goes through the real backend (Octokit is the only thing replaced).
const github = vi.hoisted(() => {
  const state = { head: null as string | null, commits: new Map<string, { tree: string; parents: string[] }>(), trees: new Map<string, Map<string, string>>(), blobs: new Map<string, string>(), writes: 0, sequence: 0 };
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
    state.head = null; state.commits.clear(); state.trees.clear(); state.blobs.clear(); state.writes = 0;
  }
  const rest = {
    repos: { get: async () => ({ data: { private: true, default_branch: "main" } }) },
    users: { getAuthenticated: async () => ({ data: { login: "writer" } }) },
    git: {
      getRef: async () => { if (!state.head) throw Object.assign(new Error("Not Found"), { status: 404 }); return { data: { object: { sha: state.head } } }; },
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
});

vi.mock("@octokit/rest", () => ({ Octokit: class { rest = github.rest; } }));

// The reader of the data Google Drive kept before account snapshots existed: what it finds is given by each test.
const legacy = vi.hoisted(() => ({ preflight: vi.fn() }));
vi.mock("@/drive/migration", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/drive/migration")>()), preflightCloudMigration: legacy.preflight }));

import { closeAccountLocalStoreForTests, initializeAccountLocalStore, loadLocalAccountSnapshot, saveLocalAccountClipboard } from "@/account/accountLocalStore";
import { syncOneAccountReplica, useAccountSyncStore } from "@/account/accountSync";
import { useConnectionStore } from "@/account/connectionStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { parseAccountRepositoryFiles, serializeAccountRepository } from "@/account/serialization";
import { DriveAccountSyncBackend } from "@/account/sync/driveBackend";
import { GitHubAccountSyncBackend } from "@/account/sync/githubBackend";
import { ACCOUNT_SYNC_SCHEMA_VERSION, type AccountSyncManifest, type LocalAccountSnapshot } from "@/account/types";
import { accountContentHash, compareAccountManifests } from "@/account/vectorClock";
import { emptyCostsFile } from "@/costs/model";
import { migrateSettings } from "@/drive/cloudSettingsClient";
import { resetGoogleAppFolderCacheForTests } from "@/drive/googleAppFolder";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";
import { createFakeGoogleDrive } from "./helpers/fakeGoogleDrive";

// What each release wrote, recorded by running `accountRepositoryFixture.gen.test.ts` in a checkout of it (see fixtures/account-sync/README.md).
const FIXTURES = resolve(process.cwd(), "test-browser/fixtures/account-sync");
const WRITERS = ["0.131.1", "0.136.0", "0.148.0"] as const;
/** Written before 0.139.0, whose reading adds `contextCompaction` to the settings. */
const BEFORE_CONTEXT_COMPACTION = ["0.131.1", "0.136.0"] as const;
const CHAT = "0f5b8e2a-7c1d-4e3f-9a6b-5d4c3b2a1f00";

function filesUnder(directory: string, prefix = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(join(directory, prefix), { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) for (const [inner, content] of filesUnder(directory, path)) files.set(inner, content);
    else files.set(path, readFileSync(join(directory, path), "utf8"));
  }
  return files;
}

const repositoryWrittenBy = (writer: string) => filesUnder(join(FIXTURES, writer, "github"));
const driveSnapshotWrittenBy = (writer: string) => readFileSync(join(FIXTURES, writer, "drive", "account-data.json"), "utf8");
const manifestOf = (files: ReadonlyMap<string, string>) => JSON.parse(files.get("manifest.json")!) as AccountSyncManifest;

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
async function storedContentHash(files: ReadonlyMap<string, string>): Promise<string> {
  const json = (path: string) => JSON.parse(files.get(path)!);
  const chats = [...files].filter(([path]) => /^chats\/[^/]+\.json$/.test(path)).map(([path, content]) => {
    const id = path.slice("chats/".length, -".json".length);
    const segments = [...files].filter(([segment]) => segment.startsWith(`chat-segments/${id}/`)).sort(([left], [right]) => (left < right ? -1 : 1)).map(([, segment]) => JSON.parse(segment));
    return { ...JSON.parse(content), losslessSegments: segments };
  }).sort((left, right) => left.id.localeCompare(right.id));
  const data = { schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION, settings: { ...json("settings.json"), books: json("books.json") }, costs: json("costs.json"), clipboard: json("clipboard.json"), chats };
  return sha256(JSON.stringify(canonical(data)));
}

function connectGoogleDrive(content: string | null) {
  const drive = createFakeGoogleDrive();
  if (content !== null) {
    const manifest = JSON.stringify((JSON.parse(content) as { manifest: unknown }).manifest);
    drive.files.set("account-data", { id: "account-data", name: "account-data.json", parents: [drive.appFolderId], mimeType: "application/json", content, version: 1 });
    drive.files.set("manifest", { id: "manifest", name: "manifest.json", parents: [drive.appFolderId], mimeType: "application/json", content: manifest, version: 1 });
  }
  vi.stubGlobal("fetch", drive.fetch);
  const token = `google-${crypto.randomUUID()}`;
  return { drive, backend: new DriveAccountSyncBackend("google", token, `account-${token}`) };
}

const pull = () => new GitHubAccountSyncBackend("token", "writer").pull();

beforeEach(() => {
  github.reset();
  localStorage.clear();
  resetGoogleAppFolderCacheForTests();
});
afterEach(() => vi.unstubAllGlobals());

describe("account data written by an earlier version of Narrarium", () => {
  for (const writer of WRITERS) {
    it(`is read from GitHub exactly as the ${writer} writer left it`, async () => {
      const files = repositoryWrittenBy(writer);
      github.load(files);
      const remote = await pull();
      expect(remote?.manifest.snapshotId).toBe(manifestOf(files).snapshotId);
      expect(remote?.manifest.contentHash, "the manifest the writer published").toBe(manifestOf(files).contentHash);
      expect(remote?.data.settings.books.map((book) => book.name)).toEqual(["Il romanzo", "Quaderno"]);
      expect(remote?.data.chats.map((chat) => chat.id)).toEqual([CHAT]);
      expect(remote?.data.chats[0]?.losslessSegments?.map((segment) => segment.createdAt).sort()).toEqual(["2026-11-20T10:00:00.000Z", "2026-11-21T10:00:00.000Z"]);
    });

    it(`is read from Google Drive exactly as the ${writer} writer left it`, async () => {
      const content = driveSnapshotWrittenBy(writer);
      const { backend } = connectGoogleDrive(content);
      const remote = await backend.pull();
      expect(remote?.format).toBe("current");
      expect(remote?.manifest.snapshotId).toBe((JSON.parse(content) as { manifest: AccountSyncManifest }).manifest.snapshotId);
      expect(remote?.data.settings.books.map((book) => book.name)).toEqual(["Il romanzo", "Quaderno"]);
    });
  }

  for (const writer of BEFORE_CONTEXT_COMPACTION) {
    it(`was refused because this version's reading of it adds what the ${writer} writer never had (the cause of the failure)`, async () => {
      const files = repositoryWrittenBy(writer);
      const read = parseAccountRepositoryFiles(files);
      expect(JSON.parse(files.get("settings.json")!)).not.toHaveProperty("contextCompaction");
      expect(read.data.settings.contextCompaction).toEqual({ auto: true, threshold: 90 });
      expect(await accountContentHash(read.data), "the hash of this version's reading").not.toBe(manifestOf(files).contentHash);
      expect(await storedContentHash(files), "the hash of what is stored").toBe(manifestOf(files).contentHash);
    });
  }
});

describe("what is stored is still checked", () => {
  it("refuses a repository whose content does not match its manifest", async () => {
    const files = repositoryWrittenBy("0.148.0");
    files.set("books.json", files.get("books.json")!.replace("Il romanzo", "Un altro romanzo"));
    github.load(files);
    await expect(pull()).rejects.toThrow("GitHub account data hash does not match its manifest.");
  });

  it("refuses a repository that lost a file its manifest counted", async () => {
    const files = repositoryWrittenBy("0.148.0");
    files.delete(`chat-segments/${CHAT}/1c7d2e9f-0b3a-4f5e-8a6d-3e9c1b7f5d22.json`);
    github.load(files);
    await expect(pull()).rejects.toThrow("GitHub account data hash does not match its manifest.");
  });

  it("refuses a Drive snapshot whose content does not match its manifest", async () => {
    const { backend } = connectGoogleDrive(driveSnapshotWrittenBy("0.148.0").replace("Il romanzo", "Un altro romanzo"));
    await expect(backend.pull()).rejects.toThrow("Account snapshot content hash does not match its manifest.");
  });
});

describe("reading account data", () => {
  it("gives the same data every time and makes up no identity", async () => {
    const files = repositoryWrittenBy("0.136.0");
    const uuid = vi.spyOn(crypto, "randomUUID");
    const first = parseAccountRepositoryFiles(files);
    const second = parseAccountRepositoryFiles(files);
    expect(second).toEqual(first);
    expect(uuid).not.toHaveBeenCalled();
  });

  it("migrates settings to a fixed point: what it reads again it leaves as it is", () => {
    for (const source of [{}, JSON.parse(repositoryWrittenBy("0.136.0").get("settings.json")!), DEFAULT_SETTINGS]) {
      const once = migrateSettings(source);
      expect(migrateSettings(once)).toEqual(once);
    }
  });

  it("verifies a snapshot whose settings never went through this version's reading, whatever defaults this version adds", async () => {
    // Settings as an older writer kept them: a few keys, none of the defaults added since. If a future default reaches the synced settings and the check is
    // ever made again on this version's reading, this test fails.
    const settings = { version: 2, defaultGitHubToken: "", extraGitHubTokens: [], books: [] } as unknown as AppSettings;
    const snapshot: LocalAccountSnapshot = { dirty: true, manifest: { application: "Narrarium", schemaVersion: 1, snapshotId: "older-writer", modifiedAtUtc: "2026-11-01T00:00:00.000Z", modifiedByDeviceId: "older-device", vectorClock: { "older-device": 1 } }, data: { schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION, settings, costs: { ...emptyCostsFile(), updatedAt: "2026-11-01T00:00:00.000Z" }, clipboard: [], chats: [] } };
    github.load((await serializeAccountRepository(snapshot)).files);
    const remote = await pull();
    expect(Object.keys(remote!.data.settings), "this version's reading fills in its defaults").toEqual(expect.arrayContaining(Object.keys(DEFAULT_SETTINGS)));
    expect(remote!.manifest.snapshotId).toBe("older-writer");
  });
});

describe("the reader of the data Google Drive kept before account snapshots", () => {
  it("reads the same legacy data the same way twice, so that its first publication goes through", async () => {
    // Without a costs file the legacy reader makes empty costs dated when it reads: here, a second later each time.
    let reads = 0;
    legacy.preflight.mockImplementation(async () => ({ settings: DEFAULT_SETTINGS, diagnostics: [], costs: { ...emptyCostsFile(), updatedAt: new Date(Date.UTC(2026, 10, 28, 12, 0, reads++)).toISOString() }, clipboard: [], chats: [], counts: { settings: 0, costs: 0, clipboard: 0, chats: 0 }, fingerprint: "" }));
    const { drive, backend } = connectGoogleDrive(null);
    const first = await backend.pull();
    const second = await backend.pull();
    expect(first?.format).toBe("legacy");
    expect(second?.manifest.contentHash).toBe(first?.manifest.contentHash);

    const snapshot: LocalAccountSnapshot = { dirty: true, data: first!.data, manifest: { ...first!.manifest, vectorClock: { ...first!.manifest.vectorClock, "device-a": 1 } } };
    await backend.push(snapshot, { snapshotId: first!.manifest.snapshotId, contentHash: first!.manifest.contentHash, format: "legacy" });
    expect(drive.find("account-data.json")).toBeDefined();
    expect((await backend.pull())?.format).toBe("current");
  });
});

describe("two serializations of the same snapshot", () => {
  const manifest: AccountSyncManifest = { application: "Narrarium", schemaVersion: 1, snapshotId: "snapshot-1", modifiedAtUtc: "2026-11-01T00:00:00.000Z", modifiedByDeviceId: "device-a", vectorClock: { "device-a": 3 }, contentHash: "a".repeat(64) };

  it("are the same copy: another version wrote the same snapshot again with its own defaults", () => {
    expect(compareAccountManifests(manifest, { ...manifest, contentHash: "b".repeat(64) })).toBe("same");
  });

  it("are still told apart when they are different snapshots with the same clock", () => {
    expect(compareAccountManifests(manifest, { ...manifest, snapshotId: "snapshot-2", contentHash: "b".repeat(64) })).toBe("diverged");
  });
});

describe("a phone that updated, with account data an earlier version wrote on GitHub", () => {
  beforeEach(async () => {
    closeAccountLocalStoreForTests();
    await new Promise<void>((done) => { const request = indexedDB.deleteDatabase("narrarium-local-account"); request.onsuccess = () => done(); request.onerror = () => done(); });
    useAccountSyncStore.setState({ syncing: false, reconciliation: null });
    useConnectionStore.setState({ hydrated: true, configuration: {} });
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS, accountIdentity: localWorkspaceScope() });
    await initializeAccountLocalStore({ settings: DEFAULT_SETTINGS, costs: emptyCostsFile(), clipboard: [], chats: [] });
    await useConnectionStore.getState().connectGitHub({ method: "github-pat", credentialKind: "pat", identity: { provider: "github", providerAccountId: "1", displayName: "Writer", username: "writer" }, token: "token", rememberMe: true, accountSyncEnabled: true });
  });

  const replica = () => useConnectionStore.getState().configuration.github?.replica;

  it("takes the newer copy, and the next sync has nothing to do: no error, no question, nothing written", async () => {
    const files = repositoryWrittenBy("0.136.0");
    github.load(files);
    await syncOneAccountReplica("github");
    expect((await loadLocalAccountSnapshot())?.manifest.snapshotId).toBe(manifestOf(files).snapshotId);
    expect(useSettingsStore.getState().settings.books.map((book) => book.name)).toEqual(["Il romanzo", "Quaderno"]);

    await syncOneAccountReplica("github");
    expect(useAccountSyncStore.getState().reconciliation, "the copy it took is not «different» from itself").toBeNull();
    expect(replica()).toMatchObject({ status: "idle" });
    expect(replica()?.errorKind).toBeUndefined();
    expect(github.state.writes).toBe(0);
  });

  it("writes its next change with the hash of what it writes, so that every version reads it back", async () => {
    github.load(repositoryWrittenBy("0.136.0"));
    await syncOneAccountReplica("github");
    await saveLocalAccountClipboard([{ id: "phone", text: "Scritto sul telefono", at: "2026-11-28T12:00:00.000Z" }]);
    await syncOneAccountReplica("github");
    expect(github.state.writes).toBe(1);

    const written = github.files();
    expect(manifestOf(written).contentHash, "the published hash is the hash of the published files").toBe(await storedContentHash(written));
    const reread = await pull();
    expect(reread?.data.clipboard.map((entry) => entry.text)).toEqual(["Scritto sul telefono"]);
    expect(reread?.data.settings.books.map((book) => book.name)).toEqual(["Il romanzo", "Quaderno"]);

    await syncOneAccountReplica("github");
    expect(github.state.writes, "nothing more to write").toBe(1);
    expect(useAccountSyncStore.getState().reconciliation).toBeNull();
    expect(replica()).toMatchObject({ status: "idle" });
  });
});
