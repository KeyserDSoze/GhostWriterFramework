import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import "@/i18n/researchers";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** A question before something that cannot be undone from the page (a researcher's file deleted). */
export function ResearcherConfirmDialog({ open, title, description, confirmLabel, busy, onConfirm, onOpenChange }: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>{t("researchers.actions.cancel")}</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The name of a new researcher, asked before its file is written. */
export function NewResearcherDialog({ open, busy, onCreate, onOpenChange }: { open: boolean; busy?: boolean; onCreate: (name: string) => void; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState("");
  useEffect(() => { if (open) setName(""); }, [open]);
  const submit = () => { if (name.trim() && !busy) onCreate(name.trim()); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("researchers.newDialog.title")}</DialogTitle>
          <DialogDescription>{t("researchers.newDialog.description")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <Label htmlFor={`${id}-name`}>{t("researchers.newDialog.name")}</Label>
          <Input id={`${id}-name`} value={name} autoFocus onChange={(event) => setName(event.target.value)} />
          <DialogFooter className="mt-2 gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>{t("researchers.actions.cancel")}</Button>
            <Button type="submit" disabled={!name.trim() || busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}{t("researchers.actions.create")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
