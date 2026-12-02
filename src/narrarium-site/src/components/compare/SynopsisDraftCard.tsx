import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Archive, Check, CheckCircle2, Clapperboard, Clock, GitCompare, GitMerge, HelpCircle, History, Loader2, PenLine, RefreshCw, ShieldCheck, Undo2, XCircle, type LucideIcon } from "lucide-react";
import { decisionConflictText } from "narrarium-engine";
import "@/i18n/compare";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FileDiff } from "@/components/diff/DiffView";
import { DirectorRecommendation, type DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import { SynopsisCombineEditor } from "@/components/compare/SynopsisCombineEditor";
import { SideBySide, VersionBody, useDesignLabel, useOriginWords, useValueText } from "@/components/compare/VersionColumns";
import { formatDateTime } from "@/autopilot/format";
import {
  activeVersion,
  againReason,
  disabledReason,
  draftVersion,
  versionDifferences,
  type CardAction,
  type CombinedVersion,
  type DisabledReason,
  type FieldDifference,
  type ShownState,
  type SynopsisDraftItem,
} from "@/compare/synopsisCompareModel";

/** What the last action on a draft did, said once on its card. */
export type CardOutcome =
  | { kind: "kept" | "directorKept" | "combined" | "again" | "conflict" | "stale" }
  | { kind: "used" | "directorUsed"; warnings: string[] }
  | { kind: "locked"; reasons: string }
  | { kind: "failed"; message: string };

export interface SynopsisDraftCardProps {
  item: SynopsisDraftItem;
  /** The other drafts of the same chapter, for its history. */
  siblings: readonly SynopsisDraftItem[];
  /** «Chapter 3 · The vault», or the description of the book. */
  label: string;
  decisionsReadable: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  /** Something is being written (this draft or another one): every action waits. */
  busy: boolean;
  /** This draft's action is being written. */
  working: boolean;
  outcome: CardOutcome | null;
  director: DirectorPanelState | null;
  versionsHref: string;
  onKeep: () => void;
  onUse: (approved: boolean) => void;
  onDirector: () => void;
  onApplyDirector: (approved: boolean) => void;
  onCloseDirector: () => void;
  onCombine: (version: CombinedVersion) => Promise<boolean>;
  onAgain: () => void;
  onReload: () => void;
}

const ATTENTION = "border-amber-700/50 text-amber-900 dark:border-amber-300/60 dark:text-amber-200";
const SETTLED = "border-layer text-foreground";
const MUTED = "border-layer text-muted-foreground";

const STATE: Record<ShownState, { icon: LucideIcon; tone: string; key: string }> = {
  generating: { icon: Loader2, tone: MUTED, key: "compare.state.generating" },
  draft_ready: { icon: Clock, tone: ATTENTION, key: "compare.state.draft_ready" },
  to_choose: { icon: HelpCircle, tone: ATTENTION, key: "compare.state.to_choose" },
  merge_proposed: { icon: GitMerge, tone: ATTENTION, key: "compare.state.merge_proposed" },
  current_confirmed: { icon: ShieldCheck, tone: SETTLED, key: "compare.state.current_confirmed" },
  draft_adopted: { icon: CheckCircle2, tone: SETTLED, key: "compare.state.draft_adopted" },
  director_choice: { icon: Clapperboard, tone: SETTLED, key: "compare.state.director_choice" },
  stale: { icon: AlertTriangle, tone: ATTENTION, key: "compare.state.stale" },
  error: { icon: XCircle, tone: "border-destructive/50 text-destructive", key: "compare.state.error" },
  superseded: { icon: Archive, tone: MUTED, key: "compare.state.superseded" },
};

const REASON: Record<DisabledReason, string> = {
  stale: "compare.disabled.stale",
  applied: "compare.disabled.applied",
  kept: "compare.disabled.kept",
  identical: "compare.disabled.identical",
  discarded: "compare.disabled.discarded",
  locked: "compare.disabled.locked",
  decisions: "compare.disabled.decisions",
  combineOp: "compare.disabled.combineOp",
  gone: "compare.disabled.gone",
};

const STATUS: Record<string, string> = {
  proposed: "compare.status.proposed",
  kept_current: "compare.status.kept_current",
  adopted: "compare.status.adopted",
  discarded: "compare.status.discarded",
  superseded: "compare.status.superseded",
  stale: "compare.status.stale",
  applied: "compare.status.applied",
};

const CHOICE: Record<string, string> = {
  keep_current: "compare.history.action.keep_current",
  use_draft: "compare.history.action.use_draft",
  director: "compare.history.action.director",
  merge: "compare.history.action.merge",
  restore: "compare.history.action.restore",
};

const CARD_ACTIONS: readonly CardAction[] = ["keep", "use", "director", "combine"];

function DiffPanel({ item }: { item: SynopsisDraftItem }) {
  const { t } = useTranslation();
  const designLabel = useDesignLabel();
  const valueText = useValueText();
  const differences = versionDifferences(activeVersion(item), draftVersion(item));
  const changed = differences.filter((difference) => !difference.same);
  const same = differences.filter((difference) => difference.same);
  const labelOf = (difference: FieldDifference) =>
    difference.kind === "title" ? t("compare.version.title") : difference.kind === "body" ? t("compare.version.text") : difference.kind === "ghostwriter" ? t("compare.version.ghostwriter") : designLabel(difference.key);
  return (
    <div data-draft-diff="" className="min-w-0 space-y-3 rounded-lg border border-layer p-3">
      <p className="text-sm font-semibold">{t("compare.diff.title")}</p>
      <p className="text-xs text-muted-foreground">{t("compare.diff.legend")}</p>
      {changed.length === 0 && <p className="text-sm">{t("compare.diff.same")}</p>}
      {changed.map((difference) => (
        <div key={difference.key} data-diff-field={difference.key} className="min-w-0 space-y-1">
          <p className="text-xs font-semibold">{labelOf(difference)}</p>
          <FileDiff previous={valueText(difference.before)} next={valueText(difference.after)} className="max-h-80" />
        </div>
      ))}
      {same.length > 0 && <p className="break-words text-xs text-muted-foreground">{t("compare.diff.unchanged", { fields: same.map(labelOf).join(", ") })}</p>}
    </div>
  );
}

/**
 * One draft of an entry of the Synopsis: where it stands (in words, with an icon), where it comes from and why, the active entry on the left and the draft
 * on the right, and the author's choices — each off, with the reason said, when the draft does not allow it.
 */
export function SynopsisDraftCard(props: SynopsisDraftCardProps) {
  const { item, siblings, label, decisionsReadable, selected, onSelect, busy, working, outcome, director, versionsHref } = props;
  const { t, i18n } = useTranslation();
  const id = useId();
  const origin = useOriginWords();
  const [showDiff, setShowDiff] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [combining, setCombining] = useState(false);
  const [confirming, setConfirming] = useState<"use" | "director" | null>(null);
  const confirmRef = useRef<HTMLParagraphElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);

  const { candidate } = item;
  const state = STATE[item.shown];
  const Icon = state.icon;
  const reasons = Object.fromEntries(CARD_ACTIONS.map((action) => [action, disabledReason(item, action, decisionsReadable)])) as Record<CardAction, DisabledReason | null>;
  const again = item.state === "stale" ? againReason(item) : null;
  const shownReasons = [...new Set([...Object.values(reasons), again].filter((reason): reason is DisabledReason => reason !== null))];
  const lockText = item.locks.map((conflict) => decisionConflictText(conflict, i18n.language)).join(" ");
  const needsConfirm = candidate.op === "delete" || candidate.op === "move";
  const number = candidate.target.number ?? 0;
  const meta = [
    t("compare.meta.origin", { origin: origin(candidate.origin) }),
    candidate.run ? t("compare.meta.run", { run: candidate.run }) : null,
    candidate.round ? t("compare.meta.round", { round: candidate.round }) : null,
    t("compare.meta.created", { date: formatDateTime(candidate.created_at) }),
  ].filter(Boolean).join(" · ");
  const opBadge = candidate.op === "create" ? t("compare.op.create") : candidate.op === "delete" ? t("compare.op.delete") : candidate.op === "move" ? t("compare.op.move", { to: candidate.to ?? 0 }) : null;
  const directorChoice = director?.status === "ready" ? director.choice.choice : null;
  // A draft gone stale is never applied, nor kept; a locked chapter only keeps its entry.
  const directorBlocked = item.state === "stale" ? t("compare.disabled.stale") : directorChoice === "draft" && item.locks.length ? t("compare.disabled.locked", { decisions: lockText }) : null;

  const outcomeText = (() => {
    if (!outcome) return "";
    switch (outcome.kind) {
      case "kept":
        return t("compare.outcome.kept");
      case "directorKept":
        return t("compare.outcome.directorKept");
      case "used":
        return [t("compare.outcome.used"), ...outcome.warnings].join(" ");
      case "directorUsed":
        return [t("compare.outcome.directorUsed"), ...outcome.warnings].join(" ");
      case "combined":
        return t("compare.outcome.combined");
      case "again":
        return t("compare.outcome.again");
      case "conflict":
        return t("compare.outcome.conflict");
      case "stale":
        return t("compare.outcome.stale");
      case "locked":
        return t("compare.outcome.locked", { reasons: outcome.reasons });
      default:
        return t("compare.outcome.failed", { message: outcome.message });
    }
  })();
  const failure = outcome && (outcome.kind === "conflict" || outcome.kind === "stale" || outcome.kind === "locked" || outcome.kind === "failed");

  const use = () => {
    if (needsConfirm) setConfirming("use");
    else props.onUse(false);
  };
  const applyDirector = () => {
    const ready = director?.status === "ready" ? director.choice : null;
    if (ready?.choice === "draft" && needsConfirm) setConfirming("director");
    else props.onApplyDirector(false);
  };
  const confirm = () => {
    const what = confirming;
    setConfirming(null);
    if (what === "director") props.onApplyDirector(true);
    else props.onUse(true);
  };

  const others = [...siblings].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at));
  return (
    <li data-draft-candidate={candidate.id} data-draft-state={item.state} data-draft-shown={item.shown} aria-label={t("compare.card.label", { what: label, date: formatDateTime(candidate.created_at) })} className="min-w-0 space-y-3 rounded-xl border border-layer bg-background/60 p-3">
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 h-4 w-4 shrink-0 accent-primary"
          checked={selected}
          disabled={busy}
          aria-label={t("compare.actions.select", { what: label })}
          onChange={(event) => onSelect(event.target.checked)}
        />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline" data-draft-badge={item.shown} className={`gap-1 ${state.tone}`}>
              <Icon className={`h-3.5 w-3.5 shrink-0 ${item.shown === "generating" ? "animate-spin" : ""}`} aria-hidden="true" />
              {t(state.key)}
            </Badge>
            {opBadge && <Badge variant="outline" data-draft-op={candidate.op}>{opBadge}</Badge>}
          </p>
          <p data-draft-meta="" className="break-words text-xs text-muted-foreground">{meta}</p>
          {candidate.note && <p data-draft-note="" className="break-words text-sm"><span className="font-medium">{t("compare.meta.note")}</span> {candidate.note}</p>}
          {candidate.choice && (
            <p data-draft-choice={candidate.choice.action} className="break-words text-xs text-muted-foreground">
              {t("compare.history.choice", { action: t(CHOICE[candidate.choice.action] ?? "compare.history.action.keep_current"), who: t(candidate.choice.by === "director" ? "compare.history.who.director" : "compare.history.who.author"), date: formatDateTime(candidate.choice.at) })}
              {candidate.choice.rationale ? ` — ${candidate.choice.rationale}` : ""}
            </p>
          )}
        </div>
      </div>

      <SideBySide
        kind="draft"
        left={{ version: "active", label: t("compare.version.active"), children: <VersionBody version={activeVersion(item)} empty={t("compare.version.noEntry")} /> }}
        right={{
          version: "draft",
          label: t("compare.version.draft"),
          children: candidate.op === "delete"
            ? <p className="text-sm font-medium">{t("compare.version.deletes")}</p>
            : (
              <>
                {candidate.op === "move" && <p className="text-sm font-medium">{t("compare.version.moves", { to: candidate.to ?? 0 })}</p>}
                <VersionBody version={draftVersion(item)} empty={t("compare.version.emptyText")} />
              </>
            ),
        }}
      />

      <div role="group" aria-label={t("compare.actions.label", { what: label })} className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" data-draft-action="keep" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy || reasons.keep !== null} onClick={props.onKeep}>
          <Undo2 aria-hidden="true" />{t("compare.actions.keep")}
        </Button>
        <Button type="button" size="sm" data-draft-action="use" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy || reasons.use !== null} onClick={use}>
          <Check aria-hidden="true" />{t("compare.actions.use")}
        </Button>
        <Button type="button" size="sm" variant="outline" data-draft-action="director" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy || reasons.director !== null || director?.status === "asking"} onClick={props.onDirector}>
          <Clapperboard aria-hidden="true" />{t("compare.actions.director")}
        </Button>
        <Button type="button" size="sm" variant="outline" data-draft-action="combine" className="h-auto min-h-9 whitespace-normal text-left" aria-expanded={combining} disabled={busy || reasons.combine !== null} onClick={() => setCombining((open) => !open)}>
          <PenLine aria-hidden="true" />{t("compare.actions.combine")}
        </Button>
        <Button type="button" size="sm" variant="ghost" data-draft-action="diff" className="h-auto min-h-9 whitespace-normal text-left" aria-expanded={showDiff} onClick={() => setShowDiff((open) => !open)}>
          <GitCompare aria-hidden="true" />{t(showDiff ? "compare.actions.hideDiff" : "compare.actions.diff")}
        </Button>
        <Button type="button" size="sm" variant="ghost" data-draft-action="history" className="h-auto min-h-9 whitespace-normal text-left" aria-expanded={showHistory} onClick={() => setShowHistory((open) => !open)}>
          <History aria-hidden="true" />{t(showHistory ? "compare.actions.hideHistory" : "compare.actions.history")}
        </Button>
        {item.state === "stale" && (
          <Button type="button" size="sm" data-draft-action="again" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy || again !== null} onClick={props.onAgain}>
            <RefreshCw aria-hidden="true" />{t("compare.actions.again")}
          </Button>
        )}
      </div>
      {shownReasons.map((reason) => (
        <p key={reason} data-draft-reason={reason} className="break-words text-xs text-muted-foreground">
          {reason === "locked" ? t(REASON.locked, { decisions: lockText }) : t(REASON[reason])}
        </p>
      ))}

      {confirming && (
        <div data-draft-confirm={candidate.op} role="group" aria-labelledby={`${id}-confirm`} className="space-y-2 rounded-lg border border-destructive/40 p-3">
          <p id={`${id}-confirm`} ref={confirmRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {candidate.op === "delete" ? t("compare.confirm.delete", { number }) : t("compare.confirm.move", { number, to: candidate.to ?? 0 })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="destructive" className="h-auto min-h-9 whitespace-normal text-left" disabled={busy} onClick={confirm}>
              {t(candidate.op === "delete" ? "compare.confirm.deleteButton" : "compare.confirm.moveButton")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal text-left" onClick={() => setConfirming(null)}>{t("compare.confirm.cancel")}</Button>
          </div>
        </div>
      )}

      {director && (
        <DirectorRecommendation
          state={director}
          applying={working}
          blocked={directorBlocked}
          onApply={applyDirector}
          onRetry={props.onDirector}
          onClose={props.onCloseDirector}
        />
      )}

      {combining && (
        <SynopsisCombineEditor
          item={item}
          busy={busy}
          onCancel={() => setCombining(false)}
          onSave={(version) => {
            void props.onCombine(version).then((saved) => {
              if (saved) setCombining(false);
            });
          }}
        />
      )}

      {showDiff && <DiffPanel item={item} />}

      {showHistory && (
        <div data-draft-history="" className="min-w-0 space-y-2 rounded-lg border border-layer p-3">
          <p className="text-sm font-semibold">{t("compare.history.title")}</p>
          {candidate.history.length > 0 && (
            <ul className="space-y-0.5 text-xs text-muted-foreground" data-history-events="">
              {candidate.history.map((event, index) => (
                <li key={`${index}-${event.at}`} className="break-words">
                  {t("compare.history.event", { date: formatDateTime(event.at), from: t(STATUS[event.from] ?? "compare.status.proposed"), to: t(STATUS[event.to] ?? "compare.status.proposed"), who: event.by === "director" ? t("compare.history.who.director") : event.by === "author" ? t("compare.history.who.author") : event.by })}
                </li>
              ))}
            </ul>
          )}
          {others.length ? (
            <ol className="space-y-1.5">
              {others.map((other) => (
                <li key={other.candidate.id} data-history-candidate={other.candidate.id} className="break-words text-sm">
                  <span className="font-medium">{formatDateTime(other.candidate.created_at)}</span>
                  {" · "}{origin(other.candidate.origin)}
                  {other.candidate.run ? ` · ${t("compare.meta.run", { run: other.candidate.run })}` : ""}
                  {" · "}{t(STATE[other.shown].key)}
                  {other.candidate.choice ? ` — ${t("compare.history.choice", { action: t(CHOICE[other.candidate.choice.action] ?? "compare.history.action.keep_current"), who: t(other.candidate.choice.by === "director" ? "compare.history.who.director" : "compare.history.who.author"), date: formatDateTime(other.candidate.choice.at) })}` : ""}
                  {other.candidate.choice?.rationale ? `: ${other.candidate.choice.rationale}` : ""}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">{t("compare.history.none")}</p>
          )}
          <Link to={versionsHref} className="inline-flex min-h-9 items-center text-sm font-medium text-primary underline-offset-4 hover:underline">{t("compare.history.versions")}</Link>
        </div>
      )}

      {working && !director && (
        <p role="status" data-draft-working="" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{t("compare.actions.working")}</p>
      )}
      {outcome && (
        <div className="space-y-1">
          <p ref={outcomeRef} tabIndex={-1} role="status" data-draft-outcome={outcome.kind} className={`break-words rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${failure ? "text-destructive" : ""}`}>{outcomeText}</p>
          {(outcome.kind === "conflict" || outcome.kind === "stale") && (
            <Button type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-left" onClick={props.onReload}>
              <RefreshCw aria-hidden="true" />{t("compare.reload")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
