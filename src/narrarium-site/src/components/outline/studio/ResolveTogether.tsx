import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListChecks, Loader2 } from "lucide-react";
import type { AutopilotState, OutlineChapterEntry, StartOptions } from "narrarium-engine";
import { Button } from "@/components/ui/button";
import { formatCount } from "@/autopilot/format";
import { WILDCARDS_SERVER_VERSION, roomChangeOf } from "@/autopilot/reviewPolicy";
import { useRoomEstimateText } from "@/autopilot/useRoomEstimate";
import { useMoney } from "@/costs/useMoney";
import { useSettingsStore } from "@/store/settingsStore";
import { RoomSwitchField } from "@/components/outline/studio/RoomSwitchField";
import { FinalDecisionField } from "@/components/outline/studio/FinalDecisionField";
import { DESIGN_FINAL_DECISION_SERVER_VERSION, type FindingView } from "@/outline/designReviewModel";
import { RESOLVE_ROUNDS, readResolveMoney, resolveDefaults, resolveEstimate, resolveStartOf, type ResolveSettings } from "@/outline/findingsResolveModel";
import { REWRITE_TARGETS } from "@/outline/reviewRewriteModel";

export interface ResolveTogetherProps {
  /** The findings that can be resolved together, and the ones the author selected. */
  selectable: readonly FindingView[];
  selected: readonly FindingView[];
  onSelectAll: (all: boolean) => void;
  /** Something holds the book: nothing is started. */
  disabled: boolean;
  /** Why they cannot be resolved here (a design that cannot be made again, a personal server without it), or `null`. */
  blocked: string | null;
  state: AutopilotState | null;
  entries: readonly OutlineChapterEntry[];
  /** The book runs on a personal server, and whether that server predates the room of the wildcards. */
  server: boolean;
  roomUnsupported: boolean;
  finalDecisionUnsupported: boolean;
  starting: boolean;
  onResolve: (start: StartOptions, count: number) => Promise<boolean>;
}

/**
 * «Resolve together» (#134, Phase 2): select several problems, or all of them, and confirm one design run that resolves them with the solutions that stand. Before it
 * starts the author sees what each one will use, the vote to reach and the reviews at most (the design's own unless she changes them), the room of the wildcards as the
 * review policy says it, the money cap of the book and what the run costs. A phone first: everything one above the other, the controls at least 44 pixels high there.
 */
