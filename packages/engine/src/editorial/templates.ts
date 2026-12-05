import { resolveEditorialConfig, type EditorialLimitsRequest, type EditorialParticipantsRequest, type EditorialRunRequest } from "./config.js";
import { editorialPreset } from "./presets.js";
import {
  EDITORIAL_MODES,
  EDITORIAL_PRESETS,
  type EditorialApplyPolicy,
  type EditorialMode,
  type EditorialPresetId,
  type EditorialResearchPolicy,
  type EditorialRoundMode,
  type EditorialScope,
  type EditorialScopeKind,
} from "./types.js";

/**
 * Run presets («Giri preimpostati»): a named, reusable template of an editorial run request WITHOUT its scope. It says for which kinds of work it is meant
 * (`kinds`: the ids of the editorial presets) and what of the run it fixes — the mode, the rounds, who takes part, the objective, the targets, what happens to
 * the result, the limits, the research and the inputs — and nothing else: the part of the book, the versions and the feedback are the run's. Whatever the template
 * does not say is what the kind of work does by default, so a template is always a request the engine resolves (`editorialTemplateRequest`, then
 * `resolveEditorialConfig`), never a second contract. The built-in ones (`builtinEditorialTemplates`) are read-only; the author's own live in her account.
 */

export const EDITORIAL_TEMPLATE_NAME_MAX = 80;
export const EDITORIAL_TEMPLATE_DESCRIPTION_MAX = 400;
export const EDITORIAL_TEMPLATE_MAX_COUNT = 100;
const TEMPLATE_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/** What of a run a template fixes (everything optional: what it does not say is the kind's default). */
export interface EditorialTemplateRequest {
  /** Used only for the kinds that work in that mode; for the others the kind's own mode stands. */
  mode?: EditorialMode;
  objective?: string;
  rounds?: { count?: number; mode?: EditorialRoundMode; forceFinalDecision?: boolean; readerRounds?: number };
  participants?: Omit<EditorialParticipantsRequest, "sentinels" | "weaver">;
  targets?: { score?: number; criteria?: Record<string, number> };
  apply?: EditorialApplyPolicy;
  /** `maxCalls: null` is «no limit»; absent leaves the engine's default. */
  limits?: EditorialLimitsRequest;
  research?: Partial<EditorialResearchPolicy>;
  /** Only the flag of the author's open notes: the feedback of real readers belongs to a run. */
  inputs?: { annotations?: boolean };
}

export interface EditorialRunTemplate {
  /** `builtin-<name>` for the built-in ones, `tpl-<…>` for the author's. */
  id: string;
  name: string;
  description: string;
  /** The kinds of work (editorial presets) the template can be used for. */
  kinds: EditorialPresetId[];
  request: EditorialTemplateRequest;
  builtin?: boolean;
}

/** The families of kinds of work the built-in templates are shaped for. */
export type EditorialTemplateFamily = "design" | "writing" | "scripting" | "review";

/** The family of a kind of work: what makes a lighter panel meaningful for it. */
export function editorialTemplateFamily(preset: EditorialPresetId): EditorialTemplateFamily {
  const definition = editorialPreset(preset);
  if (definition.payload === "script") return "scripting";
  if (definition.materializer === null) return "review";
  if (definition.materializer === "ghostwriter") return "writing";
  return "design";
}

/** The two readers of the lightest panels (the slugs of built-in personas): the general reader, the plot reader, and the continuity reader for a review. */
export const LIGHT_READERS: Readonly<Record<EditorialTemplateFamily, readonly string[]>> = Object.freeze({
  design: ["standard-general", "standard-plot"],
  writing: ["standard-general", "standard-plot"],
  scripting: ["standard-general", "standard-plot"],
  review: ["standard-general", "standard-continuity"],
});

const nobody = () => ({ provocateurs: [] as string[], guardians: [] as string[], auditors: [] as string[], readerIdeaReview: false, researcher: false });

const BUILTIN_IDS = ["builtin-full", "builtin-light", "builtin-minimal"] as const;
export type EditorialBuiltinTemplateId = (typeof BUILTIN_IDS)[number];

