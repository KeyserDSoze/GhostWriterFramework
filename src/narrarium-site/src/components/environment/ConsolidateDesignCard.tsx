import { useCallback, useContext, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleDashed, FileWarning, Hourglass, ListTree, Loader2, PenLine } from "lucide-react";
import { designUnitRef, isBookConflictError, type ConsolidationOutcome } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { ApproveEntriesDialog } from "@/components/environment/ApproveEntriesDialog";
import { ConsolidationOutcomes, consolidationOutcomeRows, type ConsolidationOutcomeRow } from "@/components/environment/ConsolidationOutcomes";
import { studioChapterHref } from "@/autopilot/editorialRound";
import { useBookRefreshKey, useUnsavedEntries } from "@/environment/bookActivity";
import { designReadiness, type DesignEntryStatus, waitingSynopsisDrafts, type DesignEntryReadiness } from "@/environment/designReadiness";
import { DesignUnitsContext } from "@/environment/designUnitsContext";
import { designHref, synopsisStateHref } from "@/environment/routes";
import { useBookUnits } from "@/environment/useBookUnits";
import type { OutlineSource } from "@/outline/outlineSource";
import type { BookEntry } from "@/types/settings";
import { cn } from "@/lib/utils";
import "@/i18n/environments";

export interface ConsolidateDesignCardProps {
  book: BookEntry;
  branch: string;
  /** Where the Synopsis is read and the record of Design written (the host's source: what one writes, the others read again). `null` while it is not ready. */
  source: OutlineSource | null;
  /** The language of the book: the titles of the entries are written in it. */
  language?: string;
  /** Where the card is shown: the Studio and Scripting link to the Synopsis, which the Synopsis does not need. */
  context: "studio" | "scripting" | "synopsis";
  /** Told after a batch was approved (the host reads its own files again). */
  onDone?: () => void;
}

/**
 * «Approve the Synopsis entries» (mandate 2 §5.2), wherever the author needs it — in the Synopsis, in the Studio, on the hub of Scripting: what approving an
 * entry means (it is consolidated: the base of its Scripts and prose, read-only until reopened), how many entries are consolidated, which ones are ready to
 * approve and what holds the others (a draft of the Synopsis that waits for a choice in the Studio, unsaved changes, an empty entry, a file that cannot be
 * read). «Approve the N ready entries» asks first, with the entries listed, then approves them in one commit (the engine's `consolidateUnits`) and says
 * what happened to each. No AI is called.
 */
