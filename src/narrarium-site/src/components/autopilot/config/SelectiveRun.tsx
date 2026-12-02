import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { Loader2, PlayCircle, ShieldAlert } from "lucide-react";
import { ENVIRONMENT_PHASES, UPSTREAM_GATINGS, chapterNumberFromSlug, environmentPhasePreset, isBookConflictError, normalizeExistingContentPolicy, prepareEnvironmentRuns, type EnvironmentPhase, type EnvironmentRequest, type EnvironmentRunInput, type ExistingContentOptions, type FinalDecision, type PreparedEnvironmentRuns, type UpstreamGating } from "narrarium-engine";
import "@/i18n/selectiveRun";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { loadAutopilotRuntime } from "@/autopilot/loader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BookStructure } from "@/types/book";
import type { BookEntry } from "@/types/settings";

type Phase =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "ready"; prepared: PreparedEnvironmentRuns }
  | { kind: "starting"; prepared: PreparedEnvironmentRuns }
  | { kind: "started"; runs: number; proposals: number }
  | { kind: "error"; message: string; conflict?: boolean };

export interface SelectiveRunProps {
  book: BookEntry;
  branch?: string;
  structure?: BookStructure;
  /** The number of the last chapter entry of the Synopsis (the chapters of the book, written or not). */
  lastChapter: number;
  /** The policies for what exists (the cards above): Synopsis, Scripts, prose. */
  policy: ExistingContentOptions | undefined;
  language: string;
  disabled: boolean;
}

const BUILT_IN_READERS = ["standard-general", "standard-emotional"];
const inputClass = "h-9 w-24 rounded-md border border-field bg-background px-2 text-sm";

function numberOrNull(value: string, min: number, max: number): number | null {
  const number = Number(value);
  return value.trim() && Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : null;
}

/**
 * «Work on chosen units» (mandate 2 §9; B04, B34): the selective autopilot. The author picks the phases (Design, Scripting, Writing, or the whole cycle),
 * the chapters (and the description of the book), her prompt, the room, the readers who judge, the quality target, the rounds, who takes the final
 * decision, what happens when a design is not consolidated, and the budget, for every phase and differently for one. The plan says what each unit gets and
 * why a unit is held; starting it commits the runs of the first phase in one commit and starts the autopilot with them and the selection
 * (`prepareEnvironmentRuns`): the autopilot plans each next phase when the one before it is over. The address can preselect the chapters and the phases
 * (`?units=3,8,11&phases=design`), as the environments link here.
 */
