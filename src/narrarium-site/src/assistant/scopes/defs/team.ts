import { GENERIC_STARTERS, defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The team hub, the Provocateurs and the Guardians. Owned by the team work package (texts: `copilotScopes.team.*`). */
export const teamScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "team",
    routes: [{ kind: "book-team" }],
    pack: "team-hub",
    capabilities: [
      { id: "read-team", kind: "read", tools: ["read_team_overview"], example: true },
      { id: "explain-team", kind: "explain", example: true },
      { id: "open-member", kind: "navigate", tools: ["navigate-app"] },
    ],
    starters: ["who", "whereChange", GENERIC_STARTERS[0]],
    context: ["members"],
  }),
  defineScope({
    id: "provocateurs",
    routes: [{ kind: "book-provocateurs" }],
    pack: "provocateurs",
    capabilities: [
      { id: "read-provocateurs", kind: "read", tools: ["read_team"], example: true },
      { id: "create-provocateurs", kind: "propose", tools: ["propose_team_changes"], example: true },
      { id: "edit-provocateurs", kind: "propose", tools: ["propose_team_changes"] },
      { id: "toggle-provocateurs", kind: "propose", tools: ["propose_team_changes"] },
      { id: "remove-provocateurs", kind: "propose", tools: ["propose_team_changes"] },
      { id: "ask-provocateurs", kind: "run", tools: ["ask-provocateurs"] },
    ],
    starters: ["list", "create", "toggle"],
    context: ["profiles"],
  }),
  defineScope({
    id: "guardians",
    routes: [{ kind: "book-guardians" }],
    pack: "guardians",
    capabilities: [
      { id: "read-guardians", kind: "read", tools: ["read_team"], example: true },
      { id: "create-guardians", kind: "propose", tools: ["propose_team_changes"], example: true },
      { id: "edit-guardians", kind: "propose", tools: ["propose_team_changes"] },
      { id: "toggle-guardians", kind: "propose", tools: ["propose_team_changes"] },
      { id: "remove-guardians", kind: "propose", tools: ["propose_team_changes"] },
      { id: "ask-guardians", kind: "run", tools: ["ask-guardians"] },
    ],
    starters: ["list", "create", "toggle"],
    context: ["profiles"],
  }),
];
