import {
  EDITORIAL_PRESETS,
  editorialCallsLimit,
  editorialPreset,
  editorialPresetWorkflow,
  editorialRubricOf,
  resolveEditorialConfig,
  runMaterializer,
  selectAuditors,
  teamProfileUnavailability,
  type AuditorContentType,
  type AuditorProfile,
  type AuditorScope,
  type AuditorSkipReason,
  type EditorialApplyPolicy,
  type EditorialMode,
  type EditorialPresetId,
  type EditorialRoundMode,
  type EditorialRunConfig,
  type EditorialRunRequest,
  type EditorialScope,
  type OutlineChapterEntry,
  type ReaderPersonaProfile,
  type TeamFamily,
  type TeamProfile,
  type TeamWorkflow,
} from "narrarium-engine";
import type { EditorialWrittenChapter } from "@/editorial/chapters";
import type { EditorialLink } from "@/editorial/links";

/**
 * The launcher of an editorial run as data: the form the author fills in, the request it makes for the engine, and the problems of the engine said
 * by field. The engine checks the configuration (`resolveEditorialConfig`) and estimates the calls (`estimateEditorialCalls`); this module only turns the
 * fields into its request and its problems into the words of the interface, never checking a value a second time.
 */

/** The parts of a book a run started from the Studio may work on. */
export type EditorialFormScopeKind = "saga" | "book" | "chapter" | "scene";
export const FORM_SCOPE_KINDS: readonly EditorialFormScopeKind[] = ["saga", "book", "chapter", "scene"];

/** The presets as the launcher groups them; together they are every preset of the engine. */
export const PRESET_GROUPS: ReadonlyArray<{ id: "saga" | "book" | "chapters" | "fix"; presets: readonly EditorialPresetId[] }> = [
  { id: "saga", presets: ["saga-overview", "saga-design", "saga-review"] },
  { id: "book", presets: ["book-overview", "synopsis", "brainstorm", "book-review"] },
  { id: "chapters", presets: ["chapter-design", "scene-design", "chapter-scripting", "scene-scripting", "chapter-writing", "scene-writing"] },
  { id: "fix", presets: ["finding-resolution", "version-comparison"] },
];

export const RESEARCH_DEPTHS = ["low", "medium", "high"] as const;
export const APPLY_POLICIES: readonly EditorialApplyPolicy[] = ["never", "ask", "delegate", "replace"];

/** A version a comparison may take: one made by a run of the book (`run:<runId>/candidate:<id>`), on the part it was made for. */
export interface EditorialVersionChoice {
  id: string;
  label: string;
  scopeRef: string;
}

export interface EditorialFormContext {
  entries: readonly OutlineChapterEntry[];
  chapters: readonly EditorialWrittenChapter[];
  /** The Provocateurs and the Guardians of the book, as a run of the book reads them (built-in, the account's, the book's). */
  team: readonly TeamProfile[];
  readers: readonly ReaderPersonaProfile[];
  /** `saga:<uid>` when the book belongs to a saga. */
  saga?: string;
  /** The language of the book: the run's, and the one its scope is named in. */
  language?: string;
  versions?: readonly EditorialVersionChoice[];
  /** The auditors of the book (`loadBookAuditors`): built-in, the book's own, the evaluation style. */
  auditors?: readonly AuditorProfile[];
}

/** One item of human input as the author writes it in the launcher (`key` only tells the items apart on screen). */
export interface EditorialFeedbackForm {
  key: string;
  source: "author" | "real-reader";
  name: string;
  text: string;
  quote: string;
  protect: boolean;
}

