import { resolveEditorialConfig } from "../editorial/config.js";
import { isBuiltinSquadId } from "./builtins.js";
import { SQUAD_FAMILY_PRESETS, lineupToEditorialRequest, placeholderEditorialScope, resolveSquadLineup } from "./resolve.js";
import { isSquadFamily, stageOf, STAGE_KINDS } from "./stages.js";
import { SQUAD_DESCRIPTION_MAX, SQUAD_MAX_AUDITORS, SQUAD_MAX_GUARDIANS, SQUAD_MAX_PROVOCATEURS, SQUAD_MAX_READERS, SQUAD_MAX_ROUNDS, SQUAD_NAME_MAX, type Squad, type SquadLineup, type SquadProblem, type SquadRoster } from "./types.js";

const SQUAD_ID = /^(?:sq-[0-9a-f]{8}|[A-Za-z0-9][A-Za-z0-9-]{0,63})$/;
const NOW = "2026-01-01T00:00:00.000Z";

const toTenth = (value: number) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-6;
const whole = (value: unknown, min: number, max: number) => typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
const FAMILY_PREFIX = /^(?:brainstormer|provocateur|guardian|auditor|director|researcher):/;
const same = (left: string, right: string) => left === right || left.replace(FAMILY_PREFIX, "") === right.replace(FAMILY_PREFIX, "");

const isItalian = (language: string | undefined) => (language ?? "").toLowerCase().startsWith("it");

function scoreProblem(problems: SquadProblem[], path: string, value: unknown, label: string, it: boolean) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > 10) problems.push({ path, code: "score_range", severity: "error", message: it ? `${label} deve essere un numero da 1 a 10` : `${label} must be a number from 1 to 10` });
  else if (!toTenth(value)) problems.push({ path, code: "score_precision", severity: "error", message: it ? `${label} si dà al decimo (per esempio 9 o 9,5)` : `${label} is given to a tenth (for example 9 or 9.5)` });
}

