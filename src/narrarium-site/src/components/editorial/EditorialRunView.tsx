import { Suspense, lazy, useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpenCheck, Eye, EyeOff, Gavel, Lightbulb, Loader2, MessageSquareQuote, ShieldAlert, Target, Telescope, TrendingDown, TrendingUp, Users } from "lucide-react";
import { editorialCallsLimit, editorialRoundCriteria, renderPayload, type EditorialCandidate, type EditorialDirectorDecision, type EditorialIdea, type EditorialReaderJudgement, type EditorialRunState } from "narrarium-engine";
import "@/i18n/editorial";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EditorialStatusBadge } from "@/components/editorial/EditorialStatusBadge";
import { SourceLink } from "@/components/research/SourceLink";
import { ResearchRequestFacts } from "@/components/research/ResearchRequestFacts";
import { formatDateTime, formatDuration, formatWhole, voteText } from "@/autopilot/format";
import { useMoney } from "@/costs/useMoney";
import { loadRunVersions, type EditorialVersionFile } from "@/editorial/runs";
import { bookOutcome, lastCandidate, researchHref, roundCandidates, reducedContextSteps, roundNumbers, scoreTrend, unfinishedSteps } from "@/editorial/model";
import type { BookEntry } from "@/types/settings";

// The alternatives of a Brainstorming run in the universal comparison (B28): loaded with the detail of such a run only.
const BrainstormVersionsCompare = lazy(() => import("@/components/compare/BrainstormVersionsCompare"));

export interface EditorialRunViewProps {
  book: BookEntry;
  branch: string;
  state: EditorialRunState;
  /** The names of the participants by slug (the wildcards and the readers of the book), when they are known; else the run's own, or the slug. */
  names?: ReadonlyMap<string, string>;
  id?: string;
  /** The author's answer to a research that waits for her authorisation (absent: the detail only shows that it waits). */
  onResearchAnswer?: (requestId: string, answer: "approve" | "refuse") => Promise<void>;
}

function list<T>(value: readonly T[] | undefined | null): readonly T[] {
  return Array.isArray(value) ? value : [];
}

function Block({ id, title, icon, children, note }: { id: string; title: string; icon?: ReactNode; children: ReactNode; note?: string }) {
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2 rounded-lg border border-layer bg-background/60 p-3">
      <h4 id={id} className="flex items-center gap-2 text-sm font-semibold">{icon}{title}</h4>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {children}
    </section>
  );
}

/**
 * The detail of one editorial run: how it was configured (its targets included) and the human input it worked from (as given, apart from the simulated
 * readers), the Director's score round by round, the regressions (a round whose version came out worse, set aside), then round by round the version (with
 * its reasons, kept or changed, shown on request), the ideas and findings by role and author with their ids, the simulated readers' readings (each criterion
 * of the level's rubric with its reason) apart from their votes on the ideas, the rubric of the round against the targets, the auditors' findings, the
 * Director's decision, the research and every step skipped or failed with its reason; then how the run ended and what reached the book (approved by the
 * Director is a proposal; only applied is in the book), the best version observed and the last one, and what it used.
 */
