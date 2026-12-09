import { isValidProfileSlug } from "../book/paths.js";
import { readRef } from "../refs/refs.js";
import { resolveTeamRef, type TeamFamily } from "../team/families.js";
import { DEFAULT_TEAM_PARTICIPANTS, builtinTeamFamilyOf } from "../team/profiles.js";
import { editorialPreset, modeMaterializes } from "./presets.js";
import { normalizeCriterionKey } from "./rubrics.js";
import {
  EDITORIAL_MODES,
  EDITORIAL_PRESETS,
  EDITORIAL_RUN_SCHEMA_VERSION,
  EDITORIAL_SCOPE_KINDS,
  type EditorialApplyPolicy,
  type EditorialHumanInput,
  type EditorialInputs,
  type EditorialLimits,
  type EditorialMode,
  type EditorialParticipants,
  type EditorialPresetId,
  type EditorialResearchPolicy,
  type EditorialRole,
  type EditorialRoundMode,
  type EditorialRunConfig,
  type EditorialScope,
} from "./types.js";

/**
 * The configuration of an editorial run, resolved from layers (the defaults of the engine, then the account, the saga, the book and the
 * run itself, the later winning) and validated. Every value that is out of range is a problem said in words, never clamped in silence: the
 * run starts only from a configuration without problems, and the effective values are saved with the run.
 */

export const EDITORIAL_MAX_ROUNDS = 10;
export const EDITORIAL_MAX_CALLS = 5000;
export const EDITORIAL_MAX_CONCURRENCY = 8;
export const EDITORIAL_MAX_RETRIES = 3;
/**
 * How many agents of one kind a run may name. These are sanity bounds for a request that comes from anywhere (the app, the MCP, a saga's settings), not a technical limit: what a run
 * costs is held by the call and cost limits and shown by the estimate. They are never tighter than what the engine ships (every built-in voice, persona and auditor, and room for
 * the ones a book adds); a test holds that.
 */
export const EDITORIAL_MAX_PROVOCATEURS = 16;
export const EDITORIAL_MAX_GUARDIANS = 16;
export const EDITORIAL_MAX_READERS = 40;
export const EDITORIAL_MAX_AUDITORS = 40;
export const EDITORIAL_MAX_RESEARCH = 10;
export const EDITORIAL_OBJECTIVE_MAX_CHARS = 4000;
/** Targets of the criteria a run may have, and the length of a criterion's key. */
export const EDITORIAL_MAX_CRITERIA_TARGETS = 20;
const EDITORIAL_CRITERION_MAX_CHARS = 40;
const DEFAULT_TARGET = 8;

/**
 * The participants a caller may name: the ones of the run, and the names of schema 1 read as aliases (D10) — `sentinels` are Guardians, `weaver: true`
 * adds the Guardian «Plot weaver». A configuration that uses them says so in `deprecations`.
 */
export type EditorialParticipantsRequest = Partial<EditorialParticipants> & {
  /** @deprecated Read as `guardians`. */
  sentinels?: string[];
  /** @deprecated `true` adds the Guardian «Plot weaver» (`weaver`) to `guardians`. */
  weaver?: boolean;
};

/**
 * The limits a caller may name. `maxCalls: null` is an explicit «no limit» (a run that may make any number of calls); absent says nothing, so the layer below speaks, and
 * the engine's default (200) at the end of them; a number is that limit.
 */
export type EditorialLimitsRequest = Omit<Partial<EditorialLimits>, "maxCalls"> & { maxCalls?: number | null };

/** The targets a caller may name (all optional): the Director's score, the criteria and the readers' gate (the average of the readers' votes, with at least `minVotes`). */
export interface EditorialTargetsRequest {
  score?: number;
  criteria?: Record<string, number>;
  readers?: { average: number; minVotes?: number };
}

