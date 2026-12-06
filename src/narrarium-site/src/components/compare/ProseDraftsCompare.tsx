import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, CheckCircle2, Clock, FolderInput, GitCompare, GitCompareArrows, Hourglass, Loader2, Play, RefreshCw, RotateCcw, Square } from "lucide-react";
import { BookConflictError, loadVersionComparisons, type GhostwriterRequestSource, type VersionComparisonRecord, type VersionUnit, type WritingMaintenanceItem } from "narrarium-engine";
import "@/i18n/compare";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FileDiff } from "@/components/diff/DiffView";
import { DirectorRecommendation, type DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import { SideBySide, useOriginWords } from "@/components/compare/VersionColumns";
import { VersionActionBar, type VersionActionId, type VersionMergeAsk, type VersionMergeOption } from "@/components/compare/VersionActionBar";
import { VersionReadersPanel } from "@/components/compare/VersionInsights";
import { keepDirectorChoice, runVersionMerge, runVersionReaders, runVersionRegeneration, type VersionActionsHost } from "@/compare/versionActions";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { formatDateTime } from "@/autopilot/format";
import { CONSTITUTION_FILES, constitutionOf } from "@/compare/constitution";
import { askDirectorVersionChoice } from "@/compare/directorChoice";
import { versionUnitInstructions } from "@/narrarium/unitInstructions";
import { keepFinalChange, loadProseDrafts, promotionChanges, proseBlocks, proseRows, type PromotionRefusal, type ProseBlock, type ProseDraftsView, type ProseRow } from "@/compare/proseCompareModel";
import { hasProposalsInDrafts, moveProposalsOutOfDrafts, runGhostwriterRequest } from "@/narrarium/writingProposals";
import { useSettingsStore } from "@/store/settingsStore";
import { triggerOfficialRepositoryCheckpoint } from "@/store/repositorySyncStore";
import type { BookEntry } from "@/types/settings";

/** The chapter the panel is about. */
export interface ProseDraftsChapter {
  slug: string;
  number?: number;
  title: string;
}

export interface ProseDraftsCompareProps {
  book: BookEntry;
  branch: string;
  /** The chapter: the slug of its folder, its number (from the slug when absent) and its title. */
  chapter: ProseDraftsChapter;
  /** The language of the book: the Director's rationale and the engine's messages are in it. */
  language?: string;
  /** Something was written: the page reads the chapter again. */
  onChanged?: () => void;
  /** Where the drafts of the Synopsis are chosen (`SynopsisDraftsCompare` in the Studio); default: the Studio of the book, at its section. */
  synopsisHref?: string;
  /** «Make it again»: a proposal written from a draft of the Synopsis that was rejected is made again from the active entry (a new editorial run of the chapter). */
  onRemake?: (chapter: ProseDraftsChapter) => void;
  /** Only the proposals of this scene, each with this scene's row only (the page of a scene). */
  scene?: string;
  /** Only this proposal (the Ghostwriter's dialog shows the one it made). */
  only?: string;
  /** A proposal was made again (regenerated or continued): the id of the one to follow. */
  onFollow?: (id: string) => void;
  /** Read the proposals again when it changes (the page made one, used one elsewhere): the cards already shown keep what they say. */
  refreshKey?: unknown;
}

type ProseOutcome =
  | { kind: "kept" | "directorKept" | "conflict" | "nothing" }
  /** An action of the universal comparison (merge, the readers, a regeneration): its words are the bar's (`versionActions.outcome.*`). */
  | { kind: "version"; key: string; params?: Record<string, string>; failed?: boolean }
  | { kind: "used" | "directorUsed"; pending: WritingMaintenanceItem[]; draft: boolean }
  | { kind: "sceneUsed"; scene: string; recheck: boolean; pending: WritingMaintenanceItem[]; draft: boolean }
  | { kind: "refused"; refusal: PromotionRefusal }
  | { kind: "regenerated" | "continued" }
  | { kind: "failed"; message: string };

const WROTE = new Set<ProseOutcome["kind"]>(["kept", "directorKept", "used", "directorUsed", "sceneUsed", "regenerated", "continued", "version"]);
const KIND = {
  added: "compare.prose.added",
  removed: "compare.prose.removed",
  used: "compare.prose.used",
} as const;
const BLOCK: Record<ProseBlock, string> = {
  frozen: "compare.prose.disabled.frozen",
  upstreamStale: "compare.prose.disabled.upstreamStale",
  upstreamPending: "compare.prose.disabled.upstreamPending",
  stale: "compare.prose.disabled.stale",
  identical: "compare.prose.disabled.identical",
  incomplete: "compare.prose.disabled.incomplete",
};
/** Where a draft of the Synopsis the run assumed stands. */
const UPSTREAM_STATUS: Record<string, string> = {
  proposed: "compare.status.proposed",
  kept_current: "compare.status.kept_current",
  adopted: "compare.status.adopted",
  discarded: "compare.status.discarded",
  superseded: "compare.status.superseded",
  stale: "compare.status.stale",
  applied: "compare.status.applied",
  missing: "compare.status.missing",
};
/** What is still to refresh after a proposal is used (it takes an AI call). */
const MAINTENANCE: Record<WritingMaintenanceItem["kind"], string> = {
  summary: "compare.prose.maintenance.summary",
  "chapter-resume": "compare.prose.maintenance.chapterResume",
  "total-resume": "compare.prose.maintenance.totalResume",
  "story-state": "compare.prose.maintenance.storyState",
  plot: "compare.prose.maintenance.plot",
};
const SOURCES: readonly GhostwriterRequestSource[] = ["draft", "script", "final"];

/** A proposal as the panel shows it: `acted` once the author chose something on it here, `settled` once it no longer waits (its card stays, with the outcome). */
type ShownView = ProseDraftsView & { acted?: boolean; settled?: boolean };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function ProseText({ text }: { text: string }) {
  const { t } = useTranslation();
  return text.trim() ? <p data-version-text="" className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p> : <p className="text-sm italic text-muted-foreground">{t("compare.prose.emptyText")}</p>;
}

/** The Ghostwriter request a proposal came from, when it came from one: what to ask again to regenerate or continue it. */
function requestSource(view: ProseDraftsView): GhostwriterRequestSource | null {
  if (view.proposal.origin !== "ghostwriter") return null;
  return SOURCES.find((kind) => view.proposal.sources.some((source) => source.kind === kind)) ?? null;
}

/**
 * The proposals of a chapter's prose that wait for the author's choice (D11: each in its own folder — what an editorial run or a request to the Ghostwriter
 * wrote —, never over the chapter, never in the working drafts), each shown scene by scene next to the text it would replace: the current text on the left,
 * the proposal on the right (one above the other on a phone). The author keeps the current text (no AI), uses the proposal for the whole chapter (one commit,
 * after a confirmation, with what the book derives from its text refreshed from the adopted text) or for one scene, lets the Director choose, regenerates it
 * with a prompt, or compares it again when the current text changed since. Shows nothing when the chapter has no proposal waiting.
 */
export default function ProseDraftsCompare(props: ProseDraftsCompareProps) {
  const { book, branch, chapter, language = "en", onChanged, scene, only, refreshKey } = props;
  const { t } = useTranslation();
  const headingId = useId();
  const store = useMemo(() => createBrowserBookStore(book, branch), [book, branch]);
  const [views, setViews] = useState<ShownView[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "failed" | "missing">("loading");
  const [loadError, setLoadError] = useState("");
  const [legacy, setLegacy] = useState<"none" | "found" | "moving" | "moved" | "failed">("none");
  const [legacyText, setLegacyText] = useState("");
  /** The readers' latest judgement of each proposal (kept in the book: `loadVersionComparisons`). */
  const [readers, setReaders] = useState<Record<string, VersionComparisonRecord>>({});
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const [next, inDrafts, comparisons] = await Promise.all([
        loadProseDrafts(store, chapter.slug, { ...(scene ? { scene } : {}), ...(only ? { only } : {}) }),
        only ? Promise.resolve(false) : hasProposalsInDrafts({ book, branch, chapter: chapter.slug }).catch(() => false),
        loadVersionComparisons(store).catch(() => [] as VersionComparisonRecord[]),
      ]);
      if (mine !== sequence.current) return;
      const judged: Record<string, VersionComparisonRecord> = {};
      for (const record of comparisons) {
        if (record.judge !== "readers" || record.level !== "writing" || record.b.ref.kind !== "candidate") continue;
        const previous = judged[record.b.ref.id];
        if (!previous || previous.created_at < record.created_at) judged[record.b.ref.id] = record;
      }
      // What the readers said is kept in the book; a judgement just made stays shown even before its record is read again.
      setReaders((previous) => ({ ...previous, ...judged }));
      // A proposal chosen here (used, kept away) leaves the list of those that wait: its card stays, settled, with what was done, until the page is left.
      setViews((previous) => {
        const ids = new Set(next.map((view) => view.candidate.id));
        const settled = previous.filter((view) => !ids.has(view.candidate.id) && view.acted).map((view) => ({ ...view, settled: true }));
        return [...next.map((view) => ({ ...view, acted: previous.find((entry) => entry.candidate.id === view.candidate.id)?.acted })), ...settled];
      });
      setLegacy((previous) => (inDrafts ? "found" : previous === "moved" || previous === "failed" ? previous : "none"));
      setStatus("ready");
    } catch (error) {
      if (mine !== sequence.current) return;
      // Without this book's working copy on the device there is nothing to compare here: the page goes on without the panel.
      if (error instanceof LocalWorkingCopyMissingError) setStatus("missing");
      else {
        setLoadError(messageOf(error));
        setStatus("failed");
      }
    }
  }, [store, chapter.slug, scene, only, book, branch]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // A reading that ends after the panel is gone changes nothing (it would only set the state of a panel that is not there).
  useEffect(() => () => { sequence.current += 1; }, []);

  const moveOut = async () => {
    setLegacy("moving");
    try {
      const moved = await moveProposalsOutOfDrafts({ book, branch, chapter: chapter.slug, language });
      const report = moved.reports[0];
      setLegacyText(t("compare.prose.legacy.moved", { proposals: report?.candidates.length ?? 0, restored: report?.restored.length ?? 0, kept: report?.kept.length ?? 0 }));
      setLegacy("moved");
      onChanged?.();
    } catch (error) {
      setLegacyText(messageOf(error));
      setLegacy("failed");
    }
    await load();
  };

  if (status === "missing" || (status === "loading" && !views.length)) return null;
  if (status === "failed") {
    return (
      <section data-prose-drafts="" role="alert" className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm">
        <p className="text-sm font-medium text-destructive">{t("compare.prose.failed")}</p>
        {loadError && <p className="break-words text-xs text-muted-foreground">{loadError}</p>}
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => void load()}><RefreshCw aria-hidden="true" />{t("compare.reload")}</Button>
      </section>
    );
  }
  if (!views.length && legacy === "none") return null;

  const number = chapter.number ?? (Number.parseInt(chapter.slug, 10) || 0);
  return (
    <section data-prose-drafts="" aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm sm:p-5">
      <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold sm:text-lg">
        <GitCompareArrows className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />{t(scene ? "compare.prose.sceneTitle" : "compare.prose.title")}
      </h2>
      {views.some((view) => !view.settled) && <p className="max-w-3xl text-sm text-muted-foreground">{t("compare.prose.intro", { number, title: chapter.title })}</p>}
      {legacy !== "none" && (
        <div data-prose-legacy={legacy} role="note" className="min-w-0 space-y-2 rounded-lg border border-amber-700/40 bg-amber-500/5 p-3 dark:border-amber-300/40">
          <p className="flex items-start gap-2 text-sm font-medium"><FolderInput className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" /><span>{t("compare.prose.legacy.title")}</span></p>
          {legacy === "found" || legacy === "moving" ? (
            <Button type="button" size="sm" variant="outline" data-prose-action="moveOut" className="h-auto min-h-9 whitespace-normal text-left" disabled={legacy === "moving"} onClick={() => void moveOut()}>
              {legacy === "moving" ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FolderInput aria-hidden="true" />}{t("compare.prose.legacy.move")}
            </Button>
          ) : (
            <p role="status" className={`break-words text-xs ${legacy === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{legacy === "failed" ? t("compare.prose.legacy.failed", { message: legacyText }) : legacyText}</p>
          )}
        </div>
      )}
      {views.map((view) => (
        <ProposalCard
          key={view.candidate.id}
          {...props}
          view={view}
          store={store}
          language={language}
          reload={load}
          readers={readers[view.candidate.id] ?? null}
          onReaders={(record) => setReaders((previous) => ({ ...previous, [view.candidate.id]: record }))}
          mergeWith={[
            { ref: { kind: "current" }, label: t("versionActions.merge.current") },
            ...views.filter((other) => other.candidate.id !== view.candidate.id && !other.settled && other.candidate.target === view.candidate.target).map((other) => ({ ref: { kind: "candidate" as const, id: other.candidate.id }, label: `${t("compare.prose.proposal")} · ${other.candidate.createdAt ? formatDateTime(other.candidate.createdAt) : other.candidate.id}` })),
          ]}
          onActed={() => setViews((previous) => previous.map((entry) => (entry.candidate.id === view.candidate.id ? { ...entry, acted: true } : entry)))}
        />
      ))}
    </section>
  );
}

function ProposalCard({ view, book, branch, chapter, language, onChanged, synopsisHref, onRemake, scene, onFollow, store, reload, onActed, readers, onReaders, mergeWith }: ProseDraftsCompareProps & { view: ShownView; store: ReturnType<typeof createBrowserBookStore>; language: string; reload: () => Promise<void>; onActed: () => void; readers: VersionComparisonRecord | null; onReaders: (record: VersionComparisonRecord) => void; mergeWith: readonly VersionMergeOption[] }) {
  const { t } = useTranslation();
  const cardId = useId();
  const origin = useOriginWords();
  const settings = useSettingsStore((state) => state.settings);
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ProseOutcome | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [director, setDirector] = useState<DirectorPanelState | null>(null);
  const [diffs, setDiffs] = useState<ReadonlySet<string>>(new Set());
  const [wholeDiff, setWholeDiff] = useState(false);
  const [reviewed, setReviewed] = useState<Record<string, string> | null>(null);
  const [progress, setProgress] = useState("");
  /** The action of the universal comparison being carried out (its button says so). */
  const [versionBusy, setVersionBusy] = useState<VersionActionId | null>(null);
  const abort = useRef<AbortController | null>(null);
  /** The last use asked: what «Replace my draft» asks again, with the author's word. */
  const lastUse = useRef<{ key: string; by: "author" | "director"; scenes?: { slots: string[]; name: string }; rationale?: string } | null>(null);
  const confirmRef = useRef<HTMLParagraphElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);
  // A new reading of the proposal: what was compared again is compared again on it.
  useEffect(() => setReviewed(null), [view.hash, view.stale.join("\n")]);

  const rows = useMemo(() => proseRows(view, scene), [view, scene]);
  const draftTarget = view.candidate.target === "draft";
  const source = requestSource(view);

  /** One action: nothing else is written meanwhile, and the panel says what the book says after it. */
  const act = async (key: string, run: () => Promise<ProseOutcome>) => {
    if (busy) return;
    setBusy(key);
    setOutcome(null);
    let next: ProseOutcome;
    try {
      next = await run();
    } catch (error) {
      next = error instanceof BookConflictError ? { kind: "conflict" } : { kind: "failed", message: messageOf(error) };
    }
    setOutcome(next);
    setBusy(null);
    // The page reads the book again as soon as the commit is done; this panel reads its proposals again too (this card stays, with its outcome).
    if (WROTE.has(next.kind)) {
      onActed();
      onChanged?.();
      await triggerOfficialRepositoryCheckpoint();
    }
    await reload();
  };

  const promote = (key: string, by: "author" | "director", scenes?: { slots: string[]; name: string }, rationale?: string, replaceDraft?: boolean) => act(key, async () => {
    lastUse.current = { key, by, ...(scenes ? { scenes } : {}), ...(rationale ? { rationale } : {}) };
    const result = await promotionChanges(store, view, { by, now: new Date(), language, ...(scenes ? { scenes: scenes.slots } : {}), ...(reviewed ? { reviewed } : {}), ...(rationale ? { rationale } : {}), ...(replaceDraft ? { replaceDraft: true } : {}) });
    if (result.kind === "refused") return { kind: "refused", refusal: result.refusal };
    const what = scenes ? `the scene ${scenes.slots.join(", ")}` : "the whole chapter";
    await store.commit(result.changes, `Chapter ${view.slug}: ${what} takes the proposal ${view.candidate.id}${by === "director" ? " (the Director's choice)" : ""}`);
    if (by === "director") setDirector(null);
    if (scenes) return { kind: "sceneUsed", scene: scenes.name, recheck: result.promotion.needsChapterRecheck, pending: result.pending, draft: draftTarget };
    return { kind: by === "director" ? "directorUsed" : "used", pending: result.pending, draft: draftTarget };
  });

  const keep = (by: "author" | "director", rationale?: string) => act(by === "director" ? "director" : "keep", async () => {
    await store.commit([keepFinalChange(view, by, new Date(), rationale)], `Chapter ${view.slug}: keep the current text${by === "director" ? " (the Director's choice)" : ""}, the proposal ${view.candidate.id} stays`);
    if (by === "director") setDirector(null);
    return { kind: by === "director" ? "directorKept" : "kept" };
  });

  const askAgain = (mode: "regenerate" | "continue", prompt = "") => act(mode, async () => {
    if (!source) return { kind: "nothing" };
    const controller = new AbortController();
    abort.current = controller;
    setProgress("");
    try {
      const result = await runGhostwriterRequest({
        book,
        branch,
        language,
        signal: controller.signal,
        onScene: (event) => setProgress(t("compare.prose.regenerate.progress", { index: event.index + 1, total: event.total })),
        request: mode === "continue"
          ? { chapter: view.slug, source, target: view.candidate.target, resume: view.candidate.id, ...(view.candidate.ghostwriter ? { ghostwriter: view.candidate.ghostwriter } : {}), ...(view.candidate.prompt ? { prompt: view.candidate.prompt } : {}) }
          : { chapter: view.slug, scenes: view.proposal.slots, source, target: view.candidate.target, replaces: view.candidate.id, ...(view.candidate.ghostwriter ? { ghostwriter: view.candidate.ghostwriter } : {}), ...(prompt.trim() ? { prompt: prompt.trim() } : {}) },
      });
      if (result.status !== "proposed") return { kind: "failed", message: result.error ?? result.problems.join(" ") };
      if (result.candidateId) onFollow?.(result.candidateId);
      return { kind: mode === "continue" ? "continued" : "regenerated" };
    } finally {
      abort.current = null;
      setProgress("");
    }
  });

  // ─── The universal comparison (§8): the readers, a merge, a regeneration of a proposal that is not the Ghostwriter's — the engine's services ─────────
  const host: VersionActionsHost = { book, branch, store, language };
  const unit: VersionUnit = { level: "writing", chapter: view.slug, target: view.candidate.target, ...(scene ? { scenes: [scene] } : {}) };
  const versionAction = (action: VersionActionId, run: () => Promise<ProseOutcome>) => {
    setVersionBusy(action);
    void act(action, async () => {
      try {
        return await run();
      } finally {
        setVersionBusy(null);
        setProgress("");
      }
    });
  };
  const askReaders = () => versionAction("readers", async (): Promise<ProseOutcome> => {
    const record = await runVersionReaders(host, { unit, a: { kind: "current" }, b: { kind: "candidate", id: view.candidate.id }, by: "author" }, (event) => {
      if (event.status === "started") setProgress(t("versionActions.progress.readers", { index: event.index + 1, total: event.total }));
    });
    onReaders(record);
    return record.status === "failed" ? { kind: "version", key: "readersFailed", params: { message: record.judgements.map((judgement) => judgement.error).filter(Boolean).join(" ") }, failed: true } : { kind: "version", key: "readers" };
  });
  const merge = (ask: VersionMergeAsk) => versionAction("merge", async (): Promise<ProseOutcome> => {
    const result = await runVersionMerge(host, { unit, a: ask.a, b: { kind: "candidate", id: view.candidate.id }, prompt: ask.prompt, mode: ask.mode, by: "author" }, (event) => {
      if (event.status === "started") setProgress(event.step === "materialize" && event.part ? t("versionActions.progress.materializePart", { part: event.part }) : t(`versionActions.progress.${event.step}`));
    });
    if (result.candidate?.id) onFollow?.(result.candidate.id);
    switch (result.status) {
      case "completed":
        return { kind: "version", key: "merged" };
      case "incomplete":
        return { kind: "version", key: "mergedIncomplete", params: { problems: result.problems.join(" ") }, failed: true };
      case "needs_author":
        return { kind: "version", key: "needsAuthor", params: { reasons: result.problems.join(" ") } };
      case "stale":
        return { kind: "version", key: "mergeStale", failed: true };
      default:
        return { kind: "version", key: "mergeFailed", params: { message: result.error ?? "" }, failed: true };
    }
  });
  const regenerate = (prompt: string) => {
    // A proposal of the Ghostwriter is asked again from what it was made from (its draft, its Script); any other is made again by the universal regeneration.
    if (source) return void askAgain("regenerate", prompt);
    versionAction("regenerate", async (): Promise<ProseOutcome> => {
      setProgress(t("versionActions.progress.regenerate"));
      const result = await runVersionRegeneration(host, { unit, candidate: { kind: "candidate", id: view.candidate.id }, prompt, by: "author" });
      if (result.candidate?.id) onFollow?.(result.candidate.id);
      return result.status === "completed" || result.status === "stale" ? { kind: "version", key: "regenerated" } : { kind: "version", key: "regenerateFailed", params: { message: result.error ?? result.problems.join(" ") }, failed: true };
    });
  };

  const askDirector = async () => {
    if (busy) return;
    setOutcome(null);
    setDirector({ status: "asking" });
    let constitution = { constitution: "", constraints: "" };
    try {
      const files = store.readMany ? await store.readMany([...CONSTITUTION_FILES]) : [];
      constitution = constitutionOf((path) => files.find((file) => file.path === path)?.content ?? null, language);
    } catch {
      // The Director chooses on the two versions alone when the book's Constitution cannot be read.
    }
    // The author's persistent instructions of the chapter and of the proposal's scenes (B32): what neither version may break.
    const instructions = await versionUnitInstructions(async (path) => (await store.read(path))?.content ?? null, unit, view.proposal.scenes.map((entry) => entry.slot)).catch(() => "");
    const answer = await askDirectorVersionChoice({ settings, current: view.texts.current, draft: view.texts.draft, language, seed: view.candidate.id, ...(constitution.constitution ? { constitution: constitution.constitution } : {}), ...(constitution.constraints ? { constraints: constitution.constraints } : {}), ...(instructions ? { instructions } : {}), label: "compare:director-choice:prose" });
    setDirector(answer);
    // The Director's choice is persisted with the comparison (a record of its own): applying it stays the author's click.
    if (answer.status === "ready") await keepDirectorChoice(host, { unit, a: { kind: "current" }, b: { kind: "candidate", id: view.candidate.id }, choice: answer.choice, pairing: { seed: view.candidate.id, blind: true } }).catch(() => undefined);
  };

  const applyDirector = () => {
    if (director?.status !== "ready") return;
    const choice = director.choice;
    if (choice.choice === "current") void keep("director", choice.rationale);
    else if (choice.choice === "draft") void promote("director", "director", undefined, choice.rationale);
  };

  const blocks = proseBlocks({ ...view, stale: reviewed ? [] : view.stale });
  const frozen = blocks.includes("frozen");
  const incomplete = blocks.includes("incomplete");
  const upstream = view.upstream;
  const upstreamState = upstream && upstream.state !== "clear" ? upstream.state : null;
  const changed = rows.filter((row) => (row.kind === "pair" || row.kind === "chapter") && !row.identical).length;
  const created = rows.filter((row) => row.kind === "added").length;
  const choice = director?.status === "ready" ? director.choice.choice : null;
  // The Director's choice of the proposal is applied only where the author could use it herself.
  const firstBlock = blocks.find((block) => block !== "identical");
  const directorBlocked = choice === "draft" && firstBlock ? t(BLOCK[firstBlock]) : null;
  const studio = synopsisHref ?? `/app/books/${encodeURIComponent(book.id)}/planning/studio#synopsis-drafts`;
  const badge = view.state === "failed" ? "failed" : upstreamState === "stale" || (view.stale.length && !reviewed) ? "stale" : view.kept ? "kept" : upstreamState === "pending" ? "upstream" : "pending";
  const meta = [
    t("compare.meta.origin", { origin: origin(view.candidate.origin) }),
    view.candidate.ghostwriter ? t("compare.prose.meta.ghostwriter", { name: view.candidate.ghostwriter }) : null,
    view.candidate.run ? t("compare.meta.run", { run: view.candidate.run }) : null,
    view.candidate.round ? t("compare.meta.round", { round: view.candidate.round }) : null,
    view.candidate.createdAt ? t("compare.meta.created", { date: formatDateTime(view.candidate.createdAt) }) : null,
    draftTarget ? t("compare.prose.meta.forDraft") : null,
  ].filter(Boolean).join(" · ");
  const columns = draftTarget ? { left: t("compare.prose.workingDraft"), right: t("compare.prose.proposal") } : { left: t("compare.prose.final"), right: t("compare.prose.proposal") };

  const pendingText = (pending: WritingMaintenanceItem[]) => (pending.length ? t("compare.prose.maintenance.title", { items: [...new Set(pending.map((item) => t(MAINTENANCE[item.kind])))].join(", ") }) : "");
  const outcomeText = (() => {
    if (!outcome) return "";
    switch (outcome.kind) {
      case "kept":
        return t("compare.prose.outcome.kept");
      case "directorKept":
        return t("compare.prose.outcome.directorKept");
      case "used":
        return [t(outcome.draft ? "compare.prose.outcome.usedDraft" : "compare.prose.outcome.used"), pendingText(outcome.pending)].filter(Boolean).join(" ");
      case "directorUsed":
        return [t("compare.prose.outcome.directorUsed"), pendingText(outcome.pending)].filter(Boolean).join(" ");
      case "sceneUsed":
        return [t("compare.prose.outcome.sceneUsed", { scene: outcome.scene }), outcome.recheck ? t("compare.prose.outcome.recheck") : "", pendingText(outcome.pending)].filter(Boolean).join(" ");
      case "regenerated":
        return t("compare.prose.outcome.regenerated");
      case "version":
        return t(`versionActions.outcome.${outcome.key}`, outcome.params ?? {});
      case "continued":
        return t("compare.prose.outcome.continued");
      case "nothing":
        return t("compare.prose.outcome.nothing");
      case "conflict":
        return t("compare.prose.outcome.conflict");
      case "refused":
        switch (outcome.refusal.kind) {
          case "stale":
            return t("compare.prose.refused.stale", { paths: outcome.refusal.paths.join(", ") });
          case "changed":
            return t("compare.prose.refused.changed");
          case "frozen":
            return t("compare.prose.refused.frozen");
          case "upstream":
            return [t(outcome.refusal.state === "stale" ? "compare.prose.refused.upstreamStale" : "compare.prose.refused.upstreamPending"), outcome.refusal.reason].filter(Boolean).join(" ");
          case "not_found":
            return t("compare.prose.refused.notFound");
          case "applied":
            return t("compare.prose.refused.applied");
          case "conflict":
            return t("compare.prose.outcome.conflict");
          case "invalid":
            return t("compare.prose.refused.blocked", { reasons: outcome.refusal.message });
          case "draft_exists":
            return t("compare.prose.refused.draftExists", { paths: outcome.refusal.paths.join(", ") });
          default:
            return t("compare.prose.refused.blocked", { reasons: outcome.refusal.messages.join(" ") });
        }
      default:
        return t("compare.prose.outcome.failed", { message: outcome.message });
    }
  })();
  const failure = outcome && (outcome.kind === "conflict" || outcome.kind === "refused" || outcome.kind === "failed" || (outcome.kind === "version" && outcome.failed));
  const toggleDiff = (key: string) => setDiffs((previous) => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const sceneReason = (row: ProseRow): ProseBlock | null => (incomplete ? "incomplete" : frozen ? "frozen" : upstreamState === "stale" ? "upstreamStale" : upstreamState === "pending" ? "upstreamPending" : row.stale && !reviewed ? "stale" : row.identical ? "identical" : null);
  const staleNow = view.stale.length > 0 && !reviewed;

  const outcomeBlock = outcome && (
    <div className="space-y-1">
      <p ref={outcomeRef} tabIndex={-1} role="status" data-prose-outcome={outcome.kind} className={`break-words rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${failure ? "text-destructive" : ""}`}>{outcomeText}</p>
      {outcome.kind === "refused" && outcome.refusal.kind === "draft_exists" && lastUse.current && (
        <Button type="button" size="sm" data-prose-action="replaceDraft" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null} onClick={() => { const last = lastUse.current!; void promote(last.key, last.by, last.scenes, last.rationale, true); }}>
          <Check aria-hidden="true" />{t("compare.prose.actions.replaceDraft")}
        </Button>
      )}
      {(outcome.kind === "conflict" || outcome.kind === "refused") && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => { setOutcome(null); void reload(); }}>
          <RefreshCw aria-hidden="true" />{t("compare.reload")}
        </Button>
      )}
    </div>
  );
  // A proposal chosen here: what was done stays shown where the author did it; nothing more to choose.
  if (view.settled) {
    return (
      <article data-prose-proposal={view.candidate.id} data-prose-settled="" aria-labelledby={`${cardId}-title`} className="min-w-0 space-y-2 rounded-xl border border-layer bg-background/60 p-3 sm:p-4">
        <h3 id={`${cardId}-title`} className="text-sm font-semibold">{t("compare.prose.card", { date: view.candidate.createdAt ? formatDateTime(view.candidate.createdAt) : view.candidate.id })}</h3>
        <p data-prose-meta="" className="break-words text-xs text-muted-foreground">{meta}</p>
        {outcomeBlock}
      </article>
    );
  }

  return (
    <article data-prose-proposal={view.candidate.id} aria-labelledby={`${cardId}-title`} className="min-w-0 space-y-3 rounded-xl border border-layer bg-background/60 p-3 sm:p-4">
      <h3 id={`${cardId}-title`} className="text-sm font-semibold">{t("compare.prose.card", { date: view.candidate.createdAt ? formatDateTime(view.candidate.createdAt) : view.candidate.id })}</h3>
      <p data-prose-meta="" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant="outline" data-prose-badge={badge} className={`gap-1 ${badge === "kept" ? "border-layer text-foreground" : badge === "failed" ? "border-destructive/50 text-destructive" : "border-amber-700/50 text-amber-900 dark:border-amber-300/60 dark:text-amber-200"}`}>
          {badge === "kept" ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : badge === "stale" || badge === "failed" ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : badge === "upstream" ? <Hourglass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          {t(badge === "kept" ? "compare.prose.state.kept" : badge === "failed" ? "compare.prose.state.failed" : badge === "stale" ? "compare.prose.state.stale" : badge === "upstream" ? "compare.prose.state.upstream" : "compare.prose.state.pending")}
        </Badge>
        <span className="break-words">{meta}</span>
      </p>
      {view.candidate.prompt && <p data-prose-prompt="" className="break-words text-xs text-muted-foreground">{t("compare.prose.meta.prompt", { prompt: view.candidate.prompt })}</p>}
      {view.kept && (
        <p data-prose-kept="" className="break-words text-xs text-muted-foreground">
          {t("compare.prose.keptBy", { who: t(view.kept.by === "director" ? "compare.history.who.director" : "compare.history.who.author"), date: formatDateTime(view.kept.at) })}
          {view.kept.rationale ? ` — ${view.kept.rationale}` : ""}
        </p>
      )}
      {view.candidate.error && <p data-prose-error="" className="break-words text-xs text-destructive">{t("compare.prose.stopped", { message: view.candidate.error })}</p>}
      {upstream && upstreamState && (
        <div data-prose-upstream={upstreamState} role="note" className="min-w-0 space-y-2 rounded-lg border border-amber-700/40 bg-amber-500/5 p-3 dark:border-amber-300/40">
          <p className="flex items-start gap-2 text-sm font-medium">
            {upstreamState === "stale" ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <Hourglass className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
            <span>{t(upstreamState === "stale" ? "compare.prose.upstream.staleTitle" : "compare.prose.upstream.pendingTitle")}</span>
          </p>
          {upstream.upstream.length > 0 && (
            <ul className="space-y-0.5 text-sm">
              {upstream.upstream.map((entry) => (
                <li key={entry.candidate} data-prose-upstream-candidate={entry.candidate} className="break-words">
                  <span className="font-medium">{entry.chapter !== undefined ? t("compare.synopsis.chapter", { number: entry.chapter }) : t("compare.synopsis.book")}</span>
                  {" · "}{t(UPSTREAM_STATUS[entry.status] ?? "compare.status.missing")}
                  {" · "}<span className="text-xs text-muted-foreground">{entry.candidate}</span>
                </li>
              ))}
            </ul>
          )}
          {upstream.reason && <p data-prose-upstream-reason="" className="break-words text-xs text-muted-foreground">{upstream.reason}</p>}
          {upstreamState === "pending" ? (
            <Link to={studio} className="inline-flex min-h-9 items-center text-sm font-medium text-primary underline-offset-4 hover:underline">{t("compare.prose.upstream.open")}</Link>
          ) : onRemake ? (
            <Button type="button" size="sm" data-prose-action="remake" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null} onClick={() => onRemake(chapter)}>
              <RotateCcw aria-hidden="true" />{t("compare.prose.actions.remake")}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">{t("compare.prose.upstream.remakeHint")}</p>
          )}
        </div>
      )}
      <VersionActionBar
        label={t("compare.prose.actions.label")}
        level="writing"
        actionAttribute="data-prose-action"
        labels={{ keep: t("compare.prose.actions.keep"), use: t(draftTarget ? "compare.prose.actions.useAllDraft" : "compare.prose.actions.useAll"), director: t("compare.actions.director") }}
        actions={{
          keep: { disabled: Boolean(view.kept) || incomplete },
          use: { hidden: Boolean(scene), disabled: blocks.length > 0 },
          director: { disabled: view.identical || incomplete || director?.status === "asking" },
          readers: { disabled: view.identical || incomplete },
          regenerate: { hidden: incomplete },
          merge: { disabled: incomplete || mergeWith.length === 0 },
        }}
        busy={versionBusy}
        disabled={busy !== null}
        mergeWith={mergeWith}
        onKeep={() => void keep("author")}
        onUse={() => setConfirming(true)}
        onDirector={() => void askDirector()}
        onReaders={askReaders}
        onRegenerate={regenerate}
        onMerge={merge}
      >
        {source && incomplete && (
          <Button type="button" size="sm" data-prose-action="continue" className="h-auto min-h-10 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy !== null} onClick={() => void askAgain("continue")}>
            <Play aria-hidden="true" />{t("compare.prose.actions.continue")}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" data-prose-action="diff" className="h-auto min-h-10 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" aria-expanded={wholeDiff} onClick={() => setWholeDiff((open) => !open)}>
          <GitCompare aria-hidden="true" />{t(wholeDiff ? "compare.actions.hideDiff" : "compare.actions.diff")}
        </Button>
      </VersionActionBar>
      {view.kept && <p data-prose-reason="kept" className="break-words text-xs text-muted-foreground">{t("compare.prose.disabled.kept")}</p>}
      {blocks.map((block) => (
        <div key={block} data-prose-reason={block} className="space-y-0.5 text-xs text-muted-foreground">
          <p className="break-words">{t(BLOCK[block])}</p>
          {block === "stale" && <p className="break-words">{t("compare.prose.stale", { count: view.stale.length, paths: view.stale.join(", ") })}</p>}
        </div>
      ))}
      {staleNow && !frozen && !upstreamState && !incomplete && (
        <Button type="button" size="sm" variant="outline" data-prose-action="compareAgain" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null} onClick={() => setReviewed(Object.fromEntries(view.stale.flatMap((path) => (view.current[path] ? [[path, view.current[path]]] : []))))}>
          <GitCompare aria-hidden="true" />{t("compare.prose.actions.compareAgain")}
        </Button>
      )}
      {reviewed && view.stale.length > 0 && <p data-prose-reviewed="" role="status" className="break-words text-xs text-muted-foreground">{t("compare.prose.reviewed")}</p>}

      {confirming && (
        <div data-prose-confirm="" role="group" aria-labelledby={`${cardId}-confirm`} className="space-y-2 rounded-lg border border-primary/40 p-3">
          <p id={`${cardId}-confirm`} ref={confirmRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t(draftTarget ? "compare.prose.confirm.textDraft" : "compare.prose.confirm.text", { changed, created })}</p>
          <p className="text-xs text-muted-foreground">{t(draftTarget ? "compare.prose.confirm.keptDraft" : "compare.prose.confirm.kept")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null} onClick={() => { setConfirming(false); void promote("whole", "author"); }}>
              {t("compare.prose.confirm.button")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => setConfirming(false)}>{t("compare.prose.confirm.cancel")}</Button>
          </div>
        </div>
      )}

      {director && (
        <DirectorRecommendation state={director} applying={busy === "director"} blocked={directorBlocked} onApply={applyDirector} onRetry={() => void askDirector()} onClose={() => setDirector(null)} />
      )}
      {readers && <VersionReadersPanel record={readers} />}

      {wholeDiff && (
        <div data-prose-diff="chapter" className="min-w-0 space-y-1 rounded-lg border border-layer p-3">
          <p className="text-sm font-semibold">{t("compare.prose.diffTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("compare.diff.legend")}</p>
          {view.identical ? <p className="text-sm">{t("compare.diff.same")}</p> : <FileDiff previous={view.texts.current} next={view.texts.draft} className="max-h-[32rem]" />}
        </div>
      )}

      <ol data-prose-scenes="" className="space-y-3" aria-label={t("compare.prose.scenes")}>
        {rows.map((row) => {
          const reason = sceneReason(row);
          const open = diffs.has(row.key);
          return (
            <li key={`${row.kind}-${row.key}`} data-prose-scene={row.key} data-prose-kind={row.kind} className="min-w-0 space-y-2 rounded-xl border border-layer bg-background/60 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="min-w-0 break-words text-sm font-semibold">
                  {row.kind === "chapter" ? t("compare.prose.chapterText") : t("compare.prose.scene", { number: row.number, title: row.title || t("compare.prose.untitled") })}
                </h4>
                {(row.kind === "added" || row.kind === "removed" || row.kind === "used") && <Badge variant="outline">{t(KIND[row.kind])}</Badge>}
                {row.moved && <Badge variant="outline">{t("compare.prose.moved", { from: row.moved.from, to: row.moved.to })}</Badge>}
                {row.identical && row.kind !== "used" && <Badge variant="outline">{t("compare.prose.identical")}</Badge>}
                {row.stale && !reviewed && <Badge variant="outline" className="border-amber-700/50 text-amber-900 dark:border-amber-300/60 dark:text-amber-200">{t("compare.prose.sceneStale")}</Badge>}
              </div>
              {row.draft?.summary && <p data-prose-summary="" className="break-words text-xs text-muted-foreground">{t("compare.prose.summary", { summary: row.draft.summary })}</p>}
              <SideBySide
                kind="prose"
                left={{ version: "final", label: columns.left, children: row.final ? <ProseText text={row.final.body} /> : <p className="text-sm italic text-muted-foreground">{t(draftTarget ? "compare.prose.noWorkingDraft" : "compare.prose.noFinal")}</p> }}
                right={{ version: "draft", label: columns.right, children: row.draft ? <ProseText text={row.draft.body} /> : <p className="text-sm italic text-muted-foreground">{t(row.kind === "used" ? "compare.prose.usedHint" : "compare.prose.noDraft")}</p> }}
              />
              {row.draft && (
                <div className="flex flex-wrap gap-2">
                  {row.kind !== "chapter" && (
                    <Button type="button" size="sm" variant={scene ? "default" : "outline"} data-prose-scene-action="use" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null || reason !== null} onClick={() => void promote(row.key, "author", { slots: [row.key], name: row.title || row.key })}>
                      <Check aria-hidden="true" />{t(draftTarget ? "compare.prose.actions.useSceneDraft" : "compare.prose.actions.useScene")}
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="ghost" data-prose-scene-action="diff" className="h-auto min-h-9 whitespace-normal text-left" aria-expanded={open} onClick={() => toggleDiff(row.key)}>
                    <GitCompare aria-hidden="true" />{t(open ? "compare.actions.hideDiff" : "compare.actions.diff")}
                  </Button>
                </div>
              )}
              {row.draft && row.kind !== "chapter" && reason === "stale" && <p className="break-words text-xs text-muted-foreground">{t("compare.prose.disabled.sceneStale")}</p>}
              {open && row.draft && (
                <div data-prose-diff={row.key} className="min-w-0 space-y-1">
                  {row.identical ? <p className="text-sm">{t("compare.diff.same")}</p> : <FileDiff previous={row.final?.body ?? ""} next={row.draft.body} className="max-h-80" />}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {busy !== null && (
        <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>{progress || t("compare.actions.working")}</span>
          {abort.current && (
            <Button type="button" size="sm" variant="ghost" data-prose-action="stop" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => abort.current?.abort()}>
              <Square aria-hidden="true" />{t("compare.prose.regenerate.stop")}
            </Button>
          )}
        </div>
      )}
      {outcomeBlock}
    </article>
  );
}

export { ProseDraftsCompare };
