import type { BookStore } from "../../book/store.js";
import { listVersionMerges, resumeVersionMerge, versionMergePath, VERSION_MERGES_DIRECTORY, type VersionMergePorts, type VersionMergeRecord, type VersionMergeResult } from "./merge.js";
import { listVersionComparisons, resumeVersionComparison, versionComparisonPath, VERSION_COMPARISONS_DIRECTORY, type VersionComparisonRecord, type VersionReadersPorts } from "./version-readers.js";
import { readVersionRegeneration, resumeVersionRegeneration, versionRegenerationPath, VERSION_REGENERATIONS_DIRECTORY, type VersionRegeneratePorts, type VersionRegenerateResult, type VersionRegenerationRecord } from "./version-regenerate.js";
import { VersionOperationError, isVersionOperationId, sameVersionRef, versionUnitKey, type VersionLevel, type VersionRef, type VersionUnit } from "./version-model.js";

/**
 * «Continue» (mandate 2 §8, §11): the operations on versions that stopped half-way — a merge, a regeneration, a reading by the readers — listed with what
 * they saved, and continued from their next step through the resume of each (`resumeVersionMerge`, `resumeVersionRegeneration`, `resumeVersionComparison`):
 * what an operation saved is never asked again. An operation saved moments ago may still be running in another tab, on another device or on the personal
 * server: it is offered only once it has been idle for `VERSION_OPERATION_IDLE_MS` (a failed one at once: nothing runs it any more).
 */

/** How long an operation that has not failed must have been idle before it is continued (it may still be running elsewhere before that). */
export const VERSION_OPERATION_IDLE_MS = 90_000;

export type VersionOperationKind = "merge" | "regeneration" | "comparison";

/** An operation on versions that has not ended. */
export interface PendingVersionOperation {
  kind: VersionOperationKind;
  id: string;
  level: VersionLevel;
  unit: VersionUnit;
  /** As its record says it: the step it was at (`instructing`, `materializing`…, `running`), or `failed`. */
  status: string;
  /** The versions it is about: A and B of a merge or of a reading, the proposal a regeneration makes again. */
  refs: VersionRef[];
  /** The author's prompt of a merge or a regeneration. */
  prompt?: string;
  /** The replies it saved (the steps of a merge, the parts of a regeneration, the readers' judgements): none of them is asked again. */
  saved: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
  /** Whether it can be continued now: it failed, or it has been idle long enough not to be running elsewhere. */
  resumable: boolean;
}

