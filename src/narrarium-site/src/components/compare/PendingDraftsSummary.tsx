import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FileStack, Loader2 } from "lucide-react";
import "@/i18n/compare";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { pendingProseChapters } from "@/compare/proseCompareModel";
import { loadSynopsisDrafts, pendingCounts } from "@/compare/synopsisCompareModel";
import { storeOutlineSource } from "@/outline/outlineSource";
import type { BookEntry } from "@/types/settings";

export interface PendingDraftsSummaryProps {
  book: BookEntry;
  branch: string;
  /** Changes when the page reads the book again. */
  refreshKey?: string;
  /** Where the drafts of the Synopsis are compared (`SynopsisDraftsCompare`, mounted in the Studio with the id `synopsis-drafts`). */
  synopsisHref?: string;
  /** Called when the author opens the drafts of the Synopsis (to show the part of the page they are in). */
  onOpenSynopsis?: () => void;
  /** The language of the book. */
  language?: string;
}

interface Counts {
  synopsis: number;
  synopsisDrafts: number;
  stale: number;
  prose: Array<{ slug: string; title: string }>;
}

/**
 * How many drafts wait for the author's choice: the drafts of the Synopsis (with the way to compare them) and the chapters whose prose has a draft (with
 * the way to each chapter). Read from this browser's working copy of the book.
 */
export default function PendingDraftsSummary({ book, branch, refreshKey, synopsisHref = "#synopsis-drafts", onOpenSynopsis, language = "en" }: PendingDraftsSummaryProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const store = useMemo(() => createBrowserBookStore(book, branch), [book, branch]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed" | "missing">("loading");

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [synopsis, prose] = await Promise.all([loadSynopsisDrafts(storeOutlineSource(store), language), pendingProseChapters(store)]);
        if (!live) return;
        const pending = pendingCounts(synopsis.items);
        setCounts({ synopsis: pending.toChoose, synopsisDrafts: pending.drafts, stale: pending.stale, prose });
        setStatus("ready");
      } catch (error) {
        if (!live) return;
        setStatus(error instanceof LocalWorkingCopyMissingError ? "missing" : "failed");
      }
    })();
    return () => {
      live = false;
    };
  }, [store, refreshKey, language]);

  if (status === "missing") return null;
  if (status === "loading") {
    return <p role="status" data-pending-drafts="loading" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("compare.pending.loading")}</p>;
  }
  if (status === "failed" || !counts) return <p role="alert" data-pending-drafts="failed" className="text-sm text-destructive">{t("compare.pending.failed")}</p>;
  if (!counts.synopsis && !counts.stale && !counts.prose.length) return <p data-pending-drafts="none" className="text-sm text-muted-foreground">{t("compare.pending.none")}</p>;
  return (
    <section data-pending-drafts="" aria-labelledby={headingId} className="min-w-0 space-y-2 rounded-xl border border-amber-700/40 bg-amber-500/5 p-3 dark:border-amber-300/40">
      <h3 id={headingId} className="flex items-center gap-2 text-sm font-semibold"><FileStack className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />{t("compare.pending.title")}</h3>
      {(counts.synopsis > 0 || counts.stale > 0) && (
        <div data-pending-synopsis="" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span>{counts.synopsis > 0 ? t("compare.pending.synopsis", { count: counts.synopsis, drafts: counts.synopsisDrafts }) : t("compare.pending.synopsisNone")}</span>
          {counts.stale > 0 && <span className="text-muted-foreground">{t("compare.pending.stale", { count: counts.stale })}</span>}
          <a href={synopsisHref} className="inline-flex min-h-9 items-center font-medium text-primary underline-offset-4 hover:underline" onClick={() => onOpenSynopsis?.()}>{t("compare.pending.openSynopsis")}</a>
        </div>
      )}
      {counts.prose.length > 0 && (
        <div data-pending-prose="" className="space-y-1 text-sm">
          <p>{t("compare.pending.prose", { count: counts.prose.length })}</p>
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {counts.prose.map((chapter) => (
              <li key={chapter.slug}>
                <Link to={`/app/books/${encodeURIComponent(book.id)}/chapters/${encodeURIComponent(chapter.slug)}`} className="inline-flex min-h-9 items-center break-words font-medium text-primary underline-offset-4 hover:underline">{chapter.title}</Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export { PendingDraftsSummary };