/** What a caller asks for (the interface, the MCP tool, the autopilot): every field optional but the preset and the scope. */
export interface EditorialRunRequest {
  preset: EditorialPresetId;
  scope: EditorialScope;
  mode?: EditorialMode;
  objective?: string;
  project?: { book?: string; saga?: string; branch?: string };
  rounds?: { count?: number; mode?: EditorialRoundMode; forceFinalDecision?: boolean; readerRounds?: number };
  participants?: EditorialParticipantsRequest;
  targets?: EditorialTargetsRequest;
  apply?: EditorialApplyPolicy;
  limits?: EditorialLimitsRequest;
  research?: Partial<EditorialResearchPolicy>;
  language?: string;
  /** The author's notes and the real readers' feedback to work from. */
  inputs?: { annotations?: boolean; feedback?: ReadonlyArray<Partial<EditorialHumanInput> & { text: string }> };
  /** The drafts of the Synopsis (candidate ids) the run takes as a hypothesis (§9.6). */
  assumes?: readonly string[];
}

export const EDITORIAL_ASSUMES_MAX = 20;
const CANDIDATE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export const EDITORIAL_FEEDBACK_MAX = 40;
export const EDITORIAL_FEEDBACK_MAX_CHARS = 4000;
export const EDITORIAL_FEEDBACK_QUOTE_MAX_CHARS = 600;

/** The human inputs of a request, checked: what is wrong is a problem (the run does not start), never a silent cut. */
function resolveInputs(raw: EditorialRunRequest["inputs"], problems: string[]): EditorialInputs | undefined {
  if (!raw) return undefined;
  const feedback: EditorialHumanInput[] = [];
  const list = raw.feedback ?? [];
  if (list.length > EDITORIAL_FEEDBACK_MAX) problems.push(`inputs.feedback lists ${list.length} items: at most ${EDITORIAL_FEEDBACK_MAX}`);
  const seen = new Set<string>();
  for (const [index, item] of list.slice(0, EDITORIAL_FEEDBACK_MAX).entries()) {
    const text = typeof item.text === "string" ? item.text.trim() : "";
    const id = typeof item.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(item.id) ? item.id : `fb-${index + 1}`;
    if (!text) {
      problems.push(`inputs.feedback ${index + 1} has no text`);
      continue;
    }
    if (text.length > EDITORIAL_FEEDBACK_MAX_CHARS) problems.push(`inputs.feedback ${id} is longer than ${EDITORIAL_FEEDBACK_MAX_CHARS} characters`);
    const quote = typeof item.quote === "string" ? item.quote.trim() : "";
    if (quote.length > EDITORIAL_FEEDBACK_QUOTE_MAX_CHARS) problems.push(`inputs.feedback ${id} quotes more than ${EDITORIAL_FEEDBACK_QUOTE_MAX_CHARS} characters`);
    if (item.protect && !quote) problems.push(`inputs.feedback ${id} protects a passage but quotes none`);
    if (seen.has(id)) problems.push(`inputs.feedback has the id ${id} twice`);
    seen.add(id);
    feedback.push({
      id,
      source: item.source === "real-reader" ? "real-reader" : "author",
      ...(typeof item.name === "string" && item.name.trim() ? { name: item.name.trim().slice(0, 120) } : {}),
      text,
      ...(quote ? { quote } : {}),
      ...(typeof item.ref === "string" && item.ref.trim() ? { ref: item.ref.trim().slice(0, 200) } : {}),
      ...(item.protect ? { protect: true } : {}),
    });
  }
  return { annotations: raw.annotations === true, feedback };
}

/** One layer of settings: what the account, a saga, a book or the run says (absent fields say nothing). */
export interface EditorialSettingsLayer {
  label: "engine" | "account" | "saga" | "book" | "run";
  rounds?: { count?: number; mode?: EditorialRoundMode; forceFinalDecision?: boolean; readerRounds?: number };
  participants?: EditorialParticipantsRequest;
  targets?: EditorialTargetsRequest;
  apply?: EditorialApplyPolicy;
  limits?: EditorialLimitsRequest;
  research?: Partial<EditorialResearchPolicy>;
}

export interface ResolvedEditorialConfig {
  config: EditorialRunConfig;
  /** What is wrong with the request: the run must not start while there is any. */
  problems: string[];
  /** Which layer each effective value came from (`rounds.count` → `book`). */
  sources: Record<string, EditorialSettingsLayer["label"]>;
  /** Names of an older contract the request used, read as their new names (`participants.sentinels` → `participants.guardians`). */
  deprecations?: string[];
}

