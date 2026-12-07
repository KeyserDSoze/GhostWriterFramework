import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, Rocket, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * The entries chosen by hand (§5.2): approved or reopened together, each batch confirmed first and then listed with what happened to each. The page draws it only while
 * something is chosen, stuck to the top of the list so that it is in reach whatever the author scrolled to.
 */
export function OutlineSelectionBar({ selected, busy, onClear, onApprove, onReopen, autopilotHref }: {
  selected: number;
  busy: boolean;
  onClear: () => void;
  onApprove: () => void;
  onReopen: () => void;
  /** «Work on chosen units» of the autopilot, with the selection (B04). */
  autopilotHref: string;
}) {
  const { t } = useTranslation();
  const coarse = "[@media(pointer:coarse)]:min-h-11";
  return (
    <div role="group" aria-label={t("environments.consolidation.barLabel")} data-outline-selection={selected} className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-layer bg-card p-3 shadow-md">
      <span className="text-sm font-medium" role="status">{t("environments.consolidation.selection", { count: selected })}</span>
      <Button type="button" size="sm" variant="ghost" className={coarse} onClick={onClear} disabled={busy}><X className="h-4 w-4" aria-hidden="true" />{t("environments.consolidation.clear")}</Button>
      <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
        <Button type="button" size="sm" className={coarse} onClick={onApprove} disabled={busy} data-outline-selection-action="approve"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t("environments.consolidation.approveSelected")}</Button>
        <Button type="button" size="sm" variant="outline" className={coarse} onClick={onReopen} disabled={busy} data-outline-selection-action="reopen"><RotateCcw className="h-4 w-4" aria-hidden="true" />{t("environments.consolidation.reopenSelected")}</Button>
        <Button asChild size="sm" variant="outline" className={coarse}><Link to={autopilotHref} data-outline-action="autopilot-selection"><Rocket className="h-4 w-4" aria-hidden="true" />{t("environments.consolidation.autopilotSelected")}</Link></Button>
      </div>
    </div>
  );
}
