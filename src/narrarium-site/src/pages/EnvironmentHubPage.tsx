import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FileText, ListTree, Loader2, PenLine, Snowflake } from "lucide-react";
import { countUnitPhases, type ConsolidationLevel } from "narrarium-engine";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { BookStructureErrorAlert } from "@/components/book/BookStructureErrorAlert";
import { UnitFlagChips, UnitPhaseChip } from "@/components/environment/UnitPhaseChip";
import { UnitInstructionsPanel } from "@/components/environment/UnitInstructionsPanel";
import { ConsolidateDesignCard } from "@/components/environment/ConsolidateDesignCard";
import { ScriptingHubActions } from "@/components/script/ScriptingHubActions";
import { approvedAsItIs } from "@/environment/designReadiness";
import { environmentChapters, type EnvironmentChapterRow } from "@/environment/model";
import { designHref, scriptingChapterHref, scriptingHref, writingHref } from "@/environment/routes";
import { useBookUnits } from "@/environment/useBookUnits";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { browserOutlineSource } from "@/outline/outlineSource";
import type { ScriptingHost } from "@/narrarium/scripting";
import { cn } from "@/lib/utils";
import "@/i18n/environments";

type Hub = Exclude<ConsolidationLevel, "design">;

/**
 * The hubs of the Scripting and of the Writing environments (mandate 2 §2, §6.1, §7): every chapter of the book — the entries of the Synopsis and the
 * written chapters — with its state in the three environments, read from the book's files (no autopilot needed), and the way into the chapter's Scripts
 * or prose, its entry of the Synopsis and its persistent instructions. The details of each environment (the editor of the Script, the draft, the current and
 * the proposed prose) open from here.
 */
