import { bookRoot } from "@/repository/bookLocator";
import type { ReactNode } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, Clapperboard, ClipboardCheck, Columns2, FileEdit, FileText, History, NotebookPen, NotebookText, Plane, Repeat, Network, Play, RefreshCcw, RotateCcw, Search, ShieldAlert, Sparkles, Trash2, Users, Wand2 } from "lucide-react";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useHasLocalRewriteOperation } from "@/hooks/useHasLocalRewriteOperation";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { parseAppRoute } from "@/assistant/context";
import { resolveWorkingCopyToken } from "@/types/settings";
import { useToast } from "@/components/ui/use-toast";
import { createChapterDraftArtifacts, createChapterEvaluationArtifact, createChapterResumeArtifact, createParagraphDraftArtifact, createParagraphEvaluationArtifact, createParagraphScriptArtifact } from "@/narrarium/workspace";
import { usePageActionsStore } from "@/store/pageActionsStore";
import { auditTargetHref, type AuditTarget } from "@/narrarium/audit";
import { openFeedbackRewriteWorkflow } from "@/store/feedbackRewriteWorkflowStore";
import { useUiStore } from "@/store/uiStore";
import { resolveContextualNavigation } from "@/lib/contextualNavigation";
import { chapterNumberFromSlug } from "@/lib/chapterSlug";
import { openAskDirector } from "@/store/askDirectorStore";
import { openWildcardsDialog } from "@/store/wildcardsDialogStore";

export interface ContextualAction {
  id: string;
  label: string;
  icon: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  to?: string;
  run?: () => void | Promise<void>;
}

/** Props needed to open the image dialog for the current route target. */
export interface ContextualImageProps {
  book: import("@/types/settings").BookEntry;
  branch: string;
  token: string;
  kind: "paragraph" | "chapter" | "book";
  title: string;
  chapterSlug?: string;
  paragraphSlug?: string;
  textPath?: string;
  resumePath?: string;
}

/**
 * The contextual navigable actions for the current route (script/draft/final/evaluation,
 * indexes, resume, ghostwriters, audit). Shared by FloatingActions and the right-click menu.
 */
