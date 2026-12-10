import { parse, stringify } from "yaml";
import type { BookFileChange, BookStore } from "../book/store.js";
import { builtinSquads, defaultSquadId, isBuiltinSquadId } from "./builtins.js";
import { SQUAD_FAMILIES, isSquadFamily, type SquadFamily } from "./stages.js";
import { SQUAD_FORMAT_VERSION, type Squad, type SquadDefaults, type SquadFileProblem, type SquadLineup } from "./types.js";

/**
 * Where squads live (docs-internal/autopilot-squads-spec.md §3.3): the book's repository — `editorial/squads/<id>.yml`, one file per squad (`version: 1`), and
 * `editorial/squads/_defaults.yml`. The built-ins live in the engine and are never written to the book. A key the version does not know is kept and written
 * back; a file that cannot be read is a problem naming the file and is never written over, and its squad is not offered.
 */

export const SQUADS_DIRECTORY = "editorial/squads";
export const SQUAD_DEFAULTS_FILE = `${SQUADS_DIRECTORY}/_defaults.yml`;

export function squadPath(id: string): string {
  return `${SQUADS_DIRECTORY}/${id}.yml`;
}

const SQUAD_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/** A new id for the author's own squad: `sq-` and eight hex digits. */
export function newSquadId(random: () => number = Math.random): string {
  let id = "sq-";
  for (let index = 0; index < 8; index += 1) id += Math.floor(random() * 16).toString(16);
  return id;
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);
const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

const LINEUP_KEYS = new Set(["director", "brainstormer", "ghostwriter", "provocateurs", "guardians", "guardianDialogue", "readers", "auditors", "autoAuditors", "researcher", "round", "decider", "onShortfall", "limits", "objective"]);
const SQUAD_KEYS = new Set(["version", "id", "name", "description", "family", "create", "validate", "updated"]);

function extraOf(raw: Record<string, unknown>, known: Set<string>): Record<string, unknown> | undefined {
  const extra = Object.fromEntries(Object.entries(raw).filter(([key]) => !known.has(key)));
  return Object.keys(extra).length ? extra : undefined;
}

const FAMILY_IT = { design: "il progetto", scripting: "gli Script", writing: "la scrittura" } as const;
const italian = (language: string | undefined) => (language ?? "").toLowerCase().startsWith("it");

function normalizeLineup(raw: unknown, kind: "create" | "validate", problems: string[], language?: string): SquadLineup | null {
  if (!isObject(raw)) {
    problems.push(italian(language) ? `la formazione di ${kind === "create" ? "creazione" : "validazione"} manca` : `the ${kind} lineup is missing`);
    return null;
  }
  const round = isObject(raw.round) ? raw.round : {};
  const target = isObject(round.target) ? round.target : {};
  const readers = isObject(raw.readers) ? raw.readers : {};
  const gate = isObject(target.readers) ? target.readers : undefined;
  const criteria = isObject(target.criteria) ? Object.fromEntries(Object.entries(target.criteria).flatMap(([key, value]) => (finite(value) !== undefined ? [[key, value as number]] : []))) : undefined;
  const limits = isObject(raw.limits) ? raw.limits : {};
  const count = finite(round.count) ?? 1;
  const extra = extraOf(raw, LINEUP_KEYS);
  const lineup: SquadLineup = {
    director: typeof raw.director === "string" && raw.director ? raw.director : "director:main",
    brainstormer: typeof raw.brainstormer === "string" && raw.brainstormer ? raw.brainstormer : null,
    ghostwriter: typeof raw.ghostwriter === "string" && raw.ghostwriter ? raw.ghostwriter : null,
    provocateurs: strings(raw.provocateurs),
    guardians: strings(raw.guardians),
    guardianDialogue: raw.guardianDialogue === true,
    readers: readers.mode === "chosen" ? { mode: "chosen", personas: strings(readers.personas) } : { mode: "auto", count: finite(readers.count) ?? 0 },
    auditors: strings(raw.auditors),
    ...(finite(raw.autoAuditors) ? { autoAuditors: finite(raw.autoAuditors)! } : {}),
    researcher: raw.researcher === true,
    round: {
      count,
      mode: round.mode === "exact" ? "exact" : "up-to",
      readerRounds: finite(round.readerRounds) ?? count,
      target: {
        director: finite(target.director) ?? 9,
        ...(gate && finite(gate.average) !== undefined ? { readers: { average: finite(gate.average)!, minVotes: finite(gate.minVotes) ?? 1 } } : {}),
        ...(criteria && Object.keys(criteria).length ? { criteria } : {}),
      },
    },
    ...(kind === "validate" ? { decider: raw.decider === "author" ? ("author" as const) : ("director" as const), onShortfall: raw.onShortfall === "accept-best" ? ("accept-best" as const) : ("stop" as const) } : {}),
    limits: {
      ...("maxCalls" in limits ? { maxCalls: limits.maxCalls === null ? null : finite(limits.maxCalls) } : {}),
      ...(finite(limits.maxCost) !== undefined ? { maxCost: finite(limits.maxCost)! } : {}),
      ...(typeof limits.currency === "string" && limits.currency ? { currency: limits.currency } : {}),
      ...(finite(limits.maxMinutes) !== undefined ? { maxMinutes: finite(limits.maxMinutes)! } : {}),
    },
    ...(typeof raw.objective === "string" && raw.objective.trim() ? { objective: raw.objective } : {}),
    ...(extra ? { extra } : {}),
  };
  if (lineup.limits.maxCalls === undefined) delete lineup.limits.maxCalls;
  return lineup;
}

