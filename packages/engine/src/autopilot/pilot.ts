import { builtinSquads, defaultSquadId, isBuiltinSquadId } from "../squads/builtins.js";
import { resolveSquadLineup } from "../squads/resolve.js";
import { PILOT_STAGES, isPilotStage, splitStage, stageOf, type PilotStageId, type SquadFamily } from "../squads/stages.js";
import type { Squad, SquadRoster } from "../squads/types.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import { designBookUnit, designEntryUnit, isEmptyEntry } from "../editorial/consolidation/units.js";
import { normalizeExistingContentPolicy } from "./existing-content.js";
import {
  PILOT_PLAN_VERSION,
  PILOT_PRESETS,
  type PilotAction,
  type PilotActionId,
  type PilotEdit,
  type PilotEditEffect,
  type PilotEditProblem,
  type PilotEditResult,
  type PilotInput,
  type PilotNext,
  type PilotPlan,
  type PilotPresetId,
  type StageProgress,
} from "./pilot-types.js";
import { UPSTREAM_GATINGS, planChapterNumbers, type EnvironmentView } from "./pilot-view.js";

export { familyDriver, registerFamilyDriver, unregisterFamilyDriver } from "./pilot-drivers.js";
export { estimatePilot } from "./pilot-estimate.js";

/**
 * The pilot: the autopilot as a pipeline of six stages (docs-internal/autopilot-squads-spec.md §4; WP2a). Here, all pure: the presets, `pilotProgress` over the book as the planner
 * reads it, `pilotNext` (the only source of the primary button, both languages, both `validate` modes) and `applyPilotEdit` (the plan changed while it is stopped or
 * running). The runtime — the lazy units, the fill, the validation, the consolidation — is `environment-runs.ts` and the family drivers.
 */

const say = (en: string, it: string): { en: string; it: string } => ({ en, it });

// ─── Reading a plan softly ──────────────────────────────────────────────────────────

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function readBudget(value: unknown): PilotPlan["budget"] {
  const source = record(value) ?? {};
  const maxCost = typeof source.maxCost === "number" && Number.isFinite(source.maxCost) && source.maxCost > 0 ? source.maxCost : undefined;
  const maxTokens = typeof source.maxTokens === "number" && Number.isSafeInteger(source.maxTokens) && source.maxTokens > 0 ? source.maxTokens : undefined;
  const currency = typeof source.currency === "string" && source.currency.trim() ? source.currency.trim().slice(0, 8) : undefined;
  return { ...(maxCost !== undefined ? { maxCost } : {}), ...(currency ? { currency } : {}), ...(maxTokens !== undefined ? { maxTokens } : {}) };
}

/**
 * A plan as a start or a saved state gives it, read softly; `null` when it is not one (another `version`, no stages). Unknown stages and squads are left out, the
 * consent is kept only when it is exactly `true`.
 */
export function normalizePilotPlan(value: unknown): PilotPlan | null {
  const source = record(value);
  if (!source || source.version !== PILOT_PLAN_VERSION) return null;
  const stagesSource = record(source.stages);
  if (!stagesSource) return null;
  const stages = {} as PilotPlan["stages"];
  for (const stage of PILOT_STAGES) {
    const entry = record(stagesSource[stage]);
    const squad = entry && typeof entry.squad === "string" ? entry.squad.trim().slice(0, 80) : "";
    stages[stage] = { on: entry?.on === true, squad: squad || defaultSquadId(splitStage(stage).family) };
  }
  const chapters = source.chapters === "all" || source.chapters === undefined ? "all" : Array.isArray(source.chapters) ? [...new Set(source.chapters.filter((entry): entry is number => typeof entry === "number" && Number.isSafeInteger(entry) && entry >= 1))].sort((left, right) => left - right).slice(0, 1000) : "all";
  const deciders: NonNullable<PilotPlan["deciders"]> = {};
  const deciderSource = record(source.deciders);
  for (const stage of PILOT_STAGES) {
    const decider = deciderSource?.[stage];
    if (decider === "director" || decider === "author") deciders[stage] = decider;
  }
  const rosterSource = record(source.roster);
  if (!rosterSource) return null;
  const resolvedSource = record(source.resolved) ?? {};
  const resolved: PilotPlan["resolved"] = {};
  for (const stage of PILOT_STAGES) {
    const entry = record(resolvedSource[stage]);
    if (entry && entry.stage === stage && record(entry.lineup)) resolved[stage] = plain(entry) as unknown as NonNullable<PilotPlan["resolved"][PilotStageId]>;
  }
  const stopAfter = isPilotStage(source.stopAfter) ? source.stopAfter : null;
  const prompt = typeof source.prompt === "string" && source.prompt.trim() ? source.prompt.trim().slice(0, 4000) : undefined;
  return {
    version: PILOT_PLAN_VERSION,
    ...(typeof source.preset === "string" && (PILOT_PRESETS as readonly string[]).includes(source.preset) ? { preset: source.preset as PilotPresetId } : {}),
    stages,
    validate: source.validate === "each" ? "each" : "end",
    stopAfter,
    ...(Object.keys(deciders).length ? { deciders } : {}),
    confirmEach: source.confirmEach === true,
    directorMayApprove: source.directorMayApprove === true,
    chapters,
    book: source.book !== false,
    ...(source.existing !== undefined ? { existing: normalizeExistingContentPolicy(source.existing) } : {}),
    gating: (UPSTREAM_GATINGS as readonly unknown[]).includes(source.gating) ? (source.gating as PilotPlan["gating"]) : "require-upstream",
    includeConsolidated: source.includeConsolidated === true,
    ...(prompt ? { prompt } : {}),
    budget: readBudget(source.budget),
    resolved,
    roster: plain(rosterSource) as unknown as SquadRoster,
  };
}

