import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "fake-indexeddb/auto";

// narrarium.settings as GitHub keeps it (see `helpers/fakeAccountGitHub`): what the account sync reads and writes goes through the real backend.
const github = await vi.hoisted(async () => (await import("./helpers/fakeAccountGitHub")).createFakeAccountGitHub());
vi.mock("@octokit/rest", () => ({ Octokit: class { rest = github.rest; } }));

// The version of this app: an older phone (0.151.0) until a test updates it.
const version = vi.hoisted(() => ({ current: "0.151.0" }));
vi.mock("@/config/version", () => ({ get APP_VERSION() { return version.current; } }));

import { adoptRemoteAccountSnapshot, closeAccountLocalStoreForTests, initializeAccountLocalStore, loadLocalAccountSnapshot, saveLocalAccountClipboard } from "@/account/accountLocalStore";
import { reconciledAccountData, repairAccountReplica, syncAllAccountReplicas, syncOneAccountReplica, useAccountSyncStore } from "@/account/accountSync";
import { installAccountDirtyPropagation, useConnectionStore } from "@/account/connectionStore";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { accountSyncEnvelope, parseAccountRepositoryFiles, serializeAccountRepository } from "@/account/serialization";
import { GitHubAccountSyncBackend } from "@/account/sync/githubBackend";
import { ACCOUNT_SYNC_SCHEMA_VERSION, type AccountSyncManifest, type LocalAccountSnapshot } from "@/account/types";
import { accountContentHash, compareVectorClocks, initialAccountManifest, validateAccountManifest } from "@/account/vectorClock";
import { emptyCostsFile } from "@/costs/model";
import { resetGoogleAppFolderCacheForTests } from "@/drive/googleAppFolder";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";
import { createFakeGoogleDrive } from "./helpers/fakeGoogleDrive";
import { driveSnapshotWrittenBy, repositoryWrittenBy, storedContentHash } from "./helpers/fakeAccountGitHub";

const manifestOf = (files: ReadonlyMap<string, string>) => JSON.parse(files.get("manifest.json")!) as AccountSyncManifest;
const replica = (backend: "github" | "google" = "github") => useConnectionStore.getState().configuration[backend]?.replica;
const localSnapshot = async () => (await loadLocalAccountSnapshot())!;

/** What the 0.148.0 writer left on GitHub, as if `writer` had written it: the same data, its manifest naming its writer (the hash is of the data only). */
function repositoryOfVersion(writer: string, files = repositoryWrittenBy("0.148.0")): Map<string, string> {
  files.set("manifest.json", `${JSON.stringify({ ...manifestOf(files), writerVersion: writer }, null, 2)}\n`);
  return files;
}

function snapshotOf(settings = DEFAULT_SETTINGS): LocalAccountSnapshot {
  return { dirty: true, manifest: { ...initialAccountManifest("device-a"), vectorClock: { "device-a": 1 } }, data: { schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION, settings, costs: { ...emptyCostsFile(), updatedAt: "2026-11-01T00:00:00.000Z" }, clipboard: [], chats: [] } };
}

async function freshPhone(): Promise<void> {
  closeAccountLocalStoreForTests();
  await new Promise<void>((done) => { const request = indexedDB.deleteDatabase("narrarium-local-account"); request.onsuccess = () => done(); request.onerror = () => done(); });
  useAccountSyncStore.setState({ syncing: false, reconciliation: null });
  useConnectionStore.setState({ hydrated: true, configuration: {} });
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS, accountIdentity: localWorkspaceScope() });
  await initializeAccountLocalStore({ settings: DEFAULT_SETTINGS, costs: emptyCostsFile(), clipboard: [], chats: [] });
  await useConnectionStore.getState().connectGitHub({ method: "github-pat", credentialKind: "pat", identity: { provider: "github", providerAccountId: "1", displayName: "Writer", username: "writer" }, token: "token", rememberMe: true, accountSyncEnabled: true });
}

beforeEach(async () => {
  version.current = "0.151.0";
  github.reset();
  localStorage.clear();
  resetGoogleAppFolderCacheForTests();
  await freshPhone();
});
afterEach(() => vi.unstubAllGlobals());

