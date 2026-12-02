import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Play, Square, Users, X } from "lucide-react";
import { EDITORIAL_FINAL_STATUSES, type EditorialRunRequest, type SandboxRunUsage } from "narrarium-engine";
import "@/i18n/sandbox";
import "@/i18n/editorial";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EditorialRunDialog } from "@/components/editorial/EditorialRunDialog";
import { EditorialStatusBadge } from "@/components/editorial/EditorialStatusBadge";
import { UsageFigures, WRAP, useSandboxErrorText, useUiLanguage } from "@/components/sandbox/sandboxParts";
import { formatDate } from "@/autopilot/format";
import { teamRef } from "@/editorial/form";
import { comparisonVersions } from "@/editorial/model";
import { createAlternativeRun, dismissAlternativeDrive, driveKey, loadAlternativeRoom, startAlternativeDrive, stopAlternativeDrive, useAlternativeDrive, type AlternativeDrive, type AlternativeRoom, type DriveLine } from "@/sandbox/runs";
import type { BookEntry } from "@/types/settings";

export interface SandboxRunsProps {
  book: BookEntry;
  branch: string;
  sandboxId: string;
  /** The alternative is active: only then does an editorial run start in it. */
  active: boolean;
  /** The language of the book: the language of its editorial runs. */
  language?: string;
  /** The editorial runs of the alternative, with what they used (`null`: unknown). */
  runs: readonly SandboxRunUsage[] | null;
  /** A run ended or was started: the alternative is read again. */
  onChanged: () => void;
}

const STEP_STATE = { working: "sandbox.runs.stepWorking", done: "sandbox.runs.stepDone", failed: "sandbox.runs.stepFailed", skipped: "sandbox.runs.stepSkipped" } as const;

