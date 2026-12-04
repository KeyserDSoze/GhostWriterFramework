import { identicalVersions, keepCurrentChanges, setAsideChanges, versionRefKey, type BookFileChange, type VersionRef } from "narrarium-engine";
import type { RedoTarget } from "@/editorial/redoLoop";
import { activeVersion, draftVersion, disabledReason, groupKeyOf, type DisabledReason, type SynopsisDraftItem, type VersionView } from "@/compare/synopsisCompareModel";

/**
 * Two versions of one entry of the Synopsis side by side (the popup that compares the older and the newer draft of a chapter): which drafts can be compared, which two it
 * opens with, what each decision of the author is allowed to do for them and what it writes. Pure: the host commits what these return, and nothing here reads or writes the book.
 * The rules of a draft (where it stands, what using it writes, what a lock holds back) are the model of the drafts', which this one only combines.
 */

/** A version of the pair: the entry as it is in the Synopsis now, or a draft of it. */
export type PairRef = Extract<VersionRef, { kind: "current" | "candidate" }>;

export const CURRENT_REF: PairRef = { kind: "current" };

export const draftRef = (id: string): PairRef => ({ kind: "candidate", id });

export const pairRefKey = (ref: PairRef): string => versionRefKey(ref);

export const samePairRef = (left: PairRef, right: PairRef): boolean => pairRefKey(left) === pairRefKey(right);

/** Where the two versions stand: A on the left, B on the right. */
export interface PairRefs {
  a: PairRef;
  b: PairRef;
}

/** A chapter (or the description of the book) the popup compares, with the two versions it opens on. */
export interface PairChapter extends PairRefs {
  /** The group key of the drafts (`groupKeyOf`): the chapter's number, or `book`. */
  key: string;
  /** «Chapter 3 · The vault». */
  label: string;
}

const COMPARED_OPS: ReadonlySet<string> = new Set(["update", "create"]);

const newestLast = (left: SynopsisDraftItem, right: SynopsisDraftItem) => left.candidate.created_at.localeCompare(right.candidate.created_at) || left.candidate.id.localeCompare(right.candidate.id);

/** Whether a draft is one the popup compares: it proposes a text (not a deletion or a move), it is not in the Synopsis already and it was not set aside. */
export function isComparable(item: SynopsisDraftItem): boolean {
  return COMPARED_OPS.has(item.candidate.op) && item.state !== "applied" && item.state !== "discarded";
}

/** The drafts of a chapter that can be compared, the oldest first. */
export function comparableDrafts(items: readonly SynopsisDraftItem[]): SynopsisDraftItem[] {
  return items.filter(isComparable).sort(newestLast);
}

/** Whether a chapter has two drafts to compare (the group's button is offered). */
export function offersPair(items: readonly SynopsisDraftItem[]): boolean {
  return comparableDrafts(items).length >= 2;
}

/** The entry of the Synopsis the drafts are about: there is one to show beside a draft. */
function hasEntry(items: readonly SynopsisDraftItem[]): boolean {
  return items.some((item) => item.active);
}

/**
 * The two versions a chapter opens on: B the newest draft, A the draft the loop was redone from (when it can still be compared) or else the second newest; with a single draft, A is
 * the entry as it is now. `null`: there is nothing to put beside a draft.
 */
export function pairDefaults(items: readonly SynopsisDraftItem[], previousId?: string | null): PairRefs | null {
  const drafts = comparableDrafts(items);
  const newest = drafts[drafts.length - 1];
  if (!newest) return null;
  const earlier = drafts.slice(0, -1);
  const previous = previousId ? earlier.find((item) => item.candidate.id === previousId) : undefined;
  const older = previous ?? earlier[earlier.length - 1];
  if (older) return { a: draftRef(older.candidate.id), b: draftRef(newest.candidate.id) };
  return hasEntry(items) ? { a: CURRENT_REF, b: draftRef(newest.candidate.id) } : null;
}

/**
 * The two versions a redo opened for a chapter: the draft it started from and the one it made, kept as they are whatever became of them (a decision does not move the pair). Without
 * the draft it started from, the second newest, or the entry.
 */
export function jobPair(items: readonly SynopsisDraftItem[], previousId: string | null | undefined, newId: string): PairRefs {
  const known = (id: string) => items.some((item) => item.candidate.id === id);
  if (previousId && previousId !== newId && known(previousId)) return { a: draftRef(previousId), b: draftRef(newId) };
  const others = comparableDrafts(items).filter((item) => item.candidate.id !== newId);
  const older = others[others.length - 1];
  return { a: older ? draftRef(older.candidate.id) : CURRENT_REF, b: draftRef(newId) };
}

