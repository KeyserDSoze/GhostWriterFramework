import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { inBook , bookRoot } from "@/repository/bookLocator";
import { newUid } from "narrarium-engine";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LazyPartBoundary } from "@/components/layout/LazyPartBoundary";
import {
  GripVertical,
  ArrowLeft,
  Plus,
  Trash2,
  Loader2,
  FileEdit,
  Save,
  ShieldAlert,
  MoreHorizontal,
  ChevronUp,
  ChevronDown,
  Clapperboard,
  Highlighter,
  Repeat,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useToast } from "@/components/ui/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  createFile,
  readFileWithSha,
  reorderParagraphsInChapter,
  updateFile,
} from "@/github/githubClient";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { type Paragraph } from "@/types/book";
import { resolveWorkingCopyToken } from "@/types/settings";
import { paragraphSlug } from "@/narrarium/canon";
import { useBookStructure } from "@/hooks/useBookStructure";
import { resolveRepositoryHeadForMutation } from "@/repository/safeRepositoryMutation";
import {
  createParagraphDraftArtifact,
  createParagraphEvaluationArtifact,
  createParagraphScriptArtifact,
} from "@/narrarium/workspace";
import { GhostwriterField } from "@/components/book/GhostwriterField";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { countChapterReaderEvaluations, countParagraphReaderEvaluations } from "@/narrarium/readerEvaluationCounts";
import { AnnotationCountBadge, chapterAnnotationsHref, useAnnotationCounts } from "@/components/annotations/AnnotationCountBadge";
import { sceneSlugOfPath } from "@/components/annotations/reader/useLocatedAnnotations";
import { parseDocument, stringify } from "yaml";
import { openAskDirector } from "@/store/askDirectorStore";
import { FrozenChangeNotice, FrozenChapterBar } from "@/components/frozen/FrozenChapter";
import { useFrozenChapter } from "@/components/frozen/useFrozenChapter";
import { planningHref } from "@/autopilot/pageRoute";
import { editorialRunHref } from "@/editorial/links";
import { refreshStructureAfterWrite } from "@/writing/refreshStructure";

const ProseDraftsCompare = lazy(() => import("@/components/compare/ProseDraftsCompare"));
const ChapterNetworkPanel = lazy(() => import("@/components/network/ChapterNetworkPanel").then((module) => ({ default: module.ChapterNetworkPanel })));
// The author's persistent instructions of the chapter (B32), with their texts: loaded when the page is drawn, not with the page's own code.
const EditorInstructions = lazy(() => import("@/components/environment/EditorInstructions"));

function stringifyFrontmatter(frontmatter: Record<string, unknown>): string {
  return `---\n${stringify(frontmatter).trimEnd()}\n---`;
}

/** Split a chapter.md into frontmatter object + body, keeping unknown keys. */
function splitChapterDoc(raw: string): { frontmatter: Record<string, unknown>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) return { frontmatter: {}, body: raw };
  const doc = parseDocument(match[1]);
  const parsed = (doc.toJSON() as Record<string, unknown>) ?? {};
  return { frontmatter: parsed, body: match[2].replace(/^\s*\n/, "") };
}

