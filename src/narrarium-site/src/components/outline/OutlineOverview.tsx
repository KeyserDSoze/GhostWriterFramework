import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, Compass, Hourglass, PenLine, Rocket, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatCount } from "@/autopilot/format";
import { SYNOPSIS_STATE_FILTERS, type SynopsisStateFilter } from "@/environment/routes";
import type { OutlineCounts } from "@/outline/entryState";

/** The next step the overview calls to, in the order of what the book needs first. */
export type OutlineNext =
  | { kind: "writing"; step?: string; href: string }
  | { kind: "describe"; href: string }
  | { kind: "draft"; href: string }
  | { kind: "unsaved"; count: number }
  | { kind: "decide"; count: number; first: number; href: string }
  | { kind: "approve"; count: number }
  | { kind: "done"; href: string };

/**
 * The next step of the book's plan, from what the Synopsis holds now: the autopilot at work, the idea and the first Synopsis of an empty book, what the author
 * did not save, the drafts to decide, the entries ready to approve, the idea a Synopsis still lacks, then the Scripts. The first that applies; the page does not say two things at once.
 */
export function nextStepOf(input: {
  running: boolean;
  step?: string;
  described: boolean;
  counts: OutlineCounts;
  firstDraft: number | null;
  /** The entries that can be approved now: with content, not approved as they are, nothing unsaved and no draft waiting (`designReadiness`). */
  ready: number;
  liveHref: string;
  describeHref: string;
  draftHref: string;
  decideHref: (number: number) => string;
  scriptingHref: string;
}): OutlineNext | null {
  const { counts } = input;
  if (input.running) return { kind: "writing", ...(input.step ? { step: input.step } : {}), href: input.liveHref };
  if (counts.total === 0) return input.described ? { kind: "draft", href: input.draftHref } : { kind: "describe", href: input.describeHref };
  if (counts.unsaved > 0) return { kind: "unsaved", count: counts.unsaved };
  if (counts.byFilter.decision > 0 && input.firstDraft !== null) return { kind: "decide", count: counts.byFilter.decision, first: input.firstDraft, href: input.decideHref(input.firstDraft) };
  if (input.ready > 0) return { kind: "approve", count: input.ready };
  // A book with a Synopsis and no idea is not stopped by it: the idea comes once what is in hand is done.
  if (!input.described) return { kind: "describe", href: input.describeHref };
  if (counts.byFilter.consolidated > 0) return { kind: "done", href: input.scriptingHref };
  return null;
}

const NEXT_ICONS = { writing: Rocket, describe: Sparkles, draft: Sparkles, unsaved: PenLine, decide: Hourglass, approve: CheckCircle2, done: Compass } as const;

export interface OutlineOverviewProps {
  counts: OutlineCounts;
  filter: SynopsisStateFilter;
  onFilter: (filter: SynopsisStateFilter) => void;
  next: OutlineNext | null;
  busy: boolean;
  onApproveReady: () => void;
}

/**
 * The page opens on this: how many chapters there are and how many are approved, the states they are in (each a filter of the list below, with its count) and the one next
 * step. Nothing here edits an entry: it says where the plan stands and takes the author where it needs them.
 */
export function OutlineOverview({ counts, filter, onFilter, next, busy, onApproveReady }: OutlineOverviewProps) {
  const { t } = useTranslation();
  const approved = counts.byFilter.consolidated;
  const percent = counts.total ? Math.round((approved / counts.total) * 100) : 0;
  const facets = SYNOPSIS_STATE_FILTERS.filter((value) => value === "all" || counts.byFilter[value] > 0 || value === filter);
  const Icon = next ? NEXT_ICONS[next.kind] : null;
  const coarse = "[@media(pointer:coarse)]:min-h-11";
  return (
    <section aria-labelledby="outline-overview-title" data-outline-overview="" className="space-y-3 rounded-2xl border border-layer bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="outline-overview-title" className="text-base font-semibold">{t("outline.count", { count: counts.total })}</h2>
        {counts.total > 0 && <p data-outline-approved={`${approved}/${counts.total}`} className="text-sm text-muted-foreground">{t("outline.overview.approvedOf", { approved: formatCount(approved), total: formatCount(counts.total) })}</p>}
      </div>
      {counts.total > 0 && (
        <>
          <div role="progressbar" aria-label={t("outline.overview.progress")} aria-valuemin={0} aria-valuemax={counts.total} aria-valuenow={approved} className="h-1.5 w-full max-w-md overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
          </div>
          <div role="group" aria-label={t("outline.overview.show")} className="flex flex-wrap gap-1.5">
            {facets.map((value) => (
              <button
                key={value}
                type="button"
                data-outline-facet={value}
                aria-pressed={filter === value}
                onClick={() => onFilter(value)}
                className={cn("inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", coarse, filter === value ? "border-primary bg-primary text-primary-foreground" : "border-layer bg-background hover:bg-muted")}
              >
                {t(`outline.facet.${value}`)}
                <span className="tabular-nums opacity-80">{formatCount(counts.byFilter[value])}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {next && Icon && (
        <div data-outline-next={next.kind} className="flex flex-col gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:flex-row sm:items-center">
          <Icon className="hidden h-5 w-5 shrink-0 text-primary sm:block" aria-hidden="true" />
          <p className="min-w-0 flex-1 text-sm">
            {next.kind === "writing" ? t("outline.overview.next.writing", { step: next.step || t("outline.workflow.writingFallback") })
              : next.kind === "unsaved" || next.kind === "decide" || next.kind === "approve" ? t(`outline.overview.next.${next.kind}`, { count: next.count })
                : t(`outline.overview.next.${next.kind}`)}
          </p>
          {"href" in next ? (
            <Button asChild size="sm" variant="outline" className={cn("shrink-0", coarse)}>
              <Link to={next.href} data-planning-call={next.kind}>
                {next.kind === "writing" ? t("outline.workflow.followWriting")
                  : next.kind === "describe" ? t("outline.workflow.describe")
                    : next.kind === "draft" ? t("outline.workflow.draft")
                      : next.kind === "decide" ? t("environments.consolidation.openDrafts", { number: next.first })
                        : t("outline.overview.openScripting")}
              </Link>
            </Button>
          ) : next.kind === "unsaved" ? null : (
            <Button size="sm" className={cn("shrink-0", coarse)} onClick={onApproveReady} disabled={busy} data-outline-approve-ready="">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t("environments.approval.approve", { count: next.count })}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
