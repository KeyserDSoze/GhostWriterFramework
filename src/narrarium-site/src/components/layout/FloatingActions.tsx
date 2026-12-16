import { bookRoot } from "@/repository/bookLocator";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpen, ChevronUp, ClipboardCheck, FileEdit, FileText, NotebookText, Network, Save, Sparkles, Wand2, X } from "lucide-react";
import { useUiStore } from "@/store/uiStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { parseAppRoute } from "@/assistant/context";
import { resolveWorkingCopyToken } from "@/types/settings";
import { useToast } from "@/components/ui/use-toast";
import { AssetImageDialog } from "@/components/book/AssetImageDialog";
import { CommitHistoryDialog } from "@/components/github/CommitHistoryDialog";
import { PullRequestsDialog } from "@/components/github/PullRequestsDialog";
import { createChapterDraftArtifacts, createChapterEvaluationArtifact, createChapterResumeArtifact, createParagraphDraftArtifact, createParagraphScriptArtifact } from "@/narrarium/workspace";
import { useSaveStore } from "@/store/saveStore";
import { usePageActionsStore } from "@/store/pageActionsStore";
import { useContextualActions } from "@/hooks/useContextualActions";
import { chapterNumberFromSlug } from "@/lib/chapterSlug";
import { planningHref } from "@/autopilot/pageRoute";
import { useGitHubRemoteAvailability } from "@/github/remoteAvailability";
import "@/i18n/localFirst";
import "@/i18n/shell";
import { lazy, Suspense } from "react";

const BookExportDialog = lazy(() => import("@/components/book/BookExportDialog").then((module) => ({ default: module.BookExportDialog })));

const AUDIT_ACTION_IDS = new Set(["run-audit", "open-audit", "update-audit", "delete-audit"]);
const DIRECT_CONTEXT_ACTION_IDS = new Set([...AUDIT_ACTION_IDS, "generate-draft-from-feedback", "feedback-rewrite-status", "restore-previous-drafts", "navigate-prev", "navigate-next", "navigate-next-view", "navigate-previous-view", "open-notes", "ask-director"]);

interface ActionRow {
  label: string;
  to?: string;
  onClick?: () => void;
  icon: React.ReactNode;
  disabled?: boolean;
}

