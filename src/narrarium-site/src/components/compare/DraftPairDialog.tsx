import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, GitCompare, Loader2, Undo2, Check, X } from "lucide-react";
import { decisionConflictText, loadVersionComparisons, sameVersionRef, type VersionComparisonRecord, type VersionUnit } from "narrarium-engine";
import "@/i18n/compare";
import "@/i18n/versionActions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FileDiff } from "@/components/diff/DiffView";
import { DirectorRecommendation, type DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import { DraftPairPane, pairBlockText, usePairOptionLabel } from "@/components/compare/DraftPairPane";
import { DraftStateBadge, cardOutcomeText } from "@/components/compare/SynopsisDraftCard";
import { VersionActionBar, type VersionActionId, type VersionMergeAsk } from "@/components/compare/VersionActionBar";
import { VersionProvenancePanel, VersionReadersPanel } from "@/components/compare/VersionInsights";
import { VersionBody, useDesignLabel, useOriginWords, useValueText } from "@/components/compare/VersionColumns";
import { formatDateTime } from "@/autopilot/format";
import {
  asideInFavourOf,
  canSetAside,
  draftRef,
  mergedDecisions,
  mergedDraftsOf,
  neitherChanges,
  neitherPlan,
  pairDecided,
  pairDecisions,
  pairOptions,
  pairRefKey,
  pairSideOf,
  pairStatus,
  keepOneChanges,
  setAsideOneChanges,
  type PairBlock,
  type PairChapter,
  type PairDecision,
  type PairRef,
  type PairRefs,
  type PairSide,
} from "@/compare/draftPair";
import { FAILED_OUTCOMES, mergeOutcome, outcomeOfError, readersOutcome, synopsisWhere, useDraftCommit, type CardOutcome } from "@/compare/synopsisActions";
import { unvalidatedMerge, versionDifferences, draftVersion, type FieldDifference, type SynopsisDraftItem, type SynopsisDraftsView } from "@/compare/synopsisCompareModel";
import { askDirectorAboutVersions, runVersionMerge, runVersionReaders, type VersionActionsHost } from "@/compare/versionActions";
import { useSettingsStore } from "@/store/settingsStore";
import type { OutlineSource } from "@/outline/outlineSource";

/** What the popup did, said once next to the decision: the panel's outcomes, and what only a pair has. */
type PairOutcome =
  | CardOutcome
  | { kind: "keptOne"; side: "a" | "b" }
  | { kind: "keptMerged" | "neither" | "asideMerged" | "nothing" }
  | { kind: "usedAside"; warnings: string[] };

const DECIDING: ReadonlySet<PairOutcome["kind"]> = new Set(["keptOne", "keptMerged", "neither", "usedAside", "used"]);

export interface DraftPairDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: OutlineSource;
  /** The universal comparison's host (merge, readers, the Director): absent, those are off. */
  host: VersionActionsHost | null;
  language: string;
  /** The drafts as the panel read them last; the panel reads them again after each thing written here, and gives the new reading back (`reload`). */
  view: SynopsisDraftsView;
  /** The chapters to compare, each with the two versions it opens on (the first time it is shown; after that the author's own choice of what each pane shows stands). */
  chapters: readonly PairChapter[];
  /** The chapter shown first (its key). */
  start: string;
  reload: () => Promise<SynopsisDraftsView | null>;
  /** Something was written: the other parts of the page read the book again. */
  onChanged?: () => void;
}

function unitOf(key: string): VersionUnit {
  return key === "book" ? { level: "design", target: "book" } : { level: "design", target: "entry", number: Number(key) };
}

const itemsOf = (view: SynopsisDraftsView, key: string): SynopsisDraftItem[] => view.groups.find((group) => group.key === key)?.items ?? [];