const ENGINE_LIMITS = { maxCalls: 200, maxRetries: 1, concurrency: 3 } satisfies EditorialLimits;
const ENGINE_RESEARCH: EditorialResearchPolicy = { enabled: false, maxRequests: 2, depth: "medium", factsBlocking: false };

function pick<T>(layers: readonly EditorialSettingsLayer[], read: (layer: EditorialSettingsLayer) => T | undefined, sources: Record<string, EditorialSettingsLayer["label"]>, key: string, fallback: T): T {
  let value = fallback;
  let source: EditorialSettingsLayer["label"] = "engine";
  for (const layer of layers) {
    const next = read(layer);
    if (next !== undefined) {
      value = next;
      source = layer.label;
    }
  }
  sources[key] = source;
  return value;
}

function wholeIn(value: number, min: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

function uniqueSlugs(values: readonly string[] | undefined, key: string, max: number, problems: string[], idPattern?: RegExp): string[] {
  const list = [...new Set((values ?? []).map((value) => String(value).trim()).filter(Boolean))];
  if (list.length > max) problems.push(`${key} lists ${list.length} participants: at most ${max}`);
  for (const value of list) {
    const valid = idPattern ? idPattern.test(value) : isValidProfileSlug(value);
    if (!valid) problems.push(`${key} has an invalid id «${value}»`);
  }
  return list.slice(0, max);
}

const AUDITOR_ID = /^auditor:(?:custom:|evaluation-style:)?[A-Za-z0-9][A-Za-z0-9-]{0,79}$|^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const DIRECTOR_ID = /^director:(?:main|custom:[A-Za-z0-9][A-Za-z0-9-]{0,79})$/;
const BRAINSTORMER_ID = /^brainstormer:(?:main|custom:[A-Za-z0-9][A-Za-z0-9-]{0,79})$/;

/**
 * The configuration a run starts with: the request over the layers (engine defaults, then account, saga, book, run), checked. `runId`, `now`
 * and `createdBy` are the host's; `base` and `dependencies` are what the run reads when it begins (their hashes make its candidates stale).
 */
export function resolveEditorialConfig(input: {
  request: EditorialRunRequest;
  layers?: readonly EditorialSettingsLayer[];
  runId: string;
  now: string;
  createdBy: EditorialRunConfig["createdBy"];
  base?: EditorialRunConfig["base"];
  dependencies?: EditorialRunConfig["dependencies"];
  defaultLanguage?: string;
}): ResolvedEditorialConfig {
  const problems: string[] = [];
  const sources: Record<string, EditorialSettingsLayer["label"]> = {};
  const request = input.request;
  if (!(EDITORIAL_PRESETS as readonly string[]).includes(request.preset)) {
    problems.push(`«${String(request.preset)}» is not an editorial preset`);
  }
  const preset = editorialPreset((EDITORIAL_PRESETS as readonly string[]).includes(request.preset) ? request.preset : "brainstorm");
  const runLayer: EditorialSettingsLayer = {
    label: "run",
    ...(request.rounds ? { rounds: request.rounds } : {}),
    ...(request.participants ? { participants: request.participants } : {}),
    ...(request.targets ? { targets: request.targets } : {}),
    ...(request.apply ? { apply: request.apply } : {}),
    ...(request.limits ? { limits: request.limits } : {}),
    ...(request.research ? { research: request.research } : {}),
  };
  const layers = [...(input.layers ?? []).filter((layer) => layer.label !== "run"), runLayer];

  const mode = request.mode ?? preset.defaultMode;
  if (!(EDITORIAL_MODES as readonly string[]).includes(mode)) problems.push(`«${String(mode)}» is not a mode`);
  else if (!preset.modes.includes(mode)) problems.push(`the preset ${preset.id} does not work in the mode ${mode}`);

  const scope = request.scope;
  if (!scope || !(EDITORIAL_SCOPE_KINDS as readonly string[]).includes(scope.kind)) problems.push("the scope is missing or of an unknown kind");
  else {
    if (!preset.scopes.includes(scope.kind)) problems.push(`the preset ${preset.id} does not work on a ${scope.kind}`);
    const reading = readRef(scope.ref);
    if (!reading.ref) problems.push(`the scope reference is not valid: ${reading.problem}`);
    if (preset.id === "finding-resolution" && scope.kind === "finding" && !(scope.findings ?? []).length) problems.push("a finding-resolution run needs the findings it resolves");
    if (preset.id === "version-comparison" && (scope.versions ?? []).length < 2) problems.push("a comparison needs at least two versions");
  }

  const objective = (request.objective ?? "").trim();
  if (objective.length > EDITORIAL_OBJECTIVE_MAX_CHARS) problems.push(`the objective is longer than ${EDITORIAL_OBJECTIVE_MAX_CHARS} characters`);

  const count = pick(layers, (layer) => layer.rounds?.count, sources, "rounds.count", preset.rounds.count);
  if (!wholeIn(count, 1, EDITORIAL_MAX_ROUNDS)) problems.push(`rounds.count must be a whole number from 1 to ${EDITORIAL_MAX_ROUNDS}`);
  const roundMode = pick(layers, (layer) => layer.rounds?.mode, sources, "rounds.mode", preset.rounds.mode);
  if (roundMode !== "up-to" && roundMode !== "exact") problems.push("rounds.mode must be up-to or exact");
  const forceFinalDecision = pick(layers, (layer) => layer.rounds?.forceFinalDecision, sources, "rounds.forceFinalDecision", false);
  const readerRounds = pick(layers, (layer) => layer.rounds?.readerRounds, sources, "rounds.readerRounds", count);
  if (!wholeIn(readerRounds, 0, EDITORIAL_MAX_ROUNDS)) problems.push(`rounds.readerRounds must be a whole number from 0 to ${EDITORIAL_MAX_ROUNDS}`);

  const roles = new Set(preset.defaultRoles);
  const brainstormer = pick(layers, (layer) => layer.participants?.brainstormer, sources, "participants.brainstormer", roles.has("brainstormer") ? "brainstormer:main" : undefined as string | undefined);
  const ghostwriter = pick(layers, (layer) => layer.participants?.ghostwriter, sources, "participants.ghostwriter", undefined as string | undefined);
  const deprecations: string[] = [];
  const team = teamParticipants(layers, sources, roles, problems, deprecations);
  const participants: EditorialParticipants = {
    ...(brainstormer !== undefined ? { brainstormer } : {}),
    ...(ghostwriter !== undefined ? { ghostwriter } : {}),
    ...team,
    readers: uniqueSlugs(pick(layers, (layer) => layer.participants?.readers, sources, "participants.readers", [] as string[]), "participants.readers", EDITORIAL_MAX_READERS, problems),
    readerIdeaReview: pick(layers, (layer) => layer.participants?.readerIdeaReview, sources, "participants.readerIdeaReview", false),
    auditors: uniqueSlugs(pick(layers, (layer) => layer.participants?.auditors, sources, "participants.auditors", [] as string[]), "participants.auditors", EDITORIAL_MAX_AUDITORS, problems, AUDITOR_ID),
    director: pick(layers, (layer) => layer.participants?.director, sources, "participants.director", "director:main"),
    researcher: pick(layers, (layer) => layer.participants?.researcher, sources, "participants.researcher", false),
  };
  if (!DIRECTOR_ID.test(participants.director)) problems.push(`participants.director «${participants.director}» is not a Director profile id`);
  // No Brainstormer (`""`): a run whose version it does not make leaves it out (it is not asked to propose); a design run still has the book's.
  if (participants.brainstormer === "") delete participants.brainstormer;
  if (participants.brainstormer !== undefined && !BRAINSTORMER_ID.test(participants.brainstormer)) problems.push(`participants.brainstormer «${participants.brainstormer}» is not a Brainstormer profile id`);
  if (participants.ghostwriter !== undefined && participants.ghostwriter !== "" && !isValidProfileSlug(participants.ghostwriter)) problems.push(`participants.ghostwriter «${participants.ghostwriter}» is not a ghostwriter slug`);
  if (participants.ghostwriter === "") delete participants.ghostwriter;
  if (preset.materializer === "brainstormer" && modeMaterializes(mode) && !participants.brainstormer) participants.brainstormer = "brainstormer:main";

  const score = pick(layers, (layer) => layer.targets?.score, sources, "targets.score", DEFAULT_TARGET);
  if (typeof score !== "number" || !Number.isFinite(score) || score < 1 || score > 10) problems.push("targets.score must be a number from 1 to 10");
  const criteriaAsked = pick(layers, (layer) => layer.targets?.criteria, sources, "targets.criteria", undefined as Record<string, number> | undefined);
  // The targets of the criteria, keyed as the rubrics key them («Show don't tell» → show_dont_tell): one a reader or the Director scores (§3.1).
  let criteria: Record<string, number> | undefined;
  for (const [name, value] of Object.entries(criteriaAsked ?? {})) {
    const criterion = normalizeCriterionKey(name);
    if (!criterion || criterion.length > EDITORIAL_CRITERION_MAX_CHARS) {
      problems.push(`targets.criteria has an invalid criterion «${name}»`);
      continue;
    }
    if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > 10) problems.push(`the target of ${criterion} must be from 1 to 10`);
    if (criteria && criterion in criteria) problems.push(`targets.criteria names ${criterion} twice`);
    criteria = { ...(criteria ?? {}), [criterion]: value };
  }
  if (criteria && Object.keys(criteria).length > EDITORIAL_MAX_CRITERIA_TARGETS) problems.push(`targets.criteria lists ${Object.keys(criteria).length} criteria: at most ${EDITORIAL_MAX_CRITERIA_TARGETS}`);

  const readersAsked = pick(layers, (layer) => layer.targets?.readers, sources, "targets.readers", undefined as EditorialTargetsRequest["readers"]);
  let readersTarget: { average: number; minVotes?: number } | undefined;
  if (readersAsked !== undefined) {
    const { average, minVotes } = readersAsked as { average?: unknown; minVotes?: unknown };
    if (typeof average !== "number" || !Number.isFinite(average) || average < 1 || average > 10) problems.push("targets.readers.average must be a number from 1 to 10");
    if (minVotes !== undefined && !wholeIn(minVotes as number, 1, EDITORIAL_MAX_READERS)) problems.push(`targets.readers.minVotes must be a whole number from 1 to ${EDITORIAL_MAX_READERS}`);
    else if (typeof minVotes === "number" && minVotes > participants.readers.length) problems.push(`targets.readers.minVotes is ${minVotes} but the run has ${participants.readers.length} reader${participants.readers.length === 1 ? "" : "s"}`);
    if (!participants.readers.length) problems.push("targets.readers needs at least one reader: with no readers nothing can reach their average");
    if (typeof average === "number") readersTarget = { average, ...(typeof minVotes === "number" ? { minVotes } : {}) };
  }

  const apply = pick(layers, (layer) => layer.apply, sources, "apply", preset.apply);
  if (!["never", "ask", "delegate", "replace"].includes(apply)) problems.push("apply must be never, ask, delegate or replace");

  // The calls: `null` is «no limit» (nothing is kept), absent is the engine's default, a number is checked below; a value that is none of them is kept, to be said as a problem.
  const callsAsked = pick<number | null>(layers, (layer) => layer.limits?.maxCalls, sources, "limits.maxCalls", ENGINE_LIMITS.maxCalls);
  const limits: EditorialLimits = {
    ...(callsAsked !== null ? { maxCalls: callsAsked } : {}),
    maxRetries: pick(layers, (layer) => layer.limits?.maxRetries, sources, "limits.maxRetries", ENGINE_LIMITS.maxRetries),
    concurrency: pick(layers, (layer) => layer.limits?.concurrency, sources, "limits.concurrency", ENGINE_LIMITS.concurrency),
  };  const optionalLimit = <K extends "maxInputTokens" | "maxOutputTokens" | "maxCost" | "maxMinutes">(key: K) => {
    const value = pick(layers, (layer) => layer.limits?.[key], sources, `limits.${key}`, undefined as number | undefined);
    if (value === undefined) return;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) problems.push(`limits.${key} must be a positive number`);
    else limits[key] = value;
  };
  optionalLimit("maxInputTokens");
  optionalLimit("maxOutputTokens");
  optionalLimit("maxCost");
  optionalLimit("maxMinutes");
  const currency = pick(layers, (layer) => layer.limits?.currency, sources, "limits.currency", undefined as string | undefined);
  if (currency) limits.currency = currency;
  if (callsAsked !== null && !wholeIn(callsAsked, 1, EDITORIAL_MAX_CALLS)) problems.push(`limits.maxCalls must be a whole number from 1 to ${EDITORIAL_MAX_CALLS}`);
  if (!wholeIn(limits.maxRetries, 0, EDITORIAL_MAX_RETRIES)) problems.push(`limits.maxRetries must be a whole number from 0 to ${EDITORIAL_MAX_RETRIES}`);
  if (!wholeIn(limits.concurrency, 1, EDITORIAL_MAX_CONCURRENCY)) problems.push(`limits.concurrency must be a whole number from 1 to ${EDITORIAL_MAX_CONCURRENCY}`);

  const research: EditorialResearchPolicy = {
    enabled: pick(layers, (layer) => layer.research?.enabled, sources, "research.enabled", participants.researcher || ENGINE_RESEARCH.enabled),
    maxRequests: pick(layers, (layer) => layer.research?.maxRequests, sources, "research.maxRequests", ENGINE_RESEARCH.maxRequests),
    depth: pick(layers, (layer) => layer.research?.depth, sources, "research.depth", ENGINE_RESEARCH.depth),
    factsBlocking: pick(layers, (layer) => layer.research?.factsBlocking, sources, "research.factsBlocking", ENGINE_RESEARCH.factsBlocking),
  };
  if (!wholeIn(research.maxRequests, 0, EDITORIAL_MAX_RESEARCH)) problems.push(`research.maxRequests must be a whole number from 0 to ${EDITORIAL_MAX_RESEARCH}`);
  if (!["low", "medium", "high"].includes(research.depth)) problems.push("research.depth must be low, medium or high");
  if (research.enabled && !participants.researcher) participants.researcher = true;
  if (!research.enabled) participants.researcher = false;

  const inputs = resolveInputs(request.inputs, problems);
  const assumes = [...new Set((request.assumes ?? []).map((id) => String(id).trim()).filter(Boolean))];
  if (assumes.length > EDITORIAL_ASSUMES_MAX) problems.push(`assumes lists ${assumes.length} drafts: at most ${EDITORIAL_ASSUMES_MAX}`);
  for (const id of assumes) if (!CANDIDATE_ID.test(id) || id.includes("..")) problems.push(`assumes has an invalid draft id «${id}»`);
  const config: EditorialRunConfig = {
    schemaVersion: EDITORIAL_RUN_SCHEMA_VERSION,
    runId: input.runId,
    preset: preset.id,
    mode,
    objective,
    scope,
    project: { book: request.project?.book ?? "self", ...(request.project?.saga ? { saga: request.project.saga } : {}), ...(request.project?.branch ? { branch: request.project.branch } : {}) },
    rounds: { count, mode: roundMode, forceFinalDecision, ...(readerRounds !== count ? { readerRounds } : {}) },
    participants,
    targets: { score, ...(criteria ? { criteria } : {}), ...(readersTarget ? { readers: readersTarget } : {}) },
    apply,
    limits,
    research,
    ...(input.base ? { base: input.base } : {}),
    dependencies: input.dependencies ?? [],
    ...(inputs ? { inputs } : {}),
    ...(assumes.length ? { assumes: assumes.slice(0, EDITORIAL_ASSUMES_MAX) } : {}),
    language: request.language ?? input.defaultLanguage ?? "en",
    createdAt: input.now,
    createdBy: input.createdBy,
  };
  return { config, problems, sources, ...(deprecations.length ? { deprecations } : {}) };
}

