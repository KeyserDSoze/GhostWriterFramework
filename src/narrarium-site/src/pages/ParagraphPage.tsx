import { lazy, Suspense, useState, useEffect, useRef, useMemo } from "react";
import { inBook , bookRoot } from "@/repository/bookLocator";
import { useLocation, useNavigate, useParams, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LazyPartBoundary } from "@/components/layout/LazyPartBoundary";
import { renderRepositoryMarkdownHtml } from "@/markdown/safeMarkdown";
import { parseDocument, stringify } from "yaml";
import { ArrowLeft, ArrowLeftRight, BookOpen, Clapperboard, FileEdit, Save, Loader2, MoreHorizontal, Plus, ShieldAlert, X, Lock, Wand2 } from "lucide-react";
import { openAskDirector } from "@/store/askDirectorStore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { Badge } from "@/components/ui/badge";
import { AnnotationCountBadge, chapterAnnotationsHref, useAnnotationCounts } from "@/components/annotations/AnnotationCountBadge";
import { sceneSlugOfPath } from "@/components/annotations/reader/useLocatedAnnotations";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useSettingsStore } from "@/store/settingsStore";
import { useBooksStore } from "@/store/booksStore";
import { useToast } from "@/components/ui/use-toast";
import {
  readFileWithSha,
  updateFile,
  renameParagraphWithCompanions,
  loadFileContent,
} from "@/github/githubClient";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { resolveBookExportSettings, resolveWorkingCopyToken, type ReaderSettings } from "@/types/settings";
import { useBookStructure } from "@/hooks/useBookStructure";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { GhostwriterField } from "@/components/book/GhostwriterField";
import { synonymsFor, stripFrontmatter, type PipelineSource } from "@/narrarium/pipeline";
import { useRegisterProseEditor } from "@/components/editor/useRegisterProseEditor";
import { FrozenChangeNotice, FrozenChapterBar } from "@/components/frozen/FrozenChapter";
import { useFrozenChapter } from "@/components/frozen/useFrozenChapter";
import { useProseAssist } from "@/components/editor/useProseAssist";
import { useMergeDraftFinal } from "@/components/editor/useMergeDraftFinal";
import { useRegisterPageSave } from "@/store/saveStore";
import { useRegisterPageActions } from "@/store/pageActionsStore";
import { switchDraftAndFinal } from "@/narrarium/switchDraftFinal";
import { presentMetadata } from "@/export/metadataPresentation";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { paragraphRenameTarget } from "@/narrarium/paragraphSave";
import { scrollBehavior } from "@/lib/motion";
import "@/i18n/writing";
import { refreshStructureAfterWrite } from "@/writing/refreshStructure";

/** The proposals for this scene (D11: kept apart, never over the scene or its draft), compared and chosen on the page of the scene (B26). */
const ProseDraftsCompare = lazy(() => import("@/components/compare/ProseDraftsCompare"));
// The author's persistent instructions of the scene (B32), with their texts: loaded when the page is drawn, not with the page's own code.
const EditorInstructions = lazy(() => import("@/components/environment/EditorInstructions"));
/** The Ghostwriter's request (it carries the AI client): loaded when the author opens it. */
const GhostwriterProposalDialog = lazy(() => import("@/components/writing/GhostwriterProposalDialog").then((module) => ({ default: module.GhostwriterProposalDialog })));

// ─── Frontmatter parsing ──────────────────────────────────────────────────────

interface MetaEntry {
  key: string;
  value: string | string[];
}

const READONLY_KEYS = new Set(["type", "id", "number"]);

function parseFrontmatter(raw: string): { entries: MetaEntry[]; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) return { entries: [], body: raw };

  const doc = parseDocument(match[1]);
  const parsed = doc.toJSON() as Record<string, unknown> | null;
  const entries = Object.entries(parsed ?? {}).map(([key, value]) => ({
    key,
    value: normalizeMetaValue(value),
  }));
  return { entries, body: match[2].replace(/^\s*\n/, "") };
}

function buildFrontmatter(entries: MetaEntry[], body: string): string {
  const record: Record<string, unknown> = {};
  for (const entry of entries) {
    record[entry.key] = Array.isArray(entry.value)
      ? entry.value
      : parseScalarMetaValue(entry.value);
  }
  return `---\n${stringify(record).trim()}\n---\n\n${body}`;
}

