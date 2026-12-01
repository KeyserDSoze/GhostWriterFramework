import { useTranslation } from "react-i18next";
import { Bot, ExternalLink, Sparkles, User } from "lucide-react";
import { Link } from "react-router-dom";
import "@/i18n/researchOrigin";
import { Badge } from "@/components/ui/badge";
import type { ResearchOrigin, ResearchOriginKind } from "@/research/origin";

const ICON: Record<ResearchOriginKind, typeof User> = { author: User, copilot: Sparkles, director: Bot };

/** The origin of a report, as a badge in words (never a colour alone). */
export function ResearchOriginBadge({ kind }: { kind: ResearchOriginKind }) {
  const { t } = useTranslation();
  const Icon = ICON[kind];
  return (
    <Badge variant={kind === "director" ? "secondary" : "outline"} className="shrink-0 gap-1">
      <Icon className="h-3 w-3" aria-hidden="true" />
      {t(`researchOrigin.kind.${kind}`)}
    </Badge>
  );
}

/** Where a report comes from and what it rests on: who asked it and why, for which run and part of the book, and its sources. */
export function ResearchProvenance({ origin, bookId }: { origin: ResearchOrigin; bookId: string }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t("researchOrigin.title")} className="space-y-2 rounded-xl border bg-muted/20 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">{t("researchOrigin.title")}</h2>
        <ResearchOriginBadge kind={origin.kind} />
      </div>
      {origin.kind === "director" ? (
        <dl className="grid gap-1 sm:grid-cols-[auto_1fr] sm:gap-x-3">
          {origin.reason ? (<><dt className="text-muted-foreground">{t("researchOrigin.reason")}</dt><dd>{origin.reason}</dd></>) : null}
          {origin.questions.length ? (<><dt className="text-muted-foreground">{t("researchOrigin.questions")}</dt><dd><ul className="list-disc pl-4">{origin.questions.map((question) => <li key={question}>{question}</li>)}</ul></dd></>) : null}
          {origin.runId ? (
            <>
              <dt className="text-muted-foreground">{t("researchOrigin.run")}</dt>
              <dd>
                <Link className="underline underline-offset-2" to={`/app/books/${bookId}/planning?tab=studio`}>{origin.runId}</Link>
                {origin.round !== undefined ? ` · ${t("researchOrigin.round", { round: origin.round })}` : ""}
              </dd>
            </>
          ) : null}
          {origin.refs.length ? (<><dt className="text-muted-foreground">{t("researchOrigin.scope")}</dt><dd className="font-mono text-xs">{origin.refs.join(", ")}</dd></>) : null}
        </dl>
      ) : null}
      <div>
        <p className="text-muted-foreground">{origin.sources.length ? t("researchOrigin.sources", { count: origin.sources.length }) : t("researchOrigin.noSources")}</p>
        {origin.sources.length ? (
          <ul className="mt-1 space-y-1">
            {origin.sources.map((source) => (
              <li key={`${source.title}-${source.url ?? ""}`} className="flex min-w-0 items-start gap-1">
                {source.url ? (
                  <a href={source.url} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-start gap-1 underline underline-offset-2">
                    <ExternalLink className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="break-words">{source.title}</span>
                  </a>
                ) : <span className="break-words">{source.title}</span>}
                {source.provider ? <span className="shrink-0 text-xs text-muted-foreground">({source.provider})</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
