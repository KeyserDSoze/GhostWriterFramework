import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RefreshCw, Square } from "lucide-react";
import type { WritingMaintenanceItem, WritingMaintenanceRefresh } from "narrarium-engine";
import "@/i18n/writing";
import { Button } from "@/components/ui/button";
import { refreshWritingBook } from "@/narrarium/writingProposals";
import type { BookEntry } from "@/types/settings";

export interface WritingMaintenancePanelProps {
  book: BookEntry;
  branch: string;
  language?: string;
  items: readonly WritingMaintenanceItem[];
  /** The record cannot be read: said, and nothing is refreshed. */
  unreadable?: boolean;
  /** Something was refreshed: the page reads the book again. */
  onChanged?: () => void;
}

const keyOf = (item: WritingMaintenanceItem) => `${item.kind}|${item.path ?? ""}|${item.chapter ?? ""}`;

/**
 * What the proposals the author used left to refresh (B27): the summaries that still describe the previous text, the resumes, the story state — listed, and
 * refreshed on demand from the consolidated text through the engine's maintenance (`refreshWritingMaintenance`, the shared AI client). Nothing derived is
 * ever computed from a proposal that waits.
 */
export function WritingMaintenancePanel({ book, branch, language, items, unreadable, onChanged }: WritingMaintenancePanelProps) {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<WritingMaintenanceRefresh | null>(null);
  const abort = useRef<AbortController | null>(null);
  if (!items.length && !unreadable && !outcome) return null;
  const refreshable = items.some((item) => item.kind !== "story-state");

  const refresh = async () => {
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    setOutcome(null);
    try {
      const result = await refreshWritingBook({ book, branch, ...(language ? { language } : {}), signal: controller.signal });
      setOutcome(result);
      if (result.done.length) onChanged?.();
    } catch (error) {
      setOutcome({ done: [], left: [], calls: 0, usage: { inputTokens: 0, outputTokens: 0 }, error: error instanceof Error ? error.message : String(error) });
    } finally {
      abort.current = null;
      setRunning(false);
    }
  };

  const label = (item: WritingMaintenanceItem) => t(`writing.maintenance.item.${item.kind}`, { path: item.path ?? "", chapter: item.chapter ?? "" });
  const reasons = outcome?.left.filter((entry) => entry.code !== "story-state").map((entry) => `${label(entry.item)} — ${entry.reason}`) ?? [];
  return (
    <section aria-labelledby="writing-maintenance-title" data-writing-maintenance="" className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm">
      <div className="space-y-1">
        <h2 id="writing-maintenance-title" className="text-base font-semibold">{t("writing.maintenance.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("writing.maintenance.intro")}</p>
      </div>
      {unreadable ? (
        <p role="alert" className="text-sm text-destructive">{t("writing.maintenance.unreadable")}</p>
      ) : (
        <ul aria-label={t("writing.maintenance.listLabel")} className="space-y-1 text-sm">
          {items.map((item) => (
            <li key={keyOf(item)} data-maintenance-item={item.kind} className="break-words">
              {label(item)}
              {item.kind === "story-state" && <span className="block text-xs text-muted-foreground">{t("writing.maintenance.storyState")}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {running ? (
          <>
            <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("writing.maintenance.refreshing")}</p>
            <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => abort.current?.abort()}><Square className="h-4 w-4" aria-hidden="true" />{t("writing.maintenance.stop")}</Button>
          </>
        ) : (
          <Button type="button" size="sm" data-maintenance-refresh="" className="h-auto min-h-9 whitespace-normal" disabled={unreadable || !refreshable} onClick={() => void refresh()}><RefreshCw className="h-4 w-4" aria-hidden="true" />{t("writing.maintenance.refresh")}</Button>
        )}
      </div>
      {outcome && (
        <div role="status" data-maintenance-outcome={outcome.error ? "failed" : "done"} className="space-y-1 text-sm">
          {outcome.error ? <p className="break-words text-destructive">{t("writing.maintenance.failed", { message: outcome.error })}</p> : null}
          <p>{outcome.done.length ? t("writing.maintenance.done", { count: outcome.done.length }) : t("writing.maintenance.nothing")}</p>
          {reasons.length > 0 && <p className="break-words text-xs text-muted-foreground">{t("writing.maintenance.left", { reasons: reasons.join("; ") })}</p>}
        </div>
      )}
    </section>
  );
}
