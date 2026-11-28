export interface RoomSwitchFieldProps {
  /** The start of the ids of the label and of the line under it. */
  id: string;
  /** What the switch is (`data-design-wildcards`): the point of the run the room is asked at. */
  name: string;
  checked: boolean;
  disabled: boolean;
  label: string;
  /** What it does, or why it cannot be turned on. */
  hint: string;
  /** What a consultation costs, in words, while it is on (`null`: not said). */
  estimate?: string | null;
  onChange: (checked: boolean) => void;
  className?: string;
}

/** A switch of the room of the wildcards in a dialog of the Studio: its name, the line that says what it does, and what a consultation costs while it is on. */
export function RoomSwitchField({ id, name, checked, disabled, label, hint, estimate = null, onChange, className = "" }: RoomSwitchFieldProps) {
  return (
    <label className={`flex min-h-11 cursor-pointer items-start gap-2 text-sm ${className}`}>
      <input
        type="checkbox"
        data-design-wildcards={name}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <span id={`${id}-label`} className="font-medium">{label}</span>
        <span id={`${id}-hint`} className="block text-xs text-muted-foreground">
          {hint}
          {estimate && <span data-design-wildcards-estimate="" className="block">{estimate}</span>}
        </span>
      </span>
    </label>
  );
}