function EnvironmentHub({ hub }: { hub: Hub }) {
  const { bookId = "" } = useParams<{ bookId: string }>();
  const { t } = useTranslation();
  const location = useLocation();
  const { book, structure, error, reload, loading: structureLoading } = useBookStructure(bookId);
  const { branch, ready } = useWorkingBranch(bookId);
  const bookKey = book ? `${book.id}|${book.owner}/${book.repo}` : "";
  const bookRef = useRef(book);
  bookRef.current = book;
  const loaded = Boolean(structure);
  const source = useMemo(() => (bookKey && ready && loaded && bookRef.current ? browserOutlineSource(bookRef.current, branch) : null), [bookKey, branch, ready, loaded]);
  const units = useBookUnits(source, { outline: true, refreshKey: structure });
  const rows = useMemo(() => environmentChapters({ entries: units.entries, chapters: structure?.chapters ?? [], ledgers: units.ledgers }), [units.entries, units.ledgers, structure?.chapters]);
  const requested = Number(new URLSearchParams(location.search).get("chapter")) || undefined;
  const language = structure?.language;
  const scriptingHost = useMemo<ScriptingHost | null>(() => (hub === "scripting" && bookKey && ready && bookRef.current ? { book: bookRef.current, branch, ...(language ? { language } : {}) } : null), [hub, bookKey, branch, ready, language]);

  // The Scripts are generated from the entries approved as they are now (the engine's `consolidatedChapterNumbers`): how many, and the card that approves
  // the others, shown while some wait (and kept once shown, so that it says what happened to each after a batch).
  const entries = rows.filter((row) => row.design).length;
  const approved = rows.filter((row) => row.design && approvedAsItIs(row.design)).length;
  const [approving, setApproving] = useState(false);
  useEffect(() => {
    if (hub === "scripting" && units.loaded && approved < entries) setApproving(true);
  }, [hub, units.loaded, approved, entries]);

  // A chapter asked for (`?chapter=N`, from another environment) is brought into view once the list is drawn.
  const shown = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!requested || shown.current === requested || !rows.length) return;
    const element = document.getElementById(`environment-chapter-${requested}`);
    if (!element) return;
    shown.current = requested;
    element.scrollIntoView?.({ block: "center" });
    element.focus({ preventScroll: true });
  }, [requested, rows]);

  if (error && !structure) return <BookStructureErrorAlert error={error} reload={reload} />;
  if (!book) return <Alert variant="destructive"><AlertDescription>{t("bookPage.notFound")}</AlertDescription></Alert>;

  const designCounts = countUnitPhases(rows.flatMap((row) => (row.design ? [row.design] : [])));
  const Icon = hub === "scripting" ? FileText : PenLine;
  return (
    <div className="flex min-w-0 flex-col gap-5" data-environment-hub={hub}>
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 font-serif text-3xl font-semibold tracking-tight"><Icon className="h-6 w-6 text-primary" aria-hidden="true" />{t(hub === "scripting" ? "environments.hub.scriptingTitle" : "environments.hub.writingTitle")}</h1>
        <p className="max-w-3xl text-sm text-muted-foreground">{t(hub === "scripting" ? "environments.hub.scriptingIntro" : "environments.hub.writingIntro")}</p>
        {rows.length > 0 && <p className="text-xs text-muted-foreground">{t("environments.hub.summary", { count: rows.length, consolidated: designCounts.consolidated })}</p>}
      </header>

      {hub === "scripting" && approving && <ConsolidateDesignCard book={book} branch={branch} source={source} {...(language ? { language } : {})} context="scripting" />}
      {hub === "scripting" && rows.length > 0 && units.loaded && <ScriptingHubActions host={scriptingHost} bookId={bookId} chapters={rows.map((row) => ({ number: row.number, title: row.title, ...(row.slug ? { slug: row.slug } : {}) }))} approved={approved} entries={entries} onDone={() => void units.reload()} />}

      {units.failed && (
        <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3"><span>{t("environments.hub.loadFailed")}</span><Button size="sm" variant="outline" onClick={() => void units.reload()}>{t("environments.hub.retry")}</Button></AlertDescription></Alert>
      )}
      {(units.loading && !units.loaded) || structureLoading && !structure ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t("environments.hub.loading")}</p>
      ) : rows.length === 0 ? (
        <section className="space-y-3 rounded-2xl border border-dashed border-layer p-5">
          <p className="text-sm text-muted-foreground">{t("environments.hub.empty")}</p>
          <Button asChild variant="outline" size="sm"><Link to={designHref(bookId)}><ListTree className="h-4 w-4" aria-hidden="true" />{t("environments.hub.openSynopsis")}</Link></Button>
        </section>
      ) : (
        <ol aria-label={t("environments.hub.listLabel")} className="space-y-3">
          {rows.map((row) => <HubRow key={row.number} hub={hub} bookId={bookId} row={row} requested={requested === row.number} units={units} />)}
        </ol>
      )}
    </div>
  );
}

