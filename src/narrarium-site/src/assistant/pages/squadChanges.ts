import { SQUAD_FAMILIES, defaultSquadId, duplicateSquad, isBuiltinSquadId, newSquadId, parseSquad, serializeSquad, squadChanges, squadErrors, validateSquad, type Squad, type SquadFamily, type SquadLineup, type SquadRoster } from "narrarium-engine";
import { matchKey } from "@/lib/matchText";
import type { PageChangeRow } from "@/assistant/store";

/**
 * A batch of changes to the squads of a book, as one proposal: squads created (from scratch or from another), duplicated, edited, made the default of a family, and
 * deleted. Pure: it works on the squads and the roster it is given and returns the files to write, with the review of every squad it touches. A squad that is
 * written is first serialized and read back (`serializeSquad`, `parseSquad`) and checked by `validateSquad` against the roster: a squad with an error is never in a
 * proposal, whatever was asked (the rest of the batch is). The built-in squads are never written or deleted: they are duplicated.
 */

export interface LineupSet {
  brainstormer?: string | null;
  ghostwriter?: string | null;
  provocateurs?: readonly string[];
  guardians?: readonly string[];
  guardianDialogue?: boolean;
  readers?: { mode: "auto"; count: number } | { mode: "chosen"; personas: readonly string[] };
  auditors?: readonly string[];
  autoAuditors?: number;
  researcher?: boolean;
  round?: { count?: number; mode?: "up-to" | "exact"; readerRounds?: number; target?: { director?: number; readers?: { average: number; minVotes: number } | null } };
  decider?: "director" | "author";
  onShortfall?: "stop" | "accept-best";
  objective?: string | null;
}

export interface SquadSet {
  name?: string;
  description?: string;
  create?: LineupSet;
  validate?: LineupSet;
}

export interface SquadBatch {
  create?: ReadonlyArray<{ name: string; family: SquadFamily; from?: string; description?: string; set?: SquadSet }>;
  duplicate?: ReadonlyArray<{ squad: string; name?: string }>;
  update?: ReadonlyArray<{ squad: string; set: SquadSet }>;
  setDefault?: ReadonlyArray<{ family: SquadFamily; squad: string }>;
  remove?: readonly string[];
}

export interface SquadPlanInput {
  squads: readonly Squad[];
  /** The default of each family as it is now (`loadSquads().defaults`). */
  defaults: Readonly<Record<SquadFamily, string>>;
  roster: SquadRoster;
  /** The squad open on the page: «this squad». */
  selectedId?: string | null;
  /** The language the author reads the proposal in. */
  italian: boolean;
  /** The language of the squad's problems (the interface's), as the page says them. */
  language: string;
  /** For tests. */
  newId?: () => string;
  now?: Date;
}

export interface SquadPlan {
  /** The squads to write (a new one, or an edited one), validated, in the order of the review. */
  write: Squad[];
  /** The squads to delete: the author's own, that exist in the book. */
  remove: Squad[];
  /** The defaults file to write, or `null` when no default changes: the whole map as it will be. */
  defaults: Record<SquadFamily, string> | null;
  rows: PageChangeRow[];
  /** What was not done, and why (the rest of the batch is). */
  problems: string[];
  /** Warnings of a squad that is proposed (a voice that is off in the book…). */
  warnings: string[];
}

const FAMILY_LABEL: Record<SquadFamily, { en: string; it: string }> = { design: { en: "Design", it: "Progetto" }, scripting: { en: "Scripting", it: "Script" }, writing: { en: "Writing", it: "Scrittura" } };
export const familyLabel = (family: SquadFamily, italian: boolean) => FAMILY_LABEL[family][italian ? "it" : "en"];

