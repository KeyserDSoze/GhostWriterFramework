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
import { approximateTokens, editorialEstimateModels, editorialEstimateSizes, editorialReadsLines } from "@/editorial/moneyEstimate";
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
import {
  chapterBatchOffered,
  chapterBatchRequests,
  chapterBatchTargets,
  chapterRange,
  chosenBatchNumbers,
  compactRanges,
  consecutiveChapters,
  withChapterDesignForAll,
  type ChapterBatchMode,
} from "@/editorial/chapterBatch";
import { listProblems } from "@/editorial/problemList";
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
  /**
   * Creates one run for each request (all with the settings of the form, the chapter the only difference) and has the autopilot carry them out one after the other: what «Some
   * chapters» and «All the chapters» start for a preset that works on a chapter. The answer is the one of `onStartRedo`. Absent: the launcher works on one chapter at a time.
   */
  onStartMany?: (requests: EditorialRunRequest[]) => Promise<EditorialRedoResult>;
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
  onStartMany?: undefined;
}

type Outcome = { kind: "created"; error: string; saved: number; total: number } | { kind: "notCreated"; error: string } | { kind: "refused"; problems: string[] } | null;

/** The fields of the launcher a target fixes: in redo mode they have no section of their own, so what the engine says of them is said under the form. */
const FIXED_BY_REDO: readonly EditorialFormField[] = ["preset", "scope", "versions"];

/** What a button of the launcher needs to be reached by a finger: 44 px, and the compact size of the screen of a desk. */
const TOUCH_BUTTON = "h-11 sm:h-9";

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

function toggleNumber(list: readonly number[], number: number, on: boolean): number[] {
  return on ? [...list.filter((entry) => entry !== number), number] : list.filter((entry) => entry !== number);
}

function Problem({ id, text }: { id: string; text: string | null }) {
  return text ? <p id={id} className="text-xs font-medium text-destructive">{text}</p> : null;
}

function TextField({ id, label, value, hint, problem, placeholder, note, disabled = false, onChange }: { id: string; label: string; value: string; hint?: string; problem: string | null; placeholder?: string; /** The id of a text that also describes the field (not an error of it). */ note?: string | false; disabled?: boolean; onChange: (value: string) => void }) {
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
        aria-describedby={describedBy(hint && `${id}-hint`, problem && `${id}-problem`, note)}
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
      <input id={id} type="radio" name={name} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={checked} disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} onChange={onChange} />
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

