import { defineScope } from "../define.ts";
import type { ScopeDefinition } from "../types.ts";

/** The simulated readers page. Owned by the team work package (texts: `copilotScopes.team.*`). */
export const readersScopes: readonly ScopeDefinition[] = [
  defineScope({
    id: "readers",
    routes: [{ kind: "book-simulated-readers" }],
    pack: "readers",
    capabilities: [
      { id: "read-readers", kind: "read", tools: ["read_readers"], example: true },
      { id: "create-readers", kind: "propose", tools: ["propose_reader_changes"], example: true },
      { id: "edit-readers", kind: "propose", tools: ["propose_reader_changes"] },
      { id: "toggle-readers", kind: "propose", tools: ["propose_reader_changes"] },
      { id: "remove-readers", kind: "propose", tools: ["propose_reader_changes"] },
      { id: "evaluate-readers", kind: "run", tools: ["evaluate-with-readers"] },
    ],
    starters: ["list", "create", "toggle"],
    context: ["profiles"],
  }),
];