const FIELD_LABEL: Record<string, { en: string; it: string }> = {
  name: { en: "name", it: "nome" },
  description: { en: "description", it: "descrizione" },
  brainstormer: { en: "Brainstormer", it: "Brainstormer" },
  ghostwriter: { en: "Ghostwriter", it: "Ghostwriter" },
  provocateurs: { en: "Provocateurs", it: "Provocatori" },
  guardians: { en: "Guardians", it: "Guardiani" },
  guardianDialogue: { en: "Guardian dialogue", it: "dialogo dei Guardiani" },
  readers: { en: "readers", it: "lettori" },
  auditors: { en: "auditors", it: "revisori" },
  autoAuditors: { en: "automatic auditors", it: "revisori automatici" },
  researcher: { en: "researcher", it: "ricercatore" },
  round: { en: "rounds", it: "giri" },
  decider: { en: "who decides", it: "chi decide" },
  onShortfall: { en: "if the target is missed", it: "se l'obiettivo manca" },
  objective: { en: "objective", it: "obiettivo" },
};
const labelOf = (key: string, italian: boolean) => FIELD_LABEL[key]?.[italian ? "it" : "en"] ?? key;

const PREFIX = /^(?:brainstormer|provocateur|guardian|auditor|director|researcher|reader):/;
const bare = (id: string) => matchKey(id.replace(PREFIX, ""));

interface Voice { id: string; name: string }

/** One voice of the roster, by id, slug or name: its id, or why there is none. */
function pick(list: readonly Voice[], ref: string, what: string): { id: string } | { error: string } {
  const key = matchKey(ref);
  const exact = list.filter((entry) => entry.id === ref || bare(entry.id) === key || matchKey(entry.name) === key);
  if (exact.length === 1) return { id: exact[0].id };
  const loose = exact.length ? exact : list.filter((entry) => matchKey(entry.name).includes(key) && key.length >= 3);
  if (loose.length === 1) return { id: loose[0].id };
  return { error: loose.length ? `«${ref}» could mean several ${what} (${loose.map((entry) => entry.name).join(", ")})` : `the book has no ${what} called «${ref}»` };
}

function applyLineup(lineup: SquadLineup, set: LineupSet, roster: SquadRoster, kind: "create" | "validate", errors: string[]): { lineup: SquadLineup; fields: string[] } {
  const next = structuredClone(lineup);
  const fields: string[] = [];
  const ids = (refs: readonly string[], list: readonly Voice[], what: string): string[] | null => {
    const out: string[] = [];
    for (const ref of refs) {
      const found = pick(list, ref, what);
      if ("error" in found) { errors.push(`${kind}: ${found.error}`); return null; }
      if (!out.includes(found.id)) out.push(found.id);
    }
    return out;
  };
  if (set.brainstormer !== undefined) {
    if (set.brainstormer === null || set.brainstormer === "") next.brainstormer = null;
    else {
      const found = pick(roster.brainstormers, set.brainstormer, "Brainstormer");
      if ("error" in found) errors.push(`${kind}: ${found.error}`); else next.brainstormer = found.id;
    }
    fields.push("brainstormer");
  }
  if (set.ghostwriter !== undefined) {
    if (set.ghostwriter === null || set.ghostwriter === "") next.ghostwriter = null;
    else {
      const found = pick(roster.ghostwriters.map((entry) => ({ id: entry.slug, name: entry.name })), set.ghostwriter, "Ghostwriter");
      if ("error" in found) errors.push(`${kind}: ${found.error}`); else next.ghostwriter = found.id;
    }
    fields.push("ghostwriter");
  }
  if (set.provocateurs) { const list = ids(set.provocateurs, roster.provocateurs, "Provocateur"); if (list) next.provocateurs = list; fields.push("provocateurs"); }
  if (set.guardians) { const list = ids(set.guardians, roster.guardians, "Guardian"); if (list) next.guardians = list; fields.push("guardians"); }
  if (set.auditors) { const list = ids(set.auditors, roster.auditors, "auditor"); if (list) next.auditors = list; fields.push("auditors"); }
  if (set.guardianDialogue !== undefined) { next.guardianDialogue = set.guardianDialogue; fields.push("guardianDialogue"); }
  if (set.autoAuditors !== undefined) { if (set.autoAuditors > 0) next.autoAuditors = set.autoAuditors; else delete next.autoAuditors; fields.push("autoAuditors"); }
  if (set.researcher !== undefined) { next.researcher = set.researcher; fields.push("researcher"); }
  if (set.readers) {
    if (set.readers.mode === "auto") next.readers = { mode: "auto", count: set.readers.count };
    else {
      const personas = ids(set.readers.personas, roster.readers.map((entry) => ({ id: entry.slug, name: entry.name })), "reader");
      if (personas) next.readers = { mode: "chosen", personas };
    }
    fields.push("readers");
  }
  if (set.round) {
    const { round } = next;
    const countChanged = set.round.count !== undefined;
    if (countChanged) round.count = set.round.count!;
    if (set.round.mode) round.mode = set.round.mode;
    if (set.round.readerRounds !== undefined) round.readerRounds = set.round.readerRounds;
    else if (countChanged && round.readerRounds > round.count) round.readerRounds = round.count;
    if (set.round.target?.director !== undefined) round.target.director = set.round.target.director;
    if (set.round.target && "readers" in set.round.target) {
      if (set.round.target.readers) round.target.readers = { average: set.round.target.readers.average, minVotes: set.round.target.readers.minVotes };
      else delete round.target.readers;
    }
    fields.push("round");
  }
  if (set.decider !== undefined) { next.decider = set.decider; fields.push("decider"); }
  if (set.onShortfall !== undefined) { next.onShortfall = set.onShortfall; fields.push("onShortfall"); }
  if (set.objective !== undefined) {
    if (set.objective && set.objective.trim()) next.objective = set.objective; else delete next.objective;
    fields.push("objective");
  }
  return { lineup: next, fields };
}

