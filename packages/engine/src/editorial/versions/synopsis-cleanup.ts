import { parseOutline } from "../../book/outline.js";
import { OUTLINE_BOOK_FILE } from "../../book/paths.js";
import type { BookFileChange, BookFileContent, BookStore } from "../../book/store.js";
import { VERSION_MERGES_DIRECTORY, readVersionMerge } from "./merge.js";
import { synopsisActiveEntryOf } from "./synopsis-choice.js";
import { SYNOPSIS_CANDIDATES_DIRECTORY, isPreviousVersion, listSynopsisCandidates, synopsisCandidateState, type SynopsisCandidate, type SynopsisCandidateStatus } from "./synopsis.js";
import { readVersionProvenance, type VersionRef } from "./version-model.js";
import { pendingVersionOperations } from "./version-operations.js";
import { VERSION_COMPARISONS_DIRECTORY, readVersionComparison } from "./version-readers.js";
import { VERSION_REGENERATIONS_DIRECTORY, readVersionRegeneration } from "./version-regenerate.js";

/**
 * «Clean up the drafts of the Synopsis»: the plan of what to delete from `editorial/candidates/synopsis/` — never written here, the caller commits `changes` in one commit
 * after the author confirmed it. Three kinds of drafts:
 *
 * - `decided`: chosen or let go (kept current, adopted, applied, discarded, superseded), out of date (stale: the entry changed since it was made, it can never be used) or saying
 *   what the entry already says (identical): always deleted;
 * - `previous`: the versions a use replaced (origin `previous`) that still wait: only with `previous: true`;
 * - `pending`: the proposals still to choose: only with `pending: true`.
 *
 * A draft that one that stays still refers to (a parent of a merged or regenerated draft, the draft of an operation that may still be running elsewhere) stays too, so the lists
 * can be shorter than `available`, which counts each kind whatever the options (what a confirmation offers). The records of the comparisons, the merges and the regenerations
 * (the operations that stopped half-way among them) of the Synopsis go with the drafts when every draft they refer to is deleted; a record that refers to anything else, that a
 * draft still names, that cannot be read, or whose operation may still be running, stays. Nothing else is touched: the entries of `outline/`, the journal of the Synopsis, the
 * ChangeSets and the history keep everything (an undo never needs a draft's file). Files that cannot be read are left as they are.
 */

const DECIDED: ReadonlySet<SynopsisCandidateStatus> = new Set(["kept_current", "adopted", "applied", "discarded", "superseded"]);
const RECORD_FOLDERS = [VERSION_COMPARISONS_DIRECTORY, VERSION_MERGES_DIRECTORY, VERSION_REGENERATIONS_DIRECTORY].map((folder) => `${folder}/`);

export type SynopsisDraftCleanupKind = "decided" | "previous" | "pending";

export interface SynopsisDraftCleanupOptions {
  /** The language of the book (kept for the messages of the caller; the plan itself says no sentence). */
  language: string;
  /** When the plan is made: an operation saved less than `VERSION_OPERATION_IDLE_MS` before it, and not ended, may still be running elsewhere. */
  now: Date;
  /** Also the versions a use replaced that still wait. */
  previous?: boolean;
  /** Also the proposals still to choose. */
  pending?: boolean;
}

export interface SynopsisDraftCleanup {
  /** The deletions (`content: null`, each expecting the file as it was read): the drafts, then the records that existed only for them. One commit, the caller's. */
  changes: BookFileChange[];
  /** The ids of the drafts deleted, by kind. */
  decided: string[];
  previous: string[];
  pending: string[];
  /** How many drafts of each kind the book has, whatever the options. */
  available: { decided: number; previous: number; pending: number };
}

async function readAll(store: Pick<BookStore, "read" | "readMany">, paths: readonly string[]): Promise<BookFileContent[]> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany([...paths]);
  return (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is BookFileContent => Boolean(file));
}

/** The kind of a draft, against the entry it is about now. */
function kindOf(candidate: SynopsisCandidate, state: ReturnType<typeof synopsisCandidateState>): SynopsisDraftCleanupKind {
  if (DECIDED.has(candidate.status) || state !== "pending") return "decided";
  return isPreviousVersion(candidate) ? "previous" : "pending";
}

/** The drafts a draft refers to: the parents of a merged or regenerated one, and the one a regeneration replaced. */
function parentsOf(candidate: SynopsisCandidate): string[] {
  const provenance = readVersionProvenance(candidate.extra?.version_op);
  if (!provenance) return [];
  return [...provenance.parents.flatMap((parent) => (parent.ref.kind === "candidate" ? [parent.ref.id] : [])), ...(provenance.replaces ? [provenance.replaces] : [])];
}