/** A version of the pair as the popup shows it. */
export interface PairSide {
  ref: PairRef;
  /** The draft; `null` for the entry as it is now. */
  item: SynopsisDraftItem | null;
  version: VersionView | null;
  /** What the Director and the readers read. */
  text: string;
}

/** A version of the pair, from the drafts of its chapter; `null` when the draft is not there (or there is no entry to show). */
export function pairSideOf(items: readonly SynopsisDraftItem[], ref: PairRef): PairSide | null {
  if (ref.kind === "current") {
    const base = items.find((item) => item.active);
    return base ? { ref, item: null, version: activeVersion(base), text: base.texts.current } : null;
  }
  const item = items.find((entry) => entry.candidate.id === ref.id);
  return item ? { ref, item, version: draftVersion(item), text: item.texts.draft } : null;
}

/** The versions a pane can show: the entry and the drafts that can be compared, but not the one the other pane shows (the pane's own is always among them). */
export function pairOptions(items: readonly SynopsisDraftItem[], shown: PairRef, other: PairRef): PairRef[] {
  const options: PairRef[] = [];
  if (hasEntry(items) && !samePairRef(other, CURRENT_REF)) options.push(CURRENT_REF);
  for (const item of comparableDrafts(items)) {
    const ref = draftRef(item.candidate.id);
    if (!samePairRef(ref, other)) options.push(ref);
  }
  if (!options.some((option) => samePairRef(option, shown)) && !samePairRef(shown, other)) options.unshift(shown);
  return options;
}

// ─── What the author may decide ─────────────────────────────────────────────

/** Why a decision is off: a reason of the cards' own, or one only a pair has. */
export type PairBlock = DisabledReason | "otherChosen" | "alreadyAside" | "mergeState" | "sameText";

export interface PairDecision {
  allowed: boolean;
  reason: PairBlock | null;
}

export interface PairDecisions {
  /** «Keep this one» on A or B: offered only when both are drafts. */
  keepA: PairDecision;
  keepB: PairDecision;
  /** «Use this one directly»: offered on a draft. */
  useA: PairDecision;
  useB: PairDecision;
  /** «Neither: keep the current entry». */
  neither: PairDecision;
  merge: PairDecision;
  readers: PairDecision;
  director: PairDecision;
}

const ok: PairDecision = { allowed: true, reason: null };
const off = (reason: PairBlock): PairDecision => ({ allowed: false, reason });

/** Whether a draft can be set aside: it is still to be chosen (or out of date), not already chosen and not already set aside. */
export function canSetAside(item: SynopsisDraftItem): boolean {
  return item.candidate.status === "proposed" || item.candidate.status === "stale";
}

function settledReason(item: SynopsisDraftItem): DisabledReason | null {
  switch (item.state) {
    case "applied":
      return "applied";
    case "discarded":
      return "discarded";
    case "identical":
      return "identical";
    default:
      return null;
  }
}

/** A draft that can be merged: it still says something (the cards offer the same ones as the other version of a merge). */
function mergeable(side: PairSide): boolean {
  return side.item === null || side.item.state === "pending" || side.item.state === "kept_current";
}

/** The draft the entry is kept against in «Neither»: the newer of the two, which must still wait for a choice; the other (older) draft is set aside when it can be. */
export function neitherPlan(a: PairSide, b: PairSide): { keep: SynopsisDraftItem | null; aside: SynopsisDraftItem[]; blocked: PairBlock | null } {
  const drafts = [a.item, b.item].filter((item): item is SynopsisDraftItem => item !== null);
  if (!drafts.length) return { keep: null, aside: [], blocked: "alreadyAside" };
  const sorted = [...drafts].sort(newestLast);
  const newer = sorted[sorted.length - 1];
  const older = sorted.length > 1 ? sorted[0] : null;
  const blocked = disabledReason(newer, "keep", true);
  if (blocked) return { keep: null, aside: [], blocked };
  return { keep: newer, aside: older && canSetAside(older) ? [older] : [], blocked: null };
}

