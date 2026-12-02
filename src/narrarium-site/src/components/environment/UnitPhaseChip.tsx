import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleDashed, History, Hourglass, PenLine, RotateCcw, Scale, TriangleAlert } from "lucide-react";
import type { ConsolidationLevel, UnitConsolidationFlags, UnitPhase } from "narrarium-engine";
import { cn } from "@/lib/utils";
import "@/i18n/environments";

const ICONS: Record<UnitPhase, typeof CheckCircle2> = { todo: CircleDashed, working: PenLine, review: Scale, decision: Hourglass, consolidated: CheckCircle2, reopened: RotateCcw };
const TONES: Record<UnitPhase, string> = {
  todo: "text-muted-foreground",
  working: "text-foreground",
  review: "border-sky-500/50 text-sky-900 dark:text-sky-200",
  decision: "border-amber-500/50 text-amber-900 dark:text-amber-200",
  consolidated: "border-emerald-600/50 text-emerald-800 dark:text-emerald-300",
  reopened: "border-orange-500/50 text-orange-900 dark:text-orange-200",
};

/** The phase of a unit in its environment (§5.2), in words and with an icon (never by colour alone), as an item of a list of states. */
export function UnitPhaseChip({ level, phase, prefix, className }: { level: ConsolidationLevel; phase: UnitPhase; prefix?: string; className?: string }) {
  const { t } = useTranslation();
  const Icon = ICONS[phase];
  return (
    <li data-unit-phase={phase} data-unit-level={level} className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium", TONES[phase], className)}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {prefix ? <><span className="font-normal text-muted-foreground">{`${prefix}:`}</span>{" "}</> : null}
      {t(`environments.phase.${level}.${phase}`)}
    </li>
  );
}

/** What is said beside the phase: changed since it was consolidated, possibly stale, its upstream reopened. */
export function UnitFlagChips({ flags }: { flags: Pick<UnitConsolidationFlags, "modified" | "stale" | "upstreamReopened"> }) {
  const { t } = useTranslation();
  return (
    <>
      {flags.modified && <li data-unit-flag="modified" className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200"><History className="h-3.5 w-3.5" aria-hidden="true" />{t("environments.flag.modified")}</li>}
      {flags.stale.length > 0 && <li data-unit-flag="stale" className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/50 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200"><TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />{t("environments.flag.stale")}</li>}
      {flags.upstreamReopened.length > 0 && <li data-unit-flag="upstream-reopened" className="inline-flex items-center gap-1.5 rounded-full border border-orange-500/50 px-2.5 py-0.5 text-xs font-medium text-orange-900 dark:text-orange-200"><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />{t("environments.flag.upstreamReopened")}</li>}
    </>
  );
}
