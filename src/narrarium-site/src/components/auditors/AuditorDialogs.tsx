import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import "@/i18n/auditors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** A question before something that cannot be undone from the page (a file deleted). */
export function ConfirmDialog({ open, title, description, confirmLabel, busy, onConfirm, onOpenChange }: {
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
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>{t("auditors.actions.cancel")}</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}{confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The name of a new auditor, asked before its file is written. */
export function NewAuditorDialog({ open, busy, onCreate, onOpenChange }: { open: boolean; busy?: boolean; onCreate: (name: string) => void; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState("");
  useEffect(() => { if (open) setName(""); }, [open]);
  const submit = () => { if (name.trim() && !busy) onCreate(name.trim()); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("auditors.newDialog.title")}</DialogTitle>
          <DialogDescription>{t("auditors.newDialog.description")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <Label htmlFor={`${id}-name`}>{t("auditors.newDialog.name")}</Label>
          <Input id={`${id}-name`} value={name} autoFocus onChange={(event) => setName(event.target.value)} />
          <DialogFooter className="mt-2 gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>{t("auditors.actions.cancel")}</Button>
            <Button type="submit" disabled={!name.trim() || busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}{t("auditors.actions.create")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The reason of a decision on findings: required where the engine requires one (it stays in their history), optional otherwise. */
export function ReasonDialog({ open, title, count, required, busy, onConfirm, onOpenChange }: {
  open: boolean;
  title: string;
  count: number;
  required: boolean;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  useEffect(() => { if (open) setReason(""); }, [open]);
  const ready = !required || Boolean(reason.trim());
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("auditors.audit.reason.count", { count })}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) onConfirm(reason.trim()); }}>
          <Label htmlFor={`${id}-reason`}>{required ? t("auditors.audit.reason.label") : t("auditors.audit.reason.optional")}</Label>
          <Textarea id={`${id}-reason`} value={reason} required={required} aria-describedby={`${id}-hint`} autoFocus className="min-h-24" onChange={(event) => setReason(event.target.value)} />
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("auditors.audit.reason.hint")}</p>
          <DialogFooter className="mt-2 gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>{t("auditors.audit.reason.cancel")}</Button>
            <Button type="submit" disabled={!ready || busy}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}{t("auditors.audit.reason.confirm")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
