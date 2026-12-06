import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, Columns2, Loader2, Play, RotateCcw, Users, XCircle } from "lucide-react";
import type { EditorialRunRequest, EditorialRunStatus, OutlineChapterEntry } from "narrarium-engine";
import "@/i18n/editorial";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EditorialRunDialog } from "@/components/editorial/EditorialRunDialog";
import { EditorialRunView } from "@/components/editorial/EditorialRunView";
import { EditorialStatusBadge } from "@/components/editorial/EditorialStatusBadge";
import { ServerUpdateNotice, ServerVersionStatus } from "@/components/autopilot/ServerUpdateNotice";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { LocalWorkingCopyMissingError } from "@/autopilot/browserStore";
import { formatDate } from "@/autopilot/format";
import { useMoney } from "@/costs/useMoney";
import {
  cancelRun,
  continueEditorialRun,
  isEditorialRunEnded,
  loadEditorialRoom,
  loadEditorialRuns,
  resumeRun,
  startEditorialRun,
  startEditorialRuns,
  type EditorialActionError,
  type EditorialRoom,
  type EditorialRunEntry,
} from "@/editorial/runs";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import { bookOutcome, canCancel, canContinue, canResume, comparisonVersions, endedWithDrafts, roundsDone, scriptingProposalChapter } from "@/editorial/model";
import { scriptingChapterHref } from "@/environment/routes";
import { editorialPrefillOf, teamRef, type EditorialPrefill } from "@/editorial/form";
import { answerResearchRequest } from "@/research/approval";
import { EDITORIAL_LINK_ANCHOR, readEditorialLink, readEditorialRunLink, withoutEditorialLink, withoutEditorialRunLink } from "@/editorial/links";
import type { BookEntry } from "@/types/settings";

export interface EditorialRunsSectionProps {
  book: BookEntry;
  branch: string;
  /** The entries of the Synopsis (`outline/chapters/`). */
  entries: readonly OutlineChapterEntry[];
  /** The written chapters with their scenes (`writtenChaptersOf(structure)`). */
  chapters: readonly EditorialWrittenChapter[];
  /** The language of the book. */
  language?: string;
  /** Changes when the Studio reads the book again: the runs are read again too. */
  refreshKey?: string;
  /** Grows each time the author asks for a new run (the Studio's «New editorial run»): the launcher opens, also for a request made before this section was there. */
  launchRequest?: number;
  /** Whether the launcher is being prepared (the room of the book read): the button that asked for it says so. */
  onLauncherBusy?: (busy: boolean) => void;
}

type RunAction = "continue" | "resume" | "cancel";
/** `count`: how many runs a start made (a loop for each of several chapters starts one for each). */
type Outcome = { kind: "started" | "continued" | "resumed" | "cancelled"; count?: number } | { kind: "error"; error: EditorialActionError };

/** How the summary of the runs counts them: what goes on, what waits to start, what is paused, what waits for the author, what failed. */
type RunCount = "running" | "queued" | "paused" | "needsYou" | "failed";
const RUN_COUNTS: readonly RunCount[] = ["running", "queued", "paused", "needsYou", "failed"];
const COUNT_KEY = {
  running: "editorialRuns.section.counts.running",
  queued: "editorialRuns.section.counts.queued",
  paused: "editorialRuns.section.counts.paused",
  needsYou: "editorialRuns.section.counts.needsYou",
  failed: "editorialRuns.section.counts.failed",
} as const;
const COUNT_OF: Partial<Record<EditorialRunStatus, RunCount>> = {
  running: "running",
  awaiting_agent: "running",
  awaiting_research: "running",
  queued: "queued",
  paused: "paused",
  awaiting_human: "needsYou",
  needs_human: "needsYou",
  failed: "failed",
  budget_exhausted: "failed",
  incomplete: "failed",
};

/** A run that asks for attention: one that has not ended (it goes on, waits to start, is paused or waits for the author), or whose file cannot be read. */
function needsAttention(entry: EditorialRunEntry): boolean {
  return !entry.state || !isEditorialRunEnded(entry.state);
}

