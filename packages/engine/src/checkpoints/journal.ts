import { aiRequestIdOf } from "../ai/retry.js";
import type { AiRequest, AiResponse, AiUsage } from "../ai/types.js";
import { isBookConflictError, type BookFileChange, type BookStore } from "../book/store.js";
import { sleep } from "../util/abort.js";
import { sha256Hex } from "../util/hash.js";

/**
 * The replies of the AI calls of a step that is not saved yet, each saved in the book as soon as it completes (mandate §17, decision D13): one
 * create-only file per reply, named by the id of its logical request. The id is recomputed from the step, the call and a hash of its prompt, so
 * nothing is written before a call to find its reply again. A step that is executed again (after a crash, a pause, a save that failed, a provider
 * that was down) takes the saved reply instead of calling the AI when the prompt is the same; the commit that completes the step removes the
 * files and counts what they cost, once. A reply that was on its way when the process died cannot be found again: the call is made again and the
 * host says that it may have been billed twice — never that a call happened exactly once.
 *
 * The files are written one write after the other (a write carries every reply that completed meanwhile), so replies of calls made at the same
 * time are saved as each completes, without waiting for the others and without rewriting a file. Before every write the journal asks whether it
 * may still write (`mayWrite`): a run that lost its lease or was cancelled writes nothing more.
 */

/** Where the autopilot keeps the replies of its steps: one folder per step (`<scope>`), see `checkpointFolder`. */
export const AUTOPILOT_CHECKPOINTS_DIRECTORY = "autopilot/checkpoints";
export const AI_REPLY_CHECKPOINT_TYPE = "ai-reply-checkpoint";
export const AI_REPLY_CHECKPOINT_VERSION = 1;

/** The reply of a call as a checkpoint keeps it: what the caller needs to go on, and what it cost. Never the prompt, a header, an address or a key. */
export interface AiReplyCheckpointResponse {
  text: string;
  json?: unknown;
  model?: string;
  provider?: string;
  integrationId?: string;
  usage?: AiUsage;
  usageKnown?: boolean;
  cost?: number;
  costKnown?: boolean;
  currency?: string;
  /** The requests the call made, the failed ones included, when the client said it. */
  attempts?: number;
}

/** One completed reply, saved as it completed. */
export interface AiReplyCheckpoint {
  type: typeof AI_REPLY_CHECKPOINT_TYPE;
  version: typeof AI_REPLY_CHECKPOINT_VERSION;
  /** The logical request (`req_…`, `aiRequestIdOf` of its key): the same for the same step, call and prompt, in every host. */
  requestId: string;
  /** The call: its label, and which call of that label it is in the step (from 1). */
  label: string;
  occurrence: number;
  /** The hash of what was asked (`promptHashOf`): a reply is reused only for the same prompt. */
  promptHash: string;
  capability: string;
  /** Who made the call: the autopilot run (`run_…`) or the driver of a standalone run, and the activity of the step. */
  writer?: string;
  activityId?: string;
  at: string;
  /** How long the call took, in milliseconds. */
  ms?: number;
  response: AiReplyCheckpointResponse;
}

/** A saved reply with where it is. */
export interface StoredReplyCheckpoint {
  path: string;
  hash: string;
  entry: AiReplyCheckpoint;
}

/** What a write of the journal saved: what a host shows as the last checkpoint («saved locally»). */
export interface CheckpointSaved {
  at: string;
  /** The replies of this write, in the order they completed. */
  replies: Array<{ requestId: string; label: string }>;
  /** The revision of the store's commit, when the store says it (a local commit id, a git sha). */
  revision?: string;
  /** Replies of the step saved so far. */
  saved: number;
}

/** A reply could not be saved after the journal's tries: the step stops before anything depends on it. */
export class CheckpointSaveError extends Error {
  readonly code = "checkpoint_save_failed";

  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = "CheckpointSaveError";
  }
}

