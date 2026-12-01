import { useId } from "react";
import { useTranslation } from "react-i18next";
import "@/i18n/reviewRewrite";
import { Label } from "@/components/ui/label";
import { REWRITE_ROUNDS, REWRITE_TARGETS, REVIEW_REWRITE_SERVER_VERSION, type RewriteSettings } from "@/outline/reviewRewriteModel";
import { FinalDecisionField } from "@/components/outline/studio/FinalDecisionField";
import { DESIGN_FINAL_DECISION_SERVER_VERSION } from "@/outline/designReviewModel";

export interface ReviewRewriteFieldsProps {
  value: RewriteSettings;
  onChange: (next: RewriteSettings) => void;
  disabled?: boolean;
  /** The personal server cannot rewrite (it lacks `autopilot-design-review-rewrite`): the option is off and says why. */
  serverWithout?: boolean;
  /** The server cannot take the one extra decisive round. */
  serverWithoutFinalDecision?: boolean;
  /** Show the switch that turns the rewrite on (absent: it is on, as «One more pass» asks). */
  toggle?: boolean;
  /** What the review costs, said under the fields. */
  estimate?: string | null;
}

/**
 * The target and the rounds of a review on request that writes again what falls short (#131): a switch, the vote to reach (the director's approval score unless the
 * author chooses one) and how many times a chapter is judged at most, with what it costs. Real controls with their labels, at least 44 pixels high on a phone.
 */
export function ReviewRewriteFields({ value, onChange, disabled = false, serverWithout = false, serverWithoutFinalDecision = false, toggle = true, estimate }: ReviewRewriteFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  const on = value.rewrite && !serverWithout;
  return (
    <div data-review-rewrite-fields="" className="space-y-2">
      {toggle && (
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            id={`${id}-rewrite`}
            data-review-rewrite=""
            checked={on}
            disabled={disabled || serverWithout}
            aria-describedby={`${id}-rewrite-hint`}
            className="mt-0.5 h-6 w-6 shrink-0 accent-primary"
            onChange={(event) => onChange({ ...value, rewrite: event.target.checked })}
          />
          <div className="space-y-0.5">
            <Label htmlFor={`${id}-rewrite`} className="text-sm font-medium">{t("reviewRewrite.toggle")}</Label>
            <p id={`${id}-rewrite-hint`} className="max-w-2xl text-xs text-muted-foreground">{t("reviewRewrite.toggleHint")}</p>
          </div>
        </div>
      )}
      {serverWithout && <p data-review-rewrite-blocked="" className="text-xs text-muted-foreground">{t("reviewRewrite.blocked", { version: REVIEW_REWRITE_SERVER_VERSION })}</p>}
      {on && (
        <div className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-target`} className="text-xs font-medium">{t("reviewRewrite.target")}</Label>
            <select id={`${id}-target`} data-review-target="" value={value.target} disabled={disabled} className="h-11 w-full rounded-md border border-field bg-background px-2 text-sm sm:h-9 sm:w-auto" onChange={(event) => onChange({ ...value, target: event.target.value })}>
              <option value="">{t("reviewRewrite.targetDirector")}</option>
              {REWRITE_TARGETS.map((score) => <option key={score} value={String(score)}>{t("reviewRewrite.targetOption", { score })}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-rounds`} className="text-xs font-medium">{t("reviewRewrite.rounds")}</Label>
            <select id={`${id}-rounds`} data-review-rounds="" value={value.rounds} disabled={disabled} className="h-11 w-full rounded-md border border-field bg-background px-2 text-sm sm:h-9 sm:w-auto" onChange={(event) => onChange({ ...value, rounds: Number(event.target.value) })}>
              {REWRITE_ROUNDS.map((rounds) => <option key={rounds} value={rounds}>{t("reviewRewrite.roundsOption", { count: rounds })}</option>)}
            </select>
          </div>
          </div>
          <FinalDecisionField
            id={`${id}-final-decision`}
            checked={value.forceFinalDecision === true && !serverWithoutFinalDecision}
            disabled={disabled || serverWithoutFinalDecision}
            label={t("reviewRewrite.finalDecision.label")}
            hint={serverWithoutFinalDecision ? t("reviewRewrite.finalDecision.oldServer", { version: DESIGN_FINAL_DECISION_SERVER_VERSION }) : t("reviewRewrite.finalDecision.hint")}
            onChange={(checked) => onChange({ ...value, forceFinalDecision: checked })}
          />
        </div>
      )}
      {estimate && <p data-review-estimate="" className="text-xs text-muted-foreground">{estimate}</p>}
    </div>
  );
}
