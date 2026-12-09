import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ChevronDown, Loader2, Lock, Play, Save, ShieldAlert } from "lucide-react";
import { PILOT_PRESETS, UPSTREAM_GATINGS, chapterNumberFromSlug, estimatePilot, normalizeExistingContentPolicy, pilotPreset, preparePilotRuns, resolveStages, unsupervised, type PilotEdit, type PilotPlan, type PilotPresetId, type PilotStageId, type PilotSummary, type StageProgress } from "narrarium-engine";
import "@/i18n/pilot";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/use-toast";
import { StageRound } from "@/components/autopilot/pilot/StageRound";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { PILOT_STAGE_ORDER, stageFamily } from "@/autopilot/pilotModel";
import { formatMinutes, formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { useOutlineBriefOf } from "@/autopilot/useOutlineBrief";
import { useBudgetOutlook } from "@/costs/useBudgetOutlook";
import { useMoney } from "@/costs/useMoney";
import { editorialEstimateModels } from "@/editorial/moneyEstimate";
import { useBookStructure } from "@/hooks/useBookStructure";
import { useWorkingBranch } from "@/github/useWorkingBranch";
import { useSquadRoster } from "@/squads/roster";
import { useSquads } from "@/squads/useSquads";
import { useSettingsStore } from "@/store/settingsStore";
import { cn } from "@/lib/utils";

const TARGET = "[@media(pointer:coarse)]:min-h-11";
const FIELD = "h-10 rounded-md border border-field bg-background px-2 text-sm [@media(pointer:coarse)]:h-11";

export interface PilotPlanEditorProps {
  bookId: string;
  /** `start`: a plan to make and start (the presets are offered). `edit`: the plan of a pilot that exists, changed through `updatePilot`; a finished stage is locked. */
  mode: "start" | "edit";
  pilot: PilotSummary | null;
  /** Called once the plan was started or saved. */
  onDone: (outcome: "started" | "saved") => void;
  onCancel?: () => void;
  /** The deep link of the Synopsis (`?units=3,8&phases=design`): those chapters, and the two stages of those families on, the rest off. */
  preset?: { units: number[]; families: Array<"design" | "scripting" | "writing"> };
  /** The configuration also saves a plan that was not started. */
  allowSave?: boolean;
  /** What exists is treated as the author's policy says (`options.existing`). */
  existing?: unknown;
  className?: string;
}

function chaptersOf(plan: PilotPlan): number[] | null {
  return plan.chapters === "all" ? null : plan.chapters;
}

/** The edit that turns `from` into `to`: only what changed, and never a stage that is done (the engine refuses those). */
export function editBetween(from: PilotPlan, to: PilotPlan, progress: Record<PilotStageId, StageProgress>): PilotEdit {
  const edit: PilotEdit = {};
  const stages: NonNullable<PilotEdit["stages"]> = {};
  for (const stage of PILOT_STAGE_ORDER) {
    if (progress[stage]?.state === "done") continue;
    const change: { on?: boolean; squad?: string } = {};
    if (from.stages[stage].on !== to.stages[stage].on) change.on = to.stages[stage].on;
    if (from.stages[stage].squad !== to.stages[stage].squad) change.squad = to.stages[stage].squad;
    if (Object.keys(change).length) stages[stage] = change;
  }
  if (Object.keys(stages).length) edit.stages = stages;
  if (from.stopAfter !== to.stopAfter) edit.stopAfter = to.stopAfter;
  if (from.validate !== to.validate) edit.validate = to.validate;
  if (from.confirmEach !== to.confirmEach) edit.confirmEach = to.confirmEach;
  if (JSON.stringify(from.chapters) !== JSON.stringify(to.chapters)) edit.chapters = to.chapters;
  if (JSON.stringify(from.budget) !== JSON.stringify(to.budget)) edit.budget = to.budget;
  if (from.directorMayApprove !== to.directorMayApprove) edit.directorMayApprove = to.directorMayApprove;
  return edit;
}

/**
 * The plan of the pilot, as a form (docs-internal/autopilot-squads-spec.md §8): in a dialog to make and start it, or to edit it while it is stopped or running, and in the Configuration's «Pilot plan» tab. The presets
 * at the top (only when making it); the six stages as rows, collapsed (each with its counter, its switch and its squad; opened, the round in words); where it stops; whether each chapter is validated right after
 * it is made or all at the end; the chapters; the budget with the estimate of the whole plan against it; the Director's explicit consent; and, collapsed, what to do with what exists, the prompt and the gating.
 */
export function PilotPlanEditor({ bookId, mode, pilot, onDone, onCancel, preset, allowSave = false, existing, className }: PilotPlanEditorProps) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { toast } = useToast();
  const money = useMoney();
  const settings = useSettingsStore((store) => store.settings);
  const book = settings.books.find((entry) => entry.id === bookId);
  const { branch, ready } = useWorkingBranch(bookId);
  const { structure } = useBookStructure(bookId);
  const outline = useOutlineBriefOf(book, ready ? branch : undefined);
  const { roster } = useSquadRoster(bookId);
  const squadsState = useSquads(bookId);
  const squads = squadsState.loaded?.squads;
  const defaults = squadsState.loaded?.defaults;
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const [plan, setPlan] = useState<PilotPlan | null>(null);
  const [open, setOpen] = useState<ReadonlySet<PilotStageId>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const progress = pilot?.progress;
  const original = pilot?.plan ?? null;

  const chapterList = useMemo(() => {
    const written = new Map((structure?.chapters ?? []).flatMap((chapter) => {
      const number = chapterNumberFromSlug(chapter.slug);
      return number ? [[number, chapter.title] as const] : [];
    }));
    const last = Math.max(outline.lastChapter, ...written.keys(), 0);
    return Array.from({ length: last }, (_, index) => ({ number: index + 1, title: written.get(index + 1) ?? "" }));
  }, [outline.lastChapter, structure]);

  // The plan the form starts from: the one the pilot has (edit), or a preset made from the squads of the book (start; the first one is «Step by step»).
  useEffect(() => {
    if (plan || !roster || !squads || !defaults || !progress) return;
    const base = original ?? pilotPreset("step-by-step", { roster, squads, defaults, existing: normalizeExistingContentPolicy(existing) });
    let next = base;
    if (preset) {
      const stages = { ...base.stages };
      for (const stage of PILOT_STAGE_ORDER) stages[stage] = { ...stages[stage], on: preset.families.includes(stageFamily(stage)) };
      next = { ...base, preset: undefined, stages, chapters: preset.units.length ? preset.units : "all", book: false, confirmEach: false, stopAfter: null };
      delete next.preset;
    }
    setPlan(next);
  }, [plan, roster, squads, defaults, progress, original, existing, preset]);

  const patch = (change: (current: PilotPlan) => PilotPlan) => {
    setProblems([]);
    setPlan((current) => {
      if (!current) return current;
      const next = change(current);
      if (mode === "start") {
        const { preset: _preset, ...rest } = next;
        return rest;
      }
      return next;
    });
  };

  const choosePreset = (preset: PilotPresetId) => {
    if (!roster || !squads) return;
    setProblems([]);
    setPlan((current) => pilotPreset(preset, { roster, squads, defaults: defaults ?? {}, chapters: current?.chapters ?? "all", book: current?.book ?? true, ...(current?.prompt ? { prompt: current.prompt } : {}), budget: current?.budget ?? {}, ...(current?.existing ? { existing: current.existing } : {}), gating: current?.gating ?? "require-upstream", includeConsolidated: current?.includeConsolidated ?? false }));
  };

  const resolvedPlan = useMemo(() => (plan && squads ? { ...plan, resolved: resolveStages(plan, squads) } : null), [plan, squads]);
  const models = useMemo(() => editorialEstimateModels(settings), [settings]);
  const estimate = useMemo(() => {
    if (!resolvedPlan || !progress) return null;
    try {
      return estimatePilot(resolvedPlan, progress, { estimate: { models, currency: money.display }, language: locale });
    } catch {
      return null;
    }
  }, [resolvedPlan, progress, models, money.display, locale]);
  const total = estimate?.total ?? null;
  const outlook = useBudgetOutlook({ bookId, cost: total?.cost ?? undefined, currency: total?.cost?.currency ?? money.display });
  const needsConsent = Boolean(resolvedPlan && unsupervised(resolvedPlan));
  const ticked = plan?.directorMayApprove === true;
  const consentMissing = needsConsent && !ticked;
  const stagesOn = plan ? PILOT_STAGE_ORDER.filter((stage) => plan.stages[stage].on && progress?.[stage]?.state !== "done") : [];
  const first = stagesOn[0] ?? null;
  const stageLabel = (stage: PilotStageId) => t(`pilot.stage.${stage}`);
  const running = (stage: PilotStageId) => progress?.[stage]?.state === "working";
  const locked = (stage: PilotStageId) => progress?.[stage]?.state === "done";

  const fmtCost = (value: { min: number; max: number; currency: string }) => {
    const range = roundMoneyRange({ min: value.min, max: value.max });
    return range.min === range.max ? formatMoney(range.max, value.currency, locale) : `${formatMoney(range.min, value.currency, locale)}–${formatMoney(range.max, value.currency, locale)}`;
  };

  const start = async () => {
    if (!plan || !book || !branch || !roster || !squads) return;
    setBusy(true);
    setProblems([]);
    try {
      const prepared = await preparePilotRuns(createBrowserBookStore(book, branch), { ...plan, roster }, { now: new Date(), squads });
      if (prepared.problems.length) {
        setProblems(prepared.problems);
        return;
      }
      const runtime = await loadAutopilotRuntime();
      await runtime.start(book.id, { options: prepared.options, editorial: { runs: [], purpose: "campaign", selection: prepared.selection } });
      onDone("started");
    } catch (error) {
      setProblems([t("pilot.plan.startRefused", { detail: error instanceof Error ? error.message : String(error) })]);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!plan || !progress) return;
    setBusy(true);
    setProblems([]);
    try {
      const runtime = await loadAutopilotRuntime();
      if (original) {
        const result = await runtime.updatePilot(bookId, editBetween(original, plan, progress));
        if (result.problems.length) {
          setProblems(result.problems.map((problem) => problem.message));
          return;
        }
        const later = result.effect.filter((entry) => entry.from !== "now");
        toast({ title: t("pilot.plan.saved"), ...(later.length ? { description: later.map((entry) => t(`pilot.effect.${entry.from === "next-unit" ? "nextUnit" : "nextStage"}`, { stage: stageLabel(entry.stage) })).join(" ") } : {}) });
      } else {
        await runtime.configure(bookId, { options: { pilot: { ...plan, ...(roster ? { roster } : {}), resolved: resolvedPlan?.resolved ?? {} } } });
        toast({ title: t("pilot.plan.saved") });
      }
      onDone("saved");
    } catch (error) {
      setProblems([error instanceof Error ? error.message : String(error)]);
    } finally {
      setBusy(false);
    }
  };

  if (!plan || !squads || !roster || !progress) {
    return <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />{t("pilot.loading")}</p>;
  }

  const chosenChapters = chaptersOf(plan);
  const toggleStage = (stage: PilotStageId) => setOpen((current) => {
    const next = new Set(current);
    if (!next.delete(stage)) next.add(stage);
    return next;
  });
  const unitsOf = (stage: PilotStageId) => Math.max(1, progress[stage].total - progress[stage].done);
  const startDisabled = busy || !book || !branch || consentMissing || stagesOn.length === 0;
  const saveDisabled = busy || consentMissing || (mode === "edit" && !original);

  return (
    <div className={cn("space-y-5", className)} data-pilot-plan-editor={mode}>
      {mode === "start" && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{t("pilot.plan.presets")}</legend>
          <div role="radiogroup" aria-label={t("pilot.plan.presets")} className="grid gap-2 sm:grid-cols-2">
            {PILOT_PRESETS.map((value) => {
              const selected = plan.preset === value;
              return (
                <label key={value} data-pilot-preset={value} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm transition-colors", TARGET, selected ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
                  <input type="radio" name={`${id}-preset`} className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={selected} onChange={() => choosePreset(value)} />
                  <span className="min-w-0">
                    <span className="block font-medium">{t(`pilot.preset.${value}.name`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`pilot.preset.${value}.description`)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {mode === "start" && first && (
        <section aria-label={t("pilot.plan.first")} data-pilot-first={first} className="space-y-2 rounded-xl border p-3">
          <h3 className="text-sm font-semibold">{t("pilot.plan.first")}</h3>
          <StageRound bookId={bookId} stage={first} squadId={plan.stages[first].squad} units={unitsOf(first)} squads={squads} />
        </section>
      )}

      <section aria-labelledby={`${id}-stages`} className="space-y-2">
        <h3 id={`${id}-stages`} className="text-sm font-semibold">{t("pilot.plan.stages")}</h3>
        <p className="text-xs text-muted-foreground">{t("pilot.plan.stagesHint")}</p>
        <ol className="space-y-2">
          {PILOT_STAGE_ORDER.map((stage) => {
            const row = plan.stages[stage];
            const state = progress[stage];
            const expanded = open.has(stage);
            const family = stageFamily(stage);
            const options = squads.filter((squad) => squad.family === family);
            const lockedRow = locked(stage);
            return (
              <li key={stage} data-stage-row={stage} data-stage-expanded={expanded ? "" : undefined} className={cn("rounded-xl border", !row.on && "bg-muted/30")}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2.5">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={`${id}-${stage}-body`}
                    onClick={() => toggleStage(stage)}
                    className={cn("flex min-w-0 flex-1 basis-40 items-center gap-2 rounded-md text-left text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", TARGET)}
                  >
                    <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none", expanded && "rotate-180")} aria-hidden="true" />
                    <span className="min-w-0 break-words">{stageLabel(stage)}</span>
                    <span data-stage-row-counter="" className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{state.state === "off" ? t("pilot.state.off") : `${state.done}/${state.total}`}</span>
                    {lockedRow && <span className="inline-flex shrink-0 items-center gap-1 text-xs font-normal text-muted-foreground"><Lock className="h-3 w-3" aria-hidden="true" />{t("pilot.plan.finished")}</span>}
                  </button>
                  <label className={cn("flex shrink-0 items-center gap-2 text-sm", TARGET)}>
                    <Switch checked={row.on} disabled={lockedRow || (mode === "edit" && running(stage))} aria-label={t("pilot.plan.stageOn", { stage: stageLabel(stage) })} onCheckedChange={(checked) => patch((current) => ({ ...current, stages: { ...current.stages, [stage]: { ...current.stages[stage], on: checked } } }))} />
                    <span>{t("pilot.plan.on")}</span>
                  </label>
                  <label className="flex w-full min-w-0 items-center gap-2 text-sm sm:w-auto">
                    <span className="shrink-0">{t("pilot.squad.label")}</span>
                    <select
                      data-stage-squad={stage}
                      aria-label={t("pilot.plan.squadOf", { stage: stageLabel(stage) })}
                      value={options.some((squad) => squad.id === row.squad) ? row.squad : defaults?.[family] ?? options[0]?.id ?? ""}
                      disabled={lockedRow}
                      onChange={(event) => patch((current) => {
                        const { [stage]: _gone, ...deciders } = current.deciders ?? {};
                        return { ...current, stages: { ...current.stages, [stage]: { ...current.stages[stage], squad: event.target.value } }, ...(current.deciders ? { deciders } : {}) };
                      })}
                      className={cn(FIELD, "min-w-0 max-w-full flex-1 sm:w-56 sm:flex-none")}
                    >
                      {options.map((squad) => <option key={squad.id} value={squad.id}>{squad.name}{squad.id === defaults?.[family] ? ` — ${t("pilot.squad.default")}` : ""}</option>)}
                    </select>
                  </label>
                  {mode === "edit" && running(stage) && <p className="w-full text-xs text-muted-foreground" data-stage-note="running">{t("pilot.squad.fromNextUnit")}</p>}
                  {plan.stopAfter === stage && <p className="w-full text-xs font-medium text-amber-900 dark:text-amber-200" data-stops-here="">{t("pilot.stopsHere")}</p>}
                </div>
                <div id={`${id}-${stage}-body`} hidden={!expanded} className="border-t p-2.5">
                  {expanded && <StageRound bookId={bookId} stage={stage} squadId={row.squad} units={unitsOf(stage)} squads={squads} />}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-semibold">{t("pilot.plan.validate")}</legend>
          {(["end", "each"] as const).map((value) => (
            <label key={value} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-sm", TARGET, plan.validate === value ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
              <input type="radio" name={`${id}-validate`} className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={plan.validate === value} data-pilot-validate={value} onChange={() => patch((current) => ({ ...current, validate: value }))} />
              <span>{t(`pilot.plan.validate_${value}`)}</span>
            </label>
          ))}
        </fieldset>
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={cn("mt-0.5 h-4 w-4 shrink-0 accent-primary", "[@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5")} checked={plan.confirmEach} data-pilot-confirm-each="" onChange={(event) => patch((current) => ({ ...current, confirmEach: event.target.checked }))} />
            <span>{t("pilot.plan.confirmEach")}</span>
          </label>
          <div className="space-y-1">
            <label htmlFor={`${id}-stop`} className="block text-sm font-medium">{t("pilot.plan.stopAfter")}</label>
            <select id={`${id}-stop`} data-pilot-stop-after="" value={plan.stopAfter ?? ""} className={cn(FIELD, "w-full max-w-sm")} onChange={(event) => patch((current) => ({ ...current, stopAfter: (event.target.value || null) as PilotStageId | null }))}>
              <option value="">{t("pilot.plan.noStop")}</option>
              {PILOT_STAGE_ORDER.filter((stage) => progress[stage].state !== "done").map((stage) => <option key={stage} value={stage}>{stageLabel(stage)}</option>)}
            </select>
          </div>
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t("pilot.plan.chapters")}</legend>
        <div className="flex flex-wrap gap-2">
          <label className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm", TARGET, chosenChapters === null ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
            <input type="radio" name={`${id}-chapters`} className="h-4 w-4 accent-primary" checked={chosenChapters === null} data-pilot-chapters="all" onChange={() => patch((current) => ({ ...current, chapters: "all" }))} />
            {t("pilot.plan.allChapters")}
          </label>
          <label className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm", TARGET, chosenChapters !== null ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
            <input type="radio" name={`${id}-chapters`} className="h-4 w-4 accent-primary" checked={chosenChapters !== null} data-pilot-chapters="chosen" onChange={() => patch((current) => ({ ...current, chapters: current.chapters === "all" ? [] : current.chapters }))} />
            {t("pilot.plan.chosenChapters")}
          </label>
        </div>
        {chosenChapters !== null && (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={plan.book} data-pilot-book="" onChange={(event) => patch((current) => ({ ...current, book: event.target.checked }))} />
              {t("pilot.plan.book")}
            </label>
            {chapterList.length ? (
              <ul className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2" aria-label={t("pilot.plan.chapters")}>
                {chapterList.map((chapter) => (
                  <li key={chapter.number}>
                    <label className={cn("flex min-w-0 items-center gap-2 text-sm", TARGET)}>
                      <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={chosenChapters.includes(chapter.number)} onChange={() => patch((current) => ({ ...current, chapters: (chaptersOf(current) ?? []).includes(chapter.number) ? (chaptersOf(current) ?? []).filter((entry) => entry !== chapter.number) : [...(chaptersOf(current) ?? []), chapter.number].sort((left, right) => left - right) }))} />
                      <span className="break-words">{chapter.title ? t("pilot.plan.chapterTitled", { number: chapter.number, title: chapter.title }) : t("pilot.plan.chapter", { number: chapter.number })}</span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-muted-foreground">{t("pilot.plan.noChapters")}</p>}
          </>
        )}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor={`${id}-budget`} className="block text-sm font-medium">{t("pilot.plan.budget", { currency: plan.budget.currency ?? money.display })}</label>
          <input
            id={`${id}-budget`}
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            data-pilot-budget=""
            value={plan.budget.maxCost ?? ""}
            aria-describedby={`${id}-budget-help`}
            onChange={(event) => {
              const value = Number(event.target.value);
              patch((current) => {
                const { maxCost: _cost, currency: _currency, ...rest } = current.budget;
                return { ...current, budget: event.target.value.trim() && Number.isFinite(value) && value > 0 ? { ...rest, maxCost: value, currency: money.display } : rest };
              });
            }}
            className={cn(FIELD, "w-40")}
          />
          <p id={`${id}-budget-help`} className="text-xs text-muted-foreground">{t("pilot.plan.budgetHelp")}</p>
        </div>
        <div role="status" data-pilot-estimate="" className="space-y-1 rounded-lg bg-muted/40 p-2.5 text-sm">
          <p className="font-medium">{t("pilot.estimate.title")}</p>
          {total && stagesOn.length > 0 ? (
            <p className="text-muted-foreground">
              {[t("pilot.estimate.calls", { min: total.calls.min, max: total.calls.max }), total.cost ? fmtCost(total.cost) : t("pilot.estimate.unpriced"), total.minutes ? t("pilot.estimate.minutes", { min: formatMinutes(total.minutes.min, locale), max: formatMinutes(total.minutes.max, locale) }) : null].filter(Boolean).join(" · ")}
              {plan.budget.maxCost && total.cost && total.cost.max > plan.budget.maxCost && <span data-pilot-budget-warning="" className="ml-1 font-medium text-amber-900 dark:text-amber-200">{t("pilot.estimate.mayStop", { cap: formatMoney(plan.budget.maxCost, total.cost.currency, locale) })}</span>}
              {outlook && outlook.kind !== "unknown" && outlook.kind !== "fits" && <span className="ml-1 font-medium text-amber-900 dark:text-amber-200">{t(`squads.round.budget.${outlook.kind === "may-stop" ? "mayStop" : outlook.kind}`)}</span>}
            </p>
          ) : <p className="text-muted-foreground">{t("pilot.estimate.none")}</p>}
        </div>
      </div>

      <div className={cn("space-y-1 rounded-xl border p-3", needsConsent ? "border-amber-500/50 bg-amber-500/5" : "")}>
        <label htmlFor={`${id}-consent`} className={cn("flex cursor-pointer items-start gap-2 text-sm font-medium", TARGET)}>
          <input id={`${id}-consent`} type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary [@media(pointer:coarse)]:h-5 [@media(pointer:coarse)]:w-5" checked={ticked} data-pilot-consent="" aria-describedby={`${id}-consent-help`} onChange={(event) => patch((current) => ({ ...current, directorMayApprove: event.target.checked }))} />
          <span><ShieldAlert className="mr-1 inline h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />{t("pilot.consent")}</span>
        </label>
        <p id={`${id}-consent-help`} className="pl-6 text-xs text-muted-foreground [@media(pointer:coarse)]:pl-7">{needsConsent ? t("pilot.consentNeeded") : t("pilot.consentHelp")}</p>
      </div>

      <details className="rounded-xl border p-3" data-pilot-advanced="">
        <summary className={cn("cursor-pointer text-sm font-semibold", TARGET, "flex items-center")}>{t("pilot.plan.advanced")}</summary>
        <div className="mt-3 space-y-4">
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{t("pilot.plan.gating")}</legend>
            {UPSTREAM_GATINGS.map((value) => (
              <label key={value} className={cn("flex cursor-pointer items-start gap-2 text-sm", TARGET)}>
                <input type="radio" name={`${id}-gating`} className="mt-1 h-4 w-4 shrink-0 accent-primary" checked={plan.gating === value} onChange={() => patch((current) => ({ ...current, gating: value }))} />
                <span>{t(`pilot.plan.gating_${value}`)}</span>
              </label>
            ))}
          </fieldset>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={plan.includeConsolidated} onChange={(event) => patch((current) => ({ ...current, includeConsolidated: event.target.checked }))} />
            <span>{t("pilot.plan.includeConsolidated")}</span>
          </label>
          <div className="space-y-1">
            <label htmlFor={`${id}-prompt`} className="block text-sm font-medium">{t("pilot.plan.prompt")}</label>
            <textarea id={`${id}-prompt`} maxLength={4000} value={plan.prompt ?? ""} aria-describedby={`${id}-prompt-help`} className="min-h-20 w-full rounded-md border border-field bg-background px-3 py-2 text-sm" onChange={(event) => patch((current) => { const { prompt: _prompt, ...rest } = current; return event.target.value.trim() ? { ...rest, prompt: event.target.value } : rest; })} />
            <p id={`${id}-prompt-help`} className="text-xs text-muted-foreground">{t("pilot.plan.promptHelp")}</p>
          </div>
        </div>
      </details>

      {problems.length > 0 && (
        <div role="alert" data-pilot-problems="" className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-sm text-destructive">
          <p className="flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />{t("pilot.plan.problems")}</p>
          <ul className="list-disc space-y-0.5 pl-6">{problems.map((problem) => <li key={problem} className="break-words">{problem}</li>)}</ul>
        </div>
      )}
      {consentMissing && <p role="note" data-pilot-consent-missing="" className="text-sm text-amber-900 dark:text-amber-200">{t("pilot.consentNeeded")}</p>}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {onCancel && <Button type="button" variant="outline" className={TARGET} onClick={onCancel}>{t("pilot.plan.cancel")}</Button>}
        {(mode === "edit" || allowSave) && (
          <Button type="button" variant={mode === "edit" ? "default" : "outline"} className={TARGET} disabled={saveDisabled} data-pilot-save="" onClick={() => void save()}>
            {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}{t("pilot.plan.save")}
          </Button>
        )}
        {mode === "start" && (
          <Button type="button" className={TARGET} disabled={startDisabled} data-pilot-start="" onClick={() => void start()}>
            {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}{t("pilot.plan.start")}
          </Button>
        )}
      </div>
    </div>
  );
}

export default PilotPlanEditor;

