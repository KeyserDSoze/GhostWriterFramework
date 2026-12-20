import "@/i18n/authorChoices";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { AuthorChoiceMode, AuthorChoiceStage, AuthorChoicesOptions } from "narrarium-engine";
import { CHOICE_STAGES } from "@/autopilot/authorChoicesModel";
import { cn } from "@/lib/utils";

const MODE_ORDER = ["off", "loop", "chapter"] as const;

/**
 * «Choices from the director»: for each stage (design, scripting, writing: the pilot's) when the Director may stop and ask the author about the story: never, after the Director's verdict of every round (loop), or once when the rounds of a unit are over. A live setting: it can change while the autopilot runs. `unsupported` is a personal server that does not know the questions: the choices are shown, disabled, with why.
 */
export function AuthorChoicesSetting({ value, onChange, disabled, unsupported }: { value: AuthorChoicesOptions; onChange: (stage: AuthorChoiceStage, mode: AuthorChoiceMode) => void; disabled: boolean; unsupported: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const off = disabled || unsupported;
  return (
    <fieldset className="space-y-3 pt-1" disabled={off} aria-describedby={`${id}-intro`} data-author-choices-setting>
      <legend className="text-sm font-medium">{t("autopilot.authorChoices.setting.title")}</legend>
      <p id={`${id}-intro`} className="text-xs text-muted-foreground">{t("autopilot.authorChoices.setting.intro")} {t("autopilot.authorChoices.setting.loopWord")}</p>
      {unsupported && <p role="note" data-author-choices-unsupported className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200">{t("autopilot.authorChoices.setting.unsupported")}</p>}
      {CHOICE_STAGES.map((stage) => (
        <fieldset key={stage} className="space-y-2" disabled={off} aria-describedby={`${id}-${stage}-hint`}>
          <legend className="text-sm">
            <span className="font-medium">{t(`autopilot.authorChoices.setting.stages.${stage}`)}</span>
            <span id={`${id}-${stage}-hint`} className="ml-2 text-xs text-muted-foreground">{t(`autopilot.authorChoices.setting.stageHint.${stage}`)}</span>
          </legend>
          <div role="radiogroup" aria-label={t(`autopilot.authorChoices.setting.stages.${stage}`)} className="grid gap-2 sm:grid-cols-3">
            {MODE_ORDER.map((mode) => {
              const word = mode === "chapter" ? `chapter${stage[0].toUpperCase()}${stage.slice(1)}` : mode;
              const helpId = `${id}-${stage}-${mode}`;
              return (
                <div key={mode} className={cn("rounded-lg border p-2 transition", value[stage] === mode ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                  <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-medium">
                    <input type="radio" name={`${id}-${stage}`} className="h-4 w-4 accent-primary" value={mode} checked={value[stage] === mode} aria-describedby={helpId} onChange={() => onChange(stage, mode)} />
                    {t(`autopilot.authorChoices.setting.modes.${word}`)}
                  </label>
                  <p id={helpId} className="mt-1 text-xs text-muted-foreground">{t(`autopilot.authorChoices.setting.help.${word}`)}</p>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      <p className="text-xs text-muted-foreground">{t("autopilot.authorChoices.setting.live")}</p>
    </fieldset>
  );
}
