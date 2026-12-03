import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Check, Ghost, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppUpdateStore, type UpdateStage } from "@/store/appUpdateStore";

const STAGES: readonly UpdateStage[] = ["saving", "downloading", "activating", "restarting"];

/**
 * The splash that covers the app once the author pressed «Update»: a ghost, what is being done (saving what is edited, downloading every page of the new version, switching
 * to it, restarting) and how many files are in. The app behind it cannot be used while the new version takes over: nothing in it is lost, and the page restarts by itself.
 */
export function UpdateSplash() {
  const { t } = useTranslation();
  const open = useAppUpdateStore((state) => state.updating === "working");
  const progress = useAppUpdateStore((state) => state.updateProgress);
  const splash = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) splash.current?.focus(); }, [open]);
  if (!open) return null;

  const stage: UpdateStage = progress?.stage ?? "downloading";
  const at = STAGES.indexOf(stage);
  const counted = stage === "downloading" && progress?.total !== undefined && progress.done !== undefined && progress.total > 0;
  const done = progress?.done ?? 0;
  const total = progress?.total ?? 0;

  return (
    <div
      ref={splash}
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-splash-title"
      aria-describedby="update-splash-lead"
      tabIndex={-1}
      data-update-splash={stage}
      onKeyDown={(event) => { if (event.key === "Tab") event.preventDefault(); }}
      className="fixed inset-0 z-[300] flex items-center justify-center overflow-y-auto bg-background/95 p-4 backdrop-blur-sm focus-visible:outline-none"
    >
      <div className="w-full max-w-md space-y-5 py-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <span data-update-ghost="" aria-hidden="true" className="flex h-20 w-20 items-center justify-center rounded-3xl bg-primary/15 text-primary">
            <Ghost className="h-11 w-11 animate-pulse motion-reduce:animate-none" />
          </span>
          <h2 id="update-splash-title" className="font-serif text-2xl font-semibold">{t("pwa.splash.title")}</h2>
          <p id="update-splash-lead" className="text-sm text-muted-foreground">{t("pwa.splash.lead")}</p>
        </div>

        <ol className="space-y-2">
          {STAGES.map((name, index) => {
            const state = index < at ? "done" : index === at ? "current" : "pending";
            return (
              <li key={name} data-step-state={state} aria-current={state === "current" ? "step" : undefined} className={cn("flex items-center gap-3 rounded-xl border p-3 text-sm", state === "current" ? "border-primary/40 bg-primary/5 font-medium" : "border-transparent", state === "pending" && "text-muted-foreground")}>
                <span aria-hidden="true" className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", state === "done" ? "border-primary bg-primary text-primary-foreground" : state === "current" ? "border-primary text-primary" : "border-muted-foreground/40")}>
                  {state === "done" ? <Check className="h-3.5 w-3.5" /> : state === "current" ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : null}
                </span>
                <span className="min-w-0 flex-1">{t(`pwa.splash.steps.${name}`)}</span>
              </li>
            );
          })}
        </ol>

        {stage === "downloading" && (
          <div className="space-y-1.5">
            <div
              role="progressbar"
              aria-label={t("pwa.splash.progress")}
              aria-valuemin={0}
              {...(counted ? { "aria-valuemax": total, "aria-valuenow": done, "aria-valuetext": t("pwa.splash.files", { done, total }) } : {})}
              className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn("h-full rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none", !counted && "w-1/3 animate-pulse motion-reduce:animate-none")}
                style={counted ? { width: `${Math.min(100, Math.round((done / total) * 100))}%` } : undefined}
              />
            </div>
            <p className="text-center text-xs tabular-nums text-muted-foreground">{counted ? t("pwa.splash.files", { done, total }) : t("pwa.splash.working")}</p>
          </div>
        )}

        <p className="text-center text-xs text-muted-foreground">{t("pwa.splash.keepOpen")}</p>
        <span role="status" className="sr-only">{t(`pwa.splash.steps.${stage}`)}</span>
      </div>
    </div>
  );
}
