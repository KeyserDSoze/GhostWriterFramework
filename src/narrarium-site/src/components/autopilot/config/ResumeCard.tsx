import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/autopilot/Card";

export interface ResumeCardProps {
  /** Something holds the book, or the run cannot change it now. */
  locked: boolean;
  /**
   * «Resume after a restart», for a book a personal server runs (none: the switch is not shown): whether it is on, and what turning it on or off does.
   * It is locked when the card is, and it can change while a run goes on.
   */
  autoResume?: { on: boolean; onChange: (on: boolean) => void };
  /**
   * «Resume by itself after a restart» of an autopilot that runs in this browser (none for a book that runs on the server): a choice of this device,
   * on unless the author turns it off, which applies at once. It is never locked: it says what the next start of the app does.
   */
  browserResume?: { on: boolean; onChange: (on: boolean) => void };
}

const ID = "autopilot-resume";

/**
 * «Resume after a restart» in the configuration: for a book a personal server runs, a switch (off unless the author turns it on) with what it does in one line next to it; for a run in
 * this browser, the choice of this device. The retries and the timeouts of the AI calls are not here: they are the AI Router's, the same for every book (Settings > AI Router).
 */
export function ResumeCard({ locked, autoResume, browserResume }: ResumeCardProps) {
  const { t } = useTranslation();
  return (
    <Card id={ID} title={t("autopilot.config.sections.resume")} icon={<RotateCcw className="h-4 w-4 text-primary" aria-hidden="true" />}>
      {autoResume && (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${ID}-restart`} className="text-sm font-medium">{t("autopilot.config.autoResume.label")}</Label>
            <p id={`${ID}-restart-hint`} className="text-xs text-muted-foreground">{t("autopilot.config.autoResume.hint")}</p>
          </div>
          <Switch
            id={`${ID}-restart`}
            className="mt-0.5"
            checked={autoResume.on}
            disabled={locked}
            aria-describedby={`${ID}-restart-hint`}
            onCheckedChange={autoResume.onChange}
          />
        </div>
      )}
      {browserResume && (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Label htmlFor={`${ID}-browser-restart`} className="text-sm font-medium">{t("autopilot.config.browserResume.label")}</Label>
            <p id={`${ID}-browser-restart-hint`} className="text-xs text-muted-foreground">{t("autopilot.config.browserResume.hint")}</p>
          </div>
          <Switch
            id={`${ID}-browser-restart`}
            className="mt-0.5"
            checked={browserResume.on}
            aria-describedby={`${ID}-browser-restart-hint`}
            onCheckedChange={browserResume.onChange}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t("autopilot.config.resumeRetriesNote")}</p>
    </Card>
  );
}
