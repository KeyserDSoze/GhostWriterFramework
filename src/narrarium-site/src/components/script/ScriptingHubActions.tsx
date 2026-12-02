import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Wand2 } from "lucide-react";
import type { GenerateSceneScriptsResult } from "narrarium-engine/script";
import { Button } from "@/components/ui/button";
import { GenerateScriptsDialog, type GenerateScriptsAsk } from "@/components/script/GenerateScriptsDialog";
import { scriptingChapterHref } from "@/environment/routes";
import { consolidatedChapters, generateSceneScriptsHere, type ScriptingHost } from "@/narrarium/scripting";
import { cn } from "@/lib/utils";
import "@/i18n/scripting";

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
  /** Proposals were made: the hub reads the book again. */
  onDone?: () => void;
}

/**
 * «Generate scene scripts for every consolidated chapter» (mandate 2 §6.1, B11), on the hub of Scripting: the chapters whose Synopsis entry is consolidated
 * as it is now (all chosen at first; the author may leave some out), one proposal each — written one chapter after the other, each committed as it arrives —
 * and, at the end, what was made with the way to each chapter to compare its proposal. No Script is overwritten and no prose is written.
 */
export function ScriptingHubActions({ host, bookId, chapters, onDone }: ScriptingHubActionsProps) {
  const { t } = useTranslation();
  const [choices, setChoices] = useState<Array<{ number: number; title: string }> | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [result, setResult] = useState<GenerateSceneScriptsResult | null>(null);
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
      const numbers = await consolidatedChapters(host);
      if (!numbers.length) setNotice({ tone: "error", text: t("scripting.hub.none") });
      else setChoices(numbers.map((number) => ({ number, title: titleOf(number) })));
    } catch (error) {
      setNotice({ tone: "error", text: t("scripting.outcome.failed", { reason: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setChecking(false);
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
    <section aria-label={t("scripting.hub.generateConsolidated")} className="space-y-2 rounded-2xl border border-layer bg-card p-4 shadow-sm" data-scripting-hub-actions="">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={!host || checking || busy} onClick={() => void open()} data-scripting-generate-consolidated="">
          {checking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Wand2 className="h-4 w-4" aria-hidden="true" />}
          {t("scripting.hub.generateConsolidated")}
        </Button>
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{t("scripting.hub.generateHint")}</p>
      </div>
      {notice && <p role={notice.tone === "error" ? "alert" : "status"} className={cn("text-sm", notice.tone === "error" ? "text-destructive" : "text-emerald-800 dark:text-emerald-300")} data-scripting-hub-notice={notice.tone}>{notice.text}</p>}
      {result && result.chapters.length > 0 && (
        <ul className="space-y-1 text-sm" data-scripting-hub-result="">
          {result.chapters.map((chapter) => (
            <li key={chapter.number} data-generated-chapter={chapter.number} data-generated-status={chapter.status} className="flex flex-wrap items-center gap-2">
              <Link to={hrefOf(chapter.number)} className="underline underline-offset-4">{t("scripting.generate.chapter", { number: chapter.number, title: titleOf(chapter.number).trim() || t("scripting.page.untitled") })}</Link>
              <span className="text-xs text-muted-foreground">{t(`scripting.hub.status.${chapter.status}`)}{chapter.reason && chapter.status !== "proposed" ? ` — ${chapter.reason}` : ""}</span>
            </li>
          ))}
        </ul>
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
