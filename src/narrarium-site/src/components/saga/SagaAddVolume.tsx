import { useEffect, useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { BookPlus, Plus } from "lucide-react";
import "@/i18n/saga";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BookEntry } from "@/types/settings";

export interface SagaAddVolumeProps {
  /** The saga lives in a project (the volumes are its books). `false`: a saga of its own repository (the old format), which cannot take volumes any more. */
  inProject: boolean;
  /** The books of the saga's project that can join it (`SagaView.candidates`). */
  candidates: BookEntry[];
  busy: boolean;
  onAdd: (book: BookEntry) => void;
  /** Creates a new book in the project and adds it to the saga, in one commit. */
  onCreate: (title: string) => Promise<boolean>;
}

/** Adds a book of the project to the saga, or creates a new book in it (inline: nothing to navigate to). */
export function SagaAddVolume({ inProject, candidates, busy, onAdd, onCreate }: SagaAddVolumeProps) {
  const { t } = useTranslation();
  const id = useId();
  const [selected, setSelected] = useState("");
  const [title, setTitle] = useState("");
  useEffect(() => {
    if (selected && !candidates.some((book) => book.id === selected)) setSelected("");
  }, [candidates, selected]);
  const chosen = candidates.find((book) => book.id === selected);

  /** Cleared only when the book was created: a conflict or a failure keeps what was typed, with the error on the page. */
  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = title.trim();
    if (!value || busy) return;
    if (await onCreate(value)) setTitle("");
  }

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-xl border bg-card p-4">
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="text-base font-semibold">{t("saga.page.add.title")}</h2>
        <p className="text-sm text-muted-foreground">{inProject ? t("saga.page.add.description") : t("saga.page.add.legacy")}</p>
      </div>
      {inProject && (
        <>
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
          <form onSubmit={submit} className="space-y-1.5 border-t pt-3">
            <Label htmlFor={`${id}-new`}>{t("saga.page.add.newTitle")}</Label>
            <p className="text-xs text-muted-foreground">{t("saga.page.add.createTitle")}</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input id={`${id}-new`} className="min-w-0 flex-1 [@media(pointer:coarse)]:h-11" value={title} placeholder={t("saga.page.add.newPlaceholder")} onChange={(event) => setTitle(event.target.value)} />
              <Button type="submit" variant="outline" className="[@media(pointer:coarse)]:h-11" disabled={busy || !title.trim()}>
                <BookPlus aria-hidden="true" />
                {busy ? t("saga.page.add.creating") : t("saga.page.add.createSubmit")}
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