export function useContextualActions(): { actions: ContextualAction[]; hasBookActions: boolean; imageProps: ContextualImageProps | null } {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const { structures } = useBooksStore();
  const pageActions = usePageActionsStore((s) => s.actions);
  const setNotesOpen = useUiStore((s) => s.setNotesOpen);

  const route = parseAppRoute(location.pathname);
  const bookId = "bookId" in route ? route.bookId : undefined;
  const chapterId = "chapterId" in route ? route.chapterId : undefined;
  const paragraphNum = "paragraphNum" in route ? route.paragraphNum : undefined;
  const { reload } = useBookStructure(bookId);
  const { branch } = useWorkingBranch(bookId);
  const structure = bookId ? structures[bookId] : undefined;
  const chapter = chapterId && structure ? structure.chapters.find((c) => c.slug === chapterId) : undefined;
  const paragraph = paragraphNum && chapter ? chapter.paragraphs.find((p) => p.number === paragraphNum) : undefined;
  const book = bookId ? settings.books.find((b) => b.id === bookId) : undefined;
  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const navTarget = resolveContextualNavigation(structure, location.pathname, bookId);
  const paragraphSlug = paragraph ? (paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "") : undefined;
  const rewriteScope = paragraph ? "paragraph" as const : chapter ? "chapter" as const : null;
  const summaryPath = paragraphSlug && chapter
    ? `evaluations/readers/summaries/paragraphs/${chapter.slug}/${paragraphSlug}.md`
    : chapter ? `evaluations/readers/summaries/chapters/${chapter.slug}.md` : null;
  const hasFeedbackSummary = Boolean(summaryPath && structure?.readerEvaluationFiles.some((file) => file.path === summaryPath));
  const hasRewriteOperation = useHasLocalRewriteOperation({ book, branch, scope: rewriteScope, chapterSlug: chapter?.slug, paragraphSlug });

  const auditScope = (() => {
    if (route.kind === "paragraph" || route.kind === "paragraph-workspace" || route.kind === "paragraph-reader-evaluations" || route.kind === "paragraph-audit") return "paragraph";
    if (route.kind === "chapter" || route.kind === "chapter-workspace" || route.kind === "chapter-reader-evaluations" || route.kind === "chapter-audit") return "chapter";
    if (["book", "book-dashboard", "book-saga", "book-auditors", "book-researchers", "book-annotations", "book-autopilot", "book-autopilot-settings", "book-director", "book-brainstormer", "book-assets", "book-ghostwriters", "book-evaluation-style", "book-simulated-readers", "book-team", "book-squads", "book-provocateurs", "book-guardians", "reader", "book-export", "research", "research-detail", "canon", "book-audit"].includes(route.kind)) return "book";
    return null;
  })();
  const auditTarget: AuditTarget | null = auditScope === "paragraph" && paragraph && chapterId
    ? { scope: "paragraph", bookId: bookId ?? "", chapterId, paragraphNum: paragraph.number }
    : auditScope === "chapter" && chapter && chapterId
      ? { scope: "chapter", bookId: bookId ?? "", chapterId }
      : auditScope === "book" && bookId
        ? { scope: "book", bookId }
        : null;
  const auditReportExists = auditTarget?.scope === "paragraph"
    ? Boolean(paragraph?.auditPath)
    : auditTarget?.scope === "chapter"
      ? Boolean(chapter?.auditPath)
      : auditTarget?.scope === "book"
        ? Boolean(structure?.bookAuditPath)
        : false;

  async function openOrCreate(kind: "draft" | "script") {
    if (!chapter || !paragraph || !book || !token) return;
    const target = `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraph.number}/workspace/${kind}`;
    const present = kind === "draft" ? paragraph.draftPath : paragraph.scriptPath;
    if (!present) {
      try {
        const paragraphSlug = paragraph.path.split("/").pop()?.replace(/\.md$/i, "");
        if (kind === "draft") await createParagraphDraftArtifact(token, book.owner, book.repo, branch, { root: bookRoot(book), chapterSlug: chapter.slug, number: Number(paragraph.number), title: paragraph.title, paragraphSlug });
        else {
          const result = await createParagraphScriptArtifact(token, book, branch, { chapterSlug: chapter.slug, number: Number(paragraph.number), title: paragraph.title, paragraphSlug });
          if (result.warningCount) toast({ title: t("chapter.scriptCreatedFor", { title: paragraph.title }), description: result.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
        }
        await reload();
      } catch (err) {
        toast({ title: t("pipeline.failed"), description: String(err), variant: "destructive" });
        return;
      }
    }
    navigate(target);
  }

  async function openOrCreateChapter(kind: "draft" | "resume" | "evaluation") {
    if (!chapter || !book || !token || !chapterId) return;
    const target = `/app/books/${bookId}/chapters/${chapterId}/workspace/${kind}`;
    const present = kind === "draft" ? !!chapter.draftPath : kind === "resume" ? chapter.hasResume : chapter.hasEvaluation;
    if (!present) {
      try {
        if (kind === "draft") {
          const number = chapterNumberFromSlug(chapter.slug) ?? 1;
          await createChapterDraftArtifacts(token, book.owner, book.repo, branch, { root: bookRoot(book), number, title: chapter.title });
        } else if (kind === "resume") {
          await createChapterResumeArtifact(token, book.owner, book.repo, branch, { root: bookRoot(book), chapterSlug: chapter.slug });
        } else {
          await createChapterEvaluationArtifact(token, book.owner, book.repo, branch, { root: bookRoot(book), chapterSlug: chapter.slug });
        }
        await reload();
      } catch (err) {
        toast({ title: t("pipeline.failed"), description: String(err), variant: "destructive" });
        return;
      }
    }
    navigate(target);
  }

  async function openOrCreateParagraphEvaluation() {
    if (!chapter || !paragraph || !book || !token || !chapterId) return;
    const target = `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraph.number}/workspace/evaluation`;
    if (!paragraph.evaluationPath) {
      try {
        await createParagraphEvaluationArtifact(token, book.owner, book.repo, branch, { root: bookRoot(book), chapterSlug: chapter.slug, paragraphPath: paragraph.path });
        await reload();
      } catch (err) {
        toast({ title: t("pipeline.failed"), description: String(err), variant: "destructive" });
        return;
      }
    }
    navigate(target);
  }

  const actions: ContextualAction[] = [...pageActions];
  if (navTarget.previousHref) actions.push({ id: "navigate-prev", label: t("quickNav.previous"), icon: <ArrowLeft className="h-4 w-4" />, shortcut: "Alt+←", to: navTarget.previousHref });
  if (navTarget.nextHref) actions.push({ id: "navigate-next", label: t("quickNav.next"), icon: <ArrowRight className="h-4 w-4" />, shortcut: "Alt+→", to: navTarget.nextHref });
  if (navTarget.nextViewHref) actions.push({ id: "navigate-next-view", label: t("quickNav.nextView"), icon: <Repeat className="h-4 w-4" />, shortcut: "Ctrl+Tab", to: navTarget.nextViewHref });
  if (navTarget.previousViewHref) actions.push({ id: "navigate-previous-view", label: t("quickNav.previousView"), icon: <Repeat className="h-4 w-4" />, shortcut: "Ctrl+Shift+Tab", to: navTarget.previousViewHref });
  if (bookId) actions.push({ id: "open-notes", label: t("quickNav.openNotes"), icon: <NotebookPen className="h-4 w-4" />, shortcut: "Ctrl+M", run: () => setNotesOpen(true) });
  if (paragraph && chapterId) {
    const base = `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraph.number}`;
    actions.push({ id: "script", label: paragraph.scriptPath ? t("chapter.openScript") : t("chapter.createScript"), run: () => openOrCreate("script"), icon: <Network className="h-4 w-4" /> });
    actions.push({ id: "draft", label: paragraph.draftPath ? t("chapter.openDraft") : t("chapter.createDraft"), run: () => openOrCreate("draft"), icon: <FileEdit className="h-4 w-4" /> });
    actions.push({ id: "final", label: t("stageIndex.final"), to: base, icon: <FileText className="h-4 w-4" /> });
    // Split (draft|final side by side) is desktop-only.
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      actions.push({ id: "split", label: t("paragraph.splitView"), to: `${base}/split`, icon: <Columns2 className="h-4 w-4" /> });
    }
    actions.push({ id: "eval", label: paragraph.evaluationPath ? t("chapter.openEvaluation") : t("chapter.createEvaluation"), run: () => openOrCreateParagraphEvaluation(), icon: <ClipboardCheck className="h-4 w-4" /> });
    actions.push({ id: "reader-eval", label: t("readerEvaluations.evaluateWithReaders"), to: `${base}/reader-evaluations`, icon: <Users className="h-4 w-4" /> });
  } else if (chapter && chapterId) {
    const base = `/app/books/${bookId}/chapters/${chapterId}`;
    actions.push({ id: "scripts", label: t("nav.scriptsIndex"), to: `${base}/scripts`, icon: <Network className="h-4 w-4" /> });
    actions.push({ id: "drafts", label: t("nav.draftsIndex"), to: `${base}/drafts`, icon: <FileEdit className="h-4 w-4" /> });
    actions.push({ id: "chDraft", label: chapter.draftPath ? t("chapter.openDraft") : t("chapter.createDraft"), run: () => openOrCreateChapter("draft"), icon: <FileEdit className="h-4 w-4" /> });
    actions.push({ id: "chResume", label: chapter.hasResume ? t("chapter.openResume") : t("chapter.createResume"), run: () => openOrCreateChapter("resume"), icon: <NotebookText className="h-4 w-4" /> });
    actions.push({ id: "chEval", label: chapter.hasEvaluation ? t("chapter.openEvaluation") : t("chapter.createEvaluation"), run: () => openOrCreateChapter("evaluation"), icon: <ClipboardCheck className="h-4 w-4" /> });
    actions.push({ id: "chReaderEval", label: t("readerEvaluations.evaluateWithReaders"), to: `${base}/reader-evaluations`, icon: <Users className="h-4 w-4" /> });
  } else if (bookId) {
    if (route.kind === "canon") {
      const files = structure?.[route.section as keyof typeof structure] as Array<{ path: string; name?: string }> | undefined;
      const file = Array.isArray(files) ? files.find((entry) => entry.path.endsWith(`/${route.slug}.md`)) : undefined;
      actions.push({
        id: "research-entity",
        label: t("research.contextMenuResearch"),
        run: () => navigate(`/app/books/${bookId}/research`, { state: { newResearchQuery: file?.name ?? route.slug } }),
        icon: <Search className="h-4 w-4" />,
      });
    }
    actions.push({ id: "research", label: t("research.title"), to: `/app/books/${bookId}/research`, icon: <Search className="h-4 w-4" /> });
    actions.push({ id: "autopilot", label: t("autopilot.title"), to: `/app/books/${bookId}/autopilot`, icon: <Plane className="h-4 w-4" /> });
    actions.push({ id: "gw", label: t("ghostwriters.title"), to: `/app/books/${bookId}/ghostwriters`, icon: <Wand2 className="h-4 w-4" /> });
    actions.push({ id: "personas", label: t("readerPersonas.title"), to: `/app/books/${bookId}/simulated-readers`, icon: <Users className="h-4 w-4" /> });
  }

  if (bookId && book) {
    const target = paragraph && chapter && paragraphSlug
      ? { kind: "paragraph" as const, chapter: chapter.slug, paragraph: paragraphSlug }
      : chapter
        ? { kind: "chapter" as const, chapter: chapter.slug }
        : { kind: "book" as const };
    actions.push({ id: "ask-director", label: t("director.ask.action"), icon: <Clapperboard className="h-4 w-4" />, run: () => openAskDirector({ bookId, target }) });
    // The room of the wildcards on the scene or the chapter (a selection has its own item in the menu).
    if (target.kind !== "book") actions.push({ id: "wildcards", label: t("wildcardsMenu.ideas"), icon: <Sparkles className="h-4 w-4" />, run: () => openWildcardsDialog({ bookId, target }) });
  }

  if (structure && auditTarget) {
    const href = auditTargetHref(structure, auditTarget);
    if (auditReportExists) {
      actions.push({ id: "open-audit", label: t("audit.actions.open"), to: href, icon: <ShieldAlert className="h-4 w-4" /> });
      actions.push({ id: "update-audit", label: t("audit.actions.update"), to: `${href}?action=run`, icon: <RefreshCcw className="h-4 w-4" /> });
      actions.push({ id: "delete-audit", label: t("audit.actions.delete"), to: `${href}?action=delete`, icon: <Trash2 className="h-4 w-4" /> });
    } else {
      actions.push({ id: "run-audit", label: t("audit.actions.run"), to: `${href}?action=run`, icon: <Play className="h-4 w-4" /> });
    }
  }

  if (bookId && chapter && rewriteScope) {
    const target = { scope: rewriteScope, bookId, chapterSlug: chapter.slug, paragraphSlug };
    actions.push({ id: "generate-draft-from-feedback", label: t("feedbackRewrite.generate"), icon: <Sparkles className="h-4 w-4" />, disabled: !hasFeedbackSummary, run: () => openFeedbackRewriteWorkflow({ ...target, mode: "generate" }) });
    if (hasRewriteOperation) {
      actions.push({ id: "feedback-rewrite-status", label: t("feedbackRewrite.status"), icon: <History className="h-4 w-4" />, run: () => openFeedbackRewriteWorkflow({ ...target, mode: "status" }) });
      actions.push({ id: "restore-previous-drafts", label: t("feedbackRewrite.restore"), icon: <RotateCcw className="h-4 w-4" />, run: () => openFeedbackRewriteWorkflow({ ...target, mode: "restore" }) });
    }
  }

  // Book-level dialogs (image/commit/PR/export) exist whenever a book is in scope.
  const hasBookActions = Boolean(book && token);

  // Image dialog props for the current target (paragraph → chapter → book).
  let imageProps: ContextualImageProps | null = null;
  if (book && token) {
    if (paragraph && chapter) {
      imageProps = {
        book, branch, token, kind: "paragraph", title: paragraph.title, chapterSlug: chapter.slug,
        paragraphSlug: (paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, ""), textPath: paragraph.path,
      };
    } else if (chapter) {
      imageProps = {
        book, branch, token, kind: "chapter", title: chapter.title, chapterSlug: chapter.slug,
        textPath: `${chapter.path}/chapter.md`, resumePath: `resumes/chapters/${chapter.slug}.md`,
      };
    } else if (structure) {
      imageProps = { book, branch, token, kind: "book", title: structure.title ?? book.name, textPath: "book.md", resumePath: "resumes/total.md" };
    }
  }

  // Page-specific actions can overlap shared actions (for example on ParagraphPage).
  // Keep their position while letting the shared action provide the canonical label and URL.
  const deduplicatedActions = [...new Map(actions.map((action) => [action.id, action])).values()];
  return { actions: deduplicatedActions, hasBookActions, imageProps };
}