const MERGE_PENDING = new Set(["instructing", "contributing", "materializing", "validating", "failed"]);
const REGENERATION_PENDING = new Set(["materializing", "failed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** The same unit, a chapter's prose whatever text it is for (the consolidated text or the working draft). */
function sameUnit(left: VersionUnit, right: VersionUnit): boolean {
  return versionUnitKey(left) === versionUnitKey(right);
}

function resumable(status: string, updatedAt: string, now: Date, idleMs: number): boolean {
  if (status === "failed") return true;
  const at = Date.parse(updatedAt);
  return !Number.isFinite(at) || now.getTime() - at >= idleMs;
}

function fromMerge(record: VersionMergeRecord): Omit<PendingVersionOperation, "resumable"> {
  return {
    kind: "merge",
    id: record.id,
    level: record.level,
    unit: record.unit,
    status: record.status,
    refs: [record.a.ref, record.b.ref],
    ...(record.prompt ? { prompt: record.prompt } : {}),
    saved: record.steps.length,
    ...(record.error ? { error: record.error } : {}),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

function fromRegeneration(record: VersionRegenerationRecord): Omit<PendingVersionOperation, "resumable"> {
  return {
    kind: "regeneration",
    id: record.id,
    level: record.level,
    unit: record.unit,
    status: record.status,
    refs: [record.previous.ref],
    ...(record.prompt ? { prompt: record.prompt } : {}),
    saved: record.steps.length,
    ...(record.error ? { error: record.error } : {}),
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

function fromComparison(record: VersionComparisonRecord): Omit<PendingVersionOperation, "resumable"> {
  return {
    kind: "comparison",
    id: record.id,
    level: record.level,
    unit: record.unit,
    status: record.status,
    refs: [record.a.ref, record.b.ref],
    saved: record.judgements.length,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

/**
 * The operations among the files given that have not ended, newest first: `unit`, only those of that unit; `ref`, only those about that version. Pure:
 * `now` decides which ones have been idle long enough to be continued.
 */
export function pendingVersionOperations(files: ReadonlyArray<{ path: string; content: string }>, options: { now: Date; unit?: VersionUnit; ref?: VersionRef; idleMs?: number }): PendingVersionOperation[] {
  const regenerations = files
    .filter((file) => file.path.startsWith(`${VERSION_REGENERATIONS_DIRECTORY}/`) && file.path.endsWith(".json"))
    .map((file) => readVersionRegeneration(file.content))
    .filter((record): record is VersionRegenerationRecord => Boolean(record) && isRecord(record));
  const operations = [
    ...listVersionMerges(files).filter((record) => MERGE_PENDING.has(record.status)).map(fromMerge),
    ...regenerations.filter((record) => REGENERATION_PENDING.has(record.status)).map(fromRegeneration),
    ...listVersionComparisons(files).filter((record) => record.status === "running" && record.judge === "readers").map(fromComparison),
  ];
  const idleMs = options.idleMs ?? VERSION_OPERATION_IDLE_MS;
  return operations
    .filter((operation) => (!options.unit || sameUnit(operation.unit, options.unit)) && (!options.ref || operation.refs.some((ref) => sameVersionRef(ref, options.ref!))))
    .map((operation) => ({ ...operation, resumable: resumable(operation.status, operation.updatedAt, options.now, idleMs) }))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
}

/** The operations of the book that have not ended (see `pendingVersionOperations`), read from the store. */
export async function loadPendingVersionOperations(store: BookStore, options: { now: Date; unit?: VersionUnit; ref?: VersionRef; idleMs?: number }): Promise<PendingVersionOperation[]> {
  const folders = [VERSION_MERGES_DIRECTORY, VERSION_REGENERATIONS_DIRECTORY, VERSION_COMPARISONS_DIRECTORY].map((folder) => `${folder}/`);
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => folders.some((folder) => path.startsWith(folder)) && path.endsWith(".json"));
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  return pendingVersionOperations(files, options);
}

/** What «Continue» did: the merge, the regeneration or the reading as it ended (or stopped again). */
export type ContinuedVersionOperation =
  | { kind: "merge"; result: VersionMergeResult }
  | { kind: "regeneration"; result: VersionRegenerateResult }
  | { kind: "comparison"; record: VersionComparisonRecord };

/** The ports of «Continue»: those of the three operations. */
export type VersionOperationPorts = VersionMergePorts & Pick<VersionRegeneratePorts, "onPart"> & Pick<VersionReadersPorts, "onReader">;

/**
 * Continues an operation that stopped, from its next step (see the module). Throws `VersionOperationError`: `not_found` for an operation that is not there,
 * `busy` for one saved less than `VERSION_OPERATION_IDLE_MS` ago that did not fail (it may still be running elsewhere: nothing is asked). One that ended is
 * returned as it is, with no call.
 */
export async function continueVersionOperation(ports: VersionOperationPorts, operation: { kind: VersionOperationKind; id: string }, options: { idleMs?: number } = {}): Promise<ContinuedVersionOperation> {
  const prefix = operation.kind === "merge" ? "merge" : operation.kind === "regeneration" ? "regen" : "cmp";
  if (!isVersionOperationId(prefix, operation.id)) throw new VersionOperationError("not_found", `${operation.id} is not the id of a ${operation.kind}.`);
  const path = operation.kind === "merge" ? versionMergePath(operation.id) : operation.kind === "regeneration" ? versionRegenerationPath(operation.id) : versionComparisonPath(operation.id);
  const file = await ports.store.read(path);
  if (!file) throw new VersionOperationError("not_found", `There is no ${operation.kind} ${operation.id}.`);
  const [pending] = pendingVersionOperations([{ path: file.path, content: file.content }], { now: ports.now(), ...(options.idleMs !== undefined ? { idleMs: options.idleMs } : {}) });
  if (pending && !pending.resumable) throw new VersionOperationError("busy", `The ${operation.kind} ${operation.id} was saved moments ago (${pending.updatedAt}): it may still be running elsewhere. Continue it once it has been idle.`);
  switch (operation.kind) {
    case "merge":
      return { kind: "merge", result: await resumeVersionMerge(ports, operation.id) };
    case "regeneration":
      return { kind: "regeneration", result: await resumeVersionRegeneration(ports, operation.id) };
    case "comparison":
      return { kind: "comparison", record: await resumeVersionComparison(ports, operation.id) };
  }
}
