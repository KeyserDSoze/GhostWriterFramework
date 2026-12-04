import { BookConflictError, EditorialVersionError, recordAppliedChangeSet, type BookFileChange, type DecisionConflict, type SynopsisCandidate, type VersionComparisonRecord, type VersionMergeResult } from "narrarium-engine";
import { draftAdoption, type AdoptionView, type SynopsisDraftItem } from "@/compare/synopsisCompareModel";
import { asideInFavourOf } from "@/compare/draftPair";
import { commitWithJournal } from "@/outline/outlineJournal";
import type { OutlineSource } from "@/outline/outlineSource";

/**
 * What the choices on the drafts of the Synopsis do in the book, and what they say afterwards: shared by the cards of the panel and by the popup that compares two drafts of a chapter, so that
 * a draft used, a merge or a refusal is the same thing wherever the author asks for it.
 */

/** What the last action on a draft did, said once next to it. */
export type CardOutcome =
  | { kind: "kept" | "directorKept" | "combined" | "again" | "conflict" | "stale" }
  | { kind: "used" | "directorUsed"; warnings: string[] }
  | { kind: "locked"; reasons: string }
  | { kind: "failed"; message: string }
  // The universal comparison: a merge, a regeneration, the readers.
  | { kind: "merged" | "mergeStale" | "regenerated" | "readers" | "readersStale" }
  | { kind: "mergedIncomplete"; problems: string }
  | { kind: "needsAuthor"; reasons: string }
  | { kind: "mergeFailed" | "regenerateFailed" | "readersFailed"; message: string };

/** The outcomes that mean nothing was done. */
export const FAILED_OUTCOMES: ReadonlySet<CardOutcome["kind"]> = new Set(["conflict", "stale", "locked", "failed", "mergeFailed", "regenerateFailed", "readersFailed", "readersStale", "needsAuthor", "mergedIncomplete", "mergeStale"]);

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function outcomeOfError(error: unknown): CardOutcome {
  if (error instanceof BookConflictError) return { kind: "conflict" };
  if (error instanceof EditorialVersionError && error.code === "stale") return { kind: "stale" };
  return { kind: "failed", message: messageOf(error) };
}

export function mergeOutcome(result: VersionMergeResult): CardOutcome {
  switch (result.status) {
    case "completed":
      return { kind: "merged" };
    case "incomplete":
      return { kind: "mergedIncomplete", problems: result.problems.join(" ") };
    case "needs_author":
      return { kind: "needsAuthor", reasons: result.problems.join(" ") };
    case "stale":
      return { kind: "mergeStale" };
    default:
      return { kind: "mergeFailed", message: result.error ?? "" };
  }
}

export function readersOutcome(record: VersionComparisonRecord): CardOutcome {
  return record.status === "stale" ? { kind: "readersStale" } : record.status === "failed" ? { kind: "readersFailed", message: record.judgements.map((judgement) => judgement.error).filter(Boolean).join(" ") } : { kind: "readers" };
}

/** Where a draft is about, in the words of a commit message. */
export function synopsisWhere(candidate: Pick<SynopsisCandidate, "target">): string {
  return candidate.target.kind === "book" ? "the description of the book" : `chapter ${candidate.target.number ?? "?"}`;
}

/** A choice that changes the Synopsis is a ChangeSet of the book (§20.2): its record and the archive of what it replaced go with it, so that it is listed and undone. */
export async function asChangeSet(source: OutlineSource, changes: BookFileChange[], title: string, by: "author" | "director", candidates: readonly string[], reason?: string): Promise<BookFileChange[]> {
  const read = async (path: string) => (await source.readFiles([path]))[0] ?? null;
  return recordAppliedChangeSet({ read }, changes, { title, reason: reason ?? title, by, now: new Date(), draftRefs: candidates });
}

export type DraftUse = { kind: "locked"; locks: DecisionConflict[] } | { kind: "used"; warnings: string[] };

/**
 * «Use draft» (the author's): the Synopsis and the Bible kept first as a version, the entry written from the draft, the entry it replaced kept as a draft of its own (origin `previous`: the engine
 * writes it, so every way of using a draft does) and the draft applied, in one commit with its ChangeSet and its series of the journal. The drafts given in `setAside` (the ones the author chose this
 * one over) are set aside in favour of it in the same commit, those that can be; the previous version is never among them. A locked decision writes nothing and is handed back. Throws the engine's refusals (a stale draft, a deletion not approved) and `BookConflictError` when the book changed since the panel read it.
 */
export async function useDraftCommit(source: OutlineSource, view: AdoptionView, item: SynopsisDraftItem, options: { language: string; approveDelete?: boolean; setAside?: readonly SynopsisDraftItem[]; rationale?: string; now?: Date }): Promise<DraftUse> {
  const now = options.now ?? new Date();
  const adoption = await draftAdoption(item, view, { by: "author", now, language: options.language, ...(options.approveDelete ? { approveDelete: true } : {}) });
  if (adoption.locks.length) return { kind: "locked", locks: adoption.locks };
  const aside = options.setAside?.length ? asideInFavourOf(item, options.setAside, now, options.rationale ? { rationale: options.rationale } : {}) : [];
  const title = `Synopsis: ${synopsisWhere(item.candidate)} takes the draft ${item.candidate.id}`;
  await commitWithJournal(source, await asChangeSet(source, [...adoption.changes, ...aside], title, "author", [item.candidate.id]), title, { by: "author", language: options.language, ...(item.candidate.note ? { note: item.candidate.note } : {}) });
  return { kind: "used", warnings: adoption.warnings };
}
