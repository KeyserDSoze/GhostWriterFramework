import { useTranslation } from "react-i18next";
import { CircleAlert } from "lucide-react";
import { useAppUpdateStore } from "@/store/appUpdateStore";

/**
 * A new version that waits (or a page that is out of date) has a place in the top bar, on a phone too: a prompt that was closed is not gone, this is the way back to it. It says the
 * word «Update» and the version when there is room, and the whole sentence to a screen reader; the target is never smaller than 32 px.
 */
export function UpdateChip() {
  const { t } = useTranslation();
  const worker = useAppUpdateStore((state) => state.worker);
  const version = useAppUpdateStore((state) => state.version);
  const stale = useAppUpdateStore((state) => state.stale);
  const openPrompt = useAppUpdateStore((state) => state.openPrompt);
  if (!worker && !stale) return null;
  const label = worker ? t("pwaUpdate.chipLabel", { version: version ?? "" }) : t("pwaUpdate.chipStaleLabel");
  return (
    <button
      type="button"
      data-update-chip
      onClick={openPrompt}
      aria-label={label}
      title={label}
      className="inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-full border border-amber-500/60 bg-amber-500/10 px-2 text-xs font-medium text-amber-900 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-200"
    >
      <CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden min-[420px]:inline">{worker ? t("pwaUpdate.chip") : t("pwaUpdate.chipStale")}</span>
      {worker && version && <span className="hidden font-mono sm:inline" aria-hidden="true">v{version}</span>}
    </button>
  );
}
