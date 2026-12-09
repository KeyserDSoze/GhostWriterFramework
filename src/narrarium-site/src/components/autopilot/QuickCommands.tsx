import { useState, type ReactNode } from "react";
import type { PilotSummary } from "narrarium-engine";
import { useTranslation } from "react-i18next";
import { ChevronDown, Loader2, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RemoteRunNotice } from "@/components/autopilot/RemoteRunNotice";
import { useQuickModel, type QuickVariant } from "@/components/autopilot/quick/model";
import { PublishGroup } from "@/components/autopilot/quick/PublishGroup";
import { RunGroup } from "@/components/autopilot/quick/RunGroup";
import { StudioLink } from "@/components/autopilot/quick/StudioLink";
import { HandoverFailure, StatusChips } from "@/components/autopilot/quick/Status";
import { WhereGroup } from "@/components/autopilot/quick/WhereGroup";
import { cn } from "@/lib/utils";

export interface QuickCommandsProps {
  bookId: string;
  /** `page`: the band of the autopilot page of the book. `dock`: the compact bar of the live panel. `hub`: the card of the book on the page of every book (only what runs). */
  variant: QuickVariant;
  /** The paragraph that tells what Resume does when a profile file has problems: Resume is described by it. The notice that holds it is the page's or the panel's own. */
  profileHintId?: string;
  /** What heads the bar: the name of the book in the live panel (the default), anything else (a selector of books), or nothing (`null`) when whoever shows it already says which book it is. */
  heading?: ReactNode | null;
  /** Draw a frame around the bar. The page has one; the live panel draws it for the bar of a book that has no card of its own. */
  framed?: boolean;
  /** What the page puts next to the main action of a run that is stopped (a button to read the chapter that was just closed). */
  runExtra?: ReactNode;
  /** `hide`: the main action of the pilot is in a card of the page, so the bar keeps only what the card does not have (the page, when it is wide enough to show the card beside it). */
  primary?: "show" | "hide";
  /** The pilot the page read (with the local fallback for a book the engine has no summary of): the bar's main action is its primary one. Absent: the engine's `summary.pilot`. */
  pilot?: PilotSummary | null;
  /** The bar for a place that is short of room (the band of a narrow page, the bar at the bottom of a phone): where the book is published and where it runs are behind a “More” button. */
  condensed?: boolean;
}

/** The actions of the bar that are on their way, said in words while they are (the others are operations of the book, which the page and the panel already say). */
const OWN_ACTIONS = new Set(["pause", "stop", "cancel-pause", "start", "options", "publish", "handover"]);

/**
 * The quick commands of the autopilot of one book: pause after this step or at the end of the chapter (and take the pause back), stop now,
 * run one step or one chapter, where the book is published to GitHub, and where the autopilot runs (this browser or the personal server,
 * and when it passes to the other), and the way to the Studio, where the proposals of an editorial run wait. On the autopilot page, in the "This book" tab of the live panel, and above the live feed.
 *
 * It reads everything it needs by itself and shows nothing for a book whose autopilot has not started. A control that is not available says
 * why in words next to it, and the control points at the words; every control has a name that says which book it commands and from which bar
 * (the page or the panel), so two bars on the same screen never repeat a name.
 */
export function QuickCommands({ bookId, variant, profileHintId, heading, framed, runExtra, condensed = false, primary = "show", pilot }: QuickCommandsProps) {
  const { t } = useTranslation();
  const model = useQuickModel(bookId, variant);
  const [more, setMore] = useState(false);
  if (!model) return null;

  const framedBar = framed ?? variant === "page";
  // The card of a book on the page of every book keeps what runs: where it is published and where it runs are on the book's own page.
  const placed = variant !== "hub";
  const title = heading === undefined ? (variant === "dock" ? <p className="min-w-0 break-words text-sm font-semibold">{model.book.name}</p> : null) : heading;
  const own = model.busy && OWN_ACTIONS.has(model.busy) ? model.busy : null;

  return (
    <div
      role="group"
      aria-label={t("autopilot.quick.groupLabel", { context: model.context })}
      data-quick-commands={variant}
      className={cn("min-w-0 space-y-2", framedBar && (variant === "page" ? "rounded-2xl border border-layer bg-card p-3 shadow-sm sm:p-4" : "rounded-xl border p-3"))}
    >
      {title}
      <RunGroup
        model={model}
        profileHintId={profileHintId}
        runExtra={runExtra}
        primary={primary}
        pilot={pilot ?? model.pilot}
        trailing={condensed && placed ? (
          <Button size="sm" variant="ghost" aria-expanded={more} aria-controls={more ? model.ids.more : undefined} aria-label={model.named(t("autopilot.quick.more"))} onClick={() => setMore((open) => !open)}>
            <MoreHorizontal className="h-4 w-4" aria-hidden /><span className="max-sm:sr-only">{t("autopilot.quick.more")}</span><ChevronDown className={cn("h-4 w-4 transition-transform", more && "rotate-180")} aria-hidden />
          </Button>
        ) : undefined}
      />
      <StatusChips model={model} />
      {placed && (!condensed || more) && (
        <div id={model.ids.more} className="grid grid-cols-2 items-stretch gap-2 sm:flex sm:flex-wrap sm:items-start max-sm:[&>*:only-child]:col-span-2 max-sm:[&_button]:h-auto max-sm:[&_button]:min-h-9 max-sm:[&_button]:w-full max-sm:[&_button]:justify-start max-sm:[&_button]:whitespace-normal max-sm:[&_button]:text-left">
          <PublishGroup model={model} />
          <WhereGroup model={model} />
          <StudioLink model={model} />
        </div>
      )}
      {own && (
        <p id={model.ids.busy} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
          <span>{t(`autopilot.quick.busy.${own}`)}</span>
        </p>
      )}
      <RemoteRunNotice bookId={bookId} control={model.control} id={model.ids.remote} context={model.context} />
      <HandoverFailure model={model} />
    </div>
  );
}
