import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The Researchers page. Owned by the squads work package (texts: `copilotScopes.team2.*`). */
export const researchersScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "researchers",
    routes: [{ kind: "book-researchers" }],
    pack: "researchers",
    capabilities: [
      { id: "read-researchers", kind: "read", tools: ["read_researchers"], example: true },
      { id: "create-researchers", kind: "propose", tools: ["propose_researcher_changes"], example: true },
      { id: "edit-researchers", kind: "propose", tools: ["propose_researcher_changes"] },
      { id: "toggle-researchers", kind: "propose", tools: ["propose_researcher_changes"] },
      { id: "explain-researchers", kind: "explain" },
    ],
    starters: ["list", "create", "toggle"],
    context: ["profiles"],
  }),
];
