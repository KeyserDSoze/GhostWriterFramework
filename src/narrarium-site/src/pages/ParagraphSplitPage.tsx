import { useEffect, useMemo, useRef, useState } from "react";
import { inBook , bookRoot } from "@/repository/bookLocator";
import { useParams, Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeftRight, Loader2, Save, Columns2, Wand2 } from "lucide-react";
import { stringify } from "yaml";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AutoTextarea } from "@/components/ui/auto-textarea";
import { useToast } from "@/components/ui/use-toast";
import { useSettingsStore } from "@/store/settingsStore";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { resolveWorkingCopyToken } from "@/types/settings";
import { createFile, isGitHubFileNotFoundError, readFileWithSha, updateFile } from "@/github/githubClient";
import { repositoryErrorDescription } from "@/repository/repositoryError";
import { useRegisterProseEditor } from "@/components/editor/useRegisterProseEditor";
import { FrozenChangeNotice, FrozenChapterBar } from "@/components/frozen/FrozenChapter";
import { useFrozenChapter } from "@/components/frozen/useFrozenChapter";
import { useRegisterPageSave } from "@/store/saveStore";
import { useProseAssist } from "@/components/editor/useProseAssist";
import { useMergeDraftFinal } from "@/components/editor/useMergeDraftFinal";
import type { PipelineSource } from "@/narrarium/pipeline";
import { localWorkspaceScope } from "@/account/deviceIdentity";

/** Split a markdown file into its frontmatter block (kept verbatim) and the body. */
function splitDoc(raw: string): { frontmatter: string; body: string } {
  const match = raw.match(/^(---\r?\n[\s\S]*?\r?\n---\r?\n?)([\s\S]*)$/);
  if (match) return { frontmatter: match[1], body: match[2].replace(/^\s*\n/, "") };
  return { frontmatter: "", body: raw };
}

function joinDoc(frontmatter: string, body: string): string {
  if (!frontmatter) return `${body.trim()}\n`;
  return `${frontmatter.trimEnd()}\n\n${body.trim()}\n`;
}

function buildFrontmatter(fields: Record<string, unknown>): string {
  return `---\n${stringify(fields).trim()}\n---\n`;
}

function paragraphSlug(path: string): string {
  return (path.split("/").pop() ?? "").replace(/\.md$/i, "");
}

interface PaneState {
  loading: boolean;
  exists: boolean;
  frontmatter: string;
  body: string;
  savedBody: string;
  sha: string;
  saving: boolean;
}

const EMPTY_PANE: PaneState = { loading: true, exists: false, frontmatter: "", body: "", savedBody: "", sha: "", saving: false };

