import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookPlus, Plus } from "lucide-react";
import "@/i18n/saga";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BookEntry } from "@/types/settings";
import { newBookInSagaHref } from "@/saga/sagaCatalog";

export interface SagaAddVolumeProps {
  sagaId: string;
  /** The books of the library on this device that can join the saga (`SagaView.candidates`). */
  candidates: BookEntry[];
  /** How many books in no saga have no working copy on this device (`SagaView.notHere`). */
  notHere: number;
  busy: boolean;
  onAdd: (book: BookEntry) => void;
}

/** Adds a book of the library to the saga, or creates a new book in it (the page that adds a book, with `?saga=`). */
export function SagaAddVolume({ sagaId, candidates, notHere, busy, onAdd }: SagaAddVolumeProps) {
  const { t } = useTranslation();
  const id = useId();
  const [selected, setSelected] = useState("");
  useEffect(() => {
    if (selected && !candidates.some((book) => book.id === selected)) setSelected("");
  }, [candidates, selected]);
  const chosen = candidates.find((book) => book.id === selected);

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-xl border bg-card p-4">
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="text-base font-semibold">{t("saga.page.add.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("saga.page.add.description")}</p>
      </div>
      {candidates.length ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor={`${id}-book`}>{t("saga.page.add.label")}</Label>
            <Select value={selected} onValueChange={setSelected}>
              <SelectTrigger id={`${id}-book`} className="[@media(pointer:coarse)]:h-11"><SelectValue placeholder={t("saga.page.add.placeholder")} /></SelectTrigger>
              <SelectContent>
                {candidates.map((book) => <SelectItem key={book.id} value={book.id}>{book.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Button type="button" className="[@media(pointer:coarse)]:h-11" disabled={!chosen || busy} onClick={() => chosen && onAdd(chosen)}>
            <Plus aria-hidden="true" />
            {t("saga.page.add.submit")}
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("saga.page.add.none")}</p>
      )}
      {notHere > 0 && <p className="text-xs text-muted-foreground">{t("saga.page.add.notHere", { count: notHere })}</p>}
      <Button asChild variant="outline" className="[@media(pointer:coarse)]:h-11">
        <Link to={newBookInSagaHref(sagaId)}>
          <BookPlus aria-hidden="true" />
          {t("saga.page.add.createNew")}
        </Link>
      </Button>
    </section>
  );
}
