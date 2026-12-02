import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { OUTLINE_DESIGN_FIELDS } from "narrarium-engine";
import "@/i18n/compare";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDesignLabel } from "@/components/compare/VersionColumns";
import { activeVersion, designFields, draftVersion, type CombinedVersion, type SynopsisDraftItem, type VersionView } from "@/compare/synopsisCompareModel";

/** A field of the design as the editor holds it: a text, a list (one item a line), a flag, or a value it keeps as it is. */
type FieldDraft = { kind: "text" | "list"; text: string } | { kind: "flag"; value: boolean } | { kind: "other"; raw: unknown };

const KIND = new Map<string, "text" | "list" | "flag">(OUTLINE_DESIGN_FIELDS.map((field) => [field.key, field.kind]));

function kindOf(key: string, value: unknown): FieldDraft["kind"] {
  const known = KIND.get(key);
  if (known) return known;
  if (typeof value === "string" || typeof value === "number") return "text";
  if (typeof value === "boolean") return "flag";
  if (Array.isArray(value) && value.every((item) => typeof item === "string" || typeof item === "number")) return "list";
  return "other";
}

/** The fields of both versions, filled from the one the author starts from. */
function designDrafts(base: VersionView | null, other: VersionView | null): Record<string, FieldDraft> {
  const keys = [...new Set([...designFields(base?.design), ...designFields(other?.design)].map((field) => field.key))];
  return Object.fromEntries(keys.map((key): [string, FieldDraft] => {
    const value = base?.design?.[key];
    const kind = kindOf(key, value ?? other?.design?.[key]);
    if (kind === "flag") return [key, { kind, value: value === true }];
    if (kind === "other") return [key, { kind, raw: value }];
    const text = Array.isArray(value) ? value.map(String).join("\n") : value === undefined || value === null ? "" : String(value);
    return [key, { kind, text }];
  }));
}

function designOf(fields: Record<string, FieldDraft>): Record<string, unknown> {
  const design: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    if (field.kind === "flag") {
      if (field.value) design[key] = true;
    } else if (field.kind === "other") {
      if (field.raw !== undefined && field.raw !== null) design[key] = field.raw;
    } else if (field.kind === "list") {
      const items = field.text.split("\n").map((item) => item.trim()).filter(Boolean);
      if (items.length) design[key] = items;
    } else if (field.text.trim()) design[key] = field.text.trim();
  }
  return design;
}

export interface SynopsisCombineEditorProps {
  item: SynopsisDraftItem;
  busy: boolean;
  onSave: (version: CombinedVersion) => void;
  onCancel: () => void;
}

/**
 * «Edit / combine»: the author writes a third version, starting from the draft or from the current entry, field by field. Saving makes a new draft of the
 * chapter, which changes nothing in the Synopsis until the author chooses it.
 */
export function SynopsisCombineEditor({ item, busy, onSave, onCancel }: SynopsisCombineEditorProps) {
  const { t } = useTranslation();
  const id = useId();
  const label = useDesignLabel();
  const current = activeVersion(item);
  const draft = draftVersion(item);
  const versionOf = (from: "draft" | "current") => (from === "current" ? current : draft);
  const [from, setFrom] = useState<"draft" | "current">(draft ? "draft" : "current");
  const fill = (start: "draft" | "current") => {
    const base = versionOf(start);
    return { title: base?.title ?? "", body: base?.body ?? "", ghostwriter: base?.ghostwriter ?? "", design: designDrafts(base, versionOf(start === "draft" ? "current" : "draft")) };
  };
  const [fields, setFields] = useState(() => fill(from));
  const [note, setNote] = useState("");

  const start = (next: "draft" | "current") => {
    setFrom(next);
    setFields(fill(next));
  };
  const setDesign = (key: string, value: FieldDraft) => setFields((previous) => ({ ...previous, design: { ...previous.design, [key]: value } }));
  const empty = !fields.title.trim() && !fields.body.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (empty || busy) return;
    const design = designOf(fields.design);
    onSave({ title: fields.title.trim(), body: fields.body, ...(fields.ghostwriter.trim() ? { ghostwriter: fields.ghostwriter.trim() } : {}), ...(Object.keys(design).length ? { design } : {}), note: note.trim() });
  };

  return (
    <form data-draft-combine="" aria-labelledby={`${id}-title`} onSubmit={submit} className="min-w-0 space-y-3 rounded-lg border border-layer bg-background p-3">
      <p id={`${id}-title`} className="text-sm font-semibold">{t("compare.combine.title")}</p>
      <p className="text-xs text-muted-foreground">{t("compare.combine.intro")}</p>
      {current && draft && (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-1 text-xs font-medium">{t("compare.combine.from")}</legend>
          {(["draft", "current"] as const).map((option) => (
            <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${from === option ? "border-primary bg-primary/5 font-medium" : "border-layer"}`}>
              <input type="radio" name={`${id}-from`} value={option} className="h-4 w-4 shrink-0 accent-primary" checked={from === option} onChange={() => start(option)} />
              {t(option === "draft" ? "compare.combine.fromDraft" : "compare.combine.fromCurrent")}
            </label>
          ))}
        </fieldset>
      )}
      <div className="space-y-1">
        <Label htmlFor={`${id}-name`}>{t("compare.combine.titleLabel")}</Label>
        <Input id={`${id}-name`} value={fields.title} onChange={(event) => setFields((previous) => ({ ...previous, title: event.target.value }))} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-text`}>{t("compare.combine.textLabel")}</Label>
        <Textarea id={`${id}-text`} rows={8} value={fields.body} onChange={(event) => setFields((previous) => ({ ...previous, body: event.target.value }))} />
      </div>
      {Object.entries(fields.design).map(([key, field]) => (
        <div key={key} className="space-y-1" data-combine-field={key}>
          {field.kind === "flag" ? (
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={field.value} onChange={(event) => setDesign(key, { kind: "flag", value: event.target.checked })} />
              {label(key)}
            </label>
          ) : field.kind === "other" ? (
            <>
              <p className="text-sm font-medium">{label(key)}</p>
              <p className="text-xs text-muted-foreground">{t("compare.combine.keptAsItIs")}</p>
            </>
          ) : (
            <>
              <Label htmlFor={`${id}-design-${key}`}>{label(key)}</Label>
              <Textarea id={`${id}-design-${key}`} rows={field.kind === "list" ? 3 : 2} value={field.text} aria-describedby={field.kind === "list" ? `${id}-list-hint` : undefined} onChange={(event) => setDesign(key, { kind: field.kind, text: event.target.value })} />
            </>
          )}
        </div>
      ))}
      {Object.values(fields.design).some((field) => field.kind === "list") && <p id={`${id}-list-hint`} className="text-xs text-muted-foreground">{t("compare.combine.listHint")}</p>}
      <div className="space-y-1">
        <Label htmlFor={`${id}-note`}>{t("compare.combine.noteLabel")}</Label>
        <Textarea id={`${id}-note`} rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {empty && <p className="text-xs text-muted-foreground">{t("compare.combine.empty")}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy || empty}>
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}{t("compare.combine.save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy} onClick={onCancel}>{t("compare.combine.cancel")}</Button>
      </div>
    </form>
  );
}
