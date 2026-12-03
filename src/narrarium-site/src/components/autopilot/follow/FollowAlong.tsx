import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useBookStructure } from "@/hooks/useBookStructure";
import { samePage, type FollowTarget } from "@/autopilot/followTarget";
import { FOLLOW_LOOK_MS, followHold, readFollowEnvironment, type FollowHold } from "@/autopilot/followPolicy";
import { useAutopilotStore, type FollowStop } from "@/autopilot/store";
import { describeTarget, useCurrentStep, useFollowTarget } from "@/autopilot/useFollow";
import { TOUCH_TARGET } from "@/components/autopilot/live/touchTarget";
import { cn } from "@/lib/utils";

/** How many of the pages the autopilot worked on last count as «where it works» for a link that was taken just as it moved on. */
const RECENT_TARGETS = 3;

/** How long the strip that says why it stopped stays, when nobody is in it. */
const STOPPED_FOR_MS = 10_000;
/** What the author's hands do to the page: the moment of the last of these is how long it has been left alone. */
const TOUCHES = ["pointerdown", "keydown", "wheel", "touchmove"] as const;

const withoutHash = (href: string) => href.replace(/#.*$/, "");
const STOP_MESSAGE: Record<FollowStop, string> = { stopped: "stopped", "moved-away": "movedAway", ended: "ended" };

/**
 * «Follow along»: keeps the page where the autopilot of a book works. When the step it does leads to another page (the chapter it writes, the Synopsis it designs)
 * the page goes there, as long as that costs the author nothing (`followHold`): never while they type, never with changes that were not saved, never while a window is
 * open, and not a moment after they touched the page. Then the strip says where the autopilot is, and offers to go there. It never moves the focus; it says where it went
 * to a screen reader, politely; it stops with one tap, and by itself when the author goes somewhere else (it would only pull them back) or the run is over.
 * It is a strip at the top of the page, which stays in sight while the page scrolls.
 */
export function FollowAlong({ bookId }: { bookId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const here = `${location.pathname}${location.search}`;
  // Followed, stopped (what says why it stopped is still shown), or neither (dismissed: the strip goes, and does nothing before it does).
  const active = useAutopilotStore((state) => state.follow?.bookId === bookId);
  const stopped = useAutopilotStore((state) => (state.follow?.bookId === bookId ? state.follow.stopped ?? null : null));
  const following = active && !stopped;
  const status = useAutopilotStore((state) => state.summaries[bookId]?.status);
  // The chapters of the book are what the steps lead to: they are loaded for the book that is followed, wherever the author is.
  useBookStructure(bookId);
  const step = useCurrentStep(bookId);
  const target = useFollowTarget(bookId, step);
  const [held, setHeld] = useState<{ target: FollowTarget; reason: FollowHold | null } | null>(null);
  const [message, setMessage] = useState("");
  const lastTouched = useRef(0);
  const moved = useRef(false);
  const expected = useRef<string | null>(null);
  const seen = useRef(here);
  const targetRef = useRef(target);
  targetRef.current = target;
  // The pages the autopilot worked on a moment ago: a link of the panel can land on one after the run has moved on to the next, and that is not going elsewhere.
  const recent = useRef<string[]>([]);
  if (target && recent.current[recent.current.length - 1] !== target.href) recent.current = [...recent.current, target.href].slice(-RECENT_TARGETS);
  const strip = useRef<HTMLDivElement>(null);
  // Set the moment it stops, before the render that shows it: an effect of the same render that stopped it must not move the page once more.
  const halted = useRef(false);
  halted.current = halted.current && stopped !== null;

  const stop = useCallback((reason: FollowStop) => {
    halted.current = true;
    useAutopilotStore.getState().setFollow({ bookId, stopped: reason });
    setHeld(null);
    setMessage(t(`autopilot.follow.strip.${STOP_MESSAGE[reason]}`));
  }, [bookId, t]);

  const go = useCallback((next: FollowTarget) => {
    expected.current = withoutHash(next.href);
    // The first move is a step of the history (back leads to the page the author was on), the next ones take the place of the one before.
    navigate(next.href, { replace: moved.current });
    moved.current = true;
    setHeld(null);
    setMessage(t("autopilot.follow.strip.moved", { where: describeTarget(t, next) }));
  }, [navigate, t]);

  useEffect(() => {
    if (!following) return undefined;
    const touch = () => { lastTouched.current = Date.now(); };
    for (const name of TOUCHES) window.addEventListener(name, touch, { capture: true, passive: true });
    return () => { for (const name of TOUCHES) window.removeEventListener(name, touch, { capture: true }); };
  }, [following]);

  // The author went somewhere else, not the autopilot's doing: following would only pull them back.
  useEffect(() => {
    if (!following || here === seen.current) return;
    // Where the autopilot works is not elsewhere: «Follow» (the link of the panel) takes the author there too.
    const arrived = (expected.current !== null && here === expected.current) || (targetRef.current !== null && samePage(targetRef.current.href, here)) || recent.current.some((href) => samePage(href, here));
    seen.current = here;
    if (arrived) expected.current = null;
    else stop("moved-away");
  }, [here, following, stop]);

  useEffect(() => {
    if (following && (status === "completed" || status === "error")) stop("ended");
  }, [status, following, stop]);

  // The page goes where the autopilot works, when it can; when it cannot it says so and waits for the author, or for its moment.
  const href = target?.href;
  useEffect(() => {
    const wanted = targetRef.current;
    if (!following || !wanted) return undefined;
    if (samePage(wanted.href, here)) {
      setHeld(null);
      return undefined;
    }
    const look = (): boolean => {
      if (halted.current) return true;
      const { reason, waiting } = followHold(readFollowEnvironment(lastTouched.current));
      if (reason) {
        setHeld((current) => (current && current.target.href === wanted.href && current.reason === reason ? current : { target: wanted, reason }));
        return false;
      }
      if (waiting) {
        setHeld(null);
        return false;
      }
      go(wanted);
      return true;
    };
    if (look()) return undefined;
    const timer = window.setInterval(() => { if (look()) window.clearInterval(timer); }, FOLLOW_LOOK_MS);
    return () => window.clearInterval(timer);
  }, [href, here, following, go]);

  // What says why it stopped goes after a while, unless the author is reading it.
  useEffect(() => {
    if (!stopped) return undefined;
    const timer = window.setTimeout(() => {
      if (strip.current?.contains(document.activeElement)) return;
      useAutopilotStore.getState().setFollow(null);
    }, STOPPED_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [stopped]);

  const where = target ? describeTarget(t, target) : null;
  const text = stopped ? t(`autopilot.follow.strip.${STOP_MESSAGE[stopped]}`) : where ? t("autopilot.follow.strip.on", { where }) : t("autopilot.follow.strip.waiting");
  const onClick = () => (stopped ? useAutopilotStore.getState().setFollow(null) : stop("stopped"));

  return (
    <div
      ref={strip}
      role="region"
      aria-label={t("autopilot.follow.strip.label")}
      data-follow-along={stopped ?? "on"}
      className="sticky top-0 z-30 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-layer bg-card px-3 py-2 text-sm text-card-foreground shadow-sm"
    >
      <Radio className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <p className="min-w-0 flex-1 break-words">
        {text}
        {!stopped && held?.reason && <span data-follow-hold={held.reason} className="block text-xs text-muted-foreground">{t(`autopilot.follow.hold.${held.reason}`)}</span>}
      </p>
      {!stopped && held && (
        <Button type="button" size="sm" variant="outline" data-follow-go="" className={cn(TOUCH_TARGET, "h-auto")} onClick={() => go(held.target)}>
          {t("autopilot.follow.strip.go", { where: describeTarget(t, held.target) })}
        </Button>
      )}
      <Button type="button" size="sm" variant="ghost" data-follow-stop="" className={cn(TOUCH_TARGET, "h-auto")} onClick={onClick}>
        {stopped ? t("autopilot.follow.strip.close") : t("autopilot.follow.strip.stop")}
      </Button>
      <span role="status" className="sr-only">{message}</span>
    </div>
  );
}
