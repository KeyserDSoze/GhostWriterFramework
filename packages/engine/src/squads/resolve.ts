import { editorialPreset } from "../editorial/presets.js";
import type { EditorialRunRequest } from "../editorial/config.js";
import type { EditorialMode, EditorialPresetId, EditorialScope, EditorialScopeKind } from "../editorial/types.js";
import { splitStage, type PilotStageId, type SquadFamily } from "./stages.js";
import type { Squad, SquadLineup, SquadRoster } from "./types.js";

/**
 * Squad → what the engine runs (docs-internal/autopilot-squads-spec.md §3.5): the lineup of a stage, with every `auto` expanded and every missing or switched-off profile
 * dropped (and said), and the request of one editorial run made from it. There is one resolution, to `EditorialRunRequest`: the three families run through the
 * editorial engine.
 */

/** The kinds of work (editorial presets) each family's stages run: the first is the unit-by-unit one. */
export const SQUAD_FAMILY_PRESETS: Readonly<Record<SquadFamily, { create: readonly EditorialPresetId[]; validate: readonly EditorialPresetId[] }>> = Object.freeze({
  design: { create: ["chapter-design", "book-overview"], validate: ["synopsis", "chapter-design", "book-overview"] },
  scripting: { create: ["chapter-scripting"], validate: ["chapter-scripting"] },
  writing: { create: ["chapter-writing"], validate: ["chapter-writing"] },
});

export interface ResolvedLineup {
  stage: PilotStageId;
  squadId: string;
  squadName: string;
  /** `readers` is always `chosen`; the readers' gate is dropped when no reader is left. */
  lineup: SquadLineup;
  skipped: Array<{ role: "brainstormer" | "ghostwriter" | "provocateur" | "guardian" | "reader" | "auditor" | "researcher"; id: string; reason: "missing" | "disabled" }>;
  /** Where the book has fewer enabled readers or auditors than the squad asks for (`auto`): what was asked, what exists. */
  shortages?: Array<{ role: "reader" | "auditor"; wanted: number; found: number }>;
  /** The profile texts of the layers the book does not hold (the account), so that a server runs the same voices (`teamAccount`). */
  teamAccount?: Array<{ id: string; slug: string; text: string }>;
}

const FAMILY_PREFIX = /^(?:brainstormer|provocateur|guardian|auditor|director|researcher):/;
/** `devils-advocate` and `provocateur:devils-advocate` name the same voice; `provocateur:custom:x` is another one. */
function sameId(left: string, right: string): boolean {
  return left === right || left.replace(FAMILY_PREFIX, "") === right.replace(FAMILY_PREFIX, "");
}

function pickFrom<T extends { enabled?: boolean }>(ids: readonly string[], roster: readonly T[], idOf: (entry: T) => string, role: ResolvedLineup["skipped"][number]["role"], skipped: ResolvedLineup["skipped"]): string[] {
  const kept: string[] = [];
  for (const id of ids) {
    const entry = roster.find((candidate) => sameId(idOf(candidate), id));
    if (!entry) skipped.push({ role, id, reason: "missing" });
    else if (entry.enabled === false) skipped.push({ role, id, reason: "disabled" });
    else if (!kept.includes(id)) kept.push(id);
  }
  return kept;
}

export function lineupOf(squad: Squad, stage: PilotStageId): SquadLineup {
  const { family, kind } = splitStage(stage);
  if (family !== squad.family) throw new Error(`the editorial squad «${squad.name}» is for ${squad.family}, not for the stage ${stage}`);
  return squad[kind];
}

