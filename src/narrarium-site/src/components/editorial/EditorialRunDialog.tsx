import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Play, Plus, RotateCcw, Trash2, Users } from "lucide-react";
import {
  EDITORIAL_FEEDBACK_MAX,
  EDITORIAL_MAX_CALLS,
  EDITORIAL_MAX_RESEARCH,
  EDITORIAL_MAX_ROUNDS,
  EDITORIAL_OBJECTIVE_MAX_CHARS,
  editorialBudgetOutlook,
  editorialPreset,
  estimateEditorialCalls,
  estimateEditorialCost,
  resolveEditorialConfig,
  type AuditorProfile,
  type EditorialPresetId,
  type EditorialRunRequest,
  type OutlineChapterEntry,
  type ReaderPersonaProfile,
  type TeamFamily,
  type TeamProfile,
} from "narrarium-engine";
import "@/i18n/editorial";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { BudgetOutlook } from "@/components/costs/budget/BudgetOutlook";
import { formatDateTime, formatWhole, voteText } from "@/autopilot/format";
import { formatMoney, roundMoneyRange } from "@/autopilot/runEstimateFormat";
import { useMoney } from "@/costs/useMoney";
import { editorialEstimateModels, editorialEstimateSizes } from "@/editorial/moneyEstimate";
import { cn } from "@/lib/utils";
import { useSettingsStore } from "@/store/settingsStore";
import {
  APPLY_POLICIES,
  PREVIEW_RUN_ID,
  PRESET_GROUPS,
  RESEARCH_DEPTHS,
  auditorChoices,
  availableScopeKinds,
  chapterChoices,
  chosenChapter,
  classifyProblem,
  formMaterializer,
  offeredReaders,
  prefilledRunForm,
  presetBlocked,
  requestOf,
  rubricCriteriaOf,
  teamChoices,
  teamRef,
  versionChoices,
  withPreset,
  type EditorialFeedbackForm,
  type EditorialFormContext,
  type EditorialFormField,
  type EditorialPrefill,
  type EditorialRunForm,
  type EditorialVersionChoice,
  type ScopeLabeler,
} from "@/editorial/form";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import { redoForm, redoRequests, summarizeLastLoop, type LastLoop, type RedoTarget } from "@/editorial/redoLoop";

interface EditorialRunDialogBaseProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The book; `autopilotHost: "server"` when its runs are carried out by the personal server (whose models the estimate of the money cannot read here). */
  book: { id: string; name?: string; autopilotHost?: "browser" | "server" };
  /** The entries of the Synopsis: the chapters a run may work on before they are written. */
  entries: readonly OutlineChapterEntry[];
  /** The written chapters, with their scenes. */
  chapters: readonly EditorialWrittenChapter[];
  /** The Provocateurs and the Guardians of the book, as its runs read them: every one is listed, those that cannot take part with the reason. */
  team: readonly TeamProfile[];
  /** The reader panel of the book: the simulated readers offered. */
  readers: readonly ReaderPersonaProfile[];
  /** The language of the book: the run's, and the one its scope is named in. */
  language?: string;
  /** `saga:<uid>` when the book belongs to a saga: the presets of a saga work on it. Absent: they cannot be chosen. */
  saga?: string;
  /** The versions the runs of the book made, which a comparison may take. */
  versions?: readonly EditorialVersionChoice[];
  /** The auditors of the book (`loadBookAuditors`): those that apply to the preset and the part are offered, the others said with their reason. */
  auditors?: readonly AuditorProfile[];
  /** What a link asked the launcher to open with (`editorialPrefillOf`): the preset, the chapter, the objective and the mode. Absent: the defaults. */
  prefill?: EditorialPrefill | null;
}

/** What «Redo the loop» is redone for (the drafts the author chose: an entry of the Synopsis, or the description of the book) and the loop that made the first of them (`null`: none did). */
export interface EditorialRedoInput {
  targets: readonly RedoTarget[];
  last: LastLoop | null;
}

/** What the host answers to the start of the quick loop: `problems`, the engine refused a request (nothing was written); `error` with `runIds`, the runs are in the book but did not start; `error` without them, they could not be created. */
export interface EditorialRedoResult {
  problems?: string[];
  error?: string;
  runIds?: string[];
}

export interface EditorialRunDialogProps extends EditorialRunDialogBaseProps {
  /**
   * Creates the run and starts it. `problems`: the engine refused the request, nothing was written. `error` with `runId`: the run is in the book but did
   * not start (it can be continued later); `error` without it: it could not be created.
   */
  onStart: (request: EditorialRunRequest) => Promise<{ problems?: string[]; error?: string; runId?: string }>;
  redo?: undefined;
  onStartRedo?: undefined;
}

export interface EditorialRedoDialogProps extends EditorialRunDialogBaseProps {
  /** The «redo» mode: the launcher opens with the settings of the loop that made the draft, with one round, for the targets; its preset, its part of the book and its versions are the targets'. */
  redo: EditorialRedoInput;
  /** Starts the quick loop with one request for each target, all with the settings of the form (it writes the runs and hands them to the autopilot). */
  onStartRedo: (requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>;
  /** Not used in this mode. */
  onStart?: EditorialRunDialogProps["onStart"];
}

type Outcome = { kind: "created"; error: string; saved: number; total: number } | { kind: "notCreated"; error: string } | { kind: "refused"; problems: string[] } | null;

/** The fields of the launcher a target fixes: in redo mode they have no section of their own, so what the engine says of them is said under the form. */
const FIXED_BY_REDO: readonly EditorialFormField[] = ["preset", "scope", "versions"];

const FIELD_CLASS = "h-11 w-full min-w-0 rounded-md border border-field bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 sm:h-9";

function bookLanguage(language: string | undefined): "it" | "en" | undefined {
  const value = language?.toLowerCase() ?? "";
  return value.startsWith("it") ? "it" : value.startsWith("en") ? "en" : undefined;
}

function lowerFirst(text: string): string {
  return text ? `${text.charAt(0).toLocaleLowerCase()}${text.slice(1)}` : text;
}

function describedBy(...ids: Array<string | false | null | undefined>): string | undefined {
  const list = ids.filter(Boolean).join(" ");
  return list || undefined;
}

function Problem({ id, text }: { id: string; text: string | null }) {
  return text ? <p id={id} className="text-xs font-medium text-destructive">{text}</p> : null;
}

function TextField({ id, label, value, hint, problem, placeholder, disabled = false, onChange }: { id: string; label: string; value: string; hint?: string; problem: string | null; placeholder?: string; disabled?: boolean; onChange: (value: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={describedBy(hint && `${id}-hint`, problem && `${id}-problem`)}
        className="h-11 sm:h-9"
        onChange={(event) => onChange(event.target.value)}
      />
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      <Problem id={`${id}-problem`} text={problem} />
    </div>
  );
}

/**
 * A number from `min` to `max` chosen from a list (whole numbers, or in steps of `step`: half marks for a vote), with a first entry for "none" (the empty value) when `emptyLabel`
 * is given. The value is always written with a point (what the engine reads); the entries show the decimal sign of the language. A value that is not in the list (a saved one) is
 * kept, so that it is seen and refused like any other.
 */
function NumberSelect({ id, label, value, min, max, step = 1, emptyLabel, hint, problem, disabled = false, onChange }: { id: string; label: string; value: string; min: number; max: number; step?: number; emptyLabel?: string; hint?: string; problem: string | null; disabled?: boolean; onChange: (value: string) => void }) {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const numbers = Array.from({ length: Math.floor((max - min) / step + 1e-9) + 1 }, (_unused, index) => String(min + index * step));
  const shown = (number: string) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Number(number));
  const typed = value.trim().replace(",", ".");
  const extra = typed !== "" && !numbers.includes(typed) ? value.trim() : null;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      <select
        id={id}
        value={extra ?? (typed === "" && emptyLabel === undefined ? String(min) : typed)}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={describedBy(hint && `${id}-hint`, problem && `${id}-problem`)}
        className={FIELD_CLASS}
        onChange={(event) => onChange(event.target.value)}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {extra !== null && <option value={extra}>{extra}</option>}
        {numbers.map((number) => <option key={number} value={number}>{shown(number)}</option>)}
      </select>
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      <Problem id={`${id}-problem`} text={problem} />
    </div>
  );
}

