import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, ChevronDown, ChevronRight, Clapperboard, ExternalLink, FileText, Hourglass, ListTree, Loader2, MoreHorizontal, PenLine, Play, RotateCcw, Save, Users, Wand2, X } from "lucide-react";
import { designEntryUnit } from "narrarium-engine";
import { splitScriptFile } from "narrarium/script";
import type { ScriptingChapterView, ScriptingSceneView } from "narrarium-engine/script";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { UnitFlagChips, UnitPhaseChip } from "@/components/environment/UnitPhaseChip";
import { UnitInstructionsPanel } from "@/components/environment/UnitInstructionsPanel";
import { ConsolidationOutcomes, consolidationOutcomeRows, type ConsolidationOutcomeRow } from "@/components/environment/ConsolidationOutcomes";
import { GenerateScriptsDialog, type GenerateScriptsAsk } from "@/components/script/GenerateScriptsDialog";
import { ScriptCompare } from "@/components/script/ScriptCompare";
import { ScriptEditor } from "@/components/script/ScriptEditor";
import { ScriptEvaluations, evaluationRunning } from "@/components/script/ScriptEvaluations";
import { SceneVoteChip, ScriptScoreBadge } from "@/components/script/ScriptScoreBadge";
import { useScriptBlockActions } from "@/components/script/useScriptBlockActions";
import { useScriptDocument } from "@/components/script/useScriptDocument";
import { studioChapterHref } from "@/autopilot/editorialRound";
import { approvedAsItIs, waitingSynopsisDrafts } from "@/environment/designReadiness";
import { designHref, scriptingHref, writingHref } from "@/environment/routes";
import { useBookUnits } from "@/environment/useBookUnits";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { browserOutlineSource } from "@/outline/outlineSource";
import { askAboutScripts, consolidateScripting, generateSceneScriptsHere, loadChapterView, readSceneScript, saveSceneScript, startScriptingRun, type ScriptingHost } from "@/narrarium/scripting";
import { buildParagraphScriptArtifact } from "@/narrarium/workspace";
import type { BookStructure } from "@/types/book";
import { cn } from "@/lib/utils";
import "@/i18n/environments";
import "@/i18n/scripting";
import "@/i18n/squadRound";

/** The squad round (the explainer, the squads and the estimate): loaded when the author opens it. */
const SquadRoundDialog = lazy(() => import("@/components/squads/SquadRoundDialog"));

/**
 * The Scripting area of one chapter (mandate 2 §6.1, B08): the whole chapter on one page — its entry of the Synopsis (consolidated or not), its goal and
 * obligations, every scene in order and well apart with its Script (shown, or edited here; the scene's own page is a link away, the same file), the state of
 * each Script and of the chapter's in Scripting, what depends on them, the proposals and the evaluations — with the actions of the chapter and of each
 * scene. Every rule is the engine's (`@/narrarium/scripting`); nothing here writes prose.
 */

type Feedback = { tone: "ok" | "error"; text: string } | null;

/** The height of a control on a touch screen. */
const COARSE = "[@media(pointer:coarse)]:min-h-11";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The arrows, Home and End move the focus among the actions of a toolbar (as in the comparison's action bar); Tab leaves it. */
function moveToolbarFocus(event: KeyboardEvent<HTMLDivElement>): void {
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]")];
  if (!items.length) return;
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : event.key === "ArrowRight" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
  event.preventDefault();
  items[next]?.focus();
}

