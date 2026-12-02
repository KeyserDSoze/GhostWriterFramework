import type { RoutingTaskKind } from "@/types/settings";

/**
 * The tasks of the engine's agents (`AI_CAPABILITIES`), in the engine's order: the writer, the director, the readers and their summary, the specialists and the
 * summaries. «Tools only» is theirs: the Copilot and the editor have their own way of asking a model for a structured answer. It is a module of its own, with nothing
 * behind it, so that the autopilot's pages can ask which tasks these are without bringing the tables of the router with them.
 */
export const AUTOPILOT_TASKS = ["autopilot", "director", "reader-evaluation", "reader-evaluation-summary", "review", "simple-tasks"] as const satisfies readonly RoutingTaskKind[];

/**
 * The families of the editorial team, each a task of the router of its own (the engine's `PROVOCATEURS_CAPABILITY`...): they answer with structured replies in the runs of the
 * autopilot, so «Tools only» is theirs too. While one has no route of its own it follows the task it used before (`CAPABILITY_FOLLOWS`).
 */
export const EDITORIAL_TEAM_TASKS = ["brainstormer", "ghostwriter", "provocateurs", "guardians", "auditors", "researchers"] as const satisfies readonly RoutingTaskKind[];
