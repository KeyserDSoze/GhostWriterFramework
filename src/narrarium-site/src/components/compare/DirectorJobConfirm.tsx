import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Clapperboard, Loader2, Play } from "lucide-react";
import type { SynopsisResolveAdoptMode, SynopsisResolveBy } from "narrarium-engine";
import "@/i18n/compare";
import { Button } from "@/components/ui/button";
import { DirectorHostChoice } from "@/components/autopilot/DirectorHostChoice";
import type { DirectorStart } from "@/autopilot/useDirectorStart";
import type { DirectorJobPlan, SynopsisDraftItem } from "@/compare/synopsisCompareModel";

export interface DirectorJobConfirmProps {
  plan: DirectorJobPlan;
  bookId: string;
  /** Where the job runs, chosen here (this browser, or the personal server), and the start that moves the book there first when it is the other side. */
  where: DirectorStart;
  /** A resolution of the proposals goes on already: another one is not started. */
  running: boolean;
  labelOf: (item: SynopsisDraftItem) => string;
  onStart: (by: SynopsisResolveBy, adoptMode: SynopsisResolveAdoptMode) => void;
  onCancel: () => void;
}

const BY: readonly SynopsisResolveBy[] = ["director", "director-brainstormer"];
const BY_KEY: Record<SynopsisResolveBy, "director" | "directorBrainstormer"> = { director: "director", "director-brainstormer": "directorBrainstormer" };
const ADOPT: readonly SynopsisResolveAdoptMode[] = ["review", "preapproved"];
/** A finger needs 44 px: the choices and the buttons of the confirmation are that tall on a touch screen. */
const TARGET = "h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9";

/**
 * «Let the Director decide», for the drafts selected: what it will do before it does it — how many drafts are selected and which it judges (the newest of each chapter; the older ones
 * set aside), which it does not judge and why, who decides (the Director, or the Director and the Brainstormer, who make a new version when neither is right), what happens to its
 * choices (advice only, the default, or applied when valid, with a warning), where it runs (this browser, which must stay open, or the personal server) and the AI calls. Starting it
 * asks the autopilot for a resolution of exactly the drafts selected; nothing is asked or written before.
 */
export function DirectorJobConfirm({ plan, bookId, where, running, labelOf, onStart, onCancel }: DirectorJobConfirmProps) {
  const starting = where.starting;
  const { t } = useTranslation();
  const id = useId();
  const titleRef = useRef<HTMLParagraphElement | null>(null);
  const [by, setBy] = useState<SynopsisResolveBy>("director");
  const [adoptMode, setAdoptMode] = useState<SynopsisResolveAdoptMode>("review");
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  const nothing = plan.judged.length === 0;

  return (
    <div data-bulk-summary="director" role="group" aria-labelledby={`${id}-title`} className="space-y-3 rounded-lg border border-layer bg-background p-3 text-sm">
      <p id={`${id}-title`} ref={titleRef} tabIndex={-1} className="flex items-start gap-2 rounded font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Clapperboard className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span>{t("compare.directorJob.title", { count: plan.ids.length })}</span>
      </p>
      <div className="space-y-1">
        {nothing ? <p data-director-job-nothing="">{t("compare.directorJob.nothing")}</p> : <p data-director-job-judged={plan.judged.length}>{t("compare.directorJob.judged", { count: plan.judged.length })}</p>}
        {plan.severalEntries > 0 && <p data-director-job-several={plan.severalEntries} data-director-job-set-aside={plan.setAside.length}>{t("compare.directorJob.several", { count: plan.severalEntries, setAside: plan.setAside.length })}</p>}
        {plan.skipped.length > 0 && (
          <div>
            <p>{t("compare.directorJob.skipped", { count: plan.skipped.length })}</p>
            <ul className="space-y-0.5">
              {plan.skipped.map(({ item, reason }) => <li key={item.candidate.id} data-bulk-skip={item.candidate.id} className="break-words"><span className="font-medium">{labelOf(item)}</span> — {t(`compare.bulk.skip.${reason}`)}</li>)}
            </ul>
          </div>
        )}
        {plan.left.length > 0 && (
          <div>
            <p>{t("compare.directorJob.left", { count: plan.left.length })}</p>
            <ul className="space-y-0.5">
              {plan.left.map(({ item, reason }) => <li key={item.candidate.id} data-director-job-left={item.candidate.id} className="break-words"><span className="font-medium">{labelOf(item)}</span> — {t(`compare.directorJob.leftReason.${reason}`)}</li>)}
            </ul>
          </div>
        )}
      </div>

      <fieldset data-director-job-by="" className="space-y-1" disabled={starting}>
        <legend className="mb-1 font-medium">{t("compare.directorJob.who")}</legend>
        {BY.map((value) => (
          <label key={value} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md px-1 py-1.5 [@media(pointer:fine)]:min-h-9">
            <input type="radio" name={`${id}-by`} value={value} checked={by === value} aria-labelledby={`${id}-by-${value}-name`} aria-describedby={`${id}-by-${value}`} onChange={() => setBy(value)} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
            <span className="min-w-0">
              <span id={`${id}-by-${value}-name`} className="block font-medium">{t(`compare.directorJob.by.${BY_KEY[value]}`)}</span>
              <span id={`${id}-by-${value}`} className="block text-xs text-muted-foreground">{t(`compare.directorJob.byHelp.${BY_KEY[value]}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <fieldset data-director-job-mode="" className="space-y-1" disabled={starting}>
        <legend className="mb-1 font-medium">{t("compare.directorJob.mode")}</legend>
        {ADOPT.map((value) => (
          <label key={value} className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md px-1 py-1.5 [@media(pointer:fine)]:min-h-9">
            <input type="radio" name={`${id}-mode`} value={value} checked={adoptMode === value} aria-labelledby={`${id}-mode-${value}-name`} aria-describedby={`${id}-mode-${value}`} onChange={() => setAdoptMode(value)} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
            <span className="min-w-0">
              <span id={`${id}-mode-${value}-name`} className="block font-medium">{t(`compare.directorJob.adopt.${value}`)}</span>
              <span id={`${id}-mode-${value}`} className="block text-xs text-muted-foreground">{t(`compare.directorJob.adoptHelp.${value}`)}</span>
            </span>
          </label>
        ))}
        {adoptMode === "preapproved" && (
          <p role="note" data-director-job-warning="" className="flex items-start gap-2 rounded-md border border-amber-700/50 bg-amber-500/10 p-2 text-amber-950 dark:border-amber-300/50 dark:text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("compare.directorJob.warning")}</span>
          </p>
        )}
      </fieldset>

      <div data-director-job-where={where.choice}>
        <DirectorHostChoice bookId={bookId} where={where} />
      </div>

      {!nothing && (
        <p data-director-job-calls={plan.calls}>
          {t("compare.directorJob.calls", { count: plan.calls })}
          {by === "director-brainstormer" && <> {t("compare.directorJob.callsBrainstormer")}</>}
        </p>
      )}
      {running && <p role="status" data-director-job-running="" className="font-medium">{t("compare.directorJob.running")}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" data-bulk-confirm="" className={TARGET} disabled={starting || running || nothing || where.busy} onClick={() => onStart(by, adoptMode)}>
          {starting ? <Loader2 className="motion-safe:animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />}
          {starting ? t("compare.directorJob.starting") : t("compare.directorJob.start")}
        </Button>
        <Button type="button" size="sm" variant="ghost" className={TARGET} disabled={starting} onClick={onCancel}>{t("compare.bulk.cancel")}</Button>
      </div>
    </div>
  );
}
