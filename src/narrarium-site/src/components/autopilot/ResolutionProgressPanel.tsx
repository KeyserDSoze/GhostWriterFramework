import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertCircle, Check, ChevronRight, Circle, GitMerge, Loader2 } from "lucide-react";
import type { AiCallRecord, ResolveProposalRow, ResolveProposalsStatus } from "narrarium-engine";
import { useCallsSource } from "@/autopilot/calls/sourceHook";
import { resolutionNeedsAuthor, targetText } from "@/autopilot/proposalsResolution";
import { Button } from "@/components/ui/button";
import { scrollBehavior } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { ProgressBar } from "@/components/autopilot/band/parts";

const OUTCOME_ICON = { used: Check, kept: Check, merged: GitMerge, left: Circle, failed: AlertCircle };

function countOf(job: ResolveProposalsStatus, key: "used" | "kept" | "merged" | "left"): number {
  return job.counts?.[key] ?? job.rows?.filter((row) => row.outcome === key).length ?? 0;
}

function elapsed(job: ResolveProposalsStatus, now: number): string {
  const start = job.startedAt ? Date.parse(job.startedAt) : now;
  const end = job.finishedAt ? Date.parse(job.finishedAt) : now;
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

export function scrollToDraftCandidate(id: string): void {
  const node = [...document.querySelectorAll<HTMLElement>("[data-draft-candidate]")].find((element) => element.dataset.draftCandidate === id);
  if (!node) return;
  node.id = `draft-${encodeURIComponent(id)}`;
  node.tabIndex = -1;
  node.focus({ preventScroll: true });
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#draft-${encodeURIComponent(id)}`);
  node.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
}

function CallTrace({ call, bookId }: { call: AiCallRecord; bookId: string }) {
  const source = useCallsSource(bookId);
  const { t } = useTranslation();
  const [texts, setTexts] = useState<{ request?: string; reply?: string } | null>(null);
  const attempt = [...call.attempts].reverse().find((item) => item.outcome !== "skipped") ?? call.attempts[call.attempts.length - 1];
  const load = async () => {
    if (texts || !source.available) return;
    const [request, reply] = await Promise.all([
      source.readText(bookId, call.callId, "user"),
      source.readText(bookId, call.callId, "response", { attempt: attempt?.index }),
    ]).catch(() => [null, null]);
    setTexts({ ...(request ? { request: request.text } : {}), ...(reply ? { reply: reply.text } : {}) });
  };
  const usage = attempt?.usage;
  return (
    <li className="rounded-md border p-2 text-xs">
      <p className="font-medium">{call.label}</p>
      <p className="text-muted-foreground">{call.step ? `${call.step} · ` : ""}{attempt?.model ?? t("autopilot.resolve.live.modelUnknown")}</p>
      <p className="text-muted-foreground">{t("autopilot.resolve.live.callUsage", { tokens: (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0), cost: attempt?.cost?.toFixed(4) ?? "—" })}</p>
      <details className="mt-1" onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
        <summary className="min-h-11 cursor-pointer py-3 font-medium [@media(pointer:fine)]:min-h-6 [@media(pointer:fine)]:py-1">{t("autopilot.resolve.live.messages")}</summary>
        <div className="space-y-2 pt-1">
          <p className="font-medium">{t("autopilot.resolve.live.request")}</p><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words">{texts?.request ?? "…"}</pre>
          <p className="font-medium">{t("autopilot.resolve.live.reply")}</p><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words">{texts?.reply ?? "…"}</pre>
        </div>
      </details>
    </li>
  );
}

interface ResolutionProgressProps {
  bookId: string;
  job: ResolveProposalsStatus;
  navigate?: boolean;
  compact?: boolean;
  /** A host that reveals a draft in its own view before scrolling to it. */
  onNavigate?: (id: string) => void;
  /** A decision form/card has focus: live following waits instead of moving the page. */
  deciding?: boolean;
  /** Director could not choose this draft: ask it to merge the two versions, or show the next. */
  onDecideAnyway?: (id: string) => void;
  onGoNext?: (id: string) => void;
  decisionBusy?: boolean;
  /** A shared Studio controller owns Follow live when supplied. */
  followLive?: boolean;
  onFollowLiveChange?: (follow: boolean) => void;
}

/** The live operation is deliberately separate from the autopilot run. */
export function ResolutionProgressPanel({ bookId, job, navigate = false, compact = false, onNavigate, deciding = false, onDecideAnyway, onGoNext, decisionBusy = false, followLive, onFollowLiveChange }: ResolutionProgressProps) {
  const { t } = useTranslation();
  const source = useCallsSource(bookId);
  const [now, setNow] = useState(() => Date.now());
  const [localFollow, setLocalFollow] = useState(false);
  const follow = followLive ?? localFollow;
  const setFollow = onFollowLiveChange ?? setLocalFollow;
  const [calls, setCalls] = useState<AiCallRecord[]>([]);
  const [queuedTarget, setQueuedTarget] = useState<{ id: string; target: string } | null>(null);
  const [draftFocused, setDraftFocused] = useState(false);
  const lastFollowedCurrent = useRef<string | undefined>(job.current?.id);
  const navigationTimer = useRef<number | undefined>(undefined);
  const rows = job.rows ?? job.result?.drafts.map((draft) => ({ id: draft.id, target: draft.target, state: "done" as const, outcome: draft.outcome })) ?? [];
  const current = job.current?.id;
  const next = rows.find((row) => row.state === "waiting") ?? null;
  const phase = current ? "active" : rows.some((row) => row.outcome === "left") ? "blocked" : next ? "ready-next" : "active";
  const resultById = new Map((job.result?.drafts ?? []).map((draft) => [draft.id, draft]));
  const summary = `${job.completed ?? rows.filter((row) => row.state === "done" || row.state === "error").length}/${rows.length}`;
  const navigateTo = (id: string) => {
    if (navigationTimer.current !== undefined) window.clearTimeout(navigationTimer.current);
    navigationTimer.current = window.setTimeout(() => {
      navigationTimer.current = undefined;
      if (onNavigate) onNavigate(id);
      else scrollToDraftCandidate(id);
    }, 0);
  };

  useEffect(() => {
    if (job.state !== "running") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [job.state]);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const read = async () => {
      if (!source.available || !job.jobId) return;
      const task = await source.readTask(bookId, job.jobId).catch(() => null);
      if (active && task) setCalls([...task.calls]);
      if (active && job.state === "running") timer = window.setTimeout(() => void read(), source.pollMs || 1000);
    };
    void read();
    return () => { active = false; if (timer !== undefined) window.clearTimeout(timer); };
  }, [bookId, job.jobId, job.state, source]);

  useEffect(() => {
    const update = () => setDraftFocused(document.activeElement instanceof HTMLElement && Boolean(document.activeElement.closest("[data-draft-candidate]")));
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    update();
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
    };
  }, []);

  useEffect(() => {
    // A controlled host advances only after completion, using the shared queue state.
    if (followLive !== undefined) return;
    if (!follow) {
      lastFollowedCurrent.current = current;
      return;
    }
    if (!navigate || !current || lastFollowedCurrent.current === current) return;
    lastFollowedCurrent.current = current;
    setQueuedTarget({ id: current, target: job.current?.target ?? "" });
  }, [current, follow, followLive, job.current?.target, navigate]);

  useEffect(() => {
    const focusInDraft = document.activeElement instanceof HTMLElement && Boolean(document.activeElement.closest("[data-draft-candidate]"));
    if (!queuedTarget || !follow || deciding || draftFocused || focusInDraft) return;
    navigateTo(queuedTarget.id);
    setQueuedTarget(null);
  }, [queuedTarget, follow, deciding, draftFocused, onNavigate]);

  useEffect(() => () => {
    if (navigationTimer.current !== undefined) window.clearTimeout(navigationTimer.current);
  }, []);

  const usage = useMemo(() => job.usage ?? job.result?.usage, [job.usage, job.result?.usage]);
  return (
    <section data-resolution-progress data-host={job.host ?? ""} aria-label={t("autopilot.resolve.live.label")} className={cn("space-y-3", compact ? "text-xs" : "rounded-xl border border-layer bg-card p-3 text-xs shadow-sm")}>
      <header className="space-y-1">
        <h2 className="text-sm font-semibold">{t("autopilot.resolve.live.title")}</h2>
        <p className="text-muted-foreground">{t("autopilot.resolve.live.operation", { host: job.host ?? "browser" })} · {t("autopilot.resolve.live.elapsed", { value: elapsed(job, now) })}</p>
        <p className="text-muted-foreground">{t("autopilot.resolve.live.summary", { active: job.active ?? 0, queued: job.queued ?? rows.filter((row) => row.state === "waiting").length, completed: job.completed ?? 0, errors: job.counts?.errors ?? 0 })}</p>
        <p data-resolution-state={phase} className="font-medium">{t(`autopilot.resolve.live.phase.${phase === "ready-next" ? "readyNext" : phase}`)}</p>
        {(queuedTarget || next) && <p data-resolution-queued-next="" className="text-muted-foreground">{t("autopilot.resolve.live.queuedNext", { target: targetText((queuedTarget ?? next!).target, t) })}</p>}
      </header>
      {job.state === "running" && (
        <div role="status" aria-live="polite" className="flex items-center gap-2 font-medium">
          <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
          <span>{job.progress ? t("autopilot.resolve.dialog.progress", { index: job.progress.index, total: job.progress.total }) : t("autopilot.resolve.dialog.progressWaiting")}</span>
        </div>
      )}
      {job.progress && <ProgressBar label={t("autopilot.resolve.dialog.progressLabel")} now={job.progress.index} max={job.progress.total} valueText={t("autopilot.resolve.dialog.progress", { index: job.progress.index, total: job.progress.total })} />}
      {navigate && (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 py-2 font-medium [@media(pointer:fine)]:min-h-6 [@media(pointer:fine)]:py-0">
          <input type="checkbox" checked={follow} onChange={(event) => setFollow(event.target.checked)} className="h-4 w-4" />
          {t("autopilot.resolve.live.follow")}
        </label>
      )}
      <ul aria-label={t("autopilot.resolve.live.drafts", { count: rows.length })} className="max-h-80 space-y-1 overflow-y-auto">
        {rows.map((row: ResolveProposalRow) => {
          const Icon = row.state === "running" ? Loader2 : row.outcome ? OUTCOME_ICON[row.outcome] : Circle;
          const result = resultById.get(row.id);
          const blocked = Boolean(result && resolutionNeedsAuthor(result));
          const rowPhase = row.state === "running" ? "active" : blocked ? "blocked" : row.id === next?.id && !current ? "ready-next" : "queued";
          const label = blocked ? t("autopilot.resolve.live.phase.blocked") : row.outcome ? t(`autopilot.resolve.outcome.${row.outcome}`) : rowPhase === "ready-next" ? t("autopilot.resolve.live.phase.readyNext") : t(`autopilot.resolve.live.row.${row.state}`);
          return <li key={row.id} data-resolution-row-state={rowPhase} className={cn("rounded-md border p-2", row.state === "running" && "border-primary bg-primary/5", blocked && "border-amber-600/50 bg-amber-500/10")}>
            <button type="button" className="flex min-h-11 w-full items-start gap-2 text-left [@media(pointer:fine)]:min-h-6" disabled={!navigate} onClick={() => navigateTo(row.id)}>
              <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", row.state === "running" && "motion-safe:animate-spin")} aria-hidden="true" />
              <span className="min-w-0"><span className="block break-words font-medium">{targetText(row.target, t)}</span><span className="block text-muted-foreground">{label}{row.step ? ` · ${t(`autopilot.resolve.live.step.${row.step}`)}` : ""}</span></span>
            </button>
            {blocked && (onDecideAnyway || onGoNext) && <div className="mt-2 flex flex-wrap gap-2">
              {onDecideAnyway && <Button type="button" size="sm" data-resolution-decide-anyway={row.id} disabled={decisionBusy || job.state === "running"} onClick={() => onDecideAnyway(row.id)}><GitMerge aria-hidden="true" />{t("compare.director.decideAnyway")}</Button>}
              {onGoNext && <Button type="button" size="sm" variant="outline" data-resolution-go-next={row.id} disabled={decisionBusy} onClick={() => onGoNext(row.id)}>{t("compare.director.goNext")}<ChevronRight aria-hidden="true" /></Button>}
            </div>}
          </li>;
        })}
      </ul>
      <p className="rounded-md bg-muted px-2 py-1.5 text-muted-foreground">{t("autopilot.resolve.live.outcomes", { used: countOf(job, "used"), kept: countOf(job, "kept"), merged: countOf(job, "merged"), left: countOf(job, "left"), done: summary })}</p>
      <p className="text-muted-foreground">{t("autopilot.resolve.live.usage", { calls: usage?.calls ?? 0, tokens: usage?.tokens ?? 0, cost: usage?.cost?.toFixed(4) ?? "—" })}</p>
      {calls.length > 0 && <section aria-label={t("autopilot.resolve.live.calls")} className="space-y-1"><h3 className="font-semibold">{t("autopilot.resolve.live.calls")}</h3><ol className="space-y-1">{calls.map((call) => <CallTrace key={call.callId} call={call} bookId={bookId} />)}</ol></section>}
    </section>
  );
}

export function ResolutionProgressResponsive(props: ResolutionProgressProps) {
  const { t } = useTranslation();
  return <>
    <details className="rounded-xl border bg-card p-3 lg:hidden" data-resolution-drawer>
      <summary className="flex min-h-11 cursor-pointer items-center justify-between text-xs font-medium"><span>{t("autopilot.resolve.live.title")}</span><span className="text-muted-foreground">{props.job.completed ?? 0}/{props.job.rows?.length ?? props.job.progress?.total ?? 0}</span></summary>
      <ResolutionProgressPanel {...props} compact />
    </details>
    <aside className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] overflow-y-auto lg:block" data-resolution-sidebar><ResolutionProgressPanel {...props} /></aside>
  </>;
}
