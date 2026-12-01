import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Compass, Loader2 } from "lucide-react";
import { DIRECTOR_FILE, REVIEW_MAX_ROUNDS, defaultDirector, parseDirector, type AutopilotState, type DesignMode, type DesignModeChoice } from "narrarium-engine";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { BudgetOutlook } from "@/components/costs/budget/BudgetOutlook";
import { outlookOf } from "@/costs/budgetOutlook";
import { EstimateLine, OptionalNumberField, useProblemText } from "@/components/autopilot/review/ReviewFields";
import { useAutopilotActions } from "@/autopilot/useAutopilotActions";
import { useBookAutopilotView } from "@/autopilot/hooks";
import { useAutopilotStore } from "@/autopilot/store";
import { useBookFiles } from "@/autopilot/useBookFiles";
import { useRunEstimateSources } from "@/autopilot/useRunEstimate";
import { estimateDesign } from "@/autopilot/runEstimate";
import { formatCount } from "@/autopilot/format";
import { MAX_MONEY_CAP, TARGET_MAX, TARGET_MIN, WILDCARDS_DESIGN_SERVER_VERSION, WILDCARDS_SERVER_VERSION, roomChangeOf, serverHasDesignWildcards, serverHasWildcards, type RoomSwitch } from "@/autopilot/reviewPolicy";
import { useRoomEstimateText } from "@/autopilot/useRoomEstimate";
import { defaultDesignChapters, designModeBlockOf, initialDesignMode, readDesignForm, type DesignForm } from "@/outline/designModel";
import { WorkflowFields } from "@/components/outline/studio/WorkflowFields";
import { FinalDecisionField } from "@/components/outline/studio/FinalDecisionField";
import { RoomSwitchField } from "@/components/outline/studio/RoomSwitchField";
import { DESIGN_FINAL_DECISION_SERVER_VERSION, readWorkflowForm, serverHasDesignFinalDecision, serverHasDesignReview, workflowFormOf, type WorkflowForm } from "@/outline/designReviewModel";
import { DESIGN_COMPLETE_SERVER_VERSION } from "@/autopilot/designComplete";
import { useMoney } from "@/costs/useMoney";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";

export interface DesignDialogProps {
  open: boolean;
  onClose: () => void;
  book: BookEntry;
  branch: string;
  structure: BookStructure | undefined;
  state: AutopilotState | null;
  /** The entries the Synopsis has: the design has at least as many chapters. */
  entries: number;
  /** Which design fits the book and why (`designModeChoice`): the mode offered first. */
  choice: DesignModeChoice;
  /** The description of the book: a design of the book starts from it. */
  description: string;
  /** The book runs on a personal server that does not review and complete a book. */
  serverWithoutComplete: boolean;
  onStarted: () => void;
}

/** The chapters a reason names, eight at most and how many more. */
function chapterList(numbers: readonly number[], more: (count: number) => string): string {
  const shown = numbers.slice(0, 8).map((number) => formatCount(number)).join(", ");
  return numbers.length > 8 ? `${shown} ${more(numbers.length - 8)}` : shown;
}

/**
 * «Design the book»: what the run does (it reviews and completes the chapters the author wrote, or designs the book, with the reason for the one offered first), the
 * chapters, whether the simulated readers read the design, the vote it must reach, the reviews and the readings of the readers (the fields of the review of a run), the
 * money cap of the book, and what it will cost. Confirmed, the design run starts (`StartOptions.design`); the writing autopilot is not started.
 */
