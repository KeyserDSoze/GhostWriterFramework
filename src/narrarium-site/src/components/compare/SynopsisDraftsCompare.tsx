import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitCompareArrows, Loader2, RefreshCw, Repeat, X } from "lucide-react";
import { BookConflictError, EditorialVersionError, decisionConflictText, loadVersionComparisons, recordAppliedChangeSet, reexaminedMergeProvenance, sameVersionRef, type BookFileChange, type DecisionConflict, type PendingVersionOperation, type VersionComparisonRecord, type VersionMergeResult, type VersionMergeStep } from "narrarium-engine";
import "@/i18n/compare";
import "@/i18n/versionActions";
import { Button } from "@/components/ui/button";
import { SynopsisBulkBar, type BulkResult } from "@/components/compare/SynopsisBulkBar";
import { SynopsisDraftCard, type CardOutcome } from "@/components/compare/SynopsisDraftCard";
import type { DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import type { VersionActionId, VersionMergeAsk, VersionMergeOption } from "@/components/compare/VersionActionBar";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import { lastLoopOf, redoTargetOf, type LastLoop, type RedoTarget } from "@/editorial/redoLoop";
import { formatDateTime } from "@/autopilot/format";
import { askDirectorVersionChoice, type DirectorAsk } from "@/compare/directorChoice";
import { versionUnitInstructions } from "@/narrarium/unitInstructions";
import { continueOperation, keepDirectorChoice, loadPendingOperations, mergedInputsChanged, runVersionMerge, runVersionReaders, runVersionRegeneration, type VersionActionsHost } from "@/compare/versionActions";
import {
  SYNOPSIS_FILTERS,
  combinedChange,
  compareAgainChanges,
  draftAdoption,
  filterCounts,
  keepChanges,
  loadSynopsisDrafts,
  planBulk,
  versionUnitOf,
  visibleGroups,
  type BulkAction,
  type BulkPlan,
  type CombinedVersion,
  type SynopsisDraftItem,
  type SynopsisDraftsView,
  type SynopsisFilter,
} from "@/compare/synopsisCompareModel";
import { commitWithJournal } from "@/outline/outlineJournal";
import type { OutlineSource } from "@/outline/outlineSource";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";

const RedoLoopHost = lazy(() => import("@/components/compare/RedoLoopHost"));

export interface SynopsisDraftsCompareProps {
  book: BookEntry;
  /** The working branch of the book (the source already reads it: kept for the hosts that pass it). */
  branch: string;
  /** Where the Synopsis is read and written (`browserOutlineSource` in the app). */
  source: OutlineSource | null;
  /** Changes when the page reads the book again. */
  refreshKey?: string;
  /** The language of the book: the journal of the Synopsis, the Director's rationale and the engine's messages are in it. */
  language?: string;
  /** Something was written: the other parts of the page read the book again. */
  onChanged?: () => void;
  /** Where the versions of the Synopsis are (the Studio's history); default: the Studio of the book. */
  versionsHref?: string;
  /** The id of the section, for the links to it (`PendingDraftsSummary`). */
  id?: string;
  /** The written chapters of the book, for the launcher «Redo the loop» opens (what it estimates); default: none. */
  written?: readonly EditorialWrittenChapter[];
}

const FILTER = { all: "compare.filter.all", toChoose: "compare.filter.toChoose", adopted: "compare.filter.adopted", kept: "compare.filter.kept", stale: "compare.filter.stale" } as const;
const DIRECTOR_CHOICE = { current: "compare.director.choice.current", draft: "compare.director.choice.draft", needs_author: "compare.director.choice.needs_author" } as const;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function outcomeOfError(error: unknown): CardOutcome {
  if (error instanceof BookConflictError) return { kind: "conflict" };
  if (error instanceof EditorialVersionError && error.code === "stale") return { kind: "stale" };
  return { kind: "failed", message: messageOf(error) };
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

/**
 * The drafts of the Synopsis (what an editorial run, the autopilot, Brainstorming or the author proposed, never applied on its own), each next to the entry
 * it would replace: the active one on the left, the draft on the right (one above the other on a phone). For each, the author keeps the current entry, uses
 * the draft (the Synopsis and the Bible kept first as a version to restore), lets the Director choose (a real call; its recommendation is applied only with
 * one more click), or writes a third version; or does it for several at once, after a summary. What the panel shows is what the book says after each commit.
 */
/** A choice that changes the Synopsis is a ChangeSet of the book (§20.2): its record and the archive of what it replaced go with it, so that it is listed and undone. */
async function asChangeSet(source: OutlineSource, changes: BookFileChange[], title: string, by: "author" | "director", candidates: readonly string[], reason?: string): Promise<BookFileChange[]> {
  const read = async (path: string) => (await source.readFiles([path]))[0] ?? null;
  return recordAppliedChangeSet({ read }, changes, { title, reason: reason ?? title, by, now: new Date(), draftRefs: candidates });
}

export default function SynopsisDraftsCompare({ book, branch, source, refreshKey, language = "en", onChanged, versionsHref, id = "synopsis-drafts", written = [] }: SynopsisDraftsCompareProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const settings = useSettingsStore((state) => state.settings);
  const [view, setView] = useState<SynopsisDraftsView | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState<SynopsisFilter>("all");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, CardOutcome>>({});
  const [directors, setDirectors] = useState<Record<string, DirectorPanelState>>({});
  const [plan, setPlan] = useState<BulkPlan | null>(null);
  const [results, setResults] = useState<BulkResult[] | null>(null);
  const sequence = useRef(0);
  const directorsRef = useRef(directors);
  directorsRef.current = directors;
  // The universal comparison (merge, regenerate, ask the readers): what each draft is doing now, and what the readers said of it.
  const [versionBusy, setVersionBusy] = useState<Record<string, VersionActionId>>({});
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [readers, setReaders] = useState<Record<string, VersionComparisonRecord>>({});
  // The operations of the Synopsis that stopped half-way (a merge, a regeneration, a reading), listed on the draft they are about, with «Continue».
  const [pending, setPending] = useState<PendingVersionOperation[]>([]);
  const [continuing, setContinuing] = useState<string | null>(null);
  // «Redo the loop»: what it is redone for and the loop that made the newest of the drafts (the dialog opens with its settings), and what was started.
  const [redo, setRedo] = useState<{ targets: RedoTarget[]; last: LastLoop | null } | null>(null);
  const [redoOpen, setRedoOpen] = useState(false);
  const [redoJob, setRedoJob] = useState<{ targets: readonly RedoTarget[]; runIds: readonly string[] } | null>(null);
  const store = useMemo(() => (source ? source.store ?? createBrowserBookStore(book, branch) : null), [source, book, branch]);
  const host = useMemo<VersionActionsHost | null>(() => (store ? { book, branch, store, language } : null), [store, book, branch, language]);

  const load = useCallback(async () => {
    if (!source) return;
    const mine = ++sequence.current;
    try {
      const next = await loadSynopsisDrafts(source, language, host ? { inputsChanged: (candidate, provenance) => mergedInputsChanged(host, versionUnitOf(candidate), provenance) } : {});
      // What the readers said is kept in the book: the latest comparison of each draft with its entry is shown again after a reload.
      const kept = store ? await loadVersionComparisons(store).catch(() => []) : [];
      const stopped = host ? await loadPendingOperations(host).catch(() => []) : [];
      if (mine !== sequence.current) return;
      setPending(stopped.filter((operation) => operation.level === "design"));
      const latest: Record<string, VersionComparisonRecord> = {};
      for (const record of kept) {
        if (record.judge !== "readers" || record.level !== "design" || record.b.ref.kind !== "candidate" || record.a.ref.kind !== "current") continue;
        if (!latest[record.b.ref.id]) latest[record.b.ref.id] = record;
      }
      setReaders((previous) => ({ ...latest, ...previous }));
      setView(next);
      setStatus("ready");
    } catch (error) {
      if (mine !== sequence.current) return;
      setLoadError(messageOf(error));
      setStatus("failed");
    }
  }, [source, language, host, store]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // A reading that ends after the panel is gone changes nothing (it would only set the state of a panel that is not there).
  useEffect(() => () => { sequence.current += 1; }, []);

  const counts = useMemo(() => filterCounts(view?.items ?? []), [view]);
  const groups = useMemo(() => (view ? visibleGroups(view.groups, filter) : []), [view, filter]);
  const shown = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const selectedItems = useMemo(() => (view ? view.items.filter((item) => selected.has(item.candidate.id)) : []), [view, selected]);

  const labelOf = useCallback((item: SynopsisDraftItem) => {
    if (item.candidate.target.kind === "book") return t("compare.synopsis.book");
    const number = item.candidate.target.number ?? 0;
    const title = item.active?.title || item.candidate.title;
    return title ? `${t("compare.synopsis.chapter", { number })} · ${title}` : t("compare.synopsis.chapter", { number });
  }, [t]);
  const where = (item: SynopsisDraftItem) => (item.candidate.target.kind === "book" ? "the description of the book" : `chapter ${item.candidate.target.number ?? "?"}`);
  const lockTexts = (locks: readonly DecisionConflict[]) => locks.map((conflict) => decisionConflictText(conflict, i18n.language)).join(" ");

  const settle = async (candidateId: string, outcome: CardOutcome, wrote: boolean) => {
    setOutcomes((previous) => ({ ...previous, [candidateId]: outcome }));
    await load();
    if (wrote) onChanged?.();
  };

  /** One action of one draft: nothing else is written meanwhile, and the card says what the book says after it. */
  const act = async (item: SynopsisDraftItem, run: () => Promise<CardOutcome>) => {
    if (!source || !view || busy) return;
    const candidateId = item.candidate.id;
    setBusy(candidateId);
    setOutcomes((previous) => without(previous, candidateId));
    try {
      const outcome = await run();
      await settle(candidateId, outcome, outcome.kind !== "locked");
    } catch (error) {
      await settle(candidateId, outcomeOfError(error), false);
    } finally {
      setBusy(null);
    }
  };

  const keep = (item: SynopsisDraftItem) => act(item, async () => {
    await source!.commit(keepChanges(item, "author", new Date()), `Synopsis: keep the current entry of ${where(item)} (draft ${item.candidate.id})`);
    return { kind: "kept" };
  });

  const adopt = (item: SynopsisDraftItem, approved: boolean) => act(item, async () => {
    const adoption = await draftAdoption(item, view!, { by: "author", now: new Date(), language, approveDelete: approved });
    if (adoption.locks.length) return { kind: "locked", reasons: lockTexts(adoption.locks) };
    await commitWithJournal(source!, await asChangeSet(source!, adoption.changes, `Synopsis: ${where(item)} takes the draft ${item.candidate.id}`, "author", [item.candidate.id]), `Synopsis: ${where(item)} takes the draft ${item.candidate.id}`, { by: "author", language, ...(item.candidate.note ? { note: item.candidate.note } : {}) });
    return { kind: "used", warnings: adoption.warnings };
  });

  const askDirector = async (item: SynopsisDraftItem): Promise<DirectorAsk> => {
    const candidateId = item.candidate.id;
    setDirectors((previous) => ({ ...previous, [candidateId]: { status: "asking" } }));
    // The author's persistent instructions of the entry (or of the whole Synopsis, for the description) (B32): what neither version may break.
    const instructions = source ? await versionUnitInstructions(async (path) => (await source.readFiles([path]))[0]?.content ?? null, versionUnitOf(item.candidate)).catch(() => "") : "";
    const answer = await askDirectorVersionChoice({ settings, current: item.texts.current, draft: item.texts.draft, language, seed: candidateId, ...(view?.constitution ? { constitution: view.constitution } : {}), ...(view?.constraints ? { constraints: view.constraints } : {}), ...(instructions ? { instructions } : {}) });
    setDirectors((previous) => ({ ...previous, [candidateId]: answer }));
    // The Director's choice is kept with the book (a comparison of its own): persisted whether the author applies it or not; it applies nothing.
    if (answer.status === "ready" && host && item.active) {
      await keepDirectorChoice(host, { unit: versionUnitOf(item.candidate), a: { kind: "current" }, b: { kind: "candidate", id: candidateId }, choice: answer.choice, pairing: { seed: candidateId, blind: true } }).catch(() => undefined);
    }
    return answer;
  };

  const director = (item: SynopsisDraftItem) => {
    if (busy) return;
    setOutcomes((previous) => without(previous, item.candidate.id));
    void askDirector(item);
  };

  const applyDirector = (item: SynopsisDraftItem, approved: boolean) => {
    const state = directorsRef.current[item.candidate.id];
    if (state?.status !== "ready" || state.choice.choice === "needs_author") return;
    const choice = state.choice;
    void act(item, async () => {
      if (choice.choice === "current") {
        await source!.commit(keepChanges(item, "director", new Date(), choice.rationale), `Synopsis: the Director keeps the current entry of ${where(item)} (draft ${item.candidate.id})`);
        setDirectors((previous) => without(previous, item.candidate.id));
        return { kind: "directorKept" };
      }
      const adoption = await draftAdoption(item, view!, { by: "director", now: new Date(), language, rationale: choice.rationale, approveDelete: approved });
      if (adoption.locks.length) return { kind: "locked", reasons: lockTexts(adoption.locks) };
      await commitWithJournal(source!, await asChangeSet(source!, adoption.changes, `Synopsis: the Director chooses the draft ${item.candidate.id} for ${where(item)}`, "director", [item.candidate.id], choice.rationale), `Synopsis: the Director chooses the draft ${item.candidate.id} for ${where(item)}`, { by: "author", language, note: choice.rationale });
      setDirectors((previous) => without(previous, item.candidate.id));
      return { kind: "directorUsed", warnings: adoption.warnings };
    });
  };

  const combine = async (item: SynopsisDraftItem, version: CombinedVersion): Promise<boolean> => {
    let saved = false;
    await act(item, async () => {
      await source!.commit([combinedChange(item, version, new Date())], `Synopsis: a version of ${where(item)} written by the author from the draft ${item.candidate.id}`);
      saved = true;
      return { kind: "combined" };
    });
    return saved;
  };

  const again = (item: SynopsisDraftItem) => act(item, async () => {
    const now = new Date();
    // A merged draft whose inputs changed is compared again with them as they are now: its provenance says so.
    const provenance = item.inputsChanged.length && item.provenance && store ? await reexaminedMergeProvenance({ store, unit: versionUnitOf(item.candidate), provenance: item.provenance, now, language }) : undefined;
    await source!.commit(compareAgainChanges(item, now, provenance), `Synopsis: the draft ${item.candidate.id} of ${where(item)} made again on the entry as it is now`);
    return { kind: "again" };
  });

  // ─── The universal comparison: merge, regenerate, ask the readers ─────────

  const versionAction = (item: SynopsisDraftItem, action: VersionActionId, run: () => Promise<CardOutcome>) => {
    const candidateId = item.candidate.id;
    setVersionBusy((previous) => ({ ...previous, [candidateId]: action }));
    void act(item, async () => {
      try {
        return await run();
      } finally {
        setVersionBusy((previous) => without(previous, candidateId));
        setProgress((previous) => without(previous, candidateId));
      }
    });
  };
  const say = (candidateId: string, text: string) => setProgress((previous) => ({ ...previous, [candidateId]: text }));
  const stepText = (event: { step: VersionMergeStep["step"]; part?: string }) => (event.step === "materialize" && event.part ? t("versionActions.progress.materializePart", { part: event.part }) : t(`versionActions.progress.${event.step}`));

  const mergeOutcome = (result: VersionMergeResult): CardOutcome => {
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
  };
  const readersOutcome = (record: VersionComparisonRecord): CardOutcome => (record.status === "stale" ? { kind: "readersStale" } : record.status === "failed" ? { kind: "readersFailed", message: record.judgements.map((judgement) => judgement.error).filter(Boolean).join(" ") } : { kind: "readers" });

  const merge = (item: SynopsisDraftItem, ask: VersionMergeAsk) => versionAction(item, "merge", async () => {
    if (!host) return { kind: "mergeFailed", message: "" };
    const candidateId = item.candidate.id;
    const result = await runVersionMerge(host, { unit: versionUnitOf(item.candidate), a: ask.a, b: { kind: "candidate", id: candidateId }, prompt: ask.prompt, mode: ask.mode, brainstormer: ask.brainstormer, by: "author" }, (event) => {
      if (event.status === "started") say(candidateId, stepText(event));
    });
    return mergeOutcome(result);
  });

  const regenerate = (item: SynopsisDraftItem, prompt: string) => versionAction(item, "regenerate", async () => {
    if (!host) return { kind: "regenerateFailed", message: "" };
    say(item.candidate.id, t("versionActions.progress.regenerate"));
    const result = await runVersionRegeneration(host, { unit: versionUnitOf(item.candidate), candidate: { kind: "candidate", id: item.candidate.id }, prompt, by: "author" });
    return result.status === "completed" || result.status === "stale" ? { kind: "regenerated" } : { kind: "regenerateFailed", message: result.error ?? result.problems.join(" ") };
  });

  const askReaders = (item: SynopsisDraftItem) => versionAction(item, "readers", async () => {
    if (!host) return { kind: "readersFailed", message: "" };
    const candidateId = item.candidate.id;
    const record = await runVersionReaders(host, { unit: versionUnitOf(item.candidate), a: { kind: "current" }, b: { kind: "candidate", id: candidateId }, by: "author" }, (event) => {
      if (event.status === "started") say(candidateId, t("versionActions.progress.readers", { index: event.index + 1, total: event.total }));
    });
    setReaders((previous) => ({ ...previous, [candidateId]: record }));
    return readersOutcome(record);
  });

  /** «Continue» an operation about this draft that stopped: from its next step, never asking again what it saved. */
  const continueOne = (item: SynopsisDraftItem, operation: PendingVersionOperation) => {
    const candidateId = item.candidate.id;
    setContinuing(operation.id);
    versionAction(item, operation.kind === "merge" ? "merge" : operation.kind === "regeneration" ? "regenerate" : "readers", async () => {
      if (!host) return { kind: "failed", message: "" };
      try {
        const continued = await continueOperation(host, operation, {
          onStep: (event) => {
            if (event.status === "started") say(candidateId, stepText(event));
          },
          onPart: () => say(candidateId, t("versionActions.progress.regenerate")),
          onReader: (event) => {
            if (event.status === "started") say(candidateId, t("versionActions.progress.readers", { index: event.index + 1, total: event.total }));
          },
        });
        if (continued.kind === "merge") return mergeOutcome(continued.result);
        if (continued.kind === "comparison") {
          setReaders((previous) => ({ ...previous, [candidateId]: continued.record }));
          return readersOutcome(continued.record);
        }
        return continued.result.status === "completed" || continued.result.status === "stale" ? { kind: "regenerated" } : { kind: "regenerateFailed", message: continued.result.error ?? continued.result.problems.join(" ") };
      } finally {
        setContinuing(null);
      }
    });
  };
  const pendingOf = (item: SynopsisDraftItem) => pending.filter((operation) => operation.refs.some((ref) => sameVersionRef(ref, { kind: "candidate", id: item.candidate.id })));

  /** The versions a draft can be merged with (A): the current entry, then the other drafts of its chapter that still say something. */
  const mergeWithOf = (item: SynopsisDraftItem, siblings: readonly SynopsisDraftItem[]): VersionMergeOption[] => [
    ...(item.active ? [{ ref: { kind: "current" as const }, label: t("versionActions.merge.current") }] : []),
    ...siblings
      .filter((other) => (other.state === "pending" || other.state === "kept_current") && other.candidate.op !== "delete" && other.candidate.op !== "move")
      .map((other) => ({ ref: { kind: "candidate" as const, id: other.candidate.id }, label: `${t("compare.version.draft")} · ${formatDateTime(other.candidate.created_at)} · ${other.candidate.title || other.candidate.id}` })),
  ];

  // ─── «Redo the loop» ──────────────────────────────────────────────────────

  /** Opens the launcher for the chapters of these drafts (one run each, a chapter once), with the settings of the loop that made the newest of them. */
  const openRedo = async (items: readonly SynopsisDraftItem[]) => {
    const targets: RedoTarget[] = [];
    for (const item of items) {
      const target = redoTargetOf(item.candidate);
      if (target && !targets.some((other) => other.kind === target.kind && (other.kind === "book" || (target.kind === "entry" && other.number === target.number)))) targets.push(target);
    }
    if (!targets.length) return;
    // The description of the book first, then the chapters in order.
    targets.sort((left, right) => (left.kind === "book" ? -1 : right.kind === "book" ? 1 : left.number - right.number));
    const newest = [...items].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at))[0];
    const last = store ? await lastLoopOf(store, newest.candidate) : null;
    setRedo({ targets, last });
    setRedoOpen(true);
  };
  const redoWords = (targets: readonly RedoTarget[]): string => {
    const numbers = targets.flatMap((target) => (target.kind === "entry" ? [target.number] : [])).sort((left, right) => left - right);
    const parts = [...(numbers.length ? [t("compare.redo.chapterList", { count: numbers.length, numbers: numbers.join(", ") })] : []), ...(targets.some((target) => target.kind === "book") ? [t("compare.redo.bookTarget")] : [])];
    return parts.join(` ${t("compare.redo.and")} `);
  };

  // ─── Several at once ──────────────────────────────────────────────────────

  const askBulk = (action: BulkAction) => {
    if (!view) return;
    setResults(null);
    setPlan(planBulk(action, selectedItems, view.decisions.readable));
  };

  const skippedResults = (current: BulkPlan): BulkResult[] => current.skipped.map(({ item, reason }) => ({ id: item.candidate.id, label: labelOf(item), outcome: "skipped", detail: t(`compare.bulk.skip.${reason}`) }));

  const confirmBulk = async () => {
    if (!source || !view || !plan || busy) return;
    const current = plan;
    setPlan(null);
    // «Redo the loop» is set up in the launcher: nothing is asked or written here.
    if (current.action === "redo") {
      void openRedo(current.run);
      return;
    }
    setBusy("bulk");
    const skipped = skippedResults(current);
    let wrote = false;
    try {
      if (current.action === "keep") {
        const now = new Date();
        const changes = current.run.flatMap((item) => keepChanges(item, "author", now));
        if (changes.length) await source.commit(changes, `Synopsis: keep the current entries of ${current.run.length} drafts`);
        wrote = changes.length > 0;
        setResults([...current.run.map((item): BulkResult => ({ id: item.candidate.id, label: labelOf(item), outcome: "kept" })), ...skipped]);
      } else if (current.action === "use") {
        const now = new Date();
        const changes: BookFileChange[] = [];
        const used: SynopsisDraftItem[] = [];
        const refused: BulkResult[] = [];
        for (const item of current.run) {
          try {
            // The Synopsis and the Bible are kept once, as they are before the whole series.
            const adoption = await draftAdoption(item, view, { by: "author", now, language, keepVersion: used.length === 0 });
            if (adoption.locks.length) {
              refused.push({ id: item.candidate.id, label: labelOf(item), outcome: "skipped", detail: t("compare.bulk.skip.locked") });
              continue;
            }
            changes.push(...adoption.changes);
            used.push(item);
          } catch (error) {
            refused.push({ id: item.candidate.id, label: labelOf(item), outcome: "failed", detail: messageOf(error) });
          }
        }
        if (changes.length) await commitWithJournal(source, await asChangeSet(source, changes, `Synopsis: ${used.length} drafts used`, "author", used.map((item) => item.candidate.id)), `Synopsis: ${used.length} drafts used`, { by: "author", language, note: `Drafts used by the author: ${used.map(where).join(", ")}` });
        wrote = changes.length > 0;
        setResults([...used.map((item): BulkResult => ({ id: item.candidate.id, label: labelOf(item), outcome: "used" })), ...refused, ...skipped]);
      } else if (current.action === "readers") {
        // The readers of the panel read each draft next to its entry, one draft after the other (each reading is committed as it arrives); the Synopsis is not touched.
        const read: BulkResult[] = [];
        for (const item of current.run) {
          const candidateId = item.candidate.id;
          if (!host) {
            read.push({ id: candidateId, label: labelOf(item), outcome: "failed" });
            continue;
          }
          setVersionBusy((previous) => ({ ...previous, [candidateId]: "readers" }));
          try {
            const record = await runVersionReaders(host, { unit: versionUnitOf(item.candidate), a: { kind: "current" }, b: { kind: "candidate", id: candidateId }, by: "author" }, (event) => {
              if (event.status === "started") say(candidateId, t("versionActions.progress.readers", { index: event.index + 1, total: event.total }));
            });
            setReaders((previous) => ({ ...previous, [candidateId]: record }));
            if (record.status === "stale") read.push({ id: candidateId, label: labelOf(item), outcome: "failed", detail: t("versionActions.outcome.readersStale") });
            else if (record.status === "failed") read.push({ id: candidateId, label: labelOf(item), outcome: "failed", detail: record.judgements.map((judgement) => judgement.error).filter(Boolean).join(" ") });
            else read.push({ id: candidateId, label: labelOf(item), outcome: "judged", detail: t("compare.bulk.readersDetail", { draft: record.summary.preferred.b, current: record.summary.preferred.a, tie: record.summary.preferred.tie }) });
          } catch (error) {
            read.push({ id: candidateId, label: labelOf(item), outcome: "failed", detail: messageOf(error) });
          } finally {
            setVersionBusy((previous) => without(previous, candidateId));
            setProgress((previous) => without(previous, candidateId));
          }
        }
        setResults([...read, ...skipped]);
      } else {
        // One call of the Director a draft, in turn; nothing is applied until the author says so.
        const asked: BulkResult[] = [];
        for (const item of current.run) {
          const answer = await askDirector(item);
          asked.push(answer.status === "ready"
            ? { id: item.candidate.id, label: labelOf(item), outcome: "recommended", detail: t(DIRECTOR_CHOICE[answer.choice.choice]) }
            : { id: item.candidate.id, label: labelOf(item), outcome: answer.status === "unusable" ? "unusable" : "failed", detail: answer.status === "failed" && answer.timeout ? t("compare.director.timeout") : answer.message });
        }
        setResults([...asked, ...skipped]);
      }
      if (current.action === "keep" || current.action === "use") setSelected(new Set());
    } catch (error) {
      // The commit of the series failed: nothing of it was written.
      const detail = error instanceof BookConflictError ? t("compare.outcome.conflict") : messageOf(error);
      setResults([...current.run.map((item): BulkResult => ({ id: item.candidate.id, label: labelOf(item), outcome: "failed", detail })), ...skipped]);
    } finally {
      setBusy(null);
    }
    await load();
    if (wrote) onChanged?.();
  };

  /** The Director's recommendations of the last series that can be applied together: never a stale or locked draft, a deletion or a move (those are confirmed one by one). */
  const directorApplicable = (view?.items ?? []).filter((item) => {
    const state = directors[item.candidate.id];
    if (!results?.some((result) => result.id === item.candidate.id && result.outcome === "recommended")) return false;
    if (state?.status !== "ready" || state.choice.choice === "needs_author") return false;
    if (item.state !== "pending" || item.locks.length) return false;
    if (state.choice.choice === "draft" && (!state.choice.applicable || item.candidate.op === "delete" || item.candidate.op === "move")) return false;
    return true;
  });

  const applyDirectorBulk = async () => {
    if (!source || !view || busy || !directorApplicable.length) return;
    setBusy("bulk");
    const now = new Date();
    const changes: BookFileChange[] = [];
    const done: BulkResult[] = [];
    const refused: BulkResult[] = [];
    let versionKept = false;
    let wrote = false;
    try {
      for (const item of directorApplicable) {
        const state = directors[item.candidate.id];
        if (state?.status !== "ready") continue;
        if (state.choice.choice === "current") {
          changes.push(...keepChanges(item, "director", now, state.choice.rationale));
          done.push({ id: item.candidate.id, label: labelOf(item), outcome: "kept" });
          continue;
        }
        try {
          const adoption = await draftAdoption(item, view, { by: "director", now, language, rationale: state.choice.rationale, keepVersion: !versionKept });
          if (adoption.locks.length) {
            refused.push({ id: item.candidate.id, label: labelOf(item), outcome: "skipped", detail: t("compare.bulk.skip.locked") });
            continue;
          }
          versionKept = true;
          changes.push(...adoption.changes);
          done.push({ id: item.candidate.id, label: labelOf(item), outcome: "used" });
        } catch (error) {
          refused.push({ id: item.candidate.id, label: labelOf(item), outcome: "failed", detail: messageOf(error) });
        }
      }
      if (changes.length) await commitWithJournal(source, await asChangeSet(source, changes, `Synopsis: the Director's choices for ${done.length} drafts`, "director", done.map((result) => result.id)), `Synopsis: the Director's choices for ${done.length} drafts`, { by: "author", language, note: "The Director's choices, applied by the author" });
      wrote = changes.length > 0;
      setDirectors((previous) => done.reduce((next, result) => without(next, result.id), previous));
      setResults([...done, ...refused]);
      setSelected(new Set());
    } catch (error) {
      const detail = error instanceof BookConflictError ? t("compare.outcome.conflict") : messageOf(error);
      setResults(directorApplicable.map((item): BulkResult => ({ id: item.candidate.id, label: labelOf(item), outcome: "failed", detail })));
    } finally {
      setBusy(null);
    }
    await load();
    if (wrote) onChanged?.();
  };

  if (!source) return null;
  const allShownSelected = shown.length > 0 && shown.every((item) => selected.has(item.candidate.id));
  const selectShown = (on: boolean) => setSelected((previous) => {
    const next = new Set(previous);
    for (const item of shown) {
      if (on) next.add(item.candidate.id);
      else next.delete(item.candidate.id);
    }
    return next;
  });
  const select = (candidateId: string, on: boolean) => setSelected((previous) => {
    const next = new Set(previous);
    if (on) next.add(candidateId);
    else next.delete(candidateId);
    return next;
  });

  return (
    <section id={id} aria-labelledby={headingId} data-synopsis-drafts="" className="min-w-0 space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold">
        <GitCompareArrows className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />{t("compare.synopsis.title")}
      </h2>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("compare.synopsis.intro")}</p>
      {redoJob && (
        <div role="status" data-redo-banner="" className="flex flex-col gap-2 rounded-lg border border-primary/40 bg-primary/5 p-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1 text-sm">
            <p className="flex items-center gap-2 font-medium"><Repeat className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("compare.redo.banner.title", { chapters: redoWords(redoJob.targets) })}</p>
            <p className="text-muted-foreground">{t("compare.redo.banner.body")}</p>
          </div>
          <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 shrink-0 whitespace-normal text-left" onClick={() => setRedoJob(null)}><X aria-hidden="true" />{t("compare.redo.banner.dismiss")}</Button>
        </div>
      )}
      {redo && (
        <Suspense fallback={null}>
          <RedoLoopHost
            open={redoOpen}
            onOpenChange={setRedoOpen}
            book={book}
            branch={branch}
            language={language}
            entries={view?.outline.chapters ?? []}
            chapters={written}
            targets={redo.targets}
            last={redo.last}
            onStarted={(info) => {
              setRedoJob({ targets: info.targets, runIds: info.runIds });
              onChanged?.();
            }}
          />
        </Suspense>
      )}
      {status === "loading" && !view && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("compare.synopsis.loading")}</p>
      )}
      {status === "failed" && (
        <div role="alert" className="space-y-2">
          <p className="text-sm font-medium text-destructive">{t("compare.synopsis.failed")}</p>
          {loadError && <p className="break-words text-xs text-muted-foreground">{loadError}</p>}
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => void load()}><RefreshCw aria-hidden="true" />{t("compare.reload")}</Button>
        </div>
      )}
      {view && view.problems.length > 0 && (
        <details className="rounded-lg border border-layer">
          <summary className="flex min-h-9 cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("compare.synopsis.problems", { count: view.problems.length })}</summary>
          <ul className="space-y-0.5 border-t px-3 py-2 text-xs">
            {view.problems.map((problem) => <li key={problem} className="break-words">{problem}</li>)}
          </ul>
        </details>
      )}
      {view && view.items.length === 0 && <p data-drafts-empty="" className="text-sm text-muted-foreground">{t("compare.synopsis.empty")}</p>}
      {view && view.items.length > 0 && (
        <>
          <div data-drafts-filters="" role="group" aria-label={t("compare.filter.label")} className="flex flex-wrap gap-2">
            {SYNOPSIS_FILTERS.map((entry) => (
              <Button key={entry} type="button" size="sm" variant={filter === entry ? "default" : "outline"} data-drafts-filter={entry} aria-pressed={filter === entry} className="h-auto min-h-9 whitespace-normal text-left" onClick={() => setFilter(entry)}>
                {t(FILTER[entry])}
                <span className="rounded-full border border-current/30 px-1.5 text-xs tabular-nums">{counts[entry]}</span>
              </Button>
            ))}
          </div>
          <SynopsisBulkBar
            shown={shown}
            selectedCount={selectedItems.length}
            allShownSelected={allShownSelected}
            onSelectShown={selectShown}
            plan={plan}
            results={results}
            busy={busy !== null}
            directorReady={directorApplicable.length}
            labelOf={labelOf}
            onAsk={askBulk}
            onConfirm={() => void confirmBulk()}
            onCancel={() => setPlan(null)}
            onApplyDirector={() => void applyDirectorBulk()}
          />
          {groups.length === 0 && <p data-drafts-none-shown="" className="text-sm text-muted-foreground">{t("compare.synopsis.emptyFilter")}</p>}
          <ol className="space-y-5" aria-label={t("compare.synopsis.title")}>
            {groups.map((group) => {
              const all = view.groups.find((entry) => entry.key === group.key)?.items ?? group.items;
              const groupLabel = group.kind === "book" ? t("compare.synopsis.book") : t("compare.synopsis.chapter", { number: group.number ?? 0 });
              return (
                <li key={group.key} data-drafts-group={group.key} aria-labelledby={`${headingId}-group-${group.key}`} className="min-w-0 space-y-2">
                  <h3 id={`${headingId}-group-${group.key}`} className="break-words text-base font-semibold">
                    {groupLabel}{group.kind === "chapter" && group.title ? ` · ${group.title}` : ""}
                  </h3>
                  <ul className="space-y-3">
                    {group.items.map((item) => (
                      <SynopsisDraftCard
                        key={item.candidate.id}
                        item={item}
                        siblings={all.filter((other) => other.candidate.id !== item.candidate.id)}
                        label={labelOf(item)}
                        decisionsReadable={view.decisions.readable}
                        selected={selected.has(item.candidate.id)}
                        onSelect={(on) => select(item.candidate.id, on)}
                        busy={busy !== null}
                        working={busy === item.candidate.id}
                        outcome={outcomes[item.candidate.id] ?? null}
                        director={directors[item.candidate.id] ?? null}
                        versionsHref={versionsHref ?? `/app/books/${encodeURIComponent(book.id)}/planning/studio`}
                        onKeep={() => void keep(item)}
                        onUse={(approved) => void adopt(item, approved)}
                        onDirector={() => director(item)}
                        onApplyDirector={(approved) => applyDirector(item, approved)}
                        onCloseDirector={() => setDirectors((previous) => without(previous, item.candidate.id))}
                        onCombine={(version) => combine(item, version)}
                        onAgain={() => void again(item)}
                        onMerge={(ask) => merge(item, ask)}
                        onRegenerate={(prompt) => regenerate(item, prompt)}
                        onReaders={() => askReaders(item)}
                        onRedo={() => void openRedo([item])}
                        mergeWith={mergeWithOf(item, all.filter((other) => other.candidate.id !== item.candidate.id))}
                        versionBusy={versionBusy[item.candidate.id] ?? null}
                        progress={progress[item.candidate.id] ?? null}
                        readers={readers[item.candidate.id] ?? null}
                        pending={pendingOf(item)}
                        continuing={continuing}
                        onContinue={(operation) => continueOne(item, operation)}
                        onReload={() => {
                          setOutcomes((previous) => without(previous, item.candidate.id));
                          void load();
                        }}
                      />
                    ))}
                  </ul>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}

export { SynopsisDraftsCompare };
