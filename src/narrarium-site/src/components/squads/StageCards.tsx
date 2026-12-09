import "@/i18n/squads";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Pencil, Star } from "lucide-react";
import { PILOT_STAGES, SQUAD_FAMILIES, splitStage, stageOf, type SquadFamily, type SquadRoster, type LoadedSquads } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { FIELD } from "@/components/squads/fields";
import { RoundExplainer } from "@/components/squads/RoundExplainer";
import { cn } from "@/lib/utils";

/**
 * The six stage cards of the Team page (three families × create and validate): the default squad of the family, the round in a few words, and what to do with it — look at another squad of the family
 * (Change), open it in the editor (Edit), and use it as the default the autopilot fields (the default is one per family, so a change reaches both of its cards).
 */
export function StageCards({ bookId, roster, loaded, units, onUse }: { bookId: string; roster: SquadRoster; loaded: LoadedSquads; units: number; onUse: (family: SquadFamily, id: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [previewing, setPreviewing] = useState<Partial<Record<SquadFamily, string>>>({});
  const [changing, setChanging] = useState<string | null>(null);
  const root = `/app/books/${encodeURIComponent(bookId)}`;
  return (
    <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-stage-cards="">
      {SQUAD_FAMILIES.flatMap((family) => PILOT_STAGES.filter((stage) => splitStage(stage).family === family).map((stage) => {
        const defaultId = loaded.defaults[family];
        const shownId = previewing[family] ?? defaultId;
        const squad = loaded.squads.find((entry) => entry.id === shownId) ?? loaded.squads.find((entry) => entry.id === defaultId);
        const ofFamily = loaded.squads.filter((entry) => entry.family === family);
        const isDefault = shownId === defaultId;
        const selectId = `stage-squad-${stage}`;
        return (
          <li key={stage} data-stage-card={stage} className="flex min-w-0 flex-col gap-3 rounded-xl border border-layer bg-card p-4 shadow-sm">
            <RoundExplainer bookId={bookId} stage={stageOf(family, splitStage(stage).kind)} squadId={shownId} units={units} compact roster={roster} squads={loaded.squads} fallbackSquadId={defaultId} />
            {squad && <p className="text-sm text-muted-foreground" data-stage-description="">{squad.description}</p>}
            {!isDefault && squad && <p className="text-sm" data-stage-previewing="">{t("squads.card.previewing", { name: squad.name, default: loaded.squads.find((entry) => entry.id === defaultId)?.name ?? "" })}</p>}
            {changing === stage && (
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={selectId} className="text-sm font-medium">{t("squads.card.squad", { family: t(`squads.family.${family}`) })}</label>
                <select id={selectId} className={FIELD} value={shownId} onChange={(event) => setPreviewing((state) => ({ ...state, [family]: event.target.value }))}>
                  {ofFamily.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.id === defaultId ? ` — ${t("squads.page.defaultBadge")}` : ""}</option>)}
                </select>
              </div>
            )}
            <div className="mt-auto flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" className="h-11 sm:h-9" aria-expanded={changing === stage} aria-controls={selectId} onClick={() => setChanging((current) => (current === stage ? null : stage))}>{t("squads.card.change")}</Button>
              <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
                <Link to={`${root}/team/squads?squad=${encodeURIComponent(shownId)}`}><Pencil className="mr-1.5 h-4 w-4" aria-hidden="true" />{t("squads.card.edit")}</Link>
              </Button>
              <Button type="button" size="sm" variant={isDefault ? "ghost" : "default"} className={cn("h-11 sm:h-9")} disabled={isDefault} onClick={() => void onUse(family, shownId).then(() => setPreviewing((state) => ({ ...state, [family]: undefined })))}>
                <Star className="mr-1.5 h-4 w-4" aria-hidden="true" />{t(isDefault ? "squads.card.inUse" : "squads.card.use")}
              </Button>
            </div>
          </li>
        );
      }))}
    </ul>
  );
}