export default function DesignDialog({ open, onClose, book, branch, structure, state, entries, choice, description, serverWithoutComplete, onStarted }: DesignDialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const money = useMoney();
  const problemText = useProblemText();
  const { run, busy } = useAutopilotActions(book.id);
  const directorFile = useBookFiles(book.id, open ? [DIRECTOR_FILE] : []);
  const director = useMemo(() => {
    const text = directorFile.files?.get(DIRECTOR_FILE);
    return text === undefined ? defaultDirector(structure?.language) : parseDirector(text, structure?.language);
  }, [directorFile.files, structure?.language]);
  const policy = state?.design?.review;
  const initial = useMemo<DesignForm>(() => ({
    mode: initialDesignMode(choice, { description, serverWithoutComplete }),
    chapters: String((state?.design?.mode !== "complete" && state?.design?.chapters) || defaultDesignChapters(entries)),
    readers: state?.options.readersOnPlan ?? true,
    target: policy?.targetScore !== undefined ? String(policy.targetScore) : "",
    rounds: policy?.maxRounds !== undefined ? String(policy.maxRounds) : "",
    readerRounds: policy?.readerRounds !== undefined ? String(policy.readerRounds) : "",
    forceFinalDecision: policy?.forceFinalDecision === true,
    campaignRounds: "",
    money: state && state.options.budgetLimit > 0 ? String(state.options.budgetLimit) : "",
    tokens: "",
    wildcardsDesign: state?.options.review?.wildcards?.design === true,
    wildcardsPitches: state?.options.review?.wildcards?.pitches === true,
    wildcardsDesignPlateau: state?.options.review?.wildcards?.designPlateau === true,
    wildcardsComplete: state?.options.review?.wildcards?.complete === true,
  }), [state, policy, entries, choice, description, serverWithoutComplete]);
  const [form, setForm] = useState<DesignForm>(initial);
  const [edited, setEdited] = useState(false);
  useEffect(() => {
    if (!edited) setForm(initial);
  }, [initial, edited]);
  useEffect(() => {
    if (!open) setEdited(false);
  }, [open]);
  const change = (patch: Partial<DesignForm>) => {
    setEdited(true);
    setForm((now) => ({ ...now, ...patch }));
  };
  // What the design does besides designing the chapters: the form is the one the design before it had, else the defaults; the alternatives only for a book whose concept is not made.
  const serverInfo = useAutopilotStore((store) => store.server.info);
  const reviewsSupported = book.autopilotHost !== "server" || serverInfo === null || serverHasDesignReview(serverInfo);
  const finalDecisionSupported = book.autopilotHost !== "server" || serverInfo === null || serverHasDesignFinalDecision(serverInfo);
  const alternativesAllowed = !state?.concept.done;
  const initialWorkflow = useMemo<WorkflowForm>(() => workflowFormOf(state?.design), [state?.design]);
  const [workflowForm, setWorkflowForm] = useState<WorkflowForm>(initialWorkflow);
  const [workflowEdited, setWorkflowEdited] = useState(false);
  useEffect(() => {
    if (!workflowEdited) setWorkflowForm(initialWorkflow);
  }, [initialWorkflow, workflowEdited]);
  useEffect(() => {
    if (!open) setWorkflowEdited(false);
  }, [open]);
  const changeWorkflow = (patch: Partial<WorkflowForm>) => {
    setWorkflowEdited(true);
    setWorkflowForm((now) => ({ ...now, ...patch }));
  };
  const workflow = readWorkflowForm(workflowForm, { supported: reviewsSupported, alternativesAllowed });
  const reading = readDesignForm({ ...form, forceFinalDecision: finalDecisionSupported && form.forceFinalDecision === true }, entries);
  const mode: DesignMode = form.mode ?? "plan";
  const complete = mode === "complete";
  // The room of the wildcards in this run (`ReviewPolicy.wildcards`): before the first review, before the pitches when the design proposes them and at a stall of its reviews, or before
  // «Review and complete»; the run's policy, given whole with the switches as the dialog says them. Never to a personal server that predates it, nor the other points of a design to
  // one that predates those.
  const onServer = book.autopilotHost === "server" && serverInfo !== null;
  const wildcardsUnsupported = onServer && !serverHasWildcards(serverInfo);
  const designRoomUnsupported = onServer && !wildcardsUnsupported && !serverHasDesignWildcards(serverInfo);
  const roomBefore = state?.options.review?.wildcards;
  const pitchesOffered = !complete && (workflow.workflow?.alternatives ?? 0) > 0;
  const roomFields: Record<"design" | "pitches" | "designPlateau" | "complete", keyof DesignForm> = { design: "wildcardsDesign", pitches: "wildcardsPitches", designPlateau: "wildcardsDesignPlateau", complete: "wildcardsComplete" };
  const roomShown = (complete ? ["complete"] : ["design", ...(pitchesOffered ? ["pitches"] : []), "designPlateau"]) as Array<keyof typeof roomFields>;
  const roomBlocked = (key: keyof typeof roomFields) => wildcardsUnsupported || (key !== "design" && designRoomUnsupported);
  const roomSwitchOn = (key: keyof typeof roomFields) => !roomBlocked(key) && form[roomFields[key]] === true;
  const roomChange = wildcardsUnsupported ? undefined : roomChangeOf(roomBefore, Object.fromEntries(roomShown.map((key) => [key, roomSwitchOn(key)])) as Partial<Record<RoomSwitch, boolean>>, designRoomUnsupported);
  const roomOn = roomShown.some(roomSwitchOn);
  const modeBlocked = designModeBlockOf(mode, { description, choice, serverWithoutComplete });
  const chapters = complete ? choice.written.length : reading.input.chapters ?? 0;
  const maxRounds = reading.review.policy.maxRounds ?? 3;
  const readerRounds = reading.review.policy.readerRounds ?? 1;

  const view = useBookAutopilotView(book.id);
  const inputs = useRunEstimateSources({ book, branch, structure, state, activities: view.snapshot?.activities });
  const estimatedRounds = maxRounds + (finalDecisionSupported && form.forceFinalDecision ? 1 : 0);
  const estimate = useMemo(() => (open && chapters > 0 ? estimateDesign(inputs.sources, state, { chapters, maxRounds: estimatedRounds, readerRounds, readers: form.readers, ...(workflow.workflow && !complete ? { workflow: workflow.workflow } : {}), ...(complete ? { mode: "complete" as const } : {}) }).estimate : null), [open, chapters, estimatedRounds, readerRounds, form.readers, inputs.sources, state, workflow.workflow, complete]);
  const roomVoices = roomBefore?.voices ?? 4;
  const roomRounds = roomBefore?.rounds ?? 1;
  const roomText = useRoomEstimateText({ on: roomOn, voices: roomVoices, chapters, server: book.autopilotHost === "server" });
  const spentCurrency = state?.stats.currency || money.display;
  const spent = money.amount(state?.stats.cost ?? 0, state?.stats.currency, { zero: "amount" });
  const running = view.snapshot?.running === true || view.busyInAnotherTab;
  const canSubmit = reading.valid && (complete || !workflow.problem) && chapters > 0 && !modeBlocked && busy === null && !running;
  const reason = choice.reason === "written"
    ? t("design.mode.reason.written", { count: choice.chapters })
    : choice.reason === "missing"
      ? t("design.mode.reason.missing", { count: choice.missing.length, list: chapterList(choice.missing, (count) => t("design.mode.more", { count })) })
      : t("design.mode.reason.none");

  const submit = async (pastBudgets = false) => {
    if (!canSubmit) return;
    const done = await run("start", async (runtime, bookId) => {
      if (pastBudgets) runtime.allowBudgetOverrun(bookId);
      await runtime.start(bookId, { design: { ...reading.input, ...(workflow.workflow && !complete ? { workflow: workflow.workflow } : {}) }, options: { readersOnPlan: form.readers, budgetLimit: reading.budgetLimit, ...(roomChange !== undefined ? { review: { wildcards: roomChange } } : {}) } });
    });
    if (done) {
      onStarted();
      onClose();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && busy === null) onClose(); }}>
      <DialogContent data-design-dialog="" className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Compass className="h-5 w-5 text-primary" aria-hidden="true" />{t("design.dialog.title")}</DialogTitle>
          <DialogDescription>{complete ? t("design.dialog.introComplete") : t("design.dialog.intro")}</DialogDescription>
        </DialogHeader>
        {running && <Alert><AlertDescription>{t("design.studio.blocked.running")}</AlertDescription></Alert>}

        <fieldset data-design-mode={mode} className="space-y-2">
          <legend className="mb-1 text-sm font-medium">{t("design.mode.legend")}</legend>
          {(["complete", "plan"] as const).map((option) => {
            const blocked = designModeBlockOf(option, { description, choice, serverWithoutComplete });
            const checked = mode === option;
            return (
              <label key={option} className={`flex min-h-11 items-start gap-2 rounded-lg border p-3 text-sm ${checked ? "border-primary bg-primary/5" : "border-layer"} ${blocked ? "cursor-not-allowed opacity-75" : "cursor-pointer"}`}>
                <input
                  type="radio"
                  name={`${id}-mode`}
                  value={option}
                  data-design-mode-option={option}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                  checked={checked}
                  disabled={Boolean(blocked)}
                  aria-labelledby={`${id}-mode-${option}-label`}
                  aria-describedby={`${id}-mode-${option}`}
                  onChange={() => change({ mode: option })}
                />
                <span className="min-w-0">
                  <span id={`${id}-mode-${option}-label`} className="font-medium">{t(`design.mode.${option}.label`)}</span>
                  <span id={`${id}-mode-${option}`} className="block text-xs text-muted-foreground">
                    {blocked ? t(`design.mode.blocked.${blocked}`, { version: DESIGN_COMPLETE_SERVER_VERSION }) : t(`design.mode.${option}.hint`, { count: choice.written.length })}
                  </span>
                </span>
              </label>
            );
          })}
          <p data-design-mode-reason={choice.reason} className="text-xs text-muted-foreground">{reason}</p>
        </fieldset>

        <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          {!complete && <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${id}-chapters`} className="text-xs font-medium">{t("design.dialog.chapters.label")}</Label>
            <Input
              id={`${id}-chapters`}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={form.chapters}
              aria-invalid={reading.chaptersProblem ? true : undefined}
              aria-describedby={[`${id}-chapters-hint`, reading.chaptersProblem ? `${id}-chapters-problem` : ""].filter(Boolean).join(" ")}
              className="h-9"
              onChange={(event) => change({ chapters: event.target.value })}
            />
            <p id={`${id}-chapters-hint`} className="text-xs text-muted-foreground">{entries > 0 ? t("design.dialog.chapters.hint", { count: entries }) : t("design.dialog.chapters.hintNone")}</p>
            {reading.chaptersProblem && <p id={`${id}-chapters-problem`} className="text-xs font-medium text-destructive">{problemText(reading.chaptersProblem, { min: Math.max(1, entries), max: 500 })}</p>}
          </div>}
          <label className="flex min-h-11 cursor-pointer items-start gap-2 self-center text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={form.readers} aria-describedby={`${id}-readers-hint`} onChange={(event) => change({ readers: event.target.checked })} />
            <span>
              <span className="font-medium">{t("design.dialog.readers.label")}</span>
              <span id={`${id}-readers-hint`} className="block text-xs text-muted-foreground">{t("design.dialog.readers.hint")}</span>
            </span>
          </label>
          {roomShown.map((key) => (
            <RoomSwitchField
              key={key}
              id={`${id}-wildcards-${key}`}
              name={key}
              className="sm:col-span-2"
              checked={roomSwitchOn(key)}
              disabled={roomBlocked(key)}
              label={key === "design" ? t("design.dialog.wildcards.label") : t(`design.dialog.wildcards.${key}.label`)}
              hint={wildcardsUnsupported
                ? t("design.dialog.wildcards.oldServer", { version: WILDCARDS_SERVER_VERSION })
                : roomBlocked(key)
                  ? t("design.dialog.wildcards.oldServerDesign", { version: WILDCARDS_DESIGN_SERVER_VERSION })
                  : key === "design" ? t("design.dialog.wildcards.hint") : t(`design.dialog.wildcards.${key}.hint`, { count: roomRounds })}
              estimate={roomSwitchOn(key) ? roomText : null}
              onChange={(checked) => change({ [roomFields[key]]: checked })}
            />
          ))}
          <OptionalNumberField id={`${id}-target`} label={t("autopilot.review.target.label")} value={form.target} placeholder={t("autopilot.review.target.placeholder", { score: formatCount(director.approvalScore) })} hint={t("design.dialog.target.hint")} problem={problemText(reading.review.problems.target, { min: TARGET_MIN, max: TARGET_MAX })} unit="/10" decimals onChange={(value) => change({ target: value })} />
          <OptionalNumberField id={`${id}-rounds`} label={t("design.dialog.rounds.label")} value={form.rounds} placeholder="3" hint={t("design.dialog.rounds.hint")} problem={problemText(reading.review.problems.rounds, { min: 1, max: REVIEW_MAX_ROUNDS })} onChange={(value) => change({ rounds: value })} />
          <FinalDecisionField
            id={`${id}-force-final`}
            className="sm:col-span-2"
            checked={form.forceFinalDecision === true && finalDecisionSupported}
            disabled={!finalDecisionSupported || busy !== null || running}
            label={t("design.dialog.finalDecision.label")}
            hint={finalDecisionSupported ? t("design.dialog.finalDecision.hint") : t("design.dialog.finalDecision.oldServer", { version: DESIGN_FINAL_DECISION_SERVER_VERSION })}
            onChange={(checked) => change({ forceFinalDecision: checked })}
          />
          <OptionalNumberField id={`${id}-reader-rounds`} label={t("design.dialog.readerRounds.label")} value={form.readerRounds} placeholder="1" hint={t("design.dialog.readerRounds.hint")} problem={problemText(reading.review.problems.readerRounds, { min: 1, max: REVIEW_MAX_ROUNDS })} disabled={!form.readers} onChange={(value) => change({ readerRounds: value })} />
          <OptionalNumberField
            id={`${id}-money`}
            label={t("autopilot.review.money.label", { currency: spentCurrency })}
            value={form.money}
            placeholder={t("autopilot.review.unlimited")}
            hint={t("autopilot.reviewBook.moneyHintNone", { spent })}
            problem={problemText(reading.review.problems.money, { min: 0, max: MAX_MONEY_CAP })}
            unit={spentCurrency}
            decimals
            onChange={(value) => change({ money: value })}
          />
        </div>

        {!complete && <WorkflowFields form={workflowForm} onChange={changeWorkflow} supported={reviewsSupported} alternativesAllowed={alternativesAllowed} problem={workflow.problem} />}

        {estimate && <EstimateLine label={t("design.dialog.estimate")} estimate={estimate} currency={inputs.sources.currency || "USD"} />}
        {estimate && <BudgetOutlook bookId={book.id} {...outlookOf(estimate, inputs.sources.currency || "USD", "designed")} {...(canSubmit ? { onStartAnyway: () => void submit(true) } : {})} busy={busy !== null} />}

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy !== null}>{t("common.cancel")}</Button>
          <Button type="button" data-design-start="" onClick={() => void submit()} disabled={!canSubmit}>
            {busy === "start" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Compass className="h-4 w-4" aria-hidden="true" />}
            {complete ? t("design.dialog.submitComplete", { count: chapters }) : t("design.dialog.submit", { count: chapters || defaultDesignChapters(entries) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
