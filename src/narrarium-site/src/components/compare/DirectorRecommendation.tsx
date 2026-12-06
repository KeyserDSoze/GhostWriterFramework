import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ChevronRight, Clapperboard, GitMerge, Loader2, RotateCcw } from "lucide-react";
import "@/i18n/compare";
import { Button } from "@/components/ui/button";
import type { DirectorAsk } from "@/compare/directorChoice";

/** Where the Director's choice of one item stands: being asked, or what it answered. */
export type DirectorPanelState = { status: "asking" } | DirectorAsk;

/** Who asked the Director: this browser (one call, for this draft), or a resolution of the proposals, in this browser or on the personal server. */
export type DirectorAskedBy = "browser" | "jobBrowser" | "jobServer";

/** The words of the two versions the Director chose between, when they are not «the current version» and «the draft» (two drafts side by side). */
export interface DirectorWords {
  /** What it chose: the first version (`current` of its answer) or the second (`draft`). */
  current: string;
  draft: string;
  ofCurrent: string;
  ofDraft: string;
  fromCurrent: string;
  fromDraft: string;
  apply: string;
}

export interface DirectorRecommendationProps {
  state: DirectorPanelState;
  /** The choice is being applied. */
  applying: boolean;
  /** Why the choice cannot be applied here (`null`: it can). */
  blocked?: string | null;
  /** Who asked the Director (default: this browser). */
  askedBy?: DirectorAskedBy;
  onApply: () => void;
  onRetry: () => void;
  onClose: () => void;
  /** The Director could not choose: ask it to make one version from the two. */
  onDecideAnyway?: () => void;
  /** Leave this blocked choice and inspect the next draft. */
  onGoNext?: () => void;
  words?: DirectorWords;
}

const CHOICE = { current: "compare.director.choice.current", draft: "compare.director.choice.draft", needs_author: "compare.director.choice.needs_author" } as const;

function Items({ label, items }: { label: string; items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        {items.map((item, index) => <li key={`${index}-${item}`} className="break-words">{item}</li>)}
      </ul>
    </div>
  );
}

/**
 * The Director's recommendation between the version a book has now and a draft (asked with a real call): what it chooses and why, the strengths and
 * weaknesses of each, the risks and the passages it quotes. Nothing is applied until the author clicks «Apply the Director's choice»; a reply that cannot
 * be used, or a call that failed, says so and offers to ask again.
 */
/** A finger needs 44 px: the buttons of the recommendation are that tall on a touch screen. */
const TARGET = "h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9";

