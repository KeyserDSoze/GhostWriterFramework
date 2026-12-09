import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BookOpen, CircleHelp, Gavel, Loader2, Map as MapIcon, Pause, Play, Wand2 } from "lucide-react";
import type { PilotAction } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { pilotDialogHref, pilotEffect, pilotText, type PilotDialogRequest } from "@/autopilot/pilotModel";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { cn } from "@/lib/utils";

const TARGET = "[@media(pointer:coarse)]:min-h-11";

/** The icon of an action: what it does in one glance. */
function iconOf(action: PilotAction, busy: boolean) {
  if (busy) return <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />;
  const id = action.id;
  if (id === "pause") return <Pause className="h-4 w-4" aria-hidden="true" />;
  if (id.startsWith("decide-")) return <Gavel className="h-4 w-4" aria-hidden="true" />;
  if (id.startsWith("review-") || id === "open-stage" || id === "finished-all") return <BookOpen className="h-4 w-4" aria-hidden="true" />;
  if (id === "plan-next" || id === "change-plan" || id === "finished-plan") return <MapIcon className="h-4 w-4" aria-hidden="true" />;
  if (id.startsWith("validate-")) return <Wand2 className="h-4 w-4" aria-hidden="true" />;
  if (id === "answer") return <CircleHelp className="h-4 w-4" aria-hidden="true" />;
  return <Play className="h-4 w-4" aria-hidden="true" />;
}

export interface PilotButtonProps {
  bookId: string;
  action: PilotAction;
  /** The page that holds the dialogs opens them here; the dock and the hub give none, and the button leads to the live page, which opens the dialog. */
  onDialog?: (dialog: PilotDialogRequest) => void;
  variant?: "default" | "outline" | "ghost";
  size?: "default" | "sm";
  disabled?: boolean;
  /** A reason the button cannot act, named by `aria-describedby`. */
  describedBy?: string;
  /** The accessible name when it has to say more than the label (which bar, which book). */
  name?: string;
  className?: string;
  /** What the author sees of the action: its label (`true`, the default) or only the icon with the label for a screen reader. */
  showLabel?: boolean;
  /** One line, cut with an ellipsis when it does not fit (the bar of a phone keeps its buttons in a row); the accessible name stays whole. */
  truncate?: boolean;
}

/**
 * The button of one action of the pilot, in the card of the page, the band, the live panel and the hub. The label is the engine's (`pilotNext`: the only labels the pages show); what the click does is
 * `pilotEffect`: a command of the autopilot (pause, resume, run one chapter), a link to the page where the work is, or a dialog. One component, so the primary action reads and acts the same everywhere.
 */
export function PilotButton({ bookId, action, onDialog, variant = "default", size = "default", disabled, describedBy, name, className, showLabel = true, truncate = false }: PilotButtonProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const { commands, busy } = useAutopilotActions(bookId);
  const effect = pilotEffect(action, bookId);
  const label = pilotText(action.label, language);
  const text = truncate ? <span className="min-w-0 truncate">{label}</span> : label;
  const accessible = name ?? label;
  const working = busy === "start" || busy === "pause";
  const common = { variant, size, className: cn(TARGET, className), "aria-describedby": describedBy, "data-pilot-action": action.id, ...(action.stage ? { "data-pilot-stage": action.stage } : {}) } as const;

  if (effect.kind === "link") {
    return (
      <Button asChild {...common}>
        <Link to={effect.to} aria-label={accessible}>{iconOf(action, false)}{showLabel ? text : <span className="sr-only">{label}</span>}</Link>
      </Button>
    );
  }
  if (effect.kind === "dialog" && !onDialog) {
    return (
      <Button asChild {...common}>
        <Link to={pilotDialogHref(bookId, action)} aria-label={accessible}>{iconOf(action, false)}{showLabel ? text : <span className="sr-only">{label}</span>}</Link>
      </Button>
    );
  }
  const run = () => {
    if (effect.kind === "dialog") onDialog?.(effect.dialog);
    else if (effect.command === "pause") void commands.pause("after-step");
    else if (effect.command === "run-chapter") void commands.runOne("chapter");
    else void commands.resume();
  };
  return (
    <Button type="button" {...common} aria-label={accessible} aria-busy={working || undefined} disabled={disabled || (working && effect.kind === "command")} onClick={run}>
      {iconOf(action, working && effect.kind === "command")}
      {showLabel ? text : <span className="sr-only">{t("pilot.action.sr", { label })}</span>}
    </Button>
  );
}