/**
 * A squad as a file or a message holds it, read: the fields it knows with the types it expects (a field of another type is left out and its default stands),
 * a key it does not know kept in `extra`; a value out of range is kept for `validateSquad` to say. `squad: null` when it is no squad at all (with why, in words).
 */
export function normalizeSquad(raw: unknown, language?: string): { squad: Squad | null; problems: string[] } {
  const it = italian(language);
  const problems: string[] = [];
  if (!isObject(raw)) return { squad: null, problems: [it ? "il file non è una squadra" : "the file is not an editorial squad"] };
  if (raw.version !== SQUAD_FORMAT_VERSION) return { squad: null, problems: [typeof raw.version === "number" && raw.version > SQUAD_FORMAT_VERSION ? (it ? "la squadra è stata scritta da una versione più recente dell'app" : "the editorial squad was written by a newer version of the app") : (it ? "la squadra non ha la versione 1" : "the editorial squad has no version 1")] };
  if (typeof raw.id !== "string" || !SQUAD_ID.test(raw.id)) problems.push(it ? "la squadra non ha un id valido" : "the editorial squad has no valid id");
  if (!isSquadFamily(raw.family)) problems.push(it ? `«${String(raw.family)}» non è una famiglia di lavoro (progetto, Script, scrittura)` : `«${String(raw.family)}» is not a family of work (design, scripting, writing)`);
  const create = normalizeLineup(raw.create, "create", problems, language);
  const validate = normalizeLineup(raw.validate, "validate", problems, language);
  if (problems.length || !create || !validate) return { squad: null, problems };
  const extra = extraOf(raw, SQUAD_KEYS);
  return {
    squad: {
      version: 1,
      id: raw.id as string,
      name: typeof raw.name === "string" ? raw.name : "",
      description: typeof raw.description === "string" ? raw.description : "",
      family: raw.family as SquadFamily,
      create,
      validate,
      ...(typeof raw.updated === "string" ? { updated: raw.updated } : {}),
      ...(extra ? { extra } : {}),
    },
    problems,
  };
}

function lineupDocument(lineup: SquadLineup): Record<string, unknown> {
  const { round, extra } = lineup;
  return {
    director: lineup.director,
    brainstormer: lineup.brainstormer,
    ghostwriter: lineup.ghostwriter,
    provocateurs: lineup.provocateurs,
    guardians: lineup.guardians,
    guardianDialogue: lineup.guardianDialogue,
    readers: lineup.readers,
    auditors: lineup.auditors,
    ...(lineup.autoAuditors ? { autoAuditors: lineup.autoAuditors } : {}),
    researcher: lineup.researcher,
    round: { count: round.count, mode: round.mode, readerRounds: round.readerRounds, target: { director: round.target.director, ...(round.target.readers ? { readers: round.target.readers } : {}), ...(round.target.criteria ? { criteria: round.target.criteria } : {}) } },
    ...(lineup.decider ? { decider: lineup.decider } : {}),
    ...(lineup.onShortfall ? { onShortfall: lineup.onShortfall } : {}),
    limits: lineup.limits,
    ...(lineup.objective ? { objective: lineup.objective } : {}),
    ...(extra ?? {}),
  };
}

