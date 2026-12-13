import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The Director page. Owned by the team work package (texts: `copilotScopes.team.*`). */
export const directorScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "director",
    routes: [{ kind: "book-director" }],
    pack: "director",
    capabilities: [
      { id: "read-director", kind: "read", tools: ["read_director"], example: true },
      { id: "edit-director", kind: "propose", tools: ["propose_director_changes"], example: true },
      { id: "create-director-profile", kind: "propose", tools: ["propose_director_profile"], example: true },
      { id: "select-director-profile", kind: "propose", tools: ["propose_director_profile"], example: true },
      { id: "remove-director-profile", kind: "propose", tools: ["propose_director_profile"] },
      { id: "explain-director", kind: "explain" },
    ],
    starters: ["describe", "stricter", "redlines", "newProfile", "useProfile"],
    context: ["profile"],
  }),
];
