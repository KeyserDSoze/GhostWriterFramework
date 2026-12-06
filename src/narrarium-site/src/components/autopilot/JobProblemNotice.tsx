import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useBookAutopilotView } from "@/autopilot/hooks";
import type { JobProblem } from "@/autopilot/jobProblem";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { GithubConflictsInline } from "@/components/autopilot/GithubConflictsInline";
import { SyncConflicts } from "@/components/autopilot/SyncConflicts";

/**
 * What stopped a move or a job, settled where it stopped: the conflicts with GitHub are chosen here (GitHub's version, the server's, or file by file), the files that changed on both this device
 * and the server are chosen here too, and `onResolved` goes on by itself (`next` says in words what it does). The other problems (a consent, a server that is too old) have their own place in the
 * dialog that asks for them; here they are a sentence.
 */
export function JobProblemNotice({ bookId, problem, next, onResolved }: { bookId: string; problem: JobProblem; next: string; onResolved: () => void }) {
  const { t } = useTranslation();
  const view = useBookAutopilotView(bookId);
  const { busy, run } = useAutopilotActions(bookId);
  const settle = useCallback((choices: Record<string, "local" | "remote">) => {
    let settled = false;
    void run("sync", async (runtime, id) => {
      const outcome = await runtime.resolveSyncConflicts(id, choices);
      settled = outcome.kind !== "conflicts" && outcome.kind !== "error";
    }).then((ok) => { if (ok && settled) onResolved(); });
  }, [run, onResolved]);

  if (problem.kind === "github-conflict") return <GithubConflictsInline bookId={bookId} next={next} onResolved={onResolved} />;
  if (problem.kind === "file-conflicts") {
    const conflicts = view.sync?.conflictDetails ?? [];
    return (
      <div className="space-y-2" data-file-conflicts-inline="">
        <p className="text-sm">{t("autopilot.problem.fileConflicts", { count: problem.paths.length })}</p>
        <SyncConflicts conflicts={conflicts} disabled={busy !== null} onResolve={settle} />
        <p className="text-xs text-muted-foreground">{t("autopilot.problem.then", { next })}</p>
      </div>
    );
  }
  if (problem.kind === "other") return <p role="alert" className="break-words text-sm">{problem.message}</p>;
  return null;
}
