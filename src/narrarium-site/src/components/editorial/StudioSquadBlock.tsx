import "@/i18n/editorial";
import "@/i18n/squadRound";
import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight } from "lucide-react";
import { stageOf, type SquadFamily } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RoundExplainer } from "@/components/squads/RoundExplainer";
import { FIELD_CLASS, describedBy } from "@/components/editorial/formParts";
import { applySquadToForm } from "@/editorial/squadForm";
import type { EditorialFormContext, EditorialRunForm } from "@/editorial/form";
import { useSquadRoster } from "@/squads/roster";
import { useSquads } from "@/squads/useSquads";
import { cn } from "@/lib/utils";

export interface StudioSquadBlockProps {
  bookId: string;
  family: SquadFamily;
  form: EditorialRunForm;
  context: EditorialFormContext;
  language: string;
  /** Called with the form the chosen squad fills. */
  onApply: (form: EditorialRunForm) => void;
  customizeOpen: boolean;
  onCustomizeOpenChange: (open: boolean) => void;
  customizeId: string;
}

/**
 * The top of the Studio launcher (docs-internal/autopilot-squads-spec.md §7.2): a squad of the run's family and the round in words. Choosing one fills rounds, who takes part, the targets and the limits (what the
 * *kind of work* radio group fills today, from the squad); every setting stays under «Customize», which the author may open at any time and which stays open while no squad is chosen.
 */
export default function StudioSquadBlock({ bookId, family, form, context, language, onApply, customizeOpen, onCustomizeOpenChange, customizeId }: StudioSquadBlockProps) {
  const { t } = useTranslation();
  const id = useId();
  const squadsState = useSquads(bookId);
  const { roster } = useSquadRoster(bookId);
  const [chosen, setChosen] = useState("");
  const [applied, setApplied] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const loaded = squadsState.loaded;
  const ofFamily = loaded?.squads.filter((entry) => entry.family === family) ?? [];
  const squad = ofFamily.find((entry) => entry.id === chosen) ?? null;

  const choose = (squadId: string) => {
    setChosen(squadId);
    setFailed(false);
    const picked = ofFamily.find((entry) => entry.id === squadId);
    if (!picked || !roster) {
      setApplied(null);
      onCustomizeOpenChange(true);
      return;
    }
    const next = applySquadToForm(form, picked, roster, context, language);
    if (!next) {
      setFailed(true);
      setApplied(null);
      onCustomizeOpenChange(true);
      return;
    }
    onApply(next);
    setApplied(picked.name);
    onCustomizeOpenChange(false);
  };

  return (
    <div className="min-w-0 space-y-3 rounded-lg border border-layer p-3" role="group" aria-labelledby={`${id}-legend`} data-editorial-squad="">
      <p id={`${id}-legend`} className="text-sm font-semibold">{t("studioSquad.legend")}</p>
      {!loaded ? (
        <p role="status" className="text-xs text-muted-foreground">{t("studioSquad.loading")}</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={`${id}-squad`} className="text-sm font-medium">{t("studioSquad.label")}</Label>
          <div className="flex flex-wrap items-center gap-2">
            <select id={`${id}-squad`} value={chosen} className={cn(FIELD_CLASS, "sm:max-w-sm")} aria-describedby={describedBy(`${id}-hint`, applied && `${id}-applied`, failed && `${id}-failed`)} onChange={(event) => choose(event.target.value)} data-editorial-squad-select="">
              <option value="">{t("studioSquad.none")}</option>
              {ofFamily.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
            <Link to={`/app/books/${encodeURIComponent(bookId)}/team/squads`} className="inline-flex min-h-6 items-center text-sm underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("studioSquad.manage")}</Link>
          </div>
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t("studioSquad.hint")}</p>
          {applied && <p id={`${id}-applied`} role="status" className="text-xs font-medium" data-editorial-squad-applied="">{t("studioSquad.applied", { name: applied })}</p>}
          {failed && <p id={`${id}-failed`} role="alert" className="text-xs font-medium text-destructive">{t("studioSquad.notFor")}</p>}
        </div>
      )}
      {squad && <RoundExplainer bookId={bookId} stage={stageOf(family, "create")} squadId={squad.id} units={1} compact roster={roster} squads={loaded?.squads ?? []} />}
      <Button type="button" variant="ghost" size="sm" className="h-11 sm:h-9" aria-expanded={customizeOpen} aria-controls={customizeId} aria-describedby={`${id}-custom-hint`} onClick={() => onCustomizeOpenChange(!customizeOpen)} data-editorial-customize-toggle="">
        {customizeOpen ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}
        {t("studioSquad.customize")}
      </Button>
      <span id={`${id}-custom-hint`} className="sr-only">{t("studioSquad.customizeHint")}</span>
    </div>
  );
}