function SceneEditor({ host, view, scene, structure, bookId, onSaved, onClose, onAsked }: { host: ScriptingHost; view: ScriptingChapterView; scene: ScriptingSceneView; structure: BookStructure | undefined; bookId: string; onSaved(): void; onClose(): void; onAsked(): void }) {
  const { t } = useTranslation();
  const [file, setFile] = useState<{ prefix: string | null; hash: string | null; body: string } | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const editor = useScriptDocument(file?.body ?? "");
  const loaded = useRef(false);
  useEffect(() => {
    let active = true;
    void readSceneScript(host, scene.scriptPath).then((read) => {
      if (!active) return;
      const split = read ? splitScriptFile(read.content) : null;
      setFile({ prefix: split ? split.prefix : null, hash: read?.hash ?? null, body: split ? split.body : "" });
    });
    return () => {
      active = false;
    };
  }, [host, scene.scriptPath]);
  useEffect(() => {
    if (!file || loaded.current) return;
    loaded.current = true;
    editor.reset(file.body);
  }, [file, editor]);
  const blocks = useScriptBlockActions({ host, editor, chapter: { number: view.chapter.number, slug: view.chapter.slug, title: view.chapter.title }, scene: { slot: scene.slot, number: scene.number, title: scene.title }, onAsked });
  if (!file) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("scripting.page.loading")}</p>;
  const save = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      // An existing Script keeps its frontmatter byte for byte; a new one gets the canonical frontmatter with the scene's stable ids.
      const content = file.prefix !== null
        ? `${file.prefix}${editor.text}`
        : buildParagraphScriptArtifact({ chapterSlug: view.chapter.slug, number: scene.number, title: scene.title, paragraphSlug: scene.slot, body: editor.text, ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}), ...(view.chapter.uid ? { chapterUid: view.chapter.uid } : {}) }).content;
      await saveSceneScript(host, { path: scene.scriptPath, content, expectedHash: file.hash });
      const read = await readSceneScript(host, scene.scriptPath);
      if (read) setFile({ prefix: splitScriptFile(read.content).prefix, hash: read.hash, body: splitScriptFile(read.content).body });
      setFeedback({ tone: "ok", text: t("scripting.scene.saved") });
      onSaved();
    } catch (error) {
      setFeedback({ tone: "error", text: t("scripting.scene.saveFailed", { reason: errorText(error) }) });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="min-w-0 space-y-2" aria-label={t("scripting.scene.editor", { number: scene.number })} role="group" data-scene-editor={scene.slot}>
      <ScriptEditor editor={editor} structure={structure} bookId={bookId} readOnly={saving} blockActions={blocks.actions} />
      {blocks.dialogs}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void save()} disabled={saving} data-scene-save={scene.slot}>{saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}{saving ? t("scripting.scene.saving") : t("scripting.scene.save")}</Button>
        <Button size="sm" variant="outline" onClick={onClose} disabled={saving}><X className="h-4 w-4" aria-hidden="true" />{t("scripting.scene.close")}</Button>
      {feedback && <p role={feedback.tone === "error" ? "alert" : "status"} className={cn("text-sm", feedback.tone === "error" ? "text-destructive" : "text-emerald-800 dark:text-emerald-300")}>{feedback.text}</p>}
      </div>
    </div>
  );
}

