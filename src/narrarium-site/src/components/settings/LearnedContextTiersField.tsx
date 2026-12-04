import { useId } from "react";
import { useTranslation } from "react-i18next";
import "@/i18n/aiRouter";
import { Button } from "@/components/ui/button";
import type { ChatModel } from "@/types/settings";

/**
 * «Learned prompt size», in the row of a model: what the engine learned about the tier of the context ladder that works for each kind of call after a reply of the model was cut. Listed only when the model has
 * something learned, one line for each kind of call with a way to forget it, and one to forget them all: the next call then starts from the full prompt again. `onForget` gets the kind of call, or `null` for all of them.
 */
export function LearnedContextTiersField({ model, onForget }: { model: ChatModel; onForget: (step: string | null) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const entries = Object.entries(model.learnedContextTiers ?? {});
  if (!entries.length) return null;
  return (
    <section data-learned-tiers aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} className="grid gap-2 rounded-md border px-3 py-2 sm:col-span-3">
      <h4 id={`${id}-title`} className="text-xs font-medium">
        {t("settings.learnedTiers.title")}
        {model.name.trim() && <>{" "}<span className="sr-only">— {model.name}</span></>}
      </h4>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("settings.learnedTiers.hint")}</p>
      <ul className="grid gap-1">
        {entries.map(([step, learned]) => (
          <li key={step} data-learned-tier={step} className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>{t(learned.reduced ? "settings.learnedTiers.entryReduced" : "settings.learnedTiers.entry", { step, tier: t(`settings.learnedTiers.tiers.${learned.tier}`) })}</span>
            <Button type="button" size="sm" variant="outline" aria-label={t("settings.learnedTiers.forgetOne", { step })} onClick={() => onForget(step)}>{t("settings.learnedTiers.forget")}</Button>
          </li>
        ))}
      </ul>
      {entries.length > 1 && (
        <div>
          <Button type="button" size="sm" variant="ghost" onClick={() => onForget(null)}>{t("settings.learnedTiers.forgetAll")}</Button>
        </div>
      )}
    </section>
  );
}