export default function SelectiveRun({ book, branch, structure, lastChapter, policy, language, disabled }: SelectiveRunProps) {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const scriptingAvailable = environmentPhasePreset("scripting") !== null;
  const available = useMemo(() => ENVIRONMENT_PHASES.filter((phase) => phase !== "scripting" || scriptingAvailable), [scriptingAvailable]);
  const chapters = useMemo(() => {
    const written = new Map((structure?.chapters ?? []).flatMap((chapter) => {
      const number = chapterNumberFromSlug(chapter.slug);
      return number ? [[number, chapter.title] as const] : [];
    }));
    const last = Math.max(lastChapter, ...written.keys(), 0);
    return Array.from({ length: last }, (_, index) => ({ number: index + 1, title: written.get(index + 1) ?? "" }));
  }, [lastChapter, structure]);
  const [phases, setPhases] = useState<EnvironmentPhase[]>(() => {
    const asked = (params.get("phases") ?? "").split(",").filter((phase): phase is EnvironmentPhase => (available as readonly string[]).includes(phase));
    return asked.length ? asked : ["design"];
  });
  const [units, setUnits] = useState<number[]>(() => (params.get("units") ?? "").split(",").map(Number).filter((number) => Number.isSafeInteger(number) && number >= 1).sort((left, right) => left - right));
  const [includeBook, setIncludeBook] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [room, setRoom] = useState<"team" | "lean">("team");
  const personas = useMemo(() => (structure?.readerPersonas ?? []).map((persona) => ({ slug: persona.slug, name: persona.name || persona.slug })), [structure]);
  const [readers, setReaders] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [rounds, setRounds] = useState("2");
  const [roundMode, setRoundMode] = useState<"up-to" | "exact">("up-to");
  const [finalDecision, setFinalDecision] = useState(true);
  const [decision, setDecision] = useState<FinalDecision>("author");
  const [gating, setGating] = useState<UpstreamGating>("require-upstream");
  const [includeConsolidated, setIncludeConsolidated] = useState(false);
  const [budget, setBudget] = useState("");
  const [perPhase, setPerPhase] = useState<Partial<Record<EnvironmentPhase, { rounds: string; target: string }>>>({});
  const [authorised, setAuthorised] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const closed = disabled || !branch;
  const changed = () => setPhase({ kind: "idle" });
  const chosen = units.length > 0 || (includeBook && phases.includes("design"));

  const togglePhase = (value: EnvironmentPhase) => {
    setPhases((current) => (current.includes(value) ? current.filter((entry) => entry !== value) : ENVIRONMENT_PHASES.filter((entry) => entry === value || current.includes(entry))));
    changed();
  };
  const toggleUnit = (number: number) => {
    setUnits((current) => (current.includes(number) ? current.filter((entry) => entry !== number) : [...current, number].sort((left, right) => left - right)));
    changed();
  };

  const requestOf = (overrides?: { rounds: string; target: string }): EnvironmentRequest => {
    const count = numberOrNull(overrides?.rounds || rounds, 1, 10);
    const score = numberOrNull(overrides?.target || target, 1, 10);
    const calls = numberOrNull(budget, 1, 5000);
    const chosenReaders = readers.length ? readers : personas.length ? [] : BUILT_IN_READERS;
    return {
      rounds: { ...(count ? { count } : {}), mode: roundMode, forceFinalDecision: finalDecision },
      participants: { ...(room === "lean" ? { provocateurs: [], guardians: [] } : {}), ...(readers.length || !personas.length ? { readers: chosenReaders } : {}) },
      ...(score ? { targets: { score } } : {}),
      ...(calls ? { limits: { maxCalls: calls } } : {}),
    };
  };

  const input = (): EnvironmentRunInput => {
    const phaseRequests: Partial<Record<EnvironmentPhase, EnvironmentRequest>> = {};
    for (const entry of phases) {
      const own = perPhase[entry];
      if (own && (own.rounds.trim() || own.target.trim())) phaseRequests[entry] = requestOf(own);
    }
    return {
      phases,
      chapters: units,
      ...(includeBook && phases.includes("design") ? { book: true } : {}),
      existing: normalizeExistingContentPolicy(policy),
      decision,
      gating,
      ...(includeConsolidated ? { includeConsolidated: true } : {}),
      ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
      request: requestOf(),
      ...(Object.keys(phaseRequests).length ? { phaseRequests } : {}),
      language,
    };
  };

  const prepare = async () => {
    if (!branch || !chosen || !phases.length) return;
    setPhase({ kind: "preparing" });
    setAuthorised(false);
    try {
      const prepared = await prepareEnvironmentRuns(createBrowserBookStore(book, branch), input(), { now: new Date(), createdBy: "author" });
      setPhase({ kind: "ready", prepared });
    } catch (error) {
      setPhase({ kind: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };

  const start = async (prepared: PreparedEnvironmentRuns) => {
    if (!branch || (!prepared.runs.length && !prepared.proposals.length)) return;
    setPhase({ kind: "starting", prepared });
    try {
      // The runs' files in one commit (a selection that only makes the Ghostwriter's proposals has none).
      if (prepared.changes.length) await createBrowserBookStore(book, branch).commit(prepared.changes, `Editorial: work on chosen units (${prepared.runs.length})`);
    } catch (error) {
      setPhase({ kind: "error", message: isBookConflictError(error) ? t("selectiveRun.conflict") : error instanceof Error ? error.message : String(error), conflict: isBookConflictError(error) });
      return;
    }
    try {
      const runtime = await loadAutopilotRuntime();
      await runtime.start(book.id, { editorial: { runs: prepared.runs.map((run) => run.runId), purpose: "campaign", selection: prepared.selection } });
      setPhase({ kind: "started", runs: prepared.runs.length, proposals: prepared.proposals.length });
    } catch (error) {
      // The runs are in the book: the Studio lists them, to be continued once the autopilot can.
      setPhase({ kind: "error", message: t("selectiveRun.refused", { detail: error instanceof Error ? error.message : String(error) }) });
    }
  };

  const prepared = phase.kind === "ready" || phase.kind === "starting" ? phase.prepared : null;
  const phaseName = (value: EnvironmentPhase) => t(`selectiveRun.phase.${value}`);
  const radio = (name: string, value: string, current: string, label: string, onChange: () => void) => (
    <label key={value} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-sm", current === value ? "border-primary/60 bg-primary/5" : "hover:bg-muted/40")}>
      <input type="radio" name={name} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" value={value} checked={current === value} onChange={onChange} />
      <span>{label}</span>
    </label>
  );

  return (
    <section className="space-y-4 rounded-xl border p-3" aria-labelledby="autopilot-selective-title" data-selective-run>
      <div className="space-y-1">
        <h3 id="autopilot-selective-title" className="flex items-center gap-2 text-sm font-semibold"><PlayCircle className="h-4 w-4 text-primary" aria-hidden="true" />{t("selectiveRun.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("selectiveRun.hint")}</p>
        {!branch && <p className="text-xs text-muted-foreground">{t("selectiveRun.noBranch")}</p>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <fieldset className="space-y-2" disabled={closed}>
          <legend className="text-sm font-medium">{t("selectiveRun.phases")}</legend>
          {ENVIRONMENT_PHASES.map((value) => (
            <label key={value} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={phases.includes(value)} disabled={!available.includes(value)} onChange={() => togglePhase(value)} />
              {phaseName(value)}
            </label>
          ))}
          {!scriptingAvailable && <p className="text-xs text-muted-foreground">{t("selectiveRun.scriptingUnavailable")}</p>}
          <Button type="button" size="sm" variant="outline" onClick={() => { setPhases([...available]); changed(); }}>{t("selectiveRun.wholeCycle")}</Button>
        </fieldset>
        <fieldset className="space-y-2" disabled={closed}>
          <legend className="text-sm font-medium">{t("selectiveRun.units")}</legend>
          <p className="text-xs text-muted-foreground">{t("selectiveRun.unitsHint")}</p>
          {phases.includes("design") && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={includeBook} onChange={(event) => { setIncludeBook(event.target.checked); changed(); }} />
              {t("selectiveRun.book")}
            </label>
          )}
          {chapters.length ? (
            <>
              <div className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => { setUnits(chapters.map((chapter) => chapter.number)); changed(); }}>{t("selectiveRun.all")}</Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => { setUnits([]); changed(); }}>{t("selectiveRun.none")}</Button>
              </div>
              <ul className="grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2">
                {chapters.map((chapter) => (
                  <li key={chapter.number}>
                    <label className="flex min-w-0 items-center gap-2 text-sm">
                      <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={units.includes(chapter.number)} onChange={() => toggleUnit(chapter.number)} />
                      <span className="break-words">{chapter.title ? t("selectiveRun.chapterTitled", { number: chapter.number, title: chapter.title }) : t("selectiveRun.chapter", { number: chapter.number })}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          ) : <p className="text-xs text-muted-foreground">{t("selectiveRun.noChapters")}</p>}
        </fieldset>
      </div>

      <fieldset className="space-y-1.5" disabled={closed}>
        <legend className="sr-only">{t("selectiveRun.prompt")}</legend>
        <label htmlFor="selective-prompt" className="block text-sm font-medium">{t("selectiveRun.prompt")}</label>
        <textarea id="selective-prompt" className="min-h-20 w-full rounded-md border border-field bg-background px-3 py-2 text-sm" maxLength={4000} value={prompt} onChange={(event) => { setPrompt(event.target.value); changed(); }} aria-describedby="selective-prompt-help" />
        <p id="selective-prompt-help" className="text-xs text-muted-foreground">{t("selectiveRun.promptHelp")}</p>
      </fieldset>

      <div className="grid gap-4 lg:grid-cols-2">
        <fieldset className="space-y-2" disabled={closed}>
          <legend className="text-sm font-medium">{t("selectiveRun.room")}</legend>
          {radio("selective-room", "team", room, t("selectiveRun.roomTeam"), () => { setRoom("team"); changed(); })}
          {radio("selective-room", "lean", room, t("selectiveRun.roomLean"), () => { setRoom("lean"); changed(); })}
          <p className="pt-1 text-sm font-medium">{t("selectiveRun.readers")}</p>
          {personas.length ? (
            <ul className="space-y-1">
              {personas.map((persona) => (
                <li key={persona.slug}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={readers.includes(persona.slug)} onChange={() => { setReaders((current) => (current.includes(persona.slug) ? current.filter((entry) => entry !== persona.slug) : [...current, persona.slug])); changed(); }} />
                    {persona.name}
                  </label>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-muted-foreground">{t("selectiveRun.readersNone")}</p>}
        </fieldset>
        <fieldset className="space-y-2" disabled={closed}>
          <legend className="text-sm font-medium">{t("selectiveRun.rounds")}</legend>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-xs"><span className="block font-medium">{t("selectiveRun.roundMode")}</span>
              <select className="h-9 rounded-md border border-field bg-background px-2 text-sm" value={roundMode} onChange={(event) => { setRoundMode(event.target.value as "up-to" | "exact"); changed(); }}>
                <option value="up-to">{t("selectiveRun.roundUpTo")}</option>
                <option value="exact">{t("selectiveRun.roundExact")}</option>
              </select>
            </label>
            <label className="space-y-1 text-xs"><span className="block font-medium">{t("selectiveRun.rounds")}</span>
              <input type="number" min={1} max={10} className={inputClass} value={rounds} onChange={(event) => { setRounds(event.target.value); changed(); }} />
            </label>
            <label className="space-y-1 text-xs"><span className="block font-medium">{t("selectiveRun.target")}</span>
              <input type="number" min={1} max={10} step={0.5} className={inputClass} value={target} aria-describedby="selective-target-help" onChange={(event) => { setTarget(event.target.value); changed(); }} />
            </label>
            <label className="space-y-1 text-xs"><span className="block font-medium">{t("selectiveRun.budget")}</span>
              <input type="number" min={1} max={5000} className={inputClass} value={budget} aria-describedby="selective-budget-help" onChange={(event) => { setBudget(event.target.value); changed(); }} />
            </label>
          </div>
          <p id="selective-target-help" className="text-xs text-muted-foreground">{t("selectiveRun.targetHelp")}</p>
          <p id="selective-budget-help" className="sr-only">{t("selectiveRun.budgetHelp")}</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={finalDecision} onChange={(event) => { setFinalDecision(event.target.checked); changed(); }} />
            {t("selectiveRun.finalDecision")}
          </label>
          {phases.length > 1 && (
            <details className="rounded-lg border p-2">
              <summary className="cursor-pointer text-sm font-medium">{t("selectiveRun.perPhase")}</summary>
              <div className="mt-2 space-y-2">
                {phases.map((value) => (
                  <div key={value} className="flex flex-wrap items-end gap-3">
                    <span className="min-w-0 flex-1 text-sm">{phaseName(value)}</span>
                    <label className="space-y-1 text-xs"><span className="block font-medium">{t("selectiveRun.perPhaseRounds")}</span>
                      <input type="number" min={1} max={10} className={inputClass} aria-label={`${phaseName(value)}: ${t("selectiveRun.perPhaseRounds")}`} value={perPhase[value]?.rounds ?? ""} onChange={(event) => { setPerPhase((current) => ({ ...current, [value]: { rounds: event.target.value, target: current[value]?.target ?? "" } })); changed(); }} />
                    </label>
                    <label className="space-y-1 text-xs"><span className="block font-medium">{t("selectiveRun.perPhaseTarget")}</span>
                      <input type="number" min={1} max={10} step={0.5} className={inputClass} aria-label={`${phaseName(value)}: ${t("selectiveRun.perPhaseTarget")}`} value={perPhase[value]?.target ?? ""} onChange={(event) => { setPerPhase((current) => ({ ...current, [value]: { target: event.target.value, rounds: current[value]?.rounds ?? "" } })); changed(); }} />
                    </label>
                  </div>
                ))}
              </div>
            </details>
          )}
        </fieldset>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <fieldset className="space-y-2" disabled={closed}>
          <legend className="text-sm font-medium">{t("selectiveRun.decision")}</legend>
          {radio("selective-decision", "author", decision, t("selectiveRun.decisionAuthor"), () => { setDecision("author"); changed(); })}
          {radio("selective-decision", "director", decision, t("selectiveRun.decisionDirector"), () => { setDecision("director"); changed(); })}
          <label className="flex items-start gap-2 pt-1 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={includeConsolidated} onChange={(event) => { setIncludeConsolidated(event.target.checked); changed(); }} />
            <span>{t("selectiveRun.includeConsolidated")}</span>
          </label>
          <p className="text-xs text-muted-foreground">{t("selectiveRun.existing")}</p>
        </fieldset>
        <fieldset className="space-y-2" disabled={closed}>
          <legend className="text-sm font-medium">{t("selectiveRun.gating")}</legend>
          {UPSTREAM_GATINGS.map((value) => radio("selective-gating", value, gating, t(value === "require-upstream" ? "selectiveRun.gatingRequire" : value === "allow-assumed" ? "selectiveRun.gatingAssumed" : "selectiveRun.gatingSkip"), () => { setGating(value); changed(); }))}
        </fieldset>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={closed || !chosen || !phases.length || phase.kind === "preparing" || phase.kind === "starting"} onClick={() => void prepare()}>
          {phase.kind === "preparing" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{t("selectiveRun.prepare")}
        </Button>
      </div>

      <div aria-live="polite" className="space-y-2">
        {prepared && (
          <section aria-label={t("selectiveRun.plan")} className="space-y-2 rounded-lg bg-muted/40 p-2 text-sm" data-selective-plan>
            {prepared.plans.map((plan) => (
              <div key={plan.phase} className="space-y-1" data-selective-phase={plan.phase}>
                <p className="font-medium">{t("selectiveRun.planPhase", { phase: phaseName(plan.phase) })}</p>
                <ul className="list-disc space-y-0.5 pl-5 text-xs">
                  {plan.items.map((item) => (
                    <li key={`${item.phase}-${item.ref}`} data-selective-item={item.action}>
                      {item.action === "run"
                        ? `${item.via === "ghostwriter"
                          ? t("selectiveRun.item.proposal", { label: item.label, source: t(`selectiveRun.source.${item.source ?? "draft"}`) })
                          : t("selectiveRun.item.run", { label: item.label, mode: t(`selectiveRun.mode.${item.mode ?? "refine"}`), apply: t(`selectiveRun.apply.${item.apply ?? "ask"}`) })}${item.sandbox ? ` (${t("selectiveRun.sandbox")})` : ""}`
                        : t("selectiveRun.item.hold", { label: item.label, reason: t(`selectiveRun.reason.${item.reason ?? "invalid"}`) })}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {prepared.later.length > 0 && <p className="text-xs">{t("selectiveRun.later", { phases: prepared.later.map(phaseName).join(", ") })}</p>}
            {prepared.runs.length > 0 && <p className="font-medium" data-selective-estimate>{t("selectiveRun.estimate", { count: prepared.runs.length, min: prepared.estimate.min, max: prepared.estimate.max })}</p>}
            {prepared.proposals.length > 0 && <p className="font-medium" data-selective-proposals>{t("selectiveRun.proposals", { count: prepared.proposals.length })}</p>}
            {!prepared.runs.length && !prepared.proposals.length && <p>{t("selectiveRun.nothing")}</p>}
            {prepared.problems.length > 0 && <Alert variant="destructive"><AlertDescription><ul className="list-disc pl-4 text-xs">{prepared.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></AlertDescription></Alert>}
            {(prepared.runs.length > 0 || prepared.proposals.length > 0) && prepared.invasive && (
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={authorised} onChange={(event) => setAuthorised(event.target.checked)} />
                <span><ShieldAlert className="mr-1 inline h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />{t("selectiveRun.authorise")}</span>
              </label>
            )}
            {(prepared.runs.length > 0 || prepared.proposals.length > 0) && (
              <Button type="button" size="sm" disabled={closed || phase.kind === "starting" || prepared.problems.length > 0 || (prepared.invasive && !authorised)} onClick={() => void start(prepared)}>
                {phase.kind === "starting" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}{prepared.proposals.length ? t("selectiveRun.startWork", { runs: prepared.runs.length, proposals: prepared.proposals.length }) : t("selectiveRun.start", { count: prepared.runs.length })}
              </Button>
            )}
          </section>
        )}
        {phase.kind === "started" && <p className="text-sm text-emerald-700 dark:text-emerald-300">{phase.proposals ? t("selectiveRun.startedWork", { runs: phase.runs, proposals: phase.proposals }) : t("selectiveRun.started", { count: phase.runs })}</p>}
        {phase.kind === "error" && (
          <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2 text-sm">{phase.message}{phase.conflict && <Button type="button" size="sm" variant="outline" onClick={() => void prepare()}>{t("selectiveRun.again")}</Button>}</AlertDescription></Alert>
        )}
      </div>
    </section>
  );
}