const TEAM_REF = /^(?:provocateur|guardian|wildcard):(?:custom:)?[\p{L}\p{N}][\p{L}\p{N}._-]{0,99}$/u;

/**
 * The ids or slugs of a family's participants, checked: an old id (`wildcard:poet`) is read as the new one, a voice of the other family is a problem,
 * as is an id that is none (D10).
 */
function teamRefs(values: readonly string[] | undefined, family: TeamFamily, key: string, max: number, problems: string[]): string[] {
  const list: string[] = [];
  for (const raw of values ?? []) {
    const value = String(raw).trim();
    if (!value) continue;
    if (!TEAM_REF.test(value) && !isValidProfileSlug(value)) {
      problems.push(`${key} has an invalid id «${value}»`);
      continue;
    }
    const resolved = value.includes(":") ? resolveTeamRef(value, family) : null;
    const builtinFamily = value.includes(":") ? undefined : builtinTeamFamilyOf(value);
    const of = resolved?.family ?? builtinFamily;
    if (of && of !== family) {
      problems.push(`${key}: «${value}» is a ${of === "guardian" ? "Guardian" : "Provocateur"}, not a ${family === "guardian" ? "Guardian" : "Provocateur"}`);
      continue;
    }
    const id = resolved?.legacy ? resolved.id : value;
    if (!list.includes(id)) list.push(id);
  }
  if (list.length > max) problems.push(`${key} lists ${list.length} participants: at most ${max}`);
  return list.slice(0, max);
}