// ─── Presets ────────────────────────────────────────────────────────────────────────

export interface PilotPresetInput {
  roster: SquadRoster;
  /** The squads of the book (`loadSquads`): the built-ins when absent. */
  squads?: readonly Squad[];
  /** The book's default squad of each family (`loadSquads().defaults`): the built-in Complete when absent. */
  defaults?: Partial<Record<SquadFamily, string>>;
  chapters?: "all" | number[];
  book?: boolean;
  prompt?: string;
  budget?: PilotPlan["budget"];
  existing?: PilotPlan["existing"];
  gating?: PilotPlan["gating"];
  includeConsolidated?: boolean;
}

const PRESET_STAGES: Record<PilotPresetId, readonly PilotStageId[]> = {
  "step-by-step": PILOT_STAGES,
  "director-design": PILOT_STAGES,
  "auto-design": ["design-create", "design-validate"],
  "auto-scripts": ["design-create", "design-validate", "scripting-create", "scripting-validate"],
  "auto-book": PILOT_STAGES,
};

/**
 * A plan from a preset (§4.1), pure: every preset takes the squads from the book's defaults and `validate: "end"`; the consent (`directorMayApprove`) is never ticked by a
 * preset. `step-by-step` asks before each stage; `director-design` stops after the Synopsis and leaves the validation of the Scripts and the prose to the author;
 * the other three go on by themselves up to the Synopsis, the Scripts or the whole book.
 */
export function pilotPreset(id: PilotPresetId, input: PilotPresetInput): PilotPlan {
  const language = input.roster.language;
  const squads = input.squads ?? builtinSquads(language);
  const on = new Set(PRESET_STAGES[id]);
  const stages = {} as PilotPlan["stages"];
  for (const stage of PILOT_STAGES) {
    const family = splitStage(stage).family;
    const named = input.defaults?.[family];
    const squad = squads.find((entry) => entry.id === named && entry.family === family) ?? squads.find((entry) => entry.id === defaultSquadId(family)) ?? builtinSquads(language).find((entry) => entry.id === defaultSquadId(family))!;
    stages[stage] = { on: on.has(stage), squad: squad.id };
  }
  const deciders: NonNullable<PilotPlan["deciders"]> = id === "director-design" ? { "scripting-validate": "author", "writing-validate": "author" } : {};
  const plan: PilotPlan = {
    version: PILOT_PLAN_VERSION,
    preset: id,
    stages,
    validate: "end",
    stopAfter: id === "director-design" ? "design-validate" : id === "auto-design" ? "design-validate" : id === "auto-scripts" ? "scripting-validate" : null,
    ...(Object.keys(deciders).length ? { deciders } : {}),
    confirmEach: id === "step-by-step",
    directorMayApprove: false,
    chapters: input.chapters ?? "all",
    book: input.book ?? true,
    ...(input.existing ? { existing: input.existing } : {}),
    gating: input.gating ?? "require-upstream",
    includeConsolidated: input.includeConsolidated ?? false,
    ...(input.prompt?.trim() ? { prompt: input.prompt.trim() } : {}),
    budget: input.budget ?? {},
    resolved: {},
    roster: input.roster,
  };
  plan.resolved = resolveStages(plan, squads);
  return plan;
}

/** The lineups of the stages that are on, resolved against the plan's roster; a squad that is not found stands in as the built-in Complete of its family. */
export function resolveStages(plan: PilotPlan, squads: readonly Squad[]): PilotPlan["resolved"] {
  const resolved: PilotPlan["resolved"] = {};
  for (const stage of PILOT_STAGES) {
    if (!plan.stages[stage].on) continue;
    const family = splitStage(stage).family;
    const squad = squads.find((entry) => entry.id === plan.stages[stage].squad && entry.family === family) ?? builtinSquads(plan.roster.language).find((entry) => entry.id === defaultSquadId(family));
    if (!squad) continue;
    const lineup = resolveSquadLineup(squad, stage, plan.roster);
    const decider = plan.deciders?.[stage];
    if (decider) lineup.lineup.decider = decider;
    resolved[stage] = lineup;
  }
  return resolved;
}

/** Who decides a validate stage in the plan: the plan's override, else the resolved lineup's, else the Director. */
export function stageDecider(plan: Pick<PilotPlan, "deciders" | "resolved">, stage: PilotStageId): "director" | "author" {
  return plan.deciders?.[stage] ?? plan.resolved[stage]?.lineup.decider ?? "director";
}