describe("the version of Narrarium that wrote a copy", () => {
  it("is recorded in the manifest of what this version writes, on GitHub and on Drive", async () => {
    const repository = await serializeAccountRepository(snapshotOf());
    expect(manifestOf(repository.files).writerVersion).toBe("0.151.0");
    expect((await accountSyncEnvelope(snapshotOf())).manifest.writerVersion).toBe("0.151.0");
  });

  it("is read when it is a version, ignored when it is not, and absent from what earlier versions wrote", () => {
    const manifest = manifestOf(repositoryWrittenBy("0.148.0"));
    expect(manifest).not.toHaveProperty("writerVersion");
    expect(validateAccountManifest(manifest)).not.toHaveProperty("writerVersion");
    expect(validateAccountManifest({ ...manifest, writerVersion: "0.152.0" }).writerVersion).toBe("0.152.0");
    for (const unreadable of ["next", 42, "1.2"]) expect(validateAccountManifest({ ...manifest, writerVersion: unreadable })).not.toHaveProperty("writerVersion");
  });
});

describe("an older phone, with account data a newer desktop wrote", () => {
  it("leaves the copy as it is (neither taken nor written over), and says which version wrote it", async () => {
    github.load(repositoryOfVersion("0.152.0"));
    const before = (await localSnapshot()).manifest.snapshotId;
    await expect(syncOneAccountReplica("github")).rejects.toMatchObject({ kind: "newer-version" });
    expect(replica()).toMatchObject({ status: "error", errorKind: "newer-version", writerVersion: "0.152.0" });
    expect((await localSnapshot()).manifest.snapshotId, "not taken").toBe(before);
    expect(github.state.writes, "not written over").toBe(0);
    expect(useAccountSyncStore.getState().reconciliation).toBeNull();
  });

  it("keeps what is changed here on this device, still without writing to the service", async () => {
    github.load(repositoryOfVersion("0.152.0"));
    await saveLocalAccountClipboard([{ id: "phone", text: "Scritto sul telefono", at: "2026-11-28T12:00:00.000Z" }]);
    await expect(syncOneAccountReplica("github")).rejects.toMatchObject({ kind: "newer-version" });
    expect(github.state.writes).toBe(0);
    expect((await localSnapshot()).dirty).toBe(true);
    expect((await localSnapshot()).data.clipboard.map((entry) => entry.text)).toEqual(["Scritto sul telefono"]);
  });

  it("is not asked again by the automatic sync until the app is updated, and is taken once it is", async () => {
    github.load(repositoryOfVersion("0.152.0"));
    await syncOneAccountReplica("github").catch(() => undefined);
    const reads = github.state.reads;
    await syncAllAccountReplicas({ automatic: true });
    expect(github.state.reads, "an automatic sync does not ask GitHub the same question again").toBe(reads);

    version.current = "0.152.0";
    await syncAllAccountReplicas({ automatic: true });
    expect(github.state.reads).toBeGreaterThan(reads);
    expect(replica()).toMatchObject({ status: "idle" });
    expect(replica()?.errorKind).toBeUndefined();
    expect(replica()?.writerVersion).toBeUndefined();
    expect((await localSnapshot()).manifest.snapshotId, "taken after the update").toBe(manifestOf(github.files()).snapshotId);
    expect(github.state.writes).toBe(0);
  });

  it("stays waiting for the update when something changes on this device", async () => {
    installAccountDirtyPropagation();
    github.load(repositoryOfVersion("0.152.0"));
    await syncOneAccountReplica("github").catch(() => undefined);
    await saveLocalAccountClipboard([{ id: "phone", text: "Scritto sul telefono", at: "2026-11-28T12:00:00.000Z" }]);
    await vi.waitFor(async () => expect((await localSnapshot()).dirty).toBe(true));
    expect(replica()).toMatchObject({ status: "error", errorKind: "newer-version", writerVersion: "0.152.0" });
  });

  it("syncs as before with a copy written by the same version or an earlier one", async () => {
    github.load(repositoryOfVersion("0.151.0"));
    await syncOneAccountReplica("github");
    expect(replica()).toMatchObject({ status: "idle" });
    expect((await localSnapshot()).manifest.snapshotId).toBe(manifestOf(github.files()).snapshotId);
  });

  it("does not write anywhere data that another tab of this browser, already updated, took from a newer version", async () => {
    const local = await localSnapshot();
    await adoptRemoteAccountSnapshot(local.data, { ...local.manifest, snapshotId: "taken-by-a-newer-tab", vectorClock: { desktop: 3 }, writerVersion: "0.152.0" }, "Taken by a newer tab");
    await expect(syncOneAccountReplica("github")).rejects.toMatchObject({ kind: "newer-version" });
    expect(github.state.writes).toBe(0);
    expect(replica()).toMatchObject({ errorKind: "newer-version", writerVersion: "0.152.0" });
  });

  it("leaves a Google Drive snapshot a newer version wrote as it is, too", async () => {
    const drive = createFakeGoogleDrive();
    const content = JSON.parse(driveSnapshotWrittenBy("0.148.0")) as { manifest: AccountSyncManifest; data: unknown };
    const newer = JSON.stringify({ ...content, manifest: { ...content.manifest, writerVersion: "0.152.0" } });
    drive.files.set("account-data", { id: "account-data", name: "account-data.json", parents: [drive.appFolderId], mimeType: "application/json", content: newer, version: 1 });
    drive.files.set("manifest", { id: "manifest", name: "manifest.json", parents: [drive.appFolderId], mimeType: "application/json", content: JSON.stringify({ ...content.manifest, writerVersion: "0.152.0" }), version: 1 });
    vi.stubGlobal("fetch", drive.fetch);
    await useConnectionStore.getState().connectGoogle({ identity: { provider: "google", providerAccountId: "google-1", displayName: "Google Writer" }, accessToken: "google-token", accessTokenExpiry: Date.now() + 600_000, rememberMe: true });
    const before = (await localSnapshot()).manifest.snapshotId;
    await expect(syncOneAccountReplica("google-drive")).rejects.toMatchObject({ kind: "newer-version" });
    expect(replica("google")).toMatchObject({ status: "error", errorKind: "newer-version", writerVersion: "0.152.0" });
    expect(drive.requests.filter((request) => request.method !== "GET"), "nothing written to Drive").toEqual([]);
    expect((await localSnapshot()).manifest.snapshotId).toBe(before);
  });
});