/** What each decision of the author is allowed to do for the two versions, with the reason of each that is off. */
export function pairDecisions(a: PairSide, b: PairSide, context: { decisionsReadable: boolean }): PairDecisions {
  const bothDrafts = a.item !== null && b.item !== null;
  const use = (side: PairSide): PairDecision => {
    if (!side.item) return off("applied");
    const reason = disabledReason(side.item, "use", context.decisionsReadable);
    return reason ? off(reason) : ok;
  };
  const keep = (side: PairSide, other: PairSide): PairDecision => {
    if (!side.item || !other.item) return off("alreadyAside");
    const settled = settledReason(side.item);
    if (settled) return off(settled);
    if (other.item.candidate.status === "applied" || other.item.candidate.status === "kept_current" || other.item.candidate.status === "adopted") return off("otherChosen");
    return canSetAside(other.item) ? ok : off("alreadyAside");
  };
  const plan = neitherPlan(a, b);
  const settledPair = [a.item, b.item].map((item) => (item ? settledReason(item) : null)).find((reason) => reason === "applied" || reason === "discarded") ?? null;
  const same = identicalVersions(a.text, b.text);
  const reading: PairDecision = settledPair ? off(settledPair) : same ? off("sameText") : ok;
  return {
    keepA: bothDrafts ? keep(a, b) : off("alreadyAside"),
    keepB: bothDrafts ? keep(b, a) : off("alreadyAside"),
    useA: use(a),
    useB: use(b),
    neither: plan.keep ? ok : off(plan.blocked ?? "discarded"),
    merge: settledPair ? off(settledPair) : same ? off("sameText") : mergeable(a) && mergeable(b) ? ok : off("mergeState"),
    readers: reading,
    director: reading,
  };
}

// ─── The merged draft ───────────────────────────────────────────────────────

/** The drafts a merge of these two versions made (their parents are exactly these two), the newest first, without those set aside. */
export function mergedDraftsOf(items: readonly SynopsisDraftItem[], a: PairRef, b: PairRef): SynopsisDraftItem[] {
  const wanted = [pairRefKey(a), pairRefKey(b)].sort().join("|");
  return items
    .filter((item) => {
      if (item.provenance?.origin !== "merge" || item.state === "discarded") return false;
      const parents = item.provenance.parents.map((parent) => versionRefKey(parent.ref)).sort().join("|");
      return parents === wanted;
    })
    .sort((left, right) => newestLast(right, left));
}

/** The merged draft's own choices, given the drafts of the pair it was made from. */
export function mergedDecisions(merged: SynopsisDraftItem, others: readonly SynopsisDraftItem[], context: { decisionsReadable: boolean }): { use: PairDecision; keep: PairDecision; setAside: PairDecision } {
  const reason = disabledReason(merged, "use", context.decisionsReadable);
  const live = merged.state === "pending" || merged.state === "kept_current" || merged.state === "stale";
  return {
    use: reason ? off(reason) : ok,
    keep: !live ? off(settledReason(merged) ?? "discarded") : others.some(canSetAside) ? ok : off("alreadyAside"),
    setAside: canSetAside(merged) ? ok : off(settledReason(merged) ?? "discarded"),
  };
}

// ─── Where a chapter stands ─────────────────────────────────────────────────

export const PAIR_STATUSES = ["toDecide", "keptA", "keptB", "usedA", "usedB", "keptCurrent", "setAside", "usedMerged", "keptMerged", "mergedWaits"] as const;
export type PairStatus = (typeof PAIR_STATUSES)[number];

/** Whether the author decided for the chapter (a merged draft that waits, and a pair not yet touched, are still to decide). */
export function pairDecided(status: PairStatus): boolean {
  return status !== "toDecide" && status !== "mergedWaits";
}

/** Where the two versions of a chapter stand, from what the drafts say now (no state of its own): the book remembers each decision in the draft it was made on. */
export function pairStatus(items: readonly SynopsisDraftItem[], a: PairRef, b: PairRef): PairStatus {
  const side = (ref: PairRef) => (ref.kind === "candidate" ? items.find((item) => item.candidate.id === ref.id) ?? null : null);
  const [ia, ib] = [side(a), side(b)];
  const merged = mergedDraftsOf(items, a, b)[0] ?? null;
  const aside = (item: SynopsisDraftItem | null) => item?.state === "discarded";
  if (merged?.state === "applied") return "usedMerged";
  if (ia?.state === "applied") return "usedA";
  if (ib?.state === "applied") return "usedB";
  if (merged) {
    if (merged.state === "kept_current") return "keptCurrent";
    return [ia, ib].filter(Boolean).length && [ia, ib].every((item) => !item || aside(item)) ? "keptMerged" : "mergedWaits";
  }
  if (ia && ib) {
    if (aside(ia) && aside(ib)) return "setAside";
    if (aside(ia)) return ib.state === "kept_current" ? "keptCurrent" : "keptB";
    if (aside(ib)) return ia.state === "kept_current" ? "keptCurrent" : "keptA";
    return ia.state === "kept_current" && ib.state === "kept_current" ? "keptCurrent" : "toDecide";
  }
  const draft = ia ?? ib;
  if (!draft) return "toDecide";
  if (draft.state === "kept_current") return "keptCurrent";
  return draft.state === "discarded" ? "setAside" : "toDecide";
}