function PairDiff({ a, b }: { a: PairSide; b: PairSide }) {
  const { t } = useTranslation();
  const designLabel = useDesignLabel();
  const valueText = useValueText();
  const differences = versionDifferences(a.version, b.version);
  const changed = differences.filter((difference) => !difference.same);
  const same = differences.filter((difference) => difference.same);
  const labelOf = (difference: FieldDifference) =>
    difference.kind === "title" ? t("compare.version.title") : difference.kind === "body" ? t("compare.version.text") : difference.kind === "ghostwriter" ? t("compare.version.ghostwriter") : designLabel(difference.key);
  return (
    <div data-pair-diff="" className="min-w-0 space-y-3 rounded-lg border border-layer p-3">
      <p className="text-sm font-semibold">{t("compare.pair.diff.title")}</p>
      <p className="text-xs text-muted-foreground">{t("compare.pair.diff.legend")}</p>
      {changed.length === 0 && <p className="text-sm">{t("compare.diff.same")}</p>}
      {changed.map((difference) => (
        <div key={difference.key} data-diff-field={difference.key} className="min-w-0 space-y-1">
          <p className="text-xs font-semibold">{labelOf(difference)}</p>
          <FileDiff previous={valueText(difference.before)} next={valueText(difference.after)} className="max-h-80" />
        </div>
      ))}
      {same.length > 0 && <p className="break-words text-xs text-muted-foreground">{t("compare.diff.unchanged", { fields: same.map(labelOf).join(", ") })}</p>}
    </div>
  );
}

/**
 * The result of a redo, or any two drafts of a chapter, in a window: the older draft (A) and the newer (B) side by side — each with who made it, where it stands and what it says —,
 * a list on each side to show another draft or the entry as it is, the differences between them, and the author's decisions: keep one (the other is set aside), use one directly (the
 * Synopsis takes it, the previous Synopsis kept as a version), keep the current entry, have the Director merge them into a third draft (never applied by itself), ask the readers or
 * let the Director choose (only a recommendation). Nothing is written before a click; each decision writes only what it says and is refused in words when the book changed since it was read;
 * what was decided is read back from the drafts, so closing the window loses nothing. With several chapters it steps through them and moves to the next that still waits.
 */