// ─── Progress ───────────────────────────────────────────────────────────────────────

interface Facts {
  /** The unit has a version: content, or a version that waits for a choice. */
  created: boolean;
  consolidated: boolean;
  proposal: boolean;
  /** The upstream is not canon yet: «open» (not consolidated) or «decision» (a proposal waits for a choice). */
  upstream: "canon" | "open" | "decision";
}

function designUpstreamOf(view: EnvironmentView, number: number): Facts["upstream"] {
  if (view.proposals.get(number)?.length) return "decision";
  const entry = view.outline.chapters.find((item) => item.number === number);
  if (!entry || entry.unreadable) return "open";
  const state = unitConsolidationState(designEntryUnit(entry), view.ledgers.design);
  return state.phase === "consolidated" && !state.flags.modified ? "canon" : "open";
}

function designFacts(view: EnvironmentView, plan: PilotPlan, numbers: readonly number[]): Facts[] {
  const facts: Facts[] = [];
  const one = (empty: boolean, consolidation: ReturnType<typeof designBookUnit>, proposals: number) => {
    const state = unitConsolidationState(consolidation, view.ledgers.design);
    facts.push({ created: !empty || proposals > 0, consolidated: !empty && state.phase === "consolidated" && !state.flags.modified, proposal: proposals > 0, upstream: "canon" });
  };
  if (plan.book) {
    const unit = designBookUnit(view.outline.book);
    one(unit.empty, unit, view.proposals.get(0)?.length ?? 0);
  }
  for (const number of numbers) {
    const entry = view.outline.chapters.find((item) => item.number === number);
    if (!entry) facts.push({ created: (view.proposals.get(number)?.length ?? 0) > 0, consolidated: false, proposal: (view.proposals.get(number)?.length ?? 0) > 0, upstream: "canon" });
    else one(isEmptyEntry(entry), designEntryUnit(entry), view.proposals.get(number)?.length ?? 0);
  }
  return facts;
}

function scriptingFacts(view: EnvironmentView, numbers: readonly number[]): Facts[] {
  return numbers.map((number) => {
    const state = view.scripting.find((item) => item.unit.chapter === number && item.ref.startsWith("chapter:"));
    const proposal = state?.phase === "decision";
    return { created: Boolean(state && !state.unit.empty) || Boolean(proposal), consolidated: Boolean(state && !state.unit.empty && state.phase === "consolidated" && !state.flags.modified), proposal: Boolean(proposal), upstream: designUpstreamOf(view, number) };
  });
}

function writingFacts(view: EnvironmentView, numbers: readonly number[]): Facts[] {
  return numbers.map((number) => {
    const chapter = view.snapshot.chapters.find((item) => item.number === number);
    const state = view.writingStates.find((item) => item.unit.chapter === number && item.ref.startsWith("chapter:"));
    const proposal = state?.phase === "decision";
    const readiness = view.writingReadiness.get(number);
    const design = designUpstreamOf(view, number);
    const scripts: Facts["upstream"] = readiness?.pendingScripts.length ? "decision" : readiness?.unapprovedScripts.length ? "open" : "canon";
    const upstream: Facts["upstream"] = design === "decision" || scripts === "decision" ? "decision" : design === "open" || scripts === "open" ? "open" : "canon";
    return { created: Boolean(chapter && chapter.paragraphs.length > 0) || Boolean(proposal), consolidated: Boolean(chapter && chapter.paragraphs.length > 0 && state?.phase === "consolidated" && !state.flags.modified), proposal: Boolean(proposal), upstream };
  });
}

/**
 * The progress of the six stages over the book as the planner reads it (`loadEnvironmentView`), pure. The units: the chapters of the plan (and the description of the book
 * in design). A create stage counts the units that have a version (content, or a version waiting for a choice); a validate stage the units consolidated. `running`: the stage
 * the autopilot works on now, for the state `working`.
 */
