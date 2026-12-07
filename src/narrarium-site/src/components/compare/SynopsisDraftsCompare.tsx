import { Suspense, lazy, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, GitCompareArrows, History, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { BookConflictError, consolidateSynopsisDrafts, decisionConflictText, loadVersionComparisons, planSynopsisDraftCleanup, reexaminedMergeProvenance, sameVersionRef, type BookFileChange, type DecisionConflict, type DirectorVersionChoice, type PendingVersionOperation, type SynopsisDraftCleanup, type SynopsisResolveAdoptMode, type SynopsisResolveBy, type VersionComparisonRecord, type VersionMergeStep } from "narrarium-engine";
import "@/i18n/compare";
import "@/i18n/versionActions";
import "@/i18n/shell";
import { Button } from "@/components/ui/button";
import { ApproveEntriesDialog } from "@/components/environment/ApproveEntriesDialog";
import { useUnsavedEntries } from "@/environment/bookActivity";
import { designReadiness, waitingSynopsisDrafts, type DesignEntryReadiness } from "@/environment/designReadiness";
import { noteBookUnitsChanged, useBookUnits } from "@/environment/useBookUnits";
import { SynopsisBulkBar, type BulkResult, type DirectorAdviceCounts } from "@/components/compare/SynopsisBulkBar";
import { useDirectorStart } from "@/autopilot/useDirectorStart";
import { RedoJobBanner, type RedoBannerChapter } from "@/components/compare/RedoJobBanner";
import { SynopsisDraftCard, cardOutcomeText } from "@/components/compare/SynopsisDraftCard";
import { VersionBody } from "@/components/compare/VersionColumns";
import type { DirectorAskedBy, DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import type { VersionActionId, VersionMergeAsk, VersionMergeOption } from "@/components/compare/VersionActionBar";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import { lastLoopOf, redoTargetOf, type LastLoop, type RedoTarget } from "@/editorial/redoLoop";
import { offersPair, pairDefaults, redoChapterStates, type PairChapter, type RedoJob } from "@/compare/draftPair";
import { formatDateTime } from "@/autopilot/format";
import { scrollBehavior } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { askDirectorVersionChoice, type DirectorAsk } from "@/compare/directorChoice";
import { versionUnitInstructions } from "@/narrarium/unitInstructions";
import { continueOperation, keepDirectorChoice, loadPendingOperations, mergedInputsChanged, runVersionMerge, runVersionReaders, runVersionRegeneration, type VersionActionsHost } from "@/compare/versionActions";
import { pendingProseChapters } from "@/compare/proseCompareModel";
import {
  DRAFTS_HISTORY,
  DRAFTS_VIEWS,
  activeVersion,
  combinedChange,
  compareAgainChanges,
  directorChoiceApplicable,
  draftAdoption,
  draftsInMode,
  isReviewDraft,
  keepChanges,
  loadSynopsisDrafts,
  olderPendingCount,
  pickDraft,
  planBulk,
  planDirectorJob,
  shelfCounts,
  shelfOf,
  versionUnitOf,
  type BulkAction,
  type BulkPlan,
  type CombinedVersion,
  type DirectorJobPlan,
  type DraftsHistory,
  type DraftsMode,
  type SynopsisDraftGroup,
  type SynopsisDraftItem,
  type SynopsisDraftsView,
} from "@/compare/synopsisCompareModel";
import { commitWithJournal } from "@/outline/outlineJournal";
import { asChangeSet, mergeOutcome, messageOf, outcomeOfError, readersOutcome, synopsisWhere, useDraftCommit, type CardOutcome } from "@/compare/synopsisActions";
import type { OutlineSource } from "@/outline/outlineSource";
import { useSettingsStore } from "@/store/settingsStore";
import { triggerOfficialRepositoryCheckpoint } from "@/store/repositorySyncStore";
import { useProposalsResolution } from "@/autopilot/proposalsResolution";
import { ResolutionProgressPanel } from "@/components/autopilot/ResolutionProgressPanel";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { advanceStudioChoiceAfterDecision, clearStudioChapterNavigation, publishStudioChapterNavigation, selectStudioChapter, studioNavigationItems, studioProgress, useStudioChapterNavigation, type StudioChapterNavigationItem } from "@/outline/studioChapterNavigation";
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
  /** Where the versions of the Synopsis are (the Studio's history); default: the versions of the Studio of the book. */
  versionsHref?: string;
  /** The id of the section, for the links to it. */
  id?: string;
  /** The written chapters of the book, for the launcher «Redo the loop» opens (what it estimates); default: none. */
  written?: readonly EditorialWrittenChapter[];
}

const VIEW = { pending: "compare.view.modes.pending", book: "compare.view.modes.book", previous: "compare.view.modes.previous" } as const;
const HISTORY = { adopted: "compare.maintenance.modes.adopted", kept: "compare.maintenance.modes.kept", stale: "compare.maintenance.modes.stale" } as const;
const EMPTY = { pending: "compare.view.empty.pending", book: "compare.view.empty.book", previous: "compare.view.empty.previous", history: "compare.view.empty.history" } as const;
const DECIDED_OUTCOMES = new Set<CardOutcome["kind"]>(["kept", "directorKept", "used", "directorUsed"]);
/** The width from which the progress of a resolution stands beside the drafts (Tailwind's `lg`). */
const WIDE = "(min-width: 1024px)";

/** The Director's advice for a draft, from a resolution of the proposals: its choice, and where it was asked. */
interface JobAdvice {
  choice: DirectorVersionChoice;
  host: "browser" | "server";
  /** The resolution it came from (a closed advice comes back only with another resolution). */
  job: string;
}

/** What «Delete the drafts already decided» did: the drafts deleted by kind, the ones of the kinds asked that were kept (another draft refers to them, or an operation may still use them), or why nothing was. */
type CleanupOutcome =
  | { kind: "done"; decided: number; previous: number; pending: number; kept: number }
  | { kind: "conflict" }
  | { kind: "failed"; message: string };

/** The message of the commit of a clean-up: what it deleted, by kind. */
function cleanupMessage(plan: Pick<SynopsisDraftCleanup, "decided" | "previous" | "pending">): string {
  const total = plan.decided.length + plan.previous.length + plan.pending.length;
  const plural = (count: number) => (count === 1 ? "" : "s");
  if (!plan.previous.length && !plan.pending.length) return `Synopsis: delete ${total} decided draft${plural(total)}`;
  const parts = [`${plan.decided.length} decided`, ...(plan.previous.length ? [`${plan.previous.length} previous version${plural(plan.previous.length)}`] : []), ...(plan.pending.length ? [`${plan.pending.length} still to decide`] : [])];
  return `Synopsis: delete ${total} draft${plural(total)} (${parts.join(", ")})`;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

const isHistory = (mode: DraftsMode): mode is DraftsHistory => (DRAFTS_HISTORY as readonly string[]).includes(mode);

/** The drafts of a chapter a mode offers to choose: what waits (in «To decide» and «The whole book»), the versions a use replaced, or a part of the history. */
const choicesOf = (group: SynopsisDraftGroup, mode: DraftsMode) => draftsInMode(group.items, mode);

/**
 * The drafts of the Synopsis (what an editorial run, the autopilot, Brainstorming or the author proposed, never applied on its own), each next to the entry
 * it would replace: the active one on the left, the draft on the right (one above the other on a phone). One switch says what the list shows — the chapters
 * whose drafts wait («To decide»), every chapter of the book, or the entries a use replaced — and the history of what was decided is kept apart, with the
 * tidying up (the older drafts set aside, the drafts already decided deleted). For each draft the author keeps the current entry, uses the draft (the Synopsis and
 * the Bible kept first as a version to restore), lets the Director choose (a call from this browser; its recommendation is applied only with one more click), or
 * writes a third version; or does it for the drafts selected, after a summary. For the drafts selected the Director decides in a resolution of the proposals,
 * carried out by the autopilot where the book's work runs: its advice comes back on the cards, applied draft by draft or all together. What the panel shows is
 * what the book says after each commit.
 */
export default function SynopsisDraftsCompare({ book, branch, source, refreshKey, language = "en", onChanged, versionsHref, id = "synopsis-drafts", written = [] }: SynopsisDraftsCompareProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const settings = useSettingsStore((state) => state.settings);
  const resolutionJob = useProposalsResolution((state) => state.jobs[book.id]);
  const chapterNavigation = useStudioChapterNavigation(book.id);
  // What changes the drafts is told to the host and to every other reader of the book (the card and the Synopsis read the drafts again).
  const announceChanged = useCallback(() => {
    noteBookUnitsChanged(source);
    onChanged?.();
  }, [source, onChanged]);
  const wide = useMediaQuery(WIDE);
  const { commands } = useAutopilotActions(book.id);
  const readResolution = useRef(commands.readResolveProposals);
  readResolution.current = commands.readResolveProposals;
  const [view, setView] = useState<SynopsisDraftsView | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [loadError, setLoadError] = useState("");
  // What the list shows: the author's choice, or (until there is one) what waits when something does, and the whole book otherwise.
  const [chosenMode, setChosenMode] = useState<DraftsMode | null>(null);
  // The chapters the author decided while this list was open: they stay in it, with what was done, until the list changes what it shows.
  const [pinned, setPinned] = useState<ReadonlyMap<string, string>>(new Map());
  const [announcement, setAnnouncement] = useState("");
  const [prose, setProse] = useState<Array<{ slug: string; title: string }>>([]);
  const [draftChoices, setDraftChoices] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<Record<string, CardOutcome>>({});
  const [confirmKeepNewest, setConfirmKeepNewest] = useState(false);
  const [directors, setDirectors] = useState<Record<string, DirectorPanelState>>({});
  const [plan, setPlan] = useState<BulkPlan | DirectorJobPlan | null>(null);
  const [results, setResults] = useState<BulkResult[] | null>(null);
  // «Let the Director decide»: the request on its way, and why it was refused.
  const directorWhere = useDirectorStart(book.id, book);
  const directorStarting = directorWhere.starting;
  // The Director's advice of a resolution of the proposals, kept for this visit (the job may be closed: its advice stays on the drafts it is about), and the advice the author closed.
  const [jobAdvice, setJobAdvice] = useState<Record<string, JobAdvice>>({});
  const [dismissedAdvice, setDismissedAdvice] = useState<Readonly<Record<string, string>>>({});
  // «Delete the drafts already decided»: what the book has of each kind, the confirmation with its options, and what was done.
  const [cleanupAvailable, setCleanupAvailable] = useState<SynopsisDraftCleanup["available"] | null>(null);
  const [cleanupCountError, setCleanupCountError] = useState("");
  const [cleanupConfirm, setCleanupConfirm] = useState<{ previous: boolean; pending: boolean } | null>(null);
  const [cleanupOutcome, setCleanupOutcome] = useState<CleanupOutcome | null>(null);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const cleanupTitleRef = useRef<HTMLParagraphElement | null>(null);
  const cleanupOutcomeRef = useRef<HTMLParagraphElement | null>(null);
  const sequence = useRef(0);
  const revealTimer = useRef<number | undefined>(undefined);
  const directorsRef = useRef(directors);
  directorsRef.current = directors;
  const historyRef = useRef<HTMLDivElement | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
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
      // The chapters whose prose has a proposal to choose: said in one line, with the way to each.
      const proposals = store ? await pendingProseChapters(store).catch(() => []) : [];
      if (mine !== sequence.current) return null;
      setPendingOperations(stopped.filter((operation) => operation.level === "design"));
      const latest: Record<string, VersionComparisonRecord> = {};
      for (const record of kept) {
        if (record.judge !== "readers" || record.level !== "design" || record.b.ref.kind !== "candidate" || record.a.ref.kind !== "current") continue;
        if (!latest[record.b.ref.id]) latest[record.b.ref.id] = record;
      }
      setReaders((previous) => ({ ...latest, ...previous }));
      setProse(proposals);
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
  // A resolution writes its choices in the book when it ends: the drafts are read again then.
  useEffect(() => {
    if (resolutionJob?.state === "done" || resolutionJob?.state === "cancelled" || resolutionJob?.state === "failed") {
      void load();
      noteBookUnitsChanged(source);
    }
  }, [resolutionJob?.state, load, source]);
  // What the Director advised in a resolution of the proposals (a draft it compared and left to the author): kept for this visit on the draft it is about, for as long as that draft waits.
  const advised = (resolutionJob?.result?.drafts ?? []).filter((draft) => draft.outcome === "left" && draft.choice);
  const advisedKey = advised.map((draft) => `${draft.id}:${draft.choice!.choice}:${draft.choice!.rationale}`).join("\n");
  const resolutionIdentity = resolutionJob ? resolutionJob.jobId ?? resolutionJob.startedAt ?? "" : "";
  const resolutionHost = resolutionJob?.host === "server" ? "server" : "browser";
  useEffect(() => {
    const drafts = (useProposalsResolution.getState().jobs[book.id]?.result?.drafts ?? []).filter((draft) => draft.outcome === "left" && draft.choice);
    if (!drafts.length) return;
    setJobAdvice((previous) => ({ ...previous, ...Object.fromEntries(drafts.map((draft) => [draft.id, { choice: draft.choice!, host: resolutionHost, job: resolutionIdentity }])) }));
  }, [advisedKey, book.id, resolutionHost, resolutionIdentity]);
  const jobRunning = resolutionJob?.state === "running";

  // A reading or queued scroll that ends after the panel is gone changes nothing.
  useEffect(() => () => {
    sequence.current += 1;
    if (revealTimer.current !== undefined) window.clearTimeout(revealTimer.current);
  }, []);

  const navigationItems = useMemo(() => (view ? studioNavigationItems(view, resolutionJob) : []), [view, resolutionJob]);
  const navigationOf = useMemo(() => new Map(navigationItems.map((item) => [item.key, item])), [navigationItems]);
  // The entry of each chapter in Design (approved or not) beside its drafts: the same readiness the card and the Synopsis use, over the drafts this view read.
  const units = useBookUnits(source, { refreshKey });
  const unsavedList = useUnsavedEntries(book.id);
  const entryReadiness = useMemo(() => {
    if (!view) return new Map<string, DesignEntryReadiness>();
    const entries = view.outline.chapters;
    const waiting = waitingSynopsisDrafts(view.items.map((item) => item.candidate), entries);
    const rows = designReadiness({ entries, ledger: units.ledgers.design, waiting, unsaved: new Set(unsavedList) }).entries;
    return new Map(rows.map((row) => [String(row.entry.number), row]));
  }, [view, units.ledgers.design, unsavedList]);
  const [approvingEntry, setApprovingEntry] = useState<DesignEntryReadiness | null>(null);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalFailure, setApprovalFailure] = useState<string | null>(null);
  const approveEntry = async () => {
    const row = approvingEntry;
    if (!row) return;
    setApprovalBusy(true);
    setApprovalFailure(null);
    try {
      await units.consolidate("design", [row.unit]);
      announceChanged();
    } catch (error) {
      setApprovalFailure(`${t("environments.consolidation.failed")} ${error instanceof Error ? error.message : String(error)}`);
      void units.reload();
    } finally {
      setApprovalBusy(false);
      setApprovingEntry(null);
    }
  };
  const counted = useMemo(() => studioProgress(navigationItems), [navigationItems]);
  const shelves = useMemo(() => shelfCounts(view?.items ?? []), [view]);
  const olderCount = useMemo(() => olderPendingCount(view?.groups ?? []), [view]);
  const mode: DraftsMode = chosenMode ?? (counted.toDecide > 0 || pinned.size > 0 ? "pending" : "book");
  const allGroups = useMemo(() => {
    if (!view) return [];
    const existing = new Map(view.groups.map((group) => [group.key, group]));
    const chapters = view.outline.chapters.map((chapter) => existing.get(String(chapter.number)) ?? { key: String(chapter.number), kind: "chapter" as const, number: chapter.number, title: chapter.title, items: [] });
    const extra = view.groups.filter((group) => group.kind === "chapter" && !chapters.some((chapter) => chapter.key === group.key));
    return existing.has("book") ? [existing.get("book")!, ...chapters, ...extra] : [...chapters, ...extra];
  }, [view]);
  // The chapters the list shows: those that wait (with the ones just decided), every chapter, or those that have what the mode asks for.
  const listGroups = useMemo(() => {
    if (mode === "book") return allGroups;
    if (mode === "pending") return allGroups.filter((group) => navigationOf.get(group.key)?.unresolved || pinned.has(group.key));
    return allGroups.filter((group) => choicesOf(group, mode).length > 0);
  }, [allGroups, mode, navigationOf, pinned]);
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
  const displayedGroups = chapterNavigation.view === "one" && chapterNavigation.selectedKey
    ? (() => {
        const found = listGroups.find((group) => group.key === chapterNavigation.selectedKey) ?? allGroups.find((group) => group.key === chapterNavigation.selectedKey);
        return found ? [found] : [];
      })()
    : listGroups;
  // The draft each chapter shows as a card in this mode (none: the chapter shows its entry). A chapter the author just decided, with nothing left to choose in it, shows its entry with what was done.
  const groupDisplay = (group: SynopsisDraftGroup) => {
    const waiting = mode === "pending" || mode === "book";
    const choices = choicesOf(group, mode);
    const decidedNow = waiting && !choices.length ? pinned.get(group.key) : undefined;
    return { choices, decidedNow, item: pickDraft(choices, draftChoices[group.key]) };
  };
  const shownCards = displayedGroups.flatMap((group) => {
    const { item } = groupDisplay(group);
    return item ? [item] : [];
  });
  // What can stay selected: the drafts the chapters of this mode offer (the one of each chapter on screen, and the others of its menu), also while one chapter at a time is shown.
  const selectableIds = listGroups.flatMap((group) => groupDisplay(group).choices.map((item) => item.candidate.id)).join("\n");
  const selectedItems = useMemo(() => (view ? view.items.filter((item) => selected.has(item.candidate.id)) : []), [view, selected]);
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

  // The selection is of what the list offers: a draft that leaves it (another view, a choice made, a draft set aside) leaves the selection too.
  useEffect(() => {
    const offered = new Set(selectableIds ? selectableIds.split("\n") : []);
    setSelected((previous) => ([...previous].every((candidateId) => offered.has(candidateId)) ? previous : new Set([...previous].filter((candidateId) => offered.has(candidateId)))));
  }, [selectableIds]);

  // What a choice for several would do was read for the drafts selected then: another selection asks for it again.
  useEffect(() => {
    setPlan(null);
  }, [selected]);

  /** What the list shows, chosen by the author: the chapters just decided leave it, and so does the selection. */
  const setMode = (next: DraftsMode) => {
    setChosenMode(next);
    setPinned(new Map());
    setPlan(null);
  };

  const labelOf = useCallback((item: SynopsisDraftItem) => {
    if (item.candidate.target.kind === "book") return t("compare.synopsis.book");
    const number = item.candidate.target.number ?? 0;
    const title = item.active?.title || item.candidate.title;
    return title ? `${t("compare.synopsis.chapter", { number })} · ${title}` : t("compare.synopsis.chapter", { number });
  }, [t]);
  const where = (item: SynopsisDraftItem) => synopsisWhere(item.candidate);
  const lockTexts = (locks: readonly DecisionConflict[]) => locks.map((conflict) => decisionConflictText(conflict, i18n.language)).join(" ");

  /** Shows a draft: the list switches to where it is kept when it is not there, its chapter is opened when asked, and the card is brought into view with the focus. */
  const revealItem = (item: SynopsisDraftItem, navigate = true) => {
    const shelf = shelfOf(item);
    const target: DraftsMode = shelf === "pending" ? (mode === "book" ? "book" : "pending") : shelf ?? "book";
    if (target !== mode) setMode(target);
    if (navigate) chapterNavigation.selectChapter(item.group);
    setDraftChoices((previous) => ({ ...previous, [item.group]: item.candidate.id }));
    if (revealTimer.current !== undefined) window.clearTimeout(revealTimer.current);
    // State changes and expensive book reloads finish before the browser is asked to move. A newer request replaces this one.
    revealTimer.current = window.setTimeout(() => {
      revealTimer.current = undefined;
      const card = [...document.querySelectorAll<HTMLElement>("li[data-draft-candidate]")].find((node) => node.dataset.draftCandidate === item.candidate.id);
      card?.focus({ preventScroll: true });
      card?.scrollIntoView?.({ behavior: scrollBehavior(), block: "center" });
    }, 0);
  };

  /** What waits next after a decision: another draft of the same chapter, otherwise the first one of a later chapter in the order of the Synopsis (from the start again after the last). */
  const nextPendingIn = (fresh: SynopsisDraftsView, after: SynopsisDraftItem): SynopsisDraftItem | null => {
    const same = fresh.groups.find((group) => group.key === after.group);
    const left = same ? draftsInMode(same.items, "pending") : [];
    if (left.length) return left[0];
    const at = fresh.groups.findIndex((group) => group.key === after.group);
    const waiting = fresh.groups.filter((group) => draftsInMode(group.items, "pending").length > 0);
    const next = waiting.find((group) => fresh.groups.indexOf(group) > at) ?? waiting[0];
    return next ? draftsInMode(next.items, "pending")[0] ?? null : null;
  };

  const settle = async (item: SynopsisDraftItem, outcome: CardOutcome, wrote: boolean) => {
    const candidateId = item.candidate.id;
    setOutcomes((previous) => ({ ...previous, [candidateId]: outcome }));
    const decided = DECIDED_OUTCOMES.has(outcome.kind);
    if (decided) {
      setPinned((previous) => new Map(previous).set(item.group, candidateId));
      setAnnouncement(`${labelOf(item)}: ${cardOutcomeText(outcome, t)}`);
    }
    const fresh = await load();
    if (decided && fresh && !chapterNavigation.followLive) {
      const next = nextPendingIn(fresh, item);
      if (next) revealItem(next, false);
    }
    // The draft made again on the entry as it is now waits for a choice: it is shown among the drafts to decide.
    if (outcome.kind === "again" && fresh) {
      const remade = draftsInMode(fresh.groups.find((group) => group.key === item.group)?.items ?? [], "pending")[0];
      if (remade) {
        setAnnouncement(`${labelOf(item)}: ${cardOutcomeText(outcome, t)}`);
        revealItem(remade, false);
      }
    }
    if (wrote) announceChanged();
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
      await settle(item, outcome, outcome.kind !== "locked");
    } catch (error) {
      await settle(item, outcomeOfError(error), false);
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

  /** The Director's advice of a resolution of the proposals for a draft that still waits, unless the author closed it. */
  const adviceOf = (item: SynopsisDraftItem): JobAdvice | null => {
    const advice = jobAdvice[item.candidate.id];
    if (!advice || item.state !== "pending" || dismissedAdvice[item.candidate.id] === advice.job) return null;
    return advice;
  };
  /** What the card says of the Director: what it was asked from this browser, otherwise its advice from a resolution of the proposals. */
  const recommendationOf = (item: SynopsisDraftItem): DirectorPanelState | null => {
    const asked = directors[item.candidate.id];
    if (asked) return asked;
    const advice = adviceOf(item);
    return advice ? { status: "ready", choice: advice.choice } : null;
  };
  const askedByOf = (item: SynopsisDraftItem): DirectorAskedBy => {
    const advice = directors[item.candidate.id] ? null : adviceOf(item);
    return !advice ? "browser" : advice.host === "server" ? "jobServer" : "jobBrowser";
  };
  const closeDirector = (item: SynopsisDraftItem) => {
    const candidateId = item.candidate.id;
    setDirectors((previous) => without(previous, candidateId));
    const advice = jobAdvice[candidateId];
    if (advice) setDismissedAdvice((previous) => ({ ...previous, [candidateId]: advice.job }));
  };

  const applyDirector = (item: SynopsisDraftItem, approved: boolean) => {
    const asked = directorsRef.current[item.candidate.id];
    const advice = asked ? null : adviceOf(item);
    // The advice of a resolution is applied once it has ended: until then the resolution may still write the book.
    if (advice && jobRunning) return;
    const state = asked ?? (advice ? { status: "ready" as const, choice: advice.choice } : undefined);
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

  // ─── The drafts selected ──────────────────────────────────────────────────

  const askBulk = (action: BulkAction) => {
    if (!view) return;
    setResults(null);
    directorWhere.clearProblem();
    setPlan(action === "director" ? planDirectorJob(selectedItems) : planBulk(action, selectedItems, view.decisions.readable));
  };

  /**
   * «Let the Director decide»: a resolution of the proposals for exactly the drafts selected, by the Director (or the Director and the Brainstormer), recommending or applying its
   * valid choices as the author asked; the autopilot carries it out where the book's work runs. Its refusals (a personal server too old, the book busy) are said here.
   */
  const startDirector = async (current: DirectorJobPlan, by: SynopsisResolveBy, adoptMode: SynopsisResolveAdoptMode) => {
    if (directorStarting || jobRunning) return;
    const started = await directorWhere.start({ by, adoptMode, candidateIds: current.ids });
    if (!started) return;
    setPlan(null);
    setSelected(new Set());
    setAnnouncement(t("compare.directorJob.started", { count: current.judged.length }));
  };

  const skippedResults = (current: BulkPlan): BulkResult[] => current.skipped.map(({ item, reason }) => ({ id: item.candidate.id, label: labelOf(item), outcome: "skipped", detail: t(`compare.bulk.skip.${reason}`) }));

  const confirmBulk = async () => {
    if (!source || !view || !plan || plan.action === "director" || busy) return;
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
      announceChanged();
      await triggerOfficialRepositoryCheckpoint();
    }
  };

  /**
   * The Director's advice of a resolution that can be applied together, once the resolution has ended: never a draft that waits no more, a locked entry, a deletion or a move (those are
   * confirmed one by one), a choice it left to the author or a draft it says needs work (`directorChoiceApplicable`). Advice the author asked again from this browser is the card's.
   */
  const advisedItems = (view?.items ?? []).flatMap((item) => {
    const advice = directors[item.candidate.id] ? null : adviceOf(item);
    return advice ? [{ item, choice: advice.choice }] : [];
  });
  const directorApplicable = jobRunning ? [] : advisedItems.filter(({ item, choice }) => directorChoiceApplicable(item, choice));
  const adviceCounts: DirectorAdviceCounts | null = advisedItems.length ? {
    ready: directorApplicable.length,
    use: directorApplicable.filter(({ choice }) => choice.choice === "draft").length,
    keep: directorApplicable.filter(({ choice }) => choice.choice === "current").length,
    others: advisedItems.length - directorApplicable.length,
  } : null;

  const applyDirectorBulk = async () => {
    if (!source || !view || busy || jobRunning || !directorApplicable.length) return;
    const applying = directorApplicable;
    setBusy("bulk");
    setPlan(null);
    const now = new Date();
    const changes: BookFileChange[] = [];
    const done: BulkResult[] = [];
    const refused: BulkResult[] = [];
    let versionKept = false;
    let wrote = false;
    try {
      for (const { item, choice } of applying) {
        if (choice.choice === "current") {
          changes.push(...keepChanges(item, "director", now, choice.rationale));
          done.push({ id: item.candidate.id, label: labelOf(item), outcome: "kept" });
          continue;
        }
        try {
          const adoption = await draftAdoption(item, view, { by: "director", now, language, rationale: choice.rationale, keepVersion: !versionKept });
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
      setResults([...done, ...refused]);
      setSelected(new Set());
    } catch (error) {
      const detail = error instanceof BookConflictError ? t("compare.outcome.conflict") : messageOf(error);
      setResults(applying.map(({ item }): BulkResult => ({ id: item.candidate.id, label: labelOf(item), outcome: "failed", detail })));
    } finally {
      setBusy(null);
    }
    await load();
    if (wrote) {
      announceChanged();
      await triggerOfficialRepositoryCheckpoint();
    }
  };

  /** «Keep only the newest draft of each chapter»: the older proposals of a chapter are set aside in favour of its newest, in one commit, after a confirmation. */
  const keepNewest = async () => {
    if (!source || !store || busy || jobRunning) return;
    setBusy("tidy");
    try {
      const result = await consolidateSynopsisDrafts(store, { by: "author", now: new Date() });
      if (result.changes.length) await source.commit(result.changes, `Synopsis: keep the newest proposal for ${result.targets} targets`);
      setConfirmKeepNewest(false);
      await load();
      if (result.changes.length) announceChanged();
    } catch (error) {
      setLoadError(messageOf(error));
      setStatus("failed");
    } finally {
      setBusy(null);
    }
  };

  // ─── «Delete the drafts already decided» ──────────────────────────────────

  /** How many drafts of each kind the book has (decided, previous versions, still to decide): read when «History and tidying up» is open, and again after every reading of the drafts. */
  const countCleanup = useCallback(async () => {
    if (!store) return;
    try {
      const counted = await planSynopsisDraftCleanup(store, { language, now: new Date() });
      setCleanupAvailable(counted.available);
      setCleanupCountError("");
    } catch (error) {
      setCleanupCountError(messageOf(error));
    }
  }, [store, language]);
  useEffect(() => {
    if (maintenanceOpen) void countCleanup();
  }, [maintenanceOpen, view, countCleanup]);
  const cleanupAsked = cleanupConfirm !== null;
  useEffect(() => {
    if (cleanupAsked) cleanupTitleRef.current?.focus();
  }, [cleanupAsked]);

  /**
   * Deletes, in one commit, what the author confirmed: the drafts already decided, and the previous versions and the drafts still to decide when asked. The engine plans it again now
   * (`planSynopsisDraftCleanup`): a draft another one still refers to, or that an operation may still use, stays, and the outcome says so. Git keeps every file deleted.
   */
  const runCleanup = async () => {
    if (!source || !store || !cleanupConfirm || busy || jobRunning) return;
    const options = cleanupConfirm;
    setBusy("cleanup");
    setCleanupOutcome(null);
    let wrote = false;
    try {
      const planned = await planSynopsisDraftCleanup(store, { language, now: new Date(), previous: options.previous, pending: options.pending });
      const deleted = planned.decided.length + planned.previous.length + planned.pending.length;
      if (planned.changes.length) {
        await source.commit(planned.changes, cleanupMessage(planned));
        wrote = true;
      }
      const asked = planned.available.decided + (options.previous ? planned.available.previous : 0) + (options.pending ? planned.available.pending : 0);
      setCleanupOutcome({ kind: "done", decided: planned.decided.length, previous: planned.previous.length, pending: planned.pending.length, kept: Math.max(0, asked - deleted) });
      setCleanupConfirm(null);
    } catch (error) {
      setCleanupOutcome(error instanceof BookConflictError ? { kind: "conflict" } : { kind: "failed", message: messageOf(error) });
    } finally {
      setBusy(null);
    }
    await load();
    window.setTimeout(() => cleanupOutcomeRef.current?.focus(), 0);
    if (wrote) {
      announceChanged();
      await triggerOfficialRepositoryCheckpoint();
    }
  };

  // The box «Select all» says whether some of the drafts shown are selected.
  const someShownSelected = shownCards.some((item) => selected.has(item.candidate.id));
  const allShownSelected = shownCards.length > 0 && shownCards.every((item) => selected.has(item.candidate.id));
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someShownSelected && !allShownSelected;
  }, [someShownSelected, allShownSelected]);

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
  const selectShown = (on: boolean) => setSelected((previous) => {
    const next = new Set(previous);
    for (const item of shownCards) {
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
  const numberedNavigationItems = chapterNavigation.chapters.filter((chapter) => chapter.number !== undefined);
  const selectedNavigation = chapterNavigation.chapters.find((chapter) => chapter.key === chapterNavigation.selectedKey) ?? chapterNavigation.chapters[0];
  const selectedPosition = selectedNavigation?.number === undefined ? -1 : numberedNavigationItems.findIndex((chapter) => chapter.number === selectedNavigation.number);
  const openOneChapter = () => {
    const selected = chapterNavigation.selectedKey ?? chapterNavigation.chapters.find((chapter) => chapter.unresolved)?.key ?? chapterNavigation.chapters[0]?.key;
    if (selected) chapterNavigation.selectChapter(selected);
  };
  const chapterControls = (position: "top" | "bottom") => chapterNavigation.view === "one" && selectedNavigation ? (
    <div data-studio-chapter-controls={position} className="flex flex-wrap items-center gap-2 rounded-lg border border-layer bg-muted/30 p-2 text-sm">
      <Button type="button" size="sm" variant="outline" data-studio-chapter-previous className="h-auto min-h-11 whitespace-normal [@media(pointer:fine)]:min-h-9" onClick={chapterNavigation.previous}>{t("compare.view.chapterPrevious")}</Button>
      <span className="px-1 font-medium tabular-nums" data-studio-chapter-position>
        {selectedNavigation.number === undefined
          ? t("compare.view.bookPosition", { current: chapterNavigation.chapters.findIndex((chapter) => chapter.key === selectedNavigation.key) + 1, total: chapterNavigation.chapters.length })
          : t("compare.view.chapterPosition", { number: selectedNavigation.number, current: selectedPosition + 1, total: numberedNavigationItems.length })}
      </span>
      <Button type="button" size="sm" variant="outline" data-studio-chapter-next className="h-auto min-h-11 whitespace-normal [@media(pointer:fine)]:min-h-9" onClick={chapterNavigation.next}>{t("compare.view.chapterNext")}</Button>
      {numberedNavigationItems.length > 0 && <label className="flex items-center gap-2">
        <span>{t("compare.view.jumpChapter")}</span>
        <select data-studio-chapter-jump className="min-h-11 rounded-md border border-field bg-background px-2 [@media(pointer:fine)]:min-h-9" value={selectedNavigation.number ?? ""} onChange={(event) => { if (event.target.value) chapterNavigation.selectChapterNumber(Number(event.target.value)); }}>
          <option value="" disabled>{t("compare.view.jumpPlaceholder")}</option>
          {numberedNavigationItems.map((chapter) => <option key={chapter.key} value={chapter.number}>{chapter.number}</option>)}
        </select>
      </label>}
      <Button type="button" size="sm" variant="secondary" data-studio-next-choice className="h-auto min-h-11 whitespace-normal [@media(pointer:fine)]:min-h-9" onClick={chapterNavigation.nextChoice} disabled={!chapterNavigation.chapters.some((chapter) => chapter.unresolved)}>{t("compare.view.nextChoice")}</Button>
    </div>
  ) : null;
  const showJob = Boolean(resolutionJob && resolutionJob.state !== "idle");
  const resolutionPanelProps = {
    bookId: book.id,
    job: resolutionJob!,
    navigate: true,
    deciding: authorActing,
    decisionBusy: busy !== null || Object.keys(versionBusy).length > 0,
    followLive: chapterNavigation.followLive,
    onFollowLiveChange: chapterNavigation.setFollowLive,
    onNavigate: (candidateId: string) => { const item = itemFor(candidateId); if (item) revealCandidate(item); },
    onDecideAnyway: (candidateId: string) => { const item = itemFor(candidateId); if (item) decideAnyway(item); },
    onGoNext: (candidateId: string) => { const nextItem = nextPendingAfter(candidateId); if (nextItem) revealCandidate(nextItem); },
  };
  /** A word of where a chapter stands, beside its title, when it says more than the list does. */
  const stateChip = (state: StudioChapterNavigationItem | undefined, decidedNow: string | undefined) => {
    if (decidedNow) return <span data-group-state="decided" className="rounded-full border border-emerald-700/40 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-900 dark:border-emerald-300/40 dark:text-emerald-100">{t("studioNavigator.states.decided")}</span>;
    if (!state || state.state === "untouched") return null;
    if (state.state === "pending") return <span data-group-drafts-to-decide="" className="rounded-full border border-amber-700/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-900 dark:border-amber-300/30 dark:text-amber-100">{t("compare.view.groupDrafts", { count: state.drafts })}</span>;
    if (state.state === "decided" && mode !== "book") return null;
    return <span data-group-state={state.state} className={cn("rounded-full border px-2 py-0.5 text-xs", state.state === "decided" ? "border-emerald-700/40 bg-emerald-500/10 text-emerald-900 dark:border-emerald-300/40 dark:text-emerald-100" : state.state === "waiting" ? "border-amber-700/50 bg-amber-500/15 font-medium text-amber-950 dark:border-amber-300/50 dark:text-amber-100" : "border-sky-700/40 bg-sky-500/10 font-medium text-sky-950 dark:border-sky-300/40 dark:text-sky-100")}>{t(`studioNavigator.states.${state.state}`)}</span>;
  };
  /** What the entry of a chapter is in Design, said apart from its drafts: the chip, and «Approve the entry» when nothing holds it. */
  const entryControls = (group: { kind: string; key: string }) => {
    const row = group.kind === "chapter" ? entryReadiness.get(group.key) : undefined;
    if (!row || row.status === "empty" || row.status === "unreadable") return null;
    const kind = row.status === "consolidated" ? "approved" : row.state.flags.reopened ? "reopened" : row.state.phase === "consolidated" ? "modified" : "notApproved";
    return (
      <>
        <span data-group-entry={kind} className={cn("rounded-full border px-2 py-0.5 text-xs", kind === "approved" ? "border-emerald-700/40 bg-emerald-500/10 text-emerald-900 dark:border-emerald-300/40 dark:text-emerald-100" : "border-muted-foreground/40 text-muted-foreground")}>{t(`compare.entry.${kind}`)}</span>
        {row.status === "ready" && (
          <Button type="button" size="sm" variant="outline" data-group-approve-entry={row.entry.number} className="h-auto min-h-9 whitespace-normal text-left [@media(pointer:coarse)]:min-h-11" disabled={approvalBusy || Boolean(units.unreadableLedgers.design)} aria-label={t("compare.entry.approveFor", { number: row.entry.number })} onClick={() => { setApprovalFailure(null); setApprovingEntry(row); }}>
            {t("compare.entry.approve")}
          </Button>
        )}
      </>
    );
  };
  // What the tidying up waits for: a resolution of the proposals that may still write the drafts, or another choice being saved.
  const maintenanceBlocked = jobRunning ? t("compare.maintenance.blockedJob") : (busy !== null && busy !== "cleanup") || Object.keys(versionBusy).length > 0 || directorStarting ? t("compare.maintenance.blockedBusy") : null;
  const cleanupWanted = cleanupAvailable && cleanupConfirm ? cleanupAvailable.decided + (cleanupConfirm.previous ? cleanupAvailable.previous : 0) + (cleanupConfirm.pending ? cleanupAvailable.pending : 0) : 0;
  const cleanupOutcomeText = (outcome: CleanupOutcome): string => {
    if (outcome.kind === "conflict") return t("compare.maintenance.cleanup.conflict");
    if (outcome.kind === "failed") return t("compare.maintenance.cleanup.failed", { message: outcome.message });
    const total = outcome.decided + outcome.previous + outcome.pending;
    const parts = [
      ...(outcome.decided ? [t("compare.maintenance.cleanup.decided", { count: outcome.decided })] : []),
      ...(outcome.previous ? [t("compare.maintenance.cleanup.previousDone", { count: outcome.previous })] : []),
      ...(outcome.pending ? [t("compare.maintenance.cleanup.pendingDone", { count: outcome.pending })] : []),
    ];
    const said = total ? `${t("compare.maintenance.cleanup.done", { count: total })}: ${parts.join(", ")}.` : t("compare.maintenance.cleanup.nothing");
    return outcome.kept ? `${said} ${t("compare.maintenance.cleanup.kept", { count: outcome.kept })}` : said;
  };
  const cleanupLine = cleanupOutcome ? <p ref={cleanupOutcomeRef} tabIndex={-1} role="status" data-cleanup-outcome={cleanupOutcome.kind} className={cn("rounded break-words text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", cleanupOutcome.kind === "done" ? "font-medium" : "text-destructive")}>{cleanupOutcomeText(cleanupOutcome)}</p> : null;
  const emptyText = t(isHistory(mode) ? EMPTY.history : EMPTY[mode]);
  const hasDrafts = Boolean(view && view.items.length > 0);

  return (
    <section id={id} aria-labelledby={headingId} data-synopsis-drafts="" data-drafts-mode={mode} className="min-w-0 space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="space-y-1">
        <h2 id={headingId} className="flex items-center gap-2 text-lg font-semibold">
          <GitCompareArrows className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />{t("compare.synopsis.title")}
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("compare.synopsis.intro")}</p>
        <details data-drafts-help="" className="group max-w-3xl text-sm">
          <summary className="inline-flex min-h-11 cursor-pointer items-center rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:fine)]:min-h-7">{t("compare.synopsis.help")}</summary>
          <div className="space-y-2 pb-1 pt-1 text-muted-foreground">
            <p>{t("compare.synopsis.helpBody")}</p>
            <p>{t("compare.synopsis.helpViews")}</p>
            <p>{t("compare.synopsis.helpDirector")}</p>
          </div>
        </details>
      </div>
      <p role="status" data-drafts-announcer="" className="sr-only">{announcement}</p>
      {/* The resolution of the proposals, while the book has one: its summary (where it runs, how far it is, Stop) is at the top of the Studio; here, the drafts it goes through.
          On a phone it is in sight at the top of the drafts, never folded away; on a wide screen it stays beside them. */}
      {showJob && !wide && <div data-resolution-inline="" className="rounded-xl border border-layer bg-card p-3 shadow-sm"><ResolutionProgressPanel {...resolutionPanelProps} compact summarized /></div>}
      <div className={showJob && wide ? "min-w-0 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-4" : "min-w-0"}>
      <div className="min-w-0 space-y-3 self-start">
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
              announceChanged();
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
            onChanged={announceChanged}
          />
        </Suspense>
      )}
      {status === "loading" && !view && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("compare.synopsis.loading")}</p>
      )}
      {status === "failed" && (
        <div role="alert" className="space-y-2">
          <p className="text-sm font-medium text-destructive">{t("compare.synopsis.failed")}</p>
          {loadError && <p className="break-words text-xs text-muted-foreground">{loadError}</p>}
          <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={() => void load()}><RefreshCw aria-hidden="true" />{t("compare.reload")}</Button>
        </div>
      )}
      {prose.length > 0 && (
        <div data-pending-prose="" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-layer bg-muted/30 px-3 py-2 text-sm">
          <span>{t("compare.synopsis.prose", { count: prose.length })}</span>
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {prose.map((chapter) => (
              <li key={chapter.slug}>
                <Link to={`/app/books/${encodeURIComponent(book.id)}/chapters/${encodeURIComponent(chapter.slug)}`} className="inline-flex min-h-11 items-center break-words font-medium text-primary underline-offset-4 hover:underline [@media(pointer:fine)]:min-h-7">{chapter.title}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {view && view.problems.length > 0 && (
        <details className="rounded-lg border border-layer">
          <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:fine)]:min-h-9">{t("compare.synopsis.problems", { count: view.problems.length })}</summary>
          <ul className="space-y-0.5 border-t px-3 py-2 text-xs">
            {view.problems.map((problem) => <li key={problem} className="break-words">{problem}</li>)}
          </ul>
        </details>
      )}
      {view && !hasDrafts && <p data-drafts-empty="" className="text-sm text-muted-foreground">{t("compare.synopsis.empty")}</p>}
      {/* A clean-up that deleted every draft: what it did is still said, where the list was. */}
      {view && !hasDrafts && cleanupLine}
      {view && hasDrafts && (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div data-drafts-views="" role="group" aria-label={t("compare.view.label")} className="grid grid-cols-3 gap-1 rounded-xl bg-muted p-1 sm:inline-grid">
              {DRAFTS_VIEWS.map((entry) => {
                const count = entry === "pending" ? counted.toDecide : entry === "previous" ? shelves.previous : null;
                return (
                  <button
                    key={entry}
                    type="button"
                    data-drafts-view={entry}
                    aria-pressed={mode === entry}
                    onClick={() => setMode(entry)}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 text-center text-sm font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm sm:px-3 [@media(pointer:fine)]:min-h-9"
                  >
                    <span>{t(VIEW[entry])}</span>
                    {count !== null && <span aria-hidden="true" className="rounded-full border border-current/30 px-1.5 text-xs tabular-nums">{count}</span>}
                    {count !== null && <span className="sr-only">({t("compare.view.chapters", { count })})</span>}
                  </button>
                );
              })}
            </div>
            {chapterNavigation.chapters.length > 0 && <div data-studio-chapter-view="" role="group" aria-label={t("compare.view.chapterView")} className="inline-flex gap-1 rounded-xl border border-layer p-1">
              <button type="button" aria-pressed={chapterNavigation.view === "all"} data-studio-chapters-all className="min-h-11 rounded-lg px-3 text-sm font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:text-foreground [@media(pointer:fine)]:min-h-9" onClick={chapterNavigation.showAll}>{t("compare.view.allChapters")}</button>
              <button type="button" aria-pressed={chapterNavigation.view === "one"} data-studio-chapters-one className="min-h-11 rounded-lg px-3 text-sm font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:text-foreground [@media(pointer:fine)]:min-h-9" onClick={openOneChapter}>{t("compare.view.oneChapter")}</button>
            </div>}
          </div>
          <details data-drafts-maintenance="" className="rounded-lg border border-layer" onToggle={(event) => setMaintenanceOpen(event.currentTarget.open)}>
            <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:fine)]:min-h-9">
              <History className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="font-medium">{t("compare.maintenance.title")}</span>
              <span className="text-xs text-muted-foreground">{t("compare.maintenance.summary")}</span>
            </summary>
            <div className="space-y-3 border-t border-layer p-3">
              <div role="group" aria-label={t("compare.maintenance.history")} data-drafts-history="" className="flex flex-wrap gap-2">
                {DRAFTS_HISTORY.map((entry) => (
                  <Button key={entry} type="button" size="sm" variant={mode === entry ? "default" : "outline"} data-drafts-history-mode={entry} aria-pressed={mode === entry} className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={() => { setMode(entry); window.setTimeout(() => historyRef.current?.focus(), 0); }}>
                    {t(HISTORY[entry])}
                    <span className="rounded-full border border-current/30 px-1.5 text-xs tabular-nums">{shelves[entry]}</span>
                  </Button>
                ))}
              </div>
              <div data-drafts-keep-newest="" className="space-y-2 text-sm">
                {olderCount > 0 ? (
                  <>
                    <p className="font-medium">{t("compare.maintenance.keepNewest.title", { count: olderCount })}</p>
                    <p className="text-muted-foreground">{t("compare.maintenance.keepNewest.detail")}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="outline" data-keep-newest-confirm={confirmKeepNewest ? "yes" : "no"} className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" disabled={busy !== null || jobRunning} aria-describedby={jobRunning ? `${headingId}-maintenance-blocked` : undefined} onClick={() => (confirmKeepNewest ? void keepNewest() : setConfirmKeepNewest(true))}>
                        {busy === "tidy" && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />}{t(confirmKeepNewest ? "compare.maintenance.keepNewest.confirm" : "compare.maintenance.keepNewest.action")}
                      </Button>
                      {confirmKeepNewest && <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" disabled={busy !== null} onClick={() => setConfirmKeepNewest(false)}>{t("compare.maintenance.keepNewest.cancel")}</Button>}
                    </div>
                  </>
                ) : (
                  <p className="text-muted-foreground">{t("compare.maintenance.keepNewest.none")}</p>
                )}
              </div>
              {maintenanceBlocked && <p id={`${headingId}-maintenance-blocked`} data-maintenance-blocked={jobRunning ? "job" : "busy"} className="text-sm text-muted-foreground">{maintenanceBlocked}</p>}
              <div data-drafts-cleanup="" className="space-y-2 border-t border-layer pt-3 text-sm">
                <p className="flex items-center gap-2 font-medium"><Trash2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("compare.maintenance.cleanup.title")}</p>
                <p className="text-muted-foreground">{t("compare.maintenance.cleanup.detail")}</p>
                {cleanupCountError ? (
                  <p role="alert" className="break-words text-destructive">{t("compare.maintenance.cleanup.failedCount", { message: cleanupCountError })}</p>
                ) : !cleanupAvailable ? (
                  <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("compare.maintenance.cleanup.loading")}</p>
                ) : cleanupAvailable.decided + cleanupAvailable.previous + cleanupAvailable.pending === 0 ? (
                  <p data-cleanup-none="" className="text-muted-foreground">{t("compare.maintenance.cleanup.none")}</p>
                ) : !cleanupConfirm ? (
                  <Button type="button" size="sm" variant="outline" data-cleanup-open={cleanupAvailable.decided} className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" disabled={Boolean(maintenanceBlocked)} aria-describedby={maintenanceBlocked ? `${headingId}-maintenance-blocked` : undefined} onClick={() => { setCleanupOutcome(null); setCleanupConfirm({ previous: false, pending: false }); }}>
                    <Trash2 aria-hidden="true" />{t("compare.maintenance.cleanup.action", { count: cleanupAvailable.decided })}
                  </Button>
                ) : (
                  <div role="group" aria-labelledby={`${headingId}-cleanup`} data-cleanup-confirm="" className="space-y-2 rounded-lg border border-destructive/40 p-3">
                    <p id={`${headingId}-cleanup`} ref={cleanupTitleRef} tabIndex={-1} className="rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("compare.maintenance.cleanup.confirmTitle", { count: cleanupAvailable.decided })}</p>
                    <p className="text-muted-foreground">{t("compare.maintenance.cleanup.confirmBody")}</p>
                    <label className="flex min-h-11 cursor-pointer items-start gap-2 [@media(pointer:fine)]:min-h-9">
                      <input type="checkbox" data-cleanup-previous="" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={cleanupConfirm.previous} disabled={cleanupAvailable.previous === 0 || busy !== null} aria-labelledby={`${headingId}-cleanup-previous-name`} aria-describedby={`${headingId}-cleanup-previous`} onChange={(event) => setCleanupConfirm({ ...cleanupConfirm, previous: event.target.checked })} />
                      <span className="min-w-0">
                        <span id={`${headingId}-cleanup-previous-name`} className="block">{t("compare.maintenance.cleanup.previous", { count: cleanupAvailable.previous })}</span>
                        <span id={`${headingId}-cleanup-previous`} className="block text-xs text-muted-foreground">{t("compare.maintenance.cleanup.previousHelp")}</span>
                      </span>
                    </label>
                    <label className="flex min-h-11 cursor-pointer items-start gap-2 [@media(pointer:fine)]:min-h-9">
                      <input type="checkbox" data-cleanup-pending="" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={cleanupConfirm.pending} disabled={cleanupAvailable.pending === 0 || busy !== null} aria-labelledby={`${headingId}-cleanup-pending-name`} aria-describedby={`${headingId}-cleanup-pending`} onChange={(event) => setCleanupConfirm({ ...cleanupConfirm, pending: event.target.checked })} />
                      <span className="min-w-0">
                        <span id={`${headingId}-cleanup-pending-name`} className="block">{t("compare.maintenance.cleanup.pending", { count: cleanupAvailable.pending })}</span>
                        <span id={`${headingId}-cleanup-pending`} data-cleanup-pending-warning="" className={cn("flex items-start gap-1 text-xs", cleanupConfirm.pending ? "font-medium text-amber-900 dark:text-amber-100" : "text-muted-foreground")}><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t("compare.maintenance.cleanup.pendingWarning")}</span>
                      </span>
                    </label>
                    <p data-cleanup-git="" className="text-xs text-muted-foreground">{t("compare.maintenance.cleanup.git")}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="destructive" data-cleanup-run={cleanupWanted} className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" disabled={busy !== null || cleanupWanted === 0 || jobRunning} onClick={() => void runCleanup()}>
                        {busy === "cleanup" ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                        {busy === "cleanup" ? t("compare.maintenance.cleanup.deleting") : t("compare.maintenance.cleanup.run", { count: cleanupWanted })}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" disabled={busy === "cleanup"} onClick={() => setCleanupConfirm(null)}>{t("compare.maintenance.cleanup.cancel")}</Button>
                    </div>
                  </div>
                )}
                {cleanupLine}
              </div>
            </div>
          </details>
          {isHistory(mode) && (
            <div ref={historyRef} tabIndex={-1} data-drafts-history-active={mode} className="flex flex-wrap items-center gap-2 rounded-lg border border-layer bg-muted/40 p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="font-medium">{t("compare.view.historyActive", { what: t(HISTORY[mode]) })}</span>
              <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={() => setMode(counted.toDecide > 0 ? "pending" : "book")}>{t("compare.view.backToPending")}</Button>
            </div>
          )}
          {chapterControls("top")}
          {shownCards.length > 0 && (
            <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm [@media(pointer:fine)]:min-h-9">
              <input ref={selectAllRef} type="checkbox" data-select-all="" className="h-4 w-4 accent-primary" checked={allShownSelected} disabled={busy !== null} onChange={(event) => selectShown(event.target.checked)} />
              {t("compare.view.selectAll", { count: shownCards.length })}
            </label>
          )}
          {listGroups.length === 0 && chapterNavigation.view !== "one" && <p data-drafts-none-shown="" className="text-sm text-muted-foreground">{emptyText}</p>}
          <ol className="space-y-5" aria-label={t(isHistory(mode) ? HISTORY[mode] : VIEW[mode])}>
            {displayedGroups.map((group) => {
              const all = view.groups.find((entry) => entry.key === group.key)?.items ?? group.items;
              const active = all.find((entry) => entry.active);
              const outlineChapter = group.kind === "chapter" ? view.outline.chapters.find((chapter) => chapter.number === group.number) : undefined;
              const outlineEntry = group.kind === "book" ? view.outline.book : outlineChapter;
              const outlineVersion = outlineEntry ? { title: outlineEntry.title, body: outlineEntry.body, ...(outlineChapter?.ghostwriter ? { ghostwriter: outlineChapter.ghostwriter } : {}), ...(outlineEntry.frontmatter && typeof outlineEntry.frontmatter.design === "object" && outlineEntry.frontmatter.design !== null ? { design: outlineEntry.frontmatter.design as Record<string, unknown> } : {}) } : null;
              const activeDisplay = active ? activeVersion(active) : outlineVersion;
              const { choices, decidedNow, item } = groupDisplay(group);
              const groupLabel = group.kind === "book" ? t("compare.synopsis.book") : t("compare.synopsis.chapter", { number: group.number ?? 0 });
              const outcome = decidedNow ? outcomes[decidedNow] : undefined;
              return (
                <li key={group.key} data-drafts-group={group.key} data-chapter-state={navigationOf.get(group.key)?.state} tabIndex={-1} aria-labelledby={`${headingId}-group-${group.key}`} className="min-w-0 scroll-mt-24 space-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 id={`${headingId}-group-${group.key}`} className="min-w-0 break-words text-base font-semibold">{groupLabel}{group.kind === "chapter" && group.title ? ` · ${group.title}` : ""}</h3>
                      {stateChip(navigationOf.get(group.key), decidedNow)}
                      {entryControls(group)}
                    </div>
                    {(mode === "pending" || mode === "book") && !decidedNow && offersPair(all) && <Button type="button" size="sm" variant="outline" data-pair-open={group.key} className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:w-auto [@media(pointer:fine)]:min-h-9" disabled={busy !== null} onClick={() => openGroupPair(group.key)}><GitCompareArrows aria-hidden="true" />{t(group.kind === "book" ? "compare.pair.openBook" : "compare.pair.open")}</Button>}
                  </div>
                  {choices.length > 1 && (
                    <label className="block text-sm font-medium">{t("compare.view.chooseDraft")}
                      <select data-draft-select={group.key} className="mt-1 min-h-11 w-full rounded-md border border-field bg-background px-3 [@media(pointer:fine)]:min-h-9" value={item?.candidate.id ?? ""} onChange={(event) => setDraftChoices((current) => ({ ...current, [group.key]: event.target.value }))}>
                        {choices.map((choice) => <option key={choice.candidate.id} value={choice.candidate.id}>{formatDateTime(choice.candidate.created_at)} · {choice.candidate.title || choice.candidate.id}</option>)}
                      </select>
                    </label>
                  )}
                  {outcome && <p data-group-outcome={outcome.kind} className="break-words text-sm font-medium">{cardOutcomeText(outcome, t)}</p>}
                  {item ? (
                    <ul className="space-y-3">
                      <SynopsisDraftCard key={item.candidate.id} item={item} siblings={all.filter((other) => other.candidate.id !== item.candidate.id)} label={labelOf(item)} decisionsReadable={view.decisions.readable} selected={selected.has(item.candidate.id)} onSelect={(on) => select(item.candidate.id, on)} busy={busy !== null} working={busy === item.candidate.id} outcome={outcomes[item.candidate.id] ?? null} director={recommendationOf(item)} versionsHref={versionsHref ?? `/app/books/${encodeURIComponent(book.id)}/planning/studio#studio-versions`} onKeep={() => void keep(item)} onUse={(approved) => void adopt(item, approved)} onDirector={() => director(item)} onApplyDirector={(approved) => applyDirector(item, approved)} directorAskedBy={askedByOf(item)} directorHold={jobRunning && !directors[item.candidate.id] && adviceOf(item) ? t("compare.director.hold") : null} onCloseDirector={() => closeDirector(item)} onDecideDirectorAnyway={() => decideAnyway(item)} onDirectorGoNext={nextPendingAfter(item.candidate.id) ? () => { const next = nextPendingAfter(item.candidate.id); if (next) revealCandidate(next); } : undefined} onCombine={(version) => combine(item, version)} onAgain={() => void again(item)} onMerge={(ask) => merge(item, ask)} onRegenerate={(prompt) => regenerate(item, prompt)} onReaders={() => askReaders(item)} onRedo={() => void openRedo([item])} mergeWith={mergeWithOf(item, all.filter((other) => other.candidate.id !== item.candidate.id))} versionBusy={versionBusy[item.candidate.id] ?? null} progress={progress[item.candidate.id] ?? null} readers={readers[item.candidate.id] ?? null} pending={pendingOf(item)} continuing={continuing} onContinue={(operation) => continueOne(item, operation)} onReload={() => { setOutcomes((previous) => without(previous, item.candidate.id)); void load(); }} />
                    </ul>
                  ) : (
                    <div data-active-only="" role="group" aria-label={t("compare.version.active")} className="min-w-0 rounded-lg border-l-4 border-primary/60 bg-primary/5 p-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-primary">{t("compare.version.active")}</p>
                      <VersionBody version={activeDisplay} empty={t("compare.version.noEntry")} />
                    </div>
                  )}
                  {all.filter((entry) => !item || entry.candidate.id !== item.candidate.id).map((entry) => (
                    <span key={entry.candidate.id} tabIndex={-1} aria-hidden="true" data-draft-candidate={entry.candidate.id} data-draft-state={entry.state} data-draft-origin={entry.candidate.origin} className="sr-only" onFocus={() => revealCandidate(entry)}>
                      {outcomes[entry.candidate.id] ? <span data-draft-outcome={outcomes[entry.candidate.id].kind}>{t("compare.synopsis.reviewComplete")}</span> : labelOf(entry)}
                    </span>
                  ))}
                </li>
              );
            })}
          </ol>
          {chapterControls("bottom")}
          <SynopsisBulkBar
            selectedCount={selectedItems.length}
            onClearSelection={() => setSelected(new Set())}
            plan={plan}
            results={results}
            busy={busy !== null}
            working={busy === "bulk"}
            director={{ bookId: book.id, where: directorWhere, running: jobRunning, onStart: (by, adoptMode) => { if (plan?.action === "director") void startDirector(plan, by, adoptMode); } }}
            advice={adviceCounts}
            labelOf={labelOf}
            onAsk={askBulk}
            onConfirm={() => void confirmBulk()}
            onCancel={() => { setPlan(null); directorWhere.clearProblem(); }}
            onApplyDirector={() => void applyDirectorBulk()}
            onCloseResults={() => setResults(null)}
          />
        </>
      )}
      </div>
      {showJob && wide && (
        <div className="min-w-0 lg:self-stretch">
          <aside data-resolution-sidebar="" aria-label={t("compare.synopsis.jobSide")} className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto"><ResolutionProgressPanel {...resolutionPanelProps} summarized /></aside>
        </div>
      )}
      </div>
      {approvalFailure && <p role="alert" className="text-sm text-destructive">{approvalFailure}</p>}
      <ApproveEntriesDialog
        action={approvingEntry ? "approve" : null}
        entries={approvingEntry ? [{ number: approvingEntry.entry.number, title: approvingEntry.entry.title, again: approvingEntry.again }] : []}
        busy={approvalBusy}
        language={language}
        onCancel={() => setApprovingEntry(null)}
        onConfirm={() => void approveEntry()}
      />
    </section>
  );
}

export { SynopsisDraftsCompare };