export interface EditorialRunForm {
  preset: EditorialPresetId;
  mode: EditorialMode;
  scopeKind: EditorialFormScopeKind;
  /** The number of the chapter, as text ("" while none is chosen). */
  chapter: string;
  /** `<chapter slug>#<scene slug>` ("" while none is chosen). */
  scene: string;
  versions: string[];
  objective: string;
  rounds: string;
  roundMode: EditorialRoundMode;
  forceFinalDecision: boolean;
  /** "" for every round. */
  readerRounds: string;
  provocateurs: string[];
  guardians: string[];
  /** The Guardians answer the Provocateurs (after them, in the same round). */
  guardianDialogue: boolean;
  readers: string[];
  readerIdeaReview: boolean;
  researcher: boolean;
  researchMax: string;
  researchDepth: (typeof RESEARCH_DEPTHS)[number];
  apply: EditorialApplyPolicy;
  /** "" for no limit (the request says `maxCalls: null`). */
  maxCalls: string;
  /** "" for no limit. */
  maxCost: string;
  /** The vote the Director's approval must reach, 1–10 ("" for the engine's default). */
  targetScore: string;
  /** The targets of the criteria of the preset's rubric, by criterion ("" or absent: no target); only those of the preset's rubric are sent. */
  criteriaTargets: Record<string, string>;
  /** The ids of the auditors chosen; only those that apply to the preset and the part are sent. */
  auditors: string[];
  /** Read the author's open notes on the chapter (a written chapter only). */
  annotations: boolean;
  feedback: EditorialFeedbackForm[];
  /** The run preset the fields were filled from (`EditorialRunTemplate.id`); absent: from the kind's defaults or by hand. */
  template?: string;
}

/** How the scope of a run is named (in the language of the book). */
export interface ScopeLabeler {
  saga: () => string;
  book: () => string;
  chapter: (number: number, title: string) => string;
  scene: (number: number, title: string) => string;
}

export interface ChapterChoice {
  number: number;
  title: string;
  planned: boolean;
  written: boolean;
}

export const PREVIEW_RUN_ID = "run-preview0";
const DEFAULTS_AT = "2026-01-01T00:00:00.000Z";

/** The voices of a family the run may call: turned on, with a file that is as it says, and taking part in the workflow (when one is given). */
export function offeredTeam(team: readonly TeamProfile[], family: TeamFamily, workflow?: TeamWorkflow): TeamProfile[] {
  return team.filter((profile) => profile.family === family && !teamProfileUnavailability(profile, workflow));
}

/**
 * How the form names a voice in its request: a built-in one by its slug (as the engine's defaults do), one of the author's by its id, since a slug may be in
 * both families' folders (an old voice moved to the other family keeps it).
 */
export function teamRef(profile: Pick<TeamProfile, "builtin" | "slug" | "id">): string {
  return profile.builtin ? profile.slug : profile.id;
}

/** A voice the launcher shows but cannot offer, and why: turned off, a file with problems, or not of the preset's workflow (A42). */
export interface UnavailableVoice {
  profile: TeamProfile;
  code: "disabled" | "invalid" | "workflow";
}

/** Every voice of a family for a preset: those the run may call, and the others with the reason. */
export function teamChoices(preset: EditorialPresetId, context: Pick<EditorialFormContext, "team">, family: TeamFamily): { offered: TeamProfile[]; unavailable: UnavailableVoice[] } {
  const workflow = editorialPresetWorkflow(editorialPreset(preset));
  const offered: TeamProfile[] = [];
  const unavailable: UnavailableVoice[] = [];
  for (const profile of context.team) {
    if (profile.family !== family) continue;
    const reason = teamProfileUnavailability(profile, workflow);
    if (reason) unavailable.push({ profile, code: reason.code });
    else offered.push(profile);
  }
  return { offered, unavailable };
}

/** The simulated readers the run may call: turned on in the panel of the book, and with a file that is as it says. */
export function offeredReaders(readers: readonly ReaderPersonaProfile[]): ReaderPersonaProfile[] {
  return readers.filter((profile) => profile.enabled && !profile.warnings?.length);
}

/** The chapters a run may work on: the entries of the Synopsis and the written chapters, by number. */
export function chapterChoices(context: Pick<EditorialFormContext, "entries" | "chapters">): ChapterChoice[] {
  const byNumber = new Map<number, ChapterChoice>();
  for (const entry of context.entries) byNumber.set(entry.number, { number: entry.number, title: entry.title, planned: true, written: false });
  for (const chapter of context.chapters) {
    const planned = byNumber.get(chapter.number);
    byNumber.set(chapter.number, { number: chapter.number, title: chapter.title || planned?.title || "", planned: Boolean(planned), written: true });
  }
  return [...byNumber.values()].sort((left, right) => left.number - right.number);
}