export function ResolveTogether({ selectable, selected, onSelectAll, disabled, blocked, state, entries, server, roomUnsupported, finalDecisionUnsupported, starting, onResolve }: ResolveTogetherProps) {
  const { t } = useTranslation();
  const id = useId();
  const money = useMoney();
  const appSettings = useSettingsStore((current) => current.settings);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ResolveSettings>(() => resolveDefaults(state));
  const allRef = useRef<HTMLInputElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const count = selected.length;
  const all = count > 0 && count === selectable.length;
  useEffect(() => {
    if (allRef.current) allRef.current.indeterminate = count > 0 && !all;
  }, [count, all]);
  useEffect(() => {
    if (open) headingRef.current?.focus();
  }, [open]);
  // Nothing selected any more (the findings were decided meanwhile): the confirmation goes.
  useEffect(() => {
    if (!count && open) setOpen(false);
  }, [count, open]);

  const roomBefore = state?.options.review?.wildcards;
  const roomOn = !roomUnsupported && form.room;
  const roomText = useRoomEstimateText({ on: roomOn, voices: roomBefore?.voices ?? 4, chapters: entries.length, server });
  const moneyReading = readResolveMoney(form.money);
  const currency = state?.stats.currency || money.display;
  const spent = money.amount(state?.stats.cost ?? 0, state?.stats.currency, { zero: "amount" });
  const designTarget = state?.design?.review?.targetScore;
  const estimate = useMemo(() => (open && count && entries.length ? resolveEstimate(appSettings, state, entries, selected, form.rounds + (form.forceFinalDecision ? 1 : 0)) : null), [open, count, entries, appSettings, state, selected, form.rounds, form.forceFinalDecision]);
  const estimateText = estimate
    ? t("designReview.findings.resolve.estimate", {
      calls: estimate.calls.min === estimate.calls.max ? formatCount(estimate.calls.min) : `${formatCount(estimate.calls.min)}–${formatCount(estimate.calls.max)}`,
      cost: estimate.cost ? `${money.amount(estimate.cost.min, estimate.cost.currency, { zero: "amount" })}–${money.amount(estimate.cost.max, estimate.cost.currency, { zero: "amount" })}` : t("designReview.findings.resolve.noPrice"),
    })
    : null;
  const held = disabled || blocked !== null || starting;
  const change = (patch: Partial<ResolveSettings>) => setForm((now) => ({ ...now, ...patch }));
  const begin = () => {
    const defaults = resolveDefaults(state);
    setForm({ ...defaults, forceFinalDecision: !finalDecisionUnsupported && defaults.forceFinalDecision === true });
    setOpen(true);
  };
  const cancel = () => {
    setOpen(false);
    openRef.current?.focus();
  };
  const confirm = async () => {
    if (held || !count || moneyReading.problem) return;
    const room = roomUnsupported ? undefined : roomChangeOf(roomBefore, { design: form.room });
    if (await onResolve(resolveStartOf(selected, form, room), count)) {
      setOpen(false);
      onSelectAll(false);
    }
  };

  return (
    <div data-findings-resolve="" className="space-y-2 rounded-xl border border-layer bg-muted/30 p-3">
      <p className="flex items-center gap-2 text-sm font-semibold"><ListChecks className="h-4 w-4 text-primary" aria-hidden="true" />{t("designReview.findings.resolve.title")}</p>
      <p className="max-w-3xl text-xs text-muted-foreground">{t("designReview.findings.resolve.hint")}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm sm:min-h-9">
          <input ref={allRef} type="checkbox" data-findings-select-all="" className="h-5 w-5 shrink-0 accent-primary" checked={all} disabled={disabled || starting} onChange={(event) => onSelectAll(event.target.checked)} />
          {t("designReview.findings.resolve.selectAll", { count: selectable.length })}
        </label>
        <Button ref={openRef} type="button" data-findings-resolve-open="" className="min-h-11 sm:min-h-9" disabled={held || !count} aria-expanded={open} aria-controls={`${id}-confirm`} aria-describedby={blocked ? `${id}-blocked` : undefined} onClick={begin}>
          <ListChecks className="h-4 w-4" aria-hidden="true" />{count ? t("designReview.findings.resolve.open", { count }) : t("designReview.findings.resolve.openNone")}
        </Button>
      </div>
      {blocked && <p id={`${id}-blocked`} data-findings-resolve-blocked="" className="text-xs text-muted-foreground">{blocked}</p>}
      {open && count > 0 && (
        <section id={`${id}-confirm`} aria-labelledby={`${id}-title`} data-findings-resolve-confirm="" className="space-y-3 rounded-lg border border-primary/40 bg-background p-3">
          <h3 id={`${id}-title`} ref={headingRef} tabIndex={-1} className="text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("designReview.findings.resolve.confirmTitle", { count })}</h3>
          <p className="text-sm text-muted-foreground">{t("designReview.findings.resolve.confirmIntro")}</p>
          <ul className="space-y-2">
            {selected.map((view) => (
              <li key={view.finding.id} data-findings-resolve-item={view.finding.id} className="rounded-md border border-layer p-2 text-sm">
                <span className="block break-words font-medium">{view.finding.text}</span>
                <span className="block break-words text-muted-foreground">
                  {view.standing ? t("designReview.findings.resolve.with", { text: view.standing.text }) : t("designReview.findings.resolve.without")}
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-target`} className="text-xs font-medium">{t("designReview.findings.resolve.target")}</label>
              <select id={`${id}-target`} data-findings-resolve-target="" value={form.target} disabled={starting} className="h-11 w-full rounded-md border border-field bg-background px-2 text-sm sm:h-9 sm:w-auto" onChange={(event) => change({ target: event.target.value })}>
                <option value="">{designTarget !== undefined ? t("designReview.findings.resolve.targetDesign", { score: formatCount(designTarget) }) : t("designReview.findings.resolve.targetDirector")}</option>
                {REWRITE_TARGETS.map((score) => <option key={score} value={String(score)}>{t("designReview.findings.resolve.targetOption", { score: formatCount(score) })}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-rounds`} className="text-xs font-medium">{t("designReview.findings.resolve.rounds")}</label>
              <select id={`${id}-rounds`} data-findings-resolve-rounds="" value={form.rounds} disabled={starting} className="h-11 w-full rounded-md border border-field bg-background px-2 text-sm sm:h-9 sm:w-auto" onChange={(event) => change({ rounds: Number(event.target.value) })}>
                {RESOLVE_ROUNDS.map((rounds) => <option key={rounds} value={rounds}>{t("designReview.findings.resolve.roundsOption", { count: rounds })}</option>)}
              </select>
            </div>
          </div>
          <FinalDecisionField
            id={`${id}-final-decision`}
            checked={form.forceFinalDecision === true && !finalDecisionUnsupported}
            disabled={starting || finalDecisionUnsupported}
            label={t("designReview.findings.resolve.finalDecision.label")}
            hint={finalDecisionUnsupported ? t("designReview.findings.resolve.finalDecision.oldServer", { version: DESIGN_FINAL_DECISION_SERVER_VERSION }) : t("designReview.findings.resolve.finalDecision.hint")}
            onChange={(checked) => change({ forceFinalDecision: checked })}
          />
          <RoomSwitchField
            id={`${id}-room`}
            name="design"
            checked={roomOn}
            disabled={roomUnsupported || starting}
            label={t("designReview.findings.resolve.room")}
            hint={roomUnsupported ? t("design.dialog.wildcards.oldServer", { version: WILDCARDS_SERVER_VERSION }) : t("designReview.findings.resolve.roomHint")}
            estimate={roomText}
            onChange={(checked) => change({ room: checked })}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-money`} className="text-xs font-medium">{t("designReview.findings.resolve.money", { currency })}</label>
            <input
              id={`${id}-money`}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              data-findings-resolve-money=""
              value={form.money}
              placeholder={t("designReview.findings.resolve.moneyNone")}
              disabled={starting}
              aria-invalid={moneyReading.problem ? true : undefined}
              aria-describedby={`${id}-money-hint${moneyReading.problem ? ` ${id}-money-problem` : ""}`}
              className="h-11 w-full rounded-md border border-field bg-background px-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:max-w-xs"
              onChange={(event) => change({ money: event.target.value })}
            />
            <p id={`${id}-money-hint`} className="text-xs text-muted-foreground">{t("designReview.findings.resolve.moneyHint", { spent })}</p>
            {moneyReading.problem && <p id={`${id}-money-problem`} className="text-xs font-medium text-destructive">{t("designReview.findings.resolve.moneyProblem")}</p>}
          </div>
          {estimateText && <p data-findings-resolve-estimate="" className="text-sm font-medium">{estimateText}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" data-findings-resolve-start="" className="min-h-11 sm:min-h-9" disabled={held || Boolean(moneyReading.problem)} onClick={() => void confirm()}>
              {starting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ListChecks className="h-4 w-4" aria-hidden="true" />}{t("designReview.findings.resolve.start", { count })}
            </Button>
            <Button type="button" variant="ghost" data-findings-resolve-cancel="" className="min-h-11 sm:min-h-9" disabled={starting} onClick={cancel}>{t("common.cancel")}</Button>
          </div>
        </section>
      )}
    </div>
  );
}
