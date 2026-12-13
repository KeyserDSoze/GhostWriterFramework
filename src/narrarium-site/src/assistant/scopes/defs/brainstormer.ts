import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The Brainstormer page. Owned by the squads work package (texts: `copilotScopes.team2.*`). */
export const brainstormerScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "brainstormer",
    routes: [{ kind: "book-brainstormer" }],
    pack: "brainstormer",
    capabilities: [
      { id: "read-brainstormer", kind: "read", tools: ["read_brainstormer"], example: true },
      { id: "edit-brainstormer", kind: "propose", tools: ["propose_brainstormer_changes"], example: true },
      { id: "profile-brainstormer", kind: "propose", tools: ["propose_brainstormer_profile"], example: true },
      { id: "explain-brainstormer", kind: "explain" },
    ],
    starters: ["boldness", "profiles", "explain"],
    context: ["profiles"],
  }),
];