/** The kinds of scope the preset works on that the book has. */
export function availableScopeKinds(preset: EditorialPresetId, context: EditorialFormContext): EditorialFormScopeKind[] {
  const accepted = editorialPreset(preset).scopes;
  return FORM_SCOPE_KINDS.filter((kind) => {
    if (!accepted.includes(kind)) return false;
    if (kind === "saga") return Boolean(context.saga);
    if (kind === "chapter") return chapterChoices(context).length > 0;
    if (kind === "scene") return context.chapters.some((chapter) => chapter.scenes.length > 0);
    return true;
  });
}

/** A preset of a saga can be chosen only for a book of a saga. */
export function presetBlocked(preset: EditorialPresetId, context: Pick<EditorialFormContext, "saga">): boolean {
  return !context.saga && editorialPreset(preset).scopes.every((kind) => kind === "saga");
}

/** What a preset sets when it is chosen: its mode, its rounds, its room and what happens to its result, as the engine's defaults say. */
export function presetDefaults(preset: EditorialPresetId): Pick<EditorialRunForm, "mode" | "rounds" | "roundMode" | "forceFinalDecision" | "provocateurs" | "guardians" | "guardianDialogue" | "apply"> {
  const definition = editorialPreset(preset);
  const { config } = resolveEditorialConfig({ request: { preset, scope: { kind: definition.scopes[0], ref: "book:self", label: "" } }, runId: PREVIEW_RUN_ID, now: DEFAULTS_AT, createdBy: "author" });
  return {
    mode: config.mode,
    rounds: String(config.rounds.count),
    roundMode: config.rounds.mode,
    forceFinalDecision: config.rounds.forceFinalDecision,
    provocateurs: [...config.participants.provocateurs],
    guardians: [...config.participants.guardians],
    guardianDialogue: config.participants.guardianDialogue === true,
    apply: config.apply,
  };
}

/** The calls limit of a run as the field says it: the number, or "" for a run with no limit. */
export function callsFieldOf(limits: EditorialRunConfig["limits"]): string {
  const calls = editorialCallsLimit(limits);
  return calls === undefined ? "" : String(calls);
}

/** The preset offered first: the design of a chapter when the book has chapters, else its description. */
export function defaultPreset(context: Pick<EditorialFormContext, "entries" | "chapters">): EditorialPresetId {
  return context.entries.length || context.chapters.length ? "chapter-design" : "book-overview";
}

export function initialRunForm(context: EditorialFormContext, preset: EditorialPresetId = defaultPreset(context)): EditorialRunForm {
  const { config } = resolveEditorialConfig({ request: { preset, scope: { kind: "book", ref: "book:self", label: "" } }, runId: PREVIEW_RUN_ID, now: DEFAULTS_AT, createdBy: "author" });
  const kinds = availableScopeKinds(preset, context);
  return {
    preset,
    ...presetDefaults(preset),
    scopeKind: kinds[0] ?? "book",
    chapter: "",
    scene: "",
    versions: [],
    objective: "",
    readerRounds: "",
    readers: [],
    readerIdeaReview: false,
    researcher: false,
    researchMax: String(config.research.maxRequests),
    researchDepth: config.research.depth,
    maxCalls: callsFieldOf(config.limits),
    maxCost: "",
    targetScore: "",
    criteriaTargets: {},
    auditors: [],
    annotations: false,
    feedback: [],
  };
}

/**
 * The form of a run that already ran, from the configuration its file keeps (the inverse of `requestOf`): what the run was asked, said again in the fields of the launcher, so that
 * the author sees it and changes what she wants. A voice or a reader the book no longer offers is left out (the others stay); the vote is left empty when it is the engine's default.
 */