/**
 * The voices of the team of a run, over the layers: the Provocateurs, the Guardians and whether the Guardians answer the Provocateurs. The names of the
 * schema 1 are read as aliases, layer by layer: `sentinels` are Guardians, and `weaver` adds (or, `false`, removes) the Guardian «Plot weaver».
 */
function teamParticipants(layers: readonly EditorialSettingsLayer[], sources: Record<string, EditorialSettingsLayer["label"]>, roles: ReadonlySet<EditorialRole>, problems: string[], deprecations: string[]): Pick<EditorialParticipants, "provocateurs" | "guardians" | "guardianDialogue"> {
  const provocateurs = teamRefs(pick(layers, (layer) => layer.participants?.provocateurs, sources, "participants.provocateurs", roles.has("provocateur") ? [...DEFAULT_TEAM_PARTICIPANTS.provocateurs] : []), "provocateur", "participants.provocateurs", EDITORIAL_MAX_PROVOCATEURS, problems);
  let guardians: string[] = roles.has("guardian") ? [...DEFAULT_TEAM_PARTICIPANTS.designGuardians] : [];
  let source: EditorialSettingsLayer["label"] = "engine";
  for (const layer of layers) {
    const named = layer.participants;
    if (!named) continue;
    if (named.sentinels !== undefined) deprecations.push(`participants.sentinels (${layer.label}) is read as participants.guardians`);
    if (named.weaver !== undefined) deprecations.push(`participants.weaver (${layer.label}) is read as the Guardian «weaver» in participants.guardians`);
    const base = named.guardians ?? named.sentinels;
    if (base === undefined && named.weaver === undefined) continue;
    let next = base !== undefined ? [...base] : [...guardians];
    if (named.weaver === true && !next.includes("weaver") && !next.includes("guardian:weaver")) next.push("weaver");
    if (named.weaver === false) next = next.filter((entry) => entry !== "weaver" && entry !== "guardian:weaver");
    guardians = next;
    source = layer.label;
  }
  sources["participants.guardians"] = source;
  const guardianDialogue = pick(layers, (layer) => layer.participants?.guardianDialogue, sources, "participants.guardianDialogue", undefined as boolean | undefined);
  return {
    provocateurs,
    guardians: teamRefs(guardians, "guardian", "participants.guardians", EDITORIAL_MAX_GUARDIANS, problems),
    ...(guardianDialogue === true ? { guardianDialogue: true } : {}),
  };
}

/** The rounds in which the readers read (all of them unless `readerRounds` says fewer). */
export function readerRoundsOf(config: EditorialRunConfig): number {
  return typeof config.rounds.readerRounds === "number" ? config.rounds.readerRounds : config.rounds.count;
}

/**
 * Whether the readers read in a round: the first `readerRounds` rounds, and always the last when the run has the readers' gate (`targets.readers`) — a version nobody
 * read cannot reach their average, so the last round, where the run ends, is read again.
 */
export function readersReadInRound(config: Pick<EditorialRunConfig, "rounds" | "targets">, round: number): boolean {
  const readerRounds = typeof config.rounds.readerRounds === "number" ? config.rounds.readerRounds : config.rounds.count;
  return round <= readerRounds || (config.targets?.readers !== undefined && round === config.rounds.count);
}