describe("a copy that does not match its checksum", () => {
  function damaged(): Map<string, string> {
    const files = repositoryOfVersion("0.151.0");
    files.set("books.json", files.get("books.json")!.replace("Il romanzo", "Un altro romanzo"));
    return files;
  }

  it("is read once more before it is reported, and nothing is taken from it", async () => {
    github.load(damaged());
    const before = (await localSnapshot()).manifest.snapshotId;
    await expect(syncOneAccountReplica("github")).rejects.toMatchObject({ kind: "hash-mismatch" });
    expect(github.state.reads, "read twice").toBe(2);
    expect(replica()).toMatchObject({ status: "error", errorKind: "hash-mismatch" });
    expect((await localSnapshot()).manifest.snapshotId).toBe(before);
    expect(github.state.writes).toBe(0);
  });

  it("is replaced with the data of this device on request, as a version that comes after both copies, which every version reads", async () => {
    const files = damaged();
    github.load(files);
    await syncOneAccountReplica("github").catch(() => undefined);
    await saveLocalAccountClipboard([{ id: "phone", text: "Scritto sul telefono", at: "2026-11-28T12:00:00.000Z" }]);
    const local = await localSnapshot();

    await repairAccountReplica("github");
    expect(github.state.writes).toBe(1);
    const written = github.files();
    const manifest = manifestOf(written);
    expect(manifest.contentHash).toBe(await storedContentHash(written));
    expect(compareVectorClocks(manifest.vectorClock, local.manifest.vectorClock)).toBe("ahead");
    expect(compareVectorClocks(manifest.vectorClock, manifestOf(files).vectorClock)).toBe("ahead");
    expect(parseAccountRepositoryFiles(written).data.clipboard.map((entry) => entry.text)).toEqual(["Scritto sul telefono"]);
    expect(await new GitHubAccountSyncBackend("token", "writer").pull()).toMatchObject({ manifest: { snapshotId: manifest.snapshotId } });
    expect(replica()).toMatchObject({ status: "idle" });
    expect((await localSnapshot()).manifest.snapshotId).toBe(manifest.snapshotId);
  });

  it("on Google Drive too: it is read twice, then replaced on request, and every version reads the new snapshot", async () => {
    const drive = createFakeGoogleDrive();
    const content = JSON.parse(driveSnapshotWrittenBy("0.148.0")) as { manifest: AccountSyncManifest; data: Record<string, unknown> };
    const changedByHand = JSON.stringify({ ...content, data: { ...content.data, clipboard: [{ id: "hand", text: "changed by hand", at: "2026-11-28T00:00:00.000Z" }] } });
    drive.files.set("account-data", { id: "account-data", name: "account-data.json", parents: [drive.appFolderId], mimeType: "application/json", content: changedByHand, version: 1 });
    drive.files.set("manifest", { id: "manifest", name: "manifest.json", parents: [drive.appFolderId], mimeType: "application/json", content: JSON.stringify(content.manifest), version: 1 });
    vi.stubGlobal("fetch", drive.fetch);
    await useConnectionStore.getState().connectGoogle({ identity: { provider: "google", providerAccountId: "google-1", displayName: "Google Writer" }, accessToken: "google-token", accessTokenExpiry: Date.now() + 600_000, rememberMe: true });
    await expect(syncOneAccountReplica("google-drive")).rejects.toMatchObject({ kind: "hash-mismatch" });
    expect(drive.requests.filter((request) => request.method === "GET" && request.url.searchParams.get("alt") === "media" && request.url.pathname.endsWith("/account-data")), "read twice").toHaveLength(2);

    await repairAccountReplica("google-drive");
    const stored = JSON.parse(drive.find("account-data.json").content) as { manifest: AccountSyncManifest; data: unknown };
    expect(stored.manifest.contentHash).toBe(await accountContentHash(stored.data));
    expect(stored.manifest.writerVersion).toBe("0.151.0");
    expect(compareVectorClocks(stored.manifest.vectorClock, content.manifest.vectorClock)).toBe("ahead");
    expect(replica("google")).toMatchObject({ status: "idle" });
  });

  it("is not replaced when it reads well again: the sync just takes it", async () => {
    github.load(repositoryOfVersion("0.151.0"));
    await repairAccountReplica("github");
    expect(github.state.writes).toBe(0);
    expect(replica()).toMatchObject({ status: "idle" });
  });

  it("is never replaced when a newer version wrote it", async () => {
    const files = repositoryOfVersion("0.152.0");
    files.set("books.json", files.get("books.json")!.replace("Il romanzo", "Un altro romanzo"));
    github.load(files);
    await expect(repairAccountReplica("github")).rejects.toMatchObject({ kind: "newer-version" });
    expect(github.state.writes).toBe(0);
  });
});