function HubRow({ hub, bookId, row, requested, units }: { hub: Hub; bookId: string; row: EnvironmentChapterRow; requested: boolean; units: ReturnType<typeof useBookUnits> }) {
  const { t } = useTranslation();
  const chapter = { ...(row.slug ? { slug: row.slug } : {}), number: row.number };
  const title = row.title.trim() || t("environments.hub.untitled");
  const label = `${t("environments.hub.chapter", { number: row.number })} — ${title}`;
  const uid = /^chapter:(ch-[0-9a-z]+)$/.exec(row.ref)?.[1];
  // A chapter not written yet has its page in Scripting too (its Scripts are planned from its Synopsis entry), named by its number.
  const primary = hub === "scripting" ? scriptingChapterHref(bookId, chapter) : writingHref(bookId, chapter);
  const linked = Boolean(row.slug) || hub === "scripting";
  return (
    <li>
      <article
        id={`environment-chapter-${row.number}`}
        tabIndex={-1}
        aria-labelledby={`environment-chapter-${row.number}-title`}
        aria-current={requested ? "true" : undefined}
        data-chapter={row.number}
        className={cn("grid gap-3 rounded-2xl border border-layer bg-card p-4 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]", requested && "border-primary/60")}
      >
        <div className="min-w-0 space-y-2">
          <h2 id={`environment-chapter-${row.number}-title`} className="font-serif text-lg font-semibold leading-tight">
            {linked ? <Link to={primary} className="underline-offset-4 hover:underline">{label}</Link> : label}
          </h2>
          {requested && <p className="text-xs text-primary">{t("environments.hub.inView")}</p>}
          <ul aria-label={t("environments.hub.stateLabel", { number: row.number })} className="flex flex-wrap gap-1.5">
            {row.design ? <UnitPhaseChip level="design" phase={row.design.phase} prefix={t("environments.level.design")} /> : null}
            {row.design ? <UnitFlagChips flags={row.design.flags} /> : null}
            <li data-unit-level="scripting" className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium">
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="font-normal text-muted-foreground">{`${t("environments.level.scripting")}:`}</span>{" "}
              {row.scripting.scripted ? t("environments.scripting.scenes", { count: row.scripting.scenes, scripted: row.scripting.scripted }) : t("environments.scripting.none")}
            </li>
            <li data-unit-level="writing" className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium">
              <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="font-normal text-muted-foreground">{`${t("environments.level.writing")}:`}</span>{" "}
              {row.writing.scenes ? t("environments.writing.scenes", { count: row.writing.scenes }) : row.writing.drafts ? t("environments.writing.drafts", { count: row.writing.drafts }) : t("environments.writing.none")}
            </li>
            {row.scripting.phase === "consolidated" || row.scripting.phase === "reopened" ? <UnitPhaseChip level="scripting" phase={row.scripting.phase} prefix={t("environments.level.scripting")} /> : null}
            {row.writing.phase === "consolidated" || row.writing.phase === "reopened" ? <UnitPhaseChip level="writing" phase={row.writing.phase} prefix={t("environments.level.writing")} /> : null}
          </ul>
          {!row.slug && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Snowflake className="h-3.5 w-3.5" aria-hidden="true" />{t("environments.hub.planned")}</p>}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <nav aria-label={label} className="flex flex-wrap gap-2 md:flex-col">
            {row.entry ? <Button asChild size="sm" variant="outline" className="justify-start"><Link to={designHref(bookId, chapter)} aria-label={t("environments.hub.open.design", { number: row.number })}><ListTree className="h-4 w-4" aria-hidden="true" />{t("environments.level.design")}</Link></Button> : null}
            {row.slug ? (
              <>
                <Button asChild size="sm" variant={hub === "scripting" ? "default" : "outline"} className="justify-start"><Link to={scriptingHref(bookId, chapter)} aria-label={t("environments.hub.open.scripting", { number: row.number })}><FileText className="h-4 w-4" aria-hidden="true" />{t("environments.level.scripting")}</Link></Button>
                <Button asChild size="sm" variant={hub === "writing" ? "default" : "outline"} className="justify-start"><Link to={writingHref(bookId, chapter)} aria-label={t("environments.hub.open.writing", { number: row.number })}><PenLine className="h-4 w-4" aria-hidden="true" />{t("environments.level.writing")}</Link></Button>
              </>
            ) : (
              <>
                {hub === "scripting" && <Button asChild size="sm" variant="default" className="justify-start"><Link to={primary} aria-label={t("environments.hub.open.scripting", { number: row.number })}><FileText className="h-4 w-4" aria-hidden="true" />{t("environments.level.scripting")}</Link></Button>}
                <p className="text-xs text-muted-foreground">{t("environments.hub.noFolder", { number: row.number })}</p>
              </>
            )}
          </nav>
          <UnitInstructionsPanel
            units={units}
            label={label}
            target={{ level: hub, chapter: { ...(uid ? { uid } : {}), number: row.number, ...(row.slug ? { slug: row.slug } : {}) } }}
            own={{ scopes: hub === "scripting" ? ["chapter", "script"] : ["chapter", "draft", "prose"], target: row.ref, chapterNumber: row.number }}
          />
        </div>
      </article>
    </li>
  );
}

export function ScriptingHubPage() {
  return <EnvironmentHub hub="scripting" />;
}

