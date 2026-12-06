import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { CircleArrowUp, Loader2, RotateCcw, X } from "lucide-react";
import { useServerConnection } from "@/autopilot/serverConnection";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { ServerIdentityError } from "@/autopilot/serverIdentity";
import { ServerAddressError } from "@/autopilot/serverAddress";
import { ServerUpdateTimeoutError, ServerUpdateUnavailableError, updatePersonalServer } from "@/autopilot/serverUpdateAction";
import { serverNeedsUpdate, serverUpdateText } from "@/autopilot/serverUpdate";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The blocking notice of a personal server older than this release. Away from Settings it can request the server's existing updater in one click and retries
 * or stops waiting; after the operation reconnects the version is shown. A token without update permission or a server without the supervisor is explicit,
 * never silently treated as compatible.
 */
export function ServerVersionStatus({ className }: { className?: string }) {
  const { t } = useTranslation();
  const server = useServerConnection();
  if (server.status !== "online" || !server.info) return null;
  return <p data-server-version-status={server.info.serverVersion} className={cn("text-xs text-muted-foreground", className)}>{t("personalServer.updateRequired.version", { version: server.info.serverVersion })}</p>;
}

export function ServerUpdateNotice({ action, className }: { action?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  const server = useServerConnection();
  const info = server.status === "online" ? server.info : null;
  const connection = server.status === "online" ? server.connection : null;
  const outdated = Boolean(info && serverNeedsUpdate(info));
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { setError(null); }, [info?.serverVersion, connection?.url, connection?.token]);

  if (!outdated || !info) return null;

  const run = async () => {
    if (!connection || updating) return;
    setError(null);
    setUpdating(true);
    const next = new AbortController();
    controller.current = next;
    try {
      await updatePersonalServer(connection, { signal: next.signal });
      (await loadAutopilotRuntime()).reconnectServer();
    } catch (cause) {
      if (next.signal.aborted) return;
      if (cause instanceof ServerUpdateTimeoutError) setError(t("personalServer.updateRequired.timeout", { version: cause.target }));
      else if (cause instanceof ServerUpdateUnavailableError) setError(t(`personalServer.updates.reason.${cause.reason}`, { version: cause.updates?.latestVersion ?? "", defaultValue: cause.message }));
      else if (cause instanceof ServerIdentityError) setError(t(`personalServer.identity.${cause.reason}`));
      else if (cause instanceof ServerAddressError) setError(t(`personalServer.address.${cause.reason}`));
      else setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (controller.current === next) controller.current = null;
      setUpdating(false);
    }
  };

  const direct = (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" size="sm" disabled={updating} onClick={() => void run()}>
        {updating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : error ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <CircleArrowUp className="h-4 w-4" aria-hidden="true" />}
        {t(updating ? "personalServer.updateRequired.updating" : error ? "personalServer.updateRequired.retry" : server.updates?.latestVersion ? "personalServer.updateRequired.updateTo" : "personalServer.updateRequired.update", { version: server.updates?.latestVersion ?? "" })}
      </Button>
      {updating && <Button type="button" size="sm" variant="ghost" onClick={() => controller.current?.abort()}><X className="h-4 w-4" aria-hidden="true" />{t("personalServer.updateRequired.stopWaiting")}</Button>}
      <Link className="text-xs font-medium underline underline-offset-4" to="/app/settings/server">{t("personalServer.updateRequired.open")}</Link>
    </div>
  );

  return (
    <div role="note" data-server-update-required data-server-version={info.serverVersion} className={cn("flex min-w-0 flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-100", className)}>
      <p className="flex items-start gap-2">
        <CircleArrowUp className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{serverUpdateText(info.serverVersion, t)}</span>
      </p>
      {error && <p role="alert" data-server-update-error>{error}</p>}
      {action ?? direct}
    </div>
  );
}
