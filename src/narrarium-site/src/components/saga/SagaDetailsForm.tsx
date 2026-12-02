import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import "@/i18n/saga";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface SagaDetailsFormProps {
  title: string;
  description: string;
  busy: boolean;
  onSave: (input: { title: string; description: string }) => void;
  onCancel: () => void;
}

/** The title and the description of a saga (they are written in its `saga.md` and in its `book.md`). */
export function SagaDetailsForm({ title, description, busy, onSave, onCancel }: SagaDetailsFormProps) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState(title);
  const [text, setText] = useState(description);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim()) onSave({ title: name, description: text });
  }

  return (
    <form onSubmit={submit} aria-labelledby={`${id}-heading`} className="space-y-3 rounded-xl border bg-card p-4">
      <h2 id={`${id}-heading`} className="text-base font-semibold">{t("saga.page.details.title")}</h2>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>{t("saga.page.details.name")}</Label>
        <Input id={`${id}-name`} className="[@media(pointer:coarse)]:h-11" value={name} required onChange={(event) => setName(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-description`}>{t("saga.page.details.description")}</Label>
        <Textarea id={`${id}-description`} rows={4} value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="[@media(pointer:coarse)]:h-11" disabled={busy || !name.trim()}>{t("saga.page.details.save")}</Button>
        <Button type="button" variant="outline" className="[@media(pointer:coarse)]:h-11" onClick={onCancel}>{t("saga.page.details.cancel")}</Button>
      </div>
    </form>
  );
}
