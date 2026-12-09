import "@/i18n/squadRound";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Play } from "lucide-react";
import { stageOf, type SquadFamily } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FIELD } from "@/components/squads/fields";
import { RoundExplainer } from "@/components/squads/RoundExplainer";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { addToRunningPilot, runningPilot, squadRoundEdit, squadRoundPlan, startSquadRound, type SquadRoundOutcome } from "@/narrarium/squadRound";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useSquadRoster } from "@/squads/roster";
import { useSquads } from "@/squads/useSquads";
import { cn } from "@/lib/utils";

/** A chapter the round may work on, as the launcher knows it. */
export interface SquadRoundChapter {
  number: number;
  title: string;
  /** It already has what the round makes (Scripts, prose): the new version arrives as a proposal beside it. */
  hasContent?: boolean;
  /** What it is made from is approved (its Synopsis entry for Scripts, its Scripts for prose). */
  upstreamApproved?: boolean;
}

export interface SquadRoundDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookId: string;
  family: Extract<SquadFamily, "scripting" | "writing">;
  chapters: readonly SquadRoundChapter[];
  /** The chapters chosen when it opens (all of them by default). */
  initial?: readonly number[];
  /** Called with what the start came to, when it started or was added to the plan. */
  onStarted?: (outcome: Extract<SquadRoundOutcome, { status: "started" | "added" }>) => void;
}

/**
 * The two-click launcher of a squad round (docs-internal/autopilot-squads-spec.md §7.2): it opens already showing the default squad of the family and the round in words (`RoundExplainer`), the chapters it works on,
 * an optional prompt, the check «then validate and approve if it passes» and the estimate against the budget; **Start** hands a one-family plan to the autopilot (or adds the chapters to the plan that runs).
 * Choosing another squad re-draws the round; «Customize…» opens the squads of the book in another tab.
 */
