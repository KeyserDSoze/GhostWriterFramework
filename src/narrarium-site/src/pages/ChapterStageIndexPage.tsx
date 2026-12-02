import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, FileEdit, FileText, Network, Wand2 } from "lucide-react";
import { listWritingUnits, patchMarkdownKeys, renderMarkdown, replaceMarkdownBody, type WritingChapter } from "narrarium-engine";
import "@/i18n/writing";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/use-toast";
import { useSettingsStore } from "@/store/settingsStore";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useBookStructure } from "@/hooks/useBookStructure";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { resolveWorkingCopyToken } from "@/types/settings";
import { isGitHubFileNotFoundError, loadFileContent, mutateTextFilesAtomically, readFileWithSha } from "@/github/githubClient";
import { parseDocument, stringify } from "yaml";
import { GeneratePreviewDialog } from "@/components/book/GeneratePreviewDialog";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { proseToScript, scriptToProse, stripFrontmatter, type PipelineSource } from "@/narrarium/pipeline";
import { commitCanonicalScriptMutation } from "@/narrarium/scriptLedger";
import { sha256Text } from "@/repository/safeRepositoryMutation";
import { localWorkspaceScope } from "@/account/deviceIdentity";

/** The Ghostwriter's request (it carries the AI client): loaded when the author opens it. */
const GhostwriterProposalDialog = lazy(() => import("@/components/writing/GhostwriterProposalDialog").then((module) => ({ default: module.GhostwriterProposalDialog })));

type Stage = "drafts" | "scripts";
type GenKind = "draft" | "script";

/**
 * The scenes of a chapter, stage by stage (its Scripts, or its working drafts): each with its Script, its draft and its final, and the requests that make one
 * from another. On the Drafts page «Generate the consolidated» asks the Ghostwriter for a proposal from the working draft (scene by scene, or for every drafted
 * scene of the chapter), compared before it is used; scenes and chapters that exist only as drafts are listed too (B23), so that they get their first text.
 */
