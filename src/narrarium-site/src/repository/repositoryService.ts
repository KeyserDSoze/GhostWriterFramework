import type { LayoutEntryRef } from "@/repository/repositoryLayoutError";
import { workingCopyOwnerId } from "@/repository/bookLocator";
import { Octokit } from "@octokit/rest";
import type { BookEntry } from "@/types/settings";
import type { BookStructure } from "@/types/book";
import { assertRepositoryOperationScopeCurrent, captureRepositoryOperationScope, currentRepositoryScopeIdentity, RepositoryOwnershipChangedError, type RepositoryOperationScope } from "@/repository/repositoryOperationScope";
import {
  addLocalRepoLog,
  adoptLegacyEmailScopedRepository,
  applyLocalFileChangesAtomically,
  applyCloneRepairAtomically,
  claimLocalRepositoryRepair,
  claimLegacyLocalRepositoryMigration,
  clearPendingBranch,
  classifyLegacyLocalRepositoryMigration,
  createLocalRepositoryClone,
  applyRemoteMergeAtomically,
  buildLocalBookStructure,
  createLocalCommit,
  createLocalRecoverySnapshot,
  getLocalFileEntry,
  getLocalRecoverySnapshot,
  getLocalRepository,
  getLocalRepositoryByBook,
  listLocalRepositoriesByBook,
  getLocalRepositoryById,
  countLocalFiles,
  estimateRecoverySnapshotBytes,
  listAllLocalFiles,
  listDirtyLocalFiles,
  MAX_RECOVERY_SNAPSHOT_BYTES_PER_REPOSITORY,
  listUnpublishedLocalPaths,
  listUnpushedLocalCommits,
  recordRepositoryDiagnostic,
  type RepositoryDiagnosticOperation,
  type RepositoryDiagnosticStage,
  markLocalRepositoryRemoteCheck,
  markLocalRepositoryRemoteChecking,
  markLocalRepositoryRemoteFailure,
  markLocalRepositoryCloneComplete,
  markLocalRepositoryRepairRequired,
  heartbeatRepositoryLifecycleLease,
  acquireRepositoryMutationLease,
  heartbeatRepositoryMutationLease,
  releaseRepositoryMutationLease,
  markLocalCommitsPushed,
  putCleanLocalFile,
  putCleanLocalFileScoped,
  putLocalRepository,
  releaseLocalRepositoryRepair,
  releaseLegacyLocalRepositoryMigration,
  reclaimExpiredRepositoryLifecycleLease,
  replaceLocalTreeAtomically,
  restoreLocalRecoverySnapshot,
  restoreUnpushedCommitsAsDirty,
  sha256Bytes,
  settleLocalSourceOverwriteAtomically,
  settleLocalRepositoryAttachment,
  settleOrphanedCommittedFiles,
  updateLocalRepositoryHead,
  type LocalCommitFile,
  type LocalRepositoryMeta,
  type LocalRepositoryFile,
  type LocalRepositoryRecovery,
  type RemoteTreeFile,
} from "@/repository/localRepository";
import { lookupRepositoryMaintenanceTarget, removeRepositoryWithBackupReceipt, RepositoryMaintenanceError, resolveRepositoryMaintenanceTarget } from "@/repository/repositoryMaintenance";
import { reconcileRemoteMutation } from "@/repository/remoteMutationReconciliation";
import { classifyRepositoryError, RepositoryError } from "@/repository/repositoryError";
import { createTrackedGitHubClient } from "@/repository/githubRequest";
import { recordRepositoryReadValidated, recordRepositoryWriteValidated, tokenExpirationFromHeaders, writeTokenHealth, type TokenHealth, type TokenHealthTarget } from "@/repository/tokenHealth";
import { RepositoryByteMeter, RepositoryLimitExceededError, REPOSITORY_TRANSFER_LIMIT_BYTES, assertRepositoryAggregateBytes, assertRepositoryFileBytes, bytesToBase64, utf8Bytes } from "@/repository/repositoryLimits";
import { fetchRepositoryBlobBytes } from "@/repository/repositoryBlobTransport";
import { RecoveryStepError, type RecoveryContext } from "@/repository/recoveryRun";
import { mapLimitStop, recoveryFetch } from "@/repository/recoveryTransfer";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { buildInitialBookFiles } from "@/narrarium/bookScaffold";
import { REPOSITORY_LOCK_PREFIX } from "@/branches/locks";
import { isAnnotationsPath } from "@/annotations/paths";

const TEXT_EXTENSIONS = new Set(["md", "markdown", "txt", "json", "yaml", "yml", "toml", "csv", "html", "css", "js", "ts", "tsx"]);

function tokenHealthTarget(input: Pick<ExactRepositoryTarget, "accountIdentity" | "owner" | "repo" | "branch"> & { token: string }): TokenHealthTarget {
  return { accountIdentity: input.accountIdentity, token: input.token, owner: input.owner, repo: input.repo, branch: input.branch };
}

/** The internals exported below (`export async function …Leased`, the lease, the scope) are for `@/repository/branchSync`, which loads with the branch sync. */
export function trackedOctokit(token: string, target?: Pick<ExactRepositoryTarget, "accountIdentity" | "owner" | "repo" | "branch">, fetchImpl?: typeof fetch): Octokit {
  return createTrackedGitHubClient(token, target, fetchImpl);
}

export interface LocalCloneProgress {
  done: number;
  total: number;
  path?: string;
  phase?: "cloning" | "migrating" | "repairing" | "finalizing";
}

export interface RemoteStatusResult {
  remoteHeadSha: string;
  changed: boolean;
}

export interface PushResult {
  commitSha: string;
  files: number;
  recoveryPaths?: string[];
}

export class RemoteHeadMismatchError extends Error {
  readonly code = "REMOTE_HEAD_MISMATCH";
  constructor(readonly expectedRemoteHeadSha: string, readonly actualRemoteHeadSha: string) {
    super(`Remote head changed: expected ${expectedRemoteHeadSha}, found ${actualRemoteHeadSha}.`);
    this.name = "RemoteHeadMismatchError";
  }
}

export interface PushLocalCommitsInput {
  bookId: string;
  token: string;
  expectedRemoteHeadSha?: string;
  repoId?: string;
  owner: string;
  repo: string;
  branch: string;
  accountIdentity: string;
  allowRemoteOverwrite?: boolean;
  confirmed?: boolean;
  signal?: AbortSignal;
  /** Called after each file the push sends to GitHub, with how many of them there are. */
  onFilePublished?: (done: number, total: number) => void;
}

export interface ExactRepositoryTarget {
  bookId: string;
  owner: string;
  repo: string;
  branch: string;
  accountIdentity: string;
  repoId?: string;
}

export interface SyncResult {
  pulled: number;
  keptLocal: number;
  committed: number;
  pushed: number;
  /** The changes still only on this device when the sync ended (they wait for the next one): none when it published everything. */
  unpublished: number;
}

/** The steps of a full sync, in their order, as the author follows them while it runs. */
export type RepositorySyncStep = "waiting" | "checking" | "downloading" | "merging" | "committing" | "publishing";

export interface RepositorySyncProgress {
  step: RepositorySyncStep;
  /** For `downloading` and `publishing`: the files done, of `total`. */
  done?: number;
  total?: number;
}

export interface RepositorySyncOptions {
  conflictResolutions?: Record<string, RepositorySyncConflictChoice>;
  /** Compare the two copies without applying, committing, or publishing; only conflicting remote blobs are downloaded. */
  preflightOnly?: boolean;
  onProgress?: (progress: RepositorySyncProgress) => void;
  /** Stops the sync while it has changed nothing yet (up to the end of the download); from the merge on it runs to its end and the signal is ignored. */
  signal?: AbortSignal;
  /** The `fetch` of a recovery (deadlines per request, bounded tries, honest waits): with it the files to bring are downloaded several at a time. */
  fetchImpl?: typeof fetch;
}

export type RepositorySyncConflictResolution = "local" | "remote";

export interface RepositorySyncConflict {
  path: string;
  kind: "text" | "binary";
  localContent: string | null;
  remoteContent: string | null;
  localDeleted: boolean;
  remoteDeleted: boolean;
  localHash: string | null;
  remoteSha: string | null;
  localBaseSha: string | null;
  localChanged: boolean;
}

export interface RepositorySyncConflictChoice {
  choice: RepositorySyncConflictResolution;
  expectedLocalHash: string | null;
  expectedRemoteSha: string | null;
  expectedLocalDeleted: boolean;
  expectedRemoteDeleted: boolean;
  expectedLocalBaseSha: string | null;
  expectedLocalChanged: boolean;
}

export class RepositorySyncConflictError extends Error {
  readonly code = "REPOSITORY_SYNC_CONFLICT";
  constructor(readonly conflicts: RepositorySyncConflict[]) {
    super(`Repository sync conflict: ${conflicts.map((conflict) => conflict.path).sort().join(", ")}`);
    this.name = "RepositorySyncConflictError";
  }
}

export class RepositorySyncChoiceStaleError extends Error {
  readonly code = "REPOSITORY_SYNC_CHOICE_STALE";
  constructor(readonly conflicts: RepositorySyncConflict[] = []) {
    super("Repository conflict choices are stale because the local or remote files changed. Review the current state and sync again.");
    this.name = "RepositorySyncChoiceStaleError";
  }
}

interface RemoteChangeState {
  remoteHeadSha: string;
  changed: boolean;
}

const repositoryMutationQueues = new Map<string, Promise<void>>();
type RepositoryEnsureOperation = {
  scope: RepositoryOperationScope;
  epoch: number;
  controller: AbortController;
  promise: Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean }>;
};

const repositoryEnsureOperations = new Map<string, RepositoryEnsureOperation>();
let repositoryEnsureEpoch = 0;

export function invalidateRepositoryEnsureOperations(epoch: number, accountIdentity?: string): void {
  repositoryEnsureEpoch = Math.max(repositoryEnsureEpoch, epoch);
  for (const [key, operation] of repositoryEnsureOperations) {
    if (!accountIdentity || operation.scope.accountIdentity === accountIdentity || operation.epoch < repositoryEnsureEpoch) {
      operation.controller.abort();
      repositoryEnsureOperations.delete(key);
    }
  }
}

/** Waits for `promise`, but gives up with the signal's reason as soon as it aborts: a wait for another operation never outlives the person's stop. */
function waitUnlessAborted(promise: Promise<unknown>, signal: AbortSignal | undefined): Promise<unknown> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Runs `run` while holding the working copy's lease, after the operations already queued for it. With a `signal`, the wait for the lease (the queue of this tab, the
 * lease of another tab, the Web Lock) ends with the signal and `run` never starts; once `run` has started the signal is the operation's own business.
 */
export async function withRepositoryMutationLease<T>(repoId: string, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const previous = repositoryMutationQueues.get(repoId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const queued = previous.then(() => current);
  repositoryMutationQueues.set(repoId, queued);
  let durableLease: Awaited<ReturnType<typeof acquireRepositoryMutationLease>> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  try {
    await waitUnlessAborted(previous, signal);
    // Some pure service tests intentionally omit IndexedDB; Web Locks or the
    // existing in-tab queue remain the available serialization boundary there.
    if (typeof indexedDB !== "undefined") durableLease = await acquireRepositoryMutationLease(repoId, undefined, signal);
    heartbeat = setInterval(() => { void heartbeatRepositoryMutationLease(durableLease!); }, 5_000);
    if (typeof navigator !== "undefined" && navigator.locks) {
      return await navigator.locks.request(`${REPOSITORY_LOCK_PREFIX}${repoId}`, { mode: "exclusive", ...(signal ? { signal } : {}) }, run);
    }
    return await run();
  } finally {
    if (heartbeat !== undefined) clearInterval(heartbeat);
    if (durableLease) await releaseRepositoryMutationLease(durableLease);
    release();
    if (repositoryMutationQueues.get(repoId) === queued) repositoryMutationQueues.delete(repoId);
  }
}

export function operationScope(target: ExactRepositoryTarget): RepositoryOperationScope {
  const scope = captureRepositoryOperationScope();
  if (scope.accountIdentity !== target.accountIdentity) throw new Error("Local repository account identity is not current.");
  return scope;
}

async function diagnostic(input: {
  meta: LocalRepositoryMeta;
  scope: RepositoryOperationScope;
  operationId: string;
  operation: RepositoryDiagnosticOperation;
  stage: RepositoryDiagnosticStage;
  outcome: "started" | "stage" | "success" | "failure" | "cancelled";
  startedAt: string;
  durationMs?: number;
  fileCount?: number;
  byteCount?: number;
  error?: unknown;
  errorOperation?: "read" | "update" | "compare";
  commitSha?: string;
}): Promise<void> {
  await recordRepositoryDiagnostic({
    repoId: input.meta.id,
    localInstanceId: input.meta.localInstanceId,
    ...input,
  }).catch(() => undefined);
}

export async function exactLocalRepository(target: ExactRepositoryTarget, scope = operationScope(target), options: { allowIncomplete?: boolean } = {}): Promise<LocalRepositoryMeta> {
  assertRepositoryOperationScopeCurrent(scope);
  if (!target.accountIdentity || target.accountIdentity !== currentRepositoryScopeIdentity()) throw new Error("Local repository account identity is not current.");
  const meta = target.repoId
    ? await getLocalRepositoryById(target.repoId, target.accountIdentity)
    : await getLocalRepository(target.owner, target.repo, target.branch, scope);
  if (!meta) throw new Error("Local repository is not ready.");
  if (meta.accountScope !== target.accountIdentity) throw new Error("Local repository account identity does not match.");
  if (meta.cloneComplete !== true && !options.allowIncomplete) throw new Error("Local repository is incomplete and requires repair.");
  if (meta.bookId !== target.bookId || meta.owner !== target.owner || meta.repo !== target.repo || meta.branch !== target.branch) {
    throw new Error("The selected local repository does not match the requested book and branch.");
  }
  return meta;
}

function extension(path: string): string {
  return (path.split(".").pop() ?? "").toLowerCase();
}

function isTextPath(path: string): boolean {
  return TEXT_EXTENSIONS.has(extension(path));
}

async function repositoryTransferAllowance(): Promise<number> {
  const storage: StorageEstimate = await navigator.storage?.estimate?.().catch(() => ({} as StorageEstimate)) ?? {};
  if (storage.quota === undefined) return REPOSITORY_TRANSFER_LIMIT_BYTES;
  return Math.min(REPOSITORY_TRANSFER_LIMIT_BYTES, Math.max(0, storage.quota - (storage.usage ?? 0)));
}

function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function mapLimit<T>(items: T[], limit: number, run: (item: T, index: number) => Promise<void>): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      await run(items[current], current);
    }
  });
  await Promise.all(workers);
}