export function SquadRoundDialog({ open, onOpenChange, bookId, family, chapters, initial, onStarted }: SquadRoundDialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const { book, structure } = useBookStructure(bookId);
  const { branch } = useWorkingBranch(bookId);
  const language = structure?.language || "en";
  const squadsState = useSquads(bookId, open);
  const { roster } = useSquadRoster(bookId, open);
  const view = useBookAutopilotView(bookId);
  const state = view.snapshot?.state ?? null;
  const running = runningPilot(state);
  const loaded = squadsState.loaded;
  const ofFamily = useMemo(() => loaded?.squads.filter((entry) => entry.family === family) ?? [], [loaded, family]);
  const defaultId = loaded?.defaults[family] ?? "";
  const [squadId, setSquadId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [validate, setValidate] = useState(false);
  const [assume, setAssume] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ tone: "error"; text: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const validateStage = stageOf(family, "validate");
  const createStage = stageOf(family, "create");
  // Opening: the squads' defaults, the chapters, and the check that follows what the book's plan already does (validate on).
  const opened = useRef(false);
  useEffect(() => {
    if (!open) {
      opened.current = false;
      return;
    }
    if (opened.current || !loaded) return;
    opened.current = true;
    setSquadId(defaultId);
    setPrompt("");
    setAssume(false);
    setOutcome(null);
    setChosen(new Set(initial ?? chapters.map((chapter) => chapter.number)));
    setValidate(Boolean((running ?? state?.options.pilot)?.stages[validateStage]?.on));
  }, [open, loaded, defaultId, chapters, initial, running, state, validateStage]);

  const effectiveSquadId = ofFamily.some((entry) => entry.id === squadId) ? squadId : defaultId;
  const squad = ofFamily.find((entry) => entry.id === effectiveSquadId) ?? null;
  const picked = chapters.filter((chapter) => chosen.has(chapter.number));
  const withContent = picked.filter((chapter) => chapter.hasContent).length;
  const unapproved = picked.filter((chapter) => chapter.upstreamApproved === false).length;
  const blocked = picked.length > 0 && unapproved === picked.length && !assume;
  const decider = squad?.validate.decider ?? "director";
  const directorName = roster?.director?.name || t("squadRound.validate.directorFallback");
  const many = chapters.length > 1;
  const ready = Boolean(book && loaded && roster && squad && picked.length > 0 && !blocked);

  const toggle = (number: number) => setChosen((previous) => {
    const next = new Set(previous);
    if (next.has(number)) next.delete(number);
    else next.add(number);
    return next;
  });

  const start = async () => {
    if (!book || !roster || !loaded || !squad) return;
    setBusy(true);
    setOutcome(null);
    abort.current?.abort();
    abort.current = new AbortController();
    const input = { family, chapters: picked.map((chapter) => chapter.number), squadId: squad.id, roster, squads: loaded.squads, defaults: loaded.defaults, validate, prompt, assumeUpstream: assume };
    try {
      const result = running
        ? await addToRunningPilot(bookId, squadRoundEdit(running, input))
        : await startSquadRound({ book, branch, plan: squadRoundPlan(input), squads: loaded.squads, language, signal: abort.current.signal });
      if (result.status === "started" || result.status === "added") {
        onStarted?.(result);
        onOpenChange(false);
        return;
      }
      const text = result.status === "problems" ? t("squadRound.problems", { problems: result.problems.join(" ") })
        : result.status === "unsupported" ? t("squadRound.runningNoEdit")
        : result.status === "refused" ? t("squadRound.refused", { reason: result.reason })
        : t("squadRound.failed", { reason: result.reason });
      setOutcome({ tone: "error", text });
    } finally {
      setBusy(false);
    }
  };

  const titleKey = family === "scripting" ? "squadRound.title.scripting" : "squadRound.title.writing";
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto" data-squad-round-dialog={family}>
        <DialogHeader>
          <DialogTitle>{t(titleKey)}</DialogTitle>
          <DialogDescription>{t(`squadRound.description.${family}`)}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) void start(); }}>
          {!loaded ? (
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{squadsState.error ? t("squadRound.squad.failed", { message: squadsState.error }) : t("squadRound.squad.loading")}</p>
          ) : (
            <>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`${id}-squad`} className="text-sm font-medium">{t("squadRound.squad.label")}</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <select id={`${id}-squad`} className={cn(FIELD, "sm:max-w-sm")} value={effectiveSquadId} disabled={busy || Boolean(running && running.stages[createStage].on)} onChange={(event) => setSquadId(event.target.value)} data-squad-round-select="">
                    {ofFamily.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.id === defaultId ? ` — ${t("squadRound.default")}` : ""}</option>)}
                  </select>
                  <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
                    <Link to={`/app/books/${encodeURIComponent(bookId)}/team/squads`} target="_blank" rel="noopener" aria-describedby={`${id}-customize`} data-squad-round-customize="">{t("squadRound.squad.customize")}</Link>
                  </Button>
                  <span id={`${id}-customize`} className="sr-only">{t("squadRound.squad.customizeHint")}</span>
                </div>
              </div>

              <RoundExplainer bookId={bookId} stage={createStage} squadId={effectiveSquadId} units={Math.max(1, picked.length)} roster={roster ?? null} squads={loaded.squads} fallbackSquadId={defaultId} />

              <fieldset className="min-w-0 space-y-2" data-squad-round-scope="">
                <legend className="text-sm font-medium">{t("squadRound.scope.legend")}</legend>
                {many ? (
                  <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                    {chapters.map((chapter) => (
                      <li key={chapter.number}>
                        <label className="flex min-h-6 items-start gap-2 text-sm [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:items-center">
                          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={chosen.has(chapter.number)} disabled={busy} onChange={() => toggle(chapter.number)} data-squad-round-chapter={chapter.number} />
                          <span className="min-w-0 break-words">{t("squadRound.scope.one", { number: chapter.number, title: chapter.title.trim() || "—" })}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : (
                  chapters[0] && <p className="text-sm">{t("squadRound.scope.one", { number: chapters[0].number, title: chapters[0].title.trim() || "—" })}</p>
                )}
                <p role="status" className="text-xs text-muted-foreground" data-squad-round-count={picked.length}>{picked.length === 0 ? t("squadRound.scope.none") : t("squadRound.scope.count", { count: picked.length })}</p>
                {withContent > 0 && <p className="text-xs text-muted-foreground">{t("squadRound.scope.withContent", { count: withContent, what: t(family === "scripting" ? "squadRound.scope.whatScripting" : "squadRound.scope.whatWriting") })}</p>}
              </fieldset>

              {unapproved > 0 && (
                <div className="space-y-1" data-squad-round-gating={blocked ? "blocked" : "some"}>
                  <label className="flex min-h-6 items-start gap-2 text-sm [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:items-center">
                    <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={assume} disabled={busy} onChange={(event) => setAssume(event.target.checked)} data-squad-round-assume="" />
                    <span>{t("squadRound.gating.label")}</span>
                  </label>
                  <p className={cn("text-xs", blocked ? "text-amber-900 dark:text-amber-200" : "text-muted-foreground")}>{blocked ? t(family === "scripting" ? "squadRound.gating.blocked" : "squadRound.gating.writingBlocked") : t("squadRound.gating.hint")}</p>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor={`${id}-prompt`} className="text-sm font-medium">{t("squadRound.prompt.label")}</Label>
                <Textarea id={`${id}-prompt`} value={prompt} rows={2} disabled={busy} aria-describedby={`${id}-prompt-hint`} onChange={(event) => setPrompt(event.target.value)} />
                <p id={`${id}-prompt-hint`} className="text-xs text-muted-foreground">{t("squadRound.prompt.hint")}</p>
              </div>

              <div className="space-y-2">
                <label className="flex min-h-6 items-start gap-2 text-sm font-medium [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:items-center">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={validate} disabled={busy} aria-describedby={`${id}-validate-hint`} onChange={(event) => setValidate(event.target.checked)} data-squad-round-validate="" />
                  <span>{t("squadRound.validate.label")}</span>
                </label>
                <p id={`${id}-validate-hint`} className="text-xs text-muted-foreground">{decider === "director" ? t("squadRound.validate.hintDirector", { director: directorName }) : t("squadRound.validate.hintAuthor")}</p>
                {validate && <RoundExplainer bookId={bookId} stage={validateStage} squadId={effectiveSquadId} units={Math.max(1, picked.length)} roster={roster ?? null} squads={loaded.squads} fallbackSquadId={defaultId} compact />}
              </div>
            </>
          )}
          {running && <p className="text-sm" data-squad-round-running="">{t("squadRound.running")}</p>}
          {outcome && <p role="alert" className="break-words text-sm text-destructive" data-squad-round-outcome="error">{outcome.text}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="h-11 sm:h-9" disabled={busy} onClick={() => onOpenChange(false)}>{t("squadRound.cancel")}</Button>
            <Button type="submit" className="h-11 sm:h-9" disabled={!ready || busy} data-squad-round-start="">
              {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
              {busy ? t("squadRound.starting") : running ? t("squadRound.startRunning") : t("squadRound.start")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default SquadRoundDialog;