/** What each built-in fixes for a family: the `request` of the template shows the design family's, the other families get their own. */
function builtinRequest(id: EditorialBuiltinTemplateId, family: EditorialTemplateFamily): EditorialTemplateRequest {
  if (id === "builtin-full") return {};
  const review = family === "review";
  const research = { enabled: false };
  if (id === "builtin-light") {
    return {
      rounds: review ? { count: 1, mode: "exact", readerRounds: 1 } : { count: 2, mode: "up-to", readerRounds: 1 },
      participants: { ...nobody(), readers: [...LIGHT_READERS[family]] },
      research,
    };
  }
  // The minimal panel: the Director and whoever makes the version (the Brainstormer designs, the Ghostwriter writes); a review has nothing to make, so it keeps one reader.
  return {
    rounds: { count: 1, mode: review ? "exact" : "up-to" },
    participants: { ...nobody(), readers: review ? ["standard-general"] : [], brainstormer: "" },
    research,
  };
}

const BUILTIN_TEXTS: Record<EditorialBuiltinTemplateId, { en: { name: string; description: string }; it: { name: string; description: string } }> = {
  "builtin-full": {
    en: { name: "Complete", description: "What the kind of work does by default: its whole room, its rounds and its auditors." },
    it: { name: "Completa", description: "Quello che il tipo di lavoro fa di norma: tutta la sua stanza, i suoi giri e i suoi revisori." },
  },
  "builtin-light": {
    en: { name: "Light", description: "Two simulated readers (a general one, and a plot one or a continuity one for a review) and the Director, one or two rounds. No Provocateurs, Guardians, auditors or Researcher." },
    it: { name: "Leggera", description: "Due lettori simulati (uno generalista e uno di trama, o di continuità per una revisione) e il Direttore, uno o due giri. Niente Provocatori, Guardiani, revisori o Ricercatore." },
  },
  "builtin-minimal": {
    en: { name: "Minimal", description: "No readers: only the Director and whoever makes the version (the Brainstormer for a design, the Ghostwriter for writing), one round. A review keeps one general reader." },
    it: { name: "Minima", description: "Nessun lettore: solo il Direttore e chi fa la versione (il Brainstormer per un progetto, il Ghostwriter per la scrittura), un giro. Una revisione tiene un lettore generalista." },
  },
};

/** The built-in templates, in the language asked: «Complete» (every kind of work), «Light» and «Minimal» (every kind but the resolution of findings, which is already small). */
export function builtinEditorialTemplates(language?: string): EditorialRunTemplate[] {
  const lang = language?.toLowerCase().startsWith("it") ? "it" : "en";
  return BUILTIN_IDS.map((id) => ({
    id,
    name: BUILTIN_TEXTS[id][lang].name,
    description: BUILTIN_TEXTS[id][lang].description,
    kinds: EDITORIAL_PRESETS.filter((preset) => id === "builtin-full" || preset !== "finding-resolution"),
    request: builtinRequest(id, "design"),
    builtin: true,
  }));
}

export function isBuiltinEditorialTemplate(id: string): boolean {
  return (BUILTIN_IDS as readonly string[]).includes(id);
}

/** The templates that fit a kind of work, in the order given. */
export function editorialTemplatesFor(templates: readonly EditorialRunTemplate[], preset: EditorialPresetId): EditorialRunTemplate[] {
  return templates.filter((template) => template.kinds.includes(preset));
}

/**
 * The request a template makes for a kind of work on a scope: what it fixes, over what the kind does by default. The mode is the template's only when the
 * kind works in it. A built-in template is shaped for the family of the kind (a review keeps its own readers and rounds).
 */
