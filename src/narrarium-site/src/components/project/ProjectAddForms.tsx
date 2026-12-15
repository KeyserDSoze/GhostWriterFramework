import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { BookPlus, Library } from "lucide-react";
import "@/i18n/project";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export interface ProjectSagaChoice {
  /** The saga's uid (`sg-…`). */
  uid: string;
  name: string;
}

/** Adds a book to the project right where the project is shown: its title and, when the project has sagas, the saga it joins. */
export function AddBookToProjectForm({ sagas, busy, onSubmit }: { sagas: ProjectSagaChoice[]; busy: boolean; onSubmit: (input: { title: string; sagaUid: string | null }) => Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [title, setTitle] = useState("");
  const [saga, setSaga] = useState("none");

  /** What was typed is cleared only when the book was added: a conflict or a failure keeps it, with the error on the page. */
  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = title.trim();
    if (!value || busy) return;
    if (await onSubmit({ title: value, sagaUid: saga === "none" ? null : saga })) setTitle("");
  }

  return (
    <form onSubmit={submit} aria-labelledby={`${id}-heading`} className="space-y-3 rounded-xl border bg-card p-4">
      <h2 id={`${id}-heading`} className="flex items-center gap-2 text-base font-semibold"><BookPlus className="h-4 w-4" aria-hidden="true" />{t("project.page.addBook.title")}</h2>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-title`}>{t("project.page.addBook.name")}</Label>
          <Input id={`${id}-title`} className="[@media(pointer:coarse)]:h-11" value={title} placeholder={t("project.page.addBook.placeholder")} onChange={(event) => setTitle(event.target.value)} />
        </div>
        {sagas.length > 0 && (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-saga`}>{t("project.page.addBook.saga")}</Label>
            <Select value={saga} onValueChange={setSaga}>
              <SelectTrigger id={`${id}-saga`} className="[@media(pointer:coarse)]:h-11"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">{t("project.page.addBook.noSaga")}</SelectItem>
                {sagas.map((item) => <SelectItem key={item.uid} value={item.uid}>{item.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      <Button type="submit" className="[@media(pointer:coarse)]:h-11" disabled={busy || !title.trim()}>
        <BookPlus aria-hidden="true" />
        {busy ? t("project.page.addBook.creating") : t("project.page.addBook.submit")}
      </Button>
    </form>
  );
}

/** Adds a saga to the project: its title. */
export function AddSagaToProjectForm({ busy, onSubmit }: { busy: boolean; onSubmit: (title: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const id = useId();
  const [title, setTitle] = useState("");

  /** Cleared only when the saga was added. */
  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = title.trim();
    if (!value || busy) return;
    if (await onSubmit(value)) setTitle("");
  }

  return (
    <form onSubmit={submit} aria-labelledby={`${id}-heading`} className="space-y-3 rounded-xl border bg-card p-4">
      <h2 id={`${id}-heading`} className="flex items-center gap-2 text-base font-semibold"><Library className="h-4 w-4" aria-hidden="true" />{t("project.page.addSaga.title")}</h2>
      <div className="space-y-1.5 sm:max-w-md">
        <Label htmlFor={`${id}-title`}>{t("project.page.addSaga.name")}</Label>
        <Input id={`${id}-title`} className="[@media(pointer:coarse)]:h-11" value={title} placeholder={t("project.page.addSaga.placeholder")} onChange={(event) => setTitle(event.target.value)} />
      </div>
      <Button type="submit" variant="outline" className="[@media(pointer:coarse)]:h-11" disabled={busy || !title.trim()}>
        <Library aria-hidden="true" />
        {busy ? t("project.page.addSaga.creating") : t("project.page.addSaga.submit")}
      </Button>
    </form>
  );
}
