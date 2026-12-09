import { Suspense, lazy, useId } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import type { PilotStageId, Squad } from "narrarium-engine";
import "@/i18n/pilot";
import { stageFamily } from "@/autopilot/pilotModel";
import { useSquads } from "@/squads/useSquads";

const RoundExplainer = lazy(() => import("@/components/squads/RoundExplainer").then((module) => ({ default: module.RoundExplainer })));

export interface StageRoundProps {
  bookId: string;
  stage: PilotStageId;
  /** The squad the stage uses (the plan's, or the book's default of the family when there is no plan). */
  squadId: string | null;
  units: number;
  /** Chosen: the squad selector is shown and tells the choice; absent: the explainer alone. */
  onSquad?: (id: string) => void;
  /** Said under the selector: «from the next chapter» for the stage that runs. */
  note?: string;
  disabled?: boolean;
  /** The squads, when the caller holds them already. */
  squads?: readonly Squad[];
  defaultId?: string;
  compact?: boolean;
}

/**
 * One stage's round: a selector of the squads of its family (the book's default first) and the round in words (`RoundExplainer`: who makes it, who votes, who decides, what passes, the estimate against
 * the budget). The card of the page, the plan dialog and the stage dialog show the same thing, so the author always reads what a click will do.
 */
export function StageRound({ bookId, stage, squadId, units, onSquad, note, disabled, squads: given, defaultId, compact }: StageRoundProps) {
  const { t } = useTranslation();
  const own = useSquads(bookId, given === undefined);
  const id = useId();
  const family = stageFamily(stage);
  const squads = given ?? own.loaded?.squads ?? [];
  const fallbackId = defaultId ?? own.loaded?.defaults[family] ?? `builtin-${family}-complete`;
  const used = squadId && squads.some((entry) => entry.id === squadId) ? squadId : fallbackId;
  const options = squads.filter((entry) => entry.family === family);
  return (
    <div className="space-y-3" data-stage-round={stage}>
      {onSquad && (
        <div className="space-y-1">
          <label htmlFor={`${id}-squad`} className="block text-sm font-medium">{t("pilot.squad.label")}</label>
          <select
            id={`${id}-squad`}
            data-stage-squad={stage}
            value={used}
            disabled={disabled || options.length === 0}
            aria-describedby={note ? `${id}-note` : undefined}
            onChange={(event) => onSquad(event.target.value)}
            className="h-10 w-full max-w-sm rounded-md border border-field bg-background px-2 text-sm [@media(pointer:coarse)]:h-11"
          >
            {options.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.name}{entry.id === own.loaded?.defaults[family] || entry.id === defaultId ? ` — ${t("pilot.squad.default")}` : ""}</option>
            ))}
          </select>
          {note && <p id={`${id}-note`} className="text-xs text-muted-foreground">{note}</p>}
        </div>
      )}
      <Suspense fallback={<p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("pilot.loading")}</p>}>
        <RoundExplainer bookId={bookId} stage={stage} squadId={used} units={units} {...(compact ? { compact } : {})} {...(given ? { squads: given } : {})} fallbackSquadId={fallbackId} />
      </Suspense>
    </div>
  );
}
