import { useTranslation } from "react-i18next";
import { Check, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResultFields } from "@/components/outline/studio/SynopsisReviewPrompt";
import type { ReviewVersionRow } from "@/outline/reviewRewriteModel";

export interface SynopsisReviewVersionsProps {
  rows: readonly ReviewVersionRow[];
  /** Another action is under way: nothing can be written. */
  disabled: boolean;
  onUse: (rows: readonly ReviewVersionRow[], button: HTMLButtonElement) => void;
  onDiscard: (row: ReviewVersionRow) => void;
}

/**
 * The versions a review on request that rewrites made of the author's chapters (#131, Phase 3), which it never rewrites: each next to the chapter as it is now, with what the
 * review said, to use (it becomes her chapter) or let go. A version made from a chapter that changed since says so, and is not offered.
 */
export function SynopsisReviewVersions({ rows, disabled, onUse, onDiscard }: SynopsisReviewVersionsProps) {
  const { t } = useTranslation();
  const shown = rows.filter((row) => row.state === "proposed" || row.state === "stale");
  const proposed = shown.filter((row) => row.state === "proposed");
  if (!shown.length) return null;
  return (
    <div data-review-versions="" className="space-y-2">
      <h3 className="text-sm font-semibold">{t("synopsisReview.versions.title")}</h3>
      <p className="max-w-3xl text-xs text-muted-foreground">{t("synopsisReview.versions.intro")}</p>
      {proposed.length > 1 && (
        <Button type="button" size="sm" variant="outline" data-review-versions-use-all="" disabled={disabled} onClick={(event) => onUse(proposed, event.currentTarget)}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.versions.useAll", { count: proposed.length })}
        </Button>
      )}
      <ol className="space-y-2" aria-label={t("synopsisReview.versions.title")}>
        {shown.map((row) => (
          <li key={row.number} data-review-version-chapter={row.number} data-review-version-state={row.state} className="space-y-2 rounded-lg border border-layer p-3">
            <p className="text-sm font-semibold">{t("synopsisReview.versions.item", { number: row.number, title: row.after?.title || t("synopsisReview.untitled") })}</p>
            <p className="text-xs text-muted-foreground">{row.entry.overall === null ? t("synopsisReview.versions.voteNone", { target: row.entry.target }) : t("synopsisReview.versions.vote", { overall: row.entry.overall, target: row.entry.target })}</p>
            {row.entry.note && <p className="text-sm">{t("synopsisReview.result.note", { note: row.entry.note })}</p>}
            {row.state === "stale" ? (
              <p className="text-sm text-muted-foreground">{t("synopsisReview.versions.stale", { number: row.number })}</p>
            ) : (
              <>
                <div className="grid gap-2 md:grid-cols-2">
                  <details className="rounded-lg border border-layer">
                    <summary className="flex min-h-9 cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("synopsisReview.versions.now")}</summary>
                    {row.after ? <ResultFields result={row.after} /> : <p className="px-3 pb-3 text-sm text-muted-foreground">{t("synopsisReview.fields.empty")}</p>}
                  </details>
                  <details className="rounded-lg border border-primary/40 bg-primary/5">
                    <summary className="flex min-h-9 cursor-pointer items-center rounded-lg px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("synopsisReview.versions.show")}</summary>
                    <ResultFields result={row.entry} />
                  </details>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" data-review-version-use="" disabled={disabled} onClick={(event) => onUse([row], event.currentTarget)}><Check className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.versions.use")}</Button>
                  <Button type="button" size="sm" variant="ghost" data-review-version-discard="" disabled={disabled} onClick={() => onDiscard(row)}><X className="h-4 w-4" aria-hidden="true" />{t("synopsisReview.versions.discard")}</Button>
                </div>
              </>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
