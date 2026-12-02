import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, CheckCircle2, Clapperboard, Clock, GitCompare, GitCompareArrows, Hourglass, Loader2, RefreshCw, RotateCcw, Undo2 } from "lucide-react";
import { recordAppliedChangeSet, BookConflictError } from "narrarium-engine";
import "@/i18n/compare";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FileDiff } from "@/components/diff/DiffView";
import { DirectorRecommendation, type DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import { SideBySide, useOriginWords } from "@/components/compare/VersionColumns";
import { LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { formatDateTime } from "@/autopilot/format";
import { CONSTITUTION_FILES, constitutionOf } from "@/compare/constitution";
import { askDirectorVersionChoice } from "@/compare/directorChoice";
import { keepFinalChange, loadProseDrafts, promotionChanges, proseBlocks, proseRows, type PromotionRefusal, type ProseBlock, type ProseDraftsView, type ProseRow } from "@/compare/proseCompareModel";
import { useSettingsStore } from "@/store/settingsStore";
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
  /** «Make it again»: a draft written from a draft of the Synopsis that was rejected is made again from the active entry (a new editorial run of the chapter). */
  onRemake?: (chapter: ProseDraftsChapter) => void;
}

type ProseOutcome =
  | { kind: "kept" | "directorKept" | "conflict" | "nothing" }
  | { kind: "used" | "directorUsed" }
  | { kind: "sceneUsed"; scene: string; recheck: boolean }
  | { kind: "refused"; refusal: PromotionRefusal }
  | { kind: "failed"; message: string };

const WROTE = new Set<ProseOutcome["kind"]>(["kept", "directorKept", "used", "directorUsed", "sceneUsed"]);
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function ProseText({ text }: { text: string }) {
  const { t } = useTranslation();
  return text.trim() ? <p data-version-text="" className="whitespace-pre-wrap break-words text-sm leading-relaxed">{text}</p> : <p className="text-sm italic text-muted-foreground">{t("compare.prose.emptyText")}</p>;
}

/**
 * A draft of the chapter's prose that waits for the author's choice (what an editorial run wrote in `drafts/`, never over the chapter), shown scene by scene
 * next to the chapter: the final on the left, the draft on the right (one above the other on a phone). The author keeps the final, uses the draft for the
 * whole chapter (one commit, after a confirmation; refused when a final changed since or the chapter is frozen) or for one scene, or lets the Director choose.
 * Shows nothing when the chapter's drafts hold no such draft.
 */
export default function ProseDraftsCompare({ book, branch, chapter, language = "en", onChanged, synopsisHref, onRemake }: ProseDraftsCompareProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const origin = useOriginWords();
  const settings = useSettingsStore((state) => state.settings);
  const store = useMemo(() => createBrowserBookStore(book, branch), [book, branch]);
  const [view, setView] = useState<ProseDraftsView | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed" | "missing">("loading");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ProseOutcome | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [director, setDirector] = useState<DirectorPanelState | null>(null);
  const [diffs, setDiffs] = useState<ReadonlySet<string>>(new Set());
  const [wholeDiff, setWholeDiff] = useState(false);
  const sequence = useRef(0);
  const confirmRef = useRef<HTMLParagraphElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);

  const load = useCallback(async () => {
    const mine = ++sequence.current;
    try {
      const next = await loadProseDrafts(store, chapter.slug);
      if (mine !== sequence.current) return;
      setView(next);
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
  }, [store, chapter.slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => (view ? proseRows(view) : []), [view]);

  /** One action: nothing else is written meanwhile, and the panel says what the book says after it. */
  const act = async (key: string, run: (current: ProseDraftsView) => Promise<ProseOutcome>) => {
    if (!view || busy) return;
    setBusy(key);
    setOutcome(null);
    let next: ProseOutcome;
    try {
      next = await run(view);
    } catch (error) {
      next = error instanceof BookConflictError ? { kind: "conflict" } : { kind: "failed", message: messageOf(error) };
    }
    setOutcome(next);
    setBusy(null);
    // The page reads the book again as soon as the commit is done; this panel reads its drafts again too.
    if (WROTE.has(next.kind)) onChanged?.();
    await load();
  };

  const promote = (key: string, by: "author" | "director", scenes?: { slots: string[]; name: string }) => act(key, async (current) => {
    const result = await promotionChanges(store, current, { by, now: new Date(), language, ...(scenes ? { scenes: scenes.slots } : {}) });
    if (result.kind === "refused") return { kind: "refused", refusal: result.refusal };
    if (!result.promotion.changes.length) return { kind: "nothing" };
    const what = scenes ? `the scene ${scenes.slots.join(", ")}` : "the whole chapter";
    // The promotion is a ChangeSet of the book: its record and the archive of the finals it replaced go with it, so that it is listed and undone.
    const message = `Chapter ${current.slug}: ${what} takes the draft ${current.candidate.id}${by === "director" ? " (the Director's choice)" : ""}`;
    await store.commit(await recordAppliedChangeSet(store, result.promotion.changes, { title: message, reason: message, by, now: new Date(), draftRefs: [current.candidate.id] }), message);
    if (by === "director") setDirector(null);
    if (scenes) return { kind: "sceneUsed", scene: scenes.name, recheck: result.promotion.needsChapterRecheck };
    return { kind: by === "director" ? "directorUsed" : "used" };
  });

  const keep = (by: "author" | "director", rationale?: string) => act(by === "director" ? "director" : "keep", async (current) => {
    await store.commit([keepFinalChange(current, by, new Date(), rationale)], `Chapter ${current.slug}: keep the final${by === "director" ? " (the Director's choice)" : ""}, the draft ${current.candidate.id} stays in the drafts`);
    if (by === "director") setDirector(null);
    return { kind: by === "director" ? "directorKept" : "kept" };
  });

  const askDirector = async () => {
    if (!view || busy) return;
    setOutcome(null);
    setDirector({ status: "asking" });
    let constitution = { constitution: "", constraints: "" };
    try {
      const files = store.readMany ? await store.readMany([...CONSTITUTION_FILES]) : [];
      constitution = constitutionOf((path) => files.find((file) => file.path === path)?.content ?? null, language);
    } catch {
      // The Director chooses on the two versions alone when the book's Constitution cannot be read.
    }
    setDirector(await askDirectorVersionChoice({ settings, current: view.texts.current, draft: view.texts.draft, language, seed: view.candidate.id, ...(constitution.constitution ? { constitution: constitution.constitution } : {}), ...(constitution.constraints ? { constraints: constitution.constraints } : {}), label: "compare:director-choice:prose" }));
  };

  const applyDirector = () => {
    if (director?.status !== "ready") return;
    const choice = director.choice;
    if (choice.choice === "current") void keep("director", choice.rationale);
    else if (choice.choice === "draft") void promote("director", "director");
  };

  if (status === "missing" || (status === "loading" && !view)) return null;
  if (status === "failed") {
    return (
      <section data-prose-drafts="" role="alert" className="space-y-2 rounded-2xl border border-layer bg-card p-4">
        <p className="text-sm font-medium text-destructive">{t("compare.prose.failed")}</p>
        {loadError && <p className="break-words text-xs text-muted-foreground">{loadError}</p>}
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => void load()}><RefreshCw aria-hidden="true" />{t("compare.reload")}</Button>
      </section>
    );
  }
  if (!view && !outcome) return null;

  const blocks = view ? proseBlocks(view) : [];
  const frozen = blocks.includes("frozen");
  const upstream = view?.upstream ?? null;
  const upstreamState = upstream && upstream.state !== "clear" ? upstream.state : null;
  const changed = rows.filter((row) => (row.kind === "pair" || row.kind === "chapter") && !row.identical).length;
  const created = rows.filter((row) => row.kind === "added").length;
  const choice = director?.status === "ready" ? director.choice.choice : null;
  // The Director's choice of the draft is applied only where the author could use it herself.
  const firstBlock = blocks.find((block) => block !== "identical");
  const directorBlocked = choice === "draft" && firstBlock ? t(BLOCK[firstBlock]) : null;
  const number = chapter.number ?? (Number.parseInt(chapter.slug, 10) || 0);
  const studio = synopsisHref ?? `/app/books/${encodeURIComponent(book.id)}/planning/studio#synopsis-drafts`;
  const badge = !view ? "pending" : upstreamState === "stale" ? "stale" : view.kept ? "kept" : upstreamState === "pending" ? "upstream" : "pending";
  const meta = view
    ? [
      t("compare.meta.origin", { origin: origin(view.candidate.origin) }),
      view.candidate.run ? t("compare.meta.run", { run: view.candidate.run }) : null,
      view.candidate.round ? t("compare.meta.round", { round: view.candidate.round }) : null,
      view.candidate.createdAt ? t("compare.meta.created", { date: formatDateTime(view.candidate.createdAt) }) : null,
    ].filter(Boolean).join(" · ")
    : "";

  const outcomeText = (() => {
    if (!outcome) return "";
    switch (outcome.kind) {
      case "kept":
        return t("compare.prose.outcome.kept");
      case "directorKept":
        return t("compare.prose.outcome.directorKept");
      case "used":
        return t("compare.prose.outcome.used");
      case "directorUsed":
        return t("compare.prose.outcome.directorUsed");
      case "sceneUsed":
        return [t("compare.prose.outcome.sceneUsed", { scene: outcome.scene }), outcome.recheck ? t("compare.prose.outcome.recheck") : ""].filter(Boolean).join(" ");
      case "nothing":
        return t("compare.prose.outcome.nothing");
      case "conflict":
        return t("compare.prose.outcome.conflict");
      case "refused":
        switch (outcome.refusal.kind) {
          case "stale":
            return t("compare.prose.refused.stale", { paths: outcome.refusal.paths.join(", ") });
          case "frozen":
            return t("compare.prose.refused.frozen");
          case "upstream":
            return [t(outcome.refusal.state === "stale" ? "compare.prose.refused.upstreamStale" : "compare.prose.refused.upstreamPending"), outcome.refusal.reason].filter(Boolean).join(" ");
          case "notFound":
            return t("compare.prose.refused.notFound");
          default:
            return t("compare.prose.refused.blocked", { reasons: outcome.refusal.messages.join(" ") });
        }
      default:
        return t("compare.prose.outcome.failed", { message: outcome.message });
    }
  })();
  const failure = outcome && (outcome.kind === "conflict" || outcome.kind === "refused" || outcome.kind === "failed");
  const toggleDiff = (key: string) => setDiffs((previous) => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const sceneReason = (row: ProseRow): ProseBlock | null => (frozen ? "frozen" : upstreamState === "stale" ? "upstreamStale" : upstreamState === "pending" ? "upstreamPending" : row.stale ? "stale" : row.identical ? "identical" : null);

  return (
    <section data-prose-drafts="" aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-2xl border border-primary/30 bg-card p-4 shadow-sm sm:p-5">
      <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold sm:text-lg">
        <GitCompareArrows className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />{t("compare.prose.title")}
      </h2>
      {view && (
        <>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("compare.prose.intro", { number, title: chapter.title })}</p>
          <p data-prose-meta="" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <Badge variant="outline" data-prose-badge={badge} className={`gap-1 ${badge === "kept" ? "border-layer text-foreground" : "border-amber-700/50 text-amber-900 dark:border-amber-300/60 dark:text-amber-200"}`}>
              {badge === "kept" ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : badge === "stale" ? <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : badge === "upstream" ? <Hourglass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              {t(badge === "kept" ? "compare.prose.state.kept" : badge === "stale" ? "compare.prose.state.stale" : badge === "upstream" ? "compare.prose.state.upstream" : "compare.prose.state.pending")}
            </Badge>
            <span className="break-words">{meta}</span>
          </p>
          {view.kept && (
            <p data-prose-kept="" className="break-words text-xs text-muted-foreground">
              {t("compare.prose.keptBy", { who: t(view.kept.by === "director" ? "compare.history.who.director" : "compare.history.who.author"), date: formatDateTime(view.kept.at) })}
              {view.kept.rationale ? ` — ${view.kept.rationale}` : ""}
            </p>
          )}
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
          <div role="group" aria-label={t("compare.prose.actions.label")} className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" data-prose-action="keep" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null || Boolean(view.kept)} onClick={() => void keep("author")}>
              <Undo2 aria-hidden="true" />{t("compare.prose.actions.keep")}
            </Button>
            <Button type="button" size="sm" data-prose-action="useAll" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null || blocks.length > 0} aria-expanded={confirming} onClick={() => setConfirming(true)}>
              <Check aria-hidden="true" />{t("compare.prose.actions.useAll")}
            </Button>
            <Button type="button" size="sm" variant="outline" data-prose-action="director" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null || view.identical || director?.status === "asking"} onClick={() => void askDirector()}>
              <Clapperboard aria-hidden="true" />{t("compare.actions.director")}
            </Button>
            <Button type="button" size="sm" variant="ghost" data-prose-action="diff" className="h-auto min-h-9 whitespace-normal text-left" aria-expanded={wholeDiff} onClick={() => setWholeDiff((open) => !open)}>
              <GitCompare aria-hidden="true" />{t(wholeDiff ? "compare.actions.hideDiff" : "compare.actions.diff")}
            </Button>
          </div>
          {view.kept && <p data-prose-reason="kept" className="break-words text-xs text-muted-foreground">{t("compare.prose.disabled.kept")}</p>}
          {blocks.map((block) => (
            <div key={block} data-prose-reason={block} className="space-y-0.5 text-xs text-muted-foreground">
              <p className="break-words">{t(BLOCK[block])}</p>
              {block === "stale" && <p className="break-words">{t("compare.prose.stale", { count: view.stale.length, paths: view.stale.join(", ") })}</p>}
            </div>
          ))}

          {confirming && (
            <div data-prose-confirm="" role="group" aria-labelledby={`${headingId}-confirm`} className="space-y-2 rounded-lg border border-primary/40 p-3">
              <p id={`${headingId}-confirm`} ref={confirmRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("compare.prose.confirm.text", { changed, created })}</p>
              <p className="text-xs text-muted-foreground">{t("compare.prose.confirm.kept")}</p>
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
                    <h3 className="min-w-0 break-words text-sm font-semibold">
                      {row.kind === "chapter" ? t("compare.prose.chapterText") : t("compare.prose.scene", { number: row.number, title: row.title || t("compare.prose.untitled") })}
                    </h3>
                    {(row.kind === "added" || row.kind === "removed" || row.kind === "used") && <Badge variant="outline">{t(KIND[row.kind])}</Badge>}
                    {row.moved && <Badge variant="outline">{t("compare.prose.moved", { from: row.moved.from, to: row.moved.to })}</Badge>}
                    {row.identical && <Badge variant="outline">{t("compare.prose.identical")}</Badge>}
                    {row.stale && <Badge variant="outline" className="border-amber-700/50 text-amber-900 dark:border-amber-300/60 dark:text-amber-200">{t("compare.prose.sceneStale")}</Badge>}
                  </div>
                  <SideBySide
                    kind="prose"
                    left={{ version: "final", label: t("compare.prose.final"), children: row.final ? <ProseText text={row.final.body} /> : <p className="text-sm italic text-muted-foreground">{t("compare.prose.noFinal")}</p> }}
                    right={{ version: "draft", label: t("compare.prose.draft"), children: row.draft ? <ProseText text={row.draft.body} /> : <p className="text-sm italic text-muted-foreground">{t(row.kind === "used" ? "compare.prose.usedHint" : "compare.prose.noDraft")}</p> }}
                  />
                  {row.draft && (
                    <div className="flex flex-wrap gap-2">
                      {row.kind !== "chapter" && (
                        <Button type="button" size="sm" variant="outline" data-prose-scene-action="use" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy !== null || reason !== null} onClick={() => void promote(row.key, "author", { slots: [row.key], name: row.title || row.key })}>
                          <Check aria-hidden="true" />{t("compare.prose.actions.useScene")}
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
        </>
      )}
      {busy !== null && (
        <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t("compare.actions.working")}</p>
      )}
      {outcome && (
        <div className="space-y-1">
          <p ref={outcomeRef} tabIndex={-1} role="status" data-prose-outcome={outcome.kind} className={`break-words rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${failure ? "text-destructive" : ""}`}>{outcomeText}</p>
          {(outcome.kind === "conflict" || outcome.kind === "refused") && (
            <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => { setOutcome(null); void load(); }}>
              <RefreshCw aria-hidden="true" />{t("compare.reload")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export { ProseDraftsCompare };
