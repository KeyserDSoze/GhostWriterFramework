import type { AccountRemoteExpectation, AccountRemoteSnapshot, AccountSyncBackend, AccountSyncBackendKind, AccountSyncManifest, LocalAccountSnapshot, SyncableAccountData } from "@/account/types";
import { ACCOUNT_SYNC_APPLICATION, ACCOUNT_SYNC_SCHEMA_VERSION } from "@/account/types";
import { accountContentHash } from "@/account/vectorClock";
import { AccountContentHashMismatchError, accountSyncEnvelope, normalizeSyncableAccountData, parseAccountSyncEnvelope, readAccountSyncEnvelope } from "@/account/serialization";
import type { CostsFile } from "@/costs/model";
import { deleteAppJson, loadAppJson, saveAppJson } from "@/drive/jsonFile";
import { preflightCloudMigration } from "@/drive/migration";
import { registerCloudAccount } from "@/drive/cloudWriteBarrier";
import type { AuthProvider } from "@/store/authStore";

const ACCOUNT_DATA_FILE = "account-data.json";
const MANIFEST_FILE = "manifest.json";
const CONTENT_HASH_MISMATCH = "Account snapshot content hash does not match its manifest.";

export class DriveAccountSyncBackend implements AccountSyncBackend {
  readonly kind: AccountSyncBackendKind;

  constructor(
    private readonly provider: AuthProvider,
    private readonly accessToken: string,
    private readonly providerAccountId: string,
  ) {
    this.kind = provider === "google" ? "google-drive" : "onedrive";
    registerCloudAccount(provider, accessToken, providerAccountId);
  }

  async pull(): Promise<AccountRemoteSnapshot | null> {
    const publishedManifest = await loadAppJson<AccountSyncManifest>(this.provider, this.accessToken, MANIFEST_FILE);
    const current = await loadAppJson<unknown>(this.provider, this.accessToken, ACCOUNT_DATA_FILE);
    if (current.data) {
      // The envelope is self-describing and atomic. A stale external manifest is
      // repairable on the next push and must not make a valid snapshot unreadable.
      const formatOf = (manifest: AccountSyncManifest) => (publishedManifest.data?.snapshotId === manifest.snapshotId ? "current" as const : "repair" as const);
      let envelope;
      try { envelope = await readAccountSyncEnvelope(current.data, CONTENT_HASH_MISMATCH); }
      catch (error) {
        if (error instanceof AccountContentHashMismatchError) Object.assign(error, { revision: current.revision, format: formatOf(error.manifest) });
        throw error;
      }
      const format = formatOf(envelope.manifest);
      return { backend: this.kind, ...envelope, revision: current.revision, format };
    }

    // Legacy providers did not have a manifest. Import their complete dataset
    // without modifying or deleting the old representation.
    try {
      const legacy = await preflightCloudMigration({ provider: this.provider, accessToken: this.accessToken });
      const data = normalizeSyncableAccountData({
        schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION,
        settings: legacy.settings,
        costs: withoutReadTime(legacy.costs),
        clipboard: legacy.clipboard as SyncableAccountData["clipboard"],
        chats: legacy.chats,
      });
      const manifest: AccountSyncManifest = {
        application: ACCOUNT_SYNC_APPLICATION,
        schemaVersion: ACCOUNT_SYNC_SCHEMA_VERSION,
        snapshotId: crypto.randomUUID(),
        modifiedAtUtc: new Date().toISOString(),
        modifiedByDeviceId: `legacy-${this.provider}-${this.providerAccountId}`,
        vectorClock: { [`legacy-${this.provider}-${this.providerAccountId}`]: 1 },
        contentHash: await accountContentHash(data),
      };
      return { backend: this.kind, data, manifest, format: "legacy" };
    } catch (error) {
      if (error instanceof Error && /missing|404/i.test(error.message)) return null;
      throw error;
    }
  }

  async push(snapshot: LocalAccountSnapshot, expected: AccountRemoteExpectation): Promise<{ revision?: string }> {
    const envelope = await accountSyncEnvelope(snapshot);
    const existing = await loadAppJson<unknown>(this.provider, this.accessToken, ACCOUNT_DATA_FILE);
    let revision: string | undefined;
    if (existing.data) {
      const current = parseAccountSyncEnvelope(existing.data);
      if (expected.absent || expected.format === "legacy" || !expected.snapshotId || current.manifest.snapshotId !== expected.snapshotId) throw new Error(`${this.kind} account data changed before it could be updated.`);
      // Replicas recorded before Google revisions came from the file version carry none: the snapshot identity checked
      // above is their guard, and the write stays conditional on the revision that was just read.
      revision = expected.revision ?? existing.revision;
      if (!revision) throw new Error(`${this.kind} did not provide a revision for a conditional account update.`);
    } else if (expected.format === "legacy") {
      const legacy = await this.pull();
      if (!legacy || legacy.format !== "legacy" || legacy.manifest.contentHash !== expected.contentHash) throw new Error(`${this.kind} legacy account data changed before first publication.`);
    } else if (!expected.absent) throw new Error(`${this.kind} account data was deleted before it could be updated.`);
    const saved = await saveAppJson(this.provider, this.accessToken, ACCOUNT_DATA_FILE, envelope, existing.driveFileId, revision);
    const existingManifest = await loadAppJson<AccountSyncManifest>(this.provider, this.accessToken, MANIFEST_FILE);
    await saveAppJson(this.provider, this.accessToken, MANIFEST_FILE, envelope.manifest, existingManifest.driveFileId, existingManifest.revision);
    const verified = await loadAppJson<unknown>(this.provider, this.accessToken, ACCOUNT_DATA_FILE);
    if (!verified.data) throw new Error(`${this.kind} did not retain the account snapshot.`);
    const parsed = await readAccountSyncEnvelope(verified.data, CONTENT_HASH_MISMATCH);
    if (parsed.manifest.snapshotId !== envelope.manifest.snapshotId || parsed.manifest.contentHash !== envelope.manifest.contentHash) {
      throw new Error(`${this.kind} account snapshot verification failed.`);
    }
    return { revision: saved.revision };
  }

  async deleteRemoteData(): Promise<void> {
    await deleteAppJson(this.provider, this.accessToken, MANIFEST_FILE);
    await deleteAppJson(this.provider, this.accessToken, ACCOUNT_DATA_FILE);
  }
}

/**
 * Without a costs file the legacy reader makes empty costs dated when it reads: the date of no costs is fixed, so that two readings of the same legacy
 * data hash the same (the first publication compares them).
 */
function withoutReadTime(costs: CostsFile): CostsFile {
  return Object.keys(costs.books ?? {}).length || costs.ledger ? costs : { ...costs, updatedAt: "1970-01-01T00:00:00.000Z" };
}
