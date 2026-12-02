import { memo, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloudUpload, HardDrive, Server, TriangleAlert } from "lucide-react";
import { checkpointTime, checkpointView, possibleDuplicates, type CheckpointSync } from "@/autopilot/checkpointModel";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { useAutopilotStore } from "@/autopilot/store";
import { useAutopilotControl } from "@/autopilot/useAutopilotControl";
import { getLocalRepositoryByBook, listUnpushedLocalCommits } from "@/repository/localRepository";
import { currentRepositoryScopeIdentity } from "@/repository/repositoryOperationScope";
import { useSettingsStore } from "@/store/settingsStore";
import { bookStorageMode, type BookEntry } from "@/types/settings";
import { cn } from "@/lib/utils";

const ICON: Record<CheckpointSync, typeof HardDrive> = {
  device: HardDrive,
  "device-only": HardDrive,
  github: CloudUpload,
  server: Server,
  "server-only": Server,
  "server-github": CloudUpload,
  "sync-failed": TriangleAlert,
  unsaved: TriangleAlert,
};

/**
 * The local commits of this browser that are not on GitHub yet (their ids), for a book this browser runs and keeps on GitHub: read again when what was saved
 * last changes and after every sync of the book. `null` while they are not known, and for any other book.
 */
function useUnpushedRevisions(book: BookEntry | undefined, revision: string | undefined): ReadonlySet<string> | null {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  const synced = useAutopilotStore((state) => (book ? state.views[book.id]?.sync : undefined));
  const applies = Boolean(book && revision && book.autopilotHost !== "server" && bookStorageMode(book) === "github");
  const bookId = book?.id;
  useEffect(() => {
    if (!applies || !bookId) return undefined;
    let cancelled = false;
    void (async () => {
      const meta = await getLocalRepositoryByBook(bookId, currentRepositoryScopeIdentity());
      if (!meta) return;
      const commits = await listUnpushedLocalCommits(meta.id);
      if (!cancelled) setIds(new Set(commits.map((commit) => commit.id)));
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [applies, bookId, revision, synced]);
  return applies ? ids : null;
}

/**
 * What the run saved last, and where it is (D13, B62): «on this device», «synced to GitHub», «on the server», a sync that failed, or replies the storage has not
 * taken yet — never «saved to GitHub» for what is only here. With it, the AI requests of the book that may have been billed twice (a run stopped before their
 * reply was saved and asked them again): said, never hidden, and never a claim that the others were billed once. Nothing for a book whose run saved nothing
 * this page knows of. Not a live region: the band's status says what the run does.
 */
export const CheckpointLine = memo(function CheckpointLine({ bookId, className }: { bookId: string; className?: string }) {
  const { t, i18n } = useTranslation();
  const live = useAutopilotControl(bookId).summary;
  const view = useBookAutopilotView(bookId);
  const book = useSettingsStore((state) => state.settings.books.find((entry) => entry.id === bookId));
  const checkpoint = live?.checkpoint;
  const unpushed = useUnpushedRevisions(book, checkpoint?.revision);
  const host = book?.autopilotHost === "server" ? "server" : "browser";
  const storage = book && bookStorageMode(book) === "github" ? "github" : "local";
  const saved = checkpointView({ checkpoint, host, storage, unpushed, serverSync: view.server?.lastSync ?? null });
  const duplicates = possibleDuplicates(live?.stats);
  if (!saved && !duplicates) return null;
  const language = i18n.resolvedLanguage ?? i18n.language;
  const time = saved ? checkpointTime(saved.at, new Date(), language) : "";
  const Icon = saved ? ICON[saved.sync] : TriangleAlert;
  return (
    <div data-checkpoint data-checkpoint-sync={saved?.sync} className={cn("min-w-0 space-y-1 text-xs leading-5", className)}>
      {saved && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <span className="font-medium">{t("autopilot.checkpoint.title")}:</span>
          <span data-checkpoint-what title={saved.kind === "reply" ? saved.label : undefined}>
            {saved.kind === "reply" ? t("autopilot.checkpoint.reply", { time, count: saved.replies }) : t("autopilot.checkpoint.step", { time, step: saved.label })}
          </span>
          <span aria-hidden="true" className="text-muted-foreground">·</span>
          <span data-checkpoint-where className={cn("inline-flex items-center gap-1", saved.sync === "sync-failed" || saved.sync === "unsaved" ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground")}>
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {t(`autopilot.checkpoint.sync.${saved.sync}`, { count: saved.unsaved, reason: saved.syncError ?? "" })}
          </span>
        </p>
      )}
      {saved && saved.reused > 0 && <p data-checkpoint-reused className="text-muted-foreground">{t("autopilot.checkpoint.reused", { count: saved.reused })}</p>}
      {duplicates > 0 && (
        <p data-checkpoint-duplicates className="flex items-start gap-1 text-amber-800 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t("autopilot.checkpoint.duplicates", { count: duplicates })}</span>
        </p>
      )}
    </div>
  );
});
