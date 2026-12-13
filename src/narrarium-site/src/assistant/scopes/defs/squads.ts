import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The Squads page. Owned by the squads work package (texts: `copilotScopes.team2.*`). */
export const squadsScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "squads",
    routes: [{ kind: "book-squads" }],
    pack: "squads",
    capabilities: [
      { id: "read-squads", kind: "read", tools: ["read_squads"], example: true },
      { id: "describe-round", kind: "read", tools: ["read_squad_round"], example: true },
      { id: "create-squad", kind: "propose", tools: ["propose_squad_changes"], example: true },
      { id: "edit-squad", kind: "propose", tools: ["propose_squad_changes"], example: true },
      { id: "default-squad", kind: "propose", tools: ["propose_squad_changes"] },
      { id: "delete-squad", kind: "propose", tools: ["propose_squad_changes"] },
    ],
    starters: ["list", "round", "create", "default"],
    context: ["squads"],
  }),
];