export function FloatingActions() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const floatingHidden = useUiStore((s) => s.floatingHidden);
  const open = useUiStore((s) => s.actionsOpen);
  const setOpen = useUiStore((s) => s.setActionsOpen);
  const { settings } = useSettingsStore();
  const { structures } = useBooksStore();
  const saveReg = useSaveStore((s) => s.current);
  const pageActions = usePageActionsStore((s) => s.actions);
  const { actions: contextualActions } = useContextualActions();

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
  const remote = useGitHubRemoteAvailability(book, token);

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
    setOpen(false);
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
    setOpen(false);
    navigate(target);
  }

  const rows: ActionRow[] = pageActions
    .filter((action) => !DIRECT_CONTEXT_ACTION_IDS.has(action.id))
    .map((action) => ({ label: action.label, icon: action.icon, onClick: () => { setOpen(false); void action.run(); }, disabled: action.disabled }));
  for (const action of contextualActions.filter((entry) => DIRECT_CONTEXT_ACTION_IDS.has(entry.id))) {
    rows.push({
      label: action.label,
      icon: action.icon,
      to: action.to,
      disabled: action.disabled,
      onClick: action.run ? () => { setOpen(false); void action.run?.(); } : undefined,
    });
  }
  if (saveReg) rows.push({ label: t("common.save"), icon: <Save className="h-4 w-4" />, disabled: !saveReg.dirty, onClick: () => { setOpen(false); void saveReg.save(); } });
  if (paragraph && chapterId) {
    const base = `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraph.number}`;
    rows.push({ label: paragraph.scriptPath ? t("chapter.openScript") : t("chapter.createScript"), onClick: () => void openOrCreate("script"), icon: <Network className="h-4 w-4" /> });
    rows.push({ label: paragraph.draftPath ? t("chapter.openDraft") : t("chapter.createDraft"), onClick: () => void openOrCreate("draft"), icon: <FileEdit className="h-4 w-4" /> });
    rows.push({ label: t("stageIndex.final"), to: base, icon: <FileText className="h-4 w-4" /> });
    rows.push({ label: t("chapter.openEvaluation"), to: `${base}/workspace/evaluation`, icon: <ClipboardCheck className="h-4 w-4" /> });
  } else if (chapter && chapterId) {
    const base = `/app/books/${bookId}/chapters/${chapterId}`;
    rows.push({ label: t("nav.scriptsIndex"), to: `${base}/scripts`, icon: <Network className="h-4 w-4" /> });
    rows.push({ label: t("nav.draftsIndex"), to: `${base}/drafts`, icon: <FileEdit className="h-4 w-4" /> });
    rows.push({ label: chapter.draftPath ? t("chapter.openDraft") : t("chapter.createDraft"), onClick: () => void openOrCreateChapter("draft"), icon: <FileEdit className="h-4 w-4" /> });
    rows.push({ label: chapter.hasResume ? t("chapter.openResume") : t("chapter.createResume"), onClick: () => void openOrCreateChapter("resume"), icon: <NotebookText className="h-4 w-4" /> });
    rows.push({ label: chapter.hasEvaluation ? t("chapter.openEvaluation") : t("chapter.createEvaluation"), onClick: () => void openOrCreateChapter("evaluation"), icon: <ClipboardCheck className="h-4 w-4" /> });
  } else if (bookId) {
    rows.push({ label: t("ghostwriters.title"), to: `/app/books/${bookId}/ghostwriters`, icon: <Wand2 className="h-4 w-4" /> });
    // The pages of the autopilot: the Studio is where the proposals of an editorial run wait (always offered there, whether or not a run just ended).
    if (route.kind === "book-autopilot" || route.kind === "book-autopilot-settings") rows.push({ label: t("shell.openStudio"), to: planningHref(bookId, "studio"), icon: <BookOpen className="h-4 w-4" /> });
  }

  if (floatingHidden || rows.length === 0) return null;

  return (
    <div data-tools-stack="actions" className="flex flex-col items-end gap-2 group-data-[tools-open]/tools:max-lg:flex max-lg:hidden lg:fixed lg:bottom-[calc(6rem+var(--bottom-reserve,0px))] lg:right-6 lg:z-40">
      {open && (
        <div className="w-60 max-w-[80vw] overflow-hidden rounded-2xl border border-layer bg-card p-1.5 shadow-2xl">
          <div className="flex items-center justify-between px-2 py-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("bookActions.title")}</span>
            <button type="button" onClick={() => setOpen(false)} className="rounded p-1 text-muted-foreground hover:bg-muted"><X className="h-3.5 w-3.5" /></button>
          </div>
          <div className="flex flex-col">
            {book && token && paragraph && chapter && (
              <div className="px-1 py-1">
                <AssetImageDialog
                  book={book}
                  branch={branch}
                  token={token}
                  kind="paragraph"
                  title={paragraph.title}
                  chapterSlug={chapter.slug}
                  paragraphSlug={(paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "")}
                  textPath={paragraph.path}
                />
              </div>
            )}
            {book && token && chapter && !paragraph && (
              <div className="px-1 py-1">
                <AssetImageDialog
                  book={book}
                  branch={branch}
                  token={token}
                  kind="chapter"
                  title={chapter.title}
                  chapterSlug={chapter.slug}
                  textPath={`${chapter.path}/chapter.md`}
                  resumePath={`resumes/chapters/${chapter.slug}.md`}
                />
              </div>
            )}
            {book && token && !chapter && (
              <div className="flex flex-col gap-1 px-1 py-1">
                {remote === "ready" ? (
                  <>
                    <CommitHistoryDialog token={token} owner={book.owner} repo={book.repo} branch={branch} />
                    <PullRequestsDialog token={token} owner={book.owner} repo={book.repo} head={branch} base={structure?.defaultBranch ?? "main"} />
                  </>
                ) : (
                  <p className="px-1.5 py-1 text-xs text-muted-foreground">
                    {t(remote === "local" ? "localFirst.gitFeaturesLocal" : remote === "offline" ? "localFirst.gitFeaturesOffline" : "localFirst.gitFeaturesNoCredential")}
                    {remote === "local" && <> <Link to={`/app/books/${encodeURIComponent(book.id)}/settings`} onClick={() => setOpen(false)} className="underline underline-offset-2">{t("localFirst.openBookSettings")}</Link></>}
                    {remote === "no-credential" && <> <Link to="/app/settings/github" onClick={() => setOpen(false)} className="underline underline-offset-2">{t("localFirst.connectGitHub")}</Link></>}
                  </p>
                )}
                {structure && <AssetImageDialog book={book} branch={branch} token={token} kind="book" title={structure.title ?? book.name} textPath="book.md" resumePath="resumes/total.md" />}
                {structure && <Suspense fallback={<span className="px-2 py-1 text-xs text-muted-foreground" role="status">{t("common.loading")}</span>}><BookExportDialog book={book} structure={structure} branch={branch} token={token} /></Suspense>}
              </div>
            )}
            {rows.map((row, i) =>
              row.to ? (
                <Link key={i} to={row.to} onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm hover:bg-accent">
                  {row.icon}{row.label}
                </Link>
              ) : (
                <button key={i} type="button" onClick={row.onClick} disabled={row.disabled} className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50">
                  {row.icon}{row.label}
                </button>
              ),
            )}
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 rounded-full bg-secondary px-4 py-2.5 text-sm font-medium text-secondary-foreground shadow-lg transition hover:bg-secondary/80 lg:hidden"
      >
        {open ? <ChevronUp className="h-4 w-4 rotate-180" /> : <Sparkles className="h-4 w-4" />}
        {t("bookActions.title")}
      </button>
    </div>
  );
}