async function withLifecycleHeartbeat<T>(repoId: string, scope: RepositoryOperationScope, operationId: string, run: () => Promise<T>): Promise<T> {
  await heartbeatRepositoryLifecycleLease(repoId, scope, operationId);
  const timer = window.setInterval(() => { void heartbeatRepositoryLifecycleLease(repoId, scope, operationId).catch(() => undefined); }, 10_000);
  try { return await run(); }
  finally { window.clearInterval(timer); }
}

/** The bytes of a file of a working copy, as GitHub has them when the file is clean. */
async function localFileBytes(file: LocalRepositoryFile): Promise<Uint8Array> {
  return file.kind === "text" ? new TextEncoder().encode(file.text ?? "") : new Uint8Array(await (file.blob ?? new Blob()).arrayBuffer());
}

/**
 * The files of the other copies of a book on this device (its other branches) that are exactly a blob of GitHub, by blob: clean, not committed, with the
 * blob they came from. A clone or a pull takes these instead of downloading them again. Only the blobs asked for are kept.
 */
async function reusableLocalBlobs(input: { bookId: string; owner: string; repo: string; accountIdentity: string; excludeRepoId: string }, wanted: ReadonlySet<string>): Promise<Map<string, LocalRepositoryFile>> {
  const found = new Map<string, LocalRepositoryFile>();
  if (!wanted.size || !input.owner || !input.repo) return found;
  const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
  const copies = (await listLocalRepositoriesByBook(input.bookId, input.accountIdentity).catch(() => []))
    .filter((row) => row.id !== input.excludeRepoId && row.cloneComplete === true && same(row.owner, input.owner) && same(row.repo, input.repo));
  for (const copy of copies) {
    for (const file of await listAllLocalFiles(copy.id)) {
      if (file.baseSha && wanted.has(file.baseSha) && !found.has(file.baseSha) && file.status === "clean" && !file.committed) found.set(file.baseSha, file);
    }
    if (found.size === wanted.size) break;
  }
  return found;
}