export function pilotProgress(view: EnvironmentView, plan: PilotPlan | null, options: { running?: PilotStageId | null } = {}): Record<PilotStageId, StageProgress> {
  const effective: PilotPlan = plan ?? ({ version: PILOT_PLAN_VERSION, stages: Object.fromEntries(PILOT_STAGES.map((stage) => [stage, { on: true, squad: defaultSquadId(splitStage(stage).family) }])) as PilotPlan["stages"], validate: "end", stopAfter: null, confirmEach: false, directorMayApprove: false, chapters: "all", book: true, gating: "require-upstream", includeConsolidated: false, budget: {}, resolved: {}, roster: { language: "en", director: null, brainstormers: [], ghostwriters: [], provocateurs: [], guardians: [], auditors: [], readers: [], researchers: [] } } satisfies PilotPlan);
  const numbers = planChapterNumbers(effective.chapters, view);
  const byFamily: Record<SquadFamily, Facts[]> = { design: designFacts(view, effective, numbers), scripting: scriptingFacts(view, numbers), writing: writingFacts(view, numbers) };
  const progress = {} as Record<PilotStageId, StageProgress>;
  for (const family of ["design", "scripting", "writing"] as const) {
    const facts = byFamily[family];
    const total = facts.length;
    const created = facts.filter((fact) => fact.created).length;
    const consolidated = facts.filter((fact) => fact.consolidated).length;
    const proposals = facts.filter((fact) => fact.proposal).length;
    const createStage = stageOf(family, "create");
    const validateStage = stageOf(family, "validate");
    const waiting = facts.filter((fact) => !fact.created);
    const blockedReason = family === "design" || !waiting.length || waiting.some((fact) => fact.upstream === "canon") || effective.gating === "skip" ? undefined : waiting.some((fact) => fact.upstream === "decision") ? ("upstream-decision" as const) : ("upstream-open" as const);
    for (const stage of [createStage, validateStage]) {
      const { kind } = splitStage(stage);
      const base = { stage, total, done: kind === "create" ? created : consolidated, proposals };
      if (!effective.stages[stage].on) {
        progress[stage] = { ...base, state: "off" };
        continue;
      }
      if (total === 0) {
        progress[stage] = { ...base, state: "done", reason: "nothing" };
        continue;
      }
      if (options.running === stage) {
        progress[stage] = { ...base, state: "working" };
        continue;
      }
      if (kind === "create") {
        if (created === total) progress[stage] = { ...base, state: proposals > 0 ? "waiting-decision" : "done" };
        else if (blockedReason && created === 0) progress[stage] = { ...base, state: "blocked", reason: blockedReason };
        else progress[stage] = { ...base, state: created === 0 ? "todo" : "partial" };
        continue;
      }
      if (consolidated === total) progress[stage] = { ...base, state: "done" };
      else if (proposals > 0 && created === total && stageDecider(effective, stage) === "author") progress[stage] = { ...base, state: "waiting-decision" };
      else progress[stage] = { ...base, state: consolidated === 0 ? "todo" : "partial" };
    }
  }
  return progress;
}

// ─── What to do next ────────────────────────────────────────────────────────────────

const FAMILY_NAMES: Record<SquadFamily, { en: string; it: string }> = {
  design: say("Design", "Progetto"),
  scripting: say("Scripting", "Script"),
  writing: say("Writing", "Scrittura"),
};

const STAGE_NAMES: Record<PilotStageId, { en: string; it: string }> = {
  "design-create": say("Design · create", "Progetto · crea"),
  "design-validate": say("Design · validate", "Progetto · valida"),
  "scripting-create": say("Scripts · create", "Script · crea"),
  "scripting-validate": say("Scripts · validate", "Script · valida"),
  "writing-create": say("Writing · create", "Scrittura · crea"),
  "writing-validate": say("Writing · validate", "Scrittura · valida"),
};

export function pilotStageName(stage: PilotStageId): { en: string; it: string } {
  return STAGE_NAMES[stage];
}

interface ActionContext {
  count?: number;
  /** The chapter in progress, 1-based (`continue-writing`). */
  chapter?: number;
  total?: number;
  each: boolean;
  stage: PilotStageId | null;
}

type Text = { en: string; it: string };

