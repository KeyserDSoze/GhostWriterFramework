import { useTranslation } from "react-i18next";
import "@/i18n/copilotScopes";
import type { ScopeDefinition } from "@/assistant/scopes/types";

interface ScopeEmptyProps {
  scope: ScopeDefinition;
  /** A starter fills the composer; it never sends. */
  onPick: (prompt: string) => void;
  /** «What can I do here?» posts the deterministic answer. */
  onAsk: (prompt: string) => void;
}

const CHIP = "min-h-11 rounded-full border border-layer bg-background px-3 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:min-h-9";

/** What an empty chat says: the page's name and what the Copilot is on it, its starting points, and the button that asks what it can do here. */
export function ScopeEmpty({ scope, onPick, onAsk }: ScopeEmptyProps) {
  const { t } = useTranslation();
  const ask = scope.starters.find((starter) => starter.id === "whatCanIDo");
  const starters = scope.starters.filter((starter) => starter.id !== "whatCanIDo");
  return (
    <div data-scope-empty={scope.id} className="space-y-3 rounded-2xl border border-dashed p-4 text-sm">
      <div>
        <h2 className="text-sm font-semibold text-foreground">{t(scope.title)}</h2>
        <p className="mt-1 text-muted-foreground">{t(scope.summary)}</p>
      </div>
      <section aria-label={t("copilotScopes.empty.label")} className="space-y-2">
        <p className="text-xs text-muted-foreground">{t("copilotScopes.empty.hint")}</p>
        <ul className="flex flex-wrap gap-2">
          {starters.map((starter) => (
            <li key={starter.id}>
              <button type="button" data-scope-starter={starter.id} className={CHIP} onClick={() => onPick(t(starter.prompt))}>{t(starter.label)}</button>
            </li>
          ))}
          <li>
            <button type="button" data-scope-ask="" className={`${CHIP} border-primary`} onClick={() => onAsk(ask ? t(ask.prompt) : t("copilotScopes.starters.whatCanIDo.prompt"))}>{t("copilotScopes.empty.ask")}</button>
          </li>
        </ul>
      </section>
    </div>
  );
}
