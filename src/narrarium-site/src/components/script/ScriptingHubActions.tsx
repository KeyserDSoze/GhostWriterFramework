import { lazy, Suspense, useId, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Users, Wand2 } from "lucide-react";
import type { GenerateSceneScriptsResult } from "narrarium-engine/script";
import { Button } from "@/components/ui/button";
import { GenerateScriptsDialog, type GenerateScriptsAsk } from "@/components/script/GenerateScriptsDialog";
import { scriptingChapterHref } from "@/environment/routes";
import type { SquadRoundChapter } from "@/components/squads/SquadRoundDialog";
import { consolidatedChapters, generateSceneScriptsHere, scriptedChapters, type ScriptingHost } from "@/narrarium/scripting";
import { cn } from "@/lib/utils";
import "@/i18n/scripting";
import "@/i18n/squadRound";

/** The squad round (the explainer, the squads and the estimate): loaded when the author opens it. */
const SquadRoundDialog = lazy(() => import("@/components/squads/SquadRoundDialog"));

/** A chapter of the hub, as this action needs it. */
export interface ScriptingHubChapter {
  number: number;
  title: string;
  slug?: string;
}

export interface ScriptingHubActionsProps {
  host: ScriptingHost | null;
  bookId: string;
  chapters: readonly ScriptingHubChapter[];
  /** The chapters whose Synopsis entry is approved (consolidated) as it is now, and the chapters that have an entry: the Scripts are generated for the first. */
  approved: number;
  entries: number;
  /** Proposals were made: the hub reads the book again. */
  onDone?: () => void;
}

/**
 * «Generate scene scripts for every consolidated chapter» (mandate 2 §6.1, B11), on the hub of Scripting: the chapters whose Synopsis entry is consolidated
 * as it is now (all chosen at first; the author may leave some out), one proposal each — written one chapter after the other, each committed as it arrives —
 * and, at the end, what was made with the way to each chapter to compare its proposal. No Script is overwritten and no prose is written. Before any click it
 * says for how many chapters it works; with none approved it is off, and says why (the card above the hub approves the entries).
 */