const TEXTS: Record<PilotActionId, (context: ActionContext) => { label: Text; hint: Text }> = {
  "start-design": (c) => ({ label: say("Start the design", "Avvia il progetto"), hint: say(`The Brainstormer proposes the description of the book and each chapter, the room reviews each one${c.each ? " and each is validated as it is made" : ""}.`, `Il Brainstormer propone la descrizione del libro e ogni capitolo, la stanza rivede ciascuno${c.each ? " e ciascuno è validato appena fatto" : ""}.`) }),
  "continue-design": (c) => ({ label: say(`Complete the design (${c.count ?? 0} chapters left)`, `Completa il progetto (mancano ${c.count ?? 0} capitoli)`), hint: say(`Only the chapters still without a design are made${c.each ? "; each is validated as it is made" : ""}.`, `Si fanno solo i capitoli ancora senza progetto${c.each ? "; ciascuno è validato appena fatto" : ""}.`) }),
  "decide-design-director": (c) => ({ label: say(`Let the Director decide the design — ${c.count ?? 0} drafts`, `Lascia decidere al Direttore il progetto — ${c.count ?? 0} bozze`), hint: say("The Director compares each draft with the entry, blind, and uses the better one.", "Il Direttore confronta ogni bozza con la voce, alla cieca, e usa la migliore.") }),
  "decide-design-director-missing": () => ({ label: say("Let the Director decide the project and the missing chapters", "Lascia decidere al Direttore il progetto e i capitoli mancanti"), hint: say("The entries are still empty: the Director uses the drafts as the working text.", "Le voci sono ancora vuote: il Direttore usa le bozze come testo di lavoro.") }),
  "review-design": (c) => ({ label: say(`Review the ${c.count ?? 0} drafts in the Studio`, `Rivedi le ${c.count ?? 0} bozze nello Studio`), hint: say("You decide the drafts of the Synopsis yourself.", "Le bozze della Sinossi le decidi tu.") }),
  "validate-design": () => ({ label: say("Validate and approve the design", "Valida e approva il progetto"), hint: say("The readers read the whole Synopsis, the auditors check, the Director decides; what passes is approved.", "I lettori leggono tutta la Sinossi, i revisori controllano, decide il Direttore; ciò che passa è approvato.") }),
  "start-scripts": (c) => ({ label: say(`Start the Scripts (${c.count ?? 0} chapters)`, `Avvia gli Script (${c.count ?? 0} capitoli)`), hint: say(`The Scripts of each chapter are written after the room has discussed the scenes${c.each ? "; each chapter is validated as it is made" : ""}.`, `Gli Script di ogni capitolo si scrivono dopo che la stanza ha discusso le scene${c.each ? "; ogni capitolo è validato appena fatto" : ""}.`) }),
  "continue-scripts": (c) => ({ label: say(`Continue with the Scripts (${c.count ?? 0} left)`, `Continua con gli Script (ne mancano ${c.count ?? 0})`), hint: say("Only the chapters still without Scripts are made.", "Si fanno solo i capitoli ancora senza Script.") }),
  "decide-scripts-director": () => ({ label: say("Let the Director choose the Scripts", "Lascia scegliere al Direttore gli Script"), hint: say("The Director compares the Scripts and each proposal scene by scene.", "Il Direttore confronta gli Script e ogni proposta scena per scena.") }),
  "review-scripts": () => ({ label: say("Review the Scripts", "Rivedi gli Script"), hint: say("You choose among the Scripts and their proposals.", "Scegli tu tra gli Script e le loro proposte.") }),
  "validate-scripts": () => ({ label: say("Validate and approve the Scripts", "Valida e approva gli Script"), hint: say("Each chapter's Scripts are read again by the validate editorial squad; what passes is approved.", "Gli Script di ogni capitolo sono riletti dalla squadra editoriale di validazione; ciò che passa è approvato.") }),
  "start-writing": (c) => ({ label: say(`Start writing the chapters (${c.count ?? 0})`, `Inizia a scrivere i capitoli (${c.count ?? 0})`), hint: say(`Each chapter is written from its approved Scripts${c.each ? " and validated as it is made" : ""}.`, `Ogni capitolo si scrive dai suoi Script approvati${c.each ? " e si valida appena fatto" : ""}.`) }),
  "continue-writing": (c) => ({ label: say(`Continue writing (chapter ${c.chapter ?? 1} of ${c.total ?? 1})`, `Continua a scrivere (capitolo ${c.chapter ?? 1} di ${c.total ?? 1})`), hint: say("The next chapter is written on the summary of the ones before.", "Il prossimo capitolo si scrive sul riassunto di quelli prima.") }),
  "decide-writing-director": () => ({ label: say("Let the Director choose the chapters", "Lascia scegliere al Direttore i capitoli"), hint: say("The Director chooses between each written chapter and its proposal.", "Il Direttore sceglie tra ogni capitolo scritto e la sua proposta.") }),
  "review-writing": () => ({ label: say("Review the chapters", "Rivedi i capitoli"), hint: say("You choose among the chapters and their proposals.", "Scegli tu tra i capitoli e le loro proposte.") }),
  "validate-writing": () => ({ label: say("Validate the chapters", "Valida i capitoli"), hint: say("Each written chapter is read again by the validate editorial squad; what passes is approved and frozen.", "Ogni capitolo scritto è riletto dalla squadra editoriale di validazione; ciò che passa è approvato e congelato.") }),
  "resume-after-pause": (c) => ({ label: say(`Resume — ${STAGE_NAMES[c.stage ?? "design-create"].en}`, `Riprendi — ${STAGE_NAMES[c.stage ?? "design-create"].it}`), hint: say("It goes on where you paused it; nothing is decided by resuming.", "Riparte da dove l'hai fermato; riprendere non decide nulla.") }),
  "fix-upstream-design": () => ({ label: say("Approve the Synopsis first", "Approva prima la Sinossi"), hint: say("The Scripts are written from an approved design.", "Gli Script si scrivono da un progetto approvato.") }),
  "fix-upstream-scripts": () => ({ label: say("Approve the Scripts first", "Approva prima gli Script"), hint: say("The chapters are written from approved Scripts.", "I capitoli si scrivono da Script approvati.") }),
  "approve-gate": () => ({ label: say("Approve the plan", "Approva il piano"), hint: say("The plan waits for your approval before the autopilot goes on.", "Il piano aspetta la tua approvazione prima che l'autopilot prosegua.") }),
  retry: () => ({ label: say("Retry", "Riprova"), hint: say("The autopilot stopped with an error: it tries the step again.", "L'autopilot si è fermato con un errore: riprova il passo.") }),
  answer: () => ({ label: say("Answer the Director", "Rispondi al Direttore"), hint: say("The Director has a question for you before going on.", "Il Direttore ha una domanda per te prima di proseguire.") }),
  pause: () => ({ label: say("Pause", "Pausa"), hint: say("It stops after the step in progress.", "Si ferma dopo il passo in corso.") }),
  "plan-next": () => ({ label: say("Choose what comes next", "Scegli cosa viene dopo"), hint: say("The stages of the plan up to here are over: change the plan, or start the next stage.", "Le fasi del piano fin qui sono finite: cambia il piano o avvia la fase successiva.") }),
  "finished-plan": () => ({ label: say("The plan is done", "Il piano è finito"), hint: say("Every stage that was on is done: change the plan to go further.", "Ogni fase attiva è finita: cambia il piano per andare oltre.") }),
  "finished-all": () => ({ label: say("The book is written and approved", "Il libro è scritto e approvato"), hint: say("Open the result.", "Apri il risultato.") }),
  "open-stage": (c) => ({ label: say(c.stage?.startsWith("design") ? "Review it myself in the Studio" : c.stage?.startsWith("scripting") ? "Review it myself in Scripting" : "Review it myself in Writing", c.stage?.startsWith("design") ? "Rivedi io nello Studio" : c.stage?.startsWith("scripting") ? "Rivedi io in Script" : "Rivedi io in Scrittura"), hint: say("Open the page of this stage.", "Apri la pagina di questa fase.") }),
  "change-plan": () => ({ label: say("Change the plan or the editorial squad", "Cambia il piano o la squadra editoriale"), hint: say("Edit the stages, the editorial squads, where it stops and the budget.", "Modifica le fasi, le squadre editoriali, dove si ferma e il budget.") }),
  "run-one-chapter": () => ({ label: say("Run only one chapter", "Fai solo un capitolo"), hint: say("Work on one chapter and stop.", "Lavora su un capitolo e si ferma.") }),
};

