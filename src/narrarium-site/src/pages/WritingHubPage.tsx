import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, BookOpen, CheckCircle2, FileText, ListTree, Loader2, PenLine, RotateCcw, Snowflake, Sparkles, Users, Wand2 } from "lucide-react";
import { parseMarkdown, writingScriptContext, writingSceneRef, type ConsolidationOutcome, type OutlineChapterEntry, type WritingChapter, type WritingScene, type WritingUnitState } from "narrarium-engine";
import "@/i18n/writing";
import "@/i18n/squadRound";
import "@/i18n/environments";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { UnitFlagChips, UnitPhaseChip } from "@/components/environment/UnitPhaseChip";
import { UnitInstructionsPanel } from "@/components/environment/UnitInstructionsPanel";
import { WritingMaintenancePanel } from "@/components/writing/WritingMaintenancePanel";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { designHref, scriptingHref } from "@/environment/routes";
import { useBookUnits } from "@/environment/useBookUnits";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { browserOutlineSource } from "@/outline/outlineSource";
import { ScriptScoreBadge } from "@/components/script/ScriptScoreBadge";
import { consolidateWritingUnits, loadWritingVotes, reopenWritingUnits, type WritingBook, type WritingVote } from "@/narrarium/writingProposals";
import { useWritingBook } from "@/writing/useWritingBook";
import { cn } from "@/lib/utils";
import type { BookEntry } from "@/types/settings";
import type { BookStructure } from "@/types/book";
import { refreshStructureAfterWrite } from "@/writing/refreshStructure";

/** The Ghostwriter's request and the comparison of proposals (they carry the AI client and the diff): loaded when the author opens them. */
const GhostwriterProposalDialog = lazy(() => import("@/components/writing/GhostwriterProposalDialog").then((module) => ({ default: module.GhostwriterProposalDialog })));
/** The squad round (the explainer, the squads and the estimate): loaded when the author opens it. */
const SquadRoundDialog = lazy(() => import("@/components/squads/SquadRoundDialog"));
const ProseDraftsCompare = lazy(() => import("@/components/compare/ProseDraftsCompare"));

const bookRoot = (bookId: string) => `/app/books/${encodeURIComponent(bookId)}`;
const writingChapterHref = (bookId: string, slug: string) => `${bookRoot(bookId)}/writing/${encodeURIComponent(slug)}`;
const EXCERPT = 600;
const OPEN_STATES = new Set(["pending", "stale", "generating", "failed"]);

/** The state of a chapter's unit in the Writing (its ref is its entry's uid, its own, or its number: found by the number it carries). */
function chapterState(data: WritingBook | null, chapter: WritingChapter): WritingUnitState | undefined {
  if (!data) return undefined;
  for (const state of data.states.values()) if (state.ref.startsWith("chapter:") && state.unit.chapter === chapter.number) return state;
  return undefined;
}