/** The progress of a run driven in this page: its steps as they start and end, Stop while it runs, how it ended. */
function DriveBox({ drive, names }: { drive: AlternativeDrive; names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation();
  const errorText = useSandboxErrorText();
  const line = (entry: DriveLine) => {
    const step = entry.step;
    const what = t("editorialRuns.view.stepLine", { role: t(`editorialRuns.role.${step.role}`, { defaultValue: step.role }), participant: names.get(step.participant) ?? step.participant, phase: t(`editorialRuns.phase.${step.phase}`, { defaultValue: step.phase }) });
    return `${t("sandbox.runs.round", { round: step.round })} · ${what}: ${t(STEP_STATE[entry.state])}`;
  };
  const status = drive.phase === "running"
    ? t("sandbox.runs.running")
    : drive.phase === "stopping"
      ? t("sandbox.runs.stopping")
      : drive.phase === "failed"
        ? t("sandbox.runs.failed", { detail: drive.error ? errorText(drive.error) : "" })
        : t("sandbox.runs.ended");
  return (
    <div data-sandbox-drive={drive.phase} className="space-y-2 rounded-lg border border-layer bg-background/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {(drive.phase === "running" || drive.phase === "stopping") && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        <p role="status" className="text-sm font-medium">{status}</p>
        {drive.phase === "ended" && drive.state && <EditorialStatusBadge status={drive.state.status} />}
      </div>
      <ol aria-label={t("sandbox.runs.progress")} className="max-h-72 space-y-1 overflow-y-auto text-sm">
        {drive.lines.map((entry) => (
          <li key={entry.step.key} data-step={entry.step.key} data-state={entry.state} className="break-words">
            <span className={entry.state === "failed" ? "font-medium text-destructive" : undefined}>{line(entry)}</span>
            {entry.detail && <span className="block text-xs text-muted-foreground">{entry.detail}</span>}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        {(drive.phase === "running" || drive.phase === "stopping") && (
          <Button type="button" size="sm" variant="destructive" disabled={drive.phase === "stopping"} onClick={() => stopAlternativeDrive(drive.key)}>
            <Square aria-hidden="true" />{t("sandbox.runs.stop")}
          </Button>
        )}
        {(drive.phase === "ended" || drive.phase === "failed") && (
          <Button type="button" size="sm" variant="ghost" onClick={() => dismissAlternativeDrive(drive.key)}><X aria-hidden="true" />{t("sandbox.runs.dismiss")}</Button>
        )}
      </div>
    </div>
  );
}

/**
 * «Editorial runs in this alternative»: the launcher of the editorial runs (the app's own, with the room of the book and the chapters as the alternative has
 * them) starts a run in the alternative's store, and the page drives it there with its progress and Stop; the runs it already holds are listed
 * with what they used, and one that did not end is continued here.
 */
export function SandboxRuns({ book, branch, sandboxId, active, language, runs, onChanged }: SandboxRunsProps) {
  const { t } = useTranslation();
  const uid = useId();
  const ui = useUiLanguage();
  const errorText = useSandboxErrorText();
  const key = driveKey(book, branch, sandboxId);
  const drive = useAlternativeDrive(key);
  const driving = drive !== null && (drive.phase === "running" || drive.phase === "stopping");
  const [room, setRoom] = useState<AlternativeRoom | null>(null);
  const [opening, setOpening] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // A run that ends, or stops, changed the alternative: it is read again.
  const phase = drive?.phase;
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    if (phase === "ended" || phase === "failed") changed.current();
  }, [phase]);

  const openLauncher = async () => {
    setProblem(null);
    setOpening(true);
    try {
      const loaded = await loadAlternativeRoom(book, branch, sandboxId, language);
      if (!alive.current) return;
      setRoom(loaded);
      setDialog(true);
    } catch (error) {
      if (alive.current) setProblem(errorText({ kind: "failed", detail: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (alive.current) setOpening(false);
    }
  };

  const onStart = async (request: EditorialRunRequest): Promise<{ problems?: string[]; error?: string; runId?: string }> => {
    const created = await createAlternativeRun(book, branch, sandboxId, request, ui);
    if (created.problems.length) return { problems: created.problems };
    if (created.error || !created.runId) return { error: created.error ? errorText(created.error) : "" };
    startAlternativeDrive({ book, branch, sandboxId, runId: created.runId, language: ui });
    onChanged();
    return {};
  };

  const versions = useMemo(() => (room ? comparisonVersions(room.runs, (state, candidate) => t(candidate.origin === "final" ? "editorialRuns.dialog.versions.final" : "editorialRuns.dialog.versions.round", { preset: t(`editorialRuns.preset.${state.config.preset}.label`, { defaultValue: state.config.preset }), round: candidate.round })) : []), [room, t]);
  const names = useMemo(() => new Map<string, string>(room ? [
    ...room.room.team.flatMap((profile) => [[teamRef(profile), profile.name] as const, [profile.id, profile.name] as const]),
    ...room.room.readers.map((profile) => [profile.slug, profile.name] as const),
    ...room.room.auditors.flatMap((profile) => [[profile.id, profile.name] as const, [profile.slug, profile.name] as const]),
  ] : []), [room]);

  const continueRun = (run: SandboxRunUsage) => {
    startAlternativeDrive({ book, branch, sandboxId, runId: run.runId, language: ui, resume: run.status === "paused" || run.status === "awaiting_agent" });
  };

  return (
    <section aria-labelledby={`${uid}-title`} data-sandbox-editorial-runs="" className="space-y-3">
      <div className="space-y-1">
        <h4 id={`${uid}-title`} className="flex items-center gap-2 text-base font-semibold"><Users className="h-4 w-4 text-primary" aria-hidden="true" />{t("sandbox.runs.title")}</h4>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("sandbox.runs.intro")}</p>
        <p className="max-w-3xl text-xs text-muted-foreground">{t("sandbox.runs.research")}</p>
      </div>
      <Button type="button" size="sm" className={WRAP} disabled={!active || opening || driving} onClick={() => void openLauncher()}>
        {opening ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}{opening ? t("sandbox.runs.opening") : t("sandbox.runs.start")}
      </Button>
      {problem && <Alert variant="destructive"><AlertDescription className="break-words">{problem}</AlertDescription></Alert>}
      {drive && <DriveBox drive={drive} names={names} />}

      <div className="space-y-2">
        <p className="text-sm font-medium">{t("sandbox.runs.list")}</p>
        {runs === null ? (
          <p className="text-sm text-muted-foreground">{t("sandbox.item.usageUnknown")}</p>
        ) : !runs.length ? (
          <p className="text-sm text-muted-foreground">{t("sandbox.runs.empty")}</p>
        ) : (
          <ul aria-label={t("sandbox.runs.list")} className="space-y-2">
            {runs.map((run) => {
              const ended = run.status ? EDITORIAL_FINAL_STATUSES.includes(run.status) : true;
              const here = drive?.runId === run.runId && driving;
              return (
                <li key={run.runId} data-sandbox-run={run.runId} data-status={run.status ?? ""} className="flex flex-col gap-2 rounded-lg border border-layer bg-background/60 p-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <code className="break-all text-xs">{run.runId}</code>
                      {run.status && <EditorialStatusBadge status={run.status} />}
                      {run.inherited && <span className="text-xs text-muted-foreground">{t("sandbox.runs.inherited")}</span>}
                    </p>
                    <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {run.createdAt && <span>{t("sandbox.runs.created", { date: formatDate(run.createdAt) })}</span>}
                      <UsageFigures total={run.usage ?? { calls: null, cost: null }} />
                    </p>
                    {run.problem && <p className="break-words text-xs text-destructive">{t("sandbox.runs.unreadable", { detail: run.problem })}</p>}
                  </div>
                  {!ended && !here && active && (
                    <Button type="button" size="sm" variant="outline" className={`${WRAP} sm:shrink-0`} disabled={driving} aria-label={t("sandbox.item.named", { action: run.status === "paused" || run.status === "awaiting_agent" ? t("sandbox.runs.resume") : t("sandbox.runs.continue"), title: run.runId })} onClick={() => continueRun(run)}>
                      <Play aria-hidden="true" />{run.status === "paused" || run.status === "awaiting_agent" ? t("sandbox.runs.resume") : t("sandbox.runs.continue")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {dialog && room && (
        <EditorialRunDialog
          open
          onOpenChange={(open) => { if (!open) setDialog(false); }}
          book={book}
          entries={room.entries}
          chapters={room.chapters}
          team={room.room.team}
          readers={room.room.readers}
          auditors={room.room.auditors}
          {...(language ? { language } : {})}
          {...(room.room.saga ? { saga: room.room.saga } : {})}
          versions={versions}
          onStart={onStart}
        />
      )}
    </section>
  );
}

export default SandboxRuns;