function action(id: PilotActionId, stage: PilotStageId | null, context: Partial<ActionContext> & { each: boolean }, count?: number): PilotAction {
  const texts = TEXTS[id]({ ...context, stage, ...(count !== undefined ? { count } : {}) });
  return { id, stage, label: texts.label, hint: texts.hint, ...(count !== undefined ? { count } : {}) };
}

function headlineOf(stage: PilotStageId, progress: StageProgress): { en: string; it: string } {
  const { family, kind } = splitStage(stage);
  const name = FAMILY_NAMES[family];
  const counts = `${progress.done}/${progress.total}`;
  const created = family === "writing" ? say("Chapters written", "Capitoli scritti") : family === "scripting" ? say("Scripts created", "Script creati") : say("Design created", "Progetto creato");
  if (progress.state === "blocked") return say(`${name.en}: waiting for the approved ${family === "writing" ? "Scripts" : "design"}`, `${name.it}: aspetta ${family === "writing" ? "gli Script approvati" : "il progetto approvato"}`);
  if (kind === "create") {
    if (progress.state === "waiting-decision") return say(`${created.en}: ${counts} · waiting for validation`, `${created.it}: ${counts} · in attesa di validazione`);
    if (progress.state === "todo") return say(`${name.en}: not started`, `${name.it}: da avviare`);
    return say(`${created.en}: ${counts}`, `${created.it}: ${counts}`);
  }
  if (progress.state === "waiting-decision") return say(`${name.en}: ${counts} approved · waiting for your decision`, `${name.it}: ${counts} approvati · aspetta la tua decisione`);
  return say(`${name.en}: ${counts} approved · waiting for validation`, `${name.it}: ${counts} approvati · in attesa di validazione`);
}

function stageActionId(stage: PilotStageId, progress: StageProgress, input: PilotInput): PilotActionId {
  const { family, kind } = splitStage(stage);
  const noun = family === "design" ? "design" : family === "scripting" ? "scripts" : "writing";
  const plan = input.plan;
  if (progress.state === "blocked") return family === "writing" ? "fix-upstream-scripts" : "fix-upstream-design";
  if (progress.state === "waiting-decision") {
    const validate = stageOf(family, "validate");
    const author = plan ? stageDecider(plan, validate) === "author" : false;
    if (kind === "validate") return author ? (`review-${noun}` as PilotActionId) : (`validate-${noun}` as PilotActionId);
    if (family === "design") return author ? "review-design" : progress.proposals >= progress.total ? "decide-design-director-missing" : "decide-design-director";
    return (author ? `review-${noun}` : `decide-${noun}-director`) as PilotActionId;
  }
  if (kind === "validate") return `validate-${noun}` as PilotActionId;
  return (progress.state === "todo" ? `start-${noun}` : `continue-${noun}`) as PilotActionId;
}

/**
 * The one function that says what to do next (§4.2, §4.3); pure. The rules, in order: an error or a question of the autopilot; running (pause); a planning gate; a pause the
 * author made (resume, naming the stage); the first stage that is on and not done — over when `stopAfter` has been reached, finished when none is left —, and for it,
 * by its state: blocked → approve the upstream first; waiting → decide or review; todo/partial → start/continue/validate.
 */