export async function ensureLocalBookStructure(input: {
  bookId: string;
  book: BookEntry;
  token: string;
  accountIdentity: string;
  branch?: string;
  onProgress?: (progress: LocalCloneProgress) => void;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean }> {
  const scope = operationScope({ bookId: input.bookId, owner: input.book.owner, repo: input.book.repo, branch: input.branch ?? "", accountIdentity: input.accountIdentity });
  const epoch = repositoryEnsureEpoch;
  const key = `${epoch}::${scope.accountGeneration}::${scope.accountIdentity}::${input.bookId}::${input.book.owner}/${input.book.repo}#${input.branch ?? ""}`.toLocaleLowerCase();
  const active = repositoryEnsureOperations.get(key);
  if (active) return active.promise;
  const controller = new AbortController();
  const promise = ensureLocalBookStructureOnce(input, scope, controller.signal);
  const operation = { scope, epoch, controller, promise };
  repositoryEnsureOperations.set(key, operation);
  try {
    const result = await promise;
    assertRepositoryOperationScopeCurrent(scope);
    if (repositoryEnsureEpoch !== epoch) throw new RepositoryOwnershipChangedError();
    return result;
  }
  finally { if (repositoryEnsureOperations.get(key) === operation) repositoryEnsureOperations.delete(key); }
}

async function ensureLocalBookStructureOnce(input: {
  bookId: string;
  book: BookEntry;
  token: string;
  accountIdentity: string;
  branch?: string;
  onProgress?: (progress: LocalCloneProgress) => void;
}, scope: RepositoryOperationScope, signal: AbortSignal): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean }> {
  assertRepositoryOperationScopeCurrent(scope);
  const branch = input.branch;
  let existing: LocalRepositoryMeta | null = null;
  if (branch) {
    input.onProgress?.({ done: 0, total: 0, phase: "migrating" });
    existing = await adoptLegacyEmailScopedRepository({ bookId: input.bookId, owner: input.book.owner, repo: input.book.repo, branch, scope });
    existing ??= await getLocalRepository(input.book.owner, input.book.repo, branch, scope);
  }
  if (existing) {
    // A repo is only trustworthy once its clone was verified complete. Legacy repos
    // (cloneComplete === undefined) and interrupted clones (=== false) get healed here.
    if (existing.cloneComplete === true) {
      input.onProgress?.({ done: 1, total: 1, phase: "finalizing" });
      return { meta: existing, structure: await buildLocalBookStructure(existing, input.book), cloned: false };
    }
    if (existing.operationLease) {
      const recovered = await recoverExpiredRepositoryLifecycle({ meta: existing, token: input.token, accountIdentity: input.accountIdentity, onProgress: input.onProgress, scope, entry: input.book });
      return { meta: recovered.meta, structure: recovered.structure, cloned: false };
    }
    const classified = existing.cloneComplete === undefined && existing.cloneStatus === undefined
      ? await migrateLegacyLocalRepository({ meta: existing, token: input.token, accountIdentity: input.accountIdentity, scope })
      : existing;
    if (classified.cloneComplete === true) return { meta: classified, structure: await buildLocalBookStructure(classified, input.book), cloned: false };
    const repaired = await verifyAndRepairLocalRepository({ meta: classified, token: input.token, accountIdentity: input.accountIdentity, onProgress: input.onProgress, scope, entry: input.book });
    return { meta: repaired.meta, structure: repaired.structure, cloned: false };
  }

  if (input.book.storageMode === "local-only") {
    if (!input.book.localRepositoryId) throw new Error("This local-only book belongs to another device and has no content in this workspace.");
    return createLocalOnlyBookRepository({ book: input.book, accountIdentity: input.accountIdentity, branch: branch || `local:${input.book.localRepositoryId}` });
  }

  const octokit = createTrackedGitHubClient(input.token);
  const repoData = await octokit.rest.repos.get({ owner: input.book.owner, repo: input.book.repo, request: { signal } });
  const defaultBranch = repoData.data.default_branch;
  const resolvedBranch = branch || defaultBranch;

  const persistent = await navigator.storage?.persist?.().catch(() => false);
  const ref = await octokit.rest.git.getRef({ owner: input.book.owner, repo: input.book.repo, ref: `heads/${resolvedBranch}`, request: { signal } });
  const headSha = ref.data.object.sha;
  const tree = await octokit.rest.git.getTree({ owner: input.book.owner, repo: input.book.repo, tree_sha: headSha, recursive: "1", request: { signal } });
  const blobs = tree.data.tree
    .filter((item) => item.type === "blob" && item.path)
    .map((item) => ({ path: item.path!, sha: item.sha, size: item.size ?? 0 }));
  const advertisedBytes = blobs.reduce((sum, blob) => sum + Math.max(0, blob.size), 0);
  assertRepositoryAggregateBytes(advertisedBytes, "transfer");
  const transferAllowance = await repositoryTransferAllowance();
  if (advertisedBytes > transferAllowance) throw new RepositoryLimitExceededError("transfer", "aggregate", advertisedBytes, transferAllowance);
  const cloneOperationId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const meta = await createLocalRepositoryClone({
    bookId: input.bookId,
    owner: input.book.owner,
    repo: input.book.repo,
    branch: resolvedBranch,
    defaultBranch,
    remoteHeadSha: headSha,
    clonedAt: new Date().toISOString(),
    // Mark incomplete up-front: only flip to true once every blob is stored, so an
    // interrupted clone can never masquerade as a complete, clean, synced repo.
    expectedFileCount: blobs.length,
  }, scope, cloneOperationId);
  await diagnostic({ meta, scope, operationId: cloneOperationId, operation: "clone", stage: "start", outcome: "started", startedAt, fileCount: blobs.length });
  if (persistent === false) await addLocalRepoLog(meta.id, scope, "error", "Browser storage persistence was not granted; export backups regularly because the working copy may be evicted");

  let done = 0;
  const transferMeter = new RepositoryByteMeter("transfer", transferAllowance);
  input.onProgress?.({ done, total: blobs.length, phase: "cloning" });
  // The files another branch of the book already has here, unchanged, are not downloaded again: a new branch costs only what differs.
  const reusable = await reusableLocalBlobs({ bookId: input.bookId, owner: input.book.owner, repo: input.book.repo, accountIdentity: input.accountIdentity, excludeRepoId: meta.id }, new Set(blobs.map((blob) => blob.sha).filter((sha): sha is string => Boolean(sha))));
  try {
    await withLifecycleHeartbeat(meta.id, scope, cloneOperationId, async () => {
    await mapLimit(blobs, 5, async (blob) => {
      if (!blob.sha) throw new Error(`Remote tree entry has no immutable blob SHA: ${blob.path}`);
      const local = reusable.get(blob.sha);
      const bytes = local ? await localFileBytes(local) : await fetchBlobBytesForRepository(input.token, input.book.owner, input.book.repo, blob.path, blob.sha, transferMeter, signal);
      assertRepositoryAggregateBytes(bytes.byteLength, "transfer", await repositoryTransferAllowance());
      if (isTextPath(blob.path)) {
        await putCleanLocalFileScoped({ repoId: meta.id, path: blob.path, kind: "text", text: new TextDecoder().decode(bytes), baseSha: blob.sha, size: bytes.byteLength }, scope, cloneOperationId);
      } else {
        await putCleanLocalFileScoped({ repoId: meta.id, path: blob.path, kind: "binary", blob: new Blob([bytesToArrayBuffer(bytes)]), baseSha: blob.sha, size: bytes.byteLength }, scope, cloneOperationId);
      }
      done += 1;
      input.onProgress?.({ done, total: blobs.length, path: blob.path, phase: "cloning" });
    });
    });
  } catch (error) {
    const classified = classifyRepositoryError(error, "read");
    await markLocalRepositoryRepairRequired(meta.id, scope, cloneOperationId).catch(() => undefined);
    await diagnostic({ meta, scope, operationId: cloneOperationId, operation: "clone", stage: "download", outcome: classified.kind === "abort" ? "cancelled" : "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), fileCount: done, error: classified });
    throw error;
  }

  if (tree.data.truncated) {
    // Extremely large tree we could not enumerate in one request: leave the repo
    // marked incomplete so it is re-verified, rather than trusting a partial file set.
    await markLocalRepositoryRepairRequired(meta.id, scope, cloneOperationId);
    await diagnostic({ meta, scope, operationId: cloneOperationId, operation: "clone", stage: "finalize", outcome: "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), fileCount: blobs.length, error: new Error("Remote tree truncated") });
    await addLocalRepoLog(meta.id, scope, "error", `Remote tree truncated at ${blobs.length} files; clone left ready for repair`);
    throw new Error("Remote tree is truncated; local clone remains repair-required and was not opened.");
  } else {
    input.onProgress?.({ done: blobs.length, total: blobs.length, phase: "finalizing" });
    await markLocalRepositoryCloneComplete(meta.id, scope, cloneOperationId, blobs.length, headSha);
    await diagnostic({ meta, scope, operationId: cloneOperationId, operation: "clone", stage: "finalize", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt), fileCount: blobs.length });
  }
  await addLocalRepoLog(meta.id, scope, "clone", `Cloned ${blobs.length} files from ${meta.branch}`);

  const finalMeta = await getLocalRepository(input.book.owner, input.book.repo, resolvedBranch, scope) ?? meta;
  return { meta: finalMeta, structure: await buildLocalBookStructure(finalMeta, input.book), cloned: true };
}

export async function createLocalOnlyBookRepository(input: {
  book: BookEntry;
  accountIdentity?: string;
  branch?: string;
  title?: string;
  author?: string;
  language?: string;
  /** Files the book starts with besides the scaffold: the outline of a size chosen at the creation. */
  files?: Array<{ path: string; content: string }>;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean }> {
  return createLocalOnlyRepository({
    book: input.book,
    accountIdentity: input.accountIdentity,
    branch: input.branch,
    files: () => [...buildInitialBookFiles({ title: input.title ?? input.book.name, author: input.author, language: input.language }), ...(input.files ?? [])],
  });
}

/**
 * A new project kept on this device: one working copy holding exactly the files given (`project.md`, `README.md`, the saga's folder, each book's folder),
 * recorded under the id of the entry that owns it (`book`: the owner of the project, whose `projectId` is its own id). The other entries of the project
 * share it through their `projectId`. The files are composed by `@/project/projectModel`; nothing here knows what a project is.
 */
export async function createLocalOnlyProjectRepository(input: {
  book: BookEntry;
  accountIdentity?: string;
  branch?: string;
  files: ReadonlyArray<{ path: string; content: string }>;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean }> {
  return createLocalOnlyRepository({ book: input.book, accountIdentity: input.accountIdentity, branch: input.branch, files: () => input.files });
}

async function createLocalOnlyRepository(input: {
  book: BookEntry;
  accountIdentity?: string;
  branch?: string;
  files: () => ReadonlyArray<{ path: string; content: string }>;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean }> {
  const accountIdentity = input.accountIdentity ?? localWorkspaceScope();
  if (!input.book.localRepositoryId) throw new Error("A stable local repository identity is required.");
  const branch = input.branch ?? `local:${input.book.localRepositoryId}`;
  const scope = operationScope({ bookId: workingCopyOwnerId(input.book), owner: "", repo: "", branch, accountIdentity });
  const existing = await getLocalRepository("", "", branch, scope);
  if (existing) return { meta: existing, structure: await buildLocalBookStructure(existing, input.book), cloned: false };
  const now = new Date().toISOString();
  const meta = await putLocalRepository({
    bookId: workingCopyOwnerId(input.book),
    repositoryKind: "book",
    remoteKind: "none",
    localRepositoryId: input.book.localRepositoryId,
    owner: "",
    repo: "",
    branch,
    defaultBranch: branch,
    remoteHeadSha: `local:${crypto.randomUUID()}`,
    clonedAt: now,
    cloneComplete: true,
    cloneStatus: "complete",
    expectedFileCount: 0,
  }, scope);
  for (const file of input.files()) await putCleanLocalFile({ repoId: meta.id, path: file.path, kind: "text", text: file.content, size: utf8Bytes(file.content) }, scope);
  await addLocalRepoLog(meta.id, scope, "clone", "Created local-only book repository");
  return { meta, structure: await buildLocalBookStructure(meta, input.book), cloned: true };
}

export interface AttachLocalBookResult {
  owner: string;
  repo: string;
  branch: string;
  remoteHeadSha: string;
  repoId: string;
  /** What the creation did and could not do: the workflow, Pages, the warnings (see `@/github/bookRepository`). */
  creation: import("@/github/bookRepository").CreateCompleteBookRepositoryResult;
}

/**
 * Publishes a book that lives on this device as a complete book repository: the files of the book, plus what the framework template has and the book
 * lacks (the reader, the Pages workflow, the instructions of the writing agents, the scripts), through the same service that creates a new book on GitHub.
 * The service sends text inline in a few trees, never one request for each file. Nothing the book already has is replaced by the template.
 */
export async function attachLocalBookToGitHub(input: {
  book: BookEntry;
  token: string;
  owner: string;
  repo: string;
  createRepository?: boolean;
  overwriteExisting?: boolean;
  visibility?: "private" | "public";
  pages?: "enable" | "skip";
  /** Runs before the workflow lands (see `createCompleteBookRepository`): the first password of a protected reader. */
  beforeWorkflow?: import("@/github/bookRepository").CreateCompleteBookRepositoryInput["beforeWorkflow"];
  signal?: AbortSignal;
  onProgress?: (progress: import("@/github/bookRepository").BookRepositoryProgress) => void;
  /** Tests give a fake client. */
  octokit?: Octokit;
}): Promise<AttachLocalBookResult> {
  if (input.book.storageMode !== "local-only") throw new Error("Only a local-only book can be attached with this operation.");
  const scope = operationScope({ bookId: input.book.id, owner: "", repo: "", branch: input.book.activeBranch ?? `local:${input.book.localRepositoryId ?? input.book.id}`, accountIdentity: localWorkspaceScope() });
  const local = await getLocalRepositoryByBook(input.book.id, scope.accountIdentity);
  if (!local || local.remoteKind !== "none") throw new Error("The local-only working copy is unavailable or already connected.");
  // The commits are read before the files: a commit made while the book uploads is not among those marked as published, and the next sync publishes it.
  const commits = await listUnpushedLocalCommits(local.id);
  const allFiles = await listAllLocalFiles(local.id);
  const localFiles = allFiles.filter((file) => file.status !== "deleted");
  if (!localFiles.length) throw new Error("The local book has no files to publish.");
  const [{ createCompleteBookRepository }, { loadBookTemplate, templateFilesMissingFrom }] = await Promise.all([import("@/github/bookRepository"), import("@/narrarium/bookTemplate")]);
  const files: import("@/github/bookRepository").BookRepositoryFile[] = [];
  for (const file of localFiles) {
    if (file.kind === "text") files.push({ path: file.path, content: file.text ?? "" });
    else files.push({ path: file.path, bytes: file.blob ? new Uint8Array(await file.blob.arrayBuffer()) : new Uint8Array() });
  }
  const title = localFiles.find((file) => file.path === "book.md")?.text?.match(/^title:\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "") || input.book.name;
  const template = await loadBookTemplate();
  const added = templateFilesMissingFrom(template, files.map((file) => file.path), title);
  const creation = await createCompleteBookRepository({
    token: input.token,
    octokit: input.octokit,
    owner: input.owner.trim(),
    name: input.repo.trim(),
    description: `Narrarium book: ${input.book.name}`,
    visibility: input.visibility ?? "private",
    files: [...files, ...added],
    existing: input.overwriteExisting ? "overwrite" : "empty",
    createIfMissing: input.createRepository !== false,
    pages: input.pages,
    beforeWorkflow: input.beforeWorkflow,
    // The branch the book had on this device: a repository made now or empty gets it as its default branch; one with history keeps its own.
    branch: input.book.localBranchName?.trim() || "main",
    commitMessage: "Initialize Narrarium book from local workspace",
    signal: input.signal,
    onProgress: input.onProgress,
  });
  const branch = creation.defaultBranch;
  const pushedShas: Record<string, string> = {};
  for (const file of localFiles) if (creation.shas[file.path]) pushedShas[file.path] = creation.shas[file.path];
  // The files the template added are in the repository now: they are in the working copy too, clean, so that the copy is the repository and a later
  // pull does not read their absence as a deletion.
  for (const file of added) {
    const sha = creation.shas[file.path];
    if (!sha || !("content" in file)) continue;
    await putCleanLocalFile({ repoId: local.id, path: file.path, kind: "text", text: file.content, baseSha: sha, size: utf8Bytes(file.content) }, scope).catch(() => undefined);
  }
  await settleLocalRepositoryAttachment({ repoId: local.id, scope, remoteHeadSha: creation.headSha, expectedFiles: allFiles, commitIds: commits.map((entry) => entry.id), pushedShas, remote: { owner: creation.owner, repo: creation.repo, branch, defaultBranch: branch } });
  await addLocalRepoLog(local.id, scope, "push", `Attached local book to ${creation.owner}/${creation.repo} at ${creation.headSha.slice(0, 7)}`);
  return { owner: creation.owner, repo: creation.repo, branch, remoteHeadSha: creation.headSha, repoId: local.id, creation };
}

export async function migrateLegacyLocalRepository(input: { meta: LocalRepositoryMeta; token: string; accountIdentity: string; scope?: RepositoryOperationScope }): Promise<LocalRepositoryMeta> {
  const scope = input.scope ?? operationScope({ ...input.meta, accountIdentity: input.accountIdentity });
  assertRepositoryOperationScopeCurrent(scope);
  const migrationOperationId = crypto.randomUUID();
  const target = { ...input.meta, repoId: input.meta.id, accountIdentity: input.accountIdentity };
  const selected = await exactLocalRepository(target, scope, { allowIncomplete: true });
  return withRepositoryMutationLease(selected.id, async () => {
    const claimed = await claimLegacyLocalRepositoryMigration(selected.id, scope, migrationOperationId);
    try {
      return await withLifecycleHeartbeat(claimed.id, scope, migrationOperationId, async () => {
      const octokit = trackedOctokit(input.token, { accountIdentity: input.accountIdentity, owner: input.meta.owner, repo: input.meta.repo, branch: input.meta.branch });
      const tree = await octokit.rest.git.getTree({ owner: claimed.owner, repo: claimed.repo, tree_sha: claimed.remoteHeadSha, recursive: "1" });
      if (tree.data.truncated) throw new Error("Remote tree is truncated; legacy local repository migration remains retryable.");
      const remoteBlobs = tree.data.tree.filter((entry) => entry.type === "blob" && entry.path && entry.sha).map((entry) => ({ path: entry.path!, sha: entry.sha! }));
      const localFiles = await listAllLocalFiles(claimed.id);
      const localByPath = new Map(localFiles.map((file) => [file.path, file]));
      const transferMeter = new RepositoryByteMeter("transfer", await repositoryTransferAllowance());
      let complete = localFiles.length === remoteBlobs.length && localFiles.every((file) => file.status === "clean" && !file.committed);
      for (const remote of remoteBlobs) {
        const local = localByPath.get(remote.path);
        if (!local || local.status !== "clean" || local.committed || local.baseSha !== remote.sha) { complete = false; continue; }
        const bytes = await fetchBlobBytesForRepository(input.token, claimed.owner, claimed.repo, remote.path, remote.sha, transferMeter);
        if (await sha256Bytes(bytes) !== local.currentHash) complete = false;
      }
      return await classifyLegacyLocalRepositoryMigration({ repoId: claimed.id, scope, migrationOperationId, expectedRemoteHeadSha: claimed.remoteHeadSha, expectedFiles: localFiles, expectedFileCount: remoteBlobs.length, complete });
      });
    } catch (error) {
      await releaseLegacyLocalRepositoryMigration(claimed.id, scope, migrationOperationId).catch(() => undefined);
      throw error;
    }
  });
}

/**
 * Fetch a single blob by its git object sha (exact content, independent of branch tip).
 */
export async function fetchBlobBytesForRepository(token: string, owner: string, repo: string, path: string, fileSha: string, meter: RepositoryByteMeter, signal?: AbortSignal, fetchImpl?: typeof fetch): Promise<Uint8Array> {
  return fetchRepositoryBlobBytes({ token, owner, repo, path, sha: fileSha, kind: isTextPath(path) ? "text" : "binary", meter, signal, fetchImpl });
}

export async function restoreLocalFilesToBase(input: {
  repoId: string;
  bookId: string;
  owner: string;
  repo: string;
  branch: string;
  accountIdentity: string;
  paths: string[];
  token?: string;
}): Promise<{ restored: number }> {
  const scope = operationScope(input);
  await exactLocalRepository(input, scope);
  const uniquePaths = [...new Set(input.paths)];
  if (!uniquePaths.length) return { restored: 0 };

  const selected = (await Promise.all(uniquePaths.map((path) => getLocalFileEntry(input.repoId, path, scope))))
     .filter((file): file is LocalRepositoryFile => Boolean(file && file.status !== "clean"));
  const remote = input.token ? trackedOctokit(input.token, input) : null;
  const deletes: string[] = [];
  const writes: Array<{ path: string; kind: "text"; text: string } | { path: string; kind: "binary"; bytes: Uint8Array }> = [];
  const transferMeter = new RepositoryByteMeter("mutation");
  const expected = new Map(selected.map((file) => [file.path, file.currentHash]));
  for (const file of selected) {
    if (file.status === "new") { deletes.push(file.path); continue; }
    if (!file.baseSha) throw new Error(`Cannot restore ${file.path} because its clean base snapshot is unavailable.`);
    if (!remote) throw new Error(`Cannot restore ${file.path} without a GitHub token for its clean base snapshot.`);
    const bytes = await fetchBlobBytesForRepository(input.token!, input.owner, input.repo, file.path, file.baseSha, transferMeter);
    writes.push(file.kind === "binary"
      ? { path: file.path, kind: "binary", bytes }
      : { path: file.path, kind: "text", text: new TextDecoder().decode(bytes) });
  }
  if (selected.length) await applyLocalFileChangesAtomically(input.repoId, scope, deletes, writes, expected);
  const restored = selected.length;

  if (restored) {
    await addLocalRepoLog(input.repoId, scope, "reset", `Restored ${restored} local file${restored === 1 ? "" : "s"} to the clean base state`);
  }
  return { restored };
}

/**
 * Heal an incomplete or unverified local clone: re-fetch any blob from the repo's
 * recorded head tree that is missing locally (or stored clean with a stale base sha),
 * without touching the user's dirty/uncommitted edits. Marks the repo clone-complete.
 */
export async function verifyAndRepairLocalRepository(input: {
  meta: LocalRepositoryMeta;
  token: string;
  accountIdentity: string;
  onProgress?: (progress: LocalCloneProgress) => void;
  scope?: RepositoryOperationScope;
  /** The library entry of the book the structure is built for (its `root`): absent for a book at the root of its repository. */
  entry?: LayoutEntryRef;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; repaired: number }> {
  const { meta, token } = input;
  const scope = input.scope ?? operationScope({ ...meta, accountIdentity: input.accountIdentity });
  assertRepositoryOperationScopeCurrent(scope);
  const repairOperationId = crypto.randomUUID();
  const target = { ...meta, repoId: meta.id, accountIdentity: input.accountIdentity };
  const selected = await exactLocalRepository(target, scope, { allowIncomplete: true });
  return withRepositoryMutationLease(selected.id, async () => {
    const claimed = await claimLocalRepositoryRepair(selected.id, scope, repairOperationId);
    const startedAt = new Date().toISOString();
    await diagnostic({ meta: claimed, scope, operationId: repairOperationId, operation: "repair", stage: "start", outcome: "started", startedAt });
    try {
      const result = await withLifecycleHeartbeat(claimed.id, scope, repairOperationId, () => verifyAndRepairLocalRepositoryLeased(claimed, token, scope, repairOperationId, input.onProgress, input.entry));
      await diagnostic({ meta: claimed, scope, operationId: repairOperationId, operation: "repair", stage: "finalize", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt), fileCount: result.repaired });
      return result;
    } catch (error) {
      await releaseLocalRepositoryRepair(claimed.id, scope, repairOperationId).catch(() => undefined);
      const classified = classifyRepositoryError(error, "compare");
      await diagnostic({ meta: claimed, scope, operationId: repairOperationId, operation: "repair", stage: "download", outcome: classified.kind === "abort" ? "cancelled" : "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error: classified });
      throw error;
    }
  });
}

export async function recoverExpiredRepositoryLifecycle(input: {
  meta: LocalRepositoryMeta;
  token: string;
  accountIdentity: string;
  onProgress?: (progress: LocalCloneProgress) => void;
  scope?: RepositoryOperationScope;
  entry?: LayoutEntryRef;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; repaired: number }> {
  const scope = input.scope ?? operationScope({ ...input.meta, accountIdentity: input.accountIdentity });
  assertRepositoryOperationScopeCurrent(scope);
  const operationId = crypto.randomUUID();
  const reclaimed = await reclaimExpiredRepositoryLifecycleLease(input.meta.id, scope, operationId);
  if (reclaimed.cloneStatus === "cloning") {
    await markLocalRepositoryRepairRequired(reclaimed.id, scope, operationId);
  } else if (reclaimed.cloneStatus === "migrating") {
    await releaseLegacyLocalRepositoryMigration(reclaimed.id, scope, operationId);
    const legacy = await getLocalRepositoryById(reclaimed.id, input.accountIdentity);
    if (!legacy) throw new RepositoryOwnershipChangedError();
    const migrated = await migrateLegacyLocalRepository({ meta: legacy, token: input.token, accountIdentity: input.accountIdentity, scope });
    if (migrated.cloneComplete === true) return { meta: migrated, structure: await buildLocalBookStructure(migrated, input.entry), repaired: 0 };
  } else if (reclaimed.cloneStatus === "repairing") {
    await releaseLocalRepositoryRepair(reclaimed.id, scope, operationId);
  }
  const retryable = await getLocalRepositoryById(reclaimed.id, input.accountIdentity);
  if (!retryable) throw new RepositoryOwnershipChangedError();
  return verifyAndRepairLocalRepository({ meta: retryable, token: input.token, accountIdentity: input.accountIdentity, onProgress: input.onProgress, scope, ...(input.entry ? { entry: input.entry } : {}) });
}

async function verifyAndRepairLocalRepositoryLeased(
  meta: LocalRepositoryMeta,
  token: string,
  scope: RepositoryOperationScope,
  repairOperationId: string,
  onProgress?: (progress: LocalCloneProgress) => void,
  entry?: LayoutEntryRef,
): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; repaired: number }> {
  const octokit = trackedOctokit(token, { accountIdentity: scope.accountIdentity, owner: meta.owner, repo: meta.repo, branch: meta.branch });
  // Verify against the head the local repo claims to be at, so we restore exactly that
  // tree; the normal fetch/pull flow advances to any newer remote head afterwards.
  const treeSha = meta.remoteHeadSha;
  const tree = await octokit.rest.git.getTree({ owner: meta.owner, repo: meta.repo, tree_sha: treeSha, recursive: "1" });
  const remoteBlobs = tree.data.tree
    .filter((item) => item.type === "blob" && item.path && item.sha)
    .map((item) => ({ path: item.path!, sha: item.sha!, size: item.size ?? 0 }));
  if (tree.data.truncated) {
    await addLocalRepoLog(meta.id, scope, "error", "Repository verification stopped because the remote tree is truncated");
    throw new Error("Remote tree is truncated; local clone repair stopped without deleting files.");
  }

  const localFiles = await listAllLocalFiles(meta.id);
  const localByPath = new Map(localFiles.map((file) => [file.path, file]));
  const remotePaths = new Set(remoteBlobs.map((blob) => blob.path));
  const missing: typeof remoteBlobs = [];
  const verifiedRemoteBytes = new Map<string, Uint8Array>();
  const transferMeter = new RepositoryByteMeter("transfer", await repositoryTransferAllowance());
  for (const blob of remoteBlobs) {
    const local = localByPath.get(blob.path);
    if (!local) { missing.push(blob); continue; }
    if (local.status !== "clean" || local.committed) continue;
    const actualBytes = local.kind === "text" ? new TextEncoder().encode(local.text ?? "") : new Uint8Array(await (local.blob ?? new Blob()).arrayBuffer());
    const actualHash = await sha256Bytes(actualBytes);
    const remoteBytes = await fetchBlobBytesForRepository(token, meta.owner, meta.repo, blob.path, blob.sha, transferMeter);
    verifiedRemoteBytes.set(blob.path, remoteBytes);
    const remoteHash = await sha256Bytes(remoteBytes);
    if (local.baseSha !== blob.sha || local.currentHash !== actualHash || actualHash !== remoteHash) missing.push(blob);
  }

  let done = 0;
  onProgress?.({ done, total: missing.length });
  const prepared = new Map<string, RemoteTreeFile>();
  await mapLimit(missing, 5, async (blob) => {
    const bytes = verifiedRemoteBytes.get(blob.path) ?? await fetchBlobBytesForRepository(token, meta.owner, meta.repo, blob.path, blob.sha, transferMeter);
    const kind = isTextPath(blob.path) ? "text" as const : "binary" as const;
    prepared.set(blob.path, { path: blob.path, kind, text: kind === "text" ? new TextDecoder().decode(bytes) : undefined, blob: kind === "binary" ? new Blob([bytesToArrayBuffer(bytes)]) : undefined, baseSha: blob.sha, size: bytes.byteLength });
    done += 1;
    onProgress?.({ done, total: missing.length, path: blob.path });
  });

  const unexpectedClean = localFiles.filter((file) => file.status === "clean" && !file.committed && !remotePaths.has(file.path));
  const represented = new Set(localFiles.filter((file) => file.status !== "deleted" && !unexpectedClean.some((unexpected) => unexpected.path === file.path)).map((file) => file.path));
  for (const path of prepared.keys()) represented.add(path);
  const complete = remoteBlobs.every((blob) => represented.has(blob.path));
  if (!complete) throw new Error("Local repository verification did not store every remote file.");
  assertRepositoryAggregateBytes(transferMeter.measuredBytes, "transfer", await repositoryTransferAllowance());
  await applyCloneRepairAtomically({
    repoId: meta.id,
    scope,
    repairOperationId,
    expectedRemoteHeadSha: treeSha,
    expectedFiles: localFiles,
    writes: [...prepared.values()],
    deletePaths: unexpectedClean.map((file) => file.path),
    expectedFileCount: remoteBlobs.length,
  });
  if (missing.length || unexpectedClean.length) await addLocalRepoLog(meta.id, scope, "pull", `Repaired ${missing.length} missing and ${unexpectedClean.length} unexpected clean file(s) on ${meta.branch}`);

  const updated = await getLocalRepository(meta.owner, meta.repo, meta.branch, scope) ?? meta;
  return { meta: updated, structure: await buildLocalBookStructure(updated, entry), repaired: missing.length };
}

export async function getExistingLocalBookStructure(bookId: string, owner: string, repo: string, branch: string, accountIdentity: string, options: { includeIncomplete?: boolean; entry?: LayoutEntryRef } = {}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure } | null> {
  const scope = operationScope({ bookId, owner, repo, branch, accountIdentity });
  const meta = await getLocalRepository(owner, repo, branch, scope);
  if (meta && meta.bookId !== bookId) return null;
  if (meta?.cloneComplete !== true && !options.includeIncomplete) return null;
  return meta ? { meta, structure: await buildLocalBookStructure(meta, options.entry) } : null;
}

/** The most recently used complete working copy of a book on this device, whatever its branch: where a GitHub book keeps working when GitHub cannot be used. */
export async function latestCompleteLocalBookStructure(bookId: string, owner: string, repo: string, accountIdentity: string, entry?: LayoutEntryRef): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure } | null> {
  const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
  const meta = (await listLocalRepositoriesByBook(bookId, accountIdentity)).find((row) => row.cloneComplete === true && same(row.owner, owner) && same(row.repo, repo));
  return meta ? getExistingLocalBookStructure(bookId, owner, repo, meta.branch, accountIdentity, entry ? { entry } : {}) : null;
}

export async function commitLocalChanges(target: ExactRepositoryTarget, message: string) {
  const scope = operationScope(target);
  const meta = await exactLocalRepository(target, scope);
  const dirty = await listDirtyLocalFiles(meta.id);
  const commit = await createLocalCommit(meta.id, scope, message.trim() || autoCommitMessage(dirty.map((file) => file.path)));
  await addLocalRepoLog(meta.id, scope, "commit", `Committed ${commit.files.length} files: ${commit.message}`);
  return commit;
}

export function autoCommitMessage(paths: string[]): string {
  const names = paths.slice(0, 5).map((path) => path.split("/").pop() || path);
  const rest = Math.max(0, paths.length - names.length);
  const joined = names.length <= 1 ? names[0] ?? "files" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  let message = `Update ${joined}${rest ? ` and ${rest} other files` : ""}`;
  if (message.length > 120) {
    const shorter = names.slice(0, 3).join(", ");
    message = `Update ${shorter}${paths.length > 3 ? ` and ${paths.length - 3} other files` : ""}`;
  }
  return message.slice(0, 120);
}

export async function fetchRemoteStatus(input: ExactRepositoryTarget & { token: string; signal?: AbortSignal }): Promise<RemoteStatusResult> {
  const scope = operationScope(input);
  const meta = await exactLocalRepository(input, scope);
  const operationId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  await diagnostic({ meta, scope, operationId, operation: "fetch", stage: "start", outcome: "started", startedAt });
  let previous: Awaited<ReturnType<typeof markLocalRepositoryRemoteChecking>> | undefined;
  try {
    previous = await markLocalRepositoryRemoteChecking(meta.id, scope, meta.remoteHeadSha);
    const octokit = trackedOctokit(input.token, input);
    const { remoteHeadSha, changed } = await resolveRemoteChangeState(octokit, meta, input.signal);
    input.signal?.throwIfAborted();
    const acceptedChanged = await markLocalRepositoryRemoteCheck(meta.id, scope, meta.remoteHeadSha, remoteHeadSha, changed);
    await diagnostic({ meta, scope, operationId, operation: "fetch", stage: "remote-read", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt) });
    await addLocalRepoLog(meta.id, scope, "fetch", acceptedChanged ? `Remote changed: ${remoteHeadSha.slice(0, 7)}` : "Remote up to date");
    return { remoteHeadSha, changed: acceptedChanged };
  } catch (error) {
    const classified = classifyRepositoryError(error, "read");
    await markLocalRepositoryRemoteFailure(meta.id, scope, meta.remoteHeadSha, classified.kind, previous).catch(() => undefined);
    await diagnostic({ meta, scope, operationId, operation: "fetch", stage: "remote-read", outcome: classified.kind === "abort" ? "cancelled" : "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error: classified });
    throw classified;
  }
}

export async function resolveRemoteChangeState(octokit: Octokit, meta: LocalRepositoryMeta, signal?: AbortSignal): Promise<RemoteChangeState> {
  signal?.throwIfAborted();
  const ref = await octokit.rest.git.getRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, request: { signal } });
  const remoteHeadSha = ref.data.object.sha;
  if (remoteHeadSha === meta.remoteHeadSha) return { remoteHeadSha, changed: false };
  try {
    const [currentCommit, remoteCommit] = await Promise.all([
      octokit.rest.git.getCommit({ owner: meta.owner, repo: meta.repo, commit_sha: meta.remoteHeadSha, request: { signal } }),
      octokit.rest.git.getCommit({ owner: meta.owner, repo: meta.repo, commit_sha: remoteHeadSha, request: { signal } }),
    ]);
    return { remoteHeadSha, changed: currentCommit.data.tree.sha !== remoteCommit.data.tree.sha };
  } catch (error) {
    signal?.throwIfAborted();
    throw classifyRepositoryError(error, "compare");
  }
}

export interface RepositoryTokenHealthResult extends TokenHealth {
  repository: string;
}

export async function checkRepositoryTokenHealth(input: Pick<ExactRepositoryTarget, "owner" | "repo" | "branch" | "accountIdentity"> & { token: string }): Promise<RepositoryTokenHealthResult> {
  const target = tokenHealthTarget(input);
  const octokit = trackedOctokit(input.token, input);
  try {
    const repository = await octokit.rest.repos.get({ owner: input.owner, repo: input.repo });
    const ref = await octokit.rest.git.getRef({ owner: input.owner, repo: input.repo, ref: `heads/${input.branch}` });
    const expiresAt = tokenExpirationFromHeaders(repository.headers as Record<string, unknown>) ?? tokenExpirationFromHeaders(ref.headers as Record<string, unknown>);
    const health = await recordRepositoryReadValidated(target, expiresAt);
    return { ...health, repository: `${input.owner}/${input.repo}` };
  } catch (error) {
    const classified = classifyRepositoryError(error, "read");
    const denied = classified.kind === "credential-invalid" || classified.kind === "permission" || classified.kind === "permission-unverified" || classified.kind === "sso-required";
    await writeTokenHealth(target, { lastValidated: new Date().toISOString(), permissionStatus: denied ? "denied" : "unknown", errorKind: classified.kind });
    throw classified;
  }
}

export async function pullRemoteChanges(input: ExactRepositoryTarget & {
  token: string;
  mode?: "safe" | "remote-wins";
  confirmed?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: LocalCloneProgress) => void;
  /** A recovery that tells its steps, limits its requests and can be stopped before the copy is replaced. */
  recovery?: RecoveryContext;
}): Promise<{ updated: number; remoteHeadSha: string; recoveryId?: string }> {
  const scope = operationScope(input);
  const selected = await exactLocalRepository(input, scope);
  return withRepositoryMutationLease(selected.id, async () => pullRemoteChangesLeased(await exactLocalRepository(input, scope), input, scope), input.recovery?.signal ?? input.signal);
}

export async function pullRemoteChangesLeased(meta: LocalRepositoryMeta, input: ExactRepositoryTarget & {
  token: string;
  mode?: "safe" | "remote-wins";
  confirmed?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: LocalCloneProgress) => void;
  /** A recovery that tells its steps, limits its requests and can be stopped before the copy is replaced. */
  recovery?: RecoveryContext;
}, scope: RepositoryOperationScope): Promise<{ updated: number; remoteHeadSha: string; recoveryId?: string }> {
  const operationId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  await diagnostic({ meta, scope, operationId, operation: "pull", stage: "start", outcome: "started", startedAt });
  const dirty = await listDirtyLocalFiles(meta.id);
  const ahead = await listUnpushedLocalCommits(meta.id);
  const destructive = input.mode === "remote-wins";
  if ((dirty.length || ahead.length) && !destructive) {
    await diagnostic({ meta, scope, operationId, operation: "pull", stage: "merge", outcome: "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error: new Error("Pull requires confirmation") });
    throw new Error("Pull requires a clean working copy. Use the confirmed remote-wins recovery action to discard local work.");
  }
  if (destructive && !input.confirmed) {
    await diagnostic({ meta, scope, operationId, operation: "pull", stage: "merge", outcome: "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error: new Error("Remote-wins pull requires confirmation") });
    throw new Error("Remote-wins pull requires explicit confirmation.");
  }

  let previous: Awaited<ReturnType<typeof markLocalRepositoryRemoteChecking>> | undefined;
  try {
  const recovering = input.recovery;
  const signal = recovering?.signal ?? input.signal;
  const fetchImpl = recovering ? recoveryFetch(recovering) : undefined;
  previous = await markLocalRepositoryRemoteChecking(meta.id, scope, meta.remoteHeadSha);
  const octokit = trackedOctokit(input.token, input, fetchImpl);
  // What this device holds, before anything is asked of GitHub: the safety copy has to fit, or the whole download would be wasted.
  recovering?.step("prepare");
  const localAtStart = await listAllLocalFiles(meta.id);
  const localBytes = estimateRecoverySnapshotBytes(localAtStart);
  recovering?.facts({ localFiles: localAtStart.filter((file) => file.status !== "deleted").length, localBytes });
  if (recovering && localBytes > MAX_RECOVERY_SNAPSHOT_BYTES_PER_REPOSITORY) {
    throw new RecoveryStepError("safety-too-large", `The safety copy of this device (${localBytes} bytes) is larger than the ${MAX_RECOVERY_SNAPSHOT_BYTES_PER_REPOSITORY} bytes a recovery copy may hold.`);
  }
  signal?.throwIfAborted();
  recovering?.step("list");
  const { remoteHeadSha, changed } = await resolveRemoteChangeState(octokit, meta, signal);
  signal?.throwIfAborted();
  if (remoteHeadSha === meta.remoteHeadSha && !dirty.length && !ahead.length) {
    await markLocalRepositoryRemoteCheck(meta.id, scope, meta.remoteHeadSha, remoteHeadSha, false);
    await diagnostic({ meta, scope, operationId, operation: "pull", stage: "finalize", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt) });
    return { updated: 0, remoteHeadSha };
  }
  if (!changed && !dirty.length && !ahead.length) {
    await updateLocalRepositoryHead(meta.id, scope, remoteHeadSha);
    await addLocalRepoLog(meta.id, scope, "pull", `Remote head changed to ${remoteHeadSha.slice(0, 7)} with no file-content differences`);
    await diagnostic({ meta, scope, operationId, operation: "pull", stage: "finalize", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt) });
    return { updated: 0, remoteHeadSha };
  }
  // The whole list of GitHub's files in one request.
  const remoteTree = await octokit.rest.git.getTree({ owner: meta.owner, repo: meta.repo, tree_sha: remoteHeadSha, recursive: "1", request: { signal } });
  if (remoteTree.data.truncated) throw new Error("Remote tree is truncated; pull stopped without advancing the local head.");
  const remoteBlobEntries = (remoteTree.data.tree ?? []).filter((entry) => entry.type === "blob" && entry.path);
  const remoteByPath = new Map(remoteBlobEntries.map((entry) => [entry.path!, entry.sha!]));
  const remoteSizes = new Map(remoteBlobEntries.map((entry) => [entry.path!, entry.size ?? 0]));
  const localFiles = localAtStart;
  const transferMeter = new RepositoryByteMeter("transfer", await repositoryTransferAllowance());
  let updated = localFiles.filter((file) => !remoteByPath.has(file.path)).length;
  const ownByPath = new Map(localFiles.map((file) => [file.path, file]));
  // A file that is already on this device, clean and from the same blob, is kept as it is: only the others are downloaded.
  const unchanged = (path: string, sha: string): LocalRepositoryFile | null => {
    const local = ownByPath.get(path);
    return local && local.baseSha === sha && local.status === "clean" && !local.committed ? local : null;
  };
  const toFetch = [...remoteByPath].filter(([path, sha]) => !unchanged(path, sha));
  const remoteBytes = [...remoteSizes.values()].reduce((sum, size) => sum + size, 0);
  const fetchBytes = toFetch.reduce((sum, [path]) => sum + (remoteSizes.get(path) ?? 0), 0);
  recovering?.facts({ remoteFiles: remoteByPath.size, remoteBytes, unchangedFiles: remoteByPath.size - toFetch.length });
  recovering?.step("transfer");
  recovering?.progress({ done: 0, total: toFetch.length, bytes: 0, totalBytes: fetchBytes });
  input.onProgress?.({ done: 0, total: remoteByPath.size, phase: "cloning" });
  const reusable = await reusableLocalBlobs({ bookId: meta.bookId, owner: meta.owner, repo: meta.repo, accountIdentity: input.accountIdentity, excludeRepoId: meta.id }, new Set(toFetch.map(([, sha]) => sha)));
  const preparedByPath = new Map<string, RemoteTreeFile>();
  let fetched = 0;
  let fetchedBytes = 0;
  let announced = remoteByPath.size - toFetch.length;
  for (const [path, sha] of remoteByPath) {
    const local = unchanged(path, sha);
    if (local) preparedByPath.set(path, { path, kind: local.kind, text: local.text, blob: local.blob, baseSha: sha, size: local.size });
  }
  await mapLimitStop(toFetch, 6, async ([path, blobSha], _index, requestSignal) => {
    const cached = recovering?.cacheGet(blobSha);
    const sibling = cached ? undefined : reusable.get(blobSha);
    const bytes = cached ?? (sibling ? await localFileBytes(sibling) : await fetchBlobBytesForRepository(input.token, meta.owner, meta.repo, path, blobSha, transferMeter, requestSignal, fetchImpl));
    if (!cached && !sibling) recovering?.cachePut(blobSha, bytes);
    updated += 1;
    const kind = isTextPath(path) ? "text" as const : "binary" as const;
    preparedByPath.set(path, { path, kind, text: kind === "text" ? new TextDecoder().decode(bytes) : undefined, blob: kind === "binary" ? new Blob([bytesToArrayBuffer(bytes)]) : undefined, baseSha: blobSha, size: bytes.byteLength });
    fetched += 1;
    fetchedBytes += bytes.byteLength;
    announced += 1;
    recovering?.progress({ done: fetched, total: toFetch.length, bytes: fetchedBytes, totalBytes: Math.max(fetchBytes, fetchedBytes), path });
    input.onProgress?.({ done: announced, total: remoteByPath.size, path, phase: "cloning" });
  }, signal);
  signal?.throwIfAborted();
  const prepared = [...remoteByPath.keys()].map((path) => preparedByPath.get(path)!);
  const pullRecoveryBytes = localFiles.reduce((sum, file) => sum + file.size, 0);
  assertRepositoryAggregateBytes(transferMeter.measuredBytes + pullRecoveryBytes, "transfer", await repositoryTransferAllowance());
  // The last moment a stop leaves everything as it was. The old copy is replaced in one transaction that also stores it as a recovery snapshot:
  // when anything fails, the transaction is abandoned and this device keeps exactly what it had.
  recovering?.step("replace");
  recovering?.pointOfNoReturn();
  let recovery: LocalRepositoryRecovery;
  try {
    recovery = await replaceLocalTreeAtomically(
      meta.id,
      scope,
      remoteHeadSha,
      prepared,
      localFiles,
      ahead.map((commit) => commit.id),
      `Before ${destructive ? "remote-wins" : "clean"} pull to ${remoteHeadSha}`,
      !destructive,
    );
  } catch (error) {
    // A write that landed while the download ran is never discarded: nothing is replaced, and the retry finds the files already downloaded.
    if (recovering && error instanceof Error && /changed while the remote tree was downloading|appeared while the remote tree was downloading/.test(error.message)) throw new RecoveryStepError("changed", error.message);
    throw error;
  }
  recovering?.replaced();
  const recoveryId = recovery.id;
    await addLocalRepoLog(meta.id, scope, "pull", `Pulled ${updated} files from remote${recoveryId ? ` after recovery snapshot ${recoveryId}` : ""}`);
    await diagnostic({ meta, scope, operationId, operation: "pull", stage: "finalize", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt), fileCount: updated });
  return { updated, remoteHeadSha, ...(recoveryId ? { recoveryId } : {}) };
  } catch (error) {
    const classified = classifyRepositoryError(error, "compare");
    await markLocalRepositoryRemoteFailure(meta.id, scope, meta.remoteHeadSha, classified.kind, previous).catch(() => undefined);
    await diagnostic({ meta, scope, operationId, operation: "pull", stage: "merge", outcome: classified.kind === "abort" ? "cancelled" : "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error: classified });
    throw error instanceof RepositoryOwnershipChangedError || classified.kind === "unknown" ? error : classified;
  }
}

export async function restoreRepositoryRecovery(input: ExactRepositoryTarget & { recoveryId: string; entry?: LayoutEntryRef }): Promise<{ recovery: LocalRepositoryRecovery; structure: BookStructure }> {
  const scope = operationScope(input);
  const target = await exactLocalRepository(input, scope, { allowIncomplete: true });
  const snapshot = await getLocalRecoverySnapshot(input.recoveryId, input.accountIdentity);
  assertRepositoryOperationScopeCurrent(scope);
  if (!snapshot?.repository) throw new Error("Recovery snapshot is unavailable or uses an unsupported legacy format.");
  const snapshotMeta = snapshot.repository;
  if (snapshotMeta.bookId !== input.bookId || snapshotMeta.owner !== input.owner || snapshotMeta.repo !== input.repo || snapshotMeta.branch !== input.branch || snapshotMeta.id !== snapshot.repoId) {
    throw new Error("Recovery snapshot does not match the requested book and branch.");
  }
  if (snapshotMeta.cloneComplete !== true) throw new Error("The recovery snapshot is incomplete and cannot replace the working copy.");
  const recovery = await withRepositoryMutationLease(target.id, async () => {
    const current = await exactLocalRepository(input, scope, { allowIncomplete: true });
    return restoreLocalRecoverySnapshot(input.recoveryId, scope, {
      repoId: current.id, bookId: current.bookId, owner: current.owner, repo: current.repo, branch: current.branch,
    });
  });
  const meta = recovery.repository;
  await addLocalRepoLog(meta.id, scope, "reset", `Restored recovery snapshot ${recovery.id}`);
  return { recovery, structure: await buildLocalBookStructure(meta, input.entry) };
}

export class AmbiguousLocalPushError extends Error {
  constructor(message: string, readonly generatedCommitSha: string, readonly cause?: unknown) {
    super(message);
    this.name = "AmbiguousLocalPushError";
  }
}

/** GitHub already has a branch of this name with another history: nothing was published, and nothing was overwritten. */
export class BranchNameTakenError extends Error {
  readonly code = "BRANCH_NAME_TAKEN";
  constructor(readonly branch: string, readonly remoteHeadSha: string) {
    super(`A branch named ${branch} is already on GitHub with other changes.`);
    this.name = "BranchNameTakenError";
  }
}

/**
 * A branch made on this device gets to GitHub, under the lease of its copy: created at the commit it started from, or found there already at that commit (made
 * by an earlier try). At another commit it is someone else's branch of the same name: `BranchNameTakenError`, and nothing is written. Then it is an ordinary
 * working copy: its changes are pushed like those of any branch.
 */
export async function publishPendingBranchLeased(meta: LocalRepositoryMeta, octokit: Octokit, scope: RepositoryOperationScope, signal?: AbortSignal): Promise<void> {
  const pending = meta.pendingBranch;
  if (!pending) return;
  const request = { request: { signal } };
  const existing = await octokit.rest.git.getRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, ...request }).then((ref) => ref.data.object.sha, (error: unknown) => {
    if ((error as { status?: unknown }).status === 404) return null;
    throw classifyRepositoryError(error, "read");
  });
  if (existing && existing !== pending.headSha) throw new BranchNameTakenError(meta.branch, existing);
  if (!existing) {
    try {
      await octokit.rest.git.createRef({ owner: meta.owner, repo: meta.repo, ref: `refs/heads/${meta.branch}`, sha: pending.headSha, ...request });
    } catch (error) {
      const now = await octokit.rest.git.getRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, ...request }).then((ref) => ref.data.object.sha, () => null);
      if (!now) throw classifyRepositoryError(error, "create");
      if (now !== pending.headSha) throw new BranchNameTakenError(meta.branch, now);
    }
  }
  await clearPendingBranch(meta.id, scope);
  await addLocalRepoLog(meta.id, scope, "push", `Published branch ${meta.branch} at ${pending.headSha.slice(0, 7)}`);
}

export async function pushLocalCommits(input: PushLocalCommitsInput): Promise<PushResult> {
  input.signal?.throwIfAborted();
  const scope = operationScope(input);
  const selected = await exactLocalRepository(input, scope);
  const operationId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  await diagnostic({ meta: selected, scope, operationId, operation: "push", stage: "start", outcome: "started", startedAt });
  try {
    const result = await withRepositoryMutationLease(selected.id, async () => {
      const meta = await exactLocalRepository(input, scope);
      return pushLocalCommitsLocked(meta, input, scope);
    });
    await diagnostic({ meta: selected, scope, operationId, operation: "push", stage: "push", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt), fileCount: result.files, commitSha: result.commitSha });
    return result;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      await diagnostic({ meta: selected, scope, operationId, operation: "push", stage: "push", outcome: "cancelled", startedAt, durationMs: Date.now() - Date.parse(startedAt), error, errorOperation: "update" });
      throw error;
    }
    if (error instanceof RepositoryOwnershipChangedError || error instanceof RemoteHeadMismatchError || error instanceof AmbiguousLocalPushError) {
      await diagnostic({ meta: selected, scope, operationId, operation: "push", stage: "push", outcome: "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error, errorOperation: "update" });
      throw error;
    }
    const record = error && typeof error === "object" ? error as { status?: unknown; response?: unknown; name?: unknown } : undefined;
    if (error instanceof RepositoryError || typeof record?.status === "number" || record?.response || record?.name === "TypeError" || record?.name === "AbortError") {
      const classified = classifyRepositoryError(error, "update");
      await diagnostic({ meta: selected, scope, operationId, operation: "push", stage: "push", outcome: classified.kind === "abort" ? "cancelled" : "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error: classified, errorOperation: "update" });
      throw classified;
    }
    await diagnostic({ meta: selected, scope, operationId, operation: "push", stage: "push", outcome: "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error, errorOperation: "update" });
    throw error;
  }
}

export async function pushLocalCommitsLocked(meta: LocalRepositoryMeta, input: PushLocalCommitsInput, scope: RepositoryOperationScope): Promise<PushResult> {
  input.signal?.throwIfAborted();
  if (meta.remoteKind === "none") throw new Error("This book is local-only. Connect it to GitHub before pushing.");
  const dirty = await listDirtyLocalFiles(meta.id);
  input.signal?.throwIfAborted();
  if (dirty.length) throw new Error("Commit local changes before pushing.");
  const commits = await listUnpushedLocalCommits(meta.id);
  input.signal?.throwIfAborted();
  if (!commits.length) throw new Error("No local commits to push.");

  const octokit = trackedOctokit(input.token, input);
  const request = { request: { signal: input.signal } };
  const ref = await octokit.rest.git.getRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, ...request });
  input.signal?.throwIfAborted();
  const remoteHeadSha = ref.data.object.sha;
  const expectedRemoteHeadSha = input.expectedRemoteHeadSha ?? meta.remoteHeadSha;
  if (remoteHeadSha !== expectedRemoteHeadSha && !(input.allowRemoteOverwrite && input.confirmed)) {
    throw new RemoteHeadMismatchError(expectedRemoteHeadSha, remoteHeadSha);
  }
  const baseCommit = await octokit.rest.git.getCommit({ owner: meta.owner, repo: meta.repo, commit_sha: remoteHeadSha, ...request });
  input.signal?.throwIfAborted();
  const files = await listAllLocalFiles(meta.id);
  input.signal?.throwIfAborted();
  const fileByPath = new Map(files.map((file) => [file.path, file]));
  const committedByPath = new Map<string, LocalCommitFile>();
  for (const commit of commits) for (const file of commit.files) committedByPath.set(file.path, file);
  const changedPaths = new Map<string, LocalRepositoryFile | null>();
  for (const file of committedByPath.values()) {
    const current = fileByPath.get(file.path);
    const matchesCommit = current?.committed === true
      && current.currentHash === file.hash
      && current.kind === file.kind
      && (file.status === "deleted" ? current.status === "deleted" : current.status === "clean");
    if (!matchesCommit) throw new Error(`Local file changed after it was committed: ${file.path}`);
    changedPaths.set(file.path, file.status === "deleted" ? null : current);
  }

  const pushMeter = new RepositoryByteMeter("mutation");
  for (const file of changedPaths.values()) {
    if (!file) continue;
    const size = file.kind === "text" ? utf8Bytes(file.text ?? "") : file.blob?.size ?? 0;
    pushMeter.add(file.kind, size);
  }

  // A deletion entry whose path is a directory (or missing) on the remote tree
  // triggers GitRPC::BadObjectState. Only keep deletions that target an actual blob.
  const remoteBlobPaths = new Set<string>();
  let baseTreeTruncated = false;
  try {
    const baseTree = await octokit.rest.git.getTree({ owner: meta.owner, repo: meta.repo, tree_sha: baseCommit.data.tree.sha, recursive: "1", ...request });
    baseTreeTruncated = Boolean(baseTree.data.truncated);
    for (const entry of baseTree.data.tree ?? []) {
      if (entry.type === "blob" && entry.path) remoteBlobPaths.add(entry.path);
    }
  } catch {
    input.signal?.throwIfAborted();
    // If we cannot read the base tree, fall back to attempting all deletions.
  }
  input.signal?.throwIfAborted();
  if (baseTreeTruncated) throw new Error("Remote base tree is truncated; push stopped before planning changes.");

  const pushedShas: Record<string, string | null> = {};
  const treeEntries = [] as Array<{ path: string; mode: "100644"; type: "blob"; sha: string | null }>;
  let published = 0;
  for (const [path, file] of changedPaths) {
    if (!file) {
      // Skip deletions for paths that are not blobs on the remote (avoids BadObjectState).
      if (remoteBlobPaths.size > 0 && !remoteBlobPaths.has(path)) {
        pushedShas[path] = null;
        input.onFilePublished?.(++published, changedPaths.size);
        continue;
      }
      treeEntries.push({ path, mode: "100644", type: "blob", sha: null });
      pushedShas[path] = null;
      input.onFilePublished?.(++published, changedPaths.size);
      continue;
    }
    const blob = await createBlobForFile(octokit, meta, file, input.signal);
    treeEntries.push({ path, mode: "100644", type: "blob", sha: blob });
    pushedShas[path] = blob;
    input.onFilePublished?.(++published, changedPaths.size);
  }
  if (treeEntries.length === 0) {
    // Nothing valid to push (e.g. only stale directory-deletions). Mark commits
    // pushed against the current remote head so the local state settles.
    const settlement = await markLocalCommitsPushed(meta.id, scope, commits.map((entry) => entry.id), remoteHeadSha, pushedShas);
    await addLocalRepoLog(meta.id, scope, settlement.skippedPaths.length ? "error" : "push", settlement.skippedPaths.length
      ? `Push settled with newer local edits preserved for recovery: ${settlement.skippedPaths.join(", ")}`
      : `No pushable changes; settled local commits at ${remoteHeadSha.slice(0, 7)}`);
    return { commitSha: remoteHeadSha, files: 0, ...(settlement.skippedPaths.length ? { recoveryPaths: settlement.skippedPaths } : {}) };
  }
  input.signal?.throwIfAborted();
  const tree = await octokit.rest.git.createTree({ owner: meta.owner, repo: meta.repo, base_tree: baseCommit.data.tree.sha, tree: treeEntries, ...request });
  input.signal?.throwIfAborted();
  const commit = await octokit.rest.git.createCommit({ owner: meta.owner, repo: meta.repo, message: commits.map((entry) => entry.message).join("\n\n"), tree: tree.data.sha, parents: [remoteHeadSha], ...request });
  input.signal?.throwIfAborted();
  try {
    await octokit.rest.git.updateRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, sha: commit.data.sha, ...request });
  } catch (error) {
    const classified = classifyRepositoryError(error, "update");
    if (["branch-protected", "credential-invalid", "permission", "permission-unverified", "sso-required"].includes(classified.kind)) throw classified;
    const reconciled = await reconcileRemoteMutation({
      octokit,
      owner: meta.owner,
      repo: meta.repo,
      branch: meta.branch,
      generatedCommitSha: commit.data.sha,
      revisions: Object.entries(pushedShas).map(([path, blobSha]) => ({ path, blobSha })),
    });
    if (reconciled.landed && reconciled.headSha) {
      await recordRepositoryWriteValidated(tokenHealthTarget(input));
      const settlement = await markLocalCommitsPushed(meta.id, scope, commits.map((entry) => entry.id), reconciled.headSha, reconciled.blobShas ?? pushedShas);
      await addLocalRepoLog(meta.id, scope, settlement.skippedPaths.length ? "error" : "push", settlement.skippedPaths.length
        ? `Push reconciled with newer local edits preserved for recovery: ${settlement.skippedPaths.join(", ")}`
        : `Push reconciled at ${reconciled.headSha.slice(0, 7)}`);
      return { commitSha: reconciled.headSha, files: treeEntries.length, ...(settlement.skippedPaths.length ? { recoveryPaths: settlement.skippedPaths } : {}) };
    }
    throw new AmbiguousLocalPushError("The local push ref update had an ambiguous outcome.", commit.data.sha, error);
  }
  await recordRepositoryWriteValidated(tokenHealthTarget(input));
  const settlement = await markLocalCommitsPushed(meta.id, scope, commits.map((entry) => entry.id), commit.data.sha, pushedShas);
  await addLocalRepoLog(meta.id, scope, settlement.skippedPaths.length ? "error" : "push", settlement.skippedPaths.length
    ? `Push completed with newer local edits preserved for recovery: ${settlement.skippedPaths.join(", ")}`
    : `Pushed ${treeEntries.length} files to ${commit.data.sha.slice(0, 7)} (local wins)`);
  return { commitSha: commit.data.sha, files: treeEntries.length, ...(settlement.skippedPaths.length ? { recoveryPaths: settlement.skippedPaths } : {}) };
}

export async function syncFullRepository(input: ExactRepositoryTarget & { token: string } & RepositorySyncOptions): Promise<SyncResult> {
  const scope = operationScope(input);
  const selected = await exactLocalRepository(input, scope);
  const operationId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  await diagnostic({ meta: selected, scope, operationId, operation: "sync", stage: "start", outcome: "started", startedAt });
  // Another operation on this working copy goes first: when it takes more than a moment, the author is told that the sync waits for it.
  const waiting = input.onProgress ? setTimeout(() => input.onProgress?.({ step: "waiting" }), 600) : undefined;
  try {
    const result = await withRepositoryMutationLease(selected.id, async () => {
      clearTimeout(waiting);
      return syncFullRepositoryLeased(await exactLocalRepository(input, scope), input, scope);
    }, input.signal);
    await diagnostic({ meta: selected, scope, operationId, operation: "sync", stage: "finalize", outcome: "success", startedAt, durationMs: Date.now() - Date.parse(startedAt), fileCount: result.pulled + result.committed, });
    return result;
  } catch (error) {
    const classified = classifyRepositoryError(error, "compare");
    await diagnostic({ meta: selected, scope, operationId, operation: "sync", stage: "merge", outcome: classified.kind === "abort" ? "cancelled" : "failure", startedAt, durationMs: Date.now() - Date.parse(startedAt), error: classified });
    throw error;
  } finally {
    clearTimeout(waiting);
  }
}

async function syncFullRepositoryLeased(meta: LocalRepositoryMeta, input: ExactRepositoryTarget & { token: string } & RepositorySyncOptions, scope: RepositoryOperationScope): Promise<SyncResult> {
  if (meta.remoteKind === "none") throw new Error("This book is local-only. Connect it to GitHub before synchronizing.");
  const { signal, onProgress } = input;
  signal?.throwIfAborted();
  const previous = await markLocalRepositoryRemoteChecking(meta.id, scope, meta.remoteHeadSha);
  try {
  onProgress?.({ step: "checking" });
  // A change marked as committed without its commit is a change like the others: the commit of this sync takes it and the push publishes it.
  // Recovery preflight is deliberately read-only; an incomplete local branch cannot be compared until the normal recovery flow chooses a side.
  if (!input.preflightOnly) await settleOrphanedCommittedFiles(meta.id, scope);
  const pendingBeforeSync = await listUnpushedLocalCommits(meta.id);
  const octokit = trackedOctokit(input.token, input, input.fetchImpl);
  // A branch made on this device is published first; then it syncs like any other.
  if (meta.pendingBranch) {
    if (input.preflightOnly) throw new Error("This branch exists only on this device. Choose a whole-book recovery before publishing it.");
    signal?.throwIfAborted();
    await publishPendingBranchLeased(meta, octokit, scope);
    meta = await exactLocalRepository(input, scope);
  }
  const { remoteHeadSha, changed: remoteChanged } = await resolveRemoteChangeState(octokit, meta, signal);
  let pulled = 0;
  let keptLocal = 0;
  let syncPreflightIncludesRecovery = false;
  if (remoteChanged) {
    const remoteTree = await octokit.rest.git.getTree({ owner: meta.owner, repo: meta.repo, tree_sha: remoteHeadSha, recursive: "1", request: { signal } });
    if (remoteTree.data.truncated) throw new Error("Remote tree is truncated; sync stopped without advancing the local head.");
    const remoteBlobEntries = (remoteTree.data.tree ?? []).filter((entry) => entry.type === "blob" && entry.path);
    const remoteByPath = new Map(remoteBlobEntries.map((entry) => [entry.path!, entry.sha!]));
    const localFiles = await listAllLocalFiles(meta.id);
    const localByPath = new Map(localFiles.map((file) => [file.path, file]));
    const conflicts: RepositorySyncConflict[] = [];
    const remoteBytes = new Map<string, Uint8Array>();
    const transferMeter = new RepositoryByteMeter("transfer", await repositoryTransferAllowance());
    const deletes: string[] = [];
    const writes: Array<{ path: string; sha: string; bytes: Uint8Array; kind: "text" | "binary"; localText?: string }> = [];
    const seenResolutions = new Set<string>();
    let staleChoices = false;
    // The files the loop below reads from GitHub, counted first so the author sees how far the download is.
    let downloaded = 0;
    const needed = [...new Set([...localByPath.keys(), ...remoteByPath.keys()])].filter((path) => {
      const local = localByPath.get(path);
      const remoteSha = remoteByPath.get(path);
      if (!remoteSha) return false;
      const resolution = input.conflictResolutions?.[path];
      if (resolution) return resolution.choice === "remote";
      const localChanged = Boolean(local && (local.status !== "clean" || local.committed));
      if (input.preflightOnly) return localChanged && remoteSha !== local?.baseSha;
      return local ? remoteSha !== local.baseSha : true;
    });
    const toDownload = needed.length;
    if (toDownload) onProgress?.({ step: "downloading", done: 0, total: toDownload });
    // A recovery brings the files several at a time; the loop below then finds them already here.
    const prefetched = new Map<string, Uint8Array>();
    if (input.fetchImpl && toDownload > 1) {
      await mapLimitStop(needed, 6, async (path, _index, requestSignal) => {
        const bytes = await fetchBlobBytesForRepository(input.token, meta.owner, meta.repo, path, remoteByPath.get(path)!, transferMeter, requestSignal, input.fetchImpl);
        prefetched.set(path, bytes);
        onProgress?.({ step: "downloading", done: ++downloaded, total: toDownload });
      }, signal);
    }
    const download = async (path: string, sha: string) => {
      signal?.throwIfAborted();
      const early = prefetched.get(path);
      if (early) return early;
      const bytes = await fetchBlobBytesForRepository(input.token, meta.owner, meta.repo, path, sha, transferMeter, signal, input.fetchImpl);
      onProgress?.({ step: "downloading", done: ++downloaded, total: Math.max(toDownload, downloaded) });
      return bytes;
    };
    for (const path of new Set([...localByPath.keys(), ...remoteByPath.keys()])) {
      const local = localByPath.get(path);
      const remoteSha = remoteByPath.get(path);
      const localChanged = Boolean(local && (local.status !== "clean" || local.committed));
      const remoteChangedFromBase = local ? remoteSha !== local.baseSha : remoteSha !== undefined;
      const resolution = input.conflictResolutions?.[path];
      if (resolution) {
        seenResolutions.add(path);
        const localDeleted = !local || local.status === "deleted";
        const remoteDeleted = !remoteSha;
        const resolutionStillMatches = resolution.expectedLocalHash === (local?.currentHash ?? null)
          && resolution.expectedRemoteSha === (remoteSha ?? null)
          && resolution.expectedLocalDeleted === localDeleted
          && resolution.expectedRemoteDeleted === remoteDeleted
          && resolution.expectedLocalBaseSha === (local?.baseSha ?? null)
          && resolution.expectedLocalChanged === localChanged;
        if (!resolutionStillMatches) staleChoices = true;
        else if (resolution.choice === "local") {
          if (localChanged) keptLocal += 1;
          continue;
        } else {
          if (!remoteSha) deletes.push(path);
          else {
            const bytes = await download(path, remoteSha);
            remoteBytes.set(path, bytes);
            writes.push({ path, sha: remoteSha, bytes, kind: isTextPath(path) ? "text" : "binary" });
          }
          continue;
        }
      }
      if (localChanged && remoteChangedFromBase) {
        const bytes = remoteSha
          ? await download(path, remoteSha)
          : null;
        if (remoteSha && bytes && local && local.status !== "deleted") {
          remoteBytes.set(path, bytes);
          const remoteHash = await sha256Bytes(bytes);
          if (remoteHash === local.currentHash) {
            writes.push({ path, sha: remoteSha, bytes, kind: local.kind });
            continue;
          }
          // The annotations changed on two devices: their two copies merge entry by entry (the newer one wins), and the merge is published by this sync.
          if (local.kind === "text" && isAnnotationsPath(path)) {
            const { mergeAnnotationTexts } = await import("@/annotations/format");
            const merged = mergeAnnotationTexts(path, local.text ?? "", new TextDecoder().decode(bytes));
            if (merged !== null) {
              writes.push({ path, sha: remoteSha, bytes, kind: "text", localText: merged });
              continue;
            }
          }
        } else if (!remoteSha && local?.status === "deleted") {
          deletes.push(path);
          continue;
        }
        const kind = local?.kind ?? (isTextPath(path) ? "text" : "binary");
        conflicts.push({
          path,
          kind,
          localContent: kind === "text" && local?.status !== "deleted" ? local?.text ?? "" : null,
          remoteContent: kind === "text" && bytes ? new TextDecoder().decode(bytes) : null,
          localDeleted: !local || local.status === "deleted",
          remoteDeleted: !remoteSha,
          localHash: local?.currentHash ?? null,
          remoteSha: remoteSha ?? null,
          localBaseSha: local?.baseSha ?? null,
          localChanged,
        });
        continue;
      }
      // A recovery preflight only needs the paths changed on both sides. Never download
      // the other remote files merely to discover the choices available to the author.
      if (input.preflightOnly) continue;
      if (localChanged) {
        keptLocal += 1;
        continue;
      }
      if (!remoteSha) {
        if (local) deletes.push(path);
        continue;
      }
      if (local?.baseSha === remoteSha) continue;
      const bytes = remoteBytes.get(path) ?? await download(path, remoteSha);
      writes.push({ path, sha: remoteSha, bytes, kind: isTextPath(path) ? "text" : "binary" });
    }
    if (Object.keys(input.conflictResolutions ?? {}).some((path) => !seenResolutions.has(path))) staleChoices = true;
    if (staleChoices) throw new RepositorySyncChoiceStaleError(conflicts);
    if (conflicts.length) throw new RepositorySyncConflictError(conflicts);
    if (input.preflightOnly) {
      await markLocalRepositoryRemoteCheck(meta.id, scope, meta.remoteHeadSha, remoteHeadSha, remoteChanged);
      return { pulled: 0, keptLocal: 0, committed: 0, pushed: 0, unpublished: 0 };
    }
    const recoveryBytes = pendingBeforeSync.length ? localFiles.reduce((sum, file) => sum + file.size, 0) + transferMeter.measuredBytes : 0;
    assertRepositoryAggregateBytes(transferMeter.measuredBytes + recoveryBytes, "transfer", await repositoryTransferAllowance());
    const resolvedRemoteConflict = Object.values(input.conflictResolutions ?? {}).some((resolution) => resolution.choice === "remote");
    // The last moment a stop leaves everything as it was: from here on the working copy changes, and the sync runs to its end.
    signal?.throwIfAborted();
    onProgress?.({ step: "merging" });
    if (pendingBeforeSync.length > 0 || resolvedRemoteConflict) {
      await createLocalRecoverySnapshot(meta.id, `Before conflict-aware full sync from ${meta.remoteHeadSha}`, scope);
      syncPreflightIncludesRecovery = true;
    }
    await applyRemoteMergeAtomically({
      repoId: meta.id,
      scope,
      remoteHeadSha,
      expectedFiles: localFiles,
      deletes,
      writes: writes.map(({ path, sha, bytes, kind, localText }) => ({ path, kind, text: kind === "text" ? new TextDecoder().decode(bytes) : undefined, blob: kind === "binary" ? new Blob([bytesToArrayBuffer(bytes)]) : undefined, baseSha: sha, size: bytes.byteLength, ...(localText !== undefined ? { localText } : {}) })),
    });
    pulled = deletes.length + writes.length;
    await addLocalRepoLog(meta.id, scope, "pull", `Sync pulled ${pulled} remote files and kept ${keptLocal} non-conflicting local files`);
  } else {
    if (Object.keys(input.conflictResolutions ?? {}).length) throw new RepositorySyncChoiceStaleError();
    signal?.throwIfAborted();
    if (input.preflightOnly) {
      await markLocalRepositoryRemoteCheck(meta.id, scope, meta.remoteHeadSha, remoteHeadSha, false);
      return { pulled: 0, keptLocal: 0, committed: 0, pushed: 0, unpublished: 0 };
    }
    onProgress?.({ step: "merging" });
    await updateLocalRepositoryHead(meta.id, scope, remoteHeadSha);
    if (remoteHeadSha !== meta.remoteHeadSha) await addLocalRepoLog(meta.id, scope, "pull", `Remote head changed to ${remoteHeadSha.slice(0, 7)} with no file-content differences`);
    else await markLocalRepositoryRemoteCheck(meta.id, scope, meta.remoteHeadSha, remoteHeadSha, false);
  }
  // Do not mutate unpushed commits until every remote blob has been downloaded
  // and measured successfully. Limit rejection leaves local work byte-for-byte intact.
  if (pendingBeforeSync.length) {
    if (!syncPreflightIncludesRecovery) {
      const currentFiles = await listAllLocalFiles(meta.id);
      assertRepositoryAggregateBytes(currentFiles.reduce((sum, file) => sum + file.size, 0), "transfer", await repositoryTransferAllowance());
    }
    await createLocalRecoverySnapshot(meta.id, `Before full sync from ${meta.remoteHeadSha}`, scope);
  }
  onProgress?.({ step: "committing" });
  await restoreUnpushedCommitsAsDirty(meta.id, scope);
  const dirtyAfterMerge = await listDirtyLocalFiles(meta.id);
  let committed = 0;
  if (dirtyAfterMerge.length) {
    const commit = await createLocalCommit(
      meta.id,
      scope,
      autoCommitMessage(dirtyAfterMerge.map((file) => file.path)),
      new Set(dirtyAfterMerge.map((file) => file.path)),
      new Map(dirtyAfterMerge.map((file) => [file.path, file.currentHash])),
    );
    committed = commit.files.length;
    await addLocalRepoLog(meta.id, scope, "commit", `Sync auto-committed ${committed} files: ${commit.message}`);
  }
  const ahead = await listUnpushedLocalCommits(meta.id);
  let pushed = 0;
  if (ahead.length) {
    const lockedMeta = await exactLocalRepository(input, scope);
    onProgress?.({ step: "publishing" });
    // Without the signal: a push stopped halfway would leave GitHub and this device unsure of each other.
    const publish: PushLocalCommitsInput = {
      bookId: input.bookId, token: input.token, repoId: input.repoId, owner: input.owner, repo: input.repo, branch: input.branch, accountIdentity: input.accountIdentity,
      expectedRemoteHeadSha: remoteHeadSha,
      onFilePublished: (done, total) => onProgress?.({ step: "publishing", done, total }),
    };
    pushed = (await pushLocalCommitsLocked(lockedMeta, publish, scope)).files;
    // Re-read the branch head after push. This closes the race where the periodic
    // remote check sees the new commit between updateRef and the IndexedDB update.
    const finalRef = await octokit.rest.git.getRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}` });
    await updateLocalRepositoryHead(meta.id, scope, finalRef.data.object.sha);
  }
  const unpublished = (await listUnpublishedLocalPaths(meta.id)).length;
  await addLocalRepoLog(meta.id, scope, "push", `Full sync complete: pulled ${pulled}, kept local ${keptLocal}, committed ${committed}, pushed ${pushed}`);
  return { pulled, keptLocal, committed, pushed, unpublished };
  } catch (error) {
    const classified = classifyRepositoryError(error, "compare");
    await markLocalRepositoryRemoteFailure(meta.id, scope, meta.remoteHeadSha, classified.kind, previous).catch(() => undefined);
    throw error instanceof RepositoryOwnershipChangedError || error instanceof RepositorySyncConflictError || error instanceof RepositorySyncChoiceStaleError || error instanceof BranchNameTakenError || classified.kind === "unknown" ? error : classified;
  }
}

export async function removeLocalWorkingCopy(target: ExactRepositoryTarget & { backupReceiptId: string; confirmation: string }): Promise<{ recoveriesPreserved: number; rewriteOperationsRemoved: number }> {
  operationScope(target);
  if (target.confirmation !== `REMOVE ${target.owner}/${target.repo}`) throw new RepositoryMaintenanceError("CONFIRMATION_REQUIRED");
  invalidateRepositoryEnsureOperations(repositoryEnsureEpoch + 1, target.accountIdentity);
  const exact = await resolveRepositoryMaintenanceTarget(target);
  return withRepositoryMutationLease(exact.repoId!, () => removeRepositoryWithBackupReceipt(exact, target.backupReceiptId));
}

export async function recloneLocalWorkingCopy(input: {
  bookId: string;
  book: BookEntry;
  token: string;
  accountIdentity: string;
  branch?: string;
  onProgress?: (progress: LocalCloneProgress) => void;
  signal?: AbortSignal;
  /** A recovery that tells its steps, limits its requests and can be stopped before the copy is replaced. */
  recovery?: RecoveryContext;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean; healed?: { root: string; bookUid?: string } }> {
  if (!input.branch) throw new Error("An exact branch is required to re-clone a local working copy.");
  const recovering = input.recovery;
  const scope = operationScope({ bookId: input.bookId, owner: input.book.owner, repo: input.book.repo, branch: input.branch, accountIdentity: input.accountIdentity });
  const existing = await lookupRepositoryMaintenanceTarget({ bookId: input.bookId, owner: input.book.owner, repo: input.book.repo, branch: input.branch, accountIdentity: input.accountIdentity });
  if (existing.removalPending) throw new RepositoryMaintenanceError("REMOVAL_PENDING");
  // A copy that is missing or was never complete has nothing to protect: it is cloned (or repaired) as a first download, whose progress is the transfer.
  const firstDownload = async () => {
    const reporting = recovering ? { ...input, onProgress: (progress: LocalCloneProgress) => {
      if (progress.phase === "finalizing") recovering.step("replace");
      else if (progress.total > 0) { if (progress.done === 0) recovering.step("transfer"); recovering.progress({ done: progress.done, total: progress.total, path: progress.path }); }
      input.onProgress?.(progress);
    } } : input;
    recovering?.step("list");
    const pending = ensureLocalBookStructure(reporting);
    if (!recovering) return pending;
    const stopped = new Promise<never>((_, reject) => {
      if (recovering.signal.aborted) reject(recovering.signal.reason);
      recovering.signal.addEventListener("abort", () => reject(recovering.signal.reason), { once: true });
    });
    pending.catch(() => undefined);
    return Promise.race([pending, stopped]);
  };
  if (!existing.repository) {
    const result = await firstDownload();
    await addLocalRepoLog(result.meta.id, scope, "reset", "Recloned local working copy");
    return result;
  }
  if (existing.repository.cloneComplete !== true) {
    const recovered = await firstDownload();
    if (recovered.meta.cloneComplete !== true) throw new Error("The local working copy remains incomplete after recovery.");
    await addLocalRepoLog(recovered.meta.id, scope, "reset", "Recovered incomplete local working copy");
    return { ...recovered, cloned: true };
  }
  const pulled = await pullRemoteChanges({ bookId: input.bookId, owner: input.book.owner, repo: input.book.repo, branch: input.branch, accountIdentity: input.accountIdentity, repoId: existing.repository.id, token: input.token, mode: "remote-wins", confirmed: true, signal: input.signal, onProgress: input.onProgress, recovery: recovering });
  recovering?.step("verify");
  let meta = await getLocalRepositoryById(existing.repository.id, input.accountIdentity);
  if (!meta) throw new RepositoryOwnershipChangedError("The local repository disappeared during re-clone.");
  if (meta.cloneComplete !== true) meta = (await verifyAndRepairLocalRepository({ meta, token: input.token, accountIdentity: input.accountIdentity, onProgress: input.onProgress, scope, entry: input.book })).meta;
  if (meta.cloneComplete !== true) throw new Error("The local working copy remains incomplete after re-clone.");
  if (recovering) {
    const stored = await countLocalFiles(meta.id);
    if (meta.remoteHeadSha !== pulled.remoteHeadSha || (pulled.updated > 0 && meta.expectedFileCount !== undefined && stored < meta.expectedFileCount)) {
      throw new RecoveryStepError("verify", `The copy on this device holds ${stored} files at ${meta.remoteHeadSha.slice(0, 7)}, GitHub's version is ${pulled.remoteHeadSha.slice(0, 7)} with ${meta.expectedFileCount ?? "?"} files.`);
    }
    recovering.facts({ localFiles: stored });
  }
  // An entry from before the repository became a project has no root: the project says which one it is (the same correction as when the book is opened).
  let healed: { root: string; bookUid?: string } | undefined;
  let structure: BookStructure;
  try { structure = await buildLocalBookStructure(meta, input.book); } catch (error) {
    if (!isRepositoryLayoutError(error) || !error.healed) throw error;
    healed = error.healed;
    structure = await buildLocalBookStructure(meta, { ...input.book, root: healed.root, ...(healed.bookUid ? { bookUid: healed.bookUid } : {}) });
  }
  const result = { meta, structure, cloned: true, ...(healed ? { healed } : {}) };
  await addLocalRepoLog(result.meta.id, scope, "reset", "Recloned local working copy");
  return result;
}

/** How big «take GitHub's version» is, read from GitHub's list of files and this device's copy before anything is chosen: files and bytes to download (what this device lacks) and what it holds now. */
export interface RecloneEstimate {
  remoteFiles: number;
  remoteBytes: number;
  downloadFiles: number;
  downloadBytes: number;
  localFiles: number;
  localBytes: number;
}

export async function estimateRecloneFromGitHub(input: ExactRepositoryTarget & { token: string; signal?: AbortSignal }): Promise<RecloneEstimate> {
  const scope = operationScope(input);
  const meta = await exactLocalRepository(input, scope);
  const octokit = trackedOctokit(input.token, input);
  const request = { request: { signal: input.signal } };
  const ref = await octokit.rest.git.getRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, ...request });
  const tree = await octokit.rest.git.getTree({ owner: meta.owner, repo: meta.repo, tree_sha: ref.data.object.sha, recursive: "1", ...request });
  const local = await listAllLocalFiles(meta.id);
  const byPath = new Map(local.map((file) => [file.path, file]));
  const blobs = (tree.data.tree ?? []).filter((entry) => entry.type === "blob" && entry.path);
  const missing = blobs.filter((entry) => {
    const file = byPath.get(entry.path!);
    return !(file && file.baseSha === entry.sha && file.status === "clean" && !file.committed);
  });
  return {
    remoteFiles: blobs.length,
    remoteBytes: blobs.reduce((sum, entry) => sum + (entry.size ?? 0), 0),
    downloadFiles: missing.length,
    downloadBytes: missing.reduce((sum, entry) => sum + (entry.size ?? 0), 0),
    localFiles: local.filter((file) => file.status !== "deleted").length,
    localBytes: estimateRecoverySnapshotBytes(local),
  };
}

