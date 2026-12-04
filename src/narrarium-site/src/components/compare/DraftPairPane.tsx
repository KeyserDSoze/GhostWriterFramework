import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, Loader2, Undo2 } from "lucide-react";
import "@/i18n/compare";
import { Button } from "@/components/ui/button";
import { DraftStateBadge } from "@/components/compare/SynopsisDraftCard";
import { VersionProvenancePanel } from "@/components/compare/VersionInsights";
import { VersionBody, useOriginLine, useOriginWords } from "@/components/compare/VersionColumns";
import { formatDateTime } from "@/autopilot/format";
import { pairRefKey, type PairBlock, type PairDecision, type PairRef, type PairSide } from "@/compare/draftPair";

const CHOICE_ACTION: Record<string, string> = {
  keep_current: "compare.history.action.keep_current",
  use_draft: "compare.history.action.use_draft",
  director: "compare.history.action.director",
  merge: "compare.history.action.merge",
  restore: "compare.history.action.restore",
  set_aside: "compare.history.action.set_aside",
};

const BLOCK_KEY: Record<PairBlock, string> = {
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
  otherChosen: "compare.pair.block.otherChosen",
  alreadyAside: "compare.pair.block.alreadyAside",
  mergeState: "compare.pair.block.mergeState",
  sameText: "compare.pair.block.sameText",
};

/** Why a decision is off, in words (a lock says which decision covers the entry). */
export function pairBlockText(t: TFunction, reason: PairBlock, lockText: string): string {
  return t(BLOCK_KEY[reason], { decisions: lockText });
}

/** A version of the pair in a few words, for its list: who made it, when and where it stands. */
export function usePairOptionLabel(): (side: PairSide) => string {
  const { t } = useTranslation();
  const origin = useOriginWords();
  return (side) => {
    if (!side.item) return t("compare.pair.pane.current");
    const { candidate } = side.item;
    return t("compare.pair.pane.option", { origin: origin(candidate.origin), date: formatDateTime(candidate.created_at), state: t(`compare.state.${side.item.shown}`) });
  };
}

export interface PairPaneProps {
  side: "a" | "b";
  value: PairRef;
  /** What the list offers: each version of the chapter that can be shown here, said in a few words. */
  options: ReadonlyArray<{ ref: PairRef; label: string }>;
  onSelect: (ref: PairRef) => void;
  version: PairSide | null;
  /** The decisions this version can be the object of; `null`: not offered here. */
  keep: PairDecision | null;
  use: PairDecision | null;
  lockText: string;
  /** Something is being written: every action waits. */
  busy: boolean;
  working: "keep" | "use" | null;
  onKeep: () => void;
  onUse: () => void;
}

/** One of the two versions of the popup: its list, who made it and where it stands, what it says, and the choices that are about it. */
export function DraftPairPane({ side, value, options, onSelect, version, keep, use, lockText, busy, working, onKeep, onUse }: PairPaneProps) {
  const { t } = useTranslation();
  const originLine = useOriginLine();
  const id = useId();
  const heading = t(side === "a" ? "compare.pair.pane.a" : "compare.pair.pane.b");
  const item = version?.item ?? null;
  const candidate = item?.candidate ?? null;
  const meta = candidate
    ? [
        originLine(candidate.origin),
        candidate.run ? t("compare.meta.run", { run: candidate.run }) : null,
        candidate.round ? t("compare.meta.round", { round: candidate.round }) : null,
        t("compare.meta.created", { date: formatDateTime(candidate.created_at) }),
      ].filter(Boolean).join(" · ")
    : "";
  const reasons = [...new Set([keep?.reason, use?.reason].filter((reason): reason is PairBlock => Boolean(reason)))];
  const accent = side === "a" ? "border-muted-foreground/40 bg-muted/40" : "border-primary/60 bg-primary/5";

  return (
    <section role="group" aria-labelledby={`${id}-title`} data-pair-pane={side} data-pair-ref={pairRefKey(value)} className={`min-w-0 space-y-3 rounded-lg border-l-4 p-3 ${accent}`}>
      <h3 id={`${id}-title`} className={`text-xs font-semibold uppercase tracking-wide ${side === "a" ? "text-muted-foreground" : "text-primary"}`}>{heading}</h3>
      <div className="space-y-1">
        <label htmlFor={`${id}-select`} className="text-xs font-medium">{t("compare.pair.pane.select", { side: heading })}</label>
        <select
          id={`${id}-select`}
          data-pair-select={side}
          value={pairRefKey(value)}
          disabled={busy}
          onChange={(event) => {
            const chosen = options.find((option) => pairRefKey(option.ref) === event.target.value);
            if (chosen) onSelect(chosen.ref);
          }}
          className="flex min-h-11 w-full rounded-md border border-field bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 sm:min-h-10"
        >
          {options.map((option) => <option key={pairRefKey(option.ref)} value={pairRefKey(option.ref)}>{option.label}</option>)}
        </select>
      </div>
      {!version && <p data-pair-gone="" className="text-sm italic text-muted-foreground">{t("compare.pair.pane.gone")}</p>}
      {version && !item && <p className="text-xs text-muted-foreground">{t("compare.pair.pane.currentNote")}</p>}
      {item && candidate && (
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-1.5"><DraftStateBadge shown={item.shown} attribute="data-pair-badge" /></p>
          <p data-pair-meta="" className="break-words text-xs text-muted-foreground">{meta}</p>
          {candidate.note && <p className="break-words text-sm"><span className="font-medium">{t(candidate.origin === "previous" ? "compare.meta.previousNote" : "compare.meta.note")}</span> {candidate.note}</p>}
          {candidate.choice && (
            <p data-pair-choice={candidate.choice.action} className="break-words text-xs text-muted-foreground">
              {t("compare.history.choice", { action: t(CHOICE_ACTION[candidate.choice.action] ?? "compare.history.action.keep_current"), who: t(candidate.choice.by === "director" ? "compare.history.who.director" : "compare.history.who.author"), date: formatDateTime(candidate.choice.at) })}
              {candidate.choice.rationale ? ` — ${candidate.choice.rationale}` : ""}
            </p>
          )}
        </div>
      )}
      {version && <VersionBody version={version.version} empty={t("compare.version.emptyText")} />}
      {item?.provenance && <VersionProvenancePanel provenance={item.provenance} changed={item.inputsChanged} />}
      {(keep || use) && (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {keep && (
              <Button type="button" size="sm" variant="outline" data-pair-action={`keep-${side}`} className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy || !keep.allowed} aria-describedby={keep.reason ? `${id}-reasons` : undefined} onClick={onKeep}>
                {working === "keep" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Undo2 aria-hidden="true" />}{t("compare.pair.decide.keep")}
              </Button>
            )}
            {use && (
              <Button type="button" size="sm" data-pair-action={`use-${side}`} className="h-auto min-h-11 w-full justify-start whitespace-normal text-left sm:min-h-9 sm:w-auto" disabled={busy || !use.allowed} aria-describedby={use.reason ? `${id}-reasons` : undefined} onClick={onUse}>
                {working === "use" ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Check aria-hidden="true" />}{t("compare.pair.decide.use")}
              </Button>
            )}
          </div>
          {reasons.length > 0 && (
            <div id={`${id}-reasons`} className="space-y-1">
              {reasons.map((reason) => <p key={reason} data-pair-reason={reason} className="break-words text-xs text-muted-foreground">{pairBlockText(t, reason, lockText)}</p>)}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
