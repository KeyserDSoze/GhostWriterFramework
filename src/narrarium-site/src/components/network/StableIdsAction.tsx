import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Fingerprint, Loader2 } from "lucide-react";
import { assignUids, buildUidIndex, isBookConflictError, loadBookSnapshot, loadOutline, type BookStore } from "narrarium-engine";
import "@/i18n/network";
import { Button } from "@/components/ui/button";

type Missing = { chapters: number[]; scenes: string[] };

/**
 * Stable ids for the chapters and scenes of the book (`uid:`): the network names them by these, so that renaming or reordering a chapter or a
 * scene never breaks a link. Offered when some have none; one commit, which adds the key to each file and changes nothing else (a frozen
 * chapter's text is not touched: its freeze reads the text, not the keys).
 */
export function StableIdsAction({ store, refreshKey, onDone }: { store: BookStore; refreshKey: string; onDone: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [missing, setMissing] = useState<Missing | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const snapshot = await loadBookSnapshot(store);
        const index = buildUidIndex(snapshot, await loadOutline(store, snapshot));
        const next = { chapters: index.chapters.filter((chapter) => chapter.written && !chapter.uid).map((chapter) => chapter.number), scenes: index.scenes.filter((scene) => !scene.uid).map((scene) => `${scene.chapterSlug}#${scene.slug}`) };
        if (alive) setMissing(next);
      } catch {
        if (alive) setMissing(null);
      }
    })();
    return () => { alive = false; };
  }, [store, refreshKey]);
  if (!missing || (!missing.chapters.length && !missing.scenes.length)) return null;
  const give = async () => {
    setAsking(false);
    setBusy(true);
    setMessage(null);
    try {
      const snapshot = await loadBookSnapshot(store);
      const index = buildUidIndex(snapshot, await loadOutline(store, snapshot));
      const assignment = await assignUids(store, index, { chapters: missing.chapters, scenes: missing.scenes });
      if (assignment.changes.length) await store.commit(assignment.changes, `Network: stable ids for ${assignment.chapters.size} chapters and ${assignment.scenes.size} scenes`);
      setMessage(assignment.problems.length ? t("network.stableIds.partly", { problems: assignment.problems.slice(0, 3).join("; ") }) : t("network.stableIds.done"));
      onDone();
    } catch (error) {
      setMessage(isBookConflictError(error) ? t("network.stableIds.conflict") : error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-2 text-sm" data-network-stable-ids>
      <Fingerprint className="h-4 w-4 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t("network.stableIds.hint", { chapters: missing.chapters.length, scenes: missing.scenes.length })}</span>
      {/* It writes into many files at once: asked once more, with what it writes, before anything is written. */}
      {asking ? (
        <div role="group" aria-labelledby={`${id}-ask`} className="flex w-full flex-wrap items-center gap-2">
          <p id={`${id}-ask`} className="w-full font-medium">{t("network.stableIds.confirm", { chapters: missing.chapters.length, scenes: missing.scenes.length })}</p>
          <Button type="button" size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => void give()} data-network-stable-ids-confirm="">{t("network.stableIds.confirmYes")}</Button>
          <Button type="button" size="sm" variant="ghost" className="[@media(pointer:coarse)]:min-h-11" autoFocus onClick={() => setAsking(false)}>{t("network.stableIds.confirmNo")}</Button>
        </div>
      ) : (
        <Button type="button" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => setAsking(true)}>{busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />}{t("network.stableIds.action")}</Button>
      )}
      {message && <p role="status" className="w-full text-xs text-muted-foreground">{message}</p>}
    </div>
  );
}