function CheckRow({ id, label, hint, note, checked, disabled = false, onChange }: { id: string; label: string; hint?: string; note?: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex min-h-11 items-start gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 h-5 w-5 shrink-0 accent-primary disabled:cursor-not-allowed"
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={describedBy(hint && `${id}-hint`, note && `${id}-note`)}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="min-w-0">
        <label id={`${id}-label`} htmlFor={id} className={cn("font-medium", disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer")}>{label}</label>
        {hint && <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{hint}</span>}
        {note && <span id={`${id}-note`} className="block text-xs font-medium">{note}</span>}
      </span>
    </div>
  );
}

function RadioCard({ id, name, checked, disabled = false, label, hint, onChange }: { id: string; name: string; checked: boolean; disabled?: boolean; label: string; hint: string; onChange: () => void }) {
  return (
    <label className={cn("flex min-h-11 items-start gap-2 rounded-lg border p-3 text-sm", checked ? "border-primary bg-primary/5" : "border-layer", disabled ? "cursor-not-allowed opacity-75" : "cursor-pointer")}>
      <input type="radio" name={name} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={checked} disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} onChange={onChange} />
      <span className="min-w-0">
        <span id={`${id}-label`} className="font-medium">{label}</span>
        <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

function Fact({ term, wide = false, children }: { term: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <dt className="text-xs text-muted-foreground">{term}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}

function Section({ legend, children, className }: { legend: string; children: ReactNode; className?: string }) {
  return (
    <fieldset className={cn("min-w-0 space-y-2", className)}>
      <legend className="mb-1 text-sm font-semibold">{legend}</legend>
      {children}
    </fieldset>
  );
}

/**
 * «New editorial run»: what to work on (the thirteen presets, each said in a line), how (the modes of the preset), on which part of the book, the objective,
 * the rounds, the quality targets (the Director's vote, and a target for each criterion of the rubric of the work's level), who takes part (the Provocateurs,
 * the Guardians and whether they answer them, the simulated readers, the auditors of the book that apply to the work, the Researcher), the
 * author's notes and the real readers' feedback, what happens to the result and the budget. The engine resolves and checks the configuration as it is
 * typed: its problems are said next to their field, and the run starts only without any; the calls it may make are estimated as an interval, and so is
 * their money (each kind priced with the model the AI settings route its task to), against the run's own budget and the budgets of the book — a run over
 * one is said before it starts. Starting creates the run in the book and asks the autopilot to carry it out (`onStart`); a start the autopilot refuses
 * leaves the run saved, to be continued later.
 *
 * With `redo` the launcher is «Redo the loop» of the drafts of the Synopsis: it opens with the settings of the loop that made the draft (said at the top), with one round and
 * the result left as a draft, for the targets; the preset, the part of the book and the versions are the targets' and are not asked again, and every other setting can be changed
 * before it starts one run for each target (`onStartRedo`).
 */
export function EditorialRunDialog({ open, onOpenChange, book, entries, chapters, team, readers, language, saga, versions, auditors, prefill, onStart, redo, onStartRedo }: EditorialRunDialogProps | EditorialRedoDialogProps) {
  const { t, i18n } = useTranslation();
  const uid = useId();
  const money = useMoney();
  const settings = useSettingsStore((store) => store.settings);
  const context = useMemo<EditorialFormContext>(() => ({ entries, chapters, team, readers, ...(saga ? { saga } : {}), ...(language ? { language } : {}), ...(versions ? { versions } : {}), ...(auditors ? { auditors } : {}) }), [entries, chapters, team, readers, saga, language, versions, auditors]);
  const openingForm = () => (redo?.targets.length ? redoForm(redo.last, context, redo.targets[0]) : prefilledRunForm(context, prefill));
  const [form, setForm] = useState<EditorialRunForm>(openingForm);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [previewAt] = useState(() => new Date().toISOString());
  useEffect(() => {
    if (!open) return;
    setForm(openingForm());
    setOutcome(null);
    // A new form each time the launcher opens; the room it offers is the one it was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const change = (patch: Partial<EditorialRunForm>) => setForm((now) => ({ ...now, ...patch }));
  const toggle = (list: readonly string[], value: string, on: boolean) => (on ? [...list.filter((entry) => entry !== value), value] : list.filter((entry) => entry !== value));

  const lng = bookLanguage(language);
  const labeler = useMemo<ScopeLabeler>(() => {
    const options = lng ? { lng } : {};
    return {
      saga: () => t("editorialRuns.scopeLabel.saga", options),
      book: () => t("editorialRuns.scopeLabel.book", options),
      chapter: (number, title) => (title.trim() ? t("editorialRuns.scopeLabel.chapter", { ...options, number, title }) : t("editorialRuns.scopeLabel.chapterUntitled", { ...options, number })),
      scene: (number, title) => t("editorialRuns.scopeLabel.scene", { ...options, number, title }),
    };
  }, [t, lng]);

  const preset = editorialPreset(form.preset);
  const request = useMemo(() => requestOf(form, context, labeler), [form, context, labeler]);
  const resolved = useMemo(() => resolveEditorialConfig({ request, runId: PREVIEW_RUN_ID, now: previewAt, createdBy: "author", ...(language ? { defaultLanguage: language } : {}) }), [request, previewAt, language]);
  const problems = useMemo(() => resolved.problems.map(classifyProblem), [resolved]);
  const problemWords = (problem: ReturnType<typeof classifyProblem>) => t(`editorialRuns.problems.${problem.key}`, problem.values);
  const problemOf = (field: EditorialFormField): string | null => {
    const texts = problems.filter((problem) => problem.field === field && problem.item === undefined).map(problemWords);
    return texts.length ? texts.join(" ") : null;
  };
  // The targets (§3.1): the vote, and a target for each criterion of the rubric of the preset's level, each problem said next to its field.
  const rubric = rubricCriteriaOf(form.preset);
  const targetProblem = (key: string): string | null => {
    const texts = problems.filter((problem) => problem.field === "targets" && problem.key === key).map(problemWords);
    return texts.length ? texts.join(" ") : null;
  };
  const criterionProblem = (criterion: string): string | null => {
    const texts = problems.filter((problem) => problem.field === "targets" && problem.key === "criterionTarget" && problem.values.criterion === criterion).map(problemWords);
    return texts.length ? texts.join(" ") : null;
  };
  const feedbackProblemOf = (index: number, part: "text" | "quote"): string | null => {
    const texts = problems.filter((problem) => problem.field === "feedback" && problem.item === index && problem.part === part).map(problemWords);
    return texts.length ? texts.join(" ") : null;
  };
  const general = problems.filter((problem) => problem.field === "general" || (redo !== undefined && FIXED_BY_REDO.includes(problem.field))).map(problemWords);
  // The calls and the money of the run (§20, A41): the same calls, each kind priced with the model this browser's AI settings route its task to.
  const sizes = useMemo(() => (resolved.problems.length ? null : editorialEstimateSizes(resolved.config, { entries, chapters })), [resolved, entries, chapters]);
  const estimate = useMemo(() => (resolved.problems.length || !sizes ? null : estimateEditorialCalls(resolved.config, { auditWindows: sizes.auditWindows })), [resolved, sizes]);
  const models = useMemo(() => editorialEstimateModels(settings), [settings]);
  const cost = useMemo(() => (resolved.problems.length || !sizes ? null : estimateEditorialCost(resolved.config, { models, ...sizes, currency: money.display })), [resolved, sizes, models, money.display]);
  const runBudget = cost ? editorialBudgetOutlook(cost, { ...(resolved.config.limits.maxCost !== undefined ? { maxCost: resolved.config.limits.maxCost } : {}), currency: money.display }) : null;
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const moneyText = (value: number) => formatMoney(value, money.display, locale);
  const costRange = cost?.cost ? roundMoneyRange(cost.cost) : null;
  const redoTargets = redo?.targets ?? [];
  const redoCount = redoTargets.length;
  const many = redoCount > 1;
  const blocked = problems.length > 0 || (redo !== undefined && redoCount === 0);
  const lastLoop = redo?.last ? summarizeLastLoop(redo.last.config) : null;
  const lastDate = redo?.last ? formatDateTime(redo.last.createdAt) : "";
  const everyTargetIsAnEntry = redoTargets.every((target) => target.kind === "entry");
  const redoContext = everyTargetIsAnEntry ? {} : { context: "mixed" };
  // The estimate above is of one run: for several targets the calls and the money are said again multiplied, as the same estimate of each of them.
  const redoTotal = many && estimate
    ? t("editorialRuns.redo.many.line", {
      count: redoCount,
      ...redoContext,
      calls: estimate.min === estimate.max
        ? t("editorialRuns.redo.many.callsExact", { count: estimate.max * redoCount })
        : t("editorialRuns.redo.many.callsRange", { min: estimate.min * redoCount, max: estimate.max * redoCount }),
      cost: (() => {
        const total = cost?.cost ? roundMoneyRange({ min: cost.cost.min * redoCount, max: cost.cost.max * redoCount }) : null;
        if (!total) return t("editorialRuns.redo.many.costUnknown");
        return total.min === total.max ? t("editorialRuns.redo.many.costAbout", { amount: moneyText(total.max) }) : t("editorialRuns.redo.many.costRange", { min: moneyText(total.min), max: moneyText(total.max) });
      })(),
    })
    : null;

  const kinds = availableScopeKinds(form.preset, context);
  const scopeKind = kinds.includes(form.scopeKind) ? form.scopeKind : kinds[0];
  const chapterOptions = chapterChoices(context);
  const materializer = formMaterializer(form);
  // Every voice of each family: those the run may call, and the others with the reason (turned off, a file with problems, another workflow: A42).
  const families = (["provocateur", "guardian"] as const).map((family) => ({ family, key: family === "provocateur" ? "provocateurs" as const : "guardians" as const, ...teamChoices(form.preset, context, family) }));
  const guardiansOn = form.guardians.length > 0 && families[1].offered.some((profile) => form.guardians.includes(teamRef(profile)));
  const unavailableNote = (family: TeamFamily, code: "disabled" | "invalid" | "workflow", profile: TeamProfile) => (code === "workflow"
    ? t("editorialRuns.dialog.participants.unavailable.workflow", { list: profile.workflows.map((workflow) => t(`editorialRuns.dialog.participants.workflow.${workflow}`)).join(", ") })
    : t(`editorialRuns.dialog.participants.unavailable.${code}`, { page: t(`editorialRuns.dialog.participants.${family === "provocateur" ? "provocateurs" : "guardians"}`) }));
  const panel = offeredReaders(readers);
  const readersOn = panel.some((reader) => form.readers.includes(reader.slug));
  const comparable = form.preset === "version-comparison" ? versionChoices(context, request.scope.ref) : [];
  const auditorList = auditorChoices(form, context);
  // The notes of a chapter are those left on its prose: a planned chapter has none.
  const notesChapter = scopeKind === "chapter" ? chosenChapter(form, context) : undefined;
  const notesBlocked = Boolean(notesChapter && !notesChapter.written);
  const feedbackKeys = useRef(0);
  const addButton = useRef<HTMLButtonElement | null>(null);
  const [focusFeedback, setFocusFeedback] = useState<string | null>(null);
  useEffect(() => {
    if (!focusFeedback) return;
    if (focusFeedback === "add") addButton.current?.focus();
    else document.getElementById(focusFeedback)?.focus();
    setFocusFeedback(null);
  }, [focusFeedback]);
  const addFeedback = () => {
    const key = `fb${++feedbackKeys.current}`;
    setForm((now) => ({ ...now, feedback: [...now.feedback, { key, source: "author", name: "", text: "", quote: "", protect: false }] }));
    setFocusFeedback(`${uid}-feedback-${key}-source`);
  };
  const changeFeedback = (key: string, patch: Partial<EditorialFeedbackForm>) => setForm((now) => ({ ...now, feedback: now.feedback.map((item) => (item.key === key ? { ...item, ...patch } : item)) }));
  const removeFeedback = (key: string) => {
    setForm((now) => ({ ...now, feedback: now.feedback.filter((item) => item.key !== key) }));
    setFocusFeedback("add");
  };
  const uiChapterLabel = (number: number, title: string) => (title.trim() ? t("editorialRuns.scopeLabel.chapter", { number, title }) : t("editorialRuns.scopeLabel.chapterUntitled", { number }));
  const scopeProblem = problemOf("scope");

  const submit = async () => {
    if (blocked || submitting) return;
    setSubmitting(true);
    setOutcome(null);
    try {
      let result: EditorialRedoResult;
      if (redo) {
        if (!onStartRedo) return;
        result = await onStartRedo(redoRequests(form, redo.targets, context, labeler));
      } else if (onStart) {
        const started = await onStart(request);
        result = { ...(started.problems ? { problems: started.problems } : {}), ...(started.error ? { error: started.error } : {}), ...(started.runId ? { runIds: [started.runId] } : {}) };
      } else return;
      const saved = result.runIds?.length ?? 0;
      if (result.problems?.length) setOutcome({ kind: "refused", problems: result.problems });
      else if (result.error && saved > 0) setOutcome({ kind: "created", error: result.error, saved, total: redo ? redoCount : 1 });
      else if (result.error) setOutcome({ kind: "notCreated", error: result.error });
      else onOpenChange(false);
    } catch (error) {
      setOutcome({ kind: "notCreated", error: error instanceof Error ? error.message : String(error) });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && submitting) return; onOpenChange(next); }}>
      <DialogContent data-editorial-dialog="" className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {redo ? <RotateCcw className="h-5 w-5 text-primary" aria-hidden="true" /> : <Users className="h-5 w-5 text-primary" aria-hidden="true" />}
            {redo ? t("editorialRuns.redo.title") : t("editorialRuns.dialog.title")}
          </DialogTitle>
          <DialogDescription>{redo ? t("editorialRuns.redo.intro") : t("editorialRuns.dialog.intro")}</DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-5">
          {redo && (
            <>
              <div role="group" aria-labelledby={`${uid}-redo-for`} data-editorial-redo-targets="" className="min-w-0 space-y-1 rounded-lg border border-layer p-3">
                <p id={`${uid}-redo-for`} className="text-sm font-semibold">{t("editorialRuns.redo.for.title")}</p>
                <ul className="list-disc space-y-0.5 pl-5 text-sm">
                  {redo.targets.map((target, index) => {
                    const choice = target.kind === "entry" ? chapterOptions.find((option) => option.number === target.number) : undefined;
                    return (
                      <li key={`${target.kind === "entry" ? target.number : "book"}-${index}`} className="break-words">
                        {target.kind === "book"
                          ? t("editorialRuns.redo.for.book")
                          : choice?.title.trim() ? t("editorialRuns.redo.for.entry", { number: target.number, title: choice.title }) : t("editorialRuns.redo.for.entryUntitled", { number: target.number })}
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div role="group" aria-labelledby={`${uid}-redo-last`} data-editorial-redo-last="" className="min-w-0 space-y-2 rounded-lg border border-layer p-3">
                <p id={`${uid}-redo-last`} className="text-sm font-semibold">{t("editorialRuns.redo.last.title")}</p>
                {lastLoop ? (
                  <>
                    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                      <Fact term={t("editorialRuns.redo.last.preset")}>{t(`editorialRuns.preset.${lastLoop.preset}.label`, { defaultValue: lastLoop.preset })}</Fact>
                      <Fact term={t("editorialRuns.dialog.rounds.legend")}>{t(lastLoop.roundMode === "exact" ? "editorialRuns.redo.last.roundsExact" : "editorialRuns.redo.last.roundsUpTo", { count: lastLoop.rounds })}</Fact>
                      {lastLoop.readers > 0 && (
                        <Fact term={t("editorialRuns.redo.last.readerRounds")}>
                          {lastLoop.readerRounds === undefined ? t("editorialRuns.redo.last.readersEvery") : lastLoop.readerRounds === 0 ? t("editorialRuns.redo.last.readersNone") : t("editorialRuns.redo.last.readersFirst", { count: lastLoop.readerRounds })}
                        </Fact>
                      )}
                      <Fact term={t("editorialRuns.dialog.participants.provocateurs")}>{formatWhole(lastLoop.provocateurs)}</Fact>
                      <Fact term={t("editorialRuns.dialog.participants.guardians")}>{formatWhole(lastLoop.guardians)}</Fact>
                      <Fact term={t("editorialRuns.dialog.participants.readers")}>{formatWhole(lastLoop.readers)}</Fact>
                      <Fact term={t("editorialRuns.dialog.auditors.legend")}>{formatWhole(lastLoop.auditors)}</Fact>
                      <Fact term={t("editorialRuns.dialog.participants.researcher")}>{lastLoop.researcher ? t("editorialRuns.redo.last.yes") : t("editorialRuns.redo.last.no")}</Fact>
                      <Fact term={t("editorialRuns.redo.last.score")}>{voteText(lastLoop.score)}</Fact>
                      <Fact term={t("editorialRuns.dialog.apply.legend")}>{t(`editorialRuns.apply.${lastLoop.apply}.label`, { defaultValue: lastLoop.apply })}</Fact>
                      {lastDate && <Fact term={t("editorialRuns.redo.last.date")}>{lastDate}</Fact>}
                      {lastLoop.objective.trim() && <Fact term={t("editorialRuns.dialog.objective.label")} wide>{lastLoop.objective.trim()}</Fact>}
                    </dl>
                    <p className="text-sm text-muted-foreground">{t("editorialRuns.redo.last.settings")}</p>
                  </>
                ) : <p className="text-sm text-muted-foreground">{t("editorialRuns.redo.last.none")}</p>}
              </div>
            </>
          )}

          {!redo && (
            <Section legend={t("editorialRuns.dialog.preset.legend")} className="space-y-3">
              {PRESET_GROUPS.map((group) => (
                <fieldset key={group.id} className="min-w-0 space-y-2">
                  <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{t(`editorialRuns.presetGroup.${group.id}`)}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {group.presets.map((id: EditorialPresetId) => {
                      const sagaOnly = presetBlocked(id, context);
                      return (
                        <RadioCard
                          key={id}
                          id={`${uid}-preset-${id}`}
                          name={`${uid}-preset`}
                          checked={form.preset === id}
                          disabled={sagaOnly}
                          label={t(`editorialRuns.preset.${id}.label`)}
                          hint={sagaOnly ? t("editorialRuns.dialog.preset.sagaOnly") : t(`editorialRuns.preset.${id}.hint`)}
                          onChange={() => setForm((now) => withPreset(now, id, context))}
                        />
                      );
                    })}
                  </div>
                </fieldset>
              ))}
              <Problem id={`${uid}-preset-problem`} text={problemOf("preset")} />
            </Section>
          )}

          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${uid}-mode`} className="text-sm font-semibold">{t("editorialRuns.dialog.mode.label")}</Label>
            <select
              id={`${uid}-mode`}
              value={form.mode}
              className={cn(FIELD_CLASS, "sm:w-72")}
              aria-invalid={problemOf("mode") ? true : undefined}
              aria-describedby={describedBy(`${uid}-mode-hint`, `${uid}-mode-maker`, problemOf("mode") && `${uid}-mode-problem`)}
              onChange={(event) => change({ mode: event.target.value as EditorialRunForm["mode"] })}
            >
              {preset.modes.map((mode) => <option key={mode} value={mode}>{t(`editorialRuns.mode.${mode}.label`)}</option>)}
            </select>
            <p id={`${uid}-mode-hint`} className="text-xs text-muted-foreground">{t(`editorialRuns.mode.${form.mode}.hint`)}</p>
            <p id={`${uid}-mode-maker`} className="text-xs text-muted-foreground">
              {materializer === "brainstormer" ? t("editorialRuns.dialog.mode.brainstormer") : materializer === "ghostwriter" ? t("editorialRuns.dialog.mode.ghostwriter") : t("editorialRuns.dialog.mode.none")}
            </p>
            <Problem id={`${uid}-mode-problem`} text={problemOf("mode")} />
          </div>

          {!redo && (
            <Section legend={t("editorialRuns.dialog.scope.legend")}>
              {kinds.length > 1 && (
                <div className="flex flex-wrap gap-2">
                  {kinds.map((kind) => (
                    <label key={kind} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm", scopeKind === kind ? "border-primary bg-primary/5" : "border-layer")}>
                      <input type="radio" name={`${uid}-scope`} className="h-4 w-4 accent-primary" checked={scopeKind === kind} onChange={() => change({ scopeKind: kind, versions: [] })} />
                      {t(`editorialRuns.scopeKind.${kind}`)}
                    </label>
                  ))}
                </div>
              )}
              {kinds.length === 1 && (scopeKind === "book" || scopeKind === "saga") && <p className="text-sm">{t(`editorialRuns.scopeKind.${scopeKind}`)}</p>}
              {kinds.length === 0 && (
                <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.scope.none", { kinds: preset.scopes.map((kind) => lowerFirst(t(`editorialRuns.scopeKind.${kind}`))).join(", ") })}</p>
              )}
              {scopeKind === "chapter" && (
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor={`${uid}-chapter`} className="text-sm font-medium">{t("editorialRuns.dialog.scope.chapter")}</Label>
                  <select
                    id={`${uid}-chapter`}
                    value={form.chapter}
                    className={cn(FIELD_CLASS, "sm:max-w-md")}
                    aria-invalid={scopeProblem ? true : undefined}
                    aria-describedby={scopeProblem ? `${uid}-scope-problem` : undefined}
                    onChange={(event) => change({ chapter: event.target.value, versions: [] })}
                  >
                    <option value="">{t("editorialRuns.dialog.scope.chooseChapter")}</option>
                    {chapterOptions.map((choice) => {
                      const label = uiChapterLabel(choice.number, choice.title);
                      return <option key={choice.number} value={String(choice.number)}>{choice.written ? t("editorialRuns.dialog.scope.written", { label }) : t("editorialRuns.dialog.scope.planned", { label })}</option>;
                    })}
                  </select>
                </div>
              )}
              {scopeKind === "scene" && (
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor={`${uid}-scene`} className="text-sm font-medium">{t("editorialRuns.dialog.scope.scene")}</Label>
                  <select
                    id={`${uid}-scene`}
                    value={form.scene}
                    className={cn(FIELD_CLASS, "sm:max-w-md")}
                    aria-invalid={scopeProblem ? true : undefined}
                    aria-describedby={scopeProblem ? `${uid}-scope-problem` : undefined}
                    onChange={(event) => change({ scene: event.target.value, versions: [] })}
                  >
                    <option value="">{t("editorialRuns.dialog.scope.chooseScene")}</option>
                    {chapters.filter((chapter) => chapter.scenes.length > 0).map((chapter) => (
                      <optgroup key={chapter.slug} label={uiChapterLabel(chapter.number, chapter.title)}>
                        {chapter.scenes.map((scene) => <option key={scene.slug} value={`${chapter.slug}#${scene.slug}`}>{scene.title || scene.slug}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>
              )}
              <Problem id={`${uid}-scope-problem`} text={scopeProblem} />
            </Section>
          )}

          {!redo && form.preset === "version-comparison" && (
            <Section legend={t("editorialRuns.dialog.versions.legend")}>
              <CheckRow id={`${uid}-version-current`} label={t("editorialRuns.dialog.versions.current")} checked disabled onChange={() => undefined} />
              {comparable.length === 0
                ? <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.versions.none")}</p>
                : comparable.map((version, index) => (
                  <CheckRow key={version.id} id={`${uid}-version-${index}`} label={version.label} checked={form.versions.includes(version.id)} onChange={(on) => change({ versions: toggle(form.versions, version.id, on) })} />
                ))}
              <Problem id={`${uid}-versions-problem`} text={problemOf("versions")} />
            </Section>
          )}

          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${uid}-objective`} className="text-sm font-semibold">{t("editorialRuns.dialog.objective.label")}</Label>
            <Textarea
              id={`${uid}-objective`}
              rows={3}
              value={form.objective}
              aria-invalid={problemOf("objective") ? true : undefined}
              aria-describedby={describedBy(`${uid}-objective-hint`, `${uid}-objective-count`, problemOf("objective") && `${uid}-objective-problem`)}
              onChange={(event) => change({ objective: event.target.value })}
            />
            <p id={`${uid}-objective-hint`} className="text-xs text-muted-foreground">{t("editorialRuns.dialog.objective.hint", { max: formatWhole(EDITORIAL_OBJECTIVE_MAX_CHARS) })}</p>
            <p id={`${uid}-objective-count`} className="text-xs text-muted-foreground">{t("editorialRuns.dialog.objective.count", { length: formatWhole(form.objective.trim().length), max: formatWhole(EDITORIAL_OBJECTIVE_MAX_CHARS) })}</p>
            <Problem id={`${uid}-objective-problem`} text={problemOf("objective")} />
          </div>

          <Section legend={t("editorialRuns.dialog.rounds.legend")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberSelect id={`${uid}-rounds`} label={t("editorialRuns.dialog.rounds.count")} value={form.rounds} min={1} max={EDITORIAL_MAX_ROUNDS} hint={t("editorialRuns.dialog.rounds.countHint", { max: EDITORIAL_MAX_ROUNDS })} problem={problemOf("rounds")} onChange={(value) => change({ rounds: value })} />
              <div className="grid gap-2">
                <RadioCard id={`${uid}-round-up-to`} name={`${uid}-round-mode`} checked={form.roundMode === "up-to"} label={t("editorialRuns.dialog.rounds.upTo")} hint={t("editorialRuns.dialog.rounds.upToHint")} onChange={() => change({ roundMode: "up-to" })} />
                <RadioCard id={`${uid}-round-exact`} name={`${uid}-round-mode`} checked={form.roundMode === "exact"} label={t("editorialRuns.dialog.rounds.exact")} hint={t("editorialRuns.dialog.rounds.exactHint")} onChange={() => change({ roundMode: "exact" })} />
              </div>
            </div>
            <CheckRow
              id={`${uid}-final`}
              label={t("editorialRuns.dialog.rounds.final")}
              hint={materializer ? t("editorialRuns.dialog.rounds.finalHint") : t("editorialRuns.dialog.rounds.finalNone")}
              checked={materializer !== null && form.forceFinalDecision}
              disabled={materializer === null}
              onChange={(checked) => change({ forceFinalDecision: checked })}
            />
            <div className="sm:max-w-sm">
              <NumberSelect
                id={`${uid}-reader-rounds`}
                label={t("editorialRuns.dialog.rounds.readerRounds")}
                value={form.readerRounds}
                min={0}
                max={EDITORIAL_MAX_ROUNDS}
                emptyLabel={t("editorialRuns.dialog.rounds.readerRoundsPlaceholder")}
                hint={readersOn ? t("editorialRuns.dialog.rounds.readerRoundsHint", { max: EDITORIAL_MAX_ROUNDS }) : t("editorialRuns.dialog.participants.noReaders")}
                disabled={!readersOn}
                problem={problemOf("readerRounds")}
                onChange={(value) => change({ readerRounds: value })}
              />
            </div>
          </Section>

          <Section legend={t("editorialRuns.dialog.targets.legend")}>
            <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.targets.hint")}</p>
            <div className="sm:max-w-sm">
              <NumberSelect id={`${uid}-target-score`} label={t("editorialRuns.dialog.targets.score")} value={form.targetScore} min={1} max={10} step={0.5} emptyLabel={t("editorialRuns.dialog.targets.scorePlaceholder", { score: resolved.config.targets.score })} hint={t("editorialRuns.dialog.targets.scoreHint")} problem={targetProblem("targetScore")} onChange={(value) => change({ targetScore: value })} />
            </div>
            {rubric.length > 0 ? (
              <fieldset data-editorial-criteria-targets="" className="min-w-0 space-y-1">
                <legend className="text-sm font-medium">{t("editorialRuns.dialog.targets.criteria")}</legend>
                <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.targets.criteriaHint")}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {rubric.map((criterion) => (
                    <NumberSelect
                      key={criterion}
                      id={`${uid}-target-${criterion}`}
                      label={t(`editorialRuns.criterion.${criterion}`, { defaultValue: criterion.replace(/_/g, " ") })}
                      value={form.criteriaTargets[criterion] ?? ""}
                      min={1}
                      max={10}
                      step={0.5}
                      emptyLabel={t("editorialRuns.dialog.targets.none")}
                      problem={criterionProblem(criterion)}
                      onChange={(value) => change({ criteriaTargets: { ...form.criteriaTargets, [criterion]: value } })}
                    />
                  ))}
                </div>
              </fieldset>
            ) : <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.targets.noRubric")}</p>}
          </Section>

          <Section legend={t("editorialRuns.dialog.participants.legend")}>
            <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.participants.hint")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {families.map(({ family, key, offered, unavailable }) => (
                <fieldset key={family} className="min-w-0 space-y-1" data-editorial-family={family}>
                  <legend className="text-sm font-medium">{t(`editorialRuns.dialog.participants.${key}`)}</legend>
                  <p className="text-xs text-muted-foreground">{t(`editorialRuns.dialog.participants.${key}Hint`)}</p>
                  {offered.length === 0 && <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.participants.noneOfGroup")}</p>}
                  {offered.map((profile) => (
                    <CheckRow key={profile.id} id={`${uid}-${family}-${profile.slug}`} label={profile.name} hint={profile.mandate} checked={form[key].includes(teamRef(profile))} onChange={(on) => change(family === "provocateur" ? { provocateurs: toggle(form.provocateurs, teamRef(profile), on) } : { guardians: toggle(form.guardians, teamRef(profile), on) })} />
                  ))}
                  {unavailable.map(({ profile, code }) => (
                    <CheckRow key={profile.id} id={`${uid}-${family}-${profile.slug}`} label={profile.name} hint={profile.mandate} note={unavailableNote(family, code, profile)} checked={false} disabled onChange={() => undefined} />
                  ))}
                </fieldset>
              ))}
            </div>
            <CheckRow id={`${uid}-guardian-dialogue`} label={t("editorialRuns.dialog.participants.guardianDialogue")} hint={t("editorialRuns.dialog.participants.guardianDialogueHint")} checked={guardiansOn && form.guardianDialogue} disabled={!guardiansOn} onChange={(checked) => change({ guardianDialogue: checked })} />
            <fieldset className="min-w-0 space-y-1">
              <legend className="text-sm font-medium">{t("editorialRuns.dialog.participants.readers")}</legend>
              <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.participants.readersHint")}</p>
              {panel.length === 0
                ? <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.participants.noReaders")}</p>
                : <div className="grid gap-x-4 sm:grid-cols-2">{panel.map((reader) => (
                  <CheckRow key={reader.id} id={`${uid}-reader-${reader.slug}`} label={reader.name} hint={reader.description} checked={form.readers.includes(reader.slug)} onChange={(on) => change({ readers: toggle(form.readers, reader.slug, on) })} />
                ))}</div>}
              {readersOn && <CheckRow id={`${uid}-idea-review`} label={t("editorialRuns.dialog.participants.ideaReview")} hint={t("editorialRuns.dialog.participants.ideaReviewHint")} checked={form.readerIdeaReview} onChange={(checked) => change({ readerIdeaReview: checked })} />}
            </fieldset>
            {auditors && <fieldset data-editorial-auditors="" className="min-w-0 space-y-1">
              <legend className="text-sm font-medium">{t("editorialRuns.dialog.auditors.legend")}</legend>
              <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.auditors.hint")}</p>
              {auditorList.offered.length === 0
                ? <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.auditors.none")}</p>
                : <div className="grid gap-x-4 sm:grid-cols-2">{auditorList.offered.map(({ profile, byName }) => {
                  const chosen = form.auditors.includes(profile.id);
                  return (
                    <CheckRow
                      key={profile.id}
                      id={`${uid}-auditor-${profile.slug}`}
                      label={profile.name}
                      hint={[profile.description, byName ? t("editorialRuns.dialog.auditors.notInLoop") : ""].filter(Boolean).join(" ")}
                      checked={chosen}
                      onChange={(on) => change({ auditors: toggle(form.auditors, profile.id, on) })}
                    />
                  );
                })}</div>}
              {auditorList.unavailable.length > 0 && (
                <details className="rounded-lg border border-layer">
                  <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("editorialRuns.dialog.auditors.unavailable", { count: auditorList.unavailable.length })}</summary>
                  <ul className="space-y-1.5 px-3 pb-3 text-sm">
                    {auditorList.unavailable.map((entry) => (
                      <li key={entry.id} data-auditor-unavailable={entry.id}>
                        <span className="font-medium">{entry.name}</span>: {t(`editorialRuns.auditorSkip.${entry.reason}`)}
                        {entry.detail && <span className="block break-words text-xs text-muted-foreground">{entry.detail}</span>}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </fieldset>}
            <CheckRow id={`${uid}-researcher`} label={t("editorialRuns.dialog.participants.researcher")} hint={t("editorialRuns.dialog.participants.researcherHint")} checked={form.researcher} onChange={(checked) => change({ researcher: checked })} />
            {form.researcher && (
              <div className="grid gap-3 sm:grid-cols-2">
                <NumberSelect id={`${uid}-research-max`} label={t("editorialRuns.dialog.participants.researchMax")} value={form.researchMax} min={0} max={EDITORIAL_MAX_RESEARCH} hint={t("editorialRuns.dialog.participants.researchMaxHint", { max: EDITORIAL_MAX_RESEARCH })} problem={problemOf("research")} onChange={(value) => change({ researchMax: value })} />
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor={`${uid}-depth`} className="text-sm font-medium">{t("editorialRuns.dialog.participants.depth")}</Label>
                  <select id={`${uid}-depth`} value={form.researchDepth} className={FIELD_CLASS} onChange={(event) => change({ researchDepth: event.target.value as EditorialRunForm["researchDepth"] })}>
                    {RESEARCH_DEPTHS.map((depth) => <option key={depth} value={depth}>{t(`editorialRuns.depth.${depth}`)}</option>)}
                  </select>
                </div>
              </div>
            )}
            <Problem id={`${uid}-participants-problem`} text={problemOf("participants")} />
          </Section>

          <Section legend={t("editorialRuns.dialog.inputs.legend")}>
            <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.inputs.hint")}</p>
            {scopeKind === "chapter" && (
              <CheckRow
                id={`${uid}-annotations`}
                label={t("editorialRuns.dialog.inputs.annotations")}
                hint={notesBlocked ? t("editorialRuns.dialog.inputs.annotationsUnwritten") : t("editorialRuns.dialog.inputs.annotationsHint")}
                checked={form.annotations && !notesBlocked}
                disabled={notesBlocked}
                onChange={(checked) => change({ annotations: checked })}
              />
            )}
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("editorialRuns.dialog.inputs.feedback")}</p>
              {form.feedback.length === 0 && <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.inputs.empty")}</p>}
              {form.feedback.length > 0 && (
                <ol className="space-y-3">
                  {form.feedback.map((item, index) => {
                    const id = `${uid}-feedback-${item.key}`;
                    const textProblem = feedbackProblemOf(index, "text");
                    const quoteProblem = feedbackProblemOf(index, "quote");
                    return (
                      <li key={item.key}>
                        <fieldset data-editorial-feedback={index + 1} className="min-w-0 space-y-2 rounded-lg border border-layer p-3">
                          <legend className="px-1 text-sm font-medium">{t("editorialRuns.dialog.inputs.item", { number: index + 1 })}</legend>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="flex min-w-0 flex-col gap-1">
                              <Label htmlFor={`${id}-source`} className="text-sm font-medium">{t("editorialRuns.dialog.inputs.source")}</Label>
                              <select id={`${id}-source`} value={item.source} className={FIELD_CLASS} onChange={(event) => changeFeedback(item.key, { source: event.target.value === "real-reader" ? "real-reader" : "author" })}>
                                <option value="author">{t("editorialRuns.dialog.inputs.sourceAuthor")}</option>
                                <option value="real-reader">{t("editorialRuns.dialog.inputs.sourceReader")}</option>
                              </select>
                            </div>
                            <div className="flex min-w-0 flex-col gap-1">
                              <Label htmlFor={`${id}-name`} className="text-sm font-medium">{t("editorialRuns.dialog.inputs.name")}</Label>
                              <Input id={`${id}-name`} type="text" autoComplete="off" value={item.name} placeholder={t("editorialRuns.dialog.inputs.namePlaceholder")} className="h-11 sm:h-9" onChange={(event) => changeFeedback(item.key, { name: event.target.value })} />
                            </div>
                          </div>
                          <div className="flex min-w-0 flex-col gap-1">
                            <Label htmlFor={`${id}-text`} className="text-sm font-medium">{t("editorialRuns.dialog.inputs.text")}</Label>
                            <Textarea id={`${id}-text`} rows={3} value={item.text} aria-invalid={textProblem ? true : undefined} aria-describedby={textProblem ? `${id}-text-problem` : undefined} onChange={(event) => changeFeedback(item.key, { text: event.target.value })} />
                            <Problem id={`${id}-text-problem`} text={textProblem} />
                          </div>
                          <div className="flex min-w-0 flex-col gap-1">
                            <Label htmlFor={`${id}-quote`} className="text-sm font-medium">{t("editorialRuns.dialog.inputs.quote")}</Label>
                            <Textarea id={`${id}-quote`} rows={2} value={item.quote} aria-invalid={quoteProblem ? true : undefined} aria-describedby={describedBy(`${id}-quote-hint`, quoteProblem && `${id}-quote-problem`)} onChange={(event) => changeFeedback(item.key, { quote: event.target.value })} />
                            <p id={`${id}-quote-hint`} className="text-xs text-muted-foreground">{t("editorialRuns.dialog.inputs.quoteHint")}</p>
                            <Problem id={`${id}-quote-problem`} text={quoteProblem} />
                          </div>
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <CheckRow id={`${id}-protect`} label={t("editorialRuns.dialog.inputs.protect")} hint={t("editorialRuns.dialog.inputs.protectHint")} checked={item.protect} onChange={(checked) => changeFeedback(item.key, { protect: checked })} />
                            <Button type="button" size="sm" variant="ghost" className="self-start" onClick={() => removeFeedback(item.key)}>
                              <Trash2 className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.dialog.inputs.remove", { number: index + 1 })}
                            </Button>
                          </div>
                        </fieldset>
                      </li>
                    );
                  })}
                </ol>
              )}
              <Button ref={addButton} type="button" size="sm" variant="outline" disabled={form.feedback.length >= EDITORIAL_FEEDBACK_MAX} aria-describedby={form.feedback.length >= EDITORIAL_FEEDBACK_MAX ? `${uid}-feedback-max` : undefined} onClick={addFeedback}>
                <Plus className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.dialog.inputs.add")}
              </Button>
              {form.feedback.length >= EDITORIAL_FEEDBACK_MAX && <p id={`${uid}-feedback-max`} className="text-xs text-muted-foreground">{t("editorialRuns.dialog.inputs.max", { max: EDITORIAL_FEEDBACK_MAX })}</p>}
              <Problem id={`${uid}-feedback-problem`} text={problemOf("feedback")} />
            </div>
          </Section>

          <Section legend={t("editorialRuns.dialog.apply.legend")}>
            <div className="grid gap-2 sm:grid-cols-2">
              {APPLY_POLICIES.map((policy) => (
                <RadioCard key={policy} id={`${uid}-apply-${policy}`} name={`${uid}-apply`} checked={form.apply === policy} label={t(`editorialRuns.apply.${policy}.label`)} hint={t(`editorialRuns.apply.${policy}.hint`)} onChange={() => change({ apply: policy })} />
              ))}
            </div>
            <Problem id={`${uid}-apply-problem`} text={problemOf("apply")} />
          </Section>

          <Section legend={t("editorialRuns.dialog.budget.legend")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField id={`${uid}-max-calls`} label={t("editorialRuns.dialog.budget.maxCalls")} value={form.maxCalls} hint={t("editorialRuns.dialog.budget.maxCallsHint", { max: formatWhole(EDITORIAL_MAX_CALLS) })} problem={problemOf("maxCalls")} onChange={(value) => change({ maxCalls: value })} />
              <TextField id={`${uid}-max-cost`} label={t("editorialRuns.dialog.budget.maxCost", { currency: money.display })} value={form.maxCost} placeholder={t("editorialRuns.dialog.budget.maxCostPlaceholder")} hint={t("editorialRuns.dialog.budget.maxCostHint")} problem={problemOf("maxCost")} onChange={(value) => change({ maxCost: value })} />
            </div>
          </Section>

          <div role="status" aria-labelledby={`${uid}-estimate-title`} data-editorial-estimate="" className="space-y-1 rounded-lg border border-layer bg-muted/40 p-3 text-sm">
            <p id={`${uid}-estimate-title`} className="font-semibold">{t("editorialRuns.dialog.estimate.title")}</p>
            {estimate ? (
              <>
                <p>{estimate.min === estimate.max ? t("editorialRuns.dialog.estimate.exact", { count: estimate.max }) : t("editorialRuns.dialog.estimate.range", { min: estimate.min, max: estimate.max })}</p>
                {estimate.overLimit && <p data-editorial-over-limit="" className="font-medium text-amber-900 dark:text-amber-200">{t("editorialRuns.dialog.estimate.overLimit", { max: estimate.max, limit: resolved.config.limits.maxCalls })}</p>}
                {cost && (costRange
                  ? <p data-editorial-cost="">{costRange.min === costRange.max ? t("editorialRuns.dialog.estimate.costAbout", { amount: moneyText(costRange.max) }) : t("editorialRuns.dialog.estimate.cost", { min: moneyText(costRange.min), max: moneyText(costRange.max) })}</p>
                  : <p data-editorial-cost="unknown">{t("editorialRuns.dialog.estimate.costUnknown", { tasks: cost.unpriced.map((task) => t(`editorialRuns.dialog.estimate.task.${task}`, { defaultValue: task })).join(", ") })}</p>)}
                {redoTotal && (
                  <>
                    <p data-editorial-redo-total="" className="font-medium">{redoTotal}</p>
                    <p className="text-xs text-muted-foreground">{t("editorialRuns.redo.many.perRun")}</p>
                  </>
                )}
                {runBudget && (
                  <p data-editorial-run-budget={runBudget.kind} className={cn(runBudget.kind === "may-stop" || runBudget.kind === "stops" ? "font-medium text-amber-900 dark:text-amber-200" : "")}>
                    {t(`editorialRuns.dialog.estimate.runBudget.${runBudget.kind === "may-stop" ? "mayStop" : runBudget.kind}`, { limit: moneyText(runBudget.limit) })}
                  </p>
                )}
                {cost && <p className="text-xs text-muted-foreground">{t(book.autopilotHost === "server" ? "editorialRuns.dialog.estimate.basisServer" : "editorialRuns.dialog.estimate.basis")}</p>}
              </>
            ) : <p className="text-muted-foreground">{t("editorialRuns.dialog.estimate.pending")}</p>}
          </div>
          {/* The book's budgets (and the budget of all books) against the same estimate: what is left, and whether the run fits, before it starts. */}
          {cost && <BudgetOutlook bookId={book.id} cost={cost.cost ? { min: cost.cost.min, max: cost.cost.max } : null} currency={money.display} />}

          {blocked && (
            <div id={`${uid}-problems`} className="space-y-1 text-sm font-medium text-destructive">
              <p>{t("editorialRuns.dialog.problems")}</p>
              {general.length > 0 && <ul className="list-disc space-y-0.5 pl-5">{general.map((text) => <li key={text}>{text}</li>)}</ul>}
            </div>
          )}

          {outcome?.kind === "created" && (
            <Alert data-editorial-outcome="created">
              <AlertDescription className="space-y-1">
                {!many
                  ? <p>{t("editorialRuns.dialog.createdNotStarted", { error: outcome.error })}</p>
                  : outcome.saved < outcome.total
                    ? <p>{t("editorialRuns.redo.createdPartial", { saved: outcome.saved, total: outcome.total, error: outcome.error })}</p>
                    : <p>{t("editorialRuns.redo.createdNotStarted", { count: outcome.total, error: outcome.error })}</p>}
                <p>{!many ? t("editorialRuns.dialog.continueLater") : outcome.saved < outcome.total ? t("editorialRuns.redo.continueLaterPartial") : t("editorialRuns.redo.continueLater")}</p>
              </AlertDescription>
            </Alert>
          )}
          {outcome?.kind === "notCreated" && (
            <Alert variant="destructive" data-editorial-outcome="not-created"><AlertDescription>{many ? t("editorialRuns.redo.notCreated", { count: redoCount, error: outcome.error }) : t("editorialRuns.dialog.notCreated", { error: outcome.error })}</AlertDescription></Alert>
          )}
          {outcome?.kind === "refused" && (
            <Alert variant="destructive" data-editorial-outcome="refused"><AlertDescription>{t(many ? "editorialRuns.redo.refused" : "editorialRuns.dialog.refused", { problems: outcome.problems.map((problem) => problemWords(classifyProblem(problem))).join(" ") })}</AlertDescription></Alert>
          )}
        </div>

        <DialogFooter className="gap-2">
          {outcome?.kind === "created" ? (
            <Button type="button" data-editorial-close="" onClick={() => onOpenChange(false)}>{t("editorialRuns.dialog.close")}</Button>
          ) : (
            <>
              <Button type="button" variant="ghost" disabled={submitting} onClick={() => onOpenChange(false)}>{t("editorialRuns.dialog.cancel")}</Button>
              <Button type="button" data-editorial-start="" disabled={blocked || submitting} aria-describedby={blocked ? `${uid}-problems` : undefined} onClick={() => void submit()}>
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                {submitting ? t("editorialRuns.dialog.starting") : redo ? (many ? t("editorialRuns.redo.startMany", { count: redoCount, ...redoContext }) : t("editorialRuns.redo.start")) : t("editorialRuns.dialog.start")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default EditorialRunDialog;
