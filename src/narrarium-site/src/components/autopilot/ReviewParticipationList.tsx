import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { AutopilotState, ReviewParticipation } from "narrarium-engine";

export function ReviewParticipationList({ state, target, contentDigest, chapterNumber }: {
  state: AutopilotState | null;
  target: ReviewParticipation["target"];
  contentDigest?: string;
  chapterNumber?: number;
}) {
  const { t } = useTranslation();
  const record = useMemo(() => [...(state?.participation ?? [])].reverse().find((entry) => (
    entry.target === target
    && (chapterNumber === undefined || entry.chapterNumber === chapterNumber)
    && (!contentDigest || entry.contentDigest === contentDigest)
  )), [state?.participation, target, contentDigest, chapterNumber]);
  if (!record) return <p className="text-xs text-muted-foreground">{t("autopilot.qualityContinue.noParticipation")}</p>;
  return (
    <ul className="space-y-1.5" aria-label={t("autopilot.qualityContinue.participation")}>
      {record.participants.map((participant) => (
        <li key={`${participant.role}:${participant.id}:${participant.task}`} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border bg-background/60 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 font-medium">{participant.name}</span>
          <Badge variant="outline">{t(`autopilot.qualityContinue.roles.${participant.role === "evaluation-style" ? "evaluationStyle" : participant.role === "brainstormer" ? "brainstormer" : participant.role === "ghostwriter" ? "ghostwriter" : participant.role}`)}</Badge>
          <span className={participant.status === "required-missing" ? "font-medium text-destructive" : "text-muted-foreground"}>{t(`autopilot.qualityContinue.participationStatus.${participant.status}`)}</span>
          {participant.rating !== undefined && <span className="tabular-nums">{participant.rating}/10</span>}
          {participant.path && <span className="w-full truncate text-[11px] text-muted-foreground">{participant.path}</span>}
        </li>
      ))}
    </ul>
  );
}
