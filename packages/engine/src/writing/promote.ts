import { BIBLE_DECISIONS_FILE } from "../book/bible.js";
import { isBookConflictError, type BookFileChange, type BookStore } from "../book/store.js";
import { changeSetItemsFromChanges, createChangeSet, recordAppliedChangeSet, validateChangeSet } from "../editorial/changes/index.js";
import { EditorialVersionError } from "../editorial/versions/synopsis.js";
import { ProseCandidateChangedError, loadProseCandidate, promoteProseCandidate, type ProsePromotion } from "../editorial/versions/prose.js";
import { isItalian } from "../util/text.js";
import { promotionDerivedChanges, type WritingMaintenanceItem } from "./derived.js";

/**
 * Using a proposal from the Writing environment (B26, B27, A29, A30): the promotion of the candidate (`promoteProseCandidate`), the derived data refreshed
 * from the adopted text (`promotionDerivedChanges`), the guards of a ChangeSet (a frozen chapter, a locked decision, a file that changed) and the record of
 * the ChangeSet (listed, undoable) — all in ONE commit: a chapter is used whole or not at all. Nothing calls an AI. The same function serves the web app,
 * the personal server and the tools.
 */

/** Why a proposal was not used. */
export type WritingPromotionRefusal =
  | { kind: "not_found" }
  | { kind: "applied" }
  | { kind: "changed" }
  | { kind: "stale"; paths: string[] }
  | { kind: "frozen"; messages: string[] }
  | { kind: "blocked"; messages: string[] }
  | { kind: "invalid"; message: string }
  | { kind: "conflict"; path?: string }
  /** A proposal for the working draft would replace drafts the author has: only with her explicit word (`replaceDraft`). */
  | { kind: "draft_exists"; paths: string[] };

/** What using a proposal did. */
export type WritingPromotionResult =
  | { status: "applied" | "partially_applied"; promotion: ProsePromotion; pending: WritingMaintenanceItem[]; changes: BookFileChange[]; revision?: string }
  | { status: "refused"; refusal: WritingPromotionRefusal };

/** What to use: the candidate, all or some of its scenes, who chooses and what she saw. */
export interface WritingPromotionInput {
  candidateId: string;
  /** Some scenes only (their slots, numbers or uids); absent: the whole candidate. */
  scenes?: ReadonlyArray<number | string>;
  by: "author" | "director";
  rationale?: string;
  /** The fingerprint of the candidate as it was shown (`proseCandidateHash`). */
  expectedHash?: string;
  /** Targets compared again after they changed (path → the hash seen). */
  reviewed?: Readonly<Record<string, string>>;
  /** The author's explicit approvals a ChangeSet may need (`frozen`: write a frozen chapter). */
  approvals?: ReadonlyArray<"frozen">;
  /**
   * A proposal for the working draft (a draft from the Script) replaces drafts the author has only when she says so: the previous ones are archived in
   * `history/drafts`. Without it, `draft_exists` names them and nothing is written.
   */
  replaceDraft?: boolean;
}

function refusalOf(error: unknown): WritingPromotionRefusal | null {
  if (error instanceof ProseCandidateChangedError) return { kind: "changed" };
  if (error instanceof EditorialVersionError) {
    if (error.code === "stale") return { kind: "stale", paths: error.paths };
    if (error.code === "not_found") return { kind: "not_found" };
    if (error.code === "applied") return { kind: "applied" };
    return { kind: "invalid", message: error.message };
  }
  return null;
}

/**
 * The changes that use a proposal, checked and complete, without committing them: the promotion, the derived data, the ChangeSet's record. `refused` says
 * why it cannot be used now (nothing to write).
 */
