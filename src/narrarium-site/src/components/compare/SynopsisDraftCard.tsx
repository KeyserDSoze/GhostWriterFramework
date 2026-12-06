import { redoTargetOf } from "@/editorial/redoLoop";
import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { AlertTriangle, Archive, CheckCircle2, Clapperboard, Clock, GitCompare, GitMerge, HelpCircle, History, Loader2, PenLine, RefreshCw, ShieldCheck, XCircle, type LucideIcon } from "lucide-react";
import { decisionConflictText, type PendingVersionOperation, type VersionComparisonRecord } from "narrarium-engine";
import "@/i18n/compare";
import "@/i18n/versionActions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FileDiff } from "@/components/diff/DiffView";
import { DirectorRecommendation, type DirectorAskedBy, type DirectorPanelState } from "@/components/compare/DirectorRecommendation";
import { SynopsisCombineEditor } from "@/components/compare/SynopsisCombineEditor";
import { VersionActionBar, type VersionActionId, type VersionMergeAsk, type VersionMergeOption } from "@/components/compare/VersionActionBar";
import { VersionPendingOperations, VersionProvenancePanel, VersionReadersPanel } from "@/components/compare/VersionInsights";
import { SideBySide, VersionBody, useDesignLabel, useOriginLine, useOriginWords, useValueText } from "@/components/compare/VersionColumns";
import { formatDateTime } from "@/autopilot/format";
import { FAILED_OUTCOMES, type CardOutcome } from "@/compare/synopsisActions";
import {
  activeVersion,
  againReason,
  disabledReason,
  draftVersion,
  offersAgain,
  unvalidatedMerge,
  versionDifferences,
  type CardAction,
  type CombinedVersion,
  type DisabledReason,
  type FieldDifference,
  type ShownState,
  type SynopsisDraftItem,
} from "@/compare/synopsisCompareModel";

export type { CardOutcome };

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
  /** Who asked the Director what the card shows: this browser, or a resolution of the proposals (default: this browser). */
  directorAskedBy?: DirectorAskedBy;
  /** Why the Director's choice cannot be applied yet (a resolution of the proposals still at work), when it cannot. */
  directorHold?: string | null;
  versionsHref: string;
  onKeep: () => void;
  onUse: (approved: boolean) => void;
  onDirector: () => void;
  onApplyDirector: (approved: boolean) => void;
  onCloseDirector: () => void;
  /** The Director left the choice to the author: make a creative merge of the two, or inspect the next draft. */
  onDecideDirectorAnyway?: () => void;
  onDirectorGoNext?: () => void;
  onCombine: (version: CombinedVersion) => Promise<boolean>;
  onAgain: () => void;
  onReload: () => void;
  /** «Merge with a prompt», «Regenerate with a prompt», «Ask the readers» (the universal comparison). */
  onMerge: (ask: VersionMergeAsk) => void;
  onRegenerate: (prompt: string) => void;
  onReaders: () => void;
  /** «Redo the loop»: one more round of the loop that made this draft, to get another draft of the entry. */
  onRedo: () => void;
  /** The versions this draft can be merged with (A): the current entry and the other drafts of the chapter. */
  mergeWith: readonly VersionMergeOption[];
  /** The action of the universal comparison being carried out on this draft, and what it is doing now. */
  versionBusy: VersionActionId | null;
  progress: string | null;
  /** What the readers said of the current entry (A) and this draft (B), the latest comparison. */
  readers: VersionComparisonRecord | null;
  /** The operations about this draft that stopped half-way (a merge, a regeneration, a reading), with «Continue». */
  pending: readonly PendingVersionOperation[];
  /** The one being continued now. */
  continuing: string | null;
  onContinue: (operation: PendingVersionOperation) => void;
}

const ATTENTION = "border-amber-700/50 text-amber-900 dark:border-amber-300/60 dark:text-amber-200";
const SETTLED = "border-layer text-foreground";
const MUTED = "border-layer text-muted-foreground";

