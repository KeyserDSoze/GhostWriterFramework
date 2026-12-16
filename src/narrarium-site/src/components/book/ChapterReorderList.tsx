import { bookRoot } from "@/repository/bookLocator";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp, FileText, GripVertical, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/use-toast";
import { reorderChaptersInBook } from "@/github/githubClient";
import { countChapterReaderEvaluations } from "@/narrarium/readerEvaluationCounts";
import { AnnotationCountBadge, chapterAnnotationsHref, useAnnotationCounts } from "@/components/annotations/AnnotationCountBadge";
import type { BookEntry } from "@/types/settings";
import type { BookStructure, Chapter } from "@/types/book";

export function ChapterReorderList({
  bookId,
  book,
  token,
  branch,
  chapters,
  structure,
  onReordered,
}: {
  bookId: string;
  book: BookEntry;
  token: string;
  branch: string;
  chapters: Chapter[];
  structure?: BookStructure;
  onReordered: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const annotationCounts = useAnnotationCounts(bookId);

  const [localChapters, setLocalChapters] = useState<Chapter[]>(chapters);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [pending, setPending] = useState<Chapter[] | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { setLocalChapters(chapters); }, [chapters]);

  function handleDragStart(e: React.DragEvent, i: number) {
    setDraggingIdx(i);
    e.dataTransfer.effectAllowed = "move";
  }
  function handleDragOver(e: React.DragEvent, i: number) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setOverIdx(i);
  }
  function handleDragEnd() {
    setDraggingIdx(null);
    setOverIdx(null);
  }
  function handleDrop(e: React.DragEvent, targetIdx: number) {
    e.preventDefault();
    const from = draggingIdx;
    setDraggingIdx(null);
    setOverIdx(null);
    if (from === null || from === targetIdx) return;
    const next = [...localChapters];
    const [moved] = next.splice(from, 1);
    next.splice(targetIdx, 0, moved);
    setLocalChapters(next);
    setPending(next);
  }

  function requestKeyboardMove(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= localChapters.length) return;
    const next = [...localChapters];
    [next[index], next[target]] = [next[target], next[index]];
    setLocalChapters(next);
    setPending(next);
  }

  function cancelReorder() {
    setPending(null);
    setLocalChapters(chapters);
  }

  async function confirmReorder() {
    if (!pending) return;
    setSaving(true);
    try {
      const outcome = await reorderChaptersInBook(
        token,
        book.owner,
        book.repo,
        branch,
        pending.map((c) => ({ slug: c.slug })),
        "Reorder chapters",
        { root: bookRoot(book) },
      );
      if (outcome.canonical?.warningCount) toast({ title: t("bookPage.chaptersReordered"), description: outcome.canonical.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
      setPending(null);
      toast({ title: t("bookPage.chaptersReordered") });
      onReordered();
    } catch (err) {
      toast({ title: t("bookPage.reorderChaptersFailed"), description: String(err), variant: "destructive" });
      setLocalChapters(chapters);
      setPending(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <ul className="space-y-2">
        {localChapters.map((ch, i) => (
          <li
            key={ch.slug}
            draggable
            onDragStart={(e) => handleDragStart(e, i)}
            onDragOver={(e) => handleDragOver(e, i)}
            onDrop={(e) => handleDrop(e, i)}
            onDragEnd={handleDragEnd}
            className={[
              "flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-3 text-sm transition-colors",
              draggingIdx === i ? "opacity-40" : "",
              overIdx === i && draggingIdx !== i ? "border-primary bg-accent" : "hover:bg-accent/50",
            ].filter(Boolean).join(" ")}
          >
            <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" />
            <div className="flex shrink-0 flex-col">
              <Button type="button" variant="ghost" size="icon" className="h-6 w-6 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8" disabled={i === 0} onClick={() => requestKeyboardMove(i, -1)} aria-label={t("bookPage.moveChapterUp", { title: ch.title })}><ChevronUp className="h-3 w-3" /></Button>
              <Button type="button" variant="ghost" size="icon" className="h-6 w-6 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8" disabled={i === localChapters.length - 1} onClick={() => requestKeyboardMove(i, 1)} aria-label={t("bookPage.moveChapterDown", { title: ch.title })}><ChevronDown className="h-3 w-3" /></Button>
            </div>
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <Link
              to={`/app/books/${bookId}/chapters/${ch.slug}`}
              className="min-w-[9rem] flex-1"
              onClick={(e) => { if (draggingIdx !== null) e.preventDefault(); }}
            >
              <p className="truncate font-medium">{ch.title}</p>
              <p className="text-xs text-muted-foreground">
                {ch.paragraphs.length === 1 ? t("bookPage.paragraphCountOne", { count: ch.paragraphs.length }) : t("bookPage.paragraphCountMany", { count: ch.paragraphs.length })}
                {ch.draftPath && ` · ${t("bookPage.draft")}`}
              </p>
            </Link>
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <AnnotationCountBadge to={chapterAnnotationsHref(bookId, ch.slug)} count={annotationCounts(ch.slug).total} title={ch.title} />
              <ChapterRowAction
                to={`/app/books/${bookId}/chapters/${ch.slug}/workspace/resume`}
                label={t("bookPage.resume")}
                active={ch.hasResume}
                disabled={draggingIdx !== null}
              />
              <ChapterRowAction
                to={`/app/books/${bookId}/chapters/${ch.slug}/workspace/evaluation`}
                label={t("bookPage.eval")}
                active={ch.hasEvaluation}
                disabled={draggingIdx !== null}
              />
              <ChapterRowAction
                to={`/app/books/${bookId}/chapters/${ch.slug}/reader-evaluations`}
                label={t("bookPage.readerEval")}
                count={countChapterReaderEvaluations(structure, ch.slug)}
                active={countChapterReaderEvaluations(structure, ch.slug) > 0}
                disabled={draggingIdx !== null}
              />
            </div>
          </li>
        ))}
      </ul>

      <Dialog open={!!pending} onOpenChange={(open) => { if (!open) cancelReorder(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("bookPage.reorderChaptersConfirmTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("bookPage.reorderChaptersConfirmDescription")}</p>
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
            {(pending ?? []).map((c, i) => (
              <div key={c.slug} className="flex items-center gap-2 rounded px-2 py-1 text-sm">
                <Badge variant="outline" className="shrink-0 font-mono">{String(i + 1).padStart(3, "0")}</Badge>
                <span className="truncate">{c.title}</span>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={cancelReorder} disabled={saving}>{t("common.cancel")}</Button>
            <Button onClick={() => void confirmReorder()} disabled={saving}>
              {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              {t("chapter.reorderConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Right-aligned chapter row action: clickable link, greyed out when the file is absent. */
function ChapterRowAction({
  to,
  label,
  active,
  count,
  disabled,
}: {
  to: string;
  label: string;
  active: boolean;
  count?: number;
  disabled?: boolean;
}) {
  return (
    <Link
      to={to}
      onClick={(e) => { e.stopPropagation(); if (disabled) e.preventDefault(); }}
      className={[
        "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors",
        active
          ? "bg-secondary text-secondary-foreground hover:bg-secondary/80"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      ].join(" ")}
    >
      <span>{label}</span>
      {typeof count === "number" && count > 0 && (
        <span className="rounded-full bg-primary/15 px-1.5 text-xs font-semibold tabular-nums text-accent-foreground">
          {count}
        </span>
      )}
    </Link>
  );
}