/** What a record of an operation on versions of the Synopsis refers to: the drafts it names, and whether it names anything else (a version of an editorial run). `null`: not a record of the Synopsis, or not readable. */
function recordRefs(path: string, content: string): { id: string; drafts: string[]; others: boolean } | null {
  const refs: Array<VersionRef | undefined> = [];
  const results: string[] = [];
  let id = "";
  let design = false;
  if (path.startsWith(`${VERSION_COMPARISONS_DIRECTORY}/`)) {
    const record = readVersionComparison(content);
    if (!record) return null;
    ({ id } = record);
    design = record.unit.level === "design";
    refs.push(record.a?.ref, record.b?.ref);
  } else if (path.startsWith(`${VERSION_MERGES_DIRECTORY}/`)) {
    const record = readVersionMerge(content);
    if (!record) return null;
    ({ id } = record);
    design = record.unit.level === "design";
    refs.push(record.a?.ref, record.b?.ref);
    if (typeof record.result?.candidate === "string") results.push(record.result.candidate);
  } else {
    const record = readVersionRegeneration(content);
    if (!record) return null;
    ({ id } = record);
    design = record.unit.level === "design";
    refs.push(record.previous?.ref);
    if (typeof record.result?.candidate === "string") results.push(record.result.candidate);
  }
  if (!design) return null;
  const drafts = [...refs.flatMap((ref) => (ref?.kind === "candidate" && typeof ref.id === "string" ? [ref.id] : [])), ...results];
  const others = refs.some((ref) => !ref || (ref.kind !== "candidate" && ref.kind !== "current"));
  return { id, drafts, others };
}

/** The plan of the clean-up of the drafts of the Synopsis (see the module). Reads the store; writes nothing. */
export async function planSynopsisDraftCleanup(store: Pick<BookStore, "list" | "read" | "readMany">, options: SynopsisDraftCleanupOptions): Promise<SynopsisDraftCleanup> {
  const paths = (await store.list()).map((entry) => entry.path);
  const candidateFiles = await readAll(store, paths.filter((path) => path.startsWith(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) && path.endsWith(".md")));
  const { candidates } = listSynopsisCandidates(candidateFiles);
  const outline = await parseOutline(await readAll(store, paths.filter((path) => path === OUTLINE_BOOK_FILE || /^outline\/chapters\/\d+\.md$/.test(path))));
  const recordFiles = await readAll(store, paths.filter((path) => RECORD_FOLDERS.some((folder) => path.startsWith(folder)) && path.endsWith(".json")));

  const kinds = new Map(candidates.map((candidate) => [candidate.id, kindOf(candidate, synopsisCandidateState(candidate, synopsisActiveEntryOf(candidate, outline)))]));
  const available = { decided: 0, previous: 0, pending: 0 };
  for (const kind of kinds.values()) available[kind] += 1;

  const wanted = (kind: SynopsisDraftCleanupKind) => kind === "decided" || (kind === "previous" && options.previous === true) || (kind === "pending" && options.pending === true);
  // A draft is deleted only as it was read (its hash): one read without it is left as it is.
  const removed = new Set(candidates.filter((candidate) => candidate.hash && wanted(kinds.get(candidate.id)!)).map((candidate) => candidate.id));

  // What an operation that may still be running elsewhere works on stays, with its record.
  const live = new Set(pendingVersionOperations(recordFiles, { now: options.now }).filter((operation) => !operation.resumable).map((operation) => operation.id));
  const records = recordFiles.map((file) => ({ file, refs: recordRefs(file.path, file.content) }));
  for (const { refs } of records) if (refs && live.has(refs.id)) for (const id of refs.drafts) removed.delete(id);
  // A draft that stays keeps what it refers to (until nothing more changes: a parent kept keeps its own parents).
  for (let changed = true; changed;) {
    changed = false;
    for (const candidate of candidates) {
      if (removed.has(candidate.id)) continue;
      for (const parent of parentsOf(candidate)) if (removed.delete(parent)) changed = true;
    }
  }

  const named = new Set(candidates.filter((candidate) => !removed.has(candidate.id)).map((candidate) => readVersionProvenance(candidate.extra?.version_op)?.operation).filter((operation): operation is string => Boolean(operation)));
  const changes: BookFileChange[] = [];
  const lists: Record<SynopsisDraftCleanupKind, string[]> = { decided: [], previous: [], pending: [] };
  for (const candidate of candidates) {
    if (!removed.has(candidate.id)) continue;
    changes.push({ path: candidate.path, content: null, expectedHash: candidate.hash! });
    lists[kinds.get(candidate.id)!].push(candidate.id);
  }
  for (const { file, refs } of records) {
    if (!refs || refs.others || !refs.drafts.length || live.has(refs.id) || named.has(refs.id)) continue;
    if (refs.drafts.every((id) => removed.has(id))) changes.push({ path: file.path, content: null, expectedHash: file.hash });
  }
  return { changes, ...lists, available };
}