/** The hash of what a call asks: its instructions, its text or messages, and the tool it must answer with. Not the route, the model or the limits: a reply to the same prompt is the same work. */
export async function promptHashOf(request: Pick<AiRequest, "system" | "user" | "messages" | "json">): Promise<string> {
  return sha256Hex(JSON.stringify([request.system ?? "", request.user ?? "", request.messages ?? null, request.json ?? null]));
}

/** The short name of a step for its folder: the first 16 hex digits of the hash of the key that names it (the autopilot's task key, the planned phase of a run). */
export async function checkpointScopeOf(key: string): Promise<string> {
  return (await sha256Hex(key)).slice(0, 16);
}

/** The folder of the replies of one step under a root (`AUTOPILOT_CHECKPOINTS_DIRECTORY`, or the folder of a standalone editorial run). */
export function checkpointFolder(root: string, scope: string): string {
  return `${root}/${scope}`;
}

/** The folder of the replies of a standalone editorial run (its driver's phases). */
export function editorialCheckpointsRoot(runFolder: string): string {
  return `${runFolder}/checkpoints`;
}

export function serializeReplyCheckpoint(entry: AiReplyCheckpoint): string {
  return `${JSON.stringify(entry, null, 2)}\n`;
}

const REQUEST_ID = /^req_[0-9a-f]{16}$/;

/** A saved reply as a file has it, or `null` for anything that is not one (a file of another version, a hand edit that broke it): such a file is left alone. */
export function readReplyCheckpoint(content: string | null | undefined): AiReplyCheckpoint | null {
  if (!content) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    return null;
  }
  const record = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Partial<AiReplyCheckpoint>) : null;
  if (!record || record.type !== AI_REPLY_CHECKPOINT_TYPE || record.version !== AI_REPLY_CHECKPOINT_VERSION) return null;
  if (typeof record.requestId !== "string" || !REQUEST_ID.test(record.requestId) || typeof record.label !== "string" || typeof record.promptHash !== "string") return null;
  const response = record.response && typeof record.response === "object" ? record.response : null;
  if (!response || typeof response.text !== "string") return null;
  return record as AiReplyCheckpoint;
}

/** The reply a saved checkpoint gives back to the caller, as the client would have returned it. */
export function replyOfCheckpoint(entry: AiReplyCheckpoint): AiResponse {
  const { response } = entry;
  return {
    text: response.text,
    ...(response.json !== undefined ? { json: structuredClone(response.json) } : {}),
    ...(response.usage ? { usage: { ...response.usage } } : {}),
    ...(response.usageKnown !== undefined ? { usageKnown: response.usageKnown } : {}),
    ...(response.model ? { model: response.model } : {}),
    ...(response.provider ? { provider: response.provider } : {}),
    ...(response.integrationId ? { integrationId: response.integrationId } : {}),
    ...(response.cost !== undefined ? { cost: response.cost } : {}),
    ...(response.costKnown !== undefined ? { costKnown: response.costKnown } : {}),
    ...(response.currency ? { currency: response.currency } : {}),
    requestId: entry.requestId,
  };
}

/** What a checkpoint keeps of a reply: the text, the structured value, the model and what it cost. */
export function checkpointResponseOf(response: AiResponse): AiReplyCheckpointResponse {
  return {
    text: response.text ?? "",
    ...(response.json !== undefined ? { json: response.json } : {}),
    ...(response.model ? { model: response.model } : {}),
    ...(response.provider ? { provider: response.provider } : {}),
    ...(response.integrationId ? { integrationId: response.integrationId } : {}),
    ...(response.usage ? { usage: { inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens, cachedInputTokens: response.usage.cachedInputTokens } } : {}),
    ...(response.usageKnown !== undefined ? { usageKnown: response.usageKnown } : {}),
    ...(response.cost !== undefined ? { cost: response.cost } : {}),
    ...(response.costKnown !== undefined ? { costKnown: response.costKnown } : {}),
    ...(response.currency ? { currency: response.currency } : {}),
    ...(typeof response.attempts === "number" ? { attempts: response.attempts } : {}),
  };
}