export function formOfConfig(config: EditorialRunConfig, context: EditorialFormContext): EditorialRunForm {
  const base = initialRunForm(context, config.preset);
  const voices = (family: TeamFamily, asked: readonly string[]): string[] => {
    const offered = teamChoices(config.preset, context, family).offered;
    return asked.flatMap((value) => {
      const profile = offered.find((candidate) => teamRef(candidate) === value || candidate.id === value || candidate.slug === value);
      return profile ? [teamRef(profile)] : [];
    });
  };
  const offeredSlugs = new Set(offeredReaders(context.readers).map((reader) => reader.slug));
  const { config: defaults } = resolveEditorialConfig({ request: { preset: config.preset, scope: { kind: "book", ref: "book:self", label: "" } }, runId: PREVIEW_RUN_ID, now: DEFAULTS_AT, createdBy: "author" });
  const chapter = config.scope.kind === "chapter" ? /^chapter:(\d+)$/.exec(config.scope.ref)?.[1] : undefined;
  const research = config.research;
  return {
    ...base,
    mode: config.mode,
    ...(chapter ? { scopeKind: "chapter" as const, chapter } : {}),
    objective: config.objective,
    rounds: String(config.rounds.count),
    roundMode: config.rounds.mode,
    forceFinalDecision: config.rounds.forceFinalDecision,
    readerRounds: config.rounds.readerRounds === undefined ? "" : String(config.rounds.readerRounds),
    provocateurs: voices("provocateur", config.participants.provocateurs),
    guardians: voices("guardian", config.participants.guardians),
    guardianDialogue: config.participants.guardianDialogue === true,
    readers: config.participants.readers.filter((slug) => offeredSlugs.has(slug)),
    readerIdeaReview: config.participants.readerIdeaReview,
    researcher: config.participants.researcher === true,
    researchMax: String(research.maxRequests),
    researchDepth: research.depth,
    apply: config.apply,
    maxCalls: callsFieldOf(config.limits),
    maxCost: config.limits.maxCost === undefined ? "" : String(config.limits.maxCost),
    targetScore: config.targets.score === defaults.targets.score ? "" : String(config.targets.score),
    criteriaTargets: Object.fromEntries(Object.entries(config.targets.criteria ?? {}).map(([criterion, value]) => [criterion, String(value)])),
    auditors: [...(config.participants.auditors ?? [])],
    annotations: config.inputs?.annotations === true,
    feedback: (config.inputs?.feedback ?? []).map((item, index): EditorialFeedbackForm => ({ key: `fb-${index + 1}`, source: item.source, name: item.name ?? "", text: item.text, quote: item.quote ?? "", protect: item.protect === true })),
  };
}

/** What a link asks the launcher to open with, once the Studio checked it: a preset the book can use, and what of the rest the preset takes. */
export interface EditorialPrefill {
  preset: EditorialPresetId;
  /** The run preset (`EditorialRunTemplate.id`) the launcher fills its fields from, when the book and the author's presets have it. */
  template?: string;
  chapter?: number;
  objective?: string;
  mode?: EditorialMode;
}

/**
 * What of a link the launcher can use, or `null` when the link names no preset it can open (one the engine does not have, or a preset of a saga for a
 * book outside one). A mode the preset does not have, or a chapter it does not work on or the book does not have, is left out; a chapter is kept while
 * the chapters of the book are not read yet (the launcher names it when they are).
 */
export function editorialPrefillOf(link: EditorialLink | null, context: Pick<EditorialFormContext, "saga" | "entries" | "chapters">): EditorialPrefill | null {
  if (!link || !(EDITORIAL_PRESETS as readonly string[]).includes(link.preset)) return null;
  const preset = link.preset as EditorialPresetId;
  if (presetBlocked(preset, context)) return null;
  const definition = editorialPreset(preset);
  const choices = chapterChoices(context);
  const chapter = link.chapter !== undefined && definition.scopes.includes("chapter") && (!choices.length || choices.some((choice) => choice.number === link.chapter)) ? link.chapter : undefined;
  const mode = link.mode && (definition.modes as readonly string[]).includes(link.mode) ? (link.mode as EditorialMode) : undefined;
  return { preset, ...(link.template ? { template: link.template } : {}), ...(chapter !== undefined ? { chapter } : {}), ...(link.objective ? { objective: link.objective } : {}), ...(mode ? { mode } : {}) };
}