export function ConsolidateDesignCard({ book, branch, source, language, context, onDone }: ConsolidateDesignCardProps) {
  const { t } = useTranslation();
  const id = useId();
  // Inside the Planning page the card uses what the page reads (one reading of a long Synopsis); elsewhere it reads the Synopsis itself.
  const shared = useContext(DesignUnitsContext);
  const refreshKey = useBookRefreshKey(book.id);
  const own = useBookUnits(shared ? null : source, { outline: true, drafts: true, refreshKey: `${branch}|${refreshKey}` });
  const units = shared?.units ?? own;
  const entries = shared ? shared.entries : own.entries;
  const loaded = shared ? shared.ready && shared.units.loaded : own.loaded;
  const unsavedList = useUnsavedEntries(book.id);
  const unsaved = useMemo(() => new Set(unsavedList), [unsavedList]);
  const waiting = useMemo(() => waitingSynopsisDrafts(units.synopsisCandidates, entries), [units.synopsisCandidates, entries]);
  const readiness = useMemo(() => designReadiness({ entries, ledger: units.ledgers.design, waiting, unsaved }), [entries, units.ledgers.design, waiting, unsaved]);
  const [confirming, setConfirming] = useState<readonly DesignEntryReadiness[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<ConsolidationOutcomeRow[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const resultsRef = useRef<HTMLElement | null>(null);
  const focusResults = useRef(false);

  const approve = useCallback(async () => {
    const chosen = confirming;
    if (!chosen?.length) return;
    setBusy(true);
    setFailure(null);
    try {
      // What holds an entry is said again by the engine if it changed while the author was reading (a draft arrived, the entry is being edited).
      const held = new Map<string, string>();
      for (const row of readiness.entries) {
        if (waiting.has(row.entry.number)) held.set(row.unit.ref, t("environments.approval.heldDrafts"));
        else if (unsaved.has(row.entry.number)) held.set(row.unit.ref, t("environments.consolidation.unsaved", { number: row.entry.number }));
      }
      const outcomes: ConsolidationOutcome[] = await units.consolidate("design", chosen.map((row) => row.unit), held);
      const byRef = new Map(chosen.map((row) => [designUnitRef(row.entry), { number: row.entry.number, title: row.entry.title }]));
      focusResults.current = true;
      setResults(consolidationOutcomeRows(outcomes, byRef, t("environments.hub.untitled")));
      onDone?.();
    } catch (error) {
      setResults(null);
      setFailure(isBookConflictError(error) ? t("environments.consolidation.conflict") : `${t("environments.consolidation.failed")} ${error instanceof Error ? error.message : String(error)}`);
      void units.reload();
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }, [confirming, readiness.entries, waiting, unsaved, units, onDone, t]);

  const headingId = `${id}-title`;
  const ready = readiness.ready;
  const held: Array<{ key: Exclude<DesignEntryStatus, "consolidated" | "ready">; rows: DesignEntryReadiness[]; icon: typeof CheckCircle2 }> = [
    { key: "drafts", rows: readiness.drafts, icon: Hourglass },
    { key: "unsaved", rows: readiness.unsaved, icon: PenLine },
    { key: "empty", rows: readiness.empty, icon: CircleDashed },
    { key: "unreadable", rows: readiness.unreadable, icon: FileWarning },
  ];
  const blocked = held.filter((reason) => reason.rows.length > 0);
  // Where each held chapter is dealt with: the drafts in the Studio, on that chapter; the rest on its card of the Synopsis.
  const hrefOf = (key: string, row: DesignEntryReadiness) => (key === "drafts" ? studioChapterHref(book.id, row.entry.number) : designHref(book.id, { number: row.entry.number }));
  // Every entry that can be approved is: what is left is empty (said as such), or nothing.
  const done = readiness.consolidated > 0 && !ready.length && !blocked.some((reason) => reason.key !== "empty");

  return (
    <section aria-labelledby={headingId} data-design-approval={context} aria-busy={busy || undefined} className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm">
      <div className="flex items-start gap-2">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <h2 id={headingId} className="text-base font-semibold">{t("environments.approval.title")}</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{t("environments.approval.explain")}</p>
          <details data-design-approval-how="" className="max-w-3xl text-sm">
            <summary className="inline-flex min-h-6 cursor-pointer items-center font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("environments.approval.how.title")}</summary>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-muted-foreground">
              <li>{t("environments.approval.how.drafts")}</li>
              <li>{t("environments.approval.how.entry")}</li>
              <li>{t("environments.approval.how.next")}</li>
            </ol>
            {loaded && readiness.total > 0 && <p data-design-approval-now="" className="mt-1">{t("environments.approval.how.now", { drafts: readiness.drafts.length, ready: ready.length, approved: readiness.consolidated, total: readiness.total })}</p>}
          </details>
        </div>
      </div>

      {!loaded ? (
        units.failed
          ? <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{t("environments.approval.failed")}<Button type="button" size="sm" variant="outline" className="[@media(pointer:coarse)]:min-h-11" onClick={() => void units.reload()}>{t("environments.approval.retry")}</Button></p>
          : <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("environments.approval.loading")}</p>
      ) : readiness.total === 0 ? (
        <p className="text-sm text-muted-foreground">{t("environments.approval.noEntries")}</p>
      ) : (
        <>
          <div className="space-y-1.5">
            <p data-design-approval-count={`${readiness.consolidated}/${readiness.total}`} className="text-sm font-medium">{t("environments.approval.count", { consolidated: readiness.consolidated, total: readiness.total })}</p>
            <div aria-hidden="true" className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((readiness.consolidated / readiness.total) * 100)}%` }} />
            </div>
          </div>
          <ul className="space-y-1 text-sm">
            {ready.length > 0 && <li data-design-approval-reason="ready" className="flex items-start gap-1.5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0">{t("environments.approval.ready", { count: ready.length })}</span></li>}
            {done && <li data-design-approval-reason="done" className="flex items-start gap-1.5 text-emerald-800 dark:text-emerald-300"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0">{t("environments.approval.allDone")}</span></li>}
            {blocked.map((reason) => {
              const Icon = reason.icon;
              const first = reason.rows[0]!;
              const link = "inline-flex min-h-6 items-center font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11";
              return (
                <li key={reason.key} data-design-approval-reason={reason.key} className="flex items-start gap-1.5">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div className="min-w-0 space-y-1">
                    <p>
                      {t(`environments.approval.${reason.key}`, { count: reason.rows.length })}
                      {/* In the Studio the drafts are on the same page, just below: the card links to the first chapter that waits all the same, so it opens on it. */}
                      {reason.key === "drafts" && <> <Link to={studioChapterHref(book.id, first.entry.number)} data-design-approval-first={first.entry.number} className={link}>{t("environments.approval.openFirst", { number: first.entry.number, count: reason.rows.length })}</Link></>}
                    </p>
                    <details data-design-approval-which={reason.key} className="text-sm">
                      <summary className="inline-flex min-h-6 cursor-pointer items-center font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11">{t("environments.approval.which")}</summary>
                      <ul className="mt-1 space-y-0.5">
                        {reason.rows.map((row) => (
                          <li key={row.entry.number} className="flex flex-wrap items-baseline gap-x-2">
                            <Link to={hrefOf(reason.key, row)} data-design-approval-chapter={row.entry.number} className={link}>{t("environments.hub.chapter", { number: row.entry.number })}{row.entry.title ? ` · ${row.entry.title}` : ""}</Link>
                            {reason.key === "drafts" && <span className="text-xs text-muted-foreground">{t("environments.approval.draftsOf", { count: row.drafts })}</span>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
          {!done && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {/* Only what can be approved is offered: when nothing is ready, the reasons above say what to do first. */}
              {ready.length > 0 && (
                <Button
                  type="button"
                  className="h-auto min-h-10 whitespace-normal text-left [@media(pointer:coarse)]:min-h-11"
                  disabled={busy || Boolean(units.unreadableLedgers.design)}
                  aria-describedby={units.unreadableLedgers.design ? `${id}-unreadable` : undefined}
                  onClick={() => { setResults(null); setFailure(null); setConfirming(ready); }}
                  data-design-approve-ready={ready.length}
                >
                  {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                  {busy ? t("environments.approval.approving") : t("environments.approval.approve", { count: ready.length })}
                </Button>
              )}
              {context !== "synopsis" && (
                <Link to={synopsisStateHref(book.id, "toApprove")} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium underline underline-offset-4 [@media(pointer:coarse)]:min-h-11" data-design-approval-synopsis="">
                  <ListTree className="h-4 w-4" aria-hidden="true" />{t("environments.approval.openSynopsis")}
                </Link>
              )}
            </div>
          )}
          {units.unreadableLedgers.design && <p id={`${id}-unreadable`} role="alert" className="text-sm text-destructive">{t("environments.consolidation.unreadable", { level: "design", problem: units.unreadableLedgers.design })}</p>}
        </>
      )}

      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
      {results && <ConsolidationOutcomes ref={resultsRef} rows={results} {...(language ? { language } : {})} className={cn(busy && "opacity-60")} />}

      <ApproveEntriesDialog
        action={confirming ? "approve" : null}
        entries={(confirming ?? []).map((row) => ({ number: row.entry.number, title: row.entry.title, again: row.again }))}
        busy={busy}
        {...(language ? { language } : {})}
        onCancel={() => setConfirming(null)}
        onConfirm={() => void approve()}
        onCloseAutoFocus={(event) => {
          // Once the entries are approved, the focus goes to what happened to each, where the author reads it.
          if (!focusResults.current) return;
          focusResults.current = false;
          event.preventDefault();
          resultsRef.current?.focus();
        }}
      />
    </section>
  );
}

export default ConsolidateDesignCard;