export function editorialTemplateRequest(template: EditorialRunTemplate, preset: EditorialPresetId, scope: EditorialScope, extra: Pick<EditorialRunRequest, "project" | "language" | "assumes"> & { feedback?: NonNullable<EditorialRunRequest["inputs"]>["feedback"] } = {}): EditorialRunRequest {
  const definition = editorialPreset(preset);
  const fixed = template.builtin && isBuiltinEditorialTemplate(template.id) ? builtinRequest(template.id as EditorialBuiltinTemplateId, editorialTemplateFamily(preset)) : template.request;
  const { inputs, mode, ...rest } = fixed;
  const annotations = inputs?.annotations;
  const feedback = extra.feedback;
  return {
    preset,
    scope,
    ...(mode && (definition.modes as readonly string[]).includes(mode) ? { mode } : {}),
    ...rest,
    ...(annotations !== undefined || feedback?.length ? { inputs: { ...(annotations !== undefined ? { annotations } : {}), ...(feedback?.length ? { feedback } : {}) } } : {}),
    ...(extra.project ? { project: extra.project } : {}),
    ...(extra.language ? { language: extra.language } : {}),
    ...(extra.assumes ? { assumes: extra.assumes } : {}),
  };
}

/** A scope the kind accepts, to check a template without a book (what a request needs of a scope, nothing more). */
export function placeholderEditorialScope(preset: EditorialPresetId, kind: EditorialScopeKind = editorialPreset(preset).scopes[0]): EditorialScope {
  const ref = kind === "saga" ? "saga:sg-template" : kind === "book" ? "book:self" : kind === "chapter" ? "chapter:1" : kind === "scene" ? "scene:chapter-001#scene-001" : kind === "paragraph" ? "paragraph:p-001" : "finding:f-001";
  return {
    kind,
    label: "",
    ref,
    ...(kind === "chapter" || kind === "scene" || kind === "paragraph" ? { chapter: 1 } : {}),
    ...(preset === "finding-resolution" ? { findings: ["f-001"] } : {}),
    ...(preset === "version-comparison" ? { versions: ["current", "candidate-a"] } : {}),
  };
}

const PLACEHOLDER_AT = "2026-01-01T00:00:00.000Z";

/**
 * What is wrong with a template, in words (English; the interface says them in its own): the id, the name, the description, the kinds, and every problem the engine
 * finds when the template is resolved for each of its kinds (`resolveEditorialConfig`), each said once. A template without problems resolves, for every kind it names, to
 * a configuration a run can start with.
 */
export function validateEditorialTemplate(template: EditorialRunTemplate): string[] {
  const problems: string[] = [];
  if (typeof template.id !== "string" || !TEMPLATE_ID.test(template.id)) problems.push("the template has no valid id");
  const name = typeof template.name === "string" ? template.name.trim() : "";
  if (!name) problems.push("the template needs a name");
  if (name.length > EDITORIAL_TEMPLATE_NAME_MAX) problems.push(`the name is longer than ${EDITORIAL_TEMPLATE_NAME_MAX} characters`);
  if (typeof template.description === "string" && template.description.trim().length > EDITORIAL_TEMPLATE_DESCRIPTION_MAX) problems.push(`the description is longer than ${EDITORIAL_TEMPLATE_DESCRIPTION_MAX} characters`);
  const kinds = Array.isArray(template.kinds) ? template.kinds : [];
  if (!kinds.length) problems.push("the template needs at least one kind of work");
  for (const kind of kinds) if (!(EDITORIAL_PRESETS as readonly string[]).includes(kind)) problems.push(`«${String(kind)}» is not a kind of work`);
  if (new Set(kinds).size !== kinds.length) problems.push("the template names a kind of work twice");
  if (template.request?.mode !== undefined && !(EDITORIAL_MODES as readonly string[]).includes(template.request.mode)) problems.push(`«${String(template.request.mode)}» is not a mode`);
  const seen = new Set<string>(problems);
  for (const kind of kinds) {
    if (!(EDITORIAL_PRESETS as readonly string[]).includes(kind)) continue;
    const request = editorialTemplateRequest(template, kind, placeholderEditorialScope(kind));
    for (const problem of resolveEditorialConfig({ request, runId: "run-template0", now: PLACEHOLDER_AT, createdBy: "author" }).problems) {
      if (seen.has(problem)) continue;
      seen.add(problem);
      problems.push(problem);
    }
  }
  return problems;
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] | undefined => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : undefined);
const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const bool = (value: unknown): boolean | undefined => (typeof value === "boolean" ? value : undefined);