describe("fields this version does not know", () => {
  it("are kept when a copy is taken and written again", async () => {
    // A copy with what a later version could add: keys of the settings, of a book, of an integration, of a chat, of the costs and of the clipboard.
    const files = repositoryOfVersion("0.151.0");
    const json = (path: string) => JSON.parse(files.get(path)!);
    const put = (path: string, value: unknown) => files.set(path, `${JSON.stringify(value, null, 2)}\n`);
    put("settings.json", { ...json("settings.json"), futureSetting: { kept: true }, aiIntegrations: json("settings.json").aiIntegrations.map((entry: object) => ({ ...entry, futureIntegrationField: 1 })) });
    put("books.json", json("books.json").map((book: object) => ({ ...book, futureBookField: "kept" })));
    put("costs.json", { ...json("costs.json"), futureCostsField: [1, 2] });
    put("clipboard.json", json("clipboard.json").map((entry: object) => ({ ...entry, futureClipField: true })));
    const chatPath = [...files.keys()].find((path) => path.startsWith("chats/"))!;
    put(chatPath, { ...json(chatPath), futureChatField: { kept: "yes" } });
    const data = parseAccountRepositoryFiles(files).data;
    // The settings are read as this version keeps them (an old key of a deleted setting is not kept: nothing migrates it), and written as they are.
    put("settings.json", data.settings);
    const manifest = { ...manifestOf(files), contentHash: (await accountSyncEnvelope({ dirty: false, manifest: manifestOf(files), data })).manifest.contentHash };
    put("manifest.json", manifest);
    github.load(files);

    await syncOneAccountReplica("github");
    await saveLocalAccountClipboard([...(await localSnapshot()).data.clipboard, { id: "phone", text: "Scritto sul telefono", at: "2026-11-28T12:00:00.000Z" }]);
    await syncOneAccountReplica("github");
    expect(github.state.writes).toBe(1);

    const written = github.files();
    const read = (path: string) => JSON.parse(written.get(path)!);
    expect(read("settings.json").futureSetting).toEqual({ kept: true });
    expect(read("settings.json").aiIntegrations[0].futureIntegrationField).toBe(1);
    expect(read("books.json").map((book: { futureBookField?: string }) => book.futureBookField)).toEqual(["kept", "kept"]);
    expect(read("costs.json").futureCostsField).toEqual([1, 2]);
    expect(read("clipboard.json").find((entry: { id: string }) => entry.id === "clip-1").futureClipField).toBe(true);
    expect(read(chatPath).futureChatField).toEqual({ kept: "yes" });
  });

  it("are kept by the choice of a copy when copies differ", async () => {
    const local = await localSnapshot();
    const remote = parseAccountRepositoryFiles(repositoryOfVersion("0.151.0"));
    const withFuture = { ...remote.data, settings: { ...remote.data.settings, futureSetting: { kept: true } } } as typeof remote.data;
    const kept = await reconciledAccountData({ local, remotes: [{ backend: "github", ...remote, data: withFuture }] }, "github");
    expect((kept.settings as unknown as { futureSetting: unknown }).futureSetting).toEqual({ kept: true });
  });

  it("include the account's own that came later: budgets, annotation tags, reader passwords, wildcards and the raise of the routing limits go through as they are", async () => {
    const later = {
      costBudgets: { warnAt: 70, counts: "autopilot", global: { EUR: { month: 50 } }, books: { "book-github": { EUR: { total: 100 } } } },
      annotations: { tags: [{ id: "tag-ritmo", name: "Ritmo", description: "Rallenta qui", mark: { underline: "wavy", color: "amber", icon: "clock" }, createdAt: "2026-11-20T00:00:00.000Z", updatedAt: "2026-11-21T00:00:00.000Z" }], publicNoticeSeen: ["writer/novel"] },
      readerAccess: { "writer/novel": [{ id: "pw-1", label: "Lettori", value: "fixture-password", createdAt: "2026-11-20T00:00:00.000Z", secretName: "NARRARIUM_READER_PASSWORD_1", status: "active" }] },
      wildcards: { version: 1, entries: [{ id: "wildcard:custom:fixture", slug: "fixture", text: "# Fixture\n", updatedAt: "2026-11-22T00:00:00.000Z" }] },
    };
    const routingExecution = { ...DEFAULT_SETTINGS.routingExecution, raisedFrom: { maxTokenAttempts: 100_000, at: "2026-11-20T00:00:00.000Z" } };
    const desktop = snapshotOf({ ...DEFAULT_SETTINGS, ...later, routingExecution } as typeof DEFAULT_SETTINGS);
    github.load((await serializeAccountRepository({ ...desktop, manifest: { ...desktop.manifest, vectorClock: { desktop: 4 } } })).files);

    await syncOneAccountReplica("github");
    await saveLocalAccountClipboard([{ id: "phone", text: "Scritto sul telefono", at: "2026-11-28T12:00:00.000Z" }]);
    await syncOneAccountReplica("github");
    expect(github.state.writes).toBe(1);
    const written = JSON.parse(github.files().get("settings.json")!) as Record<string, unknown>;
    for (const [key, value] of Object.entries(later)) expect(written[key], key).toEqual(value);
    expect(written.routingExecution).toEqual(routingExecution);
  });
});
