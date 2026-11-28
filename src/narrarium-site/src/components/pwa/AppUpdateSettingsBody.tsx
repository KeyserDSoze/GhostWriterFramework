import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReinstallAppFiles } from "@/components/pwa/ReinstallAppFiles";
import { describeCheck, retryOf } from "@/components/pwa/updateWords";
import { APP_VERSION } from "@/config/version";
import { activateAvailableUpdate, applyUpdateNow } from "@/pwa";
import { useAppUpdateStore } from "@/store/appUpdateStore";
import "@/i18n/pwaUpdate";

/** The time of a moment in words of the app's language, to the second. */
function whenWords(at: number | null, never: string, locale: string): string {
  return at === null ? never : new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/**
 * «App and updates» (Settings): which version this device runs and which the site serves, what the service worker is doing, when the last check was and what it found, in words; the check
 * by hand, which runs it now; the update when one waits; and the way out that always works, reinstalling the app files. Nothing is asked of GitHub: the check asks the site's own `version.json`.
 */
export function AppUpdateSettingsBody() {
  const { t, i18n } = useTranslation();
  const state = useAppUpdateStore();
  const [announce, setAnnounce] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  // The wait for the next try counts down in the sentence; it is not read out as it changes.
  useEffect(() => {
    if (state.retry.at === null) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [state.retry.at]);

  const check = async () => {
    const { checkForUpdates } = await import("@/pwaManager");
    const result = await checkForUpdates({ manual: true });
    setAnnounce(describeCheck(t, result, retryOf(useAppUpdateStore.getState().retry, Date.now())));
  };

  const sentence = state.result ? describeCheck(t, state.result, retryOf(state.retry, now)) : "";
  const waiting = Boolean(state.worker);
  const target = state.version ?? state.siteVersion ?? "";

  return (
    <div className="space-y-5" data-app-update>
      <section aria-labelledby="pwa-status-title" className="space-y-3 rounded-2xl border p-4">
        <h2 id="pwa-status-title" className="text-base font-semibold">{t("pwaUpdate.status")}</h2>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">{t("pwaUpdate.appVersion")}</dt>
          <dd data-app-version className="font-mono">v{APP_VERSION}</dd>
          <dt className="text-muted-foreground">{t("pwaUpdate.siteVersion")}</dt>
          <dd data-site-version className="font-mono">{state.siteVersion ? `v${state.siteVersion}` : <span className="font-sans text-muted-foreground">{t("pwaUpdate.notChecked")}</span>}</dd>
          <dt className="text-muted-foreground">{t("pwaUpdate.worker")}</dt>
          <dd data-worker-phase={state.phase}>{t(`pwaUpdate.phase.${state.phase}`)}</dd>
          <dt className="text-muted-foreground">{t("pwaUpdate.lastCheck")}</dt>
          <dd data-last-check>{whenWords(state.lastCheckAt ?? null, t("pwaUpdate.never"), locale)}</dd>
        </dl>
        {sentence && <p data-check-result={state.result?.kind} className="rounded-xl bg-muted/50 p-3 text-sm">{sentence}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void check()} disabled={state.checking} data-check-now>
            {state.checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />}
            {state.checking ? t("pwaUpdate.checking") : t("pwaUpdate.checkNow")}
          </Button>
          {(waiting || state.stale) && (
            <Button type="button" variant="outline" data-update-now onClick={() => void (waiting ? activateAvailableUpdate(false) : applyUpdateNow(false))}>
              {waiting ? t("pwaUpdate.updateNow", { version: target }) : t("pwa.reloadNow")}
            </Button>
          )}
          <Button asChild variant="ghost"><Link to="/app/patch-notes">{t("patchNotes.title")}</Link></Button>
        </div>
        <p role="status" aria-live="polite" className="sr-only">{announce}</p>
      </section>
      <ReinstallAppFiles />
    </div>
  );
}

