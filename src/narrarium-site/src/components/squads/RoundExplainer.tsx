import "@/i18n/squads";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Brain, CircleAlert, ClipboardList, Flag, Gavel, MessageSquareQuote, PenLine, Repeat, ThumbsUp, Wrench } from "lucide-react";
import { describeRound, resolveSquadLineup, splitStage, type PilotStageId, type RoundDescription, type Squad, type SquadRoster } from "narrarium-engine";
import { formatMinutes, formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { useBudgetOutlook } from "@/costs/useBudgetOutlook";
import { useMoney } from "@/costs/useMoney";
import { editorialEstimateModels } from "@/editorial/moneyEstimate";
import { cn } from "@/lib/utils";
import { useSquadRoster } from "@/squads/roster";
import { useSquads } from "@/squads/useSquads";
import { useSettingsStore } from "@/store/settingsStore";

export interface RoundExplainerProps {
  bookId: string;
  stage: PilotStageId;
  squadId: string;
  /** How many units the stage goes through (chapters; the whole Synopsis counts once in a design validation). */
  units: number;
  /** One short block (the cards of the Team page): the title, the round as one paragraph, the estimate. */
  compact?: boolean;
  /** What a host that already holds them passes, so that the explainer does not read the book again: the roster, the squads, or the (unsaved) squad itself. */
  roster?: SquadRoster | null;
  squads?: readonly Squad[];
  squad?: Squad | null;
  /** The squad that stands in when `squadId` names none (the book's default of the family). */
  fallbackSquadId?: string;
  className?: string;
}

const ROLE_ICON = { makes: PenLine, discusses: MessageSquareQuote, votes: ThumbsUp, checks: ClipboardList, decides: Gavel, target: Flag, rounds: Repeat, shortfall: Wrench, then: Brain } as const;

/**
 * The round in plain words (docs-internal/autopilot-squads-spec.md §8): the lineup of a stage resolved against the book's roster and described by the engine (`describeRound`) — who makes the version, who discusses,
 * who votes, who checks, who decides, what passes, how many rounds, what happens if it falls short — with the notes in amber and the estimate (calls, money, minutes) against the budget. One component for the
 * Autopilot card, the plan dialog, the Scripting and Writing launchers, the Studio launcher and the Team page's cards.
 */
export function RoundExplainer({ bookId, stage, squadId, units, compact = false, roster: givenRoster, squads: givenSquads, squad: givenSquad, fallbackSquadId, className }: RoundExplainerProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const money = useMoney();
  const settings = useSettingsStore((store) => store.settings);
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const [open, setOpen] = useState(false);
  const own = useSquadRoster(bookId, givenRoster === undefined);
  const ownSquads = useSquads(bookId, givenSquads === undefined && givenSquad === undefined);
  const roster = givenRoster === undefined ? own.roster : givenRoster;
  const squads = givenSquads ?? ownSquads.loaded?.squads;
  const family = splitStage(stage).family;
  const squad = givenSquad ?? squads?.find((entry) => entry.id === squadId) ?? null;
  const fallback = !squad && squads && fallbackSquadId ? squads.find((entry) => entry.id === fallbackSquadId) ?? null : null;
  const used = squad ?? fallback;
  const models = useMemo(() => editorialEstimateModels(settings), [settings]);

  const described = useMemo<{ description: RoundDescription } | { problem: true } | null>(() => {
    if (!roster || !used) return null;
    try {
      const resolved = resolveSquadLineup(used, stage, roster);
      return { description: describeRound(resolved, roster, { family, units: Math.max(1, units), language: locale, estimate: { models, currency: money.display } }) };
    } catch {
      return { problem: true };
    }
  }, [roster, used, stage, family, units, locale, models, money.display]);

  const description = described && "description" in described ? described.description : null;
  const cost = description?.estimate.cost ?? null;
  const outlook = useBudgetOutlook({ bookId, cost: description ? cost : undefined, currency: cost?.currency ?? money.display });
  const title = t(`squads.stage.${stage}`);
  const titleId = `${id}-title`;

  const estimateLine = (value: RoundDescription["estimate"]) => {
    const calls = value.calls.min === value.calls.max ? t("squads.round.callsExact", { max: value.calls.max }) : t("squads.round.calls", { min: value.calls.min, max: value.calls.max });
    const range = value.cost ? roundMoneyRange({ min: value.cost.min, max: value.cost.max }) : null;
    const price = value.cost && range
      ? range.min === range.max ? t("squads.round.costAbout", { amount: formatMoney(range.max, value.cost.currency, locale) }) : t("squads.round.cost", { min: formatMoney(range.min, value.cost.currency, locale), max: formatMoney(range.max, value.cost.currency, locale) })
      : t("squads.round.unpriced");
    const minutes = value.minutes ? t("squads.round.minutes", { min: formatMinutes(value.minutes.min, locale), max: formatMinutes(value.minutes.max, locale) }) : null;
    return [t("squads.round.units", { count: value.units }), calls, price, minutes].filter(Boolean).join(" · ");
  };

  return (
    <section aria-labelledby={titleId} data-round-explainer={stage} data-compact={compact ? "" : undefined} className={cn("min-w-0 space-y-2 text-sm", className)}>
      <h3 id={titleId} className={cn("font-semibold", compact ? "text-sm" : "text-base")}>
        {title}
        {used && <span className="ml-2 text-sm font-normal text-muted-foreground" data-round-squad="">{used.name}</span>}
      </h3>
      {!roster || !used ? (
        <p role="status" className="text-muted-foreground">{t("squads.round.loading")}</p>
      ) : !description ? (
        <p role="status" className="text-amber-900 dark:text-amber-200">{t("squads.round.cannotDescribe")}</p>
      ) : (
        <>
          {!squad && fallback && <p className="text-sm text-amber-900 dark:text-amber-200">{t("squads.round.unknownSquad")}</p>}
          {compact ? (
            <p data-round-text="" className="line-clamp-3 text-muted-foreground">{description.lines.map((line) => line.text).join(" ")}</p>
          ) : (
            <>
              <ul className="space-y-1.5" data-round-lines="">
                {description.lines.map((line, index) => {
                  const Icon = ROLE_ICON[line.role];
                  return (
                    <li key={`${line.role}-${index}`} data-role={line.role} className={cn("flex items-start gap-2", index > 0 && !open && "hidden sm:flex")}>
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      <span className="min-w-0 break-words"><span className="sr-only">{t(`squads.round.role.${line.role}`)}: </span>{line.text}</span>
                    </li>
                  );
                })}
              </ul>
              {description.lines.length > 1 && (
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpen((value) => !value)}
                  className="inline-flex min-h-11 items-center rounded-md px-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:hidden"
                >
                  {t(open ? "squads.round.hide" : "squads.round.show")}
                </button>
              )}
            </>
          )}
          {description.warnings.length > 0 && (
            <ul data-round-warnings="" className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200">
              {description.warnings.map((warning) => (
                <li key={warning} className="flex items-start gap-2"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{warning}</span></li>
              ))}
            </ul>
          )}
          <p role="status" data-round-estimate="" className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{t("squads.round.estimateLabel")}: </span>
            {estimateLine(description.estimate)}
            {outlook && outlook.kind !== "unknown" && !compact && (
              <span data-round-budget={outlook.kind} className={cn("ml-1", outlook.kind !== "fits" && "font-medium text-amber-900 dark:text-amber-200")}>{t(`squads.round.budget.${outlook.kind === "may-stop" ? "mayStop" : outlook.kind}`)}</span>
            )}
          </p>
        </>
      )}
    </section>
  );
}

export default RoundExplainer;