export async function planWritingPromotion(store: BookStore, input: WritingPromotionInput, options: { now: Date; language?: string }): Promise<{ status: "ok"; promotion: ProsePromotion; changes: BookFileChange[]; pending: WritingMaintenanceItem[] } | { status: "refused"; refusal: WritingPromotionRefusal }> {
  let promotion: ProsePromotion;
  try {
    promotion = await promoteProseCandidate({ read: (path) => store.read(path), candidateId: input.candidateId, ...(input.scenes ? { scenes: input.scenes } : {}), now: options.now, by: input.by, ...(input.rationale ? { rationale: input.rationale } : {}), ...(input.expectedHash !== undefined ? { expectedHash: input.expectedHash } : {}), ...(input.reviewed ? { reviewed: input.reviewed } : {}) });
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal) return { status: "refused", refusal };
    throw error;
  }
  // The author's working draft is hers: a proposal takes its place only when she says so.
  const replaced = promotion.target === "draft" ? promotion.promoted.filter((path) => path.startsWith("drafts/")) : [];
  if (replaced.length && !input.replaceDraft) return { status: "refused", refusal: { kind: "draft_exists", paths: replaced } };
  const active = promotion.changes.filter((change) => !/^(?:editorial|history)\//.test(change.path));
  if (active.length) {
    const changeset = createChangeSet({ title: `Use the proposal ${promotion.candidate} of ${promotion.chapter}`, reason: "apply", items: changeSetItemsFromChanges(active) });
    const decisions = await store.read(BIBLE_DECISIONS_FILE);
    const blocking = (await validateChangeSet({ read: (path) => store.read(path) }, changeset, { decisionsContent: decisions?.content ?? null, approvals: (input.approvals ?? []).map((scope) => ({ by: "author" as const, at: options.now.toISOString(), scope })), language: options.language ?? "en" })).filter((validation) => validation.severity === "blocking");
    if (blocking.some((validation) => validation.code === "frozen_chapter" || validation.code === "frozen_record")) return { status: "refused", refusal: { kind: "frozen", messages: blocking.map((validation) => validation.message) } };
    if (blocking.some((validation) => validation.code === "stale")) return { status: "refused", refusal: { kind: "stale", paths: blocking.filter((validation) => validation.code === "stale").map((validation) => validation.path ?? "") } };
    if (blocking.length) return { status: "refused", refusal: { kind: "blocked", messages: blocking.map((validation) => validation.message) } };
  }
  const files = (await store.list()).map((entry) => entry.path);
  const derived = await promotionDerivedChanges({ store, files, promotion, now: options.now, by: input.by });
  const italian = isItalian(options.language);
  const loaded = await loadProseCandidate((path) => store.read(path), promotion.candidate);
  const title = loaded?.candidate.chapter.title ?? promotion.chapter;
  const what = input.scenes ? (italian ? `alcune scene di «${title}»` : `some scenes of «${title}»`) : italian ? `il capitolo «${title}»` : `the chapter «${title}»`;
  const recorded = await recordAppliedChangeSet(store, [...promotion.changes, ...derived.changes], {
    title: italian ? `Proposta usata: ${what}` : `Proposal used: ${what}`,
    reason: input.rationale?.trim() || (input.by === "director" ? (italian ? "Scelta dal Direttore su delega dell'autore." : "Chosen by the Director under the author's delegation.") : italian ? "Scelta dell'autore." : "The author's choice."),
    by: input.by,
    now: options.now,
    draftRefs: [promotion.candidate],
  });
  return { status: "ok", promotion, changes: recorded, pending: derived.pending };
}

/**
 * Uses a proposal (see the module): one commit, or nothing. A commit refused because a file changed meanwhile is a `conflict` (nothing written); any other
 * failure of the commit is thrown, with nothing written.
 */
export async function promoteWritingProposal(ports: { store: BookStore; now: () => Date; language?: string }, input: WritingPromotionInput): Promise<WritingPromotionResult> {
  const now = ports.now();
  const plan = await planWritingPromotion(ports.store, input, { now, ...(ports.language ? { language: ports.language } : {}) });
  if (plan.status === "refused") return plan;
  const italian = isItalian(ports.language);
  try {
    const result = await ports.store.commit(plan.changes, italian ? `Proposta ${plan.promotion.candidate} usata per ${plan.promotion.chapter}` : `Use the proposal ${plan.promotion.candidate} for ${plan.promotion.chapter}`);
    return { status: plan.promotion.status, promotion: plan.promotion, pending: plan.pending, changes: plan.changes, ...(result.revision ? { revision: result.revision } : {}) };
  } catch (error) {
    if (isBookConflictError(error)) return { status: "refused", refusal: { kind: "conflict", ...(error.path ? { path: error.path } : {}) } };
    throw error;
  }
}
