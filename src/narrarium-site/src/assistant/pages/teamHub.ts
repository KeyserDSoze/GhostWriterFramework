import { z } from "zod";
import { loadSquadRoster } from "@/squads/roster";
import { toolData, type ScopedToolOutcome } from "@/assistant/scopedTools";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The Team page with the Copilot, read-only: who is in the team of the book (the director, the Brainstormer, the ghostwriters, the researchers, the Provocateurs, the
 * Guardians, the auditors and the simulated readers) and what each does. It proposes nothing: a change is made on the page of the member it is about, and the Copilot
 * says which (the Director, Ghostwriters, Provocateurs… pages each have their own tools there).
 */

/** The members of the team, the page that changes each and what it does, in the order the Team page tells them. */
export const TEAM_MEMBERS: ReadonlyArray<{ id: string; page: string; does: string }> = [
  { id: "squads", page: "Team › Squads", does: "groups the members into the lineup of a stage of design, scripting or writing; each family has a default squad" },
  { id: "director", page: "Director", does: "the author's stand-in: approves the plan, decides on the findings and scores every chapter" },
  { id: "brainstormer", page: "Brainstormer", does: "the co-author of a design run: its boldness and what it refuses" },
  { id: "ghostwriters", page: "Ghostwriters", does: "the voices that write the prose" },
  { id: "researchers", page: "Researchers", does: "look things up for the book, each in its own domain" },
  { id: "provocateurs", page: "Provocateurs", does: "challenge the work with ideas, objections and alternatives; never a score" },
  { id: "guardians", page: "Guardians", does: "defend what works and watch over the canon; never a score" },
  { id: "auditors", page: "Auditors", does: "check the text against one kind of problem each" },
  { id: "evaluation-style", page: "Evaluation style", does: "the criteria and method by which the book is evaluated" },
  { id: "simulated-readers", page: "Simulated readers", does: "read as the readers the book is for and tell how it works for them" },
];

const names = (list: ReadonlyArray<{ name: string; enabled?: boolean }>, limit = 8) => {
  const shown = list.slice(0, limit).map((entry) => `${entry.name}${entry.enabled === false ? " (off)" : ""}`).join(", ");
  return list.length > limit ? `${shown}, … (${list.length - limit} more)` : shown || "none";
};

async function overview(env: PageEnv): Promise<string> {
  const roster = await loadSquadRoster({ book: env.book, branch: env.branch, structure: env.structure, language: env.structure.language || "en", settings: env.settings });
  const on = (list: ReadonlyArray<{ enabled: boolean }>) => list.filter((entry) => entry.enabled).length;
  const directors = 1 + (env.structure.directorProfiles?.length ?? 0);
  return [
    `Team of the book «${env.structure.title}» (read only here: each member is changed on its own page).`,
    `- Director: ${roster.director?.name ?? "default"}${roster.director?.approvalScore !== undefined ? `, approval score ${roster.director.approvalScore}/10` : ""}; ${directors} profile${directors === 1 ? "" : "s"} (page Director).`,
    `- Brainstormer: ${names(roster.brainstormers)} (page Brainstormer).`,
    `- Ghostwriters: ${roster.ghostwriters.length}; ${names(roster.ghostwriters.map((writer) => ({ name: `${writer.name}${writer.selected === "book" ? " (the book's)" : ""}` })))} (page Ghostwriters).`,
    `- Researchers: ${roster.researchers.length}, ${on(roster.researchers)} on; ${names(roster.researchers)} (page Researchers).`,
    `- Provocateurs: ${roster.provocateurs.length}, ${on(roster.provocateurs)} on; ${names(roster.provocateurs)} (page Provocateurs).`,
    `- Guardians: ${roster.guardians.length}, ${on(roster.guardians)} on; ${names(roster.guardians)} (page Guardians).`,
    `- Auditors: ${roster.auditors.length}, ${on(roster.auditors)} on; ${names(roster.auditors)} (page Auditors).`,
    `- Simulated readers: ${roster.readers.length}, ${on(roster.readers)} on; ${names(roster.readers)} (page Simulated readers).`,
    "- Evaluation style: the criteria and method of the book's evaluations (page Evaluation style).",
    "- Squads: the lineups of the members for each stage, with a default squad per family (page Team › Squads).",
  ].join("\n");
}

const members = TEAM_MEMBERS.map((member) => `- ${member.page}: ${member.does}.`).join("\n");

const readTeamOverview: PageTool = {
  id: "read_team_overview",
  description: "who is in the team of the book, how many members each family has and which are on, and the page that changes each (read only)",
  args: "{}",
  schema: z.object({}).strict() as never,
  async run(_args: Record<string, never>, env: PageEnv): Promise<ScopedToolOutcome> {
    return toolData("read_team_overview", `${await overview(env)}\n\nWhat each does:\n${members}`);
  },
};

export const teamHubPage: PageCapability = {
  id: "team-hub",
  prompt: [
    "The author is on the Team page of the book: the hub of the people who work on it, each with its own page: the Director, the Brainstormer, the Ghostwriters, the Researchers, the Provocateurs, the Guardians, the Auditors, the evaluation style, the simulated readers, and the Squads that group them into the lineup of each stage.",
    "Here you explain who does what and tell the author which page changes what; you change nothing on this page. To read who is on the team call read_team_overview. For a change, say on which page the author makes it (there the Copilot can propose it).",
    "Offer to open the page (navigate-app) when the author wants to go there.",
  ].join(" "),
  async state(env) {
    return overview(env);
  },
  tools: [readTeamOverview],
};