/** The form a launcher opens with: the defaults, or the preset of a link with its chapter, objective and mode. */
export function prefilledRunForm(context: EditorialFormContext, prefill?: EditorialPrefill | null): EditorialRunForm {
  if (!prefill) return initialRunForm(context);
  const form = initialRunForm(context, prefill.preset);
  return {
    ...form,
    ...(prefill.mode ? { mode: prefill.mode } : {}),
    ...(prefill.chapter !== undefined ? { scopeKind: "chapter" as const, chapter: String(prefill.chapter) } : {}),
    ...(prefill.objective ? { objective: prefill.objective } : {}),
  };
}

/** The form with another preset: its defaults, and the part of the book kept when the preset works on it too. */
export function withPreset(form: EditorialRunForm, preset: EditorialPresetId, context: EditorialFormContext): EditorialRunForm {
  const kinds = availableScopeKinds(preset, context);
  const { template: _template, ...rest } = form;
  return { ...rest, preset, ...presetDefaults(preset), scopeKind: kinds.includes(form.scopeKind) ? form.scopeKind : kinds[0] ?? form.scopeKind, versions: [] };
}

/** The scope the form names: an empty reference while what it works on is not chosen (the engine then says so). */
export function scopeOf(form: EditorialRunForm, context: EditorialFormContext, label: ScopeLabeler): EditorialScope {
  const kinds = availableScopeKinds(form.preset, context);
  const kind = kinds.includes(form.scopeKind) ? form.scopeKind : kinds[0];
  if (!kind) return { kind: editorialPreset(form.preset).scopes[0], ref: "", label: "" };
  switch (kind) {
    case "saga":
      return { kind, ref: context.saga ?? "", label: label.saga() };
    case "book":
      return { kind, ref: "book:self", label: label.book() };
    case "chapter": {
      const choice = form.chapter ? chapterChoices(context).find((entry) => String(entry.number) === form.chapter) : undefined;
      if (!choice) return { kind, ref: "", label: "" };
      return { kind, ref: `chapter:${choice.number}`, chapter: choice.number, label: label.chapter(choice.number, choice.title) };
    }
    case "scene": {
      const separator = form.scene.indexOf("#");
      const chapter = separator > 0 ? context.chapters.find((entry) => entry.slug === form.scene.slice(0, separator)) : undefined;
      const scene = chapter?.scenes.find((entry) => entry.slug === form.scene.slice(separator + 1));
      if (!chapter || !scene) return { kind, ref: "", label: "" };
      return { kind, ref: `scene:${chapter.slug}#${scene.slug}`, chapter: chapter.number, label: label.scene(chapter.number, scene.title || scene.slug) };
    }
  }
}

/** The versions a comparison of this scope may take. */
export function versionChoices(context: EditorialFormContext, scopeRef: string): EditorialVersionChoice[] {
  return scopeRef ? (context.versions ?? []).filter((version) => version.scopeRef === scopeRef) : [];
}

/** The kind of the part the form works on, as the auditors know scopes (a finding is checked as part of the book). */
export function auditorScopeOf(form: Pick<EditorialRunForm, "preset" | "scopeKind">, context: EditorialFormContext): AuditorScope {
  const kinds = availableScopeKinds(form.preset, context);
  const kind = kinds.includes(form.scopeKind) ? form.scopeKind : kinds[0] ?? editorialPreset(form.preset).scopes[0];
  return kind === "saga" || kind === "book" || kind === "chapter" || kind === "scene" || kind === "paragraph" ? kind : "book";
}

/** An auditor the launcher offers; `byName`: it runs in editorial runs only when it is chosen (its activation leaves the loops out). */
export interface AuditorChoice {
  profile: AuditorProfile;
  byName: boolean;
}

