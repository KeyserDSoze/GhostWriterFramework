import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import "@/i18n/shell";

export interface MoreSection {
  id: string;
  label: string;
  node: ReactNode;
}

/**
 * What the top bar of a phone keeps out of sight (the costs, the branch, the repository, the panels, the update), as a sheet at the bottom of the screen: a dialog (the focus stays in it,
 * Escape and the back gesture close it, the focus goes back to the button that opened it), a section for each thing with its name above it, and each section's own control under it,
 * which opens its detail (the costs page, the switcher of the branches, the menu of the repository). Nothing the bar hides is gone: it is one tap away. A control that opens a dialog of
 * its own closes the sheet first (`Topbar`).
 */
export default function MoreSheet({ open, onOpenChange, sections }: { open: boolean; onOpenChange: (open: boolean) => void; sections: MoreSection[] }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        bare
        hideCloseButton
        data-more-sheet
        onCloseAutoFocus={(event) => {
          // The button that opened it is the same in every page: the focus goes back to it, unless the control that was used opened a dialog of its own.
          event.preventDefault();
          if (!document.querySelector("[role='dialog'][data-state='open']:not([data-more-sheet])")) document.querySelector<HTMLElement>("[data-topbar-more]")?.focus();
        }}
        aria-describedby="more-sheet-description"
        className="inset-x-0 bottom-0 flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl border-x-0 border-b-0 bg-card text-card-foreground"
      >
        <header className="flex items-center gap-2 border-b px-4 py-2">
          <DialogTitle className="min-w-0 flex-1 truncate text-base font-semibold">{t("shell.moreTitle")}</DialogTitle>
          <Button variant="ghost" size="icon" aria-label={t("common.close")} onClick={() => onOpenChange(false)}><X className="h-4 w-4" aria-hidden="true" /></Button>
        </header>
        <DialogDescription id="more-sheet-description" className="sr-only">{t("shell.moreLabel")}</DialogDescription>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          {sections.map((section) => (
            <section key={section.id} data-more-section={section.id} aria-labelledby={`more-${section.id}`} className="space-y-1.5 [&:has(>div:empty)]:hidden">
              <h3 id={`more-${section.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{section.label}</h3>
              <div className="flex min-h-11 flex-wrap items-center gap-2">{section.node}</div>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
