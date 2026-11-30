import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { OutlineFieldDifference } from "narrarium-engine";
import { Badge } from "@/components/ui/badge";
import { SynopsisReviewPrompt } from "@/components/outline/studio/SynopsisReviewPrompt";
import type { ReviewRow, RowState } from "@/outline/synopsisReviewModel";

export type ChoiceOption = "old" | "new" | "prompt";

export interface SynopsisReviewChapterProps {
  row: ReviewRow;
  /** Another action is under way, or a choice is being saved. */
  disabled: boolean;
  /** The choice of this chapter being saved: it shows at once. */
  saving: ChoiceOption | null;
  /** Why a prompt cannot be carried out here, or `null`. */
  runBlocked: string | null;
  /** The AI is carrying out this chapter's prompt now. */
  working: boolean;
  onChoose: (row: ReviewRow, choice: ChoiceOption) => void;
  onSavePrompt: (row: ReviewRow, prompt: string) => Promise<void>;
  onRunPrompt: (row: ReviewRow) => void;
  onUseResult: (row: ReviewRow) => void;
  onDiscardResult: (row: ReviewRow) => void;
}

/** A field's name, as the Synopsis page says it. */
function useFieldLabel() {
  const { t } = useTranslation();
  return (difference: OutlineFieldDifference) => {
    if (difference.design) return t(`outline.design.fields.${difference.key}`);
    if (difference.key === "title") return t("outline.entry.titleLabel");
    if (difference.key === "body") return t("outline.entry.bodyLabel");
    if (difference.key === "ghostwriter") return t("outline.entry.ghostwriterLabel");
    return t("synopsisReview.fields.origin");
  };
}

function FieldValue({ difference, side }: { difference: OutlineFieldDifference; side: "before" | "after" }) {
  const value = difference[side];
  const other = difference[side === "before" ? "after" : "before"];
  const { t } = useTranslation();
  if (value === null) return <p className="text-sm italic text-muted-foreground">{t("synopsisReview.fields.empty")}</p>;
  if (typeof value === "boolean") return <p className="text-sm">{t(value ? "synopsisReview.fields.cliffhangerYes" : "synopsisReview.fields.cliffhangerNo")}</p>;
  if (Array.isArray(value)) {
    const elsewhere = new Set(Array.isArray(other) ? other : []);
    return (
      <ul className="space-y-1 text-sm">
        {value.map((item, index) => (
          <li key={`${index}-${item}`} className="break-words">
            {item}
            {!elsewhere.has(item) && <span className="ml-1.5 whitespace-nowrap rounded border border-layer px-1 text-xs text-muted-foreground">{t(side === "after" ? "synopsisReview.fields.onlyNow" : "synopsisReview.fields.onlyBefore")}</span>}
          </li>
        ))}
      </ul>
    );
  }
  if (difference.key === "origin") return <p className="text-sm">{t(value === "autopilot" ? "synopsisReview.fields.originAutopilot" : "synopsisReview.fields.originAuthor")}</p>;
  return <p className="whitespace-pre-wrap break-words text-sm">{value}</p>;
}

const ATTENTION = "border-amber-700/50 text-amber-900 dark:border-amber-300/60 dark:text-amber-200";
const SETTLED = "border-layer text-foreground";
const STATE_STYLE: Record<RowState | "proposed" | "working", string> = { undecided: ATTENTION, stale: ATTENTION, proposed: ATTENTION, old: SETTLED, new: SETTLED, prompt: SETTLED, working: SETTLED };

/**
 * One chapter that differs from the version: its number and title, what happened to it, where the author stands, the choice between the two versions (saved at once), and
 * the fields that differ, «Before» and «Now» side by side on a wide screen and one above the other on a phone.
 */
export function SynopsisReviewChapter({ row, disabled, saving, runBlocked, working, onChoose, onSavePrompt, onRunPrompt, onUseResult, onDiscardResult }: SynopsisReviewChapterProps) {
  const { t } = useTranslation();
  const id = useId();
  const label = useFieldLabel();
  const { difference, state } = row;
  const title = (difference.after ?? difference.before)?.title || t("synopsisReview.untitled");
  const chosen = saving ?? (state === "old" || state === "new" || state === "prompt" ? state : null);
  // What the badge says: the AI at work, or its version waiting, before the choice itself.
  const badge = state === "prompt" && working ? "working" : state === "prompt" && row.result === "proposed" ? "proposed" : state;
  return (
    <li data-review-chapter={difference.number} data-review-kind={difference.kind} data-review-state={state} className="space-y-3 rounded-xl border border-layer bg-background/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={`${id}-title`} className="min-w-0 break-words text-sm font-semibold">{t("synopsisReview.chapter", { number: difference.number })} · {title}</h3>
        <span className="flex flex-wrap gap-1.5">
          <Badge variant="outline">{t(`synopsisReview.kind.${difference.kind}`)}</Badge>
          <Badge variant="outline" data-review-badge={badge} className={STATE_STYLE[badge]}>{t(`synopsisReview.state.${badge}`)}</Badge>
        </span>
      </div>
      {difference.kind !== "changed" && <p className="text-xs text-muted-foreground">{t(`synopsisReview.kindHint.${difference.kind}`)}</p>}
      <fieldset disabled={disabled} className="flex flex-wrap gap-2" aria-describedby={saving ? `${id}-saving` : undefined}>
        <legend className="sr-only">{t("synopsisReview.choice.legend", { number: difference.number })}</legend>
        {(["old", "new", "prompt"] as const).map((option) => (
          <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${chosen === option ? "border-primary bg-primary/5 font-medium" : "border-layer"}`}>
            <input
              type="radio"
              name={`${id}-choice`}
              value={option}
              data-review-choice={option}
              className="h-4 w-4 shrink-0 accent-primary"
              checked={chosen === option}
              onChange={() => onChoose(row, option)}
            />
            {t(`synopsisReview.choice.${option}`)}
          </label>
        ))}
      </fieldset>
      {saving && <p id={`${id}-saving`} role="status" className="text-xs text-muted-foreground">{t("synopsisReview.choice.saving")}</p>}
      {chosen === "prompt" && row.file && (
        <SynopsisReviewPrompt key={`${row.file.choice.version}-${difference.number}`} row={row} disabled={disabled} runBlocked={runBlocked} working={working} onSave={onSavePrompt} onRun={onRunPrompt} onUse={onUseResult} onDiscard={onDiscardResult} />
      )}
      {difference.fields.length > 0 && (
        <details open className="rounded-lg border border-layer" data-review-fields="">
          <summary className="flex min-h-9 cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t("synopsisReview.fields.show", { count: difference.fields.length })}
          </summary>
          <dl className="space-y-3 border-t px-3 pb-3 pt-2">
            {difference.fields.map((field) => (
              <div key={field.key} data-review-field={field.key}>
                <dt className="text-xs font-semibold text-muted-foreground">{label(field)}</dt>
                <dd className="mt-1 grid gap-2 sm:grid-cols-2">
                  <div data-side="before" className="min-w-0 rounded-md border-l-4 border-muted-foreground/40 bg-muted/40 px-2 py-1.5">
                    <p className="text-xs font-semibold text-muted-foreground">{t("synopsisReview.fields.before")}</p>
                    <FieldValue difference={field} side="before" />
                  </div>
                  <div data-side="now" className="min-w-0 rounded-md border-l-4 border-primary/60 bg-primary/5 px-2 py-1.5">
                    <p className="text-xs font-semibold text-muted-foreground">{t("synopsisReview.fields.now")}</p>
                    <FieldValue difference={field} side="after" />
                  </div>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </li>
  );
}