function applySet(squad: Squad, set: SquadSet, roster: SquadRoster, errors: string[]): { squad: Squad; fields: string[] } {
  const next = structuredClone(squad);
  const fields: string[] = [];
  if (set.name !== undefined) { next.name = set.name.trim(); fields.push("name"); }
  if (set.description !== undefined) { next.description = set.description.trim(); fields.push("description"); }
  for (const kind of ["create", "validate"] as const) {
    const part = set[kind];
    if (!part) continue;
    const done = applyLineup(next[kind], part, roster, kind, errors);
    next[kind] = done.lineup;
    for (const field of done.fields) if (!fields.includes(field)) fields.push(field);
  }
  return { squad: next, fields };
}

/** The text a squad is compared by: what its file would say, without the time it is written. */
function fingerprint(squad: Squad): string {
  const { updated: _updated, builtin: _builtin, ...rest } = squad;
  return serializeSquad(rest as Squad);
}

interface Work { squad: Squad; state: "new" | "edited" | "same"; before: Squad | null; fields: string[]; basedOn?: string; duplicated?: boolean }

/** A squad by id or name; «this squad» is the one open on the page. */
export function findSquad(squads: readonly Squad[], ref: string, selectedId?: string | null): { squad: Squad } | { error: string } {
  const key = matchKey(ref);
  if (selectedId && ["this", "this squad", "selected", "@selected", "questa", "questa squadra", "selezionata"].includes(key)) {
    const open = squads.find((entry) => entry.id === selectedId);
    if (open) return { squad: open };
  }
  const exact = squads.filter((entry) => entry.id === ref || matchKey(entry.name) === key);
  if (exact.length === 1) return { squad: exact[0] };
  if (exact.length > 1) return { error: `«${ref}» names several squads (${exact.map((entry) => `${entry.name} · ${entry.id}`).join("; ")}): use the id` };
  const loose = key.length >= 3 ? squads.filter((entry) => matchKey(entry.name).includes(key)) : [];
  if (loose.length === 1) return { squad: loose[0] };
  return { error: loose.length ? `«${ref}» could mean several squads (${loose.map((entry) => `${entry.name} · ${entry.id}`).join("; ")}): use the id` : `no squad is called «${ref}»` };
}

const KEPT = { en: "built in: duplicate it, then change the copy", it: "predefinita: duplicala e modifica la copia" };

