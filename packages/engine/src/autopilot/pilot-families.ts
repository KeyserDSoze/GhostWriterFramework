import type { OutlineChapterEntry } from "../book/outline.js";
import type { BookStore } from "../book/store.js";
import type { EditorialRunRequest } from "../editorial/config.js";
import { consolidateUnits } from "../editorial/consolidation/operations.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import { DESIGN_BOOK_REF, designBookUnit, designEntryUnit, designUnitRef, isEmptyEntry } from "../editorial/consolidation/units.js";
import { scriptingChapterRef } from "../script/units.js";
import type { ConsolidationUnit } from "../editorial/consolidation/types.js";
import { EDITORIAL_PRESETS, type EditorialMode, type EditorialPresetId, type EditorialRunStatus } from "../editorial/types.js";
import { EDITORIAL_PRESET_DEFINITIONS } from "../editorial/presets.js";
import { resolveProposals } from "../editorial/versions/resolve.js";
import { scriptingConsolidationUnits } from "../script/states.js";
import { lineupToEditorialRequest, type ResolvedLineup } from "../squads/resolve.js";
import { splitStage, type PilotStageId } from "../squads/stages.js";
import { isItalian } from "../util/text.js";
import { existingApplyPolicy, normalizeExistingContentPolicy, writtenChaptersImpact, type ExistingContentPolicy } from "./existing-content.js";
import { familyDriver, registerFamilyDriver, type PilotDriverContext } from "./pilot-drivers.js";
import { fillDesignUnit, fillScriptUnit } from "./pilot-fill.js";
import type { FamilyStageDriver, FamilyStageDriverContext, PilotConsolidateOutcome, PilotHeld, PilotUnitPlan } from "./pilot-types.js";
import { loadEnvironmentView, planChapterNumbers, type EnvironmentView } from "./pilot-view.js";
import { writingStageDriver } from "./pilot-writing.js";

/**
 * The design and Scripts drivers of the pilot (docs-internal/autopilot-squads-spec.md §2.2, §5.2; WP2a): which units a stage works on and what happens with each, the request of
 * the run of one unit (`lineupToEditorialRequest` of the stage's lineup), the fill after a create run, the validation (the proposals first, then the review run) and the
 * consolidation of what the run approved. The writing driver is `pilot-writing.ts` (WP2b); it is registered here too, so that one import brings the three.
 */

/** The unit of the validation of a whole Synopsis (design-validate with `validate: "end"`: one book-wide run). */
export const SYNOPSIS_VALIDATION_REF = "synopsis:book";

const APPROVED: ReadonlySet<EditorialRunStatus> = new Set(["approved", "applied", "verified"]);

const say = (italian: boolean, en: string, it: string) => (italian ? it : en);

type HoldReason = PilotHeld["reason"];

function holdMessage(italian: boolean, reason: HoldReason, chapter?: number): string {
  const unit = chapter === undefined ? say(italian, "The description of the book", "La descrizione del libro") : say(italian, `Chapter ${chapter}`, `Il capitolo ${chapter}`);
  switch (reason) {
    case "consolidated":
      return say(italian, `${unit} is consolidated: it is left as it is (reopen it, or ask for consolidated units too).`, `${unit} è consolidato: resta com'è (riaprilo, o chiedi anche le unità consolidate).`);
    case "frozen":
      return say(italian, `${unit} is frozen: it is never revised by a policy.`, `${unit} è congelato: non viene mai rivisto da una politica.`);
    case "keep":
      return say(italian, `${unit} already has content: it is left as it is.`, `${unit} ha già del contenuto: resta com'è.`);
    case "upstream-decision":
      return say(italian, `${unit}: a proposal waits for your decision, and a version waiting for a choice is not canon.`, `${unit}: una proposta aspetta la tua decisione, e una versione in attesa di scelta non è canone.`);
    case "upstream-open":
      return say(italian, `${unit}: its design is not consolidated.`, `${unit}: il suo progetto non è consolidato.`);
    case "unavailable":
      return say(italian, "The engine has no workflow for this stage.", "Il motore non ha un flusso per questa fase.");
    case "unreadable":
      return say(italian, `${unit} cannot be read: correct it first.`, `${unit} non si legge: correggilo prima.`);
    case "invalid":
      return say(italian, `${unit}: the request of the run is not valid.`, `${unit}: la richiesta del giro non è valida.`);
    case "needs-consent":
      return say(italian, "The Director may approve in your name only after your consent in the plan.", "Il Direttore può approvare a tuo nome solo dopo il tuo consenso nel piano.");
  }
}