/** The saved replies under a folder (only the files that are replies, see `readReplyCheckpoint`), the folder's own files and those of the folders under it with `deep`. */
export async function listReplyCheckpoints(store: BookStore, folder: string, options: { deep?: boolean } = {}): Promise<StoredReplyCheckpoint[]> {
  const prefix = `${folder}/`;
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(prefix) && path.endsWith(".json") && (options.deep || !path.slice(prefix.length).includes("/")));
  if (!paths.length) return [];
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const stored: StoredReplyCheckpoint[] = [];
  for (const file of files) {
    const entry = readReplyCheckpoint(file.content);
    if (entry) stored.push({ path: file.path, hash: file.hash, entry });
  }
  return stored.sort((left, right) => left.entry.at.localeCompare(right.entry.at) || left.path.localeCompare(right.path));
}

/** The changes that remove saved replies, each expecting the file as it was read: what a commit that completes (or abandons) a step carries. */
export function removalOf(stored: readonly StoredReplyCheckpoint[]): BookFileChange[] {
  return stored.map((entry) => ({ path: entry.path, content: null, expectedHash: entry.hash }));
}

export interface CheckpointJournalOptions {
  store: BookStore;
  /** The folder of the step's replies (`checkpointFolder`). */
  folder: string;
  /** What makes the ids of the calls unique in the book besides the folder: the book's id for the autopilot, the run's id for a standalone run. */
  namespace: string;
  /** Who writes: the autopilot run, or the driver of a standalone run. */
  writer?: string;
  /** Checked before every write: `false` when this writer may write no more (another runner owns the book, the run was cancelled). */
  mayWrite?: () => boolean | Promise<boolean>;
  /** Told after every write the store accepted. */
  onSaved?: (saved: CheckpointSaved) => void;
  /** Tries of one write before the failure is the caller's (default 3), and the first wait between them in ms, doubled each time (default 500). */
  attempts?: number;
  retryDelayMs?: number;
  /** The message of the commit of a write. */
  message?: (replies: readonly AiReplyCheckpoint[]) => string;
}

interface PendingReply {
  path: string;
  content: string;
  entry: AiReplyCheckpoint;
}

/** The identity of a call in its step: its logical request and the hash of its prompt. */
export interface CheckpointRequest {
  requestId: string;
  requestKey: string;
  occurrence: number;
  promptHash: string;
}

/**
 * The journal of the replies of one execution of a step. `open` reads what the folder holds when the step begins (what an earlier execution saved):
 * those replies, and the ones this journal writes, are the only ones it gives back — never one that appears while the step runs (a runner that lost
 * the book). `identify` names a call, `saved` finds its reply, `record` saves a new one, `settle` waits until every reply is saved (and says when one
 * could not be), and `completion` gives the changes that remove the step's replies when the step is saved, with what was paid and never counted.
 */
export class CheckpointJournal {
  private readonly found = new Map<string, StoredReplyCheckpoint>();
  private readonly own = new Map<string, StoredReplyCheckpoint>();
  private readonly occurrences = new Map<string, number>();
  private readonly reused = new Set<string>();
  private pending: PendingReply[] = [];
  private writing: Promise<void> = Promise.resolve();
  private failure: CheckpointSaveError | null = null;
  private stopped = false;
  private lastSaved: CheckpointSaved | null = null;

  private constructor(private readonly options: CheckpointJournalOptions) {}

  /**
   * The journal of a step, with the replies its folder holds now. `listing` is what a caller that opens several journals at once already read (the
   * replies under a common root, `listReplyCheckpoints` with `deep`): the folder is not listed again.
   */
  static async open(options: CheckpointJournalOptions, listing?: readonly StoredReplyCheckpoint[]): Promise<CheckpointJournal> {
    const journal = new CheckpointJournal(options);
    const prefix = `${options.folder}/`;
    const stored = listing ? listing.filter((entry) => entry.path.startsWith(prefix) && !entry.path.slice(prefix.length).includes("/")) : await listReplyCheckpoints(options.store, options.folder);
    for (const entry of stored) journal.found.set(entry.entry.requestId, entry);
    return journal;
  }

  get folder(): string {
    return this.options.folder;
  }

