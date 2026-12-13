import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The Ghostwriters page. Owned by the team work package (texts: `copilotScopes.team.*`). */
export const ghostwritersScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "ghostwriters",
    routes: [{ kind: "book-ghostwriters" }],
    pack: "ghostwriters",
    capabilities: [
      { id: "read-ghostwriters", kind: "read", tools: ["read_ghostwriters"], example: true },
      { id: "create-ghostwriter", kind: "propose", tools: ["propose_ghostwriter_changes"], example: true },
      { id: "edit-ghostwriter", kind: "propose", tools: ["propose_ghostwriter_changes"] },
      { id: "remove-ghostwriter", kind: "propose", tools: ["propose_ghostwriter_changes"] },
      { id: "explain-ghostwriters", kind: "explain" },
    ],
    starters: ["list", "create", "tone"],
    context: ["profiles"],
  }),
];
