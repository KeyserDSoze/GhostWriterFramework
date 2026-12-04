import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, RotateCcw } from "lucide-react";
import type { MemoryRebuildEstimate } from "narrarium-engine";
import "@/i18n/bookMemory";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMoney } from "@/costs/useMoney";

export interface RebuildDialogProps {
  open: boolean;
  running: boolean;
  /** Asks the engine what a rebuild would read and cost. */
  estimate: () => Promise<MemoryRebuildEstimate | null>;
  onConfirm: () => void;
  onCancel: () => void;
}

/** «Rebuild from scratch»: said in words, with an estimate of what it reads and costs, and confirmed. Nothing starts until the author confirms. */
export function RebuildDialog({ open, running, estimate, onConfirm, onCancel }: RebuildDialogProps) {
  const { t } = useTranslation();
  const money = useMoney();
  const [value, setValue] = useState<MemoryRebuildEstimate | null | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      setValue(undefined);
      return;
    }
    let alive = true;
    void estimate().then((result) => { if (alive) setValue(result); }, () => { if (alive) setValue(null); });
    return () => { alive = false; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !running) onCancel(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("bookMemory.rebuild.title")}</DialogTitle>
          <DialogDescription>{t("bookMemory.rebuild.body")}</DialogDescription>
        </DialogHeader>
        <div role="status" className="space-y-1 text-sm">
          {value === undefined && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("bookMemory.rebuild.estimating")}</p>}
          {value && (
            <>
              <p>{t("bookMemory.rebuild.estimate", { tokens: value.inputTokens.toLocaleString(), chapters: value.chapters })}</p>
              <p className="font-medium">{value.cost !== undefined ? t("bookMemory.rebuild.cost", { amount: money.amount(value.cost, value.currency, { zero: "amount" }) }) : t("bookMemory.rebuild.costUnknown")}</p>
            </>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className="[@media(pointer:coarse)]:min-h-11" disabled={running} onClick={onCancel}>{t("bookMemory.rebuild.cancel")}</Button>
          <Button type="button" variant="destructive" className="[@media(pointer:coarse)]:min-h-11" disabled={running || value === undefined} onClick={onConfirm}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-4 w-4" aria-hidden="true" />}{running ? t("bookMemory.rebuild.running") : t("bookMemory.rebuild.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
