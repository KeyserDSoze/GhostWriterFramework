import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import "@/i18n/aiRouter";
import { THINKING_LEVELS, type AIIntegration, type ThinkingLevel } from "@/types/settings";
import "@/i18n/settings";

/** Anything but "off" is Automatic, as the engine reads it. Automatic is stored as no value at all, so a settings file stays as an older app wrote it. */
function StreamingField({ value, onChange }: { value: AIIntegration["streamMode"]; onChange: (value: AIIntegration["streamMode"]) => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="grid gap-1">
      <Label htmlFor={id} className="text-xs">{t("settings.streamMode")}</Label>
      <Select value={value === "off" ? "off" : "auto"} onValueChange={(next) => onChange(next === "off" ? "off" : undefined)}>
        <SelectTrigger id={id} aria-describedby={`${id}-hint`} className="h-8 text-sm"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">{t("settings.streamModeAuto")}</SelectItem>
          <SelectItem value="off">{t("settings.streamModeOff")}</SelectItem>
        </SelectContent>
      </Select>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("settings.streamModeHint")}</p>
    </div>
  );
}

const NO_LEVEL = "__none__";

/**
 * How hard the models of the integration think when a task does not name a level in the AI Router (the level of a route wins). «None» is no value at all, so a settings
 * file stays as an older app wrote it; «Automatic» is a value of its own that sends nothing.
 */
function ThinkingDefaultField({ value, onChange }: { value: ThinkingLevel | undefined; onChange: (value: ThinkingLevel | undefined) => void }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="grid gap-1">
      <Label htmlFor={id} className="text-xs">{t("settings.thinkingDefault")}</Label>
      <Select value={value ?? NO_LEVEL} onValueChange={(next) => onChange(next === NO_LEVEL ? undefined : next as ThinkingLevel)}>
        <SelectTrigger id={id} aria-describedby={`${id}-hint`} className="h-8 text-sm"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_LEVEL}>{t("settings.thinkingNone")}</SelectItem>
          {THINKING_LEVELS.map((level) => <SelectItem key={level} value={level}>{t(`routing.thinking.${level}`)}</SelectItem>)}
        </SelectContent>
      </Select>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("settings.thinkingDefaultHint")}</p>
    </div>
  );
}

/**
 * Whether the replies of an integration stream and how hard it thinks: Streaming and the default thinking (the timeouts and the retries are the AI Router's, the same for every integration). They sit in the grid of the integration card (this renders its cells), and are not for Microsoft 365 Copilot.
 */
export function IntegrationRequestFields({ integration, onChange }: { integration: Pick<AIIntegration, "streamMode" | "thinking">; onChange: (patch: Partial<AIIntegration>) => void }) {
  return (
    <>
      <StreamingField value={integration.streamMode} onChange={(streamMode) => onChange({ streamMode })} />
      <ThinkingDefaultField value={integration.thinking} onChange={(thinking) => onChange({ thinking })} />
    </>
  );
}