/** The text of a squad's file: its fields in a fixed order, then whatever the file held that this version does not know. */
export function serializeSquad(squad: Squad): string {
  const { extra } = squad;
  const document: Record<string, unknown> = {
    version: SQUAD_FORMAT_VERSION,
    id: squad.id,
    name: squad.name,
    description: squad.description,
    family: squad.family,
    create: lineupDocument(squad.create),
    validate: lineupDocument(squad.validate),
    ...(squad.updated ? { updated: squad.updated } : {}),
    ...(extra ?? {}),
  };
  return stringify(document, { lineWidth: 0 });
}

export function parseSquad(text: string, language?: string): { squad: Squad | null; problems: string[] } {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    return { squad: null, problems: [italian(language) ? `il file non è YAML valido (${error instanceof Error ? error.message.split("\n")[0] : "illeggibile"})` : `the file is not valid YAML (${error instanceof Error ? error.message.split("\n")[0] : "unreadable"})`] };
  }
  return normalizeSquad(raw, language);
}

export function serializeSquadDefaults(defaults: Partial<Record<SquadFamily, string>>): string {
  const kept = Object.fromEntries(SQUAD_FAMILIES.flatMap((family) => (defaults[family] ? [[family, defaults[family]]] : [])));
  return stringify({ version: SQUAD_FORMAT_VERSION, defaults: kept }, { lineWidth: 0 });
}

export function parseSquadDefaults(text: string, language?: string): { defaults: SquadDefaults | null; problem?: string } {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch {
    return { defaults: null, problem: italian(language) ? "il file non è YAML valido" : "the file is not valid YAML" };
  }
  if (!isObject(raw) || raw.version !== SQUAD_FORMAT_VERSION) return { defaults: null, problem: italian(language) ? "il file dei predefiniti non ha la versione 1" : "the defaults file has no version 1" };
  const defaults = isObject(raw.defaults) ? raw.defaults : {};
  return { defaults: { version: 1, defaults: Object.fromEntries(SQUAD_FAMILIES.flatMap((family) => (typeof defaults[family] === "string" && defaults[family] ? [[family, defaults[family] as string]] : []))) } };
}

export interface LoadedSquads {
  /** The built-ins first (in the language), then the book's, in file order. */
  squads: Squad[];
  /** The default squad id of each family: the book's choice when it names a squad that exists for the family, else the built-in Complete. */
  defaults: Record<SquadFamily, string>;
  problems: SquadFileProblem[];
  /** The hash of each squad file read (by squad id), to be given back as `expectedHash` when the squad is written. */
  hashes: Record<string, string>;
  /** The hash of `_defaults.yml`, or null when there is none. */
  defaultsHash: string | null;
}