function normalizeMetaValue(value: unknown): string | string[] {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (value == null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function parseScalarMetaValue(value: string): unknown {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

/** Split selection into leading whitespace, core, trailing whitespace so a replacement keeps surrounding spaces. */
function splitEdges(text: string): { lead: string; core: string; trail: string } {
  const lead = text.match(/^\s*/)?.[0] ?? "";
  const trail = text.match(/\s*$/)?.[0] ?? "";
  const core = text.slice(lead.length, text.length - trail.length);
  return { lead, core, trail };
}

function readerFontFamily(value: ReaderSettings["fontFamily"]): string {
  if (value === "sans") return "ui-sans-serif, system-ui, sans-serif";
  if (value === "mono") return "ui-monospace, SFMono-Regular, Menlo, monospace";
  return "Georgia, Cambria, Times New Roman, serif";
}

function normalizeReaderLineBreaks(markdown: string, mode: ReaderSettings["lineBreakMode"]): string {
  if (mode === "source") return markdown.trim();
  const blocks = markdown.replace(/\r\n/g, "\n").split(/\n\s*\n+/);
  const output: string[] = [];
  const prose: string[] = [];
  const flush = () => {
    const text = prose.join(" ").replace(/\s+/g, " ").trim();
    if (text) output.push(text);
    prose.length = 0;
  };
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (/^(#{1,6}\s+|```|~~~|>\s+|[-*+ ]\s+|\d+\.\s+|---+$|\*\*\*+$)/m.test(trimmed)) {
      flush();
      output.push(trimmed);
      continue;
    }
    const compact = trimmed.split("\n").map((line) => line.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    if (mode === "dialogue" && /^[«“"—–]/.test(compact)) {
      flush();
      output.push(compact);
    } else if (compact) prose.push(compact);
  }
  flush();
  return output.join("\n\n").trim();
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ParagraphPage() {
  const { bookId, chapterId, paragraphNum } = useParams<{
    bookId: string;
    chapterId: string;
    paragraphNum: string;
  }>();
  const { toast } = useToast();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();

  const { settings } = useSettingsStore();
  const { updateChapterParagraphs } = useBooksStore();
  const { book, structure, loading: structureLoading, error: structureError, reload } = useBookStructure(bookId);
  const { branch } = useWorkingBranch(bookId);
  const annotationCounts = useAnnotationCounts(bookId);

  const chapter = structure?.chapters.find((c) => c.slug === chapterId);
  const paragraph = chapter?.paragraphs.find((p) => p.number === paragraphNum);

  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const presentationSettings = useMemo(() => (book ? resolveBookExportSettings(book) : null), [book]);
  const auditHref = `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraphNum}/audit`;
  const auditActionHref = auditHref;
  const askDirector = () => {
    if (!bookId || !chapter || !paragraph) return;
    openAskDirector({ bookId, target: { kind: "paragraph", chapter: chapter.slug, paragraph: (paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "") } });
  };

  // ── Content state ─────────────────────────────────────────────────────────
  const [entries, setEntries] = useState<MetaEntry[]>([]);
  const [body, setBody] = useState("");
  const [sha, setSha] = useState("");
  // The chapter's freeze: read again when this scene is saved.
  const frozen = useFrozenChapter({ book, branch, chapter, version: sha });

  // Snapshots for dirty detection
  const [savedEntries, setSavedEntries] = useState<MetaEntry[]>([]);
  const [savedBody, setSavedBody] = useState("");

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [switchingDraft, setSwitchingDraft] = useState(false);
  const [viewMode, setViewMode] = useState<"reader" | "edit">("reader");
  const [readerHtml, setReaderHtml] = useState("");
  const [readerLoading, setReaderLoading] = useState(false);
  const [switchConfirmOpen, setSwitchConfirmOpen] = useState(false);
  const [ghostwriterOpen, setGhostwriterOpen] = useState(false);
  const loadedTargetRef = useRef<string | null>(null);
  const auditNavigationHandledRef = useRef("");

  // Add-field form
  const [showAddMeta, setShowAddMeta] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newVal, setNewVal] = useState("");

  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);

  // Synonyms
  const [synonymOpen, setSynonymOpen] = useState(false);
  const [synonymLoading, setSynonymLoading] = useState(false);
  const [synonymWord, setSynonymWord] = useState("");
  const [synonymOptions, setSynonymOptions] = useState<string[]>([]);
  const [synonymSeen, setSynonymSeen] = useState<string[]>([]);

  const proseHandlersRef = useRef<{ improve: (s: string | null) => void; synonym: (s: string) => void; merge: () => void }>({ improve: () => undefined, synonym: () => undefined, merge: () => undefined });
  useRegisterProseEditor(bodyRef, {
    improve: (s) => proseHandlersRef.current.improve(s),
    synonym: (s) => proseHandlersRef.current.synonym(s),
    merge: () => proseHandlersRef.current.merge(),
  }, [viewMode]);

  // ── Merge draft + final (hooks must stay above the early returns) ────────────
  const currentGhostwriter = (() => {
    const v = entries.find((e) => e.key === "ghostwriter")?.value;
    return typeof v === "string" ? v : "";
  })();
  const effectiveGhostwriter = currentGhostwriter || paragraph?.ghostwriter || chapter?.ghostwriter || structure?.ghostwriter || "";
  const effectiveGhostwriterLabel = structure?.ghostwriters.find((entry) => entry.slug === effectiveGhostwriter)?.name || effectiveGhostwriter;
  const proseAssist = useProseAssist({
    textareaRef: bodyRef,
    getBody: () => body,
    setBody,
    buildSource: () => (book && structure && chapter && token ? { token, owner: book.owner, repo: book.repo, root: bookRoot(book), branch, settings, structure, chapter, paragraph: paragraph ?? undefined, accountScope: localWorkspaceScope() } : null),
    ghostwriter: effectiveGhostwriter,
    ghostwriterLabel: effectiveGhostwriterLabel,
    ghostwriterInherited: !currentGhostwriter,
  });
  const draftBodyRef = useRef("");
  // A scene without a draft gets one where the drafts are kept: drafts/<chapter>/<NNN-slug>.md.
  const draftPath = paragraph?.draftPath ?? (chapter && paragraph ? `drafts/${chapter.slug}/${(paragraph.path.split("/").pop() ?? "").replace(/\.md$/i, "")}.md` : "");
  const merge = useMergeDraftFinal({
    buildSource: () => (book && structure && chapter ? { token, owner: book.owner, repo: book.repo, root: bookRoot(book), branch, settings, structure, chapter, paragraph: paragraph ?? undefined, accountScope: localWorkspaceScope() } : null),
    getDraftBody: () => draftBodyRef.current,
    getFinalBody: () => body,
    getFinalFrontmatter: () => buildFrontmatter(entries, "").replace(/\n*$/, "\n"),
    draftPath,
    finalPath: paragraph?.path ?? "",
    ghostwriterSlug: currentGhostwriter || undefined,
    onApplied: (side, mergedBody) => {
      if (side === "final") {
        setBody(mergedBody);
        setSavedBody(mergedBody);
        loadedTargetRef.current = null;
      }
      void reload();
    },
  });

  async function runMerge() {
    if (!book || !token) return;
    let draftBody = "";
    if (draftPath) {
      try {
        draftBody = stripFrontmatter(await loadFileContent(token, book.owner, book.repo, inBook(book, draftPath), branch));
      } catch {
        draftBody = "";
      }
    }
    draftBodyRef.current = draftBody;
    await merge.run();
  }

  const isDirty =
    body !== savedBody ||
    JSON.stringify(entries) !== JSON.stringify(savedEntries);

  useRegisterPageSave({ dirty: isDirty, enabled: Boolean(paragraph && book), onSave: () => handleSave() });
  useRegisterPageActions([
    { id: "improve-paragraph", label: t("paragraph.improveAll"), icon: <Wand2 className="h-4 w-4" />, run: () => proseAssist.improve(null) },
    { id: "merge-draft-final", label: t("merge.button"), icon: <Wand2 className="h-4 w-4" />, run: () => void runMerge(), disabled: merge.busy },
    { id: "generate-consolidated", label: t("writing.drafts.generateScene"), icon: <Wand2 className="h-4 w-4" />, run: () => setGhostwriterOpen(true), disabled: !paragraph?.draftPath },
    { id: paragraph?.auditPath ? "open-audit" : "run-audit", label: t(paragraph?.auditPath ? "audit.actions.open" : "audit.actions.run"), icon: <ShieldAlert className="h-4 w-4" />, run: () => navigate(auditActionHref) },
  ], Boolean(paragraph && book && token));

  useEffect(() => {
    if (viewMode !== "reader") return;
    setReaderLoading(true);
    const normalized = normalizeReaderLineBreaks(body, settings.reader.lineBreakMode);
    setReaderHtml(renderRepositoryMarkdownHtml(normalized));
    setReaderLoading(false);
  }, [body, settings.reader.lineBreakMode, viewMode]);

  // ── Load ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    const targetKey = paragraph && book ? `${branch}:${paragraph.path}` : null;
    if (!paragraph || !book || !targetKey || loadedTargetRef.current === targetKey) return;
    loadedTargetRef.current = targetKey;
    setLoading(true);

    const controller = new AbortController();
    let settled = false;
    readFileWithSha(token, book.owner, book.repo, branch, inBook(book, paragraph.path), controller.signal)
      .then(({ content: text, sha: fileSha }) => {
        if (controller.signal.aborted) return;
        settled = true;
        const { entries: e, body: b } = parseFrontmatter(text);
        setEntries(e);
        setBody(b);
        setSavedEntries(e);
        setSavedBody(b);
        setSha(fileSha);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        settled = true;
        loadedTargetRef.current = null;
        toast({ title: t("paragraph.loadFailed"), description: String(err), variant: "destructive" });
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => {
      controller.abort();
      // A load cancelled before it ended (the structure of the book came again while the scene was read) is done again by the next run.
      if (!settled && loadedTargetRef.current === targetKey) loadedTargetRef.current = null;
    };
  }, [paragraph, book, token, branch, toast, t]);

  useEffect(() => {
    const navigationState = location.state as { auditTextOffset?: number; auditExcerpt?: string } | null;
    // Only a link from the audit carries an excerpt to jump to; other state of the history (the step of the menu on a phone) is not one.
    if (!navigationState || (typeof navigationState.auditTextOffset !== "number" && typeof navigationState.auditExcerpt !== "string") || loading || !paragraph) return;
    const operationKey = `${location.key}:${paragraph.path}:${navigationState.auditTextOffset ?? ""}:${navigationState.auditExcerpt ?? ""}`;
    if (auditNavigationHandledRef.current === operationKey) return;
    auditNavigationHandledRef.current = operationKey;
    const excerpt = navigationState.auditExcerpt?.trim() ?? "";
    let start = typeof navigationState.auditTextOffset === "number"
      ? Math.max(0, Math.min(body.length, Math.floor(navigationState.auditTextOffset)))
      : -1;
    if (excerpt && (start < 0 || body.slice(start, start + excerpt.length) !== excerpt)) start = body.indexOf(excerpt);
    if (start < 0) start = 0;
    const end = excerpt ? Math.min(body.length, start + excerpt.length) : start;
    setViewMode("edit");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const node = bodyRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(start, end);
      node.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
      navigate(location.pathname, { replace: true, state: null });
    }));
  }, [body, loading, location.key, location.pathname, location.state, navigate, paragraph]);

  // ── Helpers ───────────────────────────────────────────────────────────────
  const titleEntry = entries.find((e) => e.key === "title");
  const titleValue = typeof titleEntry?.value === "string" ? titleEntry.value : "";

  function setEntryValue(key: string, value: string | string[]) {
    setEntries((prev) =>
      prev.map((e) => (e.key === key ? { ...e, value } : e)),
    );
  }

  function removeEntry(key: string) {
    setEntries((prev) => prev.filter((e) => e.key !== key));
  }

  function setGhostwriter(slug: string) {
    setEntries((prev) => {
      const without = prev.filter((e) => e.key !== "ghostwriter");
      return slug ? [...without, { key: "ghostwriter", value: slug }] : without;
    });
  }

  function addEntry() {
    const k = newKey.trim().toLowerCase().replace(/\s+/g, "-");
    if (!k || entries.some((e) => e.key === k)) return;
    const v = newVal.trim();
    // Detect array syntax: comma-separated or starts with [
    const isArray = v.startsWith("[") || v.includes(",");
    const value: string | string[] = isArray
      ? v.replace(/^\[|\]$/g, "").split(",").map((s) => s.trim()).filter(Boolean)
      : v;
    setEntries((prev) => [...prev, { key: k, value }]);
    setNewKey("");
    setNewVal("");
    setShowAddMeta(false);
  }

  async function reloadCurrentParagraphFile() {
    if (!paragraph || !book) return;
    setLoading(true);
    try {
      const { content: text, sha: fileSha } = await readFileWithSha(token, book.owner, book.repo, branch, inBook(book, paragraph.path));
      const { entries: e, body: b } = parseFrontmatter(text);
      const targetKey = `${branch}:${paragraph.path}`;
      loadedTargetRef.current = targetKey;
      setEntries(e);
      setBody(b);
      setSavedEntries(e);
      setSavedBody(b);
      setSha(fileSha);
    } catch (err) {
      loadedTargetRef.current = null;
      toast({ title: t("paragraph.loadFailed"), description: String(err), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }

  function switchResultMessage(action: string, reason?: string) {
    if (action === "swapped") return t("paragraph.switchDoneSwapped");
    if (action === "promoted-to-draft") return t("paragraph.switchDoneToDraft");
    if (action === "promoted-to-final") return t("paragraph.switchDoneToFinal");
    if (reason === "source-empty") return t("paragraph.switchSourceEmpty");
    return t("paragraph.switchBothEmpty");
  }

  async function handleSwitchToDraft() {
    if (!book || !chapter || !paragraph) return;
    if (isDirty) {
      toast({ title: t("paragraph.saveBeforeSwitch") });
      return;
    }
    if (!window.confirm(t("paragraph.switchToDraftConfirm"))) return;
    setSwitchingDraft(true);
    try {
      const outcome = await switchDraftAndFinal({
        token,
        owner: book.owner,
        repo: book.repo,
        root: bookRoot(book),
        branch,
        chapterSlug: chapter.slug,
        chapterPath: chapter.path,
        paragraphNumber: Number(paragraph.number),
        finalPath: paragraph.path,
        draftPath: paragraph.draftPath,
        title: titleValue || paragraph.title,
      }, "toDraft");
      toast({ title: switchResultMessage(outcome.action, "reason" in outcome ? outcome.reason : undefined) });
      await reload();
      await reloadCurrentParagraphFile();
    } catch (err) {
      toast({ title: t("paragraph.switchFailed"), description: String(err), variant: "destructive" });
    } finally {
      setSwitchingDraft(false);
    }
  }

  // ── Save ──────────────────────────────────────────────────────────────────
  async function handleSave(): Promise<boolean> {
    if (!paragraph || !book || !isDirty) return true;
    if (saving) return false;
    setSaving(true);
    try {
      const currentTitle = titleValue;
      const savedTitleEntry = savedEntries.find((entry) => entry.key === "title");
      const savedTitle = typeof savedTitleEntry?.value === "string" ? savedTitleEntry.value : "";
      const renameTarget = paragraphRenameTarget(paragraph.path, Number(paragraph.number), currentTitle, savedTitle);
      const newSlug = renameTarget?.slug ?? "";
      const slotNum = paragraph.number;

      const needsRename = Boolean(renameTarget);
      const newPath = renameTarget?.path ?? paragraph.path;

      // Auto-update id if slug changes
      let finalEntries = entries;
      if (needsRename) {
        const chapterSlug = chapterId ?? "";
        const newId = `paragraph:${chapterSlug}:${newSlug}`;
        finalEntries = entries.map((e) =>
          e.key === "id" ? { ...e, value: newId } : e,
        );
        setEntries(finalEntries);
      }

      const rawContent = buildFrontmatter(finalEntries, body);

      let newSha: string;
      if (needsRename) {
        const renamed = await renameParagraphWithCompanions(
          token,
          book.owner,
          book.repo,
          branch,
          chapter!.path,
          paragraph,
          newPath,
          rawContent,
          `Rename paragraph ${slotNum}: ${currentTitle}`,
          { expectedCurrentHash: sha, root: bookRoot(book) },
        );
        const updatedParagraph = renamed.paragraph;
        if (renamed.canonical?.warningCount) toast({ title: t("common.saved"), description: renamed.canonical.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") });
        newSha = (await readFileWithSha(token, book.owner, book.repo, branch, inBook(book, updatedParagraph.path))).sha;
        loadedTargetRef.current = `${branch}:${updatedParagraph.path}`;

        // Update chapter paragraphs in store
        const updatedParagraphs =
          chapter!.paragraphs.map((p) =>
            p.path === paragraph.path ? updatedParagraph : p,
          );
        updateChapterParagraphs(bookId!, chapterId!, updatedParagraphs);
      } else {
        newSha = await updateFile(
          token,
          book.owner,
          book.repo,
          branch,
          inBook(book, paragraph.path),
          sha,
          rawContent,
          `Update paragraph ${slotNum}: ${currentTitle}`,
        );
      }

      setSha(newSha);
      setSavedEntries(finalEntries);
      setSavedBody(body);
      toast({ title: t("common.saved") });
      return true;
    } catch (err) {
      toast({ title: t("common.saveFailed"), description: String(err), variant: "destructive" });
      return false;
    } finally {
      setSaving(false);
    }
  }

  function requestReaderMode() {
    if (viewMode === "reader") {
      setViewMode("edit");
      return;
    }
    if (isDirty) {
      setSwitchConfirmOpen(true);
      return;
    }
    setViewMode("reader");
  }

  async function switchToReaderAndSave() {
    const saved = await handleSave();
    if (!saved) return;
    setSwitchConfirmOpen(false);
    setViewMode("reader");
  }

  function switchToReaderWithoutSaving() {
    setSwitchConfirmOpen(false);
    // Reload the server version before showing reader mode, so discarded edits are not read aloud.
    void reloadCurrentParagraphFile().then(() => setViewMode("reader"));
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
  if (!chapter || !paragraph) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t("paragraph.notFound")}{" "}
          <Link to={`/app/books/${bookId}/chapters/${chapterId}`} className="underline">
            {t("paragraph.backToChapter")}
          </Link>
        </AlertDescription>
      </Alert>
    );
  }

  function captureSelectionRef() {
    const node = bodyRef.current;
    if (node && node.selectionEnd > node.selectionStart) {
      selectionRef.current = { start: node.selectionStart, end: node.selectionEnd };
      return body.slice(node.selectionStart, node.selectionEnd);
    }
    selectionRef.current = null;
    return null;
  }

  async function openSynonyms(selection: string) {
    if (!book || !token || !structure || !chapter || !selection.trim()) return;
    captureSelectionRef();
    const word = splitEdges(selection).core;
    setSynonymWord(word);
    setSynonymOptions([]);
    setSynonymSeen([]);
    setSynonymOpen(true);
    await loadSynonyms([], word);
  }

  async function loadSynonyms(exclude: string[], word?: string) {
    if (!book || !token || !structure || !chapter) return;
    const target = word ?? synonymWord;
    if (!target) return;
    setSynonymLoading(true);
    try {
      const src: PipelineSource = { token, owner: book.owner, repo: book.repo, root: bookRoot(book), branch, settings, structure, chapter, paragraph: paragraph ?? undefined, accountScope: localWorkspaceScope() };
      const options = await synonymsFor(src, body, target, { count: 3, exclude, ghostwriterSlug: currentGhostwriter });
      setSynonymOptions(options);
      setSynonymSeen((prev) => [...prev, ...options]);
    } catch (err) {
      toast({ title: t("pipeline.failed"), description: String(err), variant: "destructive" });
    } finally {
      setSynonymLoading(false);
    }
  }

  function applySynonym(word: string) {
    if (selectionRef.current) {
      const { start, end } = selectionRef.current;
      const { lead, trail } = splitEdges(body.slice(start, end));
      setBody(body.slice(0, start) + lead + word + trail + body.slice(end));
    }
    setSynonymOpen(false);
  }

  const readonlyEntries = entries.filter((e) => READONLY_KEYS.has(e.key));
  proseHandlersRef.current = { improve: proseAssist.improve, synonym: (s) => void openSynonyms(s), merge: () => void runMerge() };
  const editableEntries = entries.filter(
    (e) => !READONLY_KEYS.has(e.key) && e.key !== "title" && e.key !== "ghostwriter",
  );
  const readerFrontmatter = (() => {
    const record: Record<string, unknown> = {};
    for (const entry of entries) record[entry.key] = Array.isArray(entry.value) ? entry.value : parseScalarMetaValue(entry.value);
    return stringify(record).trim();
  })();
  const readerMetadata = presentMetadata(
    Object.fromEntries(entries.map((entry) => [entry.key, Array.isArray(entry.value) ? entry.value : parseScalarMetaValue(entry.value)])),
    presentationSettings?.metadataVisibility.paragraph ?? [],
  );

  return (
    <div className="flex flex-col gap-5" data-copilot-page="chapter" data-copilot-view={JSON.stringify({ chapter: chapterId ?? "", paragraph: paragraphNum ?? "" })}>
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="-ml-2 min-w-0 max-w-[52vw] justify-start sm:max-w-none">
          <Link to={`/app/books/${bookId}/chapters/${chapterId}`}>
            <ArrowLeft className="mr-1 h-4 w-4" />
            <span className="truncate">{chapter.title}</span>
          </Link>
        </Button>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <Badge variant="outline" className="max-w-[42vw] truncate font-mono text-xs sm:max-w-none">
            {branch}
          </Badge>
          <AnnotationCountBadge variant="chip" to={chapterAnnotationsHref(bookId ?? "", chapterId ?? "", sceneSlugOfPath(paragraph.path))} count={annotationCounts(chapterId ?? "").byParagraph[sceneSlugOfPath(paragraph.path)] ?? 0} title={paragraph.title} />
          {isDirty && !saving && (
            <span className="hidden text-xs text-muted-foreground sm:inline">{t("common.unsaved")}</span>
          )}
          <Button size="sm" variant="outline" onClick={requestReaderMode} disabled={saving || loading}>
            {viewMode === "reader" ? <FileEdit className="mr-1 h-4 w-4" /> : <BookOpen className="mr-1 h-4 w-4" />}
            {viewMode === "reader" ? t("paragraph.edit") : t("paragraph.reader")}
          </Button>
          <Button className="hidden sm:inline-flex" size="sm" variant="outline" onClick={() => void runMerge()} disabled={merge.busy || saving || loading}>
            <Wand2 className="mr-1 h-4 w-4" />
            {t("merge.button")}
          </Button>
          {paragraph.draftPath && (
            <Button className="hidden sm:inline-flex" size="sm" variant="outline" data-generate-consolidated="" onClick={() => setGhostwriterOpen(true)} disabled={saving || loading}>
              <Wand2 className="mr-1 h-4 w-4" />
              {t("writing.drafts.generateScene")}
            </Button>
          )}
          <Button asChild className="hidden sm:inline-flex" size="sm" variant="outline">
            <Link to={auditActionHref}><ShieldAlert className="mr-1 h-4 w-4" />{t(paragraph.auditPath ? "audit.actions.open" : "audit.actions.run")}</Link>
          </Button>
          <Button className="hidden sm:inline-flex" size="sm" variant="outline" title={t("director.ask.action")} onClick={askDirector}>
            <Clapperboard className="mr-1 h-4 w-4" />
            {t("director.title")}
          </Button>
          <Button className="hidden sm:inline-flex" size="sm" variant="outline" onClick={() => void handleSwitchToDraft()} disabled={switchingDraft || saving}>
            {switchingDraft ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ArrowLeftRight className="mr-1 h-4 w-4" />}
            {t("paragraph.switchToDraft")}
          </Button>
          <Button
            className="hidden sm:inline-flex"
            size="sm"
            onClick={() => void handleSave()}
            disabled={viewMode !== "edit" || !isDirty || saving}
          >
            {saving ? (
              <Loader2 className="mr-1 h-4 w-4 animate-spin" />
            ) : (
              <Save className="mr-1 h-4 w-4" />
            )}
            {t("common.save")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="outline" className="h-9 w-9 shrink-0 sm:hidden [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" aria-label={t("assistant.quickActions")}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => void runMerge()} disabled={merge.busy || saving || loading}>
                <Wand2 className="mr-2 h-4 w-4" />
                {t("merge.button")}
              </DropdownMenuItem>
              {paragraph.draftPath && (
                <DropdownMenuItem onSelect={() => setGhostwriterOpen(true)} disabled={saving || loading}>
                  <Wand2 className="mr-2 h-4 w-4" />
                  {t("writing.drafts.generateScene")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem asChild>
                <Link to={auditActionHref}><ShieldAlert className="mr-2 h-4 w-4" />{t(paragraph.auditPath ? "audit.actions.open" : "audit.actions.run")}</Link>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={askDirector}>
                <Clapperboard className="mr-2 h-4 w-4" />
                {t("director.ask.action")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleSwitchToDraft()} disabled={switchingDraft || saving}>
                {switchingDraft ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowLeftRight className="mr-2 h-4 w-4" />}
                {t("paragraph.switchToDraft")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handleSave()} disabled={viewMode !== "edit" || !isDirty || saving}>
                {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                {t("common.save")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={requestReaderMode} disabled={saving || loading}>
                {viewMode === "reader" ? <FileEdit className="mr-2 h-4 w-4" /> : <BookOpen className="mr-2 h-4 w-4" />}
                {viewMode === "reader" ? t("paragraph.edit") : t("paragraph.reader")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {book && branch && (
        <LazyPartBoundary onError={() => undefined}>
          <Suspense fallback={null}><EditorInstructions book={book} branch={branch} chapter={chapter} paragraph={paragraph} label={`${chapter.title} — ${paragraph.title}`} /></Suspense>
        </LazyPartBoundary>
      )}

      {viewMode === "edit" && <div className="rounded-lg border bg-muted/30 px-4 py-3 space-y-2 text-sm">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          {t("common.metadata")}
        </p>

        {loading ? (
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : (
          <>
            {/* Read-only fields */}
            {readonlyEntries.map((e) => (
              <div key={e.key} className="flex items-start gap-3">
                <span className="mt-0.5 w-28 shrink-0 break-all font-mono text-xs text-muted-foreground flex items-center gap-1">
                  <Lock className="h-2.5 w-2.5" />
                  {e.key}
                </span>
                <span className="font-mono text-xs text-muted-foreground break-all">
                  {Array.isArray(e.value) ? e.value.join(", ") || "[]" : e.value}
                </span>
              </div>
            ))}

            {/* Title (editable) */}
            <div className="flex items-center gap-3">
              <span className="w-28 shrink-0 break-all font-mono text-xs font-medium">
                {t("paragraph.titleField")}
              </span>
              <Input
                value={titleValue}
                onChange={(ev) => setEntryValue("title", ev.target.value)}
                className="h-7 flex-1 text-sm font-medium"
              />
            </div>

            {/* Ghostwriter */}
            <GhostwriterField ghostwriters={structure?.ghostwriters ?? []} value={currentGhostwriter} onChange={setGhostwriter} />

            {/* Other editable fields */}
            {editableEntries.map((e) => (
              <div key={e.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="w-28 shrink-0 break-all font-mono text-xs">{e.key}</span>
                <Input
                  value={
                    Array.isArray(e.value) ? e.value.join(", ") : e.value
                  }
                  onChange={(ev) => {
                    const raw = ev.target.value;
                    const isArray = Array.isArray(e.value);
                    setEntryValue(
                      e.key,
                      isArray
                        ? raw.split(",").map((s) => s.trim()).filter(Boolean)
                        : raw,
                    );
                  }}
                  className="h-7 min-w-[8rem] flex-1 text-xs font-mono"
                />
                <button
                  onClick={() => removeEntry(e.key)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
                  aria-label={t("canon.removeAria", { key: e.key })}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}

            {/* Add field */}
            {showAddMeta ? (
              <div className="flex items-center gap-2 pt-1">
                <Input
                  autoFocus
                  placeholder={t("common.keyPlaceholder")}
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  className="h-7 w-28 text-xs font-mono"
                />
                <Input
                  placeholder={t("common.valuePlaceholder")}
                  value={newVal}
                  onChange={(e) => setNewVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") addEntry();
                    if (e.key === "Escape") { setShowAddMeta(false); setNewKey(""); setNewVal(""); }
                  }}
                  className="h-7 flex-1 text-xs font-mono"
                />
                <Button size="sm" className="h-7" onClick={addEntry} disabled={!newKey.trim()}>
                  {t("common.add")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7"
                  onClick={() => { setShowAddMeta(false); setNewKey(""); setNewVal(""); }}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            ) : (
              <button
                onClick={() => setShowAddMeta(true)}
                className="flex min-h-8 w-fit items-center gap-1 rounded text-xs text-muted-foreground transition-colors hover:text-foreground [@media(pointer:coarse)]:min-h-11"
              >
                <Plus className="h-3 w-3" />
                {t("common.addField")}
              </button>
            )}
          </>
        )}
      </div>}

      <FrozenChapterBar frozen={frozen} />

      {viewMode === "reader" ? (
        <article
          className="reader-prose rounded-2xl border border-layer bg-card px-6 py-8 shadow-sm sm:px-10 sm:py-12"
          style={{
            padding: `${settings.reader.pageMargin}px`,
            fontFamily: readerFontFamily(settings.reader.fontFamily),
            fontSize: `${settings.reader.fontSize}px`,
            lineHeight: settings.reader.lineHeight,
          }}
        >
          {settings.reader.showFrontmatter && readerFrontmatter && <pre className="mb-8 overflow-auto rounded-xl border bg-muted/30 p-4 text-xs leading-5">{readerFrontmatter}</pre>}
          {readerMetadata.length > 0 && <div className="mb-5 whitespace-pre-wrap text-sm leading-5 text-muted-foreground">{readerMetadata.map((entry) => entry.value).join("\n")}</div>}
          {readerLoading ? (
            <div className="flex min-h-[45vh] flex-col items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />{t("paragraph.loadingReader")}</div>
          ) : readerHtml ? (
            <div className="doc-prose reader-prose max-w-none" dangerouslySetInnerHTML={{ __html: readerHtml }} />
          ) : (
            <p className="min-h-[45vh] text-muted-foreground">{t("paragraph.empty")}</p>
          )}
        </article>
      ) : loading ? (
        <div className="space-y-2">
          {[...Array(6)].map((_, i) => (
            <Skeleton key={i} className="h-4" style={{ width: `${70 + (i % 3) * 10}%` }} />
          ))}
        </div>
      ) : (
        <AutoTextarea
          ref={bodyRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="min-h-[55vh] font-mono text-sm leading-7"
          placeholder={t("paragraph.writePlaceholder")}
          spellCheck={false}
          aria-label={t("paragraph.writePlaceholder")}
        />
      )}

      <FrozenChangeNotice frozen={frozen} />

      <p className="text-xs text-muted-foreground truncate">{paragraph.path}</p>

      {book && (
        <Suspense fallback={null}>
          <ProseDraftsCompare
            book={book}
            branch={branch}
            chapter={{ slug: chapter.slug, number: Number.parseInt(chapter.slug, 10) || undefined, title: chapter.title }}
            scene={sceneSlugOfPath(paragraph.path)}
            {...(structure?.language ? { language: structure.language } : {})}
            onChanged={() => { loadedTargetRef.current = null; refreshStructureAfterWrite(book, branch, () => void reload()); }}
          />
        </Suspense>
      )}

      {proseAssist.dialogs}

      <Dialog open={synonymOpen} onOpenChange={(next) => { if (!next) setSynonymOpen(false); }}>
        <DialogContent className="sm:max-w-md">
          <div className="space-y-3">
            <div>
              <p className="font-semibold">{t("ctx.synonym")}</p>
              <p className="text-xs text-muted-foreground">{t("ctx.synonymFor", { word: synonymWord })}</p>
            </div>
            {synonymLoading && synonymOptions.length === 0 ? (
              <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{t("pipeline.generating")}</div>
            ) : (
              <div className="flex flex-col gap-2">
                {synonymOptions.map((option) => (
                  <button key={option} type="button" onClick={() => applySynonym(option)} className="rounded-lg border px-3 py-2 text-left text-sm hover:bg-accent">
                    {option}
                  </button>
                ))}
                {synonymOptions.length === 0 && <p className="text-sm text-muted-foreground">{t("ctx.noSynonyms")}</p>}
              </div>
            )}
            <div className="flex justify-between gap-2">
              <Button variant="outline" size="sm" onClick={() => void loadSynonyms(synonymSeen)} disabled={synonymLoading}>{synonymLoading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}{t("ctx.moreSynonyms")}</Button>
              <Button variant="ghost" size="sm" onClick={() => setSynonymOpen(false)}>{t("common.cancel")}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={switchConfirmOpen} onOpenChange={setSwitchConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>{t("paragraph.switchToReaderTitle")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{t("paragraph.switchToReaderDescription")}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setSwitchConfirmOpen(false)}>{t("common.cancel")}</Button>
            <Button variant="outline" onClick={switchToReaderWithoutSaving}>{t("paragraph.discardAndReader")}</Button>
            <Button onClick={() => void switchToReaderAndSave()} disabled={saving}>{saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Save className="mr-1 h-4 w-4" />}{t("paragraph.saveAndReader")}</Button>
          </div>
        </DialogContent>
      </Dialog>
      {merge.dialog}
      {book && ghostwriterOpen && (
        <Suspense fallback={null}>
        <GhostwriterProposalDialog
          open={ghostwriterOpen}
          onOpenChange={setGhostwriterOpen}
          book={book}
          branch={branch}
          chapter={{ slug: chapter.slug, number: Number.parseInt(chapter.slug, 10) || undefined, title: chapter.title }}
          scenes={[{ slot: sceneSlugOfPath(paragraph.path), title: paragraph.title }]}
          source="draft"
          ghostwriters={structure?.ghostwriters ?? []}
          {...(structure?.language ? { language: structure.language } : {})}
          onChanged={() => { loadedTargetRef.current = null; refreshStructureAfterWrite(book, branch, () => void reload()); }}
        />
        </Suspense>
      )}
    </div>
  );
}