function useBookData(bookId: string) {
  const { book, structure, error, reload, loading } = useBookStructure(bookId);
  const { branch, ready } = useWorkingBranch(bookId);
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}` : "";
  const bookRef = useRef(book);
  bookRef.current = book;
  const loaded = Boolean(structure);
  const source = useMemo(() => (bookKey && ready && loaded && bookRef.current ? browserOutlineSource(bookRef.current, branch) : null), [bookKey, branch, ready, loaded]);
  const units = useBookUnits(source, { outline: true, refreshKey: structure });
  const writing = useWritingBook(book, branch, ready && loaded, structure);
  return { book, structure, error, reload, loading, branch, ready, units, writing };
}

function Loading({ label }: { label: string }) {
  return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{label}</p>;
}

function ReadFailure({ writing }: { writing: ReturnType<typeof useWritingBook> }) {
  const { t } = useTranslation();
  return (
    <Alert variant={writing.missingCopy ? "default" : "destructive"}>
      <AlertDescription className="flex flex-wrap items-center gap-3">
        <span className="break-words">{writing.missingCopy ? t("writing.hub.noCopy") : t("writing.hub.loadFailed", { message: writing.error ?? "" })}</span>
        <Button size="sm" variant="outline" onClick={() => void writing.reload()}>{t("writing.hub.retry")}</Button>
      </AlertDescription>
    </Alert>
  );
}

// ─── The hub ─────────────────────────────────────────────────────────────────

interface HubRow {
  number: number;
  title: string;
  chapter?: WritingChapter;
  entry?: OutlineChapterEntry;
}

/**
 * The hub of the Writing environment (mandate 2 §7, B22): every chapter of the book — written, written only as drafts or Scripts (linked and workable), or
 * planned in the Synopsis only — with its consolidation in the Writing, what it has (scenes, consolidated texts, drafts, Scripts, proposals waiting), the way
 * into its page, and the refreshes the proposals used left to do. Read from the book's files: no autopilot.
 */
export function WritingHubPage() {
  const { bookId = "" } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const { book, structure, error, reload, loading, branch, units, writing } = useBookData(bookId);
  const [squadOpen, setSquadOpen] = useState(false);
  const [squadStarted, setSquadStarted] = useState<"started" | "added" | null>(null);
  const location = useLocation();
  const requested = Number(new URLSearchParams(location.search).get("chapter")) || undefined;
  const rows = useMemo(() => {
    const byNumber = new Map<number, HubRow>();
    for (const chapter of writing.data?.chapters ?? []) if (chapter.number > 0 && !byNumber.has(chapter.number)) byNumber.set(chapter.number, { number: chapter.number, title: chapter.title, chapter });
    for (const entry of units.entries) {
      const row = byNumber.get(entry.number);
      if (row) row.entry = entry;
      else byNumber.set(entry.number, { number: entry.number, title: entry.title, entry });
    }
    return [...byNumber.values()].sort((left, right) => left.number - right.number);
  }, [writing.data, units.entries]);

  // A chapter asked for (`?chapter=N`, from another environment) is brought into view once the list is drawn.
  const shown = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!requested || shown.current === requested || !rows.length) return;
    const element = document.getElementById(`writing-chapter-${requested}`);
    if (!element) return;
    shown.current = requested;
    element.scrollIntoView?.({ block: "center" });
    element.focus({ preventScroll: true });
  }, [requested, rows]);

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return loading ? <Loading label={t("writing.hub.loading")} /> : <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;
  const written = rows.filter((row) => row.chapter);
  const consolidated = written.filter((row) => row.chapter && chapterState(writing.data, row.chapter)?.phase === "consolidated").length;
  const waiting = written.filter((row) => row.chapter?.proposals.some((proposal) => proposal.state === "pending" || proposal.state === "stale")).length;
  return (
    <div className="flex min-w-0 flex-col gap-5" data-writing-hub="">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><PenLine className="h-6 w-6 text-primary" aria-hidden="true" />{t("writing.hub.title")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("writing.hub.intro")}</p>
        {rows.length > 0 && <p className="text-xs text-muted-foreground">{t("writing.hub.summary", { count: rows.length, consolidated, waiting })}</p>}
      </header>
      {rows.length > 0 && (
        <section aria-label={t("writing.actions.hubSquad")} className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm" data-writing-hub-actions="">
          <Button type="button" size="sm" className="h-auto min-h-9 whitespace-normal text-left [@media(pointer:coarse)]:min-h-11" aria-describedby="writing-hub-squad-hint" onClick={() => setSquadOpen(true)} data-writing-hub-squad=""><Users className="h-4 w-4" aria-hidden="true" />{t("writing.actions.hubSquad")}</Button>
          <p id="writing-hub-squad-hint" className="max-w-3xl text-xs text-muted-foreground">{t("writing.actions.hubSquadHint")}</p>
          {squadStarted && (
            <p role="status" data-writing-squad-started={squadStarted} className="flex flex-wrap items-center gap-x-3 text-sm text-emerald-800 dark:text-emerald-300">
              {t(squadStarted === "added" ? "squadRound.added" : "squadRound.started")}
              <Link to={`${bookRoot(bookId)}/autopilot`} className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("squadRound.openAutopilot")}</Link>
            </p>
          )}
        </section>
      )}
      {squadOpen && (
        <Suspense fallback={null}>
          <SquadRoundDialog open onOpenChange={(next) => { if (!next) setSquadOpen(false); }} bookId={bookId} family="writing" chapters={rows.map((row) => ({ number: row.number, title: row.title, hasContent: Boolean(row.chapter && !row.chapter.draftOnly) }))} {...(rows.some((row) => !row.chapter || row.chapter.draftOnly) ? { initial: rows.filter((row) => !row.chapter || row.chapter.draftOnly).map((row) => row.number) } : {})} onStarted={(result) => { setSquadStarted(result.status); void writing.reload(); }} />
        </Suspense>
      )}
      {writing.data && (writing.data.maintenance.length > 0 || writing.data.maintenanceUnreadable) && (
        <WritingMaintenancePanel book={book} branch={branch} {...(structure?.language ? { language: structure.language } : {})} items={writing.data.maintenance} unreadable={writing.data.maintenanceUnreadable} onChanged={() => void writing.reload()} />
      )}
      {writing.error && !writing.data ? (
        <ReadFailure writing={writing} />
      ) : (writing.loading && !writing.data) || (loading && !structure) ? (
        <Loading label={t("writing.hub.loading")} />
      ) : rows.length === 0 ? (
        <section className="space-y-3 rounded-2xl border border-dashed border-layer p-5">
          <p className="text-sm text-muted-foreground">{t("writing.hub.empty")}</p>
          <Button asChild variant="outline" size="sm"><Link to={designHref(bookId)}><ListTree className="h-4 w-4" aria-hidden="true" />{t("writing.hub.design")}</Link></Button>
        </section>
      ) : (
        <ol aria-label={t("writing.hub.listLabel")} className="space-y-3">
          {rows.map((row) => <WritingHubRow key={row.number} bookId={bookId} row={row} data={writing.data} units={units} requested={requested === row.number} />)}
        </ol>
      )}
    </div>
  );
}

function WritingHubRow({ bookId, row, data, units, requested }: { bookId: string; row: HubRow; data: WritingBook | null; units: ReturnType<typeof useBookUnits>; requested: boolean }) {
  const { t } = useTranslation();
  const { chapter, entry } = row;
  const title = row.title.trim() || t("writing.hub.untitled");
  const label = `${t("writing.hub.chapter", { number: row.number })} — ${title}`;
  const state = chapter ? chapterState(data, chapter) : undefined;
  const scenes = chapter?.scenes ?? [];
  const waiting = chapter?.proposals.filter((proposal) => OPEN_STATES.has(proposal.state)).length ?? 0;
  const uid = /^chapter:(ch-[0-9a-z]+)$/.exec(state?.ref ?? "")?.[1] ?? chapter?.uid;
  const ref = state?.ref ?? (uid ? `chapter:${uid}` : `chapter:${row.number}`);
  const facts = chapter
    ? [
      t("writing.hub.scenes", { count: scenes.length }),
      t("writing.hub.consolidated", { count: scenes.filter((scene) => scene.final).length }),
      t("writing.hub.drafts", { count: scenes.filter((scene) => scene.draft).length }),
      t("writing.hub.scripts", { count: scenes.filter((scene) => scene.script).length }),
      ...(waiting ? [t("writing.hub.proposals", { count: waiting })] : []),
    ]
    : [];
  return (
    <li>
      <article id={`writing-chapter-${row.number}`} tabIndex={-1} aria-current={requested ? "true" : undefined} data-writing-chapter={chapter?.slug ?? row.number} aria-labelledby={`writing-chapter-${row.number}-title`} className={cn("grid gap-3 rounded-2xl border border-layer bg-card p-4 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]", requested && "border-primary/60")}>
        <div className="min-w-0 space-y-2">
          <h2 id={`writing-chapter-${row.number}-title`} className="break-words font-serif text-lg font-semibold leading-tight">
            {chapter ? <Link to={writingChapterHref(bookId, chapter.slug)} className="underline-offset-4 hover:underline">{label}</Link> : label}
          </h2>
          <ul aria-label={t("writing.hub.factsLabel", { number: row.number })} className="flex flex-wrap gap-1.5">
            {state ? <UnitPhaseChip level="writing" phase={state.phase} /> : null}
            {state ? <UnitFlagChips flags={state.flags} /> : null}
            {chapter?.draftOnly ? <li data-writing-flag="not-written" className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium">{t("writing.hub.notWritten")}</li> : null}
            {chapter?.frozen ? <li data-writing-flag="frozen" className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"><Snowflake className="h-3.5 w-3.5" aria-hidden="true" />{t("writing.hub.frozen")}</li> : null}
            {facts.map((fact) => <li key={fact} className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground">{fact}</li>)}
          </ul>
          {!chapter && <p className="text-xs text-muted-foreground">{t("writing.hub.planned")}</p>}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <nav aria-label={label} className="flex flex-wrap gap-2 md:flex-col">
            {chapter ? <Button asChild size="sm" className="justify-start"><Link to={writingChapterHref(bookId, chapter.slug)} aria-label={t("writing.hub.openLabel", { number: row.number })} data-writing-open={chapter.slug}><PenLine className="h-4 w-4" aria-hidden="true" />{t("writing.hub.open")}</Link></Button> : null}
            {entry ? <Button asChild size="sm" variant="outline" className="justify-start"><Link to={designHref(bookId, { number: row.number })} aria-label={t("writing.hub.designLabel", { number: row.number })}><ListTree className="h-4 w-4" aria-hidden="true" />{t("writing.hub.design")}</Link></Button> : null}
            <Button asChild size="sm" variant="outline" className="justify-start"><Link to={scriptingHref(bookId, { ...(chapter ? { slug: chapter.slug } : {}), number: row.number })} aria-label={t("writing.hub.scriptingLabel", { number: row.number })}><FileText className="h-4 w-4" aria-hidden="true" />{t("writing.hub.scripting")}</Link></Button>
          </nav>
          <UnitInstructionsPanel
            units={units}
            label={label}
            target={{ level: "writing", chapter: { ...(uid ? { uid } : {}), number: row.number, ...(chapter ? { slug: chapter.slug } : {}) } }}
            own={{ scopes: ["chapter", "draft", "prose"], target: ref, chapterNumber: row.number }}
          />
        </div>
      </article>
    </li>
  );
}

// ─── A chapter ───────────────────────────────────────────────────────────────

type Request = { source: "draft" | "script" | "final"; target: "final" | "draft"; scenes?: Array<{ slot: string; title: string }> };
type Outcome = { tone: "ok" | "error"; text: string };

/** A text shown in part, with a way to read it all (and back). */
function ExpandableText({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const long = text.length > EXCERPT;
  return (
    <div className="space-y-1">
      <p className="whitespace-pre-wrap break-words font-serif text-sm leading-relaxed">{open || !long ? text : `${text.slice(0, EXCERPT).trimEnd()}…`}</p>
      {long && <Button type="button" variant="ghost" size="sm" className="h-auto min-h-8 px-2 text-xs" aria-expanded={open} aria-label={`${open ? t("writing.chapter.showLess") : t("writing.chapter.showAll")} — ${label}`} onClick={() => setOpen((value) => !value)}>{open ? t("writing.chapter.showLess") : t("writing.chapter.showAll")}</Button>}
    </div>
  );
}

function outcomeText(t: ReturnType<typeof useTranslation>["t"], outcomes: readonly ConsolidationOutcome[]): Outcome {
  const outcome = outcomes[0];
  if (!outcome) return { tone: "error", text: t("writing.chapter.outcome.skipped", { reason: t("writing.chapter.reason.missing") }) };
  if (outcome.outcome === "skipped") return { tone: "error", text: t("writing.chapter.outcome.skipped", { reason: t(`writing.chapter.reason.${outcome.reason ?? "missing"}`) }) };
  return { tone: "ok", text: t(`writing.chapter.outcome.${outcome.outcome}`) };
}

/**
 * The page of a chapter in the Writing environment (mandate 2 §7, B21, B22, B25, B26): every scene with its three objects side by side on a wide screen and
 * one under the other on a narrow one — the working draft, the consolidated text, the proposals that wait — and what can be asked of each (the consolidated
 * from the draft, a draft from the Script, the consolidated from the Script; consolidate, reopen), the same for the whole chapter, its proposals compared
 * and chosen, its persistent instructions. A chapter not written yet (only drafts or Scripts) is worked here like any other.
 */
export function WritingChapterPage() {
  const { bookId = "", chapterId = "" } = useParams<{ bookId: string; chapterId: string }>();
  const { t } = useTranslation();
  const { book, structure, error, reload, loading, branch, units, writing } = useBookData(bookId);
  const chapter = writing.data?.chapters.find((entry) => entry.slug === chapterId);
  const [texts, setTexts] = useState<Map<string, string>>(new Map());
  const [approved, setApproved] = useState<Map<string, boolean>>(new Map());
  const [request, setRequest] = useState<Request | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [squadOpen, setSquadOpen] = useState(false);
  const [squadStarted, setSquadStarted] = useState<"started" | "added" | null>(null);
  const [votes, setVotes] = useState<WritingVote[] | null>(null);
  // The chapter's comparison stays on the page once it was shown: what the author did there (a proposal used, the last one) stays said where she did it.
  const [proposalsShown, setProposalsShown] = useState(false);
  const proposalCount = chapter?.proposals.length ?? 0;
  useEffect(() => {
    if (proposalCount > 0) setProposalsShown(true);
  }, [proposalCount]);

  // The texts of the scenes (their drafts and consolidated texts) and whether each Script is consolidated, read when the chapter is.
  useEffect(() => {
    if (!book || !chapter) return;
    let active = true;
    const store = createBrowserBookStore(book, branch);
    const paths = chapter.scenes.flatMap((scene) => [scene.draft?.path, scene.final?.path]).filter((path): path is string => Boolean(path));
    void (async () => {
      const files = store.readMany ? await store.readMany(paths) : [];
      const bodies = new Map(files.map((file) => [file.path, parseMarkdown(file.content).body.trim()]));
      const scripts = new Map<string, boolean>();
      for (const scene of chapter.scenes.filter((entry) => entry.script)) {
        const context = await writingScriptContext(store, { chapter: chapter.slug, scene: scene.slot }).catch(() => null);
        if (context) scripts.set(scene.slot, context.approved);
      }
      if (!active) return;
      setTexts(bodies);
      setApproved(scripts);
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [book, branch, chapter]);

  // The vote of the squad run behind each proposal of the chapter (nothing for a proposal of the Ghostwriter alone).
  useEffect(() => {
    if (!book || !chapter) return;
    let active = true;
    void loadWritingVotes({ book, branch, chapter: chapter.slug }).then((found) => { if (active) setVotes(found); }).catch(() => { if (active) setVotes([]); });
    return () => {
      active = false;
    };
  }, [book, branch, chapter, version]);

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return loading ? <Loading label={t("writing.chapter.loading")} /> : <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;
  if (writing.error && !writing.data) return <ReadFailure writing={writing} />;
  if (!writing.data) return <Loading label={t("writing.chapter.loading")} />;
  if (!chapter) {
    return (
      <div className="flex flex-col gap-4">
        <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit"><Link to={`${bookRoot(bookId)}/writing`}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.back")}</Link></Button>
        <Alert variant="destructive"><AlertDescription>{t("writing.chapter.notFound")}</AlertDescription></Alert>
      </div>
    );
  }

  const refresh = () => {
    setVersion((value) => value + 1);
    void writing.reload();
    refreshStructureAfterWrite(book, branch, () => void reload());
  };
  const state = chapterState(writing.data, chapter);
  const title = chapter.title.trim() || t("writing.hub.untitled");
  const label = `${t("writing.hub.chapter", { number: chapter.number })} — ${title}`;
  const uid = /^chapter:(ch-[0-9a-z]+)$/.exec(state?.ref ?? "")?.[1] ?? chapter.uid;
  const drafted = chapter.scenes.filter((scene) => scene.draft);
  const scripted = chapter.scenes.filter((scene) => scene.script);
  const written = structure?.chapters.find((entry) => entry.slug === chapter.slug);

  const transition = async (kind: "consolidate" | "reopen", unit: WritingUnitState) => {
    setBusy(unit.ref);
    setOutcome(null);
    try {
      const result = kind === "consolidate"
        ? await consolidateWritingUnits({ book, branch, refs: [unit.ref], ...(unit.unit.fingerprint ? { expected: { [unit.ref]: unit.unit.fingerprint } } : {}) })
        : await reopenWritingUnits({ book, branch, refs: [unit.ref] });
      setOutcome(outcomeText(t, result.outcomes));
      if (result.committed) refresh();
    } catch (failure) {
      setOutcome({ tone: "error", text: t("writing.chapter.failed", { message: failure instanceof Error ? failure.message : String(failure) }) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-5" data-writing-chapter-page={chapter.slug}>
      <Button asChild variant="ghost" size="sm" className="-ml-2 w-fit"><Link to={`${bookRoot(bookId)}/writing`}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.back")}</Link></Button>
      <header className="space-y-2">
        <h1 className="break-words font-serif text-2xl font-semibold tracking-tight">{label}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("writing.chapter.intro")}</p>
        <ul aria-label={t("writing.hub.factsLabel", { number: chapter.number })} className="flex flex-wrap gap-1.5">
          {state ? <UnitPhaseChip level="writing" phase={state.phase} /> : null}
          {state ? <UnitFlagChips flags={state.flags} /> : null}
          {chapter.draftOnly ? <li data-writing-flag="not-written" className="inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium">{t("writing.hub.notWritten")}</li> : null}
          {chapter.frozen ? <li data-writing-flag="frozen" className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"><Snowflake className="h-3.5 w-3.5" aria-hidden="true" />{t("writing.hub.frozen")}</li> : null}
        </ul>
      </header>

      <div role="group" aria-label={t("writing.chapter.chapterActions")} data-writing-chapter-actions="" className="flex flex-wrap gap-2">
        <Button type="button" size="sm" className="h-auto min-h-9 whitespace-normal [@media(pointer:coarse)]:min-h-11" data-writing-action="squad" onClick={() => setSquadOpen(true)}><Users className="h-4 w-4" aria-hidden="true" />{t("writing.actions.writeWithSquad")}</Button>
        {drafted.length > 0 && <Button type="button" size="sm" className="h-auto min-h-9 whitespace-normal" data-writing-action="from-draft" onClick={() => setRequest({ source: "draft", target: "final" })}><Wand2 className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.fromDraft")}</Button>}
        {scripted.length > 0 && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-action="draft-from-script" onClick={() => setRequest({ source: "script", target: "draft" })}><Sparkles className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.draftFromScript")}</Button>}
        {scripted.length > 0 && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-action="from-script" onClick={() => setRequest({ source: "script", target: "final" })}><Sparkles className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.fromScript")}</Button>}
        {state && !state.unit.empty && state.phase !== "consolidated" && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-action="consolidate" disabled={busy !== null} onClick={() => void transition("consolidate", state)}><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t(state.record ? "writing.chapter.reconsolidate" : "writing.chapter.consolidate")}</Button>}
        {state?.phase === "consolidated" && state.flags.modified && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-action="consolidate" disabled={busy !== null} onClick={() => void transition("consolidate", state)}><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.reconsolidate")}</Button>}
        {state?.phase === "consolidated" && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-action="reopen" disabled={busy !== null} onClick={() => void transition("reopen", state)}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.reopen")}</Button>}
        {written && <Button asChild size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal"><Link to={`${bookRoot(bookId)}/chapters/${encodeURIComponent(chapter.slug)}`}><BookOpen className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.openPage")}</Link></Button>}
        <Button asChild size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal"><Link to={scriptingHref(bookId, { slug: chapter.slug, number: chapter.number })}><FileText className="h-4 w-4" aria-hidden="true" />{t("writing.hub.scripting")}</Link></Button>
      </div>
      <p className="max-w-3xl text-xs text-muted-foreground" data-writing-quick-note="">{t("writing.actions.quickNote")}</p>
      {squadStarted && (
        <p role="status" data-writing-squad-started={squadStarted} className="flex flex-wrap items-center gap-x-3 text-sm text-emerald-800 dark:text-emerald-300">
          {t(squadStarted === "added" ? "squadRound.added" : "squadRound.started")}
          <Link to={`${bookRoot(bookId)}/autopilot`} className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("squadRound.openAutopilot")}</Link>
        </p>
      )}
      {votes && votes.length > 0 && (
        <section aria-labelledby="writing-votes-title" className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm" data-writing-votes="">
          <h2 id="writing-votes-title" className="text-base font-semibold">{t("writing.score.title")}</h2>
          <p className="text-xs text-muted-foreground">{t("writing.score.intro")}</p>
          <ul className="space-y-2">
            {votes.map((vote) => (
              <li key={vote.id} data-writing-vote={vote.id} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{t("writing.score.proposal", { date: new Date(vote.created_at).toLocaleString() })}</span>
                <ScriptScoreBadge score={vote.score} alone={!vote.run} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {outcome && <p role="status" data-writing-outcome={outcome.tone} className={cn("break-words text-sm", outcome.tone === "error" && "text-destructive")}>{outcome.text}</p>}

      {writing.data.maintenance.length > 0 && (
        <WritingMaintenancePanel book={book} branch={branch} {...(structure?.language ? { language: structure.language } : {})} items={writing.data.maintenance} unreadable={writing.data.maintenanceUnreadable} onChanged={refresh} />
      )}

      <UnitInstructionsPanel
        units={units}
        label={label}
        target={{ level: "writing", chapter: { ...(uid ? { uid } : {}), number: chapter.number, slug: chapter.slug } }}
        own={{ scopes: ["chapter", "draft", "prose"], target: state?.ref ?? (uid ? `chapter:${uid}` : `chapter:${chapter.number}`), chapterNumber: chapter.number }}
      />

      <ol aria-label={t("writing.chapter.scenesLabel")} className="space-y-4">
        {chapter.scenes.map((scene) => (
          <li key={scene.slot}>
            <WritingSceneCard
              bookId={bookId}
              book={book}
              branch={branch}
              chapter={chapter}
              scene={scene}
              state={writing.data!.states.get(writingSceneRef(chapter.slug, scene))}
              paragraphNumber={written?.paragraphs.find((paragraph) => paragraph.path === scene.final?.path)?.number}
              draftText={scene.draft ? texts.get(scene.draft.path) : undefined}
              finalText={scene.final ? texts.get(scene.final.path) : undefined}
              scriptApproved={approved.get(scene.slot)}
              busy={busy}
              comparing={comparing === scene.slot}
              onCompare={() => setComparing((current) => (current === scene.slot ? null : scene.slot))}
              onRequest={(next) => setRequest({ ...next, scenes: [{ slot: scene.slot, title: scene.title }] })}
              onTransition={transition}
              language={structure?.language}
              onChanged={refresh}
            />
          </li>
        ))}
      </ol>

      {proposalsShown && (
        <section aria-labelledby="writing-chapter-proposals" className="space-y-2">
          <h2 id="writing-chapter-proposals" className="text-base font-semibold">{t("writing.chapter.chapterProposals")}</h2>
          <Suspense fallback={<Loading label={t("writing.chapter.loading")} />}>
            <ProseDraftsCompare refreshKey={version} book={book} branch={branch} chapter={{ slug: chapter.slug, number: chapter.number, title: chapter.title }} {...(structure?.language ? { language: structure.language } : {})} onChanged={refresh} />
          </Suspense>
        </section>
      )}

      {squadOpen && (
        <Suspense fallback={null}>
          <SquadRoundDialog open onOpenChange={(next) => { if (!next) setSquadOpen(false); }} bookId={bookId} family="writing" chapters={[{ number: chapter.number, title: chapter.title, hasContent: !chapter.draftOnly }]} onStarted={(result) => { setSquadStarted(result.status); refresh(); }} />
        </Suspense>
      )}

      {request && (
        <Suspense fallback={null}>
          <GhostwriterProposalDialog
            open
            onOpenChange={(open) => { if (!open) setRequest(null); }}
            book={book}
            branch={branch}
            chapter={{ slug: chapter.slug, number: chapter.number, title: chapter.title }}
            {...(request.scenes ? { scenes: request.scenes } : {})}
            source={request.source}
            target={request.target}
            ghostwriters={structure?.ghostwriters ?? []}
            {...(structure?.language ? { language: structure.language } : {})}
            onChanged={refresh}
          />
        </Suspense>
      )}
    </div>
  );
}

interface WritingSceneCardProps {
  bookId: string;
  book: BookEntry;
  branch: string;
  chapter: WritingChapter;
  scene: WritingScene;
  state?: WritingUnitState;
  paragraphNumber?: string;
  draftText?: string;
  finalText?: string;
  scriptApproved?: boolean;
  busy: string | null;
  comparing: boolean;
  onCompare: () => void;
  onRequest: (request: Omit<Request, "scenes">) => void;
  onTransition: (kind: "consolidate" | "reopen", unit: WritingUnitState) => Promise<void>;
  language?: BookStructure["language"];
  onChanged: () => void;
}

/** One scene of the chapter: its working draft, its consolidated text and its proposals side by side (stacked on a narrow screen), and what to ask of it. */
function WritingSceneCard(props: WritingSceneCardProps) {
  const { bookId, book, branch, chapter, scene, state, paragraphNumber, draftText, finalText, scriptApproved, busy, comparing, onCompare, onRequest, onTransition, language, onChanged } = props;
  const { t } = useTranslation();
  const name = `${t("writing.chapter.scene", { number: scene.number })} — ${scene.title}`;
  const sceneHref = paragraphNumber ? `${bookRoot(bookId)}/chapters/${encodeURIComponent(chapter.slug)}/paragraphs/${encodeURIComponent(paragraphNumber)}` : undefined;
  const proposals = chapter.proposals.filter((proposal) => proposal.scenes.includes(scene.slot) && OPEN_STATES.has(proposal.state));
  const headingId = `writing-scene-${scene.slot}`;
  return (
    <article data-writing-scene={scene.slot} aria-labelledby={headingId} className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm">
      <header className="flex flex-wrap items-center gap-2">
        <h2 id={headingId} className="min-w-0 break-words font-serif text-lg font-semibold">{name}</h2>
        <ul className="flex flex-wrap gap-1.5" aria-label={name}>
          {state ? <UnitPhaseChip level="writing" phase={state.phase} /> : null}
          {state ? <UnitFlagChips flags={state.flags} /> : null}
          {scene.script ? <li data-writing-script={scriptApproved ? "approved" : "suggestion"} className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"><FileText className="h-3.5 w-3.5" aria-hidden="true" />{t(scriptApproved ? "writing.chapter.script.approved" : "writing.chapter.script.suggestion")}</li> : null}
        </ul>
      </header>
      <div className="grid gap-3 lg:grid-cols-3">
        <section aria-label={`${t("writing.chapter.draft")} — ${name}`} data-writing-object="draft" className="min-w-0 space-y-2 rounded-xl border border-layer p-3">
          <h3 className="text-sm font-semibold">{t("writing.chapter.draft")}</h3>
          {scene.draft ? (draftText !== undefined ? <ExpandableText text={draftText} label={`${t("writing.chapter.draft")} — ${name}`} /> : <Loading label={t("writing.chapter.loading")} />) : <p className="text-sm text-muted-foreground">{t("writing.chapter.noDraft")}</p>}
          {scene.draft && sceneHref ? <Button asChild size="sm" variant="ghost" className="h-auto min-h-8 px-2 text-xs"><Link to={`${sceneHref}/workspace/draft`}>{t("writing.chapter.editDraft")}</Link></Button> : null}
        </section>
        <section aria-label={`${t("writing.chapter.final")} — ${name}`} data-writing-object="final" className="min-w-0 space-y-2 rounded-xl border border-layer p-3">
          <h3 className="text-sm font-semibold">{t("writing.chapter.final")}</h3>
          {scene.final ? (finalText !== undefined ? <ExpandableText text={finalText} label={`${t("writing.chapter.final")} — ${name}`} /> : <Loading label={t("writing.chapter.loading")} />) : <p className="text-sm text-muted-foreground">{t("writing.chapter.noFinal")}</p>}
          {sceneHref ? <Button asChild size="sm" variant="ghost" className="h-auto min-h-8 px-2 text-xs"><Link to={sceneHref}>{t("writing.chapter.openScene")}</Link></Button> : null}
        </section>
        <section aria-label={`${t("writing.chapter.proposals")} — ${name}`} data-writing-object="proposals" className="min-w-0 space-y-2 rounded-xl border border-layer p-3">
          <h3 className="text-sm font-semibold">{t("writing.chapter.proposals")}</h3>
          {proposals.length ? (
            <ul className="space-y-1 text-sm">
              {proposals.map((proposal) => <li key={proposal.id} data-writing-proposal={proposal.id} data-writing-proposal-state={proposal.state} className="break-words">{t("writing.chapter.proposal", { origin: t(`writing.chapter.origin.${proposal.origin}`, { defaultValue: proposal.origin }), state: t(`writing.chapter.state.${proposal.state}`, { defaultValue: proposal.state }) })}</li>)}
            </ul>
          ) : <p className="text-sm text-muted-foreground">{t("writing.chapter.noProposal")}</p>}
          {proposals.length > 0 && <Button type="button" size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal text-xs" aria-expanded={comparing} data-writing-compare={scene.slot} onClick={onCompare}>{comparing ? t("writing.chapter.hideCompare") : t("writing.chapter.compare")}</Button>}
        </section>
      </div>
      <div role="group" aria-label={t("writing.chapter.actions", { number: scene.number })} className="flex flex-wrap gap-2">
        {scene.draft && <Button type="button" size="sm" className="h-auto min-h-9 whitespace-normal" data-writing-scene-action="from-draft" onClick={() => onRequest({ source: "draft", target: "final" })}><Wand2 className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.fromDraft")}</Button>}
        {scene.script && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-scene-action="draft-from-script" onClick={() => onRequest({ source: "script", target: "draft" })}><Sparkles className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.draftFromScript")}</Button>}
        {scene.script && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-scene-action="from-script" onClick={() => onRequest({ source: "script", target: "final" })}><Sparkles className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.fromScript")}</Button>}
        {state && !state.unit.empty && (state.phase !== "consolidated" || state.flags.modified) && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-scene-action="consolidate" disabled={busy !== null} onClick={() => void onTransition("consolidate", state)}><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t(state.record ? "writing.chapter.reconsolidate" : "writing.chapter.consolidate")}</Button>}
        {state?.phase === "consolidated" && <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal" data-writing-scene-action="reopen" disabled={busy !== null} onClick={() => void onTransition("reopen", state)}><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("writing.chapter.reopen")}</Button>}
      </div>
      {comparing && (
        <Suspense fallback={<Loading label={t("writing.chapter.loading")} />}>
          <ProseDraftsCompare book={book} branch={branch} chapter={{ slug: chapter.slug, number: chapter.number, title: chapter.title }} scene={scene.slot} {...(language ? { language } : {})} onChanged={onChanged} />
        </Suspense>
      )}
    </article>
  );
}
