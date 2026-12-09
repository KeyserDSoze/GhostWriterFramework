import { PILOT_STAGES, resolveSquadLineup, splitStage, type Squad, type SquadFamily, type SquadRoster } from "narrarium-engine";

/** The members of the team as the Team page lists them (the ids of the menu model). */
export type TeamMemberId = "director" | "brainstormer" | "ghostwriters" | "researchers" | "provocateurs" | "guardians" | "auditors" | "evaluation-style" | "simulated-readers";

/** A line of «Active on this book»: the key under `teamHub.active` and its values (a `count` picks the plural), so that the page says it in its language. */
export interface TeamActiveLine {
  key: string;
  values: Record<string, string | number>;
}

export type TeamActive = Record<TeamMemberId, TeamActiveLine>;

const FAMILY_PREFIX = /^(?:brainstormer|provocateur|guardian|auditor|director|researcher):/;
const sameId = (left: string, right: string) => left === right || left.replace(FAMILY_PREFIX, "") === right.replace(FAMILY_PREFIX, "");
/** The most names the readers' line lists before it says «…». */
const NAMED_READERS = 3;

/** The members of the roster that a lineup of the default squads of the book fields: the ids, resolved as a run would. */
function fielded(roster: SquadRoster, squads: readonly Squad[], defaults: Partial<Record<SquadFamily, string>>) {
  const used = { provocateurs: new Set<string>(), guardians: new Set<string>(), auditors: new Set<string>() };
  for (const stage of PILOT_STAGES) {
    const { family } = splitStage(stage);
    const squad = squads.find((entry) => entry.id === defaults[family] && entry.family === family);
    if (!squad) continue;
    const resolved = resolveSquadLineup(squad, stage, roster).lineup;
    for (const id of resolved.provocateurs) used.provocateurs.add(id.replace(FAMILY_PREFIX, ""));
    for (const id of resolved.guardians) used.guardians.add(id.replace(FAMILY_PREFIX, ""));
    for (const id of resolved.auditors) used.auditors.add(id.replace(FAMILY_PREFIX, ""));
  }
  return used;
}

/**
 * «Active on this book»: for each member of the team, one line that says who is on and how the default squads field them. Pure over the roster of the book and its squads (the defaults of each family),
 * so the Team page, the Copilot and the tests say the same.
 */
export function teamActive(input: { roster: SquadRoster; squads: readonly Squad[]; defaults: Partial<Record<SquadFamily, string>> }): TeamActive {
  const { roster, squads, defaults } = input;
  const used = fielded(roster, squads, defaults);
  const on = <T extends { id: string; enabled: boolean }>(list: readonly T[]) => list.filter((entry) => entry.enabled);
  const provocateurs = on(roster.provocateurs);
  const guardians = on(roster.guardians);
  const auditors = on(roster.auditors);
  const inSquads = (list: readonly { id: string }[], ids: Set<string>) => list.filter((entry) => [...ids].some((id) => sameId(id, entry.id))).length;
  const withSquads = (key: string, list: readonly { id: string }[], ids: Set<string>): TeamActiveLine => ({ key: list.length ? key : `${key}None`, values: { count: list.length, used: inSquads(list, ids) } });

  const director = roster.director;
  const bookWriter = roster.ghostwriters.find((writer) => writer.selected === "book");
  const others = roster.ghostwriters.length - (bookWriter ? 1 : 0);
  const readers = on(roster.readers.map((reader) => ({ ...reader, id: reader.slug })));
  const brainstormer = roster.brainstormers[0];
  const researchers = on(roster.researchers);

  return {
    director: director?.approvalScore !== undefined ? { key: "director", values: { name: director.name, score: director.approvalScore } } : { key: "directorNoScore", values: { name: director?.name ?? "" } },
    brainstormer: brainstormer ? { key: "brainstormer", values: { name: brainstormer.name } } : { key: "brainstormerNone", values: {} },
    ghostwriters: bookWriter
      ? others > 0 ? { key: "ghostwriters", values: { name: bookWriter.name, count: others } } : { key: "ghostwritersAlone", values: { name: bookWriter.name } }
      : roster.ghostwriters.length ? { key: "ghostwritersNoBook", values: { count: roster.ghostwriters.length } } : { key: "ghostwritersNone", values: {} },
    researchers: researchers.length ? { key: "researchers", values: { count: researchers.length } } : { key: "researchersNone", values: {} },
    provocateurs: withSquads("provocateurs", provocateurs, used.provocateurs),
    guardians: withSquads("guardians", guardians, used.guardians),
    auditors: withSquads("auditors", auditors, used.auditors),
    "evaluation-style": { key: "evaluationStyle", values: {} },
    "simulated-readers": readers.length
      ? { key: "readers", values: { count: readers.length, names: readers.slice(0, NAMED_READERS).map((reader) => reader.name).join(", "), more: readers.length > NAMED_READERS ? "…" : "" } }
      : { key: "readersNone", values: {} },
  };
}
