import { useTranslation } from "react-i18next";
import { EXISTING_CONTENT_POLICIES, normalizeExistingContentPolicy, type ExistingContentOptions, type ExistingContentPolicy } from "narrarium-engine";
import "@/i18n/existingContent";
import { cn } from "@/lib/utils";

/**
 * What the autopilot does with what already exists (§10 of the editorial refactoring): one choice for the description and the Synopsis, one for the prose.
 * Each choice says in words what will happen: kept, an alternative in drafts the author chooses (or asks the Director to choose), chosen by the Director
 * within the mandate, or replaced with the author's authorisation (the original archived). Never what is missing: the autopilot makes it as always.
 */
export function ExistingContentCard({ value, onChange, disabled, unsupported }: { value: ExistingContentOptions | undefined; onChange: (next: ExistingContentOptions) => void; disabled: boolean; unsupported: boolean }) {
  const { t } = useTranslation();
  const current = normalizeExistingContentPolicy(value);
  const set = (kind: "synopsis" | "prose", policy: ExistingContentPolicy) => onChange({ ...current, [kind]: policy });
  return (
    <section className="space-y-3 rounded-xl border p-3" aria-labelledby="autopilot-existing-title" aria-describedby="autopilot-existing-hint">
      <h3 id="autopilot-existing-title" className="text-sm font-semibold">{t("existingContent.title")}</h3>
      <p id="autopilot-existing-hint" className="text-xs text-muted-foreground">{unsupported ? t("existingContent.oldServer") : t("existingContent.hint")}</p>
      {(["synopsis", "prose"] as const).map((kind) => (
        <fieldset key={kind} className="space-y-2" disabled={disabled || unsupported}>
          <legend className="text-sm font-medium">{t(`existingContent.${kind}`)}</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {EXISTING_CONTENT_POLICIES.map((policy) => {
              const id = `autopilot-existing-${kind}-${policy}`;
              return (
                <div key={policy} className={cn("rounded-lg border p-2 transition", current[kind] === policy ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <input type="radio" name={`autopilot-existing-${kind}`} className="h-4 w-4 accent-primary" value={policy} checked={current[kind] === policy} disabled={disabled || unsupported} aria-describedby={`${id}-help`} onChange={() => set(kind, policy)} />
                    {t(`existingContent.policy.${policy}`)}
                  </label>
                  <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">{t(`existingContent.help.${policy}`)}</p>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="text-xs text-muted-foreground">{t("existingContent.frozen")}</p>
    </section>
  );
}