function checkLineup(kind: "create" | "validate", lineup: SquadLineup, roster: SquadRoster, problems: SquadProblem[]) {
  const it = isItalian(roster.language);
  const at = (path: string) => `${kind}.${path}`;
  const add = (path: string, code: string, message: string, severity: SquadProblem["severity"] = "error") => problems.push({ path: at(path), code, message, severity });

  const readerCount = lineup.readers.mode === "auto" ? lineup.readers.count : lineup.readers.personas.length;
  if (lineup.readers.mode === "auto" && !whole(lineup.readers.count, 0, SQUAD_MAX_READERS)) add("readers", "readers_count", it ? `i lettori sono da 0 a ${SQUAD_MAX_READERS}` : `the number of readers is from 0 to ${SQUAD_MAX_READERS}`);
  if (lineup.readers.mode === "chosen" && lineup.readers.personas.length > SQUAD_MAX_READERS) add("readers", "readers_count", it ? `al massimo ${SQUAD_MAX_READERS} lettori` : `at most ${SQUAD_MAX_READERS} readers`);
  if (lineup.provocateurs.length > SQUAD_MAX_PROVOCATEURS) add("provocateurs", "too_many", it ? `al massimo ${SQUAD_MAX_PROVOCATEURS} Provocatori` : `at most ${SQUAD_MAX_PROVOCATEURS} Provocateurs`);
  if (lineup.guardians.length > SQUAD_MAX_GUARDIANS) add("guardians", "too_many", it ? `al massimo ${SQUAD_MAX_GUARDIANS} Guardiani` : `at most ${SQUAD_MAX_GUARDIANS} Guardians`);
  if (lineup.auditors.length + Math.max(0, lineup.autoAuditors ?? 0) > SQUAD_MAX_AUDITORS) add("auditors", "too_many", it ? `al massimo ${SQUAD_MAX_AUDITORS} revisori` : `at most ${SQUAD_MAX_AUDITORS} auditors`);

  if (!whole(lineup.round.count, 1, SQUAD_MAX_ROUNDS)) add("round.count", "rounds_range", it ? `i giri sono da 1 a ${SQUAD_MAX_ROUNDS}` : `the rounds are from 1 to ${SQUAD_MAX_ROUNDS}`);
  if (lineup.round.mode !== "up-to" && lineup.round.mode !== "exact") add("round.mode", "rounds_mode", it ? "i giri sono «fino a» o «esattamente»" : "the rounds are «up to» or «exactly»");
  if (!whole(lineup.round.readerRounds, 0, SQUAD_MAX_ROUNDS)) add("round.readerRounds", "reader_rounds_range", it ? `i giri in cui votano i lettori sono da 0 a ${SQUAD_MAX_ROUNDS}` : `the rounds in which the readers vote are from 0 to ${SQUAD_MAX_ROUNDS}`);
  const target = lineup.round.target;
  scoreProblem(problems, at("round.target.director"), target.director, it ? "Il voto del Direttore" : "The Director's score", it);
  if (target.readers) {
    scoreProblem(problems, at("round.target.readers.average"), target.readers.average, it ? "La media dei lettori" : "The readers' average", it);
    if (!whole(target.readers.minVotes, 1, SQUAD_MAX_READERS)) add("round.target.readers.minVotes", "min_votes", it ? "il minimo di voti è un numero intero da 1" : "the minimum of votes is a whole number from 1");
    else if (target.readers.minVotes > readerCount && readerCount > 0) add("round.target.readers.minVotes", "min_votes", it ? `l'obiettivo chiede almeno ${target.readers.minVotes} voti ma la squadra ha ${readerCount} ${readerCount === 1 ? "lettore" : "lettori"}` : `the target asks for at least ${target.readers.minVotes} votes but the editorial squad has ${readerCount} reader${readerCount === 1 ? "" : "s"}`);
    if (readerCount === 0) add("round.target.readers", "no-readers", it ? "C'è un obiettivo per i lettori ma nessun lettore vota: decide solo il voto del Direttore" : "A readers' target is set but no reader votes: only the Director's score decides", "warning");
  }
  for (const [name, score] of Object.entries(target.criteria ?? {})) scoreProblem(problems, at(`round.target.criteria.${name}`), score, it ? `L'obiettivo di ${name}` : `The target of ${name}`, it);

  if (kind === "validate") {
    if (lineup.decider !== undefined && lineup.decider !== "director" && lineup.decider !== "author") add("decider", "decider", it ? "la validazione la decide il Direttore o tu" : "the validation is decided by the Director or by you");
    if (readerCount === 0 && lineup.decider === "author") add("readers", "director-only", it ? "Senza lettori una validazione può deciderla solo il Direttore («Solo il Direttore»)" : "With no readers a validation can only be decided by the Director («Director only»)");
    if (lineup.onShortfall !== undefined && lineup.onShortfall !== "stop" && lineup.onShortfall !== "accept-best") add("onShortfall", "on_shortfall", it ? "se l'obiettivo non è raggiunto il pilota si ferma o il Direttore accetta la versione migliore" : "when the target is not reached the pilot stops or the Director accepts the best version");
  } else if (lineup.decider !== undefined || lineup.onShortfall !== undefined) add("decider", "create_decides", it ? "una formazione di creazione non decide mai: solo una validazione ha chi decide e una regola per l'obiettivo mancato" : "a create lineup never decides: only a validation has a decider and a rule for a shortfall");

  // The profiles that are not there: a warning, never an error (the resolution skips them and says so).
  const missing = (path: string, ids: readonly string[], list: ReadonlyArray<{ id?: string; slug?: string; enabled?: boolean; name: string }>, label: string) => {
    for (const id of ids) {
      const found = list.find((entry) => same(entry.id ?? entry.slug ?? "", id));
      if (!found) add(path, "missing", it ? `${label} «${id}» non è in questo libro: viene saltato` : `${label} «${id}» is not in this book: it is skipped`, "warning");
      else if (found.enabled === false) add(path, "disabled", it ? `${label} ${found.name} è spento in questo libro: viene saltato` : `${label} ${found.name} is switched off in this book: it is skipped`, "warning");
    }
  };
  if (lineup.brainstormer) missing("brainstormer", [lineup.brainstormer], roster.brainstormers, it ? "Il Brainstormer" : "The Brainstormer");
  if (lineup.ghostwriter) missing("ghostwriter", [lineup.ghostwriter], roster.ghostwriters.map((entry) => ({ slug: entry.slug, name: entry.name })), it ? "Il Ghostwriter" : "The Ghostwriter");
  missing("provocateurs", lineup.provocateurs, roster.provocateurs, it ? "Il Provocatore" : "The Provocateur");
  missing("guardians", lineup.guardians, roster.guardians, it ? "Il Guardiano" : "The Guardian");
  missing("auditors", lineup.auditors, roster.auditors, it ? "Il revisore" : "The auditor");
  if (lineup.readers.mode === "chosen") missing("readers", lineup.readers.personas, roster.readers, it ? "Il lettore" : "The reader");
}