// ─── What the decisions write ───────────────────────────────────────────────

/** The reason kept with a draft set aside: in favour of the one the author preferred (the engine's words when none is given). */
interface AsideReason {
  rationale?: string;
}

/** «Keep this one»: only the other draft changes (set aside, replaced by this one); this one stays to be chosen, and the Synopsis does not change. */
export function keepOneChanges(keep: SynopsisDraftItem, other: SynopsisDraftItem, now: Date, options: AsideReason = {}): BookFileChange[] {
  return setAsideChanges(other.candidate, "superseded", "author", now, { preferred: keep.candidate.id, ...(options.rationale ? { rationale: options.rationale } : {}) });
}

/** «Neither»: the newer draft keeps the current entry (it stays, readable and usable) and the older one is set aside. */
export function neitherChanges(plan: { keep: SynopsisDraftItem | null; aside: readonly SynopsisDraftItem[] }, now: Date, options: AsideReason = {}): BookFileChange[] {
  if (!plan.keep) return [];
  return [
    ...keepCurrentChanges(plan.keep.candidate, "author", now, options.rationale),
    ...plan.aside.flatMap((item) => setAsideChanges(item.candidate, "superseded", "author", now, options.rationale ? { rationale: options.rationale } : {})),
  ];
}

/** The drafts of a pair that stay behind a draft chosen over them: set aside, in favour of it, those that can be. */
export function asideInFavourOf(chosen: SynopsisDraftItem, others: readonly SynopsisDraftItem[], now: Date, options: AsideReason = {}): BookFileChange[] {
  return others
    .filter((item) => item.candidate.id !== chosen.candidate.id && canSetAside(item))
    .flatMap((item) => setAsideChanges(item.candidate, "superseded", "author", now, { preferred: chosen.candidate.id, ...(options.rationale ? { rationale: options.rationale } : {}) }));
}

/** «Set it aside»: a draft let go, with no other preferred. */
export function setAsideOneChanges(item: SynopsisDraftItem, now: Date, options: AsideReason = {}): BookFileChange[] {
  return setAsideChanges(item.candidate, "discarded", "author", now, options.rationale ? { rationale: options.rationale } : {});
}

// ─── The loop redone ────────────────────────────────────────────────────────

/** What «Redo the loop» started: what it is redone for, the runs, and for each chapter the draft it started from (the older of the two the popup compares). */
export interface RedoJob {
  targets: readonly RedoTarget[];
  runIds: readonly string[];
  /** The draft each chapter was redone from, by the group key of the chapter. */
  previous: Readonly<Record<string, string>>;
}

export function redoTargetKey(target: RedoTarget): string {
  return target.kind === "book" ? "book" : String(target.number);
}

/** The draft a redo made for a target: a draft of that chapter whose run is one of the job's, the newest when there are several; `null` while it is still being made. */
export function readyDraftOf(items: readonly SynopsisDraftItem[], job: Pick<RedoJob, "runIds">, target: RedoTarget): SynopsisDraftItem | null {
  const key = redoTargetKey(target);
  const made = items.filter((item) => item.candidate.run !== undefined && job.runIds.includes(item.candidate.run) && groupKeyOf(item.candidate) === key && COMPARED_OPS.has(item.candidate.op)).sort(newestLast);
  return made[made.length - 1] ?? null;
}

/** What each chapter of a redo job needs: still being made, a new draft to compare, or decided. */
export interface RedoChapterState {
  key: string;
  target: RedoTarget;
  state: "waiting" | "ready" | "decided";
  /** The pair to compare, once the new draft is there. */
  pair: PairRefs | null;
  status: PairStatus | null;
}

/** The chapters of a redo job in order, read from the drafts the book has now. */
export function redoChapterStates(items: readonly SynopsisDraftItem[], job: RedoJob): RedoChapterState[] {
  return job.targets.map((target): RedoChapterState => {
    const key = redoTargetKey(target);
    const group = items.filter((item) => item.group === key);
    const made = readyDraftOf(group, job, target);
    if (!made) return { key, target, state: "waiting", pair: null, status: null };
    const pair = jobPair(group, job.previous[key], made.candidate.id);
    const status = pairStatus(group, pair.a, pair.b);
    return { key, target, state: pairDecided(status) ? "decided" : "ready", pair, status };
  });
}
