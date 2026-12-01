export interface FinalDecisionFieldProps {
  id: string;
  checked: boolean;
  disabled?: boolean;
  label: string;
  hint: string;
  onChange: (checked: boolean) => void;
  className?: string;
}

/** One opt-in decisive pass after the ordinary rounds of a design workflow. */
export function FinalDecisionField({ id, checked, disabled = false, label, hint, onChange, className = "" }: FinalDecisionFieldProps) {
  return (
    <label className={`flex min-h-11 cursor-pointer items-start gap-2 text-sm ${className}`}>
      <input
        type="checkbox"
        data-design-final-decision=""
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <span id={`${id}-label`} className="font-medium">{label}</span>
        <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