/**
 * What is wrong with a squad, in words: the id, the name, the description, the family, each lineup's own rules (zero readers and zero auditors are allowed; a validation
 * with no readers is decided by the Director; `minVotes` within the readers), the profiles the book does not have or has switched off (warnings), and every problem the
 * engine finds when each lineup is resolved for each kind of work of its family (`resolveEditorialConfig`), said once. A squad without errors resolves, for every stage
 * and kind of work, to a request a run can start with.
 */
export function validateSquad(squad: Squad, roster: SquadRoster): SquadProblem[] {
  const problems: SquadProblem[] = [];
  const it = isItalian(roster.language);
  const add = (path: string, code: string, message: string) => problems.push({ path, code, message, severity: "error" });
  if (typeof squad.id !== "string" || !SQUAD_ID.test(squad.id)) add("id", "id", it ? "la squadra non ha un id valido" : "the editorial squad has no valid id");
  else if (isBuiltinSquadId(squad.id) && !squad.builtin) add("id", "id_reserved", it ? "questo id appartiene a una squadra predefinita" : "this id belongs to a built-in editorial squad");
  const name = typeof squad.name === "string" ? squad.name.trim() : "";
  if (!name) add("name", "name", it ? "la squadra ha bisogno di un nome" : "the editorial squad needs a name");
  if (name.length > SQUAD_NAME_MAX) add("name", "name_long", it ? `il nome supera i ${SQUAD_NAME_MAX} caratteri` : `the name is longer than ${SQUAD_NAME_MAX} characters`);
  if (typeof squad.description === "string" && squad.description.trim().length > SQUAD_DESCRIPTION_MAX) add("description", "description_long", it ? `la descrizione supera i ${SQUAD_DESCRIPTION_MAX} caratteri` : `the description is longer than ${SQUAD_DESCRIPTION_MAX} characters`);
  if (!isSquadFamily(squad.family)) {
    add("family", "family", it ? "la squadra è per il progetto, gli Script o la scrittura" : "the editorial squad is for design, scripting or writing");
    return problems;
  }
  for (const kind of STAGE_KINDS) checkLineup(kind, squad[kind], roster, problems);

  // Every problem the engine finds in the request each lineup resolves to, for each kind of work of the family.
  const seen = new Set<string>();
  for (const kind of STAGE_KINDS) {
    const stage = stageOf(squad.family, kind);
    let resolved;
    try {
      resolved = resolveSquadLineup(squad, stage, roster);
    } catch {
      continue;
    }
    for (const preset of SQUAD_FAMILY_PRESETS[squad.family][kind]) {
      const request = lineupToEditorialRequest(resolved, { preset, scope: placeholderEditorialScope(preset), language: roster.language });
      for (const message of resolveEditorialConfig({ request, runId: "run-squad00001", now: NOW, createdBy: "author" }).problems) {
        const key = `${kind}:${message}`;
        if (seen.has(key)) continue;
        seen.add(key);
        problems.push({ path: kind, code: "engine", severity: "error", message });
      }
    }
  }
  return problems;
}

/** The errors among the problems of a squad (the warnings do not stop it). */
export function squadErrors(problems: readonly SquadProblem[]): SquadProblem[] {
  return problems.filter((problem) => problem.severity === "error");
}