  /** Replies that were in the folder when the step began. */
  get earlier(): number {
    return this.found.size;
  }

  /** Replies of earlier executions given back instead of a call. */
  get reusedCount(): number {
    return this.reused.size;
  }

  /** Replies this execution saved. */
  get savedCount(): number {
    return this.own.size;
  }

  /** The last write the store accepted, if any. */
  get last(): CheckpointSaved | null {
    return this.lastSaved;
  }

  /** Replies waiting to be written (they completed, the write has not been accepted yet). */
  get unsaved(): number {
    return this.pending.length;
  }

  /** The replies this execution saved, as they are in the folder. */
  ownReplies(): StoredReplyCheckpoint[] {
    return [...this.own.values()];
  }

  /** The replies of earlier executions this one gave back. */
  reusedReplies(): StoredReplyCheckpoint[] {
    return [...this.reused].map((id) => this.found.get(id)).filter((entry): entry is StoredReplyCheckpoint => Boolean(entry));
  }

  /** Names the next call with this label: which call of the label it is (counted when it is named, before anything is awaited) and its logical request. */
  async identify(request: Pick<AiRequest, "label" | "system" | "user" | "messages" | "json">): Promise<CheckpointRequest> {
    const occurrence = (this.occurrences.get(request.label) ?? 0) + 1;
    this.occurrences.set(request.label, occurrence);
    const promptHash = await promptHashOf(request);
    const requestKey = `${this.options.namespace}/${this.options.folder}/${request.label}#${occurrence}/${promptHash}`;
    return { requestId: aiRequestIdOf(requestKey), requestKey, occurrence, promptHash };
  }

  /** The reply an earlier execution saved for this request, when the folder had it as the step began: the call need not be made. */
  saved(request: CheckpointRequest): AiReplyCheckpoint | null {
    const stored = this.found.get(request.requestId);
    if (!stored || stored.entry.promptHash !== request.promptHash) return null;
    this.reused.add(request.requestId);
    return stored.entry;
  }

  /** Saves a reply that completed: queued at once, written right after the writes before it. */
  record(entry: AiReplyCheckpoint): void {
    if (this.stopped || this.found.has(entry.requestId) || this.own.has(entry.requestId) || this.pending.some((item) => item.entry.requestId === entry.requestId)) return;
    this.pending.push({ path: `${this.options.folder}/${entry.requestId}.json`, content: serializeReplyCheckpoint(entry), entry });
    this.schedule();
  }

  private schedule(): void {
    this.writing = this.writing.then(() => this.writePending()).catch((error: unknown) => {
      this.failure = error instanceof CheckpointSaveError ? error : new CheckpointSaveError(`The reply could not be saved: ${error instanceof Error ? error.message : String(error)}`, error);
    });
  }

  private async allowed(): Promise<boolean> {
    if (this.stopped) return false;
    try {
      if (!this.options.mayWrite || (await this.options.mayWrite())) return true;
    } catch {
      // A check that cannot be made is a refusal: nothing is written for a writer that may have lost the book.
    }
    this.stopped = true;
    this.pending = [];
    return false;
  }

  private async writePending(): Promise<void> {
    if (!this.pending.length || this.stopped) return;
    const attempts = Math.max(1, this.options.attempts ?? 3);
    const delay = Math.max(0, this.options.retryDelayMs ?? 500);
    let lastError: unknown = null;
    for (let attempt = 0; attempt < attempts && this.pending.length; attempt += 1) {
      if (!(await this.allowed())) return;
      // The step may have been completed or stopped while the check was made: what it took over is not written again.
      if (this.stopped || !this.pending.length) return;
      const batch = [...this.pending];
      try {
        const result = await this.options.store.commit(batch.map((item) => ({ path: item.path, content: item.content, expectedHash: null })), this.options.message?.(batch.map((item) => item.entry)) ?? `Checkpoint: ${batch.map((item) => item.entry.label).join(", ")}`);
        await this.accepted(batch, result.revision);
        return;
      } catch (error) {
        if (isBookConflictError(error)) {
          // A file of the write is there already: a try whose answer was lost, or another writer. What is there is kept; the rest is written again.
          await this.settleExisting(batch);
          attempt -= 1;
          lastError = error;
          if (!this.pending.length) return;
          continue;
        }
        lastError = error;
        if (attempt + 1 < attempts) await sleep(delay * 2 ** attempt).catch(() => undefined);
      }
    }
    if (this.pending.length) this.failure = new CheckpointSaveError(`The reply could not be saved: ${lastError instanceof Error ? lastError.message : String(lastError)}`, lastError);
  }

