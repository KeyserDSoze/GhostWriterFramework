import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleDashed, CircleDot, CircleOff, HelpCircle, Loader2, Lock, Map as MapIcon, Octagon } from "lucide-react";
import type { PilotStageId, PilotSummary, StageProgress, StageState } from "narrarium-engine";
import "@/i18n/pilot";
import { Button } from "@/components/ui/button";
import { PILOT_FAMILIES, stageHref, stageOfFamily, type PilotFamily } from "@/autopilot/pilotModel";
import { cn } from "@/lib/utils";

const STATE_ICON: Record<StageState, typeof CircleDot> = {
  off: CircleOff,
  blocked: Lock,
  todo: CircleDashed,
  working: Loader2,
  "waiting-decision": HelpCircle,
  partial: CircleDot,
  done: CheckCircle2,
};

const STATE_TONE: Record<StageState, string> = {
  off: "border-dashed text-muted-foreground",
  blocked: "border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  todo: "text-foreground",
  working: "border-primary/60 bg-primary/10 text-foreground",
  "waiting-decision": "border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200",
  partial: "border-primary/40 text-foreground",
  done: "border-emerald-600/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
};

/** One chip: a stage with its counter, its state (an icon and, for a screen reader, the word) and the way to its page. */
function StageChip({ bookId, stage, progress, stopsHere }: { bookId: string; stage: PilotStageId; progress: StageProgress; stopsHere: boolean }) {
  const { t } = useTranslation();
  const kind = stage.endsWith("-validate") ? "validate" : "create";
  const Icon = STATE_ICON[progress.state];
  const counter = progress.state === "off" ? t("pilot.state.off") : `${progress.done}/${progress.total}`;
  const label = t(`pilot.chip.aria.${kind}`, { stage: t(`pilot.stage.${stage}`), done: progress.done, total: progress.total, state: t(`pilot.state.${progress.state}`) });
  return (
    <li className="min-w-0">
      <Link
        to={stageHref(bookId, stage)}
        data-stage-chip={stage}
        data-stage-state={progress.state}
        aria-label={stopsHere ? `${label}. ${t("pilot.stopsHere")}` : label}
        className={cn("flex min-h-11 min-w-0 flex-col justify-center rounded-lg border px-2 py-1.5 text-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", STATE_TONE[progress.state])}
      >
        <span className="truncate font-medium">{t(`pilot.kind.${kind}`)}</span>
        <span className="flex items-center gap-1 tabular-nums">
          <Icon className={cn("h-3.5 w-3.5 shrink-0", progress.state === "working" && "motion-safe:animate-spin")} aria-hidden="true" />
          <span data-stage-counter="">{counter}</span>
        </span>
        {stopsHere && <span data-stops-here="" className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-amber-900 dark:text-amber-200"><Octagon className="h-3 w-3 shrink-0" aria-hidden="true" />{t("pilot.stopsHere")}</span>}
      </Link>
    </li>
  );
}

export interface PilotPanelProps {
  bookId: string;
  pilot: PilotSummary;
  onPlan: () => void;
  /** Under the chips, in a disclosure: the chapters one by one. */
  detail?: ReactNode;
}

/** The name of the plan, as the panel says it: its preset, a plan of the author's, or none yet. */
function planName(t: (key: string) => string, pilot: PilotSummary): string {
  if (!pilot.plan) return t("pilot.plan.none");
  return pilot.plan.preset ? t(`pilot.preset.${pilot.plan.preset}.name`) : t("pilot.plan.custom");
}

/**
 * The pilot's panel (docs-internal/autopilot-squads-spec.md §7.1.1): the name of the plan and the six stages in three groups — Design, Scripts, Writing, each with its create and its validate chip and its counter —
 * from the engine's progress (one source for every page). On a phone the three groups are three columns of two chips. «Plan» opens the plan dialog; `detail` is the chapter-by-chapter view.
 */
export function PilotPanel({ bookId, pilot, onPlan, detail }: PilotPanelProps) {
  const { t } = useTranslation();
  const stop = pilot.plan?.stopAfter ?? null;
  return (
    <section aria-labelledby="pilot-panel-title" data-pilot-panel className="space-y-3 rounded-2xl border border-layer bg-card p-3 shadow-sm sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h2 id="pilot-panel-title" className="text-base font-semibold">{t("pilot.panel.title")}</h2>
          <p data-pilot-plan-name="" className="text-sm text-muted-foreground">{planName(t, pilot)}</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="[@media(pointer:coarse)]:h-11" aria-haspopup="dialog" data-pilot-plan-button="" onClick={onPlan}>
          <MapIcon className="h-4 w-4" aria-hidden="true" />{t("pilot.panel.plan")}
        </Button>
      </div>
      <ul className="grid grid-cols-3 gap-2" aria-label={t("pilot.panel.stages")}>
        {PILOT_FAMILIES.map((family: PilotFamily) => (
          <li key={family} className="min-w-0 space-y-1.5" data-stage-group={family}>
            <p className="truncate text-sm font-semibold" id={`pilot-group-${family}`}>{t(`pilot.family.${family}`)}</p>
            <ul aria-labelledby={`pilot-group-${family}`} className="space-y-1.5">
              {(["create", "validate"] as const).map((kind) => {
                const stage = stageOfFamily(family, kind);
                return <StageChip key={stage} bookId={bookId} stage={stage} progress={pilot.progress[stage]} stopsHere={stop === stage} />;
              })}
            </ul>
          </li>
        ))}
      </ul>
      {detail}
    </section>
  );
}
