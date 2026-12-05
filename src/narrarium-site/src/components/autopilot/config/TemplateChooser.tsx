import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListChecks } from "lucide-react";
import { editorialTemplatesFor } from "narrarium-engine";
import "@/i18n/editorialTemplates";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { AUTOPILOT_TEMPLATE_KIND, autopilotMappingOfTemplate, type AutopilotTemplateMapping } from "@/editorial/templateAutopilot";
import { allTemplates } from "@/editorial/runTemplates";
import { useSettingsStore } from "@/store/settingsStore";

export interface TemplateChooserProps {
  /** Something holds the book, or a run goes on (the review is not a setting a run can change). */
  locked: boolean;
  onApply: (mapping: AutopilotTemplateMapping) => void;
}

/**
 * «Use a preset for the reviews» in the autopilot's configuration: a lighter review is a run preset. Choosing one and applying it sets the fields of the review that have an
 * equivalent (the Director's vote, the rounds of a chapter, the rounds of the readers, the readers and the specialists on or off, how many readers) and says which settings of
 * the preset it used and which the autopilot ignores. The configuration is saved as always, with its own button.
 */
export function TemplateChooser({ locked, onApply }: TemplateChooserProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const settings = useSettingsStore((store) => store.settings);
  const language = i18n.resolvedLanguage || i18n.language || "en";
  const choices = useMemo(() => editorialTemplatesFor(allTemplates(settings, language), AUTOPILOT_TEMPLATE_KIND), [settings, language]);
  const [chosen, setChosen] = useState("");
  const [applied, setApplied] = useState<{ name: string; mapping: AutopilotTemplateMapping } | null>(null);
  const template = choices.find((entry) => entry.id === chosen);
  const list = (keys: readonly string[], mapping: AutopilotTemplateMapping) => keys.map((key) => t(`editorialTemplates.autopilot.fields.${key}`, { count: mapping.readers ?? 0 })).join(", ");
  return (
    <div data-autopilot-template="" className="min-w-0 space-y-2 rounded-lg border border-layer p-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><ListChecks className="h-4 w-4 text-primary" aria-hidden="true" />{t("editorialTemplates.autopilot.title")}</h3>
      <p className="text-xs text-muted-foreground">{t("editorialTemplates.autopilot.intro")}</p>
      {choices.length === 0 ? <p className="text-sm text-muted-foreground">{t("editorialTemplates.autopilot.none")}</p> : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${id}-preset`} className="text-sm font-medium">{t("editorialTemplates.autopilot.label")}</Label>
            <select
              id={`${id}-preset`}
              value={chosen}
              disabled={locked}
              className="h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-9 sm:w-72"
              onChange={(event) => setChosen(event.target.value)}
            >
              <option value="">{t("editorialTemplates.autopilot.choose")}</option>
              {choices.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
          </div>
          <Button type="button" variant="outline" className="h-11 sm:h-9" disabled={locked || !template} onClick={() => {
            if (!template) return;
            const mapping = autopilotMappingOfTemplate(template);
            onApply(mapping);
            setApplied({ name: template.name, mapping });
          }}>{t("editorialTemplates.autopilot.apply")}</Button>
        </div>
      )}
      {applied && (
        <div role="status" data-autopilot-template-applied="" className="space-y-1 text-xs">
          <p className="font-medium">{t("editorialTemplates.autopilot.applied", { name: applied.name })}</p>
          {applied.mapping.used.length > 0 && <p>{t("editorialTemplates.autopilot.used", { list: list(applied.mapping.used, applied.mapping) })}</p>}
          {applied.mapping.options.readers && applied.mapping.readers ? <p>{t("editorialTemplates.autopilot.readersNote", { count: applied.mapping.options.maxReaders })}</p> : null}
          {applied.mapping.ignored.length > 0 && <p>{t("editorialTemplates.autopilot.ignored", { list: list(applied.mapping.ignored, applied.mapping) })}</p>}
        </div>
      )}
    </div>
  );
}
