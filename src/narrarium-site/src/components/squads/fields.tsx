import "@/i18n/squads";
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, CircleAlert, ExternalLink, TriangleAlert } from "lucide-react";
import type { SquadProblem } from "narrarium-engine";
import { Label } from "@/components/ui/label";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";

export const FIELD = "h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 sm:h-9";

/** What a problem of `validateSquad` says, in the language of the app (the engine's own words only for what the engine itself found in a request). */
export function useProblemText(): (problem: SquadProblem) => string {
  const { t } = useTranslation();
  return (problem) => (problem.code === "engine" ? problem.message : t(`squads.editor.problems.${problem.code}`, { defaultValue: problem.message, message: problem.message }));
}

export function Problems({ id, problems }: { id: string; problems: readonly SquadProblem[] }) {
  const text = useProblemText();
  if (!problems.length) return null;
  return (
    <ul id={id} className="space-y-0.5 text-sm">
      {problems.map((problem, index) => (
        <li key={`${problem.code}-${index}`} data-squad-problem={problem.severity} className={cn("flex items-start gap-1.5", problem.severity === "error" ? "font-medium text-destructive" : "text-amber-900 dark:text-amber-200")}>
          {problem.severity === "error" ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
          <span className="min-w-0 break-words">{text(problem)}</span>
        </li>
      ))}
    </ul>
  );
}

export const describedBy = (...ids: Array<string | false | null | undefined>) => ids.filter(Boolean).join(" ") || undefined;

/** A label, one control and what is said about it (a hint, and the problems of its path), joined for assistive technology. */
export function Field({ label, hint, problems = [], children, className }: { label: string; hint?: string; problems?: readonly SquadProblem[]; className?: string; children: (props: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode }) {
  const id = useId();
  const errors = problems.some((problem) => problem.severity === "error");
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      {children({ id, "aria-describedby": describedBy(hint && `${id}-hint`, problems.length > 0 && `${id}-problems`), "aria-invalid": errors ? true : undefined })}
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      <Problems id={`${id}-problems`} problems={problems} />
    </div>
  );
}

export function CheckField({ label, hint, checked, disabled = false, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-start gap-2 text-sm">
      <input id={id} type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-primary disabled:cursor-not-allowed" checked={checked} disabled={disabled} aria-describedby={hint ? `${id}-hint` : undefined} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0 py-0.5">
        <label htmlFor={id} className={cn("font-medium", disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer")}>{label}</label>
        {hint && <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </div>
  );
}

export function RadioRow({ name, value, current, label, disabled = false, onChange }: { name: string; value: string; current: string; label: string; disabled?: boolean; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <div className="flex min-h-11 items-start gap-2 text-sm">
      <input id={id} type="radio" name={name} value={value} checked={current === value} disabled={disabled} className="mt-1 h-5 w-5 shrink-0 accent-primary disabled:cursor-not-allowed" onChange={() => onChange(value)} />
      <label htmlFor={id} className={cn("min-w-0 py-0.5", disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer")}>{label}</label>
    </div>
  );
}

/** A group of the editor: a titled block on a wide screen, an accordion on a phone (one column, the lineup fields folded). */
export function Section({ title, summary, defaultOpen = false, children }: { title: string; summary?: string; defaultOpen?: boolean; children: ReactNode }) {
  const mobile = useMediaQuery("(max-width: 639px)");
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  if (!mobile) {
    return (
      <fieldset className="min-w-0 space-y-3 rounded-xl border border-layer bg-card p-4 shadow-sm">
        <legend className="px-1 text-sm font-semibold">{title}</legend>
        {children}
      </fieldset>
    );
  }
  return (
    <div className="rounded-xl border border-layer bg-card shadow-sm">
      <h3 className="text-sm font-semibold">
        <button type="button" aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1">{title}{summary && <span className="block text-xs font-normal text-muted-foreground">{summary}</span>}</span>
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground motion-safe:transition-transform", open && "rotate-180")} aria-hidden="true" />
        </button>
      </h3>
      {open && <div id={`${id}-panel`} className="min-w-0 space-y-3 border-t border-layer p-3">{children}</div>}
    </div>
  );
}

export function ProfileLink({ to, label, children }: { to: string; label: string; children: ReactNode }) {
  return (
    <Link to={to} aria-label={label} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-layer bg-muted/40 px-2.5 py-1 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(pointer:coarse)]:min-h-11">
      <span className="min-w-0 break-words">{children}</span>
      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}