export default function DraftPairDialog({ open, onOpenChange, source, host, language, view, chapters, start, reload, onChanged }: DraftPairDialogProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const settings = useSettingsStore((state) => state.settings);
  const optionLabel = usePairOptionLabel();
  const origin = useOriginWords();
  const [key, setKey] = useState(start);
  const [panes, setPanes] = useState<Record<string, PairRefs>>({});
  const [showDiff, setShowDiff] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [versionBusy, setVersionBusy] = useState<VersionActionId | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<PairOutcome | null>(null);
  const [notice, setNotice] = useState("");
  // The draft a use waits for a confirmation of (a merged draft the Director did not validate).
  const [confirming, setConfirming] = useState<string | null>(null);
  const [readers, setReaders] = useState<Record<string, VersionComparisonRecord>>({});
  const [directors, setDirectors] = useState<Record<string, DirectorPanelState>>({});
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  const confirmRef = useRef<HTMLParagraphElement | null>(null);
  const mergedRef = useRef<HTMLHeadingElement | null>(null);
  const focusMerged = useRef(false);
  const moved = useRef(false);
  // Set at once by the action that starts, where the state of `busy` is only seen by the next render: a second click in the same moment starts nothing.
  const running = useRef(false);

  const chapter = chapters.find((entry) => entry.key === key) ?? chapters[0];
  const items = chapter ? itemsOf(view, chapter.key) : [];
  const pairOf = (entry: PairChapter): PairRefs => panes[entry.key] ?? { a: entry.a, b: entry.b };
  const refs = chapter ? pairOf(chapter) : null;
  const sideA = refs ? pairSideOf(items, refs.a) : null;
  const sideB = refs ? pairSideOf(items, refs.b) : null;
  const decisions = sideA && sideB ? pairDecisions(sideA, sideB, { decisionsReadable: view.decisions.readable }) : null;
  const merged = refs ? mergedDraftsOf(items, refs.a, refs.b) : [];
  const mergedItem = merged[0] ?? null;
  const mergedChoices = mergedItem ? mergedDecisions(mergedItem, [sideA?.item, sideB?.item].filter((item): item is SynopsisDraftItem => Boolean(item)), { decisionsReadable: view.decisions.readable }) : null;
  const status = refs ? pairStatus(items, refs.a, refs.b) : "toDecide";
  const pairKey = chapter && refs ? `${chapter.key}|${pairRefKey(refs.a)}|${pairRefKey(refs.b)}` : "";
  const position = chapter ? chapters.indexOf(chapter) : 0;
  const lockTextOf = (item: SynopsisDraftItem | null | undefined) => (item ? item.locks.map((conflict) => decisionConflictText(conflict, i18n.language)).join(" ") : "");
  const sideName = (side: "a" | "b") => t(side === "a" ? "compare.pair.sides.a" : "compare.pair.sides.b");
  const statusWords = (entry: PairChapter) => {
    const pair = pairOf(entry);
    return t(`compare.pair.status.${pairStatus(itemsOf(view, entry.key), pair.a, pair.b)}`);
  };

  // What the readers said of these two versions is kept in the book: shown again when the same two are on screen.
  const store = host?.store;
  useEffect(() => {
    if (!store || !refs || !pairKey) return;
    let live = true;
    void loadVersionComparisons(store, { unit: unitOf(chapter!.key), refs: [refs.a, refs.b] }).then((records) => {
      const latest = records.find((record) => record.judge === "readers" && record.level === "design" && sameVersionRef(record.a.ref, refs.a) && sameVersionRef(record.b.ref, refs.b));
      if (live && latest) setReaders((previous) => (previous[pairKey] ? previous : { ...previous, [pairKey]: latest }));
    }).catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairKey, store]);

  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (moved.current) {
      moved.current = false;
      headingRef.current?.focus();
    }
  }, [key]);
  useEffect(() => {
    if (mergedItem && focusMerged.current) {
      focusMerged.current = false;
      mergedRef.current?.focus();
    }
  }, [mergedItem?.candidate.id]);

  const go = (next: string) => {
    if (busy || next === key) return;
    moved.current = true;
    setOutcome(null);
    setNotice("");
    setConfirming(null);
    setKey(next);
  };

  const choosePane = (side: "a" | "b", ref: PairRef) => {
    if (!chapter || !refs) return;
    setPanes((previous) => ({ ...previous, [chapter.key]: { ...refs, [side]: ref } }));
    setOutcome(null);
    setConfirming(null);
  };

  /** One action at a time: it says what it is doing, nothing else is written meanwhile, the panel reads the book again afterwards and the window shows what the book says. */
  const act = async (name: string, work: () => Promise<PairOutcome>, options: { writes: "success" | "always" | "never"; version?: VersionActionId }) => {
    if (running.current || !chapter) return;
    running.current = true;
    setBusy(name);
    if (options.version) setVersionBusy(options.version);
    setOutcome(null);
    setNotice("");
    setConfirming(null);
    let result: PairOutcome;
    try {
      result = await work();
    } catch (error) {
      result = outcomeOfError(error);
    }
    setProgress(null);
    setVersionBusy(null);
    const failed = FAILED_OUTCOMES.has(result.kind as CardOutcome["kind"]);
    const fresh = await reload();
    if (options.writes === "always" || (options.writes === "success" && !failed)) onChanged?.();
    if (!failed && DECIDING.has(result.kind) && fresh) {
      const next = nextUndecided(fresh, chapter.key);
      if (next) {
        // The decision is committed and read back first. Navigation is queued so focus/scroll cannot race the render that removed the old card.
        setNotice(`${outcomeText(result)} ${t("compare.pair.step.moved", { from: chapter.label, to: next.label })}`);
        window.setTimeout(() => {
          moved.current = true;
          setKey(next.key);
          running.current = false;
          setBusy(null);
        }, 0);
        return;
      }
    }
    setOutcome(result);
    running.current = false;
    setBusy(null);
  };

  /** The next chapter after this one (then from the first) that still waits for a decision, read from the drafts as the book says them now. */
  const nextUndecided = (current: SynopsisDraftsView, from: string): PairChapter | null => {
    const index = chapters.findIndex((entry) => entry.key === from);
    const ordered = [...chapters.slice(index + 1), ...chapters.slice(0, Math.max(index, 0))];
    return ordered.find((entry) => {
      const pair = pairOf(entry);
      const entryItems = itemsOf(current, entry.key);
      return !pairDecided(pairStatus(entryItems, pair.a, pair.b));
    }) ?? null;
  };

  const rationale = (preferred: string) => t("compare.pair.outcome.inFavour", { draft: preferred });
  const now = () => new Date();

  const keepOne = (side: "a" | "b") => {
    const keep = side === "a" ? sideA?.item : sideB?.item;
    const other = side === "a" ? sideB?.item : sideA?.item;
    if (!keep || !other) return;
    void act(`keep-${side}`, async () => {
      await source.commit(keepOneChanges(keep, other, now(), { rationale: rationale(keep.candidate.id) }), `Synopsis: ${synopsisWhere(keep.candidate)}: the draft ${keep.candidate.id} is kept, ${other.candidate.id} is set aside`);
      return { kind: "keptOne", side };
    }, { writes: "success" });
  };

  /** The other drafts of the pair: those the author chose this one over. */
  const others = (except: SynopsisDraftItem) => [sideA?.item, sideB?.item].filter((item): item is SynopsisDraftItem => Boolean(item) && item !== except);
  const itemOf = (ref: PairRef): SynopsisDraftItem | null => (ref.kind === "candidate" ? items.find((item) => item.candidate.id === ref.id) ?? null : null);

  /** The card's use, then the other drafts of the pair set aside in favour of it in the same commit, those that can be. */
  const useItem = (item: SynopsisDraftItem) => {
    const setAside = others(item);
    void act(`use-${pairRefKey(draftRef(item.candidate.id))}`, async () => {
      const used = await useDraftCommit(source, view, item, { language, setAside, rationale: rationale(item.candidate.id) });
      if (used.kind === "locked") return { kind: "locked", reasons: used.locks.map((conflict) => decisionConflictText(conflict, i18n.language)).join(" ") };
      return setAside.some(canSetAside) ? { kind: "usedAside", warnings: used.warnings } : { kind: "used", warnings: used.warnings };
    }, { writes: "success" });
  };
  const askUse = (ref: PairRef) => {
    const item = itemOf(ref);
    if (!item) return;
    if (unvalidatedMerge(item)) setConfirming(item.candidate.id);
    else useItem(item);
  };
  const confirmUse = () => {
    const item = items.find((entry) => entry.candidate.id === confirming);
    setConfirming(null);
    if (item) useItem(item);
  };

  const neither = () => {
    if (!sideA || !sideB) return;
    const plan = neitherPlan(sideA, sideB);
    if (!plan.keep) return;
    void act("neither", async () => {
      await source.commit(neitherChanges(plan, now(), { rationale: t("compare.pair.outcome.neitherReason") }), `Synopsis: ${synopsisWhere(plan.keep!.candidate)}: the current entry is kept against the draft ${plan.keep!.candidate.id}`);
      return { kind: "neither" };
    }, { writes: "success" });
  };

  const keepMerged = () => {
    const keep = mergedItem;
    if (!keep) return;
    void act("keep-merged", async () => {
      const changes = asideInFavourOf(keep, others(keep), now(), { rationale: rationale(keep.candidate.id) });
      if (!changes.length) return { kind: "nothing" };
      await source.commit(changes, `Synopsis: ${synopsisWhere(keep.candidate)}: the merged draft ${keep.candidate.id} is kept, the two it came from are set aside`);
      return { kind: "keptMerged" };
    }, { writes: "success" });
  };

  const setAsideMerged = () => {
    const item = mergedItem;
    if (!item) return;
    void act("aside-merged", async () => {
      await source.commit(setAsideOneChanges(item, now()), `Synopsis: ${synopsisWhere(item.candidate)}: the merged draft ${item.candidate.id} is set aside`);
      return { kind: "asideMerged" };
    }, { writes: "success" });
  };

  // ─── The universal comparison: merge, readers, the Director ───────────────

  const stepText = (event: { step: string; part?: string }) => (event.step === "materialize" && event.part ? t("versionActions.progress.materializePart", { part: event.part }) : t(`versionActions.progress.${event.step}`));

  const merge = (ask: VersionMergeAsk) => {
    if (!host || !refs || !chapter) return;
    const unit = unitOf(chapter.key);
    void act("merge", async () => {
      const result = await runVersionMerge(host, { unit, a: refs.a, b: refs.b, prompt: ask.prompt, mode: ask.mode, brainstormer: ask.brainstormer, by: "author" }, (event) => {
        if (event.status === "started") setProgress(stepText(event));
      });
      if (result.candidate) focusMerged.current = true;
      return mergeOutcome(result);
    }, { writes: "always", version: "merge" });
  };

  const askReaders = () => {
    if (!host || !refs || !chapter) return;
    const unit = unitOf(chapter.key);
    const keyNow = pairKey;
    void act("readers", async () => {
      const record = await runVersionReaders(host, { unit, a: refs.a, b: refs.b, by: "author" }, (event) => {
        if (event.status === "started") setProgress(t("versionActions.progress.readers", { index: event.index + 1, total: event.total }));
      });
      setReaders((previous) => ({ ...previous, [keyNow]: record }));
      return readersOutcome(record);
    }, { writes: "never", version: "readers" });
  };

  const askDirector = async () => {
    if (!host || !refs || !chapter || running.current) return;
    running.current = true;
    const keyNow = pairKey;
    setBusy("director");
    setVersionBusy("director");
    setOutcome(null);
    setNotice("");
    setDirectors((previous) => ({ ...previous, [keyNow]: { status: "asking" } }));
    try {
      const { answer } = await askDirectorAboutVersions(host, { settings, unit: unitOf(chapter.key), a: refs.a, b: refs.b });
      setDirectors((previous) => ({ ...previous, [keyNow]: answer }));
    } catch (error) {
      setDirectors((previous) => ({ ...previous, [keyNow]: { status: "failed", message: error instanceof Error ? error.message : String(error), timeout: false } }));
    } finally {
      setVersionBusy(null);
      running.current = false;
      setBusy(null);
    }
  };

  /** What the Director's choice would be as a decision: its A (the `current` of its answer) or its B (the `draft`); the entry kept, a draft kept over the other, or a draft used when the other is the entry. */
  const directorPlan = (choice: "current" | "draft"): { kind: "neither" } | { kind: "keep" | "use"; side: "a" | "b"; decision: PairDecision } | null => {
    if (!decisions || !sideA || !sideB) return null;
    const side = choice === "current" ? "a" : "b";
    const chosen = side === "a" ? sideA : sideB;
    if (!chosen.item) return { kind: "neither" };
    const other = side === "a" ? sideB : sideA;
    if (!other.item) return { kind: "use", side, decision: side === "a" ? decisions.useA : decisions.useB };
    return { kind: "keep", side, decision: side === "a" ? decisions.keepA : decisions.keepB };
  };
  const directorState = pairKey ? directors[pairKey] ?? null : null;
  const directorChoice = directorState?.status === "ready" && directorState.choice.choice !== "needs_author" ? directorState.choice.choice : null;
  const plan = directorChoice ? directorPlan(directorChoice) : null;
  const directorDecision: PairDecision | null = plan ? (plan.kind === "neither" ? decisions?.neither ?? null : plan.decision) : null;
  const applyDirector = () => {
    if (!plan || !directorDecision?.allowed) return;
    if (plan.kind === "neither") neither();
    else if (plan.kind === "keep") keepOne(plan.side);
    else askUse(plan.side === "a" ? refs!.a : refs!.b);
  };

  const reasonOf = (decision: PairDecision | undefined): string | null => (decision && !decision.allowed && decision.reason ? pairBlockText(t, decision.reason, lockTextOf(sideA?.item) || lockTextOf(sideB?.item)) : null);

  const outcomeText = (value: PairOutcome): string => {
    switch (value.kind) {
      case "keptOne":
        return t("compare.pair.outcome.keptOne", { side: sideName(value.side) });
      case "keptMerged":
        return t("compare.pair.outcome.keptMerged");
      case "neither":
        return t("compare.pair.outcome.neither");
      case "asideMerged":
        return t("compare.pair.outcome.setAside");
      case "nothing":
        return t("compare.pair.outcome.none");
      case "usedAside":
        return [t("compare.pair.outcome.usedAside"), ...value.warnings].join(" ");
      default:
        return cardOutcomeText(value, t);
    }
  };

  if (!chapter || !refs) return null;
  const optionsOf = (side: "a" | "b") => {
    const shown = side === "a" ? refs.a : refs.b;
    const other = side === "a" ? refs.b : refs.a;
    return pairOptions(items, shown, other).flatMap((ref) => {
      const option = pairSideOf(items, ref);
      return option ? [{ ref, label: optionLabel(option) }] : [];
    });
  };
  const bothDrafts = Boolean(sideA?.item && sideB?.item);
  const lockA = lockTextOf(sideA?.item);
  const lockB = lockTextOf(sideB?.item);
  const neitherDecision = decisions?.neither;
  const failure = outcome !== null && FAILED_OUTCOMES.has(outcome.kind as CardOutcome["kind"]);
  const working = (name: string) => busy === name;
  const confirmItem = confirming ? items.find((item) => item.candidate.id === confirming) ?? null : null;
  const barState = (decision: PairDecision | undefined) => ({ disabled: decision ? (decision.allowed ? false : reasonOf(decision) ?? true) : true });
  const directorWords = {
    current: t("compare.pair.director.choiceA"),
    draft: t("compare.pair.director.choiceB"),
    ofCurrent: t("compare.pair.director.ofA"),
    ofDraft: t("compare.pair.director.ofB"),
    fromCurrent: t("compare.pair.director.fromA"),
    fromDraft: t("compare.pair.director.fromB"),
    apply: t(plan?.kind === "use" ? "compare.pair.director.applyUse" : "compare.pair.director.apply"),
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-pair-dialog="" className="max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-6xl overflow-y-auto p-4 sm:max-h-[calc(100dvh-2rem)] sm:p-6">
        <DialogHeader>
          <DialogTitle>{t("compare.pair.title", { what: chapter.label })}</DialogTitle>
          <DialogDescription>{t("compare.pair.description")}</DialogDescription>
        </DialogHeader>

        {chapters.length > 1 && (
          <nav aria-label={t("compare.pair.step.label")} data-pair-steps="" className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" data-pair-step="previous" className="h-auto min-h-11 whitespace-normal text-left sm:min-h-9" disabled={busy !== null || position === 0} onClick={() => go(chapters[position - 1].key)}>
                <ChevronLeft aria-hidden="true" />{t("compare.pair.step.previous")}
              </Button>
              <p data-pair-position="" className="text-sm font-medium">{t("compare.pair.step.position", { index: position + 1, total: chapters.length })}</p>
              <Button type="button" size="sm" variant="outline" data-pair-step="next" className="h-auto min-h-11 whitespace-normal text-left sm:min-h-9" disabled={busy !== null || position === chapters.length - 1} onClick={() => go(chapters[position + 1].key)}>
                {t("compare.pair.step.next")}<ChevronRight aria-hidden="true" />
              </Button>
            </div>
            <ol className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap">
              {chapters.map((entry) => {
                const here = entry.key === chapter.key;
                return (
                  <li key={entry.key} data-pair-chapter={entry.key} className="min-w-0">
                    <button
                      type="button"
                      aria-current={here ? "step" : undefined}
                      disabled={busy !== null}
                      onClick={() => go(entry.key)}
                      className={`flex min-h-11 w-full min-w-0 flex-col items-start justify-center rounded-lg border px-3 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:min-h-10 sm:w-auto ${here ? "border-primary bg-primary/5 font-medium" : "border-layer"}`}
                    >
                      <span className="break-words">{entry.label}</span>
                      <span data-pair-chapter-status="" className="break-words text-xs text-muted-foreground"><span className="sr-only">: </span>{statusWords(entry)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}

        {notice && <p role="status" data-pair-notice="" className="break-words rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm font-medium">{notice}</p>}

        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 ref={headingRef} tabIndex={-1} data-pair-heading="" className="break-words rounded text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{chapter.label}</h3>
            <span data-pair-status={status} className="rounded-full border border-layer px-2 py-0.5 text-xs font-medium">{t(`compare.pair.status.${status}`)}</span>
          </div>

          <div data-pair-panes="" className="grid gap-3 md:grid-cols-2">
            <DraftPairPane side="a" value={refs.a} options={optionsOf("a")} onSelect={(ref) => choosePane("a", ref)} version={sideA} keep={bothDrafts && decisions ? decisions.keepA : null} use={sideA?.item && decisions ? decisions.useA : null} lockText={lockA} busy={busy !== null} working={working("keep-a") ? "keep" : working(`use-${pairRefKey(refs.a)}`) ? "use" : null} onKeep={() => keepOne("a")} onUse={() => askUse(refs.a)} />
            <DraftPairPane side="b" value={refs.b} options={optionsOf("b")} onSelect={(ref) => choosePane("b", ref)} version={sideB} keep={bothDrafts && decisions ? decisions.keepB : null} use={sideB?.item && decisions ? decisions.useB : null} lockText={lockB} busy={busy !== null} working={working("keep-b") ? "keep" : working(`use-${pairRefKey(refs.b)}`) ? "use" : null} onKeep={() => keepOne("b")} onUse={() => askUse(refs.b)} />
          </div>

          {confirming && confirmItem && (
            <div data-pair-confirm="" role="group" aria-labelledby={`${id}-confirm`} className="space-y-2 rounded-lg border border-destructive/40 p-3">
              <p id={`${id}-confirm`} ref={confirmRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("versionActions.confirm.invalidMerge")}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="destructive" data-pair-confirm-button="" className="h-auto min-h-11 whitespace-normal text-left sm:min-h-9" disabled={busy !== null} onClick={confirmUse}>{t("versionActions.confirm.button")}</Button>
                <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 whitespace-normal text-left sm:min-h-9" onClick={() => setConfirming(null)}>{t("compare.confirm.cancel")}</Button>
              </div>
            </div>
          )}

          {showDiff && sideA && sideB && <PairDiff a={sideA} b={sideB} />}

          {sideA && sideB && decisions && (
            <div data-pair-decisions="" role="group" aria-label={t("compare.pair.decide.label", { what: chapter.label })} className="min-w-0 space-y-2">
              <p className="max-w-3xl text-xs text-muted-foreground">{t("compare.pair.decide.hint")}</p>
              <VersionActionBar
                label={chapter.label}
                level="design"
                actionAttribute="data-pair-action"
                labels={{ director: t("compare.pair.decide.director"), readers: t("compare.pair.decide.readers"), merge: t("compare.pair.decide.merge") }}
                actions={{
                  keep: { hidden: true },
                  use: { hidden: true },
                  regenerate: { hidden: true },
                  director: host ? barState(decisions.director) : { disabled: true },
                  readers: host ? barState(decisions.readers) : { disabled: true },
                  merge: host ? barState(decisions.merge) : { disabled: true },
                }}
                busy={versionBusy}
                disabled={busy !== null}
                mergeWith={[{ ref: refs.a, label: t("compare.pair.sides.a") }]}
                mergeMode="creative"
                brainstormer
                onKeep={() => undefined}
                onUse={() => undefined}
                onRegenerate={() => undefined}
                onDirector={() => void askDirector()}
                onReaders={askReaders}
                onMerge={merge}
              >
                <Button type="button" size="sm" variant="outline" data-pair-action="neither" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy !== null || !neitherDecision?.allowed} aria-describedby={neitherDecision?.reason ? `${id}-neither` : undefined} onClick={neither}>
                  {working("neither") ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <X aria-hidden="true" />}{t("compare.pair.decide.neither")}
                </Button>
                <Button type="button" size="sm" variant="ghost" data-pair-action="diff" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" aria-expanded={showDiff} onClick={() => setShowDiff((shownNow) => !shownNow)}>
                  <GitCompare aria-hidden="true" />{t(showDiff ? "compare.actions.hideDiff" : "compare.actions.diff")}
                </Button>
              </VersionActionBar>
              {neitherDecision?.reason && <p id={`${id}-neither`} data-pair-reason={`neither-${neitherDecision.reason}`} className="break-words text-xs text-muted-foreground">{pairBlockText(t, neitherDecision.reason, lockA || lockB)}</p>}
            </div>
          )}

          {progress && <p role="status" data-pair-progress="" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{progress}</p>}
          {outcome && <p ref={outcomeRef} tabIndex={-1} role="status" data-pair-outcome={outcome.kind} className={`break-words rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${failure ? "text-destructive" : ""}`}>{outcomeText(outcome)}</p>}

          {directorState && (
            <DirectorRecommendation
              state={directorState}
              applying={busy !== null}
              blocked={directorDecision && !directorDecision.allowed ? reasonOf(directorDecision) : null}
              words={directorWords}
              onApply={applyDirector}
              onRetry={() => void askDirector()}
              onClose={() => setDirectors((previous) => { const next = { ...previous }; delete next[pairKey]; return next; })}
              onDecideAnyway={() => merge({ a: refs.a, prompt: "", mode: "creative", brainstormer: false })}
              onGoNext={(() => {
                const next = nextUndecided(view, chapter.key);
                return next ? () => go(next.key) : undefined;
              })()}
            />
          )}
          {readers[pairKey] && <VersionReadersPanel record={readers[pairKey]} />}

          {mergedItem && mergedChoices && (
            <section data-pair-merged={mergedItem.candidate.id} aria-labelledby={`${id}-merged`} className="min-w-0 space-y-3 rounded-lg border-l-4 border-primary/60 bg-primary/5 p-3">
              <h3 id={`${id}-merged`} ref={mergedRef} tabIndex={-1} className="rounded text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("compare.pair.merged.title")}</h3>
              <p className="max-w-3xl text-sm text-muted-foreground">{t("compare.pair.merged.intro")}</p>
              <p className="flex flex-wrap items-center gap-1.5">
                <DraftStateBadge shown={mergedItem.shown} attribute="data-pair-badge" />
                <span className="break-words text-xs text-muted-foreground">{t("compare.meta.origin", { origin: origin(mergedItem.candidate.origin) })} · {t("compare.meta.created", { date: formatDateTime(mergedItem.candidate.created_at) })}</span>
              </p>
              <VersionBody version={draftVersion(mergedItem)} empty={t("compare.version.emptyText")} />
              {mergedItem.provenance && <VersionProvenancePanel provenance={mergedItem.provenance} changed={mergedItem.inputsChanged} />}
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <Button type="button" size="sm" data-pair-action="use-merged" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy !== null || !mergedChoices.use.allowed} onClick={() => askUse({ kind: "candidate", id: mergedItem.candidate.id })}>
                  {working(`use-${pairRefKey({ kind: "candidate", id: mergedItem.candidate.id })}`) ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Check aria-hidden="true" />}{t("compare.pair.merged.use")}
                </Button>
                <Button type="button" size="sm" variant="outline" data-pair-action="keep-merged" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy !== null || !mergedChoices.keep.allowed} onClick={keepMerged}>
                  {working("keep-merged") ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}{t("compare.pair.merged.keep")}
                </Button>
                <Button type="button" size="sm" variant="ghost" data-pair-action="aside-merged" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy !== null || !mergedChoices.setAside.allowed} onClick={setAsideMerged}>
                  {working("aside-merged") && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}{t("compare.pair.merged.setAside")}
                </Button>
              </div>
              {([mergedChoices.use.reason, mergedChoices.keep.reason, mergedChoices.setAside.reason].filter((reason, index, all): reason is PairBlock => Boolean(reason) && all.indexOf(reason) === index)).map((reason) => (
                <p key={reason} data-pair-reason={`merged-${reason}`} className="break-words text-xs text-muted-foreground">{pairBlockText(t, reason, lockTextOf(mergedItem))}</p>
              ))}
              {merged.length > 1 && <p className="text-xs text-muted-foreground">{t("compare.pair.merged.more", { count: merged.length - 1 })}</p>}
            </section>
          )}
        </div>

        <div className="flex justify-end">
          <Button type="button" variant="outline" size="sm" data-pair-close="" className="h-auto min-h-11 w-full whitespace-normal sm:min-h-9 sm:w-auto" onClick={() => onOpenChange(false)}>{t("compare.pair.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