export function pilotNext(input: PilotInput): PilotNext {
  const each = input.plan?.validate === "each";
  const plan = input.plan;
  const on = (stage: PilotStageId) => (plan ? plan.stages[stage].on : input.progress[stage].state !== "off");
  const current = PILOT_STAGES.find((stage) => on(stage) && input.progress[stage].state !== "done") ?? null;
  const secondaryFor = (stage: PilotStageId | null): PilotAction[] => [
    ...(stage ? [action("open-stage", stage, { each })] : []),
    action("change-plan", stage, { each }),
    ...(stage ? [action("run-one-chapter", stage, { each })] : []),
  ].slice(0, 3);
  const result = (primary: PilotAction, headline: Text, stage: PilotStageId | null): PilotNext => ({ primary, secondary: secondaryFor(stage), headline, stage });

  if (input.autopilot.error) return result(action("retry", null, { each }), say("The autopilot stopped with an error", "L'autopilot si è fermato con un errore"), null);
  if (input.autopilot.question) return result(action("answer", null, { each }), say("The Director has a question for you", "Il Direttore ha una domanda per te"), null);
  if (input.autopilot.running) {
    const progress = current ? input.progress[current] : null;
    const headline = current && progress ? say(`Working on ${STAGE_NAMES[current].en}: ${progress.done}/${progress.total}`, `Al lavoro su ${STAGE_NAMES[current].it}: ${progress.done}/${progress.total}`) : say("The autopilot is working", "L'autopilot sta lavorando");
    return result(action("pause", current, { each }), headline, current);
  }
  // The classic planning gates are the old pipeline's: a plan whose every stage is done is finished, whatever gate is left waiting behind it; a stop at the end of a stage is the pilot's own, and its next stage is what comes next (the campaign goes on without those gates).
  if (input.autopilot.planGate && current && input.autopilot.pausedBy !== "stage-end") return result(action("approve-gate", null, { each }), say("The plan waits for your approval", "Il piano aspetta la tua approvazione"), null);
  const pausedByAuthor = input.autopilot.pausedBy === "author" || input.autopilot.pausedBy === "limit" || input.autopilot.pausedBy === "budget" || input.autopilot.pausedBy === "server";
  if (pausedByAuthor && current) {
    const name = STAGE_NAMES[current];
    const why = input.autopilot.pausedBy === "budget" || input.autopilot.pausedBy === "limit" ? say(`Stopped by the budget in ${name.en}`, `Fermato dal budget in ${name.it}`) : say(`Paused in ${name.en}: ${input.progress[current].done}/${input.progress[current].total}`, `In pausa in ${name.it}: ${input.progress[current].done}/${input.progress[current].total}`);
    return result(action("resume-after-pause", current, { each }), why, current);
  }
  const stopAt = plan?.stopAfter ? PILOT_STAGES.indexOf(plan.stopAfter) : -1;
  if (!current) {
    const finishedAll = PILOT_STAGES.every((stage) => on(stage));
    return result(action(finishedAll ? "finished-all" : "finished-plan", null, { each }), finishedAll ? say("The book is written and approved", "Il libro è scritto e approvato") : say("Every stage of the plan is done", "Ogni fase del piano è finita"), null);
  }
  if (stopAt >= 0 && PILOT_STAGES.indexOf(current) > stopAt) {
    const last = plan!.stopAfter!;
    return result(action("plan-next", last, { each }), say(`${STAGE_NAMES[last].en} is over: choose what comes next`, `${STAGE_NAMES[last].it} è finita: scegli cosa viene dopo`), last);
  }
  const progress = input.progress[current];
  const id = stageActionId(current, progress, input);
  const remaining = Math.max(0, progress.total - progress.done);
  const count = id === "continue-design" || id === "continue-scripts" || id === "start-scripts" || id === "start-writing" ? (id === "start-scripts" || id === "start-writing" ? progress.total : remaining) : id === "decide-design-director" || id === "decide-design-director-missing" || id === "review-design" ? progress.proposals : undefined;
  const primary = action(id, current, { each, chapter: progress.done + 1, total: progress.total }, count);
  return result(primary, headlineOf(current, progress), current);
}

// ─── Editing the plan ───────────────────────────────────────────────────────────────

function familyOfSquadId(id: string): SquadFamily | null {
  if (!isBuiltinSquadId(id)) return null;
  const match = /^builtin-(design|scripting|writing)-/.exec(id);
  return match ? (match[1] as SquadFamily) : null;
}

/**
 * The plan changed while it is stopped or running (§4.5), pure. A stage that is done cannot be switched or re-squadded; a stage not started takes any change from when it
 * starts; the one that is running takes a new squad from its next unit and cannot be switched off. `stopAfter` can be set to any stage not yet over (or none); `validate`
 * can change unless a validate stage is running; `chapters` can grow, but not drop chapters already created; the consent is only ever what the author's edit says.
 * A change that is refused is left out and said (`problems`); the rest is applied. `squads`: when given, a squad id is checked against it (unknown, wrong family).
 */
