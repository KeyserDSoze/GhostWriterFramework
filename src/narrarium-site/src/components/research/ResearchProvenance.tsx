import { useTranslation } from "react-i18next";
import { AlertTriangle, Bot, Cpu, Library, Plane, Sparkles, User } from "lucide-react";
import { Link } from "react-router-dom";
import { editorialRunDetailHref } from "@/editorial/links";
import "@/i18n/researchOrigin";
import { Badge } from "@/components/ui/badge";
import { SourceLink } from "@/components/research/SourceLink";
import type { ResearchOrigin, ResearchOriginKind } from "@/research/origin";

const ICON: Record<ResearchOriginKind, typeof User> = { author: User, copilot: Sparkles, director: Bot, mcp: Cpu, autopilot: Plane };

/** The origin of a report, as a badge in words (never a colour alone). */
export function ResearchOriginBadge({ kind }: { kind: ResearchOriginKind }) {
  const { t } = useTranslation();
  const Icon = ICON[kind] ?? User;
  return (
    <Badge variant={kind === "director" ? "secondary" : "outline"} className="shrink-0 gap-1">
      <Icon className="h-3 w-3" aria-hidden="true" />
      {t(`researchOrigin.kind.${kind}`)}
    </Badge>
  );
}

/** The mode of a report as a badge in words: an AI-only report says it is not verified. */
export function ResearchModeBadge({ mode }: { mode: ResearchOrigin["mode"] }) {
  const { t } = useTranslation();
  return (
    <Badge variant={mode === "ai-only" ? "destructive" : "outline"} className="shrink-0 gap-1">
      {mode === "internal" ? <Library className="h-3 w-3" aria-hidden="true" /> : mode === "ai-only" ? <AlertTriangle className="h-3 w-3" aria-hidden="true" /> : null}
      {t(`researchOrigin.mode.${mode}`)}
    </Badge>
  );
}

/**
 * Where a report comes from and what it rests on: who asked it and why, for which run and part of the book, the researcher and its mode, whether it
 * is verified (an AI-only report never is), what it deepens, and its sources — each a link only when its address is a web address (`SourceLink`).
 */
export function ResearchProvenance({ origin, bookId }: { origin: ResearchOrigin; bookId: string }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t("researchOrigin.title")} className="space-y-2 rounded-xl border bg-muted/20 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">{t("researchOrigin.title")}</h2>
        <ResearchOriginBadge kind={origin.kind} />
        <ResearchModeBadge mode={origin.mode} />
        {origin.status !== "done" ? <Badge variant="outline">{t(`researchOrigin.status.${origin.status}`)}</Badge> : null}
      </div>
      {origin.mode === "ai-only" || !origin.verified ? (
        <p role="note" className="rounded-lg border border-destructive/40 bg-destructive/5 p-2 font-medium">{t("researchOrigin.unverified")}</p>
      ) : null}
      {origin.status === "insufficient" ? <p role="note">{t("researchOrigin.insufficient")}</p> : origin.status === "failed" ? <p role="note">{t("researchOrigin.failed")}</p> : null}
      {origin.snapshot ? <p className="text-muted-foreground">{t("researchOrigin.snapshot")}</p> : null}
      <dl className="grid gap-1 sm:grid-cols-[auto_1fr] sm:gap-x-3">
        {origin.researcher ? (
          <>
            <dt className="text-muted-foreground">{t("researchOrigin.researcher")}</dt>
            <dd>{origin.researcher.version !== undefined ? t("researchOrigin.researcherVersion", { name: origin.researcher.name ?? origin.researcher.id, version: origin.researcher.version }) : origin.researcher.name ?? origin.researcher.id}</dd>
          </>
        ) : null}
        {origin.reason ? (<><dt className="text-muted-foreground">{t("researchOrigin.reason")}</dt><dd>{origin.reason}</dd></>) : null}
        {origin.questions.length ? (<><dt className="text-muted-foreground">{t("researchOrigin.questions")}</dt><dd><ul className="list-disc pl-4">{origin.questions.map((question) => <li key={question}>{question}</li>)}</ul></dd></>) : null}
        {origin.runId ? (
          <>
            <dt className="text-muted-foreground">{t("researchOrigin.run")}</dt>
            <dd>
              <Link className="underline underline-offset-2" to={editorialRunDetailHref(bookId, origin.runId)}>{origin.runId}</Link>
              {origin.round !== undefined ? ` · ${t("researchOrigin.round", { round: origin.round })}` : ""}
            </dd>
          </>
        ) : null}
        {origin.refs.length ? (<><dt className="text-muted-foreground">{t("researchOrigin.scope")}</dt><dd className="font-mono text-xs">{origin.refs.join(", ")}</dd></>) : null}
        {origin.deepenedFrom ? (
          <>
            <dt className="text-muted-foreground">{t("researchOrigin.deepenedFrom")}</dt>
            <dd>{/^research\/[^/]+\.md$/.test(origin.deepenedFrom) ? <Link className="underline underline-offset-2" to={`/app/books/${bookId}/research/${origin.deepenedFrom.replace(/^research\//, "").replace(/\.md$/, "")}`}>{origin.deepenedFrom}</Link> : origin.deepenedFrom}</dd>
          </>
        ) : null}
      </dl>
      {origin.secretsRead ? <p role="note" className="font-medium">{t("researchOrigin.secretsRead")}</p> : null}
      <div>
        <p className="text-muted-foreground">{origin.sources.length ? t("researchOrigin.sources", { count: origin.sources.length }) : origin.mode === "ai-only" ? t("researchOrigin.noExternalSources") : t("researchOrigin.noSources")}</p>
        {origin.sources.length ? (
          <ul className="mt-1 space-y-1">
            {origin.sources.map((source) => (
              <li key={`${source.title}-${source.url ?? source.path ?? ""}`} className="flex min-w-0 flex-wrap items-start gap-1">
                {source.path && !source.url
                  ? <span className="break-words"><span className="font-mono text-xs">{source.path}</span> · {source.title}</span>
                  : <SourceLink url={source.url} title={source.title} icon="before" className="inline-flex min-w-0 items-start gap-1 underline underline-offset-2" />}
                {source.provider ? <span className="shrink-0 text-xs text-muted-foreground">({source.provider})</span> : null}
                {source.content ? <span className="shrink-0 text-xs text-muted-foreground">· {t(`researchOrigin.content.${source.content}`)}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {origin.unverifiedAddresses.length ? <p className="mt-1 text-xs text-muted-foreground">{t("researchOrigin.unverifiedAddresses", { count: origin.unverifiedAddresses.length })}</p> : null}
      </div>
    </section>
  );
}