export function ParagraphSplitPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const { bookId, chapterId, paragraphNum } = useParams<{ bookId: string; chapterId: string; paragraphNum: string }>();
  const { book, structure, loading: structureLoading, error: structureError, reload } = useBookStructure(bookId);
  const { branch } = useWorkingBranch(bookId);

  const chapter = structure?.chapters.find((c) => c.slug === chapterId);
  const paragraph = chapter?.paragraphs.find((p) => p.number === paragraphNum);
  const token = book ? resolveWorkingCopyToken(book, settings) : "";

  const draftPath = useMemo(() => {
    if (!chapter || !paragraph) return "";
    return paragraph.draftPath ?? `drafts/${chapter.slug}/${paragraphSlug(paragraph.path)}.md`;
  }, [chapter, paragraph]);
  const finalPath = paragraph?.path ?? "";

  const [draft, setDraft] = useState<PaneState>(EMPTY_PANE);
  const [final, setFinal] = useState<PaneState>(EMPTY_PANE);
  // The chapter's freeze: read again when the final text of this scene is saved.
  const frozen = useFrozenChapter({ book, branch, chapter, version: final.sha });
  const loadedRef = useRef<string>("");

  const draftRef = useRef<HTMLTextAreaElement | null>(null);
  const finalRef = useRef<HTMLTextAreaElement | null>(null);

  const buildSource = (): PipelineSource | null => {
    if (!book || !structure || !chapter) return null;
    return { token, owner: book.owner, repo: book.repo, root: bookRoot(book), branch, settings, structure, chapter, paragraph, accountScope: localWorkspaceScope() };
  };

  const draftAssist = useProseAssist({ textareaRef: draftRef, getBody: () => draft.body, setBody: (v) => setDraft((s) => ({ ...s, body: v })), buildSource });
  const finalAssist = useProseAssist({ textareaRef: finalRef, getBody: () => final.body, setBody: (v) => setFinal((s) => ({ ...s, body: v })), buildSource });

  useRegisterProseEditor(draftRef, { improve: draftAssist.improve, synonym: draftAssist.synonym });
  useRegisterProseEditor(finalRef, { improve: finalAssist.improve, synonym: finalAssist.synonym });

  const merge = useMergeDraftFinal({
    buildSource,
    getDraftBody: () => draft.body,
    getFinalBody: () => final.body,
    getDraftFrontmatter: () => draft.frontmatter,
    getFinalFrontmatter: () => final.frontmatter,
    draftPath,
    finalPath,
    defaultDraftFrontmatter: () => defaultDraftFrontmatter(),
    defaultFinalFrontmatter: () => defaultFinalFrontmatter(),
    onApplied: (side, body) => {
      if (side === "draft") setDraft((s) => ({ ...s, body, savedBody: body }));
      else setFinal((s) => ({ ...s, body, savedBody: body }));
      void reload();
    },
  });

  // A missing file is an empty pane; any other failure is said, and the pane stops loading.
  const loadFailed = (error: unknown) => {
    if (!isGitHubFileNotFoundError(error)) toast({ title: t("common.loadFailed"), description: repositoryErrorDescription(error, t), variant: "destructive" });
  };

  // Load both files.
  useEffect(() => {
    if (!book || !token || !finalPath || !draftPath) return;
    const key = `${branch}:${draftPath}:${finalPath}`;
    if (loadedRef.current === key) return;
    loadedRef.current = key;
    setDraft({ ...EMPTY_PANE, loading: true });
    setFinal({ ...EMPTY_PANE, loading: true });
    const controller = new AbortController();
    let pending = 2;

    readFileWithSha(token, book.owner, book.repo, branch, inBook(book, finalPath), controller.signal)
      .then(({ content, sha }) => {
        const { frontmatter, body } = splitDoc(content);
        setFinal({ loading: false, exists: true, frontmatter, body, savedBody: body, sha, saving: false });
      })
      .catch((error) => { if (!controller.signal.aborted) { setFinal({ ...EMPTY_PANE, loading: false }); loadFailed(error); } })
      .finally(() => { pending -= 1; });

    readFileWithSha(token, book.owner, book.repo, branch, inBook(book, draftPath), controller.signal)
      .then(({ content, sha }) => {
        const { frontmatter, body } = splitDoc(content);
        setDraft({ loading: false, exists: true, frontmatter, body, savedBody: body, sha, saving: false });
      })
      .catch((error) => { if (!controller.signal.aborted) { setDraft({ ...EMPTY_PANE, loading: false, exists: false }); loadFailed(error); } })
      .finally(() => { pending -= 1; });
    // Reads cut short by a newer render are made again by it, instead of leaving both panes loading.
    return () => { controller.abort(); if (pending > 0 && loadedRef.current === key) loadedRef.current = ""; };
  }, [book, token, branch, draftPath, finalPath]);

  const draftDirty = draft.body !== draft.savedBody;
  const finalDirty = final.body !== final.savedBody;

  function defaultDraftFrontmatter() {
    if (!chapter || !paragraph || !finalPath) return "";
    const slug = paragraphSlug(finalPath);
    return buildFrontmatter({
      type: "paragraph-draft",
      id: `draft:paragraph:${chapter.slug}:${slug}`,
      paragraph: `paragraph:${chapter.slug}:${slug}`,
      chapter: `chapter:${chapter.slug}`,
      number: Number(paragraph.number),
      title: paragraph.title,
      canon: "draft",
    });
  }

  function defaultFinalFrontmatter() {
    if (!chapter || !paragraph || !finalPath) return "";
    const slug = paragraphSlug(finalPath);
    return buildFrontmatter({
      type: "paragraph",
      id: `paragraph:${chapter.slug}:${slug}`,
      chapter: `chapter:${chapter.slug}`,
      number: Number(paragraph.number),
      title: paragraph.title,
    });
  }

  async function saveDraft(showToast = true): Promise<boolean> {
    if (!book || !draftDirty) return true;
    const frontmatter = draft.frontmatter || defaultDraftFrontmatter();
    setDraft((s) => ({ ...s, saving: true }));
    try {
      const content = joinDoc(frontmatter, draft.body);
      const newSha = draft.exists
        ? await updateFile(token, book.owner, book.repo, branch, inBook(book, draftPath), draft.sha, content, `Update draft ${paragraphSlug(finalPath)}`)
        : await createFile(token, book.owner, book.repo, branch, inBook(book, draftPath), content, `Create draft ${paragraphSlug(finalPath)}`);
      setDraft((s) => ({ ...s, frontmatter, savedBody: s.body, exists: true, sha: newSha, saving: false }));
      if (showToast) toast({ title: t("common.saved") });
      if (!draft.exists) void reload();
      return true;
    } catch (err) {
      setDraft((s) => ({ ...s, saving: false }));
      toast({ title: t("common.saveFailed"), description: String(err), variant: "destructive" });
      return false;
    }
  }

  async function saveFinal(showToast = true): Promise<boolean> {
    if (!book || !finalDirty) return true;
    const frontmatter = final.frontmatter || defaultFinalFrontmatter();
    setFinal((s) => ({ ...s, saving: true }));
    try {
      const content = joinDoc(frontmatter, final.body);
      const newSha = final.exists
        ? await updateFile(token, book.owner, book.repo, branch, inBook(book, finalPath), final.sha, content, `Update paragraph ${paragraphSlug(finalPath)}`)
        : await createFile(token, book.owner, book.repo, branch, inBook(book, finalPath), content, `Create paragraph ${paragraphSlug(finalPath)}`);
      setFinal((s) => ({ ...s, frontmatter, savedBody: s.body, exists: true, sha: newSha, saving: false }));
      if (showToast) toast({ title: t("common.saved") });
      if (!final.exists) void reload();
      return true;
    } catch (err) {
      setFinal((s) => ({ ...s, saving: false }));
      toast({ title: t("common.saveFailed"), description: String(err), variant: "destructive" });
      return false;
    }
  }

  async function saveAll(): Promise<boolean> {
    if (!draftDirty && !finalDirty) return true;
    const draftOk = await saveDraft(false);
    const finalOk = await saveFinal(false);
    if (draftOk && finalOk) toast({ title: t("common.saved") });
    return draftOk && finalOk;
  }

  function swapDraftFinal() {
    if (draft.loading || final.loading || draft.saving || final.saving) return;
    const nextDraftBody = final.body;
    const nextFinalBody = draft.body;
    setDraft((s) => ({ ...s, body: nextDraftBody }));
    setFinal((s) => ({ ...s, body: nextFinalBody }));
    toast({ title: t("paragraph.switchPending") });
  }

  // Ctrl+S saves whichever sides are dirty.
  useRegisterPageSave({
    dirty: draftDirty || finalDirty,
    enabled: Boolean(book && token),
    onSave: () => saveAll(),
  });

  if (structureLoading && !structure) {
    return <div className="space-y-2"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  }
  if (structureError && !structure) return <BookStructureErrorAlert error={structureError} reload={reload} />;
  if (!book || !paragraph || !chapter) {
    return <Alert variant="destructive"><AlertDescription>{t("workspace.notFound")} <Link to={`/app/books/${bookId}`} className="underline">{t("workspace.backToBook")}</Link></AlertDescription></Alert>;
  }

  const backBase = `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${paragraph.number}`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 font-serif text-xl font-semibold">
          <Columns2 className="h-5 w-5" />{t("paragraph.splitTitle", { title: paragraph.title })}
        </h1>
        <div className="flex items-center gap-3">
          <Button size="sm" variant="outline" onClick={() => void merge.run()} disabled={merge.busy || draft.loading || final.loading}>
            <Wand2 className="mr-1.5 h-4 w-4" />{t("merge.button")}
          </Button>
          <Link to={backBase} className="text-sm text-muted-foreground underline">{t("paragraph.backToFinal")}</Link>
        </div>
      </div>

      <FrozenChapterBar frozen={frozen} />

      {/* Desktop-only split. Panes flow with the page (no inner scroll) and grow with content. */}
      <div className="hidden grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-start gap-2 lg:grid">
        <Pane
          title={t("chapter.draft")}
          loading={draft.loading}
          body={draft.body}
          onChange={(v) => setDraft((s) => ({ ...s, body: v }))}
          dirty={draftDirty}
          saving={draft.saving}
          onSave={() => void saveDraft()}
          textareaRef={draftRef}
          placeholder={t("workspace.writeBodyPlaceholder")}
          createHint={!draft.exists ? t("paragraph.draftMissingHint") : undefined}
        />
        <div className="relative self-stretch">
          <div className="sticky top-1/2 z-30 flex -translate-y-1/2 justify-center">
            <Button
              type="button"
              size="icon"
              variant="outline"
              className="h-7 w-7 rounded-full border-dashed bg-background/95 shadow-sm"
              onClick={swapDraftFinal}
              disabled={draft.loading || final.loading || draft.saving || final.saving}
              title={t("paragraph.swapDraftFinal")}
              aria-label={t("paragraph.swapDraftFinal")}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        <Pane
          title={t("stageIndex.final")}
          loading={final.loading}
          body={final.body}
          onChange={(v) => setFinal((s) => ({ ...s, body: v }))}
          dirty={finalDirty}
          saving={final.saving}
          onSave={() => void saveFinal()}
          textareaRef={finalRef}
          placeholder={t("paragraph.writePlaceholder")}
        />
      </div>

      <div className="grid gap-3 lg:hidden">
        <Pane title={t("chapter.draft")} loading={draft.loading} body={draft.body} onChange={(v) => setDraft((s) => ({ ...s, body: v }))} dirty={draftDirty} saving={draft.saving} onSave={() => void saveDraft()} textareaRef={draftRef} placeholder={t("workspace.writeBodyPlaceholder")} createHint={!draft.exists ? t("paragraph.draftMissingHint") : undefined} />
        <Button type="button" variant="outline" onClick={swapDraftFinal} disabled={draft.loading || final.loading || draft.saving || final.saving}><ArrowLeftRight className="mr-2 h-4 w-4" />{t("paragraph.swapDraftFinal")}</Button>
        <Pane title={t("stageIndex.final")} loading={final.loading} body={final.body} onChange={(v) => setFinal((s) => ({ ...s, body: v }))} dirty={finalDirty} saving={final.saving} onSave={() => void saveFinal()} textareaRef={finalRef} placeholder={t("paragraph.writePlaceholder")} />
      </div>

      <FrozenChangeNotice frozen={frozen} />

      {draftAssist.dialogs}
      {finalAssist.dialogs}
      {merge.dialog}
    </div>
  );
}

