import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitCompareArrows, Loader2, RefreshCw } from "lucide-react";
import { BookConflictError, consolidateSynopsisDrafts, decisionConflictText, loadVersionComparisons, reexaminedMergeProvenance, sameVersionRef, type BookFileChange, type DecisionConflict, type PendingVersionOperation, type VersionComparisonRecord, type VersionMergeStep } from "narrarium-engine";
import "@/i18n/compare";
import "@/i18n/versionActions";
import { Button } from "@/components/ui/button";
import { SynopsisBulkBar, type BulkResult } from "@/components/compare/SynopsisBulkBar";
import { RedoJobBanner, type RedoBannerChapter } from "@/components/compare/RedoJobBanner";
import { SynopsisDraftCard } from "@/components/compare/SynopsisDraftCard";
import { SideBySide, VersionBody } from "@/components/compare/VersionColumns";
import type { DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import type { VersionActionId, VersionMergeAsk, VersionMergeOption } from "@/components/compare/VersionActionBar";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import { lastLoopOf, redoTargetOf, type LastLoop, type RedoTarget } from "@/editorial/redoLoop";
import { offersPair, pairDefaults, redoChapterStates, type PairChapter, type RedoJob } from "@/compare/draftPair";
import { formatDateTime } from "@/autopilot/format";
import { scrollBehavior } from "@/lib/motion";
import { askDirectorVersionChoice, type DirectorAsk } from "@/compare/directorChoice";
import { versionUnitInstructions } from "@/narrarium/unitInstructions";
import { continueOperation, keepDirectorChoice, loadPendingOperations, mergedInputsChanged, runVersionMerge, runVersionReaders, runVersionRegeneration, type VersionActionsHost } from "@/compare/versionActions";
import {
  SYNOPSIS_FILTERS,
  activeVersion,
  combinedChange,
  compareAgainChanges,
  draftAdoption,
  draftChoiceOf,
  draftVersion,
  filterCounts,
  isReviewDraft,
  keepChanges,
  loadSynopsisDrafts,
  pendingCounts,
  pendingReviewDrafts,
  planBulk,
  previousDraftOf,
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
import { asChangeSet, mergeOutcome, messageOf, outcomeOfError, readersOutcome, synopsisWhere, useDraftCommit, type CardOutcome } from "@/compare/synopsisActions";
import type { OutlineSource } from "@/outline/outlineSource";
import { useSettingsStore } from "@/store/settingsStore";
import { triggerOfficialRepositoryCheckpoint } from "@/store/repositorySyncStore";
import { useProposalsResolution } from "@/autopilot/proposalsResolution";
import { ResolutionProgressResponsive } from "@/components/autopilot/ResolutionProgressPanel";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { advanceStudioChoiceAfterDecision, clearStudioChapterNavigation, publishStudioChapterNavigation, selectStudioChapter, studioNavigationItems, useStudioChapterNavigation } from "@/outline/studioChapterNavigation";
import type { BookEntry } from "@/types/settings";

const RedoLoopHost = lazy(() => import("@/components/compare/RedoLoopHost"));
const DraftPairDialog = lazy(() => import("@/components/compare/DraftPairDialog"));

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

const FILTER = { all: "compare.filter.all", toChoose: "compare.filter.toChoose", previous: "compare.filter.previous", adopted: "compare.filter.adopted", kept: "compare.filter.kept", stale: "compare.filter.stale" } as const;
const DIRECTOR_CHOICE = { current: "compare.director.choice.current", draft: "compare.director.choice.draft", needs_author: "compare.director.choice.needs_author" } as const;
const DECIDED_OUTCOMES = new Set<CardOutcome["kind"]>(["kept", "directorKept", "used", "directorUsed"]);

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
export default function SynopsisDraftsCompare({ book, branch, source, refreshKey, language = "en", onChanged, versionsHref, id = "synopsis-drafts", written = [] }: SynopsisDraftsCompareProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const settings = useSettingsStore((state) => state.settings);
  const resolutionJob = useProposalsResolution((state) => state.jobs[book.id]);
  const chapterNavigation = useStudioChapterNavigation(book.id);
  const { commands } = useAutopilotActions(book.id);
  const readResolution = useRef(commands.readResolveProposals);
  readResolution.current = commands.readResolveProposals;
  const [view, setView] = useState<SynopsisDraftsView | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [loadError, setLoadError] = useState("");
  const [filter, setFilter] = useState<SynopsisFilter>("all");
  const [showDrafts, setShowDrafts] = useState(false);
  const [showResolvedDrafts, setShowResolvedDrafts] = useState(false);
  const [showPrevious, setShowPrevious] = useState(false);
  const [draftChoices, setDraftChoices] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, CardOutcome>>({});
  const [confirmConsolidation, setConfirmConsolidation] = useState(false);
  const [directors, setDirectors] = useState<Record<string, DirectorPanelState>>({});
  const [plan, setPlan] = useState<BulkPlan | null>(null);
  const [results, setResults] = useState<BulkResult[] | null>(null);
  const sequence = useRef(0);
  const revealTimer = useRef<number | undefined>(undefined);
  const directorsRef = useRef(directors);
  directorsRef.current = directors;
  // The universal comparison (merge, regenerate, ask the readers): what each draft is doing now, and what the readers said of it.
  const [versionBusy, setVersionBusy] = useState<Record<string, VersionActionId>>({});
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [readers, setReaders] = useState<Record<string, VersionComparisonRecord>>({});
  // The operations of the Synopsis that stopped half-way (a merge, a regeneration, a reading), listed on the draft they are about, with «Continue».
  const [pendingOperations, setPendingOperations] = useState<PendingVersionOperation[]>([]);
  const [continuing, setContinuing] = useState<string | null>(null);
  // «Redo the loop»: what it is redone for and the loop that made the newest of the drafts (the dialog opens with its settings), and what was started.
  const [redo, setRedo] = useState<{ targets: RedoTarget[]; last: LastLoop | null; previous: Record<string, string> } | null>(null);
  const [redoOpen, setRedoOpen] = useState(false);
  const [redoJob, setRedoJob] = useState<RedoJob | null>(null);
  // The popup that compares two drafts of a chapter: for one chapter (the group's button, its drafts as they were when it was opened) or for the chapters of the redo that have a new draft.
  const [pairOpen, setPairOpen] = useState<{ kind: "group"; chapters: PairChapter[]; start: string } | { kind: "job"; start: string } | null>(null);
  const store = useMemo(() => (source ? source.store ?? createBrowserBookStore(book, branch) : null), [source, book, branch]);
  const host = useMemo<VersionActionsHost | null>(() => (store ? { book, branch, store, language } : null), [store, book, branch, language]);

  const load = useCallback(async (): Promise<SynopsisDraftsView | null> => {
    if (!source) return null;
    const mine = ++sequence.current;
    try {
      const next = await loadSynopsisDrafts(source, language, host ? { inputsChanged: (candidate, provenance) => mergedInputsChanged(host, versionUnitOf(candidate), provenance) } : {});
      // What the readers said is kept in the book: the latest comparison of each draft with its entry is shown again after a reload.
      const kept = store ? await loadVersionComparisons(store).catch(() => []) : [];
      const stopped = host ? await loadPendingOperations(host).catch(() => []) : [];
      if (mine !== sequence.current) return null;
      setPendingOperations(stopped.filter((operation) => operation.level === "design"));
      const latest: Record<string, VersionComparisonRecord> = {};
      for (const record of kept) {
        if (record.judge !== "readers" || record.level !== "design" || record.b.ref.kind !== "candidate" || record.a.ref.kind !== "current") continue;
        if (!latest[record.b.ref.id]) latest[record.b.ref.id] = record;
      }
      setReaders((previous) => ({ ...latest, ...previous }));
      setView(next);
      setStatus("ready");
      return next;
    } catch (error) {
      if (mine !== sequence.current) return null;
      setLoadError(messageOf(error));
      setStatus("failed");
      return null;
    }
  }, [source, language, host, store]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);
  useEffect(() => {
    void readResolution.current();
  }, [book.id]);
  useEffect(() => {
    if (resolutionJob?.state === "done" || resolutionJob?.state === "cancelled" || resolutionJob?.state === "failed") {
      setShowDrafts(false);
      void load();
    }
  }, [resolutionJob?.state, load]);

  // A reading or queued scroll that ends after the panel is gone changes nothing.
  useEffect(() => () => {
    sequence.current += 1;
    if (revealTimer.current !== undefined) window.clearTimeout(revealTimer.current);
  }, []);

  const counts = useMemo(() => filterCounts(view?.items ?? []), [view]);
  const pendingSummary = useMemo(() => pendingCounts(view?.items ?? []), [view]);
  const pendingDrafts = useMemo(() => pendingReviewDrafts(view?.items ?? []), [view]);
  const pendingIds = useMemo(() => pendingDrafts.map((item) => item.candidate.id).sort().join("\n"), [pendingDrafts]);
  const lastPendingIds = useRef<string | null>(null);
  useEffect(() => {
    if (lastPendingIds.current !== pendingIds) {
      lastPendingIds.current = pendingIds;
      setShowDrafts(pendingIds.length > 0);
      setShowResolvedDrafts(false);
      if (!pendingIds.length) setSelected(new Set());
    }
  }, [pendingIds]);
  const groups = useMemo(() => (view ? visibleGroups(view.groups, filter) : []), [view, filter]);
  const navigationItems = useMemo(() => (view ? studioNavigationItems(view, resolutionJob) : []), [view, resolutionJob]);
  const allGroups = useMemo(() => {
    if (!view) return [];
    const existing = new Map(view.groups.map((group) => [group.key, group]));
    const chapters = view.outline.chapters.map((chapter) => existing.get(String(chapter.number)) ?? { key: String(chapter.number), kind: "chapter" as const, number: chapter.number, title: chapter.title, items: [] });
    const extra = view.groups.filter((group) => group.kind === "chapter" && !chapters.some((chapter) => chapter.key === group.key));
    return existing.has("book") ? [existing.get("book")!, ...chapters, ...extra] : [...chapters, ...extra];
  }, [view]);
  useEffect(() => {
    if (view) publishStudioChapterNavigation(book.id, navigationItems);
    else clearStudioChapterNavigation(book.id);
  }, [book.id, navigationItems, view]);
  useEffect(() => () => clearStudioChapterNavigation(book.id), [book.id]);
  const urlChapterHandled = useRef(false);
  useEffect(() => {
    if (urlChapterHandled.current || !navigationItems.length) return;
    urlChapterHandled.current = true;
    const requested = Number(new URL(window.location.href).searchParams.get("studioChapter"));
    if (Number.isInteger(requested) && requested > 0) chapterNavigation.selectChapterNumber(requested);
  }, [chapterNavigation.selectChapterNumber, navigationItems.length]);
  const selectableDrafts = useMemo(() => groups.flatMap((group) => group.items.filter((item) => isReviewDraft(item) || (showPrevious && item.candidate.origin === "previous"))), [groups, showPrevious]);
  const shown = useMemo(() => showDrafts ? (showResolvedDrafts ? selectableDrafts : selectableDrafts.filter((item) => item.state === "pending" || item.state === "stale" || draftChoices[item.group] === item.candidate.id)) : [], [showDrafts, showResolvedDrafts, selectableDrafts, draftChoices]);
  const selectedItems = useMemo(() => (view ? view.items.filter((item) => selected.has(item.candidate.id)) : []), [view, selected]);
  const previousCount = useMemo(() => view?.groups.filter((group) => previousDraftOf(group.items)).length ?? 0, [view]);
  const consolidationCount = useMemo(() => (view?.groups ?? []).reduce((total, group) => {
    const proposed = group.items.filter((item) => item.candidate.status === "proposed" && item.candidate.origin !== "previous");
    return total + Math.max(0, proposed.length - 1);
  }, 0), [view]);
  const authorActing = busy !== null || Object.values(directors).some((state) => state.status === "asking" || state.status === "ready");
  const completedRows = useRef(new Map<string, string>());
  const completedQueue = useRef<Array<{ id: string; target: string; blocked: boolean }>>([]);
  useEffect(() => {
    const rows = resolutionJob?.rows ?? [];
    const previous = completedRows.current;
    completedRows.current = new Map(rows.map((row) => [row.id, row.state]));
    if (!resolutionJob || !previous.size) return;
    const results = new Map((resolutionJob.result?.drafts ?? []).map((draft) => [draft.id, draft]));
    for (const row of rows) {
      const complete = row.state === "done" || row.state === "error";
      const wasComplete = previous.get(row.id) === "done" || previous.get(row.id) === "error";
      if (complete && !wasComplete) {
        const result = results.get(row.id);
        completedQueue.current.push({ id: row.id, target: row.target, blocked: Boolean(result && result.outcome === "left" && /asks you to choose|needs work first|chiede a te di scegliere|va prima lavorata/i.test(result.detail)) });
      }
    }
  }, [resolutionJob]);
  useEffect(() => {
    if (!chapterNavigation.followLive || authorActing || !completedQueue.current.length) return;
    const completed = completedQueue.current.shift()!;
    const key = completed.target.trim() === "book" ? "book" : /^chapter\s+(\d+)$/i.exec(completed.target.trim())?.[1] ?? completed.id;
    if (completed.blocked) selectStudioChapter(book.id, key);
    else advanceStudioChoiceAfterDecision(book.id);
  }, [authorActing, book.id, chapterNavigation.followLive, chapterNavigation.revision, resolutionJob]);

  const focusedRevision = useRef(0);
  useEffect(() => {
    if (chapterNavigation.revision === focusedRevision.current) return;
    focusedRevision.current = chapterNavigation.revision;
    const selected = chapterNavigation.selectedKey;
    const url = new URL(window.location.href);
    if (chapterNavigation.view === "one" && selected && selected !== "book") url.searchParams.set("studioChapter", selected);
    else url.searchParams.delete("studioChapter");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (chapterNavigation.view !== "one" || !selected) return;
    window.setTimeout(() => {
      const group = [...document.querySelectorAll<HTMLElement>("[data-drafts-group]")].find((node) => node.dataset.draftsGroup === selected);
      group?.focus({ preventScroll: true });
      group?.scrollIntoView?.({ behavior: scrollBehavior(), block: "start" });
    }, 0);
  }, [chapterNavigation.revision, chapterNavigation.selectedKey, chapterNavigation.view]);

  const labelOf = useCallback((item: SynopsisDraftItem) => {
    if (item.candidate.target.kind === "book") return t("compare.synopsis.book");
    const number = item.candidate.target.number ?? 0;
    const title = item.active?.title || item.candidate.title;
    return title ? `${t("compare.synopsis.chapter", { number })} · ${title}` : t("compare.synopsis.chapter", { number });
  }, [t]);
  const where = (item: SynopsisDraftItem) => synopsisWhere(item.candidate);
  const lockTexts = (locks: readonly DecisionConflict[]) => locks.map((conflict) => decisionConflictText(conflict, i18n.language)).join(" ");

  const revealItem = (item: SynopsisDraftItem, navigate = true) => {
    if (navigate) chapterNavigation.selectChapter(item.group);
    setDraftChoices((previous) => ({ ...previous, [item.group]: item.candidate.id }));
    setFilter("all");
    setShowDrafts(true);
    if (revealTimer.current !== undefined) window.clearTimeout(revealTimer.current);
    // State changes and expensive book reloads finish before the browser is asked to move. A newer request replaces this one.
    revealTimer.current = window.setTimeout(() => {
      revealTimer.current = undefined;
      [...document.querySelectorAll<HTMLElement>("[data-draft-candidate]")]
        .find((node) => node.dataset.draftCandidate === item.candidate.id)
        ?.scrollIntoView?.({ behavior: scrollBehavior(), block: "center" });
    }, 0);
  };

  const settle = async (candidateId: string, outcome: CardOutcome, wrote: boolean) => {
    setOutcomes((previous) => ({ ...previous, [candidateId]: outcome }));
    const fresh = await load();
    if (DECIDED_OUTCOMES.has(outcome.kind) && fresh) {
      const next = pendingReviewDrafts(fresh.items).find((item) => item.candidate.id !== candidateId);
      if (next && !chapterNavigation.followLive) revealItem(next, false);
    }
    if (wrote) onChanged?.();
  };

  /** One action of one draft: nothing else is written meanwhile, and the card says what the book says after it. */
  const act = async (item: SynopsisDraftItem, run: () => Promise<CardOutcome>) => {
    if (!source || !view || busy) return;
    const candidateId = item.candidate.id;
    setBusy(candidateId);
    setOutcomes((previous) => without(previous, candidateId));
    let advance = false;
    try {
      const outcome = await run();
      advance = DECIDED_OUTCOMES.has(outcome.kind);
      await settle(candidateId, outcome, outcome.kind !== "locked");
    } catch (error) {
      await settle(candidateId, outcomeOfError(error), false);
    } finally {
      setBusy(null);
    }
    if (advance) {
      await triggerOfficialRepositoryCheckpoint();
      window.setTimeout(() => advanceStudioChoiceAfterDecision(book.id), 0);
    }
  };

  const keep = (item: SynopsisDraftItem) => act(item, async () => {
    await source!.commit(keepChanges(item, "author", new Date()), `Synopsis: keep the current entry of ${where(item)} (draft ${item.candidate.id})`);
    return { kind: "kept" };
  });

  const adopt = (item: SynopsisDraftItem, approved: boolean) => act(item, async () => {
    const used = await useDraftCommit(source!, view!, item, { language, approveDelete: approved });
    return used.kind === "locked" ? { kind: "locked", reasons: lockTexts(used.locks) } : { kind: "used", warnings: used.warnings };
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
      const change = combinedChange(item, version, new Date());
      const id = change.path.split("/").pop()?.replace(/\.md$/, "");
      await source!.commit([change], `Synopsis: a version of ${where(item)} written by the author from the draft ${item.candidate.id}`);
      if (id) setDraftChoices((previous) => ({ ...previous, [item.group]: id }));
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
  const pendingOf = (item: SynopsisDraftItem) => pendingOperations.filter((operation) => operation.refs.some((ref) => sameVersionRef(ref, { kind: "candidate", id: item.candidate.id })));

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
    // The draft each chapter is redone from (the newest of those of the chapter in this choice): it is the older of the two the popup puts side by side when the new draft is there.
    const previous: Record<string, string> = {};
    for (const item of [...items].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at))) {
      if (!(item.group in previous) && redoTargetOf(item.candidate)) previous[item.group] = item.candidate.id;
    }
    setRedo({ targets, last, previous });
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
    if (wrote) {
      onChanged?.();
      await triggerOfficialRepositoryCheckpoint();
    }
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
    if (wrote) {
      onChanged?.();
      await triggerOfficialRepositoryCheckpoint();
    }
  };

  const consolidate = async () => {
    if (!source || !store || busy) return;
    setBusy("consolidate");
    try {
      const result = await consolidateSynopsisDrafts(store, { by: "author", now: new Date() });
      if (result.changes.length) await source.commit(result.changes, `Synopsis: keep the newest proposal for ${result.targets} targets`);
      setConfirmConsolidation(false);
      await load();
      if (result.changes.length) onChanged?.();
    } catch (error) {
      setLoadError(messageOf(error));
      setStatus("failed");
    } finally {
      setBusy(null);
    }
  };

  if (!source) return null;

  // ─── Comparing two drafts of a chapter ────────────────────────────────────

  const groupLabelOf = (key: string): string => {
    const group = view?.groups.find((entry) => entry.key === key);
    const base = key === "book" ? t("compare.synopsis.book") : t("compare.synopsis.chapter", { number: Number(key) });
    return group?.kind === "chapter" && group.title ? `${base} · ${group.title}` : base;
  };
  // What a redo started, read from the drafts the book has now: which chapters have their new draft, and what was decided for them.
  const jobStates = view && redoJob ? redoChapterStates(view.items, redoJob) : [];
  const bannerChapters: RedoBannerChapter[] = jobStates.map((state) => ({ key: state.key, label: groupLabelOf(state.key), state: state.state, ...(state.state === "decided" && state.status ? { status: t(`compare.pair.status.${state.status}`) } : {}) }));
  const jobPairChapters: PairChapter[] = jobStates.flatMap((state) => (state.pair ? [{ key: state.key, label: groupLabelOf(state.key), a: state.pair.a, b: state.pair.b }] : []));
  const openGroupPair = (key: string) => {
    const refs = pairDefaults(view?.groups.find((entry) => entry.key === key)?.items ?? []);
    if (refs) setPairOpen({ kind: "group", start: key, chapters: [{ key, label: groupLabelOf(key), ...refs }] });
  };
  const pairChapters = pairOpen ? (pairOpen.kind === "group" ? pairOpen.chapters : jobPairChapters) : [];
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
  const revealCandidate = (item: SynopsisDraftItem) => revealItem(item);
  const itemFor = (candidateId: string) => view?.items.find((item) => item.candidate.id === candidateId) ?? null;
  const nextPendingAfter = (candidateId: string): SynopsisDraftItem | null => {
    const ordered = view?.items.filter((item) => isReviewDraft(item) && item.state === "pending") ?? [];
    if (ordered.length < 2) return null;
    const at = ordered.findIndex((item) => item.candidate.id === candidateId);
    return ordered[at + 1] ?? ordered[0] ?? null;
  };
  const decideAnyway = (item: SynopsisDraftItem) => {
    const a = mergeWithOf(item, []).find((option) => option.ref.kind === "current")?.ref ?? { kind: "current" as const };
    merge(item, { a, prompt: "", mode: "creative", brainstormer: false });
  };
  const baseDisplayGroups = showDrafts && filter !== "all" ? groups : allGroups;
  const displayedGroups = chapterNavigation.view === "one" && chapterNavigation.selectedKey
    ? (() => {
        const found = baseDisplayGroups.find((group) => group.key === chapterNavigation.selectedKey) ?? allGroups.find((group) => group.key === chapterNavigation.selectedKey);
        return found ? [found] : [];
      })()
    : baseDisplayGroups;
  const numberedNavigationItems = chapterNavigation.chapters.filter((chapter) => chapter.number !== undefined);
  const selectedNavigation = chapterNavigation.chapters.find((chapter) => chapter.key === chapterNavigation.selectedKey) ?? chapterNavigation.chapters[0];
  const selectedPosition = selectedNavigation?.number === undefined ? -1 : numberedNavigationItems.findIndex((chapter) => chapter.number === selectedNavigation.number);
  const openOneChapter = () => {
    const selected = chapterNavigation.selectedKey ?? chapterNavigation.chapters.find((chapter) => chapter.unresolved)?.key ?? chapterNavigation.chapters[0]?.key;
    if (selected) chapterNavigation.selectChapter(selected);
  };
  const chapterControls = (position: "top" | "bottom") => chapterNavigation.view === "one" && selectedNavigation ? (
    <div data-studio-chapter-controls={position} className="flex flex-wrap items-center gap-2 rounded-lg border border-layer bg-muted/30 p-2 text-sm">
      <Button type="button" size="sm" variant="outline" data-studio-chapter-previous onClick={chapterNavigation.previous}>{t("compare.view.chapterPrevious")}</Button>
      <span className="px-1 font-medium tabular-nums" data-studio-chapter-position>
        {selectedNavigation.number === undefined ? t("compare.view.bookPosition", { current: chapterNavigation.chapters.findIndex((chapter) => chapter.key === selectedNavigation.key) + 1, total: chapterNavigation.chapters.length }) : t("compare.view.chapterPosition", { current: selectedPosition + 1, total: numberedNavigationItems.length })}
      </span>
      <Button type="button" size="sm" variant="outline" data-studio-chapter-next onClick={chapterNavigation.next}>{t("compare.view.chapterNext")}</Button>
      {numberedNavigationItems.length > 0 && <label className="flex items-center gap-2">
        <span>{t("compare.view.jumpChapter")}</span>
        <select data-studio-chapter-jump className="min-h-9 rounded-md border border-field bg-background px-2" value={selectedNavigation.number ?? ""} onChange={(event) => { if (event.target.value) chapterNavigation.selectChapterNumber(Number(event.target.value)); }}>
          <option value="" disabled>{t("compare.view.jumpPlaceholder")}</option>
          {numberedNavigationItems.map((chapter) => <option key={chapter.key} value={chapter.number}>{chapter.number}</option>)}
        </select>
      </label>}
      <Button type="button" size="sm" variant="secondary" data-studio-next-choice onClick={chapterNavigation.nextChoice} disabled={!chapterNavigation.chapters.some((chapter) => chapter.unresolved)}>{t("compare.view.nextChoice")}</Button>
    </div>
  ) : null;
  const resolutionPanelProps = {
    bookId: book.id,
    job: resolutionJob!,
    navigate: true,
    deciding: busy !== null || Object.values(directors).some((state) => state.status === "asking" || state.status === "ready"),
    decisionBusy: busy !== null || Object.keys(versionBusy).length > 0,
    followLive: chapterNavigation.followLive,
    onFollowLiveChange: chapterNavigation.setFollowLive,
    onNavigate: (candidateId: string) => { const item = itemFor(candidateId); if (item) revealCandidate(item); },
    onDecideAnyway: (candidateId: string) => { const item = itemFor(candidateId); if (item) decideAnyway(item); },
    onGoNext: (candidateId: string) => { const nextItem = nextPendingAfter(candidateId); if (nextItem) revealCandidate(nextItem); },
  };

  return (
    <section id={id} aria-labelledby={headingId} data-synopsis-drafts="" className="min-w-0 space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold">
        <GitCompareArrows className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />{t("compare.synopsis.title")}
      </h2>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("compare.synopsis.intro")}</p>
      {resolutionJob && <div className="lg:hidden"><ResolutionProgressResponsive {...resolutionPanelProps} /></div>}
      <div className={resolutionJob ? "min-w-0 space-y-3 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-4 lg:space-y-0" : "min-w-0 space-y-3"}>
      <div className="min-w-0 space-y-3">
      {redoJob && (
        <RedoJobBanner
          title={t("compare.redo.banner.title", { chapters: redoWords(redoJob.targets) })}
          chapters={bannerChapters}
          busy={busy !== null}
          onCompare={(key) => setPairOpen({ kind: "job", start: key })}
          onCompareAll={() => setPairOpen({ kind: "job", start: bannerChapters.find((chapter) => chapter.state === "ready")?.key ?? bannerChapters[0]?.key ?? "" })}
          onDismiss={() => setRedoJob(null)}
        />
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
              setRedoJob({ targets: info.targets, runIds: info.runIds, previous: redo.previous });
              onChanged?.();
            }}
          />
        </Suspense>
      )}
      {pairOpen && view && pairChapters.length > 0 && (
        <Suspense fallback={null}>
          <DraftPairDialog
            open
            onOpenChange={(next) => { if (!next) setPairOpen(null); }}
            source={source}
            host={host}
            language={language}
            view={view}
            chapters={pairChapters}
            start={pairOpen.start}
            reload={load}
            onChanged={onChanged}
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
          {consolidationCount > 0 && (
            <div data-drafts-consolidate="" role="note" className="space-y-2 rounded-lg border border-amber-700/30 bg-amber-500/10 p-3 text-sm dark:border-amber-300/30">
              <p className="font-medium">{t("compare.consolidate.title", { count: consolidationCount })}</p>
              <p className="text-muted-foreground">{t("compare.consolidate.detail")}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" data-consolidate-confirm={confirmConsolidation ? "yes" : "no"} disabled={busy !== null} onClick={() => confirmConsolidation ? void consolidate() : setConfirmConsolidation(true)}>{busy === "consolidate" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{t(confirmConsolidation ? "compare.consolidate.confirm" : "compare.consolidate.action")}</Button>
                {confirmConsolidation && <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setConfirmConsolidation(false)}>{t("compare.consolidate.cancel")}</Button>}
              </div>
            </div>
          )}
          {pendingSummary.toChoose > 0 && <p data-drafts-to-decide="" className="text-sm font-medium">{t("compare.view.toDecide", { count: pendingSummary.toChoose, drafts: pendingSummary.drafts })}</p>}
          {chapterNavigation.chapters.length > 0 && <div data-studio-chapter-view="" role="group" aria-label={t("compare.view.chapterView")} className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant={chapterNavigation.view === "all" ? "default" : "outline"} aria-pressed={chapterNavigation.view === "all"} data-studio-chapters-all className="h-auto whitespace-normal" onClick={chapterNavigation.showAll}>{t("compare.view.allChapters")}</Button>
            <Button type="button" size="sm" variant={chapterNavigation.view === "one" ? "default" : "outline"} aria-pressed={chapterNavigation.view === "one"} data-studio-chapters-one className="h-auto whitespace-normal" onClick={openOneChapter}>{t("compare.view.oneChapter")}</Button>
          </div>}
          {chapterControls("top")}
          <div data-drafts-view-controls="" className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-layer px-3 py-2 text-sm [@media(pointer:fine)]:min-h-9 [@media(pointer:fine)]:py-1.5">
              <input type="checkbox" data-show-drafts="" className="h-4 w-4 accent-primary" checked={showDrafts} onChange={(event) => { setShowDrafts(event.target.checked); setShowResolvedDrafts(event.target.checked); if (!event.target.checked) setSelected(new Set()); }} />
              {t("compare.view.showDrafts", { count: pendingDrafts.length })}
            </label>
            <label className={`flex min-h-11 items-center gap-2 rounded-md border border-layer px-3 py-2 text-sm [@media(pointer:fine)]:min-h-9 [@media(pointer:fine)]:py-1.5 ${previousCount ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`}>
              <input type="checkbox" data-show-previous="" className="h-4 w-4 accent-primary" checked={showPrevious && previousCount > 0} disabled={previousCount === 0} onChange={(event) => setShowPrevious(event.target.checked)} />
              {t("compare.view.showPrevious")}
            </label>
          </div>
          {showDrafts && (
            <>
              <div data-drafts-filters="" role="group" aria-label={t("compare.filter.label")} className="flex flex-wrap gap-2">
                {SYNOPSIS_FILTERS.map((entry) => (
                  <Button key={entry} type="button" size="sm" variant={filter === entry ? "default" : "outline"} data-drafts-filter={entry} aria-pressed={filter === entry} className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={() => { setFilter(entry); if (entry === "previous") { setShowPrevious(true); setShowDrafts(false); } }}>
                    {t(FILTER[entry])}
                    <span className="rounded-full border border-current/30 px-1.5 text-xs tabular-nums">{entry === "toChoose" ? pendingSummary.toChoose : counts[entry]}</span>
                    {entry === "toChoose" && pendingSummary.drafts > 0 && <span className="text-xs opacity-80">{t("compare.filter.drafts", { count: pendingSummary.drafts })}</span>}
                  </Button>
                ))}
              </div>
              <SynopsisBulkBar shown={shown} selectedCount={selectedItems.length} allShownSelected={allShownSelected} onSelectShown={selectShown} plan={plan} results={results} busy={busy !== null} directorReady={directorApplicable.length} labelOf={labelOf} onAsk={askBulk} onConfirm={() => void confirmBulk()} onCancel={() => setPlan(null)} onApplyDirector={() => void applyDirectorBulk()} />
              {groups.length === 0 && <p data-drafts-none-shown="" className="text-sm text-muted-foreground">{t("compare.synopsis.emptyFilter")}</p>}
            </>
          )}
          <ol className="space-y-5" aria-label={t("compare.synopsis.title")}>
            {displayedGroups.map((group) => {
              const all = view.groups.find((entry) => entry.key === group.key)?.items ?? group.items;
              const active = all.find((entry) => entry.active) ?? all[0];
              const outlineChapter = group.kind === "chapter" ? view.outline.chapters.find((chapter) => chapter.number === group.number) : undefined;
              const outlineEntry = group.kind === "book" ? view.outline.book : outlineChapter;
              const outlineVersion = outlineEntry ? { title: outlineEntry.title, body: outlineEntry.body, ...(outlineChapter?.ghostwriter ? { ghostwriter: outlineChapter.ghostwriter } : {}), ...(outlineEntry.frontmatter && typeof outlineEntry.frontmatter.design === "object" && outlineEntry.frontmatter.design !== null ? { design: outlineEntry.frontmatter.design as Record<string, unknown> } : {}) } : null;
              const activeDisplay = active ? activeVersion(active) : outlineVersion;
              const previous = previousDraftOf(all);
              const choices = group.items.filter((entry) => isReviewDraft(entry) || (showPrevious && entry.candidate.origin === "previous"));
              const comparable = showResolvedDrafts ? choices : choices.filter((entry) => entry.state === "pending" || entry.state === "stale" || draftChoices[group.key] === entry.candidate.id);
              const selectedChoice = comparable.find((entry) => entry.candidate.id === draftChoices[group.key]);
              const item = selectedChoice ?? draftChoiceOf(comparable) ?? [...comparable].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at))[0] ?? null;
              const groupPending = pendingCounts(all);
              const groupLabel = group.kind === "book" ? t("compare.synopsis.book") : t("compare.synopsis.chapter", { number: group.number ?? 0 });
              return (
                <li key={group.key} data-drafts-group={group.key} tabIndex={-1} aria-labelledby={`${headingId}-group-${group.key}`} className="min-w-0 scroll-mt-24 space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 id={`${headingId}-group-${group.key}`} className="min-w-0 break-words text-base font-semibold">{groupLabel}{group.kind === "chapter" && group.title ? ` · ${group.title}` : ""}</h3>
                      {groupPending.toChoose > 0 && <span data-group-drafts-to-decide="" className="rounded-full border border-amber-700/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-900 dark:border-amber-300/30 dark:text-amber-100">{t("compare.view.groupDrafts", { count: groupPending.drafts })}</span>}
                    </div>
                    {showDrafts && offersPair(all) && <Button type="button" size="sm" variant="outline" data-pair-open={group.key} className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" disabled={busy !== null} onClick={() => openGroupPair(group.key)}><GitCompareArrows aria-hidden="true" />{t(group.kind === "book" ? "compare.pair.openBook" : "compare.pair.open")}</Button>}
                  </div>
                  {showDrafts && comparable.length > 1 && (
                    <label className="block text-sm font-medium">{t("compare.view.chooseDraft")}
                      <select data-draft-select={group.key} className="mt-1 min-h-11 w-full rounded-md border border-field bg-background px-3 [@media(pointer:fine)]:min-h-9" value={item?.candidate.id ?? ""} onChange={(event) => setDraftChoices((current) => ({ ...current, [group.key]: event.target.value }))}>
                        {[...comparable].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at)).map((choice) => <option key={choice.candidate.id} value={choice.candidate.id}>{formatDateTime(choice.candidate.created_at)} · {choice.candidate.title || choice.candidate.id}</option>)}
                      </select>
                    </label>
                  )}
                  {showDrafts && item ? (
                    <ul className="space-y-3">
                      <SynopsisDraftCard key={item.candidate.id} item={item} siblings={all.filter((other) => other.candidate.id !== item.candidate.id)} label={labelOf(item)} decisionsReadable={view.decisions.readable} selected={selected.has(item.candidate.id)} onSelect={(on) => select(item.candidate.id, on)} busy={busy !== null} working={busy === item.candidate.id} outcome={outcomes[item.candidate.id] ?? null} director={directors[item.candidate.id] ?? null} versionsHref={versionsHref ?? `/app/books/${encodeURIComponent(book.id)}/planning/studio`} onKeep={() => void keep(item)} onUse={(approved) => void adopt(item, approved)} onDirector={() => director(item)} onApplyDirector={(approved) => applyDirector(item, approved)} onCloseDirector={() => setDirectors((previous) => without(previous, item.candidate.id))} onDecideDirectorAnyway={() => decideAnyway(item)} onDirectorGoNext={nextPendingAfter(item.candidate.id) ? () => { const next = nextPendingAfter(item.candidate.id); if (next) revealCandidate(next); } : undefined} onCombine={(version) => combine(item, version)} onAgain={() => void again(item)} onMerge={(ask) => merge(item, ask)} onRegenerate={(prompt) => regenerate(item, prompt)} onReaders={() => askReaders(item)} onRedo={() => void openRedo([item])} mergeWith={mergeWithOf(item, all.filter((other) => other.candidate.id !== item.candidate.id))} versionBusy={versionBusy[item.candidate.id] ?? null} progress={progress[item.candidate.id] ?? null} readers={readers[item.candidate.id] ?? null} pending={pendingOf(item)} continuing={continuing} onContinue={(operation) => continueOne(item, operation)} onReload={() => { setOutcomes((previous) => without(previous, item.candidate.id)); void load(); }} />
                    </ul>
                  ) : showPrevious && previous ? (
                    <SideBySide kind="draft" left={{ version: "previous", label: t("compare.version.previous"), children: <VersionBody version={draftVersion(previous)} empty={t("compare.version.emptyText")} /> }} right={{ version: "active", label: t("compare.version.active"), children: <VersionBody version={activeVersion(active!)} empty={t("compare.version.noEntry")} /> }} />
                  ) : (
                    <div data-active-only="" role="group" aria-label={t("compare.version.active")} className="min-w-0 rounded-lg border-l-4 border-primary/60 bg-primary/5 p-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-primary">{t("compare.version.active")}</p>
                      <VersionBody version={activeDisplay} empty={t("compare.version.noEntry")} />
                    </div>
                  )}
                  {all.filter((entry) => !showDrafts || !item || entry.candidate.id !== item.candidate.id).map((entry) => (
                    <span key={entry.candidate.id} tabIndex={-1} aria-hidden="true" data-draft-candidate={entry.candidate.id} data-draft-state={entry.state} data-draft-origin={entry.candidate.origin} className="sr-only" onFocus={() => revealCandidate(entry)}>
                      {outcomes[entry.candidate.id] ? <span data-draft-outcome={outcomes[entry.candidate.id].kind}>{t("compare.synopsis.reviewComplete")}</span> : labelOf(entry)}
                    </span>
                  ))}
                </li>
              );
            })}
          </ol>
          {chapterControls("bottom")}
        </>
      )}
      </div>
      {resolutionJob && <div className="hidden lg:block"><ResolutionProgressResponsive {...resolutionPanelProps} /></div>}
      </div>
    </section>
  );
}

export { SynopsisDraftsCompare };
