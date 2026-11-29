import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LocateFixed } from "lucide-react";
import type { AutopilotActivity } from "narrarium-engine";
import { activityTitle } from "@/autopilot/format";
import { describeTarget, useFollowTarget } from "@/autopilot/useFollow";
import { TOUCH_TARGET } from "@/components/autopilot/live/touchTarget";
import { cn } from "@/lib/utils";

/**
 * «Follow» on a step that is over (a row of «Last done»): opens the page the step concerned (the chapter it wrote, the Synopsis it designed), where the step itself
 * is already a way to the Autopilot page. The icon is the same everywhere; the words «Follow» show beside it where there is room, and the name says the step and where it leads
 * (two steps of a page lead to the same place, and the links of a list are told apart by their names).
 */
export function FollowLink({ bookId, activity }: { bookId: string; activity: AutopilotActivity }) {
  const { t } = useTranslation();
  const target = useFollowTarget(bookId, activity);
  if (!target) return null;
  const name = t("autopilot.follow.row", { step: activityTitle(t, activity), where: describeTarget(t, target) });
  return (
    <Link
      to={target.href}
      data-follow-link={target.kind}
      aria-label={name}
      title={name}
      className={cn(
        "flex shrink-0 items-center justify-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        TOUCH_TARGET,
        "min-w-11 [@media(min-width:640px)_and_(pointer:fine)]:min-w-6",
      )}
    >
      <LocateFixed className="h-4 w-4" aria-hidden="true" />
      <span aria-hidden="true" className="hidden sm:inline">{t("autopilot.follow.action")}</span>
    </Link>
  );
}
