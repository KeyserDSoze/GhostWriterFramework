import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { CircleArrowUp } from "lucide-react";
import { useServerConnection } from "@/autopilot/serverConnection";
import { serverNeedsUpdate, serverUpdateText } from "@/autopilot/serverUpdate";
import { cn } from "@/lib/utils";

/**
 * The one notice of a personal server older than this release of Narrarium: its version, the version Narrarium needs, and the way to update it — the
 * updater itself where it is (`action`, in Settings › Personal server), a link to it everywhere else. Nothing is shown while no server is online, or when
 * the server is recent enough. No run starts on the server until it is updated; the browser stays available.
 */
export function ServerUpdateNotice({ action, className }: { action?: ReactNode; className?: string }) {
  const { t } = useTranslation();
  const server = useServerConnection();
  const info = server.status === "online" ? server.info : null;
  if (!info || !serverNeedsUpdate(info)) return null;
  return (
    <div role="note" data-server-update-required className={cn("flex min-w-0 flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-100", className)}>
      <p className="flex items-start gap-2">
        <CircleArrowUp className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{serverUpdateText(info.serverVersion, t)}</span>
      </p>
      {action ?? (
        <Link className="inline-flex min-h-6 w-fit items-center text-sm font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11" to="/app/settings/server">
          {t("personalServer.updateRequired.open")}
        </Link>
      )}
    </div>
  );
}
