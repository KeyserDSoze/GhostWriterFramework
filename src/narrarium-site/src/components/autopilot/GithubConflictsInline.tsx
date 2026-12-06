import "@/i18n/githubConflicts";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitMerge, Loader2, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GithubConflictsDialog, FAILURE_KEY } from "@/components/autopilot/GithubConflictsDialog";
import { sideText } from "@/components/autopilot/ConflictFile";
import { useGithubConflicts } from "@/autopilot/useGithubConflicts";
import type { Version } from "@/autopilot/githubConflicts";
import { cn } from "@/lib/utils";

/** How many of the files that differ are named: enough to know where to look, never a wall of paths. */
const NAMED_FILES = 4;

/**
 * The conflicts of a book on the personal server with GitHub, settled where they stopped something (a move, a Director job): in plain words what happened and that nothing is lost, the files
 * that differ, and the choices — GitHub's version, the server's version, or file by file in the window — with `next` saying what goes on by itself once the author chose. It reads the list itself
 * and resolves through the server's own routes; `onResolved` is called once, as soon as the book is whole again (also when the conflicts were gone by the time it looked).
 */
export function GithubConflictsInline({ bookId, next, onResolved, className }: { bookId: string; next: string; onResolved: () => void; className?: string }) {
  const { t } = useTranslation();
  const uid = useId();
  const { state, resolveAll, read } = useGithubConflicts(bookId);
  const [eachOpen, setEachOpen] = useState(false);
  const told = useRef(false);
  const { stage, listing, failure, answer } = state;
  const gone = stage === "failed" && failure?.kind === "not-conflicted";
  const tell = useCallback(() => {
    if (told.current) return;
    told.current = true;
    onResolved();
  }, [onResolved]);
  useEffect(() => {
    if (stage === "done" || gone) tell();
  }, [stage, gone, tell]);

  const total = listing?.total ?? 0;
  const busy = stage === "loading" || stage === "resolving";
  const files = (listing?.conflicts ?? []).slice(0, NAMED_FILES);
  const choice = (version: Version, label: string, help: string, icon = <GitMerge className="h-4 w-4 shrink-0" aria-hidden="true" />) => (
    <Button type="button" variant="outline" disabled={busy || stage !== "list"} aria-describedby={`${uid}-${version}`} data-conflicts-inline-choice={version} className="h-auto min-h-11 w-full flex-col items-start gap-0.5 whitespace-normal py-2 text-left [@media(pointer:fine)]:min-h-9" onClick={() => void resolveAll(version)}>
      <span className="flex items-center gap-2 font-medium">{icon}{label}</span>
      <span id={`${uid}-${version}`} className="text-xs font-normal text-muted-foreground">{help}</span>
    </Button>
  );

  return (
    <section data-conflicts-inline={stage} aria-labelledby={`${uid}-title`} className={cn("space-y-3 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm", className)}>
      <p id={`${uid}-title`} className="font-semibold">{t("githubConflicts.inline.title")}</p>
      {stage === "loading" && !listing && <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("githubConflicts.inline.reading")}</p>}
      {listing && total > 0 && stage !== "done" && (
        <>
          <p>{t("githubConflicts.inline.explain", { count: total })}</p>
          <div className="space-y-1 text-xs">
            <p className="font-medium">{t("githubConflicts.inline.files")}</p>
            <ul className="space-y-0.5">
              {files.map((file) => (
                <li key={file.path} className="break-words"><code dir="auto" className="break-all">{file.path}</code> <span className="text-muted-foreground">({t("githubConflicts.list.line", { server: sideText(t, file.server, file.serverBytes), github: sideText(t, file.github, file.githubBytes) })})</span></li>
              ))}
              {total > files.length && <li className="text-muted-foreground">{t("githubConflicts.inline.andMore", { count: total - files.length })}</li>}
            </ul>
          </div>
          <p className="font-medium">{t("githubConflicts.inline.choose")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {choice("github", t("githubConflicts.inline.github"), t("githubConflicts.inline.githubHelp"))}
            {choice("server", t("githubConflicts.inline.server"), t("githubConflicts.inline.serverHelp"))}
          </div>
          <Button type="button" variant="ghost" disabled={busy || stage !== "list"} aria-haspopup="dialog" data-conflicts-inline-each="" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={() => setEachOpen(true)}>
            <ListChecks aria-hidden="true" />{t("githubConflicts.inline.each")} <span className="text-xs font-normal text-muted-foreground">{t("githubConflicts.inline.eachHelp")}</span>
          </Button>
          <p className="text-xs text-muted-foreground">{t("githubConflicts.inline.then", { next })}</p>
        </>
      )}
      <div role="status" aria-live="polite" className="empty:hidden">
        {stage === "resolving" && <p className="flex items-center gap-2 text-xs"><Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{t("githubConflicts.inline.resolving")}</p>}
        {stage === "done" && (
          <div className="space-y-1">
            <p className="font-medium text-emerald-800 dark:text-emerald-300">{t("githubConflicts.inline.done")}</p>
            {answer?.pushError && <p className="text-xs">{t("githubConflicts.inline.pushFailed", { error: answer.pushError })}</p>}
          </div>
        )}
      </div>
      {failure && !gone && (
        <div role="alert" className="space-y-2">
          <p>{failure.kind === "choice-missing" ? t("githubConflicts.failure.choiceMissing", { count: failure.missing }) : t(`githubConflicts.failure.${FAILURE_KEY[failure.kind]}`)}</p>
          {(stage === "failed" || stage === "list") && <Button type="button" size="sm" variant="outline" className="min-h-11 [@media(pointer:fine)]:min-h-9" onClick={() => void read(0)}>{t("githubConflicts.inline.retry")}</Button>}
        </div>
      )}
      <GithubConflictsDialog bookId={bookId} open={eachOpen} onOpenChange={setEachOpen} onResolved={() => { setEachOpen(false); tell(); }} />
    </section>
  );
}
