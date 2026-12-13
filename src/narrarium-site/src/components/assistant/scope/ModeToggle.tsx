import { useRef } from "react";
import { Ghost } from "lucide-react";
import { useTranslation } from "react-i18next";
import "@/i18n/copilotScopes";
import { BrainstormMark } from "@/components/assistant/brainstorm/BrainstormMark";

export type PlanningMode = "brainstorm" | "copilot";

const MODES: readonly PlanningMode[] = ["brainstorm", "copilot"];

const OPTION = "flex min-h-11 flex-1 items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50 motion-safe:transition-colors sm:min-h-8";

/**
 * The mode of the Copilot on the Planning pages: «Brainstorm | Copilot», a radio group (the arrows move between the two, only the chosen one is in the tab order).
 * Brainstorm is the Copilot powered up for the big design of the book; Copilot is the plain one, with the page's state and all of its tools.
 */
export function ModeToggle({ mode, onChange, disabled }: { mode: PlanningMode; onChange: (mode: PlanningMode) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const refs = useRef<Partial<Record<PlanningMode, HTMLButtonElement | null>>>({});
  const move = (event: React.KeyboardEvent, from: PlanningMode) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = MODES[(MODES.indexOf(from) + step + MODES.length) % MODES.length]!;
    onChange(next);
    refs.current[next]?.focus();
  };
  return (
    <div className="border-b px-3 py-2">
      <div role="radiogroup" aria-label={t("copilotScopes.mode.toggle.label")} data-mode-toggle="" className="flex overflow-hidden rounded-md border border-layer bg-background">
        {MODES.map((option) => {
          const selected = option === mode;
          return (
            <button
              key={option}
              ref={(element) => { refs.current[option] = element; }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              disabled={disabled}
              data-mode-option={option}
              className={`${OPTION} ${selected ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-accent"}`}
              onClick={() => { if (!selected) onChange(option); }}
              onKeyDown={(event) => move(event, option)}
            >
              {option === "brainstorm" ? <BrainstormMark className="h-4 w-4" /> : <Ghost className="h-4 w-4" aria-hidden="true" />}
              {t(`copilotScopes.mode.toggle.${option}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
