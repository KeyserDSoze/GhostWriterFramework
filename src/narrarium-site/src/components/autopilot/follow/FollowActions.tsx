import { useId } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LocateFixed, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAutopilotStore } from "@/autopilot/store";
import { describeTarget, useCurrentStep, useFollowTarget } from "@/autopilot/useFollow";
import { TOUCH_TARGET } from "@/components/autopilot/live/touchTarget";
import { cn } from "@/lib/utils";

/** The statuses in which the autopilot works, or is about to: there is something to follow along. */
const WORKING = new Set(["running", "paused", "waiting-author"]);

/**
 * «Follow» and «Follow along» on the card of a book in the live panel. «Follow» opens the page of the step the autopilot does now (or did last); «Follow along» is the
 * mode that keeps the page in step with it (`FollowAlong`, which stands at the top of the page and stops with one tap). It is one line, and goes where the card has room for it.
 */
export function FollowActions({ bookId, className }: { bookId: string; className?: string }) {
  const { t } = useTranslation();
  const hint = useId();
  const step = useCurrentStep(bookId);
  const target = useFollowTarget(bookId, step);
  const following = useAutopilotStore((state) => state.follow?.bookId === bookId && !state.follow.stopped);
  const working = useAutopilotStore((state) => WORKING.has(state.summaries[bookId]?.status ?? "") || Boolean(state.live[bookId]));
  if (!target && !working) return null;
  const where = target ? describeTarget(t, target) : null;
  return (
    <div data-follow-actions="" className={cn("flex flex-wrap items-center gap-2", className)}>
      {target && where && (
        <Button asChild size="sm" variant="outline" className={cn(TOUCH_TARGET, "h-auto")}>
          <Link to={target.href} data-follow-now={target.kind} aria-label={`${t("autopilot.follow.action")}: ${where}`} title={t("autopilot.follow.actionTitle", { where })}>
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
            <span>{t("autopilot.follow.action")}</span>
          </Link>
        </Button>
      )}
      {working && (
        <>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={following}
            aria-describedby={hint}
            data-follow-along-toggle=""
            onClick={() => useAutopilotStore.getState().setFollow(following ? null : { bookId })}
            className={cn("aria-pressed:bg-primary/15 aria-pressed:text-foreground", TOUCH_TARGET, "h-auto")}
          >
            <Radio className="h-4 w-4" aria-hidden="true" />
            {t("autopilot.follow.along")}
          </Button>
          <span id={hint} className="sr-only">{t("autopilot.follow.alongHint")}</span>
        </>
      )}
    </div>
  );
}