/** The lineup of a squad for a stage, resolved against the roster of the book. */
export function resolveSquadLineup(squad: Squad, stage: PilotStageId, roster: SquadRoster): ResolvedLineup {
  const source = lineupOf(squad, stage);
  const lineup = structuredClone(source);
  const skipped: ResolvedLineup["skipped"] = [];
  const shortages: NonNullable<ResolvedLineup["shortages"]> = [];

  if (lineup.brainstormer && !roster.brainstormers.some((entry) => sameId(entry.id, lineup.brainstormer!))) {
    skipped.push({ role: "brainstormer", id: lineup.brainstormer, reason: "missing" });
    lineup.brainstormer = null;
  }
  if (lineup.ghostwriter && !roster.ghostwriters.some((entry) => entry.slug === lineup.ghostwriter)) {
    skipped.push({ role: "ghostwriter", id: lineup.ghostwriter, reason: "missing" });
    lineup.ghostwriter = null;
  }
  lineup.provocateurs = pickFrom(source.provocateurs, roster.provocateurs, (entry) => entry.id, "provocateur", skipped);
  lineup.guardians = pickFrom(source.guardians, roster.guardians, (entry) => entry.id, "guardian", skipped);

  let personas: string[];
  if (source.readers.mode === "auto") {
    const enabled = roster.readers.filter((entry) => entry.enabled).map((entry) => entry.slug);
    personas = enabled.slice(0, source.readers.count);
    if (personas.length < source.readers.count) shortages.push({ role: "reader", wanted: source.readers.count, found: personas.length });
  } else personas = pickFrom(source.readers.personas, roster.readers, (entry) => entry.slug, "reader", skipped);
  lineup.readers = { mode: "chosen", personas };

  const auditors = pickFrom(source.auditors, roster.auditors, (entry) => entry.id, "auditor", skipped);
  const auto = Math.max(0, Math.floor(source.autoAuditors ?? 0));
  if (auto) {
    const open = roster.auditors.filter((entry) => entry.enabled && !auditors.some((id) => sameId(id, entry.id)));
    const added = open.slice(0, auto).map((entry) => entry.id);
    auditors.push(...added);
    if (added.length < auto) shortages.push({ role: "auditor", wanted: auto, found: added.length });
  }
  delete lineup.autoAuditors;
  lineup.auditors = auditors;

  if (lineup.researcher && !roster.researchers.some((entry) => entry.enabled)) {
    skipped.push({ role: "researcher", id: "", reason: "disabled" });
    lineup.researcher = false;
  }

  // The readers' gate needs readers: with none left the Director's score alone decides, and nothing asks the engine for an average nobody can give.
  const gate = lineup.round.target.readers;
  if (gate) {
    if (!personas.length) delete lineup.round.target.readers;
    else lineup.round.target.readers = { average: gate.average, minVotes: Math.min(Math.max(1, gate.minVotes), personas.length) };
  }

  const used = new Set([...(lineup.brainstormer ? [lineup.brainstormer] : []), ...(lineup.ghostwriter ? [lineup.ghostwriter] : []), ...lineup.provocateurs, ...lineup.guardians, ...personas, ...auditors]);
  const teamAccount = (roster.teamAccount ?? []).filter((entry) => [...used].some((id) => sameId(id, entry.id) || id === entry.slug));
  return {
    stage,
    squadId: squad.id,
    squadName: squad.name,
    lineup,
    skipped,
    ...(shortages.length ? { shortages } : {}),
    ...(teamAccount.length ? { teamAccount: structuredClone(teamAccount) } : {}),
  };
}

export interface LineupRequestInput {
  preset: EditorialPresetId;
  scope: EditorialScope;
  mode?: EditorialMode;
  project?: EditorialRunRequest["project"];
  language: string;
  objective?: string;
  assumes?: readonly string[];
}

/**
 * The request of one editorial run, for the six stages: a create stage always ends with `apply: "ask"` (a proposal; the pilot fills afterwards, §2.1); a validate stage
 * is a `review` run, `delegate` when the lineup's `decider` is the Director (else `ask`). Rounds, participants, targets (the readers' gate included) and limits come from
 * the lineup, the objective from the input (else the lineup's). The kind of work is the caller's: chapter-design | chapter-scripting | chapter-writing (and synopsis /
 * book-overview for design).
 */
export function lineupToEditorialRequest(resolved: ResolvedLineup, input: LineupRequestInput): EditorialRunRequest {
  const { lineup } = resolved;
  const { kind } = splitStage(resolved.stage);
  const readers = lineup.readers.mode === "chosen" ? lineup.readers.personas : [];
  const gate = lineup.round.target.readers;
  const objective = (input.objective ?? lineup.objective ?? "").trim();
  const validating = kind === "validate";
  const mode = input.mode ?? (validating ? "review" : undefined);
  const limits = {
    ...(lineup.limits.maxCalls !== undefined ? { maxCalls: lineup.limits.maxCalls } : {}),
    ...(lineup.limits.maxCost !== undefined ? { maxCost: lineup.limits.maxCost } : {}),
    ...(lineup.limits.currency ? { currency: lineup.limits.currency } : {}),
    ...(lineup.limits.maxMinutes !== undefined ? { maxMinutes: lineup.limits.maxMinutes } : {}),
  };
  return {
    preset: input.preset,
    scope: input.scope,
    ...(mode ? { mode } : {}),
    ...(objective ? { objective } : {}),
    ...(input.project ? { project: input.project } : {}),
    language: input.language,
    ...(input.assumes ? { assumes: input.assumes } : {}),
    rounds: { count: lineup.round.count, mode: lineup.round.mode, readerRounds: lineup.round.readerRounds },
    participants: {
      // `""` is «no Brainstormer»: a run whose version it does not make leaves it out, a design run still has the book's.
      brainstormer: lineup.brainstormer ?? "",
      ...(lineup.ghostwriter ? { ghostwriter: lineup.ghostwriter } : {}),
      provocateurs: [...lineup.provocateurs],
      guardians: [...lineup.guardians],
      ...(lineup.guardianDialogue ? { guardianDialogue: true } : {}),
      readers: [...readers],
      auditors: [...lineup.auditors],
      director: lineup.director,
      researcher: lineup.researcher,
    },
    targets: {
      score: lineup.round.target.director,
      ...(gate && readers.length ? { readers: { average: gate.average, minVotes: gate.minVotes } } : {}),
      ...(lineup.round.target.criteria && Object.keys(lineup.round.target.criteria).length ? { criteria: { ...lineup.round.target.criteria } } : {}),
    },
    apply: validating && lineup.decider !== "author" ? "delegate" : "ask",
    limits,
  };
}

/** A scope the kind accepts, to resolve or estimate a request without a book (what a request needs of a scope, nothing more). */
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