export async function loadSquads(store: BookStore, options: { language: string }): Promise<LoadedSquads> {
  const it = italian(options.language);
  const builtins = builtinSquads(options.language);
  const entries = (await store.list()).filter((entry) => entry.path.startsWith(`${SQUADS_DIRECTORY}/`) && entry.path.endsWith(".yml")).sort((a, b) => a.path.localeCompare(b.path));
  const problems: SquadFileProblem[] = [];
  const hashes: Record<string, string> = {};
  const authors: Squad[] = [];
  const seen = new Set(builtins.map((squad) => squad.id));
  let defaultsFile: { defaults: SquadDefaults | null; problem?: string } | null = null;
  let defaultsHash: string | null = null;
  for (const entry of entries) {
    const file = await store.read(entry.path);
    if (!file) continue;
    if (entry.path === SQUAD_DEFAULTS_FILE) {
      defaultsHash = file.hash;
      defaultsFile = parseSquadDefaults(file.content, options.language);
      if (defaultsFile.problem) problems.push({ path: entry.path, code: "unreadable", message: it ? `${entry.path}: ${defaultsFile.problem}; non viene usato né riscritto` : `${entry.path}: ${defaultsFile.problem}; it is not used and not written over` });
      continue;
    }
    const read = parseSquad(file.content, options.language);
    if (!read.squad) {
      const newer = read.problems.some((problem) => problem.includes("newer version") || problem.includes("più recente"));
      problems.push({ path: entry.path, code: newer ? "newer_version" : "unreadable", message: it ? `${entry.path}: ${read.problems.join("; ")}; la squadra non viene offerta e il file non viene riscritto` : `${entry.path}: ${read.problems.join("; ")}; the editorial squad is not offered and the file is not written over` });
      continue;
    }
    const squad = read.squad;
    if (isBuiltinSquadId(squad.id)) {
      problems.push({ path: entry.path, code: "id_reserved", message: it ? `${entry.path}: l'id ${squad.id} appartiene a una squadra predefinita; duplica quella predefinita con un nuovo id` : `${entry.path}: the id ${squad.id} belongs to a built-in editorial squad; duplicate the built-in under a new id instead` });
      continue;
    }
    if (seen.has(squad.id)) {
      problems.push({ path: entry.path, code: "duplicate_id", message: it ? `${entry.path}: un altro file contiene già la squadra ${squad.id}` : `${entry.path}: another file already holds the editorial squad ${squad.id}` });
      continue;
    }
    seen.add(squad.id);
    hashes[squad.id] = file.hash;
    authors.push(squad);
  }
  const squads = [...builtins, ...authors];
  const defaults = {} as Record<SquadFamily, string>;
  for (const family of SQUAD_FAMILIES) {
    const named = defaultsFile?.defaults?.defaults[family];
    const found = named ? squads.find((squad) => squad.id === named) : undefined;
    if (named && !found) problems.push({ path: SQUAD_DEFAULTS_FILE, code: "default_missing", message: it ? `la squadra predefinita per ${FAMILY_IT[family]} (${named}) non esiste: al suo posto c'è la Completa` : `the default editorial squad of ${family} (${named}) does not exist: the built-in Complete stands in` });
    else if (found && found.family !== family) problems.push({ path: SQUAD_DEFAULTS_FILE, code: "default_wrong_family", message: it ? `la squadra predefinita per ${FAMILY_IT[family]} (${named}) è per ${FAMILY_IT[found.family]}: al suo posto c'è la Completa` : `the default editorial squad of ${family} (${named}) is for ${found.family}: the built-in Complete stands in` });
    defaults[family] = found && found.family === family ? found.id : defaultSquadId(family);
  }
  return { squads, defaults, problems, hashes, defaultsHash };
}

/** The change that writes a squad (one file). A built-in is never written to the book. `expectedHash`: the hash read with it, `null` for a new squad. */
export function squadChanges(squad: Squad, options: { now: Date; expectedHash: string | null }): BookFileChange[] {
  if (squad.builtin || isBuiltinSquadId(squad.id)) throw new Error("a built-in editorial squad is never written to the book: duplicate it first");
  if (!SQUAD_ID.test(squad.id)) throw new Error(`«${squad.id}» is not a valid editorial squad id`);
  const written: Squad = { ...squad, updated: options.now.toISOString() };
  delete written.builtin;
  return [{ path: squadPath(squad.id), content: serializeSquad(written), expectedHash: options.expectedHash }];
}

export function squadDeleteChanges(id: string, options: { expectedHash?: string | null } = {}): BookFileChange[] {
  if (isBuiltinSquadId(id)) throw new Error("a built-in editorial squad cannot be deleted");
  if (!SQUAD_ID.test(id)) throw new Error(`«${id}» is not a valid editorial squad id`);
  return [{ path: squadPath(id), content: null, ...(options.expectedHash !== undefined ? { expectedHash: options.expectedHash } : {}) }];
}

export function squadDefaultsChanges(defaults: Partial<Record<SquadFamily, string>>, options: { expectedHash: string | null }): BookFileChange[] {
  return [{ path: SQUAD_DEFAULTS_FILE, content: serializeSquadDefaults(defaults), expectedHash: options.expectedHash }];
}

/** A copy of a squad for the author to change: a new id and name, never a built-in. */
export function duplicateSquad(squad: Squad, input: { id: string; name: string }): Squad {
  const copy = structuredClone(squad);
  delete copy.builtin;
  delete copy.updated;
  return { ...copy, id: input.id, name: input.name };
}