export const STATE: Record<ShownState, { icon: LucideIcon; tone: string; key: string }> = {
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
  previous_version: { icon: History, tone: MUTED, key: "compare.state.previous_version" },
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
  inputs: "compare.disabled.inputs",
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
  set_aside: "compare.history.action.set_aside",
};

const CARD_ACTIONS: readonly CardAction[] = ["keep", "use", "director", "combine"];
const NO_TEXT: ReadonlySet<string> = new Set(["delete", "move"]);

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

/** What an outcome says, in the words of the panel (the card's and the popup's). */
export function cardOutcomeText(outcome: CardOutcome, t: TFunction): string {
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
    case "merged":
      return t("versionActions.outcome.merged");
    case "mergeStale":
      return t("versionActions.outcome.mergeStale");
    case "mergedIncomplete":
      return t("versionActions.outcome.mergedIncomplete", { problems: outcome.problems });
    case "needsAuthor":
      return t("versionActions.outcome.needsAuthor", { reasons: outcome.reasons });
    case "mergeFailed":
      return t("versionActions.outcome.mergeFailed", { message: outcome.message });
    case "regenerated":
      return t("versionActions.outcome.regenerated");
    case "regenerateFailed":
      return t("versionActions.outcome.regenerateFailed", { message: outcome.message });
    case "readers":
      return t("versionActions.outcome.readers");
    case "readersFailed":
      return t("versionActions.outcome.readersFailed", { message: outcome.message });
    case "readersStale":
      return t("versionActions.outcome.readersStale");
    default:
      return t("compare.outcome.failed", { message: outcome.message });
  }
}

