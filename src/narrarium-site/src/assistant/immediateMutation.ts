import { isGitHubFileNotFoundError, readFileWithSha } from "@/github/githubClient";
import { inBook } from "@/repository/bookLocator";
import type { BookEntry } from "@/types/settings";
import {
  commitAndPushTextFileMutation,
  resolveRepositoryHeadForMutation,
  sha256Text,
} from "@/repository/safeRepositoryMutation";
import { commitCanonicalScriptMutation, scriptLedgerRefreshMutation } from "@/narrarium/scriptLedger";
import { isScriptLedgerSourcePath, SCRIPT_LEDGER_PATH } from "@/narrarium/canonicalScriptMutationPlan";
import type { AssistantAction, AssistantFileUpdate } from "@/assistant/store";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { IMMEDIATE_WRITER_IDS, type ImmediateWriterId } from "@/assistant/writers/guards";

export interface ImmediateMutationSnapshot {
  path: string;
  content: string | null;
  sha: string | null;
  hash: string | null;
  remoteHeadSha: string;
}

export async function captureImmediateMutation(input: {
  token: string;
  book: BookEntry;
  branch: string;
  path: string;
  remoteHeadSha?: string;
  signal?: AbortSignal;
}): Promise<ImmediateMutationSnapshot> {
  input.signal?.throwIfAborted();
  const remoteHeadSha = input.remoteHeadSha ?? await resolveRepositoryHeadForMutation(input);
  const current = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, input.path), input.signal).catch((error) => {
    if (isGitHubFileNotFoundError(error)) return null;
    throw error;
  });
  input.signal?.throwIfAborted();
  return {
    path: input.path,
    content: current?.content ?? null,
    sha: current?.sha ?? null,
    hash: current ? await sha256Text(current.content) : null,
    remoteHeadSha,
  };
}

export async function commitImmediateMutation(input: {
  token: string;
  book: BookEntry;
  branch: string;
  snapshot: ImmediateMutationSnapshot;
  content: string;
  message: string;
  signal?: AbortSignal;
}): Promise<string> {
  return commitImmediateMutations({
    ...input,
    snapshots: [{ snapshot: input.snapshot, content: input.content }],
  });
}

/**
 * What an immediate write of the chat leaves behind for the Undo: the text each file had before the first write that touched it. A recorder is open while one
 * writer of the catalogue runs (`recordImmediateWrites`); every commit made through this module notes the files it changes. Writers run one at a time per turn.
 */
interface ImmediateWriteRecorder { priors: Map<string, string | null> }
const recorders: ImmediateWriteRecorder[] = [];

/** Notes the text a file had before a write (`null`: it did not exist). The first note of a file wins. A no-op when no writer is being recorded. */
export function notePriorState(path: string, content: string | null): void {
  for (const recorder of recorders) if (!recorder.priors.has(path)) recorder.priors.set(path, content);
}

export async function recordImmediateWrites<T>(run: () => Promise<T>): Promise<{ result: T; priors: Map<string, string | null> }> {
  const recorder: ImmediateWriteRecorder = { priors: new Map() };
  recorders.push(recorder);
  try {
    return { result: await run(), priors: recorder.priors };
  } finally {
    recorders.splice(recorders.indexOf(recorder), 1);
  }
}

/**
 * The file updates an Undo needs, from what was noted before the writes: each file as it is now (`content`, `appliedHash`) with the text it had (`previousContent`).
 * A file that was not changed is left out; one that is gone now was deleted by the write, and its update puts it back (`recreatesFile`).
 */
export async function immediateUndoUpdates(input: { token: string; book: BookEntry; branch: string; priors: ReadonlyMap<string, string | null>; signal?: AbortSignal }): Promise<AssistantFileUpdate[]> {
  const updates = await Promise.all([...input.priors].map(async ([path, previous]): Promise<AssistantFileUpdate | null> => {
    const current = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, path), input.signal).catch((error) => {
      if (isGitHubFileNotFoundError(error)) return null;
      throw error;
    });
    // A file the write deleted comes back by the Undo, if it is still absent then (the Undo checks): it holds the text the file had.
    if (!current) return previous === null ? null : { path, content: null, previousContent: previous, status: "applied", appliedHash: null };
    if (previous !== null && current.content === previous) return null;
    return { path, content: current.content, previousContent: previous, status: "applied", appliedHash: await sha256Text(current.content) };
  }));
  return updates.filter((update): update is AssistantFileUpdate => update !== null).sort((a, b) => a.path.localeCompare(b.path));
}