/** A section of the form; with an `id` it can be given the focus (it is where a problem that has no single field leads to). */
function Section({ legend, children, className, id }: { legend: string; children: ReactNode; className?: string; id?: string }) {
  return (
    <fieldset id={id} tabIndex={id ? -1 : undefined} className={cn("min-w-0 space-y-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}>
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
 *
 * A preset that works on a chapter and nothing else goes over «this chapter», «some chapters» or «all the chapters» (`onStartMany`): one run for each, all with the settings of the form,
 * carried out one after the other. The estimate is of one run and, for several, said again for all of them before the start; the loop of the whole Synopsis says it makes the structure
 * of the book and leads to the design of every chapter.
 */
export function EditorialRunDialog({ open, onOpenChange, book, entries, chapters, team, readers, language, saga, versions, auditors, prefill, onStart, onStartMany, redo, onStartRedo }: EditorialRunDialogProps | EditorialRedoDialogProps) {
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
  const [chapterMode, setChapterMode] = useState<ChapterBatchMode>("one");
  const [picked, setPicked] = useState<number[]>([]);
  const [range, setRange] = useState({ from: "", to: "" });
  const [switched, setSwitched] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const modeGroup = useRef<HTMLFieldSetElement | null>(null);
  useEffect(() => {
    if (!open) return;
    setForm(openingForm());
    setOutcome(null);
    setChapterMode("one");
    setPicked([]);
    setRange({ from: "", to: "" });
    setSwitched(false);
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
  // Several chapters: the estimate is of one run, for the first chapter, and said again for all of them; the single start is the one a single chapter has.
  const batchOffered = !redo && onStartMany !== undefined && chapterBatchOffered(form.preset, context);
  const batchTargets = useMemo(() => chapterBatchTargets(form.preset, context), [form.preset, context]);
  const batchMode: ChapterBatchMode = batchOffered ? chapterMode : "one";
  const batching = batchMode !== "one";
  const batchNumbers = useMemo(() => chosenBatchNumbers(batchMode, picked, batchTargets), [batchMode, picked, batchTargets]);
  const previewForm = useMemo<EditorialRunForm>(() => (batching ? { ...form, scopeKind: "chapter", chapter: batchNumbers.length ? String(batchNumbers[0]) : "", scene: "", versions: [] } : form), [form, batching, batchNumbers]);
  const request = useMemo(() => requestOf(previewForm, context, labeler), [previewForm, context, labeler]);
  const resolved = useMemo(() => resolveEditorialConfig({ request, runId: PREVIEW_RUN_ID, now: previewAt, createdBy: "author", ...(language ? { defaultLanguage: language } : {}) }), [request, previewAt, language]);
  const problems = useMemo(() => resolved.problems.map(classifyProblem), [resolved]);
  // A problem of a list of participants says which list it is (the Provocateurs, the readers…), not only that there are too many.
  const problemWords = (problem: ReturnType<typeof classifyProblem>) => t(`editorialRuns.problems.${problem.key}`, typeof problem.values.kind === "string" ? { ...problem.values, kind: t(`editorialRuns.problems.kinds.${problem.values.kind}`, { defaultValue: problem.values.kind }) } : problem.values);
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
  // With no limit on the calls and none on the money a run stops only by its rounds and the Director: said once, calmly, under the estimate (a field that is wrong says what is wrong instead).
  const noLimits = form.maxCalls.trim() === "" && form.maxCost.trim() === "";
  // What is wrong, in words, for the lead sentence of a disabled start: each problem with the field it is about. In redo mode the fields the targets fix have no place in the form, and a problem
  // of «Choose at least one chapter» exists only where the chapters are chosen. What has no field is text; the others lead to theirs.
  const problemLines = (() => {
    const lines: Array<{ field: EditorialFormField; text: string; id?: string; problem: ReturnType<typeof classifyProblem> | null }> = problems.map((problem) => {
      const fixed = redo !== undefined && FIXED_BY_REDO.includes(problem.field);
      const id = problem.item !== undefined ? `${problem.item}:${problem.part ?? ""}` : problem.key === "criterionTarget" ? String(problem.values.criterion) : undefined;
      return { field: fixed ? "general" : problem.field, problem, ...(id !== undefined ? { id } : {}), text: !fixed && batching && problem.field === "scope" ? t("editorialRuns.dialog.chapters.noneChosen") : problemWords(problem) };
    });
    if (batching && batchNumbers.length === 0 && !lines.some((line) => line.field === "scope")) lines.push({ field: "scope", problem: null, text: t("editorialRuns.dialog.chapters.noneChosen") });
    return listProblems(lines);
  })();
  type ProblemLine = (typeof problemLines.shown)[number];
  const problemName = (line: ProblemLine): string | null => {
    if (line.field === "general") return null;
    if (line.field === "feedback" && line.problem?.item !== undefined) return t("editorialRuns.dialog.inputs.item", { number: line.problem.item + 1 });
    if (line.field === "targets") return line.problem?.key === "criterionTarget" ? t(`editorialRuns.criterion.${String(line.problem.values.criterion)}`, { defaultValue: String(line.problem.values.criterion).replace(/_/g, " ") }) : t("editorialRuns.dialog.problemField.targetScore");
    return t(`editorialRuns.dialog.problemField.${line.field}`);
  };
  // The field a problem is about, found when the author asks for it (the form is as it is then); a section stands in for what has no single field, or is not there.
  const fieldOfProblem = (line: ProblemLine): HTMLElement | null => {
    const byId = (id: string) => document.getElementById(id);
    const inside = (id: string, selector: string) => byId(id)?.querySelector<HTMLElement>(selector) ?? null;
    const section = (name: string) => byId(`${uid}-section-${name}`);
    const key = line.problem?.key;
    switch (line.field) {
      case "preset": return byId(`${uid}-preset-${form.preset}`) ?? section("preset");
      case "mode": return byId(`${uid}-mode`);
      case "scope": return batchMode === "some" ? inside(`${uid}-chapter-list`, "input[type=checkbox]") ?? section("scope") : byId(`${uid}-chapter`) ?? byId(`${uid}-scene`) ?? section("scope");
      case "versions": return inside(`${uid}-section-versions`, "input:not(:disabled)") ?? section("versions");
      case "objective": return byId(`${uid}-objective`);
      case "rounds": return byId(key === "roundMode" ? `${uid}-round-${form.roundMode === "exact" ? "exact" : "up-to"}` : `${uid}-rounds`) ?? section("rounds");
      case "readerRounds": return byId(`${uid}-reader-rounds`) ?? section("rounds");
      case "participants": {
        const kind = key === "tooMany" ? line.problem?.values.kind : undefined;
        const list = kind === "provocateurs" ? "family-provocateur" : kind === "guardians" ? "family-guardian" : kind === "readers" ? "readers" : kind === "auditors" ? "auditors" : null;
        return (list && (inside(`${uid}-${list}`, "input:checked") ?? inside(`${uid}-${list}`, "input:not(:disabled)"))) || section("participants");
      }
      case "research": return byId(key === "depth" ? `${uid}-depth` : `${uid}-research-max`) ?? byId(`${uid}-researcher`);
      case "apply": return byId(`${uid}-apply-${form.apply}`) ?? section("apply");
      case "maxCalls": return byId(`${uid}-max-calls`);
      case "maxCost": return byId(`${uid}-max-cost`);
      case "targets": return byId(key === "criterionTarget" ? `${uid}-target-${String(line.problem?.values.criterion)}` : `${uid}-target-score`) ?? section("targets");
      case "feedback": {
        const item = line.problem?.item !== undefined ? form.feedback[line.problem.item] : undefined;
        return item ? byId(`${uid}-feedback-${item.key}-${line.problem?.part === "quote" ? "quote" : "text"}`) : byId(`${uid}-feedback-add`) ?? section("inputs");
      }
      default: return null;
    }
  };
  const goToProblem = (line: ProblemLine) => {
    const target = fieldOfProblem(line);
    // A field that is off (the readers' rounds with no readers) cannot take the focus: its section does.
    const reachable = target && !(target as HTMLInputElement).disabled ? target : null;
    reachable?.focus();
  };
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
  const runCount = redo ? redoCount : batching ? batchNumbers.length : 1;
  const many = runCount > 1;
  const blocked = problems.length > 0 || (redo !== undefined && redoCount === 0) || (batching && batchNumbers.length === 0);
  const lastLoop = redo?.last ? summarizeLastLoop(redo.last.config) : null;
  const lastDate = redo?.last ? formatDateTime(redo.last.createdAt) : "";
  const everyTargetIsAnEntry = redoTargets.every((target) => target.kind === "entry");
  const redoContext = everyTargetIsAnEntry ? {} : { context: "mixed" };
  // The estimate above is of one run: for several runs (the targets of a redo, the chapters of a loop for each chapter) the calls and the money are said again multiplied, as the same estimate of each of them.
  const manyTotal = many && estimate
    ? t("editorialRuns.redo.many.line", {
      count: runCount,
      ...redoContext,
      calls: estimate.min === estimate.max
        ? t("editorialRuns.redo.many.callsExact", { count: estimate.max * runCount })
        : t("editorialRuns.redo.many.callsRange", { min: estimate.min * runCount, max: estimate.max * runCount }),
      cost: (() => {
        const total = cost?.cost ? roundMoneyRange({ min: cost.cost.min * runCount, max: cost.cost.max * runCount }) : null;
        if (!total) return t("editorialRuns.redo.many.costUnknown");
        return total.min === total.max ? t("editorialRuns.redo.many.costAbout", { amount: moneyText(total.max) }) : t("editorialRuns.redo.many.costRange", { min: moneyText(total.min), max: moneyText(total.max) });
      })(),
    })
    : null;

  // The budgets of the book are compared with what all the runs cost, and where the money would run out is said for chapters that follow one another.
  const outlookCost = cost?.cost ? { min: cost.cost.min * Math.max(1, runCount), max: cost.cost.max * Math.max(1, runCount) } : null;
  const batchRun = batching && many ? consecutiveChapters(batchNumbers) : null;
  const batchKind = preset.payload === "chapter-design" || preset.payload === "scene-plan" ? "designed" as const : preset.payload === "prose" ? "written" as const : null;
  const outlookChapters = batchRun && batchKind ? { first: batchRun.first, count: batchRun.count, kind: batchKind } : null;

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
  const notesChapter = scopeKind === "chapter" && !batching ? chosenChapter(form, context) : undefined;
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
  const scopeProblem = batching ? (batchNumbers.length ? null : t("editorialRuns.dialog.chapters.noneChosen")) : problemOf("scope");
  const batchList = compactRanges(batchTargets.chapters.map((choice) => choice.number));
  const pickedNow = batchTargets.chapters.filter((choice) => picked.includes(choice.number)).map((choice) => choice.number);
  const leftOutNote = batchTargets.leftOut.length ? t("editorialRuns.dialog.chapters.leftOut", { count: batchTargets.leftOut.length, list: compactRanges(batchTargets.leftOut.map((chapter) => chapter.number)) }) : null;
  const applyRange = () => {
    const added = chapterRange(Number(range.from), Number(range.to), batchTargets);
    if (added.length) setPicked((now) => [...new Set([...now, ...added])]);
  };
  // «Design all the chapters instead» leaves the loop of the Synopsis for the design of every chapter, keeping what the author already set; the focus goes where the choice now is.
  const designAll = () => {
    setForm((now) => withChapterDesignForAll(now, context));
    setChapterMode("all");
    setPicked([]);
    setSwitched(true);
    setFocusMode(true);
  };
  useEffect(() => {
    if (!focusMode) return;
    modeGroup.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
    setFocusMode(false);
  }, [focusMode]);
  const designAllOffered = onStartMany !== undefined && chapterBatchOffered("chapter-design", context);

  const submit = async () => {
    if (blocked || submitting) return;
    setSubmitting(true);
    setOutcome(null);
    try {
      let result: EditorialRedoResult;
      if (redo) {
        if (!onStartRedo) return;
        result = await onStartRedo(redoRequests(form, redo.targets, context, labeler));
      } else if (batching && batchNumbers.length > 1) {
        if (!onStartMany) return;
        result = await onStartMany(chapterBatchRequests(form, batchNumbers, context, labeler));
      } else if (onStart) {
        const started = await onStart(request);
        result = { ...(started.problems ? { problems: started.problems } : {}), ...(started.error ? { error: started.error } : {}), ...(started.runId ? { runIds: [started.runId] } : {}) };
      } else return;
      const saved = result.runIds?.length ?? 0;
      if (result.problems?.length) setOutcome({ kind: "refused", problems: result.problems });
      else if (result.error && saved > 0) setOutcome({ kind: "created", error: result.error, saved, total: runCount });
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
                      <Fact term={t("editorialRuns.dialog.budget.maxCalls")}>{lastLoop.maxCalls === undefined ? t("editorialRuns.redo.last.noLimit") : formatWhole(lastLoop.maxCalls)}</Fact>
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
            <Section id={`${uid}-section-preset`} legend={t("editorialRuns.dialog.preset.legend")} className="space-y-3">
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
                          onChange={() => { setSwitched(false); setForm((now) => withPreset(now, id, context)); }}
                        />
                      );
                    })}
                  </div>
                </fieldset>
              ))}
              <Problem id={`${uid}-preset-problem`} text={problemOf("preset")} />
            </Section>
          )}

          {!redo && form.preset === "synopsis" && (
            <div role="group" aria-labelledby={`${uid}-synopsis-note-title`} data-editorial-synopsis-note="" className="min-w-0 space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
              <p id={`${uid}-synopsis-note-title`} className="font-semibold">{t("editorialRuns.dialog.synopsisNote.title")}</p>
              <p>{t("editorialRuns.dialog.synopsisNote.body", { preset: t("editorialRuns.preset.chapter-design.label") })}</p>
              {designAllOffered && <Button type="button" size="sm" variant="outline" className={TOUCH_BUTTON} data-editorial-design-all="" onClick={designAll}>{t("editorialRuns.dialog.synopsisNote.designAll")}</Button>}
            </div>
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
            <Section id={`${uid}-section-scope`} legend={t("editorialRuns.dialog.scope.legend")}>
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
              <p role="status" className="sr-only">{switched ? t("editorialRuns.dialog.synopsisNote.switched", { preset: t("editorialRuns.preset.chapter-design.label") }) : ""}</p>
              {scopeKind === "chapter" && batchOffered && (
                <fieldset ref={modeGroup} data-editorial-chapter-mode="" className="min-w-0 space-y-2">
                  <legend className="mb-1 text-sm font-medium">{t("editorialRuns.dialog.chapters.legend")}</legend>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(["one", "some", "all"] as const).map((mode) => (
                      <RadioCard
                        key={mode}
                        id={`${uid}-chapters-${mode}`}
                        name={`${uid}-chapters`}
                        checked={batchMode === mode}
                        label={t(`editorialRuns.dialog.chapters.mode.${mode}.label`)}
                        hint={mode === "all" ? t(batchTargets.kind === "entries" ? "editorialRuns.dialog.chapters.mode.all.hintEntries" : "editorialRuns.dialog.chapters.mode.all.hintChapters") : t(`editorialRuns.dialog.chapters.mode.${mode}.hint`)}
                        onChange={() => setChapterMode(mode)}
                      />
                    ))}
                  </div>
                </fieldset>
              )}
              {scopeKind === "chapter" && batchMode === "some" && (
                <fieldset id={`${uid}-chapter-list`} data-editorial-chapter-list="" className="min-w-0 space-y-2" aria-describedby={describedBy(`${uid}-chapters-count`, scopeProblem && `${uid}-scope-problem`)}>
                  <legend className="text-sm font-medium">{t("editorialRuns.dialog.chapters.list.legend")}</legend>
                  <div className="flex flex-wrap items-end gap-2">
                    <Button type="button" size="sm" variant="outline" className={TOUCH_BUTTON} onClick={() => setPicked(batchTargets.chapters.map((choice) => choice.number))}>{t("editorialRuns.dialog.chapters.list.selectAll")}</Button>
                    <Button type="button" size="sm" variant="outline" className={TOUCH_BUTTON} onClick={() => setPicked([])}>{t("editorialRuns.dialog.chapters.list.clear")}</Button>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    {(["from", "to"] as const).map((end) => (
                      <div key={end} className="flex min-w-0 flex-col gap-1">
                        <Label htmlFor={`${uid}-range-${end}`} className="text-sm font-medium">{t(end === "from" ? "editorialRuns.dialog.chapters.list.rangeFrom" : "editorialRuns.dialog.chapters.list.rangeTo")}</Label>
                        <select id={`${uid}-range-${end}`} value={range[end]} className={cn(FIELD_CLASS, "w-auto max-w-56")} onChange={(event) => setRange((now) => ({ ...now, [end]: event.target.value }))}>
                          <option value="">{t("editorialRuns.dialog.chapters.list.rangeChoose")}</option>
                          {batchTargets.chapters.map((choice) => <option key={choice.number} value={String(choice.number)}>{uiChapterLabel(choice.number, choice.title)}</option>)}
                        </select>
                      </div>
                    ))}
                    <Button type="button" size="sm" variant="outline" className={TOUCH_BUTTON} disabled={!range.from || !range.to} onClick={applyRange}>{t("editorialRuns.dialog.chapters.list.rangeApply")}</Button>
                  </div>
                  <p id={`${uid}-chapters-count`} role="status" className="text-sm font-medium">
                    {pickedNow.length ? t("editorialRuns.dialog.chapters.list.chosen", { count: pickedNow.length, total: batchTargets.chapters.length, list: compactRanges(pickedNow) }) : t("editorialRuns.dialog.chapters.list.none")}
                  </p>
                  <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-layer px-3">
                    {batchTargets.chapters.map((choice) => {
                      const rowId = `${uid}-chapter-${choice.number}`;
                      return (
                        <li key={choice.number}>
                          <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-sm">
                            <input
                              id={rowId}
                              type="checkbox"
                              className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                              checked={picked.includes(choice.number)}
                              aria-labelledby={`${rowId}-label`}
                              aria-describedby={`${rowId}-hint`}
                              onChange={(event) => setPicked((now) => toggleNumber(now, choice.number, event.target.checked))}
                            />
                            <span className="min-w-0">
                              <span id={`${rowId}-label`} className="block break-words font-medium">{uiChapterLabel(choice.number, choice.title)}</span>
                              <span id={`${rowId}-hint`} className="block text-xs text-muted-foreground">{choice.written ? t("editorialRuns.dialog.chapters.list.written") : t("editorialRuns.dialog.chapters.list.planned")}</span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                  {leftOutNote && <p data-editorial-chapters-left-out="" className="text-xs text-muted-foreground">{leftOutNote}</p>}
                </fieldset>
              )}
              {scopeKind === "chapter" && batchMode === "all" && (
                <div data-editorial-chapters-all="" className="min-w-0 space-y-1 rounded-lg border border-layer bg-muted/40 p-3 text-sm">
                  <p className="font-medium">{t("editorialRuns.dialog.chapters.all.summary", { count: batchTargets.chapters.length, list: batchList })}</p>
                  {leftOutNote && <p data-editorial-chapters-left-out="" className="text-xs text-muted-foreground">{leftOutNote}</p>}
                </div>
              )}
              {scopeKind === "chapter" && batchMode === "one" && (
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
            <Section id={`${uid}-section-versions`} legend={t("editorialRuns.dialog.versions.legend")}>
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

          <Section id={`${uid}-section-rounds`} legend={t("editorialRuns.dialog.rounds.legend")}>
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

          <Section id={`${uid}-section-targets`} legend={t("editorialRuns.dialog.targets.legend")}>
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

          <Section id={`${uid}-section-participants`} legend={t("editorialRuns.dialog.participants.legend")}>
            <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.participants.hint")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {families.map(({ family, key, offered, unavailable }) => (
                <fieldset key={family} id={`${uid}-family-${family}`} className="min-w-0 space-y-1" data-editorial-family={family}>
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
            <fieldset id={`${uid}-readers`} className="min-w-0 space-y-1">
              <legend className="text-sm font-medium">{t("editorialRuns.dialog.participants.readers")}</legend>
              <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.participants.readersHint")}</p>
              {panel.length === 0
                ? <p className="text-sm text-muted-foreground">{t("editorialRuns.dialog.participants.noReaders")}</p>
                : <div className="grid gap-x-4 sm:grid-cols-2">{panel.map((reader) => (
                  <CheckRow key={reader.id} id={`${uid}-reader-${reader.slug}`} label={reader.name} hint={reader.description} checked={form.readers.includes(reader.slug)} onChange={(on) => change({ readers: toggle(form.readers, reader.slug, on) })} />
                ))}</div>}
              {readersOn && <CheckRow id={`${uid}-idea-review`} label={t("editorialRuns.dialog.participants.ideaReview")} hint={t("editorialRuns.dialog.participants.ideaReviewHint")} checked={form.readerIdeaReview} onChange={(checked) => change({ readerIdeaReview: checked })} />}
            </fieldset>
            {auditors && <fieldset id={`${uid}-auditors`} data-editorial-auditors="" className="min-w-0 space-y-1">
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

          <Section id={`${uid}-section-inputs`} legend={t("editorialRuns.dialog.inputs.legend")}>
            <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.inputs.hint")}</p>
            {scopeKind === "chapter" && (
              <CheckRow
                id={`${uid}-annotations`}
                label={batching ? t("editorialRuns.dialog.inputs.annotationsMany") : t("editorialRuns.dialog.inputs.annotations")}
                hint={batching ? t("editorialRuns.dialog.inputs.annotationsManyHint") : notesBlocked ? t("editorialRuns.dialog.inputs.annotationsUnwritten") : t("editorialRuns.dialog.inputs.annotationsHint")}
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
              <Button ref={addButton} id={`${uid}-feedback-add`} type="button" size="sm" variant="outline" disabled={form.feedback.length >= EDITORIAL_FEEDBACK_MAX} aria-describedby={form.feedback.length >= EDITORIAL_FEEDBACK_MAX ? `${uid}-feedback-max` : undefined} onClick={addFeedback}>
                <Plus className="h-4 w-4" aria-hidden="true" />{t("editorialRuns.dialog.inputs.add")}
              </Button>
              {form.feedback.length >= EDITORIAL_FEEDBACK_MAX && <p id={`${uid}-feedback-max`} className="text-xs text-muted-foreground">{t("editorialRuns.dialog.inputs.max", { max: EDITORIAL_FEEDBACK_MAX })}</p>}
              <Problem id={`${uid}-feedback-problem`} text={problemOf("feedback")} />
            </div>
          </Section>

          <Section id={`${uid}-section-apply`} legend={t("editorialRuns.dialog.apply.legend")}>
            <div className="grid gap-2 sm:grid-cols-2">
              {APPLY_POLICIES.map((policy) => (
                <RadioCard key={policy} id={`${uid}-apply-${policy}`} name={`${uid}-apply`} checked={form.apply === policy} label={t(`editorialRuns.apply.${policy}.label`)} hint={t(`editorialRuns.apply.${policy}.hint`)} onChange={() => change({ apply: policy })} />
              ))}
            </div>
            <Problem id={`${uid}-apply-problem`} text={problemOf("apply")} />
          </Section>

          <Section legend={t("editorialRuns.dialog.budget.legend")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField id={`${uid}-max-calls`} label={t("editorialRuns.dialog.budget.maxCalls")} value={form.maxCalls} placeholder={t("editorialRuns.dialog.budget.maxCallsPlaceholder")} hint={t("editorialRuns.dialog.budget.maxCallsHint", { max: formatWhole(EDITORIAL_MAX_CALLS) })} problem={problemOf("maxCalls")} note={noLimits && `${uid}-no-limits`} onChange={(value) => change({ maxCalls: value })} />
              <TextField id={`${uid}-max-cost`} label={t("editorialRuns.dialog.budget.maxCost", { currency: money.display })} value={form.maxCost} placeholder={t("editorialRuns.dialog.budget.maxCostPlaceholder")} hint={t("editorialRuns.dialog.budget.maxCostHint")} problem={problemOf("maxCost")} note={noLimits && `${uid}-no-limits`} onChange={(value) => change({ maxCost: value })} />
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
                {cost && (
                  <div data-editorial-reads="" className="space-y-0.5">
                    <p className="font-medium">{t("editorialRuns.dialog.estimate.readsTitle")}</p>
                    <ul className="list-disc space-y-0.5 pl-5 text-xs">
                      {editorialReadsLines(cost).map((line) => (
                        <li key={`${line.role}-${line.capability}`} data-editorial-reads-role={line.role} data-editorial-reads-tier={line.tier}>
                          {t(line.tier === "extended" ? "editorialRuns.dialog.estimate.reads" : line.windowDefault ? "editorialRuns.dialog.estimate.readsWindowDefault" : "editorialRuns.dialog.estimate.readsWindow", {
                            role: t(`editorialRuns.dialog.estimate.readsRole.${line.role}`),
                            tokens: approximateTokens(line.inputTokensPerCall, locale),
                            participants: t("editorialRuns.dialog.estimate.participants", { count: line.participants }),
                            rounds: t("editorialRuns.dialog.estimate.rounds", { count: line.rounds }),
                            tier: t(`editorialRuns.dialog.estimate.tiers.${line.tier}`),
                            window: formatWhole(line.windowTokens),
                          })}
                        </li>
                      ))}
                    </ul>
                    <p className="text-xs">{t("editorialRuns.dialog.estimate.inputTotal", { min: approximateTokens(cost.inputTokens.min, locale), max: approximateTokens(cost.inputTokens.max, locale) })}</p>
                  </div>
                )}
                {manyTotal && (
                  <>
                    <p data-editorial-redo-total="" data-editorial-many-total="" className="font-medium">{manyTotal}</p>
                    <p className="text-xs text-muted-foreground">{t("editorialRuns.redo.many.perRun")}</p>
                    {!redo && <p className="text-xs text-muted-foreground">{t("editorialRuns.dialog.chapters.limitsEach")}</p>}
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
          {noLimits && <p id={`${uid}-no-limits`} data-editorial-no-limits="" className="text-xs text-muted-foreground">{t("editorialRuns.dialog.budget.noLimits")}</p>}
          {/* The book's budgets (and the budget of all books) against the same estimate: what is left, and whether the run fits, before it starts. */}
          {cost && <BudgetOutlook bookId={book.id} cost={outlookCost} currency={money.display} {...(outlookChapters ? { chapters: outlookChapters } : {})} />}

          {blocked && (
            <div id={`${uid}-problems`} data-editorial-problems="" className="space-y-1 text-sm font-medium text-destructive">
              <p>{t("editorialRuns.dialog.problems")}</p>
              {problemLines.shown.length > 0 && (
                <ul className="space-y-0.5">
                  {problemLines.shown.map((line, index) => {
                    const name = problemName(line);
                    return (
                      <li key={`${line.field}-${index}`}>
                        {name === null
                          ? <span className="block py-1">{line.text}</span>
                          : (
                            <button type="button" className="min-h-11 w-full rounded-md px-1 py-1 text-left font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9" onClick={() => goToProblem(line)}>
                              {name}: {line.text}
                            </button>
                          )}
                      </li>
                    );
                  })}
                  {problemLines.more > 0 && <li className="py-1">{t("editorialRuns.dialog.problemsMore", { count: problemLines.more })}</li>}
                </ul>
              )}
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
            <Alert variant="destructive" data-editorial-outcome="not-created"><AlertDescription>{many ? t("editorialRuns.redo.notCreated", { count: runCount, error: outcome.error }) : t("editorialRuns.dialog.notCreated", { error: outcome.error })}</AlertDescription></Alert>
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
                {submitting ? t("editorialRuns.dialog.starting") : redo ? (many ? t("editorialRuns.redo.startMany", { count: redoCount, ...redoContext }) : t("editorialRuns.redo.start")) : many ? t("editorialRuns.dialog.startMany", { count: runCount }) : t("editorialRuns.dialog.start")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default EditorialRunDialog;
