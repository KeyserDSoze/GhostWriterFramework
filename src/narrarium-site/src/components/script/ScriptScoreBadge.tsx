import { useTranslation } from "react-i18next";
import { Gavel, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/utils";
import "@/i18n/squadRound";

/** What the readers and the Director voted on a version (the engine's `ScriptScore`, or the same read from a prose run): the numbers the badge says. */
export interface VoteSummary {
  readers: { average: number | null; votes: number; target?: number; round: number } | null;
  director: number | null;
}

function useTenths(): (value: number) => string {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  return (value) => new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value);
}

/**
 * The vote on a version, as a badge: «Readers 8.7 · 3 votes · Director 8.5». It reads from a run that was asked (the squad's, or «Ask the readers»); a version no run voted says so in words, and the
 * Ghostwriter alone says why it has none (`alone`): never an empty badge, never a number made up. Colour is never the only sign: the readers' mark is under the target when it is, in words.
 */
export function ScriptScoreBadge({ score, alone = false, className }: { score: VoteSummary | null | undefined; alone?: boolean; className?: string }) {
  const { t } = useTranslation();
  const tenths = useTenths();
  if (!score) {
    return <p data-script-score="none" className={cn("w-fit max-w-full break-words rounded-full border border-dashed border-layer px-2.5 py-0.5 text-xs text-muted-foreground", className)}>{alone ? t("scriptScore.noneAlone") : t("scriptScore.noneHand")}</p>;
  }
  const readers = score.readers && score.readers.average !== null ? score.readers : null;
  const under = Boolean(readers && readers.target !== undefined && readers.average !== null && readers.average < readers.target);
  const label = [
    readers ? t("scriptScore.readersOnly", { average: tenths(readers.average!), votes: t("scriptScore.readersVotes", { count: readers.votes }) }) : t("scriptScore.noReaders"),
    score.director !== null ? t("scriptScore.directorOnly", { score: tenths(score.director) }) : null,
  ].filter(Boolean).join(" · ");
  return (
    <p role="group" aria-label={`${t("scriptScore.label")}: ${label}`} data-script-score="vote" data-score-readers={readers?.average ?? ""} data-score-director={score.director ?? ""} className={cn("flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-full border border-layer bg-muted/40 px-3 py-1 text-xs font-medium", className)}>
      <span className="inline-flex items-center gap-1.5">
        <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
        {readers ? (
          <>
            <span>{t("scriptScore.readers", { average: tenths(readers.average!) })}</span>
            <span className="font-normal text-muted-foreground">· {t("scriptScore.readersVotes", { count: readers.votes })}</span>
            {readers.target !== undefined && <span className={cn("font-normal", under ? "text-amber-900 dark:text-amber-200" : "text-muted-foreground")}>· {t("scriptScore.target", { target: tenths(readers.target) })}{under ? ` (${t("scriptScore.belowTarget")})` : ""}</span>}
          </>
        ) : <span className="font-normal text-muted-foreground">{t("scriptScore.noReaders")}</span>}
      </span>
      {score.director !== null && <span className="inline-flex items-center gap-1.5"><Gavel className="h-3.5 w-3.5" aria-hidden="true" />{t("scriptScore.director", { score: tenths(score.director) })}</span>}
    </p>
  );
}

/** The readers' average of one scene, for the card of a scene («8.7 · 3 votes»); nothing when no reader voted it. */
export function SceneVoteChip({ vote, target }: { vote: { average: number; votes: number } | null | undefined; target?: number }) {
  const { t } = useTranslation();
  const tenths = useTenths();
  if (!vote) return null;
  const under = target !== undefined && vote.average < target;
  return (
    <li data-scene-vote={vote.average} className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs", under && "border-amber-500/50 text-amber-900 dark:text-amber-200")}>
      <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" />
      {t("scriptScore.readers", { average: tenths(vote.average) })} · {t("scriptScore.readersVotes", { count: vote.votes })}{under ? ` (${t("scriptScore.belowTarget")})` : ""}
    </li>
  );
}