export function ScriptingHubActions({ host, bookId, chapters, approved, entries, onDone }: ScriptingHubActionsProps) {
  const { t } = useTranslation();
  const hintId = useId();
  const [choices, setChoices] = useState<Array<{ number: number; title: string }> | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [result, setResult] = useState<GenerateSceneScriptsResult | null>(null);
  const [squad, setSquad] = useState<{ chapters: SquadRoundChapter[]; initial: number[] } | null>(null);
  const [opening, setOpening] = useState(false);
  const [started, setStarted] = useState<"started" | "added" | null>(null);
  const titleOf = (number: number) => chapters.find((chapter) => chapter.number === number)?.title ?? "";
  const hrefOf = (number: number) => {
    const chapter = chapters.find((item) => item.number === number);
    return scriptingChapterHref(bookId, { ...(chapter?.slug ? { slug: chapter.slug } : {}), number });
  };

  const open = async () => {
    if (!host) return;
    setChecking(true);
    setNotice(null);
    try {
      // The engine says which chapters are consolidated as they are now: an entry may have changed since the hub read it.
      const numbers = await consolidatedChapters(host);
      if (!numbers.length) setNotice({ tone: "error", text: t("scripting.hub.none") });
      else setChoices(numbers.map((number) => ({ number, title: titleOf(number) })));
    } catch (error) {
      setNotice({ tone: "error", text: t("scripting.outcome.failed", { reason: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setChecking(false);
    }
  };

  // «Write the Scripts of every chapter with the squad»: all the chapters are offered; the ones that are approved and have no Script yet are chosen first.
  const openSquad = async () => {
    if (!host) return;
    setOpening(true);
    setNotice(null);
    try {
      const [numbers, scripted] = await Promise.all([consolidatedChapters(host), scriptedChapters(host)]);
      const ready = new Set(numbers);
      const list = chapters.map((chapter): SquadRoundChapter => ({ number: chapter.number, title: chapter.title, hasContent: Boolean(chapter.slug && scripted.has(chapter.slug)), upstreamApproved: ready.has(chapter.number) }));
      const fresh = list.filter((chapter) => chapter.upstreamApproved && !chapter.hasContent).map((chapter) => chapter.number);
      setSquad({ chapters: list, initial: fresh.length ? fresh : list.filter((chapter) => chapter.upstreamApproved).map((chapter) => chapter.number) });
    } catch (error) {
      setNotice({ tone: "error", text: t("scripting.outcome.failed", { reason: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setOpening(false);
    }
  };

  const generate = async (ask: GenerateScriptsAsk) => {
    if (!host || !ask.chapters?.length) return;
    setBusy(true);
    setResult(null);
    setNotice(null);
    try {
      const done = await generateSceneScriptsHere(host, { chapters: ask.chapters, mode: ask.mode, ...(ask.prompt ? { prompt: ask.prompt } : {}) }, (event) => {
        if (event.status === "writing") setProgress(t("scripting.hub.working", { number: event.number, index: event.index + 1, total: event.total }));
      });
      setResult(done);
      setChoices(null);
      const count = (status: string) => done.chapters.filter((chapter) => chapter.status === status).length;
      setNotice({ tone: count("proposed") ? "ok" : "error", text: t("scripting.hub.result", { proposed: count("proposed"), failed: count("failed"), skipped: count("skipped") }) });
      onDone?.();
    } catch (error) {
      setNotice({ tone: "error", text: t("scripting.outcome.failed", { reason: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <section aria-label={t("scripting.hub.generateConsolidated")} className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm" data-scripting-hub-actions="" data-scripting-approved={`${approved}/${entries}`}>
      <div className="flex flex-col items-start gap-2">
        <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal text-left sm:min-h-9" disabled={!host || opening || busy || chapters.length === 0} aria-describedby={`${hintId}-squad`} onClick={() => void openSquad()} data-scripting-hub-squad="">
          {opening ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Users className="h-4 w-4" aria-hidden="true" />}
          {t("scripting.hub.squad")}
        </Button>
        <p id={`${hintId}-squad`} className="max-w-3xl text-xs text-muted-foreground">{t("scripting.hub.squadHint")}</p>
        <Button size="sm" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-left [@media(pointer:coarse)]:min-h-11" disabled={!host || checking || busy || approved === 0} aria-describedby={hintId} onClick={() => void open()} data-scripting-generate-consolidated="">
          {checking ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Wand2 className="h-4 w-4" aria-hidden="true" />}
          {t("scripting.hub.generateConsolidated")}
        </Button>
        <p id={hintId} className={cn("max-w-3xl text-xs", approved === 0 ? "text-foreground" : "text-muted-foreground")} data-scripting-generate-hint={approved === 0 ? "none" : "some"}>
          {approved === 0 ? t("scripting.hub.none") : t("scripting.hub.generateHint", { count: approved, total: entries })}
        </p>
      </div>
      {started && (
        <p role="status" data-scripting-hub-squad-started={started} className="flex flex-wrap items-center gap-x-3 text-sm text-emerald-800 dark:text-emerald-300">
          {t(started === "added" ? "squadRound.added" : "squadRound.started")}
          <Link to={`/app/books/${encodeURIComponent(bookId)}/autopilot`} className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("squadRound.openAutopilot")}</Link>
        </p>
      )}
      {notice && <p role={notice.tone === "error" ? "alert" : "status"} className={cn("text-sm", notice.tone === "error" ? "text-destructive" : "text-emerald-800 dark:text-emerald-300")} data-scripting-hub-notice={notice.tone}>{notice.text}</p>}
      {result && result.chapters.length > 0 && (
        <ul className="space-y-1 text-sm" data-scripting-hub-result="">
          {result.chapters.map((chapter) => (
            <li key={chapter.number} data-generated-chapter={chapter.number} data-generated-status={chapter.status} className="flex flex-wrap items-center gap-2">
              <Link to={hrefOf(chapter.number)} className="inline-flex min-h-6 items-center underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("scripting.generate.chapter", { number: chapter.number, title: titleOf(chapter.number).trim() || t("scripting.page.untitled") })}</Link>
              <span className="text-xs text-muted-foreground">{t(`scripting.hub.status.${chapter.status}`)}{chapter.reason && chapter.status !== "proposed" ? ` — ${chapter.reason}` : ""}</span>
            </li>
          ))}
        </ul>
      )}
      {squad && (
        <Suspense fallback={null}>
          <SquadRoundDialog open onOpenChange={(next) => { if (!next) setSquad(null); }} bookId={bookId} family="scripting" chapters={squad.chapters} initial={squad.initial} onStarted={(outcome) => { setStarted(outcome.status); onDone?.(); }} />
        </Suspense>
      )}
      <GenerateScriptsDialog
        open={choices !== null}
        onOpenChange={(next) => { if (!next) setChoices(null); }}
        {...(choices ? { chapters: choices } : {})}
        notConsolidated={false}
        busy={busy}
        progress={progress}
        onGenerate={(ask) => void generate(ask)}
      />
    </section>
  );
}