export async function forceRecloneLocalWorkingCopy(input: {
  bookId: string;
  book: BookEntry;
  token: string;
  accountIdentity: string;
  branch: string;
  confirmation: string;
  onProgress?: (progress: LocalCloneProgress) => void;
  signal?: AbortSignal;
}): Promise<{ meta: LocalRepositoryMeta; structure: BookStructure; cloned: boolean }> {
  const expected = `FORCE RECLONE ${input.book.owner}/${input.book.repo}#${input.branch}`;
  if (input.confirmation !== expected) throw new RepositoryMaintenanceError("CONFIRMATION_REQUIRED");
  return recloneLocalWorkingCopy(input);
}

/**
 * Overwrite the remote branch so it matches the local working copy exactly.
 *
 * Use this to recover from a local/remote divergence: it snapshots every
 * non-deleted local file into a fresh tree (no base_tree), commits it on top of
 * the current remote head, then rebases the local baseline so the working copy
 * is reported clean and consistent again.
 *
 * A full tree with no base_tree avoids the `GitRPC::BadObjectState` error that
 * corrupted repositories hit on incremental pushes (e.g. a stale "deleted"
 * tombstone pointing at a path that is a directory on the remote). Invalid or
 * colliding paths (a blob that is also used as a directory) are dropped so the
 * tree is always well-formed.
 */
