import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import "@/i18n/editorial";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** The fields of the launcher of an editorial run, shared with the page of the run presets: the same labels, hints, problems, touch targets. */

/** What a button of the launcher needs to be reached by a finger: 44 px, and the compact size of the screen of a desk. */
export const TOUCH_BUTTON = "h-11 sm:h-9";

export const FIELD_CLASS = "h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-9";

export function describedBy(...ids: Array<string | false | null | undefined>): string | undefined {
  const list = ids.filter(Boolean).join(" ");
  return list || undefined;
}

export function Problem({ id, text }: { id: string; text: string | null }) {
  return text ? <p id={id} className="text-xs font-medium text-destructive">{text}</p> : null;
}

export function TextField({ id, label, value, hint, problem, placeholder, note, disabled = false, onChange }: { id: string; label: string; value: string; hint?: string; problem: string | null; placeholder?: string; /** The id of a text that also describes the field (not an error of it). */ note?: string | false; disabled?: boolean; onChange: (value: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={describedBy(hint && `${id}-hint`, problem && `${id}-problem`, note)}
        className="h-11 sm:h-9"
        onChange={(event) => onChange(event.target.value)}
      />
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      <Problem id={`${id}-problem`} text={problem} />
    </div>
  );
}

/**
 * A number from `min` to `max` chosen from a list (whole numbers, or in steps of `step`: half marks for a vote), with a first entry for "none" (the empty value) when `emptyLabel`
 * is given. The value is always written with a point (what the engine reads); the entries show the decimal sign of the language. A value that is not in the list (a saved one) is
 * kept, so that it is seen and refused like any other.
 */
export function NumberSelect({ id, label, value, min, max, step = 1, emptyLabel, hint, problem, disabled = false, onChange }: { id: string; label: string; value: string; min: number; max: number; step?: number; emptyLabel?: string; hint?: string; problem: string | null; disabled?: boolean; onChange: (value: string) => void }) {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const numbers = Array.from({ length: Math.floor((max - min) / step + 1e-9) + 1 }, (_unused, index) => String(min + index * step));
  const shown = (number: string) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(number));
  const typed = value.trim().replace(",", ".");
  const extra = typed !== "" && !numbers.includes(typed) ? value.trim() : null;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      <select
        id={id}
        value={extra ?? (typed === "" && emptyLabel === undefined ? String(min) : typed)}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={describedBy(hint && `${id}-hint`, problem && `${id}-problem`)}
        className={FIELD_CLASS}
        onChange={(event) => onChange(event.target.value)}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {extra !== null && <option value={extra}>{extra}</option>}
        {numbers.map((number) => <option key={number} value={number}>{shown(number)}</option>)}
      </select>
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      <Problem id={`${id}-problem`} text={problem} />
    </div>
  );
}

export function CheckRow({ id, label, hint, note, checked, disabled = false, onChange }: { id: string; label: string; hint?: string; note?: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex min-h-11 items-start gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 h-5 w-5 shrink-0 accent-primary disabled:cursor-not-allowed"
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={describedBy(hint && `${id}-hint`, note && `${id}-note`)}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <label id={`${id}-label`} htmlFor={id} className={cn("font-medium", disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer")}>{label}</label>
        {hint && <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{hint}</span>}
        {note && <span id={`${id}-note`} className="block text-xs font-medium">{note}</span>}
      </span>
    </div>
  );
}

export function RadioCard({ id, name, checked, disabled = false, label, hint, onChange }: { id: string; name: string; checked: boolean; disabled?: boolean; label: string; hint: string; onChange: () => void }) {
  return (
    <label className={cn("flex min-h-11 items-start gap-2 rounded-lg border p-3 text-sm", checked ? "border-primary bg-primary/5" : "border-layer", disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer")}>
      <input id={id} type="radio" name={name} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={checked} disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} onChange={onChange} />
      <span className="min-w-0">
        <span id={`${id}-label`} className="font-medium">{label}</span>
        <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

export function Fact({ term, wide = false, children }: { term: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}

/** A section of the form; with an `id` it can be given the focus (it is where a problem that has no single field leads to). */
export function Section({ legend, children, className, id }: { legend: string; children: ReactNode; className?: string; id?: string }) {
  return (
    <fieldset id={id} tabIndex={id ? -1 : undefined} className={cn("min-w-0 space-y-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
      <legend className="mb-1 text-sm font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}