export function EditorialRunView({ book, branch, state, names, id, onResearchAnswer }: EditorialRunViewProps) {
  const { t } = useTranslation();
  const generated = useId();
  const base = id ?? generated;
  const money = useMoney();
  const [versions, setVersions] = useState<Record<string, EditorialVersionFile> | null>(null);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const config = state.config;
  const candidates = list(state.candidates);
  const rounds = list(state.rounds);
  const research = list(state.research);

  // Who is who: the names the book gives, then the ones the run recorded with what each said, else the slug.
  const known = new Map<string, string>(names ?? []);
  for (const round of rounds) {
    for (const idea of [...list(round.ideas), ...list(round.findings)]) {
      if (!idea.by?.participant || !idea.by.name) continue;
      if (!known.has(idea.by.participant)) known.set(idea.by.participant, idea.by.name);
      // A built-in voice of the team speaks by its id (`guardian:weaver`) and is named in the configuration by its slug.
      const slug = /^(?:provocateur|guardian):([^:]+)$/.exec(idea.by.participant)?.[1];
      if (slug && !known.has(slug)) known.set(slug, idea.by.name);
    }
    for (const judgement of list(round.judgements)) if (judgement.reader && judgement.name && !known.has(judgement.reader)) known.set(judgement.reader, judgement.name);
  }
  const nameOf = (slug: string) => known.get(slug) ?? slug;
  const role = (value: string) => t(`editorialRuns.role.${value}`, { defaultValue: value });
  /** A criterion of a rubric by its name in the interface; one of the author's own as it is written. */
  const criterionName = (criterion: string) => t(`editorialRuns.criterion.${criterion}`, { defaultValue: criterion.replace(/_/g, " ") });

  const showVersion = async (key: string, candidateId: string) => {
    if (shown.has(key)) {
      setShown((now) => new Set([...now].filter((entry) => entry !== key)));
      return;
    }
    setShown((now) => new Set([...now, key]));
    // Read once, and again when the run made a version since (the autopilot moves it on while the detail is open).
    if ((versions && candidateId in versions) || loadingVersions) return;
    setLoadingVersions(true);
    try {
      const loaded = await loadRunVersions(book, branch, state);
      setVersions((now) => ({ ...(now ?? {}), ...loaded }));
    } catch (error) {
      const problem = error instanceof Error ? error.message : String(error);
      setVersions((now) => ({ ...Object.fromEntries(candidates.map((candidate) => [candidate.id, { problem }])), ...(now ?? {}) }));
    } finally {
      setLoadingVersions(false);
    }
  };

  const version = (candidate: EditorialCandidate, key: string) => {
    const open = shown.has(key);
    const panel = `${base}-version-${key}`;
    const file = versions?.[candidate.id];
    return (
      <div key={key} data-editorial-candidate={candidate.id} className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{t("editorialRuns.view.versionId", { id: candidate.id })}</span>
          <span className="text-xs text-muted-foreground">{t(`editorialRuns.view.origin.${candidate.origin}`, { defaultValue: candidate.origin })}</span>
          {candidate.unchanged && <Badge variant="outline" className="font-medium hover:bg-inherit">{t("editorialRuns.view.unchanged")}</Badge>}
        </div>
        {candidate.rationale && <p>{t("editorialRuns.view.rationale", { text: candidate.rationale })}</p>}
        {typeof candidate.score === "number" && <p className="text-muted-foreground">{t("editorialRuns.view.score", { score: voteText(candidate.score) })}</p>}
        <Button type="button" size="sm" variant="outline" aria-expanded={open} aria-controls={panel} onClick={() => void showVersion(key, candidate.id)}>
          {open ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
          {open ? t("editorialRuns.view.hideVersion") : t("editorialRuns.view.showVersion")}
        </Button>
        {open && (
          <div id={panel} className="space-y-1.5">
            {!file ? (
              <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("editorialRuns.view.versionLoading")}</p>
            ) : !file.file ? (
              <p className="font-medium text-destructive">{t("editorialRuns.view.versionUnreadable", { detail: file.problem ?? candidate.path })}</p>
            ) : (
              <>
                {list(file.file.changes).length > 0 && (
                  <div>
                    <p className="font-medium">{t("editorialRuns.view.changes")}</p>
                    <ul className="list-disc space-y-0.5 pl-5">{list(file.file.changes).map((line, index) => <li key={index}>{line}</li>)}</ul>
                  </div>
                )}
                <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-layer bg-muted/40 p-3 font-sans text-sm">{renderPayload(file.file.payload)}</pre>
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const ideaItem = (idea: EditorialIdea) => (
    <li key={idea.id} data-editorial-idea={idea.id} className="space-y-0.5">
      <p>
        <span className="font-medium">{idea.title}</span>
        {" "}<span className="text-xs text-muted-foreground">[{idea.id}] · {t(`editorialRuns.kind.${idea.kind}`, { defaultValue: idea.kind })}{idea.severity ? ` · ${t(`editorialRuns.severity.${idea.severity}`, { defaultValue: idea.severity })}` : ""}</span>
      </p>
      {idea.idea && idea.idea !== idea.title && <p>{idea.idea}</p>}
      {idea.why && <p className="text-muted-foreground">{t("editorialRuns.view.why", { text: idea.why })}</p>}
      {idea.impact && <p className="text-muted-foreground">{t("editorialRuns.view.impact", { text: idea.impact })}</p>}
      {idea.risk && <p className="text-muted-foreground">{t("editorialRuns.view.risk", { text: idea.risk })}</p>}
      {idea.evidence && <p className="text-muted-foreground">{t("editorialRuns.view.evidence", { text: idea.evidence })}</p>}
    </li>
  );

  const byAuthor = (ideas: readonly EditorialIdea[]) => {
    const groups = new Map<string, { role: string; name: string; ideas: EditorialIdea[] }>();
    for (const idea of ideas) {
      const key = `${idea.by?.role}|${idea.by?.participant}`;
      const group = groups.get(key) ?? { role: idea.by?.role ?? "", name: idea.by?.name || nameOf(idea.by?.participant ?? ""), ideas: [] };
      group.ideas.push(idea);
      groups.set(key, group);
    }
    return [...groups.entries()].map(([key, group]) => (
      <div key={key} className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("editorialRuns.view.by", { name: group.name, role: role(group.role) })}</p>
        <ul className="space-y-2">{group.ideas.map(ideaItem)}</ul>
      </div>
    ));
  };

  const decisionBlock = (decision: EditorialDirectorDecision, key: string, title: string) => (
    <Block key={key} id={`${base}-${key}`} title={title} icon={<Gavel className="h-4 w-4 text-primary" aria-hidden="true" />}>
      <p>
        <span className="font-medium">{t("editorialRuns.view.verdict", { verdict: t(`editorialRuns.verdict.${decision.verdict}`, { defaultValue: decision.verdict }) })}</span>
        {" · "}{decision.score !== null && decision.score !== undefined ? t("editorialRuns.view.vote", { score: voteText(decision.score) }) : t("editorialRuns.view.noVote")}
      </p>
      {decision.summary && <p>{decision.summary}</p>}
      {list(decision.decisions).length > 0 && (
        <div>
          <p className="font-medium">{t("editorialRuns.view.decisions")}</p>
          <ul className="space-y-1">
            {list(decision.decisions).map((entry) => (
              <li key={entry.id} data-editorial-decision={entry.verdict}>
                <span className="text-xs text-muted-foreground">[{entry.id}]</span>{" "}
                <span className="font-medium">{t(`editorialRuns.decision.${entry.verdict}`, { defaultValue: entry.verdict })}</span>: {entry.reason}
                {entry.adaptation ? ` — ${entry.adaptation}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {list(decision.instructions).length > 0 && (
        <div>
          <p className="font-medium">{t("editorialRuns.view.instructions")}</p>
          <ol className="list-decimal space-y-0.5 pl-5">{list(decision.instructions).map((line, index) => <li key={index}>{line}</li>)}</ol>
        </div>
      )}
      {list(decision.preserve).length > 0 && (
        <div>
          <p className="font-medium">{t("editorialRuns.view.preserve")}</p>
          <ul className="list-disc space-y-0.5 pl-5">{list(decision.preserve).map((line, index) => <li key={index}>{line}</li>)}</ul>
        </div>
      )}
      {decision.bestCandidate && <p className="text-muted-foreground">{t("editorialRuns.view.best", { id: decision.bestCandidate })}</p>}
      {list(decision.questions).length > 0 && (
        <div>
          <p className="font-medium">{t("editorialRuns.view.questions")}</p>
          <ul className="list-disc space-y-0.5 pl-5">{list(decision.questions).map((line, index) => <li key={index}>{line}</li>)}</ul>
        </div>
      )}
      {list(decision.blocking).length > 0 && (
        <div>
          <p className="font-medium text-destructive">{t("editorialRuns.view.blocking")}</p>
          <ul className="list-disc space-y-0.5 pl-5">{list(decision.blocking).map((line, index) => <li key={index}>{line}</li>)}</ul>
        </div>
      )}
    </Block>
  );

  const readings = (judgements: readonly EditorialReaderJudgement[]) => judgements.map((judgement) => (
    <li key={judgement.reader} className="space-y-0.5">
      <p><span className="font-medium">{judgement.name || nameOf(judgement.reader)}</span>{" · "}{judgement.score !== null && judgement.score !== undefined ? voteText(judgement.score) : t("editorialRuns.view.noVote")}</p>
      {judgement.reaction && <p>{judgement.reaction}</p>}
      {list(judgement.notes).length > 0 && <ul className="list-disc pl-5 text-muted-foreground">{list(judgement.notes).map((note, index) => <li key={index}>{note}</li>)}</ul>}
      {/* The rubric of the level, criterion by criterion, each with the reader's reason (§3.1). */}
      {list(judgement.criteria).length > 0 && (
        <ul data-editorial-reading-criteria="" className="space-y-0.5 pl-3">
          {list(judgement.criteria).map((entry) => (
            <li key={entry.criterion}>
              <span className="font-medium">{criterionName(entry.criterion)}</span>{": "}{typeof entry.score === "number" ? voteText(entry.score) : t("editorialRuns.view.criterionUnscored")}
              {entry.note && <span className="text-muted-foreground">{` — ${entry.note}`}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  ));

  /** The criteria of a round against the run's targets: the readers' average, the Director's score, the target and whether it is reached. */
  const criteriaBlock = (number: number) => {
    const measures = editorialRoundCriteria(state, number).filter((measure) => measure.readers !== null || measure.director !== null || measure.target !== undefined);
    if (!measures.length) return null;
    const id = `${base}-r${number}-criteria`;
    return (
      <Block id={id} title={t("editorialRuns.view.criteria")} note={t("editorialRuns.view.criteriaNote")} icon={<Target className="h-4 w-4 text-primary" aria-hidden="true" />}>
        <div className="overflow-x-auto">
          <table aria-labelledby={id} className="w-full min-w-[22rem] text-left text-sm">
            <thead>
              <tr className="border-b border-layer text-muted-foreground">
                <th scope="col" className="py-1 pr-3 font-medium">{t("editorialRuns.view.criteriaCriterion")}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t("editorialRuns.view.criteriaReaders")}</th>
                <th scope="col" className="py-1 pr-3 font-medium">{t("editorialRuns.view.criteriaDirector")}</th>
                <th scope="col" className="py-1 font-medium">{t("editorialRuns.view.criteriaTarget")}</th>
              </tr>
            </thead>
            <tbody>
              {measures.map((measure) => (
                <tr key={measure.criterion} data-editorial-criterion={measure.criterion} {...(measure.target !== undefined ? { "data-reached": measure.reached ? "yes" : "no" } : {})} className="border-b border-layer last:border-0">
                  <th scope="row" className="py-1 pr-3 font-medium">{criterionName(measure.criterion)}</th>
                  <td className="py-1 pr-3">{measure.readers !== null ? t("editorialRuns.view.criteriaAverage", { score: voteText(measure.readers), count: measure.readerCount }) : t("editorialRuns.view.noScore")}</td>
                  <td className="py-1 pr-3">{measure.director !== null ? voteText(measure.director) : t("editorialRuns.view.noScore")}</td>
                  <td className="py-1">
                    {measure.target === undefined ? t("editorialRuns.view.criteriaNoTarget") : measure.reached
                      ? t("editorialRuns.view.criteriaReached", { target: voteText(measure.target) })
                      : <span className="font-medium text-amber-900 dark:text-amber-200">{measure.score === null ? t("editorialRuns.view.criteriaUnknown", { target: voteText(measure.target) }) : t("editorialRuns.view.criteriaShort", { target: voteText(measure.target), score: voteText(measure.score) })}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
    );
  };

  const numbers = roundNumbers(state);
  const last = numbers[numbers.length - 1];
  const participants = [
    // The voices of the team by family, and whether the Guardians answered the Provocateurs.
    ...(["provocateur", "guardian"] as const).flatMap((family) => {
      const voices = list(family === "provocateur" ? config.participants?.provocateurs : config.participants?.guardians);
      return voices.length ? [t(`editorialRuns.view.family.${family}`, { list: voices.map((voice) => nameOf(String(voice))).join(", ") })] : [];
    }),
    ...(config.participants?.guardianDialogue ? [t("editorialRuns.view.guardianDialogue")] : []),
    ...list(config.participants?.readers).map(nameOf),
    ...(config.participants?.readerIdeaReview ? [t("editorialRuns.view.ideaReview")] : []),
    ...list(config.participants?.auditors).map(nameOf),
    ...(config.participants?.researcher ? [t("editorialRuns.view.researcher", { count: config.research?.maxRequests ?? 0, depth: t(`editorialRuns.depth.${config.research?.depth ?? "medium"}`) })] : []),
    t("editorialRuns.view.director"),
  ];
  const readerRounds = typeof config.rounds?.readerRounds === "number" ? config.rounds.readerRounds : config.rounds?.count ?? 0;
  const roundsText = [
    config.rounds?.mode === "exact" ? t("editorialRuns.view.roundsExact", { count: config.rounds.count }) : t("editorialRuns.view.roundsUpTo", { count: config.rounds?.count ?? 0 }),
    ...(config.rounds?.forceFinalDecision ? [t("editorialRuns.view.finalDecision")] : []),
    ...(list(config.participants?.readers).length ? [readerRounds > 0 ? t("editorialRuns.view.readerRounds", { count: readerRounds }) : t("editorialRuns.view.noReaderRounds")] : []),
  ].join(", ");
  // The targets of the run (§3.1): the Director's vote, and those of the criteria, by their names.
  const targets = [
    ...(typeof config.targets?.score === "number" ? [t("editorialRuns.view.targetScore", { score: voteText(config.targets.score) })] : []),
    ...Object.entries(config.targets?.criteria ?? {}).map(([criterion, target]) => t("editorialRuns.view.targetCriterion", { criterion: criterionName(criterion), target: voteText(target) })),
  ].join(", ");
  // A run saved without a calls limit has none: read softly.
  const callsLimit = editorialCallsLimit(config.limits);
  const budget = [
    callsLimit === undefined ? t("editorialRuns.view.noCallLimit") : t("editorialRuns.view.maxCalls", { count: callsLimit }),
    ...(typeof config.limits?.maxCost === "number" ? [t("editorialRuns.view.maxCost", { amount: money.amount(config.limits.maxCost, config.limits.currency, { zero: "amount" }) })] : []),
  ].join(", ");
  const usage = state.usage;
  const proposed = state.proposed ? candidates.find((candidate) => candidate.id === state.proposed) : undefined;
  const latest = lastCandidate(state);
  // A score is the Director's, or none: never one made up.
  const scoreText = (score: number | null | undefined) => (typeof score === "number" && Number.isFinite(score) ? voteText(score) : t("editorialRuns.view.noScore"));
  const inputs = config.inputs;
  const feedback = list(inputs?.feedback);
  const trend = scoreTrend(state);
  const regressions = list(state.regressions);
  const outcome = bookOutcome(state.status);

  return (
    <section aria-label={t("editorialRuns.view.label")} data-editorial-view={config.runId} className="space-y-3 text-sm">
      <Block id={`${base}-config`} title={t("editorialRuns.view.config")}>
        <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.preset")}</dt>
          <dd>{t(`editorialRuns.preset.${config.preset}.label`, { defaultValue: config.preset })}</dd>
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.mode")}</dt>
          <dd>{t(`editorialRuns.mode.${config.mode}.label`, { defaultValue: config.mode })}</dd>
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.scope")}</dt>
          <dd>{config.scope?.label || config.scope?.ref}</dd>
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.objective")}</dt>
          <dd className="whitespace-pre-wrap break-words">{config.objective || t("editorialRuns.view.noObjective")}</dd>
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.rounds")}</dt>
          <dd>{roundsText}</dd>
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.participants")}</dt>
          <dd>{participants.join(", ")}</dd>
          {targets && (
            <>
              <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.targets")}</dt>
              <dd data-editorial-targets="">{targets}</dd>
            </>
          )}
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.apply")}</dt>
          <dd>{t(`editorialRuns.apply.${config.apply}.label`, { defaultValue: config.apply })}</dd>
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.budget")}</dt>
          <dd>{budget}</dd>
          <dt className="font-medium text-muted-foreground">{t("editorialRuns.view.created")}</dt>
          <dd>{t("editorialRuns.view.createdBy", { date: formatDateTime(config.createdAt), who: t(`editorialRuns.who.${config.createdBy}`, { defaultValue: config.createdBy }) })}</dd>
        </dl>
      </Block>

      {(inputs?.annotations || feedback.length > 0) && (
        <Block id={`${base}-inputs`} title={t("editorialRuns.view.inputs")} note={t("editorialRuns.view.inputsNote")} icon={<MessageSquareQuote className="h-4 w-4 text-primary" aria-hidden="true" />}>
          {inputs?.annotations && <p>{t("editorialRuns.view.inputsAnnotations")}</p>}
          {feedback.length > 0 && (
            <ul className="space-y-2">
              {feedback.map((item, index) => (
                <li key={item.id || index} data-editorial-input={item.source} className="space-y-0.5">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {item.source === "real-reader"
                      ? (item.name ? t("editorialRuns.view.inputReaderNamed", { name: item.name }) : t("editorialRuns.view.inputReader"))
                      : (item.name ? t("editorialRuns.view.inputAuthorNamed", { name: item.name }) : t("editorialRuns.view.inputAuthor"))}
                    {item.protect && <Badge variant="outline" className="font-medium hover:bg-inherit">{t("editorialRuns.view.inputProtected")}</Badge>}
                  </p>
                  <p className="whitespace-pre-wrap break-words">{item.text}</p>
                  {item.quote && <p className="whitespace-pre-wrap break-words text-muted-foreground">{t("editorialRuns.view.inputQuote", { quote: item.quote })}</p>}
                </li>
              ))}
            </ul>
          )}
        </Block>
      )}

      {trend.length > 0 && (
        <Block id={`${base}-trend`} title={t("editorialRuns.view.trend")} icon={<TrendingUp className="h-4 w-4 text-primary" aria-hidden="true" />}>
          <div className="overflow-x-auto">
            <table aria-labelledby={`${base}-trend`} className="w-full min-w-[20rem] text-left text-sm">
              <thead>
                <tr className="border-b border-layer text-muted-foreground">
                  <th scope="col" className="py-1 pr-3 font-medium">{t("editorialRuns.view.trendRound")}</th>
                  <th scope="col" className="py-1 pr-3 font-medium">{t("editorialRuns.view.trendVersion")}</th>
                  <th scope="col" className="py-1 pr-3 font-medium">{t("editorialRuns.view.trendScore")}</th>
                  <th scope="col" className="py-1 font-medium">{t("editorialRuns.view.trendDecision")}</th>
                </tr>
              </thead>
              <tbody>
                {trend.map((row) => (
                  <tr key={row.round} className="border-b border-layer last:border-0">
                    <th scope="row" className="py-1 pr-3 font-medium">{row.round}</th>
                    <td className="break-all py-1 pr-3">{row.candidate ?? t("editorialRuns.view.trendNoVersion")}</td>
                    <td className="py-1 pr-3">{row.decision ? scoreText(row.decision.score) : t("editorialRuns.view.noScore")}</td>
                    <td className="py-1">{row.decision ? t(`editorialRuns.verdict.${row.decision.verdict}`, { defaultValue: row.decision.verdict }) : t("editorialRuns.view.trendPending")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Block>
      )}

      {regressions.length > 0 && (
        <Block id={`${base}-regressions`} title={t("editorialRuns.view.regressions")} note={t("editorialRuns.view.regressionsNote")} icon={<TrendingDown className="h-4 w-4 text-primary" aria-hidden="true" />}>
          <ul className="space-y-1.5">
            {regressions.map((regression) => (
              <li key={`${regression.round}-${regression.candidate}`} data-editorial-regression={regression.round} className="space-y-0.5">
                <p>{t("editorialRuns.view.regression", { round: regression.round, candidate: regression.candidate, candidateScore: scoreText(regression.candidateScore), preferred: regression.preferred, preferredScore: scoreText(regression.preferredScore) })}</p>
                {regression.reason && <p className="text-muted-foreground">{t("editorialRuns.view.regressionReason", { text: regression.reason })}</p>}
              </li>
            ))}
          </ul>
        </Block>
      )}

      {numbers.map((number) => {
        const record = rounds.find((round) => round.round === number);
        const closing = record?.final ?? record?.decision;
        const ideas = list(record?.ideas);
        const findings = list(record?.findings);
        const auditorFindings = findings.filter((finding) => finding.by?.role === "auditor");
        const roomFindings = findings.filter((finding) => finding.by?.role !== "auditor");
        const readingsOf = list(record?.judgements).filter((judgement) => judgement.kind === "reading");
        const votesOf = list(record?.judgements).filter((judgement) => judgement.kind === "ideas");
        const made = roundCandidates(state, number);
        const steps = unfinishedSteps(state, number);
        const reduced = reducedContextSteps(state, number);
        const asked = research.filter((request) => request.round === number);
        const key = `${base}-r${number}`;
        return (
          <details key={number} open={number === last} data-editorial-round={number} className="rounded-lg border border-layer">
            <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-3 py-2 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {closing ? t("editorialRuns.view.roundVerdict", { round: number, verdict: t(`editorialRuns.verdict.${closing.verdict}`, { defaultValue: closing.verdict }) }) : t("editorialRuns.view.roundOpen", { round: number })}
            </summary>
            <div className="space-y-3 p-3 pt-0">
              <Block id={`${key}-version`} title={t("editorialRuns.view.version")} icon={<BookOpenCheck className="h-4 w-4 text-primary" aria-hidden="true" />}>
                {made.length ? made.map((candidate) => version(candidate, `r${number}-${candidate.id}`)) : <p className="text-muted-foreground">{t("editorialRuns.view.noVersion")}</p>}
              </Block>
              {ideas.length > 0 && <Block id={`${key}-ideas`} title={t("editorialRuns.view.ideas")} icon={<Lightbulb className="h-4 w-4 text-primary" aria-hidden="true" />}>{byAuthor(ideas)}</Block>}
              {roomFindings.length > 0 && <Block id={`${key}-findings`} title={t("editorialRuns.view.findings")} icon={<ShieldAlert className="h-4 w-4 text-primary" aria-hidden="true" />}>{byAuthor(roomFindings)}</Block>}
              {readingsOf.length > 0 && (
                <Block id={`${key}-readers`} title={t("editorialRuns.view.readers")} note={t("editorialRuns.view.readersNote")} icon={<Users className="h-4 w-4 text-primary" aria-hidden="true" />}>
                  <ul className="space-y-2">{readings(readingsOf)}</ul>
                </Block>
              )}
              {votesOf.length > 0 && (
                <Block id={`${key}-votes`} title={t("editorialRuns.view.votes")} note={t("editorialRuns.view.votesNote")} icon={<Users className="h-4 w-4 text-primary" aria-hidden="true" />}>
                  <ul className="space-y-2">
                    {votesOf.map((judgement) => (
                      <li key={judgement.reader} className="space-y-0.5">
                        <p className="font-medium">{judgement.name || nameOf(judgement.reader)}</p>
                        <ul className="space-y-0.5 pl-3">
                          {list(judgement.ideaVotes).map((vote) => (
                            <li key={vote.id}><span className="text-xs text-muted-foreground">[{vote.id}]</span> <span className="font-medium">{t(`editorialRuns.vote.${vote.vote}`, { defaultValue: vote.vote })}</span>{vote.why ? `: ${vote.why}` : ""}</li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </Block>
              )}
              {criteriaBlock(number)}
              {auditorFindings.length > 0 && <Block id={`${key}-auditors`} title={t("editorialRuns.view.auditors")} icon={<ShieldAlert className="h-4 w-4 text-primary" aria-hidden="true" />}>{byAuthor(auditorFindings)}</Block>}
              {record?.decision && decisionBlock(record.decision, `r${number}-decision`, t("editorialRuns.view.directorDecision"))}
              {record?.final && decisionBlock(record.final, `r${number}-final`, t("editorialRuns.view.directorFinal"))}
              {asked.length > 0 && (
                <Block id={`${key}-research`} title={t("editorialRuns.view.research")} icon={<Telescope className="h-4 w-4 text-primary" aria-hidden="true" />}>
                  <ul className="space-y-2">
                    {asked.map((request) => {
                      const target = researchHref(book.id, request.report);
                      return (
                        <li key={request.id} data-editorial-research={request.status} className="space-y-0.5">
                          <p><span className="font-medium">{request.query}</span>{" · "}{t(`editorialRuns.researchStatus.${request.status}`, { defaultValue: request.status })}</p>
                          <ResearchRequestFacts request={request} {...(onResearchAnswer ? { onAnswer: (answer: "approve" | "refuse") => onResearchAnswer(request.id, answer) } : {})} />
                          {request.reason && <p className="text-muted-foreground">{t("editorialRuns.view.researchReason", { text: request.reason })}</p>}
                          {request.problem && <p className="text-muted-foreground">{t("editorialRuns.view.researchProblem", { text: request.problem })}</p>}
                          {list(request.sources).length > 0 && (
                            <div>
                              <p className="font-medium">{t("editorialRuns.view.researchSources")}</p>
                              <ul className="list-disc pl-5">
                                {list(request.sources).map((source, index) => (
                                  <li key={index}><SourceLink url={source.url} title={source.title} className="break-words underline underline-offset-4" /></li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {request.report && <Link to={target.href} className="inline-flex min-h-9 items-center font-medium underline underline-offset-4">{!target.own ? t("editorialRuns.view.researchPage") : request.status === "done" || request.status === "reused" ? t("editorialRuns.view.researchReport") : t("researchRuns.record")}</Link>}
                        </li>
                      );
                    })}
                  </ul>
                </Block>
              )}
              {reduced.length > 0 && (
                <Block id={`${key}-context`} title={t("editorialRuns.view.context")}>
                  <ul className="space-y-1.5">
                    {reduced.map((step) => (
                      <li key={step.key} data-editorial-context={step.context!.tier} className="space-y-0.5">
                        <p>
                          <span className="font-medium">{t("editorialRuns.view.stepLine", { role: role(step.role), participant: nameOf(step.participant), phase: t(`editorialRuns.phase.${step.phase}`, { defaultValue: step.phase }) })}</span>
                          {" · "}{t(`editorialRuns.view.contextWhy.${step.context!.why}`, { tier: t(`editorialRuns.view.contextTier.${step.context!.tier}`), count: step.context!.cut })}
                        </p>
                        {step.context!.reduced && <p className="text-muted-foreground">{t("editorialRuns.view.contextReduced")}</p>}
                      </li>
                    ))}
                  </ul>
                </Block>
              )}
              {steps.length > 0 && (
                <Block id={`${key}-steps`} title={t("editorialRuns.view.steps")}>
                  <ul className="space-y-1.5">
                    {steps.map((step) => (
                      <li key={step.key} data-editorial-step={step.status} className="space-y-0.5">
                        <p>
                          <span className="font-medium">{step.status === "skipped" ? t("editorialRuns.view.stepSkipped") : t("editorialRuns.view.stepFailed", { count: step.attempts })}</span>
                          {" · "}{t("editorialRuns.view.stepLine", { role: role(step.role), participant: nameOf(step.participant), phase: t(`editorialRuns.phase.${step.phase}`, { defaultValue: step.phase }) })}
                        </p>
                        <p className="text-muted-foreground">{step.reason || t("editorialRuns.view.noReason")}</p>
                      </li>
                    ))}
                  </ul>
                </Block>
              )}
            </div>
          </details>
        );
      })}

      <Block id={`${base}-stop`} title={t("editorialRuns.view.stop")}>
        {state.stop ? (
          <>
            <div className="flex flex-wrap items-center gap-2"><EditorialStatusBadge status={state.status} /><span className="text-muted-foreground">{formatDateTime(state.stop.at)}</span></div>
            {state.stop.message && <p>{state.stop.message}</p>}
          </>
        ) : <p className="text-muted-foreground">{t("editorialRuns.view.notStopped")}</p>}
        {/* What reached the book, in words: a version the Director approved is a proposal; only an applied one is in the book. */}
        {outcome && (
          <p data-editorial-book-outcome={outcome} className="font-medium">
            {outcome === "approved" ? t("editorialRuns.view.outcomeApproved")
              : outcome === "proposed" ? t("editorialRuns.view.outcomeProposed")
                : outcome === "applied" ? t("editorialRuns.view.outcomeApplied")
                  : outcome === "verified" ? t("editorialRuns.view.outcomeVerified")
                    : t("editorialRuns.view.outcomeNothing")}
          </p>
        )}
      </Block>

      <Block id={`${base}-versions`} title={t("editorialRuns.view.versions")}>
        {proposed ? (
          <>
            <p>{t("editorialRuns.view.bestObserved", { id: proposed.id, score: scoreText(proposed.score) })}</p>
            {latest && latest.id !== proposed.id
              ? <p>{t("editorialRuns.view.lastVersion", { id: latest.id, score: scoreText(latest.score) })}</p>
              : <p className="text-muted-foreground">{t("editorialRuns.view.sameVersion")}</p>}
            {version(proposed, `best-${proposed.id}`)}
            {latest && latest.id !== proposed.id && version(latest, `last-${latest.id}`)}
          </>
        ) : latest ? (
          <>
            <p className="text-muted-foreground">{t("editorialRuns.view.noProposed")}</p>
            <p>{t("editorialRuns.view.lastVersion", { id: latest.id, score: scoreText(latest.score) })}</p>
            {version(latest, `last-${latest.id}`)}
          </>
        ) : <p className="text-muted-foreground">{t("editorialRuns.view.noProposed")}</p>}
      </Block>

      {config.preset === "brainstorm" && (
        <Suspense fallback={null}>
          <BrainstormVersionsCompare book={book} branch={branch} state={state} />
        </Suspense>
      )}

      {list(state.open).length > 0 && (
        <Block id={`${base}-open`} title={t("editorialRuns.view.open")}>
          <ul className="list-disc space-y-0.5 pl-5">{list(state.open).map((line, index) => <li key={index}>{line}</li>)}</ul>
        </Block>
      )}

      <Block id={`${base}-usage`} title={t("editorialRuns.view.usage")}>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          <li>{t("editorialRuns.view.usageCalls", { count: usage?.calls ?? 0 })}</li>
          <li>{usage && usage.inputTokens !== null && usage.outputTokens !== null ? t("editorialRuns.view.tokens", { input: formatWhole(usage.inputTokens), output: formatWhole(usage.outputTokens) }) : t("editorialRuns.view.tokensUnknown")}</li>
          <li>{usage && usage.cost !== null && usage.cost !== undefined ? t("editorialRuns.view.cost", { amount: money.amount(usage.cost, usage.currency, { zero: "amount" }) }) : t("editorialRuns.view.costUnknown")}</li>
          {usage && usage.ms > 0 && <li>{t("editorialRuns.view.time", { time: formatDuration(usage.ms) })}</li>}
        </ul>
      </Block>
    </section>
  );
}

export default EditorialRunView;