/**
 * The editorial runs of the book, in the Studio, kept short: how many there are and where they stand in one line, the runs that ask for attention (one that goes on, waits for its
 * turn, is paused, waits for the author, or cannot be read) each with what can be done with it, and the runs that ended under «Ended runs», closed until the author opens it. Each run
 * says what it works on, its status in words, the rounds it did of those asked, its calls, its cost and when it started; one approved by the Director or proposed says it was not applied
 * to the book, and one that left drafts links to their comparison (`#studio-drafts`; a run of the Scripting to its chapter's page in Scripting, which opens its proposal). A run that
 * waits is continued by the autopilot, a paused one resumed, one that has not ended cancelled (after a confirmation); «Details» shows every round of it. The launcher of a new run
 * (with the room of the book: its Provocateurs and Guardians, readers and auditors) is opened by the Studio's button (`launchRequest`) and by the links of the other pages.
 * A loop for several chapters starts one run for each, and the autopilot carries them out one after the other: the list says which wait for their turn.
 */
export function EditorialRunsSection({ book, branch, entries, chapters, language, refreshKey = "", launchRequest = 0, onLauncherBusy }: EditorialRunsSectionProps) {
  const { t } = useTranslation();
  const id = useId();
  const money = useMoney();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const bookRef = useRef(book);
  bookRef.current = book;

  const [runs, setRuns] = useState<EditorialRunEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ runId: string; action: RunAction } | null>(null);
  const actionAbort = useRef<AbortController | null>(null);
  useEffect(() => () => actionAbort.current?.abort(), []);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [room, setRoom] = useState<EditorialRoom | null>(null);
  const [opening, setOpening] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [prefill, setPrefill] = useState<EditorialPrefill | null>(null);
  const [link, setLink] = useState<"opened" | "ignored" | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const [focus, setFocus] = useState<{ kind: "ask" | "cancel"; runId: string } | "outcome" | null>(null);
  const outcomeRef = useRef<HTMLDivElement | null>(null);
  const askRefs = useRef(new Map<string, HTMLParagraphElement>());
  const cancelRefs = useRef(new Map<string, HTMLButtonElement>());

  const view = useBookAutopilotView(book.id);
  const running = view.snapshot?.running === true || view.busyInAnotherTab;
  const editorial = view.snapshot?.state?.editorial;
  const driving = running ? editorial?.runs[0] : undefined;
  // The runs the autopilot has queued after the one it carries out: each waits for its turn.
  const queue = running ? editorial?.runs ?? [] : [];
  // The autopilot moves a run on one phase at a time: the list follows it.
  const follow = `${running}|${editorial?.cursor ?? ""}|${editorial?.runs.join(",") ?? ""}|${editorial?.done.length ?? ""}`;

  const sequence = useRef(0);
  const load = useCallback(async () => {
    // The autopilot may move a run on while the list is read: only the latest reading is shown.
    const reading = ++sequence.current;
    setLoading(true);
    try {
      const next = await loadEditorialRuns(bookRef.current, branch);
      if (!alive.current || reading !== sequence.current) return;
      setRuns(next);
      setLoadError(null);
    } catch (error) {
      if (!alive.current || reading !== sequence.current) return;
      setLoadError(error instanceof LocalWorkingCopyMissingError ? t("editorialRuns.errors.workingCopy") : t("editorialRuns.section.loadFailed", { detail: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (alive.current && reading === sequence.current) setLoading(false);
    }
  }, [book.id, branch, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load, refreshKey, follow]);

  useEffect(() => {
    if (!focus) return;
    if (focus === "outcome") outcomeRef.current?.focus();
    else if (focus.kind === "ask") askRefs.current.get(focus.runId)?.focus();
    else cancelRefs.current.get(focus.runId)?.focus();
    setFocus(null);
  }, [focus]);

  const errorText = (error: EditorialActionError): string => {
    switch (error.kind) {
      case "conflict":
        return t("editorialRuns.errors.conflict");
      case "working-copy":
        return t("editorialRuns.errors.workingCopy");
      case "cancelled":
        return t("editorialRuns.errors.cancelled");
      case "timeout":
        return t("editorialRuns.errors.timeout");
      case "refused":
        return t("editorialRuns.errors.refused", { detail: error.detail });
      case "failed":
        return t("editorialRuns.errors.failed", { detail: error.detail });
    }
  };

  const runName = (entry: EditorialRunEntry) => entry.state ? `${t(`editorialRuns.preset.${entry.state.config.preset}.label`, { defaultValue: entry.state.config.preset })} · ${entry.state.config.scope?.label || entry.state.config.scope?.ref || entry.runId}` : entry.runId;
  const named = (action: string, entry: EditorialRunEntry) => t("editorialRuns.run.named", { action, run: runName(entry) });

  // The author's answer to a research that waits for her authorisation: written in the run, which is queued again and goes on (with the research, or without).
  const answerResearch = async (entry: EditorialRunEntry, requestId: string, answer: "approve" | "refuse") => {
    try {
      const next = await answerResearchRequest({ book, branch, runId: entry.runId, requestId, answer });
      if (!alive.current) return;
      if (next.status === "queued") await act(entry, "continue");
      else await load();
    } catch (error) {
      if (!alive.current) return;
      setOutcome({ kind: "error", error: { kind: "failed", detail: error instanceof Error ? error.message : String(error) } });
      setFocus("outcome");
    }
  };

  const act = async (entry: EditorialRunEntry, action: RunAction) => {
    setBusy({ runId: entry.runId, action });
    setOutcome(null);
    const controller = new AbortController();
    actionAbort.current = controller;
    const result = action === "continue"
      ? await continueEditorialRun(book, entry.runId, { signal: controller.signal })
      : action === "resume"
        ? await resumeRun(book, branch, entry.runId, new Date(), { signal: controller.signal })
        : await cancelRun(book, branch, entry.runId);
    if (actionAbort.current === controller) actionAbort.current = null;
    if (!alive.current) return;
    setBusy(null);
    setAsking(null);
    setOutcome(result.error ? { kind: "error", error: result.error } : { kind: action === "continue" ? "continued" : action === "resume" ? "resumed" : "cancelled" });
    setFocus("outcome");
    await load();
  };

  // A link of another page (`editorialRunHref`) opens the launcher with what it asks, once: the link is then taken out of the address (a reload does not
  // open the launcher again). A link the Studio cannot use opens nothing, and the address stays as it is.
  const location = useLocation();
  const navigate = useNavigate();
  const followedLink = useRef("");
  // A link to one run (`editorialRunDetailHref`: a report of the research asked by its Director) opens that run's detail once the list has it — the list of the
  // ended runs too, when it is there — and is then taken out of the address; a run the book does not have opens nothing.
  const followedRun = useRef("");
  useEffect(() => {
    const runId = readEditorialRunLink(location.search);
    const key = `${location.key}|${location.search}`;
    const entry = runs?.find((run) => run.runId === runId);
    if (!runId || followedRun.current === key || !entry) return;
    followedRun.current = key;
    setExpanded(runId);
    if (!needsAttention(entry)) setHistoryOpen(true);
    const { pathname, search, hash } = location;
    navigate({ pathname, search: withoutEditorialRunLink(search), hash }, { replace: true, preventScrollReset: true });
    window.setTimeout(() => document.querySelector(`[data-editorial-run="${runId}"]`)?.scrollIntoView?.({ block: "start" }), 0);
    // Followed once per address, when the runs are known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, location.search, runs]);
  useEffect(() => {
    const asked = readEditorialLink(location.search);
    const key = `${location.key}|${location.search}`;
    if (!asked || followedLink.current === key) return;
    followedLink.current = key;
    const { pathname, search, hash } = location;
    void (async () => {
      const loaded = room ?? (await loadEditorialRoom(bookRef.current, branch, language));
      if (!alive.current) return;
      if (!room) setRoom(loaded);
      const next = editorialPrefillOf(asked, { ...(loaded.saga ? { saga: loaded.saga } : {}), entries, chapters });
      if (!next) {
        setLink("ignored");
        return;
      }
      setPrefill(next);
      setOutcome(null);
      setDialog(true);
      setLink("opened");
      navigate({ pathname, search: withoutEditorialLink(search), hash }, { replace: true, preventScrollReset: true });
      sectionRef.current?.scrollIntoView?.({ block: "start" });
    })();
    // Read once per address: what the book has (the room, the chapters) is what it is when the link arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, location.search]);

  const openLauncher = async () => {
    setOutcome(null);
    setPrefill(null);
    if (!room) {
      setOpening(true);
      const loaded = await loadEditorialRoom(book, branch, language);
      if (!alive.current) return;
      setRoom(loaded);
      setOpening(false);
    }
    setDialog(true);
  };
  // The Studio's «New editorial run»: each request opens the launcher once, also one made while this section was still loading.
  const launched = useRef(0);
  useEffect(() => {
    if (launchRequest <= launched.current) return;
    launched.current = launchRequest;
    void openLauncher();
    // Only a new request opens the launcher.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchRequest]);
  const busyReport = useRef(onLauncherBusy);
  busyReport.current = onLauncherBusy;
  useEffect(() => { busyReport.current?.(opening); }, [opening]);

  const onStart = async (request: EditorialRunRequest, signal?: AbortSignal): Promise<{ problems?: string[]; error?: string; runId?: string }> => {
    const result = await startEditorialRun({ book, branch, request, ...(signal ? { signal } : {}) });
    if (result.runId) await load();
    if (result.problems.length) return { problems: result.problems };
    // The launcher frames it («saved but not started», «could not be created»): the runtime's own words, or the problem, go inside.
    if (result.error) return { error: result.error.kind === "refused" || result.error.kind === "failed" ? result.error.detail : errorText(result.error), ...(result.runId ? { runId: result.runId } : {}) };
    if (alive.current) setOutcome({ kind: "started" });
    return {};
  };

  // One run for each of several chapters: all in the book first, then the autopilot is asked once to carry them out in order. The launcher frames what goes wrong.
  const onStartMany = async (requests: EditorialRunRequest[], signal?: AbortSignal): Promise<{ problems?: string[]; error?: string; runIds?: string[] }> => {
    const result = await startEditorialRuns({ book, branch, requests, ...(signal ? { signal } : {}) });
    if (result.runIds.length) await load();
    if (result.problems.length && !result.runIds.length) return { problems: result.problems };
    if (result.problems.length) return { error: result.problems.join(" "), runIds: result.runIds };
    if (result.error) return { error: result.error.kind === "refused" || result.error.kind === "failed" ? result.error.detail : errorText(result.error), ...(result.runIds.length ? { runIds: result.runIds } : {}) };
    if (alive.current) setOutcome({ kind: "started", count: result.runIds.length });
    return {};
  };

  const versions = useMemo(() => comparisonVersions(runs ?? [], (state, candidate) => t(candidate.origin === "final" ? "editorialRuns.dialog.versions.final" : "editorialRuns.dialog.versions.round", { preset: t(`editorialRuns.preset.${state.config.preset}.label`, { defaultValue: state.config.preset }), round: candidate.round })), [runs, t]);
  const names = useMemo(() => (room ? new Map([
    ...room.team.flatMap((profile) => [[teamRef(profile), profile.name] as const, [profile.id, profile.name] as const]),
    ...room.readers.map((profile) => [profile.slug, profile.name] as const),
    ...room.auditors.flatMap((profile) => [[profile.id, profile.name] as const, [profile.slug, profile.name] as const]),
  ]) : undefined), [room]);

  const attention = useMemo(() => (runs ?? []).filter(needsAttention), [runs]);
  const ended = useMemo(() => (runs ?? []).filter((entry) => !needsAttention(entry)), [runs]);
  const summary = useMemo(() => {
    const counts: Record<RunCount, number> = { running: 0, queued: 0, paused: 0, needsYou: 0, failed: 0 };
    for (const entry of runs ?? []) {
      const kind = entry.state ? COUNT_OF[entry.state.status] : undefined;
      if (kind) counts[kind] += 1;
    }
    return RUN_COUNTS.filter((kind) => counts[kind] > 0).map((kind) => t(COUNT_KEY[kind], { count: counts[kind] }));
  }, [runs, t]);

  const renderRun = (entry: EditorialRunEntry) => {
    const state = entry.state;
    const detailId = `${id}-detail-${entry.runId}`;
    const working = busy?.runId === entry.runId ? busy.action : null;
    if (!state) {
      return (
        <li key={entry.runId} data-editorial-run={entry.runId} data-editorial-problem="" className="space-y-1 rounded-xl border border-destructive/40 bg-background/60 p-3 text-sm">
          <p className="font-medium"><code className="break-all">{entry.path}</code></p>
          <p className="text-destructive">{entry.problem?.kind === "unreadable" ? t("editorialRuns.run.unreadable", { detail: entry.problem.detail }) : t("editorialRuns.run.missing")}</p>
        </li>
      );
    }
    const usage = state.usage;
    const disabled = busy !== null;
    const drafts = endedWithDrafts(state);
    // A run of the Scripting leaves its Scripts as a proposal of the chapter: compared on the chapter's page in Scripting, which opens it.
    const scripted = scriptingProposalChapter(state);
    const scriptedSlug = scripted === null ? undefined : chapters.find((chapter) => chapter.number === scripted)?.slug;
    const scriptingHref = scripted === null ? null : `${scriptingChapterHref(book.id, { ...(scriptedSlug ? { slug: scriptedSlug } : {}), number: scripted })}?run=${encodeURIComponent(entry.runId)}`;
    const result = bookOutcome(state.status);
    const action = "h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9";
    return (
      <li key={entry.runId} data-editorial-run={entry.runId} data-status={state.status} className="space-y-2 rounded-xl border border-layer bg-background/60 p-3 text-sm">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <p className="min-w-0 break-words font-medium">{runName(entry)}</p>
              <EditorialStatusBadge status={state.status} />
            </div>
            <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              <span>{t("editorialRuns.run.rounds", { done: roundsDone(state), total: state.config.rounds?.count ?? 0 })}</span>
              <span>{t("editorialRuns.run.calls", { count: usage?.calls ?? 0 })}</span>
              <span>{usage && usage.cost !== null && usage.cost !== undefined ? t("editorialRuns.run.cost", { amount: money.amount(usage.cost, usage.currency, { zero: "amount" }) }) : t("editorialRuns.run.costUnknown")}</span>
              <span>{t("editorialRuns.run.created", { date: formatDate(state.config.createdAt) })}</span>
            </p>
            {driving === entry.runId && <p className="flex items-center gap-1.5 text-xs font-medium"><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />{t("editorialRuns.run.driving")}</p>}
            {queue.indexOf(entry.runId) > 0 && <p data-editorial-waiting="" className="text-xs font-medium">{t("editorialRuns.run.waiting", { position: queue.indexOf(entry.runId) + 1, total: queue.length })}</p>}
            {/* Approved by the Director or proposed is never «applied»: the book changes only when a version is applied. */}
            {(result === "approved" || result === "proposed") && <p data-editorial-not-applied="" className="text-xs font-medium">{drafts || scriptingHref ? t("editorialRuns.run.notApplied") : t("editorialRuns.run.notAppliedKept")}</p>}
          </div>
          <div className="flex flex-wrap gap-2 md:shrink-0 md:justify-end">
            {canContinue(state) && (
              <Button type="button" size="sm" variant="outline" className={action} disabled={disabled || running} aria-label={named(t("editorialRuns.run.continue"), entry)} onClick={() => void act(entry, "continue")}>
                {working === "continue" ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}{t("editorialRuns.run.continue")}
              </Button>
            )}
            {canResume(state) && (
              <Button type="button" size="sm" variant="outline" className={action} disabled={disabled || running} aria-label={named(t("editorialRuns.run.resume"), entry)} onClick={() => void act(entry, "resume")}>
                {working === "resume" ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}{t("editorialRuns.run.resume")}
              </Button>
            )}
            {drafts && (
              <Button asChild size="sm" variant="outline" className={action}>
                <a href="#studio-drafts" data-editorial-drafts="" aria-label={named(t("editorialRuns.run.compareDrafts"), entry)}><Columns2 className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.run.compareDrafts")}</a>
              </Button>
            )}
            {scriptingHref && (
              <Button asChild size="sm" variant="outline" className={action}>
                <Link to={scriptingHref} data-editorial-scripting="" aria-label={named(t("editorialRuns.run.compareScripts"), entry)}><Columns2 className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.run.compareScripts")}</Link>
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" className={action} aria-expanded={expanded === entry.runId} aria-controls={detailId} aria-label={named(expanded === entry.runId ? t("editorialRuns.run.hideDetails") : t("editorialRuns.run.details"), entry)} onClick={() => setExpanded((now) => (now === entry.runId ? null : entry.runId))}>
              {expanded === entry.runId ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
              {expanded === entry.runId ? t("editorialRuns.run.hideDetails") : t("editorialRuns.run.details")}
            </Button>
            {canCancel(state) && asking !== entry.runId && (
              <Button
                ref={(element) => { if (element) cancelRefs.current.set(entry.runId, element); else cancelRefs.current.delete(entry.runId); }}
                type="button"
                size="sm"
                variant="ghost"
                className={action}
                disabled={disabled}
                aria-label={named(t("editorialRuns.run.cancel"), entry)}
                onClick={() => { setAsking(entry.runId); setFocus({ kind: "ask", runId: entry.runId }); }}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.run.cancel")}
              </Button>
            )}
          </div>
        </div>
        {asking === entry.runId && (
          <div role="group" aria-labelledby={`${detailId}-ask`} className="space-y-2 rounded-lg border border-layer p-3">
            <p id={`${detailId}-ask`} ref={(element) => { if (element) askRefs.current.set(entry.runId, element); else askRefs.current.delete(entry.runId); }} tabIndex={-1} className="rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("editorialRuns.run.cancelAsk")}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="destructive" className={action} disabled={disabled} onClick={() => void act(entry, "cancel")}>
                {working === "cancel" ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <XCircle className="h-4 w-4" aria-hidden="true" />}{t("editorialRuns.run.cancelConfirm")}
              </Button>
              <Button type="button" size="sm" variant="ghost" className={action} disabled={disabled} onClick={() => { setAsking(null); setFocus({ kind: "cancel", runId: entry.runId }); }}>{t("editorialRuns.run.cancelKeep")}</Button>
            </div>
          </div>
        )}
        {expanded === entry.runId && (
          <div id={detailId}>
            <EditorialRunView book={book} branch={branch} state={state} {...(names ? { names } : {})} id={`${detailId}-view`} onResearchAnswer={(requestId, answer) => answerResearch(entry, requestId, answer)} />
          </div>
        )}
      </li>
    );
  };

  return (
    <section ref={sectionRef} id={EDITORIAL_LINK_ANCHOR} aria-labelledby={`${id}-title`} data-editorial-runs="" {...(link ? { "data-editorial-link": link } : {})} className="scroll-mt-20 space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <div className="min-w-0 space-y-1">
        <h2 id={`${id}-title`} className="flex items-center gap-2 text-lg font-semibold"><Users className="h-5 w-5 text-primary" aria-hidden="true" />{t("editorialRuns.section.title")}</h2>
        {runs && runs.length > 0 && (
          <p data-editorial-summary="" className="text-sm font-medium">
            {[t("editorialRuns.section.count", { count: runs.length }), ...summary].join(" · ")}
          </p>
        )}
        <p className="max-w-3xl text-sm text-muted-foreground">{t("editorialRuns.section.intro")}</p>
      </div>

      {running && <p className="max-w-3xl text-sm text-muted-foreground">{t("editorialRuns.section.autopilotBusy")}</p>}
      {/* The runs of a book hosted on the personal server start there: an older server says so once, and starts nothing until it is updated. */}
      {book.autopilotHost === "server" && <><ServerVersionStatus className="max-w-3xl" /><ServerUpdateNotice className="max-w-3xl" /></>}
      {room && room.problems.length > 0 && <p className="max-w-3xl text-sm text-muted-foreground">{t("editorialRuns.section.participantsFailed", { detail: room.problems.join("; ") })}</p>}

      <div ref={outcomeRef} tabIndex={-1} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {outcome?.kind === "error" ? (
          <Alert variant="destructive" data-editorial-outcome="error">
            <AlertDescription className="space-y-2">
              <p>{errorText(outcome.error)}</p>
              {outcome.error.kind === "conflict" && <Button type="button" size="sm" variant="outline" onClick={() => { setOutcome(null); void load(); }}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.outcome.reload")}</Button>}
            </AlertDescription>
          </Alert>
        ) : (
          <p role="status" data-editorial-outcome={outcome?.kind ?? ""} className={outcome ? "text-sm font-medium" : "sr-only"}>{outcome ? (outcome.count !== undefined && outcome.count > 1 ? t("editorialRuns.outcome.startedMany", { count: outcome.count }) : t(`editorialRuns.outcome.${outcome.kind}`)) : ""}</p>
        )}
      </div>
      {busy && busy.action !== "cancel" && <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={() => actionAbort.current?.abort()}><XCircle className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.run.cancelOperation")}</Button>}

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2">
            <p>{loadError}</p>
            <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void load()}>{t("editorialRuns.section.retry")}</Button>
          </AlertDescription>
        </Alert>
      )}

      {runs === null ? (
        loadError ? null : <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("editorialRuns.section.loading")}</p>
      ) : !runs.length ? (
        <p className="max-w-3xl text-sm text-muted-foreground">{t("editorialRuns.section.empty")}</p>
      ) : (
        <>
          {attention.length > 0
            ? <ol aria-label={t("editorialRuns.section.attention")} data-editorial-attention="" className="space-y-2">{attention.map(renderRun)}</ol>
            : <p data-editorial-nothing-waits="" className="text-sm text-muted-foreground">{t("editorialRuns.section.nothingWaits")}</p>}
          {ended.length > 0 && (
            <details data-editorial-history="" open={historyOpen} onToggle={(event) => setHistoryOpen(event.currentTarget.open)} className="rounded-xl border border-layer">
              <summary className="flex min-h-11 cursor-pointer items-center rounded-xl px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:fine)]:min-h-9">{t("editorialRuns.section.history", { count: ended.length })}</summary>
              <ol aria-label={t("editorialRuns.section.list")} className="space-y-2 border-t border-layer p-2">{ended.map(renderRun)}</ol>
            </details>
          )}
        </>
      )}
      <details data-editorial-help="" className="max-w-3xl text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:fine)]:min-h-7">{t("editorialRuns.section.help")}</summary>
        <p className="pt-1 text-muted-foreground">{t("editorialRuns.section.helpBody")}</p>
      </details>

      {dialog && room && (
        <EditorialRunDialog
          open
          onOpenChange={(open) => {
            if (open) return;
            setDialog(false);
            setPrefill(null);
          }}
          book={book}
          entries={entries}
          chapters={chapters}
          team={room.team}
          readers={room.readers}
          auditors={room.auditors}
          {...(language ? { language } : {})}
          {...(room.saga ? { saga: room.saga } : {})}
          versions={versions}
          prefill={prefill}
          onStart={onStart}
          onStartMany={onStartMany}
        />
      )}
    </section>
  );
}

export default EditorialRunsSection;
