import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, PlayCircle, ShieldAlert } from "lucide-react";
import { chapterNumberFromSlug, isBookConflictError, normalizeExistingContentPolicy, prepareExistingContentRuns, type ExistingContentOptions, type PreparedExistingContent } from "narrarium-engine";
import "@/i18n/existingContent";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";

type Phase = { kind: "idle" } | { kind: "preparing" } | { kind: "ready"; prepared: PreparedExistingContent } | { kind: "starting"; prepared: PreparedExistingContent } | { kind: "started"; runs: number } | { kind: "error"; message: string; conflict?: boolean };

/**
 * «Work on what exists» (§10.1): the author picks the Synopsis and the written chapters to work on again, sees what the policies above will do with each
 * (an alternative in drafts, the Director's choice, the authorised replacement; a frozen chapter held), the calls it may make, confirms a plan that
 * applies anything without her choice, and starts it: the runs are written in one commit and the autopilot carries them out. Nothing missing is made
 * here: that is the autopilot's ordinary work.
 */
export function ExistingContentRun({ book, branch, structure, policy, language, disabled, unsupported }: { book: BookEntry; branch?: string; structure?: BookStructure; policy: ExistingContentOptions | undefined; language: string; disabled: boolean; unsupported: boolean }) {
  const { t } = useTranslation();
  const written = useMemo(() => (structure?.chapters ?? []).filter((chapter) => chapter.paragraphs.length > 0).map((chapter) => ({ number: chapterNumberFromSlug(chapter.slug) ?? 0, title: chapter.title })).filter((chapter) => chapter.number > 0), [structure]);
  const [synopsis, setSynopsis] = useState(false);
  const [chapters, setChapters] = useState<number[]>([]);
  const [authorised, setAuthorised] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const effective = normalizeExistingContentPolicy(policy);
  const closed = disabled || unsupported || !branch;
  const chosen = synopsis || chapters.length > 0;

  const toggle = (number: number) => {
    setChapters((current) => (current.includes(number) ? current.filter((entry) => entry !== number) : [...current, number].sort((left, right) => left - right)));
    setPhase({ kind: "idle" });
  };

  const prepare = async () => {
    if (!branch) return;
    setPhase({ kind: "preparing" });
    setAuthorised(false);
    try {
      const prepared = await prepareExistingContentRuns(createBrowserBookStore(book, branch), { policy: effective, targets: { synopsis, prose: chapters }, language }, { now: new Date(), createdBy: "author" });
      setPhase({ kind: "ready", prepared });
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };

  const start = async (prepared: PreparedExistingContent) => {
    if (!branch || !prepared.runs.length) return;
    setPhase({ kind: "starting", prepared });
    try {
      await createBrowserBookStore(book, branch).commit(prepared.changes, `Editorial: work on what exists (${prepared.runs.length})`);
    } catch (error) {
      setPhase({ kind: "error", message: isBookConflictError(error) ? t("existingContent.run.conflict") : error instanceof Error ? error.message : String(error), conflict: isBookConflictError(error) });
      return;
    }
    try {
      const runtime = await loadAutopilotRuntime();
      await runtime.start(book.id, { editorial: { runs: prepared.runs.map((run) => run.runId), purpose: "campaign" } });
      setPhase({ kind: "started", runs: prepared.runs.length });
    } catch (error) {
      // The runs are in the book: the Studio lists them, to be continued once the autopilot can.
      setPhase({ kind: "error", message: t("existingContent.run.refused", { detail: error instanceof Error ? error.message : String(error) }) });
    }
  };

  const prepared = phase.kind === "ready" || phase.kind === "starting" ? phase.prepared : null;
  const describe = (run: PreparedExistingContent["runs"][number]) => {
    const kind = run.request.preset === "chapter-writing" ? "prose" : "synopsis";
    return t(`existingContent.run.item.${kind}`, { chapter: run.request.scope.chapter ?? 0, policy: t(`existingContent.run.apply.${run.request.apply ?? "ask"}`), min: run.estimate.min, max: run.estimate.max });
  };

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-labelledby="autopilot-existing-run-title" data-existing-run>
      <h3 id="autopilot-existing-run-title" className="flex items-center gap-2 text-sm font-semibold"><PlayCircle className="h-4 w-4 text-primary" aria-hidden="true" />{t("existingContent.run.title")}</h3>
      <p className="text-xs text-muted-foreground">{t("existingContent.run.hint")}</p>
      <fieldset className="space-y-2" disabled={closed}>
        <legend className="sr-only">{t("existingContent.run.targets")}</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={synopsis} onChange={(event) => { setSynopsis(event.target.checked); setPhase({ kind: "idle" }); }} />
          {t("existingContent.run.synopsis")}
        </label>
        {written.length > 0 ? (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {t("existingContent.run.chapters")}
              <Button type="button" size="sm" variant="ghost" onClick={() => { setChapters(chapters.length === written.length ? [] : written.map((chapter) => chapter.number)); setPhase({ kind: "idle" }); }}>
                {chapters.length === written.length ? t("existingContent.run.none") : t("existingContent.run.all")}
              </Button>
            </div>
            <ul className="grid gap-1 sm:grid-cols-2">
              {written.map((chapter) => (
                <li key={chapter.number}>
                  <label className="flex min-w-0 items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={chapters.includes(chapter.number)} onChange={() => toggle(chapter.number)} />
                    <span className="break-words">{t("existingContent.run.chapter", { number: chapter.number, title: chapter.title })}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        ) : <p className="text-xs text-muted-foreground">{t("existingContent.run.noProse")}</p>}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={closed || !chosen || phase.kind === "preparing" || phase.kind === "starting"} onClick={() => void prepare()}>
          {phase.kind === "preparing" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{t("existingContent.run.prepare")}
        </Button>
      </div>
      <div role="status" aria-live="polite" className="space-y-2">
        {prepared && (
          <div className="space-y-2 rounded-lg bg-muted/40 p-2 text-sm" data-existing-plan>
            {prepared.runs.length ? (
              <>
                <p className="font-medium">{t("existingContent.run.summary", { count: prepared.runs.length, min: prepared.estimate.min, max: prepared.estimate.max })}</p>
                <ul className="list-disc space-y-0.5 pl-5 text-xs">{prepared.runs.map((run) => <li key={run.runId}>{describe(run)}</li>)}</ul>
              </>
            ) : <p>{t("existingContent.run.nothing")}</p>}
            {prepared.plan.held.length > 0 && <p className="text-xs">{t("existingContent.run.held", { chapters: prepared.plan.held.map((entry) => entry.chapter).join(", ") })}</p>}
            {prepared.problems.length > 0 && <Alert variant="destructive"><AlertDescription><ul className="list-disc pl-4 text-xs">{prepared.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></AlertDescription></Alert>}
            {prepared.invasive && (
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={authorised} onChange={(event) => setAuthorised(event.target.checked)} />
                <span><ShieldAlert className="mr-1 inline h-3.5 w-3.5 text-amber-600" aria-hidden="true" />{t("existingContent.run.authorise")}</span>
              </label>
            )}
            {prepared.runs.length > 0 && (
              <Button type="button" size="sm" disabled={closed || phase.kind === "starting" || prepared.problems.length > 0 || (prepared.invasive && !authorised)} onClick={() => void start(prepared)}>
                {phase.kind === "starting" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{t("existingContent.run.start", { count: prepared.runs.length })}
              </Button>
            )}
          </div>
        )}
        {phase.kind === "started" && <p className="text-sm text-emerald-700 dark:text-emerald-300">{t("existingContent.run.started", { count: phase.runs })}</p>}
        {phase.kind === "error" && (
          <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2 text-sm">{phase.message}{phase.conflict && <Button type="button" size="sm" variant="outline" onClick={() => void prepare()}>{t("existingContent.run.again")}</Button>}</AlertDescription></Alert>
        )}
      </div>
    </section>
  );
}
