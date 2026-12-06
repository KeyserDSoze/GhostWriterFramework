import "@/i18n/directorHost";
import { Suspense, lazy, useId } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Laptop, Loader2, Server } from "lucide-react";
import type { DirectorStart } from "@/autopilot/useDirectorStart";
import { withAutopilotTranslations } from "@/i18n/autopilot";
import { cn } from "@/lib/utils";

// Settling conflicts is a chunk of its own: nothing of it is loaded until a start stops on them.
const JobProblemNotice = lazy(withAutopilotTranslations(() => import("@/components/autopilot/JobProblemNotice").then((module) => ({ default: module.JobProblemNotice }))));

const OPTION = "flex min-h-11 cursor-pointer items-start gap-2 rounded-md border p-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60 [@media(pointer:fine)]:min-h-9";

/**
 * Where the Director works, chosen where the job is started: this browser, or the personal server (disabled with its reason when it is not set up, not verified or too old). It defaults to where the
 * book is; choosing the other side says that the book moves there first, with the offer to move it back when the Director has finished; while the start goes through its steps (the checks, the move,
 * the server's copy made current) each one is said, and what stops it is settled here: conflicts with GitHub are chosen on the spot and the start goes on by itself, a consent the server needs is asked.
 */
export function DirectorHostChoice({ bookId, where }: { bookId: string; where: DirectorStart }) {
  const { t } = useTranslation();
  const id = useId();
  const { host, choice, reason, serverChoosable, starting, step, problem } = where;
  const moving = choice !== host;
  const word = (side: "browser" | "server") => t(`directorHost.host.${side}`);
  const option = (side: "browser" | "server", disabled: boolean) => (
    <label key={side} className={cn(OPTION, choice === side && "border-primary bg-primary/5")}>
      <input type="radio" name={`${id}-host`} value={side} checked={choice === side} disabled={disabled || starting} aria-labelledby={`${id}-${side}-name`} aria-describedby={`${id}-${side}`} onChange={() => where.setChoice(side)} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
      <span className="min-w-0">
        <span id={`${id}-${side}-name`} className="flex items-center gap-1.5 font-medium">{side === "server" ? <Server className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Laptop className="h-4 w-4 shrink-0" aria-hidden="true" />}{t(`directorHost.${side}.name`)}</span>
        <span id={`${id}-${side}`} className="block text-xs text-muted-foreground">{t(`directorHost.${side}.help`)}</span>
      </span>
    </label>
  );

  return (
    <fieldset data-director-host-choice={choice} data-director-host-now={host} disabled={starting} className="space-y-2 rounded-md border border-layer p-2">
      <legend className="px-1 text-sm font-medium">{t("directorHost.legend")}</legend>
      <p className="text-xs text-muted-foreground">{t("directorHost.now", { host: word(host) })}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {option("browser", false)}
        {option("server", !serverChoosable)}
      </div>
      {reason && host !== "server" && (
        <p role="note" data-director-host-why={reason} className="text-xs text-muted-foreground">
          {t(`directorHost.why.${reason}`)}{" "}
          <Link to="/app/settings/server" className="inline-flex min-h-11 items-center underline underline-offset-4 [@media(pointer:fine)]:min-h-6">{t("directorHost.settings")}</Link>
        </p>
      )}
      {reason === "outdated" && host === "server" && <p role="note" className="text-xs text-muted-foreground">{t("directorHost.why.outdated")} <Link to="/app/settings/server" className="inline-flex min-h-11 items-center underline underline-offset-4 [@media(pointer:fine)]:min-h-6">{t("directorHost.settings")}</Link></p>}
      {moving && (
        <div className="space-y-1" data-director-host-moves={choice}>
          <p className="text-xs">{t(`directorHost.moves.${choice}`)}</p>
          <label className="flex min-h-11 cursor-pointer items-start gap-2 text-xs [@media(pointer:fine)]:min-h-6">
            <input type="checkbox" checked={where.returnBack} disabled={starting} aria-describedby={`${id}-back-help`} onChange={(event) => where.setReturnBack(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" />
            <span>{t(`directorHost.back.${host}`)}</span>
          </label>
          <p id={`${id}-back-help`} className="pl-6 text-xs text-muted-foreground">{t(`directorHost.backHelp.${host}`)}</p>
        </div>
      )}
      <div role="status" aria-live="polite" className="empty:hidden">
        {step && <p data-director-host-step={step} className="flex items-center gap-2 text-xs font-medium"><Loader2 className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" aria-hidden="true" />{t(`directorHost.steps.${step}`)}</p>}
      </div>
      {problem?.kind === "consent" && (
        <div role="alert" data-director-host-problem="consent" className="space-y-1 rounded-md bg-amber-500/10 p-2 text-xs">
          <p>{t(`directorHost.consent.${problem.missing}`)}</p>
          {problem.missing === "ai" && (
            <label className="flex min-h-11 cursor-pointer items-start gap-2 [@media(pointer:fine)]:min-h-6"><input type="checkbox" checked={where.consent.ai} onChange={(event) => where.setConsent({ ai: event.target.checked })} className="mt-0.5 h-4 w-4 shrink-0" /><span>{t("directorHost.consent.aiBox")}</span></label>
          )}
          {problem.missing === "github" && (
            <label className="flex min-h-11 cursor-pointer items-start gap-2 [@media(pointer:fine)]:min-h-6"><input type="checkbox" checked={where.consent.github} onChange={(event) => where.setConsent({ github: event.target.checked })} className="mt-0.5 h-4 w-4 shrink-0" /><span>{t("directorHost.consent.githubBox")}</span></label>
          )}
          {problem.missing === "github-connection" ? <Link to="/app/settings/server" className="inline-flex min-h-11 items-center underline underline-offset-4 [@media(pointer:fine)]:min-h-6">{t("directorHost.settings")}</Link> : <p>{t("directorHost.consent.tryAgain")}</p>}
        </div>
      )}
      {problem?.kind === "server-old" && (
        <div role="alert" data-director-host-problem="server-old" className="space-y-1 rounded-md bg-destructive/10 p-2 text-xs text-destructive">
          <p>{t("directorHost.old")}</p>
          <Link to="/app/settings/server" className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 [@media(pointer:fine)]:min-h-6">{t("personalServer.updateRequired.open")}</Link>
        </div>
      )}
      {problem && problem.kind !== "consent" && problem.kind !== "server-old" && (
        <Suspense fallback={<p role="status" className="text-xs text-muted-foreground">…</p>}>
          <JobProblemNotice bookId={bookId} problem={problem} next={t("directorHost.thenStart")} onResolved={() => void where.retry()} />
        </Suspense>
      )}
    </fieldset>
  );
}
