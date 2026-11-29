import "@/i18n/shell";
import { useTranslation } from "react-i18next";
import { LayoutGrid, X } from "lucide-react";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { useActiveBooks } from "@/autopilot/useActiveBooks";
import { activeCounts } from "@/autopilot/activeBooks";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/store/uiStore";

/** Whether the floating tools are open on a phone: the Copilot, the autopilot, the book actions, one tap away from the button. */
export const useFloatingTools = create<{ open: boolean }>(() => ({ open: false }));

/**
 * The one button that opens the floating tools of a phone (the book actions, the autopilot, Brainstorming, the Copilot and its voice) in a stack above it: on
 * a phone they were five round and pill-shaped buttons, side by side and one above the other, over the text and the buttons of the page. It says that
 * the autopilot runs, or waits for the author, with a dot (a colour alone is not a message: the name says it in words). Wide screens keep the buttons. It stands above
 * the bar of actions a page keeps at the bottom of a phone (`--bottom-reserve`), never over it.
 */
export function ToolsToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const open = useFloatingTools((state) => state.open);
  const hidden = useUiStore((state) => state.floatingHidden);
  const counts = activeCounts(useActiveBooks());
  const note = counts.attention > 0 ? t("autopilot.launcherAttention", { count: counts.attention }) : counts.running > 0 ? t("autopilot.launcherRunning", { count: counts.running }) : "";
  if (hidden) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      data-tools-toggle
      aria-expanded={open}
      aria-controls="floating-tools"
      aria-label={note ? `${t("shell.tools")}: ${note}` : t("shell.tools")}
      title={t("shell.tools")}
      className={cn("relative h-11 w-11 shrink-0 rounded-full shadow-lg lg:hidden", open && "border-primary/50 bg-accent", className)}
      onClick={() => useFloatingTools.setState((state) => ({ open: !state.open }))}
    >
      {open ? <X className="h-5 w-5" aria-hidden="true" /> : <LayoutGrid className="h-5 w-5" aria-hidden="true" />}
      {note && !open && <span aria-hidden="true" className={cn("absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-background", counts.attention > 0 ? "bg-amber-500" : "bg-emerald-500 motion-safe:animate-pulse")} />}
    </Button>
  );
}