/** The auditors of the book for a preset and a part, as the engine selects them for a loop: those that apply, and the others with the reason. */
export function auditorChoices(form: Pick<EditorialRunForm, "preset" | "scopeKind">, context: EditorialFormContext): { offered: AuditorChoice[]; unavailable: Array<{ id: string; name: string; reason: AuditorSkipReason; detail?: string }> } {
  const profiles = context.auditors ?? [];
  if (!profiles.length) return { offered: [], unavailable: [] };
  const selection = selectAuditors(profiles, { scope: auditorScopeOf(form, context), contentType: editorialPreset(form.preset).contentType as AuditorContentType, mode: "loop", maxCalls: profiles.length });
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  const offered: AuditorChoice[] = selection.selected.map((profile) => ({ profile, byName: false }));
  const unavailable: Array<{ id: string; name: string; reason: AuditorSkipReason; detail?: string }> = [];
  for (const skip of selection.skipped) {
    const profile = byId.get(skip.id);
    // An auditor asked by name runs in either mode: the author choosing it is asking for it by name.
    if (skip.reason === "not_in_mode" && profile) offered.push({ profile, byName: true });
    else unavailable.push({ id: skip.id, name: profile?.name || skip.id, reason: skip.reason, ...(skip.detail ? { detail: skip.detail } : {}) });
  }
  return { offered, unavailable };
}

/** The chapter the form names, with whether it is written (only a written chapter has the author's notes). */
export function chosenChapter(form: Pick<EditorialRunForm, "chapter">, context: Pick<EditorialFormContext, "entries" | "chapters">): ChapterChoice | undefined {
  return form.chapter ? chapterChoices(context).find((entry) => String(entry.number) === form.chapter) : undefined;
}

/** Whether the run makes versions (so that a final decision has something to decide). */
export function formMaterializer(form: Pick<EditorialRunForm, "preset" | "mode">): "brainstormer" | "ghostwriter" | null {
  return (EDITORIAL_PRESETS as readonly string[]).includes(form.preset) ? runMaterializer(editorialPreset(form.preset), form.mode) : null;
}

const whole = (text: string) => (text.trim() === "" ? Number.NaN : Number(text.trim()));
const amount = (text: string) => Number(text.trim().replace(",", "."));

/** The criteria of the rubric the readers of the preset's versions score (§3.1), and the one only the Director scores: what a target may name. */
export function rubricCriteriaOf(preset: EditorialPresetId): string[] {
  const rubric = (EDITORIAL_PRESETS as readonly string[]).includes(preset) ? editorialRubricOf(editorialPreset(preset).payload) : null;
  return rubric ? [...rubric.readers, ...rubric.director] : [];
}

/** The targets the form asks for: the vote, and the criteria of the preset's rubric that have one. Nothing when the author set none (the engine's default). */
export function targetsOf(form: Pick<EditorialRunForm, "preset" | "targetScore" | "criteriaTargets">): Pick<EditorialRunRequest, "targets"> {
  const criteria = Object.fromEntries(rubricCriteriaOf(form.preset).flatMap((criterion) => {
    const typed = form.criteriaTargets[criterion]?.trim() ?? "";
    return typed ? [[criterion, amount(typed)]] : [];
  }));
  const score = form.targetScore.trim() ? amount(form.targetScore) : undefined;
  if (score === undefined && !Object.keys(criteria).length) return {};
  return { targets: { ...(score !== undefined ? { score } : {}), ...(Object.keys(criteria).length ? { criteria } : {}) } };
}

