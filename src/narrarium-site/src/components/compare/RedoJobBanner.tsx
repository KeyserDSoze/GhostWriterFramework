import { useId } from "react";
import { useTranslation } from "react-i18next";
import { GitCompareArrows, Loader2, Repeat, X } from "lucide-react";
import "@/i18n/compare";
import { Button } from "@/components/ui/button";

/** One chapter (or the description of the book) of a loop that was redone, and where it stands. */
export interface RedoBannerChapter {
  key: string;
  /** «Chapter 3 · The vault». */
  label: string;
  /** Still being made, a new draft to compare, or decided (`status` says how). */
  state: "waiting" | "ready" | "decided";
  /** For a chapter decided: what was decided, in words. */
  status?: string;
}

export interface RedoJobBannerProps {
  /** «Redoing the loop for chapters 2 and 3.» */
  title: string;
  chapters: readonly RedoBannerChapter[];
  /** Something is being written: comparing waits. */
  busy: boolean;
  onCompare: (key: string) => void;
  onCompareAll: () => void;
  onDismiss: () => void;
}

/**
 * What a redo of the loop started, as the drafts say it now: for each chapter, whether its new draft is still being made or is ready to be compared with the one it was redone from, and what was decided
 * once the author did. Nothing here is kept apart: it is read from the drafts each time the panel reads the book.
 */
export function RedoJobBanner({ title, chapters, busy, onCompare, onCompareAll, onDismiss }: RedoJobBannerProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const open = chapters.filter((chapter) => chapter.state === "ready");
  return (
    <div role="group" aria-labelledby={titleId} data-redo-banner="" className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2 text-sm">
        <p id={titleId} className="flex items-center gap-2 font-medium"><Repeat className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{title}</p>
        <p className="text-muted-foreground">{t("compare.redo.banner.body")}</p>
        {chapters.length > 0 && (
          <ul aria-label={t("compare.redo.banner.chapters")} aria-live="polite" data-redo-chapters="" className="space-y-1.5">
            {chapters.map((chapter) => (
              <li key={chapter.key} data-redo-chapter={chapter.key} data-redo-state={chapter.state} className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <span className="min-w-0 break-words font-medium">{chapter.label}</span>
                <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  {chapter.state === "waiting" && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                  {chapter.state === "waiting" ? t("compare.redo.banner.waiting") : chapter.state === "ready" ? t("compare.redo.banner.ready") : t("compare.redo.banner.decided", { status: chapter.status ?? "" })}
                </span>
                {chapter.state === "ready" && (
                  <Button type="button" size="sm" variant="outline" data-redo-compare={chapter.key} aria-label={t("compare.redo.banner.compareLabel", { what: chapter.label })} className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy} onClick={() => onCompare(chapter.key)}>
                    <GitCompareArrows aria-hidden="true" />{t("compare.redo.banner.compare")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {open.length > 1 && (
          <Button type="button" size="sm" data-redo-compare-all="" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy} onClick={onCompareAll}>
            <GitCompareArrows aria-hidden="true" />{t("compare.redo.banner.compareAll")}
          </Button>
        )}
      </div>
      <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 shrink-0 whitespace-normal text-left sm:min-h-9" onClick={onDismiss}><X aria-hidden="true" />{t("compare.redo.banner.dismiss")}</Button>
    </div>
  );
}