function SceneCard({ host, view, scene, open, editing, structure, bookId, busy, onToggle, onEdit, onCloseEditor, onChanged, onGenerate, onAsk, onConsolidate }: {
  host: ScriptingHost;
  view: ScriptingChapterView;
  scene: ScriptingSceneView;
  open: boolean;
  editing: boolean;
  structure: BookStructure | undefined;
  bookId: string;
  busy: boolean;
  onToggle(): void;
  onEdit(): void;
  onCloseEditor(): void;
  onChanged(): void;
  onGenerate(): void;
  onAsk(who: "readers" | "director"): void;
  onConsolidate(reopen: boolean): void;
}) {
  const { t } = useTranslation();
  const headingId = `scripting-scene-${scene.slot}-title`;
  const title = scene.title || t("scripting.scene.untitled");
  const problems = scene.problems.errors + scene.problems.warnings;
  const consolidated = scene.state.phase === "consolidated";
  const paragraphNumber = scene.slot.slice(0, 3);
  return (
    <section id={`scripting-scene-${scene.slot}`} aria-labelledby={headingId} data-scripting-scene={scene.slot} tabIndex={-1} className="min-w-0 scroll-mt-20 space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex flex-wrap items-start gap-2">
        <h3 id={headingId} className="min-w-0 flex-1 font-serif text-lg font-semibold leading-tight">{t("scripting.scene.heading", { number: scene.number, title })}</h3>
        <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={`scripting-scene-${scene.slot}-body`} onClick={onToggle} data-scene-toggle={scene.slot}>
          {open ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
          {open ? t("scripting.scene.hide") : t("scripting.scene.show")}
        </Button>
      </div>
      <ul aria-label={t("scripting.scene.stateLabel", { number: scene.number })} className="flex flex-wrap gap-1.5">
        <UnitPhaseChip level="scripting" phase={scene.state.phase} />
        <UnitFlagChips flags={scene.state.flags} />
        <SceneVoteChip vote={scene.score} {...(view.score?.readers?.target !== undefined ? { target: view.score.readers.target } : {})} />
        {!scene.script && scene.planned && <li className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs">{scene.planned.goal ? t("scripting.scene.plannedGoal", { goal: scene.planned.goal }) : t("scripting.scene.planned")}</li>}
        {problems > 0 && <li data-scene-problems={problems} className="inline-flex items-center rounded-full border border-amber-500/50 px-2.5 py-0.5 text-xs text-amber-900 dark:text-amber-200">{t("scripting.scene.problems", { count: problems })}</li>}
        <li data-scene-prose={scene.prose} className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs", scene.prose === "stale" && "border-orange-500/50 text-orange-900 dark:text-orange-200")}><PenLine className="h-3.5 w-3.5" aria-hidden="true" />{t(`scripting.scene.prose.${scene.prose}`)}</li>
        {scene.madeFromChanged.length > 0 && <li data-scene-made-from="changed" className="inline-flex items-center rounded-full border border-amber-500/50 px-2.5 py-0.5 text-xs text-amber-900 dark:text-amber-200">{t("scripting.scene.madeFromChanged")}</li>}
      </ul>
      <div id={`scripting-scene-${scene.slot}-body`} hidden={!open} className="min-w-0 space-y-2">
        {editing ? (
          <SceneEditor host={host} view={view} scene={scene} structure={structure} bookId={bookId} onSaved={onChanged} onClose={onCloseEditor} onAsked={onChanged} />
        ) : scene.script ? (
          <pre data-scene-script={scene.slot} className="max-h-[28rem] min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 font-mono text-xs">{scene.script.body.trim()}</pre>
        ) : (
          <p className="text-sm text-muted-foreground">{t("scripting.scene.noScript")}</p>
        )}
      </div>
      {/* What is done most with a scene's Script stays in sight; its page, and asking the readers or the Director, are in «More». */}
      <div role="toolbar" aria-label={t("scripting.scene.actions", { number: scene.number })} aria-orientation="horizontal" onKeyDown={moveToolbarFocus} className="flex flex-wrap gap-2">
        {!editing && <Button size="sm" variant="outline" className={COARSE} onClick={onEdit} data-scene-edit={scene.slot}><PenLine className="h-4 w-4" aria-hidden="true" />{t("scripting.scene.editHere")}</Button>}
        <Button size="sm" variant="outline" className={COARSE} disabled={busy} onClick={onGenerate} data-scene-generate={scene.slot}><Wand2 className="h-4 w-4" aria-hidden="true" />{scene.script ? t("scripting.scene.regenerate") : t("scripting.scene.generate")}</Button>
        {scene.script && (consolidated
          ? <Button size="sm" variant="outline" className={COARSE} disabled={busy} aria-label={t("scripting.scene.reopenFor", { number: scene.number })} onClick={() => onConsolidate(true)} data-scene-reopen={scene.slot}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("scripting.scene.reopen")}</Button>
          : <Button size="sm" variant="outline" className={COARSE} disabled={busy || !scene.state.ref} aria-label={t("scripting.scene.approveFor", { number: scene.number })} onClick={() => onConsolidate(false)} data-scene-consolidate={scene.slot}><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t("scripting.scene.approve")}</Button>)}
        {(scene.script || (scene.prosePath && view.chapter.written)) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" className={COARSE} disabled={busy} aria-label={t("scripting.scene.more", { number: scene.number })} data-scene-more={scene.slot}><MoreHorizontal className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.moreLabel")}</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {scene.prosePath && view.chapter.written && (
                <DropdownMenuItem asChild className={cn("gap-2", COARSE)}>
                  <Link to={`/app/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(view.chapter.slug)}/paragraphs/${paragraphNumber}/workspace/script`}><ExternalLink className="h-4 w-4" aria-hidden="true" />{t("scripting.scene.openWorkspace")}</Link>
                </DropdownMenuItem>
              )}
              {scene.script && <DropdownMenuItem className={cn("gap-2", COARSE)} onSelect={() => onAsk("readers")} data-scene-ask-readers={scene.slot}><Users className="h-4 w-4" aria-hidden="true" />{t("scripting.scene.askReaders")}</DropdownMenuItem>}
              {scene.script && <DropdownMenuItem className={cn("gap-2", COARSE)} onSelect={() => onAsk("director")} data-scene-ask-director={scene.slot}><Clapperboard className="h-4 w-4" aria-hidden="true" />{t("scripting.scene.askDirector")}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </section>
  );
}

function designLines(design: unknown): Array<[string, string]> {
  if (!design || typeof design !== "object" || Array.isArray(design)) return [];
  return Object.entries(design as Record<string, unknown>).filter(([, value]) => value !== undefined && value !== null && value !== "").map(([key, value]) => [key.replace(/[_-]+/g, " "), typeof value === "string" ? value : Array.isArray(value) && value.every((item) => typeof item === "string") ? value.join("; ") : JSON.stringify(value)]);
}

