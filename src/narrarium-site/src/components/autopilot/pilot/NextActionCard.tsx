import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Info } from "lucide-react";
import type { PilotStageId, PilotSummary } from "narrarium-engine";
import "@/i18n/pilot";
import { PilotButton } from "@/components/autopilot/pilot/PilotButton";
import { StageRound } from "@/components/autopilot/pilot/StageRound";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { CARD_LEAVES_TO_BAND, pilotText, type PilotDialogRequest } from "@/autopilot/pilotModel";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { cn } from "@/lib/utils";

export interface NextActionCardProps {
  bookId: string;
  pilot: PilotSummary;
  onDialog: (dialog: PilotDialogRequest) => void;
  /** The autopilot cannot start from here (no AI model): the primary action is shown and says why it waits. */
  blocked?: boolean;
  blockedId?: string;
}

/** What the stage still has to do, for the explainer: the units left, at least one. */
function unitsLeft(pilot: PilotSummary, stage: PilotStageId): number {
  const progress = pilot.progress[stage];
  return Math.max(1, progress.total - progress.done);
}

/**
 * The next action (docs-internal/autopilot-squads-spec.md §7.1.2): what the pilot says to do now — the headline, one sentence of why, the ONE primary button with the label of the engine's `pilotNext` (the only labels the
 * pages show; never the old fixed «Resume the autopilot») and up to three secondary actions —, and, collapsed, how the stage will run: the round in words, with a selector to change the squad of the stage.
 * It replaces the card of «the round is finished».
 */
export function NextActionCard({ bookId, pilot, onDialog, blocked = false, blockedId }: NextActionCardProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const titleId = useId();
  const hintId = useId();
  const roundId = useId();
  const { busy } = useAutopilotActions(bookId);
  const [open, setOpen] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const { next, plan } = pilot;
  const stage = next.stage;
  const primary = next.primary;
  const held = busy !== null;
  const own = CARD_LEAVES_TO_BAND.has(primary.id);
  const insights = pilot.insights ?? [];

  const changeSquad = async (squad: string) => {
    if (!stage) return;
    setChangeError(null);
    try {
      const runtime = await loadAutopilotRuntime();
      const result = await runtime.updatePilot(bookId, { stages: { [stage]: { squad } } });
      if (result.problems.length) setChangeError(result.problems.map((problem) => problem.message).join(" "));
    } catch (error) {
      setChangeError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <section id="pilot-next" aria-labelledby={titleId} data-next-action={primary.id} data-pilot-stage={stage ?? undefined} tabIndex={-1} className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5">
      <h2 id={titleId} data-next-headline="" className="text-base font-semibold">{pilotText(next.headline, language)}</h2>
      {!own && <p id={hintId} data-next-hint="" className="text-sm text-muted-foreground">{pilotText(primary.hint, language)}</p>}
      {insights.map((insight) => (
        <p key={insight.kind} data-pilot-insight={insight.kind} className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-2 text-sm text-amber-900 dark:text-amber-200">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t("pilot.insight.laterChaptersMayDepend", { chapters: insight.chapters.join(", "), revised: insight.revised, count: insight.chapters.length })}</span>
        </p>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {!own && (
          <PilotButton bookId={bookId} action={primary} onDialog={onDialog} disabled={held || blocked} describedBy={[hintId, blocked ? blockedId : undefined].filter(Boolean).join(" ")} className="h-11 max-w-full whitespace-normal text-left" />
        )}
        {next.secondary.map((action) => (
          <PilotButton key={action.id} bookId={bookId} action={action} onDialog={onDialog} variant="outline" size="sm" disabled={held} className="[@media(pointer:coarse)]:h-11" />
        ))}
      </div>
      {stage && (
        <div className="border-t pt-2">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={roundId}
            data-how-it-runs=""
            onClick={() => setOpen((value) => !value)}
            className="flex min-h-11 w-full items-center gap-2 rounded-md text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
          >
            <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
            {t("pilot.card.how")}
          </button>
          <div id={roundId} hidden={!open} className="pt-2">
            {open && (
              <div className="space-y-2">
                <StageRound bookId={bookId} stage={stage} squadId={plan?.stages[stage]?.squad ?? null} units={unitsLeft(pilot, stage)} {...(plan ? { onSquad: (squad: string) => void changeSquad(squad), disabled: held, ...(pilot.progress[stage].state === "working" ? { note: t("pilot.squad.fromNextUnit") } : {}) } : {})} />
                {changeError && <p role="alert" className="text-sm text-destructive">{changeError}</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