export function applyPilotEdit(plan: PilotPlan, edit: PilotEdit, progress: Record<PilotStageId, StageProgress>, running: PilotStageId | null, squads?: readonly Squad[]): PilotEditResult {
  const next: PilotPlan = plain(plan);
  const problems: PilotEditProblem[] = [];
  const effect: PilotEditEffect[] = [];
  const note = (stage: PilotStageId, from: PilotEditEffect["from"]) => {
    const existing = effect.find((entry) => entry.stage === stage);
    if (existing) existing.from = from;
    else effect.push({ stage, from });
  };
  for (const [key, change] of Object.entries(edit.stages ?? {})) {
    if (!isPilotStage(key) || !change) {
      problems.push({ path: `stages.${key}`, code: "invalid", message: `«${key}» is not a stage of the pilot.` });
      continue;
    }
    const stage = key;
    const state = progress[stage]?.state;
    if (change.on !== undefined && change.on !== next.stages[stage].on) {
      if (state === "done") problems.push({ path: `stages.${stage}.on`, code: "stage-done", message: `${stage} is done: it cannot be switched. To redo it, start a new plan on those units.` });
      else if (running === stage && change.on === false) problems.push({ path: `stages.${stage}.on`, code: "stage-running", message: `${stage} is running: it cannot be switched off while a unit is in progress.` });
      else {
        next.stages[stage].on = change.on;
        note(stage, "next-stage");
      }
    }
    if (change.squad !== undefined && change.squad !== next.stages[stage].squad) {
      const family = splitStage(stage).family;
      const known = squads ? squads.find((entry) => entry.id === change.squad) : undefined;
      const declared = known?.family ?? familyOfSquadId(change.squad);
      if (state === "done") problems.push({ path: `stages.${stage}.squad`, code: "stage-done", message: `${stage} is done: its editorial squad cannot change.` });
      else if (squads && !known) problems.push({ path: `stages.${stage}.squad`, code: "unknown-squad", message: `There is no editorial squad «${change.squad}».` });
      else if (declared && declared !== family) problems.push({ path: `stages.${stage}.squad`, code: "wrong-family", message: `The editorial squad «${change.squad}» is for ${declared}, not for ${stage}.` });
      else {
        next.stages[stage].squad = change.squad;
        delete next.resolved[stage];
        if (next.deciders) delete next.deciders[stage];
        note(stage, running === stage ? "next-unit" : "next-stage");
      }
    }
  }
  if (edit.stopAfter !== undefined) {
    if (edit.stopAfter !== null && !isPilotStage(edit.stopAfter)) problems.push({ path: "stopAfter", code: "invalid", message: `«${String(edit.stopAfter)}» is not a stage of the pilot.` });
    else if (edit.stopAfter !== null && progress[edit.stopAfter]?.state === "done") problems.push({ path: "stopAfter", code: "stage-done", message: `${edit.stopAfter} is over already.` });
    else next.stopAfter = edit.stopAfter;
  }
  if (edit.validate !== undefined) {
    if (edit.validate !== "end" && edit.validate !== "each") problems.push({ path: "validate", code: "invalid", message: "validate is «end» or «each»." });
    else if (running && splitStage(running).kind === "validate" && edit.validate !== next.validate) problems.push({ path: "validate", code: "stage-running", message: `${running} is running: the way it validates cannot change under it.` });
    else next.validate = edit.validate;
  }
  if (edit.confirmEach !== undefined) next.confirmEach = edit.confirmEach === true;
  if (edit.chapters !== undefined) {
    const createdAny = (["design-create", "scripting-create", "writing-create"] as const).some((stage) => (progress[stage]?.done ?? 0) > 0);
    const requested = edit.chapters;
    if (requested !== "all" && (!Array.isArray(requested) || !requested.every((entry) => Number.isSafeInteger(entry) && entry >= 1))) problems.push({ path: "chapters", code: "invalid", message: "chapters is «all» or a list of chapter numbers." });
    else if (requested !== "all" && createdAny && (next.chapters === "all" || next.chapters.some((entry) => !requested.includes(entry)))) problems.push({ path: "chapters", code: "invalid", message: "A chapter already created is not removed from the plan: chapters can only grow." });
    else next.chapters = requested === "all" ? "all" : [...new Set(requested)].sort((left, right) => left - right);
  }
  if (edit.budget !== undefined) next.budget = readBudget(edit.budget);
  if (edit.directorMayApprove !== undefined) next.directorMayApprove = edit.directorMayApprove === true;
  // The deciders of the plan follow the squads that were not changed; the lineups are resolved again when the next unit starts.
  if (running) {
    const rest = PILOT_STAGES.filter((stage) => next.stages[stage].on && progress[stage]?.state !== "done" && stage !== running);
    for (const stage of rest) if (!effect.some((entry) => entry.stage === stage)) note(stage, "next-stage");
    if (!effect.some((entry) => entry.stage === running)) note(running, "now");
  }
  delete next.preset;
  if (unsupervised(next)) problems.push({ path: "directorMayApprove", code: "consent", message: "A validate stage the Director decides runs without stopping after it: the pilot stops there until you consent (directorMayApprove)." });
  return { plan: next, problems, effect };
}

/** Whether a validate stage that is on is decided by the Director with no stop after it and no consent (the pilot holds there). */
export function unsupervised(plan: PilotPlan): boolean {
  if (plan.directorMayApprove || plan.confirmEach) return false;
  return PILOT_STAGES.some((stage) => splitStage(stage).kind === "validate" && plan.stages[stage].on && stageDecider(plan, stage) === "director" && plan.stopAfter !== stage);
}
