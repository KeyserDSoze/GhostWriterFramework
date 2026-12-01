import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ClipboardCheck, Loader2, RotateCcw } from "lucide-react";
import type { DesignReviewRequest } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ReviewRewriteFields } from "@/components/outline/studio/ReviewRewriteFields";
import { DESIGN_REVIEW_SERVER_VERSION, type ReviewBlock } from "@/outline/designReviewModel";
import { REWRITE_DEFAULTS, reviewRequestOf, settingsOf, type RewriteSettings } from "@/outline/reviewRewriteModel";

export interface ReviewRequestProps {
  /** The entries of the Synopsis: their numbers and titles. */
  chapters: ReadonlyArray<{ number: number; title: string }>;
  /** Why a review cannot begin now, or `null`. */
  block: ReviewBlock | null;
  /** The request is on its way. */
  starting: boolean;
  onReview: (request: DesignReviewRequest) => void;
  /** What a review asked as it is now costs, said under the fields (`null`: nothing to say). */
  estimateOf?: (request: DesignReviewRequest) => string | null;
  /** The personal server cannot write the chapters again (`autopilot-design-review-rewrite`). */
  serverWithoutRewrite?: boolean;
  /** The personal server cannot make one final decisive round. */
  serverWithoutFinalDecision?: boolean;
  /** The last review asked (`AutopilotDesign.lastReview`): «Review again» asks it as it was. */
  lastReview?: DesignReviewRequest;
  /** What else every review is asked with: the switch of the room of the wildcards before it. */
  children?: ReactNode;
}

/**
 * «Review the design»: a review on request of the whole design, or of one chapter with the chapters beside it, and with «Write again the chapters under the target» a
 * review to a target and rounds that rewrites what falls short (#131). «Review again» asks the last review as it was, with one click.
 */
export function ReviewRequest({ chapters, block, starting, onReview, estimateOf, serverWithoutRewrite = false, serverWithoutFinalDecision = false, lastReview, children }: ReviewRequestProps) {
  const { t } = useTranslation();
  const id = useId();
  const [chapter, setChapter] = useState<string>("");
  const [settings, setSettings] = useState<RewriteSettings>(REWRITE_DEFAULTS);
  const chosen = chapter || String(chapters[0]?.number ?? "");
  const blocked = block !== null || starting;
  const effective: RewriteSettings = serverWithoutRewrite
    ? { ...settings, rewrite: false, forceFinalDecision: false }
    : serverWithoutFinalDecision
      ? { ...settings, forceFinalDecision: false }
      : settings;
  const estimate = estimateOf?.(reviewRequestOf(effective)) ?? null;
  const again = lastReview && !(serverWithoutRewrite && lastReview.rewrite) && !(serverWithoutFinalDecision && lastReview.review?.forceFinalDecision) ? lastReview : undefined;
  const lastSettings = settingsOf(again);
  const describe = (request: DesignReviewRequest) => [
    request.chapters?.length ? t("designReview.request.againChapters", { count: request.chapters.length, list: request.chapters.join(", ") }) : t("designReview.request.againWhole"),
    request.rewrite
      ? t("designReview.request.againRewrite", { target: lastSettings.target ? t("reviewRewrite.targetOption", { score: lastSettings.target }) : t("reviewRewrite.targetDirector"), rounds: t("reviewRewrite.roundsOption", { count: lastSettings.rounds }) })
      : t("designReview.request.againJudge"),
  ].join(" · ");
  return (
    <section aria-labelledby="studio-review-title" data-design-review-request className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <h2 id="studio-review-title" className="flex items-center gap-2 text-lg font-semibold"><ClipboardCheck className="h-5 w-5 text-primary" aria-hidden="true" />{t("designReview.request.title")}</h2>
      <p className="max-w-3xl text-sm text-muted-foreground">{t("designReview.request.intro")}</p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-8">
        <div className="flex flex-col gap-1">
          <Button type="button" data-review-whole="" disabled={blocked} aria-describedby={`${id}-whole-hint${block ? ` ${id}-blocked` : ""}`} onClick={() => onReview(reviewRequestOf(effective))}>
            {starting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ClipboardCheck className="h-4 w-4" aria-hidden="true" />}{t("designReview.request.whole")}
          </Button>
          <p id={`${id}-whole-hint`} className="text-xs text-muted-foreground">{t(effective.rewrite ? "designReview.request.wholeRewriteHint" : "designReview.request.wholeHint")}</p>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-chapter`} className="text-xs font-medium">{t("designReview.request.chapterLabel")}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <select
              id={`${id}-chapter`}
              data-review-chapter-select=""
              value={chosen}
              disabled={blocked || chapters.length === 0}
              className="h-11 max-w-full rounded-md border border-field bg-background px-2 text-sm sm:h-9"
              onChange={(event) => setChapter(event.target.value)}
            >
              {chapters.map((entry) => <option key={entry.number} value={entry.number}>{entry.title ? t("designReview.request.chapterOption", { number: entry.number, title: entry.title }) : t("designReview.request.chapterUntitled", { number: entry.number })}</option>)}
            </select>
            <Button type="button" size="sm" variant="outline" data-review-chapter="" disabled={blocked || !chosen} onClick={() => onReview(reviewRequestOf(effective, [Number(chosen)]))}>{t("designReview.request.chapter")}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{t(effective.rewrite ? "designReview.request.chapterRewriteHint" : "designReview.request.chapterHint")}</p>
        </div>
      </div>
      <ReviewRewriteFields value={settings} onChange={setSettings} disabled={blocked} serverWithout={serverWithoutRewrite} serverWithoutFinalDecision={serverWithoutFinalDecision} estimate={estimate} />
      {children}
      {again && (
        <div data-review-again-block="" className="flex flex-col gap-1">
          <div>
            <Button type="button" size="sm" variant="outline" data-review-again="" disabled={blocked} aria-describedby={`${id}-again`} onClick={() => onReview(again)}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" />{t("designReview.request.again")}
            </Button>
          </div>
          <p id={`${id}-again`} className="text-xs text-muted-foreground">{describe(again)}</p>
        </div>
      )}
      {block && <p id={`${id}-blocked`} data-review-blocked={block} className="text-sm text-muted-foreground">{t(`designReview.request.blocked.${block}`, { version: DESIGN_REVIEW_SERVER_VERSION })}</p>}
    </section>
  );
}