function withPeriod(text: string): string {
  const trimmed = text.trim();
  return !trimmed || /[.!?…»"')\]]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function policyOf(existing: ReturnType<typeof normalizeExistingContentPolicy>, kind: "synopsis" | "script", chapter?: number): ExistingContentPolicy {
  const own = chapter === undefined ? undefined : existing.chapters?.[chapter]?.[kind];
  return own ?? (kind === "script" ? existing.script ?? "draft" : existing[kind]);
}

function contextOf(context: FamilyStageDriverContext): PilotDriverContext {
  return context as PilotDriverContext;
}

/** `chapter-scripting`, or the engine's other Scripts preset for a chapter; none when the engine has no Scripting workflow. */
function scriptingPreset(): EditorialPresetId | null {
  const known = EDITORIAL_PRESETS as readonly string[];
  if (known.includes("chapter-scripting")) return "chapter-scripting" as EditorialPresetId;
  return EDITORIAL_PRESETS.find((id) => (EDITORIAL_PRESET_DEFINITIONS[id]?.payload as string) === "script" && EDITORIAL_PRESET_DEFINITIONS[id].scopes.includes("chapter")) ?? null;
}

/** The design upstream of a chapter (its entry) as a later stage sees it: canon (consolidated as it is), waiting for a decision, or open. */
function designUpstream(view: EnvironmentView, number: number): { state: "canon" | "decision" | "open"; proposals: string[] } {
  const entry = view.outline.chapters.find((item) => item.number === number);
  const proposals = view.proposals.get(number) ?? [];
  if (proposals.length) return { state: "decision", proposals };
  if (!entry || entry.unreadable) return { state: "open", proposals };
  const state = unitConsolidationState(designEntryUnit(entry), view.ledgers.design);
  return { state: state.phase === "consolidated" && !state.flags.modified ? "canon" : "open", proposals };
}

function lineupObjective(context: FamilyStageDriverContext, ...parts: string[]): string {
  return [context.plan.prompt ? withPeriod(context.plan.prompt) : "", context.resolved.lineup.objective ? withPeriod(context.resolved.lineup.objective) : "", ...parts].filter(Boolean).join(" ");
}

function validateRequest(context: FamilyStageDriverContext, request: EditorialRunRequest): EditorialRunRequest {
  // When the lineup says the Director accepts the best version if a target is not reached, the last round asks for a final decision (never silent: recorded at the consolidation).
  if (context.resolved.lineup.onShortfall !== "accept-best" || !request.rounds) return request;
  return { ...request, rounds: { ...request.rounds, forceFinalDecision: true } };
}

function deciderOf(resolved: ResolvedLineup): "director" | "author" {
  return resolved.lineup.decider === "author" ? "author" : "director";
}

function directorOrBrainstormer(resolved: ResolvedLineup): "director" | "director-brainstormer" {
  return resolved.lineup.brainstormer ? "director-brainstormer" : "director";
}

/** What a validation run's end says for the consolidation: approved, approved with the Director's forced decision on the best version (a shortfall), or not. */
function verdictOf(run: { status: EditorialRunStatus; shortfall?: boolean }, resolved: ResolvedLineup): "approved" | "shortfall" | "below" {
  if (APPROVED.has(run.status)) return run.shortfall ? "shortfall" : "approved";
  if (resolved.lineup.onShortfall === "accept-best" && run.status === "completed_proposed") return "shortfall";
  return "below";
}

async function consolidateGroups(store: BookStore, input: { level: "design" | "scripting"; stage: PilotStageId; by: "director" | "author"; units: ConsolidationUnit[]; shortfall: boolean; held?: ReadonlyMap<string, string>; now: Date; italian: boolean }): Promise<{ consolidated: string[]; held: Array<{ ref: string; reason: string }> }> {
  if (!input.units.length) return { consolidated: [], held: [] };
  const note = input.shortfall ? say(input.italian, "The readers' or the Director's target was not reached: the Director accepted the best version (shortfall).", "Il traguardo dei lettori o del Direttore non è stato raggiunto: il Direttore ha accettato la versione migliore (shortfall).") : undefined;
  const result = await consolidateUnits(store, { level: input.level, units: input.units, by: input.by, via: `pilot:${input.stage}`, ...(note ? { note } : {}), ...(input.held ? { held: input.held } : {}), now: input.now, message: `Consolidate what the pilot validated (${input.stage})` });
  return {
    consolidated: result.outcomes.filter((outcome) => outcome.outcome === "consolidated" || outcome.outcome === "reconsolidated" || (outcome.outcome === "skipped" && outcome.reason === "already")).map((outcome) => outcome.ref),
    held: result.outcomes.filter((outcome) => outcome.outcome === "skipped" && outcome.reason !== "already").map((outcome) => ({ ref: outcome.ref, reason: outcome.detail ?? outcome.reason ?? "skipped" })),
  };
}

// ─── Design ─────────────────────────────────────────────────────────────────────────

function isPartial(entry: Pick<OutlineChapterEntry, "title" | "body">): boolean {
  return !entry.title.trim() || !entry.body.trim();
}

const designDriver: FamilyStageDriver = {
  family: "design",

  async plan(context, stage) {
    const italian = isItalian(context.language);
    const { kind } = splitStage(stage);
    const view = await loadEnvironmentView(context.store, { phases: ["design"] });
    const plan = context.plan;
    const explicit = plan.existing !== undefined;
    const existing = normalizeExistingContentPolicy(plan.existing);
    const numbers = planChapterNumbers(plan.chapters, view);
    const units: PilotUnitPlan[] = [];
    const held: PilotHeld[] = [];
    const decider = deciderOf(context.resolved);
    const push = (unit: PilotUnitPlan) => units.push(unit);
    const hold = (unit: PilotUnitPlan, reason: HoldReason) => held.push({ unit, reason, message: holdMessage(italian, reason, unit.chapter) });

    const covered: Array<{ unit: PilotUnitPlan; consolidation: ConsolidationUnit; empty: boolean; proposals: string[] }> = [];
    if (plan.book) {
      const book = view.outline.book;
      const unit = designBookUnit(book);
      const base = { stage, ref: DESIGN_BOOK_REF, label: say(italian, "The description of the book", "La descrizione del libro") };
      covered.push({ unit: { ...base, action: kind === "create" ? "create" : "review" }, consolidation: unit, empty: unit.empty, proposals: view.proposals.get(0) ?? [] });
    }
    for (const number of numbers) {
      const entry = view.outline.chapters.find((item) => item.number === number);
      const ref = entry ? designUnitRef(entry) : `chapter:${number}`;
      const base = { stage, ref, chapter: number, label: say(italian, `The design of chapter ${number}`, `Il progetto del capitolo ${number}`) };
      covered.push({ unit: { ...base, action: kind === "create" ? "create" : "review" }, consolidation: entry ? designEntryUnit(entry) : { level: "design", ref, label: base.label, fingerprint: null, empty: true, dependencies: [], chapter: number }, empty: !entry || isEmptyEntry(entry), proposals: view.proposals.get(number) ?? [] });
    }

    if (kind === "create") {
      for (const item of covered) {
        const { unit, consolidation } = item;
        const entry = unit.chapter === undefined ? view.outline.book : view.outline.chapters.find((candidate) => candidate.number === unit.chapter);
        const state = unitConsolidationState(consolidation, view.ledgers.design);
        const policy = policyOf(existing, "synopsis", unit.chapter);
        if (entry?.unreadable) hold(unit, "unreadable");
        else if (state.phase === "consolidated" && !plan.includeConsolidated) hold(unit, "consolidated");
        else if (item.proposals.length) held.push({ unit, reason: "keep", message: say(italian, "A version already waits for a choice: it is the created one.", "Una versione aspetta già una scelta: è quella creata.") });
        else if (item.empty) push({ ...unit, action: "create" });
        else if (unit.chapter !== undefined && entry && isPartial(entry as OutlineChapterEntry)) push({ ...unit, action: "complete" });
        else if (state.phase === "consolidated") push({ ...unit, action: "refine" });
        else if (explicit && policy !== "keep") push({ ...unit, action: "refine" });
        else hold(unit, "keep");
      }
      return { units, held };
    }

    // design-validate: what exists, is not consolidated, and has no proposal the author must still decide.
    const pending = covered.filter((item) => {
      if (item.empty || item.consolidation.unreadable) return false;
      const state = unitConsolidationState(item.consolidation, view.ledgers.design);
      return !(state.phase === "consolidated" && !state.flags.modified);
    });
    const waiting = decider === "author" ? pending.filter((item) => item.proposals.length) : [];
    for (const item of waiting) hold(item.unit, "upstream-decision");
    const ready = pending.filter((item) => !waiting.includes(item));
    if (plan.validate === "each") {
      for (const item of ready) push(item.unit);
      return { units, held };
    }
    if (ready.length) push({ stage, ref: SYNOPSIS_VALIDATION_REF, label: say(italian, "The Synopsis", "La Sinossi"), action: "review" });
    return { units, held };
  },

  async create(context, unit) {
    const italian = isItalian(context.language);
    const view = await loadEnvironmentView(context.store, { phases: ["design"] });
    const written = new Set(view.snapshot.chapters.filter((chapter) => chapter.paragraphs.length > 0).map((chapter) => chapter.number));
    const book = unit.chapter === undefined;
    const preset: EditorialPresetId = book ? "book-overview" : "chapter-design";
    const scope = book ? { kind: "book" as const, ref: "book:self", label: unit.label } : { kind: "chapter" as const, ref: unit.ref, chapter: unit.chapter, label: unit.label };
    const what = unit.action === "create"
      ? book ? say(italian, "The book has no description yet: propose it.", "Il libro non ha ancora una descrizione: proponila.") : say(italian, `The entry of chapter ${unit.chapter} in the Synopsis is to design: propose it.`, `La voce del capitolo ${unit.chapter} nella Sinossi è da progettare: proponila.`)
      : unit.action === "complete"
        ? say(italian, `The entry of chapter ${unit.chapter} in the Synopsis is only started: complete it, keeping what is written.`, `La voce del capitolo ${unit.chapter} nella Sinossi è solo avviata: completala, tenendo quello che c'è.`)
        : book ? say(italian, "An alternative version of the description of the book: the active one stays as it is until a choice is made.", "Una versione alternativa della descrizione del libro: quella attiva resta com'è finché non si sceglie.") : say(italian, "An alternative version of the chapter in the Synopsis: the active entry stays as it is until a choice is made.", "Una versione alternativa del capitolo nella Sinossi: la voce attiva resta com'è finché non si sceglie.");
    const impact = unit.action !== "create" && unit.chapter !== undefined && written.has(unit.chapter) ? writtenChaptersImpact([unit.chapter], context.language) : "";
    return lineupToEditorialRequest(context.resolved, { preset, scope, mode: unit.action as EditorialMode, language: context.language, objective: lineupObjective(context, what, impact) });
  },

  async afterCreate(context, unit, run) {
    return fillDesignUnit({ store: context.store, now: context.now, language: context.language }, unit, run);
  },

  async validateUnit(context, unit) {
    const italian = isItalian(context.language);
    const ports = contextOf(context);
    const decider = deciderOf(context.resolved);
    const wide = unit.ref === SYNOPSIS_VALIDATION_REF;
    if (decider === "director" && ports.ai) {
      const view = await loadEnvironmentView(context.store, { phases: ["design"] });
      const ids = wide ? [...view.proposals.values()].flat() : view.proposals.get(unit.chapter ?? 0) ?? [];
      if (ids.length) {
        await resolveProposals({ store: context.store, ai: ports.ai, now: context.now, language: context.language, ...(ports.signal ? { signal: ports.signal } : {}) }, { level: "design", by: directorOrBrainstormer(context.resolved), adoptMode: "preapproved", candidateIds: ids });
      }
    }
    const objective = lineupObjective(context, say(italian, "Validate the design for approval: say what is not good enough to be canon and fix only that.", "Valida il progetto per l'approvazione: di' cosa non è abbastanza buono per essere canone e correggi solo quello."));
    if (wide) {
      return [validateRequest(context, lineupToEditorialRequest(context.resolved, { preset: "synopsis", scope: { kind: "book", ref: "book:self", label: unit.label }, mode: "review", language: context.language, objective }))];
    }
    const book = unit.chapter === undefined;
    const scope = book ? { kind: "book" as const, ref: "book:self", label: unit.label } : { kind: "chapter" as const, ref: unit.ref, chapter: unit.chapter, label: unit.label };
    return [validateRequest(context, lineupToEditorialRequest(context.resolved, { preset: book ? "book-overview" : "chapter-design", scope, mode: "review", language: context.language, objective }))];
  },

  async consolidate(context, runs): Promise<PilotConsolidateOutcome> {
    const italian = isItalian(context.language);
    const stage = runs[0]?.unit.stage ?? "design-validate";
    const out: PilotConsolidateOutcome = { consolidated: [], held: [], insights: [] };
    if (!runs.length) return out;
    const decider = deciderOf(context.resolved);
    const view = await loadEnvironmentView(context.store, { phases: ["design"] });
    const numbers = planChapterNumbers(context.plan.chapters, view);
    const all: ConsolidationUnit[] = [];
    if (context.plan.book) all.push(designBookUnit(view.outline.book));
    for (const number of numbers) {
      const entry = view.outline.chapters.find((item) => item.number === number);
      if (entry) all.push(designEntryUnit(entry));
    }
    const proposalRefs = new Map<string, string>();
    for (const unit of all) {
      const number = unit.chapter ?? 0;
      if (view.proposals.get(number)?.length) proposalRefs.set(unit.ref, holdMessage(italian, "upstream-decision", unit.chapter));
    }
    const groups = { approved: [] as ConsolidationUnit[], shortfall: [] as ConsolidationUnit[] };
    for (const run of runs) {
      const verdict = verdictOf(run, context.resolved);
      const covered = run.unit.ref === SYNOPSIS_VALIDATION_REF ? all : all.filter((unit) => unit.ref === run.unit.ref);
      if (decider === "author") {
        out.held.push(...covered.map((unit) => ({ ref: unit.ref, reason: say(italian, "Waits for your approval.", "Aspetta la tua approvazione.") })));
        continue;
      }
      if (verdict === "below") {
        out.held.push(...covered.map((unit) => ({ ref: unit.ref, reason: say(italian, "Below the target: it stays as it is, for you to look at.", "Sotto il traguardo: resta com'è, da guardare.") })));
        continue;
      }
      groups[verdict === "approved" ? "approved" : "shortfall"].push(...covered);
    }
    for (const [key, units] of Object.entries(groups) as Array<["approved" | "shortfall", ConsolidationUnit[]]>) {
      const done = await consolidateGroups(context.store, { level: "design", stage, by: "director", units, shortfall: key === "shortfall", held: proposalRefs, now: context.now(), italian });
      out.consolidated.push(...done.consolidated);
      out.held.push(...done.held);
    }
    return out;
  },
};

// ─── Scripts ────────────────────────────────────────────────────────────────────────

const scriptingDriver: FamilyStageDriver = {
  family: "scripting",

  async plan(context, stage) {
    const italian = isItalian(context.language);
    const { kind } = splitStage(stage);
    const plan = context.plan;
    const explicit = plan.existing !== undefined;
    const existing = normalizeExistingContentPolicy(plan.existing);
    const view = await loadEnvironmentView(context.store, { phases: ["scripting"] });
    const numbers = planChapterNumbers(plan.chapters, view);
    const units: PilotUnitPlan[] = [];
    const held: PilotHeld[] = [];
    const preset = scriptingPreset();
    const decider = deciderOf(context.resolved);
    for (const number of numbers) {
      const chapter = view.snapshot.chapters.find((item) => item.number === number);
      const entry = view.outline.chapters.find((item) => item.number === number);
      const ref = scriptingChapterRef({ ...(entry ? { entry } : {}), ...(chapter?.uid ? { uid: chapter.uid } : {}), number });
      const base = { stage, ref, chapter: number, label: say(italian, `The Scripts of chapter ${number}`, `Gli Script del capitolo ${number}`) };
      const hold = (reason: HoldReason, message?: string) => held.push({ unit: { ...base, action: kind === "create" ? "create" : "review" }, reason, message: message ?? holdMessage(italian, reason, number) });
      const state = view.scripting.find((item) => item.unit.chapter === number && item.ref.startsWith("chapter:"));
      const scripted = state ? !state.unit.empty : false;
      const consolidated = state?.phase === "consolidated" && !state.flags.modified;
      if (!preset) {
        hold("unavailable");
        continue;
      }
      if (kind === "validate") {
        if (!scripted || consolidated) continue;
        if (state?.phase === "decision" && decider === "author") {
          hold("upstream-decision", say(italian, `Chapter ${number}: a proposal of its Scripts waits for your decision.`, `Capitolo ${number}: una proposta dei suoi Script aspetta la tua decisione.`));
          continue;
        }
        units.push({ ...base, action: "review" });
        continue;
      }
      if (consolidated && !plan.includeConsolidated) {
        hold("consolidated");
        continue;
      }
      if (state?.phase === "decision") {
        hold("keep", say(italian, `Chapter ${number}: a version of its Scripts already waits for a choice: it is the created one.`, `Capitolo ${number}: una versione dei suoi Script aspetta già una scelta: è quella creata.`));
        continue;
      }
      if (scripted && !(consolidated || (explicit && policyOf(existing, "script", number) !== "keep"))) {
        hold("keep");
        continue;
      }
      if (plan.gating !== "skip") {
        const upstream = designUpstream(view, number);
        if (upstream.state !== "canon" && plan.gating === "require-upstream") {
          hold(upstream.state === "decision" ? "upstream-decision" : "upstream-open");
          continue;
        }
      }
      units.push({ ...base, action: scripted ? "refine" : "create" });
    }
    return { units, held };
  },

  async create(context, unit) {
    const italian = isItalian(context.language);
    const preset = scriptingPreset();
    if (!preset) throw new Error("The engine has no Scripting workflow.");
    const number = unit.chapter as number;
    const view = await loadEnvironmentView(context.store, { phases: [] });
    const upstream = context.plan.gating === "allow-assumed" ? designUpstream(view, number) : null;
    const assumes = upstream && upstream.state !== "canon" ? upstream.proposals : [];
    const what = unit.action === "refine"
      ? say(italian, "An alternative version of the Scripts of the chapter's scenes: the active Scripts stay as they are until a choice is made.", "Una versione alternativa degli Script delle scene del capitolo: gli Script attivi restano come sono finché non si sceglie.")
      : say(italian, `The Scripts of the scenes of chapter ${number}, from its design.`, `Gli Script delle scene del capitolo ${number}, dal suo progetto.`);
    return lineupToEditorialRequest(context.resolved, {
      preset,
      scope: { kind: "chapter", ref: unit.ref, chapter: number, label: unit.label },
      mode: unit.action as EditorialMode,
      language: context.language,
      objective: lineupObjective(context, what),
      ...(assumes.length ? { assumes } : {}),
    });
  },

  async afterCreate(context, unit, run) {
    return fillScriptUnit({ store: context.store, now: context.now, language: context.language }, unit, run);
  },

  async validateUnit(context, unit) {
    const italian = isItalian(context.language);
    const ports = contextOf(context);
    const preset = scriptingPreset();
    if (!preset) throw new Error("The engine has no Scripting workflow.");
    const number = unit.chapter as number;
    if (deciderOf(context.resolved) === "director" && ports.ai) {
      await resolveProposals({ store: context.store, ai: ports.ai, now: context.now, language: context.language, ...(ports.signal ? { signal: ports.signal } : {}) }, { level: "scripting", by: "director", adoptMode: "preapproved", chapters: [number] });
    }
    const view = await loadEnvironmentView(context.store, { phases: ["scripting"] });
    const later = planChapterNumbers(context.plan.chapters, view).filter((other) => other > number && view.scripting.some((state) => state.unit.chapter === other && state.ref.startsWith("chapter:") && !state.unit.empty));
    const preserve = later.length ? say(italian, `Chapters ${later.join(", ")} already have Scripts: keep what they rely on.`, `I capitoli ${later.join(", ")} hanno già gli Script: tieni ciò su cui si appoggiano.`) : "";
    const objective = lineupObjective(context, say(italian, "Validate the Scripts for approval: fix only what the readers' gate finds.", "Valida gli Script per l'approvazione: correggi solo ciò che il vaglio dei lettori trova."), preserve);
    return [validateRequest(context, lineupToEditorialRequest(context.resolved, { preset, scope: { kind: "chapter", ref: unit.ref, chapter: number, label: unit.label }, mode: "review", language: context.language, objective }))];
  },

  async consolidate(context, runs): Promise<PilotConsolidateOutcome> {
    const italian = isItalian(context.language);
    const out: PilotConsolidateOutcome = { consolidated: [], held: [], insights: [] };
    if (!runs.length) return out;
    const stage = runs[0].unit.stage;
    const decider = deciderOf(context.resolved);
    const all = await scriptingConsolidationUnits(context.store);
    const groups = { approved: [] as ConsolidationUnit[], shortfall: [] as ConsolidationUnit[] };
    for (const run of runs) {
      const covered = all.filter((unit) => unit.chapter === run.unit.chapter);
      if (decider === "author") {
        out.held.push({ ref: run.unit.ref, reason: say(italian, "Waits for your approval.", "Aspetta la tua approvazione.") });
        continue;
      }
      const verdict = verdictOf(run, context.resolved);
      if (verdict === "below") {
        out.held.push({ ref: run.unit.ref, reason: say(italian, "Below the target: it stays as it is, for you to look at.", "Sotto il traguardo: resta com'è, da guardare.") });
        continue;
      }
      groups[verdict === "approved" ? "approved" : "shortfall"].push(...covered);
    }
    for (const [key, units] of Object.entries(groups) as Array<["approved" | "shortfall", ConsolidationUnit[]]>) {
      const done = await consolidateGroups(context.store, { level: "scripting", stage, by: "director", units, shortfall: key === "shortfall", now: context.now(), italian });
      out.consolidated.push(...done.consolidated);
      out.held.push(...done.held);
    }
    return out;
  },
};

/**
 * Registers the three families' drivers. Called at load by `environment-runs.ts` (a call, not a bare `import "./pilot-families.js"`: a bundler honouring
 * `"sideEffects": false` drops a bare import and the pilot would plan every stage as unavailable).
 */
export function registerPilotFamilies(): void {
  registerFamilyDriver(designDriver);
  registerFamilyDriver(scriptingDriver);
  if (writingStageDriver && !familyDriver("writing")) registerFamilyDriver(writingStageDriver);
}

export { designDriver, scriptingDriver };