/** The request the form makes: what the engine resolves and checks, and what the run is created with. */
export function requestOf(form: EditorialRunForm, context: EditorialFormContext, label: ScopeLabeler): EditorialRunRequest {
  const inOrder = (offered: readonly { slug: string }[], chosen: readonly string[]) => offered.map((profile) => profile.slug).filter((slug) => chosen.includes(slug));
  const voices = (family: TeamFamily, chosen: readonly string[]) => teamChoices(form.preset, context, family).offered.map(teamRef).filter((ref) => chosen.includes(ref));
  const guardians = voices("guardian", form.guardians);
  const readers = inOrder(offeredReaders(context.readers), form.readers);
  const scope = scopeOf(form, context, label);
  const auditors = auditorChoices(form, context).offered.map((choice) => choice.profile.id).filter((id) => form.auditors.includes(id));
  const annotations = form.annotations && scope.kind === "chapter" && chosenChapter(form, context)?.written === true;
  // As the author wrote them: the engine trims and checks them, and keeps them exactly as given.
  const feedback = form.feedback.map((item) => ({
    source: item.source,
    ...(item.name.trim() ? { name: item.name } : {}),
    text: item.text,
    ...(item.quote.trim() ? { quote: item.quote } : {}),
    ...(item.protect ? { protect: true } : {}),
  }));
  if (form.preset === "version-comparison") {
    const allowed = new Set(versionChoices(context, scope.ref).map((version) => version.id));
    scope.versions = ["current", ...form.versions.filter((id) => allowed.has(id))];
  }
  return {
    preset: form.preset,
    mode: form.mode,
    scope,
    objective: form.objective.trim(),
    rounds: {
      count: whole(form.rounds),
      mode: form.roundMode,
      forceFinalDecision: formMaterializer(form) !== null && form.forceFinalDecision,
      ...(readers.length && form.readerRounds.trim() ? { readerRounds: whole(form.readerRounds) } : {}),
    },
    participants: {
      provocateurs: voices("provocateur", form.provocateurs),
      guardians,
      ...(guardians.length && form.guardianDialogue ? { guardianDialogue: true } : {}),
      readers,
      readerIdeaReview: readers.length > 0 && form.readerIdeaReview,
      researcher: form.researcher,
      ...(auditors.length ? { auditors } : {}),
    },
    apply: form.apply,
    ...targetsOf(form),
    // An empty calls field is «no limit»: the engine takes `null` as that, and nothing else.
    limits: { maxCalls: form.maxCalls.trim() === "" ? null : whole(form.maxCalls), ...(form.maxCost.trim() ? { maxCost: amount(form.maxCost) } : {}) },
    research: form.researcher ? { enabled: true, maxRequests: whole(form.researchMax), depth: form.researchDepth } : { enabled: false },
    ...(annotations || feedback.length ? { inputs: { annotations, feedback } } : {}),
    ...(context.language ? { language: context.language } : {}),
  };
}

/** The fields of the launcher a problem of the engine is said next to; `general` under the form. */
export type EditorialFormField = "preset" | "mode" | "scope" | "versions" | "objective" | "rounds" | "readerRounds" | "participants" | "research" | "apply" | "maxCalls" | "maxCost" | "targets" | "feedback" | "general";

/**
 * A problem of the engine, by field: the key of its words (`editorialRuns.problems.<key>`) and their values (`other`: the engine's own text, when the launcher
 * does not know it). A problem of one item of feedback says which (`item`, from 0) and which of its fields (`part`).
 */
export interface EditorialFormProblem {
  field: EditorialFormField;
  key: string;
  values: Record<string, string | number>;
  item?: number;
  part?: "text" | "quote";
}

// The engine names an item of feedback by its place (`inputs.feedback 2`) or by the id it gives it from its place (`fb-2`), counting from 1.
const itemOf = (value: string) => Number(value) - 1;

