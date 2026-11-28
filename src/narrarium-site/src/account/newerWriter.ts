import { APP_VERSION } from "@/config/version";
import { isNewerAppVersion } from "@/lib/appVersion";
import type { AccountSyncBackendKind, AccountSyncManifest, LocalReplicaState } from "@/account/types";

/**
 * The copy on a service was written by a newer version of Narrarium than this one. This device leaves it as it is: it does not take it (it would read it
 * with what it knows, and lose or misread what it does not) and does not write over it, until the app is updated here.
 */
export class AccountWrittenByNewerVersionError extends Error {
  readonly code = "ACCOUNT_WRITTEN_BY_NEWER_VERSION";
  constructor(readonly backend: AccountSyncBackendKind, readonly writerVersion: string) {
    super(`The account data on ${backend} were written by Narrarium ${writerVersion}, newer than this app (${APP_VERSION}).`);
    this.name = "AccountWrittenByNewerVersionError";
  }
}

/** The version of Narrarium that wrote a copy, when it is newer than this app: such a copy is neither taken nor written over here. */
export function newerWriterOf(manifest: Pick<AccountSyncManifest, "writerVersion">): string | undefined {
  return manifest.writerVersion && isNewerAppVersion(manifest.writerVersion, APP_VERSION) ? manifest.writerVersion : undefined;
}

/** A service that holds a copy from a newer version, while this app is still older than it: only an update (or the person) makes it worth asking again. */
export function waitsForUpdate(replica: Pick<LocalReplicaState, "errorKind" | "writerVersion"> | undefined): boolean {
  return replica?.errorKind === "newer-version" && Boolean(replica.writerVersion && isNewerAppVersion(replica.writerVersion, APP_VERSION));
}
