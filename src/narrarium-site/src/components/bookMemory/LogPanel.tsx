import { useId } from "react";
import { useTranslation } from "react-i18next";
import { History } from "lucide-react";
import type { MemoryLog } from "narrarium-engine";
import "@/i18n/bookMemory";
import { Badge } from "@/components/ui/badge";
import { useMoney } from "@/costs/useMoney";

/** The latest entries the log shows. */
export const LOG_SHOWN = 30;

/** The update log: newest first, each with the event that asked for it, what it changed and what it cost. */
export function LogPanel({ log }: { log: MemoryLog }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const id = useId();
  const locale = i18n.resolvedLanguage || i18n.language;
  const entries = [...log.entries].reverse().slice(0, LOG_SHOWN);
  return (
    <section aria-labelledby={`${id}-title`} data-book-memory-log="" className="space-y-2 rounded-xl border border-layer bg-card p-3 text-sm">
      <h2 id={`${id}-title`} className="flex items-center gap-2 font-medium"><History className="h-4 w-4 text-primary" aria-hidden="true" />{t("bookMemory.log.title")}</h2>
      {entries.length === 0 ? (
        <p className="text-muted-foreground">{t("bookMemory.log.empty")}</p>
      ) : (
        <ol className="space-y-2">
          {entries.map((entry) => (
            <li key={entry.id} className="space-y-1 border-t border-layer pt-2 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={entry.mode === "failed" ? "destructive" : "secondary"}>{t(`bookMemory.log.mode.${entry.mode}`)}</Badge>
                <span className="font-medium">{t(`bookMemory.log.event.${entry.event.kind}`)}{entry.event.ref ? ` ${entry.event.ref}` : ""}</span>
                <time dateTime={entry.at} className="text-xs text-muted-foreground">{new Date(entry.at).toLocaleString(locale)}</time>
                {entry.cost !== undefined && entry.cost > 0 && <span className="text-xs tabular-nums text-muted-foreground">{money.amount(entry.cost, entry.currency)}</span>}
                {entry.costKnown === false && <span className="text-xs text-muted-foreground">{t("bookMemory.budget.costUnknown")}</span>}
              </div>
              {entry.summary && <p className="break-words text-muted-foreground">{entry.summary}</p>}
              {(entry.mode === "patch" || entry.mode === "rebuild" || entry.mode === "decisions" || entry.mode === "author") && (
                <p className="text-xs text-muted-foreground">{t("bookMemory.log.changes", { added: entry.added.length, modified: entry.modified.length, removed: entry.removed.length })}</p>
              )}
              {entry.rejected > 0 && <p className="text-xs text-muted-foreground">{t("bookMemory.log.rejected", { count: entry.rejected })}</p>}
              {entry.proposal && <p className="text-xs text-muted-foreground">{t("bookMemory.log.proposal")}</p>}
              {entry.overCap && <p className="text-xs text-amber-800 dark:text-amber-300">{t("bookMemory.log.overCap")}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
