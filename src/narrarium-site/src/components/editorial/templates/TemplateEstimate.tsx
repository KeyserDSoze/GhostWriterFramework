import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { editorialBudgetOutlook, estimateEditorialCalls, estimateEditorialCost, type EditorialPresetId, type EditorialRunTemplate } from "narrarium-engine";
import "@/i18n/editorial";
import "@/i18n/editorialTemplates";
import { formatWhole } from "@/autopilot/format";
import { formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { useMoney } from "@/costs/useMoney";
import { approximateTokens, editorialEstimateModels, editorialEstimateSizes, editorialReadsLines } from "@/editorial/moneyEstimate";
import { resolveTemplate } from "@/editorial/runTemplates";
import { useSettingsStore } from "@/store/settingsStore";
import { cn } from "@/lib/utils";

export interface TemplateEstimateProps {
  template: EditorialRunTemplate;
  kind: EditorialPresetId;
  /** The book's runs are carried out by the personal server (whose models this browser cannot read). */
  server?: boolean;
  /** What is wrong with the template: no estimate is made of a request the engine refuses. */
  blocked: boolean;
}

/**
 * What a run started from a template costs for a kind of work: the calls as an interval, the money (each kind of participant priced with the model the AI settings route its
 * task to), and what each kind of participant reads: the engine's estimate (`estimateEditorialCalls`, `estimateEditorialCost`) of the configuration the template resolves to,
 * with the typical sizes of a chapter (the page has no part of the book to size it by).
 */
export function TemplateEstimate({ template, kind, server = false, blocked }: TemplateEstimateProps) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const settings = useSettingsStore((store) => store.settings);
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const resolved = useMemo(() => (blocked ? null : resolveTemplate(template, kind)), [template, kind, blocked]);
  const usable = resolved && resolved.problems.length === 0 ? resolved.config : null;
  const sizes = useMemo(() => (usable ? editorialEstimateSizes(usable, { entries: [], chapters: [] }) : null), [usable]);
  const calls = useMemo(() => (usable && sizes ? estimateEditorialCalls(usable, { auditWindows: sizes.auditWindows }) : null), [usable, sizes]);
  const models = useMemo(() => editorialEstimateModels(settings), [settings]);
  const cost = useMemo(() => (usable && sizes ? estimateEditorialCost(usable, { models, ...sizes, currency: money.display }) : null), [usable, sizes, models, money.display]);
  const outlook = cost && usable ? editorialBudgetOutlook(cost, { ...(usable.limits.maxCost !== undefined ? { maxCost: usable.limits.maxCost } : {}), currency: money.display }) : null;
  const moneyText = (value: number) => formatMoney(value, money.display, locale);
  const range = cost?.cost ? roundMoneyRange(cost.cost) : null;
  return (
    <div role="status" aria-labelledby="template-estimate-title" data-template-estimate="" className="space-y-1 rounded-lg border border-layer bg-muted/40 p-3 text-sm">
      <p id="template-estimate-title" className="font-semibold">{t("editorialTemplates.estimate.title")}</p>
      {calls ? (
        <>
          <p className="text-xs text-muted-foreground">{t("editorialTemplates.estimate.forKind", { kind: t(`editorialRuns.preset.${kind}.label`, { defaultValue: kind }) })}</p>
          <p data-template-estimate-calls="">{calls.min === calls.max ? t("editorialRuns.dialog.estimate.exact", { count: calls.max }) : t("editorialRuns.dialog.estimate.range", { min: calls.min, max: calls.max })}</p>
          {calls.overLimit && usable && <p className="font-medium text-amber-900 dark:text-amber-200">{t("editorialRuns.dialog.estimate.overLimit", { max: calls.max, limit: usable.limits.maxCalls })}</p>}
          {cost && (range
            ? <p data-template-estimate-cost="">{range.min === range.max ? t("editorialRuns.dialog.estimate.costAbout", { amount: moneyText(range.max) }) : t("editorialRuns.dialog.estimate.cost", { min: moneyText(range.min), max: moneyText(range.max) })}</p>
            : <p data-template-estimate-cost="unknown">{t("editorialRuns.dialog.estimate.costUnknown", { tasks: cost.unpriced.map((task) => t(`editorialRuns.dialog.estimate.task.${task}`, { defaultValue: task })).join(", ") })}</p>)}
          {cost && (
            <div data-template-estimate-reads="" className="space-y-0.5">
              <p className="font-medium">{t("editorialRuns.dialog.estimate.readsTitle")}</p>
              <ul className="list-disc space-y-0.5 pl-5 text-xs">
                {editorialReadsLines(cost).map((line) => (
                  <li key={`${line.role}-${line.capability}`} data-template-estimate-role={line.role}>
                    {t(line.tier === "extended" ? "editorialRuns.dialog.estimate.reads" : line.windowDefault ? "editorialRuns.dialog.estimate.readsWindowDefault" : "editorialRuns.dialog.estimate.readsWindow", {
                      role: t(`editorialRuns.dialog.estimate.readsRole.${line.role}`),
                      tokens: approximateTokens(line.inputTokensPerCall, locale),
                      participants: t("editorialRuns.dialog.estimate.participants", { count: line.participants }),
                      rounds: t("editorialRuns.dialog.estimate.rounds", { count: line.rounds }),
                      tier: t(`editorialRuns.dialog.estimate.tiers.${line.tier}`),
                      window: formatWhole(line.windowTokens),
                    })}
                  </li>
                ))}
              </ul>
              <p className="text-xs">{t("editorialRuns.dialog.estimate.inputTotal", { min: approximateTokens(cost.inputTokens.min, locale), max: approximateTokens(cost.inputTokens.max, locale) })}</p>
            </div>
          )}
          {outlook && <p data-template-estimate-budget={outlook.kind} className={cn(outlook.kind === "may-stop" || outlook.kind === "stops" ? "font-medium text-amber-900 dark:text-amber-200" : "")}>{t(`editorialRuns.dialog.estimate.runBudget.${outlook.kind === "may-stop" ? "mayStop" : outlook.kind}`, { limit: moneyText(outlook.limit) })}</p>}
          {cost && <p className="text-xs text-muted-foreground">{t(server ? "editorialRuns.dialog.estimate.basisServer" : "editorialRuns.dialog.estimate.basis")}</p>}
        </>
      ) : <p className="text-muted-foreground">{t("editorialTemplates.estimate.pending")}</p>}
    </div>
  );
}
