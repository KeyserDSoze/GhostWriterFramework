import { useTranslation } from "react-i18next";
import { CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import "@/i18n/environments";

/** An entry of the Synopsis a batch would approve or reopen: its chapter and title, and whether it was approved before (changed or reopened since). */
export interface BatchEntry {
  number: number;
  title: string;
  again?: boolean;
}

/**
 * Asks before several entries of the Synopsis are approved (consolidated) or reopened in one commit: what it does, what it never touches, and the entries,
 * one by one. Nothing is written until the author confirms. `onCloseAutoFocus`: the host puts the focus on the outcome once the batch is done.
 */
export function ApproveEntriesDialog({ action, entries, busy, language, onCancel, onConfirm, onCloseAutoFocus }: {
  /** The batch, or `null` while the dialog is closed. */
  action: "approve" | "reopen" | null;
  entries: readonly BatchEntry[];
  busy: boolean;
  /** The language of the book, which the titles of the entries are written in. */
  language?: string;
  onCancel: () => void;
  onConfirm: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const count = entries.length;
  const approve = action !== "reopen";
  return (
    <Dialog open={action !== null} onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" data-approve-entries={action ?? ""} onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t(approve ? "environments.approval.confirm.title" : "environments.approval.confirm.reopenTitle", { count })}</DialogTitle>
          <DialogDescription>{t(approve ? "environments.approval.confirm.body" : "environments.approval.confirm.reopenBody")}</DialogDescription>
        </DialogHeader>
        <section aria-label={t("environments.approval.confirm.list")} className="max-h-64 overflow-y-auto rounded-lg border border-layer p-2">
          <ul className="space-y-1 text-sm">
            {entries.map((entry) => (
              <li key={entry.number} data-batch-entry={entry.number} className="break-words">
                <span className="font-medium">{t("environments.hub.chapter", { number: entry.number })}</span>
                {" — "}
                <span lang={language}>{entry.title.trim() || t("environments.hub.untitled")}</span>
                {approve && entry.again && <span className="text-xs text-muted-foreground"> · {t("environments.approval.confirm.again")}</span>}
              </li>
            ))}
          </ul>
        </section>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={onCancel}>{t("environments.approval.confirm.cancel")}</Button>
          <Button type="button" className="[@media(pointer:coarse)]:min-h-11" disabled={busy || !count} onClick={onConfirm} data-approve-confirm="">
            {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : approve ? <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> : <RotateCcw className="h-4 w-4" aria-hidden="true" />}
            {t(approve ? "environments.approval.confirm.approve" : "environments.approval.confirm.reopen", { count })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
