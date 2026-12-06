import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Archive, Loader2 } from "lucide-react";
import { IDEAS_JOURNAL_KEEP_DAYS } from "narrarium-engine";
import "@/i18n/memory";
import { Button } from "@/components/ui/button";

export interface MemoryCompactionProps {
  /** Decided ideas of consultations past retention that wait for the archive. */
  waiting: number;
  /** Records the archive keeps. */
  archived: number;
  /** The journal or the archive cannot be read: nothing is archived until they can. */
  held: boolean;
  busy: boolean;
  archiving: boolean;
  onArchive: () => void;
}

/**
 * The archive of the decisions: how many decided ideas of old consultations wait to move to the archive (before the journal lets their consultation
 * go), and «Archive them», which moves them in one commit of the journal and the archive. Nothing is lost: the archived decisions stay listed.
 */
export function MemoryCompaction({ waiting, archived, held, busy, archiving, onArchive }: MemoryCompactionProps) {
  const { t } = useTranslation();
  const id = useId();
  // Archiving moves many decisions at once: asked once more, with how many, before it is written.
  const [asking, setAsking] = useState(false);
  return (
    <section aria-labelledby={`${id}-title`} data-memory-compaction="" className="space-y-2 rounded-xl border border-layer bg-card p-3 text-sm">
      <h3 id={`${id}-title`} className="flex items-center gap-2 font-medium"><Archive className="h-4 w-4 text-primary" aria-hidden="true" />{t("editorialMemory.compaction.title")}</h3>
      <p className="max-w-3xl text-muted-foreground">{t("editorialMemory.compaction.intro", { days: IDEAS_JOURNAL_KEEP_DAYS })}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-0.5">
          {held
            ? <p className="font-medium text-amber-800 dark:text-amber-300">{t("editorialMemory.compaction.held")}</p>
            : <p className="font-medium">{waiting > 0 ? t("editorialMemory.compaction.waiting", { count: waiting }) : t("editorialMemory.compaction.none")}</p>}
          {archived > 0 && <p className="text-muted-foreground">{t("editorialMemory.compaction.kept", { count: archived })}</p>}
        </div>
        {!held && waiting > 0 && !asking && (
          <Button type="button" size="sm" className="sm:shrink-0 [@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => setAsking(true)}>
            {archiving ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Archive className="h-4 w-4" aria-hidden="true" />}
            {archiving ? t("editorialMemory.compaction.archiving") : t("editorialMemory.compaction.archive")}
          </Button>
        )}
      </div>
      {!held && waiting > 0 && asking && (
        <div role="group" aria-labelledby={`${id}-ask`} data-memory-compaction-confirm="" className="flex flex-wrap items-center gap-2 rounded-lg border border-layer p-2">
          <p id={`${id}-ask`} className="w-full font-medium">{t("editorialMemory.compaction.confirm", { count: waiting })}</p>
          <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => { setAsking(false); onArchive(); }}><Archive className="h-4 w-4" aria-hidden="true" />{t("editorialMemory.compaction.confirmYes")}</Button>
          <Button type="button" size="sm" variant="ghost" className="[@media(pointer:coarse)]:min-h-11" autoFocus onClick={() => setAsking(false)}>{t("editorialMemory.compaction.confirmNo")}</Button>
        </div>
      )}
    </section>
  );
}