export function planSquadChanges(input: SquadPlanInput, batch: SquadBatch): SquadPlan {
  const it = input.italian;
  const problems: string[] = [];
  const warnings: string[] = [];
  const rows: PageChangeRow[] = [];
  const makeId = input.newId ?? (() => newSquadId());
  const existing = new Map(input.squads.map((squad) => [squad.id, squad]));
  const work = new Map<string, Work>();
  const removed: Squad[] = [];
  const all = () => [...input.squads.filter((squad) => !removed.some((gone) => gone.id === squad.id)).map((squad) => work.get(squad.id)?.squad ?? squad), ...[...work.values()].filter((entry) => entry.state === "new").map((entry) => entry.squad)];
  const freshId = () => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const id = makeId();
      if (!existing.has(id) && !work.has(id) && !isBuiltinSquadId(id)) return id;
    }
    throw new Error("could not find a free id for a new squad");
  };
  const skip = (message: string) => problems.push(message);
  // A reference may name a squad as it was before this batch renamed it («rename A to B and make A the default»): the current names first, then the ones the book had.
  const resolve = (ref: string): { squad: Squad } | { error: string } => {
    const current = findSquad(all(), ref, input.selectedId);
    if (!("error" in current)) return current;
    const original = findSquad(input.squads, ref, input.selectedId);
    if ("error" in original) return current;
    const now = all().find((squad) => squad.id === original.squad.id);
    return now ? { squad: now } : current;
  };

  // Created from scratch or from another squad of the same family.
  for (const entry of batch.create ?? []) {
    const label = `«${entry.name}»`;
    const fallback = all().find((squad) => squad.id === input.defaults[entry.family]) ?? all().find((squad) => squad.id === defaultSquadId(entry.family));
    const found = entry.from ? findSquad(all(), entry.from, input.selectedId) : fallback ? { squad: fallback } : { error: "there is no squad to start from" };
    if ("error" in found) { skip(`${label}: ${found.error}.`); continue; }
    const source = found;
    if (source.squad.family !== entry.family) { skip(`${label}: it is made from «${source.squad.name}», which is a ${familyLabel(source.squad.family, false)} squad, not ${familyLabel(entry.family, false)}.`); continue; }
    const errors: string[] = [];
    const copy = duplicateSquad(source.squad, { id: freshId(), name: entry.name.trim() });
    copy.description = entry.description?.trim() ?? "";
    const done = applySet(copy, entry.set ?? {}, input.roster, errors);
    if (errors.length) { skip(`${label}: ${errors.join("; ")}.`); continue; }
    work.set(done.squad.id, { squad: done.squad, state: "new", before: null, fields: done.fields, basedOn: source.squad.name });
  }

  for (const entry of batch.duplicate ?? []) {
    const found = findSquad(all(), entry.squad, input.selectedId);
    if ("error" in found) { skip(`${found.error}.`); continue; }
    const name = entry.name?.trim() || (it ? `${found.squad.name} (copia)` : `${found.squad.name} (copy)`);
    const copy = duplicateSquad(found.squad, { id: freshId(), name });
    work.set(copy.id, { squad: copy, state: "new", before: null, fields: [], basedOn: found.squad.name, duplicated: true });
  }

  for (const entry of batch.update ?? []) {
    const found = resolve(entry.squad);
    if ("error" in found) { skip(`${found.error}.`); continue; }
    const { squad } = found;
    if (squad.builtin || isBuiltinSquadId(squad.id)) {
      skip(`«${squad.name}» is built in and cannot be changed: duplicate it and change the copy.`);
      if (!rows.some((row) => row.id === squad.id)) rows.push({ id: squad.id, name: squad.name, kind: familyLabel(squad.family, it), builtin: true, change: "unchanged", to: KEPT[it ? "it" : "en"] });
      continue;
    }
    const errors: string[] = [];
    const done = applySet(squad, entry.set, input.roster, errors);
    if (errors.length) { skip(`«${squad.name}»: ${errors.join("; ")}.`); continue; }
    const pending = work.get(squad.id);
    if (pending?.state === "new") work.set(squad.id, { ...pending, squad: done.squad, fields: [...new Set([...pending.fields, ...done.fields])] });
    else work.set(squad.id, { squad: done.squad, state: "edited", before: pending?.before ?? squad, fields: [...new Set([...(pending?.fields ?? []), ...done.fields])] });
  }

  // The defaults, as the page keeps them: one squad of the family each.
  const defaults = { ...input.defaults };
  const defaultRows: PageChangeRow[] = [];
  for (const entry of batch.setDefault ?? []) {
    const found = resolve(entry.squad);
    if ("error" in found) { skip(`${found.error}.`); continue; }
    if (found.squad.family !== entry.family) { skip(`«${found.squad.name}» is a ${familyLabel(found.squad.family, false)} squad and cannot be the default of ${familyLabel(entry.family, false)}.`); continue; }
    defaults[entry.family] = found.squad.id;
  }

  for (const reference of batch.remove ?? []) {
    const found = resolve(reference);
    if ("error" in found) { skip(`${found.error}.`); continue; }
    const { squad } = found;
    if (squad.builtin || isBuiltinSquadId(squad.id)) {
      skip(`«${squad.name}» is built in and cannot be deleted.`);
      if (!rows.some((row) => row.id === squad.id)) rows.push({ id: squad.id, name: squad.name, kind: familyLabel(squad.family, it), builtin: true, change: "unchanged", to: KEPT[it ? "it" : "en"] });
      continue;
    }
    const pending = work.get(squad.id);
    if (pending?.state === "new") { work.delete(squad.id); continue; }
    work.delete(squad.id);
    removed.push(existing.get(squad.id) ?? squad);
  }

  // A deleted squad that was the default of its family leaves the default to the built-in Complete, as the page does.
  for (const gone of removed) if (defaults[gone.family] === gone.id) defaults[gone.family] = defaultSquadId(gone.family);
  for (const family of SQUAD_FAMILIES) if (!all().some((squad) => squad.id === defaults[family])) defaults[family] = defaultSquadId(family);

  // What is written is what the engine reads back, and it has no error.
  const write: Squad[] = [];
  const validation = { ...input.roster, language: input.language };
  for (const entry of work.values()) {
    if (entry.state === "same") continue;
    const text = squadChanges(entry.squad, { now: input.now ?? new Date(), expectedHash: null })[0].content ?? "";
    const read = parseSquad(text, input.language);
    if (!read.squad) { skip(`«${entry.squad.name}»: ${read.problems.join("; ")}.`); continue; }
    const problemsOfSquad = validateSquad(read.squad, validation);
    const errors = squadErrors(problemsOfSquad);
    if (errors.length) { skip(`«${entry.squad.name || "?"}» is not valid, so it is not proposed: ${errors.map((problem) => problem.message).join("; ")}.`); continue; }
    for (const problem of problemsOfSquad.filter((one) => one.severity === "warning")) warnings.push(`«${read.squad.name}»: ${problem.message}.`);
    if (entry.state === "edited" && entry.before && fingerprint(read.squad) === fingerprint(entry.before)) continue;
    write.push(entry.state === "new" ? { ...read.squad, id: entry.squad.id } : read.squad);
    const fields = entry.fields.map((field) => labelOf(field, it));
    rows.push(entry.state === "new"
      ? { id: entry.squad.id, name: read.squad.name, kind: familyLabel(read.squad.family, it), change: "created", to: entry.basedOn ? (it ? `a partire da «${entry.basedOn}»` : `from «${entry.basedOn}»`) : "", ...(fields.length ? { fields } : {}) }
      : { id: entry.squad.id, name: read.squad.name, kind: familyLabel(read.squad.family, it), change: "edited", fields });
  }
  for (const gone of removed) rows.push({ id: gone.id, name: gone.name, kind: familyLabel(gone.family, it), change: "removed", after: null });

  const changedFamilies = SQUAD_FAMILIES.filter((family) => defaults[family] !== input.defaults[family]);
  const nameOf = (id: string) => all().find((squad) => squad.id === id)?.name ?? input.squads.find((squad) => squad.id === id)?.name ?? id;
  for (const family of changedFamilies) {
    defaultRows.push({ id: `default:${family}`, name: it ? `Squadra predefinita · ${familyLabel(family, true)}` : `Default squad · ${familyLabel(family, false)}`, change: "edited", from: nameOf(input.defaults[family]), to: nameOf(defaults[family]) });
  }
  // A default that points at a squad that was dropped as invalid must not be written.
  const unwritten = new Set([...work.values()].filter((entry) => entry.state === "new" && !write.some((squad) => squad.id === entry.squad.id)).map((entry) => entry.squad.id));
  const defaultsOk = changedFamilies.every((family) => !unwritten.has(defaults[family]));
  if (!defaultsOk) skip("A default was not changed: the squad it points to is not proposed.");
  rows.push(...(defaultsOk ? defaultRows : []));
  return { write, remove: removed, defaults: defaultsOk && changedFamilies.length ? defaults : null, rows, problems, warnings };
}