  private async accepted(batch: readonly PendingReply[], revision?: string): Promise<void> {
    for (const item of batch) {
      this.own.set(item.entry.requestId, { path: item.path, hash: await sha256Hex(item.content), entry: item.entry });
      this.pending = this.pending.filter((pending) => pending !== item);
    }
    this.failure = null;
    this.lastSaved = { at: batch[batch.length - 1].entry.at, replies: batch.map((item) => ({ requestId: item.entry.requestId, label: item.entry.label })), ...(revision ? { revision } : {}), saved: this.own.size };
    try {
      this.options.onSaved?.(this.lastSaved);
    } catch {
      // A listener never breaks the journal.
    }
  }

  /** After a conflict: the replies whose file exists are settled (ours when it says the same, another writer's otherwise), the others stay to be written. */
  private async settleExisting(batch: readonly PendingReply[]): Promise<void> {
    let progressed = false;
    for (const item of batch) {
      const file = await this.options.store.read(item.path).catch(() => null);
      if (!file) continue;
      progressed = true;
      this.pending = this.pending.filter((pending) => pending !== item);
      if (file.content === item.content) this.own.set(item.entry.requestId, { path: item.path, hash: file.hash, entry: item.entry });
    }
    // Nothing of the write exists and it still conflicts: it is not a file of the journal that is in the way, and trying again would loop.
    if (!progressed) throw new CheckpointSaveError("The replies could not be saved: the store refused them without a file in the way.");
  }

  /**
   * Waits until every reply that completed is saved: what a call that may depend on them waits for. Throws `CheckpointSaveError` when one could not be
   * saved after the tries (it is tried again first), so that nothing builds on a reply that only memory holds.
   */
  async settle(): Promise<void> {
    if (this.pending.length && this.failure) {
      this.failure = null;
      this.schedule();
    }
    try {
      await this.writing;
    } catch {
      // `schedule` keeps the failure; the chain itself never rejects.
    }
    if (this.failure && this.pending.length) throw this.failure;
  }

  /** Writes no more: what is queued is dropped (the step is being saved whole, or it stopped). */
  stop(): void {
    this.stopped = true;
    this.pending = [];
  }

  /** Writes no more, and waits for the write on its way: after it the folder says everything this journal saved. */
  async close(): Promise<void> {
    this.stop();
    await this.writing.catch(() => undefined);
  }

  /** Whether this execution saved, or gave back, the reply of this request: its cost is in what the step counts. */
  counts(requestId: string): boolean {
    return this.own.has(requestId) || this.reused.has(requestId);
  }

  /** Whether this execution saved the reply of this request itself (its call was made, and paid, by this execution). */
  wrote(requestId: string): boolean {
    return this.own.has(requestId);
  }

  /**
   * When the step is saved: the replies that completed are written first (every reply is saved as it completes, also the last one of the step, so that
   * what the book's history holds does not depend on timing), then the changes that remove every reply of the folder (expecting each file as it is), and
   * the replies this execution did not make (an earlier execution's, reused or not, and any that appeared meanwhile): what was paid and is counted now,
   * once. Nothing more is written after it.
   */
  async completion(): Promise<{ changes: BookFileChange[]; charge: AiReplyCheckpoint[]; removed: StoredReplyCheckpoint[] }> {
    await this.settle().catch(() => undefined);
    await this.close();
    const removed = await listReplyCheckpoints(this.options.store, this.options.folder);
    return { changes: removalOf(removed), charge: removed.filter((stored) => !this.own.has(stored.entry.requestId)).map((stored) => stored.entry), removed };
  }
}