const PROBLEMS: ReadonlyArray<{ pattern: RegExp; field: EditorialFormField; key: string; values?: (match: RegExpExecArray) => Record<string, string | number>; item?: (match: RegExpExecArray) => number; part?: "text" | "quote" }> = [
  { pattern: /^«.*» is not an editorial preset$/, field: "preset", key: "preset" },
  { pattern: /^«.*» is not a mode$/, field: "mode", key: "mode" },
  { pattern: /^the preset \S+ does not work in the mode \S+$/, field: "mode", key: "modeOfPreset" },
  { pattern: /^the scope is missing or of an unknown kind$/, field: "scope", key: "scope" },
  { pattern: /^the preset \S+ does not work on a \S+$/, field: "scope", key: "scopeOfPreset" },
  { pattern: /^the scope reference is not valid/, field: "scope", key: "scope" },
  { pattern: /^a finding-resolution run needs the findings/, field: "scope", key: "findings" },
  { pattern: /^a comparison needs at least two versions/, field: "versions", key: "versions" },
  { pattern: /^the objective is longer than (\d+) characters$/, field: "objective", key: "objective", values: (match) => ({ max: Number(match[1]) }) },
  { pattern: /^rounds\.count must be a whole number from (\d+) to (\d+)$/, field: "rounds", key: "rounds", values: (match) => ({ min: Number(match[1]), max: Number(match[2]) }) },
  { pattern: /^rounds\.mode must be/, field: "rounds", key: "roundMode" },
  { pattern: /^rounds\.readerRounds must be a whole number from (\d+) to (\d+)$/, field: "readerRounds", key: "readerRounds", values: (match) => ({ min: Number(match[1]), max: Number(match[2]) }) },
  { pattern: /^participants\.(\w+) lists (\d+) participants: at most (\d+)$/, field: "participants", key: "tooMany", values: (match) => ({ kind: match[1], count: Number(match[2]), max: Number(match[3]) }) },
  { pattern: /^participants\.\w+ has an invalid id «(.*)»$/, field: "participants", key: "invalidId", values: (match) => ({ id: match[1] }) },
  { pattern: /^participants\.\w+ «(.*)» is not a/, field: "participants", key: "profile", values: (match) => ({ id: match[1] }) },
  { pattern: /^apply must be/, field: "apply", key: "apply" },
  { pattern: /^limits\.maxCalls must be a whole number from (\d+) to (\d+)$/, field: "maxCalls", key: "maxCalls", values: (match) => ({ min: Number(match[1]), max: Number(match[2]) }) },
  { pattern: /^limits\.maxCost must be a positive number$/, field: "maxCost", key: "maxCost" },
  { pattern: /^research\.maxRequests must be a whole number from (\d+) to (\d+)$/, field: "research", key: "maxRequests", values: (match) => ({ min: Number(match[1]), max: Number(match[2]) }) },
  { pattern: /^research\.depth must be/, field: "research", key: "depth" },
  { pattern: /^inputs\.feedback lists (\d+) items: at most (\d+)$/, field: "feedback", key: "feedbackTooMany", values: (match) => ({ count: Number(match[1]), max: Number(match[2]) }) },
  { pattern: /^inputs\.feedback (\d+) has no text$/, field: "feedback", key: "feedbackText", item: (match) => itemOf(match[1]), part: "text" },
  { pattern: /^inputs\.feedback fb-(\d+) is longer than (\d+) characters$/, field: "feedback", key: "feedbackLong", values: (match) => ({ max: Number(match[2]) }), item: (match) => itemOf(match[1]), part: "text" },
  { pattern: /^inputs\.feedback fb-(\d+) quotes more than (\d+) characters$/, field: "feedback", key: "feedbackQuoteLong", values: (match) => ({ max: Number(match[2]) }), item: (match) => itemOf(match[1]), part: "quote" },
  { pattern: /^inputs\.feedback fb-(\d+) protects a passage but quotes none$/, field: "feedback", key: "feedbackProtect", item: (match) => itemOf(match[1]), part: "quote" },
  { pattern: /^inputs\.feedback has the id \S+ twice$/, field: "feedback", key: "feedbackDuplicate" },
  { pattern: /^targets\.score must be a number from 1 to 10$/, field: "targets", key: "targetScore" },
  { pattern: /^the target of (\S+) must be from 1 to 10$/, field: "targets", key: "criterionTarget", values: (match) => ({ criterion: match[1] }) },
  { pattern: /^the Brainstormer profile cannot be read as it is written: ([\s\S]*)$/, field: "general", key: "brainstormerUnreadable", values: (match) => ({ detail: match[1] }) },
];

/** A problem of `resolveEditorialConfig` by field, with the key of its words; one the launcher does not know is said as the engine says it. */
export function classifyProblem(problem: string): EditorialFormProblem {
  for (const known of PROBLEMS) {
    const match = known.pattern.exec(problem);
    if (match) return { field: known.field, key: known.key, values: known.values?.(match) ?? {}, ...(known.item ? { item: known.item(match) } : {}), ...(known.part ? { part: known.part } : {}) };
  }
  return { field: "general", key: "other", values: { problem } };
}