function defined<T extends Record<string, unknown>>(value: T): T | undefined {
  const entries = Object.entries(value).filter(([, entry]) => entry !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

/**
 * A template as the account stored it, read: the fields it knows with the types it expects, and nothing else (a field of another type or an unknown one is left out, so
 * the data of an older or newer app does not break the page). A value out of range is kept, for `validateEditorialTemplate` to say. `null` when it is no template at all.
 */
export function normalizeEditorialTemplate(raw: unknown): EditorialRunTemplate | null {
  if (!isObject(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const request = isObject(raw.request) ? raw.request : {};
  const rounds = isObject(request.rounds) ? request.rounds : undefined;
  const participants = isObject(request.participants) ? request.participants : undefined;
  const targets = isObject(request.targets) ? request.targets : undefined;
  const limits = isObject(request.limits) ? request.limits : undefined;
  const research = isObject(request.research) ? request.research : undefined;
  const inputs = isObject(request.inputs) ? request.inputs : undefined;
  const criteria = isObject(targets?.criteria) ? Object.fromEntries(Object.entries(targets.criteria).flatMap(([key, value]) => (finite(value) !== undefined ? [[key, value as number]] : []))) : undefined;
  const mode = typeof request.mode === "string" && (EDITORIAL_MODES as readonly string[]).includes(request.mode) ? (request.mode as EditorialMode) : undefined;
  const calls = limits && "maxCalls" in limits ? (limits.maxCalls === null ? null : finite(limits.maxCalls)) : undefined;
  const section = (key: string, value: Record<string, unknown> | undefined): Record<string, unknown> => {
    const kept = value ? defined(value) : undefined;
    return kept ? { [key]: kept } : {};
  };
  const normalized = {
    ...(mode ? { mode } : {}),
    ...(typeof request.objective === "string" ? { objective: request.objective } : {}),
    ...section("rounds", rounds && { count: finite(rounds.count), mode: rounds.mode === "up-to" || rounds.mode === "exact" ? rounds.mode : undefined, forceFinalDecision: bool(rounds.forceFinalDecision), readerRounds: finite(rounds.readerRounds) }),
    ...section("participants", participants && {
      brainstormer: typeof participants.brainstormer === "string" ? participants.brainstormer : undefined,
      ghostwriter: typeof participants.ghostwriter === "string" ? participants.ghostwriter : undefined,
      provocateurs: strings(participants.provocateurs),
      guardians: strings(participants.guardians),
      guardianDialogue: bool(participants.guardianDialogue),
      readers: strings(participants.readers),
      readerIdeaReview: bool(participants.readerIdeaReview),
      auditors: strings(participants.auditors),
      director: typeof participants.director === "string" ? participants.director : undefined,
      researcher: bool(participants.researcher),
    }),
    ...section("targets", targets && { score: finite(targets.score), criteria: criteria && Object.keys(criteria).length ? criteria : undefined }),
    ...(request.apply === "never" || request.apply === "ask" || request.apply === "delegate" || request.apply === "replace" ? { apply: request.apply } : {}),
    ...section("limits", limits && { maxCalls: calls, maxCost: finite(limits.maxCost), maxInputTokens: finite(limits.maxInputTokens), maxOutputTokens: finite(limits.maxOutputTokens), maxMinutes: finite(limits.maxMinutes), maxRetries: finite(limits.maxRetries), concurrency: finite(limits.concurrency), currency: typeof limits.currency === "string" ? limits.currency : undefined }),
    ...section("research", research && { enabled: bool(research.enabled), maxRequests: finite(research.maxRequests), depth: research.depth === "low" || research.depth === "medium" || research.depth === "high" ? research.depth : undefined, factsBlocking: bool(research.factsBlocking) }),
    ...(inputs && bool(inputs.annotations) !== undefined ? { inputs: { annotations: inputs.annotations as boolean } } : {}),
  } as EditorialTemplateRequest;
  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name : "",
    description: typeof raw.description === "string" ? raw.description : "",
    kinds: [...new Set(strings(raw.kinds) ?? [])].filter((kind): kind is EditorialPresetId => (EDITORIAL_PRESETS as readonly string[]).includes(kind)),
    request: normalized,
  };
}