export function ScriptingChapterPage() {
  const { bookId = "", chapterId = "" } = useParams<{ bookId: string; chapterId: string }>();
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const { book, structure, error, reload: reloadStructure, loading: structureLoading } = useBookStructure(bookId);
  const { branch, ready } = useWorkingBranch(bookId);
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}` : "";
  const bookRef = useRef(book);
  bookRef.current = book;
  const language = structure?.language ?? i18n.language;
  const host = useMemo<ScriptingHost | null>(() => (bookKey && ready && bookRef.current ? { book: bookRef.current, branch, language } : null), [bookKey, branch, ready, language]);
  const source = useMemo(() => (bookKey && ready && structure && bookRef.current ? browserOutlineSource(bookRef.current, branch) : null), [bookKey, branch, ready, structure]);
  const [version, setVersion] = useState(0);
  const units = useBookUnits(source, { drafts: true, refreshKey: version });
  const [view, setView] = useState<ScriptingChapterView | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const [synopsisOpen, setSynopsisOpen] = useState(false);
  const [generate, setGenerate] = useState<{ scene?: { slot: string; title: string } } | null>(null);
  const [squadOpen, setSquadOpen] = useState(false);
  const [squadStarted, setSquadStarted] = useState<"started" | "added" | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  // What approving the chapter's Synopsis entry did (in Design), said in the entry's section and focused there.
  const [entryOutcome, setEntryOutcome] = useState<ConsolidationOutcomeRow[] | null>(null);
  const entryOutcomeRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (entryOutcome) entryOutcomeRef.current?.focus();
  }, [entryOutcome]);
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!host || !chapterId) return;
    let active = true;
    // The address names the chapter by its folder or, for a chapter not written yet, by its number (`scriptingChapterHref`).
    loadChapterView(host, /^\d+$/.test(chapterId) ? { number: Number(chapterId) } : { slug: chapterId })
      .then((next) => {
        if (!active) return;
        setView(next);
        setFailed(false);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [host, chapterId, version]);

  // While an evaluation or a run of these Scripts is being carried out, the page reads them again from time to time (their answers are in the book).
  const running = view?.evaluations.some(evaluationRunning) ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(refresh, 4000);
    return () => window.clearInterval(timer);
  }, [running, refresh]);

  // A scene asked by the address (`#scripting-scene-<slot>`) is brought into view and opened once the chapter is read.
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const slot = /^#scripting-scene-(.+)$/.exec(location.hash)?.[1];
    if (!slot || !view || shown.current === slot) return;
    shown.current = slot;
    setOpen((previous) => new Set([...previous, slot]));
    requestAnimationFrame(() => document.getElementById(`scripting-scene-${slot}`)?.scrollIntoView?.({ block: "start" }));
  }, [location.hash, view]);

  // A run asked by the address (`?run=<runId>`, the link of the Studio's runs): its proposal of these Scripts is compared and brought into view.
  const askedRun = new URLSearchParams(location.search).get("run");
  const shownRun = useRef<string | null>(null);
  const [runWithout, setRunWithout] = useState<string | null>(null);
  useEffect(() => {
    if (!askedRun || !view || shownRun.current === askedRun) return;
    shownRun.current = askedRun;
    const made = view.candidates.find(({ candidate }) => candidate.run === askedRun);
    if (!made) {
      setRunWithout(askedRun);
      return;
    }
    setComparing(made.candidate.id);
    requestAnimationFrame(() => document.getElementById(`script-proposal-${made.candidate.id}`)?.scrollIntoView?.({ block: "start" }));
  }, [askedRun, view]);

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reloadStructure} />;
  if (!book) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;
  if (failed) return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3"><span>{t("scripting.page.loadFailed")}</span><Button size="sm" variant="outline" onClick={refresh}>{t("scripting.page.retry")}</Button></AlertDescription></Alert>;
  if (view === undefined || (structureLoading && !structure)) return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("scripting.page.loading")}</p>;
  if (view === null || !host) return <Alert variant="destructive"><AlertDescription>{t("scripting.page.notFound")} <Link to={scriptingHref(bookId)} className="underline">{t("scripting.page.back")}</Link></AlertDescription></Alert>;

  const chapterTitle = view.chapter.title.trim() || t("scripting.page.untitled");
  const chapterConsolidated = view.state.phase === "consolidated";
  const hasScripts = view.scenes.some((scene) => scene.script);
  // The Scripts are generated from the entry as it is now: unless it is approved as it is, the dialog says so.
  const notConsolidated = !(view.design && approvedAsItIs(view.design));
  const say = (tone: "ok" | "error", text: string) => setFeedback({ tone, text });
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setFeedback(null);
    try {
      await work();
    } catch (failure) {
      say("error", t("scripting.outcome.failed", { reason: errorText(failure) }));
    } finally {
      setBusy(false);
    }
  };
  const consolidate = (refs: string[], reopen: boolean) => run(async () => {
    const outcomes = await consolidateScripting(host, { slug: view.chapter.slug, refs, reopen });
    const done = outcomes.filter((outcome) => outcome.outcome !== "skipped");
    if (done.length) say("ok", t(reopen ? "scripting.outcome.reopened" : "scripting.outcome.consolidated"));
    else say("error", t("scripting.outcome.skipped", { reason: outcomes.map((outcome) => outcome.detail ?? outcome.reason ?? "").filter(Boolean).join("; ") || "—" }));
    refresh();
  });
  const ask = (who: "readers" | "director", scene?: ScriptingSceneView) => run(async () => {
    const started = await askAboutScripts(host, { chapter: view.chapter.number, title: chapterTitle, ...(scene ? { scene: { slot: scene.slot, chapterSlug: view.chapter.slug, title: scene.title } } : {}), who });
    if (started.problems.length) throw new Error(started.problems.join("; "));
    if (started.error) say("error", t("scripting.outcome.refused", { reason: "detail" in started.error ? started.error.detail : started.error.kind }));
    else say("ok", t("scripting.outcome.askStarted"));
    refresh();
  });
  const onGenerate = (askInput: GenerateScriptsAsk) => run(async () => {
    const result = await generateSceneScriptsHere(host, { chapters: [view.chapter.number], mode: askInput.mode, ...(askInput.scene ? { scenes: [askInput.scene] } : {}), ...(askInput.prompt ? { prompt: askInput.prompt } : {}) });
    const outcome = result.chapters[0];
    setGenerate(null);
    if (outcome?.status === "proposed" && outcome.candidateId) {
      say("ok", t("scripting.generate.done"));
      setComparing(outcome.candidateId);
    } else if (outcome?.status === "skipped") say("error", t("scripting.generate.skipped", { reason: outcome.reason ?? "" }));
    else say("error", t("scripting.generate.failed", { reason: outcome?.reason ?? "" }));
    refresh();
  });
  // The chapter's Synopsis entry, approved here in Design (consolidated: the base of its Scripts and prose), unless a draft of it waits for a choice.
  const entry = view.chapter.entry;
  const entryUnit = entry ? designEntryUnit(entry) : null;
  const entryApproved = !notConsolidated;
  const entryDrafts = entry ? waitingSynopsisDrafts(units.synopsisCandidates, [entry]).get(entry.number) ?? 0 : 0;
  const entryAgain = Boolean(view.design && (view.design.phase === "consolidated" || view.design.flags.reopened));
  const approveEntry = () => run(async () => {
    if (!entry || !entryUnit) return;
    const outcomes = await units.consolidate("design", [entryUnit], entryDrafts ? new Map([[entryUnit.ref, t("environments.approval.heldDrafts")]]) : undefined);
    setEntryOutcome(consolidationOutcomeRows(outcomes, new Map([[entryUnit.ref, { number: entry.number, title: entry.title }]]), t("scripting.page.untitled")));
    refresh();
  });
  const toggleAll = () => setOpen(open.size === view.scenes.length ? new Set() : new Set(view.scenes.map((scene) => scene.slot)));
  const instructionsUid = /^chapter:(ch-[0-9a-z]+)$/.exec(view.ref)?.[1];

  return (
    <div className="flex min-w-0 flex-col gap-5" data-scripting-chapter={view.chapter.slug}>
      <Link to={scriptingHref(bookId, { number: view.chapter.number })} className="w-fit text-sm text-muted-foreground underline-offset-4 hover:underline">{t("scripting.page.back")}</Link>
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><FileText className="h-6 w-6 text-primary" aria-hidden="true" />{t("scripting.page.title", { number: view.chapter.number, title: chapterTitle })}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("scripting.page.intro")}</p>
        {!view.chapter.written && <p className="text-sm text-muted-foreground">{t("scripting.page.planned", { folder: `scripts/${view.chapter.slug}/` })}</p>}
        <ul aria-label={t("scripting.state.chapter")} className="flex flex-wrap gap-1.5">
          {view.design ? <UnitPhaseChip level="design" phase={view.design.phase} prefix={t("environments.level.design")} /> : null}
          <UnitPhaseChip level="scripting" phase={view.state.phase} prefix={t("environments.level.scripting")} />
          <UnitFlagChips flags={view.state.flags} />
        </ul>
        {hasScripts && <ScriptScoreBadge score={view.score} />}
        {view.state.flags.stale.length > 0 && <p className="text-sm text-amber-900 dark:text-amber-200" data-scripting-stale="">{t("scripting.state.stale")}</p>}
        {view.madeFromChanged.length > 0 && <p className="text-sm text-amber-900 dark:text-amber-200" data-scripting-made-from="changed">{t("scripting.state.madeFromChanged")}</p>}
      </header>

      <div role="toolbar" aria-label={t("scripting.actions.label")} aria-orientation="horizontal" onKeyDown={moveToolbarFocus} className="flex flex-wrap gap-2" data-scripting-actions="">
        <Button size="sm" className={COARSE} disabled={busy} onClick={() => setSquadOpen(true)} data-scripting-squad=""><Users className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.writeWithSquad")}</Button>
        <Button size="sm" variant="outline" className={COARSE} disabled={busy} aria-describedby="scripting-quick-note" onClick={() => setGenerate({})} data-scripting-generate=""><Wand2 className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.generate")}</Button>
        {hasScripts && <Button size="sm" variant="outline" className={COARSE} disabled={busy} onClick={() => void ask("readers")} data-scripting-ask-readers=""><Users className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.askReaders")}</Button>}
        {hasScripts && (chapterConsolidated
          ? <Button size="sm" variant="outline" className={COARSE} disabled={busy} onClick={() => void consolidate([view.ref, ...view.scenes.filter((scene) => scene.state.phase === "consolidated").map((scene) => scene.ref)], true)} data-scripting-reopen=""><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.reopen")}</Button>
          : <Button size="sm" variant="outline" className={COARSE} disabled={busy} onClick={() => void consolidate([view.ref, ...view.scenes.filter((scene) => scene.script).map((scene) => scene.ref)], false)} data-scripting-consolidate=""><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{view.state.phase === "reopened" ? t("scripting.actions.approveAgain") : t("scripting.actions.approve")}</Button>)}
        {view.chapter.written && <Button asChild size="sm" variant="ghost" className={COARSE}><Link to={writingHref(bookId, { slug: view.chapter.slug, number: view.chapter.number })}><PenLine className="h-4 w-4" aria-hidden="true" />{t("scripting.page.writing")}</Link></Button>}
        {/* Asking the readers or the Director and a whole Scripting run are in «More»: the row keeps to generating and approving the Scripts. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline" className={COARSE} disabled={busy} aria-label={t("scripting.actions.more")} data-scripting-more=""><MoreHorizontal className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.moreLabel")}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {hasScripts && <DropdownMenuItem className={cn("gap-2", COARSE)} onSelect={() => void ask("director")} data-scripting-ask-director=""><Clapperboard className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.askDirector")}</DropdownMenuItem>}
            <DropdownMenuItem className={cn("gap-2", COARSE)} onSelect={() => void run(async () => {
              const started = await startScriptingRun(host, { chapter: view.chapter.number, title: chapterTitle });
              if (started.problems.length) throw new Error(started.problems.join("; "));
              if (started.error) say("error", t("scripting.outcome.refused", { reason: "detail" in started.error ? started.error.detail : started.error.kind }));
              else say("ok", t("scripting.outcome.runStarted"));
              refresh();
            })} data-scripting-run=""><Play className="h-4 w-4" aria-hidden="true" />{t("scripting.actions.run")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {busy && <span role="status" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("scripting.actions.working")}</span>}
      </div>
        <p id="scripting-quick-note" className="max-w-3xl text-xs text-muted-foreground" data-scripting-quick-note="">{t("scripting.actions.generateNote")}</p>
      {squadStarted && (
        <p role="status" data-scripting-squad-started={squadStarted} className="flex flex-wrap items-center gap-x-3 text-sm text-emerald-800 dark:text-emerald-300">
          {t(squadStarted === "added" ? "squadRound.added" : "squadRound.started")}
          <Link to={`/app/books/${encodeURIComponent(bookId)}/autopilot`} className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("squadRound.openAutopilot")}</Link>
        </p>
      )}
      {feedback && <p role={feedback.tone === "error" ? "alert" : "status"} data-scripting-feedback={feedback.tone} className={cn("text-sm", feedback.tone === "error" ? "text-destructive" : "text-emerald-800 dark:text-emerald-300")}>{feedback.text}</p>}

      <section aria-labelledby="scripting-synopsis-title" className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm" data-scripting-synopsis="">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="scripting-synopsis-title" className="flex-1 text-base font-semibold"><ListTree className="mr-1.5 inline h-4 w-4 text-primary" aria-hidden="true" />{t("scripting.synopsis.title")}</h2>
          {view.chapter.entry && <Button size="sm" variant="ghost" aria-expanded={synopsisOpen} aria-controls="scripting-synopsis-body" onClick={() => setSynopsisOpen((value) => !value)}>{synopsisOpen ? t("scripting.synopsis.hide") : t("scripting.synopsis.show")}</Button>}
          <Button asChild size="sm" variant="ghost"><Link to={designHref(bookId, { number: view.chapter.number })}>{t("scripting.synopsis.open")}</Link></Button>
        </div>
        {view.chapter.entry ? (
          <>
            <p className="text-sm font-medium" lang={structure?.language}>{view.chapter.entry.title}</p>
            <p data-scripting-entry-state={entryApproved ? "consolidated" : view.design?.flags.modified ? "modified" : "open"} className={cn("text-xs", entryApproved ? "text-emerald-800 dark:text-emerald-300" : "text-amber-900 dark:text-amber-200")}>
              {entryApproved ? t("scripting.synopsis.consolidated") : view.design?.flags.modified ? t("scripting.synopsis.modified") : t("scripting.synopsis.notConsolidated")}
            </p>
            {!entryApproved && entryUnit && (
              <div data-scripting-approve-entry={entryUnit.empty ? "empty" : entryDrafts ? "drafts" : "ready"} className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
                <p className="text-xs text-muted-foreground">{t("scripting.synopsis.approveHint")}</p>
                {entryUnit.empty ? (
                  <p className="text-sm">{t("scripting.synopsis.blockedEmpty")}</p>
                ) : entryDrafts ? (
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <Hourglass className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0">{t("scripting.synopsis.blockedDrafts", { count: entryDrafts })}</span>
                    <Link to={studioChapterHref(bookId, entry!.number)} className="inline-flex min-h-6 items-center font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("scripting.synopsis.openDrafts", { number: entry!.number })}</Link>
                  </p>
                ) : (
                  <Button size="sm" className="h-auto min-h-9 whitespace-normal text-left [@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => void approveEntry()} data-scripting-approve-entry-button="">
                    {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                    {busy ? t("scripting.synopsis.approving") : entryAgain ? t("scripting.synopsis.approveAgain") : t("scripting.synopsis.approve")}
                  </Button>
                )}
              </div>
            )}
            {entryOutcome && <ConsolidationOutcomes ref={entryOutcomeRef} rows={entryOutcome} {...(structure?.language ? { language: structure.language } : {})} />}
            <div id="scripting-synopsis-body" hidden={!synopsisOpen} className="space-y-2">
              <p className="whitespace-pre-wrap break-words text-sm">{view.chapter.entry.body}</p>
              {designLines(view.chapter.entry.frontmatter.design).length > 0 && (
                <dl className="space-y-1">
                  {designLines(view.chapter.entry.frontmatter.design).map(([key, value]) => (
                    <div key={key} className="min-w-0 text-sm"><dt className="inline font-semibold">{`${key}: `}</dt><dd className="inline break-words">{value}</dd></div>
                  ))}
                </dl>
              )}
            </div>
          </>
        ) : <p className="text-sm text-muted-foreground">{t("scripting.synopsis.none")}</p>}
      </section>

      <UnitInstructionsPanel
        units={units}
        label={t("scripting.page.title", { number: view.chapter.number, title: chapterTitle })}
        target={{ level: "scripting", chapter: { ...(instructionsUid ? { uid: instructionsUid } : {}), number: view.chapter.number, slug: view.chapter.slug }, scenes: view.scenes.map((scene) => ({ ...(scene.sceneUid ? { uid: scene.sceneUid } : {}), key: `${view.chapter.slug}#${scene.slot}` })) }}
        own={{ scopes: ["chapter", "script"], target: view.ref, chapterNumber: view.chapter.number }}
      />

      <nav aria-label={t("scripting.nav.label")} className="flex flex-wrap items-center gap-2" data-scripting-nav="">
        {view.scenes.map((scene) => <a key={scene.slot} href={`#scripting-scene-${scene.slot}`} className="rounded-full border px-2.5 py-0.5 text-xs underline-offset-4 hover:underline" onClick={() => setOpen((previous) => new Set([...previous, scene.slot]))}>{t("scripting.nav.scene", { number: scene.number, title: scene.title || t("scripting.scene.untitled") })}</a>)}
        {view.scenes.length > 0 && <Button size="sm" variant="ghost" onClick={toggleAll} data-scripting-toggle-all="">{open.size === view.scenes.length ? t("scripting.page.collapseAll") : t("scripting.page.expandAll")}</Button>}
      </nav>

      <ol className="space-y-3" aria-label={t("scripting.nav.label")}>
        {view.scenes.map((scene) => (
          <li key={scene.slot}>
            <SceneCard
              host={host}
              view={view}
              scene={scene}
              open={open.has(scene.slot) || editing === scene.slot}
              editing={editing === scene.slot}
              structure={structure}
              bookId={bookId}
              busy={busy}
              onToggle={() => setOpen((previous) => { const next = new Set(previous); if (next.has(scene.slot)) next.delete(scene.slot); else next.add(scene.slot); return next; })}
              onEdit={() => setEditing(scene.slot)}
              onCloseEditor={() => setEditing(null)}
              onChanged={refresh}
              onGenerate={() => setGenerate({ scene: { slot: scene.slot, title: scene.title } })}
              onAsk={(who) => void ask(who, scene)}
              onConsolidate={(reopen) => void consolidate([scene.ref], reopen)}
            />
          </li>
        ))}
      </ol>

      <section aria-labelledby="scripting-proposals-title" className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm" data-scripting-proposals="">
        <h2 id="scripting-proposals-title" className="text-base font-semibold">{t("scripting.proposals.title")}</h2>
        {runWithout && <p className="text-sm text-muted-foreground" data-scripting-run-without={runWithout}>{t("scripting.proposals.noneOfRun", { run: runWithout })}</p>}
        {view.candidates.length === 0 ? <p className="text-sm text-muted-foreground">{t("scripting.proposals.none")}</p> : (
          <ul className="space-y-2">
            {view.candidates.map(({ candidate, state, score }) => (
              <li key={candidate.id} id={`script-proposal-${candidate.id}`} data-script-proposal={candidate.id} data-proposal-state={state} className="scroll-mt-20 space-y-2 rounded-xl border p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{t(`scripting.proposals.origin.${candidate.origin}`)}</span>
                  <span className="text-xs text-muted-foreground">{t("scripting.proposals.created", { date: new Date(candidate.created_at).toLocaleString(i18n.language) })}</span>
                  <span className="text-xs text-muted-foreground">{t("scripting.proposals.scenes", { count: candidate.slots.length })}</span>
                  <span className={cn("rounded-full border px-2 py-0.5 text-xs", state === "stale" && "border-amber-500/50 text-amber-900 dark:text-amber-200")}>{t(`scripting.proposals.state.${state}`)}</span>
                  <Button size="sm" variant={comparing === candidate.id ? "default" : "outline"} className="ml-auto" aria-expanded={comparing === candidate.id} onClick={() => setComparing(comparing === candidate.id ? null : candidate.id)} data-proposal-compare={candidate.id}>{comparing === candidate.id ? t("scripting.proposals.hideCompare") : t("scripting.proposals.compare")}</Button>
                </div>
                <ScriptScoreBadge score={score} alone={!candidate.run} />
                {candidate.prompt && <p className="break-words text-xs text-muted-foreground">{t("scripting.proposals.prompt", { prompt: candidate.prompt })}</p>}
                {comparing === candidate.id && <ScriptCompare host={host} candidateId={candidate.id} score={score} onChanged={(next) => { if (next) setComparing(next); refresh(); }} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="scripting-evaluations-title" className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm" data-scripting-evaluations="">
        <h2 id="scripting-evaluations-title" className="text-base font-semibold">{t("scripting.evaluations.title")}</h2>
        <ScriptEvaluations bookId={bookId} evaluations={view.evaluations} />
      </section>

      {squadOpen && (
        <Suspense fallback={null}>
          <SquadRoundDialog
            open
            onOpenChange={(next) => { if (!next) setSquadOpen(false); }}
            bookId={bookId}
            family="scripting"
            chapters={[{ number: view.chapter.number, title: chapterTitle, hasContent: hasScripts, upstreamApproved: !notConsolidated }]}
            onStarted={(result) => { setSquadStarted(result.status); refresh(); }}
          />
        </Suspense>
      )}

      <GenerateScriptsDialog
        open={generate !== null}
        onOpenChange={(next) => { if (!next) setGenerate(null); }}
        {...(generate?.scene ? { scene: generate.scene } : {})}
        notConsolidated={notConsolidated}
        busy={busy}
        onGenerate={(askInput) => void onGenerate(askInput)}
      />
    </div>
  );
}

export default ScriptingChapterPage;