export function DirectorRecommendation({ state, applying, blocked, askedBy = "browser", onApply, onRetry, onClose, onDecideAnyway, onGoNext, words }: DirectorRecommendationProps) {
  const { t } = useTranslation();
  const id = useId();
  const focusRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (state.status !== "asking") focusRef.current?.focus();
  }, [state.status]);

  if (state.status === "asking") {
    return (
      <div data-director-panel="asking" role="status" className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
        <Loader2 className="h-4 w-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
        <span>{t("compare.director.asking")}</span>
      </div>
    );
  }
  if (state.status === "unusable" || state.status === "failed") {
    const text = state.status === "unusable" ? t("compare.director.unusable") : state.timeout ? t("compare.director.timeout") : t("compare.director.failed");
    return (
      <div data-director-panel={state.status} className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
        <p ref={focusRef} tabIndex={-1} role="alert" className="flex items-start gap-2 rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          <span>{text}</span>
        </p>
        {state.message && <p className="break-words text-xs text-muted-foreground">{state.message}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" className={TARGET} onClick={onRetry}><RotateCcw aria-hidden="true" />{t("compare.director.retry")}</Button>
          <Button type="button" size="sm" variant="ghost" className={TARGET} onClick={onClose}>{t("compare.director.close")}</Button>
        </div>
      </div>
    );
  }
  const choice = state.choice;
  const notApplicable = choice.choice === "draft" && !choice.applicable;
  const reason = blocked ?? (notApplicable ? t("compare.director.notApplicable") : null);
  return (
    <div data-director-panel="ready" role="group" aria-labelledby={`${id}-title`} className="min-w-0 space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
      <p id={`${id}-title`} className="flex items-center gap-2 text-sm font-semibold"><Clapperboard className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("compare.director.title")}</p>
      <p ref={focusRef} tabIndex={-1} data-director-choice={choice.choice} className="rounded text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{choice.choice === "current" && words ? words.current : choice.choice === "draft" && words ? words.draft : t(CHOICE[choice.choice])}</p>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-muted-foreground">{t("compare.director.rationale")}</p>
        <p className="whitespace-pre-wrap break-words text-sm">{choice.rationale}</p>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {(["current", "draft"] as const).map((side) => (
          <div key={side} className="min-w-0 space-y-2 rounded-md border border-layer bg-background/70 p-2">
            <p className="text-xs font-semibold">{words ? words[side === "current" ? "ofCurrent" : "ofDraft"] : t(side === "current" ? "compare.director.ofCurrent" : "compare.director.ofDraft")}</p>
            <Items label={t("compare.director.strengths")} items={choice.strengths[side]} />
            <Items label={t("compare.director.weaknesses")} items={choice.weaknesses[side]} />
            {!choice.strengths[side].length && !choice.weaknesses[side].length && <p className="text-xs italic text-muted-foreground">{t("compare.director.nothingSaid")}</p>}
          </div>
        ))}
      </div>
      <Items label={t("compare.director.risks")} items={choice.risks} />
      {choice.evidence.length > 0 && (
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted-foreground">{t("compare.director.evidence")}</p>
          <ul className="space-y-1.5">
            {choice.evidence.map((entry, index) => (
              <li key={`${index}-${entry.quote}`} className="min-w-0">
                <blockquote className="break-words border-l-2 border-primary/40 pl-2 text-sm italic">«{entry.quote}»</blockquote>
                <p className="text-xs text-muted-foreground">{words ? words[entry.version === "current" ? "fromCurrent" : "fromDraft"] : t(entry.version === "current" ? "compare.director.fromCurrent" : "compare.director.fromDraft")}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p data-director-asked-by={askedBy} className="text-xs text-muted-foreground">{t("compare.director.blind")} {t(`compare.director.from.${askedBy}`)}</p>
      {choice.choice === "needs_author" ? (
        <div className="space-y-2">
          <p data-director-needs-author="" className="text-sm font-medium">{t("compare.director.needsAuthor")}</p>
          {(onDecideAnyway || onGoNext) && <div className="flex flex-wrap gap-2">
            {onDecideAnyway && <Button type="button" size="sm" data-director-decide-anyway="" className={TARGET} disabled={applying} onClick={onDecideAnyway}><GitMerge aria-hidden="true" />{t("compare.director.decideAnyway")}</Button>}
            {onGoNext && <Button type="button" size="sm" variant="outline" data-director-go-next="" className={TARGET} disabled={applying} onClick={onGoNext}>{t("compare.director.goNext")}<ChevronRight aria-hidden="true" /></Button>}
          </div>}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" data-director-apply="" className={TARGET} disabled={applying || Boolean(reason)} aria-describedby={reason ? `${id}-blocked` : undefined} onClick={onApply}>
            {applying && <Loader2 className="motion-safe:animate-spin" aria-hidden="true" />}{words?.apply ?? t("compare.director.apply")}
          </Button>
          <Button type="button" size="sm" variant="ghost" className={TARGET} disabled={applying} onClick={onClose}>{t("compare.director.close")}</Button>
        </div>
      )}
      {reason && <p id={`${id}-blocked`} data-director-blocked="" className="break-words text-xs text-muted-foreground">{reason}</p>}
      {choice.choice === "needs_author" && <Button type="button" size="sm" variant="ghost" className={TARGET} onClick={onClose}>{t("compare.director.close")}</Button>}
    </div>
  );
}