export async function overwriteRemoteWithLocal(input: ExactRepositoryTarget & { token: string; confirmed: boolean; recovery?: RecoveryContext }): Promise<PushResult> {
  if (!input.confirmed) throw new Error("Overwriting the remote branch requires explicit confirmation.");
  const scope = operationScope(input);
  const selected = await exactLocalRepository(input, scope);
  return withRepositoryMutationLease(selected.id, async () => overwriteRemoteWithLocalLeased(await exactLocalRepository(input, scope), input, scope), input.recovery?.signal);
}

async function overwriteRemoteWithLocalLeased(meta: LocalRepositoryMeta, input: ExactRepositoryTarget & { token: string; confirmed: boolean; recovery?: RecoveryContext }, scope: RepositoryOperationScope): Promise<PushResult> {
  // Refuse to make an unverified/partial local copy the source of truth: doing so would
  // overwrite the remote branch with an incomplete tree and destroy files that never
  // finished cloning. Require a verified-complete clone first.
  if (meta.cloneComplete !== true) {
    throw new Error("Local working copy is not fully synced yet. Reload the book (or re-clone) so all files are present before using it as the source of truth.");
  }

  const recovering = input.recovery;
  const signal = recovering?.signal;
  const fetchImpl = recovering ? recoveryFetch(recovering) : undefined;
  const octokit = trackedOctokit(input.token, input, fetchImpl);
  recovering?.step("prepare");
  const allFilesBeforePush = await listAllLocalFiles(meta.id);
  const commitsBeforePush = await listUnpushedLocalCommits(meta.id);
  // The app's current view = all non-deleted local files.
  const allLocal = allFilesBeforePush.filter((file) => file.status !== "deleted");
  if (allLocal.length === 0) throw new Error("Local working copy is empty.");
  recovering?.facts({ localFiles: allLocal.length, localBytes: estimateRecoverySnapshotBytes(allLocal) });
  const overwriteMeter = new RepositoryByteMeter("mutation");
  for (const file of allLocal) overwriteMeter.add(file.kind, file.kind === "text" ? utf8Bytes(file.text ?? "") : file.blob?.size ?? 0);
  signal?.throwIfAborted();
  // The safety copy of this device's files is stored before GitHub is asked for anything: from here on it holds whatever happens next.
  const recovery = await createLocalRecoverySnapshot(meta.id, `Before local-source overwrite of ${meta.branch}`, scope);

  recovering?.step("list");
  const ref = await octokit.rest.git.getRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, request: { signal } });
  const remoteHeadSha = ref.data.object.sha;
  const remoteCommit = await octokit.rest.git.getCommit({ owner: meta.owner, repo: meta.repo, commit_sha: remoteHeadSha, request: { signal } });
  const remoteTree = await octokit.rest.git.getTree({ owner: meta.owner, repo: meta.repo, tree_sha: remoteCommit.data.tree.sha, recursive: "1", request: { signal } });
  const remoteShaByPath = new Map<string, string>(remoteTree.data.truncated ? [] : (remoteTree.data.tree ?? []).filter((entry) => entry.type === "blob" && entry.path && entry.sha).map((entry) => [entry.path!, entry.sha!] as [string, string]));
  recovering?.facts({ remoteFiles: remoteShaByPath.size });

  // Drop malformed paths (empty segments, leading/trailing slashes, . / ..).
  const wellFormed = allLocal.filter((file) => {
    const p = file.path;
    if (!p || p.startsWith("/") || p.endsWith("/") || p.includes("//")) return false;
    return !p.split("/").some((seg) => seg === "" || seg === "." || seg === "..");
  });

  // Any path used as a directory prefix cannot also exist as a blob (git tree
  // conflict). Collect directory prefixes, then drop bare files that collide.
  const directoryPrefixes = new Set<string>();
  for (const file of wellFormed) {
    const parts = file.path.split("/");
    for (let i = 1; i < parts.length; i++) directoryPrefixes.add(parts.slice(0, i).join("/"));
  }
  const files = wellFormed.filter((file) => !directoryPrefixes.has(file.path));
  const droppedPaths = new Set(allLocal.filter((f) => !files.includes(f)).map((f) => f.path));

  if (droppedPaths.size) {
    await addLocalRepoLog(meta.id, scope, "error", `Local-source repair blocked; recovery ${recovery.id} contains excluded paths: ${[...droppedPaths].sort().join(", ")}`);
    throw new Error(`Local-source repair cannot continue until these malformed or colliding paths are resolved: ${[...droppedPaths].sort().join(", ")}. Recovery snapshot: ${recovery.id}`);
  }

  if (files.length === 0) throw new Error("No valid files to push after removing conflicting paths.");

  const treeEntries: Array<{ path: string; mode: "100644"; type: "blob"; sha: string }> = [];
  const pushedShas: Record<string, string> = {};
  // A file that is exactly what GitHub already holds at that path is not sent again.
  const same = (file: LocalRepositoryFile) => Boolean(file.baseSha && file.status === "clean" && !file.committed && remoteShaByPath.get(file.path) === file.baseSha);
  const toUpload = files.filter((file) => !same(file));
  for (const file of files) if (same(file)) { treeEntries.push({ path: file.path, mode: "100644", type: "blob", sha: file.baseSha! }); pushedShas[file.path] = file.baseSha!; }
  const uploadBytes = toUpload.reduce((sum, file) => sum + file.size, 0);
  recovering?.facts({ unchangedFiles: files.length - toUpload.length });
  recovering?.step("transfer");
  recovering?.progress({ done: 0, total: toUpload.length, bytes: 0, totalBytes: uploadBytes });
  let uploaded = 0;
  let uploadedBytes = 0;
  await mapLimitStop(toUpload, 6, async (file, _index, requestSignal) => {
    const blob = await createBlobForFile(octokit, meta, file, requestSignal);
    treeEntries.push({ path: file.path, mode: "100644", type: "blob", sha: blob });
    pushedShas[file.path] = blob;
    uploaded += 1;
    uploadedBytes += file.size;
    recovering?.progress({ done: uploaded, total: toUpload.length, bytes: uploadedBytes, totalBytes: uploadBytes, path: file.path });
  }, signal);

  // Full tree (no base_tree) → remote will contain EXACTLY these files.
  recovering?.step("replace");
  const tree = await octokit.rest.git.createTree({ owner: meta.owner, repo: meta.repo, tree: treeEntries, request: { signal } });
  const commit = await octokit.rest.git.createCommit({
    owner: meta.owner,
    repo: meta.repo,
    message: "Resync: local working copy as source of truth",
    tree: tree.data.sha,
    parents: [remoteHeadSha],
    request: { signal },
  });
  // The last moment a stop leaves GitHub as it was: moving the branch is what publishes.
  recovering?.pointOfNoReturn();
  await octokit.rest.git.updateRef({ owner: meta.owner, repo: meta.repo, ref: `heads/${meta.branch}`, sha: commit.data.sha });
  recovering?.replaced();
  await recordRepositoryWriteValidated(tokenHealthTarget(input));

  recovering?.step("verify");
  const settlement = await settleLocalSourceOverwriteAtomically({
    repoId: meta.id,
    scope,
    remoteHeadSha: commit.data.sha,
    expectedFiles: allFilesBeforePush,
    expectedCommitIds: commitsBeforePush.map((entry) => entry.id),
    pushedShas,
  });
  await addLocalRepoLog(meta.id, scope, settlement.skippedPaths.length ? "error" : "push", settlement.skippedPaths.length
    ? `Resynced remote with newer local edits preserved: ${settlement.skippedPaths.join(", ")}; recovery ${recovery.id}`
    : `Resynced remote to match local (${files.length} files) at ${commit.data.sha.slice(0, 7)}; recovery ${recovery.id}`);

  return { commitSha: commit.data.sha, files: files.length, ...(settlement.skippedPaths.length ? { recoveryPaths: settlement.skippedPaths } : {}) };
}

async function createBlobForFile(octokit: Octokit, meta: LocalRepositoryMeta, file: LocalRepositoryFile, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (file.kind === "text") {
    assertRepositoryFileBytes("text", utf8Bytes(file.text ?? ""));
    const result = await octokit.rest.git.createBlob({ owner: meta.owner, repo: meta.repo, content: file.text ?? "", encoding: "utf-8", request: { signal } });
    return result.data.sha;
  }
  const bytes = file.blob ? new Uint8Array(await file.blob.arrayBuffer()) : new Uint8Array();
  assertRepositoryFileBytes("binary", bytes.byteLength);
  signal?.throwIfAborted();
  const result = await octokit.rest.git.createBlob({ owner: meta.owner, repo: meta.repo, content: bytesToBase64(bytes), encoding: "base64", request: { signal } });
  return result.data.sha;
}