export function ChapterStageIndexPage({ stage }: { stage: Stage }) {
  const { bookId, chapterId } = useParams<{ bookId: string; chapterId: string }>();
  const { t } = useTranslation();
  const { toast } = useToast();
  const { settings } = useSettingsStore();
  const { branch } = useWorkingBranch(bookId);
  const { book, structure, loading, error, reload } = useBookStructure(bookId);
  const token = book ? resolveWorkingCopyToken(book, settings) : "";
  const chapter = structure?.chapters.find((c) => c.slug === chapterId);

  const [genOpen, setGenOpen] = useState(false);
  const [genKind, setGenKind] = useState<GenKind>("draft");
  const [genText, setGenText] = useState("");
  const [genLoading, setGenLoading] = useState(false);
  const [genGw, setGenGw] = useState("");
  const [genPara, setGenPara] = useState<string>("");
  const [genFrontmatter, setGenFrontmatter] = useState<Record<string, unknown>>({});
  const genTargetHashRef = useRef<string | null>(null);
  const [unit, setUnit] = useState<WritingChapter | null>(null);
  const [writing, setWriting] = useState<{ scenes?: Array<{ slot: string; title: string }> } | null>(null);
  const [unitsVersion, setUnitsVersion] = useState(0);

  // The chapter as the Writing environment sees it: its scenes with their drafts, the draft-only ones included (they are not in the book's structure).
  useEffect(() => {
    if (!book || stage !== "drafts" || !chapterId) return;
    let active = true;
    listWritingUnits(createBrowserBookStore(book, branch))
      .then((units) => { if (active) setUnit(units.find((entry) => entry.slug === chapterId) ?? null); })
      .catch(() => { if (active) setUnit(null); });
    return () => {
      active = false;
    };
  }, [book, branch, chapterId, stage, structure, unitsVersion]);

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;
  if (loading && !structure) {
    return <div className="space-y-2">{[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12" />)}</div>;
  }
  const writingDialog = unit && writing !== null && (
    <Suspense fallback={null}>
    <GhostwriterProposalDialog
      open
      onOpenChange={(open) => { if (!open) setWriting(null); }}
      book={book}
      branch={branch}
      chapter={{ slug: unit.slug, number: unit.number, title: unit.title }}
      {...(writing.scenes ? { scenes: writing.scenes } : {})}
      source="draft"
      ghostwriters={structure?.ghostwriters ?? []}
      {...(structure?.language ? { language: structure.language } : {})}
      onChanged={() => { setUnitsVersion((value) => value + 1); void reload(); }}
    />
    </Suspense>
  );
  const draftOnlyScenes = (unit?.scenes ?? []).filter((scene) => !scene.final && scene.draft);
  const drafted = (unit?.scenes ?? []).filter((scene) => scene.draft);

  // A chapter written only as drafts: its scenes, each to give a first consolidated text.
  if (!chapter) {
    if (stage === "drafts" && unit?.draftOnly) {
      return (
        <div className="flex flex-col gap-4">
          <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
            <Link to={`/app/books/${bookId}`}><ArrowLeft className="mr-1 h-4 w-4" />{t("workspace.backToBook")}</Link>
          </Button>
          <div>
            <h1 className="font-serif text-2xl font-semibold">{unit.title}</h1>
            <p className="text-sm text-muted-foreground">{t("writing.drafts.draftOnlyChapter")}</p>
          </div>
          {drafted.length > 0 && (
            <Button type="button" className="w-fit" data-generate-chapter="" onClick={() => setWriting({})}><Wand2 className="mr-1.5 h-4 w-4" />{t("writing.drafts.generateChapter")}</Button>
          )}
          <div className="space-y-2">
            {unit.scenes.map((scene) => (
              <div key={scene.slot} data-writing-scene={scene.slot} className="rounded-xl border p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="font-mono">{scene.slot.slice(0, 3)}</Badge>
                  <span className="font-medium">{scene.title}</span>
                  <Badge variant="outline">{t("writing.drafts.draftOnly")}</Badge>
                </div>
                {scene.draft && <Button size="sm" variant="outline" className="h-auto min-h-8 gap-1 text-xs" onClick={() => setWriting({ scenes: [{ slot: scene.slot, title: scene.title }] })}><Wand2 className="h-3.5 w-3.5" />{t("writing.drafts.generateScene")}</Button>}
              </div>
            ))}
          </div>
          {writingDialog}
        </div>
      );
    }
    return <Alert variant="destructive"><AlertDescription>{t("workspace.notFound")} <Link to={`/app/books/${bookId}`} className="underline">{t("workspace.backToBook")}</Link></AlertDescription></Alert>;
  }

  const src = (paragraph?: typeof chapter.paragraphs[number]): PipelineSource => ({ token, owner: book.owner, repo: book.repo, branch, settings, structure: structure!, chapter, paragraph, accountScope: localWorkspaceScope() });

  function paraSlugOf(path: string) { return (path.split("/").pop() ?? "").replace(/\.md$/i, ""); }

  async function startGen(kind: GenKind, paraSlug: string) {
    // Open the preview empty; generation only starts when the user clicks Generate.
    const chapterRef = chapter!;
    const bookRef = book!;
    const targetPath = kind === "script" ? `scripts/${chapterRef.slug}/${paraSlug}.md` : `drafts/${chapterRef.slug}/${paraSlug}.md`;
    let targetRaw = "";
    try {
      targetRaw = (await readFileWithSha(token, bookRef.owner, bookRef.repo, branch, targetPath)).content;
      const hash = await sha256Text(targetRaw);
      genTargetHashRef.current = hash;
    } catch (error) {
      if (!isGitHubFileNotFoundError(error)) { toast({ title: t("workspace.loadFailed"), description: String(error), variant: "destructive" }); return; }
      genTargetHashRef.current = null;
    }
    const targetFrontmatter = frontmatterFromMarkdown(targetRaw);
    let selectedGhostwriter = typeof targetFrontmatter.ghostwriter === "string" ? targetFrontmatter.ghostwriter : "";
    if (!selectedGhostwriter && kind === "draft") {
      const paragraph = chapterRef.paragraphs.find((entry) => paraSlugOf(entry.path) === paraSlug);
      if (paragraph?.scriptPath) {
        const raw = await loadFileContent(token, bookRef.owner, bookRef.repo, paragraph.scriptPath, branch).catch(() => "");
        const scriptFrontmatter = frontmatterFromMarkdown(raw);
        selectedGhostwriter = typeof scriptFrontmatter.ghostwriter === "string" ? scriptFrontmatter.ghostwriter : "";
      }
    }
    setGenKind(kind); setGenPara(paraSlug); setGenGw(selectedGhostwriter); setGenFrontmatter(targetFrontmatter); setGenText(""); setGenOpen(true); setGenLoading(false);
  }

  async function runGen() {
    const kind = genKind;
    const paraSlug = genPara;
    const paraNumber = paraSlug.match(/^(\d{3})/)?.[1] ?? "";
    setGenLoading(true);
    try {
      const p = chapter!.paragraphs.find((x) => x.number === paraNumber || paraSlugOf(x.path) === paraSlug);
      if (!p) throw new Error("paragraph not found");
      const load = (path?: string) => path ? loadFileContent(token, book!.owner, book!.repo, path, branch).then(stripFrontmatter).catch(() => "") : Promise.resolve("");
      if (kind === "script") {
        const prose = (await load(p.draftPath)) || (await load(p.path));
        setGenText(await proseToScript(src(p), prose, genGw));
      } else {
        const script = await load(p.scriptPath);
        setGenText(await scriptToProse(src(p), script, genGw));
      }
    } catch (err) {
      toast({ title: t("pipeline.failed"), description: String(err), variant: "destructive" });
    } finally { setGenLoading(false); }
  }

  async function applyGen() {
    const p = chapter!.paragraphs.find((x) => paraSlugOf(x.path) === genPara);
    if (!p) return;
    const number = Number(genPara.match(/^(\d{3})/)?.[1] ?? "1");
    const titleText = p.title;
    try {
      if (genKind === "script") {
        const path = `scripts/${chapter!.slug}/${genPara}.md`;
        const fm: Record<string, unknown> = { ...genFrontmatter, type: "script", id: `script:${chapter!.slug}:${genPara}`, chapter: `chapter:${chapter!.slug}`, paragraph: `paragraph:${chapter!.slug}:${genPara}`, number, title: titleText };
        if (genGw) fm.ghostwriter = genGw;
        else delete fm.ghostwriter;
        const content = `---\n${stringify(fm).trim()}\n---\n\n${genText.trim()}\n`;
        const result = await commitCanonicalScriptMutation({ token, book: book!, branch, message: `Generate ${path}`, mutations: [{ path, content, expectedCurrentHash: genTargetHashRef.current }] });
        toast({ title: result.changed ? t("pipeline.created", { path }) : t("common.saved"), description: result.warningCount ? result.checks.filter((check) => check.severity === "warning").map((check) => check.message).join("\n") : undefined });
      } else {
        // The draft written from the Script: an existing working draft keeps every key it has and is archived first, in the same change.
        const path = `drafts/${chapter!.slug}/${genPara}.md`;
        let current: { content: string } | null = null;
        try {
          current = await readFileWithSha(token, book!.owner, book!.repo, branch, path);
        } catch (error) {
          if (!isGitHubFileNotFoundError(error)) throw error;
        }
        const mutations: Array<{ path: string; content: string; expectedCurrentHash: string | null }> = [];
        let content: string;
        if (current) {
          content = genGw ? patchMarkdownKeys(current.content, path, { ghostwriter: genGw }, genText) : replaceMarkdownBody(current.content, genText);
          mutations.push({ path: `history/drafts/${chapter!.slug}/${genPara}/${new Date().toISOString().replace(/[:.]/g, "-")}.md`, content: current.content, expectedCurrentHash: null });
        } else {
          content = renderMarkdown({ type: "paragraph-draft", id: `draft:paragraph:${chapter!.slug}:${genPara}`, paragraph: `paragraph:${chapter!.slug}:${genPara}`, chapter: `chapter:${chapter!.slug}`, number, title: titleText, canon: "draft", ...(genGw ? { ghostwriter: genGw } : {}) }, genText);
        }
        mutations.push({ path, content, expectedCurrentHash: genTargetHashRef.current });
        await mutateTextFilesAtomically(token, book!.owner, book!.repo, branch, mutations, `Generate ${path}`);
        toast({ title: t("pipeline.created", { path }) });
      }
      setGenOpen(false);
      setUnitsVersion((value) => value + 1);
      reload();
    } catch (err) {
      toast({ title: t("pipeline.failed"), description: String(err), variant: "destructive" });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit">
        <Link to={`/app/books/${bookId}/chapters/${chapterId}`}><ArrowLeft className="mr-1 h-4 w-4" />{chapter.title}</Link>
      </Button>
      <div>
        <h1 className="font-serif text-2xl font-semibold">{stage === "scripts" ? t("nav.scriptsIndex") : t("nav.draftsIndex")}</h1>
        <p className="text-sm text-muted-foreground">{stage === "scripts" ? t("stageIndex.scriptsIntro") : t("stageIndex.draftsIntro")}</p>
      </div>
      {stage === "drafts" && drafted.length > 0 && (
        <Button type="button" className="w-fit" data-generate-chapter="" onClick={() => setWriting({})}><Wand2 className="mr-1.5 h-4 w-4" />{t("writing.drafts.generateChapter")}</Button>
      )}

      <div className="space-y-2">
        {chapter.paragraphs.map((p) => {
          const slug = paraSlugOf(p.path);
          const base = `/app/books/${bookId}/chapters/${chapterId}/paragraphs/${p.number}`;
          return (
            <div key={p.number} data-writing-scene={slug} className="rounded-xl border p-3">
              <div className="mb-2 flex items-center gap-2">
                <Badge variant="outline" className="font-mono">{p.number}</Badge>
                <span className="font-medium">{p.title}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <StageLink active={!!p.scriptPath} href={`${base}/workspace/script`} icon={<Network className="h-3.5 w-3.5" />} label={t("chapter.script")} missing={t("stageIndex.noScript")} />
                <StageLink active={!!p.draftPath} href={`${base}/workspace/draft`} icon={<FileEdit className="h-3.5 w-3.5" />} label={t("chapter.draft")} missing={t("stageIndex.noDraft")} />
                <StageLink active href={base} icon={<FileText className="h-3.5 w-3.5" />} label={t("stageIndex.final")} missing="" />
                <span className="mx-1 h-4 w-px bg-border" />
                <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => void startGen("script", slug)}><Wand2 className="h-3.5 w-3.5" />{t("stageIndex.genScript")}</Button>
                <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => void startGen("draft", slug)}><Wand2 className="h-3.5 w-3.5" />{t("stageIndex.genDraft")}</Button>
                <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" data-generate-scene={slug} disabled={!p.draftPath} title={p.draftPath ? undefined : t("writing.drafts.noDraftScene")} onClick={() => setWriting({ scenes: [{ slot: slug, title: p.title }] })}><Wand2 className="h-3.5 w-3.5" />{t("writing.drafts.generateScene")}</Button>
              </div>
            </div>
          );
        })}
        {stage === "drafts" && draftOnlyScenes.map((scene) => (
          <div key={scene.slot} data-writing-scene={scene.slot} className="rounded-xl border border-dashed p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="font-mono">{scene.slot.slice(0, 3)}</Badge>
              <span className="font-medium">{scene.title}</span>
              <Badge variant="outline">{t("writing.drafts.draftOnly")}</Badge>
            </div>
            <Button size="sm" variant="outline" className="h-auto min-h-8 gap-1 text-xs" data-generate-scene={scene.slot} onClick={() => setWriting({ scenes: [{ slot: scene.slot, title: scene.title }] })}><Wand2 className="h-3.5 w-3.5" />{t("writing.drafts.generateScene")}</Button>
          </div>
        ))}
      </div>

      <GeneratePreviewDialog
        open={genOpen}
        title={genKind === "script" ? t("stageIndex.genScript") : t("pipeline.scriptToDraft")}
        description={genKind === "script" ? t("stageIndex.genScriptDesc") : t("pipeline.scriptToDraftDesc")}
        text={genText}
        loading={genLoading}
        ghostwriters={structure?.ghostwriters ?? []}
        ghostwriter={genGw}
        onGhostwriter={setGenGw}
        onRegenerate={() => void runGen()}
        onChange={setGenText}
        onConfirm={() => void applyGen()}
        onCancel={() => setGenOpen(false)}
      />
      {writingDialog}
    </div>
  );
}

function frontmatterFromMarkdown(raw: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!match) return {};
  const document = parseDocument(match[1]);
  if (document.errors.length) throw new Error(document.errors[0].message);
  return document.toJSON() as Record<string, unknown> | null ?? {};
}

function StageLink({ active, href, icon, label, missing }: { active: boolean; href: string; icon: React.ReactNode; label: string; missing: string }) {
  if (!active && missing) {
    return <span className="flex items-center gap-1 rounded-md border border-dashed px-2 py-1 text-xs text-muted-foreground">{icon}{missing}</span>;
  }
  return (
    <Button asChild size="sm" variant="outline" className="h-7 gap-1 text-xs">
      <Link to={href}>{icon}{label}</Link>
    </Button>
  );
}