/** The `undo-file-updates` action of an immediate write: the Undo button of the message. `null` when the write changed nothing the Undo could take back. */
export function immediateUndoAction(input: { book: BookEntry; branch: string; toolId: ImmediateWriterId; updates: readonly AssistantFileUpdate[] }): Extract<AssistantAction, { kind: "undo-file-updates" }> | null {
  if (!input.updates.length) return null;
  const sourceRevisions = Object.fromEntries(input.updates.map((update) => [update.path, update.appliedHash ?? null]));
  return {
    kind: "undo-file-updates",
    bookId: input.book.id,
    updates: [...input.updates],
    toolId: input.toolId,
    owner: input.book.owner,
    repo: input.book.repo,
    branch: input.branch,
    sourceRevision: sourceRevisionFromFiles(sourceRevisions),
    sourceRevisions,
    generatedAt: new Date().toISOString(),
  };
}

export function isImmediateWriterId(toolId: string): toolId is ImmediateWriterId {
  return (IMMEDIATE_WRITER_IDS as readonly string[]).includes(toolId);
}

export async function commitImmediateMutations(input: {
  token: string;
  book: BookEntry;
  branch: string;
  snapshots: Array<{ snapshot: ImmediateMutationSnapshot; content: string | null | undefined }>;
  message: string;
  signal?: AbortSignal;
}): Promise<string> {
  input.signal?.throwIfAborted();
  const remoteHeads = new Set(input.snapshots.map(({ snapshot }) => snapshot.remoteHeadSha));
  if (remoteHeads.size !== 1) throw new Error("Immediate mutations must share one source head.");
  const mutations = input.snapshots.map(({ snapshot, content }) => ({ path: snapshot.path, content, expectedCurrentHash: snapshot.hash }));
  for (const { snapshot, content } of input.snapshots) if (content !== undefined) notePriorState(snapshot.path, snapshot.content);
  const mutationInput = {
    token: input.token,
    book: input.book,
    branch: input.branch,
    expectedRemoteHeadSha: input.snapshots[0].snapshot.remoteHeadSha,
    message: input.message,
    mutations,
    signal: input.signal,
    push: false,
  };
  const writesScript = mutations.some((mutation) => mutation.content !== undefined && /^scripts\/.*\.md$/.test(mutation.path));
  // A secret or a chapter's chapter.md is something the script ledger reads: its write carries the ledger in the same commit (B20).
  const writes = mutations.filter((mutation): mutation is typeof mutation & { content: string | null } => mutation.content !== undefined);
  const ledger = !writesScript && writes.some((mutation) => isScriptLedgerSourcePath(mutation.path) && mutation.path !== SCRIPT_LEDGER_PATH)
    ? await scriptLedgerRefreshMutation({ token: input.token, book: input.book, branch: input.branch, signal: input.signal, changes: writes })
    : null;
  if (ledger && recorders.length) {
    const prior = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, ledger.path), input.signal).catch((error) => {
      if (isGitHubFileNotFoundError(error)) return null;
      throw error;
    });
    notePriorState(ledger.path, prior?.content ?? null);
  }
  const result = writesScript
    ? await commitCanonicalScriptMutation({
        ...mutationInput,
        mutations: mutations.map((mutation) => {
          if (mutation.content === undefined) throw new Error("Script mutations cannot include validation-only guards.");
          return { ...mutation, content: mutation.content };
        }),
      })
    : await commitAndPushTextFileMutation(ledger ? { ...mutationInput, mutations: [...mutations.filter((mutation) => mutation.path !== SCRIPT_LEDGER_PATH), ledger] } : mutationInput);
  return result.commitSha ?? input.snapshots[0].snapshot.remoteHeadSha;
}

export function mergeManagedFrontmatter(
  existing: Record<string, unknown>,
  managed: Record<string, unknown>,
  managedKeys: readonly string[],
): Record<string, unknown> {
  const preserved = Object.fromEntries(Object.entries(existing).filter(([key]) => !managedKeys.includes(key)));
  return { ...preserved, ...managed };
}
