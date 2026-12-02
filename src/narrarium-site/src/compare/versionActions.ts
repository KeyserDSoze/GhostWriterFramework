import {
  askReadersAboutVersions,
  mergeVersions,
  mergedVersionInputsChanged,
  readVersionProvenance,
  recordDirectorVersionChoice,
  regenerateVersion,
  resumeVersionMerge,
  type BookStore,
  type DirectorChoicePairing,
  type DirectorVersionChoice,
  type VersionComparisonRecord,
  type VersionMergeRequest,
  type VersionMergeResult,
  type VersionMergeStep,
  type VersionProvenance,
  type VersionRef,
  type VersionRegenerateRequest,
  type VersionRegenerateResult,
  type VersionReadersRequest,
  type VersionUnit,
} from "narrarium-engine";
import { createBrowserAi } from "@/autopilot/browserAi";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * The universal comparison in the web app: the engine's merge, regeneration and readers (`editorial/versions/`) over the book's working copy and the
 * shared AI client (`createBrowserAi`: each agent's task of the router — the Director, the merge, the Brainstormer, the Ghostwriter, the readers). No
 * prompt of the app's own, no second orchestration: what these return is what the engine wrote (a proposal, a record), committed as each reply arrives.
 */

export interface VersionActionsHost {
  book: BookEntry;
  branch: string;
  /** The book's store (the tests give a memory one); absent: the book's working copy in this browser. */
  store?: BookStore;
  language: string;
  signal?: AbortSignal;
}

function storeOf(host: VersionActionsHost): BookStore {
  return host.store ?? createBrowserBookStore(host.book, host.branch);
}

function portsOf(host: VersionActionsHost) {
  const ai = createBrowserAi({ usage: () => ({ bookId: host.book.id, bookName: host.book.name }) });
  return {
    store: storeOf(host),
    ai: (request: Parameters<typeof ai.complete>[0]) => ai.complete({ ...request, ...(host.signal ? { signal: host.signal } : {}) }),
    now: () => new Date(),
    language: host.language,
    ...(host.signal ? { signal: host.signal } : {}),
  };
}

/** «Merge with a prompt»: the Director instructs, the Ghostwriter writes C, the Director validates; C is a new proposal (see the engine's `mergeVersions`). */
export function runVersionMerge(host: VersionActionsHost, request: VersionMergeRequest, onStep?: (event: { step: VersionMergeStep["step"]; part?: string; attempt: number; status: "started" | "done" | "failed" }) => void): Promise<VersionMergeResult> {
  return mergeVersions({ ...portsOf(host), ...(onStep ? { onStep } : {}) }, request);
}

/** Goes on with a merge that stopped, from its next step. */
export function continueVersionMerge(host: VersionActionsHost, id: string, onStep?: (event: { step: VersionMergeStep["step"]; part?: string; attempt: number; status: "started" | "done" | "failed" }) => void): Promise<VersionMergeResult> {
  return resumeVersionMerge({ ...portsOf(host), ...(onStep ? { onStep } : {}) }, id);
}

/** «Regenerate with a prompt»: a new proposal from the same base, the previous one kept (superseded). */
export function runVersionRegeneration(host: VersionActionsHost, request: VersionRegenerateRequest): Promise<VersionRegenerateResult> {
  return regenerateVersion(portsOf(host), request);
}

/** «Ask the readers»: blind judgements of two versions, kept as a comparison; nothing of the book changes. */
export function runVersionReaders(host: VersionActionsHost, request: VersionReadersRequest, onReader?: (event: { reader: string; index: number; total: number; status: "started" | "done" | "failed" }) => void): Promise<VersionComparisonRecord> {
  return askReadersAboutVersions({ ...portsOf(host), ...(onReader ? { onReader } : {}) }, request);
}

/** The Director's choice (asked by the comparison) kept as a comparison of its own: persisted, never applied here. */
export function keepDirectorChoice(host: VersionActionsHost, input: { unit: VersionUnit; a: VersionRef; b: VersionRef; choice: DirectorVersionChoice; pairing: Pick<DirectorChoicePairing, "seed" | "blind"> }): Promise<VersionComparisonRecord> {
  return recordDirectorVersionChoice({ store: storeOf(host), ...input, now: new Date(), language: host.language });
}

/** The provenance a proposal keeps (`version_op` of its frontmatter), when it is a merge or a regeneration. */
export function provenanceOf(extra: Record<string, unknown> | undefined): VersionProvenance | null {
  return readVersionProvenance(extra?.version_op);
}

/** What changed since a merged proposal was made (its parents, the profiles, the instructions); empty when nothing did, or when it is no merge. */
export async function mergedInputsChanged(host: Pick<VersionActionsHost, "book" | "branch" | "store" | "language">, unit: VersionUnit, provenance: VersionProvenance | null): Promise<string[]> {
  if (!provenance || provenance.origin !== "merge") return [];
  try {
    return await mergedVersionInputsChanged({ store: storeOf(host), unit, provenance, language: host.language });
  } catch {
    // What cannot be read now is said as changed: the proposal is compared again before it is used.
    return ["a", "b"];
  }
}
