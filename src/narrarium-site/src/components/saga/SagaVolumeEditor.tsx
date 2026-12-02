import { useEffect, useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { SAGA_BOOK_STATUSES, SAGA_CHRONOLOGY_RELATIONS, type SagaBookStatus, type SagaChronology, type SagaChronologyRelation } from "narrarium-engine";
import "@/i18n/saga";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { VolumePatch } from "@/saga/sagaActions";
import type { SagaVolume } from "@/saga/sagaView";

export interface SagaVolumeEditorProps {
  /** The volume edited; `null` closes the dialog. */
  volume: SagaVolume | null;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  /** What changed, ready for `updateVolume`. */
  onSave: (patch: VolumePatch) => void;
}

const NO_RELATION = "none";

/**
 * What a volume is in the saga: its status, its role, its place among the volumes that are out (the publication order) and where its story stands in the
 * saga's time. The reading order is not here: it moves with the arrows of the list.
 */
export function SagaVolumeEditor({ volume, busy, onOpenChange, onSave }: SagaVolumeEditorProps) {
  const { t } = useTranslation();
  const id = useId();
  const [status, setStatus] = useState<SagaBookStatus>("planned");
  const [role, setRole] = useState("");
  const [publication, setPublication] = useState("");
  const [relation, setRelation] = useState<string>(NO_RELATION);
  const [position, setPosition] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const entry = volume?.entry;
  const publishedAs = entry?.publicationOrder !== undefined ? String(entry.publicationOrder) : "";

  useEffect(() => {
    if (!entry) return;
    setStatus(entry.status);
    setRole(entry.role ?? "");
    setPublication(entry.publicationOrder !== undefined ? String(entry.publicationOrder) : "");
    setRelation(entry.chronology?.relation ?? NO_RELATION);
    setPosition(entry.chronology?.position !== undefined ? String(entry.chronology.position) : "");
    setLabel(entry.chronology?.label ?? "");
    setError(null);
  }, [entry]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!entry) return;
    const placeText = publication.trim();
    const place = placeText ? Number(placeText) : null;
    if (place !== null && !(Number.isSafeInteger(place) && place >= 1)) {
      setError(t("saga.page.editor.invalidPublication"));
      return;
    }
    const positionText = position.trim().replace(",", ".");
    const where = positionText ? Number(positionText) : undefined;
    if (where !== undefined && !Number.isFinite(where)) {
      setError(t("saga.page.editor.invalidPosition"));
      return;
    }
    const chronology: SagaChronology = {
      ...(relation !== NO_RELATION ? { relation: relation as SagaChronologyRelation } : {}),
      ...(where !== undefined ? { position: where } : {}),
      ...(label.trim() ? { label: label.trim() } : {}),
      // Keys of the chronology this version does not know stay as they were.
      ...(entry.chronology?.extra ? { extra: entry.chronology.extra } : {}),
    };
    onSave({
      status,
      role: role.trim() || null,
      chronology: Object.keys(chronology).length ? chronology : null,
      // The publication order is sent only when it changed: saving the rest never renumbers the volumes that are out.
      ...(placeText !== publishedAs ? { publicationPlace: place } : {}),
    });
  }

  return (
    <Dialog open={Boolean(volume)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={submit} noValidate className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t("saga.page.editor.title", { title: entry?.title ?? "" })}</DialogTitle>
            <DialogDescription>{t("saga.page.editor.description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-status`}>{t("saga.page.editor.status")}</Label>
              <Select value={status} onValueChange={(value) => setStatus(value as SagaBookStatus)}>
                <SelectTrigger id={`${id}-status`} className="[@media(pointer:coarse)]:h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SAGA_BOOK_STATUSES.map((value) => <SelectItem key={value} value={value}>{t(`saga.status.${value}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-role`}>{t("saga.page.editor.role")}</Label>
              <Input id={`${id}-role`} className="[@media(pointer:coarse)]:h-11" value={role} placeholder={t("saga.page.editor.rolePlaceholder")} onChange={(event) => setRole(event.target.value)} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={`${id}-publication`}>{t("saga.page.editor.publication")}</Label>
              <Input id={`${id}-publication`} type="number" inputMode="numeric" min={1} step={1} className="[@media(pointer:coarse)]:h-11 sm:max-w-[10rem]" value={publication} aria-describedby={`${id}-publication-hint`} onChange={(event) => { setError(null); setPublication(event.target.value); }} />
              <p id={`${id}-publication-hint`} className="text-xs text-muted-foreground">{t("saga.page.editor.publicationHint")}</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-relation`}>{t("saga.page.editor.relation")}</Label>
              <Select value={relation} onValueChange={setRelation}>
                <SelectTrigger id={`${id}-relation`} className="[@media(pointer:coarse)]:h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_RELATION}>{t("saga.relation.none")}</SelectItem>
                  {SAGA_CHRONOLOGY_RELATIONS.map((value) => <SelectItem key={value} value={value}>{t(`saga.relation.${value}`)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-position`}>{t("saga.page.editor.position")}</Label>
              <Input id={`${id}-position`} inputMode="decimal" className="[@media(pointer:coarse)]:h-11" value={position} aria-describedby={`${id}-position-hint`} onChange={(event) => { setError(null); setPosition(event.target.value); }} />
              <p id={`${id}-position-hint`} className="text-xs text-muted-foreground">{t("saga.page.editor.positionHint")}</p>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={`${id}-label`}>{t("saga.page.editor.label")}</Label>
              <Input id={`${id}-label`} className="[@media(pointer:coarse)]:h-11" value={label} placeholder={t("saga.page.editor.labelPlaceholder")} onChange={(event) => setLabel(event.target.value)} />
            </div>
          </div>
          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="[@media(pointer:coarse)]:h-11" onClick={() => onOpenChange(false)}>{t("saga.page.editor.cancel")}</Button>
            <Button type="submit" className="[@media(pointer:coarse)]:h-11" disabled={busy}>{t("saga.page.editor.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