function Pane(props: {
  title: string;
  loading: boolean;
  body: string;
  onChange: (value: string) => void;
  dirty: boolean;
  saving: boolean;
  onSave: () => void;
  textareaRef: React.RefObject<HTMLTextAreaElement>;
  placeholder: string;
  createHint?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="isolate flex flex-col rounded-xl border bg-card">
      <div className="sticky top-0 z-30 flex items-center justify-between rounded-t-xl border-b bg-card px-3 py-2 shadow-sm">
        <span className="text-sm font-semibold">{props.title}{props.dirty ? " •" : ""}</span>
        <Button size="sm" variant="outline" onClick={props.onSave} disabled={!props.dirty || props.saving}>
          {props.saving ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1 h-3.5 w-3.5" />}
          {t("common.save")}
        </Button>
      </div>
      <div className="relative z-0 p-3">
        {props.loading ? (
          <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : (
          <>
            {props.createHint && <p className="mb-2 text-xs text-muted-foreground">{props.createHint}</p>}
            <AutoTextarea
              ref={props.textareaRef}
              value={props.body}
              onChange={(e) => props.onChange(e.target.value)}
              className="resize-none border-0 p-0 font-mono text-sm leading-7 focus-visible:ring-0 focus-visible:ring-offset-0"
              placeholder={props.placeholder}
              spellCheck={false}
              aria-label={props.title}
            />
          </>
        )}
      </div>
    </div>
  );
}
