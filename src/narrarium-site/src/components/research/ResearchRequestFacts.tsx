import { useTranslation } from "react-i18next";
import type { EditorialResearchRequest } from "narrarium-engine";
import "@/i18n/researchRuns";

/**
 * What the detail of an editorial run says of one research the Director asked (§12, §13): the researcher it chose and the mode, the structured request
 * (period, place, constraints, the output asked), whether its report was adopted when the run came back to it, the cause of a failure, and what it spent
 * (model calls, counted in the run's own, and requests to the providers). Nothing is shown that the run did not record.
 */
export function ResearchRequestFacts({ request }: { request: EditorialResearchRequest }) {
  const { t } = useTranslation();
  const researcher = request.researcherName ?? (request.researcher ? request.researcher.replace(/^researcher:(?:custom:)?/, "") : t("researchRuns.generalResearcher"));
  const lines = [
    request.mode ? t("researchRuns.who", { researcher, mode: t(`researchRuns.mode.${request.mode}`, { defaultValue: request.mode }) }) : researcher,
    request.period ? t("researchRuns.period", { text: request.period }) : "",
    request.place ? t("researchRuns.place", { text: request.place }) : "",
    request.constraints?.length ? t("researchRuns.constraints", { text: request.constraints.join("; ") }) : "",
    request.output ? t("researchRuns.output", { text: request.output }) : "",
    request.errorKind && request.status !== "done" && request.status !== "reused" ? t("researchRuns.cause", { kind: request.errorKind }) : "",
    request.usage && (request.usage.calls > 0 || request.usage.requests > 0) ? t("researchRuns.spent", { count: request.usage.calls, requests: request.usage.requests }) : "",
  ].filter(Boolean);
  return (
    <div data-research-facts className="space-y-0.5 text-muted-foreground">
      {lines.map((line) => <p key={line}>{line}</p>)}
      {request.adopted ? <p data-research-adopted>{t("researchRuns.adopted")}</p> : null}
      {request.status === "running" ? <p role="status">{t("researchRuns.waiting")}</p> : null}
    </div>
  );
}