/** Where a draft stands, in words with an icon (the card's badge and the popup's). */
export function DraftStateBadge({ shown, attribute = "data-draft-badge" }: { shown: ShownState; attribute?: string }) {
  const { t } = useTranslation();
  const state = STATE[shown];
  const Icon = state.icon;
  return (
    <Badge variant="outline" {...{ [attribute]: shown }} className={`gap-1 ${state.tone}`}>
      <Icon className={`h-3.5 w-3.5 shrink-0 ${shown === "generating" ? "motion-safe:animate-spin" : ""}`} aria-hidden="true" />
      {t(state.key)}
    </Badge>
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
  const originLine = useOriginLine();
  const [showDiff, setShowDiff] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [combining, setCombining] = useState(false);
  const [confirming, setConfirming] = useState<"use" | "director" | "merge" | null>(null);
  const confirmRef = useRef<HTMLParagraphElement | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);

  const { candidate } = item;
  const reasons = Object.fromEntries(CARD_ACTIONS.map((action) => [action, disabledReason(item, action, decisionsReadable)])) as Record<CardAction, DisabledReason | null>;
  const again = offersAgain(item) ? againReason(item) : null;
  const shownReasons = [...new Set([...Object.values(reasons), again].filter((reason): reason is DisabledReason => reason !== null))];
  const lockText = item.locks.map((conflict) => decisionConflictText(conflict, i18n.language)).join(" ");
  const needsConfirm = candidate.op === "delete" || candidate.op === "move";
  // A merge the Director did not validate is used only after the author says so, once more.
  const unvalidated = unvalidatedMerge(item);
  const number = candidate.target.number ?? 0;
  const meta = [
    originLine(candidate.origin),
    candidate.run ? t("compare.meta.run", { run: candidate.run }) : null,
    candidate.round ? t("compare.meta.round", { round: candidate.round }) : null,
    t("compare.meta.created", { date: formatDateTime(candidate.created_at) }),
  ].filter(Boolean).join(" · ");
  const opBadge = candidate.op === "create" ? t("compare.op.create") : candidate.op === "delete" ? t("compare.op.delete") : candidate.op === "move" ? t("compare.op.move", { to: candidate.to ?? 0 }) : null;
  const directorChoice = director?.status === "ready" ? director.choice.choice : null;
  // A draft gone stale is never applied, nor kept; a locked chapter only keeps its entry.
  const directorBlocked = item.state === "stale" ? t("compare.disabled.stale") : directorChoice === "draft" && item.locks.length ? t("compare.disabled.locked", { decisions: lockText }) : props.directorHold ?? null;

  const outcomeText = outcome ? cardOutcomeText(outcome, t) : "";
  const failure = outcome !== null && FAILED_OUTCOMES.has(outcome.kind);

  const use = () => {
    if (needsConfirm) setConfirming("use");
    else if (unvalidated) setConfirming("merge");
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
    else if (what === "merge") props.onUse(false);
    else props.onUse(true);
  };
  // What the universal comparison's actions may do with this draft (keep, use and the Director say why they are off below, with the card's own words).
  const noText = NO_TEXT.has(candidate.op);
  const settled = item.state === "applied" || item.state === "discarded" || candidate.status === "superseded";
  const versionActions = {
    keep: { disabled: reasons.keep !== null },
    use: { disabled: reasons.use !== null },
    director: { disabled: reasons.director !== null || director?.status === "asking" },
    readers: { disabled: noText ? t("versionActions.disabled.noText") : settled || !item.active || reasons.director === "identical" },
    regenerate: { disabled: noText ? t("versionActions.disabled.noText") : settled },
    merge: { disabled: noText ? t("versionActions.disabled.noText") : settled || props.mergeWith.length === 0 },
    // Any draft can be redone but one with no text to make again or no entry to make it on (the new draft is made on the entry as it is now, whatever became of this one).
    redo: { disabled: noText ? t("versionActions.disabled.noText") : redoTargetOf(candidate) ? false : t("versionActions.disabled.redoNoEntry") },
  };

  const others = [...siblings].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at));
  return (
    <li id={`draft-${encodeURIComponent(candidate.id)}`} tabIndex={-1} data-draft-candidate={candidate.id} data-draft-state={item.state} data-draft-shown={item.shown} data-draft-origin={candidate.origin} aria-label={t("compare.card.label", { what: label, date: formatDateTime(candidate.created_at) })} className="min-w-0 scroll-mt-24 space-y-3 rounded-xl border border-layer bg-background/60 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex items-start gap-1">
        <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
          <input
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={selected}
            disabled={busy}
            aria-label={t("compare.actions.select", { what: label })}
            onChange={(event) => onSelect(event.target.checked)}
          />
        </label>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <DraftStateBadge shown={item.shown} />
            {opBadge && <Badge variant="outline" data-draft-op={candidate.op}>{opBadge}</Badge>}
          </div>
          <p data-draft-meta="" className="break-words text-xs text-muted-foreground">{meta}</p>
          {candidate.note && <p data-draft-note="" className="break-words text-sm"><span className="font-medium">{t(candidate.origin === "previous" ? "compare.meta.previousNote" : "compare.meta.note")}</span> {candidate.note}</p>}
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
          label: t(candidate.origin === "previous" ? "compare.version.previous" : "compare.version.draft"),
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

      {item.provenance && <VersionProvenancePanel provenance={item.provenance} changed={item.inputsChanged} />}

      <VersionActionBar
        label={t("compare.actions.label", { what: label })}
        level="design"
        actionAttribute="data-draft-action"
        labels={{ keep: t("compare.actions.keep"), use: t("compare.actions.use"), director: t("compare.actions.director") }}
        actions={versionActions}
        busy={props.versionBusy}
        disabled={busy}
        mergeWith={props.mergeWith}
        brainstormer
        onKeep={props.onKeep}
        onUse={use}
        onDirector={props.onDirector}
        onReaders={props.onReaders}
        onRegenerate={props.onRegenerate}
        onMerge={props.onMerge}
        onRedo={props.onRedo}
      >
        <Button type="button" size="sm" variant="outline" data-draft-action="combine" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" aria-expanded={combining} disabled={busy || reasons.combine !== null} onClick={() => setCombining((open) => !open)}>
          <PenLine aria-hidden="true" />{t("compare.actions.combine")}
        </Button>
        <Button type="button" size="sm" variant="ghost" data-draft-action="diff" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" aria-expanded={showDiff} onClick={() => setShowDiff((open) => !open)}>
          <GitCompare aria-hidden="true" />{t(showDiff ? "compare.actions.hideDiff" : "compare.actions.diff")}
        </Button>
        <Button type="button" size="sm" variant="ghost" data-draft-action="history" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" aria-expanded={showHistory} onClick={() => setShowHistory((open) => !open)}>
          <History aria-hidden="true" />{t(showHistory ? "compare.actions.hideHistory" : "compare.actions.history")}
        </Button>
        {offersAgain(item) && (
          <Button type="button" size="sm" data-draft-action="again" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto [@media(pointer:coarse)]:min-h-11" disabled={busy || again !== null} onClick={props.onAgain}>
            <RefreshCw aria-hidden="true" />{t("compare.actions.again")}
          </Button>
        )}
      </VersionActionBar>
      {props.progress && <p role="status" data-version-progress="" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />{props.progress}</p>}
      {shownReasons.map((reason) => (
        <p key={reason} data-draft-reason={reason} className="break-words text-xs text-muted-foreground">
          {reason === "locked" ? t(REASON.locked, { decisions: lockText }) : t(REASON[reason])}
        </p>
      ))}
      {props.readers && <VersionReadersPanel record={props.readers} />}
      <VersionPendingOperations operations={props.pending} busy={busy} working={props.continuing} onContinue={props.onContinue} />

      {confirming && (
        <div data-draft-confirm={confirming === "merge" ? "merge" : candidate.op} role="group" aria-labelledby={`${id}-confirm`} className="space-y-2 rounded-lg border border-destructive/40 p-3">
          <p id={`${id}-confirm`} ref={confirmRef} tabIndex={-1} className="rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {confirming === "merge" ? t("versionActions.confirm.invalidMerge") : candidate.op === "delete" ? t("compare.confirm.delete", { number }) : t("compare.confirm.move", { number, to: candidate.to ?? 0 })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="destructive" data-draft-confirm-button="" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" disabled={busy} onClick={confirm}>
              {confirming === "merge" ? t("versionActions.confirm.button") : t(candidate.op === "delete" ? "compare.confirm.deleteButton" : "compare.confirm.moveButton")}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={() => setConfirming(null)}>{t("compare.confirm.cancel")}</Button>
          </div>
        </div>
      )}

      {director && (
        <DirectorRecommendation
          state={director}
          applying={working}
          blocked={directorBlocked}
          askedBy={props.directorAskedBy ?? "browser"}
          onApply={applyDirector}
          onRetry={props.onDirector}
          onClose={props.onCloseDirector}
          onDecideAnyway={props.onDecideDirectorAnyway}
          onGoNext={props.onDirectorGoNext}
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
          <Link to={versionsHref} className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline [@media(pointer:fine)]:min-h-9">{t("compare.history.versions")}</Link>
        </div>
      )}

      {working && !director && (
        <p role="status" data-draft-working="" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />{t("compare.actions.working")}</p>
      )}
      {outcome && (
        <div className="space-y-1">
          <p ref={outcomeRef} tabIndex={-1} role="status" data-draft-outcome={outcome.kind} className={`break-words rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${failure ? "text-destructive" : ""}`}>{outcomeText}</p>
          {(outcome.kind === "conflict" || outcome.kind === "stale") && (
            <Button type="button" size="sm" variant="outline" className="h-auto min-h-11 whitespace-normal text-left [@media(pointer:fine)]:min-h-9" onClick={props.onReload}>
              <RefreshCw aria-hidden="true" />{t("compare.reload")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