export function ChapterPage() {
  const { bookId, chapterId } = useParams<{
    bookId: string;
    chapterId: string;
  }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { t } = useTranslation();

  const { settings } = useSettingsStore();
  const { updateChapterParagraphs } = useBooksStore();
  const { book, structure, loading: structureLoading, error: structureError, reload } = useBookStructure(bookId);
  const chapter = structure?.chapters.find((c) => c.slug === chapterId);

  const chapterReaderEvaluationCount = countChapterReaderEvaluations(structure, chapterId ?? "");
  const annotationCounts = useAnnotationCounts(bookId)(chapterId ?? "");

  const token = book ? resolveWorkingCopyToken(book, settings) : "";

  const { branch } = useWorkingBranch(bookId);

  // ── Chapter title (chapter.md frontmatter) ────────────────────────────────
  const chapterMdPath = chapter ? `${chapter.path}/chapter.md` : "";
  const [titleValue, setTitleValue] = useState("");
  const [savedTitle, setSavedTitle] = useState("");
  const [savedChapterGhostwriter, setSavedChapterGhostwriter] = useState("");
  const [chapterFm, setChapterFm] = useState<Record<string, unknown> | null>(null);
  const [chapterBody, setChapterBody] = useState("");
  const [chapterSha, setChapterSha] = useState("");
  // The chapter's freeze: read again when chapter.md is saved, and when its scenes change (the structure says it).
  const frozen = useFrozenChapter({ book, branch, chapter, version: chapterSha });
  const [savingTitle, setSavingTitle] = useState(false);
  const titleLoadedRef = useRef("");

  useEffect(() => {
    if (!chapter || !book || !token || !chapterMdPath) return;
    const key = `${branch}:${chapterMdPath}`;
    if (titleLoadedRef.current === key) return;
    titleLoadedRef.current = key;
    readFileWithSha(token, book.owner, book.repo, branch, inBook(book, chapterMdPath))
      .then(({ content, sha }) => {
        const { frontmatter, body } = splitChapterDoc(content);
        const title = typeof frontmatter.title === "string" ? frontmatter.title : chapter.title;
        setChapterFm(frontmatter);
        setChapterBody(body);
        setChapterSha(sha);
        setTitleValue(title);
        setSavedTitle(title);
        setSavedChapterGhostwriter(typeof frontmatter.ghostwriter === "string" ? frontmatter.ghostwriter : "");
      })
      .catch(() => {
        // No chapter.md yet → seed from slug-derived title; save will create it.
        setChapterFm({ type: "chapter", id: `chapter:${chapter.slug}`, title: chapter.title });
        setChapterBody("");
        setChapterSha("");
        setTitleValue(chapter.title);
        setSavedTitle(chapter.title);
        setSavedChapterGhostwriter("");
      });
  }, [chapter, book, token, branch, chapterMdPath]);

  const currentChapterGhostwriter = typeof chapterFm?.ghostwriter === "string" ? chapterFm.ghostwriter : "";
  const chapterMetadataDirty = titleValue.trim() !== savedTitle || currentChapterGhostwriter !== savedChapterGhostwriter;

  function setChapterGhostwriter(slug: string) {
    setChapterFm((prev) => {
      const next: Record<string, unknown> = { ...(prev ?? { type: "chapter", id: `chapter:${chapter?.slug ?? chapterId}`, title: titleValue || chapter?.title || "" }) };
      if (slug) next.ghostwriter = slug;
      else delete next.ghostwriter;
      return next;
    });
  }

  async function saveChapterTitle() {
    if (!book || !token || !chapterMdPath || !chapterFm) return;
    const trimmed = titleValue.trim();
    if (!trimmed || !chapterMetadataDirty) return;
    setSavingTitle(true);
    try {
      const nextFm: Record<string, unknown> = { ...chapterFm, title: trimmed };
      const content = `${stringifyFrontmatter(nextFm)}\n\n${chapterBody.trim()}\n`;
      if (chapterSha) {
        const newSha = await updateFile(token, book.owner, book.repo, branch, inBook(book, chapterMdPath), chapterSha, content, `Rename chapter ${chapter!.slug}`);
        setChapterSha(newSha);
      } else {
        const newSha = await createFile(token, book.owner, book.repo, branch, inBook(book, chapterMdPath), content, `Create chapter.md for ${chapter!.slug}`);
        setChapterSha(newSha);
      }
      setChapterFm(nextFm);
      setSavedTitle(trimmed);
      setSavedChapterGhostwriter(typeof nextFm.ghostwriter === "string" ? nextFm.ghostwriter : "");
      toast({ title: t("common.saved") });
      void reload();
    } catch (err) {
      toast({ title: t("common.saveFailed"), description: String(err), variant: "destructive" });
    } finally {
      setSavingTitle(false);
    }
  }

  // ── Local paragraph list (source of truth for optimistic UI) ─────────────
  const [localParagraphs, setLocalParagraphs] = useState<Paragraph[]>(
    () => chapter?.paragraphs ?? [],
  );

  useEffect(() => {
    setLocalParagraphs(chapter?.paragraphs ?? []);
  }, [chapter?.paragraphs]);

  // ── Drag & drop state ─────────────────────────────────────────────────────
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  // Proposed reorder awaiting user confirmation.
  const [pendingReorder, setPendingReorder] = useState<Paragraph[] | null>(null);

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

    const newOrder = [...localParagraphs];
    const [moved] = newOrder.splice(from, 1);
    newOrder.splice(targetIdx, 0, moved);
    setLocalParagraphs(newOrder); // optimistic visual reorder
    setPendingReorder(newOrder); // opens confirmation dialog
  }

  function cancelReorder() {
    setPendingReorder(null);
    setLocalParagraphs(chapter?.paragraphs ?? []); // revert visual change
  }

  async function confirmReorder() {
    if (!pendingReorder || !book || !structure || !chapter) return;
    setIsSavingOrder(true);
    try {
      const outcome = await reorderParagraphsInChapter(
        token,
        book.owner,
        book.repo,
        branch,
        chapter.path,
        chapter.paragraphs,
        pendingReorder,
        `Reorder paragraphs in ${chapter.slug}`,
        { root: bookRoot(book) },
      );
      const updated = outcome.paragraphs;
      if (outcome.canonical?.warningCount) toast({ title: t("common.saved"), description: outcome.canonical.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
      setLocalParagraphs(updated);
      updateChapterParagraphs(bookId!, chapterId!, updated);
      setPendingReorder(null);
    } catch (err) {
      toast({
        title: t("chapter.reorderFailed"),
        description: String(err),
        variant: "destructive",
      });
      setLocalParagraphs(chapter.paragraphs); // revert
      setPendingReorder(null);
    } finally {
      setIsSavingOrder(false);
    }
  }

  // ── Delete paragraph ──────────────────────────────────────────────────────
  const [toDelete, setToDelete] = useState<{ paragraph: Paragraph; expectedCurrentHash: string; expectedRemoteHeadSha: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function requestDelete(paragraph: Paragraph) {
    if (!book) return;
    try {
      const [loaded, expectedRemoteHeadSha] = await Promise.all([
        paragraph.revision ? Promise.resolve({ sha: paragraph.revision }) : readFileWithSha(token, book.owner, book.repo, branch, inBook(book, paragraph.path)),
        resolveRepositoryHeadForMutation({ token, book, branch }),
      ]);
      setToDelete({ paragraph, expectedCurrentHash: loaded.sha, expectedRemoteHeadSha });
    } catch (err) {
      toast({ title: t("chapter.deleteFailed"), description: String(err), variant: "destructive" });
    }
  }

  async function confirmDelete() {
    if (!toDelete || !book || !structure || !chapter) return;
    setDeleting(true);
    try {
      const remaining = localParagraphs.filter((p) => p.path !== toDelete.paragraph.path);
      const outcome = await reorderParagraphsInChapter(
        token,
        book.owner,
        book.repo,
        branch,
        chapter.path,
        chapter.paragraphs,
        remaining,
        `Delete paragraph ${toDelete.paragraph.number}: ${toDelete.paragraph.title}`,
        { expectedRemoteHeadSha: toDelete.expectedRemoteHeadSha, expectedParagraphHashes: { [toDelete.paragraph.path]: toDelete.expectedCurrentHash }, root: bookRoot(book) },
      );
      const updated = outcome.paragraphs;
      if (outcome.canonical?.warningCount) toast({ title: t("common.saved"), description: outcome.canonical.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
      setLocalParagraphs(updated);
      updateChapterParagraphs(bookId!, chapterId!, updated);
      setToDelete(null);
    } catch (err) {
      toast({
        title: t("chapter.deleteFailed"),
        description: String(err),
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  }

  // ── Add paragraph ─────────────────────────────────────────────────────────
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [adding, setAdding] = useState(false);

  async function handleAdd() {
    if (!newTitle.trim() || !book || !structure || !chapter) return;
    setAdding(true);
    try {
      const nextNumber = Math.max(0, ...localParagraphs.map((entry) => Number(entry.number) || 0)) + 1;
      const nextNum = String(nextNumber).padStart(3, "0");
      const slug = paragraphSlug(nextNumber, newTitle);
      const path = `${chapter.path}/${slug}.md`;
      if (localParagraphs.some((entry) => entry.path === path || entry.number === nextNum)) throw new Error(t("chapter.paragraphAlreadyExists"));
      const frontmatter = {
        type: "paragraph",
        id: `paragraph:${chapter.slug}:${slug}`,
        chapter: `chapter:${chapter.slug}`,
        number: nextNumber,
        title: newTitle.trim(),
        // D16: a new scene has its stable uid from the start.
        uid: newUid("scene"),
        canon: "draft",
      };
      const content = `${stringifyFrontmatter(frontmatter)}\n\n`;

      await createFile(
        token,
        book.owner,
        book.repo,
        branch,
        inBook(book, path),
        content,
        `Add paragraph ${nextNum}: ${newTitle.trim()}`,
      );

      const newParagraph: Paragraph = {
        number: nextNum,
        title: newTitle.trim(),
        path,
      };
      const updated = [...localParagraphs, newParagraph];
      setLocalParagraphs(updated);
      updateChapterParagraphs(bookId!, chapterId!, updated);
      setNewTitle("");
      setShowAddForm(false);
      // Navigate directly to the new paragraph for editing
      navigate(`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${nextNum}`);
    } catch (err) {
      toast({
        title: t("chapter.createParagraphFailed"),
        description: String(err),
        variant: "destructive",
      });
    } finally {
      setAdding(false);
    }
  }

  function requestKeyboardMove(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= localParagraphs.length) return;
    const next = [...localParagraphs];
    [next[index], next[target]] = [next[target], next[index]];
    setLocalParagraphs(next);
    setPendingReorder(next);
  }

  async function handleCreateParagraphWorkspace(
    kind: "draft" | "script" | "evaluation",
    paragraph: Paragraph,
  ) {
    if (!book || !chapter) return;
    try {
      if (kind === "draft") {
        await createParagraphDraftArtifact(token, book.owner, book.repo, branch, { root: bookRoot(book),
          chapterSlug: chapter.slug,
          number: Number(paragraph.number),
          title: paragraph.title,
          paragraphSlug: paragraph.path.split("/").pop()?.replace(/\.md$/i, ""),
        });
        toast({ title: t("chapter.draftCreatedFor", { title: paragraph.title }) });
      } else if (kind === "script") {
        const result = await createParagraphScriptArtifact(token, book, branch, {
          chapterSlug: chapter.slug,
          number: Number(paragraph.number),
          title: paragraph.title,
          paragraphSlug: paragraph.path.split("/").pop()?.replace(/\.md$/i, ""),
        });
        toast({ title: result.changed ? t("chapter.scriptCreatedFor", { title: paragraph.title }) : t("chapter.scriptAlreadyExists", { title: paragraph.title }), description: result.warningCount ? result.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") : undefined });
      } else {
        await createParagraphEvaluationArtifact(token, book.owner, book.repo, branch, { root: bookRoot(book),
          chapterSlug: chapter.slug,
          paragraphPath: paragraph.path,
        });
        toast({ title: t("chapter.evaluationCreatedFor", { title: paragraph.title }) });
      }
      await reload();
    } catch (err) {
      toast({ title: t("chapter.createKindFailed", { kind }), description: String(err), variant: "destructive" });
    }
  }

  // ── Guards ────────────────────────────────────────────────────────────────
  if (!book) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{t("bookPage.notFound")}</AlertDescription>
      </Alert>
    );
  }
  if (structureLoading && !structure) {
    return (
      <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
        <p className="text-sm">{t("common.loading")}</p>
      </div>
    );
  }
  if (structureError && !structure) {
    return <BookStructureErrorAlert error={structureError} reload={reload} />;
  }
  if (!chapter) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{t("chapter.notFound", { id: chapterId })}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6" data-copilot-page="chapter" data-copilot-view={JSON.stringify({ chapter: chapterId ?? "" })}>
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
        <Link to={`/app/books/${bookId}#chapters`}>
          <ArrowLeft className="mr-1 h-4 w-4" />
          {t("chapter.backToChapters")}
        </Link>
      </Button>

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Input
              value={titleValue}
              onChange={(e) => setTitleValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void saveChapterTitle(); }}
              className="h-auto border-0 bg-transparent px-0 text-2xl font-bold tracking-tight shadow-none outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
              placeholder={chapter.title}
            />
            {titleValue.trim() && chapterMetadataDirty && (
              <Button size="sm" onClick={() => void saveChapterTitle()} disabled={savingTitle}>
                {savingTitle ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1 h-3.5 w-3.5" />}
                {t("common.save")}
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-sm">
            {t("chapter.paragraphCount", { count: localParagraphs.length })}
          </p>
          <div className="mt-3 max-w-xl rounded-lg border bg-muted/30 px-3 py-2">
            <GhostwriterField ghostwriters={structure?.ghostwriters ?? []} value={currentChapterGhostwriter} onChange={setChapterGhostwriter} />
          </div>
          <div className="mt-3">
            <FrozenChapterBar frozen={frozen} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isSavingOrder && (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t("chapter.savingOrder")}
            </div>
          )}
        </div>
      </div>

      {book && branch && (
        <LazyPartBoundary onError={() => undefined}>
          <Suspense fallback={null}><EditorInstructions book={book} branch={branch} chapter={chapter} label={chapter.title} /></Suspense>
        </LazyPartBoundary>
      )}

      {/* Chapter overview actions */}
      <div className="flex flex-wrap gap-2">
        <ChapterActionChip
          to={`/app/books/${bookId}/chapters/${chapterId}/workspace/draft`}
          icon={<FileEdit className="h-3.5 w-3.5" />}
          label={t("chapter.draft")}
          active={!!chapter.draftPath}
        />
        <ChapterActionChip
          to={`/app/books/${bookId}/chapters/${chapterId}/workspace/resume`}
          label={t("chapter.resume")}
          active={chapter.hasResume}
        />
        <ChapterActionChip
          to={`/app/books/${bookId}/chapters/${chapterId}/workspace/evaluation`}
          label={t("chapter.evaluation")}
          active={chapter.hasEvaluation}
        />
        <ChapterActionChip
          to={`/app/books/${bookId}/chapters/${chapterId}/audit`}
          icon={<ShieldAlert className="h-3.5 w-3.5" />}
          label={t("audit.title")}
          active={!!chapter.auditPath}
        />
        <ChapterActionChip
          to={`/app/books/${bookId}/chapters/${chapterId}/reader-evaluations`}
          label={t("chapter.readerEvaluations")}
          count={chapterReaderEvaluationCount}
          active={chapterReaderEvaluationCount > 0}
        />
        <ChapterActionChip
          to={chapterAnnotationsHref(bookId ?? "", chapterId ?? "")}
          icon={<Highlighter className="h-3.5 w-3.5" />}
          label={t("annotations.badge.chip")}
          count={annotationCounts.total}
          active={annotationCounts.total > 0}
        />
        {bookId && Number.parseInt(chapter.slug, 10) > 0 && (
          <ChapterActionChip
            to={editorialRunHref(bookId, { preset: "chapter-writing", chapter: Number.parseInt(chapter.slug, 10), mode: "refine" })}
            icon={<Repeat className="h-3.5 w-3.5" />}
            label={t("chapter.editorialRun")}
            active={false}
          />
        )}
        {bookId && (
          <button
            type="button"
            onClick={() => openAskDirector({ bookId, target: { kind: "chapter", chapter: chapter.slug } })}
            className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
          >
            <Clapperboard className="h-3.5 w-3.5" />
            <span>{t("director.ask.action")}</span>
          </button>
        )}
      </div>

      {/* What the narrative network asks of this chapter: what leads here, what it must plant or pay off, what depends on it. */}
      {book && Number.parseInt(chapter.slug, 10) > 0 && (
        <Suspense fallback={null}>
          <ChapterNetworkPanel
            book={book}
            branch={branch}
            chapter={{ number: Number.parseInt(chapter.slug, 10), slug: chapter.slug, ...(typeof chapterFm?.uid === "string" ? { uid: chapterFm.uid } : {}), title: chapter.title }}
            refreshKey={chapterSha}
            language={structure?.language}
          />
        </Suspense>
      )}

      {/* The proposals for the chapter's prose that wait for the author's choice (D11: kept apart, never in the drafts): the panel shows itself when there is one */}
      <Suspense fallback={null}>
        <ProseDraftsCompare
          book={book}
          branch={branch}
          chapter={{ slug: chapter.slug, number: Number.parseInt(chapter.slug, 10) || undefined, title: chapter.title }}
          language={structure?.language}
          onChanged={() => {
            // In place: the page stays, and the panel with what it just said (A73, A74). A proposal may carry the chapter's own text: chapter.md is read again.
            titleLoadedRef.current = "";
            refreshStructureAfterWrite(book, branch, () => void reload());
          }}
          onRemake={(target) => {
            // A stale draft is made again by a new editorial run from the active entry: the Studio follows it.
            const number = target.number ?? Number.parseInt(target.slug, 10);
            if (!Number.isSafeInteger(number) || number < 1) return;
            void import("@/editorial/runs").then(({ startEditorialRun }) => startEditorialRun({ book, branch, request: { preset: "chapter-writing", mode: "rewrite", scope: { kind: "chapter", ref: `chapter:${number}`, chapter: number, label: target.title } } })).then((started) => {
              if (started.runId) navigate(`${planningHref(book.id, "studio")}#studio-drafts`);
            });
          }}
        />
      </Suspense>

      {/* Paragraph list */}
      <div className="space-y-1">
        {localParagraphs.map((p, i) => (
          <div
            key={p.path}
            draggable
            onDragStart={(e) => handleDragStart(e, i)}
            onDragOver={(e) => handleDragOver(e, i)}
            onDrop={(e) => handleDrop(e, i)}
            onDragEnd={handleDragEnd}
            className={[
              "flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2.5 text-sm transition-colors",
              draggingIdx === i ? "opacity-40" : "",
              overIdx === i && draggingIdx !== i
                ? "border-primary bg-accent"
                : "hover:bg-accent/50",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {/* Drag handle */}
            <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" />
            <div className="flex shrink-0 flex-col">
              <Button type="button" variant="ghost" size="icon" className="h-6 w-6 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8" disabled={i === 0} onClick={() => requestKeyboardMove(i, -1)} aria-label={t("chapter.moveParagraphUp", { title: p.title })}><ChevronUp className="h-3 w-3" /></Button>
              <Button type="button" variant="ghost" size="icon" className="h-6 w-6 [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8" disabled={i === localParagraphs.length - 1} onClick={() => requestKeyboardMove(i, 1)} aria-label={t("chapter.moveParagraphDown", { title: p.title })}><ChevronDown className="h-3 w-3" /></Button>
            </div>

            {/* Number badge */}
            <Badge variant="outline" className="shrink-0 font-mono text-xs">
              {p.number}
            </Badge>

            {/* Title — clickable, takes full remaining width */}
            <Link
              to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}`}
              className="min-w-[6rem] flex-1 truncate py-2 font-medium hover:underline [@media(pointer:coarse)]:py-3"
              onClick={(e) => {
                // Don't navigate while dragging
                if (draggingIdx !== null) e.preventDefault();
              }}
            >
              {p.title}
            </Link>

            <div className="ml-auto flex items-center gap-1">
              <ParagraphActionChip
                to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/workspace/draft`}
                label={t("chapter.draft")}
                active={!!p.draftPath}
              />
              <ParagraphActionChip
                to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/workspace/script`}
                label={t("chapter.script")}
                active={!!p.scriptPath}
              />
              <ParagraphActionChip
                to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/workspace/evaluation`}
                label={t("chapter.eval")}
                active={!!p.evaluationPath}
              />
              <ParagraphActionChip
                to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/reader-evaluations`}
                label={t("chapter.readerEval")}
                count={countParagraphReaderEvaluations(structure, chapterId ?? "", p.path)}
                active={countParagraphReaderEvaluations(structure, chapterId ?? "", p.path) > 0}
              />
              <AnnotationCountBadge to={chapterAnnotationsHref(bookId ?? "", chapterId ?? "", sceneSlugOfPath(p.path))} count={annotationCounts.byParagraph[sceneSlugOfPath(p.path)] ?? 0} title={p.title} />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-7 w-7 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9" aria-label={t("assistant.quickActions")}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {p.draftPath ? (
                    <DropdownMenuItem asChild>
                      <Link to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/workspace/draft`}>{t("chapter.openDraft")}</Link>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => void handleCreateParagraphWorkspace("draft", p)}>{t("chapter.createDraft")}</DropdownMenuItem>
                  )}
                  {p.scriptPath ? (
                    <DropdownMenuItem asChild>
                      <Link to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/workspace/script`}>{t("chapter.openScript")}</Link>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => void handleCreateParagraphWorkspace("script", p)}>{t("chapter.createScript")}</DropdownMenuItem>
                  )}
                  {p.evaluationPath ? (
                    <DropdownMenuItem asChild>
                      <Link to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/workspace/evaluation`}>{t("chapter.openEvaluation")}</Link>
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => void handleCreateParagraphWorkspace("evaluation", p)}>{t("chapter.createEvaluation")}</DropdownMenuItem>
                  )}
                  <DropdownMenuItem asChild>
                    <Link to={`/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}/reader-evaluations`}>{t("chapter.readerEvaluations")}</Link>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Delete: with the menu, so that the two go to the second line together when the row wraps */}
              <button
                onClick={() => void requestDelete(p)}
                className="ml-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:w-9"
                aria-label={t("chapter.deleteParagraphAria", { number: p.number })}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}

        {localParagraphs.length === 0 && !showAddForm && (
          <p className="py-4 text-sm text-muted-foreground">
            {t("chapter.noParagraphs")}
          </p>
        )}
      </div>

      <FrozenChangeNotice frozen={frozen} />

      {/* Add paragraph form */}
      {showAddForm ? (
        <div className="flex items-center gap-2">
          <Input
            autoFocus
            placeholder={t("chapter.paragraphPlaceholder")}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleAdd();
              if (e.key === "Escape") {
                setShowAddForm(false);
                setNewTitle("");
              }
            }}
            disabled={adding}
          />
          <Button onClick={() => void handleAdd()} disabled={adding || !newTitle.trim()}>
            {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : t("common.add")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setShowAddForm(false);
              setNewTitle("");
            }}
            disabled={adding}
          >
            {t("common.cancel")}
          </Button>
        </div>
      ) : (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowAddForm(true)}
        >
          <Plus className="mr-1 h-4 w-4" />
          {t("chapter.addParagraph")}
        </Button>
      )}

      {/* Delete confirmation */}
      <Dialog
        open={!!toDelete}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("chapter.deleteParagraph")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t("chapter.deleteParagraphDescription", {
              title: toDelete ? `${toDelete.paragraph.number} — ${toDelete.paragraph.title}` : "",
            })}
          </p>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={deleting}>
                {t("common.cancel")}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() => void confirmDelete()}
              disabled={deleting}
            >
              {deleting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              {t("common.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reorder confirmation */}
      <Dialog
        open={!!pendingReorder}
        onOpenChange={(open) => { if (!open) cancelReorder(); }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("chapter.reorderConfirmTitle")}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t("chapter.reorderConfirmDescription")}</p>
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border p-2">
            {(pendingReorder ?? []).map((p, i) => (
              <div key={p.path} className="flex items-center gap-2 rounded px-2 py-1 text-sm">
                <Badge variant="outline" className="shrink-0 font-mono">{String(i + 1).padStart(3, "0")}</Badge>
                <span className="truncate">{p.title}</span>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={cancelReorder} disabled={isSavingOrder}>
              {t("common.cancel")}
            </Button>
            <Button onClick={() => void confirmReorder()} disabled={isSavingOrder}>
              {isSavingOrder ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              {t("chapter.reorderConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Overview action chip: a clickable link that greys out when the target file does not exist yet. */
function ChapterActionChip({
  to,
  label,
  icon,
  active,
  count,
}: {
  to: string;
  label: string;
  icon?: ReactNode;
  active: boolean;
  count?: number;
}) {
  return (
    <Link
      to={to}
      className={[
        "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "border-primary/40 bg-secondary text-secondary-foreground hover:bg-secondary/80"
          : "border-dashed border-muted-foreground/30 bg-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/50",
      ].join(" ")}
    >
      {icon}
      <span>{label}</span>
      {typeof count === "number" && count > 0 && (
        <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-accent-foreground">
          {count}
        </span>
      )}
    </Link>
  );
}

/** Compact per-paragraph action chip with the same active/greyed treatment. */
function ParagraphActionChip({
  to,
  label,
  active,
  count,
}: {
  to: string;
  label: string;
  active: boolean;
  count?: number;
}) {
  return (
    <Link
      to={to}
      onClick={(e) => e.stopPropagation()}
      className={[
        "hidden shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors sm:inline-flex",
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
